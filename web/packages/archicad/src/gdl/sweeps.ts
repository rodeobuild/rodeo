// The sweep family of GDL: solids made by moving a profile (a polygon list, see polygon.ts) through
// space. EXTRUDE moves it in a straight line, REVOLVE turns it about the x axis, RULED joins a planar
// curve to a space curve, SWEEP carries it along a path (turning and scaling as it goes), TUBE and
// TUBEA run it round a path, COONS makes a patch of four boundary curves, MESH a height field on a
// rectangle and MASS a polygon with a skirt. Each body is built in local coordinates and handed to
// rt.model.body, which applies the coordinate stack. Layouts, from the GDL reference's "Shapes
// Generated from Polylines" and "Solid Geometry" chapters and from the sample projects:
//   EXTRUDE n, dx, dy, dz, mask, rows of x, y, s
//   REVOLVE n, alpha, mask, rows of x, y, s;  REVOLVE{2} n, alphaOffset, alpha, mask, sideMat, rows of x, y, s, mat
//   REVOLVE{3}, {4}, {5} n, alphaOffset, alpha, betaOffset, beta, mask, sideMat, rows of x, y, s, mat
//   RULED n, mask, rows of u, v, s (planar curve), then rows of x, y, z (space curve); RULED{2} the same
//   SWEEP n, m, alpha, scale, mask, rows of u, v, s, then m path rows of x, y, z
//   TUBE n, m, mask, rows of u, w, s, then m path rows of x, y, z, angle (the path's first and last rows only set directions)
//   TUBE{2} top, bottom, cut, n, m, mask, rows of u, w, s, mat, then the path rows as TUBE
//   TUBEA n, m, mask, rows of u, w, s, then m path rows of x, y, z (no angles; the base may be open)
//   COONS n, m, mask, then four boundary curves of 3 values per node (two of n nodes, two of m); COONS{2} the same
//   MESH a, b, m, n, mask, then n rows of m heights (z[i][j] at x = a·j/(m-1), y = b·i/(n-1))
//   MASS top, bottom, side, n, m, mask, h, rows of x, y, z, s (n of the outline, m ridge nodes not drawn yet)
// Masks: EXTRUDE, SWEEP and RULED use 1 base and 2 top; their sides are always there, and 4 adds the
// side that closes the profile, from its last point back to its first (the reference's "side (closing)
// surface"): a desk lamp's shade (16 + 32), a toilet bowl's or a bathtub's ruled surfaces (0) are drawn
// whole in Archicad's sections without it. REVOLVE v1 uses 1 and 4 for the start
// and 2 and 8 for the end; REVOLVE{2} and later use 4 and 8; TUBE uses 1 and 2 for its ends, its
// sides are always there; MESH uses 1 base and 4 sides; MASS uses 1 base and 4 sides (its top is always there).
// Materials given as names go through attributeIndex; 0 or less means the current material.

import type { Expr } from "./ast.ts";
import { contours, triangulate, type Contour, type PolyPoint } from "./polygon.ts";
import { signedVolume } from "./prisms.ts";
import { arcSegments, fitCount, num, registerCommands, type Command, type Runtime, type Vec2, type Vec3 } from "./runtime.ts";

const EPS = 1e-9;

interface Face {
  pts: Vec3[];
  material: number;
}

/** A profile ring: its points, the material of each edge (0 when none), and whether it is closed. */
interface Ring {
  pts: Vec2[];
  tags: number[];
  closed: boolean;
}

/** A section of a sweep: its centre, the profile's two directions there, and its scale. */
interface Section {
  c: Vec3;
  e1: Vec3;
  e2: Vec3;
  s: number;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
/** A unit vector, or null when the vector is (nearly) nothing. */
const unit = (a: Vec3): Vec3 | null => {
  const l = len(a);
  return l < EPS ? null : scale(a, 1 / l);
};
const finite = (p: Vec3): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);

/** A material argument: its index, or the current material when it is 0, negative or missing. */
function materialOf(rt: Runtime, e: Expr | undefined): number {
  if (!e) return rt.state.material;
  const v = rt.value(e);
  const m = typeof v === "string" ? rt.attributeIndex("material", v) : num(v);
  return m > 0 ? m : rt.state.material;
}

