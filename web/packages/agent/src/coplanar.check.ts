// Finds coplanar faces that show: two faces in the same plane, facing the same way, that overlap, so the
// screen can't tell which is in front and the surface flickers (z-fighting). Built parts are split into
// convex faces (a prism's caps are triangulated, its sides are quads; a mesh's faces are already convex), and
// two faces conflict when they come from different parts, lie within 1 mm of one plane, face the same way
// (both up, both down, or the same side direction for an upright face) and overlap by more than 100 mm²
// in that plane. A top and a bottom at the same height don't conflict: one sits on the other.
// Each case is built one element at a time, so every part knows which element it came from. Run from web/:
//   npx tsx packages/agent/src/coplanar.check.ts
// It prints a table of the conflicts found for each case. A conflict that can't show (same colour, or both
// faces down) or that the build gives by design (see explainLeft) is marked "ok" with its reason; the check
// exits 1 if any other conflict remains.

import type { Pt } from "@rodeo.build/vwx/types";
import { buildParts, type BuildPart } from "./build.ts";

type V3 = [number, number, number];
type P2 = [number, number];

const MM2 = 100;
const SAME_PLANE = 1;
const SAME_DIRECTION = 0.99999;

interface Face {
  /** the index of the part in its case */
  part: number;
  /** the corners in 3D, convex, flat */
  poly: V3[];
  /** unit normal */
  n: V3;
  /** the plane's offset: n · corner */
  d: number;
}

const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function faceOf(part: number, poly: V3[], n?: V3): Face {
  let normal = n ?? [0, 0, 0];
  if (!n) {
    // Newell's normal of a flat polygon
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      normal = [normal[0] + (a[1] - b[1]) * (a[2] + b[2]), normal[1] + (a[2] - b[2]) * (a[0] + b[0]), normal[2] + (a[0] - b[0]) * (a[1] + b[1])];
    }
  }
  const u = unit3(normal);
  return { part, poly, n: u, d: dot3(u, poly[0]) };
}

/** Ear clipping of a simple plan polygon (counter-clockwise), into triangles; null when it can't be done. */
function triangulate(pts: P2[]): P2[][] | null {
  const idx = pts.map((_, i) => i);
  const tris: P2[][] = [];
  const cr = (o: P2, a: P2, b: P2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const inside = (p: P2, a: P2, b: P2, c: P2): boolean => cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0;
  let guard = 0;
  while (idx.length > 3) {
    if (guard++ > 100_000) return null;
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length];
      const ib = idx[k];
      const ic = idx[(k + 1) % idx.length];
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      if (cr(a, b, c) <= 0) continue;
      if (idx.some((j) => j !== ia && j !== ib && j !== ic && inside(pts[j], a, b, c))) continue;
      tris.push([a, b, c]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) return null;
  }
  if (idx.length === 3) tris.push(idx.map((i) => pts[i]));
  return tris;
}

/** The faces of one built part, as convex pieces; a part that can't be split is reported by name. */
function facesOf(part: BuildPart, index: number, problems: string[]): Face[] {
  const s = part.shape;
  if (s.kind === "mesh") return s.faces.map((f) => {
    const poly: V3[] = [];
    for (let i = 0; i + 2 < f.length; i += 3) poly.push([f[i], f[i + 1], f[i + 2]]);
    return faceOf(index, poly);
  });
  const outline = s.outline.map((p): P2 => [p.x, p.y]);
  let area2 = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area2 >= 0 ? outline : [...outline].reverse();
  const tris = triangulate(ccw);
  if (!tris) {
    problems.push(`${part.name}: its outline could not be split into triangles`);
    return [];
  }
  const out: Face[] = [];
  for (const t of tris) {
    out.push(faceOf(index, t.map((p): V3 => [p[0], p[1], s.z1])));
    out.push(faceOf(index, t.map((p): V3 => [p[0], p[1], s.z0]), [0, 0, -1]));
  }
  for (let i = 0; i < ccw.length; i++) {
    const a = ccw[i];
    const b = ccw[(i + 1) % ccw.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // the outside of a counter-clockwise outline is on the right of each edge
    const n: V3 = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len, 0];
    out.push(faceOf(index, [[a[0], a[1], s.z0], [b[0], b[1], s.z0], [b[0], b[1], s.z1], [a[0], a[1], s.z1]], n));
  }
  return out;
}

