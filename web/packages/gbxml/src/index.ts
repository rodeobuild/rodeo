// @rodeo.build/gbxml: reads gbXML, the Green Building XML energy model: each surface and opening as a part of its
// own, with the constructions, layers and window types as property sets. No DOM and no Node APIs.

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { gbxmlSpec } from "./info.ts";
import { decodeGbXml as decodeGbXmlTs, parseGbXml as parseGbXmlTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { gbxmlSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** The text of a gbXML file's bytes, decoded in gbxml.wasm when `wasm` has the module, else in TypeScript. */
export function decodeGbXml(bytes: Uint8Array): string {
  const text = wasm.call(0, [bytes]);
  return text === NO_WASM ? decodeGbXmlTs(bytes) : (text as string);
}

/** A gbXML file's MeshFile, read in gbxml.wasm when `wasm` has the module (and the text has no unpaired surrogate),
 * else in TypeScript; the same either way. */
export function parseGbXml(text: string): MeshFile {
  const file = wasm.call(1, [text]);
  return file === NO_WASM ? parseGbXmlTs(text) : (flatWasmModel(file as MeshFile));
}

/** The format with its reader: a MeshFile in the file's own length unit, z up. */
export const gbxml: FormatLib<MeshFile> = {
  ...gbxmlSpec,
  read: (bytes) => parseGbXml(decodeGbXml(bytes)),
};