/** The guard every command runs under: a script's bad input is counted, never thrown. */
function guarded(rt: Runtime, name: string, body: () => void): void {
  try {
    body();
  } catch (err) {
    rt.warn(`${name}: ${(err as Error).message}`);
  }
}

/** n rows of w values from `from` on: (x, y, status) or (x, y, status, tag). A short list is counted and its rows kept. */
function rowsN(rt: Runtime, name: string, vals: readonly number[], from: number, n: number, w: 3 | 4): PolyPoint[] {
  const have = Math.max(0, Math.min(n, Math.floor((vals.length - from) / w)));
  if (have < n) rt.warn(`${name}: ${n} rows given, ${have} present`);
  const out: PolyPoint[] = [];
  for (let i = 0; i < have; i++) {
    const k = from + i * w;
    out.push({ x: vals[k] ?? 0, y: vals[k + 1] ?? 0, status: vals[k + 2] ?? 15, tag: w === 4 ? vals[k + 3] ?? 0 : 0 });
  }
  return out;
}

/**
 * The rings of a profile. A profile that does not come back to its first point, where the command
 * allows it (TUBEA's open base), is a chain whose edges are the points' own; any other is a polygon
 * with its arcs divided, the outline first and then the holes.
 */
function ringsOf(rt: Runtime, name: string, pts: PolyPoint[], allowOpen: boolean): Ring[] {
  if (!pts.length) return [];
  const a = pts[0], b = pts[pts.length - 1];
  if (allowOpen && pts.length >= 2 && Math.hypot(a.x - b.x, a.y - b.y) > EPS) {
    return [{ pts: pts.map((p): Vec2 => [p.x, p.y]), tags: pts.map((p) => p.tag ?? 0), closed: false }];
  }
  const cs = contours(pts, rt.state, (what) => rt.warn(`${name}: status not drawn as such (${what})`), (n) => rt.spend(n), () => rt.room());
  return cs.map((c: Contour) => ({ pts: c.pts, tags: c.edgeTag, closed: true }));
}

/** Caps of the closed rings: triangles of the profile in its plane, each mapped to space by `at`. `reverse` turns them to face back. */
function caps(rings: readonly Ring[], at: (p: Vec2) => Vec3, material: number, reverse: boolean): Face[] {
  const loops = rings.filter((r) => r.closed && r.pts.length >= 3).map((r) => r.pts);
  if (!loops.length) return [];
  const flat = loops.flat();
  const out: Face[] = [];
  for (const [a, b, c] of triangulate(loops)) {
    const p = [flat[a], flat[b], flat[c]].map(at);
    out.push({ pts: reverse ? [p[0], p[2], p[1]] : p, material });
  }
  return out;
}

/**
 * The faces of a profile moved through K sections: sec(k, p) is profile point p in section k. Each
 * edge of each ring gives a side between neighbouring sections; the first and last sections get a
 * cap when asked. The first cap faces back and the last faces on, so caps and sides agree; the
 * caller turns the whole body inside out when its volume comes out negative.
 */
function lathe(
  rings: readonly Ring[],
  K: number,
  sec: (k: number, p: Vec2) => Vec3,
  o: { first: boolean; last: boolean; sides: boolean; sideMat: number; firstMat: number; lastMat: number; open?: boolean },
): Face[] {
  const faces: Face[] = [];
  if (K < 2) return faces;
  if (o.sides) {
    for (const r of rings) {
      const n = r.pts.length;
      // `open` leaves out the side from a closed ring's last point back to its first
      const edges = r.closed && !o.open ? n : n - 1;
      for (let i = 0; i < edges; i++) {
        const j = (i + 1) % n;
        const material = r.tags[i] > 0 ? r.tags[i] : o.sideMat;
        for (let k = 0; k < K - 1; k++) {
          faces.push({ pts: [sec(k, r.pts[i]), sec(k, r.pts[j]), sec(k + 1, r.pts[j]), sec(k + 1, r.pts[i])], material });
        }
      }
    }
  }
  if (o.first) for (const f of caps(rings, (p) => sec(0, p), o.firstMat, true)) faces.push(f);
  if (o.last) for (const f of caps(rings, (p) => sec(K - 1, p), o.lastMat, false)) faces.push(f);
  return faces;
}