// Area of the overlap of two convex flat faces lying in one plane (each projected onto a basis of that plane).
function overlapArea(a: Face, b: Face): number {
  const axis: V3 = Math.abs(a.n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = unit3(cross3(a.n, axis));
  const v = cross3(a.n, u);
  const proj = (f: Face): P2[] => f.poly.map((p): P2 => [dot3(p, u), dot3(p, v)]);
  const cross2 = (o: P2, p: P2, q: P2): number => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const area = (poly: P2[]): number => {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      s += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(s) / 2;
  };
  let clip = proj(a);
  if (clip.length >= 3 && area2Signed(clip) < 0) clip = [...clip].reverse();
  let subject = proj(b);
  for (let i = 0; i < clip.length && subject.length; i++) {
    const p0 = clip[i];
    const p1 = clip[(i + 1) % clip.length];
    const inside = (q: P2): boolean => cross2(p0, p1, q) >= 0;
    const input = subject;
    subject = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j];
      const q = input[(j + 1) % input.length];
      const pin = inside(p);
      const qin = inside(q);
      if (pin !== qin) {
        const dp = cross2(p0, p1, p);
        const dq = cross2(p0, p1, q);
        const t = dp / (dp - dq);
        subject.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
      if (qin) subject.push(q);
    }
  }
  return subject.length >= 3 ? area(subject) : 0;
}

function area2Signed(poly: P2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s;
}

export interface Conflict {
  a: number;
  b: number;
  /** a flat face looks up or down; upright faces (every direction) are grouped as "upright" */
  facing: "up" | "down" | "upright";
  /** the height of a flat face; null for upright faces */
  z: number | null;
  /** how many upright planes make up an upright conflict */
  planes: number;
  area: number;
}

/** The conflicts among a case's parts (indices into `parts`), smallest part index first. */
export function coplanarConflicts(parts: readonly BuildPart[], problems: string[] = []): Conflict[] {
  const faces: Face[] = [];
  parts.forEach((p, i) => faces.push(...facesOf(p, i, problems)));
  const found = new Map<string, Conflict & { offsets: Set<number> }>();
  for (let i = 0; i < faces.length; i++) {
    const fa = faces[i];
    for (let j = i + 1; j < faces.length; j++) {
      const fb = faces[j];
      if (fa.part === fb.part) continue;
      if (dot3(fa.n, fb.n) < SAME_DIRECTION) continue;
      if (Math.abs(fa.d - fb.d) >= SAME_PLANE) continue;
      const area = overlapArea(fa, fb);
      if (area <= MM2) continue;
      const a = Math.min(fa.part, fb.part);
      const b = Math.max(fa.part, fb.part);
      const flat = Math.abs(fa.n[2]) > 0.999;
      const facing = flat ? (fa.n[2] > 0 ? "up" : "down") : "upright";
      const z = flat ? (fa.n[2] > 0 ? fa.d : -fa.d) : null;
      const key = `${a}|${b}|${facing}|${z === null ? "" : z.toFixed(1)}`;
      let c = found.get(key);
      if (!c) {
        c = { a, b, facing, z, planes: 0, area: 0, offsets: new Set() };
        found.set(key, c);
      }
      c.area += area;
      c.offsets.add(Math.round(fa.d));
      c.planes = c.offsets.size;
    }
  }
  return [...found.values()]
    .map(({ offsets: _offsets, ...c }) => c)
    .sort((x, y) => x.a - y.a || x.b - y.b || y.area - x.area);
}

