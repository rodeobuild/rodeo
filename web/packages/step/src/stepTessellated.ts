// The tessellated geometry of a STEP file, read from its text (no OpenCascade). AP242 can give a shape as triangles
// rather than as a B-rep: a TESSELLATED_SOLID or TESSELLATED_SHELL holds its TESSELLATED faces, a COMPLEX_TRIANGULATED_FACE
// (or a TRIANGULATED_FACE) gives its corners as a COORDINATES_LIST and its triangles as strips and fans of corner numbers.
// occt-import-js meshes only the B-rep, so a file of tessellated geometry alone gives it nothing (checked on NIST's
// FTC 8 tessellated test file, nist_ftc_08_asme1_ap242-e1-tg.stp: no shape, refused). This module makes those faces
// into triangles in millimetres, and the same reader gives the 3D polylines of graphical PMI (TESSELLATED_CURVE_SET,
// POLYLINE) for stepPmi.ts. Values are read by a small parser of the argument text, so nested lists and references
// come out as the file wrote them.

import { NO_WASM } from "@rodeo.build/format";
import type { Statement } from "./stepLayers.ts";
import { wasm } from "./wasm.ts";

/** A reference to another entity, `#n`. */
export interface Ref {
  readonly ref: number;
}

/** One argument of an entity: a number, a string, `$` or `*` (null), a reference, an enumeration `.X.`, or a list. */
export type Value = number | string | null | Ref | { readonly enum: string } | readonly Value[];

/** A face's triangles, each as nine numbers (three corners, x, y, z), in millimetres in the file's frame; the face's entity number. */
export interface TessFace {
  readonly id: number;
  readonly triangles: number[][];
}

/** A placement: a rotation (nine numbers, row by row) and a translation (the same shape as stepAssembly.ts's Placement). */
interface Place {
  readonly r: readonly number[];
  readonly t: readonly number[];
}

/** The entity types that hold tessellated faces, a solid or a shell's. */
export const TESSELLATED_BODY = new Set(["TESSELLATED_SOLID", "TESSELLATED_SHELL"]);

/** The entity types that are a tessellated face (its corners and triangles). */
export const TESSELLATED_FACE = new Set(["COMPLEX_TRIANGULATED_FACE", "TRIANGULATED_FACE"]);

/**
 * The entity types that are a tessellated surface set: a surface of triangles with no face of its own. AP242 writes a
 * PMI surface (a datum's or a dimension's arrow) this way; a body's faces are TESSELLATED_FACEs instead.
 */
export const TESSELLATED_SURFACE = new Set(["COMPLEX_TRIANGULATED_SURFACE_SET", "TRIANGULATED_SURFACE_SET"]);

/** Whether an entity type is tessellated geometry a shape can be (a body or a face). */
export function isTessellatedBody(type: string): boolean {
  const b = wasm.call(56, type);
  return b === NO_WASM ? isTessellatedBodyTs(type) : (b as boolean);
}

/** isTessellatedBody in TypeScript (the reference the module is checked against). */
export function isTessellatedBodyTs(type: string): boolean {
  return TESSELLATED_BODY.has(type);
}

const SKIP = /\s*/y;
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][-+]?\d+)?/y;
const STRING = /'((?:[^']|'')*)'/y;
const REFERENCE = /#(\d+)/y;
const ENUM = /\.([A-Z_]+)\./y;

/** The reading position in an argument text. */
interface Cursor {
  i: number;
}

function skipSpace(s: string, p: Cursor): void {
  SKIP.lastIndex = p.i;
  SKIP.exec(s);
  p.i = SKIP.lastIndex;
}

