// The point-cloud object: a scan's points as one object of the drawing. It is a plug-in object named "Rodeo Point
// Cloud" (type 86), placed by its matrix as any plug-in object is, whose points are packed in one aux record of its
// own (type 76, tagged "RDPC", stored backwards as Vectorworks stores its tags): each point's x, y and z as 32-bit
// floats in the object's own frame, in millimetres from its origin, then its colour, intensity and classification
// where the scan has them. An object a point (a 3D locus) costs hundreds of bytes of JavaScript heap; a packed point
// costs 18 bytes, outside the heap. Moving or turning the object rewrites only its matrix, never the points, and
// records are never changed in place, so undo, copies and saves share the one buffer.
//
// The record's layout (offsets from the record's start; its first 0x50 bytes are the aux header):
//   +0x50  4 bytes  the tag "CPDR"
//   +0x54  u32      layout version (1)
//   +0x58  u32      flags: 1 colour, 2 intensity, 4 classification
//   +0x5c  u32      0
//   +0x60  f64      the point count
//   +0x68  6 × f64  the points' box in the object's frame, x0 y0 z0 x1 y1 z1 (mm)
//   +0x98  2 × i32  how far the import moved the scan to lie about the origin (nearOrigin), whole metres of x and y;
//                   0, 0 when it wasn't moved. A LAS export adds it back, so a survey keeps its coordinates
//   +0xa0  count × 3 f32   x, y, z (mm, from the object's origin)
//   then   count × 3 u8    colour, when flag 1
//   then   0 or 1 byte to an even offset, count × u16 intensity, when flag 2
//   then   count × u8      classification, when flag 4
// docs/RODEO-FORMAT.md, "Point clouds", is the specification.

import { f64, i32, setF64, setI32, setU32, u32 } from "./bytes.ts";
import type { PluginFieldSpec } from "./types.ts";

/** The plug-in object's name (its parameter record's format). */
export const CLOUD_PLUGIN = "Rodeo Point Cloud";
/** The aux record's type. */
export const CLOUD_AUX = 76;
/** Its tag, as stored at +0x50 (it reads "RDPC" backwards). */
export const CLOUD_TAG = "CPDR";
/** The layout's version. */
export const CLOUD_LAYOUT = 1;
const FLAG_RGB = 1;
const FLAG_INTENSITY = 2;
const FLAG_CLASS = 4;
/** Where the positions start, from the record's start: a multiple of 16, so a record of its own buffer views them as floats. */
export const CLOUD_POINTS_AT = 0xa0;
const COUNT_AT = 0x60;
const BOX_AT = 0x68;
const MOVED_AT = 0x98;

/** The points of a point-cloud object, as its record holds them. */
export interface PackedCloud {
  readonly count: number;
  /** x, y, z per point, mm, in the object's frame */
  readonly xyz: Float32Array;
  /** 0..255, three per point */
  readonly rgb?: Uint8Array;
  readonly intensity?: Uint16Array;
  readonly classification?: Uint8Array;
  /** the points' box in the object's frame: x0, y0, z0, x1, y1, z1 (mm); all 0 with no points */
  readonly box: readonly [number, number, number, number, number, number];
  /** the whole metres of x and y the import moved the scan by to bring it near the origin, when it did */
  readonly moved?: readonly [number, number];
}

/**
 * The settings a point-cloud object shows in Object Info, its plug-in parameters (record field types: 3 a real number,
 * 4 text, 8 a pop-up): how many points it has (a real, as a Vectorworks integer field holds 16 bits), how it is coloured,
 * its points' size in pixels and the file it came from.
 */
export const CLOUD_FIELDS: readonly PluginFieldSpec[] = [
  { name: "Points", type: 3, value: 0 },
  { name: "Colour", type: 8, value: "Scan" },
  { name: "Point Size", type: 3, value: 2 },
  { name: "Source", type: 4, value: "" },
];

