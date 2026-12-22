// The triangles and dots a preview draws (the converter page's 3D view, the chat viewer's, the worker's pictures; the editor's
// previewMesh.ts calls these): a model of more than the limit's triangles is simplified onto a grid (vertex clustering),
// and a drawing's point clouds are placed by their matrices, every n-th kept past the limit. previewOfMeshes and
// previewOfClouds run in geom.wasm (module 73, ops 7301 to 7306, rust/src/preview_mesh.rs) once the module is handed
// over, and in TypeScript (previewOfMeshesTs, previewOfCloudsTs) until then or if it traps; both give the same values
// to the bit, the same triangles in the same order. No DOM, no words.
//
// The meshes' triangles are held in the module between the calls of one preview (the plan, then the positions and the
// colours, then free), and each answer is written straight into the array made for it, so the triangles cross once.

import { coloursOf } from "@rodeo.build/vwx/cloudObject";
import type { Mesh3D, PlacedCloud } from "@rodeo.build/vwx/types";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** the first grid's cell, as a share of the model's longest side: far finer than a picture shows */
const FIRST_CELL = 1 / 4096;
/** the most times the grid is made twice as coarse before it fits (2^40 cells is past any model's size) */
const DOUBLINGS = 40;
/** the halvings between the last grid that didn't fit and the first that did, to keep as much detail as fits */
const HALVINGS = 4;

/** A preview's triangles: nine floats a triangle (mm) and a red, green and blue a vertex (0 to 1). */
export interface PreviewTriangles {
  positions: Float32Array;
  colors: Float32Array;
  triangles: number;
  simplified: boolean;
}

/** A preview's point clouds: three floats a point (mm), three bytes a point (0 to 255). */
export interface PreviewClouds {
  points: Float32Array;
  colors: Uint8Array;
  thinned: boolean;
}

/**
 * The preview of these meshes: all their triangles when they fit in `limit`, otherwise simplified to fit. A model that
 * fits is a copy of its triangles, which stays in TypeScript (a copy is not beaten by a crossing into the module). A model
 * that is clustered is clustered by geom.wasm a chunk at a time (module 73), so the module never holds the model.
 */
export function previewOfMeshes(list: readonly Pick<Mesh3D, "triangles" | "color">[], limit: number): PreviewTriangles | null {
  const meshes = list.filter((m) => m.triangles.length >= 9);
  const total = meshes.reduce((n, m) => n + Math.floor(m.triangles.length / 9), 0);
  if (total === 0) return null;
  if (total <= limit && Number.isInteger(limit)) return previewOfMeshesTs(list, limit);
  if (wasm.inUse() && Number.isInteger(limit) && limit >= 0) {
    const out = clusterWasm(meshes, limit);
    if (out !== NO_WASM) return out;
  }
  return previewOfMeshesTs(list, limit);
}

/** The point clouds' points, placed by their matrices (mm), with their colours; every n-th past `limit`; null when there are none. */
export function previewOfClouds(clouds: readonly Pick<PlacedCloud, "matrix" | "points" | "colour">[], limit: number): PreviewClouds | null {
  const total = clouds.reduce((n, c) => n + c.points.count, 0);
  if (total === 0) return null;
  if (wasm.inUse() && Number.isInteger(limit) && limit >= 0) {
    const out = previewOfCloudsWasm(clouds, limit);
    if (out !== NO_WASM) return out;
  }
  return previewOfCloudsTs(clouds, limit);
}

/** Triangles per chunk handed to the module: 4.7 MB of input and about 9 MB of answer a call, so the module's memory stays small. */
const CHUNK_TRIANGLES = 8192;
/** Points per chunk of a cloud. */
const CHUNK_POINTS = 131072;

/** One chunk of one mesh: its triangles' bytes (a view of the mesh's own array, copied into the module by the call) and its colour. */
interface MeshChunk {
  view: Uint8Array;
  rgb: [number, number, number];
}

