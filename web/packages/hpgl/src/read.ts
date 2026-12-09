// HP-GL and HP-GL/2 plot files, the reading side (no DOM). parseHpgl walks the plotter commands of a
// .plt, .hpgl, .hpg, .hgl or .prn file, the HP-GL/2 part of a PCL file included, and returns what they
// draw as DXF-shaped entities (packages/dxf/src/read.ts), so the planner places the file the way it places a DXF.
// Coordinates stay in plotter units (1/40 mm, so 0.025 mm each), with Y up as a plotter has it. Each
// pen becomes a layer named "Pen N", coloured by PC (HP-GL/2) or by a default palette, and its width
// is the PW of that pen. The command set and the PE encoding are HP's (its HP-GL/2 reference, as
// implemented by mozman/ezdxf's hpgl2 addon, MIT, which the checks compare against); the default
// values are noted where they are from memory and not yet checked against the guide.

import type { Pt } from "@rodeo.build/vwx/types";
import type { DxfDrawing, DxfEntity, DxfLineType, DxfShape, DxfStyle } from "@rodeo.build/dxf/read";

/** One plotter unit (1/40 mm) in millimetres: every coordinate here is kept in these units. */
const MM_PER_PLU = 0.025;
const PLU_PER_MM = 40;
const PLU_PER_CM = 400;
/**
 * The plotting area's far corner (P2) when the file gives none. A bare HP-GL file carries no paper
 * size, so this is a landscape A-size default taken from memory; it only matters for SC and IR.
 */
const DEFAULT_P2: Pt = { x: 10400, y: 7650 };
/** The character cell when SI is not given: 0.1875 cm wide and 0.27 cm high (from memory of the guide). */
const DEFAULT_CHAR_W = 0.1875 * PLU_PER_CM;
const DEFAULT_CHAR_H = 0.27 * PLU_PER_CM;
/** The chord angle, in degrees, a curve is sampled at when a shape has to be a polyline. */
const DEFAULT_CHORD = 5;
/**
 * The pen colours when a file gives no PC: pen 1 black, 2 red, 3 green, 4 yellow, 5 blue, 6 magenta,
 * 7 cyan, 8 black. Pens past 8 repeat the list. (The palette is the planner's choice, not HP's.)
 */
const PALETTE: readonly number[] = [0x000000, 0xff0000, 0x00ff00, 0xffff00, 0x0000ff, 0xff00ff, 0x00ffff, 0x000000];
/** Two-letter commands this reader acts on or deliberately counts; anything else is counted as skipped. */
const KNOWN = new Set([
  "IN", "DF", "SP", "NP", "PU", "PD", "PA", "PR", "PE", "CI", "AA", "AR", "AT", "RT", "BZ", "BR", "CT",
  "EA", "ER", "EW", "EP", "FP", "FT", "LB", "LT", "PW", "WU", "PC", "SC", "IP", "IR", "IW", "RO", "PG",
  "RP", "BP", "NR", "TR", "MC", "PP", "PS", "SI", "SR", "DI", "DR", "LO", "ES", "SL", "SM", "CA", "WG",
  "RA", "RR", "PM", "DT", "CS", "RF",
]);

const ESC = 27;
const SEMI = 59;
const ETX = 3;
const AT_SIGN = 64;
const NEWLINE = 10;
/** Bytes that may sit between an ESC sequence's letters and its end (its parameters). */
const ESC_PARAM = new Set([44, 45, 40, 41, 43, 46, 58, 59, 32]); // , - ( ) + . : ; space

/** One HP-GL command: its two letters (upper case) and the raw bytes of its parameters. */
export interface Command {
  readonly name: string;
  readonly body: Uint8Array;
}

