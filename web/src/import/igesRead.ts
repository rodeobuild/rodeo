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
      out.push(record.slice(start, start + Number(h[1])));
      i = start + Number(h[1]);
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
  for (let k = 0; k + 1 < dir.length; k += 2) {
    const a = dir[k] as string;
    const b = dir[k + 1] as string;
    const pointer = k + 1;
    const record = data.get(pointer);
    if (record === undefined) throw new Error(`IGES entity ${pointer} has no parameter data`);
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
  return { global, entities };
}

/** The millimetres in one unit, from the name Global parameter 15 gives (1 for millimetres or a name not listed). */
export function unitMillimetres(name: string): number {
  const table: Record<string, number> = { IN: 25.4, INCH: 25.4, MM: 1, CM: 10, M: 1000, FT: 304.8, FEET: 304.8 };
  return table[name.toUpperCase()] ?? 1;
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
