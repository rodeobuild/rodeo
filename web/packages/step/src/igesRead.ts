// Reads an IGES file's text itself, without OpenCascade: the Global section, the Directory Entry section (two lines
// per entity), the Parameter Data section (an entity's parameters, joined across its lines and split at the
// parameter delimiter), and the entities the IGES writer (packages/step/src/igesWrite.ts) writes: 110 lines, 126 and 128 curves
// and surfaces, 142 and 144 trimmed surfaces, 186 solids with their shells, faces, loops, edges and vertices (514,
// 510, 508, 504, 502), 314 colours and 406 names. The point is a check of the writer that does not depend on
// occt-import-js: what a written file says, read back by other code.
//
// Nothing here is scaled. A file's coordinates are in its own unit (Global parameters 14 and 15 say which);
// unitMillimetres() gives the factor for the unit names IGES uses. The import itself gets millimetres from
// OpenCascade (step.ts).

/** A parameter as the file wrote it: a number (a value or a pointer), a Hollerith string's text, or null when empty. */
export type IgesParam = number | string | null;

/** One directory entry with its parameters: its type, form, level, colour, status and parameter values. */
export interface IgesEntity {
  /** the directory entry's pointer (1, 3, 5, ...): the number other parameters refer to */
  readonly pointer: number;
  readonly type: number;
  readonly form: number;
  readonly level: number;
  /** a colour number 0 to 8, or a negative pointer to a 314 colour definition, as the file gives it */
  readonly colour: number;
  /** the 8-character status field of the first directory line */
  readonly status: string;
  /** the directory's transformation matrix pointer (field 7): a 124 entity placing this one, 0 for none */
  readonly transform: number;
  /** the parameter values after the entity type, which is the first parameter */
  readonly params: readonly IgesParam[];
}

/** The Global section's fields (the delimiters are the first two), and the units and version the reader needs. */
export interface IgesGlobal {
  readonly fields: readonly IgesParam[];
  /** Global parameter 14: the unit flag (1 inch, 2 millimetre, and the other flags the spec gives) */
  readonly unitFlag: number;
  /** Global parameter 15: the unit's name, as the file writes it (`IN`, `MM`, ...) */
  readonly unitName: string;
  /** Global parameter 23: the version flag (6 is 4.0, 9 is 5.1, 10 is 5.2, 11 is 5.3) */
  readonly version: number;
}

export interface IgesFile {
  readonly global: IgesGlobal;
  /** the entities by directory pointer */
  readonly entities: ReadonlyMap<number, IgesEntity>;
  /** the directory pointers of entities with no parameter lines (left out of `entities`) */
  readonly missing: readonly number[];
}

/** The lines of a section (its letter in column 73), each with its 72 data columns. */
function sectionLines(text: string, letter: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.length >= 73 && l[72] === letter)
    .map((l) => l.slice(0, 72));
}

/** A field as a number when it is one (a D exponent is read as E), else its text. */
function numberOrText(s: string): number | string {
  const n = Number(s.replace(/[dD]/, "E"));
  return /^[-+]?(\d+\.?\d*|\.\d+)([eEdD][-+]?\d+)?$/.test(s) && Number.isFinite(n) ? n : s;
}

/** The index of the first parameter or record delimiter at or after `from` (the record's end when there is none). */
function scanTo(record: string, from: number, pd: string, rd: string): number {
  let j = from;
  while (j < record.length && record[j] !== pd && record[j] !== rd) j++;
  return j;
}

/**
 * The fields of a record: nH strings are taken whole, so a delimiter inside one does not split it. An empty
 * field is null. Splits on the parameter delimiter `pd`; the record delimiter `rd` ends the record.
 */
export function fieldsOf(record: string, pd = ",", rd = ";"): IgesParam[] {
  const out: IgesParam[] = [];
  let i = 0;
  for (;;) {
    // a Hollerith string is its count, an H, then that many characters, whatever they are; spaces before the count
    // are the padding of a line that ends short of column 72, not part of the field
    let k = i;
    while (record[k] === " ") k++;
    const h = /^(\d+)H/.exec(record.slice(k, k + 12));
    if (h) {
      const start = k + (h[0] as string).length;
      const end = start + Number(h[1]);
      // a count that runs past the string's own end (a writer that miscounted its path, as one Rhino file does) would
      // shift every later field: then the string is what lies up to the next delimiter, as OpenCascade reads it
      let after = end;
      while (record[after] === " ") after++;
      const closed = after >= record.length || record[after] === pd || record[after] === rd;
      const stop = closed ? end : scanTo(record, start, pd, rd);
      out.push(record.slice(start, stop));
      i = stop;
    } else {
      let j = i;
      while (j < record.length && record[j] !== pd && record[j] !== rd) j++;
      const t = record.slice(i, j).trim();
      out.push(t === "" ? null : numberOrText(t));
      i = j;
    }
    if (i >= record.length || record[i] === rd) break;
    i++;
  }
  return out;
}

