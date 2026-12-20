// The openings Revit cuts for its doors and windows, read from the IFC text rvt-rs writes for a Revit
// model (rvtModel.ts's modelToIfcStep): each IFCOPENINGELEMENT's rectangle profile and its depth,
// placed through its local placements; the IFCRELVOIDSELEMENT that names its wall and the
// IFCRELFILLSELEMENT that names its door or window. The IFC text is read as STEP, one entity a line.
// Its lengths are metres; the outlines returned here are mm, world z up, as rvtBuilding.ts's bodies are.
//
// Also the test whether a wall body already has the hole a door or window stands in: rays along the
// wall's normal through the opening's box, counted against the wall body's triangles (holeRays), and
// the cut of a wall body that has none (cutBodyWall), by csg.ts's subtraction.

import { subtractMeshes } from "@rodeo.build/vwx/csg";
import type { Body } from "@rodeo.build/vwx/building";
import { flatFaces, NO_WASM, triangleRows, type FlatFaces } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A STEP argument: a number, a string, an entity reference (#id), an enumeration (.NAME.), $ (null), or a list. */
type StepArg = number | string | null | { ref: number } | { enum: string } | StepArg[] | { typed: string; value: StepArg };

interface StepEntity {
  type: string;
  args: StepArg[];
}

/** The entities of an IFC STEP text by their numbers. */
export function parseStep(text: string): Map<number, StepEntity> {
  const out = new Map<number, StepEntity>();
  const line = /^#(\d+)=([A-Z0-9_]+)\((.*)\);\s*$/;
  for (const raw of text.split("\n")) {
    const m = line.exec(raw);
    if (!m) continue;
    const [, id, type, body] = m;
    const p = { s: body, i: 0 };
    // a line this reader can't take is left out (an opening that needs it is then skipped, not the import stopped)
    try {
      out.set(Number(id), { type, args: argList(p, false) });
    } catch {
      continue;
    }
  }
  return out;
}

/** The arguments of an entity, from its position in its text: the list inside its parentheses. */
function argList(p: { s: string; i: number }, nested: boolean): StepArg[] {
  const out: StepArg[] = [];
  if (nested) p.i++; // the opening (
  while (p.i < p.s.length) {
    skipSpace(p);
    const c = p.s[p.i];
    if (c === ")") {
      p.i++;
      return out;
    }
    if (c === ",") {
      p.i++;
      continue;
    }
    out.push(argValue(p));
  }
  return out;
}

function skipSpace(p: { s: string; i: number }): void {
  while (p.i < p.s.length && p.s[p.i] === " ") p.i++;
}

function argValue(p: { s: string; i: number }): StepArg {
  skipSpace(p);
  const c = p.s[p.i];
  if (c === "(") return argList(p, true);
  if (c === "$") {
    p.i++;
    return null;
  }
  if (c === "*") {
    p.i++;
    return null;
  }
  if (c === "'") {
    // a quote inside a string is written twice ('Children''s Bedroom')
    let value = "";
    let j = p.i + 1;
    for (;;) {
      const end = p.s.indexOf("'", j);
      if (end < 0) throw new Error("STEP string not closed");
      value += p.s.slice(j, end);
      if (p.s[end + 1] === "'") {
        value += "'";
        j = end + 2;
        continue;
      }
      p.i = end + 1;
      return value;
    }
  }
  if (c === "#") {
    const m = /^#(\d+)/.exec(p.s.slice(p.i));
    p.i += m![0].length;
    return { ref: Number(m![1]) };
  }
  if (c === ".") {
    const end = p.s.indexOf(".", p.i + 1);
    // no closing dot: the position would go back to the start of the text and read it forever
    if (end < 0) throw new Error("STEP enumeration not closed");
    const value = p.s.slice(p.i + 1, end);
    p.i = end + 1;
    return { enum: value };
  }
  // a number, or a typed value such as IFCLENGTHMEASURE(0.8)
  const m = /^(-?[0-9.Ee+-]+)|^([A-Z][A-Z0-9_]*)\(/.exec(p.s.slice(p.i));
  if (!m) throw new Error(`STEP argument not read at ${p.i}: ${p.s.slice(p.i, p.i + 20)}`);
  if (m[1] !== undefined) {
    p.i += m[1].length;
    return Number(m[1]);
  }
  p.i += m[2].length;
  return { typed: m[2], value: argList(p, true)[0] ?? null };
}

type Vec3 = [number, number, number];

/** A local frame in world coordinates (metres): origin and three unit axes. */
interface Frame {
  o: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
}

const WORLD: Frame = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return scale(a, 1 / l);
};

/** A point (x, y, z) of a frame's local coordinates, in world coordinates. */
function toWorld(f: Frame, p: Vec3): Vec3 {
  return add(f.o, add(add(scale(f.x, p[0]), scale(f.y, p[1])), scale(f.z, p[2])));
}

/** A child frame given in its parent's coordinates (origin and axis directions), as a frame in the coordinates the parent is in, with unit axes. */
function framePoints(parent: Frame, child: Frame): Frame {
  const o = toWorld(parent, child.o);
  const axis = (a: Vec3): Vec3 => unit(sub(toWorld(parent, add(child.o, a)), o));
  return { o, x: axis(child.x), y: axis(child.y), z: axis(child.z) };
}

/** The entity a reference names, or throw: a STEP text with a dangling reference is not read. */
function get(ents: Map<number, StepEntity>, arg: StepArg | undefined, want?: string): StepEntity {
  if (!arg || typeof arg !== "object" || !("ref" in arg)) throw new Error("STEP reference expected");
  const e = ents.get(arg.ref);
  if (!e || (want && e.type !== want)) throw new Error(`STEP #${(arg as { ref: number }).ref} is not ${want ?? "an entity"}`);
  return e;
}

const nums = (a: StepArg | undefined): number[] => (Array.isArray(a) ? a.map((x) => Number(x)) : []);

/** A cartesian point's coordinates (z 0 when two-dimensional). */
function point(ents: Map<number, StepEntity>, arg: StepArg | undefined): Vec3 {
  const [x, y, z] = nums(get(ents, arg, "IFCCARTESIANPOINT").args[0] as StepArg);
  return [x ?? 0, y ?? 0, z ?? 0];
}

/** A direction's components. */
function direction(ents: Map<number, StepEntity>, arg: StepArg | undefined): Vec3 {
  const [x, y, z] = nums(get(ents, arg, "IFCDIRECTION").args[0] as StepArg);
  return unit([x ?? 0, y ?? 0, z ?? 0]);
}

/** A 3D placement (location, axis, ref direction) as a frame in its parent's coordinates. */
function placement3(ents: Map<number, StepEntity>, arg: StepArg | undefined): Frame {
  const e = get(ents, arg, "IFCAXIS2PLACEMENT3D");
  const o = point(ents, e.args[0]);
  const z = e.args[1] ? direction(ents, e.args[1]) : [0, 0, 1];
  let x: Vec3 = e.args[2] ? direction(ents, e.args[2]) : [1, 0, 0];
  // the ref direction made perpendicular to the axis, as IFC takes it
  x = unit(sub(x, scale(z as Vec3, dot(x, z as Vec3))));
  return { o, x, y: cross(z as Vec3, x), z: z as Vec3 };
}

/** A 2D placement (location, ref direction) in a profile's plane: the location and the x axis. */
function placement2(ents: Map<number, StepEntity>, arg: StepArg | undefined): { o: [number, number]; x: [number, number] } {
  const e = get(ents, arg, "IFCAXIS2PLACEMENT2D");
  const [ox, oy] = nums(get(ents, e.args[0], "IFCCARTESIANPOINT").args[0] as StepArg);
  const r = e.args[1] ? nums(get(ents, e.args[1], "IFCDIRECTION").args[0] as StepArg) : [1, 0];
  const l = Math.hypot(r[0], r[1]) || 1;
  return { o: [ox ?? 0, oy ?? 0], x: [r[0] / l, r[1] / l] };
}

/** The deepest chain of local placements read: a loop of references (or a made-up chain) stops here rather than running away. */
const MAX_PLACEMENT_DEPTH = 500;

/** The frame of a local placement: its own placement in its parent's (the chain up to the building's). */
function localFrame(ents: Map<number, StepEntity>, arg: StepArg | undefined, memo: Map<number, Frame>, depth = 0): Frame {
  if (!arg || typeof arg !== "object" || !("ref" in arg)) return WORLD;
  const known = memo.get(arg.ref);
  if (known) return known;
  if (depth > MAX_PLACEMENT_DEPTH) throw new Error("IFC placements nest too deep");
  const e = get(ents, arg, "IFCLOCALPLACEMENT");
  const parent = localFrame(ents, e.args[0], memo, depth + 1);
  const own = placement3(ents, e.args[1]);
  const f = framePoints(parent, own);
  memo.set(arg.ref, f);
  return f;
}

/** One IFC opening: its outline in world mm, its filled door or window and the wall it cuts. */
export interface IfcOpening {
  /** the opening's STEP number */
  step: number;
  /** the Element ID its name ends with (the door's or window's, as rvt-rs names it) */
  element: string;
  /** the wall it voids, by its Element ID (the number its name ends with), or "" when there is none */
  host: string;
  /** the door or window it is filled by, by its Element ID, or "" when there is none */
  filling: string;
  /** the opening's profile: its X and Y dimensions and its depth (the extrusion), mm */
  xDim: number;
  yDim: number;
  depth: number;
  /** the profile's axes and the extrusion's, in world coordinates (unit vectors) */
  xAxis: Vec3;
  yAxis: Vec3;
  zAxis: Vec3;
  /** its centre, mm, and its eight corners, mm (the profile at the foot and the top) */
  centre: Vec3;
  corners: Vec3[];
}

const elementOf = (name: string): string => {
  const parts = name.split(":");
  const last = parts[parts.length - 1]?.trim() ?? "";
  return /^\d+$/.test(last) ? last : "";
};

/**
 * The IFC openings of an IFC STEP text, each with its host and its filling, and how many were not read
 * (an opening whose shape is not a rectangle extruded, or whose references are missing). Mm, world z up.
 */
export function ifcOpenings(text: string): { openings: IfcOpening[]; skipped: number } {
  const routed = wasm.call(45, [text]);
  return routed === NO_WASM ? ifcOpeningsTs(text) : (routed as { openings: IfcOpening[]; skipped: number });
}

/** ifcOpenings in TypeScript (the module's fallback, and what it is checked against). */
export function ifcOpeningsTs(text: string): { openings: IfcOpening[]; skipped: number } {
  const ents = parseStep(text);
  const memo = new Map<number, Frame>();
  const hostOf = new Map<number, number>();
  const fillOf = new Map<number, number>();
  for (const e of ents.values()) {
    if (e.type === "IFCRELVOIDSELEMENT" && e.args[4] && typeof e.args[4] === "object" && "ref" in e.args[4] && e.args[5] && typeof e.args[5] === "object" && "ref" in e.args[5]) {
      hostOf.set(e.args[5].ref, e.args[4].ref);
    }
    if (e.type === "IFCRELFILLSELEMENT" && e.args[4] && typeof e.args[4] === "object" && "ref" in e.args[4] && e.args[5] && typeof e.args[5] === "object" && "ref" in e.args[5]) {
      fillOf.set(e.args[4].ref, e.args[5].ref);
    }
  }
  const name = (id: number | undefined): string => {
    const n = id === undefined ? undefined : ents.get(id)?.args[2];
    return typeof n === "string" ? elementOf(n) : "";
  };
  const out: IfcOpening[] = [];
  let skipped = 0;
  for (const [step, e] of ents) {
    if (e.type !== "IFCOPENINGELEMENT") continue;
    let found: IfcOpening;
    try {
      const shape = get(ents, e.args[6], "IFCPRODUCTDEFINITIONSHAPE");
      const rep = get(ents, Array.isArray(shape.args[2]) ? shape.args[2][0] : null, "IFCSHAPEREPRESENTATION");
      const item = get(ents, Array.isArray(rep.args[3]) ? rep.args[3][0] : null, "IFCEXTRUDEDAREASOLID");
      const profile = get(ents, item.args[0], "IFCRECTANGLEPROFILEDEF");
      const xDim = Number(profile.args[3]);
      const yDim = Number(profile.args[4]);
      const depth = Number(item.args[3]);
      // the object's frame, then the solid's and the profile's inside it
      const objectFrame = localFrame(ents, e.args[5], memo);
      const solid = framePoints(objectFrame, placement3(ents, item.args[1]));
      const p2 = profile.args[2] ? placement2(ents, profile.args[2]) : { o: [0, 0] as [number, number], x: [1, 0] as [number, number] };
      const extrude = direction(ents, item.args[2]);
      const dir = unit(toWorld({ ...solid, o: [0, 0, 0] }, extrude));
      const xAxis = unit(add(scale(solid.x, p2.x[0]), scale(solid.y, p2.x[1])));
      const yAxis = unit(cross(dir, xAxis));
      const centre0 = toWorld(solid, [p2.o[0], p2.o[1], 0]);
      found = buildOpening(step, { xDim, yDim, depth, xAxis, yAxis, dir, centre0 });
    } catch {
      skipped++;
      continue;
    }
    out.push(found);
  }
  return { openings: out, skipped };

  function buildOpening(
    step: number,
    g: { xDim: number; yDim: number; depth: number; xAxis: Vec3; yAxis: Vec3; dir: Vec3; centre0: Vec3 },
  ): IfcOpening {
    const { xDim, yDim, depth, xAxis, yAxis, dir, centre0 } = g;
    const corners: Vec3[] = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const h of [0, 1]) {
          const base = add(centre0, add(scale(xAxis, (sx * xDim) / 2), scale(yAxis, (sy * yDim) / 2)));
          corners.push(scale(add(base, scale(dir, h * depth)), 1000));
        }
    const mean = corners.reduce((s, c) => add(s, c), [0, 0, 0] as Vec3);
    return {
      step,
      element: name(step),
      host: name(hostOf.get(step)),
      filling: name(fillOf.get(step)),
      xDim: xDim * 1000,
      yDim: yDim * 1000,
      depth: depth * 1000,
      xAxis,
      yAxis,
      zAxis: dir,
      centre: scale(mean, 1 / 8),
      corners,
    };
  }
}