/** The ways a cloud can be coloured (its Colour parameter). */
export const CLOUD_COLOURS = ["Scan", "Intensity", "Height", "Class"] as const;
export type CloudColour = (typeof CLOUD_COLOURS)[number];

/** Bytes after the header for `count` points with the given channels. */
function layoutOf(count: number, rgb: boolean, intensity: boolean, cls: boolean): { rgb: number; intensity: number; cls: number; end: number } {
  let at = CLOUD_POINTS_AT + count * 12;
  const rgbAt = at;
  if (rgb) at += count * 3;
  if (intensity && at % 2) at++;
  const intensityAt = at;
  if (intensity) at += count * 2;
  const clsAt = at;
  if (cls) at += count;
  return { rgb: rgbAt, intensity: intensityAt, cls: clsAt, end: at };
}

/**
 * The body (everything after the aux header) of the record that holds `cloud`, after `lead` bytes left 0: with a lead
 * of 0x50 it is the whole record, its header still to fill, so a cloud of millions of points is written once.
 */
export function cloudBody(cloud: Omit<PackedCloud, "box"> & { box?: PackedCloud["box"] }, lead = 0): Uint8Array {
  const n = cloud.count;
  if (!Number.isInteger(n) || n < 0) throw new Error(`a point cloud's count is a whole number, not ${n}`);
  if (cloud.xyz.length < n * 3) throw new Error(`a point cloud of ${n} points needs ${n * 3} coordinates, not ${cloud.xyz.length}`);
  const rgb = cloud.rgb && cloud.rgb.length >= n * 3 ? cloud.rgb : undefined;
  const intensity = cloud.intensity && cloud.intensity.length >= n ? cloud.intensity : undefined;
  const cls = cloud.classification && cloud.classification.length >= n ? cloud.classification : undefined;
  const at = layoutOf(n, !!rgb, !!intensity, !!cls);
  const d = new Uint8Array(at.end - 0x50 + lead);
  // the record's own offsets, less the header this body follows, after the lead
  const o = (k: number): number => k - 0x50 + lead;
  if (lead % 4) throw new Error("a point cloud's lead is a multiple of 4 bytes");
  for (let i = 0; i < 4; i++) d[o(0x50) + i] = CLOUD_TAG.charCodeAt(i);
  setU32(d, o(0x54), CLOUD_LAYOUT);
  setU32(d, o(0x58), (rgb ? FLAG_RGB : 0) | (intensity ? FLAG_INTENSITY : 0) | (cls ? FLAG_CLASS : 0));
  setF64(d, o(COUNT_AT), n);
  const box = cloud.box ?? boxOf(cloud.xyz, n);
  box.forEach((v, k) => setF64(d, o(BOX_AT) + 8 * k, v));
  // a move that is not two whole metre counts a 32-bit number holds is not kept
  const moved = cloud.moved;
  if (moved && moved.every((v) => Number.isInteger(v) && Math.abs(v) <= 0x7fffffff)) {
    setI32(d, o(MOVED_AT), moved[0]);
    setI32(d, o(MOVED_AT) + 4, moved[1]);
  }
  // the body starts 0x50 into the record, a multiple of 16 too, so its floats line up in a buffer of its own
  new Float32Array(d.buffer, o(CLOUD_POINTS_AT), n * 3).set(cloud.xyz.subarray(0, n * 3));
  if (rgb) d.set(rgb.subarray(0, n * 3), o(at.rgb));
  if (intensity) new Uint16Array(d.buffer, o(at.intensity), n).set(intensity.subarray(0, n));
  if (cls) d.set(cls.subarray(0, n), o(at.cls));
  return d;
}

/** The box of the first `n` points of `xyz`: x0, y0, z0, x1, y1, z1, all 0 with none. */
export function boxOf(xyz: ArrayLike<number>, n: number): [number, number, number, number, number, number] {
  if (n === 0) return [0, 0, 0, 0, 0, 0];
  const b: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) {
      const v = xyz[i * 3 + a];
      if (v < b[a]) b[a] = v;
      if (v > b[a + 3]) b[a + 3] = v;
    }
  }
  return b;
}