/** One value at the cursor: a list, a string, a reference, an enumeration, null, or a number (an unknown character is stepped over as null). */
function valueAt(s: string, p: Cursor): Value {
  skipSpace(s, p);
  const c = s[p.i];
  if (c === "(") {
    p.i++;
    const list: Value[] = [];
    for (;;) {
      skipSpace(s, p);
      if (p.i >= s.length) break;
      if (s[p.i] === ")") {
        p.i++;
        break;
      }
      const before = p.i;
      list.push(valueAt(s, p));
      skipSpace(s, p);
      if (s[p.i] === ",") p.i++;
      else if (p.i === before) p.i++;
    }
    return list;
  }
  if (c === "'") {
    STRING.lastIndex = p.i;
    const m = STRING.exec(s);
    if (!m) {
      p.i = s.length;
      return null;
    }
    p.i = STRING.lastIndex;
    return (m[1] ?? "").replace(/''/g, "'");
  }
  if (c === "#") {
    REFERENCE.lastIndex = p.i;
    const m = REFERENCE.exec(s);
    if (m) {
      p.i = REFERENCE.lastIndex;
      return { ref: Number(m[1]) };
    }
  }
  if (c === ".") {
    ENUM.lastIndex = p.i;
    const m = ENUM.exec(s);
    if (m) {
      p.i = ENUM.lastIndex;
      return { enum: m[1] ?? "" };
    }
  }
  if (c === "$" || c === "*") {
    p.i++;
    return null;
  }
  NUMBER.lastIndex = p.i;
  const m = NUMBER.exec(s);
  if (m) {
    p.i = NUMBER.lastIndex;
    return Number(m[0]);
  }
  p.i++;
  return null;
}

/** An entity's arguments as values, in order: the text between its outer parentheses, read as the file wrote it. */
export function valuesOf(args: string): Value[] {
  const p: Cursor = { i: 0 };
  const out: Value[] = [];
  for (;;) {
    skipSpace(args, p);
    if (p.i >= args.length) break;
    out.push(valueAt(args, p));
    skipSpace(args, p);
    if (args[p.i] === ",") p.i++;
    else if (p.i < args.length) break;
  }
  return out;
}

/** The entity a value refers to, if it is a reference to one the file holds. */
function entityOf(ents: ReadonlyMap<number, Statement>, v: Value | undefined): Statement | undefined {
  return v !== undefined && typeof v === "object" && v !== null && !Array.isArray(v) && "ref" in v ? ents.get((v as Ref).ref) : undefined;
}

/** A value as a list, or an empty one. */
function listOf(v: Value | undefined): readonly Value[] {
  return Array.isArray(v) ? (v as readonly Value[]) : [];
}

/** The three numbers of a tuple value, or null when it is not one. */
function tupleOf(v: Value | undefined): number[] | null {
  const l = listOf(v);
  return l.length === 3 && l.every((c) => typeof c === "number") ? (l as number[]) : null;
}

/** What the readers share: the file's entities, its length unit in millimetres, and the points already read. */
export interface TessContext {
  readonly ents: ReadonlyMap<number, Statement>;
  /** millimetres per unit of the file's length */
  readonly scale: number;
  /** a COORDINATES_LIST's points by entity number, in millimetres */
  readonly points: Map<number, number[][] | null>;
  /** what was left out, by reason (counted into the reader's skipped) */
  readonly skipped: Record<string, number>;
}

/** A new context for one piece of a file. */
export function tessContext(ents: ReadonlyMap<number, Statement>, scale: number): TessContext {
  return { ents, scale, points: new Map(), skipped: {} };
}

function skip(ctx: TessContext, reason: string): void {
  ctx.skipped[reason] = (ctx.skipped[reason] ?? 0) + 1;
}

/** A COORDINATES_LIST's points in millimetres (or a list of CARTESIAN_POINTs'), by entity number; null when it is none. */
function pointsOf(ctx: TessContext, id: number): number[][] | null {
  const known = ctx.points.get(id);
  if (known !== undefined) return known;
  const e = ctx.ents.get(id);
  let out: number[][] | null = null;
  if (e?.type === "COORDINATES_LIST") {
    // COORDINATES_LIST(name, number of points, ((x, y, z), ...))
    const tuples = listOf(valuesOf(e.args)[2]);
    const pts = tuples.map(tupleOf);
    if (pts.every((p) => p !== null)) out = (pts as number[][]).map((p) => p.map((c) => c * ctx.scale));
  }
  ctx.points.set(id, out);
  return out;
}