// ---- holes in wall bodies -------------------------------------------------------------------------
//
// A wall drawn as a body (a solid shape: rvt-rs's glTF body, not a Rodeo wall) is cut by its doors
// and windows only where its body has no hole already. The wall's frame is the one rvtBuilding.ts
// gives a Rodeo wall: its middle line along the longer side of its box, its thickness the Thickness
// parameter (else the narrow side). Lengths are mm; a triangle is nine numbers, as csg.ts takes them.

const FT = 304.8;
/** The margin a cut's box runs past the wall's faces, mm, so no cut face lies flush with a wall face. */
const CUT_MARGIN = 10;
/** The five rays of a hole test: the opening's middle and each quarter-point in from its corners. */
const RAYS = [
  [0.5, 0.5],
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
] as const;

/** A wall's frame in plan, mm: its start on the middle line, its unit direction u, its normal n, its length and thickness. */
export interface WallFrame {
  start: [number, number];
  u: [number, number];
  n: [number, number];
  len: number;
  thickness: number;
}

/** The frame of a wall that rvt-rs gives a box and a location (the same frame rvtBuilding.ts draws a Rodeo wall on), or null without them. */
export function wallFrameOf(e: { extrusion?: { width_feet: number; depth_feet: number } | null; location_feet?: [number, number, number] | null; rotation_radians?: number | null; property_set?: { properties: { name: string; value: { value: unknown } }[] } | null }): WallFrame | null {
  const ex = e.extrusion;
  const loc = e.location_feet;
  if (!ex || !loc) return null;
  const turn = e.rotation_radians ?? 0;
  const alongX = ex.width_feet >= ex.depth_feet;
  const len = Math.max(ex.width_feet, ex.depth_feet) * FT;
  const own = e.property_set?.properties.find((p) => p.name === "Thickness")?.value.value;
  const thickness = (typeof own === "number" && own > 0 ? own : Math.min(ex.width_feet, ex.depth_feet)) * FT;
  const u: [number, number] = alongX ? [Math.cos(turn), Math.sin(turn)] : [-Math.sin(turn), Math.cos(turn)];
  const cx = loc[0] * FT;
  const cy = loc[1] * FT;
  return { start: [cx - (u[0] * len) / 2, cy - (u[1] * len) / 2], u, n: [-u[1], u[0]], len, thickness };
}

