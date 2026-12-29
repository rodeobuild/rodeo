// ACIS solid data, the reading side. parseAcis takes the bytes of one ACIS model, either SAT text
// (already deciphered, as dxf.ts and dwg.ts give it on Entry.data) or SAB binary, and returns its bodies in the neutral model of
// brep.ts. AutoCAD keeps these bytes in the 3DSOLID, REGION and BODY entities: as ciphered SAT text in
// files up to 2010, and as SAB in the ACDSDATA section of later ones. Each form is first tokenized
// into one list of records (an entity name and the values after it), then one builder walks the
// records from each body down. The field order follows the Spatial SAT and SAB notes as ezdxf (MIT
// licence) reads them: from version 700 every record has an id and a pattern pointer after its
// attribute pointer, and from 500 edges carry their parameters. Cones, spheres, tori and the spline
// and intcurve kinds are read from the same notes; the samples have none of them, so those readers
// are not checked against a file.

import type { BrepBody, BrepCoedge, BrepCurve, BrepEdge, BrepFace, BrepLoop, BrepShell, BrepSurface, V3 } from "@rodeo.build/brep";
import { decodeLatin1 } from "@rodeo.build/format";

/**
 * Keywords of SAT text that stand for a flag, with the value SAB writes them as. The flag's value is
 * true for the reversed sense, reverse_v and double-sided, as the SAB tags show (a SAB face that is
 * forward and single is tag 0x0B, the false one, beside the same face written as SAT keywords).
 */
const FLAG_WORDS: ReadonlyMap<string, boolean> = new Map([
  ["reversed", true], ["reverse_v", true], ["double", true], ["out", true], ["T", true], ["yes", true],
  ["forward", false], ["forward_v", false], ["single", false], ["in", false], ["F", false], ["no", false],
]);
/** Records that end the geometry: the end marker, and the history data after it. */
const END_RECORDS: ReadonlySet<string> = new Set(["End-of-ACIS-data", "End-of-ASM-data", "Begin-of-ACIS-History-data"]);
/** From this version on, each record has an id and a pattern pointer after its attribute pointer. */
const ID_FROM = 700;
/** From this version on, edges carry their start and end parameters and a convexity. */
const PARAMS_FROM = 500;
const SAB_SIGNATURE_LENGTH = 15;
const TAU = 2 * Math.PI;

/** Raised for anything in the data this reader does not expect; a body that raises it is skipped. */
class AcisError extends Error {}

/** One value of a record, in the order the file gives it. Both forms tokenize into these. */
export type AcisValue =
  /** a pointer to another record by its index, -1 for none */
  | { readonly kind: "ptr"; readonly index: number }
  | { readonly kind: "int"; readonly value: number }
  | { readonly kind: "dbl"; readonly value: number }
  /** a string; SAT writes it as @length text, SAB with a length tag */
  | { readonly kind: "str"; readonly value: string }
  /** a keyword or logical: true for reversed, reverse_v and double, false for their opposites; SAB writes the same bit as tag 0x0A or 0x0B */
  | { readonly kind: "flag"; readonly value: boolean }
  /** a name inside a record, such as a subtype's name (exactsur) */
  | { readonly kind: "word"; readonly value: string }
  | { readonly kind: "open" }
  | { readonly kind: "close" };

export interface AcisRecord {
  readonly name: string;
  readonly values: readonly AcisValue[];
}

export interface AcisFile {
  readonly form: "sat" | "sab";
  readonly version: number;
  readonly flags: number;
  /**
   * every record, attribute records included; a pointer is an index into this list. A SAT file whose
   * records carry their own numbers (ACIS 20 and up write -n before each name) is indexed by those
   * numbers instead, so the list is sparse there and a pointer names the record with that number.
   */
  readonly records: readonly (AcisRecord | undefined)[];
  /** true when the records carry their own numbers */
  readonly indexed: boolean;
  /** the length of one ACIS unit in millimetres, from the header's scale; 1 when the header gives none */
  readonly mmPerUnit: number;
  /** why tokenizing stopped before the end, when it did; the records before it are kept */
  readonly stopped?: string;
}

/** The bodies of one ACIS model, and the bodies that could not be read with the reason for each. */
export interface AcisReport {
  readonly bodies: readonly BrepBody[];
  /** record is the index of the body record, or -1 for a problem with the file as a whole */
  readonly failed: readonly { readonly record: number; readonly reason: string }[];
  /** the form the bytes were in, and the ACIS version from the header (0 when the header would not read) */
  readonly form: "sat" | "sab";
  readonly version: number;
  /** the header's scale: the length of one unit in millimetres (1 when the header gives none) */
  readonly mmPerUnit: number;
}

/** The records of one ACIS model before any are read: the survey and the checks walk them by name. */
export function tokenizeAcis(data: Uint8Array): AcisFile {
  return isBinary(data) ? tokenizeSab(data) : tokenizeSat(data);
}

/** How the lengths of a model are placed. */
export interface AcisOptions {
  /**
   * The millimetres in one unit of the output. The file's own scale (its header's mm per unit) converts
   * the model's lengths to it. Omitted, the model keeps its own units: a DWG or DXF drawing's solids are
   * in the drawing's units, and AutoCAD writes the scale of its drawing units (25.4 for an inch drawing),
   * so converting them would make every solid 25 times too large.
   */
  readonly mmPerUnit?: number;
}

/** The bodies of an ACIS model in SAT text or SAB binary form. A body that cannot be read is left out. */
export function parseAcis(data: Uint8Array, options: AcisOptions = {}): BrepBody[] {
  return parseAcisReport(data, options).bodies.slice();
}

