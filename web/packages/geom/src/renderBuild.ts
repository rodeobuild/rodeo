// The per-vertex and per-triangle loops of the render scene build (features/render/sceneBuilder.ts), in pure form: the
// copy of a face's triangles into a compact geometry (with THREE's flat vertex normals), the library UVs and tangent
// frames, the sloping-site test over a grid, and the run each triangle belongs to. Plain typed arrays in and out, with
// no THREE, DOM or editor imports; the editor wraps the results in THREE's BufferAttribute and Box3. Each *Ts body is
// the same arithmetic step for step as the editor had it, so its values are the same to the bit (the routed versions in
// ../rust/src/render_build.rs answer the same). THREE's Vector3 steps are written out as scalars in THREE's order:
// crossVectors, normalize (length || 1, then multiplied by 1 / length), addScaledVector, applyMatrix4.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The compacted copy of a face: its corners (3 floats each), UVs (2 each, when the drawing has them) and flat normals. */
export interface CompactCopy {
  readonly positions: Float32Array;
  readonly uvs: Float32Array | null;
  readonly normals: Float32Array;
}

/** The library UVs (where the drawing has none) and the tangent frame of every corner (4 numbers: tangent, w). */
export interface LibraryAttributes {
  readonly uvs: Float32Array;
  readonly tangents: Float32Array;
}

/** A part of the footprint: its corners (3 floats each), its index if any, and its matrix's 16 elements if any. */
export interface SlopePart {
  readonly pos: ArrayLike<number> | null;
  readonly index: ArrayLike<number> | null;
  readonly matrix: ArrayLike<number> | null;
}

/** The box whose footprint the grid covers, by its least and greatest x and y. */
export interface FootprintBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** The constants the sloping test reads (sceneBuilder.ts): the grid size, and the three bands and shares. */
export interface SlopeRule {
  readonly cover: number;
  readonly level: number;
  readonly tolerance: number;
  readonly toleranceMm: number;
}

/**
 * THREE's Vector3.normalize: the length, or 1 when it is zero or NaN (`length() || 1`), then multiplied by 1 over it
 * (divideScalar). Returns the three components.
 */
function normalized(x: number, y: number, z: number): [number, number, number] {
  const len = Math.sqrt(x * x + y * y + z * z);
  const s = len || 1;
  const m = 1 / s;
  return [x * m, y * m, z * m];
}

/**
 * compact()'s copy: the corners of a face's first `count` triangle corners (through the index when it has one) into
 * a non-indexed geometry's positions and UVs, then THREE's computeVertexNormals of it (the flat normals, see
 * vertexNormalsTs). A corner past the end of its array reads as undefined, which a Float32Array stores as NaN.
 */
export function compactCopyTs(pos: ArrayLike<number>, uv: ArrayLike<number> | null, index: ArrayLike<number> | null, count: number): CompactCopy {
  const positions = new Float32Array(count * 3);
  const uvs = uv ? new Float32Array(count * 2) : null;
  for (let k = 0; k < count; k++) {
    const v = index ? index[k] : k;
    positions[3 * k] = pos[3 * v];
    positions[3 * k + 1] = pos[3 * v + 1];
    positions[3 * k + 2] = pos[3 * v + 2];
    if (uv && uvs) {
      uvs[2 * k] = uv[2 * v];
      uvs[2 * k + 1] = uv[2 * v + 1];
    }
  }
  return { positions, uvs, normals: vertexNormalsTs(positions) };
}

/**
 * THREE's computeVertexNormals for a geometry without an index (the copy's): each corner takes its triangle's cross
 * product (cb = pC - pB, ab = pA - pB, cb x ab, not normalised), then every normal is normalised (normalizeNormals).
 * A stored value is a Float32 (rounded by the typed array), and a write past the end is dropped.
 */