function isLetter(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function upper(c: number): number {
  return c >= 97 && c <= 122 ? c - 32 : c;
}

/** Where the commands start: after the first "enter HP-GL/2 mode" sequence (ESC % [-] 0..3 B), else at the first byte. */
function entryPoint(b: Uint8Array): number {
  for (let i = b.indexOf(ESC); i >= 0 && i + 1 < b.length; i = b.indexOf(ESC, i + 1)) {
    if (b[i + 1] !== 37) continue; // %
    let j = i + 2;
    if (b[j] === 45) j++; // -
    if (b[j] >= 48 && b[j] <= 51 && b[j + 1] === 66) return j + 2; // 0 to 3, then B
  }
  return 0;
}

/** The index after a run of parameter bytes (digits and the punctuation an escape takes). */
function skipParams(b: Uint8Array, j: number): number {
  while (j < b.length && (isDigit(b[j]) || ESC_PARAM.has(b[j]))) j++;
  return j;
}

/**
 * The index after the PCL escape sequence that starts at `i`. ESC % sequences end at their letter
 * (the UEL and the enter and leave HP-GL/2 modes); ESC E is a reset; the others are read as an escape
 * byte, its parameters, one letter and its parameters again (ESC . I81;;17: and ESC.N;19: are of that form).
 */
function skipEscape(b: Uint8Array, i: number): number {
  const n = b.length;
  if (i + 1 >= n) return n;
  const kind = b[i + 1];
  if (kind === 37) {
    let j = i + 2;
    if (b[j] === 45) j++;
    while (j < n && isDigit(b[j])) j++;
    if (j < n && isLetter(b[j])) j++;
    return j;
  }
  if (kind === 69) return i + 2;
  let j = skipParams(b, i + 2);
  if (j < n && isLetter(b[j])) j++;
  return skipParams(b, j);
}

/** The index of the next letter, `;` or ESC at or after `j`, which ends a command's parameters. */
function bodyEnd(b: Uint8Array, j: number): number {
  while (j < b.length && !isLetter(b[j]) && b[j] !== SEMI && b[j] !== ESC) j++;
  return j;
}

function startsWith(b: Uint8Array, i: number, text: string): boolean {
  for (let k = 0; k < text.length; k++) if (b[i + k] !== text.charCodeAt(k)) return false;
  return true;
}

/**
 * Splits a plot file into its HP-GL commands. A command is two letters (either case) and its
 * parameters, which end at `;`, at the next letter, or at an ESC. PE takes everything to `;`, since its
 * bytes are not text, and LB takes everything to its terminator (ETX unless DT changes it). PCL escape
 * sequences and PJL lines are skipped, and bytes that are not a command are one unnamed command each.
 */
export function hpglCommands(b: Uint8Array): Command[] {
  const out: Command[] = [];
  const n = b.length;
  let term = ETX;
  let i = entryPoint(b);
  while (i < n) {
    const c = b[i];
    if (c === ESC) {
      i = skipEscape(b, i);
      continue;
    }
    if (c <= 32 || c === SEMI) {
      i++;
      continue;
    }
    if (c === AT_SIGN && startsWith(b, i, "@PJL")) {
      const nl = b.indexOf(NEWLINE, i);
      i = nl < 0 ? n : nl + 1;
      continue;
    }
    if (!isLetter(c)) {
      const j = bodyEnd(b, i + 1);
      out.push({ name: "", body: b.subarray(i, j) });
      i = j;
      continue;
    }
    if (i + 1 >= n || !isLetter(b[i + 1])) {
      out.push({ name: String.fromCharCode(upper(c)), body: b.subarray(i + 1, i + 1) });
      i++;
      continue;
    }
    const name = String.fromCharCode(upper(c), upper(b[i + 1]));
    const start = i + 2;
    if (name === "PE") {
      let j = b.indexOf(SEMI, start);
      if (j < 0) j = n;
      out.push({ name, body: b.subarray(start, j) });
      i = j;
    } else if (name === "LB") {
      let j = start;
      while (j < n && b[j] !== term) j++;
      out.push({ name, body: b.subarray(start, j) });
      i = j + 1;
    } else {
      const j = bodyEnd(b, start);
      const body = b.subarray(start, j);
      if (name === "DT") term = body.length && body[0] > 32 ? body[0] : ETX;
      out.push({ name, body });
      i = j;
    }
  }
  return out;
}

/** The numbers in a parameter list: separated by commas, spaces, or the sign of the next one. */
function numbers(body: Uint8Array): number[] {
  let text = "";
  for (let k = 0; k < body.length; k++) text += String.fromCharCode(body[k]);
  const out: number[] = [];
  for (const m of text.matchAll(/[+-]?(?:\d+\.?\d*|\.\d+)/g)) out.push(Number(m[0]));
  return out;
}

function pairs(values: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < values.length; k += 2) out.push([values[k], values[k + 1]]);
  return out;
}

/**
 * Pushes the pairs of `values` (from index `from`) onto `out` one at a time. Not `out.push(...pairs(…))`: a spread
 * passes every pair as an argument, and V8 refuses more than about 125,000 of them (a long PE run is that many).
 */
function pushPairs(out: [number, number][], values: readonly number[], from: number): void {
  for (let k = from; k + 1 < values.length; k += 2) out.push([values[k], values[k + 1]]);
}

/** An encoded polyline's value reading (PE): the decoded values, and the index where it stopped. */
interface Decoded {
  readonly values: number[];
  readonly next: number;
}

/**
 * Decodes the PE numbers from `start`: each value is groups of bytes, the last one in the terminator
 * range (191 to 254 in base 64, 95 to 126 in base 32), the first byte of each group at least 63. The
 * bits are then the zigzag of the value (the lowest bit is the sign), and `frac` fraction bits scale it.
 * A byte below 63 ends the list, and `max` stops it after that many values. The same reading as
 * ezdxf's pe_decode (MIT), which reads to the end of the list; the count after `:` and `>` is read
 * alone here, so the points after it are decoded with their own fraction bits.
 */
function peDecode(b: Uint8Array, start: number, frac: number, base: number, max = Infinity): Decoded {
  const terminator = base === 64 ? 191 : 95;
  const div = 2 ** frac;
  const values: number[] = [];
  let factors: number[] = [];
  for (let i = start; i < b.length; i++) {
    const v = b[i];
    if (v < 63) return { values, next: i };
    if (v >= terminator) {
      factors.push(v - terminator);
      let x = 0;
      for (let k = factors.length - 1; k >= 0; k--) x = x * base + factors[k];
      factors = [];
      if (x % 2 === 1) x = -(x - 1);
      x /= 2;
      values.push(frac ? x / div : x);
      if (values.length >= max) return { values, next: i + 1 };
    } else {
      factors.push(v - 63);
    }
  }
  return { values, next: b.length };
}