/** Whether a record is a point cloud's points (an aux record with the tag). */
export function isCloudRecord(type: number, d: Uint8Array): boolean {
  return type === CLOUD_AUX && d.length >= CLOUD_POINTS_AT && d[0x50] === 0x43 && d[0x51] === 0x50 && d[0x52] === 0x44 && d[0x53] === 0x52;
}

// the points read from each record's bytes: a record is never changed in place, so its points are read once
const read = new WeakMap<Uint8Array, PackedCloud | null>();

/**
 * The points a cloud record (an aux record isCloudRecord accepts) holds, or null when it is cut short or is a layout
 * newer than this one. The arrays view the record's own bytes where they line up, else are copied once.
 */
export function readCloud(d: Uint8Array): PackedCloud | null {
  const known = read.get(d);
  if (known !== undefined) return known;
  const out = decode(d);
  read.set(d, out);
  return out;
}

function decode(d: Uint8Array): PackedCloud | null {
  if (d.length < CLOUD_POINTS_AT || u32(d, 0x54) !== CLOUD_LAYOUT) return null;
  const flags = u32(d, 0x58);
  const n = f64(d, COUNT_AT);
  if (!Number.isInteger(n) || n < 0) return null;
  const at = layoutOf(n, !!(flags & FLAG_RGB), !!(flags & FLAG_INTENSITY), !!(flags & FLAG_CLASS));
  if (d.length < at.end) return null;
  const box = [0, 1, 2, 3, 4, 5].map((k) => f64(d, BOX_AT + 8 * k)) as unknown as PackedCloud["box"];
  const start = d.byteOffset;
  const xyz = (start + CLOUD_POINTS_AT) % 4 === 0 ? new Float32Array(d.buffer, start + CLOUD_POINTS_AT, n * 3) : new Float32Array(d.slice(CLOUD_POINTS_AT, CLOUD_POINTS_AT + n * 12).buffer);
  const out: { -readonly [K in keyof PackedCloud]: PackedCloud[K] } = { count: n, xyz, box };
  const moved: [number, number] = [i32(d, MOVED_AT), i32(d, MOVED_AT + 4)];
  if (moved[0] || moved[1]) out.moved = moved;
  if (flags & FLAG_RGB) out.rgb = d.subarray(at.rgb, at.rgb + n * 3);
  if (flags & FLAG_INTENSITY)
    out.intensity = (start + at.intensity) % 2 === 0 ? new Uint16Array(d.buffer, start + at.intensity, n) : new Uint16Array(d.slice(at.intensity, at.intensity + n * 2).buffer);
  if (flags & FLAG_CLASS) out.classification = d.subarray(at.cls, at.cls + n);
  return out;
}

/** The points' count and box alone, read from the record's header (no points are read). */
export function cloudSummary(d: Uint8Array): { count: number; box: PackedCloud["box"] } | null {
  if (d.length < CLOUD_POINTS_AT || u32(d, 0x54) !== CLOUD_LAYOUT) return null;
  const n = f64(d, COUNT_AT);
  if (!Number.isInteger(n) || n < 0) return null;
  return { count: n, box: [0, 1, 2, 3, 4, 5].map((k) => f64(d, BOX_AT + 8 * k)) as unknown as PackedCloud["box"] };
}

/** The most points the plan draws of one cloud: past it, 1 in n, evenly through the cloud. */
export const PLAN_POINTS = 1_000_000;

/** A cloud's points as plan draws them: x and y (mm, its own frame) and three colour bytes a point. */
export interface PlanPoints {
  readonly xy: Float32Array;
  readonly rgb: Uint8Array;
}