export function vertexNormalsTs(positions: Float32Array): Float32Array {
  const n = positions.length / 3;
  const normal = new Float32Array(positions.length);
  for (let i = 0; i < n; i += 3) {
    const ax = positions[3 * i], ay = positions[3 * i + 1], az = positions[3 * i + 2];
    const bx = positions[3 * (i + 1)] ?? NaN, by = positions[3 * (i + 1) + 1] ?? NaN, bz = positions[3 * (i + 1) + 2] ?? NaN;
    const cx = positions[3 * (i + 2)] ?? NaN, cy = positions[3 * (i + 2) + 1] ?? NaN, cz = positions[3 * (i + 2) + 2] ?? NaN;
    // cb = pC - pB, ab = pA - pB, then cb.cross(ab)
    const cbx = cx - bx, cby = cy - by, cbz = cz - bz;
    const abx = ax - bx, aby = ay - by, abz = az - bz;
    const nx = cby * abz - cbz * aby;
    const ny = cbz * abx - cbx * abz;
    const nz = cbx * aby - cby * abx;
    for (let k = 0; k < 3; k++) {
      if (i + k < n) {
        normal[3 * (i + k)] = nx;
        normal[3 * (i + k) + 1] = ny;
        normal[3 * (i + k) + 2] = nz;
      }
    }
  }
  // normalizeNormals: each normal read back (a Float32), normalised, stored
  for (let i = 0; i < n; i++) {
    const [x, y, z] = normalized(normal[3 * i], normal[3 * i + 1], normal[3 * i + 2]);
    normal[3 * i] = x;
    normal[3 * i + 1] = y;
    normal[3 * i + 2] = z;
  }
  return normal;
}

/**
 * libraryAttributes' arithmetic: the UVs (in metres where the drawing gives none, box-projected from the world
 * positions in mm on the flat normal's largest axis) and a tangent per corner, its w the bitangent's sign. `pos` is the
 * corners (3 floats each), `drawn` the drawing's UVs (2 each) when `ownUvs` keeps them. A triangle's corners all take its
 * tangent; the corners past the last whole triangle keep zeros.
 */
