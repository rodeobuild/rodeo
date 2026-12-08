// @rodeo.build/directx: reads DirectX .x meshes, text and binary, with their frames, materials and textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { directxSpec } from "./info.ts";
import { readDirectX } from "./read.ts";

export { directxSpec } from "./info.ts";
export { readDirectX } from "./read.ts";

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const directx: FormatLib = {
  ...directxSpec,
  read: (bytes, options) => readDirectX(bytes, options?.name ?? "", options?.files),
};