/** Reads an IGES file's text. Throws with a plain message when it has no Global section or no entities. */
export function readIgesText(text: string): IgesFile {
  const g = sectionLines(text, "G").join("");
  if (!g) throw new Error("not an IGES file: no Global section");
  // the first two Global fields are the delimiters, `1H,` and `1H;`; an empty pair (`,,`) means the defaults
  const pd = /^1H(.)/.exec(g)?.[1] ?? ",";
  const rd = /^1H.1H(.)/.exec(g)?.[1] ?? ";";
  const fields = fieldsOf(g, pd, rd);
  const unitFlag = Number(fields[13]);
  const version = Number(fields[22]);
  const global: IgesGlobal = {
    fields,
    unitFlag: Number.isFinite(unitFlag) ? unitFlag : 0,
    unitName: typeof fields[14] === "string" ? fields[14] : "",
    version: Number.isFinite(version) ? version : 0,
  };

  // the parameter lines of each entity, keyed by the directory pointer in columns 65 to 72
  const data = new Map<number, string>();
  for (const line of sectionLines(text, "P")) {
    const pointer = Number(line.slice(64, 72).trim());
    data.set(pointer, (data.get(pointer) ?? "") + line.slice(0, 64));
  }
  // the directory: two lines per entity, nine 8-character fields each; the entity's pointer is its first line's number
  const dir = sectionLines(text, "D");
  const field = (line: string, n: number): string => line.slice(n * 8, n * 8 + 8).trim();
  const entities = new Map<number, IgesEntity>();
  const missing: number[] = [];
  for (let k = 0; k + 1 < dir.length; k += 2) {
    const a = dir[k] as string;
    const b = dir[k + 1] as string;
    const pointer = k + 1;
    const record = data.get(pointer);
    // an entity whose parameter lines are missing (a writer's broken back pointer) is left out and counted, not a refusal
    if (record === undefined) {
      missing.push(pointer);
      continue;
    }
    const values = fieldsOf(record, pd, rd);
    entities.set(pointer, {
      pointer,
      type: Number(field(a, 0)),
      form: Number(field(b, 4)) || 0,
      level: Number(field(a, 4)) || 0,
      colour: Number(field(b, 2)) || 0,
      status: a.slice(64, 72),
      transform: Number(field(a, 6)) || 0,
      params: values.slice(1),
    });
  }
  if (entities.size === 0) throw new Error("not an IGES file: no entities");
  return { global, entities, missing };
}

/**
 * The millimetres in one unit, from the name Global parameter 15 gives (1 for millimetres or a name not listed).
 * Used only when the unit flag (parameter 14) is one the spec does not give.
 */
export function unitMillimetres(name: string): number {
  const table: Record<string, number> = { IN: 25.4, INCH: 25.4, MM: 1, CM: 10, M: 1000, FT: 304.8, FEET: 304.8, MI: 1609344, KM: 1000000, MIL: 0.0254, UM: 0.001, UIN: 0.0000254 };
  return table[name.toUpperCase()] ?? 1;
}

/**
 * The millimetres in one unit, from the unit flag (Global parameter 14), which the spec gives as: 1 inch, 2
 * millimetre, 4 foot, 5 mile, 6 metre, 7 kilometre, 8 mil, 9 micron, 10 centimetre, 11 microinch (flag 3 is not
 * given). null for a flag the spec does not give. Checked against occt-import-js's own reading of each flag.
 */
export function unitFlagMillimetres(flag: number): number | null {
  const table: Record<number, number> = { 1: 25.4, 2: 1, 4: 304.8, 5: 1609344, 6: 1000, 7: 1000000, 8: 0.0254, 9: 0.001, 10: 10, 11: 0.0000254 };
  return table[flag] ?? null;
}

/** The millimetres in one unit the file's Global section names: its flag when the spec gives it, else its name. */
export function unitMillimetresOf(global: IgesGlobal): number {
  return unitFlagMillimetres(global.unitFlag) ?? unitMillimetres(global.unitName);
}