/** A box in a wall's frame: along, across and up, mm. */
export interface WallBox {
  a0: number;
  a1: number;
  n0: number;
  n1: number;
  z0: number;
  z1: number;
}

/**
 * The box a door or window stands in, in its wall's frame: its body's corners within the wall's thickness
 * (its frame, not the trim on the faces), as rvtBuilding.ts takes an opening's. Null when no corner lies
 * within the thickness.
 */
export function openingBoxIn(frame: WallFrame, faces: readonly number[][]): WallBox | null {
  let a0 = Infinity;
  let a1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const f of faces)
    for (let k = 0; k < f.length; k += 3) {
      const dx = f[k] - frame.start[0];
      const dy = f[k + 1] - frame.start[1];
      const along = dx * frame.u[0] + dy * frame.u[1];
      const across = dx * frame.n[0] + dy * frame.n[1];
      if (Math.abs(across) <= frame.thickness / 2 + 1) {
        a0 = Math.min(a0, along);
        a1 = Math.max(a1, along);
        z0 = Math.min(z0, f[k + 2]);
        z1 = Math.max(z1, f[k + 2]);
      }
    }
  if (!(a1 > a0 && z1 > z0)) return null;
  const h = frame.thickness / 2 + CUT_MARGIN;
  return { a0, a1, n0: -h, n1: h, z0, z1 };
}

