// @rodeo.build/vox: reads MagicaVoxel models (.vox), versions 150 and 200, placed by their scene graph.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (vox.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib, type MeshModel, type MeshPart } from "@rodeo.build/format";
import { voxSpec } from "./info.ts";
import { readVox as readVoxTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { voxSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/**
 * vox.wasm's model: its parts without faces, and the faces as rectangles, eight numbers each (the part's place, the
 * axis, the direction, the plane's position, then the corner and size). `modelOf` makes the two triangles of each
 * rectangle in read.ts's order, so the model is read.ts's to the bit; the rectangles are what would not pass across.
 */
interface RawModel {
  parts: { name: string; color: MeshPart["color"] }[];
  rects: Float64Array;
  skipped: MeshModel["skipped"];
  frame: MeshModel["frame"];
  warnings?: string[];
}

/** The model read.ts gives, from vox.wasm's (the same keys in the same order, the same numbers). */
export function modelOf(raw: unknown): MeshModel {
  const model = wasm.call(2, raw);
  return model === NO_WASM ? modelOfTs(raw) : (model as MeshModel);
}

/** modelOf in TypeScript (vox.wasm's operation 2 gives the same model). */
export function modelOfTs(raw: unknown): MeshModel {
  const m = raw as RawModel;
  const rows = m.rects;
  // each part's faces are written straight into its flat arrays: two triangles a rectangle, so a part's count is known
  // from the rectangles before any face is made (no array a face)
  const rects = new Uint32Array(m.parts.length);
  for (let o = 0; o < rows.length; o += 8) rects[rows[o]!]! += 1;
  const xyz = m.parts.map((_, i) => new Float64Array(18 * rects[i]!));
  const written = new Uint32Array(m.parts.length);
  const tri = (q: Float64Array, t: number, A: number[], B: number[], C: number[]): void => {
    q[t] = A[0]!;
    q[t + 1] = A[1]!;
    q[t + 2] = A[2]!;
    q[t + 3] = B[0]!;
    q[t + 4] = B[1]!;
    q[t + 5] = B[2]!;
    q[t + 6] = C[0]!;
    q[t + 7] = C[1]!;
    q[t + 8] = C[2]!;
  };
  for (let o = 0; o < rows.length; o += 8) {
    const pi = rows[o]!;
    const q = xyz[pi]!;
    const a = rows[o + 1]!;
    const s = rows[o + 2]!;
    const k = rows[o + 3]!;
    const u = rows[o + 4]!;
    const v = rows[o + 5]!;
    const w = rows[o + 6]!;
    const h = rows[o + 7]!;
    // the corner (uu, vv) on the plane: the axis a is k, b = (a + 1) % 3 is uu, d = (a + 2) % 3 is vv
    const x0 = a === 0 ? k : a === 1 ? v : u;
    const y0 = a === 0 ? u : a === 1 ? k : v;
    const z0 = a === 0 ? v : a === 1 ? u : k;
    const p0 = [x0, y0, z0];
    const p1 = a === 0 ? [k, u + w, v] : a === 1 ? [v, k, u + w] : [u + w, v, k];
    const p2 = a === 0 ? [k, u + w, v + h] : a === 1 ? [v + h, k, u + w] : [u + w, v + h, k];
    const p3 = a === 0 ? [k, u, v + h] : a === 1 ? [v + h, k, u] : [u, v + h, k];
    const t = written[pi]!;
    if (s > 0) {
      tri(q, t, p0, p1, p2);
      tri(q, t + 9, p0, p2, p3);
    } else {
      tri(q, t, p0, p2, p1);
      tri(q, t + 9, p0, p3, p2);
    }
    written[pi] = t + 18;
  }
  // the parts as flatPart gives them: name, xyz, starts (where each face starts, one more at the end), then color
  const parts = m.parts.map((p, i) => {
    const starts = new Uint32Array(2 * rects[i]! + 1);
    for (let j = 0; j < starts.length; j++) starts[j] = 9 * j;
    return { name: p.name, xyz: xyz[i]!, starts, color: p.color };
  });
  return { parts, skipped: m.skipped, frame: m.frame, ...(m.warnings ? { warnings: m.warnings } : {}) } as MeshModel;
}

/** The file's parts: read in vox.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readVox(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>, merge = true): MeshModel {
  const model = merge ? wasm.call(0, [bytes, name]) : wasm.call(1, [bytes, name, merge]);
  return model === NO_WASM ? readVoxTs(bytes, name, files, merge) : modelOf(model);
}

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const vox: FormatLib = {
  ...voxSpec,
  read: (bytes, options) => readVox(bytes, options?.name ?? ""),
};
