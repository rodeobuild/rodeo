// DWF 6 W2D drawing streams, the reading side (no DOM). A W2D is a text header in brackets, such as
// "(W2D V06.00)(Creator '...')", followed by a binary opcode stream: one opcode byte (or a letter, for the
// ASCII forms of the older revisions), then its operands, little-endian, with coordinates relative to the
// previous point. The opcode table follows flyfish-dev/dwf-viewer's binary reader (src/format/w2dBinary.ts,
// AGPL-3.0, the same licence as Rodeo), checked against the Autodesk ePlot files it was run on; the Autodesk
// DWF Toolkit's W2D reference is the source of the opcode numbers. What is read, what is skipped and what is
// counted is in docs/formats/dwf.md.
//
// readW2d returns the drawing's entities already mapped by `m` (the W2D's own units to millimetres on the
// sheet), so the caller only centres the sheet. A stream that cannot be read to its end stops at the first
// opcode it does not know (its operands can't be sized), and the stop is reported, never a crash.

import type { Pt } from "@rodeo.build/vwx/types";
import { aciColor, type DxfEntity, type DxfShape, type DxfStyle } from "@rodeo.build/dxf/read";
import { applyAffine, count, type Affine, type Skipped } from "./dwfXps.ts";

export interface W2dReadResult {
  readonly entities: DxfEntity[];
  readonly skipped: Skipped;
  /** the W2D revision from the header, such as "06.00"; empty when the header gives none */
  readonly revision: string;
  /** the opcodes read (each a step of the walk) */
  readonly opcodes: number;
  /** the opcodes read, counted by their key: the letter of an ASCII one, the hex byte of a binary one, "(" or "{" for the extended forms */
  readonly byOpcode: Readonly<Record<string, number>>;
  /** the byte offset the walk stopped at, and the reason when it did not reach the end */
  readonly stoppedAt: number;
  readonly stopReason?: string;
  /** the layer names the stream declares with (Layer n name), in index order */
  readonly layerNames: readonly string[];
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface State {
  /** 0xRRGGBB of the current colour */
  color: number;
  /** the index colour the colour came from, when it came from one (for DxfStyle.index) */
  index: number | undefined;
  fillOn: boolean;
  visible: boolean;
  fontHeight: number;
  fontRotation: number;
  layer: number;
  /** the line weight in W2D units (0 is one pixel, which is no millimetre weight) */
  weight: number;
}

const FONT_NAME_BIT = 0x0001;
const FONT_CHARSET_BIT = 0x0002;
const FONT_PITCH_BIT = 0x0004;
const FONT_FAMILY_BIT = 0x0008;
const FONT_STYLE_BIT = 0x0010;
const FONT_HEIGHT_BIT = 0x0020;
const FONT_ROTATION_BIT = 0x0040;
const FONT_WIDTH_SCALE_BIT = 0x0080;
const FONT_SPACING_BIT = 0x0100;
const FONT_OBLIQUE_BIT = 0x0200;
const FONT_FLAGS_BIT = 0x0400;

/** The extended ASCII tokens that draw something, which the reader counts when it does not read them. */
const DRAWING_TOKENS = new Set(["(Polyline", "(Polygon", "(Bezier", "(Contour", "(Gouraud_Polyline", "(Gouraud_Polytriangle", "(Polytriangle", "(Image", "(Marker", "(Polymarker", "(Macro", "(Glyph"]);

/** The angle units of a W2D: a full turn is 0x10000. */
const TURN = 0x10000;

/** The largest layer index: the layer opcode's count is 1 to 255, or 0 and a 16-bit count after it (256 to 65791). */
const MAX_LAYER = 256 + 0xffff;

export function readW2d(bytes: Uint8Array, m: Affine): W2dReadResult {
  return new W2dReader(bytes, m).run();
}

class W2dReader {
  private readonly view: DataView;
  private pos = 0;
  private current: Point = { x: 0, y: 0 };
  private readonly entities: DxfEntity[] = [];
  private readonly skipped: Skipped = {};
  private readonly layerNames: string[] = [];
  private opcodes = 0;
  private readonly byOpcode: Record<string, number> = {};
  private revision = "";
  private stopReason: string | undefined;
  private readonly state: State = { color: 0, index: undefined, fillOn: false, visible: true, fontHeight: 120, fontRotation: 0, layer: 0, weight: 0 };

