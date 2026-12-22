// LAS 1.2, the ASPRS point cloud format, as a Model3D's point clouds are written: every point of every object's points
// (ModelObject.points) in one file, in metres with z up, as surveys keep them. Point data format 2 (x, y, z, intensity,
// return, class and an RGB colour) when a cloud has colours, else format 0 (no colour). Each position is a 32-bit whole
// number of millimetres from the file's offset (its scale 0.001), the offset the points' smallest x, y and z to the
// metre below, so a cloud far from the origin keeps its millimetres. A point's intensity and class are its cloud's
// (0, and class 1 "unclassified", where it has none); its colour 16 bits a channel (a byte times 257), white where a
// cloud has none and another has. Every point is a first return of one. A scan the import moved near the origin
// (ModelPoints.moved) goes back to where it was, so a survey keeps its coordinates. The objects' faces are left out: LAS
// holds only points.

import { NO_WASM, type Model3D, type ModelPoints } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The LAS versions exportLas writes. */
export const LAS_WRITE_VERSIONS = ["1.2"] as const;
export type LasWriteVersion = (typeof LAS_WRITE_VERSIONS)[number];

const HEADER = 227;
/** a point's bytes in data formats 0 and 2 */
const FORMAT_0 = 20;
const FORMAT_2 = 26;
/** the most points a LAS 1.2 header counts (a 32-bit count) */
const MAX_POINTS = 0xffffffff;

/** The point clouds of a model, in the order its layers and objects list them. */
export function cloudsOf(model: Model3D): ModelPoints[] {
  return model.layers.flatMap((layer) => layer.objects.flatMap((obj) => (obj.points ? [obj.points] : [])));
}

/**
 * The gate: a model of this many points or more is written in las.wasm, block by block (write.rs), once the module is in
 * use. Measured in fresh Node processes (the first call, median of three, 2026-12-22): 1,000 points, TypeScript 0.80 ms
 * against the module's 1.5 (a compile on its first call); 20,000, 8.5 against 2.0; 100,000, 15.3 against 4.6. Warm, the
 * module wins at every size (lasWriteWasm.check.ts). The floor sits between the two measured fresh sizes.
 */
export const MODULE_LAS_MIN_POINTS = 10_000;
/** The points a module call writes: a block of records, so nothing whole is in the module. */
export const LAS_BLOCK_POINTS = 32_768;

/** A cloud's origin in mm, its import's move added back. */
function originOf(c: ModelPoints): [number, number, number] {
  return [c.origin[0] + (c.moved?.[0] ?? 0) * 1000, c.origin[1] + (c.moved?.[1] ?? 0) * 1000, c.origin[2]];
}

/** The file's layout: its point count and record size, its colours, its offset (metres) and the bounds of its points. */
export interface LasLayout {
  n: number;
  coloured: boolean;
  size: number;
  offset: [number, number, number];
  min: number[];
  max: number[];
}

/** The first pass over the clouds (the bounds, the count, the colours) and its refusals, the same as the whole body's. */
export function layoutOf(clouds: readonly ModelPoints[]): LasLayout {
  let n = 0;
  let coloured = false;
  // the points' box in metres, for the header and the offset
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const c of clouds) {
    if (c.rgb) coloured = true;
    const origin = originOf(c);
    for (let i = 0; i + 2 < c.xyz.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = (origin[k]! + c.xyz[i + k]!) / 1000;
        if (!Number.isFinite(v)) continue;
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
      n++;
    }
  }
  if (n === 0) throw new Error("there are no point clouds to write");
  if (n > MAX_POINTS) throw new Error(`a LAS 1.2 file holds at most ${MAX_POINTS.toLocaleString("en")} points`);
  const offset = min.map((v) => (Number.isFinite(v) ? Math.floor(v) : 0)) as [number, number, number];
  // a 32-bit count of millimetres from the offset reaches 2,147 km
  for (let k = 0; k < 3; k++) if (Number.isFinite(max[k]!) && max[k]! - offset[k]! > 2_147_483) throw new Error("the points spread too far for LAS's millimetres (over 2,147 km)");
  return { n, coloured, size: coloured ? FORMAT_2 : FORMAT_0, offset, min, max };
}

/** The header (227 bytes, LAS 1.2) of a file with `layout`, written at the start of `out`, with today's date. */
function writeHeader(out: Uint8Array, layout: LasLayout, today: Date): void {
  const { n, coloured, size, offset, min, max } = layout;
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const text = (at: number, s: string, length: number): void => {
    for (let i = 0; i < Math.min(s.length, length); i++) out[at + i] = s.charCodeAt(i) & 0x7f;
  };
  text(0, "LASF", 4);
  out[24] = 1;
  out[25] = 2;
  text(26, "OTHER", 32);
  text(58, "Rodeo", 32);
  const start = Date.UTC(today.getUTCFullYear(), 0, 1);
  dv.setUint16(90, Math.floor((today.getTime() - start) / 86_400_000) + 1, true);
  dv.setUint16(92, today.getUTCFullYear(), true);
  dv.setUint16(94, HEADER, true);
  dv.setUint32(96, HEADER, true);
  dv.setUint32(100, 0, true);
  out[104] = coloured ? 2 : 0;
  dv.setUint16(105, size, true);
  dv.setUint32(107, n, true);
  // every point a first return
  dv.setUint32(111, n, true);
  for (let k = 0; k < 3; k++) dv.setFloat64(131 + 8 * k, 0.001, true);
  for (let k = 0; k < 3; k++) dv.setFloat64(155 + 8 * k, offset[k]!, true);
  for (let k = 0; k < 3; k++) {
    dv.setFloat64(179 + 16 * k, Number.isFinite(max[k]!) ? max[k]! : 0, true);
    dv.setFloat64(187 + 16 * k, Number.isFinite(min[k]!) ? min[k]! : 0, true);
  }
}