/**
 * The box an IFC opening cuts in its wall, in the wall's frame: its corners projected on the wall's
 * line, normal and up. Where its depth covers the wall's thickness the box runs across the whole wall
 * (plus the margin), so no skin of the wall is left in the hole; a shallower opening cuts its own depth.
 */
export function outlineIn(frame: WallFrame, o: IfcOpening): WallBox {
  let a0 = Infinity;
  let a1 = -Infinity;
  let n0 = Infinity;
  let n1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const c of o.corners) {
    const dx = c[0] - frame.start[0];
    const dy = c[1] - frame.start[1];
    const along = dx * frame.u[0] + dy * frame.u[1];
    const across = dx * frame.n[0] + dy * frame.n[1];
    a0 = Math.min(a0, along);
    a1 = Math.max(a1, along);
    n0 = Math.min(n0, across);
    n1 = Math.max(n1, across);
    z0 = Math.min(z0, c[2]);
    z1 = Math.max(z1, c[2]);
  }
  const h = frame.thickness / 2 + CUT_MARGIN;
  if (n1 - n0 >= frame.thickness - 1) {
    n0 = -h;
    n1 = h;
  }
  return { a0, a1, n0, n1, z0, z1 };
}

/**
 * A polygon face list as triangles, nine numbers each (fanned from its first corner). A face whose length is not a
 * whole number of corners is left out: the fan would push undefined for the numbers it lacks.
 */