/** The point an index of a face's corners names: through the face's pnindex when it has one, else the index itself (1-based both ways). */
function cornerOf(points: readonly number[][], pnindex: readonly number[], j: number): number[] | undefined {
  const c = pnindex.length > 0 ? pnindex[j - 1] : j;
  return c === undefined ? undefined : points[c - 1];
}

/** Triangles from a face's strips and fans of corner numbers (a strip alternates its winding, a fan turns on its first corner). */
function trianglesOfStrips(strips: readonly (readonly number[])[], fans: readonly (readonly number[])[]): number[][] {
  const out: number[][] = [];
  for (const s of strips)
    for (let k = 0; k + 2 < s.length; k++) {
      const a = s[k] as number;
      const b = s[k + 1] as number;
      const c = s[k + 2] as number;
      out.push(k % 2 === 0 ? [a, b, c] : [b, a, c]);
    }
  for (const f of fans) {
    const first = f[0];
    if (first === undefined) continue;
    for (let k = 1; k + 1 < f.length; k++) out.push([first, f[k] as number, f[k + 1] as number]);
  }
  return out;
}

/** A face's triangles as corner positions: its corners looked up in its points; a triangle with a corner missing is counted, one of no area dropped. */
function facePlaces(ctx: TessContext, points: readonly number[][], pnindex: readonly number[], index: readonly number[][]): number[][] {
  const tris: number[][] = [];
  for (const [a, b, c] of index) {
    const pa = cornerOf(points, pnindex, a as number);
    const pb = cornerOf(points, pnindex, b as number);
    const pc = cornerOf(points, pnindex, c as number);
    // a corner the points don't have is a triangle missing, and counted; a corner repeated (a strip's turn) is a triangle
    // of no area, which draws nothing, so it is dropped unsaid
    if (!pa || !pb || !pc) {
      skip(ctx, "triangle with a corner its points don't have");
      continue;
    }
    if (a === b || b === c || a === c) continue;
    tris.push([...pa, ...pb, ...pc]);
  }
  return tris;
}

/** The numbers of a list of lists of integers (the strips, fans and triangles of a face), as numbers. */
function intLists(v: Value | undefined): number[][] {
  return listOf(v).map((l) => listOf(l).filter((n): n is number => typeof n === "number"));
}

/**
 * A tessellated face's triangles in millimetres (nine numbers each), or null when the entity is none the reader knows.
 * COMPLEX_TRIANGULATED_FACE(name, coordinates, pnmax, normals, geometric link, pnindex, triangle strips, triangle fans);
 * TRIANGULATED_FACE takes its triangles as one list of three corner numbers in the seventh place.
 */
export function faceTriangles(ctx: TessContext, id: number): number[][] | null {
  const e = ctx.ents.get(id);
  if (!e || !TESSELLATED_FACE.has(e.type)) return null;
  const v = valuesOf(e.args);
  const points = typeof v[1] === "object" && v[1] !== null && "ref" in (v[1] as object) ? pointsOf(ctx, (v[1] as Ref).ref) : null;
  if (!points) {
    skip(ctx, "tessellated face with no coordinates");
    return [];
  }
  const pnindex = listOf(v[5]).filter((n): n is number => typeof n === "number");
  if (e.type === "COMPLEX_TRIANGULATED_FACE") return facePlaces(ctx, points, pnindex, trianglesOfStrips(intLists(v[6]), intLists(v[7])));
  return facePlaces(ctx, points, pnindex, intLists(v[6]));
}

/**
 * A tessellated surface set's triangles in millimetres (nine numbers each), or null when the entity is none the reader knows.
 * COMPLEX_TRIANGULATED_SURFACE_SET(name, coordinates, pnmax, normals, pnindex, triangle strips, triangle fans), as the AP242
 * schema has it (the strips and fans are the sixth and seventh arguments, the pnindex the fifth); TRIANGULATED_SURFACE_SET
 * takes its triangles as one list of three corner numbers in the sixth place. No normals are read.
 */