/** Hands a body to the model: its faces turned outward when a closed body's volume is negative. */
function emit(rt: Runtime, faces: Face[], closed: boolean): void {
  const ok = faces.filter((f) => f.pts.length >= 3 && f.pts.every(finite));
  if (!ok.length) return;
  if (closed && signedVolume(ok) < 0) for (const f of ok) f.pts.reverse();
  rt.model.body(ok, closed);
}

/** The frame of a profile at each centre along a path: its first direction carried along by parallel transport, turned by the node's angle about the tangent. */
function sectionsAlong(centres: Vec3[], tangents: Vec3[], angles: number[], scales: number[], upright = false): Section[] {
  let prev: Vec3 | null = null;
  return centres.map((c, k) => {
    const t = tangents[k];
    // a TUBE's section stands upright: its y axis is the global z laid into the section's plane, its x axis level
    // (y × t), wherever the path runs; only on an upright stretch is it carried on from the section before
    const level = upright ? sub([0, 0, 1], scale(t, t[2])) : null;
    const flat: Vec3 | null = level && len(level) > EPS ? cross(scale(level, 1 / len(level)), t) : null;
    let e1 = flat ?? (prev ? sub(prev, scale(t, dot(prev, t))) : sub([1, 0, 0], scale(t, t[0])));
    if (len(e1) < EPS) e1 = sub([0, 1, 0], scale(t, t[1]));
    if (len(e1) < EPS) e1 = sub([0, 0, 1], scale(t, t[2]));
    e1 = scale(e1, 1 / len(e1));
    prev = e1;
    const e2 = cross(t, e1);
    const a = (angles[k] * Math.PI) / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    return { c, e1: add(scale(e1, ca), scale(e2, sa)), e2: add(scale(e2, ca), scale(e1, -sa)), s: scales[k] };
  });
}

/** A profile point in a section. */
const at = (s: Section, p: Vec2): Vec3 => add(s.c, scale(add(scale(s.e1, p[0]), scale(s.e2, p[1])), s.s));

/**
 * A grid of m × n points cut to the budget's room when it has too many: the rows and columns come down together, at
 * least two each. A grid within the room is kept whole.
 */
function cutGrid(room: number, m: number, n: number): [number, number] {
  if (m * n <= room) return [m, n];
  const side = Math.max(2, Math.floor(Math.sqrt(Math.max(1, room))));
  const nn = Math.min(n, side);
  return [Math.min(m, Math.max(2, Math.floor(Math.max(1, room) / nn))), nn];
}

/** Path nodes with the same place as the one before them dropped (a repeated node sets no direction). */
function dedupe<T extends { p: Vec3 }>(path: readonly T[]): T[] {
  const out: T[] = [];
  for (const n of path) if (!out.length || len(sub(n.p, out[out.length - 1].p)) > EPS) out.push(n);
  return out;
}

/** The direction of the path at each node: the bisector of the segments either side (the mitre's normal), and the one segment at an end. */
function tangentsOf(path: readonly Vec3[]): Vec3[] {
  const seg: (Vec3 | null)[] = [];
  for (let i = 0; i < path.length - 1; i++) seg.push(unit(sub(path[i + 1], path[i])));
  return path.map((_, i) => {
    const din = i > 0 ? seg[i - 1] : null;
    const dout = i < seg.length ? seg[i] : null;
    if (din && dout) return unit(add(din, dout)) ?? dout;
    return din ?? dout ?? [0, 0, 1];
  });
}