export function triangulate(faces: readonly number[][]): number[] {
  const out: number[] = [];
  for (const f of faces) {
    if (f.length % 3 !== 0) continue;
    const n = f.length / 3;
    for (let k = 1; k + 1 < n; k++) out.push(f[0], f[1], f[2], f[3 * k], f[3 * k + 1], f[3 * k + 2], f[3 * k + 3], f[3 * k + 4], f[3 * k + 5]);
  }
  return out;
}

/** triangulate for a body's faces held flat: the same triangles, read straight from its xyz and starts. */
export function triangulateBody(b: FlatFaces): number[] {
  const { xyz, starts } = b;
  const out: number[] = [];
  for (let i = 0; i + 1 < starts.length; i++) {
    const at = starts[i];
    const len = starts[i + 1] - at;
    if (len % 3 !== 0) continue;
    const n = len / 3;
    for (let k = 1; k + 1 < n; k++) out.push(xyz[at], xyz[at + 1], xyz[at + 2], xyz[at + 3 * k], xyz[at + 3 * k + 1], xyz[at + 3 * k + 2], xyz[at + 3 * k + 3], xyz[at + 3 * k + 4], xyz[at + 3 * k + 5]);
  }
  return out;
}

/** The volume a closed triangle soup encloses, mm³ (negative when its faces point inward). */
export function signedVolume(tris: ArrayLike<number>): number {
  let v = 0;
  for (let k = 0; k + 8 < tris.length; k += 9)
    v += (tris[k] * (tris[k + 4] * tris[k + 8] - tris[k + 5] * tris[k + 7]) - tris[k + 1] * (tris[k + 3] * tris[k + 8] - tris[k + 5] * tris[k + 6]) + tris[k + 2] * (tris[k + 3] * tris[k + 7] - tris[k + 4] * tris[k + 6])) / 6;
  return v;
}

/**
 * Whether every edge of a triangle soup is shared by an even number of its triangles: a closed surface, or a
 * union of closed surfaces (rvt-rs's wall parts can be several boxes that overlap, each edge then shared by 4 or 8).
 */