/** As parseAcis, and also says which bodies failed and why. */
export function parseAcisReport(data: Uint8Array, options: AcisOptions = {}): AcisReport {
  const form = isBinary(data) ? "sab" : "sat";
  let file: AcisFile;
  try {
    file = form === "sab" ? tokenizeSab(data) : tokenizeSat(data);
  } catch (error) {
    return { bodies: [], failed: [{ record: -1, reason: messageOf(error) }], form, version: 0, mmPerUnit: 1 };
  }
  // the factor from the file's units to the output's: 1 when the output keeps the file's units
  const scale = options.mmPerUnit && options.mmPerUnit > 0 ? file.mmPerUnit / options.mmPerUnit : 1;
  const bodies: BrepBody[] = [];
  const failed: { record: number; reason: string }[] = [];
  if (file.stopped !== undefined) failed.push({ record: -1, reason: file.stopped });
  file.records.forEach((rec, index) => {
    if (rec?.name !== "body") return;
    try {
      bodies.push(new Reader(file, scale).body(index));
    } catch (error) {
      failed.push({ record: index, reason: messageOf(error) });
    }
  });
  return { bodies, failed, form, version: file.version, mmPerUnit: file.mmPerUnit };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * True when the bytes open with an ACIS or ASM binary signature. The 2018 DWG blob in
 * acadsharp/samples/sample_AC1032.dwg opens with ASM BinaryFile4, the Shape Manager fork of the format.
 * Anything else is taken for SAT text.
 */
function isBinary(data: Uint8Array): boolean {
  const head = latin1(data, 0, SAB_SIGNATURE_LENGTH);
  return head.startsWith("ACIS BinaryFile") || head.startsWith("ASM BinaryFile");
}

function latin1(data: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length && i < data.length; i++) out += String.fromCharCode(data[i]);
  return out;
}

// ---- SAT text --------------------------------------------------------------------------------------

/**
 * Tokenizes SAT text. The header is its first line (version, record count, entity count and flags),
 * then the application lines, then the resolution line; records start at the first line that opens with
 * a letter. Each record is a name, then its values, then a "#". Values are $n pointers, numbers, "@n"
 * strings (n characters after a space), I or -I for the infinite bounds, keywords, and braces around
 * a subtype's block.
 */
function tokenizeSat(data: Uint8Array): AcisFile {
  const text = decodeLatin1(data);
  const lines = text.split("\n");
  const head = lines[0].trim().split(/\s+/).map(Number);
  if (head.length < 4 || head.slice(0, 4).some((n) => !Number.isFinite(n))) throw new AcisError("SAT header line is not four numbers");
  // A numbered file (ACIS 20 and up) starts its records at the first line that opens with -n, and anything
  // before it (such as a one-line lock string) is not a record; other files start at the first letter line.
  const numbered = lines.findIndex((line, i) => i >= 3 && /^\s*-\d+\s+[A-Za-z]/.test(line));
  let first = 1;
  if (numbered >= 0) first = numbered;
  else while (first < lines.length && !isRecordLine(lines[first])) first++;
  const source = lines.slice(first).join("\n");
  // the header's scale: the first number of the line after the product and date lines, the length of one unit in millimetres
  const scale = Number(lines[2]?.trim().split(/\s+/)[0]);
  const mmPerUnit = Number.isFinite(scale) && scale > 0 ? scale : 1;

  const records: AcisRecord[] = [];
  // each record's own number when the file numbers them, read from the -n before its name
  const recordIds: (number | undefined)[] = [];
  let pendingId: number | undefined;
  const finish = (name: string, values: AcisValue[]): void => {
    records.push({ name, values });
    recordIds.push(pendingId);
    pendingId = undefined;
  };
  const space = /\s*/y;
  const word = /[^\s#{}]+/y;
  const pointer = /\$(-?\d+)/y;
  const stringHead = /@(\d+) /y;
  let at = 0;
  let name: string | undefined;
  let values: AcisValue[] = [];
  let stopped: string | undefined;
  try {
    for (;;) {
      space.lastIndex = at;
      space.exec(source);
      at = space.lastIndex;
      if (at >= source.length) break;
      const c = source[at];
      if (c === "#") {
        if (name !== undefined) finish(name, values);
        else pendingId = undefined;
        name = undefined;
        values = [];
        at++;
      } else if (c === "{" || c === "}") {
        values.push({ kind: c === "{" ? "open" : "close" });
        at++;
      } else if (c === "$") {
        pointer.lastIndex = at;
        const m = pointer.exec(source);
        if (!m) throw new AcisError(`bad pointer near ${JSON.stringify(source.slice(at, at + 12))}`);
        values.push({ kind: "ptr", index: Number(m[1]) });
        at = pointer.lastIndex;
      } else if (c === "@") {
        stringHead.lastIndex = at;
        const m = stringHead.exec(source);
        if (!m) throw new AcisError(`bad string near ${JSON.stringify(source.slice(at, at + 12))}`);
        const start = stringHead.lastIndex;
        const length = Number(m[1]);
        // a string that runs past the text is refused: the records after it would be read from nothing
        if (start + length > source.length) throw new AcisError(`the SAT string of ${length} characters at byte ${start} runs past the end of the text`);
        values.push({ kind: "str", value: source.slice(start, start + length) });
        at = start + length;
      } else {
        word.lastIndex = at;
        const m = word.exec(source);
        if (!m) throw new AcisError(`unreadable text near ${JSON.stringify(source.slice(at, at + 12))}`);
        const w = m[0];
        at = word.lastIndex;
        if (name === undefined) {
          if (pendingId === undefined && /^-\d+$/.test(w)) pendingId = -Number(w);
          else if (END_RECORDS.has(w)) break;
          else name = w;
        } else {
          values.push(classifySat(w));
        }
      }
    }
    if (name !== undefined && !END_RECORDS.has(name)) finish(name, values);
  } catch (error) {
    stopped = messageOf(error);
  }
  const indexed = recordIds.some((id) => id !== undefined);
  // a numbered file is looked up by its numbers; the records without one (a line before the first) are not in it
  const byNumber: (AcisRecord | undefined)[] = [];
  if (indexed) records.forEach((rec, i) => {
    const id = recordIds[i];
    if (id !== undefined) byNumber[id] = rec;
  });
  return { form: "sat", version: head[0], flags: head[3], records: indexed ? byNumber : records, indexed, mmPerUnit, stopped };
}

/**
 * True for a line that can open a record: a letter, not the lock line ACIS 20 and up write before the
 * records (`T @52 ...`, its T or F and a string of letters and digits).
 */
function isRecordLine(line: string): boolean {
  return /^\s*[A-Za-z]/.test(line) && !/^\s*[TF] @\d+ /.test(line);
}

/** One SAT word that is not a name: a number, I (infinite), a keyword, or a word kept as it is. */
function classifySat(w: string): AcisValue {
  if (/^[+-]?\d+$/.test(w)) return { kind: "int", value: Number(w) };
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(w)) return { kind: "dbl", value: Number(w) };
  if (w === "I" || w === "+I") return { kind: "dbl", value: Infinity };
  if (w === "-I") return { kind: "dbl", value: -Infinity };
  const flag = FLAG_WORDS.get(w);
  if (flag !== undefined) return { kind: "flag", value: flag };
  return { kind: "word", value: w };
}

