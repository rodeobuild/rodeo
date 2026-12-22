// MicroStation design file (.dgn), the V7 reading side (no DOM). parseDgn walks the V7 element stream
// (Intergraph's ISFF, the 1987 format that MicroStation 95 and later still write in V7 mode): every
// element starts with a four-byte header (level, type, deleted and complex bits, and the words that
// follow), then 16-bit little-endian words, with 32-bit integers in VAX middle-endian order (the high
// half first, each half little-endian) and reals in VAX D-float. The layouts are GDAL's DGN driver's
// (MIT/X: ogr/ogrsf_frmts/dgn, dgnread.cpp and dgnhelp.cpp), checked against its public seed files and
// its autotest sample. The TCB (type 9) gives the units and the global origin; the colour table (type 5,
// level 1) gives the colours; without one MicroStation's default table is used. Elements come out as
// DXF-shaped entities (packages/dxf/src/read.ts), so a DGN draws through the DXF path: lines, shapes, arcs,
// ellipses, text and point strings as plan geometry, and 3D shapes whose corners differ in height as
// faces. V8 files (OLE compound files) are not read here: their element layout is not public, so parseDgn refuses them
// and dgnV8.ts reads them through cadkit-wasm.

import type { Pt } from "@rodeo.build/vwx/types";
import type { DxfDrawing, DxfEntity, DxfLineType, DxfMesh, DxfShape, DxfStyle } from "@rodeo.build/dxf/read";
import { isCompoundFile, readCompoundFile } from "@rodeo.build/codecs";
import { attachmentsOf, meshViewsOf, scan, showableView, tcbViewsOf, u16, vax32, vaxDouble, viewNamesOf, type Element } from "./dgnViews.ts";
import { componentsOf, levelSymbologyOf, levelSymbologyOn, symbologyOfWord, type LevelSymbology } from "./dgnSymbology.ts";
import { readBsplineCurve, sampleBspline, type BsplineKids } from "./dgnCurves.ts";
import { SHARED_DEFINITION, SHARED_INSTANCE, sharedDefinitionEnd, sharedName, sharedPlacement } from "./dgnCells.ts";
import { meshSurface, readBsplineSurface, surfaceChainEnd } from "./dgnSurfaces.ts";

/** The 256 colours of MicroStation's default colour table, 0xRRGGBB (GDAL's abyDefaultPCT, MIT/X). */
const DEFAULT_COLORS: readonly number[] = [
  0xffffff, 0x0000ff, 0x00ff00, 0xff0000, 0xffff00, 0xff00ff, 0xff7f00, 0x00ffff,
  0x404040, 0xc0c0c0, 0xfe0060, 0xa0e000, 0x00fea0, 0x8000a0, 0xb0b0b0, 0x00f0f0,
  0xf0f0f0, 0x0000f0, 0x00f000, 0xf00000, 0xf0f000, 0xf000f0, 0xf07a00, 0x00f0f0,
  0xf0f0f0, 0x0000f0, 0x00f000, 0xf00000, 0xf0f000, 0xf000f0, 0xf07a00, 0x00e1e1,
  0xe1e1e1, 0x0000e1, 0x00e100, 0xe10000, 0xe1e100, 0xe100e1, 0xe17500, 0x00e1e1,
  0xe1e1e1, 0x0000e1, 0x00e100, 0xe10000, 0xe1e100, 0xe100e1, 0xe17500, 0x00d2d2,
  0xd2d2d2, 0x0000d2, 0x00d200, 0xd20000, 0xd2d200, 0xd200d2, 0xd27000, 0x00d2d2,
  0xd2d2d2, 0x0000d2, 0x00d200, 0xd20000, 0xd2d200, 0xd200d2, 0xd27000, 0x00c3c3,
  0xc3c3c3, 0x0000c3, 0x00c300, 0xc30000, 0xc3c300, 0xc300c3, 0xc36b00, 0x00c3c3,
  0xc3c3c3, 0x0000c3, 0x00c300, 0xc30000, 0xc3c300, 0xc300c3, 0xc36b00, 0x00b4b4,
  0xb4b4b4, 0x0000b4, 0x00b400, 0xb40000, 0xb4b400, 0xb400b4, 0xb46600, 0x00b4b4,
  0xb4b4b4, 0x0000b4, 0x00b400, 0xb40000, 0xb4b400, 0xb400b4, 0xb46600, 0x00a5a5,
  0xa5a5a5, 0x0000a5, 0x00a500, 0xa50000, 0xa5a500, 0xa500a5, 0xa56100, 0x00a5a5,
  0xa5a5a5, 0x0000a5, 0x00a500, 0xa50000, 0xa5a500, 0xa500a5, 0xa56100, 0x009696,
  0x969696, 0x000096, 0x009600, 0x960000, 0x969600, 0x960096, 0x965c00, 0x009696,
  0x969696, 0x000096, 0x009600, 0x960000, 0x969600, 0x960096, 0x965c00, 0x008787,
  0x878787, 0x000087, 0x008700, 0x870000, 0x878700, 0x870087, 0x875700, 0x008787,
  0x878787, 0x000087, 0x008700, 0x870000, 0x878700, 0x870087, 0x875700, 0x007878,
  0x787878, 0x000078, 0x007800, 0x780000, 0x787800, 0x780078, 0x785200, 0x007878,
  0x787878, 0x000078, 0x007800, 0x780000, 0x787800, 0x780078, 0x785200, 0x006969,
  0x696969, 0x000069, 0x006900, 0x690000, 0x696900, 0x690069, 0x694d00, 0x006969,
  0x696969, 0x000069, 0x006900, 0x690000, 0x696900, 0x690069, 0x694d00, 0x005a5a,
  0x5a5a5a, 0x00005a, 0x005a00, 0x5a0000, 0x5a5a00, 0x5a005a, 0x5a4800, 0x005a5a,
  0x5a5a5a, 0x00005a, 0x005a00, 0x5a0000, 0x5a5a00, 0x5a005a, 0x5a4800, 0x004b4b,
  0x4b4b4b, 0x00004b, 0x004b00, 0x4b0000, 0x4b4b00, 0x4b004b, 0x4b4300, 0x004b4b,
  0x4b4b4b, 0x00004b, 0x004b00, 0x4b0000, 0x4b4b00, 0x4b004b, 0x4b4300, 0x003c3c,
  0x3c3c3c, 0x00003c, 0x003c00, 0x3c0000, 0x3c3c00, 0x3c003c, 0x3c3e00, 0x003c3c,
  0x3c3c3c, 0x00003c, 0x003c00, 0x3c0000, 0x3c3c00, 0x3c003c, 0x3c3e00, 0x002d2d,
  0x2d2d2d, 0x00002d, 0x002d00, 0x2d0000, 0x2d2d00, 0x2d002d, 0x2d3900, 0x002d2d,
  0x2d2d2d, 0x00002d, 0x002d00, 0x2d0000, 0x2d2d00, 0x2d002d, 0x2d3900, 0x001e1e,
  0x1e1e1e, 0x00001e, 0x001e00, 0x1e0000, 0x1e1e00, 0x1e001e, 0x1e3400, 0x001e1e,
  0x1e1e1e, 0x00001e, 0x001e00, 0x1e0000, 0x1e1e00, 0x1e001e, 0xc0c0c0, 0x1c0064,
];

