// Catmull-Clark subdivision of a subdivision surface's control net (a Rhino SubD's), for a reader that
// has only the net: rhino3dm gives a SubD's vertices, faces and creases but can't subdivide it. Each level
// splits every n-sided face into n quads and moves the points by Catmull-Clark's rules, with creases kept
// sharp (DeRose, Kass and Truong's rules for infinitely sharp edges): an edge on a crease or the net's
// border stays straight, a point with two such edges slides along them, and a corner (or a point on
// three or more, or a border point with no edge inside) stays where it is. A few levels come close to the smooth surface Rhino shows.
// Its Rust (rust/src/subd.rs, operations 40 to 42) subdivides a net of 100 faces or more once the module is handed over.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A control net: its points, its faces (each a ring of point indices, counter-clockwise seen from outside), its creased edges and its corners. */
export interface SubDNet {
  readonly points: readonly (readonly number[])[];
  readonly faces: readonly (readonly number[])[];
  /** edges kept sharp, as pairs of point indices; an edge of only one face is kept sharp too */
  readonly creases: readonly (readonly [number, number])[];
  /** points that stay where they are */
  readonly corners: ReadonlySet<number>;
}

/** How many quads the subdivided net may have: past it, fewer levels. */
export const SUBD_MAX_QUADS = 200_000;

/** The levels a net of `faces` faces (`sides` sides in all) is subdivided: up to 3 (64 quads a quad), fewer for a big net. */
export function subdLevels(sides: number, faces: number): number {
  // the first level makes a quad of each side of each face; each later level four of each quad
  if (faces === 0) return 0;
  let quads = sides;
  for (let level = 1; level <= 3; level++) {
    if (quads > SUBD_MAX_QUADS) return level - 1;
    quads *= 4;
  }
  return 3;
}

/** One level of Catmull-Clark subdivision: every face split into quads, creases and corners carried down. */
export function subdivideOnce(net: SubDNet): SubDNet {
  const n = net.points.length;
  const key = (a: number, b: number): number => (a < b ? a * n + b : b * n + a);
  // each edge once: its ends, the faces on it and where its new point goes
  interface Edge {
    readonly a: number;
    readonly b: number;
    readonly faces: number[];
    sharp: boolean;
    point: number;
  }
  const edges = new Map<number, Edge>();
  const edgeOf = (a: number, b: number): Edge => {
    const k = key(a, b);
    let e = edges.get(k);
    if (!e) edges.set(k, (e = { a, b, faces: [], sharp: false, point: -1 }));
    return e;
  };
  net.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) edgeOf(f[i], f[(i + 1) % f.length]).faces.push(fi);
  });
  for (const [a, b] of net.creases) {
    const e = edges.get(key(a, b));
    if (e) e.sharp = true;
  }
  // an edge on the net's border is a crease too
  for (const e of edges.values()) if (e.faces.length !== 2) e.sharp = true;

  const facePts = net.faces.map((f) => centroid(f.map((i) => net.points[i])));
  const out: number[][] = [];
  // the new points: the old points moved (same indices), then the edges', then the faces'
  const edgeList = [...edges.values()];
  edgeList.forEach((e, i) => (e.point = n + i));
  const faceBase = n + edgeList.length;

  // what meets at each point
  const around: { edges: Edge[]; faces: number[] }[] = Array.from({ length: n }, () => ({ edges: [], faces: [] }));
  for (const e of edgeList) {
    around[e.a].edges.push(e);
    around[e.b].edges.push(e);
  }
  net.faces.forEach((f, fi) => {
    for (const i of f) around[i].faces.push(fi);
  });

  for (let i = 0; i < n; i++) {
    const p = net.points[i];
    const { edges: es, faces: fs } = around[i];
    const sharp = es.filter((e) => e.sharp);
    // a corner, a point where three creases meet, or a point on the border with no edge inside stays put
    if (net.corners.has(i) || sharp.length > 2 || es.length <= 2) {
      out.push([p[0], p[1], p[2]]);
    } else if (sharp.length === 2) {
      // along the crease: three quarters of itself and an eighth of each neighbour on it
      const q = net.points[sharp[0].a === i ? sharp[0].b : sharp[0].a];
      const r = net.points[sharp[1].a === i ? sharp[1].b : sharp[1].a];
      out.push([0, 1, 2].map((k) => (6 * p[k] + q[k] + r[k]) / 8));
    } else {
      // smooth (or a dart, one crease ending here): (F + 2R + (k − 3)P) / k
      const k = es.length;
      const f = centroid(fs.map((fi) => facePts[fi]));
      const r = centroid(es.map((e) => mid(net.points[e.a], net.points[e.b])));
      out.push([0, 1, 2].map((c) => (f[c] + 2 * r[c] + (k - 3) * p[c]) / k));
    }
  }
  for (const e of edgeList) {
    const a = net.points[e.a];
    const b = net.points[e.b];
    out.push(e.sharp ? mid(a, b) : centroid([a, b, facePts[e.faces[0]], facePts[e.faces[1]]]));
  }
  for (const fp of facePts) out.push(fp);

  // each face's corners become quads: corner, its next edge's point, the face's point, its last edge's point
  const faces: number[][] = [];
  net.faces.forEach((f, fi) => {
    const m = f.length;
    for (let i = 0; i < m; i++) {
      const next = edges.get(key(f[i], f[(i + 1) % m]))!.point;
      const last = edges.get(key(f[(i + m - 1) % m], f[i]))!.point;
      faces.push([f[i], next, faceBase + fi, last]);
    }
  });
  // a crease's two halves are creases
  const creases: [number, number][] = [];
  for (const e of edgeList) {
    if (!e.sharp || e.faces.length !== 2) continue;
    creases.push([e.a, e.point], [e.point, e.b]);
  }
  return { points: out, faces, creases, corners: net.corners };
}

/** The net subdivided `levels` times. */
export function subdivide(net: SubDNet, levels: number): SubDNet {
  if (!(levels >= 1) || net.faces.length < SUBDIVIDE_FROM) return subdivideTs(net, levels);
  const out = wasm.call(42, [{ points: net.points, faces: net.faces, creases: net.creases, corners: [...net.corners] }, levels]);
  // the corners carry down unchanged (subdivideOnce keeps net.corners), so the module gives the rest
  return out === NO_WASM ? subdivideTs(net, levels) : { ...(out as Omit<SubDNet, "corners">), corners: net.corners };
}

/**
 * The faces from which subdivide runs in rhino.wasm (operation 42) once the program has handed it the module: a
 * 100-face net subdivided 3 times takes 1.6 ms there against 2.8 ms here, 900 faces 13.7 against 26.4 ms and 10,000
 * faces (2 levels) 43.5 against 84.4 ms, the copies in and out included; 25 faces lose (1.05 against 0.75 ms).
 */
const SUBDIVIDE_FROM = 100;

/** subdivide in TypeScript (what the module is checked against). */
export function subdivideTs(net: SubDNet, levels: number): SubDNet {
  let out = net;
  for (let i = 0; i < levels; i++) out = subdivideOnce(out);
  return out;
}

function centroid(ps: readonly (readonly number[])[]): number[] {
  const c = [0, 0, 0];
  for (const p of ps) for (let k = 0; k < 3; k++) c[k] += p[k];
  return c.map((v) => v / Math.max(1, ps.length));
}

function mid(a: readonly number[], b: readonly number[]): number[] {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}
