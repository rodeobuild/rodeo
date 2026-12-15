// Allplan drawing files (.ndw, the German "Teilbild"): the 3D bodies of one drawing file, its macros
// and its 2D lines, as a model (a MeshFile tree in millimetres, z up). Ported to TypeScript from the
// Allplan reader of the OpenAEC Foundation's Open BIM Suite (crates/suite-domain/src/loaders/allplan.rs
// at 027ffb93, LGPL-3.0-or-later, its notice in public/licences/open-bim-suite.txt), which was written
// from the clean-room specification "Allplan-tekenbestand (.ndw) v0.3" alone; the § numbers are that
// specification's.
//
// A drawing file is a 12-byte header and pages of 32,760 bytes; the element stream runs from the third
// page to the end of the last and holds padding, attribute blocks and element records (§2, §3). Records
// of class 0xC6 are 3D bodies (§5): a prism (a bottom and a top ring) or an explicit boundary (edges and
// faces with holes). Their coordinates are world coordinates in millimetres, z up, kept as they are, so
// the drawing files of one project line up. Each body links by key to its element record (class 0xEF or
// 0x6F, §8) for its name and element type; the type gives the body's class (walls, slabs…), and the
// auxiliary bodies (openings, rooms) go in a class that comes in hidden. Macros (§9: furniture, windows,
// doors, railings) are read once per definition (0x5A, the bodies of its 3D representations) and become
// symbols, each placement (0xEB) an instance with its matrix. 2D lines and polylines (0x82, 0x84, §12.1)
// that aren't the plan of a 3D element come in as 2D lines; so do arcs (0x88, a centre, a radius and a
// start angle, a quarter turn drawn: the sweep is not read yet) and texts (0x8c with a readable string,
// its frame, its anchor), as arc and text shapes.
//
// Allplan 2027 writes the same records with pages of 65,528 bytes and a 16-byte id after the 40 bytes
// of each record header, the 24 bits of its length stored low byte first (seen in the drawing files of
// Allplan's public template project, not in the specification): everything in a record past its header
// sits 16 bytes on, and is read as the specification has it. Its pages are handed out as needed: a table
// after the last page says which holds the name and which the elements. It also writes a copy of each
// macro's bodies at the top level, before the definition and with no key; a placed macro's copies are
// left out, as its placements draw them.
//
// Not read: colours and surfaces (they're in the project folder, not the drawing file; the colour table
// of animation.cfg is read by allplanColours.ts, which the import doesn't call yet), element quantities
// (kept only as the reader's data), hatchings, layouts (.npl) and project folders.

import type { ColourTable } from "./allplanColours.ts";
import earcut from "earcut";
import type { NewShape } from "@rodeo.build/vwx/types";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart, MeshTreeInstance } from "@rodeo.build/format";
import { flatFaces } from "@rodeo.build/format";

/** How a drawing file lays out its pages and record headers: the specification's, or Allplan 2027's. */
interface Layout {
  /** the u16 at 2 of the file header */
  readonly version: 2 | 3;
  /** bytes a page (§2) */
  readonly page: number;
  /** how many of what the u16 at 8 of the file header counts make a page */
  readonly unitsPerPage: number;
  /** bytes of a record header (§3) */
  readonly header: number;
  /** the high nibble of byte 7 of a record header */
  readonly mark: number;
  /** the n8 of a record header (§3): its count of 8-byte blocks, from its bytes 17 to 19 */
  readonly n8: (s: Uint8Array, p: number) => number;
}

/** The specification's layout (§2, §3). */
const SPEC: Layout = { version: 2, page: 0x7ff8, unitsPerPage: 2, header: 40, mark: 0x50, n8: (s, p) => (s[p + 18] | (s[p + 19] << 8) | (s[p + 17] << 16)) >>> 0 };
/** Allplan 2027's: twice the page, a 16-byte id after the header, n8 low byte first. */
const ALLPLAN_2027: Layout = { version: 3, page: 0xfff8, unitsPerPage: 4, header: 56, mark: 0x60, n8: (s, p) => (s[p + 17] | (s[p + 18] << 8) | (s[p + 19] << 16)) >>> 0 };

/** Length of the drawing file's name in UTF-16 units (§2). */
const NAME_UNITS = 70;
/** Form of clip and view volumes, not a building part (§5.5). */
const FORM_CLIP = 0x0701;
/** Form of an open surface (§9.3). */
const FORM_OPEN = 0x0201;
/** Most triangles all macro placements of one file may add (a small file can place a large macro many times). */
const MAX_MACRO_TRIANGLES = 4_000_000;
/** How far into a macro definition, past its header, the first representation is searched (§9.1). */
const MACRO_SEARCH = 4096;
/** Where the nested records of a representation start, past its header (§9.1). */
const REPRESENTATION_BODY = 176;
/** Largest coordinate of a 2D point taken (mm, §12.1). */
const MAX_COORDINATE = 1e7;
/** Classes a strictly valid header may have (§3, the resync rule). */
const KNOWN_CLASSES: ReadonlySet<number> = new Set([
  0x02, 0x46, 0x56, 0x5a, 0x62, 0x64, 0x65, 0x6f, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8c, 0x8d, 0x8e, 0x8f, 0xa6, 0xc6, 0xc7, 0xe4, 0xeb,
  0xed, 0xef,
]);

/** The categories visible bodies are split into (§8.5), in class order. */
export type AllplanCategory = "Walls" | "Slabs" | "Columns" | "Beams" | "Foundations" | "Stairs" | "Other";
const CATEGORIES: readonly AllplanCategory[] = ["Walls", "Slabs", "Columns", "Beams", "Foundations", "Stairs", "Other"];
/** The classes of macro bodies, of 2D lines and of the auxiliary bodies (openings, rooms), which comes in hidden. */
export const MACRO_CLASS = "Macros";
export const LINE_CLASS = "2D lines";
export const ARC_CLASS = "2D arcs";
export const TEXT_CLASS = "Texts";
export const AUXILIARY_CLASS = "Auxiliary bodies";

type Rgb = { r: number; g: number; b: number };
/** Fixed colours (the drawing file holds no colour table, §8.5). */
const CATEGORY_COLOR: Record<AllplanCategory, Rgb> = {
  Walls: { r: 0.82, g: 0.79, b: 0.74 },
  Slabs: { r: 0.66, g: 0.69, b: 0.73 },
  Columns: { r: 0.6, g: 0.65, b: 0.75 },
  Beams: { r: 0.72, g: 0.62, b: 0.52 },
  Foundations: { r: 0.52, g: 0.52, b: 0.5 },
  Stairs: { r: 0.8, g: 0.7, b: 0.55 },
  Other: { r: 0.75, g: 0.75, b: 0.75 },
};
/** Colour of the macro bodies (§9.4) and of the auxiliary ones. */
const MACRO_COLOR: Rgb = { r: 0.78, g: 0.64, b: 0.5 };
const AUXILIARY_COLOR: Rgb = { r: 0.6, g: 0.76, b: 0.92 };