/** The Newell normal of a loop in space, and a cap of it: triangles of the loop in its own plane, facing the normal. */
function cap3(loop: readonly Vec3[], material: number): Face[] {
  const nu = unit(newell(loop));
  if (!nu) return [];
  let e1 = unit(cross(nu, [1, 0, 0]));
  if (!e1) e1 = unit(cross(nu, [0, 1, 0]));
  if (!e1) return [];
  const u = e1, w = cross(nu, e1);
  const p0 = loop[0];
  const q: Vec2[] = loop.map((p) => [dot(sub(p, p0), u), dot(sub(p, p0), w)]);
  const out: Face[] = [];
  for (const [a, b, c] of triangulate([q])) out.push({ pts: [loop[a], loop[b], loop[c]], material });
  return out;
}

/** The faces of a body whose orientation is not known from its parts: each turned to face away from the body's middle. */
function outwardByCentre(faces: Face[]): void {
  let sx = 0, sy = 0, sz = 0, k = 0;
  for (const f of faces) for (const p of f.pts) { sx += p[0]; sy += p[1]; sz += p[2]; k++; }
  if (!k) return;
  const mid: Vec3 = [sx / k, sy / k, sz / k];
  for (const f of faces) {
    let cx = 0, cy = 0, cz = 0;
    for (const p of f.pts) { cx += p[0]; cy += p[1]; cz += p[2]; }
    const c: Vec3 = [cx / f.pts.length, cy / f.pts.length, cz / f.pts.length];
    if (dot(newell(f.pts), sub(c, mid)) < 0) f.pts.reverse();
  }
}

function newell(loop: readonly Vec3[]): Vec3 {
  let N: Vec3 = [0, 0, 0];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    N = [N[0] + (a[1] - b[1]) * (a[2] + b[2]), N[1] + (a[2] - b[2]) * (a[0] + b[0]), N[2] + (a[0] - b[0]) * (a[1] + b[1])];
  }
  return N;
}

// ---- the commands --------------------------------------------------------------------------------

/** EXTRUDE: the profile at z 0, its copy at the displacement (dx, dy, dz). */
const extrude: Command = (rt, args) =>
  guarded(rt, "EXTRUDE", () => {
    const v = rt.numbers(args);
    const n = v[0] ?? 0;
    const d: Vec3 = [v[1] ?? 0, v[2] ?? 0, v[3] ?? 0];
    const mask = v[4] ?? 0;
    const rings = ringsOf(rt, "EXTRUDE", rowsN(rt, "EXTRUDE", v, 5, n, 3), false);
    if (!rings.length || len(d) < EPS) return;
    const sec = (k: number, p: Vec2): Vec3 => (k === 0 ? [p[0], p[1], 0] : [p[0] + d[0], p[1] + d[1], d[2]]);
    const first = (mask & 1) !== 0, last = (mask & 2) !== 0, closing = (mask & 4) !== 0;
    const faces = lathe(rings, 2, sec, { first, last, sides: true, open: !closing, sideMat: rt.state.material, firstMat: rt.state.material, lastMat: rt.state.material });
    emit(rt, faces, first && last && closing && rings.every((r) => r.closed));
  });

/**
 * REVOLVE and its versions: the profile in the x-y plane turned about the x axis through alpha, from
 * alphaOffset. The first and last profile faces close the ends of a part-turn; a full turn has none.
 */