/** The sides of the plot window IW, in plotter units, with x0 <= x1 and y0 <= y1. */
interface Window {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** The mapping from user units to plotter units: x' = sx * x + ox, y' = sy * y + oy, before the page turn. */
interface Mapping {
  readonly sx: number;
  readonly sy: number;
  readonly ox: number;
  readonly oy: number;
}

const IDENTITY: Mapping = { sx: 1, sy: 1, ox: 0, oy: 0 };

function same(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
}

/** The part of segment a to b inside the window (Liang and Barsky), or null when none of it is. */
function clipSegment(a: Pt, b: Pt, w: Window): [Pt, Pt] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - w.x0, w.x1 - a.x, a.y - w.y0, w.y1 - a.y];
  for (let k = 0; k < 4; k++) {
    if (p[k] === 0) {
      if (q[k] < 0) return null;
      continue;
    }
    const r = q[k] / p[k];
    if (p[k] < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ];
}

/** A run of points cut into the pieces inside the window. */
function clipRun(points: readonly Pt[], w: Window): Pt[][] {
  const pieces: Pt[][] = [];
  let cur: Pt[] | null = null;
  for (let k = 1; k < points.length; k++) {
    const s = clipSegment(points[k - 1], points[k], w);
    if (!s) {
      cur = null;
      continue;
    }
    if (cur && same(cur[cur.length - 1], s[0])) {
      cur.push(s[1]);
    } else {
      cur = [s[0], s[1]];
      pieces.push(cur);
    }
  }
  return pieces;
}

/** Whether a shape's box touches the window (a text is its point). */
function touches(shape: DxfShape, w: Window): boolean {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (p: Pt): void => {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  switch (shape.kind) {
    case "text":
    case "point":
      add(shape.at);
      break;
    case "arc": {
      const ry = shape.radiusY ?? shape.radius;
      add({ x: shape.center.x - shape.radius, y: shape.center.y - ry });
      add({ x: shape.center.x + shape.radius, y: shape.center.y + ry });
      break;
    }
    case "polyline":
      shape.points.forEach(add);
      break;
    case "fill":
      shape.rings.forEach((r) => r.forEach(add));
      break;
    default:
      break;
  }
  return x1 >= w.x0 && x0 <= w.x1 && y1 >= w.y0 && y0 <= w.y1;
}

/**
 * Most segments a sampled curve may have. A sweep is read from the file, so it can be any number (an infinite
 * one would sample forever); a real curve needs no more than this, and 2^20 segments is far past any plot.
 */
const ARC_SEGMENTS_MAX = 1 << 20;

/**
 * The sampled points of an arc (or a circle) in user units, from a start angle through a sweep, at most `chord`
 * degrees apart. Null when the sweep would need more than ARC_SEGMENTS_MAX segments: the curve is then not drawn.
 */
function sampleArc(center: Pt, radius: number, start: number, sweep: number, chord: number): Pt[] | null {
  const step = Math.min(180, Math.max(0.5, chord));
  const count = Math.max(1, Math.round(Math.abs(sweep) / step));
  if (!(count <= ARC_SEGMENTS_MAX)) return null;
  const out: Pt[] = [];
  for (let k = 0; k <= count; k++) {
    const a = ((start + (sweep * k) / count) * Math.PI) / 180;
    out.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) });
  }
  return out;
}

/** Turns a plot point a quarter turn counter-clockwise, `turns` times, about the origin. */
function turn(p: Pt, turns: number): Pt {
  switch (((turns % 4) + 4) % 4) {
    case 1:
      return { x: -p.y, y: p.x };
    case 2:
      return { x: -p.x, y: -p.y };
    case 3:
      return { x: p.y, y: -p.x };
    default:
      return p;
  }
}

/** The state of one plot as its commands run, and what it has drawn. */
class Plotter {
  readonly entities: DxfEntity[] = [];
  readonly skipped: Record<string, number> = {};

  private pen = 1;
  /** true when the pen is parked (SP0 or SP with no number): nothing is drawn until a pen is chosen */
  private parked = false;
  /** whether the pen is down, for PU, PD, PA and PR; PE brings its own */
  private down = false;
  private absolute = true;
  /** the pen position, in plotter units after the mapping and the turn */
  private pos: Pt = { x: 0, y: 0 };
  /** the plotting area: P1 and P2 in plotter units (IP, IR) */
  private p1: Pt = { x: 0, y: 0 };
  private p2: Pt = { ...DEFAULT_P2 };
  private map: Mapping = IDENTITY;
  /** quarter turns of the plot (RO) */
  private turns = 0;
  private win: Window | null = null;
  private lineType: DxfLineType | null = null;
  private dirRun = 1;
  private dirRise = 0;
  private charW = DEFAULT_CHAR_W;
  private charH = DEFAULT_CHAR_H;
  /** label origin: openvwx alignments, horizontal (1 left, 2 centre, 3 right) and vertical (1 top, 2 top baseline, 3 centre, 5 bottom) */
  private labelH = 1;
  private labelV = 2;
  private chord = DEFAULT_CHORD;
  private colours = new Map<number, number>();
  private widths = new Map<number, number>();
  private defaultWidth: number | null = null;
  /** PW widths given as a fraction of the plotting area's diagonal (WU 0) rather than millimetres */
  private widthOfDiagonal = false;
  /** the pen-down run being drawn, in plotter units */
  private run: Pt[] | null = null;
  /** the polygon buffer: the subpaths of the polygon being made (PM 0), or null outside polygon mode */
  private poly: Pt[][] | null = null;
  private polyCur: Pt[] | null = null;
  /** the subpaths of the last finished polygon (PM 2), waiting for EP or FP */
  private polyDone: Pt[][] = [];
  /** the page drawn: the first is read, later ones are counted */
  private page = 1;