function meshChunks(meshes: readonly Pick<Mesh3D, "triangles" | "color">[]): MeshChunk[] {
  const out: MeshChunk[] = [];
  for (const m of meshes) {
    const total = Math.floor(m.triangles.length / 9);
    const rgb = rgbOf(m.color);
    for (let s = 0; s < total; s += CHUNK_TRIANGLES) {
      const n = Math.min(CHUNK_TRIANGLES, total - s);
      out.push({ view: new Uint8Array(m.triangles.buffer, m.triangles.byteOffset + s * 36, n * 36), rgb });
    }
  }
  return out;
}

/** The clustered preview, from the module a chunk at a time; NO_WASM when the module can't answer (the TypeScript does it). */
function clusterWasm(meshes: readonly Pick<Mesh3D, "triangles" | "color">[], limit: number): PreviewTriangles | typeof NO_WASM | null {
  const chunks = meshChunks(meshes);
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const c of chunks) {
    const b = wasm.call(7301, [c.view]) as number[] | typeof NO_WASM;
    if (b === NO_WASM) return NO_WASM;
    if (b[0]! < x0) x0 = b[0]!;
    if (b[3]! > x1) x1 = b[3]!;
    if (b[1]! < y0) y0 = b[1]!;
    if (b[4]! > y1) y1 = b[4]!;
    if (b[2]! < z0) z0 = b[2]!;
    if (b[5]! > z1) z1 = b[5]!;
  }
  const side = Math.max(x1 - x0, y1 - y0, z1 - z0);
  if (!(side > 0) || !Number.isFinite(side)) return NO_WASM;
  const origin = [x0, y0, z0];

  // the grid search, as snapped() runs it: each count stops once it is past the limit (the count is only read when it fits)
  const keptAt = (cell: number): number | typeof NO_WASM => {
    let n = 0;
    for (const c of chunks) {
      const k = wasm.call(7302, [c.view, origin, cell]) as number | typeof NO_WASM;
      if (k === NO_WASM) return NO_WASM;
      n += k;
      if (n > limit) return n;
    }
    return n;
  };
  let cell = side * FIRST_CELL;
  let count = keptAt(cell);
  if (count === NO_WASM) return NO_WASM;
  if (count > limit) {
    let fine = cell;
    cell *= 2;
    count = keptAt(cell);
    if (count === NO_WASM) return NO_WASM;
    for (let k = 0; k < DOUBLINGS && count > limit; k++) {
      fine = cell;
      cell *= 2;
      count = keptAt(cell);
      if (count === NO_WASM) return NO_WASM;
    }
    for (let k = 0; k < HALVINGS; k++) {
      const mid = (fine + cell) / 2;
      const n = keptAt(mid);
      if (n === NO_WASM) return NO_WASM;
      if (n > limit) fine = mid;
      else {
        cell = mid;
        count = n;
      }
    }
  }
  // no grid keeps a triangle or fits: the TypeScript answers (its first-triangles fallback)
  if (count === 0 || count > limit) return NO_WASM;

  // each chunk's kept count at the grid (exact: the grid fits), so each answer is written into its place in the arrays
  const kept: number[] = [];
  for (const c of chunks) {
    const k = wasm.call(7302, [c.view, origin, cell]) as number | typeof NO_WASM;
    if (k === NO_WASM) return NO_WASM;
    kept.push(k);
  }
  if (kept.reduce((n, k) => n + k, 0) !== count) return NO_WASM;
  const positions = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  let at = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!;
    const n = kept[i]! * 9;
    if (n === 0) continue;
    const p = positions.subarray(at, at + n);
    const q = colors.subarray(at, at + n);
    if (wasm.call(7303, [c.view, origin, cell], { into: p }) !== p) return NO_WASM;
    if (wasm.call(7304, [c.view, origin, cell, c.rgb], { into: q }) !== q) return NO_WASM;
    at += n;
  }
  return { positions, colors, triangles: count, simplified: true };
}