/** The label and category of an element type (§8.3); undefined for codes not in the table. */
// Probe-only: allplan.wasm's op 5 gives the same, but a call costs ~2.7 µs there against 0.014 µs here (the check's timings).
export function elementType(group: number, subtype: number): [string, AllplanCategory] | undefined {
  return ELEMENT_TYPES.get((group << 8) | subtype);
}
const ELEMENT_TYPES = new Map<number, [string, AllplanCategory]>([
  [0x0101, ["Wall", "Walls"]],
  [0x0103, ["Column", "Columns"]],
  [0x0104, ["Slab", "Slabs"]],
  [0x0106, ["Beam", "Beams"]],
  [0x0107, ["Foundation", "Foundations"]],
  [0x010a, ["Chimney", "Other"]],
  [0x010e, ["Pier", "Walls"]],
  [0x013e, ["Finish", "Other"]],
  [0x0147, ["Stair part", "Stairs"]],
  [0x0901, ["Profile wall", "Other"]],
  [0x093d, ["Room", "Other"]],
  [0x095f, ["Terrain element", "Other"]],
  [0x5916, ["Door opening", "Other"]],
  [0x5917, ["Window opening", "Other"]],
  [0x5918, ["Niche", "Other"]],
  [0x5919, ["Wall opening", "Other"]],
  [0x591b, ["Beam recess", "Other"]],
  [0x5923, ["Slab opening", "Other"]],
  [0x5924, ["Slab recess", "Other"]],
  [0x592a, ["Door element", "Other"]],
  [0x592b, ["Window element", "Other"]],
  [0x592d, ["Recess element", "Other"]],
]);

/** The key that ties the records of one element together: u32 at 24 and u16 at 12 of the header (§8); a u32 of 0 is no key. */
export type Key = readonly [number, number];
const keyText = (k: Key): string => `${k[0]}:${k[1]}`;

/** A 3D body: its faces in world millimetres, each an outer ring of x, y, z triples, or a triangle of a face with holes. */
export interface AllplanBody {
  /** offset of the record in the file */
  readonly offset: number;
  readonly recordType: number;
  readonly form: number;
  /** 0 or 1 a prism, 4 an explicit boundary (§5) */
  readonly kind: number;
  /** form 0x0201: an open surface (§9.3) */
  readonly open: boolean;
  readonly auxiliary: boolean;
  readonly key: Key;
  /** index into AllplanDrawing.elements when the body is linked (§8.1) */
  element: number | null;
  /** colour number u16 at 20 of the header, which the project folder's animation.cfg names (§10.3) */
  readonly colorNumber: number;
  readonly faces: number[][];
  /** triangles its faces make */
  readonly triangles: number;
  /** the box the record stores after its vertices (mm), when finite */
  readonly box: { lo: [number, number, number]; hi: [number, number, number] } | null;
}

/** The data of an element record, class 0xEF or 0x6F (§8.2). */
export interface AllplanElement {
  readonly offset: number;
  readonly class: number;
  /** trailing spaces and NUL removed, and a trailing `\` (catalogue code); may be empty */
  readonly name: string;
  /** height, thickness, length (m), area (m²), volume (m³) (§8.4) */
  readonly quantities: readonly [number, number, number, number, number];
  /** group and subtype (§8.3), when the record holds a valid type mark */
  readonly typeCode: readonly [number, number] | null;
}

/** A macro definition (0x5A, §9.1) with the 3D bodies of its 3D representations, in definition coordinates; read once, however often it is placed. */
export interface AllplanMacro {
  readonly number: number;
  readonly name: string;
  readonly bodies: AllplanBody[];
  readonly triangles: number;
}

/** What became of a macro placement (§9.2): placed (with the index of its macro), or why not. */
export type Placed = { macro: number } | "without 3D" | "unknown macro" | "unreadable" | "over the triangle limit";

/** A macro placement (0xEB, §9.2). */
export interface AllplanPlacement {
  readonly offset: number;
  readonly number: number;
  readonly name: string;
  /** column-major 3×3, then the translation (§5.2) */
  matrix: number[];
  placed: Placed;
}

/** A 2D line (class 0x82) or polyline (0x84) (§12.1): world points in millimetres. */
export interface AllplanLine {
  readonly class: number;
  readonly key: Key;
  readonly points: readonly (readonly [number, number])[];
}

/**
 * A circular arc (class 0x88, §12.2): a centre, a radius and a start angle in radians. Its sweep is
 * taken as a quarter turn: every arc of the public 2027 files starts on a quarter turn and is a quarter
 * radius's worth of door swing, but the sweep and its direction are not read from the record yet.
 */
export interface AllplanArc {
  readonly key: Key;
  readonly center: readonly [number, number];
  readonly radius: number;
  readonly startAngle: number;
}

/**
 * A text (class 0x8c, §12.3): the frame it sits in (its box: x0, y0 to x1, y1, from the record's first
 * four points), its anchor (the record's sixth point) and the characters after the points. Which
 * characters the field begins with is not known: some texts begin with a letter the text doesn't show.
 */
export interface AllplanText {
  readonly key: Key;
  readonly at: readonly [number, number];
  readonly frame: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly text: string;
  /**
   * the text's height and its characters' width (f64 at H + 144 and H + 152, 32 and 40 bytes past the points), in
   * tenths of a millimetre on paper: 35 and 25, Allplan's 3.5 and 2.5 mm; the frame's height is 5/3 of the height
   * at the drawing's scale (× 50/3 at 1:100 in 49 of the template's 51 texts). Null when not a positive number
   */
  readonly size: number | null;
  readonly charWidth: number | null;
  /** how the string was found: at its place after the u16 at H + 166 ("field"), or by scanning the record ("scan") */
  readonly found: "field" | "scan";
}

/** What a drawing file holds. */
export interface AllplanDrawing {
  /** the drawing file's own name (not the file name), e.g. "Ground floor plan" */
  readonly name: string;
  /** 2 for the specification's layout, 3 for Allplan 2027's */
  readonly version: 2 | 3;
  readonly pages: number;
  readonly bodies: AllplanBody[];
  /** the element records with data that bodies link to (§8) */
  readonly elements: AllplanElement[];
  /** the macro definitions placements use (§9.1) */
  readonly macros: AllplanMacro[];
  readonly placements: AllplanPlacement[];
  /** the 2D lines and polylines drawn (§12.1) */
  readonly lines: AllplanLine[];
  /** the arcs drawn (class 0x88) and the texts (class 0x8c with a readable string) */
  readonly arcs: AllplanArc[];
  readonly texts: AllplanText[];
  /** 2D records of those classes that aren't read: an arc that isn't circular, a 0x8c with no string */
  arcsUnreadable: number;
  textsUnreadable: number;
  /** arcs and texts of a 3D element's plan, left out as its lines are */
  arcsWith3d: number;
  textsWith3d: number;
  /** 2D records left out: the plan of a 3D element, or unreadable */
  linesWith3d: number;
  linesUnreadable: number;
  /** top-level copies of a placed macro's bodies, left out: its placements draw them */
  macroCopies: number;
  skippedClip: number;
  skippedNoFaces: number;
  skippedUnreadable: number;
}

/** A read past the end of a record: the decoder gives up on it, as the original's `?` does. */
const SHORT = new Error("short record");