export function isClosed(tris: ArrayLike<number>): boolean {
  const edges = new Map<string, number>();
  const key = (a: number, b: number, c: number, d: number, e: number, f: number): string => {
    const p = [a, b, c].map((x) => Math.round(x)).join(",");
    const q = [d, e, f].map((x) => Math.round(x)).join(",");
    return p < q ? `${p}|${q}` : `${q}|${p}`;
  };
  for (let k = 0; k + 8 < tris.length; k += 9) {
    for (const [a, b] of [
      [0, 3],
      [3, 6],
      [6, 0],
    ] as const) {
      const id = key(tris[k + a], tris[k + a + 1], tris[k + a + 2], tris[k + b], tris[k + b + 1], tris[k + b + 2]);
      edges.set(id, (edges.get(id) ?? 0) + 1);
    }
  }
  for (const n of edges.values()) if (n % 2 !== 0) return false;
  return edges.size > 0;
}

/** The wall box as a closed triangle soup (twelve triangles), in plan along u and n and up z. */
export function boxTriangles(frame: WallFrame, b: WallBox): number[] {
  const at = (a: number, nn: number, z: number): [number, number, number] => [frame.start[0] + frame.u[0] * a + frame.n[0] * nn, frame.start[1] + frame.u[1] * a + frame.n[1] * nn, z];
  const c = [
    at(b.a0, b.n0, b.z0),
    at(b.a1, b.n0, b.z0),
    at(b.a1, b.n1, b.z0),
    at(b.a0, b.n1, b.z0),
    at(b.a0, b.n0, b.z1),
    at(b.a1, b.n0, b.z1),
    at(b.a1, b.n1, b.z1),
    at(b.a0, b.n1, b.z1),
  ];
  const quads = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const out: number[] = [];
  for (const [p, q, r, s] of quads) {
    for (const [i, j, k] of [
      [p, q, r],
      [p, r, s],
    ]) out.push(...c[i], ...c[j], ...c[k]);
  }
  return out;
}

/**
 * The rays of a hole test through an opening's box: the number of wall triangles each crosses, one per
 * point (its middle, then the quarter points in from its corners), each ray along the wall's normal from
 * two thicknesses on one side to two on the other. A hole lets a ray through (0); a solid wall stops it.
 */
export function holeRays(tris: ArrayLike<number>, frame: WallFrame, box: WallBox): number[] {
  const { start, u, n, thickness } = frame;
  const out: number[] = [];
  for (const [fa, fz] of RAYS) {
    const a = box.a0 + (box.a1 - box.a0) * fa;
    const z = box.z0 + (box.z1 - box.z0) * fz;
    const o = [start[0] + u[0] * a - n[0] * 2 * thickness, start[1] + u[1] * a - n[1] * 2 * thickness, z];
    out.push(crossings(tris, o, [n[0], n[1], 0], 4 * thickness));
  }
  return out;
}

/** How many triangles a ray from o along d crosses between 0 and tMax (Moller-Trumbore). */
function crossings(tris: ArrayLike<number>, o: number[], d: number[], tMax: number): number {
  let count = 0;
  for (let k = 0; k + 8 < tris.length; k += 9) {
    const e1 = [tris[k + 3] - tris[k], tris[k + 4] - tris[k + 1], tris[k + 5] - tris[k + 2]];
    const e2 = [tris[k + 6] - tris[k], tris[k + 7] - tris[k + 1], tris[k + 8] - tris[k + 2]];
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-12) continue;
    const s = [o[0] - tris[k], o[1] - tris[k + 1], o[2] - tris[k + 2]];
    const uu = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
    if (uu < 0 || uu > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < 0 || uu + v > 1) continue;
    const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (t > 1e-6 && t < tMax) count++;
  }
  return count;
}

/** One door or window in a wall drawn as a body: its box in the wall's frame, and the box its hole is cut with. */
export interface OpeningInWall {
  /** the opening's box from its body (openingBoxIn) */
  box: WallBox;
  /** the box cut from the wall: the IFC outline's when there is one, else `box` across the whole thickness */
  cutter: WallBox;
  /** whether `cutter` came from the IFC opening */
  fromIfc: boolean;
}