function revolve(version: 1 | 2 | 3): Command {
  const name = version === 1 ? "REVOLVE" : `REVOLVE{${version === 2 ? 2 : 3}}`;
  return (rt, args) =>
    guarded(rt, name, () => {
      const v = rt.numbers(args);
      const n = v[0] ?? 0;
      let off = 0, alpha: number, mask: number, sideMat = 0, from: number, w: 3 | 4;
      if (version === 1) {
        alpha = v[1] ?? 0;
        mask = v[2] ?? 0;
        from = 3;
        w = 3;
      } else {
        off = v[1] ?? 0;
        alpha = v[2] ?? 0;
        if (version === 2) {
          mask = v[3] ?? 0;
          sideMat = v[4] ?? 0;
          from = 5;
        } else {
          // REVOLVE{3} and later also give a second snap angle (betaOffset, beta), which draws nothing.
          mask = v[5] ?? 0;
          sideMat = v[6] ?? 0;
          from = 7;
        }
        w = 4;
      }
      const rings = ringsOf(rt, name, rowsN(rt, name, v, from, n, w), false);
      let rmax = 0;
      for (const r of rings) for (const p of r.pts) rmax = Math.max(rmax, Math.abs(p[1]));
      if (!rings.length || rmax < EPS || Math.abs(alpha) < EPS) return;
      // each segment makes a face per profile edge: the segments are cut to the budget by the profile's points
      const per = rings.reduce((a, r) => a + r.pts.length, 0);
      const N = fitCount(rt.room(), arcSegments(rt.state, rmax, Math.abs(alpha)), per);
      rt.spend(N * per);
      const lo = Math.min(off, off + alpha), hi = Math.max(off, off + alpha);
      const full = Math.abs(alpha) >= 360 - EPS;
      const sec = (k: number, p: Vec2): Vec3 => {
        const t = ((lo + ((hi - lo) * k) / N) * Math.PI) / 180;
        return [p[0], p[1] * Math.cos(t), p[1] * Math.sin(t)];
      };
      const mat = (x: number): number => (x > 0 ? x : rt.state.material);
      const first = !full && (mask & 5) !== 0;
      const last = !full && (mask & 10) !== 0;
      const faces = lathe(rings, N + 1, sec, {
        first,
        last,
        sides: true,
        sideMat: mat(sideMat),
        firstMat: mat(sideMat),
        lastMat: mat(sideMat),
      });
      emit(rt, faces, full ? rings.every((r) => r.closed) : first && last && rings.every((r) => r.closed));
    });
}

/**
 * RULED: a planar curve (its u, v at z 0) and a space curve of the same number of nodes; each pair
 * of neighbouring nodes gives a side. The planar curve closes the bottom and the space curve the top
 * when it is planar. Orientation comes from each face's place in the body, not from the order of
 * the curves, since the two curves may be given in either sense.
 */
const ruled: Command = (rt, args) =>
  guarded(rt, "RULED", () => {
    const v = rt.numbers(args);
    const n0 = v[0] ?? 0;
    const mask = v[1] ?? 0;
    if (n0 < 3) {
      if (n0 > 0) rt.warn("RULED: fewer than three nodes");
      return;
    }
    // the nodes are cut to the budget (two faces for each): a count past the room left is not made
    const n = fitCount(rt.room(), n0, 2);
    rt.spend(2 * n);
    const need = 2 + 3 * n0 + 3 * n0;
    if (v.length < need) rt.warn(`RULED: ${need - v.length} values missing`);
    const bottom: Vec3[] = [], top: Vec3[] = [];
    for (let i = 0; i < n; i++) {
      bottom.push([v[2 + 3 * i] ?? 0, v[3 + 3 * i] ?? 0, 0]);
      const b = 2 + 3 * n0 + 3 * i;
      top.push([v[b] ?? 0, v[b + 1] ?? 0, v[b + 2] ?? 0]);
    }
    const faces: Face[] = [];
    // the sides are always there; mask 4 adds the one from the last nodes back to the first
    for (let i = 0; i < ((mask & 4) !== 0 ? n : n - 1); i++) {
      const j = (i + 1) % n;
      faces.push({ pts: [bottom[i], bottom[j], top[j], top[i]], material: rt.state.material });
    }
    if (mask & 1) for (const f of cap3(bottom, rt.state.material)) faces.push(f);
    if (mask & 2) {
      // A space curve closes only as a planar face; a skew one is left open.
      const n0 = unit(newell(top));
      const planar = !!n0 && top.every((p) => Math.abs(dot(n0, sub(p, top[0]))) < 1e-6 * (1 + len(sub(p, top[0]))));
      if (planar) for (const f of cap3(top, rt.state.material)) faces.push(f);
    }
    outwardByCentre(faces);
    emit(rt, faces, (mask & 1) !== 0 && (mask & 2) !== 0 && (mask & 4) !== 0);
  });