/** Millimetres per master unit, by the two-letter name the TCB gives. Unknown names count as 1 mm. */
const MASTER_MM: Readonly<Record<string, number>> = {
  km: 1000000,
  m: 1000,
  cm: 10,
  mm: 1,
  yd: 914.4,
  ft: 304.8,
  in: 25.4,
  mi: 1609344,
};

/** MicroStation's line styles 0 to 7 as dash patterns, in master units (approximate; see the ledger). */
export const STYLE_DASHES: readonly (readonly number[])[] = [
  [],
  [0, -0.1],
  [0.5, -0.25],
  [1, -0.25],
  [0.5, -0.25, 0, -0.25],
  [0.2, -0.2],
  [0.5, -0.2, 0, -0.2, 0, -0.2],
  [1, -0.25, 0.2, -0.25],
];

/** A 3D orientation as the four values the file stores (w, x, y, z), each a VAX integer over 2^31. */
type Quat = readonly [number, number, number, number];

function quatAt(b: Uint8Array, o: number): Quat {
  const q = [0, 1, 2, 3].map((i) => vax32(b, o + 4 * i) / 2147483648);
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/**
 * The turn a stored quaternion gives a 3D element's points, as a row-major 3x3 matrix. It is the
 * transpose of the rotation the four values make, which is what DGNLib's writer and reader agree on
 * (its text "30 degrees" is stored with cos 15 and -sin 15 about z, and turns 30 degrees counter-clockwise).
 */
function quatMatrix(q: Quat): number[] {
  const [w, x, y, z] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y),
    2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x),
    2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y),
  ];
}

/**
 * The counter-clockwise turn in degrees when the quaternion only turns about z (the usual case, for
 * text and circles in plan), or null when it tilts the element out of plan.
 */