/**
 * A LAS 1.2 file of the model's point clouds. From MODULE_LAS_MIN_POINTS points, with las.wasm in use, the records are
 * written a block at a time in the module (exportLasBlocks); else, or if the module hands a block back, by exportLasTs.
 * The same bytes either way. Throws when the model has no points.
 */
export function exportLas(model: Model3D, version: LasWriteVersion = "1.2"): Uint8Array<ArrayBuffer> {
  if (!LAS_WRITE_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write LAS ${String(version)} (it writes ${LAS_WRITE_VERSIONS.join(", ")})`);
  const clouds = cloudsOf(model);
  if (wasm.inUse()) {
    const layout = layoutOf(clouds);
    if (layout.n >= MODULE_LAS_MIN_POINTS) {
      const out = exportLasBlocks(clouds, layout, new Date());
      if (out) return out;
    }
  }
  return exportLasTs(model, version);
}

/**
 * The file written in blocks: allocated once at its final size, its header written, then each cloud's records from
 * operation 4 of las.wasm, a block of LAS_BLOCK_POINTS at a time, copied into the file at their place. Null when the module
 * hands a block back (the caller then writes the whole file in TypeScript).
 */
export function exportLasBlocks(clouds: readonly ModelPoints[], layout: LasLayout, today: Date): Uint8Array<ArrayBuffer> | null {
  const out = new Uint8Array(HEADER + layout.n * layout.size);
  writeHeader(out, layout, today);
  let at = HEADER;
  const none = new Uint8Array(0);
  const noIntensity = new Uint16Array(0);
  for (const c of clouds) {
    const points = Math.floor(c.xyz.length / 3);
    const [ox, oy, oz] = originOf(c);
    // the base each point is measured from: the origin less the file's offset, in mm
    const base = [ox - layout.offset[0] * 1000, oy - layout.offset[1] * 1000, oz - layout.offset[2] * 1000];
    for (let i0 = 0; i0 < points; i0 += LAS_BLOCK_POINTS) {
      const i1 = Math.min(points, i0 + LAS_BLOCK_POINTS);
      const params = Float64Array.of(i1 - i0, base[0]!, base[1]!, base[2]!, layout.size, layout.coloured ? 1 : 0, c.rgb ? 1 : 0, c.intensity ? 1 : 0, c.classification ? 1 : 0);
      // the records go straight into the file: `into` is the file's slice for this block, of its exact size
      const size_ = (i1 - i0) * layout.size;
      const dst = out.subarray(at, at + size_);
      const got = wasm.call(4, [
        c.xyz.subarray(3 * i0, 3 * i1),
        c.rgb ? c.rgb.subarray(3 * i0, 3 * i1) : none,
        c.intensity ? c.intensity.subarray(i0, i1) : noIntensity,
        c.classification ? c.classification.subarray(i0, i1) : none,
        params,
      ], { into: dst });
      if (got === NO_WASM) return null;
      if (got !== dst) dst.set(got as Uint8Array);
      at += size_;
    }
  }
  return out;
}

/** exportLas in TypeScript: the same bytes, the module's fallback and the reference. */
export function exportLasTs(model: Model3D, version: LasWriteVersion = "1.2"): Uint8Array<ArrayBuffer> {
  if (!LAS_WRITE_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write LAS ${String(version)} (it writes ${LAS_WRITE_VERSIONS.join(", ")})`);
  const clouds = cloudsOf(model);
  const layout = layoutOf(clouds);
  const out = new Uint8Array(HEADER + layout.n * layout.size);
  writeHeader(out, layout, new Date());
  const size = layout.size;
  const offset = layout.offset;
  const dv = new DataView(out.buffer);
  let at = HEADER;
  for (const c of clouds) {
    // millimetres from the offset: the cloud's origin from it once, then each point
    const origin = originOf(c);
    const base = [origin[0] - offset[0] * 1000, origin[1] - offset[1] * 1000, origin[2] - offset[2] * 1000];
    for (let i = 0; i + 2 < c.xyz.length; i += 3, at += size) {
      for (let k = 0; k < 3; k++) {
        const v = Math.round(base[k]! + c.xyz[i + k]!);
        dv.setInt32(at + 4 * k, Number.isFinite(v) ? v : 0, true);
      }
      dv.setUint16(at + 12, c.intensity ? c.intensity[i / 3]! : 0, true);
      // return 1 of 1
      out[at + 14] = 0b001_001;
      out[at + 15] = c.classification ? c.classification[i / 3]! & 0x1f : 1;
      if (layout.coloured) {
        dv.setUint16(at + 20, c.rgb ? c.rgb[i]! * 257 : 65535, true);
        dv.setUint16(at + 22, c.rgb ? c.rgb[i + 1]! * 257 : 65535, true);
        dv.setUint16(at + 24, c.rgb ? c.rgb[i + 2]! * 257 : 65535, true);
      }
    }
  }
  return out;
}