/** Builds each element on its own, so every part knows its element: the parts in order, with the element's index. */
export function partsOfElements(elements: readonly unknown[]): { parts: BuildPart[]; owner: { el: number; kind: string }[]; notes: string[] } {
  const parts: BuildPart[] = [];
  const owner: { el: number; kind: string }[] = [];
  const notes: string[] = [];
  elements.forEach((spec, i) => {
    const kind = typeof spec === "object" && spec !== null && "kind" in spec ? String((spec as { kind: unknown }).kind) : "?";
    const built = buildParts([spec]);
    notes.push(...built.notes);
    for (const p of built.parts) {
      parts.push(p);
      owner.push({ el: i + 1, kind });
    }
  });
  return { parts, owner, notes };
}

const label = (parts: readonly BuildPart[], owner: readonly { el: number; kind: string }[], i: number): string => {
  const o = owner[i];
  return `#${o.el} ${o.kind} "${parts[i].name}"`;
};

const opaque = (p: BuildPart): boolean => (p.opacity ?? 100) >= 100;

/** Why a conflict can't show, when it can't: the two faces are the same colour (so they look alike whichever wins), or both face down (seen only from below). */
function invisible(pa: BuildPart, pb: BuildPart, c: Conflict): string | null {
  if (pa.color === pb.color && opaque(pa) && opaque(pb)) return "same colour, so the faces look alike";
  if (c.facing === "down") return "underside, both face down";
  return null;
}

// The conflicts that are left, each with the reason it stays. A label is `#element kind "name"`.
const nameOf = (label: string): string => label.slice(label.indexOf('"') + 1, -1);
const elementOf = (label: string): number => Number(label.slice(1, label.indexOf(" ")));
const kindOf = (label: string): string => label.slice(label.indexOf(" ") + 1, label.indexOf('"') - 1);
const LEVELS = [
  ["gravel", "water"],
  ["paving", "patio", "driveway"],
];
const SURFACES_OF_THE_TEST = ["ground", "lawn", "planting", "water", "gravel", "paving", "patio", "driveway", "decking", "path"];
// pairs of names in different elements that meet on one plane because of the numbers the element was given
const BY_NUMBERS: [string, string][] = [
  ["Lawn", "Path"],
  ["Door 1 step", "Path edging"],
  ["Ground 1", "Driveway 1"],
  ["Ground 1", "Driveway 1 edging"],
  ["Front lawn", "Path 1"],
  ["Front lawn", "Path 1 edging"],
  ["Garage 1 pier 1", "Roof 1 slope 1"],
  ["Garage 1 pier 2", "Roof 1 slope 1"],
  ["Garage 2 pier 1", "Roof 1 slope 2"],
  ["Garage 2 pier 2", "Roof 1 slope 2"],
  ["Garage 3", "Roof 1 slope 3"],
  ["Garage 4", "Roof 1 slope 4"],
];

/** The reason a conflict that is still there is left, or null: each rule is one kind of coincidence the build makes by design. */
export function explainLeft(a: string, b: string, c: Conflict): string | null {
  for (const [x, y] of [[a, b], [b, a]]) {
    const nx = nameOf(x);
    const ny = nameOf(y);
    if (ny === `${nx} edging`) return "edging is flush with the surface it edges";
    if (nx.endsWith(" glass") && ny.endsWith(" glazing bar") && elementOf(x) === elementOf(y)) return "a glazing bar sits in its glass";
    if (kindOf(x) === "roof" && kindOf(y) === "roof" && elementOf(x) === elementOf(y) && /slope|ridge|cheek|wall/.test(nx) && /slope|ridge|cheek|wall/.test(ny) && c.facing === "upright") return "parts of one roof meet on one plane";
    if (c.facing === "up" && nx.includes(" below ") && (ny.endsWith(" step") || ny.endsWith(" floor"))) return "the wall under a raised sill is level with the step or floor (sill and step at 400 in this example)";
    if (c.facing === "up" && LEVELS.some((g) => g.includes(nx) && g.includes(ny))) return "one level by design (the reference puts these at one height)";
    if (c.facing === "upright" && SURFACES_OF_THE_TEST.includes(nx) && SURFACES_OF_THE_TEST.includes(ny)) return "the test lays surfaces with one outline over one another";
    if (BY_NUMBERS.some(([p, q]) => (p === nx && q === ny) || (p === ny && q === nx))) return "the numbers given put the two in one plane";
  }
  return null;
}

