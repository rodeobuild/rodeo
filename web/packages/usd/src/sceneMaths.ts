// The USDZ scene build's maths: the extents of each mesh's triangles (the export's per-layer boxes) and a group's positions,
// flat normals and box-projected texture coordinates in the scene's space (the three.js geometry the editor's USDZ export
// builds, src/features/usdz/model.ts). Both run in usd.wasm (rust/src/scene_maths.rs: operations 5 and 6), and the box
// round several boxes (unionOf, operation 7) once the program
// hands the module over; the TypeScript bodies are the reference, and give the same values to the bit.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type Vec3 = [number, number, number];

/** How far (mm) a recessed face is pushed back along its normal, so a face lying on it wins. */
const RECESS_MM = 0.5;
/** Normal used for a degenerate triangle: up in the scene. */
const UP: Vec3 = [0, 1, 0];

/** One group's part: its triangles (nine floats each, counter-clockwise seen from outside) and whether its faces are recessed. */
export interface ScenePart {
  readonly triangles: Float32Array;
  readonly recessed: boolean;
}

export interface SceneGroup {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  /** texture coordinates, present for a group textured with a picture */
  readonly uv: Float32Array | null;
}

/** The extents of each part's whole triangles: six numbers per part (min x, y, z, then max x, y, z); a part with none keeps the infinities. */
export function meshExtentsTs(parts: readonly Float32Array[]): Float64Array {
  const out = new Float64Array(parts.length * 6);
  parts.forEach((src, i) => {
    const n = Math.floor(src.length / 9) * 9;
    const mn = [Infinity, Infinity, Infinity];
    const mx = [-Infinity, -Infinity, -Infinity];
    for (let j = 0; j < n; j += 3) {
      for (let k = 0; k < 3; k++) {
        const v = src[j + k];
        if (v < mn[k]) mn[k] = v;
        if (v > mx[k]) mx[k] = v;
      }
    }
    out.set(mn, i * 6);
    out.set(mx, i * 6 + 3);
  });
  return out;
}

/** The extents of each part's triangles, in usd.wasm when the program has handed it over (operation 5). */
export function meshExtents(parts: readonly Float32Array[]): Float64Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const tris = new Float32Array(total);
  const counts = new Uint32Array(parts.length);
  let at = 0;
  parts.forEach((p, i) => {
    tris.set(p, at);
    counts[i] = p.length;
    at += p.length;
  });
  const out = wasm.call(5, [tris, counts]);
  return out === NO_WASM ? meshExtentsTs(parts) : (out as Float64Array);
}

/** The unit normal of the triangle at `b` (nine floats, three points), or `fallback` when it has no area. */
function unitNormal(a: Float32Array, b: number, fallback: Vec3): Vec3 {
  const ux = a[b + 3] - a[b];
  const uy = a[b + 4] - a[b + 1];
  const uz = a[b + 5] - a[b + 2];
  const vx = a[b + 6] - a[b];
  const vy = a[b + 7] - a[b + 1];
  const vz = a[b + 8] - a[b + 2];
  const x = uy * vz - uz * vy;
  const y = uz * vx - ux * vz;
  const z = ux * vy - uy * vx;
  const len = Math.hypot(x, y, z);
  return len > 0 ? [x / len, y / len, z / len] : fallback;
}

/**
 * Texture coordinates by box projection, as the 3D view maps them: each triangle is projected along its dominant normal
 * axis, and u and v are the other two coordinates over the image's size.
 */
function boxUv(src: Float32Array, b: number, size: number, out: Float32Array, o: number): void {
  const ux = src[b + 3] - src[b];
  const uy = src[b + 4] - src[b + 1];
  const uz = src[b + 5] - src[b + 2];
  const vx = src[b + 6] - src[b];
  const vy = src[b + 7] - src[b + 1];
  const vz = src[b + 8] - src[b + 2];
  const nx = Math.abs(uy * vz - uz * vy);
  const ny = Math.abs(uz * vx - ux * vz);
  const nz = Math.abs(ux * vy - uy * vx);
  let iu = 0; // dominant z: x and y
  let iv = 1;
  if (nx >= ny && nx >= nz) {
    iu = 1; // dominant x: y and z
    iv = 2;
  } else if (ny >= nz) {
    iu = 0; // dominant y: x and z
    iv = 2;
  }
  for (let c = 0; c < 3; c++) {
    out[o + 2 * c] = src[b + 3 * c + iu] / size;
    out[o + 2 * c + 1] = src[b + 3 * c + iv] / size;
  }
}

/**
 * A group's parts in the scene's space: millimetres (z up) moved by `offset`, scaled by `k` (metres per millimetre), turned
 * from z up to y up; each triangle's flat normal; and, when `uvSize` is given, its box-projected texture coordinates over an
 * image of that size (mm).
 */