  exec(c: Command): void {
    const a = numbers(c.body);
    switch (c.name) {
      case "":
        this.count("(text)");
        return;
      case "IN":
        this.reset();
        return;
      case "DT":
        // DT sets the label terminator character, which hpglCommands reads when it splits the labels
        return;
      // commands with nothing to draw: the plot job's name and copies (BP), the cutter (EC), the plotter
      // going off line (NR), comments (CO), and the output commands a plotter answers its host with
      case "BP":
      case "EC":
      case "NR":
      case "CO":
      case "OA":
      case "OC":
      case "OD":
      case "OE":
      case "OF":
      case "OG":
      case "OH":
      case "OI":
      case "OL":
      case "OO":
      case "OP":
      case "OS":
      case "OT":
      case "OW":
        return;
      case "DF":
        this.defaults();
        return;
      case "SP":
        this.selectPen(a.length ? Math.trunc(a[0]) : 0, true);
        return;
      case "NP":
      case "PS":
      case "ES":
      case "CT":
        // understood and not used: pen count, paper size, extra character space and chord tolerance
        return;
      case "PU":
        this.down = false;
        this.moveAll(a, false);
        return;
      case "PD":
        this.down = true;
        this.moveAll(a, true);
        return;
      case "PA":
        this.absolute = true;
        this.moveAll(a, this.down);
        return;
      case "PR":
        this.absolute = false;
        this.moveAll(a, this.down);
        return;
      case "PE":
        this.polyline(c.body);
        return;
      case "PC":
        if (a.length >= 4) this.colour(Math.trunc(a[0]), a[1], a[2], a[3]);
        return;
      case "PW":
        if (a.length) this.width(a[0], a.length > 1 ? Math.trunc(a[1]) : null);
        return;
      case "WU":
        this.widthOfDiagonal = a.length > 0 && a[0] === 0;
        return;
      case "LT":
        this.lineTypeOf(a);
        return;
      case "SC":
        this.scaling(a);
        return;
      case "IP":
        this.points(a, false);
        return;
      case "IR":
        this.points(a, true);
        return;
      case "IW":
        this.window(a);
        return;
      case "RO":
        if (a.length && [0, 90, 180, 270].includes(a[0])) this.turns = a[0] / 90;
        else this.count("RO");
        return;
      case "CI":
        this.circle(a);
        return;
      case "AA":
      case "AR":
        this.arc(a, c.name === "AR");
        return;
      case "EA":
      case "ER":
        this.rectangle(a, c.name === "ER", false);
        return;
      case "RA":
      case "RR":
        this.rectangle(a, c.name === "RR", true);
        return;
      case "EW":
      case "WG":
        this.wedge(a, c.name === "WG");
        return;
      case "PM":
        this.polygonMode(a.length ? Math.trunc(a[0]) : 0);
        return;
      case "FT":
        return; // the fill type: every fill is drawn in the pen colour, see the page
      case "EP":
        this.emitPolygonOutlines();
        return;
      case "FP":
        this.emitPolygonFill();
        return;
      case "SI":
        if (a.length >= 2) {
          this.charW = a[0] * PLU_PER_CM;
          this.charH = a[1] * PLU_PER_CM;
        } else {
          this.charW = DEFAULT_CHAR_W;
          this.charH = DEFAULT_CHAR_H;
        }
        return;
      case "SR": {
        // relative size: the width and height are per cent of P2 - P1 across and up (0.75 and 1.5 when not given)
        const across = Math.abs(this.p2.x - this.p1.x);
        const up = Math.abs(this.p2.y - this.p1.y);
        this.charW = (across * (a.length >= 2 ? a[0] : 0.75)) / 100;
        this.charH = (up * (a.length >= 2 ? a[1] : 1.5)) / 100;
        return;
      }
      case "DI":
      case "DR":
        // DR is read as DI with the same values: its relative meaning is not decoded
        this.dirRun = a.length >= 2 ? a[0] : 1;
        this.dirRise = a.length >= 2 ? a[1] : 0;
        return;
      case "LO":
        this.labelOrigin(a.length ? Math.trunc(a[0]) : 1);
        return;
      case "LB":
        this.label(c.body);
        return;
      case "PG":
      case "RP":
        this.flushRun();
        this.page++;
        return;
      default:
        // TR, MC, LA and PP are counted: their effect (transparency, merge control, line ends and joins) is not drawn here
        this.count(c.name);
    }
  }