// ---- SAB binary ------------------------------------------------------------------------------------

/**
 * Tokenizes SAB. After the 15-byte signature come four int32s (version, record count, entity count and
 * flags), three tagged strings (product, ACIS version, date) and three tagged doubles (the scale in mm
 * per unit, and the two resolutions). Records follow, each opened by its name (tags 0x0E for every part
 * but the last, 0x0D for the last) and closed by tag 0x11. Tags 0x0A and 0x0B are logicals: 0x0A where the
 * sense is reversed, the surface's v is reversed or the face is double-sided, 0x0B for the opposite and for
 * the infinite bounds. Vectors expand to three doubles, as they do in SAT.
 */
function tokenizeSab(data: Uint8Array): AcisFile {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = SAB_SIGNATURE_LENGTH;
  const version = int32();
  int32(); // record count, zero in the files seen
  int32(); // entity count
  const flags = int32();
  for (let i = 0; i < 3; i++) headerString();
  // the first header double is the scale, the length of one unit in millimetres
  const scale = headerDouble();
  const mmPerUnit = Number.isFinite(scale) && scale > 0 ? scale : 1;
  for (let i = 0; i < 2; i++) headerDouble();
  const records: AcisRecord[] = [];
  let stopped: string | undefined;
  try {
    while (at < data.length) {
      const name = nameParts();
      if (END_RECORDS.has(name)) break;
      const values: AcisValue[] = [];
      for (;;) {
        const tag = byte();
        if (tag === 0x11) break;
        values.push(...valueOf(tag));
      }
      records.push({ name, values });
    }
  } catch (error) {
    stopped = messageOf(error);
  }
  return { form: "sab", version, flags, records, indexed: false, mmPerUnit, stopped };

  function byte(): number {
    if (at >= data.length) throw new AcisError("SAB data ends inside a record");
    return data[at++];
  }
  function int32(): number {
    need(4);
    const v = view.getInt32(at, true);
    at += 4;
    return v;
  }
  function double(): number {
    need(8);
    const v = view.getFloat64(at, true);
    at += 8;
    return v;
  }
  function need(n: number): void {
    if (at + n > data.length) throw new AcisError("SAB data ends early");
  }
  function headerString(): string {
    if (byte() !== 0x07) throw new AcisError("SAB header string tag 7 expected");
    return shortName();
  }
  function headerDouble(): number {
    if (byte() !== 0x06) throw new AcisError("SAB header double tag 6 expected");
    return double();
  }
  /** a record or subtype name: parts with tag 0x0E and a closing part with 0x0D, joined by "-" */
  function nameParts(): string {
    const parts: string[] = [];
    while (at < data.length && data[at] === 0x0e) {
      at++;
      parts.push(shortName());
    }
    if (byte() !== 0x0d) throw new AcisError("SAB name ends without tag 0x0D");
    parts.push(shortName());
    return parts.join("-");
  }
  function shortName(): string {
    const length = byte();
    need(length);
    const s = latin1(data, at, length);
    at += length;
    return s;
  }
  function valueOf(tag: number): AcisValue[] {
    switch (tag) {
      case 0x04:
        return [{ kind: "int", value: int32() }];
      case 0x06:
      case 0x17:
        return [{ kind: "dbl", value: double() }];
      case 0x07:
        return [{ kind: "str", value: shortName() }];
      case 0x08:
      case 0x09: {
        const width = tag === 0x08 ? 2 : 4;
        need(width);
        let length = 0;
        for (let i = 0; i < width; i++) length += data[at + i] * 2 ** (8 * i);
        at += width;
        need(length);
        const s = latin1(data, at, length);
        at += length;
        return [{ kind: "str", value: s }];
      }
      case 0x0a:
        return [{ kind: "flag", value: true }];
      case 0x0b:
        return [{ kind: "flag", value: false }];
      case 0x0c:
        return [{ kind: "ptr", index: int32() }];
      case 0x0d:
      case 0x0e: {
        at--;
        return [{ kind: "word", value: nameParts() }];
      }
      case 0x0f:
        return [{ kind: "open" }];
      case 0x10:
        return [{ kind: "close" }];
      case 0x12: {
        need(4);
        const length = view.getUint32(at, true);
        at += 4;
        need(length);
        const s = latin1(data, at, length);
        at += length;
        return [{ kind: "str", value: s }];
      }
      case 0x13:
      case 0x14:
        return [{ kind: "dbl", value: double() }, { kind: "dbl", value: double() }, { kind: "dbl", value: double() }];
      case 0x15:
        return [{ kind: "int", value: int32() }];
      default:
        throw new AcisError(`unknown SAB tag 0x${tag.toString(16)} at byte ${at - 1}`);
    }
  }
}

// ---- records to model ------------------------------------------------------------------------------

/** Reads the values of one record in order, and checks that each one is the kind its field needs. */
class Fields {
  private at = 0;

  constructor(
    private readonly rec: AcisRecord,
    private readonly form: "sat" | "sab",
  ) {}

  /** The attribute pointer the record opens with: the first of its attributes, or -1. Set by Reader's open. */
  attribute = -1;

  /** How many values of the record are still to read. */
  left(): number {
    return this.rec.values.length - this.at;
  }

  /** True, and the brace consumed, when the next value is an opening brace; nothing is consumed otherwise. */
  openBrace(): boolean {
    if (this.rec.values[this.at]?.kind !== "open") return false;
    this.at++;
    return true;
  }

  /** The next value as a word, consumed; undefined and nothing consumed when it is not a word. */
  word(): string | undefined {
    const v = this.rec.values[this.at];
    if (v?.kind !== "word") return undefined;
    this.at++;
    return v.value;
  }

  /** Skips a logical when one is next; version 106 surfaces have no reverse_v, so their record ends without one. */
  optionalFlag(): void {
    if (this.rec.values[this.at]?.kind === "flag") this.at++;
  }

  /** Skips the whole numbers before the next value: a count some ACIS versions write before a block's form. */
  skipInts(): void {
    while (this.rec.values[this.at]?.kind === "int") this.at++;
  }