  constructor(private readonly bytes: Uint8Array, private readonly m: Affine) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  run(): W2dReadResult {
    while (this.pos < this.bytes.length) {
      this.eatWhitespace();
      if (this.pos >= this.bytes.length) break;
      const offset = this.pos;
      const opcode = this.u8();
      this.opcodes++;
      const key = opcode === 0x28 ? "(" : opcode === 0x7b ? "{" : opcode >= 0x41 && opcode <= 0x7a && /[A-Za-z]/.test(String.fromCharCode(opcode)) ? String.fromCharCode(opcode) : `0x${opcode.toString(16).padStart(2, "0")}`;
      this.byOpcode[key] = (this.byOpcode[key] ?? 0) + 1;
      try {
        if (opcode === 0x28) { // '(' starts an extended ASCII opcode, read whole
          this.pos = offset;
          this.extendedAscii();
          continue;
        }
        if (opcode === 0x7b) { // '{' starts an extended binary object, skipped by its size
          if (!this.extendedBinary(offset)) break;
          continue;
        }
        if (this.singleByte(opcode)) continue;
        this.stopReason = `unknown W2D opcode 0x${opcode.toString(16).padStart(2, "0")} at byte ${offset}`;
        count(this.skipped, "W2D unknown opcode (walk stopped)");
        break;
      } catch (err) {
        this.stopReason = `W2D opcode 0x${opcode.toString(16)} at byte ${offset}: ${String(err instanceof Error ? err.message : err)}`;
        count(this.skipped, "W2D operand past the end (walk stopped)");
        break;
      }
    }
    return {
      entities: this.entities,
      skipped: this.skipped,
      revision: this.revision,
      opcodes: this.opcodes,
      byOpcode: this.byOpcode,
      stoppedAt: this.pos,
      stopReason: this.stopReason,
      layerNames: this.layerNames,
    };
  }