/**
 * A cloud's points in plan, every n-th one up to `max` (all of them below it), with their colours as `how` colours
 * them, for drawing and hit tests: a plan view draws a million points in a few milliseconds. Made once a record.
 */
const planCache = new WeakMap<PackedCloud, Map<string, PlanPoints>>();
export function planPoints(c: PackedCloud, how: CloudColour, max = PLAN_POINTS): PlanPoints {
  let byKey = planCache.get(c);
  if (!byKey) planCache.set(c, (byKey = new Map()));
  const key = `${how} ${max}`;
  const known = byKey.get(key);
  if (known) return known;
  const stride = Math.max(1, Math.ceil(c.count / max));
  // the whole cloud's colours only when every point is drawn; past the cap, just the kept points' (the same bytes)
  const rgb = stride === 1 ? coloursOf(c, how) : cloudColours(c, how, undefined, stride);
  const n = Math.ceil(c.count / stride);
  const xy = new Float32Array(n * 2);
  for (let i = 0, k = 0; i < c.count; i += stride, k++) {
    xy[k * 2] = c.xyz[i * 3];
    xy[k * 2 + 1] = c.xyz[i * 3 + 1];
  }
  const out = { xy, rgb };
  byKey.set(key, out);
  return out;
}

// each cloud's colours by how it is coloured, made once a record
const colourCache = new WeakMap<PackedCloud, Map<CloudColour, Uint8Array>>();

/** cloudColours, made once for each record and way of colouring. */
export function coloursOf(c: PackedCloud, how: CloudColour): Uint8Array {
  let byHow = colourCache.get(c);
  if (!byHow) colourCache.set(c, (byHow = new Map()));
  let out = byHow.get(how);
  if (!out) byHow.set(how, (out = cloudColours(c, how)));
  return out;
}

/**
 * Each point's colour as `how` colours it, three bytes a point: the scan's own colour (grey where it has none), the
 * intensity as grey, the height through a blue-green-red ramp over the cloud's box, or the LAS class's colour.
 * `pen` (0..255 each) stands in where the scan has no colour or class. With a `stride` above 1 only every stride-th
 * point is coloured (point 0, stride, 2 × stride, ...), each as it would be in the whole; the intensity's top is still
 * the cloud's whole top.
 */
export function cloudColours(c: PackedCloud, how: CloudColour, pen: readonly [number, number, number] = [128, 128, 128], stride = 1): Uint8Array {
  const n = Math.ceil(c.count / stride);
  if (how === "Scan" && c.rgb) {
    if (stride === 1) return c.rgb;
    const out = new Uint8Array(n * 3);
    for (let k = 0, from = 0; k < n * 3; k += 3, from += stride * 3) {
      out[k] = c.rgb[from];
      out[k + 1] = c.rgb[from + 1];
      out[k + 2] = c.rgb[from + 2];
    }
    return out;
  }
  const out = new Uint8Array(n * 3);
  if (how === "Intensity" && c.intensity) {
    let top = 0;
    for (let i = 0; i < c.count; i++) if (c.intensity[i] > top) top = c.intensity[i];
    const k = top > 0 ? 255 / top : 0;
    for (let j = 0; j < n; j++) {
      const i = j * stride;
      out.fill(Math.round(c.intensity[i] * k), j * 3, j * 3 + 3);
    }
    return out;
  }
  if (how === "Height") {
    const z0 = c.box[2];
    const dz = c.box[5] - c.box[2] || 1;
    for (let j = 0; j < n; j++) {
      const i = j * stride;
      const t = Math.min(1, Math.max(0, (c.xyz[i * 3 + 2] - z0) / dz));
      const [r, g, b] = ramp(t);
      out[j * 3] = r;
      out[j * 3 + 1] = g;
      out[j * 3 + 2] = b;
    }
    return out;
  }
  if (how === "Class" && c.classification) {
    for (let j = 0; j < n; j++) out.set(CLASS_COLOURS[c.classification[j * stride]] ?? pen, j * 3);
    return out;
  }
  for (let j = 0; j < n; j++) out.set(pen, j * 3);
  return out;
}