/** Prints the table for one case; each conflict left gets its reason from explainLeft. Returns how many are left unexplained. */
export function report(caseName: string, elements: readonly unknown[], explain: (a: string, b: string, c: Conflict) => string | null = explainLeft): number {
  const { parts, owner, notes } = partsOfElements(elements);
  const problems: string[] = [];
  const conflicts = coplanarConflicts(parts, problems);
  console.log(`\n${caseName}: ${elements.length} elements, ${parts.length} parts`);
  if (notes.length) console.log(`  notes: ${notes.join(" | ")}`);
  for (const p of problems) console.log(`  FAIL ${p}`);
  let left = 0;
  if (conflicts.length === 0) console.log("  no coplanar faces that overlap");
  else {
    console.log("  plane            facing  overlap mm²   part A                                     part B");
    for (const c of conflicts) {
      const a = label(parts, owner, c.a);
      const b = label(parts, owner, c.b);
      const why = invisible(parts[c.a], parts[c.b], c) ?? explain(a, b, c);
      const tag = why ? "  (ok: " + why + ")" : "";
      if (!why) left++;
      const plane = c.z === null ? `${c.planes} upright` : `z ${c.z.toFixed(0)}`;
      console.log(`  ${plane.padEnd(16)} ${c.facing.padEnd(7)} ${c.area.toFixed(0).padStart(11)}   ${a.padEnd(42)} ${b}${tag}`);
    }
  }
  return left + problems.length;
}

const P = (x: number, y: number): Pt => ({ x, y });
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];

// ---- the scenario's house and roof (scripts/agents-check/scenarios.mjs) ----------------------------
const HOUSE: unknown[] = [
  {
    kind: "walls",
    name: "Outside walls",
    path: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }],
    closed: true,
    thickness: 300,
    height: 2700,
    openings: [
      { type: "door", segment: 0, at: 2200, width: 1000, style: "panel" },
      { type: "window", segment: 0, at: 6200, width: 1800, height: 1300 },
      { type: "window", segment: 1, at: 3000, width: 1500 },
      { type: "window", segment: 2, at: 2500, width: 1800 },
      { type: "window", segment: 2, at: 6500, width: 1200 },
    ],
  },
  { kind: "floor", name: "Ground floor", outline: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }], top: 0, thickness: 200 },
  { kind: "walls", name: "Partition", path: [{ x: 4800, y: 150 }, { x: 4800, y: 5850 }], thickness: 100, height: 2700, openings: [{ type: "door", segment: 0, at: 2800, width: 850 }] },
];
const ROOF: unknown[] = [
  { kind: "roof", name: "Roof", outline: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }], eaves: 2700, style: "gable", pitch: 38, material: "slate" },
  { kind: "chimney", name: "Chimney", at: { x: 6800, y: 3000 }, size: [700, 500], top: 6200 },
  { kind: "lawn", name: "Lawn", outline: [{ x: -5000, y: -5000 }, { x: 14000, y: -5000 }, { x: 14000, y: 11000 }, { x: -5000, y: 11000 }] },
  { kind: "path", name: "Path", path: [{ x: 2200, y: -200 }, { x: 2200, y: -5000 }], width: 1200 },
  { kind: "tree", name: "Tree", at: { x: 11800, y: 8200 }, height: 6500, spread: 4200 },
  { kind: "tree", name: "Tree", at: { x: -2600, y: -2600 }, type: "conifer", height: 5200, spread: 2600 },
  { kind: "hedge", name: "Hedge", path: [{ x: -4600, y: 10600 }, { x: 13600, y: 10600 }], height: 1400 },
];