  /** Ends the last pen-down run, if one is open, so the planner gets it. */
  finish(): void {
    this.flushRun();
    this.breakPoly();
    if (this.poly) this.count("PM (polygon never ended)");
  }

  private count(key: string): void {
    this.skipped[key] = (this.skipped[key] ?? 0) + 1;
  }

  private reset(): void {
    this.pen = 1;
    this.down = false;
    this.absolute = true;
    this.p1 = { x: 0, y: 0 };
    this.p2 = { ...DEFAULT_P2 };
    this.map = IDENTITY;
    this.turns = 0;
    this.win = null;
    this.colours.clear();
    this.widths.clear();
    this.defaultWidth = null;
    this.widthOfDiagonal = false;
    this.defaults();
  }

  /** The settings DF also restores: line type, character size and direction, label origin, chord. */
  private defaults(): void {
    this.flushRun();
    this.down = false;
    this.absolute = true;
    this.lineType = null;
    this.dirRun = 1;
    this.dirRise = 0;
    this.charW = DEFAULT_CHAR_W;
    this.charH = DEFAULT_CHAR_H;
    this.labelH = 1;
    this.labelV = 2;
    this.chord = DEFAULT_CHORD;
  }

  /**
   * Chooses a pen. SP 0 parks the pen (it is back in its holder, so nothing is drawn). A pen 0 chosen
   * inside a PE command is not parked: the sample GB01 draws its symbols that way, and ezdxf draws them too.
   */
  private selectPen(n: number, park: boolean): void {
    this.flushRun();
    this.pen = n;
    this.parked = park && n === 0;
    if (this.parked) this.down = false;
  }

  private styleOf(pen: number): DxfStyle {
    const w = this.widths.get(pen) ?? this.defaultWidth;
    // a pen that is not a number (an infinite one, from a huge parameter) has no palette slot: it is black
    const slot = Number.isFinite(pen) ? PALETTE[(((pen - 1) % 8) + 8) % 8] : PALETTE[0];
    return { color: this.colours.get(pen) ?? slot, weight: w, lineType: this.lineType };
  }

  /** Adds an entity in the current pen's layer, unless it is off the drawn page or outside IW. */
  private emit(type: string, shape: DxfShape, pen = this.pen): void {
    if (this.parked) return;
    if (this.page > 1) {
      this.count(`${type} (page ${this.page})`);
      return;
    }
    if (this.win && !touches(shape, this.win)) {
      this.count(`${type} outside IW`);
      return;
    }
    this.entities.push({ type, layer: `Pen ${pen}`, shape, style: this.styleOf(pen) });
  }

  private flushRun(): void {
    const r = this.run;
    this.run = null;
    if (!r || r.length < 2) return;
    const pieces = this.win ? clipRun(r, this.win) : [r];
    for (const p of pieces) if (p.length >= 2) this.emit("PD", { kind: "polyline", points: p, closed: false });
  }

  /** The plot point for a user point, through the mapping and the turn. */
  private plotAt(x: number, y: number): Pt {
    return turn({ x: this.map.sx * x + this.map.ox, y: this.map.sy * y + this.map.oy }, this.turns);
  }

  /** The plot vector for a user vector: the mapping's scale only, then the turn. */
  private plotVec(dx: number, dy: number): Pt {
    return turn({ x: this.map.sx * dx, y: this.map.sy * dy }, this.turns);
  }

  /** The user point for a plot point, the inverse of plotAt; used to sample curves that the mapping distorts. */
  private userAt(p: Pt): Pt {
    const t = turn(p, 4 - (((this.turns % 4) + 4) % 4));
    const sx = this.map.sx === 0 ? 1 : this.map.sx;
    const sy = this.map.sy === 0 ? 1 : this.map.sy;
    return { x: (t.x - this.map.ox) / sx, y: (t.y - this.map.oy) / sy };
  }

  /** Whether the mapping scales x and y alike, so a circle stays a circle. */
  private isotropic(): boolean {
    const a = Math.abs(this.map.sx);
    const b = Math.abs(this.map.sy);
    return Math.abs(a - b) <= 1e-9 * Math.max(a, b, 1);
  }

  /** Moves the pen to a point in plot units: a run grows when the pen is down, and a pen-up move ends it. */
  private move(target: Pt, down: boolean): void {
    if (this.poly) {
      if (down) {
        if (!this.polyCur) this.polyCur = [this.pos];
        this.polyCur.push(target);
      } else {
        this.breakPoly();
      }
      this.pos = target;
      return;
    }
    if (down && !this.parked) {
      if (!this.run) this.run = [this.pos];
      this.run.push(target);
    } else {
      this.flushRun();
    }
    this.pos = target;
  }

  /** Moves to each pair of parameters: absolute or relative, as PA and PR set it. */
  private moveAll(a: readonly number[], down: boolean): void {
    for (const [x, y] of pairs(a)) this.move(this.target(x, y), down);
  }