export function sceneGroupTs(parts: readonly ScenePart[], offset: Vec3, k: number, uvSize: number | null): SceneGroup {
  let total = 0;
  for (const p of parts) total += Math.floor(p.triangles.length / 9);
  const position = new Float32Array(total * 9);
  const normal = new Float32Array(total * 9);
  const uv = uvSize === null ? null : new Float32Array(total * 6);
  let t0 = 0;
  for (const part of parts) {
    const src = part.triangles;
    const tris = Math.floor(src.length / 9);
    for (let t = 0; t < tris; t++, t0++) {
      const b = t * 9;
      const o = t0 * 9;
      // a recessed face moves back along its normal (millimetres, z up)
      let sx = 0;
      let sy = 0;
      let sz = 0;
      if (part.recessed) {
        const [nx, ny, nz] = unitNormal(src, b, [0, 0, 1]);
        sx = -nx * RECESS_MM;
        sy = -ny * RECESS_MM;
        sz = -nz * RECESS_MM;
      }
      for (let c = 0; c < 3; c++) {
        const x = src[b + 3 * c] + offset[0] + sx;
        const y = src[b + 3 * c + 1] + offset[1] + sy;
        const z = src[b + 3 * c + 2] + offset[2] + sz;
        // z up to y up: (x, y, z) becomes (x, z, -y), a turn that keeps the winding
        position[o + 3 * c] = x * k;
        position[o + 3 * c + 1] = z * k;
        position[o + 3 * c + 2] = -y * k;
      }
      const [nx, ny, nz] = unitNormal(position, o, UP);
      for (let c = 0; c < 3; c++) {
        normal[o + 3 * c] = nx;
        normal[o + 3 * c + 1] = ny;
        normal[o + 3 * c + 2] = nz;
      }
      if (uv && uvSize !== null) boxUv(src, b, uvSize, uv, t0 * 6);
    }
  }
  return { position, normal, uv };
}

/** sceneGroupTs, in usd.wasm when the program has handed it over (operation 6). */
export function sceneGroup(parts: readonly ScenePart[], offset: Vec3, k: number, uvSize: number | null): SceneGroup {
  let total = 0;
  for (const p of parts) total += p.triangles.length;
  const tris = new Float32Array(total);
  const counts = new Uint32Array(parts.length);
  const recessed = new Uint32Array(parts.length);
  let at = 0;
  parts.forEach((p, i) => {
    tris.set(p.triangles, at);
    counts[i] = p.triangles.length;
    recessed[i] = p.recessed ? 1 : 0;
    at += p.triangles.length;
  });
  const out = wasm.call(6, [tris, counts, recessed, [offset[0], offset[1], offset[2]], k, uvSize ?? 0]);
  return out === NO_WASM ? sceneGroupTs(parts, offset, k, uvSize) : (out as SceneGroup);
}

/** A box: its least corner and its greatest. */
export interface Box {
  min: Vec3;
  max: Vec3;
}

/** The box round several boxes, or null when there are none (unionOf in TypeScript; the reference for operation 7). */
export function unionOfTs(boxes: readonly Box[]): Box | null {
  let out: Box | null = null;
  for (const b of boxes) {
    if (!out) out = { min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]] };
    for (let k = 0; k < 3; k++) {
      out.min[k] = Math.min(out.min[k], b.min[k]);
      out.max[k] = Math.max(out.max[k], b.max[k]);
    }
  }
  return out;
}

/** The box round several boxes, in usd.wasm when the program has handed it over (operation 7). */
export function unionOf(boxes: readonly Box[]): Box | null {
  const flat = new Float64Array(6 * boxes.length);
  boxes.forEach((b, i) => {
    flat.set(b.min.slice(0, 3), 6 * i);
    flat.set(b.max.slice(0, 3), 6 * i + 3);
  });
  const got = wasm.call(7, flat);
  if (got === NO_WASM) return unionOfTs(boxes);
  if (got === null) return null;
  const v = got as Float64Array;
  return { min: [v[0], v[1], v[2]], max: [v[3], v[4], v[5]] };
}

/**
 * Each layer's triangles and box: the least and greatest over its meshes' extents (meshExtents' six numbers each), in
 * the mesh order, with each layer's seven numbers (triangles, min, max) at 7 × its index. usd.wasm's operation 8 when in use.
 */
export function layerBoxes(extents: Float64Array, layerOf: Float64Array, tris: Float64Array, layers: number): Float64Array {
  const got = wasm.call(8, [extents, layerOf, tris, layers]);
  return got === NO_WASM ? layerBoxesTs(extents, layerOf, tris, layers) : (got as Float64Array);
}

/** layerBoxes in TypeScript (the fallback, and the reference the module is checked against). */
export function layerBoxesTs(extents: Float64Array, layerOf: Float64Array, tris: Float64Array, layers: number): Float64Array {
  const out = new Float64Array(layers * 7);
  for (let k = 0; k < layers; k++) out.set([0, Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], 7 * k);
  for (let i = 0; i < layerOf.length; i++) {
    const k = layerOf[i]!;
    if (!(k < layers)) continue;
    const base = 7 * k;
    out[base] = out[base]! + tris[i]!;
    for (let c = 0; c < 3; c++) {
      const mn = extents[i * 6 + c]!;
      if (mn < out[base + 1 + c]!) out[base + 1 + c] = mn;
      const mx = extents[i * 6 + 3 + c]!;
      if (mx > out[base + 4 + c]!) out[base + 4 + c] = mx;
    }
  }
  return out;
}