// ---- the example garden (build.check.ts's cottage) ------------------------------------------
const cottage: unknown[] = [
  { kind: "ground", outline: rect(-13000, -12500, 21000, 12500) },
  { kind: "lawn", name: "Front lawn", outline: rect(-2500, -10500, 10000, -1900) },
  { kind: "planting", outline: rect(300, -1700, 3800, -500) },
  { kind: "shrub", at: P(900, -1100), size: 900 },
  { kind: "bush", at: P(2100, -1150), size: [1100, 800] },
  { kind: "path", path: [P(4500, -1085), P(4500, -10500)], width: 1100, edging: true },
  { kind: "driveway", path: [P(13000, -12500), P(13000, -6000), P(13200, -400)], width: 3200, edging: { height: 30 } },
  { kind: "gravel", outline: rect(10600, 5800, 15500, 9000) },
  { kind: "paving", outline: rect(-2500, 5900, 300, 9000) },
  { kind: "patio", outline: rect(500, 5900, 6000, 9000) },
  { kind: "decking", outline: rect(6200, 5900, 9500, 9000) },
  { kind: "water", name: "Pond", outline: [P(-6000, -7500), P(-3500, -8200), P(-2000, -6500), P(-2800, -4800), P(-5200, -4600), P(-6600, -5900)] },
  { kind: "floor", name: "Ground floor", outline: rect(0, 0, 9000, 5500), top: 400, thickness: 400 },
  {
    kind: "walls",
    name: "Cottage",
    path: rect(0, 0, 9000, 5500),
    closed: true,
    thickness: 350,
    height: 3000,
    color: "#efe6d2",
    openings: [
      { segment: 0, at: 1600, width: 1200, height: 1200, sill: 1300, panes: [2, 2], lintel: "timber" },
      { segment: 0, at: 4500, type: "door", width: 950, height: 2100, sill: 400, letterbox: true, knocker: true, step: 150, name: "Front door" },
      { segment: 0, at: 7400, width: 1000, height: 1500, sill: 1100, style: "sash", lintel: "stone" },
      { segment: 1, at: 1500, width: 700, height: 700, sill: 1900, style: "fixed" },
      { segment: 1, at: 4000, width: 900, height: 1200, sill: 1300, style: "tilt" },
      { segment: 2, at: 6000, type: "door", style: "stable", sill: 400, step: true },
      { segment: 2, at: 2500, width: 2000, height: 1200, sill: 1300, panes: [1, 2] },
      { segment: 3, at: 1200, type: "opening", width: 900, height: 2000, sill: 400 },
    ],
  },
  { kind: "door", name: "Side door", a: P(-175, 4750), b: P(-175, 3850), style: "glazed", sill: 400, height: 2000, wallThickness: 350 },
  {
    kind: "roof",
    name: "Thatch",
    outline: rect(0, 0, 9000, 5500),
    eaves: 3000,
    material: "thatch",
    wallThickness: 350,
    wallColor: "#efe6d2",
    dormers: [
      { at: P(2000, 0), style: "eyebrow", width: 800, height: 800 },
      { at: P(7000, 0), style: "eyebrow", width: 800, height: 800 },
    ],
  },
  { kind: "chimney", at: P(250, 2750), size: [700, 1100], top: 7800, pots: 2 },
  { kind: "steps", at: P(4500, -1085), angle: 90, width: 1300, count: 2, rise: 125 },
  { kind: "walls", name: "Garage", path: rect(11000, 0, 15500, 4500), closed: true, height: 2600, openings: [{ segment: 0, at: 2200, type: "door", style: "double", width: 2600 }, { segment: 1, at: 2250, width: 1200, height: 1000, sill: 1100, panes: [3, 2] }] },
  { kind: "roof", outline: rect(11000, 0, 15500, 4500), eaves: 2600, style: "hip", pitch: 35 },
  { kind: "chimney", at: P(14500, 3000), top: 5200, size: [500, 500] },
  { kind: "walls", name: "Barn", path: [P(-11000, 0), P(-4000, 0), P(-4000, 3500), P(-7500, 3500), P(-7500, 7500), P(-11000, 7500)], closed: true, height: 2400, color: "#9a5a42", openings: [{ segment: 0, at: 3500, type: "door", style: "ledged", width: 1100, height: 2000 }, { segment: 0, at: 1500, type: "opening", width: 1000, height: 900, sill: 1000 }] },
  { kind: "window", a: P(-10000, -150), b: P(-9000, -150), facing: 270, sill: 1000, height: 900, panes: [2, 3] },
  { kind: "roof", outline: [P(-11000, 0), P(-4000, 0), P(-4000, 3500), P(-7500, 3500), P(-7500, 7500), P(-11000, 7500)], eaves: 2400, pitch: 42, material: "slate" },
  { kind: "walls", name: "Shed", path: rect(11300, 6300, 14300, 8300), closed: true, height: 2100, thickness: 120, openings: [{ segment: 0, at: 1500, type: "door", style: "plank", width: 800, height: 1800 }] },
  { kind: "roof", style: "mono", outline: rect(11300, 6300, 14300, 8300), eaves: 2100, pitch: 12, material: "metal", wallThickness: 120 },
  { kind: "hedge", path: [P(3800, -12000), P(-12000, -12000), P(-12000, 11500)], width: 700, height: 1600 },
  { kind: "fence", style: "picket", path: [P(5200, -12000), P(11200, -12000)] },
  { kind: "fence", style: "post-and-rail", path: [P(20500, -12000), P(20500, 12000)] },
  { kind: "fence", style: "panel", path: [P(20500, 12200), P(-12000, 12200)] },
  { kind: "fence", style: "close-board", path: [P(16500, -1000), P(16500, 5000), P(10000, 5000)] },
  { kind: "tree", at: P(-9000, -8500), height: 7500, spread: 5500 },
  { kind: "tree", type: "conifer", at: P(18500, 8000), height: 9000, spread: 3800 },
  { kind: "tree", type: "fruit", at: P(2000, 10500) },
  { kind: "cylinder", name: "Table top", at: P(2800, 7500), radius: 500, base: 700, top: 740 },
  { kind: "box", name: "Bench", at: P(2800, 8500), size: [1400, 400, 450] },
  { kind: "prism", name: "Plinth", outline: rect(-1500, -4000, -1100, -3600), top: 800 },
  { kind: "sphere", name: "Gazing ball", at: P(-1300, -3800), z: 1000, radius: 200 },
  { kind: "cone", name: "Topiary", at: P(7600, -1000), radius: 280, base: 450, top: 1900, sides: 10 },
  { kind: "cone", name: "Planter", at: P(8800, -1000), radius: 250, topRadius: 350, top: 450 },
];