  /** Skips the whole numbers before the next value, as skipInts, and gives the last of them (undefined when there were none). */
  skipIntsLast(): number | undefined {
    let last: number | undefined;
    for (let v = this.rec.values[this.at]; v?.kind === "int"; v = this.rec.values[++this.at]) last = v.value;
    return last;
  }

  /**
   * The next value as a word, consumed. SAB writes some of SAT's words as whole numbers: 0 is taken as
   * `zero` (the word SAT writes for it, settled on one twin, see approximationHead), and any other number
   * as "#n", which matches no word, so the caller refuses what it can't read. Undefined, and nothing
   * consumed, when the next value is neither.
   */
  wordOrEnum(zero: string): string | undefined {
    const v = this.rec.values[this.at];
    if (v?.kind === "word") {
      this.at++;
      return v.value;
    }
    if (this.form === "sab" && v?.kind === "int") {
      this.at++;
      return v.value === 0 ? zero : `#${v.value}`;
    }
    return undefined;
  }

  /** The next value when it is a word, not consumed. */
  peekWord(): string | undefined {
    const v = this.rec.values[this.at];
    return v?.kind === "word" ? v.value : undefined;
  }

  /** True when the record was read from SAB binary. */
  get binary(): boolean {
    return this.form === "sab";
  }

  ptr(): number {
    const v = this.take();
    if (v.kind !== "ptr") throw this.wrong("a pointer", v);
    return v.index;
  }

  int(): number {
    const v = this.take();
    if (v.kind !== "int") throw this.wrong("an integer", v);
    return v.value;
  }

  /** An integer that some versions write and others do not: taken only when a pointer follows it. */
  optionalInt(): void {
    const at = this.at;
    if (this.rec.values[at]?.kind === "int" && this.rec.values[at + 1]?.kind === "ptr") this.at++;
  }

  num(): number {
    const v = this.take();
    if (v.kind !== "int" && v.kind !== "dbl") throw this.wrong("a number", v);
    return v.value;
  }

  /** A logical: a keyword, or in the version 106 files of R13 and R14, the integer 0 or 1. */
  flag(): boolean {
    const v = this.take();
    if (v.kind === "int" && (v.value === 0 || v.value === 1)) return v.value === 1;
    if (v.kind !== "flag") throw this.wrong("a flag", v);
    return v.value;
  }

  vec(): V3 {
    return [this.num(), this.num(), this.num()];
  }

  /**
   * One bound of an interval: a number, or the infinite I. In SAT a finite bound is F then its number
   * (F reads as a false flag) and an infinite one is I; in SAB a finite bound is a true logical then
   * its double, and an infinite one a false logical.
   */
  bound(): number {
    const v = this.take();
    if (v.kind === "int" || v.kind === "dbl") return v.value;
    if (v.kind !== "flag") throw this.wrong("an interval bound", v);
    return v.value || this.form === "sat" ? this.num() : Infinity;
  }

  private take(): AcisValue {
    const v = this.rec.values[this.at];
    if (v === undefined) throw new AcisError(`${this.rec.name} has no value ${this.at + 1}`);
    this.at++;
    return v;
  }

  private wrong(what: string, v: AcisValue): AcisError {
    return new AcisError(`${this.rec.name} value ${this.at}: expected ${what}, found ${JSON.stringify(v)}`);
  }
}

/** A surface as its record gives it, in the body's world frame. */
interface SurfaceRead {
  readonly surface: BrepSurface;
  /** true when the surface's own sense is reversed, which turns its normal (only spline surfaces carry one) */
  readonly senseReversed?: boolean;
}

/** The transform a body is placed by: the 3x3 part (row-major, rows are the images of the axes), its inverse, and the translation. */
interface Placement {
  readonly m: readonly number[];
  readonly inv: readonly number[];
  readonly t: V3;
  /** the cube root of |det m|: the scale a radius is multiplied by */
  readonly scale: number;
}

const IDENTITY: Placement = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], inv: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0], scale: 1 };

/** A placement with every length multiplied by k (its linear part and translation; the inverse divides, the normals are unit anyway). */
function scaled(pl: Placement, k: number): Placement {
  if (k === 1) return pl;
  return { m: pl.m.map((x) => x * k), inv: pl.inv.map((x) => x / k), t: [pl.t[0] * k, pl.t[1] * k, pl.t[2] * k], scale: pl.scale * k };
}

/** The last `count` values of a record as numbers in 0 to 1 (a colour), or null when they are not. */
function trailingNumbers(rec: AcisRecord, count: number): number[] | null {
  const tail = rec.values.slice(-count);
  if (tail.length < count) return null;
  const out: number[] = [];
  for (const v of tail) {
    if (v.kind !== "int" && v.kind !== "dbl") return null;
    if (!(v.value >= 0 && v.value <= 1)) return null;
    out.push(v.value);
  }
  return out;
}

/** A surface's approximating B-spline: its degrees, full knot vectors (count + degree + 1 values), the count of control points in each direction, the points u-fastest reversed to v-fastest, and the weights when rational. */
interface SurfaceApproximation {
  readonly degreeU: number;
  readonly degreeV: number;
  readonly knotsU: number[];
  readonly knotsV: number[];
  readonly countU: number;
  readonly countV: number;
  readonly points: V3[];
  readonly weights: number[] | null;
}

/** A curve's approximating B-spline, with its full knot vector and the weights when rational. */
interface CurveApproximation {
  readonly degree: number;
  readonly knots: number[];
  readonly points: V3[];
  readonly weights: number[] | null;
}

/**
 * The head of a subtype block, `{ name full nurbs|nubs`, where a number may sit before `full`: true for a
 * rational approximation, false for a non-rational one, null when the block has none in full. SAB writes
 * the level as a number, not a word: on LibreDWG's `Surface.dwg`, whose DXF twin `Surface.dxf` writes the
 * loft's faces `exactsur full nubs 3 3 open open none none`, the DWG's SAB has `exactsur 0 nubs 3 3 0 0 0 0`.
 * So 0 is `full` (and `open` and `none` below); the other numbers are not settled and are not read.
 */
function approximationHead(f: Fields): boolean | null {
  if (!f.openBrace()) return null;
  if (f.word() === undefined) return null;
  const last = f.skipIntsLast();
  // SAT's word, or SAB's number before the form (the count some versions write may come before it)
  const level = f.peekWord() === "full" ? f.word() : f.binary && last === 0 ? "full" : undefined;
  if (level !== "full") return null;
  const form = f.word();
  if (form !== "nurbs" && form !== "nubs") return null;
  return form === "nurbs";
}