  /** The plot point a coordinate pair names: absolute, or relative to the pen position. */
  private target(x: number, y: number): Pt {
    if (this.absolute) return this.plotAt(x, y);
    return this.offset(this.pos, this.plotVec(x, y));
  }

  private offset(p: Pt, v: Pt): Pt {
    return { x: p.x + v.x, y: p.y + v.y };
  }

  private breakPoly(): void {
    if (this.poly && this.polyCur && this.polyCur.length >= 2) this.poly.push(this.polyCur);
    this.polyCur = null;
  }

  private polygonMode(n: number): void {
    if (n === 0) {
      this.flushRun();
      this.poly = [];
      this.polyCur = null;
    } else if (n === 1) {
      this.breakPoly();
    } else if (n === 2 && this.poly) {
      this.breakPoly();
      this.polyDone = this.poly;
      this.poly = null;
    }
  }

  private emitPolygonFill(): void {
    const rings = this.polyDone;
    this.polyDone = [];
    if (rings.length) this.emit("FP", { kind: "fill", rings });
  }

  private emitPolygonOutlines(): void {
    const rings = this.polyDone;
    this.polyDone = [];
    for (const r of rings) this.emit("EP", { kind: "polyline", points: r, closed: true });
  }

  /** The colour PC gives: percentages (0 to 100) when every value is in that range, else 0 to 255. */
  private colour(pen: number, r: number, g: number, b: number): void {
    this.flushRun(); // a run is drawn in the style it started with
    const k = Math.max(r, g, b) > 100 ? 1 : 2.55;
    const c = (v: number): number => Math.min(255, Math.max(0, Math.round(v * k)));
    this.colours.set(pen, (c(r) << 16) | (c(g) << 8) | c(b));
  }

  private width(w: number, pen: number | null): void {
    this.flushRun();
    const mm = this.widthOfDiagonal
      ? (w * Math.hypot(this.p2.x - this.p1.x, this.p2.y - this.p1.y) * MM_PER_PLU)
      : w;
    if (pen === null) {
      this.widths.clear();
      this.defaultWidth = mm;
    } else {
      this.widths.set(pen, mm);
    }
  }

  private lineTypeOf(a: readonly number[]): void {
    this.flushRun();
    if (!a.length || a[0] === 0) {
      this.lineType = null;
      return;
    }
    // the pattern's shape is not decoded: every line type is a dash and a gap of the given length (mm)
    const dash = (a.length > 1 ? a[1] : 4) * PLU_PER_MM;
    this.lineType = { name: `HP-GL LT ${Math.trunc(a[0])}`, dashes: [dash, dash] };
  }

  /** SC: the user window (xmin, xmax, ymin, ymax) maps onto the plotting area P1 to P2, anisotropic or isotropic. */
  private scaling(a: readonly number[]): void {
    if (!a.length) {
      this.map = IDENTITY;
      return;
    }
    if (a.length < 4) return;
    const type = a.length > 4 ? Math.trunc(a[4]) : 0;
    if (type === 2) {
      this.count("SC type 2");
      return;
    }
    const [xmin, xmax, ymin, ymax] = a;
    const sizeX = this.p2.x - this.p1.x;
    const sizeY = this.p2.y - this.p1.y;
    const dx = xmax - xmin;
    const dy = ymax - ymin;
    let sx = Math.abs(dx) > 1e-9 ? sizeX / dx : 1;
    let sy = Math.abs(dy) > 1e-9 ? sizeY / dy : 1;
    if (type === 1) {
      const s = Math.min(Math.abs(sx), Math.abs(sy));
      sx = Math.sign(sx || 1) * s;
      sy = Math.sign(sy || 1) * s;
      const left = (a.length > 5 ? Math.min(100, Math.max(0, a[5])) : 50) / 100;
      const bottom = (a.length > 6 ? Math.min(100, Math.max(0, a[6])) : 50) / 100;
      const offX = (sizeX - dx * sx) * left;
      const offY = (sizeY - dy * sy) * bottom;
      this.map = { sx, sy, ox: this.p1.x + offX - xmin * sx, oy: this.p1.y + offY - ymin * sy };
      return;
    }
    this.map = { sx, sy, ox: this.p1.x - xmin * sx, oy: this.p1.y - ymin * sy };
  }

  /** IP (points P1 and P2 in plotter units) and IR (the same as percentages of the page). */
  private points(a: readonly number[], percent: boolean): void {
    if (!a.length) {
      this.p1 = { x: 0, y: 0 };
      this.p2 = { ...DEFAULT_P2 };
      this.map = IDENTITY;
      return;
    }
    const at = (x: number, y: number): Pt =>
      percent ? { x: (x * DEFAULT_P2.x) / 100, y: (y * DEFAULT_P2.y) / 100 } : { x, y };
    if (a.length >= 4) {
      this.p1 = at(a[0], a[1]);
      this.p2 = at(a[2], a[3]);
    } else if (a.length >= 2) {
      // one point moves P1 and keeps the span
      const span = { x: this.p2.x - this.p1.x, y: this.p2.y - this.p1.y };
      this.p1 = at(a[0], a[1]);
      this.p2 = { x: this.p1.x + span.x, y: this.p1.y + span.y };
    }
  }