/**
 * The diagonal of the box round a file's own points, in its own units: lines, points, vertices, curve control points
 * and patch corners. A curve's control points reach past its geometry, so this is an upper bound for curved files.
 */
export function rawDiagonal(f: IgesFile): number | null {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const take = (p: readonly number[]): void => p.forEach((v, k) => {
    lo[k] = Math.min(lo[k] as number, v);
    hi[k] = Math.max(hi[k] as number, v);
  });
  // a patch's corners are control points, which reach past it: where the file has curves (the trimming outlines of a
  // trimmed surface, which lie on the patch) those are used instead
  const hasCurves = [...f.entities.values()].some((e) => e.type === 126);
  for (const e of f.entities.values()) {
    if (e.type === 110) {
      take(point(e.params, 0));
      take(point(e.params, 3));
    } else if (e.type === 116) take(point(e.params, 0));
    else if (e.type === 502) vertexList(e).forEach(take);
    else if (e.type === 126) (curveSamples(e) ?? curvePoints(e))?.forEach(take);
    else if (e.type === 100) arcSamples(e).forEach(take);
    else if (e.type === 104) conicSamples(e).forEach(take);
    else if (e.type === 128 && !hasCurves) patchCorners(e)?.forEach(take);
  }
  if (!Number.isFinite(lo[0])) return null;
  return Math.hypot(...[0, 1, 2].map((k) => (hi[k] as number) - (lo[k] as number)));
}

/** The unit scale occt-import-js's reading of a file is out by: the factor that brings it to the file's own units. */
export interface UnitCorrection {
  /** what to multiply occt's coordinates by (1 when they are right, or when no unit explains the difference) */
  readonly factor: number;
  /** the unit occt seems to have applied, in millimetres, when it differs from the file's (null when none) */
  readonly applied: number | null;
}

/**
 * Compares occt's extent with the file's own: `seen` is occt's diagonal in millimetres, `raw` the file's own
 * diagonal, `expected` the millimetres in the file's unit. When occt's ratio is within 3% of the file's unit, it
 * is right. When it is within 3% of another unit's factor, occt used that unit, and the result is scaled to the
 * file's own. Any other ratio is left alone: a curved file's control points make its extent a little too large.
 */
export function unitCorrection(seen: number, raw: number, expected: number): UnitCorrection {
  const ratio = seen / raw;
  const close = (a: number, b: number): boolean => Math.abs(a / b - 1) <= 0.03;
  if (!Number.isFinite(ratio) || ratio <= 0) return { factor: 1, applied: null };
  if (close(ratio, expected)) return { factor: 1, applied: null };
  const table = [25.4, 1, 304.8, 1609344, 1000, 1000000, 0.0254, 0.001, 10, 0.0000254];
  const used = table.find((u) => close(ratio, u));
  if (used === undefined) return { factor: 1, applied: null };
  return { factor: expected / used, applied: used };
}

/** A parameter as a number, 0 when it is empty or text. */
export const num = (p: IgesParam | undefined): number => (typeof p === "number" ? p : 0);

/** A parameter as text, "" when it is not a Hollerith string. */
export const str = (p: IgesParam | undefined): string => (typeof p === "string" ? p : "");

/** Three parameters from `at` as a point. */
export const point = (params: readonly IgesParam[], at: number): [number, number, number] => [num(params[at]), num(params[at + 1]), num(params[at + 2])];

/**
 * Whether `params[at]` is a parameter the entity has: a whole number from 0 to the last. Where a count in the file runs
 * past the parameters, the readers below stop there (they used to read zeros for ever, which for a corrupt count is
 * minutes of work and a list of empty entries).
 */
export const hasParam = (params: readonly IgesParam[], at: number): boolean => Number.isInteger(at) && at >= 0 && at < params.length;

/** A 110 line's two ends. */
export function lineEnds(e: IgesEntity): [[number, number, number], [number, number, number]] | null {
  return e.type === 110 ? [point(e.params, 0), point(e.params, 3)] : null;
}

/** A 126 curve's control points (K + 1 of them, the writer's polylines have degree 1). */
export function curvePoints(e: IgesEntity): [number, number, number][] | null {
  if (e.type !== 126) return null;
  const k = num(e.params[0]);
  const m = num(e.params[1]);
  // K, M, PROP1 to PROP4, then the knots (K + M + 2), the weights (K + 1), then the points (K + 1 triples)
  const pointsAt = 6 + (k + m + 2) + (k + 1);
  const out: [number, number, number][] = [];
  for (let i = 0; i <= k; i++) {
    if (!hasParam(e.params, pointsAt + 3 * i)) break;
    out.push(point(e.params, pointsAt + 3 * i));
  }
  return out;
}