/**
 * The knot vector of one direction. The file gives each distinct knot once with its multiplicity, and
 * the vector's count + degree - 1 knots are its interior; the first and last knot are then written once
 * more to make count + degree + 1, the full form brep.ts keeps. Returns that and the control point count.
 */
function readKnotVector(f: Fields, distinct: number, degree: number): { knots: number[]; count: number } {
  const values: number[] = [];
  const mults: number[] = [];
  for (let i = 0; i < distinct; i++) {
    values.push(f.num());
    const m = f.int();
    if (m < 1) throw new AcisError("knot multiplicity below 1");
    mults.push(m);
  }
  const total = mults.reduce((sum, m) => sum + m, 0);
  const count = total - degree + 1;
  if (degree < 1 || count < degree + 1) throw new AcisError("B-spline knots do not fit their degree");
  // each control point takes at least one value, so a count past the values left cannot be read: refused before the knots are expanded
  if (count > f.left()) throw new AcisError("B-spline control points do not fit their record");
  const inner: number[] = [];
  values.forEach((v, i) => {
    for (let k = 0; k < mults[i]; k++) inner.push(v);
  });
  return { knots: [values[0], ...inner, values[values.length - 1]], count };
}

/**
 * A surface's exact B-spline in full, written `{ exactsur full nurbs 2 3 both open open none none 2 2`
 * (a non-rational one `nubs 3 3 open open none none 4 4`, with no "both" and no weights) then the knot
 * pairs of each direction and the control points. Only an open surface with no singularity
 * is read; a closed or singular one, and any block that is not a full B-spline, returns null.
 */
function readSurfaceApproximation(f: Fields): SurfaceApproximation | null {
  const rational = approximationHead(f);
  if (rational === null) return null;
  const degreeU = f.int();
  const degreeV = f.int();
  // which directions are rational ("both"), written for a rational surface only: `nubs 3 3 open open none none`
  if (rational) f.word();
  const formU = f.wordOrEnum("open");
  const formV = f.wordOrEnum("open");
  const singU = f.wordOrEnum("none");
  const singV = f.wordOrEnum("none");
  if (formU !== "open" || formV !== "open" || singU !== "none" || singV !== "none") return null;
  const distinctU = f.int();
  const distinctV = f.int();
  const u = readKnotVector(f, distinctU, degreeU);
  const v = readKnotVector(f, distinctV, degreeV);
  const total = u.count * v.count;
  const raw: V3[] = [];
  const rawWeights: number[] = [];
  for (let i = 0; i < total; i++) {
    raw.push([f.num(), f.num(), f.num()]);
    if (rational) rawWeights.push(f.num());
  }
  // the file lists the points with u running fastest; brep.ts takes a surface's points with v fastest
  const points: V3[] = new Array(total);
  const weights: number[] | null = rational ? new Array(total) : null;
  for (let iv = 0; iv < v.count; iv++) {
    for (let iu = 0; iu < u.count; iu++) {
      const src = iv * u.count + iu;
      const dst = iu * v.count + iv;
      points[dst] = raw[src];
      if (weights) weights[dst] = rawWeights[src];
    }
  }
  return { degreeU, degreeV, knotsU: u.knots, knotsV: v.knots, countU: u.count, countV: v.count, points, weights };
}

/** A curve's exact B-spline in full, written `{ exactcur full nubs 3 open 13` then the knot pairs and the points; a closed one too when clamped. */
function readCurveApproximation(f: Fields): CurveApproximation | null {
  const rational = approximationHead(f);
  if (rational === null) return null;
  const degree = f.int();
  const form = f.wordOrEnum("open");
  if (form === undefined) return null;
  const distinct = f.int();
  const k = readKnotVector(f, distinct, degree);
  // a closed or periodic curve is read when its knots are clamped at both ends, as an open one's are
  const last = k.knots.length - 1;
  if (form !== "open" && (k.knots[0] !== k.knots[degree] || k.knots[last] !== k.knots[last - degree])) return null;
  const points: V3[] = [];
  const weights: number[] | null = rational ? [] : null;
  for (let i = 0; i < k.count; i++) {
    points.push([f.num(), f.num(), f.num()]);
    if (weights) weights.push(f.num());
  }
  return { degree, knots: k.knots, points, weights };
}

/** The tolerant record names that stand in for a plain topology record (see Reader.record). */
const TOLERANT_OF: ReadonlyMap<string, string> = new Map([
  ["coedge", "tcoedge-coedge"],
  ["edge", "tedge-edge"],
  ["vertex", "tvertex-vertex"],
]);

/**
 * Builds the model of one body. A body's records are read through pointers, each one checked to be the
 * record name its field needs, so a field read in the wrong order fails the body instead of giving wrong
 * geometry. Records shared by several uses (vertices, edges, surfaces) are read once.
 */
class Reader {
  private place: Placement = IDENTITY;
  private readonly points = new Map<number, V3>();
  private readonly curves = new Map<number, BrepCurve>();
  private readonly surfaces = new Map<number, SurfaceRead>();
  private readonly edges = new Map<number, BrepEdge>();

  /** `scale` multiplies every length: 1 keeps the file's own units. */
  constructor(
    private readonly file: AcisFile,
    private readonly scale: number,
  ) {}

  body(index: number): BrepBody {
    const f = this.open(index, "body", true);
    f.optionalInt(); // a count that ACIS 31 writes before the lump
    const lump = f.ptr();
    f.ptr(); // wire
    const transform = f.ptr();
    this.place = scaled(transform < 0 ? IDENTITY : this.transform(transform), this.scale);
    const colour = this.colourOf(f.attribute);
    const shells: BrepShell[] = [];
    const seenLumps = new Set<number>();
    for (let l = lump; l >= 0; ) {
      // a chain that comes back to a lump it has read would never end: refused
      if (seenLumps.has(l)) throw new AcisError(`lump chain of body ${index} loops back to lump ${l}`);
      seenLumps.add(l);
      const lf = this.open(l, "lump", true);
      const next = lf.ptr();
      const seenShells = new Set<number>();
      for (let s = lf.ptr(); s >= 0; ) {
        if (seenShells.has(s)) throw new AcisError(`shell chain of lump ${l} loops back to shell ${s}`);
        seenShells.add(s);
        const r = this.shell(s);
        shells.push(r.shell);
        s = r.next;
      }
      l = next;
    }
    return colour ? { shells, colour } : { shells };
  }

