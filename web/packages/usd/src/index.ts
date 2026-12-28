// @rodeo.build/usd: reads and writes USD, Pixar's Universal Scene Description: a text or binary layer (.usda, .usdc), or a .usdz
// package, read; a .usdz package of the drawing's 3D written. No DOM and no Node APIs: it runs the same in a browser, a worker,
// Node, Deno or Bun. Its reader is also in Rust (usd.wasm), which reads the same parts faster once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib, type WriteOptions } from "@rodeo.build/format";
import { encodeParts } from "@rodeo.build/codecs";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { usdSpec } from "./info.ts";
import { parseUsd as parseUsdTs, parseUsda as parseUsdaTs, type UsdFile } from "./read.ts";
import { wasm } from "./wasm.ts";
import { usdScene, usdzPackage } from "./write.ts";

export { usdSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { UsdFile } from "./read.ts";
export { usdIdent, usdScene, usdzPackage, type UsdOptions, type UsdOrganization, type UsdScene } from "./write.ts";
export { layerBoxes, meshExtents, sceneGroup, unionOf, type ScenePart, type SceneGroup, type Vec3 } from "./sceneMaths.ts";

/** A writer option: the name the package's layer takes (the file's base name), default "Rodeo". */
export interface UsdWriteOptions extends WriteOptions {
  readonly title?: string;
}

/** A .usd, .usda, .usdc or .usdz file's bytes as parts: read in usd.wasm when `wasm` has the module, else in TypeScript; the same either way. `files` are the other picked files a reference may name. */
export function parseUsd(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>): UsdFile {
  const file = wasm.call(0, [bytes, files]);
  return file === NO_WASM ? parseUsdTs(bytes, files) : (file as UsdFile);
}

/** A text layer as parts. A layer whose files come from `asset` is read in TypeScript, which is the only one that takes them. */
export function parseUsda(text: string, asset?: (name: string) => Uint8Array | undefined): UsdFile {
  if (asset) return parseUsdaTs(text, asset);
  const file = wasm.call(1, [text]);
  return file === NO_WASM ? parseUsdaTs(text) : (file as UsdFile);
}

/** The format with its reader (a .usd, .usda, .usdc or .usdz file, as a MeshFile of its prims) and writer (a .usdz package of the drawing's 3D, every layer). */
export const usd: FormatLib<UsdFile, VwxDocument> = {
  ...usdSpec,
  read: (bytes) => parseUsd(bytes),
  write: (doc, options?: UsdWriteOptions) => {
    const title = options?.title ?? "Rodeo";
    const scene = usdScene(doc, doc.model3d(), { organization: "layer", combine: false, records: true, textures: true }, title);
    return usdzPackage([[`${title}.usda`, encodeParts(scene.parts)], ...scene.files]);
  },
};
