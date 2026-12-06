// Reads an IGES file's text itself, without OpenCascade: the Global section, the Directory Entry section (two lines
// per entity), the Parameter Data section (an entity's parameters, joined across its lines and split at the
// parameter delimiter), and the entities the IGES writer (export/iges.ts) writes: 110 lines, 126 and 128 curves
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
  for (const e of f.entities.values()) {
    if (e.type === 110) {
      take(point(e.params, 0));
      take(point(e.params, 3));
    } else if (e.type === 116) take(point(e.params, 0));
    else if (e.type === 502) vertexList(e).forEach(take);
    else if (e.type === 126) curvePoints(e)?.forEach(take);
    else if (e.type === 128) patchCorners(e)?.forEach(take);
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
  for (let i = 0; i <= k; i++) out.push(point(e.params, pointsAt + 3 * i));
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
  for (let i = 0; i < n; i++) out.push(point(e.params, 1 + 3 * i));
  return out;
}

/** A 504 edge list's edges: the curve's pointer, and each end as a vertex list pointer and a 1-based index into it. */
export function edgeList(e: IgesEntity): { curve: number; start: number; startIndex: number; end: number; endIndex: number }[] {
  const n = num(e.params[0]);
  const out: { curve: number; start: number; startIndex: number; end: number; endIndex: number }[] = [];
  for (let i = 0; i < n; i++) {
    const at = 1 + 5 * i;
    out.push({ curve: num(e.params[at]), start: num(e.params[at + 1]), startIndex: num(e.params[at + 2]), end: num(e.params[at + 3]), endIndex: num(e.params[at + 4]) });
  }
  return out;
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
    out.push({ list: num(e.params[at + 1]), index: num(e.params[at + 2]), forward: num(e.params[at + 3]) === 1 });
    at += 5 + 2 * num(e.params[at + 4]);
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
  for (let i = 0; i < count; i++) out.push(num(e.params[at + 2 + assoc + i]));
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
    const edge = edgeList(list)[use.index - 1];
    if (!edge) return [];
    const from = f.entities.get(edge.start);
    const to = f.entities.get(edge.end);
    if (!from || !to || from.type !== 502 || to.type !== 502) return [];
    const at = use.forward ? vertexList(from)[edge.startIndex - 1] : vertexList(to)[edge.endIndex - 1];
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
  /** the fifth parameter of each string: 1.5708 (a right angle) in every public file checked; read as the text's angle, unverified */
  readonly angle: number;
  readonly text: string;
}

/**
 * The general notes of a file (212). Each note holds NN strings, each as a block of twelve values and its text:
 * the character count, width, height, font, an angle, three zeros, the origin (x, y, z) and the text. Form 0 has
 * one string; form 6 (checked on forIGES's f408x) has more. The origin is the block's ninth to eleventh value.
 */
export function notesOf(f: IgesFile): IgesNote[] {
  const out: IgesNote[] = [];
  for (const e of f.entities.values()) {
    if (e.type !== 212) continue;
    const strings = Math.max(1, num(e.params[0]));
    for (let i = 0; i < strings; i++) {
      const s = 1 + 12 * i;
      const text = str(e.params[s + 11]);
      if (text === "" && num(e.params[s]) === 0) continue;
      out.push({
        pointer: e.pointer,
        level: e.level,
        at: [num(e.params[s + 8]), num(e.params[s + 9]), num(e.params[s + 10])],
        height: num(e.params[s + 2]),
        width: num(e.params[s + 1]),
        angle: num(e.params[s + 4]),
        text,
      });
    }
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
      for (let i = 0; i < n; i++) points.push([num(e.params[3 + 2 * i]), num(e.params[4 + 2 * i]), zt]);
    } else {
      for (let i = 0; i < n; i++) points.push(point(e.params, 2 + 3 * i));
    }
    out.push({ pointer: e.pointer, level: e.level, points });
  }
  return out;
}