function previewOfCloudsWasm(clouds: readonly Pick<PlacedCloud, "matrix" | "points" | "colour">[], limit: number): PreviewClouds | typeof NO_WASM {
  const total = clouds.reduce((n, c) => n + c.points.count, 0);
  const stride = Math.max(1, Math.ceil(total / Math.max(1, limit)));
  const count = clouds.reduce((n, c) => n + Math.ceil(c.points.count / stride), 0);
  const points = new Float32Array(count * 3);
  const colors = new Uint8Array(count * 3);
  let k = 0;
  for (const c of clouds) {
    const n = c.points.count;
    const rgb = coloursOf(c.points, c.colour);
    const matrix = c.matrix.slice(0, 12);
    for (let base = 0; base < n; base += CHUNK_POINTS) {
      const len = Math.min(CHUNK_POINTS, n - base);
      const xyz = new Uint8Array(c.points.xyz.buffer, c.points.xyz.byteOffset + base * 12, len * 12);
      const got = wasm.call(7305, [xyz, matrix, stride, base]) as Float32Array | typeof NO_WASM;
      if (got === NO_WASM) return NO_WASM;
      const col = wasm.call(7306, [new Uint8Array(rgb.buffer, rgb.byteOffset + base * 3, len * 3), stride, base]) as Uint8Array | typeof NO_WASM;
      if (col === NO_WASM) return NO_WASM;
      if (got.length / 3 !== col.length / 3 || k * 3 + got.length > points.length) return NO_WASM;
      points.set(got, k * 3);
      colors.set(col, k * 3);
      k += got.length / 3;
    }
  }
  if (k !== count) return NO_WASM;
  return { points, colors, thinned: stride > 1 };
}

/** The first `count` triangles of the meshes, in their order, as they are. */
function firstTriangles(meshes: readonly Pick<Mesh3D, "triangles" | "color">[], count: number): PreviewTriangles {
  const positions = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  let done = 0;
  for (const m of meshes) {
    if (done >= count) break;
    const n = Math.min(Math.floor(m.triangles.length / 9), count - done);
    positions.set(m.triangles.subarray(0, n * 9), done * 9);
    const [r, g, b] = rgbOf(m.color);
    for (let i = done * 9; i < (done + n) * 9; i += 3) {
      colors[i] = r;
      colors[i + 1] = g;
      colors[i + 2] = b;
    }
    done += n;
  }
  return { positions, colors, triangles: count, simplified: false };
}

/** The TypeScript body of previewOfMeshes (what the module answers, to the bit). */
export function previewOfMeshesTs(list: readonly Pick<Mesh3D, "triangles" | "color">[], limit: number): PreviewTriangles | null {
  const meshes = list.filter((m) => m.triangles.length >= 9);
  const total = meshes.reduce((n, m) => n + Math.floor(m.triangles.length / 9), 0);
  if (total === 0) return null;
  if (total <= limit) return firstTriangles(meshes, total);
  return snapped(meshes, limit) ?? { ...firstTriangles(meshes, limit), simplified: true };
}

/**
 * The meshes on the finest grid whose triangles spanning three cells fit in `limit`, each corner at its cell's
 * middle; null when the model has no size or no grid keeps a triangle.
 */