/**
 * A rational B-spline curve (126) evaluated at `steps` + 1 parameter values across its domain, in the file's units:
 * the curve itself, not its control polygon (which reaches past it). Null for a curve it cannot read.
 */
/**
 * Points along a circular arc (100), in its own plane (ZT, the centre, the start and the end, anticlockwise from
 * the start; a start at its end is a whole circle), so a file of arcs alone has an extent to compare occt's with.
 * The directory entry's transform is not applied, as for the other entities here.
 */
export function arcSamples(e: IgesEntity, steps = 64): [number, number, number][] {
  const [zt, cx, cy, sx, sy, ex, ey] = [0, 1, 2, 3, 4, 5, 6].map((i) => num(e.params[i]));
  const r = Math.hypot(sx - cx, sy - cy);
  if (!(r > 0)) return [[cx, cy, zt]];
  const a0 = Math.atan2(sy - cy, sx - cx);
  let sweep = Math.atan2(ey - cy, ex - cx) - a0;
  if (sweep <= 1e-9) sweep += 2 * Math.PI;
  const out: [number, number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (sweep * i) / steps;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a), zt]);
  }
  return out;
}

/**
 * Points along a conic arc (104: A x² + B xy + C y² + D x + E y + F = 0 in its plane at ZT, from its start to its end
 * anticlockwise; a start at its end is the whole curve). An ellipse is followed round through its centre and axes;
 * a parabola or hyperbola gives its start and end only. The directory entry's transform is not applied.
 */
export function conicSamples(e: IgesEntity, steps = 64): [number, number, number][] {
  const [A, B, C, D, E, F, zt, sx, sy, ex, ey] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => num(e.params[i]));
  const ends: [number, number, number][] = [[sx, sy, zt], [ex, ey, zt]];
  const det = 4 * A * C - B * B;
  if (!(det > 0)) return ends;
  // the centre, where the gradient is zero, and the constant about it
  const x0 = (B * E - 2 * C * D) / det;
  const y0 = (B * D - 2 * A * E) / det;
  const f = F + (D * x0 + E * y0) / 2;
  const turn = 0.5 * Math.atan2(B, A - C);
  const [c, s1] = [Math.cos(turn), Math.sin(turn)];
  const l1 = A * c * c + B * s1 * c + C * s1 * s1;
  const l2 = A * s1 * s1 - B * s1 * c + C * c * c;
  if (!(-f / l1 > 0 && -f / l2 > 0)) return ends;
  const [a, b] = [Math.sqrt(-f / l1), Math.sqrt(-f / l2)];
  const angleOf = (x: number, y: number): number => {
    const dx = x - x0;
    const dy = y - y0;
    return Math.atan2((-dx * s1 + dy * c) / b, (dx * c + dy * s1) / a);
  };
  const t0 = angleOf(sx, sy);
  let sweep = angleOf(ex, ey) - t0;
  if (sweep <= 1e-9) sweep += 2 * Math.PI;
  const out: [number, number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + (sweep * i) / steps;
    const [u, v] = [a * Math.cos(t), b * Math.sin(t)];
    out.push([x0 + u * c - v * s1, y0 + u * s1 + v * c, zt]);
  }
  return out;
}