/** Blue (low) through green to red (high). */
function ramp(t: number): [number, number, number] {
  if (t < 0.5) {
    const u = t * 2;
    return [0, Math.round(255 * u), Math.round(255 * (1 - u))];
  }
  const u = (t - 0.5) * 2;
  return [Math.round(255 * u), Math.round(255 * (1 - u)), 0];
}

/** The colours the ASPRS classes are commonly shown in (ground brown, vegetation greens, building red, water blue). */
const CLASS_COLOURS: Readonly<Record<number, readonly [number, number, number]>> = {
  0: [160, 160, 160],
  1: [200, 200, 200],
  2: [150, 110, 60],
  3: [140, 200, 90],
  4: [70, 160, 60],
  5: [30, 110, 40],
  6: [210, 70, 60],
  7: [255, 0, 255],
  9: [60, 120, 230],
  10: [120, 80, 40],
  11: [90, 90, 90],
  13: [255, 220, 0],
  14: [255, 160, 0],
  15: [200, 200, 0],
  17: [180, 140, 220],
  18: [255, 0, 128],
};

/**
 * A placed cloud's points as the exchange writers take them (format's ModelPoints): relative to the cloud's origin in
 * the model, its turn (a rotated or mirrored cloud's matrix) applied; the stored points themselves when it has none.
 */
export function modelPointsOf(c: {
  readonly matrix: readonly number[];
  readonly points: PackedCloud;
}): { origin: [number, number, number]; xyz: Float32Array; rgb?: Uint8Array; intensity?: Uint16Array; classification?: Uint8Array; moved?: readonly [number, number] } {
  const m = c.matrix;
  const p = c.points;
  const turned = !(m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 0 && m[4] === 1 && m[5] === 0 && m[6] === 0 && m[7] === 0 && m[8] === 1);
  let xyz = p.xyz.subarray(0, p.count * 3);
  if (turned) {
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < out.length; i += 3) {
      const x = xyz[i];
      const y = xyz[i + 1];
      const z = xyz[i + 2];
      out[i] = x * m[0] + y * m[3] + z * m[6];
      out[i + 1] = x * m[1] + y * m[4] + z * m[7];
      out[i + 2] = x * m[2] + y * m[5] + z * m[8];
    }
    xyz = out;
  }
  return {
    origin: [m[9], m[10], m[11]],
    xyz,
    ...(p.rgb ? { rgb: p.rgb } : {}),
    ...(p.intensity ? { intensity: p.intensity } : {}),
    ...(p.classification ? { classification: p.classification } : {}),
    ...(p.moved ? { moved: p.moved } : {}),
  };
}

/** A placed cloud's box in the model (mm): its points' box through its matrix, the eight corners' extent; null with no points. */
export function placedCloudBox(c: { readonly matrix: readonly number[]; readonly points: PackedCloud }): { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number } | null {
  if (c.points.count === 0) return null;
  const m = c.matrix;
  const [bx0, by0, bz0, bx1, by1, bz1] = c.points.box;
  const out = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
  for (const x of [bx0, bx1])
    for (const y of [by0, by1])
      for (const z of [bz0, bz1]) {
        const X = m[9] + x * m[0] + y * m[3] + z * m[6];
        const Y = m[10] + x * m[1] + y * m[4] + z * m[7];
        const Z = m[11] + x * m[2] + y * m[5] + z * m[8];
        out.x0 = Math.min(out.x0, X);
        out.x1 = Math.max(out.x1, X);
        out.y0 = Math.min(out.y0, Y);
        out.y1 = Math.max(out.y1, Y);
        out.z0 = Math.min(out.z0, Z);
        out.z1 = Math.max(out.z1, Z);
      }
  return out;
}