function snapped(meshes: readonly Pick<Mesh3D, "triangles" | "color">[], limit: number): PreviewTriangles | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const m of meshes) {
    const t = m.triangles;
    const end = t.length - (t.length % 9);
    for (let i = 0; i < end; i += 3) {
      const x = t[i];
      const y = t[i + 1];
      const z = t[i + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
  }
  const side = Math.max(x1 - x0, y1 - y0, z1 - z0);
  if (!(side > 0) || !Number.isFinite(side)) return null;
  const origin = [x0, y0, z0] as const;

  let cell = side * FIRST_CELL;
  let count = kept(meshes, origin, cell, null);
  if (count > limit) {
    // the last grid too fine to fit and the first that fits: doubled until one fits, then halved between the two
    let fine = cell;
    cell *= 2;
    count = kept(meshes, origin, cell, null);
    for (let k = 0; k < DOUBLINGS && count > limit; k++) {
      fine = cell;
      cell *= 2;
      count = kept(meshes, origin, cell, null);
    }
    for (let k = 0; k < HALVINGS; k++) {
      const mid = (fine + cell) / 2;
      const n = kept(meshes, origin, mid, null);
      if (n > limit) fine = mid;
      else {
        cell = mid;
        count = n;
      }
    }
  }
  if (count === 0 || count > limit) return null;
  const positions = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  kept(meshes, origin, cell, { positions, colors });
  return { positions, colors, triangles: count, simplified: true };
}

/**
 * How many triangles keep three cells of a grid of `cell` from `origin`; with `into`, they are written there in
 * order, each corner at its cell's middle and coloured as its mesh.
 */
function kept(
  meshes: readonly Pick<Mesh3D, "triangles" | "color">[],
  origin: readonly [number, number, number],
  cell: number,
  into: { positions: Float32Array; colors: Float32Array } | null,
): number {
  const [x0, y0, z0] = origin;
  const per = 1 / cell;
  let n = 0;
  for (const m of meshes) {
    const t = m.triangles;
    const end = t.length - (t.length % 9);
    const rgb = into ? rgbOf(m.color) : null;
    for (let i = 0; i < end; i += 9) {
      const ax = Math.floor((t[i] - x0) * per);
      const ay = Math.floor((t[i + 1] - y0) * per);
      const az = Math.floor((t[i + 2] - z0) * per);
      const bx = Math.floor((t[i + 3] - x0) * per);
      const by = Math.floor((t[i + 4] - y0) * per);
      const bz = Math.floor((t[i + 5] - z0) * per);
      const cx = Math.floor((t[i + 6] - x0) * per);
      const cy = Math.floor((t[i + 7] - y0) * per);
      const cz = Math.floor((t[i + 8] - z0) * per);
      // two corners in one cell: the triangle shrinks to a line or a point
      if ((ax === bx && ay === by && az === bz) || (ax === cx && ay === cy && az === cz) || (bx === cx && by === cy && bz === cz)) continue;
      if (into && rgb) {
        const o = n * 9;
        const p = into.positions;
        p[o] = x0 + (ax + 0.5) * cell;
        p[o + 1] = y0 + (ay + 0.5) * cell;
        p[o + 2] = z0 + (az + 0.5) * cell;
        p[o + 3] = x0 + (bx + 0.5) * cell;
        p[o + 4] = y0 + (by + 0.5) * cell;
        p[o + 5] = z0 + (bz + 0.5) * cell;
        p[o + 6] = x0 + (cx + 0.5) * cell;
        p[o + 7] = y0 + (cy + 0.5) * cell;
        p[o + 8] = z0 + (cz + 0.5) * cell;
        for (let k = o; k < o + 9; k += 3) {
          into.colors[k] = rgb[0];
          into.colors[k + 1] = rgb[1];
          into.colors[k + 2] = rgb[2];
        }
      }
      n++;
    }
  }
  return n;
}

/** The TypeScript body of previewOfClouds (what the module answers, to the bit). */
export function previewOfCloudsTs(clouds: readonly Pick<PlacedCloud, "matrix" | "points" | "colour">[], limit: number): PreviewClouds | null {
  const total = clouds.reduce((n, c) => n + c.points.count, 0);
  if (total === 0) return null;
  const stride = Math.max(1, Math.ceil(total / Math.max(1, limit)));
  const count = clouds.reduce((n, c) => n + Math.ceil(c.points.count / stride), 0);
  const points = new Float32Array(count * 3);
  const colors = new Uint8Array(count * 3);
  let k = 0;
  for (const c of clouds) {
    const m = c.matrix;
    const xyz = c.points.xyz;
    const rgb = coloursOf(c.points, c.colour);
    for (let i = 0; i < c.points.count; i += stride) {
      const x = xyz[i * 3];
      const y = xyz[i * 3 + 1];
      const z = xyz[i * 3 + 2];
      points[k * 3] = m[9] + x * m[0] + y * m[3] + z * m[6];
      points[k * 3 + 1] = m[10] + x * m[1] + y * m[4] + z * m[7];
      points[k * 3 + 2] = m[11] + x * m[2] + y * m[5] + z * m[8];
      colors[k * 3] = rgb[i * 3];
      colors[k * 3 + 1] = rgb[i * 3 + 1];
      colors[k * 3 + 2] = rgb[i * 3 + 2];
      k++;
    }
  }
  return { points, colors, thinned: stride > 1 };
}

/** The red, green and blue of a CSS hex colour, 0 to 1; a light grey for one it can't read. */
function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.8, 0.8, 0.8];
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