  /** The fields of a record after its attribute pointer, and after the id and pattern from version 700. */
  private open(index: number, name: string, pattern: boolean): Fields {
    const rec = this.record(index, name);
    const f = new Fields(rec, this.file.form);
    f.attribute = f.ptr();
    if (this.file.version >= ID_FROM) {
      f.int();
      // The Spatial-numbered files (header numbers 2000 to 3100, whatever release their product names) write
      // one more integer before the pattern; Autodesk's ASM numbers (20800 and up) do not
      if (pattern && this.file.version >= 2000 && this.file.version < 10000) f.int();
      if (pattern) f.ptr();
    }
    return f;
  }

  /**
   * The colour an attribute chain gives an entity: the first rgb_color attribute along the chain from
   * `first`, its last three values being red, green and blue in 0 to 1. Undefined when there is none.
   */
  private colourOf(first: number): V3 | undefined {
    let at = first;
    for (let guard = 0; at >= 0 && guard < 64; guard++) {
      const rec = this.file.records[at];
      if (rec === undefined) return undefined;
      if (rec.name === "rgb_color-st-attrib") {
        const c = trailingNumbers(rec, 3);
        return c ? [c[0], c[1], c[2]] : undefined;
      }
      // an attribute's next attribute is the pointer after its id (or after its own attribute before version 700)
      const next = rec.values[this.file.version >= ID_FROM ? 2 : 1];
      at = next?.kind === "ptr" ? next.index : -1;
    }
    return undefined;
  }

  /**
   * The record a pointer names, which must have the name asked for. A tolerant record (Revit and ShapeManager's
   * tcoedge-coedge, tedge-edge and tvertex-vertex) is its plain counterpart with a tolerance added at its end,
   * and its first values are the same, so it is read as the plain record.
   */
  private record(index: number, name: string): AcisRecord {
    const rec = this.file.records[index];
    if (rec === undefined) throw new AcisError(`pointer ${index} is past the last record`);
    if (rec.name !== name && TOLERANT_OF.get(name) !== rec.name) throw new AcisError(`pointer ${index} is a ${rec.name}, not a ${name}`);
    return rec;
  }

  private transform(index: number): Placement {
    const f = this.open(index, "transform", false);
    const m: number[] = [];
    for (let i = 0; i < 9; i++) m.push(f.num());
    const t: V3 = [f.num(), f.num(), f.num()];
    const inv = invert3(m);
    return { m, inv, t, scale: Math.cbrt(Math.abs(det3(m))) };
  }

  private shell(index: number): { shell: BrepShell; next: number } {
    const f = this.open(index, "shell", true);
    const next = f.ptr();
    const subshell = f.ptr();
    const firstFace = f.ptr();
    if (f.left() > 1) f.ptr(); // wire, which the version 106 files of R13 and R14 do not have
    f.ptr(); // lump
    const faces: BrepFace[] = [];
    const seen = new Set<number>();
    for (let fi = firstFace; fi >= 0; ) {
      if (seen.has(fi)) throw new AcisError(`face chain of shell ${index} loops back to face ${fi}`);
      const r = this.face(fi);
      faces.push(r.face);
      seen.add(fi);
      fi = r.next;
    }
    if (subshell >= 0) {
      for (const first of this.subshellFaces(subshell, new Set())) {
        for (let fi = first; fi >= 0 && !seen.has(fi); ) {
          const r = this.face(fi);
          faces.push(r.face);
          seen.add(fi);
          fi = r.next;
        }
      }
    }
    return { shell: { faces }, next };
  }

  /**
   * The faces a subshell holds. Its layout is not confirmed, so the faces are found by the pointers the
   * subshell record makes to face records, and to nested subshells, and nothing else is read from it.
   */
  private subshellFaces(index: number, visited: Set<number>): number[] {
    if (visited.has(index)) return [];
    visited.add(index);
    const rec = this.file.records[index];
    if (rec === undefined || rec.name !== "subshell") throw new AcisError(`pointer ${index} is not a subshell`);
    const out: number[] = [];
    for (const v of rec.values) {
      if (v.kind !== "ptr" || v.index < 0) continue;
      const target = this.file.records[v.index];
      if (target?.name === "face") out.push(v.index);
      else if (target?.name === "subshell") out.push(...this.subshellFaces(v.index, visited));
    }
    return out;
  }

  private face(index: number): { face: BrepFace; next: number } {
    const f = this.open(index, "face", true);
    const next = f.ptr();
    const loop = f.ptr();
    f.ptr(); // shell
    f.ptr(); // subshell
    const surface = f.ptr();
    const reversedSense = f.flag();
    const doubleSided = f.flag();
    if (doubleSided) f.flag(); // containment, in or out, for a face seen from both sides
    if (surface < 0) throw new AcisError(`face ${index} has no surface`);
    const read = this.surfaceOf(surface);
    const loops: BrepLoop[] = [];
    const seenLoops = new Set<number>();
    for (let li = loop; li >= 0; ) {
      if (seenLoops.has(li)) throw new AcisError(`loop chain of face ${index} loops back to loop ${li}`);
      seenLoops.add(li);
      const r = this.loop(li);
      loops.push(r.loop);
      li = r.next;
    }
    // The face's outward normal runs against the surface's when its sense is reversed. reverse_v does not
    // turn a face over: TS1's planes carry it with loops that run about the stored normal, turned by the
    // sense alone. No other corpus file has reverse_v.
    // a spline surface whose sense is reversed has its normal turned, as a reversed face has its own
    const reversed = reversedSense !== (read.senseReversed === true);
    const colour = this.colourOf(f.attribute);
    return { face: { surface: read.surface, reversed, loops, doubleSided, ...(colour ? { colour } : {}) }, next };
  }

  private loop(index: number): { loop: BrepLoop; next: number } {
    const f = this.open(index, "loop", true);
    const next = f.ptr();
    const first = f.ptr();
    f.ptr(); // face
    const coedges: BrepCoedge[] = [];
    let c = first;
    for (let guard = 0; ; guard++) {
      if (guard > this.file.records.length) throw new AcisError(`loop ${index} coedges do not close`);
      const r = this.coedge(c);
      coedges.push(r.coedge);
      c = r.next;
      if (c === first) break;
      if (c < 0) throw new AcisError(`loop ${index} coedge ring is open`);
    }
    return { loop: { coedges }, next };
  }