function planarTurn(q: Quat): number | null {
  if (Math.abs(q[1]) > 1e-6 || Math.abs(q[2]) > 1e-6) return null;
  const degrees = (-2 * Math.atan2(q[3], q[0]) * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/** What the TCB says about units and origin, read from the first type 9 element. */
interface Tcb {
  readonly dimension: 2 | 3;
  readonly master: string;
  readonly sub: string;
  /** UORs per master unit: subunits per master times UORs per subunit */
  readonly uorPerMaster: number;
  readonly mmPerMaster: number;
  /** whether the master unit name is one this reader knows (else the scale is 1 mm) */
  readonly unitKnown: boolean;
  /** the global origin, in master units */
  readonly origin: readonly [number, number, number];
}

function readTcb(b: Uint8Array, el: Element): Tcb {
  if (el.end - el.at < 1272) throw new Error("the DGN's TCB element is too short to hold its units");
  const at = el.at;
  const dimension = b[at + 1214] & 0x40 ? 3 : 2;
  const uorPerMaster = vax32(b, at + 1112) * vax32(b, at + 1116);
  if (!(uorPerMaster > 0)) throw new Error("the DGN's TCB gives no units per master unit");
  // the unit names are two characters each, padded with spaces or NUL bytes
  const name = (o: number): string => String.fromCharCode(b[at + o] ?? 0, b[at + o + 1] ?? 0).replace(/[\0 ]/g, "");
  const master = name(1120);
  const sub = name(1122);
  const mm = MASTER_MM[master.toLowerCase()];
  const origin: [number, number, number] = [
    vaxDouble(b, at + 1240) / uorPerMaster,
    vaxDouble(b, at + 1248) / uorPerMaster,
    vaxDouble(b, at + 1256) / uorPerMaster,
  ];
  return {
    dimension,
    master,
    sub,
    uorPerMaster,
    mmPerMaster: mm ?? 1,
    unitKnown: mm !== undefined,
    origin,
  };
}

/** The colour table: entries 0 to 254 follow the screen flag, entry 255 comes before them (GDAL's order). */
function readColorTable(b: Uint8Array, el: Element): number[] {
  const table = new Array<number>(256).fill(0);
  for (let i = 0; i < 255; i++) {
    const o = el.at + 41 + 3 * i;
    table[i] = (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
  }
  table[255] = (b[el.at + 38] << 16) | (b[el.at + 39] << 8) | b[el.at + 40];
  return table;
}

/** What a drawing needs from the file's header: its TCB units and the colour table in use. */
interface Context {
  readonly tcb: Tcb;
  /** 256 colours as 0xRRGGBB: the file's own table, else MicroStation's default */
  readonly colors: readonly number[];
  /** the level symbology, when the saved views turn it on (dgnSymbology.ts), else null: each element then takes its level's components */
  readonly levelSymbology: LevelSymbology | null;
}

/** Maps a V7 level to its layer name; the level names in a file are not read (see the ledger). */
function layerOf(level: number): string {
  return `Level ${level}`;
}

/** What inspectDgn reports about a V7 file. */
export interface DgnInfo {
  readonly version: "V7";
  readonly dimension: 2 | 3;
  readonly masterUnit: string;
  readonly subUnit: string;
  readonly uorPerMaster: number;
  readonly mmPerMaster: number;
  readonly unitKnown: boolean;
  /** whether the file has its own colour table (type 5 level 1), else the default is used */
  readonly ownColorTable: boolean;
  readonly elementCount: number;
  /** how many elements of each type (deleted ones too), by type number */
  readonly countByType: Readonly<Record<number, number>>;
}

/** Whether the bytes are a MicroStation V8 file (an OLE compound file) and, if so, its stream names. */
function v8Streams(bytes: Uint8Array): string[] | null {
  if (!isCompoundFile(bytes)) return null;
  try {
    return [...readCompoundFile(bytes).keys()];
  } catch {
    return [];
  }
}

/** The refusal for a V8 file: this reader is V7 only, and readDgnV8 (dgnV8.ts) reads V8. Its stream names are for inspectDgn and the ledger. */
function v8Message(_streams: readonly string[]): string {
  return "a MicroStation V8 design file: parseDgn reads V7 only, so read it with readDgnV8 (dgnV8.ts)";
}

/** The header facts of a V7 file and its element counts, without drawing anything. */
export function inspectDgn(bytes: Uint8Array): DgnInfo {
  const streams = v8Streams(bytes);
  if (streams) throw new Error(v8Message(streams));
  const elements = scan(bytes);
  const tcbEl = elements.find((e) => e.type === 9 && !e.deleted);
  if (!tcbEl) throw new Error("not a MicroStation V7 DGN: no TCB (type 9) element was found");
  const tcb = readTcb(bytes, tcbEl);
  const countByType: Record<number, number> = {};
  let ownColorTable = false;
  for (const e of elements) {
    countByType[e.type] = (countByType[e.type] ?? 0) + 1;
    if (e.type === 5 && e.level === 1 && !e.deleted && e.end - e.at >= 806) ownColorTable = true;
  }
  return {
    version: "V7",
    dimension: tcb.dimension,
    masterUnit: tcb.master,
    subUnit: tcb.sub,
    uorPerMaster: tcb.uorPerMaster,
    mmPerMaster: tcb.mmPerMaster,
    unitKnown: tcb.unitKnown,
    ownColorTable,
    elementCount: elements.length,
    countByType,
  };
}

/** A cell instance's transform: a 3x3 matrix and an origin, both in UORs (a cell's own frame to its parent's). */
interface Frame {
  readonly m: readonly number[];
  readonly o: readonly number[];
  /** the length scale of the matrix, from its determinant in the plane */
  readonly scale: number;
  /** the rotation of the matrix in the plane, in radians */
  readonly angle: number;
  /** the byte past which the cell's elements stop */
  readonly end: number;
}

/** Stroke a shape or arc with this many segments per turn at least. */
const SEGMENTS_PER_TURN = 72;

/** Points as the file gives them: every line and polyline here is a list of UOR points, deltas applied. */
function readPoints(b: Uint8Array, el: Element, first: number, count: number, dimension: 2 | 3): number[][] {
  const size = dimension * 4;
  const out: number[][] = [];
  for (let i = 0; i < count; i++) {
    const o = el.at + first + i * size;
    if (o + size > el.end) break;
    const x = vax32(b, o);
    const y = vax32(b, o + 4);
    const z = dimension === 3 ? vax32(b, o + 8) : 0;
    out.push([x, y, z]);
  }
  return out;
}

/**
 * The sub-UOR deltas of a line or a polyline: an attribute A9 51 holds 16-bit offsets, in 1/32767 of a
 * UOR, for each point. Returns the attribute's start (absolute) and the element's end, or null.
 */
function deltaArea(b: Uint8Array, el: Element): number | null {
  if (!(u16(b, el.at + 32) & 0x0800)) return null;
  const attrStart = el.at + 2 * u16(b, el.at + 30) + 32;
  for (let i = attrStart; i + 3 < el.end; i++) {
    if (b[i] === 0xa9 && b[i + 1] === 0x51) {
      const length = (b[i + 2] | (b[i + 3] << 8)) * 2;
      return length > 0 ? i + 6 : null;
    }
  }
  return null;
}

function applyDeltas(b: Uint8Array, el: Element, points: number[][], start: number | null): void {
  if (start === null) return;
  for (let i = 0; i < points.length; i++) {
    const o = start + i * 4;
    if (o + 4 > el.end) break;
    const dx = (b[o] | (b[o + 1] << 8)) << 16 >> 16;
    const dy = (b[o + 2] | (b[o + 3] << 8)) << 16 >> 16;
    points[i][0] += dx / 32767;
    points[i][1] += dy / 32767;
  }
}

/** Turns one drawing's output into DXF shapes: the element's points are carried through its frame. */
class Drawer {
  readonly entities: DxfEntity[] = [];
  readonly meshes: DxfMesh[] = [];
  readonly skipped: Record<string, number> = {};
  constructor(
    private readonly b: Uint8Array,
    readonly ctx: Context,
  ) {}

  /** Counts a part left out, by its DGN type name. */
  skip(name: string): void {
    this.skipped[name] = (this.skipped[name] ?? 0) + 1;
  }

  /** The element's style: its colour from the table, weight and line style from its symbology bytes. */
  styleOf(el: Element): DxfStyle {
    let colorIndex = this.b[el.at + 35] ?? 0;
    let weightBits = (this.b[el.at + 34] ?? 0) >> 3;
    let styleBits = (this.b[el.at + 34] ?? 0) & 7;
    // with level symbology on, the element's level word gives the components its flags name (a zero word gives none)
    const ls = this.ctx.levelSymbology;
    const levelWord = ls && el.level < 64 ? ls.words[el.level] : 0;
    if (ls && levelWord !== 0) {
      const use = componentsOf(ls.flags);
      const lw = symbologyOfWord(levelWord);
      if (use.colour) colorIndex = lw.colour;
      if (use.weight) weightBits = lw.weight;
      if (use.style) styleBits = lw.style;
    }
    const dashes = STYLE_DASHES[styleBits] ?? [];
    const lineType: DxfLineType | null = dashes.length ? { name: `DGN style ${styleBits}`, dashes } : null;
    return {
      color: this.ctx.colors[colorIndex] ?? 0,
      // weight 0 is the thinnest; each step is about 0.15 mm (the planner's rule, not MicroStation's table)
      weight: (weightBits + 1) * 0.15,
      lineType,
    };
  }

  /** A point in UORs to master units: each cell frame's matrix and origin (innermost first), then the TCB's scale and origin. */
  master(frame: readonly Frame[], x: number, y: number, z: number): Pt3 {
    let p: [number, number, number] = [x, y, z];
    for (let k = frame.length - 1; k >= 0; k--) {
      const f = frame[k];
      const m = f.m;
      const q: [number, number, number] = [
        m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + f.o[0],
        m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + f.o[1],
        m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + f.o[2],
      ];
      p = q;
    }
    const u = this.ctx.tcb.uorPerMaster;
    const o = this.ctx.tcb.origin;
    return [p[0] / u - o[0], p[1] / u - o[1], p[2] / u - o[2]];
  }

  /** A length in UORs to master units, through the cells' scale. */
  length(frame: readonly Frame[], uor: number): number {
    let s = 1;
    for (const f of frame) s *= f.scale;
    return (uor * s) / this.ctx.tcb.uorPerMaster;
  }

  /** An angle in degrees, through the cells' rotations. */
  angle(frame: readonly Frame[], degrees: number): number {
    let a = degrees;
    for (const f of frame) a += (f.angle * 180) / Math.PI;
    return a;
  }

  push(el: Element, shape: DxfShape, type: string): void {
    this.entities.push({ type, layer: layerOf(el.level), shape, style: this.styleOf(el) });
  }
}

type Pt3 = [number, number, number];

/** Draws one element, given the cell frames it sits in. Returns false when the type is not drawn here. */
function drawElement(d: Drawer, b: Uint8Array, el: Element, frame: readonly Frame[], dimension: 2 | 3): void {
  const dropZ = (p: Pt3): Pt => ({ x: p[0], y: p[1] });
  const through = (raw: number[][]): Pt3[] =>
    raw.map((r) => d.master(frame, r[0], r[1], r[2]));
  switch (el.type) {
    case 3: {
      // a line: two points from byte 36 (the second follows the first, so one list serves both dimensions)
      const pts = readPoints(b, el, 36, 2, dimension);
      if (pts.length < 2) return d.skip("LINE (short)");
      applyDeltas(b, el, pts, deltaArea(b, el));
      const [p, q] = through(pts);
      d.push(el, { kind: "line", a: dropZ(p), b: dropZ(q) }, "LINE");
      return;
    }
    case 4:
    case 6:
    case 11:
    case 21:
    case 22: {
      // a line string, shape, curve or B-spline pole list: a count at byte 36, then the points at 38
      const count = u16(b, el.at + 36);
      const pts = readPoints(b, el, 38, count, dimension);
      // a point string may hold a single point (ISFF: the count of vertices, from one)
      if (pts.length < (el.type === 22 ? 1 : 2)) return d.skip(`type ${el.type} (short)`);
      applyDeltas(b, el, pts, deltaArea(b, el));
      const world = through(pts);
      const names: Record<number, string> = { 4: "LINE STRING", 6: "SHAPE", 11: "CURVE", 21: "BSPLINE POLE", 22: "POINT STRING" };
      if (el.type === 22) {
        for (const p of world) d.push(el, { kind: "point", at: dropZ(p) }, names[22]);
        return;
      }
      if (el.type === 6 && dimension === 3) {
        // a closed shape whose corners differ in height is a face in space: it goes to the meshes
        const zs = world.map((p) => p[2]);
        if (Math.max(...zs) - Math.min(...zs) > 1e-9 && world.length >= 3) {
          d.meshes.push({
            type: names[6],
            layer: layerOf(el.level),
            style: d.styleOf(el),
            faces: [world.flatMap((p) => [p[0], p[1], p[2]])],
          });
          return;
        }
      }
      d.push(
        el,
        { kind: "polyline", points: world.map(dropZ), closed: el.type === 6 },
        names[el.type] ?? "SHAPE",
      );
      return;
    }
    case 15:
    case 16: {
      // an ellipse (15) or arc (16). In 2D the orientation is an angle; in 3D it is a quaternion,
      // and an element that only turns about z is a plan curve, any other tilt is stroked and
      // carried into plan with its z dropped (as lines are)
      const isArc = el.type === 16;
      const need = dimension === 3 ? (isArc ? 100 : 92) : isArc ? 80 : 72;
      if (el.end - el.at < need) return d.skip(`type ${el.type} (short)`);
      // an arc starts at its own angle; an ellipse runs all the way round from 0
      const startDeg = isArc ? vax32(b, el.at + 36) / 360000 : 0;
      let sweepDeg = 360;
      if (isArc) {
        const negative = (b[el.at + 41] & 0x80) !== 0;
        const mag = ((b[el.at + 40] << 16) | ((b[el.at + 41] & 0x7f) << 24) | b[el.at + 42] | (b[el.at + 43] << 8));
        const raw = negative ? -mag : mag;
        sweepDeg = raw === 0 ? 360 : raw / 360000;
      }
      const primaryAt = isArc ? 44 : 36;
      const secondaryAt = isArc ? 52 : 44;
      const rxU = vaxDouble(b, el.at + primaryAt);
      const ryU = vaxDouble(b, el.at + secondaryAt);
      let cx: number;
      let cy: number;
      let cz: number;
      let planar: number | null;
      let tilt: number[] | null = null;
      if (dimension === 2) {
        planar = vax32(b, el.at + (isArc ? 60 : 52)) / 360000;
        const originAt = isArc ? 64 : 56;
        cx = vaxDouble(b, el.at + originAt);
        cy = vaxDouble(b, el.at + originAt + 8);
        cz = 0;
      } else {
        const q = quatAt(b, el.at + (isArc ? 60 : 52));
        planar = planarTurn(q);
        if (planar === null) tilt = quatMatrix(q);
        const originAt = isArc ? 76 : 68;
        cx = vaxDouble(b, el.at + originAt);
        cy = vaxDouble(b, el.at + originAt + 8);
        cz = vaxDouble(b, el.at + originAt + 16);
      }
      if (planar === 0 && frame.length === 0 && tilt === null) {
        const c = d.master(frame, cx, cy, cz);
        const r = rxU / d.ctx.tcb.uorPerMaster;
        const rY = ryU / d.ctx.tcb.uorPerMaster;
        const sweep = sweepDeg < 0 ? -sweepDeg : sweepDeg;
        const start = sweepDeg < 0 ? startDeg + sweepDeg : startDeg;
        const shape: DxfShape = {
          kind: "arc",
          center: dropZ(c),
          radius: r,
          ...(Math.abs(rY - r) > 1e-12 ? { radiusY: rY } : {}),
          startAngle: ((start % 360) + 360) % 360,
          sweepAngle: sweep,
        };
        d.push(el, shape, isArc ? "ARC" : "ELLIPSE");
        return;
      }
      // a turned or tilted or cell-placed curve is stroked into points through its transform
      const turns = Math.abs(sweepDeg) / 360;
      const steps = Math.max(8, Math.ceil(turns * SEGMENTS_PER_TURN));
      const rot = ((planar ?? 0) * Math.PI) / 180;
      const pts: Pt[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = ((startDeg + (sweepDeg * i) / steps) * Math.PI) / 180;
        const ex = rxU * Math.cos(t);
        const ey = ryU * Math.sin(t);
        let x: number;
        let y: number;
        let z = cz;
        if (tilt) {
          // the primary axis is the local x, the secondary the local y, in the element's own plane
          x = cx + tilt[0] * ex + tilt[1] * ey;
          y = cy + tilt[3] * ex + tilt[4] * ey;
          z = cz + tilt[6] * ex + tilt[7] * ey;
        } else {
          x = cx + ex * Math.cos(rot) - ey * Math.sin(rot);
          y = cy + ex * Math.sin(rot) + ey * Math.cos(rot);
        }
        pts.push(dropZ(d.master(frame, x, y, z)));
      }
      if (!isArc) pts.pop();
      d.push(el, { kind: "polyline", points: pts, closed: !isArc }, isArc ? "ARC" : "ELLIPSE");
      return;
    }
    case 17: {
      // a text element: font, justification, sizes, rotation, origin and the string
      if (dimension === 3) {
        // the 3D origin and string sit 16 bytes on; the quaternion for the text's plane is not read
        const count = b[el.at + 74] ?? 0;
        if (el.end - el.at < 76 + count) return d.skip("TEXT (short)");
        // the quaternion turns the text in plan when it only turns about z; a tilted text is set flat
        const turn = planarTurn(quatAt(b, el.at + 46)) ?? 0;
        return drawText(d, b, el, frame, 62, 76, count, turn, true);
      }
      const count = b[el.at + 58] ?? 0;
      if (el.end - el.at < 60 + count) return d.skip("TEXT (short)");
      const rotation = vax32(b, el.at + 46) / 360000;
      return drawText(d, b, el, frame, 50, 60, count, rotation, false);
    }
    default:
      return d.skip(`type ${el.type}`);
  }
}

/**
 * A text element's stored origin is always its lower left (ISFF, "Text Elements (Type 17)"): the
 * justification (0 to 14, see dgnlib.h's DGNJ_ values) only says where the user's point was, so the
 * text is drawn from its lower left, left and bottom, whatever its justification.
 */
const TEXT_ANCHOR = { h: 1, v: 5 } as const;

function drawText(
  d: Drawer,
  b: Uint8Array,
  el: Element,
  frame: readonly Frame[],
  originAt: number,
  textAt: number,
  count: number,
  rotation: number,
  threeD: boolean,
): void {
  const heightUor = vax32(b, el.at + 42);
  if (b[el.at + textAt] === 0xff && b[el.at + textAt + 1] === 0xfd) {
    return d.skip("TEXT (double-byte)");
  }
  let text = "";
  for (let i = 0; i < count; i++) {
    const c = b[el.at + textAt + i];
    if (c === 0) break;
    text += String.fromCharCode(c);
  }
  const origin = d.master(
    frame,
    vax32(b, el.at + originAt),
    vax32(b, el.at + originAt + 4),
    threeD ? vax32(b, el.at + originAt + 8) : 0,
  );
  // the character height as GDAL converts it: the raw height times the scale times 6 / 1000
  const height = d.length(frame, (heightUor * 6) / 1000);
  d.push(
    el,
    {
      kind: "text",
      at: { x: origin[0], y: origin[1] },
      text,
      height: Math.abs(height),
      rotation: d.angle(frame, rotation),
      hAlign: TEXT_ANCHOR.h,
      vAlign: TEXT_ANCHOR.v,
    },
    "TEXT",
  );
}

/** Reads a V7 design file: its entities, meshes and skipped parts, in file units with millimetres per unit. */
export function parseDgn(bytes: Uint8Array): DxfDrawing {
  const streams = v8Streams(bytes);
  if (streams) throw new Error(v8Message(streams));
  const elements = scan(bytes);
  const tcbEl = elements.find((e) => e.type === 9 && !e.deleted);
  if (!tcbEl) throw new Error("not a MicroStation V7 DGN: no TCB (type 9) element was found");
  const tcb = readTcb(bytes, tcbEl);
  let colors: readonly number[] = DEFAULT_COLORS;
  for (const e of elements) {
    if (e.type === 5 && e.level === 1 && !e.deleted && e.end - e.at >= 806) colors = readColorTable(bytes, e);
  }
  // the TCB's eight windows, as saved views once they are in millimetres (see dgnViews.ts). Each carries its
  // level mask as classes over the levels the file uses (Level n, hidden where the view has the level off)
  const tcbViews = tcbViewsOf(bytes, tcbEl, { dimension: tcb.dimension, uorPerMaster: tcb.uorPerMaster, origin: tcb.origin }, viewNamesOf(bytes, elements));
  // the levels of the drawing's own elements: the TCB and group data (type 5: colour table, names, attachments) are not drawn
  const usedLevels = new Set(elements.filter((e) => !e.deleted && e.type !== 9 && e.type !== 5).map((e) => e.level));
  const views = meshViewsOf(tcbViews, tcb.mmPerMaster, usedLevels);
  // the level symbology is drawn only when every saved view that shows turns it on (dgnSymbology.ts), so the colours
  // the drawing takes are right for each of them
  const symbology = levelSymbologyOn(tcbViews.filter((v) => v.on && showableView(v))) ? levelSymbologyOf(bytes, elements) : null;
  const d = new Drawer(bytes, { tcb, colors, levelSymbology: symbology });
  // a B-spline curve header (27) is followed by its chain: knots (26), poles (21) and weights (28), in
  // that order, each complex. The header draws the curve; the chain's own elements are passed over.
  const curveKids = new Map<number, BsplineKids>();
  const chained = new Set<number>();
  for (let i = 0; i < elements.length; i++) {
    const header = elements[i];
    if (header.type !== 27 || header.deleted) continue;
    let knot: Element | null = null;
    let pole: Element | null = null;
    let weight: Element | null = null;
    const members: Element[] = [];
    for (let j = i + 1; j < elements.length && elements[j].complex && !elements[j].deleted; j++) {
      const k = elements[j];
      if (k.type === 26 && knot === null && pole === null) knot = k;
      else if (k.type === 21 && pole === null) pole = k;
      else if (k.type === 28 && pole !== null && weight === null) weight = k;
      else break;
      members.push(k);
    }
    if (pole === null) continue;
    curveKids.set(header.at, { pole, knot, weight });
    for (const m of members) chained.add(m.at);
  }
  // a B-spline surface header (24) is followed by its chain (boundaries, knots, pole rows and weights),
  // all covered by the header's descriptor. The header is drawn as a mesh; its chain is passed over.
  const surfaceKids = new Map<number, Element[]>();
  for (let i = 0; i < elements.length; i++) {
    const header = elements[i];
    if (header.type !== 24) continue;
    const end = surfaceChainEnd(bytes, header);
    const kids: Element[] = [];
    for (let j = i + 1; j < elements.length && elements[j].at < end; j++) {
      kids.push(elements[j]);
      chained.add(elements[j].at);
    }
    surfaceKids.set(header.at, kids);
  }
  // a shared cell definition (34) holds its elements once: they are drawn where each instance (35) places
  // them, so they are owned by the definition and passed over where they sit (dgnCells.ts)
  const sharedDefs = new Map<string, Element[]>();
  const owned = new Set<number>();
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.type !== SHARED_DEFINITION || el.deleted) continue;
    const end = sharedDefinitionEnd(bytes, el);
    const kids: Element[] = [];
    for (let j = i + 1; j < elements.length && elements[j].at < end; j++) {
      kids.push(elements[j]);
      owned.add(elements[j].at);
    }
    const name = sharedName(bytes, el);
    if (!sharedDefs.has(name)) sharedDefs.set(name, kids);
  }
  /**
   * Draws a run of elements in order, with the cell frames they sit in. The top level passes the file's
   * elements (skipping what a definition owns); an instance draws its definition's elements in a frame
   * of its own, so its definition's cells, curves and instances nest the same way.
   */
  const drawSequence = (list: readonly Element[], start: readonly Frame[], depth: number, top: boolean): void => {
    let cells: Frame[] = [...start];
    for (const el of list) {
      if (el.deleted) continue;
      cells = cells.filter((c) => c.end > el.at);
      if (chained.has(el.at)) continue;
      if (top && owned.has(el.at)) continue;
      if (el.type === SHARED_DEFINITION) continue;
      if (el.type === 24) {
        // a B-spline surface: sampled through its control net and weights, and drawn as a mesh (quads, or
        // triangles cut to its trim loops, as dgnSurfaces.ts's meshSurface makes them)
        const kids = surfaceKids.get(el.at) ?? [];
        const surface = readBsplineSurface(bytes, el, kids, tcb.dimension);
        if (typeof surface === "string") {
          d.skip(`B-spline surface (${surface})`);
          continue;
        }
        try {
          const spans = (surface.poles[0].length - surface.degreeU) * (surface.poles.length - surface.degreeV);
          const mesh = meshSurface(surface, spans > 100 ? 2 : 4);
          if (typeof mesh === "string") {
            d.skip(`B-spline surface (${mesh})`);
            continue;
          }
          const faces = mesh.polygons.map((poly) =>
            poly.flatMap((p) => {
              const w = d.master(cells, p[0], p[1], p[2]);
              return [w[0], w[1], w[2]];
            }),
          );
          if (faces.length) d.meshes.push({ type: "B-SPLINE SURFACE", layer: layerOf(el.level), style: d.styleOf(el), faces });
        } catch {
          d.skip("type 24 (damaged)");
        }
        continue;
      }
      if (el.type === SHARED_INSTANCE) {
        const placed = sharedPlacement(bytes, el, tcb.dimension);
        const kids = sharedDefs.get(placed.name);
        if (!kids) {
          d.skip("shared cell (no definition)");
          continue;
        }
        if (depth >= 8) {
          d.skip("shared cell (nested too deep)");
          continue;
        }
        // a singular matrix would flatten the cell to a point, so it is taken as the identity (as a cell's is)
        const det = placed.m[0] * placed.m[4] - placed.m[1] * placed.m[3];
        const m = Math.abs(det) < 1e-9 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [...placed.m];
        const frame: Frame = {
          m,
          o: [...placed.o],
          scale: Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3])),
          angle: Math.atan2(m[3], m[0]),
          end: Infinity,
        };
        drawSequence(kids, [...cells, frame], depth + 1, false);
        continue;
      }
      if (el.type === 27) {
        // a B-spline curve: sampled through its poles and weights, and drawn as a polyline in plan
        const kids = curveKids.get(el.at);
        if (!kids) {
          d.skip("B-spline curve (no pole element)");
          continue;
        }
        try {
          const curve = readBsplineCurve(bytes, el, kids, tcb.dimension);
          if (typeof curve === "string") {
            d.skip(`B-spline curve (${curve})`);
            continue;
          }
          const world = sampleBspline(curve).map((r) => d.master(cells, r[0], r[1], r[2] ?? 0));
          d.push(el, { kind: "polyline", points: world.map((p) => ({ x: p[0], y: p[1] })), closed: curve.closed }, "B-SPLINE CURVE");
        } catch {
          d.skip("type 27 (damaged)");
        }
        continue;
      }
      if (el.type === 2) {
        // a cell header: its elements follow, in its frame; the header itself draws nothing
        if (tcb.dimension === 3 && el.end - el.at < 124) {
          d.skip("type 2 (short)");
          continue;
        }
        if (tcb.dimension === 2 && el.end - el.at < 92) {
          d.skip("type 2 (short)");
          continue;
        }
        cells.push(cellFrame(bytes, el, tcb.dimension));
        continue;
      }
      // the types that draw nothing: the TCB, the digitizer setup, level symbology, group data,
      // cell libraries, complex headers (their parts are drawn), text nodes (their texts are drawn),
      // surface and solid headers (their boundary elements follow as ordinary elements, see dgnSurfaces.ts's
      // notes and the ledger), tags and application elements
      if ([0, 1, 5, 7, 8, 9, 10, 12, 14, 18, 19, 37, 66].includes(el.type)) continue;
      try {
        drawElement(d, bytes, el, cells, tcb.dimension);
      } catch {
        d.skip(`type ${el.type} (damaged)`);
      }
    }
  };
  drawSequence(elements, [], 0, true);
  // reference file attachments name other files, which this reader cannot open: each is counted, not
  // made an xref (an xref would ask for its file on import). attachmentsOf lists them by name.
  const attached = attachmentsOf(bytes, elements);
  for (let i = 0; i < attached.attachments.length; i++) d.skip("DGN reference attachment");
  for (let i = 0; i < attached.damaged; i++) d.skip("DGN reference attachment (short)");
  return {
    entities: d.entities,
    meshes: d.meshes,
    solids: [],
    skipped: d.skipped,
    mmPerUnit: tcb.mmPerMaster,
    hiddenLayers: new Set<string>(),
    xrefs: [],
    views,
  };
}