/** Bounds-checked little-endian reads of a record (or the stream). */
class Bytes {
  private readonly view: DataView;
  constructor(readonly b: Uint8Array) {
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get length(): number {
    return this.b.length;
  }
  private fits(o: number, n: number): void {
    if (!(o >= 0 && o + n <= this.b.length)) throw SHORT;
  }
  u8(o: number): number {
    this.fits(o, 1);
    return this.b[o];
  }
  u16(o: number): number {
    this.fits(o, 2);
    return this.view.getUint16(o, true);
  }
  u32(o: number): number {
    this.fits(o, 4);
    return this.view.getUint32(o, true);
  }
  i32(o: number): number {
    this.fits(o, 4);
    return this.view.getInt32(o, true);
  }
  f64(o: number): number {
    this.fits(o, 8);
    return this.view.getFloat64(o, true);
  }
  /** whether the 4 bytes at `o` are `||||`, the mark of an element's data (§8.2) */
  marked(o: number): boolean {
    return o >= 0 && o + 4 <= this.b.length && this.b[o] === 0x7c && this.b[o + 1] === 0x7c && this.b[o + 2] === 0x7c && this.b[o + 3] === 0x7c;
  }
  sub(from: number, to: number): Bytes {
    return new Bytes(this.b.subarray(from, to));
  }
}

/** `f`'s value, or null when it read past the end of its record. */
function orNull<T>(f: () => T): T | null {
  try {
    return f();
  } catch (e) {
    if (e === SHORT) return null;
    throw e;
  }
}

/** The key of the record at `p`. */
function keyAt(s: Bytes, p: number): Key {
  return [s.u32(p + 24), s.u16(p + 12)];
}

/** A whole number stored as a double (topology of §5.3), or null. */
function whole(v: number): number | null {
  return Number.isFinite(v) && Number.isInteger(v) && Math.abs(v) < 1e15 ? v : null;
}

const UTF16 = new TextDecoder("utf-16le");

/** A name of up to `units` UTF-16 units at `at`: cut at the first NUL, trailing spaces removed, and a trailing `\` (catalogue name) removed (§8.2, §9.1, §9.2). */
function utf16Name(r: Bytes, at: number, units: number): string {
  let n = 0;
  while (n < units && at + 2 * n + 2 <= r.length && r.b[at + 2 * n] | (r.b[at + 2 * n + 1] << 8)) n++;
  const name = UTF16.decode(r.b.subarray(at, at + 2 * n)).replace(/ +$/, "");
  return name.endsWith("\\") ? name.slice(0, -1) : name;
}

/** Reads a drawing file (.ndw): its name, bodies, elements, macros, placements and 2D lines. Throws for a file that isn't one. */
export function readAllplan(data: Uint8Array): AllplanDrawing {
  if (data.length < 12 || data[0] !== 0x52 || data[1] !== 0x02) throw new Error("it isn't an Allplan drawing file (.ndw)");
  const head = new Bytes(data);
  if (head.u16(2) === 0) throw new Error("it's an Allplan layout (.npl); Rodeo reads drawing files (.ndw)");
  const layout = [SPEC, ALLPLAN_2027].find((l) => head.u16(2) === l.version && head.u16(4) === l.page && data[10] === 8 && data[11] === 8);
  if (!layout) throw new Error("its header isn't one Rodeo knows; expected an Allplan drawing file (.ndw)");
  const { page } = layout;
  const pages = Math.floor(head.u16(8) / layout.unitsPerPage);
  const pageAt = (n: number): number => 12 + n * page;
  // the specification's file: the name on page 1, the element stream from page 2 to the end of the last page (§2)
  let namePage = 1;
  let streamPages: number[] | null = null;
  const table = pageAt(pages);
  if (layout === ALLPLAN_2027 && table + 4 <= data.length) {
    // an Allplan 2027 file says in the table after its last page which page holds its name (u16 at 0)
    // and which hold its elements (from u16 at 2, up to a 0): its pages are handed out as needed, and
    // others hold the ids and times of its records
    const inFile = (n: number): boolean => n >= 1 && n < pages;
    if (inFile(head.u16(table))) namePage = head.u16(table);
    streamPages = [];
    for (let i = 1; i < 16 && table + 2 * i + 2 <= data.length; i++) {
      const n = head.u16(table + 2 * i);
      if (!inFile(n)) break;
      streamPages.push(n);
    }
  }
  const nameAt = pageAt(namePage) + 4;
  const nameBytes = data.subarray(Math.min(nameAt, data.length), Math.min(data.length, nameAt + 2 * NAME_UNITS));
  const name = UTF16.decode(nameBytes.subarray(0, nameBytes.length & ~1)).replace(/[ \0]+$/, "");
  if (!streamPages) {
    // the element stream ends at the end of the last page (or of a truncated file)
    return new Reader(layout, data.subarray(0, Math.min(pageAt(pages), data.length)), pageAt(2), (p) => p).read(name, pages);
  }
  // the element pages one after another, as one stream
  const parts = streamPages.map((n) => data.subarray(Math.min(pageAt(n), data.length), Math.min(pageAt(n + 1), data.length)));
  const stream = new Uint8Array(parts.reduce((k, b) => k + b.length, 0));
  let at = 0;
  for (const b of parts) {
    stream.set(b, at);
    at += b.length;
  }
  const fileOffset = (p: number): number => pageAt(streamPages[Math.floor(p / page)] ?? 0) + (p % page);
  return new Reader(layout, stream, 0, fileOffset).read(name, pages);
}

/** One drawing file's element stream read by its layout. */
class Reader {
  private readonly H: number;
  private readonly bodies: AllplanBody[] = [];
  /** each body's record past its header, the bodies' of the drawing in their order and each macro's */
  private readonly bodyData: Uint8Array[] = [];
  private readonly macroData = new Map<AllplanMacro, Uint8Array[]>();
  private skippedClip = 0;
  private skippedNoFaces = 0;
  private skippedUnreadable = 0;

  /** `stream` from `start` holds the element records; `fileOffset` is where a place in it is in the file. */
  constructor(
    private readonly layout: Layout,
    private readonly data: Uint8Array,
    private readonly start: number,
    private readonly fileOffset: (p: number) => number,
  ) {
    this.H = layout.header;
  }