export function libraryAttributesTs(pos: ArrayLike<number>, drawn: ArrayLike<number> | null, ownUvs: boolean): LibraryAttributes {
  const n = pos.length / 3;
  const uvs = new Float32Array(n * 2);
  const tangents = new Float32Array(n * 4);
  if (ownUvs && drawn) {
    for (let i = 0; i < n; i++) {
      uvs[2 * i] = drawn[2 * i];
      uvs[2 * i + 1] = drawn[2 * i + 1];
    }
  }
  for (let t = 0; t + 2 < n; t += 3) {
    const px = [pos[3 * t], pos[3 * (t + 1)], pos[3 * (t + 2)]];
    const py = [pos[3 * t + 1], pos[3 * (t + 1) + 1], pos[3 * (t + 2) + 1]];
    const pz = [pos[3 * t + 2], pos[3 * (t + 1) + 2], pos[3 * (t + 2) + 2]];
    // e1 = p1 - p0, e2 = p2 - p0, normal = e1 x e2
    const e1x = px[1] - px[0], e1y = py[1] - py[0], e1z = pz[1] - pz[0];
    const e2x = px[2] - px[0], e2y = py[2] - py[0], e2z = pz[2] - pz[0];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    // a degenerate triangle has no normal: it is taken to face up
    if (nx * nx + ny * ny + nz * nz > 0) [nx, ny, nz] = normalized(nx, ny, nz);
    else [nx, ny, nz] = [0, 0, 1];

    if (!ownUvs) {
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const az = Math.abs(nz);
      for (let k = 0; k < 3; k++) {
        const x = px[k];
        const y = py[k];
        const z = pz[k];
        let u = 0;
        let v = 0;
        if (az >= ax && az >= ay) {
          u = x;
          v = y;
        } else if (ax >= ay) {
          u = y * Math.sign(nx);
          v = z;
        } else {
          u = -x * Math.sign(ny);
          v = z;
        }
        uvs[2 * (t + k)] = u / 1000;
        uvs[2 * (t + k) + 1] = v / 1000;
      }
    }

    // the derivatives of position along u and v, from the triangle's edges and UVs (read back as Float32s)
    const du1 = uvs[2 * (t + 1)] - uvs[2 * t];
    const dv1 = uvs[2 * (t + 1) + 1] - uvs[2 * t + 1];
    const du2 = uvs[2 * (t + 2)] - uvs[2 * t];
    const dv2 = uvs[2 * (t + 2) + 1] - uvs[2 * t + 1];
    const det = du1 * dv2 - du2 * dv1;
    let tx = 0, ty = 0, tz = 0;
    let bx = 0, by = 0, bz = 0;
    if (Math.abs(det) > 1e-12) {
      const inv = 1 / det;
      // tangent = (e1 * dv2 - e2 * dv1) / det, bitangent = (e2 * du1 - e1 * du2) / det, each as a multiply by 1 / det
      tx = (e1x * dv2 - e2x * dv1) * inv;
      ty = (e1y * dv2 - e2y * dv1) * inv;
      tz = (e1z * dv2 - e2z * dv1) * inv;
      bx = (e2x * du1 - e1x * du2) * inv;
      by = (e2y * du1 - e1y * du2) * inv;
      bz = (e2z * du1 - e1z * du2) * inv;
    }
    // across the normal, then to unit length; the bitangent is cross(normal, tangent) times w
    const along = tx * tx + ty * ty + tz * tz;
    const d = -(tx * nx + ty * ny + tz * nz);
    tx += nx * d;
    ty += ny * d;
    tz += nz * d;
    let w = 1;
    if (along > 0 && tx * tx + ty * ty + tz * tz > 1e-12 * along) {
      [tx, ty, tz] = normalized(tx, ty, tz);
      const cx = ny * tz - nz * ty;
      const cy = nz * tx - nx * tz;
      const cz = nx * ty - ny * tx;
      w = cx * bx + cy * by + cz * bz < 0 ? -1 : 1;
    } else {
      const ax = Math.abs(nx) < 0.9 ? 1 : 0;
      const ay = Math.abs(nx) < 0.9 ? 0 : 1;
      // cross(axis, normal) then normalised
      [tx, ty, tz] = normalized(ay * nz - 0 * ny, 0 * nx - ax * nz, ax * ny - ay * nx);
    }
    for (let k = 0; k < 3; k++) {
      tangents[4 * (t + k)] = tx;
      tangents[4 * (t + k) + 1] = ty;
      tangents[4 * (t + k) + 2] = tz;
      tangents[4 * (t + k) + 3] = w;
    }
  }
  return { uvs, tangents };
}

/**
 * isSloping's grid: each cell takes the lowest point of the triangles over it, and the sloping test counts the cells
 * whose lowest points lie within one band. `box` is the model's footprint and `n` the grid's side. A corner is moved by
 * its part's matrix (THREE's applyMatrix4) where it has one.
 */
export function isSlopingTs(parts: readonly SlopePart[], box: FootprintBox, n: number, rule: SlopeRule): boolean {
  const x0 = box.minX;
  const y0 = box.minY;
  const cw = (box.maxX - x0) / n || 1;
  const ch = (box.maxY - y0) / n || 1;
  const low = new Float64Array(n * n).fill(Infinity);
  const cell = (c: number) => Math.min(n - 1, Math.max(0, Math.floor(c)));
  const vx = [0, 0, 0];
  const vy = [0, 0, 0];
  const vz = [0, 0, 0];
  for (const { pos, index, matrix } of parts) {
    if (!pos) continue;
    const count = index ? index.length : pos.length / 3;
    for (let t = 0; t + 2 < count; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = index ? index[t + k] : t + k;
        let x = pos[3 * i];
        let y = pos[3 * i + 1];
        let z = pos[3 * i + 2];
        if (matrix) {
          const e = matrix;
          const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
          const nx = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
          const ny = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
          const nz = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
          x = nx;
          y = ny;
          z = nz;
        }
        vx[k] = x;
        vy[k] = y;
        vz[k] = z;
      }
      const z = Math.min(vz[0], vz[1], vz[2]);
      const ix0 = cell((Math.min(vx[0], vx[1], vx[2]) - x0) / cw);
      const ix1 = cell((Math.max(vx[0], vx[1], vx[2]) - x0) / cw);
      const iy0 = cell((Math.min(vy[0], vy[1], vy[2]) - y0) / ch);
      const iy1 = cell((Math.max(vy[0], vy[1], vy[2]) - y0) / ch);
      for (let iy = iy0; iy <= iy1; iy++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const c = iy * n + ix;
          if (z < low[c]) low[c] = z;
        }
      }
    }
  }
  const lows = Array.from(low).filter(Number.isFinite).sort((a, b) => a - b);
  if (lows.length < rule.cover * n * n) return false;
  // the most cells whose lowest points lie within one band
  const band = 2 * Math.max(rule.toleranceMm, rule.tolerance * Math.hypot(box.maxX - x0, box.maxY - y0));
  let most = 0;
  for (let i = 0, j = 0; i < lows.length; i++) {
    while (lows[i] - lows[j] > band) j++;
    most = Math.max(most, i - j + 1);
  }
  return most < rule.level * lows.length;
}

