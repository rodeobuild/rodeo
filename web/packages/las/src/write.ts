// LAS 1.2, the ASPRS point cloud format, as a Model3D's point clouds are written: every point of every object's points
// (ModelObject.points) in one file, in metres with z up, as surveys keep them. Point data format 2 (x, y, z, intensity,
// return, class and an RGB colour) when a cloud has colours, else format 0 (no colour). Each position is a 32-bit whole
// number of millimetres from the file's offset (its scale 0.001), the offset the points' smallest x, y and z to the
// metre below, so a cloud far from the origin keeps its millimetres. A point's intensity and class are its cloud's
// (0, and class 1 "unclassified", where it has none); its colour 16 bits a channel (a byte times 257), white where a
// cloud has none and another has. Every point is a first return of one. A scan the import moved near the origin
// (ModelPoints.moved) goes back to where it was, so a survey keeps its coordinates. The objects' faces are left out: LAS
// holds only points.

import type { Model3D, ModelPoints } from "@rodeo.build/format";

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

/** A LAS 1.2 file of the model's point clouds. Throws when the model has no points. */
export function exportLas(model: Model3D, version: LasWriteVersion = "1.2"): Uint8Array<ArrayBuffer> {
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