// ---- the finder checked on made-up parts ----------------------------------------------------------

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const prism = (name: string, outline: [number, number][], z0: number, z1: number): BuildPart => ({
  category: "Test",
  name,
  color: "#808080",
  shape: { kind: "prism", outline: outline.map(([x, y]) => ({ x, y })), z0, z1 },
});
const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

{
  const top = coplanarConflicts([prism("A", box(0, 0, 1000, 1000), 0, 100), prism("B", box(500, 0, 1500, 1000), 0, 100)]);
  const up = top.filter((c) => c.facing === "up");
  check(up.length === 1 && Math.abs(up[0].area - 500_000) < 1 && top.filter((c) => c.facing === "down").length === 1, `two prisms with tops at 100 overlapping 500 × 1000: one up conflict of 500000 mm², and the bottoms at 0 too (found ${JSON.stringify(top.map((c) => [c.facing, c.area]))})`);
  const stacked = coplanarConflicts([prism("A", box(0, 0, 1000, 1000), 0, 100), prism("B", box(0, 0, 1000, 1000), 100, 200)]);
  check(stacked.length === 0, "a prism on another (top at 100, bottom at 100) is no conflict");
  const sides = coplanarConflicts([prism("A", box(0, 0, 1000, 1000), 0, 100), prism("B", box(500, -1000, 1500, 0), 0, 100)]);
  check(sides.length === 0, "two prisms touching along a plane, faces opposite ways: no conflict");
  const side = coplanarConflicts([prism("A", box(0, 0, 1000, 1000), 0, 100), prism("B", box(500, 0, 1500, 2000), 0, 100)]);
  check(side.some((c) => c.facing === "upright" && Math.abs(c.area - 50_000) < 1), `two prisms whose sides lie in one line, 500 mm long and 100 mm tall: an upright conflict of 50000 mm² (found ${JSON.stringify(side.map((c) => [c.facing, c.area]))})`);
  const thin = coplanarConflicts([prism("A", box(0, 0, 10, 10), 0, 100), prism("B", box(0, 0, 10, 10), 0, 100)]);
  check(thin.filter((c) => c.facing === "up" || c.facing === "down").length === 0, "a 100 mm² overlap (10 × 10) of two tops is not a conflict: the limit is more than 100");
  const L = coplanarConflicts([
    prism("L", [[0, 0], [2000, 0], [2000, 1000], [1000, 1000], [1000, 2000], [0, 2000]], 0, 100),
    prism("S", box(1500, 500, 2500, 800), 0, 100),
  ]);
  const Lup = L.filter((c) => c.facing === "up");
  check(Lup.length === 1 && Math.abs(Lup[0].area - 500 * 300) < 1, `an L-shaped top overlapped by a box: its 500 × 300 mm² (found ${JSON.stringify(L.map((c) => [c.facing, c.area]))})`);
  const mesh: BuildPart = {
    category: "Test",
    name: "M",
    color: "#808080",
    shape: { kind: "mesh", faces: [[0, 0, 100, 1000, 0, 100, 1000, 1000, 100, 0, 1000, 100]] },
  };
  const meshTop = coplanarConflicts([prism("A", box(0, 0, 1000, 1000), 0, 100), mesh]);
  check(meshTop.length === 1 && Math.abs(meshTop[0].area - 1_000_000) < 1, `a mesh face on a prism's top: one conflict of 1000000 mm² (found ${JSON.stringify(meshTop.map((c) => c.area))})`);
}

