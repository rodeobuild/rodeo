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
 * The gate: a model of this many points or more goes to las.wasm (operation 4) once the module is in use. Measured in fresh
 * Node processes (the first call, median of three, 2026-12-22): 1,000 points, TypeScript 0.80 ms against the module's
 * 1.5 (a compile on its first call); 20,000, 8.5 against 2.0; 100,000, 15.3 against 4.6. Warm, the module wins at every
 * size (lasWriteWasm.check.ts: 1,000 points 0.02 against 0.48 ms). The floor sits between the two measured fresh sizes.
 */
export const MODULE_LAS_MIN_POINTS = 10_000;
/**
 * The most a module write may hold: its input, and its output twice (the module's copy of the file and the copy the answer
 * is decoded into). Measured at 10 million points: the process peaks at 1.37 GB in the module against 0.53 GB in TypeScript
 * (/usr/bin/time -l, 2026-12-22), so past this the TypeScript writes (wasm32 is 4 GB).
 */
export const MODULE_LAS_SAFE_BYTES = 1_500_000_000;

/**
 * The clouds as operation 4 takes them (write.rs), or null when the module should not write them: too few points, a
 * cloud whose arrays don't match its points, or input and output together past MODULE_LAS_SAFE_BYTES.
 */
export function lasFlat(clouds: readonly ModelPoints[], coloured: boolean, origins: readonly [number, number, number][], minPoints = MODULE_LAS_MIN_POINTS): [Float64Array, Float32Array[], Uint8Array[], Uint16Array[], Uint8Array[], Float64Array] | null {
  const meta = new Float64Array(7 * clouds.length);
  const xyz: Float32Array[] = [];
  const rgb: Uint8Array[] = [];
  const intensity: Uint16Array[] = [];
  const classes: Uint8Array[] = [];
  let n = 0;
  let input = 0;
  for (const [k, c] of clouds.entries()) {
    if (!(c.xyz instanceof Float32Array)) return null;
    const points = Math.floor(c.xyz.length / 3);
    if (c.rgb && !(c.rgb instanceof Uint8Array && c.rgb.length === 3 * points)) return null;
    if (c.intensity && !(c.intensity instanceof Uint16Array && c.intensity.length === points)) return null;
    if (c.classification && !(c.classification instanceof Uint8Array && c.classification.length === points)) return null;
    n += points;
    input += 4 * c.xyz.length + (c.rgb ? c.rgb.length : 0) + (c.intensity ? 2 * points : 0) + (c.classification ? points : 0);
    const [ox, oy, oz] = origins[k]!;
    meta.set([points, ox, oy, oz, c.rgb ? 1 : 0, c.intensity ? 1 : 0, c.classification ? 1 : 0], 7 * k);
    xyz.push(c.xyz);
    rgb.push(c.rgb ?? new Uint8Array(0));
    intensity.push(c.intensity ?? new Uint16Array(0));
    classes.push(c.classification ?? new Uint8Array(0));
  }
  if (n < minPoints || n === 0) return null;
  const size = coloured ? FORMAT_2 : FORMAT_0;
  if (input + 2 * (HEADER + n * size) > MODULE_LAS_SAFE_BYTES) return null;
  const today = new Date();
  const start = Date.UTC(today.getUTCFullYear(), 0, 1);
  const header = Float64Array.of(today.getUTCFullYear(), Math.floor((today.getTime() - start) / 86_400_000) + 1);
  return [meta, xyz, rgb, intensity, classes, header];
}

/** A LAS 1.2 file of the model's point clouds, written in las.wasm (write.rs) when the module is in use and lasFlat says so, else in TypeScript (exportLasTs). The same bytes either way. Throws when the model has no points. */
export function exportLas(model: Model3D, version: LasWriteVersion = "1.2"): Uint8Array<ArrayBuffer> {
  if (!LAS_WRITE_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write LAS ${String(version)} (it writes ${LAS_WRITE_VERSIONS.join(", ")})`);
  const clouds = cloudsOf(model);
  if (wasm.inUse() && clouds.length) {
    // each cloud's origin in mm, its import's move added back (originOf in exportLasTs)
    const origins = clouds.map((c): [number, number, number] => [c.origin[0] + (c.moved?.[0] ?? 0) * 1000, c.origin[1] + (c.moved?.[1] ?? 0) * 1000, c.origin[2]]);
    const coloured = clouds.some((c) => c.rgb);
    const flat = lasFlat(clouds, coloured, origins);
    if (flat) {
      const out = wasm.call(4, flat);
      if (out !== NO_WASM) return out as Uint8Array<ArrayBuffer>;
    }
  }
  return exportLasTs(model, version);
}

/** exportLas in TypeScript (the module's fallback). */
export function exportLasTs(model: Model3D, version: LasWriteVersion = "1.2"): Uint8Array<ArrayBuffer> {
  if (!LAS_WRITE_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write LAS ${String(version)} (it writes ${LAS_WRITE_VERSIONS.join(", ")})`);
  const clouds = cloudsOf(model);
  let n = 0;
  let coloured = false;
  // the points' box in metres, for the header and the offset
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  // each cloud's origin in mm, its import's move added back
  const originOf = (c: ModelPoints): [number, number, number] => [c.origin[0] + (c.moved?.[0] ?? 0) * 1000, c.origin[1] + (c.moved?.[1] ?? 0) * 1000, c.origin[2]];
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
  const offset = min.map((v) => (Number.isFinite(v) ? Math.floor(v) : 0));
  // a 32-bit count of millimetres from the offset reaches 2,147 km
  for (let k = 0; k < 3; k++) if (Number.isFinite(max[k]!) && max[k]! - offset[k]! > 2_147_483) throw new Error("the points spread too far for LAS's millimetres (over 2,147 km)");
  const size = coloured ? FORMAT_2 : FORMAT_0;
  const out = new Uint8Array(HEADER + n * size);
  const dv = new DataView(out.buffer);
  const text = (at: number, s: string, length: number): void => {
    for (let i = 0; i < Math.min(s.length, length); i++) out[at + i] = s.charCodeAt(i) & 0x7f;
  };
  text(0, "LASF", 4);
  out[24] = 1;
  out[25] = 2;
  text(26, "OTHER", 32);
  text(58, "Rodeo", 32);
  const today = new Date();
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
  let at = HEADER;
  for (const c of clouds) {
    // millimetres from the offset: the cloud's origin from it once, then each point
    const origin = originOf(c);
    const base = [origin[0] - offset[0]! * 1000, origin[1] - offset[1]! * 1000, origin[2] - offset[2]! * 1000];
    for (let i = 0; i + 2 < c.xyz.length; i += 3, at += size) {
      for (let k = 0; k < 3; k++) {
        const v = Math.round(base[k]! + c.xyz[i + k]!);
        dv.setInt32(at + 4 * k, Number.isFinite(v) ? v : 0, true);
      }
      dv.setUint16(at + 12, c.intensity ? c.intensity[i / 3]! : 0, true);
      // return 1 of 1
      out[at + 14] = 0b001_001;
      out[at + 15] = c.classification ? c.classification[i / 3]! & 0x1f : 1;
      if (coloured) {
        dv.setUint16(at + 20, c.rgb ? c.rgb[i]! * 257 : 65535, true);
        dv.setUint16(at + 22, c.rgb ? c.rgb[i + 1]! * 257 : 65535, true);
        dv.setUint16(at + 24, c.rgb ? c.rgb[i + 2]! * 257 : 65535, true);
      }
    }
  }
  return out;
}
