// @rodeo.build/gbxml: reads gbXML, the Green Building XML energy model: each surface and opening as a part of its
// own, with the constructions, layers and window types as property sets. No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { gbxmlSpec } from "./info.ts";
import { decodeGbXml, parseGbXml } from "./read.ts";

export { gbxmlSpec } from "./info.ts";
export { decodeGbXml, parseGbXml } from "./read.ts";

/** The format with its reader: a MeshFile in the file's own length unit, z up. */
export const gbxml: FormatLib<MeshFile> = {
  ...gbxmlSpec,
  read: (bytes) => parseGbXml(decodeGbXml(bytes)),
};