export function curveSamples(e: IgesEntity, steps = 64): [number, number, number][] | null {
  const pts = curvePoints(e);
  if (!pts || e.type !== 126) return null;
  const k = num(e.params[0]);
  const deg = num(e.params[1]);
  // a degree that is not a whole number from 0 to K, or points the data does not have, is no curve (the reader used
  // to read past its points there, to a TypeError or NaN points)
  if (!(Number.isInteger(deg) && deg >= 0 && deg <= k)) return null;
  if (pts.length !== (k >= 0 ? Math.floor(k) + 1 : 0)) return null;
  const knots: number[] = [];
  for (let i = 0; i < k + deg + 2; i++) {
    if (!hasParam(e.params, 6 + i)) return null;
    knots.push(num(e.params[6 + i]));
  }
  const weightsAt = 6 + knots.length;
  const weights: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (!hasParam(e.params, weightsAt + i)) return null;
    weights.push(num(e.params[weightsAt + i]));
  }
  const lo = knots[deg] as number;
  const hi = knots[k + 1] as number;
  if (!(hi > lo)) return null;
  const out: [number, number, number][] = [];
  for (let s = 0; s <= steps; s++) {
    const t = s === steps ? hi - 1e-12 : lo + ((hi - lo) * s) / steps;
    // the span: the knot interval t falls in, from the degree's knot up to the last control point's
    let span = deg;
    while (span < k && (knots[span + 1] as number) <= t) span++;
    // de Boor on homogeneous coordinates (weight times point, and the weight)
    const d: number[][] = [];
    for (let j = 0; j <= deg; j++) {
      const i = span - deg + j;
      const w = weights[i] as number;
      const p = pts[i] as [number, number, number];
      d.push([p[0] * w, p[1] * w, p[2] * w, w]);
    }
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const i = span - deg + j;
      const den = (knots[i + deg - r + 1] as number) - (knots[i] as number);
      const a = den === 0 ? 0 : (t - (knots[i] as number)) / den;
      const dj = d[j] as number[];
      const dp = d[j - 1] as number[];
      for (let c = 0; c < 4; c++) dj[c] = (1 - a) * (dp[c] as number) + a * (dj[c] as number);
    }
    const h = d[deg] as number[];
    const wt = h[3] as number;
    if (wt === 0) continue;
    out.push([(h[0] as number) / wt, (h[1] as number) / wt, (h[2] as number) / wt]);
  }
  return out;
}

/** A 128 patch's four corners in model space (for a degree-1 patch, its control points at the corners). */
export function patchCorners(e: IgesEntity): [number, number, number][] | null {
  if (e.type !== 128) return null;
  const k1 = num(e.params[0]);
  const k2 = num(e.params[1]);
  const m1 = num(e.params[2]);
  const m2 = num(e.params[3]);
  // K1, K2, M1, M2, PROP1 to PROP5, the knots in each direction, the weights, then the points row by row
  const knots1 = k1 + m1 + 2;
  const knots2 = k2 + m2 + 2;
  const weightsAt = 4 + 5 + knots1 + knots2;
  const pointsAt = weightsAt + (k1 + 1) * (k2 + 1);
  const cp = (i: number, j: number): [number, number, number] => point(e.params, pointsAt + 3 * (i * (k2 + 1) + j));
  return [cp(0, 0), cp(k1, 0), cp(k1, k2), cp(0, k2)];
}

/** A 502 vertex list's vertices (1-based, as the 504 and 508 entries index them, so entry i is vertices[i - 1]). */
export function vertexList(e: IgesEntity): [number, number, number][] {
  const n = num(e.params[0]);
  const out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (!hasParam(e.params, 1 + 3 * i)) break;
    out.push(point(e.params, 1 + 3 * i));
  }
  return out;
}

/** vertexList(e)[j]: the vertex a 504 or 508 index names (1-based, so j is the index less one), without the whole list. */
export function vertexAt(e: IgesEntity, j: number): [number, number, number] | undefined {
  const n = num(e.params[0]);
  if (!(Number.isInteger(j) && j >= 0 && j < n) || !hasParam(e.params, 1 + 3 * j)) return undefined;
  return point(e.params, 1 + 3 * j);
}

/** A 504 edge list's edges: the curve's pointer, and each end as a vertex list pointer and a 1-based index into it. */
export function edgeList(e: IgesEntity): { curve: number; start: number; startIndex: number; end: number; endIndex: number }[] {
  const n = num(e.params[0]);
  const out: { curve: number; start: number; startIndex: number; end: number; endIndex: number }[] = [];
  for (let i = 0; i < n; i++) {
    const at = 1 + 5 * i;
    if (!hasParam(e.params, at)) break;
    out.push({ curve: num(e.params[at]), start: num(e.params[at + 1]), startIndex: num(e.params[at + 2]), end: num(e.params[at + 3]), endIndex: num(e.params[at + 4]) });
  }
  return out;
}

/** edgeList(e)[j], without the whole list: the edge a 508 loop's index names (j is the index less one). */
export function edgeAt(e: IgesEntity, j: number): { curve: number; start: number; startIndex: number; end: number; endIndex: number } | undefined {
  const n = num(e.params[0]);
  if (!(Number.isInteger(j) && j >= 0 && j < n) || !hasParam(e.params, 1 + 5 * j)) return undefined;
  const at = 1 + 5 * j;
  return { curve: num(e.params[at]), start: num(e.params[at + 1]), startIndex: num(e.params[at + 2]), end: num(e.params[at + 3]), endIndex: num(e.params[at + 4]) };
}