/** SWEEP: the profile (u, v) carried along the path's m nodes, turned by alpha and scaled by `scale` per node. */
const sweep: Command = (rt, args) =>
  guarded(rt, "SWEEP", () => {
    const v = rt.numbers(args);
    const n = v[0] ?? 0, m = v[1] ?? 0, alpha = v[2] ?? 0, factor = v[3] ?? 1, mask = v[4] ?? 0;
    const rings = ringsOf(rt, "SWEEP", rowsN(rt, "SWEEP", v, 5, n, 3), false);
    const from = 5 + 3 * n;
    if (m < 2) return;
    const raw: Vec3[] = [];
    for (let i = 0; i < m; i++) {
      const k = from + 3 * i;
      if (k + 2 >= v.length) {
        rt.warn(`SWEEP: ${m} path nodes given, ${i} present`);
        break;
      }
      raw.push([v[k] ?? 0, v[k + 1] ?? 0, v[k + 2] ?? 0]);
    }
    // the path starts in the profile's x-y plane: one that doesn't is moved along z until it does (the reference's
    // words), so an office chair's backrest, swept up from z = 0.2, stands on its seat and its cap on its top
    const z0 = raw[0]?.[2] ?? 0;
    const path = dedupe(raw.map((p) => ({ p: [p[0], p[1], p[2] - z0] as Vec3 }))).map((x) => x.p);
    if (!rings.length || path.length < 2) return;
    // each section makes a face for every profile edge: the path's nodes are cut to the budget
    const per = rings.reduce((a, r) => a + r.pts.length, 0);
    const kept = fitCount(rt.room(), path.length, per);
    rt.spend((kept - 1) * per);
    path.length = Math.max(0, kept);
    if (path.length < 2) return;
    const T = tangentsOf(path);
    const sections = sectionsAlong(
      path,
      T,
      path.map((_, j) => alpha * j),
      path.map((_, j) => Math.pow(factor, j)),
    );
    const first = (mask & 1) !== 0, last = (mask & 2) !== 0, closing = (mask & 4) !== 0;
    const faces = lathe(rings, sections.length, (k, p) => at(sections[k], p), {
      first,
      last,
      sides: true,
      open: !closing,
      sideMat: rt.state.material,
      firstMat: rt.state.material,
      lastMat: rt.state.material,
    });
    emit(rt, faces, first && last && closing && rings.every((r) => r.closed));
  });

/**
 * TUBE, TUBE{2} and TUBEA: the profile carried round the path. The sections stand at the path's
 * inner nodes; the first and last nodes only set directions, and each inner node's section lies in
 * the plane that bisects its two segments, so the joints are mitred. TUBE's angle turns the section
 * about the path; TUBEA has none.
 */
function tube(kind: "TUBE" | "TUBE{2}" | "TUBEA"): Command {
  return (rt, args) =>
    guarded(rt, kind, () => {
      const v = rt.numbers(args);
      const base = kind === "TUBE{2}" ? 3 : 0;
      const topMat = kind === "TUBE{2}" ? v[0] ?? 0 : 0;
      const bottomMat = kind === "TUBE{2}" ? v[1] ?? 0 : 0;
      const n = v[base] ?? 0, m = v[base + 1] ?? 0, mask = v[base + 2] ?? 0;
      const w: 3 | 4 = kind === "TUBE{2}" ? 4 : 3;
      const pathW = kind === "TUBEA" ? 3 : 4;
      // Only TUBEA may have an open base; a TUBE whose base is not closed is closed by its own polygon, as the polygon commands are.
      const rings = ringsOf(rt, kind, rowsN(rt, kind, v, base + 3, n, w), kind === "TUBEA");
      const from = base + 3 + w * n;
      const nodes: { p: Vec3; a: number }[] = [];
      for (let i = 0; i < m; i++) {
        const k = from + pathW * i;
        if (k + pathW - 1 >= v.length) {
          rt.warn(`${kind}: ${m} path nodes given, ${i} present`);
          break;
        }
        nodes.push({ p: [v[k] ?? 0, v[k + 1] ?? 0, v[k + 2] ?? 0], a: pathW === 4 ? v[k + 3] ?? 0 : 0 });
      }
      const deduped = dedupe(nodes);
      // each inner section makes a face for every profile edge: the nodes are cut to the budget
      const per = rings.reduce((a, r) => a + r.pts.length, 0);
      const keep = fitCount(rt.room(), deduped.length, per);
      rt.spend(Math.max(0, keep - 2) * per);
      const kept = deduped.slice(0, keep);
      if (!rings.length || kept.length < 3) return;
      const path = kept.map((x) => x.p);
      const T = tangentsOf(path);
      const inner = kept.slice(1, -1);
      const sections = sectionsAlong(
        inner.map((x) => x.p),
        T.slice(1, -1),
        inner.map((x) => x.a),
        inner.map(() => 1),
        true,
      );
      const first = (mask & 1) !== 0, last = (mask & 2) !== 0;
      const faces = lathe(rings, sections.length, (k, p) => at(sections[k], p), {
        first,
        last,
        sides: true,
        sideMat: rt.state.material,
        firstMat: bottomMat > 0 ? bottomMat : rt.state.material,
        lastMat: topMat > 0 ? topMat : rt.state.material,
      });
      emit(rt, faces, first && last && rings.every((r) => r.closed));
    });
}