  read(name: string, pages: number): AllplanDrawing {
    const { layout, H, fileOffset } = this;
    const stream = new Bytes(this.data);
    const elements: AllplanElement[] = [];
    const placements: AllplanPlacement[] = [];
    const lines: AllplanLine[] = [];
    let linesUnreadable = 0;
    const arcs: AllplanArc[] = [];
    let arcsUnreadable = 0;
    const texts: AllplanText[] = [];
    let textsUnreadable = 0;
    // per key the first element record with data (§8.1)
    const byKey = new Map<string, number>();
    const definitions = new Map<number, [number, number]>();
    // keys of all 3D body records, shown or not: 2D records of such an element aren't drawn (§12.1)
    const bodyKeys = new Set<string>();
    let runs: PaddingRuns | null = null;
    let p = this.start;
    while (p + 8 <= stream.length) {
      if (isPadding(stream, p)) {
        p += 8;
        continue;
      }
      if (isAttribute(stream, p)) {
        p += 8 + Math.ceil((2 * stream.b[p + 2]) / 8) * 8;
        continue;
      }
      const step = this.recordStep(stream, p);
      if (step === null) {
        // resynchronise on the next strictly valid header, or stop
        runs ??= new PaddingRuns(stream, this.start, layout.page);
        let q = p + 8;
        while (q + H <= stream.length && !this.strictResync(stream, q, runs)) q += 8;
        if (q + H > stream.length) break;
        p = q;
        continue;
      }
      const record = stream.sub(p, p + step);
      switch (stream.b[p + 4]) {
        case 0xc6:
          bodyKeys.add(keyText(keyAt(stream, p)));
          this.body(record, fileOffset(p));
          break;
        case 0x82:
        case 0x84: {
          const line = orNull(() => this.decodeLine(record));
          if (line === null) linesUnreadable++;
          else if (line !== "no line") lines.push(line);
          break;
        }
        case 0xef:
        case 0x6f: {
          const key = keyAt(stream, p);
          if (key[0] !== 0 && !byKey.has(keyText(key))) {
            const element = orNull(() => this.decodeElement(record, fileOffset(p)));
            if (element) {
              elements.push(element);
              byKey.set(keyText(key), elements.length - 1);
            }
          }
          break;
        }
        // the first definition per macro number (§9.1), read when a placement needs it
        case 0x5a: {
          const number = stream.u32(p + 28);
          if (!definitions.has(number)) definitions.set(number, [p, step]);
          break;
        }
        case 0xeb: {
          const placement = orNull(() => this.decodePlacement(record, fileOffset(p)));
          if (placement) placements.push(placement);
          break;
        }
        case 0x88: {
          const arc = orNull(() => this.decodeArc(record));
          if (arc === null) arcsUnreadable++;
          else arcs.push(arc);
          break;
        }
        case 0x8c: {
          const text = orNull(() => this.decodeText(record));
          if (text === null) textsUnreadable++;
          else texts.push(text);
          break;
        }
      }
      p += step;
    }
    // element records may come before or after their body
    for (const body of this.bodies) body.element = body.key[0] === 0 ? null : (byKey.get(keyText(body.key)) ?? null);
    const drawn: AllplanLine[] = [];
    let linesWith3d = 0;
    for (const line of lines) {
      if (line.key[0] !== 0 && bodyKeys.has(keyText(line.key))) linesWith3d++;
      else drawn.push(line);
    }
    // the arcs and texts of a 3D element's plan are left out as the lines are
    const withBody = (key: Key): boolean => key[0] !== 0 && bodyKeys.has(keyText(key));
    const drawnArcs = arcs.filter((a) => !withBody(a.key));
    const drawnTexts = texts.filter((t) => !withBody(t.key));
    const arcsWith3d = arcs.length - drawnArcs.length;
    const textsWith3d = texts.length - drawnTexts.length;
    // placements may come before or after their definition; each definition is read once
    const macros: AllplanMacro[] = [];
    const read = new Map<number, number | null>();
    let triangles = 0;
    for (const placement of placements) {
      if (placement.placed === "unreadable") continue;
      const at = definitions.get(placement.number);
      if (!at) continue;
      let index = read.get(placement.number);
      if (index === undefined) {
        const definition = this.decodeMacro(stream.sub(at[0], at[0] + at[1]), fileOffset(at[0]));
        index = definition.bodies.length ? macros.push(definition) - 1 : null;
        read.set(placement.number, index);
      }
      if (index === null) placement.placed = "without 3D";
      else if (triangles + macros[index].triangles > MAX_MACRO_TRIANGLES) placement.placed = "over the triangle limit";
      else {
        triangles += macros[index].triangles;
        placement.placed = { macro: index };
      }
    }
    // Allplan 2027 writes a copy of a macro's bodies at the top level, before its definition and with
    // no key: a placed macro's are drawn by its placements, so its copies aren't drawn again
    const copies = new Map<string, Uint8Array[]>();
    const placedMacros = new Set(placements.flatMap((p) => (typeof p.placed === "object" ? [p.placed.macro] : [])));
    for (const index of placedMacros) {
      for (const data of this.macroData.get(macros[index]) ?? []) {
        const hash = hashOf(data);
        const at = copies.get(hash);
        if (!at) copies.set(hash, [data]);
        else if (!at.some((d) => sameBytes(d, data))) at.push(data);
      }
    }
    const bodies = this.bodies.filter((b, i) => b.key[0] !== 0 || !copies.get(hashOf(this.bodyData[i]))?.some((d) => sameBytes(d, this.bodyData[i])));
    return {
      name,
      version: layout.version,
      pages,
      bodies,
      elements,
      macros,
      placements,
      lines: drawn,
      arcs: drawnArcs,
      texts: drawnTexts,
      arcsUnreadable,
      textsUnreadable,
      arcsWith3d,
      textsWith3d,
      linesWith3d,
      linesUnreadable,
      macroCopies: this.bodies.length - bodies.length,
      skippedClip: this.skippedClip,
      skippedNoFaces: this.skippedNoFaces,
      skippedUnreadable: this.skippedUnreadable,
    };
  }

  private body(record: Bytes, offset: number): void {
    const decoded = this.decodeBody(record, offset);
    if (decoded === "clip") this.skippedClip++;
    else if (decoded === "no faces") this.skippedNoFaces++;
    else if (decoded === "unreadable") this.skippedUnreadable++;
    else {
      this.bodies.push(decoded);
      this.bodyData.push(record.b.subarray(this.H));
    }
  }

  /** The full length of the record at `p` by the formula of §3. */
  private recordLen(s: Bytes, p: number): number {
    return this.H + 16 * s.u16(p + 14) + 8 * this.layout.n8(s.b, p);
  }

  /** How far the reader moves past the record at `p`: the header alone into a container (0x64, 0x65) and past a 0x62 record, the full length otherwise; null when the length doesn't fit. */
  private stepOf(s: Bytes, p: number): number | null {
    if (p + this.H > s.length) return null;
    const c = s.b[p + 4];
    if (c === 0x62 || c === 0x64 || c === 0x65) return this.H;
    const len = this.recordLen(s, p);
    return p + len <= s.length ? len : null;
  }

  /** An element record as the reader accepts it in sequence (§3 items 3 and 4). */
  private recordStep(s: Bytes, p: number): number | null {
    if (p + this.H > s.length || (s.b[p] & 7) !== 0 || (s.b[p + 7] & 0xf0) !== this.layout.mark) return null;
    return this.stepOf(s, p);
  }

  /** A strictly valid header (§3 item 4), without looking further. */
  private strictHeader(s: Bytes, q: number): number | null {
    if (q + this.H > s.length) return null;
    const b = s.b;
    const ok =
      b[q] !== 0 && (b[q] & 7) === 0 && (b[q + 7] & 0xf0) === this.layout.mark && (b[q + 6] === 0 || b[q + 6] === 4 || b[q + 6] === 8 || b[q + 6] === 0x38) && KNOWN_CLASSES.has(b[q + 4]);
    return ok ? this.stepOf(s, q) : null;
  }