  private window(a: readonly number[]): void {
    if (a.length < 4) {
      this.win = null;
      return;
    }
    this.win = {
      x0: Math.min(a[0], a[2]),
      y0: Math.min(a[1], a[3]),
      x1: Math.max(a[0], a[2]),
      y1: Math.max(a[1], a[3]),
    };
  }

  private labelOrigin(n0: number): void {
    // an infinite origin has no cell: it is the default, 1
    const n = Number.isFinite(n0) ? n0 : 1;
    // from memory: 1 to 3 are the bottom row, 4 to 6 the middle, 7 to 9 the top; columns left, centre, right
    const col = ((n - 1) % 3 + 3) % 3;
    const row = Math.floor(((n - 1) % 9 + 9) % 9 / 3);
    this.labelH = [1, 2, 3][col];
    this.labelV = [5, 3, 1][row];
  }

  /** LB: the text, drawn from the pen position along the direction, which the pen then moves past. */
  private label(body: Uint8Array): void {
    let text = "";
    for (let k = 0; k < body.length; k++) text += String.fromCharCode(body[k]);
    this.flushRun();
    const d = turn({ x: this.dirRun, y: this.dirRise }, this.turns);
    const len = Math.hypot(d.x, d.y) || 1;
    const u = { x: d.x / len, y: d.y / len };
    const deg = (Math.atan2(u.y, u.x) * 180) / Math.PI;
    if (text.length) {
      this.emit("LB", {
        kind: "text",
        at: this.pos,
        text,
        height: this.charH,
        rotation: deg,
        hAlign: this.labelH,
        vAlign: this.labelV,
      });
    }
    const adv = this.charW * text.length;
    this.pos = { x: this.pos.x + u.x * adv, y: this.pos.y + u.y * adv };
  }

  /** CI: a circle about the pen position, which stays where it is. */
  private circle(a: readonly number[]): void {
    // CI draws with the pen down whatever the pen state, and the pen stays at the centre
    if (!a.length || this.parked) return;
    this.flushRun();
    const r = a[0];
    if (this.poly) {
      this.count("CI in polygon mode");
      return;
    }
    if (this.isotropic()) {
      this.emit("CI", { kind: "arc", center: this.pos, radius: Math.abs(r * this.map.sx), startAngle: 0, sweepAngle: 360 });
    } else {
      // a full turn at 0.5 degrees or more is at most 720 segments, so the sample is never null here
      const pts = sampleArc(this.userAt(this.pos), r, 0, 360, a.length > 1 ? a[1] : this.chord) ?? [];
      this.emit("CI", { kind: "polyline", points: pts.map((p) => this.plotAt(p.x, p.y)), closed: true });
    }
  }

  /**
   * The points of a curve from the pen position through a sweep, about `centre` (plot units), sampled
   * in user units so that a distorting mapping still gives the right curve.
   */
  private sampledArc(centre: Pt, sweep: number, chord: number): Pt[] | null {
    const uc = this.userAt(centre);
    const us = this.userAt(this.pos);
    const ur = Math.hypot(us.x - uc.x, us.y - uc.y);
    const start = (Math.atan2(us.y - uc.y, us.x - uc.x) * 180) / Math.PI;
    return sampleArc(uc, ur, start, sweep, chord)?.map((p) => this.plotAt(p.x, p.y)) ?? null;
  }

  /** AA (centre absolute) and AR (centre relative to the pen): an arc from the pen position, through a sweep. */
  private arc(a: readonly number[], relative: boolean): void {
    if (a.length < 3) return;
    const sweep = a[2];
    const chord = a.length > 3 ? a[3] : this.chord;
    const centre = relative ? this.offset(this.pos, this.plotVec(a[0], a[1])) : this.plotAt(a[0], a[1]);
    const v = { x: this.pos.x - centre.x, y: this.pos.y - centre.y };
    const r = Math.hypot(v.x, v.y);
    const start = (Math.atan2(v.y, v.x) * 180) / Math.PI;
    // a mirror (a negative scale) turns the sweep the other way round
    const mirror = this.map.sx * this.map.sy < 0 ? -1 : 1;
    const endAngle = ((start + sweep * mirror) * Math.PI) / 180;
    const end = { x: centre.x + r * Math.cos(endAngle), y: centre.y + r * Math.sin(endAngle) };
    if (this.poly) {
      // inside a polygon the curve is part of its outline, so it is sampled into the subpath
      const pts = this.sampledArc(centre, sweep, chord);
      if (!pts) {
        this.count("AA (sweep too long)");
        this.pos = end;
        return;
      }
      if (!this.polyCur) this.polyCur = [this.pos];
      for (let k = 1; k < pts.length; k++) this.polyCur.push(pts[k]);
      this.pos = pts[pts.length - 1];
      return;
    }
    if (this.down && !this.parked) {
      this.flushRun();
      if (this.isotropic()) {
        this.emit("AA", { kind: "arc", center: centre, radius: r, startAngle: start, sweepAngle: sweep * mirror });
      } else {
        const pts = this.sampledArc(centre, sweep, chord);
        if (pts) this.emit("AA", { kind: "polyline", points: pts, closed: false });
        else this.count("AA (sweep too long)");
      }
      this.pos = end;
      return;
    }
    this.move(end, false);
  }

