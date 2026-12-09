// @rodeo.build/gdtf: reads GDTF lighting fixture files (.gdtf): the fixture's modes, DMX channels, geometry, beams, power
// and weight, and its 3D look from the 3DS and glTF models it names; writes the GDTF an MVR export carries (the writer's
// functions are exported, the format's FormatLib has no writer since no version is written on its own). No DOM and no
// Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { gdtfSpec } from "./info.ts";
import { parseGdtf as parseGdtfTs, parseXml as parseXmlTs, type GdtfFixture, type XmlElement } from "./read.ts";
import { wasm } from "./wasm.ts";

export { gdtfSpec } from "./info.ts";
export * from "./read.ts";
export * from "./write.ts";
export { wasm } from "./wasm.ts";

/**
 * A .gdtf file read in full (see read.ts's parseGdtf): the module's once a program hands it over (wasm.ts), else the
 * TypeScript's. The explicit export shadows read.ts's of the same name.
 */
export function parseGdtf(bytes: Uint8Array): GdtfFixture {
  const fixture = wasm.call(0, [bytes]);
  return fixture === NO_WASM ? parseGdtfTs(bytes) : (fixture as GdtfFixture);
}

/** An XML document's element tree (see read.ts's parseXml), from the module or the TypeScript as parseGdtf's. */
export function parseXml(xml: string): XmlElement {
  const el = wasm.call(1, [xml]);
  return el === NO_WASM ? parseXmlTs(xml) : (el as XmlElement);
}

/** The format with its reader: the fixture's mesh (its 3D look), the file read in full by `parseGdtf`. */
export const gdtf: FormatLib<MeshFile> = {
  ...gdtfSpec,
  read: (bytes) => parseGdtf(bytes).mesh,
};