  private coedge(index: number): { coedge: BrepCoedge; next: number } {
    const f = this.open(index, "coedge", true);
    const next = f.ptr();
    f.ptr(); // previous
    f.ptr(); // partner
    const edge = f.ptr();
    const reversed = f.flag();
    f.ptr(); // loop
    f.optionalInt(); // a counter that SAB keeps and SAT does not
    f.ptr(); // pcurve
    return { coedge: { edge: this.edgeOf(edge), reversed }, next };
  }

  private edgeOf(index: number): BrepEdge {
    const known = this.edges.get(index);
    if (known !== undefined) return known;
    const f = this.open(index, "edge", true);
    const startVertex = f.ptr();
    const startParam = this.hasParams() ? f.num() : undefined;
    const endVertex = f.ptr();
    const endParam = this.hasParams() ? f.num() : undefined;
    f.ptr(); // coedge
    const curve = f.ptr();
    const reversed = f.flag();
    const start = this.pointOf(startVertex);
    const end = this.pointOf(endVertex);
    const model = curve < 0 ? null : this.curveOf(curve);
    let t0: number;
    let t1: number;
    if (startParam !== undefined && endParam !== undefined) {
      // the file gives them along the edge, so an edge against its curve has them negated
      t0 = reversed ? -startParam : startParam;
      t1 = reversed ? -endParam : endParam;
      // a line's file parameters can miss its vertices (Revit's tolerant edges in tbc_SolidFile.sat, whose
      // vertices lie on their lines between the parameters the file gives): the vertices are the edge's ends,
      // so their places on the line are the parameters
      if (model?.kind === "line" && (lineMisses(model, t0, start) || lineMisses(model, t1, end))) {
        t0 = paramOf(model, start);
        t1 = paramOf(model, end);
      }
    } else if (model === null) {
      t0 = 0;
      t1 = 0;
    } else {
      t0 = paramOf(model, start);
      t1 = wrapParam(model, t0, paramOf(model, end), reversed);
    }
    const edge: BrepEdge = { start, end, curve: model, t0, t1, reversed };
    this.edges.set(index, edge);
    return edge;
  }

  /** Versions before 500 keep no edge parameters; the edge's vertices give them instead. */
  private hasParams(): boolean {
    return this.file.version >= PARAMS_FROM;
  }

  private pointOf(vertex: number): V3 {
    const known = this.points.get(vertex);
    if (known !== undefined) return known;
    const f = this.open(vertex, "vertex", true);
    f.ptr(); // edge
    f.optionalInt(); // reference count, written from about version 21000 on
    const point = f.ptr();
    if (point < 0) throw new AcisError(`vertex ${vertex} has no point`);
    const pf = this.open(point, "point", true);
    const p = placePoint(this.place, pf.vec());
    this.points.set(vertex, p);
    return p;
  }

  private curveOf(index: number): BrepCurve {
    const known = this.curves.get(index);
    if (known !== undefined) return known;
    const rec = this.file.records[index];
    if (rec === undefined) throw new AcisError(`pointer ${index} is past the last record`);
    let curve: BrepCurve;
    if (rec.name === "straight-curve") {
      const f = this.open(index, rec.name, true);
      const origin = f.vec();
      const dir = f.vec();
      curve = { kind: "line", origin: placePoint(this.place, origin), dir: placeVector(this.place, dir) };
    } else if (rec.name === "ellipse-curve") {
      const f = this.open(index, rec.name, true);
      const center = f.vec();
      const normal = f.vec();
      const major = f.vec();
      const ratio = f.num();
      curve = {
        kind: "ellipse",
        center: placePoint(this.place, center),
        normal: placeNormal(this.place, normal),
        major: placeVector(this.place, major),
        ratio,
      };
    } else if (rec.name === "intcurve-curve") {
      // an intersection curve carries an approximating B-spline; a reversed one is not read (see Open questions)
      const f = this.open(index, rec.name, true);
      const reversedSense = f.flag();
      const approx = reversedSense ? null : this.tryRead(() => readCurveApproximation(f));
      curve = approx
        ? { kind: "nurbs", degree: approx.degree, knots: approx.knots, points: approx.points.map((p) => placePoint(this.place, p)), weights: approx.weights }
        : { kind: "unknown", name: subtypeName(rec) };
    } else {
      curve = { kind: "unknown", name: subtypeName(rec) };
    }
    this.curves.set(index, curve);
    return curve;
  }

  private surfaceOf(index: number): SurfaceRead {
    const known = this.surfaces.get(index);
    if (known !== undefined) return known;
    const rec = this.file.records[index];
    if (rec === undefined) throw new AcisError(`pointer ${index} is past the last record`);
    const read = this.readSurface(index, rec);
    this.surfaces.set(index, read);
    return read;
  }

  private readSurface(index: number, rec: AcisRecord): SurfaceRead {
    const p = this.place;
    switch (rec.name) {
      case "plane-surface": {
        const f = this.open(index, rec.name, true);
        const origin = f.vec();
        const normal = f.vec();
        const uDir = f.vec();
        f.optionalFlag(); // reverse_v, read to keep the record in step; the version 106 files have none; see face()
        return {
          surface: { kind: "plane", origin: placePoint(p, origin), normal: placeNormal(p, normal), uDir: placeVector(p, uDir) },
        };
      }
      case "cone-surface": {
        const f = this.open(index, rec.name, true);
        const origin = f.vec();
        const axis = f.vec();
        const major = f.vec();
        const ratio = f.num();
        f.bound(); // the u range, I I in every file seen
        f.bound();
        const sinHalf = f.num();
        const cosHalf = f.num();
        f.num(); // the u parameter's scale
        f.optionalFlag(); // reverse_v, read to keep the record in step; the version 106 files have none; see face()
        return {
          surface: {
            kind: "cone",
            origin: placePoint(p, origin),
            axis: placeVector(p, axis),
            major: placeVector(p, major),
            ratio,
            sinHalf,
            cosHalf,
          },
        };
      }
      case "sphere-surface": {
        const f = this.open(index, rec.name, true);
        const center = f.vec();
        const radius = f.num();
        const pole = f.vec();
        const uDir = f.vec();
        f.optionalFlag(); // reverse_v, read to keep the record in step; the version 106 files have none; see face()
        return {
          surface: {
            kind: "sphere",
            center: placePoint(p, center),
            radius: radius * p.scale,
            uDir: placeVector(p, uDir),
            pole: placeVector(p, pole),
          },
        };
      }
      case "torus-surface": {
        const f = this.open(index, rec.name, true);
        const center = f.vec();
        const axis = f.vec();
        const major = f.num();
        const minor = f.num();
        const uDir = f.vec();
        f.optionalFlag(); // reverse_v, read to keep the record in step; the version 106 files have none; see face()
        return {
          surface: {
            kind: "torus",
            center: placePoint(p, center),
            axis: placeVector(p, axis),
            major: major * p.scale,
            minor: minor * p.scale,
            uDir: placeVector(p, uDir),
          },
        };
      }
      case "spline-surface": {
        // a spline's own B-spline (exactsur, or another subtype's approximation); a procedural one with none is unknown
        const f = this.open(index, rec.name, true);
        const senseReversed = f.flag();
        const approx = this.tryRead(() => readSurfaceApproximation(f));
        if (!approx) return { surface: { kind: "unknown", name: subtypeName(rec) } };
        return {
          surface: {
            kind: "nurbs",
            degreeU: approx.degreeU,
            degreeV: approx.degreeV,
            knotsU: approx.knotsU,
            knotsV: approx.knotsV,
            countU: approx.countU,
            countV: approx.countV,
            points: approx.points.map((q) => placePoint(p, q)),
            weights: approx.weights,
          },
          senseReversed,
        };
      }
      default:
        return { surface: { kind: "unknown", name: subtypeName(rec) } };
    }
  }