export function surfaceTriangles(ctx: TessContext, id: number): number[][] | null {
  const e = ctx.ents.get(id);
  if (!e || !TESSELLATED_SURFACE.has(e.type)) return null;
  const v = valuesOf(e.args);
  const points = typeof v[1] === "object" && v[1] !== null && "ref" in (v[1] as object) ? pointsOf(ctx, (v[1] as Ref).ref) : null;
  if (!points) {
    skip(ctx, "tessellated surface with no coordinates");
    return [];
  }
  const pnindex = listOf(v[4]).filter((n): n is number => typeof n === "number");
  if (e.type === "COMPLEX_TRIANGULATED_SURFACE_SET") return facePlaces(ctx, points, pnindex, trianglesOfStrips(intLists(v[5]), intLists(v[6])));
  return facePlaces(ctx, points, pnindex, intLists(v[5]));
}

/**
 * The faces of a tessellated body (a TESSELLATED_SOLID or SHELL: its name and the faces it holds), each with its triangles,
 * or null when the entity is none. A face's id is its own entity number, so a colour the file gives a face can be found.
 */
export function bodyFaces(ctx: TessContext, id: number): TessFace[] | null {
  const e = ctx.ents.get(id);
  if (!e || !TESSELLATED_BODY.has(e.type)) return null;
  const faces: TessFace[] = [];
  const items = listOf(valuesOf(e.args)[1]);
  for (const item of items) {
    const r = (item as Ref | undefined)?.ref;
    if (r === undefined) continue;
    const tris = faceTriangles(ctx, r);
    if (tris === null) {
      skip(ctx, "tessellated item not read");
      continue;
    }
    if (tris.length > 0) faces.push({ id: r, triangles: tris });
  }
  return faces;
}

/** A polyline's points in millimetres, x, y, z triples flattened, from a list of CARTESIAN_POINT references. */
function polylineOfPoints(ctx: TessContext, refs: readonly Value[]): number[] | null {
  const out: number[] = [];
  for (const r of refs) {
    const p = entityOf(ctx.ents, r);
    const xyz = p?.type === "CARTESIAN_POINT" ? tupleOf(listOf(valuesOf(p.args))[1]) : null;
    if (!xyz) return null;
    out.push(...xyz.map((c) => c * ctx.scale));
  }
  return out;
}

/** The types whose lines a PMI occurrence holds (a graphical PMI annotation, its geometric set, its curve sets and polylines). */
const LINE_HOLDERS = new Set(["TESSELLATED_GEOMETRIC_SET", "TESSELLATED_ANNOTATION_OCCURRENCE", "ANNOTATION_OCCURRENCE", "ANNOTATION_CURVE_OCCURRENCE", "ANNOTATION_FILL_AREA_OCCURRENCE", "GEOMETRIC_CURVE_SET", "GEOMETRIC_SET"]);

/**
 * The polylines an entity draws, in millimetres (each as x, y, z triples flattened), or an empty list when it draws none
 * the reader knows: a TESSELLATED_CURVE_SET (a coordinates list and the runs of its points), a POLYLINE, or a set or
 * annotation occurrence holding those (followed to a depth of 4). A complex instance (`#n=(A() B())`) is read as its
 * entities, each followed the same way.
 */
export function linesOf(ctx: TessContext, id: number, depth = 0): number[][] {
  return linesOfId(ctx, id, depth, { left: 8 * ctx.ents.size + 1024 });
}

/**
 * One call's budget of entities to visit: a set followed from each place it is named may be visited again, so a real file's
 * count is a few times its entities; a set that fans out past this (shared references nested four deep) stops there, with a skip.
 */
function linesOfId(ctx: TessContext, id: number, depth: number, budget: { left: number }): number[][] {
  const e = ctx.ents.get(id);
  return e ? linesOfStatement(ctx, e, depth, budget) : [];
}