/**
 * trianglesOwners' lookup: for each triangle of a face's compacted copy, the index of the run it belongs to (its first
 * corner's vertex over three, looked up in the runs by binary search, as the editor's findRun does, with the last run
 * tried first), or -1. `starts` and `ends` are the runs' first and one-past-last triangles.
 */
export function trianglesRunTs(index: ArrayLike<number> | null, count: number, starts: ArrayLike<number>, ends: ArrayLike<number>): Int32Array {
  const out = new Int32Array(Math.floor(count / 3));
  let last = -1;
  for (let t = 0; t < out.length; t++) {
    const item = Math.floor((index ? index[3 * t] : 3 * t) / 3);
    if (last < 0 || item < starts[last] || item >= ends[last]) last = findRun(starts, ends, item);
    out[t] = last;
  }
  return out;
}

// The routed versions (geom.wasm, module 86, ../rust/src/render_build.rs): one call per face or scene, the *Ts bodies
// above when the module is not in use or the input is not the typed arrays it takes.

/** compactCopyTs, in the module (8601): the copy and its flat normals in one call. */
export function compactCopy(pos: ArrayLike<number>, uv: ArrayLike<number> | null, index: ArrayLike<number> | null, count: number): CompactCopy {
  const routed = pos instanceof Float32Array && (uv === null || uv instanceof Float32Array) && (index === null || index instanceof Uint32Array || index instanceof Uint16Array) && Number.isInteger(count) && count >= 0;
  if (!routed) return compactCopyTs(pos, uv, index, count);
  const out = wasm.call(8601, [pos, uv ?? new Float32Array(0), uv ? 1 : 0, index ?? new Uint32Array(0), index ? 1 : 0, count]);
  if (out === NO_WASM) return compactCopyTs(pos, uv, index, count);
  const [positions, uvs, normals] = out as [Float32Array, Float32Array, Float32Array];
  return { positions, uvs: uv ? uvs : null, normals };
}

/** libraryAttributesTs, in the module (8602). */
export function libraryAttributesOf(pos: ArrayLike<number>, drawn: ArrayLike<number> | null, ownUvs: boolean): LibraryAttributes {
  const routed = pos instanceof Float32Array && pos.length % 3 === 0 && (drawn === null || drawn instanceof Float32Array);
  if (!routed) return libraryAttributesTs(pos, drawn, ownUvs);
  const out = wasm.call(8602, [pos, drawn ?? new Float32Array(0), ownUvs ? 1 : 0]);
  if (out === NO_WASM) return libraryAttributesTs(pos, drawn, ownUvs);
  const [uvs, tangents] = out as [Float32Array, Float32Array];
  return { uvs, tangents };
}

