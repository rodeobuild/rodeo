// @rodeo.build/landxml: reads LandXML, the survey and road-design exchange format: TIN surfaces as meshes, alignments,
// their profiles, parcels and plan features, points and survey lines. No DOM and no Node APIs. Its reader is also in
// Rust (landxml.wasm), which reads the same MeshFile faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { landxmlSpec } from "./info.ts";
import { parseLandXml as parseLandXmlTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { landxmlSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** Whether a string holds no unpaired surrogate: the module takes its text as UTF-8, so other text is read in TypeScript. */
const wellFormed = (text: string): boolean => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

/** A LandXML file's MeshFile: read in landxml.wasm when `wasm` has the module, else in TypeScript; the same MeshFile either way. */
export function parseLandXml(text: string): MeshFile {
  const model = wellFormed(text) ? wasm.call(0, [text]) : NO_WASM;
  return model === NO_WASM ? parseLandXmlTs(text) : (flatWasmModel(model as MeshFile));
}

/** The format with its reader: a MeshFile in the file's own units (frame.mm says the size of one). */
export const landxml: FormatLib<MeshFile> = {
  ...landxmlSpec,
  read: (bytes) => parseLandXml(new TextDecoder().decode(bytes)),
};