  /**
   * A strictly valid header followed by the stream end, an attribute block or another strictly valid
   * header (§3 item 4). Padding that runs to the stream end is always fine; padding followed by data
   * may be one page long at most.
   */
  private strictResync(s: Bytes, q: number, runs: PaddingRuns): boolean {
    const step = this.strictHeader(s, q);
    if (step === null) return false;
    const next = runs.end(s, q + step);
    if (next + 8 > s.length) return true;
    if (next - (q + step) > this.layout.page) return false;
    return isAttribute(s, next) || this.strictHeader(s, next) !== null;
  }

  /**
   * Reads a 2D line or polyline record (§12.1); null when its points don't fit, aren't finite or are too
   * far out. A record of one point is no line, and isn't counted as one left out (Allplan 2027 writes
   * many: the original counts them unreadable).
   */
  private decodeLine(r: Bytes): AllplanLine | "no line" | null {
    const cls = r.u8(4);
    const n = r.u16(14);
    if (n < 2) return "no line";
    if ((cls === 0x82 && n !== 2) || this.H + 16 * n > r.length) return null;
    const points: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const x = r.f64(this.H + 16 * i);
      const y = r.f64(this.H + 16 * i + 8);
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null;
      points.push([x, y]);
    }
    return { class: cls, key: keyAt(r, 0), points };
  }

  /**
   * Reads a circular arc (§12.2): the centre at the first two f64 of its points, the start angle at
   * the third and the radius at the fourth, the fifth holding the same radius (an ellipse is refused).
   * Null when it isn't one arc of one point, or its numbers aren't finite or are too far out.
   */
  private decodeArc(r: Bytes): AllplanArc | null {
    if (r.u16(14) !== 1) return null;
    const H = this.H;
    const [x, y, start, radius, radiusY] = [r.f64(H), r.f64(H + 8), r.f64(H + 16), r.f64(H + 24), r.f64(H + 32)];
    const finite = [x, y, start, radius, radiusY].every(Number.isFinite);
    if (!finite || Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE || !(radius > 0) || radius > MAX_COORDINATE || radiusY !== radius) return null;
    return { key: keyAt(r, 0), center: [x, y], radius, startAngle: start };
  }