/** isSlopingTs, in the module (8603): the parts flattened into one corner list, one index list and one matrix list. */
export function slopingOf(parts: readonly SlopePart[], box: FootprintBox, n: number, rule: SlopeRule): boolean {
  let posLen = 0;
  let idxLen = 0;
  let routed = Number.isInteger(n) && n >= 1;
  for (const p of parts) {
    if (p.pos !== null) {
      if (!(p.pos instanceof Float32Array) || p.pos.length % 3 !== 0) routed = false;
      else posLen += p.pos.length;
    }
    if (p.index !== null) {
      if (!(p.index instanceof Uint32Array || p.index instanceof Uint16Array)) routed = false;
      else idxLen += p.index.length;
    }
    if (p.matrix !== null && p.matrix.length !== 16) routed = false;
  }
  if (!routed) return isSlopingTs(parts, box, n, rule);
  const pos = new Float32Array(posLen);
  const index = new Uint32Array(idxLen);
  const mats = new Float64Array(16 * parts.length);
  const meta = new Float64Array(8 * parts.length);
  let po = 0;
  let io = 0;
  parts.forEach((p, i) => {
    const m = 8 * i;
    if (p.pos !== null) {
      pos.set(p.pos as Float32Array, po);
      meta[m] = po;
      meta[m + 1] = p.pos.length;
      meta[m + 2] = 1;
      po += p.pos.length;
    }
    if (p.index !== null) {
      index.set(p.index, io);
      meta[m + 3] = io;
      meta[m + 4] = p.index.length;
      meta[m + 5] = 1;
      io += p.index.length;
    }
    if (p.matrix !== null) {
      mats.set(p.matrix, 16 * i);
      meta[m + 6] = 16 * i;
      meta[m + 7] = 1;
    }
  });
  const out = wasm.call(8603, [meta, pos, index, mats, new Float64Array([box.minX, box.minY, box.maxX, box.maxY]), n, new Float64Array([rule.cover, rule.level, rule.tolerance, rule.toleranceMm])]);
  if (out === NO_WASM) return isSlopingTs(parts, box, n, rule);
  return out as boolean;
}

/** trianglesRunTs, in the module (8604). */
export function runsOfTriangles(index: ArrayLike<number> | null, count: number, starts: ArrayLike<number>, ends: ArrayLike<number>): Int32Array {
  const routed = (index === null || index instanceof Uint32Array || index instanceof Uint16Array) && starts instanceof Float64Array && ends instanceof Float64Array && Number.isInteger(count) && count >= 0;
  if (!routed) return trianglesRunTs(index, count, starts, ends);
  const out = wasm.call(8604, [index ?? new Uint32Array(0), index ? 1 : 0, count, starts, ends]);
  if (out === NO_WASM) return trianglesRunTs(index, count, starts, ends);
  return out as Int32Array;
}

/**
 * The distinct runs of a triangle list in order of their first triangle (a run below zero is -1, no run), and each
 * triangle's slot in that list: the scene builder numbers each run's object at its slot, so the numbers come out as its
 * per-triangle loop gives them. Module 86, op 8605.
 */
export function firstRuns(run: Int32Array): { uniq: Int32Array; slot: Int32Array } {
  const out = wasm.call(8605, [run]);
  if (out === NO_WASM) return firstRunsTs(run);
  const o = out as Int32Array;
  const n = o[0] as number;
  return { uniq: o.slice(1, 1 + n), slot: o.slice(1 + n) };
}

export function firstRunsTs(run: Int32Array): { uniq: Int32Array; slot: Int32Array } {
  const slotOf = new Map<number, number>();
  const uniq: number[] = [];
  const slot = new Int32Array(run.length);
  for (let t = 0; t < run.length; t++) {
    const raw = run[t] as number;
    const r = raw < 0 ? -1 : raw;
    let s = slotOf.get(r);
    if (s === undefined) {
      s = uniq.length;
      uniq.push(r);
      slotOf.set(r, s);
    }
    slot[t] = s;
  }
  return { uniq: Int32Array.from(uniq), slot };
}

/** The run that holds `item` by binary search over runs in order, or -1 (findRun's loop). */
function findRun(starts: ArrayLike<number>, ends: ArrayLike<number>, item: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (item < starts[mid]) hi = mid - 1;
    else if (item >= ends[mid]) lo = mid + 1;
    else return mid;
  }
  return -1;
}