/**
 * A 508 loop's edges, in order: each entry is TYPE (0 for an edge), the pointer of its edge list (504), the edge's
 * 1-based index in that list, its orientation (1 when the loop runs it from start to end), and a count of
 * parameter-space curves, each two values, which the writer leaves at 0.
 */
export function loopEdges(e: IgesEntity): { list: number; index: number; forward: boolean }[] {
  const n = num(e.params[0]);
  const out: { list: number; index: number; forward: boolean }[] = [];
  let at = 1;
  for (let i = 0; i < n; i++) {
    if (!hasParam(e.params, at)) break;
    out.push({ list: num(e.params[at + 1]), index: num(e.params[at + 2]), forward: num(e.params[at + 3]) === 1 });
    // an entry that does not move the next one on (a count below -2 in a corrupt loop) ends the list, or it never would
    const step = 5 + 2 * num(e.params[at + 4]);
    if (!(step > 0)) break;
    at += step;
  }
  return out;
}

/** A 406 property's name (form 15): a count of one, then the name. */
export function nameOf(f: IgesFile, pointer: number): string {
  const e = f.entities.get(pointer);
  return e && e.type === 406 && e.form === 15 ? str(e.params[1]) : "";
}

/** A 314 colour definition's colour, 0 to 1, from its percentages. */
export function colourOf(f: IgesFile, pointer: number): [number, number, number] | null {
  const e = f.entities.get(pointer);
  if (!e || e.type !== 314) return null;
  return [num(e.params[0]) / 100, num(e.params[1]) / 100, num(e.params[2]) / 100];
}

/**
 * The property pointers in an entity's optional part, which follows its fixed parameters at `at`: an associativity
 * count, then the property count and the pointers (the writer gives a 406 name this way, with no associativities).
 */
export function propertiesAt(e: IgesEntity, at: number): number[] {
  const assoc = num(e.params[at]);
  const count = num(e.params[at + 1 + assoc]);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    if (!hasParam(e.params, at + 2 + assoc + i)) break;
    out.push(num(e.params[at + 2 + assoc + i]));
  }
  return out;
}

/** A body's colour from its directory colour pointer (negative in the writer's form), or null. */
const colourFromDirectory = (f: IgesFile, colour: number): [number, number, number] | null => (colour < 0 ? colourOf(f, -colour) : null);

/** A loop's points, in the order it runs: the start (or end, when it runs the edge backwards) of each edge. */
function loopPoints(f: IgesFile, loop: IgesEntity): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const use of loopEdges(loop)) {
    const list = f.entities.get(use.list);
    if (!list || list.type !== 504) return [];
    const edge = edgeAt(list, use.index - 1);
    if (!edge) return [];
    const from = f.entities.get(edge.start);
    const to = f.entities.get(edge.end);
    if (!from || !to || from.type !== 502 || to.type !== 502) return [];
    const at = use.forward ? vertexAt(from, edge.startIndex - 1) : vertexAt(to, edge.endIndex - 1);
    if (at) out.push(at);
  }
  return out;
}

/** A solid (186) of the file: its name (a 406 on it), its colour, and each face's outer loop with the face's outward flag and colour. */
export interface IgesSolid {
  readonly pointer: number;
  readonly level: number;
  readonly name: string;
  readonly colour: [number, number, number] | null;
  readonly faces: { readonly loop: [number, number, number][]; readonly outward: boolean; readonly colour: [number, number, number] | null }[];
}

/** The solids of a file: each 186 with its shell (514) and each face (510) with its outer loop (508). */
export function solidsOf(f: IgesFile): IgesSolid[] {
  const out: IgesSolid[] = [];
  for (const [pointer, e] of f.entities) {
    if (e.type !== 186) continue;
    const shell = f.entities.get(num(e.params[0]));
    if (!shell || shell.type !== 514) continue;
    const faces: IgesSolid["faces"][number][] = [];
    const n = num(shell.params[0]);
    for (let i = 0; i < n; i++) {
      if (!hasParam(shell.params, 1 + 2 * i)) break; // the shell's faces are past its data: none are left
      const face = f.entities.get(num(shell.params[1 + 2 * i]));
      if (!face || face.type !== 510) continue;
      const loop = f.entities.get(num(face.params[3]));
      if (!loop || loop.type !== 508) continue;
      faces.push({ loop: loopPoints(f, loop), outward: num(shell.params[2 + 2 * i]) === 1, colour: colourFromDirectory(f, face.colour) });
    }
    // the 186's fixed parameters are the shell, the shell flag and the void count; two more per void shell
    const voids = num(e.params[2]);
    const props = propertiesAt(e, 3 + 2 * voids);
    out.push({ pointer, level: e.level, name: props.map((p) => nameOf(f, p)).find((s) => s !== "") ?? "", colour: colourFromDirectory(f, e.colour), faces });
  }
  return out;
}