/**
 * COONS: a Coons patch of the four boundary curves. Curves 1 and 2 have n nodes and run along u,
 * curves 3 and 4 have m nodes and run along v; each grid point blends the boundary curves and
 * subtracts the corners counted twice. It is a surface, so the body is open.
 */
const coons: Command = (rt, args) =>
  guarded(rt, "COONS", () => {
    const v = rt.numbers(args);
    const n0 = v[0] ?? 0, m0 = v[1] ?? 0;
    if (n0 < 2 || m0 < 2) return;
    const total = 3 + 3 * (2 * n0 + 2 * m0);
    if (v.length < total) {
      rt.warn(`COONS: ${total - v.length} values missing`);
      return;
    }
    // the curves are read at the file's own counts; the grid is cut to the budget
    const [n, m] = cutGrid(rt.room(), n0, m0);
    rt.spend(n * m);
    const node = (start: number, i: number): Vec3 => [v[start + 3 * i] ?? 0, v[start + 3 * i + 1] ?? 0, v[start + 3 * i + 2] ?? 0];
    const c1 = (i: number) => node(3, i);
    const c2 = (i: number) => node(3 + 3 * n0, i);
    const c3 = (j: number) => node(3 + 6 * n0, j);
    const c4 = (j: number) => node(3 + 6 * n0 + 3 * m0, j);
    const P00 = c1(0), P10 = c1(n - 1), P01 = c2(0), P11 = c2(n - 1);
    const grid: Vec3[][] = [];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      grid.push([]);
      for (let j = 0; j < m; j++) {
        const t = j / (m - 1);
        const A = c1(i), B = c2(i), C = c3(j), D = c4(j);
        const corner = add(add(scale(P00, (1 - u) * (1 - t)), scale(P10, u * (1 - t))), add(scale(P01, (1 - u) * t), scale(P11, u * t)));
        const s = sub(add(add(scale(A, 1 - t), scale(B, t)), add(scale(C, 1 - u), scale(D, u))), corner);
        grid[i].push(s);
      }
    }
    const faces: Face[] = [];
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < m - 1; j++) faces.push({ pts: [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]], material: rt.state.material });
    }
    emit(rt, faces, false);
  });