/** What cutBodyWall did with each opening of a wall: already holed, cut, or left as it was (and why). */
export interface BodyWallCuts {
  bodies: Body[];
  /** openings whose body already has the hole: every ray through them passes */
  holed: number;
  /** holes cut, and of those the ones cut from an IFC outline */
  cut: number;
  fromIfc: number;
  /** openings the wall's body could not be cut for: the cut failed (open surfaces, too many triangles, or the test still stopped a ray after it) */
  failed: number;
  /** openings where some rays pass and others stop: the body is part open, so it is left alone */
  partly: number;
}

/**
 * A wall drawn as a body (`bodies`, mm, its faces as rvt-rs's glTF gives them) with each door or window
 * in it cut as a hole, where its body has none. An opening is solid when every ray through its box stops,
 * open when every ray passes, and part open when they disagree (left alone). The solid openings are cut
 * together, in one csg.ts subtraction of all their cutters from the body as it was drawn, and the rays
 * are tested again: when any solid opening still stops a ray, or the subtraction fails, none is cut and
 * the wall is drawn as it was. (Cutting one opening after another, on the last result, leaves stray faces:
 * csg.ts's output is not clean input for a second subtraction.)
 */
export function cutBodyWall(bodies: readonly Body[], frame: WallFrame, openings: readonly OpeningInWall[]): BodyWallCuts {
  const out: BodyWallCuts = { bodies: [...bodies], holed: 0, cut: 0, fromIfc: 0, failed: 0, partly: 0 };
  const parts = bodies.map((b) => triangulateBody(b));
  const solid: OpeningInWall[] = [];
  for (const o of openings) {
    const rays = holeRays(parts.flat(), frame, o.box);
    if (rays.every((r) => r === 0)) out.holed++;
    else if (rays.some((r) => r === 0)) out.partly++;
    else solid.push(o);
  }
  if (!solid.length) return out;
  const next = cutParts(bodies, parts, solid.flatMap((o) => boxTriangles(frame, o.cutter)));
  if (!next || solid.some((o) => holeRays(next.flatMap((b) => triangulateBody(b)), frame, o.box).some((r) => r !== 0))) {
    out.failed = solid.length;
    return out;
  }
  out.bodies = next;
  out.cut = solid.length;
  out.fromIfc = solid.filter((o) => o.fromIfc).length;
  return out;
}

/**
 * The bodies with a closed cutter (triangles, nine numbers each) taken out of every part it reaches, as cutBodyWall
 * does for a wall; null when a part can't be cut (open, or too big for csg.ts). Used for a floor's or roof's void.
 */
export function subtractFrom(bodies: readonly Body[], cutter: number[]): Body[] | null {
  return cutParts(bodies, bodies.map((b) => triangulateBody(b)), cutter);
}

/** Each body with the cutter taken from every part it reaches; null when a part can't be cut (open, or too big for csg.ts). */
function cutParts(bodies: readonly Body[], parts: readonly number[][], cutter: number[]): Body[] | null {
  const box = boundsOf(cutter);
  const next: Body[] = [];
  try {
    for (let k = 0; k < bodies.length; k++) {
      const body = bodies[k];
      const tris = parts[k];
      if (!tris.length || !reaches(boundsOf(tris), box)) {
        next.push(body);
        continue;
      }
      if (!isClosed(tris)) throw new CutFailed();
      const result = subtractMeshes(tris, [cutter]);
      if (!result) throw new CutFailed();
      const faces = triangleRows(result.triangles);
      if (faces.length) next.push({ ...body, ...flatFaces(faces) });
    }
  } catch (err) {
    if (err instanceof CutFailed) return null;
    throw err;
  }
  return next;
}

/** Raised inside cutParts when a part can't be cut: the whole wall is then left as it was. */
class CutFailed extends Error {}

/** The corners' extent of a triangle soup, per axis. */
function boundsOf(tris: ArrayLike<number>): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < tris.length; k++) {
    lo[k % 3] = Math.min(lo[k % 3], tris[k]);
    hi[k % 3] = Math.max(hi[k % 3], tris[k]);
  }
  return { lo, hi };
}

/** Whether two extents meet, within a millimetre. */
function reaches(a: { lo: number[]; hi: number[] }, b: { lo: number[]; hi: number[] }): boolean {
  return [0, 1, 2].every((c) => a.lo[c] <= b.hi[c] + 1 && b.lo[c] <= a.hi[c] + 1);
}