/** A trimmed surface (144) of the file: the patch's corners, its outline as the 142's model-space curve, its name and colour. */
export interface IgesTrimmed {
  readonly pointer: number;
  readonly level: number;
  readonly name: string;
  readonly colour: [number, number, number] | null;
  readonly corners: [number, number, number][];
  readonly outline: [number, number, number][];
}

/** The trimmed surfaces of a file: each 144 with its patch (128), its outer boundary (142) and that curve in model space (126). */
export function trimmedOf(f: IgesFile): IgesTrimmed[] {
  const out: IgesTrimmed[] = [];
  for (const [pointer, e] of f.entities) {
    if (e.type !== 144) continue;
    const patch = f.entities.get(num(e.params[0]));
    const n2 = num(e.params[2]);
    const bound = f.entities.get(num(e.params[3]));
    if (!patch || patch.type !== 128 || !bound || bound.type !== 142) continue;
    const curve = f.entities.get(num(bound.params[3]));
    const outline = curve ? curvePoints(curve) : null;
    if (!outline) continue;
    const props = propertiesAt(e, 4 + n2);
    out.push({
      pointer,
      level: e.level,
      name: props.map((p) => nameOf(f, p)).find((s) => s !== "") ?? "",
      colour: colourFromDirectory(f, e.colour),
      corners: patchCorners(patch) ?? [],
      outline,
    });
  }
  return out;
}

/** A general note (212) of the file: one string, placed by its origin, with its character size and angle. */
export interface IgesNote {
  readonly pointer: number;
  readonly level: number;
  /** the note's origin, in the file's own units (its Z is kept, as the file gives it) */
  readonly at: [number, number, number];
  /** the character height, in the file's own units */
  readonly height: number;
  /** the character width, in the file's own units */
  readonly width: number;
  /** the fifth parameter of each string: 1.5708 (a right angle) in every public file checked; its meaning is not settled (the slant, the spec's order is not checked), so it is kept, not drawn */
  readonly angle: number;
  /** the sixth parameter of each string, the rotation in radians (0 in every public file checked); the text is turned by it */
  readonly rotation: number;
  readonly text: string;
}

/**
 * The general notes of a file (212). Each note holds NN strings, each as a block of twelve values and its text:
 * the character count, width, height, font, an angle, the rotation, a mirror flag and zeros, the origin (x, y, z)
 * and the text. Form 0 has one string; form 6 (checked on forIGES's f408x) has more. The origin is the block's ninth
 * to eleventh value. The field order past the height is read from the public files, not from the spec's text here.
 */
export function notesOf(f: IgesFile): IgesNote[] {
  const out: IgesNote[] = [];
  for (const e of f.entities.values()) for (const n of notesOfEntity(e)) out.push(n);
  return out;
}

/** One note entity's strings (212), as `notesOf` gives them: a note with no text and no width is left out. */
export function notesOfEntity(e: IgesEntity): IgesNote[] {
  const out: IgesNote[] = [];
  if (e.type !== 212) return out;
  const strings = Math.max(1, num(e.params[0]));
  for (let i = 0; i < strings; i++) {
    const s = 1 + 12 * i;
    if (!hasParam(e.params, s)) break; // a block past the data is empty, and left out
    const text = str(e.params[s + 11]);
    if (text === "" && num(e.params[s]) === 0) continue;
    out.push({
      pointer: e.pointer,
      level: e.level,
      at: [num(e.params[s + 8]), num(e.params[s + 9]), num(e.params[s + 10])],
      height: num(e.params[s + 2]),
      width: num(e.params[s + 1]),
      angle: num(e.params[s + 4]),
      rotation: num(e.params[s + 5]),
      text,
    });
  }
  return out;
}

/** A copious data entity's polyline in the plan: a linear path (106 forms 11 and 12) as its points, Z kept. */
export interface IgesPolyline {
  readonly pointer: number;
  readonly level: number;
  readonly points: [number, number, number][];
}

/**
 * The linear paths of a file (106 forms 11 and 12, the copious-data polylines). Form 11 holds 2D points: the
 * interpretation flag, the count N and the Z displacement, then N pairs. Form 12 holds 3D points: the flag, N,
 * then N triples. The layout is checked on forIGES's f100x (form 11) and f126x (form 12).
 */