/** MESH: a height field over an a × b rectangle, with its base when mask bit 1 is set and its sides when bit 4 is. */
const mesh: Command = (rt, args) =>
  guarded(rt, "MESH", () => {
    const v = rt.numbers(args);
    const a = v[0] ?? 0, b = v[1] ?? 0, m0 = v[2] ?? 0, n0 = v[3] ?? 0, mask = v[4] ?? 0;
    if (m0 < 2 || n0 < 2) return;
    if (v.length < 5 + m0 * n0) rt.warn(`MESH: ${5 + m0 * n0 - v.length} heights missing`);
    // the heights are read at the file's own width; the grid is cut to the budget
    const [m, n] = cutGrid(rt.room(), m0, n0);
    rt.spend(n * m);
    const top = (i: number, j: number): Vec3 => [(a * j) / (m - 1), (b * i) / (n - 1), v[5 + i * m0 + j] ?? 0];
    const floor = (i: number, j: number): Vec3 => [(a * j) / (m - 1), (b * i) / (n - 1), 0];
    const faces: Face[] = [];
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < m - 1; j++) {
        faces.push({ pts: [top(i, j), top(i, j + 1), top(i + 1, j + 1), top(i + 1, j)], material: rt.state.material });
        if (mask & 1) faces.push({ pts: [floor(i, j), floor(i + 1, j), floor(i + 1, j + 1), floor(i, j + 1)], material: rt.state.material });
      }
    }
    if (mask & 4) {
      // The boundary, counter-clockwise seen from above; each edge gives a wall down to the base.
      const loop: [number, number][] = [];
      for (let j = 0; j < m; j++) loop.push([0, j]);
      for (let i = 1; i < n; i++) loop.push([i, m - 1]);
      for (let j = m - 2; j >= 0; j--) loop.push([n - 1, j]);
      for (let i = n - 2; i >= 1; i--) loop.push([i, 0]);
      for (let k = 0; k < loop.length; k++) {
        const [i0, j0] = loop[k], [i1, j1] = loop[(k + 1) % loop.length];
        faces.push({ pts: [floor(i0, j0), floor(i1, j1), top(i1, j1), top(i0, j0)], material: rt.state.material });
      }
    }
    emit(rt, faces, (mask & 1) !== 0 && (mask & 4) !== 0);
  });

/** MASS: the outline's own plane shape at each node's z, the skirt h below it, with its base and sides. */
const mass: Command = (rt, args) =>
  guarded(rt, "MASS", () => {
    const topMat = materialOf(rt, args[0]);
    const bottomMat = materialOf(rt, args[1]);
    const sideMat = materialOf(rt, args[2]);
    const v = rt.numbers(args, 3);
    const n = v[0] ?? 0, mask = v[2] ?? 0, h = v[3] ?? 0;
    if (n < 3) return;
    const pts: PolyPoint[] = [];
    const zOf = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const k = 4 + 4 * i;
      if (k + 3 >= v.length) {
        rt.warn(`MASS: ${n} outline nodes given, ${i} present`);
        break;
      }
      const p: PolyPoint = { x: v[k] ?? 0, y: v[k + 1] ?? 0, status: v[k + 3] ?? 15 };
      pts.push(p);
      zOf.set(`${p.x},${p.y}`, v[k + 2] ?? 0);
    }
    let missed = false;
    const zAt = (p: Vec2): number => {
      const z = zOf.get(`${p[0]},${p[1]}`);
      if (z === undefined) missed = true;
      return z ?? 0;
    };
    const rings = ringsOf(rt, "MASS", pts, false);
    const faces = lathe(rings, 2, (k, p) => (k === 0 ? [p[0], p[1], zAt(p) + h] : [p[0], p[1], zAt(p)]), {
      first: (mask & 1) !== 0,
      last: true,
      sides: (mask & 4) !== 0,
      sideMat,
      firstMat: bottomMat,
      lastMat: topMat,
    });
    if (missed) rt.warn("MASS: an arc's point has no node and is taken at z 0");
    emit(rt, faces, (mask & 1) !== 0 && (mask & 4) !== 0 && rings.every((r) => r.closed));
  });

registerCommands({
  EXTRUDE: extrude,
  REVOLVE: revolve(1),
  "REVOLVE{2}": revolve(2),
  "REVOLVE{3}": revolve(3),
  "REVOLVE{4}": revolve(3),
  "REVOLVE{5}": revolve(3),
  RULED: ruled,
  "RULED{2}": ruled,
  SWEEP: sweep,
  TUBE: tube("TUBE"),
  "TUBE{2}": tube("TUBE{2}"),
  TUBEA: tube("TUBEA"),
  COONS: coons,
  "COONS{2}": coons,
  MESH: mesh,
  MASS: mass,
});