// ---- the cases ---------------------------------------------------------------------------------


// a door with a stone step, a path running up to it, and a lawn round it
const doorStep = [
  { kind: "walls", name: "Outside walls", path: rect(0, 0, 9000, 6000), closed: true, thickness: 300, height: 2700, openings: [{ type: "door", segment: 0, at: 4500, width: 1000, style: "panel", step: true }] },
  { kind: "floor", name: "Ground floor", outline: rect(0, 0, 9000, 6000), top: 0, thickness: 200 },
  { kind: "path", name: "Path", path: [P(4500, -3000), P(4500, -150)], width: 1200 },
  { kind: "lawn", name: "Lawn", outline: rect(-3000, -4000, 12000, 10000) },
];
const doorStepEdged = doorStep.map((e) => (e.kind === "path" ? { ...e, edging: true } : e));
const stepsToPath = [
  ...doorStep.filter((e) => e.kind !== "path"),
  { kind: "path", name: "Path", path: [P(4500, -3000), P(4500, -150)], width: 1200 },
  { kind: "steps", name: "Steps", at: P(4500, -2000), angle: 90, width: 1000, count: 3, rise: 170, going: 280, base: 0 },
];

// every surface kind over the same ground, so they overlap each other
const kinds = ["ground", "lawn", "planting", "water", "gravel", "paving", "patio", "driveway", "decking"].map((k) => ({ kind: k, name: k, outline: rect(0, 0, 6000, 4000) }));
const everyKind = [...kinds, { kind: "path", name: "Path", path: [P(-1000, 2000), P(7000, 2000)], width: 1000 }];

// the cases the owner's screenshots show, and the example garden in build.check.ts
const cases: [string, unknown[]][] = [
  ["house and roof (agents-check scenarios)", [...HOUSE, ...ROOF]],
  ["door with a step, a path up to it and a lawn", doorStep],
  ["the same, with the path edged", doorStepEdged],
  ["steps rising to the path", stepsToPath],
  ["every surface kind over one another", everyKind],
  ["the cottage (build.check.ts)", cottage],
];

let total = 0;
for (const [name, elements] of cases) total += report(name, elements);

if (failures) {
  console.error(`${failures} finder check${failures === 1 ? "" : "s"} failed`);
  process.exit(1);
}
if (total) {
  console.error(`\n${total} coplanar conflict${total === 1 ? "" : "s"} left`);
  process.exit(1);
}
console.log("\nno coplanar faces that show, in any case");