  /** The one-byte opcodes, and the letters of the ASCII ones (a W2D stream carries both). Returns false for an unknown one. */
  private singleByte(opcode: number): boolean {
    switch (opcode) {
      case 0x00:
        return true;
      case 0x02: // poly-Bezier, 16-bit relative
        this.bezier(this.count(), () => this.point16());
        return true;
      case 0x03: { // set colour RGBA: its colour is kept, its alpha is not
        const r = this.u8(), g = this.u8(), b = this.u8();
        this.u8();
        this.setColor((r << 16) | (g << 8) | b, undefined);
        return true;
      }
      case 0x06: // set font
        this.binaryFont();
        return true;
      case 0x07: // Gouraud polytriangle, 16-bit vertices and RGBA colours
        this.gouraudPolytriangles(16);
        return true;
      case 0x0b: // contour set, 16-bit points
        this.contourSet(16);
        return true;
      case 0x0c: // draw a line, 16-bit relative
        this.polyline([this.point16(), this.point16()]);
        return true;
      case 0x0e: // object node: no operand
        return true;
      case 0x10: // polyline or polygon, 16-bit point set
        this.pointSetPrimitive(this.pointSet(16));
        return true;
      case 0x11: // Gouraud polyline, 16-bit vertices and RGBA colours
        this.gouraudPolyline(16);
        return true;
      case 0x12: { // full circle, 16-bit centre and radius
        const centre = this.point16();
        const radius = this.u16();
        this.circle(centre, radius, 0, 0);
        return true;
      }
      case 0x14: // polytriangle, 16-bit point set
        this.polytriangles(this.pointSet(16));
        return true;
      case 0x17: // line weight, in logical units (0 is one pixel)
        this.state.weight = Math.abs(this.i32());
        return true;
      case 0x18: { // complex text
        const p = this.point32();
        const text = cleanText(this.whipString());
        this.text(p, text);
        this.skipComplexTextOptions();
        return true;
      }
      case 0x8d: // symbol placements (macro draw), 16-bit point set: counted, not drawn
        this.macroDraw(this.pointSet(16));
        return true;
      case 0x92: { // partial circle, 32-bit centre and radius, 16-bit start and end angles
        const centre = this.point32();
        const radius = this.u32();
        const start = this.u16();
        const end = this.u16();
        this.circle(centre, radius, start, end);
        return true;
      }
      case 0xac: // layer by index
        this.state.layer = this.readCount();
        return true;
      case 0xcc: // line pattern by index: read, not drawn
        this.readCount();
        count(this.skipped, "W2D line pattern (not applied)");
        return true;
      case 0xe4: // block reference: its index read, not drawn
        this.readCount();
        count(this.skipped, "W2D block reference (not drawn)");
        return true;
    }
    switch (String.fromCharCode(opcode)) {
      case "B": { // poly-Bezier, ASCII operands: a count, the start point, then three points a curve
        const n = this.readAsciiInteger();
        const start = this.readAsciiPoint();
        const rest: Point[] = [];
        for (let i = 0; i < n * 3; i++) rest.push(this.readAsciiPoint());
        this.bezierFrom(start, rest);
        return true;
      }
      case "C":
        this.indexColour(this.readAsciiInteger());
        return true;
      case "c":
        this.indexColour(this.u8());
        return true;
      case "E": { // ellipse, ASCII centre and axes
        const centre = this.readAsciiPoint();
        const axes = this.readAsciiPoint();
        this.ellipse(centre, axes.x, axes.y, 0, 0, 0);
        return true;
      }
      case "e": { // ellipse, 32-bit centre and axes, 16-bit start, end and tilt
        const centre = this.point32();
        const major = this.u32();
        const minor = this.u32();
        const start = this.u16();
        const end = this.u16();
        const tilt = this.u16();
        this.ellipse(centre, major, minor, start, end, tilt);
        return true;
      }
      case "F":
        this.state.fillOn = true;
        return true;
      case "f":
        this.state.fillOn = false;
        return true;
      case "G": // symbol index (ASCII): read, not drawn
        this.readAsciiInteger();
        return true;
      case "M": // symbol placements, ASCII point set
        this.macroDraw(this.pointSetAscii());
        return true;
      case "S": // marker size (ASCII): read
        this.readAsciiInteger();
        return true;
      case "b": // poly-Bezier, 32-bit relative
        this.bezier(this.count(), () => this.point32());
        return true;
      case "k": // contour set, 32-bit points
        this.contourSet(32);
        return true;
      case "m": // symbol placements, 32-bit point set
        this.macroDraw(this.pointSet(32));
        return true;
      case "q": // Gouraud polyline, 32-bit vertices and RGBA colours
        this.gouraudPolyline(32);
        return true;
      case "s": // marker size (int32): read
        this.i32();
        return true;
      case "g": // Gouraud polytriangle, 32-bit vertices and RGBA colours
        this.gouraudPolytriangles(32);
        return true;
      case "L": // a line, ASCII points
        this.polyline([this.readAsciiPoint(), this.readAsciiPoint()]);
        return true;
      case "l": // a line, 32-bit relative
        this.polyline([this.point32(), this.point32()]);
        return true;
      case "N": // object node, 32-bit: no drawing
        this.i32();
        return true;
      case "n": // object node, 16-bit: no drawing
        this.u16();
        return true;
      case "O": // origin: an absolute point
        this.current = { x: this.i32(), y: this.i32() };
        return true;
      case "P": // point set, ASCII: a polyline or polygon
        this.pointSetPrimitive(this.pointSetAscii());
        return true;
      case "p": // point set, 32-bit relative
        this.pointSetPrimitive(this.pointSet(32));
        return true;
      case "R": { // circle, ASCII centre and radius
        const centre = this.readAsciiPoint();
        const radius = this.readAsciiInteger();
        this.circle(centre, radius, 0, 0);
        return true;
      }
      case "r": { // circle, 32-bit centre and radius
        const centre = this.point32();
        const radius = this.u32();
        this.circle(centre, radius, 0, 0);
        return true;
      }
      case "T": // polytriangles, ASCII points
        this.polytriangles(this.pointSetAscii());
        return true;
      case "t": // polytriangles, 32-bit points
        this.polytriangles(this.pointSet(32));
        return true;
      case "V":
        this.state.visible = true;
        return true;
      case "v":
        this.state.visible = false;
        return true;
      case "x": { // text, 32-bit point
        const p = this.point32();
        this.text(p, cleanText(this.whipString()));
        return true;
      }
    }
    return false;
  }