  /** The result of a read of a block's data, or null when it breaks off: such a block is left unknown, and the rest of the body still reads. */
  private tryRead<T>(read: () => T | null): T | null {
    try {
      return read();
    } catch {
      return null;
    }
  }
}

/** A record's name with its first subtype name, for the surfaces and curves this reader leaves unread. */
function subtypeName(rec: AcisRecord): string {
  for (const v of rec.values) {
    if (v.kind === "word") return `${rec.name} ${v.value}`;
  }
  return rec.name;
}

// ---- geometry helpers ----------------------------------------------------------------------------

function placePoint(pl: Placement, p: V3): V3 {
  const v = placeVector(pl, p);
  return [v[0] + pl.t[0], v[1] + pl.t[1], v[2] + pl.t[2]];
}

/** A direction or length under the placement's linear part. */
function placeVector(pl: Placement, v: V3): V3 {
  const m = pl.m;
  return [
    v[0] * m[0] + v[1] * m[3] + v[2] * m[6],
    v[0] * m[1] + v[1] * m[4] + v[2] * m[7],
    v[0] * m[2] + v[1] * m[5] + v[2] * m[8],
  ];
}

/**
 * A unit normal under the placement. Points move by p·M, so their linear map acting on columns is Mᵀ, and
 * a normal takes the inverse transpose of that map: M⁻¹ applied to the normal as a column. That keeps it
 * perpendicular to the moved surface, which applying M itself would not.
 */
function placeNormal(pl: Placement, n: V3): V3 {
  const i = pl.inv;
  const out: V3 = [
    n[0] * i[0] + n[1] * i[1] + n[2] * i[2],
    n[0] * i[3] + n[1] * i[4] + n[2] * i[5],
    n[0] * i[6] + n[1] * i[7] + n[2] * i[8],
  ];
  const len = Math.hypot(out[0], out[1], out[2]);
  if (len === 0) throw new AcisError("zero normal");
  return [out[0] / len, out[1] / len, out[2] / len];
}

function det3(m: readonly number[]): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function invert3(m: readonly number[]): number[] {
  const d = det3(m);
  if (Math.abs(d) < 1e-300) throw new AcisError("transform is singular");
  return [
    (m[4] * m[8] - m[5] * m[7]) / d,
    (m[2] * m[7] - m[1] * m[8]) / d,
    (m[1] * m[5] - m[2] * m[4]) / d,
    (m[5] * m[6] - m[3] * m[8]) / d,
    (m[0] * m[8] - m[2] * m[6]) / d,
    (m[2] * m[3] - m[0] * m[5]) / d,
    (m[3] * m[7] - m[4] * m[6]) / d,
    (m[1] * m[6] - m[0] * m[7]) / d,
    (m[0] * m[4] - m[1] * m[3]) / d,
  ];
}

/** True when the line at parameter t is not at p (to a tolerance that scales with the line's place in the model). */
function lineMisses(curve: BrepCurve, t: number, p: V3): boolean {
  if (curve.kind !== "line") return false;
  const at: V3 = [curve.origin[0] + t * curve.dir[0], curve.origin[1] + t * curve.dir[1], curve.origin[2] + t * curve.dir[2]];
  const tol = 1e-6 * (1 + Math.hypot(p[0], p[1], p[2]));
  return Math.hypot(at[0] - p[0], at[1] - p[1], at[2] - p[2]) > tol;
}

/** The curve parameter of the point on the curve nearest to p, taken from its position in the curve's frame. */
function paramOf(curve: BrepCurve, p: V3): number {
  if (curve.kind === "line") {
    const d: V3 = [p[0] - curve.origin[0], p[1] - curve.origin[1], p[2] - curve.origin[2]];
    return dot(d, curve.dir) / dot(curve.dir, curve.dir);
  }
  if (curve.kind === "ellipse") {
    const n = cross(curve.normal, curve.major);
    const nn: V3 = [n[0] * curve.ratio, n[1] * curve.ratio, n[2] * curve.ratio];
    const d: V3 = [p[0] - curve.center[0], p[1] - curve.center[1], p[2] - curve.center[2]];
    return Math.atan2(dot(d, nn) / dot(nn, nn), dot(d, curve.major) / dot(curve.major, curve.major));
  }
  return NaN;
}

/**
 * The end parameter of an edge without parameters in the file: taken from its end vertex, and kept in the
 * edge's direction. A closed edge (both vertices at one point) runs once round an ellipse.
 */
function wrapParam(curve: BrepCurve, t0: number, te: number, reversed: boolean): number {
  if (curve.kind !== "ellipse") return te;
  const mod = (x: number) => ((x % TAU) + TAU) % TAU;
  let span = reversed ? -mod(t0 - te) : mod(te - t0);
  if (Math.abs(span) < 1e-12) span = reversed ? -TAU : TAU;
  return t0 + span;
}

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
