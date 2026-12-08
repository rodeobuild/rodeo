// @rodeo.build/i3s: reads Esri I3S scene layer packages (.slpk, a zip of a layer's store): the layer's nodes and their geometry
// (the uncompressed buffers), placed in a local east-north-up frame; it builds on the 3D Tiles reader's placement helpers
// (@rodeo.build/3dtiles). No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { i3sSpec } from "./info.ts";
import { readI3s } from "./read.ts";

export { i3sSpec } from "./info.ts";
export { readI3s } from "./read.ts";

/** I3S: read to a mesh of the layer's nodes. Nothing is written. */
export const i3s: FormatLib<MeshFile> = {
  ...i3sSpec,
  read: (bytes, options) => readI3s(bytes, options?.name ?? ""),
};