  /** The extended ASCII forms: "(W2D V06.00)", "(Color ...)", "(Layer n name)", "(Font ...)" and "(EndOfDWF)"; other ones are counted. */
  private extendedAscii(): void {
    const { token, expr } = this.balanced(this.pos);
    switch (token) {
      case "(W2D": {
        const v = /V(\d+)\.(\d+)/i.exec(expr);
        if (v) this.revision = `${v[1]!.padStart(2, "0")}.${v[2]!.padStart(2, "0")}`;
        break;
      }
      case "(Color": {
        const n = numbers(expr);
        if (n.length >= 3) this.setColor(((n[0]! & 255) << 16) | ((n[1]! & 255) << 8) | (n[2]! & 255), undefined);
        break;
      }
      case "(Layer": {
        const m = /^\(Layer\s+(\d+)\s+([^)]*)\)$/s.exec(expr.trim());
        // a layer is named by index only through the layer opcode, whose count reaches MAX_LAYER: a larger index names nothing
        const index = m ? Number(m[1]) : 0;
        if (m && index <= MAX_LAYER) this.layerNames[index] = m[2]!.trim().replace(/^['"]|['"]$/g, "");
        break;
      }
      case "(Font": {
        const height = /\(Height\s+(-?\d+)/i.exec(expr)?.[1];
        const rotation = /\(Rotation\s+(-?\d+)/i.exec(expr)?.[1];
        if (height) this.state.fontHeight = Math.max(1, Math.abs(Number(height)));
        if (rotation) this.state.fontRotation = Number(rotation) || 0;
        break;
      }
      case "(Macro":
      case "(Glyph":
        count(this.skipped, "W2D symbol definition (not drawn)");
        break;
      case "(LineWeight": {
        const n = numbers(expr);
        if (n.length >= 1) this.state.weight = Math.abs(n[0]!);
        break;
      }
      case "(Circle": {
        const n = numbers(expr);
        if (n.length >= 5) this.circle({ x: n[0]!, y: n[1]! }, n[2]!, n[3]!, n[4]!);
        else count(this.skipped, "W2D (Circle) operands not read");
        break;
      }
      case "(Ellipse": {
        const n = numbers(expr);
        if (n.length >= 7) this.ellipse({ x: n[0]!, y: n[1]! }, n[2]!, n[3]!, n[4]!, n[5]!, n[6]!);
        else count(this.skipped, "W2D (Ellipse) operands not read");
        break;
      }
      case "(Text": {
        const m = /^\(Text\s+(-?\d+)\s*,\s*(-?\d+)\s+(['"])(.*?)\3/s.exec(expr);
        if (m) this.text({ x: Number(m[1]), y: Number(m[2]) }, cleanText(m[4]!));
        else count(this.skipped, "W2D (Text) operands not read");
        break;
      }
      case "(Viewport":
        count(this.skipped, "W2D viewport clip (not applied)");
        break;
      case "(LineStyle":
        count(this.skipped, "W2D line style (not applied)");
        break;
      case "(EndOfDWF":
        this.pos = this.bytes.length;
        break;
      default:
        // headers, sources, views, plot info and the like carry no geometry; the drawing tokens not read are counted
        if (DRAWING_TOKENS.has(token)) count(this.skipped, `W2D ${token.slice(1)} (not read)`);
        break;
    }
  }

  /** A '{' object: its size counts the 2-byte opcode, its payload and the closing brace, so it ends size - 2 bytes after the opcode. */
  private extendedBinary(start: number): boolean {
    if (this.remaining() < 6) return false;
    const size = this.u32();
    const opcode = this.u16();
    const end = this.pos + size - 2;
    if (opcode === 0x0011 || opcode === 0x0010 || opcode === 0x0123) {
      // a zlib-compressed W2D block: not inflated here, its geometry is missing
      count(this.skipped, "W2D compressed block (not inflated)");
      this.pos = size >= 2 && end <= this.bytes.length ? end : this.bytes.length;
      return true;
    }
    if (size >= 2 && end <= this.bytes.length) {
      count(this.skipped, `W2D extended binary object 0x${opcode.toString(16)} (skipped)`);
      this.pos = end;
      return true;
    }
    this.stopReason = `W2D extended binary object 0x${opcode.toString(16)} at byte ${start} has no usable size`;
    return false;
  }

  private binaryFont(): void {
    const fields = this.u16();
    if (fields & FONT_NAME_BIT) this.whipString();
    if (fields & FONT_CHARSET_BIT) this.u8();
    if (fields & FONT_PITCH_BIT) this.u8();
    if (fields & FONT_FAMILY_BIT) this.u8();
    if (fields & FONT_STYLE_BIT) this.u8();
    if (fields & FONT_HEIGHT_BIT) this.state.fontHeight = Math.max(1, Math.abs(this.i32()));
    if (fields & FONT_ROTATION_BIT) this.state.fontRotation = this.u16();
    if (fields & FONT_WIDTH_SCALE_BIT) this.u16();
    if (fields & FONT_SPACING_BIT) this.u16();
    if (fields & FONT_OBLIQUE_BIT) this.u16();
    if (fields & FONT_FLAGS_BIT) this.i32();
  }

  private skipComplexTextOptions(): void {
    this.skipScoringOption();
    this.skipScoringOption();
    for (let i = 0; i < 4; i++) {
      this.i32();
      this.i32();
    }
    if (this.revision >= "06.00" && this.pos < this.bytes.length) {
      const count2 = Math.max(0, this.readCount() - 1);
      for (let i = 0; i < count2; i++) this.readCount();
    }
  }

  private skipScoringOption(): void {
    const n = Math.max(0, this.readCount() - 1);
    for (let i = 0; i < n; i++) this.readCount();
  }

  private setColor(color: number, index: number | undefined): void {
    this.state.color = color;
    this.state.index = index;
  }

  /** An indexed colour names an entry of the stream's colour map, which is not read: the index is used as an AutoCAD colour instead, and counted. */
  private indexColour(index: number): void {
    count(this.skipped, "W2D indexed colour (colour map not read; AutoCAD index used)");
    this.setColor(aciColor(index), index);
  }

  private style(): DxfStyle {
    // the weight is in logical units, mapped to millimetres by the same map as the geometry; zero is one pixel, which has none
    const scale = Math.sqrt(Math.abs(this.m[0] * this.m[3] - this.m[1] * this.m[2]));
    const weight = this.state.weight > 0 ? this.state.weight * scale : null;
    return { color: this.state.color, ...(this.state.index !== undefined ? { index: this.state.index } : {}), weight, lineType: null };
  }

  private layerName(): string {
    return this.layerNames[this.state.layer] ?? "0";
  }

  private mapped(points: readonly Point[]): Pt[] {
    return points.map((p) => applyAffine(this.m, p));
  }

  private polyline(points: readonly Point[]): void {
    if (!this.state.visible || points.length < 2) return;
    this.entities.push({ type: "LWPOLYLINE", layer: this.layerName(), style: this.style(), shape: { kind: "polyline", points: this.mapped(points), closed: false } });
  }

  /** A point set: a filled polygon when a fill is on, else a polyline. */
  private pointSetPrimitive(points: readonly Point[]): void {
    if (this.state.fillOn) this.polygon(points);
    else this.polyline(points);
  }

  private polygon(points: readonly Point[]): void {
    if (!this.state.visible || points.length < 3) return;
    this.fill([points]);
  }

  private fill(rings: readonly (readonly Point[])[]): void {
    this.entities.push({ type: "HATCH", layer: this.layerName(), style: this.style(), shape: { kind: "fill", rings: rings.map((r) => this.mapped(r)) } });
  }

  /** The triangles of a polytriangle, each a filled triangle. */
  private polytriangles(points: readonly Point[]): void {
    if (!this.state.visible || points.length < 3) return;
    for (let i = 0; i + 2 < points.length; i++) this.fill([[points[i]!, points[i + 1]!, points[i + 2]!]]);
  }

  /** A count operand (the single-byte count, which 0 extends to a 16-bit one). */
  private count(): number {
    return this.readCount();
  }

  /**
   * A poly-Bezier: `n` curves after a start point, each three points (two controls and an end). `next` reads one point
   * with the file's own coding (relative 16- or 32-bit).
   */
  private bezier(n: number, next: () => Point): void {
    const start = next();
    const rest: Point[] = [];
    for (let i = 0; i < n * 3; i++) rest.push(next());
    this.bezierFrom(start, rest);
  }

  /** The curves of a poly-Bezier as polylines, each curve sampled at twelve steps (a fill of a curve is not drawn). */
  private bezierFrom(start: Point, rest: readonly Point[]): void {
    if (!this.state.visible || rest.length < 3) return;
    const pts: Point[] = [start];
    let p0 = start;
    for (let i = 0; i + 2 < rest.length; i += 3) {
      const c1 = rest[i]!, c2 = rest[i + 1]!, e = rest[i + 2]!;
      for (let k = 1; k <= 12; k++) {
        const t = k / 12, mt = 1 - t;
        pts.push({
          x: mt ** 3 * p0.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t ** 3 * e.x,
          y: mt ** 3 * p0.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t ** 3 * e.y,
        });
      }
      p0 = e;
    }
    this.polyline(pts);
  }

  /**
   * Each triangle in the mean of its corners' colours: the per-vertex colours are not interpolated (a gap against the
   * viewer's WebGL). The corners' colours are the shape's own, so the current colour is the same after it as before.
   */
  private gouraudPolytriangles(bits: 16 | 32): void {
    const n = this.readCount();
    const per = bits === 16 ? 8 : 12;
    if (n < 3 || n > Math.floor(this.remaining() / per)) throw new Error("truncated Gouraud polytriangle");
    const pts: Point[] = [];
    const colours: number[] = [];
    for (let i = 0; i < n; i++) {
      pts.push(bits === 16 ? this.point16() : this.point32());
      colours.push(this.rgbaColour());
    }
    if (!this.state.visible) return;
    count(this.skipped, "W2D Gouraud shading (corners' mean colour used)", n - 2);
    const { color, index } = this.state;
    for (let i = 0; i + 2 < n; i++) {
      this.setColor(meanColour(colours[i]!, colours[i + 1]!, colours[i + 2]!), undefined);
      this.fill([[pts[i]!, pts[i + 1]!, pts[i + 2]!]]);
    }
    this.setColor(color, index);
  }

  /** Each segment in the mean of its ends' colours (a stepped colour ramp); the current colour is the same after it. */
  private gouraudPolyline(bits: 16 | 32): void {
    const n = this.readCount();
    if (n > Math.floor(this.remaining() / (bits === 16 ? 8 : 12))) throw new Error("truncated Gouraud polyline");
    const pts: Point[] = [];
    const colours: number[] = [];
    for (let i = 0; i < n; i++) {
      pts.push(bits === 16 ? this.point16() : this.point32());
      colours.push(this.rgbaColour());
    }
    if (!this.state.visible) return;
    count(this.skipped, "W2D Gouraud shading (corners' mean colour used)", Math.max(0, n - 1));
    const { color, index } = this.state;
    for (let i = 0; i + 1 < n; i++) {
      this.setColor(meanColour(colours[i]!, colours[i + 1]!), undefined);
      this.polyline([pts[i]!, pts[i + 1]!]);
    }
    this.setColor(color, index);
  }

  private rgbaColour(): number {
    const r = this.u8(), g = this.u8(), b = this.u8();
    this.u8();
    return (r << 16) | (g << 8) | b;
  }

  /** A contour set: one filled region whose inner contours are holes (drawn even-odd). */
  private contourSet(bits: 16 | 32): void {
    const contours = this.readCount();
    const lengths: number[] = [];
    let total = 0;
    for (let i = 0; i < contours; i++) {
      const n = this.readCount();
      lengths.push(n);
      total += n;
    }
    if (total > Math.floor(this.remaining() / (bits === 16 ? 4 : 8))) throw new Error("truncated contour set");
    const rings: Point[][] = [];
    for (const n of lengths) {
      const ring: Point[] = [];
      for (let i = 0; i < n; i++) ring.push(bits === 16 ? this.point16() : this.point32());
      if (ring.length >= 3) rings.push(ring);
    }
    if (!this.state.visible || rings.length === 0) return;
    this.fill(rings);
  }

  private circle(centre: Point, radius: number, start: number, end: number): void {
    this.ellipse(centre, radius, radius, start, end, 0);
  }

  /**
   * A circle or ellipse: a full one (no start and end) is an arc of 360 degrees, a partial one an arc from its start to its end.
   * A tilted or elliptical one is sampled to a polyline (the arc shape cannot take a tilt).
   */
  private ellipse(centre: Point, major: number, minor: number, start: number, end: number, tilt: number): void {
    // the ASCII forms give degrees-free numbers in the same units as the binary ones, so their angles are W2D angles too
    if (!this.state.visible) return;
    const filled = this.state.fillOn;
    const type = major === minor && tilt === 0 ? "CIRCLE" : "ELLIPSE";
    if (type === "CIRCLE") {
      const sweep = start === 0 && end === 0 ? 360 : ((end - start + TURN) % TURN) * (360 / TURN);
      const startDeg = (start * 360) / TURN;
      if (filled) {
        this.fill([sampleEllipse(centre, major, minor, start, end, 0)]);
        return;
      }
      const c = applyAffine(this.m, centre);
      const scale = Math.sqrt(Math.abs(this.m[0] * this.m[3] - this.m[1] * this.m[2]));
      const shape: DxfShape = { kind: "arc", center: c, radius: major * scale, startAngle: startDeg, sweepAngle: sweep };
      this.entities.push({ type: "CIRCLE", layer: this.layerName(), style: this.style(), shape });
      return;
    }
    const pts = sampleEllipse(centre, major, minor, start, end, tilt);
    if (filled) this.fill([pts]);
    else this.polyline(pts);
  }

  private text(p: Point, text: string): void {
    if (!this.state.visible || !text.trim()) return;
    const scale = Math.sqrt(Math.abs(this.m[0] * this.m[3] - this.m[1] * this.m[2]));
    const at = applyAffine(this.m, p);
    const turn = (this.state.fontRotation * 360) / TURN;
    this.entities.push({
      type: "TEXT",
      layer: this.layerName(),
      style: this.style(),
      shape: {
        kind: "text",
        at,
        text,
        // the DXF cap height is about 0.72 of the em the font height gives
        height: Math.max(1, this.state.fontHeight) * scale * 0.72,
        rotation: turn,
        hAlign: 1,
        vAlign: 2,
      },
    });
  }

  private macroDraw(points: readonly Point[]): void {
    if (!this.state.visible || points.length === 0) return;
    count(this.skipped, "W2D symbol placement (not drawn)", points.length);
  }

  private pointSet(bits: 16 | 32): Point[] {
    const n = this.readCount();
    const out: Point[] = [];
    for (let i = 0; i < n; i++) out.push(bits === 16 ? this.point16() : this.point32());
    return out;
  }

  private pointSetAscii(): Point[] {
    const n = this.readAsciiInteger();
    const out: Point[] = [];
    for (let i = 0; i < n; i++) out.push(this.readAsciiPoint());
    return out;
  }

  private point32(): Point {
    const dx = this.i32(), dy = this.i32();
    this.current = { x: this.current.x + dx, y: this.current.y + dy };
    return { ...this.current };
  }

  private point16(): Point {
    const dx = this.i16(), dy = this.i16();
    this.current = { x: this.current.x + dx, y: this.current.y + dy };
    return { ...this.current };
  }

  private readAsciiPoint(): Point {
    const x = this.readAsciiInteger();
    if (this.peek() === 0x2c) this.pos++;
    const y = this.readAsciiInteger();
    return { x, y };
  }

  /**
   * An ASCII integer. Where none is left, or none starts here, the stream is cut short or wrong: that is an error, not a 0
   * (a count of ASCII points would otherwise go on past the data, consuming nothing, for as long as the count is).
   */
  private readAsciiInteger(): number {
    this.eatWhitespace();
    if (this.pos >= this.bytes.length) throw new Error("unexpected end of stream");
    const start = this.pos;
    if (this.peek() === 0x2b || this.peek() === 0x2d) this.pos++;
    while (this.pos < this.bytes.length && isDigit(this.bytes[this.pos]!)) this.pos++;
    if (this.pos === start) throw new Error(`expected a number at byte ${start}`);
    const n = Number.parseInt(ascii(this.bytes.subarray(start, this.pos)), 10);
    return Number.isFinite(n) ? n : 0;
  }

  /** A WHIP string: binary UTF-16 in braces, or quoted ASCII with backslash escapes, or a bare word. */
  private whipString(): string {
    this.eatWhitespace();
    const lead = this.peek();
    if (lead === 0x7b) {
      this.pos++;
      const length = this.i32();
      const byteLength = Math.max(0, length * 2);
      if (this.pos + byteLength > this.bytes.length) throw new Error("truncated binary text");
      const s = new TextDecoder("utf-16le").decode(this.bytes.subarray(this.pos, this.pos + byteLength));
      this.pos += byteLength;
      if (this.peek() === 0x7d) this.pos++;
      return s;
    }
    if (lead === 0x22 || lead === 0x27) {
      const quote = this.u8();
      const out: number[] = [];
      let escaped = false;
      while (this.pos < this.bytes.length) {
        const c = this.u8();
        if (escaped) {
          out.push(c);
          escaped = false;
        } else if (c === 0x5c) {
          out.push(c);
          escaped = true;
        } else if (c === quote) {
          break;
        } else {
          out.push(c);
        }
      }
      return ascii(new Uint8Array(out));
    }
    const start = this.pos;
    while (this.pos < this.bytes.length) {
      const c = this.bytes[this.pos]!;
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x29) break;
      this.pos++;
    }
    return ascii(this.bytes.subarray(start, this.pos));
  }

  /** The bracketed text from `start` to its matching close bracket, quotes respected; its first word is the token. */
  private balanced(start: number): { token: string; expr: string } {
    this.pos = start;
    let depth = 0;
    let quote = 0;
    let escaped = false;
    while (this.pos < this.bytes.length) {
      const c = this.u8();
      if (quote) {
        if (escaped) escaped = false;
        else if (c === 0x5c) escaped = true;
        else if (c === quote) quote = 0;
      } else if (c === 0x22 || c === 0x27) {
        quote = c;
      } else if (c === 0x28) {
        depth++;
      } else if (c === 0x29) {
        depth--;
        if (depth <= 0) break;
      }
    }
    const raw = ascii(this.bytes.subarray(start, this.pos));
    const token = /^\([^\s()]+/.exec(raw)?.[0] ?? "(";
    return { token, expr: raw };
  }

  /** A count byte: 1 to 255, or 0 for a 16-bit count that follows. */
  private readCount(): number {
    const c = this.u8();
    return c !== 0 ? c : 256 + this.u16();
  }

  private eatWhitespace(): void {
    while (this.pos < this.bytes.length) {
      const b = this.bytes[this.pos]!;
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) this.pos++;
      else break;
    }
  }

  private remaining(): number {
    return this.bytes.length - this.pos;
  }

  private peek(): number | undefined {
    return this.pos < this.bytes.length ? this.bytes[this.pos] : undefined;
  }

  private u8(): number {
    if (this.remaining() < 1) throw new Error("unexpected end of stream");
    return this.view.getUint8(this.pos++);
  }

  private i16(): number {
    if (this.remaining() < 2) throw new Error("unexpected end of stream");
    const n = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return n;
  }

  private u16(): number {
    if (this.remaining() < 2) throw new Error("unexpected end of stream");
    const n = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return n;
  }

  private i32(): number {
    if (this.remaining() < 4) throw new Error("unexpected end of stream");
    const n = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return n;
  }

  private u32(): number {
    if (this.remaining() < 4) throw new Error("unexpected end of stream");
    const n = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return n;
  }
}

/** An ellipse (or arc of one) sampled as points, with its angles in W2D units (a full turn is 0x10000) and its tilt the same. */
function sampleEllipse(centre: Point, major: number, minor: number, start: number, end: number, tilt: number): Point[] {
  let s = start;
  let e = end;
  if (s === 0 && e === 0) e = TURN;
  else if (e <= s) e += TURN;
  const sweep = e - s;
  const segs = Math.max(16, Math.min(144, Math.ceil((Math.abs(sweep) / TURN) * 96)));
  const tiltRad = (tilt * Math.PI * 2) / TURN;
  const ct = Math.cos(tiltRad), st = Math.sin(tiltRad);
  const pts: Point[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = ((s + (sweep * i) / segs) * Math.PI * 2) / TURN;
    const x = Math.cos(a) * major;
    const y = Math.sin(a) * minor;
    pts.push({ x: centre.x + x * ct - y * st, y: centre.y + x * st + y * ct });
  }
  return pts;
}

/** Strips the W2D text's inline formatting (stacked fractions, paragraph breaks, overlines) to plain text. */
function cleanText(text: string): string {
  return text
    .replace(/\\P/gi, "\n")
    .replace(/\\[LlOo]/g, "")
    .replace(/\\H[-+]?\d*\.?\d+x;/gi, "")
    .replace(/\\S([^;]+);/gi, "$1")
    .replace(/\\[A-Za-z][^;]*;/g, "")
    .replace(/\\~/g, " ")
    .replace(/\\\\/g, "\\")
    .trim();
}

function isDigit(b: number): boolean {
  return b >= 0x30 && b <= 0x39;
}

function ascii(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => String.fromCharCode(b)).join("");
}

function numbers(s: string): number[] {
  return (s.match(/[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
}

/** The mean of some 0xRRGGBB colours, channel by channel, rounded. */
function meanColour(...colours: number[]): number {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const c of colours) {
    r += (c >> 16) & 0xff;
    g += (c >> 8) & 0xff;
    b += c & 0xff;
  }
  const n = colours.length;
  return (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n);
}