function linesOfStatement(ctx: TessContext, e: Statement, depth: number, budget: { left: number }): number[][] {
  if (depth > 4) return [];
  if (budget.left <= 0) {
    if (budget.left === 0) skip(ctx, "tessellated lines past the visit cap");
    budget.left = -1;
    return [];
  }
  budget.left--;
  if (e.type === "") return subsOf(e.args).flatMap((sub) => linesOfStatement(ctx, sub, depth + 1, budget));
  const v = valuesOf(e.args);
  if (e.type === "TESSELLATED_CURVE_SET") {
    const pts = typeof v[1] === "object" && v[1] !== null && "ref" in (v[1] as object) ? pointsOf(ctx, (v[1] as Ref).ref) : null;
    if (!pts) {
      skip(ctx, "tessellated curve with no coordinates");
      return [];
    }
    const out: number[][] = [];
    for (const run of intLists(v[2])) {
      const flat: number[] = [];
      for (const i of run) {
        const p = pts[i - 1];
        if (p) flat.push(...p);
        else skip(ctx, "tessellated curve point out of range");
      }
      if (flat.length >= 6) out.push(flat);
    }
    return out;
  }
  if (e.type === "POLYLINE") {
    const flat = polylineOfPoints(ctx, listOf(v[1]));
    if (flat === null) {
      skip(ctx, "polyline with a point it can't read");
      return [];
    }
    return flat.length >= 6 ? [flat] : [];
  }
  if (!LINE_HOLDERS.has(e.type)) return [];
  // a set holds its items as a list, an occurrence holds its item as a reference after its styles
  // a set's items are its first list of references: after its name when it has one (the AP242 ed 1 form), else the whole argument list
  const kids = e.type === "TESSELLATED_GEOMETRIC_SET" || e.type === "GEOMETRIC_SET" || e.type === "GEOMETRIC_CURVE_SET" ? listOf(v.find((x) => Array.isArray(x))) : [v[2]];
  return kids.flatMap((k) => {
    const r = (k as Ref | undefined)?.ref;
    return r === undefined ? [] : linesOfId(ctx, r, depth + 1, budget);
  });
}

/** The entities of a complex instance's text (`A(...) B(...)`), each as a statement of its own, at depth 0 (strings skipped). */
export function subsOf(args: string): Statement[] {
  const out: Statement[] = [];
  let depth = 0;
  let type = "";
  let start = -1;
  for (let k = 0; k < args.length; k++) {
    const c = args[k];
    if (c === "'") {
      for (k++; k < args.length; k++) {
        if (args[k] !== "'") continue;
        if (args[k + 1] === "'") k++;
        else break;
      }
      continue;
    }
    if (c === "(") {
      if (depth === 0) {
        type = /([A-Z][A-Z0-9_]*)\s*$/.exec(args.slice(Math.max(0, k - 48), k))?.[1] ?? "";
        start = k + 1;
      }
      depth++;
    } else if (c === ")") {
      depth--;
      if (depth === 0 && type) {
        out.push({ type, args: args.slice(start, k) });
        type = "";
      }
    }
  }
  return out;
}

/** A placement applied to triangles (nine numbers each): every corner goes to r times it plus t. */
export function placedTriangles(tris: readonly number[][], at: Place): number[][] {
  return tris.map((t) => {
    const out: number[] = [];
    for (let c = 0; c < 3; c++) {
      const x = t[3 * c] as number;
      const y = t[3 * c + 1] as number;
      const z = t[3 * c + 2] as number;
      for (let i = 0; i < 3; i++) out.push((at.r[3 * i] as number) * x + (at.r[3 * i + 1] as number) * y + (at.r[3 * i + 2] as number) * z + (at.t[i] as number));
    }
    return out;
  });
}

/** A polyline's points with a placement applied (the same flat x, y, z form). */
export function placedLine(line: readonly number[], at: Place): number[] {
  const out: number[] = [];
  for (let k = 0; k + 2 < line.length; k += 3) {
    const x = line[k] as number;
    const y = line[k + 1] as number;
    const z = line[k + 2] as number;
    for (let i = 0; i < 3; i++) out.push((at.r[3 * i] as number) * x + (at.r[3 * i + 1] as number) * y + (at.r[3 * i + 2] as number) * z + (at.t[i] as number));
  }
  return out;
}