  /**
   * Reads a text (§12.3): the frame from the first four of its seven points, the anchor from the sixth,
   * and the first run of printable characters after the points (at least three, two of them letters).
   * Null when no such run is found, or the frame or anchor aren't finite.
   */
  private decodeText(r: Bytes): AllplanText | null {
    if (r.u16(14) !== 7) return null;
    const H = this.H;
    const pts: [number, number][] = [];
    for (let i = 0; i < 7; i++) pts.push([r.f64(H + 16 * i), r.f64(H + 16 * i + 8)]);
    if (!pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= MAX_COORDINATE && Math.abs(y) <= MAX_COORDINATE)) return null;
    const xs = pts.slice(0, 4).map((q) => q[0]);
    const ys = pts.slice(0, 4).map((q) => q[1]);
    // a run of characters: ASCII, or Latin letters from Latin-1 to Latin Extended-A (not the other scripts of the field's garbage)
    const printable = (u: number): boolean => (u >= 0x20 && u <= 0x7e) || (u >= 0xa0 && u <= 0x17f);
    const letter = (u: number): boolean => (u >= 0x41 && u <= 0x5a) || (u >= 0x61 && u <= 0x7a) || (u >= 0xc0 && u <= 0x17f && u !== 0xd7 && u !== 0xf7);
    let text = "";
    let found: "field" | "scan" = "field";
    // the string's own place: after a u16 at H + 166 (close to the text's width over 4/3 of a character's width:
    // a measure, not a character), from H + 168 to its NUL
    {
      let q = H + 168;
      let run = "";
      let letters = 0;
      for (; q + 2 <= r.length && run.length < 512; q += 2) {
        const u = r.u16(q);
        if (u === 0 || !printable(u)) break;
        run += String.fromCharCode(u);
        if (letter(u)) letters++;
      }
      if (q + 2 <= r.length && r.u16(q) === 0 && (letters > 0 || /\d/.test(run))) text = run.replace(/\s+$/, "");
    }
    if (!text) found = "scan";
    // otherwise, the first run of printable characters after the points
    // one pass: a run that isn't text is passed over whole, so a long record costs no more than its length
    let at = H + 16 * 7;
    while (at + 2 <= r.length && !text) {
      let run = "";
      let letters = 0;
      let q = at;
      for (; q + 2 <= r.length; q += 2) {
        const u = r.u16(q);
        if (!printable(u)) break;
        run += String.fromCharCode(u);
        if (letter(u)) letters++;
      }
      if (run.length >= 3 && letters >= 2) text = run.slice(0, 512).replace(/\s+$/, "");
      at = q + 2;
    }
    if (!text) return null;
    const positive = (v: number): number | null => (Number.isFinite(v) && v > 0 && v < 1e4 ? v : null);
    return {
      key: keyAt(r, 0),
      at: [pts[5][0], pts[5][1]],
      frame: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
      text,
      size: H + 152 <= r.length ? positive(r.f64(H + 144)) : null,
      charWidth: H + 160 <= r.length ? positive(r.f64(H + 152)) : null,
      found,
    };
  }

  /** Reads the data of an element record (§8.2); null without the `||||` mark or when the name and quantities don't fit the record. */
  private decodeElement(r: Bytes, offset: number): AllplanElement | null {
    const q = this.H + 16 * r.u16(14);
    if (q + 144 > r.length || !r.marked(q + 8)) return null;
    const name = utf16Name(r, q + 32, 36);
    const quantities = [0, 1, 2, 3, 4].map((i) => r.f64(q + 104 + 8 * i)) as [number, number, number, number, number];
    const typeCode = q + 284 <= r.length && (r.b[q + 280] === 0x81 || r.b[q + 280] === 0x41) ? ([r.b[q + 282], r.b[q + 283]] as const) : null;
    return { offset, class: r.b[4], name, quantities, typeCode };
  }

  /** Reads a placement record (§9.2): its macro number, its name and the matrix in its last 104 bytes. */
  private decodePlacement(r: Bytes, offset: number): AllplanPlacement {
    const number = r.u32(28);
    const q = this.H + 16 * r.u16(14);
    const name = r.marked(q + 8) ? utf16Name(r, q + 16, 32) : "";
    const placement: AllplanPlacement = { offset, number, name, matrix: [], placed: "unreadable" };
    if (r.length >= q + 104) {
      const at = r.length - 104;
      const matrix = Array.from({ length: 12 }, (_, i) => r.f64(at + 8 * i));
      if (matrix.every(Number.isFinite)) {
        placement.matrix = matrix;
        placement.placed = "unknown macro";
      }
    }
    return placement;
  }

  /** Reads a macro definition (§9.1): its name and the 0xC6 bodies of its 3D representations. */
  private decodeMacro(d: Bytes, offset: number): AllplanMacro {
    const { H } = this;
    const number = orNull(() => d.u32(28)) ?? 0;
    const name = d.marked(H + 8) ? utf16Name(d, H + 32, 32) : "";
    const bodies: AllplanBody[] = [];
    const data: Uint8Array[] = [];
    let first = -1;
    for (let o = H; o < H + MACRO_SEARCH && o + H <= d.length; o += 8) {
      if (d.b[o + 4] === 0x50 && (d.b[o + 7] & 0xf0) === this.layout.mark) {
        first = o;
        break;
      }
    }
    if (first >= 0) {
      this.walk(d, first, (r, step) => {
        if (d.b[r + 4] !== 0x50 || d.b[r + H + 41] !== 1) return;
        const representation = d.sub(r, r + step);
        if (H + REPRESENTATION_BODY > representation.length) return;
        this.walk(representation, H + REPRESENTATION_BODY, (b, step) => {
          if (representation.b[b + 4] !== 0xc6) return;
          const record = representation.sub(b, b + step);
          const body = this.decodeBody(record, offset + r + b);
          if (typeof body !== "string") {
            bodies.push(body);
            data.push(record.b.subarray(H));
          }
        });
      });
    }
    const macro = { number, name, bodies, triangles: bodies.reduce((n, b) => n + b.triangles, 0) };
    this.macroData.set(macro, data);
    return macro;
  }

  /**
   * Walks the records inside a macro definition (`s`, from `start`) by §3 items 1–3 (padding, attribute
   * blocks, records), calling `record` with the offset and step of each; stops at an invalid header.
   * Inside a macro byte 0 isn't checked: nested records mostly have its low bits set (§9.1).
   */
  private walk(s: Bytes, start: number, record: (p: number, step: number) => void): void {
    let p = start;
    while (p + 8 <= s.length) {
      if (isPadding(s, p)) p += 8;
      else if (isAttribute(s, p)) p += 8 + Math.ceil((2 * s.b[p + 2]) / 8) * 8;
      else {
        const step = p + this.H <= s.length && (s.b[p + 7] & 0xf0) === this.layout.mark ? orNull(() => this.stepOf(s, p)) : null;
        if (step === null) break;
        record(p, step);
        p += step;
      }
    }
  }

  /** Decodes a 3D body record (§5); `r` is the whole record. */
  private decodeBody(r: Bytes, offset: number): AllplanBody | "clip" | "no faces" | "unreadable" {
    return orNull(() => this.decodeBodyInner(r, offset)) ?? "unreadable";
  }

  private decodeBodyInner(r: Bytes, offset: number): AllplanBody | "clip" | "no faces" | "unreadable" {
    const D = this.H;
    if (r.length < D + 24 || r.b[D] !== 0x1e || r.b[D + 2] !== 0x03) return "unreadable";
    const nm = r.b[D + 1];
    const kind = r.b[D + 3];
    if ((nm !== 0 && nm !== 12) || (kind !== 0 && kind !== 1 && kind !== 4)) return "unreadable";
    const m = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    for (let i = 0; i < nm; i++) m[i] = r.f64(D + 24 + 8 * i);
    const h = D + 24 + 8 * nm;
    const form = r.u16(h);
    if (form === FORM_CLIP) return "clip";
    const v = r.i32(h + 4);
    const e = r.u32(h + 8);
    const f = r.u32(h + 12);
    const l = r.u32(h + 16);
    if (f === 0 || v === 0) return "no faces";
    // an open surface (§9.3): explicit faces, drawn as they are, never turned round
    const open = form === FORM_OPEN;
    // kind 0 is a prism of form 0x0301 (§5.4) or an open surface; its other forms aren't known yet
    if (kind === 0 && !(open || (form === 0x0301 && v < 0))) return "unreadable";
    const count = Math.abs(v);
    const stored = kind === 4 ? count + 1 : count;
    // kind 0 has no 8 constant bytes before the vertices (§5.1, v0.2.1)
    const verticesAt = h + (kind === 0 ? 24 : 32);
    const boxAt = verticesAt + 24 * stored;
    const topologyAt = boxAt + 48;
    if (topologyAt > r.length) return "unreadable";
    const points: [number, number, number][] = [];
    for (let i = 0; i < stored; i++) {
      const o = verticesAt + 24 * i;
      const x = r.f64(o);
      const y = r.f64(o + 8);
      const z = r.f64(o + 16);
      // column-major (§5.2, v0.2.1)
      points.push([m[0] * x + m[3] * y + m[6] * z + m[9], m[1] * x + m[4] * y + m[7] * z + m[10], m[2] * x + m[5] * y + m[8] * z + m[11]]);
    }
    // slot 0 of an explicit body is unused (1-based indices)
    const used = kind === 4 ? 1 : 0;
    for (let i = used; i < stored; i++) if (!points[i].every(Number.isFinite)) return "unreadable";
    // kind 4 keeps slot 0 unused; an open kind-0 surface indexes its |V| vertices from 1 (§9.3)
    const faces = kind === 4 ? explicitFaces(r, topologyAt, count, e, f, l, 0) : kind === 0 && open ? explicitFaces(r, topologyAt, count, e, f, l, 1) : prismFaces(v, count);
    if (!faces) return "unreadable";
    if (faces.length === 0) return "no faces";
    const box = [0, 1, 2, 3, 4, 5].map((i) => r.f64(boxAt + 8 * i));
    const loops = faces.map((face) => face.map((ring) => ring.map((i) => points[i])));
    // one orientation per body (§5.7, answer 6): when the signed volume, a fan over the outer loop of
    // every face, is negative, all faces turn round; taken about the middle of the box, for precision
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = used; i < stored; i++) {
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], points[i][k]);
        hi[k] = Math.max(hi[k], points[i][k]);
      }
    }
    const center = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const rel = (p: readonly number[]): Vec => [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
    let volume = 0;
    for (const face of loops) {
      const outer = face[0];
      for (let i = 1; i + 1 < outer.length; i++) volume += dot(rel(outer[0]), cross(rel(outer[i]), rel(outer[i + 1]))) / 6;
    }
    const flip = !open && volume < 0;
    const out: number[][] = [];
    let triangles = 0;
    for (const face of loops) triangles += faceOut(face, flip, out);
    if (out.length === 0) return "no faces";
    return {
      offset,
      recordType: r.u16(4),
      form,
      kind,
      open,
      auxiliary: (r.b[1] & 1) === 1,
      key: keyAt(r, 0),
      element: null,
      colorNumber: r.u16(20),
      faces: out,
      triangles,
      box: box.every(Number.isFinite) ? { lo: [box[0], box[1], box[2]], hi: [box[3], box[4], box[5]] } : null,
    };
  }
}

function isPadding(s: Bytes, p: number): boolean {
  return p + 4 <= s.length && s.b[p] === 0 && s.b[p + 1] === 0 && s.b[p + 2] === 0 && s.b[p + 3] === 0;
}

function isAttribute(s: Bytes, p: number): boolean {
  return p + 8 <= s.length && s.b[p + 6] === 0xbe && s.b[p + 7] === 0;
}

/** A quick hash of bytes (FNV-1a), with their length. */
function hashOf(b: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193);
  return `${b.length}:${h >>> 0}`;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Where each run of padding in the stream ends, for the resync lookahead: without it, many candidate
 * headers pointing into one long run would each walk the whole run.
 */
class PaddingRuns {
  /** per 8-byte slot from the stream start: the slot where a padding walk from it stops */
  private readonly stop: Uint32Array;
  constructor(
    s: Bytes,
    private readonly start: number,
    private readonly page: number,
  ) {
    const slots = s.length >= start + 8 ? Math.floor((s.length - start - 8) / 8) + 1 : 0;
    this.stop = new Uint32Array(slots);
    let next = slots;
    for (let i = slots - 1; i >= 0; i--) {
      if (!isPadding(s, start + 8 * i)) next = i;
      this.stop[i] = next;
    }
  }

