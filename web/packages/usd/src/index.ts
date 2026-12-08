// @rodeo.build/usd: reads and writes USD, Pixar's Universal Scene Description: a text or binary layer (.usda, .usdc), or a .usdz
// package, read; a .usdz package of the drawing's 3D written. No DOM and no Node APIs: it runs the same in a browser, a worker,
// Node, Deno or Bun.

import type { FormatLib, WriteOptions } from "@rodeo.build/format";
import { encodeParts } from "@rodeo.build/codecs";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { usdSpec } from "./info.ts";
import { parseUsd, type UsdFile } from "./read.ts";
import { usdScene, usdzPackage } from "./write.ts";

export { usdSpec } from "./info.ts";
export { parseUsd, parseUsda, type UsdFile } from "./read.ts";
export { usdIdent, usdScene, usdzPackage, type UsdOptions, type UsdOrganization, type UsdScene } from "./write.ts";

/** A writer option: the name the package's layer takes (the file's base name), default "Rodeo". */
export interface UsdWriteOptions extends WriteOptions {
  readonly title?: string;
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
