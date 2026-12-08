// @rodeo.build/landxml: reads LandXML, the survey and road-design exchange format: TIN surfaces as meshes, alignments,
// their profiles, parcels and plan features, points and survey lines. No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { landxmlSpec } from "./info.ts";
import { parseLandXml } from "./read.ts";

export { landxmlSpec } from "./info.ts";
export { parseLandXml } from "./read.ts";

/** The format with its reader: a MeshFile in the file's own units (frame.mm says the size of one). */
export const landxml: FormatLib<MeshFile> = {
  ...landxmlSpec,
  read: (bytes) => parseLandXml(new TextDecoder().decode(bytes)),
};