  /** The first position from `p` (on the stream's 8-byte grid) that isn't padding. */
  end(s: Bytes, p: number): number {
    const d = p - this.start;
    if (d >= 0 && d % 8 === 0 && d / 8 < this.stop.length) return this.start + 8 * this.stop[d / 8];
    // off the grid (records keep it, so this doesn't happen): walk
    let next = p;
    while (next + 8 <= s.length && next - p <= this.page && isPadding(s, next)) next += 8;
    return next;
  }
}

/** A face: its loops of vertex indices, the first the outer boundary. */
type Face = number[][];
type Vec = [number, number, number];

/** Faces of a prism (§5.4): `count` vertices, the bottom ring then the top ring; null when it can't be one. */
function prismFaces(v: number, count: number): Face[] | null {
  if (count % 2 !== 0 || count < 6) return null;
  const h = count / 2;
  const bottom = Array.from({ length: h }, (_, i) => h - 1 - i);
  const top = Array.from({ length: h }, (_, i) => h + i);
  const faces: Face[] = [[bottom], [top]];
  if (v < 0) {
    for (let i = 0; i < h; i++) {
      const j = (i + 1) % h;
      faces.push([[i, j, h + j, h + i]]);
    }
  }
  return faces;
}

/**
 * Faces of an explicit body (§5.3): `e` edges, `f` face sizes and `l` loop entries after the box;
 * vertex indices run 1..`count` and point at the stored vertex `index − shift`. Null when they don't fit.
 */
function explicitFaces(r: Bytes, at: number, count: number, e: number, f: number, l: number, shift: number): Face[] | null {
  const sizesAt = at + 8 * e;
  const entriesAt = sizesAt + 8 * f;
  if (entriesAt + 8 * l > r.length) return null;
  const edges: [number, number][] = [];
  for (let i = 0; i < e; i++) {
    const a = r.i32(at + 8 * i);
    const b = r.i32(at + 8 * i + 4);
    if (a < 1 || a > count || b < 1 || b > count) return null;
    edges.push([a - shift, b - shift]);
  }
  const sizes: number[] = [];
  let sum = 0;
  for (let i = 0; i < f; i++) {
    const n = whole(r.f64(sizesAt + 8 * i));
    if (n === null || n < 0) return null;
    sizes.push(n);
    sum += n;
  }
  if (sum !== l) return null;
  const oriented: [number, number][] = [];
  for (let i = 0; i < l; i++) {
    const k = whole(r.f64(entriesAt + 8 * i));
    if (k === null) return null;
    const edge = edges[Math.abs(k) - 1];
    if (!edge) return null;
    oriented.push(k > 0 ? edge : [edge[1], edge[0]]);
  }
  const faces: Face[] = [];
  let next = 0;
  for (const size of sizes) {
    const entries = oriented.slice(next, (next += size));
    // a loop closes when an edge ends where its first edge started
    const loops: number[][] = [];
    let ring: number[] = [];
    let start: number | null = null;
    for (const [a, b] of entries) {
      start ??= a;
      ring.push(a);
      if (b === start) {
        loops.push(ring);
        ring = [];
        start = null;
      }
    }
    // a face with an open loop is left out
    if (ring.length === 0 && loops.length > 0) faces.push(loops);
  }
  return faces;
}

/** Newell normal of a ring. */
function newell(ring: readonly Vec[]): Vec {
  const n: Vec = [0, 0, 0];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

const dot = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const same = (a: readonly number[], b: readonly number[]): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * A face (outer loop plus holes) into `out`, facing along the Newell normal of its outer loop, or the
 * other way when `flip`: a face with no holes as its ring, one with holes as triangles (a mesh face
 * has no holes). Returns the triangles it makes; a face whose outer loop has no area is left out.
 */
function faceOut(loops: readonly (readonly Vec[])[], flip: boolean, out: number[][]): number {
  const rings: Vec[][] = [];
  for (let i = 0; i < loops.length; i++) {
    const clean: Vec[] = [];
    for (const p of loops[i]) if (!clean.length || !same(clean[clean.length - 1], p)) clean.push(p);
    while (clean.length > 1 && same(clean[0], clean[clean.length - 1])) clean.pop();
    if (clean.length >= 3) rings.push(clean);
    else if (i === 0) return 0;
  }
  if (!rings.length) return 0;
  // relative to the first point, for precision far from the origin
  const anchor = rings[0][0];
  const local = rings.map((ring) => ring.map((p): Vec => [p[0] - anchor[0], p[1] - anchor[1], p[2] - anchor[2]]));
  let normal = newell(local[0]);
  const length = Math.sqrt(dot(normal, normal));
  if (!Number.isFinite(length) || length < 1e-12) return 0;
  if (flip) normal = [-normal[0], -normal[1], -normal[2]];
  if (rings.length === 1) {
    const ring = flip ? [...rings[0]].reverse() : rings[0];
    out.push(ring.flat());
    return ring.length - 2;
  }
  const axis = [0, 1, 2].reduce((best, k) => (Math.abs(normal[k]) > Math.abs(normal[best]) ? k : best), 0);
  const [u, w] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
  const points = local.flat();
  const flat = points.flatMap((p) => [p[u], p[w]]);
  const holes: number[] = [];
  let start = 0;
  for (const ring of local.slice(0, -1)) holes.push((start += ring.length));
  const triangles = earcut(flat, holes, 2);
  const world = rings.flat();
  let made = 0;
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const [a, b, c] = [points[triangles[t]], points[triangles[t + 1]], points[triangles[t + 2]]];
    const side = dot(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]), normal);
    if (side === 0 || !Number.isFinite(side)) continue;
    const ids = side > 0 ? [triangles[t], triangles[t + 1], triangles[t + 2]] : [triangles[t], triangles[t + 2], triangles[t + 1]];
    out.push(ids.flatMap((i) => world[i]));
    made++;
  }
  return made;
}

/** The class of a visible body: the category of its element type, Other without one (§8.5). */
// Probe-only: op 4 gives the same, but it encodes the whole drawing per call: ~65 ms there against 0.02 µs here for 30,000 bodies.
export function categoryOf(drawing: AllplanDrawing, body: AllplanBody): AllplanCategory {
  const code = body.element === null ? null : drawing.elements[body.element].typeCode;
  return (code && elementType(code[0], code[1])?.[1]) || "Other";
}

/** A body's name: its element's, else its element type's label; empty without either. */
function bodyName(drawing: AllplanDrawing, body: AllplanBody): string {
  if (body.element === null) return "";
  const element = drawing.elements[body.element];
  if (element.name) return element.name;
  return element.typeCode ? (elementType(element.typeCode[0], element.typeCode[1])?.[0] ?? "") : "";
}

/**
 * A drawing file (.ndw) as a model: its visible bodies in a class per category, its macros as symbols
 * placed by each placement, its 2D lines, and its auxiliary bodies in a class that comes in hidden; in
 * millimetres, z up. Throws for a file that isn't a drawing file, or one with nothing Rodeo reads in it.
 */
