// @rodeo.build/i3s: reads Esri I3S scene layer packages (.slpk, a zip of a layer's store): the layer's nodes and their geometry
// (the uncompressed buffers, or Draco ones where a node has only those), placed in a local east-north-up frame; it builds on the 3D Tiles reader's placement helpers
// (@rodeo.build/3dtiles). No DOM and no Node APIs. Its reader is also in Rust (i3s.wasm), which reads the same package once
// handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { decodeDraco, dracoLoaded, loadDraco } from "@rodeo.build/gltf";
import { i3sSpec } from "./info.ts";
import { readI3s as readI3sTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { i3sSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A Scene Layer Package as a MeshFile, read in i3s.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readI3s(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? readI3sTs(bytes, name) : (model as MeshFile);
}

/**
 * readI3s, and a layer with Draco-only nodes read again with the Draco decoder started: `draco` is where a browser program
 * serves draco3d's draco_decoder.wasm (its URL), and is left out under Node.
 */
export async function readI3sFile(bytes: Uint8Array, name: string, draco?: string): Promise<MeshFile> {
  const DRACO = /Draco-compressed node/;
  try {
    const first = readI3s(bytes, name);
    if (!Object.keys(first.skipped ?? {}).some((k) => DRACO.test(k))) return first;
  } catch (e) {
    if (!(e instanceof Error) || !DRACO.test(e.message)) throw e;
  }
  await loadDraco(draco);
  return readI3sTs(bytes, name, dracoCorners);
}

/** A Draco mesh's corners, three a triangle, as the uncompressed buffer has them; null when it can't be decoded. */
function dracoCorners(packed: Uint8Array): Float32Array | null {
  if (!dracoLoaded()) return null;
  try {
    const { triangles, attributes } = decodeDraco(packed, ["position"]);
    if (!attributes[0]) return null;
    const at = new Float32Array(attributes[0].buffer);
    const out = new Float32Array(triangles.length * 3);
    triangles.forEach((v, k) => out.set(at.subarray(v * 3, v * 3 + 3), k * 3));
    return out;
  } catch {
    return null;
  }
}

/** I3S: read to a mesh of the layer's nodes. Nothing is written. */
export const i3s: FormatLib<MeshFile> = {
  ...i3sSpec,
  read: (bytes, options) => readI3s(bytes, options?.name ?? ""),
};