export function polylinesOf(f: IgesFile): IgesPolyline[] {
  const out: IgesPolyline[] = [];
  for (const e of f.entities.values()) {
    if (e.type !== 106 || (e.form !== 11 && e.form !== 12)) continue;
    const n = num(e.params[1]);
    const points: [number, number, number][] = [];
    if (e.form === 11) {
      const zt = num(e.params[2]);
      for (let i = 0; i < n; i++) {
        if (!hasParam(e.params, 3 + 2 * i)) break;
        points.push([num(e.params[3 + 2 * i]), num(e.params[4 + 2 * i]), zt]);
      }
    } else {
      for (let i = 0; i < n; i++) {
        if (!hasParam(e.params, 2 + 3 * i)) break;
        points.push(point(e.params, 2 + 3 * i));
      }
    }
    out.push({ pointer: e.pointer, level: e.level, points });
  }
  return out;
}

/** A solid or trimmed surface of the file with its level and its box in the file's own units: the parts it is matched to. */
export interface IgesLevelled {
  /** the 406 name the entity carries ("" for none) */
  readonly name: string;
  /** the directory entry's level (field 5); 0 when the file names none */
  readonly level: number;
  readonly lo: [number, number, number];
  readonly hi: [number, number, number];
}

/**
 * The file's solids (186) and trimmed surfaces (144) with their names, levels and boxes in the file's units. A
 * curved surface's box is its outline's; a solid's is its faces' corners.
 */
export function levelledOf(f: IgesFile): IgesLevelled[] {
  const out: IgesLevelled[] = [];
  const boxed = (pts: readonly [number, number, number][]): { lo: [number, number, number]; hi: [number, number, number] } | null => {
    if (pts.length === 0) return null;
    const lo: [number, number, number] = [Infinity, Infinity, Infinity];
    const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const p of pts) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k] as number);
      hi[k] = Math.max(hi[k], p[k] as number);
    }
    return { lo, hi };
  };
  for (const s of solidsOf(f)) {
    const b = boxed(s.faces.flatMap((fc) => fc.loop));
    if (b) out.push({ name: s.name, level: s.level, ...b });
  }
  for (const t of trimmedOf(f)) {
    const b = boxed(t.outline);
    if (b) out.push({ name: t.name, level: t.level, ...b });
  }
  return out;
}

/**
 * The level of a part read from the file: the one of the entity it is named after (when one such entity has it), else
 * the one whose box, in millimetres (the file's unit applied), is the part's. Undefined when no entity settles it, or when
 * the entities it could be disagree.
 */
export function levelOfPart(levels: readonly IgesLevelled[], unitMm: number, name: string, box: { lo: readonly number[]; hi: readonly number[] }): number | undefined {
  const named = name === "" ? [] : levels.filter((l) => l.name === name);
  const pool = named.length > 0 ? named : levels.filter((l) => l.name === "");
  if (pool.length === 0) return undefined;
  if (named.length > 0 && named.every((l) => l.level === named[0]?.level)) return named[0]?.level;
  const diag = Math.hypot(...[0, 1, 2].map((k) => ((box.hi[k] as number) - (box.lo[k] as number))));
  const tol = 0.01 * diag + 0.1;
  const hits = pool.filter((l) => [0, 1, 2].every((k) => Math.abs(l.lo[k] * unitMm - (box.lo[k] as number)) <= tol && Math.abs(l.hi[k] * unitMm - (box.hi[k] as number)) <= tol));
  const levels2 = new Set(hits.map((h) => h.level));
  return hits.length > 0 && levels2.size === 1 ? hits[0]?.level : undefined;
}

/**
 * The names of the file's levels, from its 406 form 3 entities (the level definitions some programs write as LEVELDEF):
 * each's parameters are a count of two, then the level's number and its name. Read from pth68's Rhino sphere, Zetison's
 * BeTSSi (`Standard`, `Ebene 01`...) and the ConceptFORGE and WaterLily kite files; the count's meaning is inferred
 * from those (it is always 2 there), not from the spec.
 */
export function levelNamesOf(f: IgesFile): Map<number, string> {
  const names = new Map<number, string>();
  for (const e of f.entities.values()) {
    if (e.type !== 406 || e.form !== 3) continue;
    const n = num(e.params[1]);
    const name = str(e.params[2]);
    if (name !== "" && num(e.params[0]) === 2) names.set(n, name);
  }
  return names;
}