export function parseAllplan(bytes: Uint8Array, colours?: ColourTable): MeshFile {
  return allplanModel(readAllplan(bytes), colours);
}

/**
 * The colour a body takes: its colour number's colour in the project folder's animation.cfg when the
 * table has it, else the fallback. Colour number 0 is always the fallback: no file read so far shows
 * what 0 means (its table entry is white), so a body with 0 keeps its category colour.
 */
function colourOf(body: AllplanBody, colours: ColourTable | undefined, fallback: Rgb): Rgb {
  const rgb = body.colorNumber !== 0 ? colours?.get(body.colorNumber) : undefined;
  return rgb ? { r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255 } : fallback;
}

/**
 * The model of a drawing file read by readAllplan. A body whose colour number the project folder's colour
 * table (animation.cfg, `colours`) names takes that colour; the others keep the fixed ones.
 */
// Probe-only: op 3 gives the same, but it encodes the drawing object: ~132 ms there against 5 ms here for 30,000 bodies (parseAllplan, op 0, is the routed path).
export function allplanModel(drawing: AllplanDrawing, colours?: ColourTable): MeshFile {
  const placed = drawing.placements.filter((p) => typeof p.placed === "object");
  if (drawing.bodies.length === 0 && placed.length === 0 && drawing.lines.length === 0 && drawing.arcs.length === 0 && drawing.texts.length === 0) {
    const name = drawing.name ? ` "${drawing.name}"` : "";
    throw new Error(`the drawing file${name} has no 3D bodies, 2D lines, arcs or texts. Rodeo reads an Allplan drawing file's 3D bodies, macros, 2D lines, arcs and texts, not yet its hatchings or layouts`);
  }
  const used = new Set<string>();
  const part = (name: string, body: AllplanBody, tag: string, color: Rgb): MeshPart => {
    used.add(tag);
    return { name, ...flatFaces(body.faces), color, tag };
  };
  const top: MeshTreeNode = { parts: [], groups: [], instances: [], shapes: [] };
  for (const body of drawing.bodies) {
    const category = categoryOf(drawing, body);
    top.parts.push(body.auxiliary ? part(bodyName(drawing, body), body, AUXILIARY_CLASS, AUXILIARY_COLOR) : part(bodyName(drawing, body), body, category, colourOf(body, colours, CATEGORY_COLOR[category])));
  }
  // a symbol per macro placed, in the order first placed; a placement is one element (§9.4)
  const symbols: { name: string; content: MeshTreeNode }[] = [];
  const symbolOf = new Map<number, number>();
  const instances: MeshTreeInstance[] = [];
  for (const p of placed) {
    const index = (p.placed as { macro: number }).macro;
    const macro = drawing.macros[index];
    let symbol = symbolOf.get(index);
    if (symbol === undefined) {
      const parts = macro.bodies.map((b) => (b.auxiliary ? part("", b, AUXILIARY_CLASS, AUXILIARY_COLOR) : part("", b, MACRO_CLASS, colourOf(b, colours, MACRO_COLOR))));
      symbol = symbols.push({ name: macro.name || `Macro ${macro.number}`, content: { parts, groups: [], instances: [] } }) - 1;
      symbolOf.set(index, symbol);
    }
    used.add(MACRO_CLASS);
    const name = p.name || macro.name;
    instances.push({ symbol, matrix: p.matrix, tag: MACRO_CLASS, ...(name ? { name } : {}) });
  }
  top.instances = instances;
  for (const line of drawing.lines) {
    used.add(LINE_CLASS);
    top.shapes!.push({ shape: lineShape(line), tag: LINE_CLASS });
  }
  // an arc is a quarter turn from its start angle (the sweep is not read yet, see AllplanArc)
  for (const arc of drawing.arcs) {
    used.add(ARC_CLASS);
    top.shapes!.push({ shape: { kind: "arc", center: { x: arc.center[0], y: arc.center[1] }, radius: arc.radius, startAngle: (arc.startAngle * 180) / Math.PI, sweepAngle: 90 }, tag: ARC_CLASS });
  }
  // a text sits at its anchor. Its frame is 5/3 of its height (the record's size, 3.5 mm on paper, is 583 mm of frame at
  // 1:100), with the baseline 0.22 of the way up, so the text is 3/5 of the frame high; the anchor is the frame's left
  // edge or its middle across, and its baseline or its middle up
  for (const t of drawing.texts) {
    used.add(TEXT_CLASS);
    const h = t.frame.y1 - t.frame.y0;
    const w = t.frame.x1 - t.frame.x0;
    const height = t.size !== null ? (h * 3) / 5 : h;
    const fx = w > 0 ? (t.at[0] - t.frame.x0) / w : 0;
    const fy = h > 0 ? (t.at[1] - t.frame.y0) / h : 0;
    const hAlign = fx < 0.25 ? 1 : fx > 0.75 ? 3 : 2;
    const vAlign = Math.abs(fy - 0.22) <= Math.abs(fy - 0.5) ? 4 : 3;
    top.shapes!.push({ shape: { kind: "text", at: { x: t.at[0], y: t.at[1] }, text: t.text, height, hAlign, vAlign }, tag: TEXT_CLASS });
  }
  const skipped: Record<string, number> = {};
  const count = (what: string, n: number): void => {
    if (n > 0) skipped[what] = (skipped[what] ?? 0) + n;
  };
  count("clip volume", drawing.skippedClip);
  count("body without faces", drawing.skippedNoFaces);
  count("unreadable body", drawing.skippedUnreadable);
  count("unreadable 2D line", drawing.linesUnreadable);
  count("unreadable arc", drawing.arcsUnreadable);
  count("2D text record not read", drawing.textsUnreadable);
  for (const p of drawing.placements) if (typeof p.placed === "string") count(PLACEMENT_LEFT_OUT[p.placed], 1);
  const order = [...CATEGORIES, MACRO_CLASS, LINE_CLASS, ARC_CLASS, TEXT_CLASS, AUXILIARY_CLASS];
  return {
    parts: [],
    skipped,
    frame: { mm: 1, yUp: false },
    tree: { symbols, top },
    tags: order.filter((t) => used.has(t)).map((name) => ({ name })),
    ...(used.has(AUXILIARY_CLASS) ? { hiddenTags: [AUXILIARY_CLASS] } : {}),
    ...(drawing.name ? { title: drawing.name } : {}),
  };
}

/** How a placement that isn't placed is counted among what was left out. */
const PLACEMENT_LEFT_OUT: Record<Exclude<Placed, { macro: number }>, string> = {
  "without 3D": "macro placement without 3D",
  "unknown macro": "placement of an unknown macro",
  unreadable: "unreadable macro placement",
  "over the triangle limit": "macro placement over the triangle limit",
};

/** A 2D line as a line, a polyline as an open one, or closed when it ends where it starts. */
function lineShape(line: AllplanLine): NewShape {
  const pts = line.points.map(([x, y]) => ({ x, y }));
  if (pts.length === 2) return { kind: "line", a: pts[0], b: pts[1] };
  const first = pts[0];
  const last = pts[pts.length - 1];
  const closed = pts.length >= 4 && first.x === last.x && first.y === last.y;
  return { kind: "polyline", points: closed ? pts.slice(0, -1) : pts, closed };
}