/** A cell header's frame: its matrix and origin, and the byte its components stop at (totlength counts its words). */
function cellFrame(b: Uint8Array, el: Element, dimension: 2 | 3): Frame {
  const at = el.at;
  const totalWords = u16(b, at + 36);
  // ISFF and GDAL count totlength in words from byte 38 (after the header's first 34 bytes), so the
  // cell's elements end 38 + 2 × totlength bytes into the element (out.dgn's last part ends exactly there)
  const end = totalWords > 0 ? at + 38 + 2 * totalWords : el.end;
  // a matrix is a whole number scaled by 2^31 / 10000 (ISFF: the lower-order bit is 10000 / 2^31)
  const k = 214748.3648;
  let m: number[];
  let o: number[];
  if (dimension === 3) {
    m = Array.from({ length: 9 }, (_, i) => vax32(b, at + 76 + 4 * i) / k);
    o = [vax32(b, at + 112), vax32(b, at + 116), vax32(b, at + 120)];
  } else {
    const a = vax32(b, at + 68) / k;
    const bb = vax32(b, at + 72) / k;
    const c = vax32(b, at + 76) / k;
    const dd = vax32(b, at + 80) / k;
    m = [a, bb, 0, c, dd, 0, 0, 0, 1];
    o = [vax32(b, at + 84), vax32(b, at + 88), 0];
  }
  // a singular matrix (DGNLib's writer leaves a 3D cell's matrix at zero) would flatten every part to a
  // point, so the cell is taken unscaled instead
  const det2 = m[0] * m[4] - m[1] * m[3];
  if (Math.abs(det2) < 1e-9) {
    m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  return {
    m,
    o,
    scale: Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3])),
    angle: Math.atan2(m[3], m[0]),
    end: Math.max(end, el.end),
  };
}