  /** EA and ER (edges) and RA and RR (filled): a rectangle between the pen position and the given corner. */
  private rectangle(a: readonly number[], relative: boolean, filled: boolean): void {
    if (a.length < 2) return;
    const corner = relative
      ? { x: this.pos.x + this.plotVec(a[0], a[1]).x, y: this.pos.y + this.plotVec(a[0], a[1]).y }
      : this.plotAt(a[0], a[1]);
    const ring = [this.pos, { x: corner.x, y: this.pos.y }, corner, { x: this.pos.x, y: corner.y }];
    const type = filled ? (relative ? "RR" : "RA") : relative ? "ER" : "EA";
    if (filled) this.emit(type, { kind: "fill", rings: [ring] });
    else this.emit(type, { kind: "polyline", points: ring, closed: true });
  }

  /** EW (edge) and WG (filled): a wedge from the pen position, its radius in user units. */
  private wedge(a: readonly number[], filled: boolean): void {
    if (a.length < 3) return;
    const uc = this.userAt(this.pos);
    const chord = a.length > 3 ? a[3] : this.chord;
    const sampled = sampleArc(uc, a[0], a[1], a[2], chord);
    if (!sampled) {
      this.count(filled ? "WG (sweep too long)" : "EW (sweep too long)");
      return;
    }
    const ring = [this.pos, ...sampled.map((p) => this.plotAt(p.x, p.y))];
    if (filled) this.emit("WG", { kind: "fill", rings: [ring] });
    else this.emit("EW", { kind: "polyline", points: ring, closed: true });
  }

  /**
   * PE: a polyline encoded in ASCII (see peDecode). Its points are relative to the pen unless `=`
   * makes the next one absolute; `<` lifts the pen for its first point; `>` gives the fraction bits;
   * `7` selects base 32; `:` selects a pen. As ezdxf reads it, the pen is down after each group
   * except one that is only a lifted move.
   */
  private polyline(body: Uint8Array): void {
    const data = new Uint8Array(body.length);
    let len = 0;
    for (let k = 0; k < body.length; k++) if (body[k] > 32) data[len++] = body[k];
    const bytes = data.subarray(0, len);
    let base = 64;
    let frac = 0;
    let absoluteNext = false;
    let liftNext = false;
    let queue: [number, number][] = [];
    let i = 0;
    const flush = (): void => {
      if (!queue.length) return;
      let first = true;
      for (const [x, y] of queue) {
        // only the group's first point is absolute (when `=` came before it), and only it can be the lifted move
        const target = first && absoluteNext ? this.plotAt(x, y) : this.offset(this.pos, this.plotVec(x, y));
        this.move(target, !(first && liftNext));
        first = false;
      }
      this.down = !(liftNext && queue.length === 1);
      absoluteNext = false;
      liftNext = false;
      queue = [];
    };
    while (i < bytes.length) {
      const c = bytes[i];
      if (c === 58 || c === 60 || c === 62 || c === 61 || c === 55) {
        i++;
        if (c === 58) {
          const r = peDecode(bytes, i, 0, base, 1);
          i = r.next;
          if (r.values.length) this.selectPen(Math.trunc(r.values[0]), false);
          pushPairs(queue, r.values, 1);
        } else if (c === 60) {
          liftNext = true;
        } else if (c === 62) {
          const r = peDecode(bytes, i, 0, base, 1);
          i = r.next;
          frac = r.values.length ? Math.trunc(r.values[0]) : 0;
          pushPairs(queue, r.values, 1);
        } else if (c === 61) {
          absoluteNext = true;
        } else {
          base = 32;
        }
      } else {
        const r = peDecode(bytes, i, frac, base);
        if (r.next === i) {
          // a byte that is neither a number nor a control: skipped, and counted
          this.count("PE (stray byte)");
          i++;
          continue;
        }
        i = r.next;
        pushPairs(queue, r.values, 0);
      }
      flush();
    }
    flush();
  }

}

/**
 * Reads an HP-GL or HP-GL/2 plot file into a DxfDrawing. Coordinates are plotter units (mmPerUnit is
 * 0.025), Y up. A file with no HP-GL command in it is refused; a command this reader does not
 * understand is counted in `skipped` by its name, never a crash.
 */
export function parseHpgl(bytes: Uint8Array): DxfDrawing {
  const commands = hpglCommands(bytes);
  const known = commands.filter((c) => KNOWN.has(c.name)).length;
  if (known === 0 || known * 2 < commands.length) {
    throw new Error("it isn't an HP-GL plot file: no HP-GL command was found where one should be");
  }
  const p = new Plotter();
  for (const c of commands) p.exec(c);
  p.finish();
  return {
    entities: p.entities,
    meshes: [],
    solids: [],
    skipped: p.skipped,
    mmPerUnit: MM_PER_PLU,
    hiddenLayers: new Set<string>(),
    xrefs: [],
  };
}
