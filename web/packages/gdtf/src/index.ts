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
 * A .gdtf file read in full (see read.ts's parseGdtf). Warm-gated (2026-12-15): once the module's op 0 has run on this
 * page (`wasm.warm(0)`, the warm-up in write.ts, which the editor runs through formatWarm's PACKAGES), the module reads
 * the file; until then the TypeScript does, as the module's first call compiles code and loses (Chromium, cached-module
 * fresh page, ms, TypeScript against module first call then warm: lib_virtual_channel 4.9 KB 1.2 against 4.2 first,
 * 0.3 against 0.3 warm; td_blizzard_tornado 135 KB 1.5 against 4.6 first, 0.7 against 0.7 warm; td_ayrton_ghibli 2.8 MB
 * 11.5 against 11.6 first, 7.7 warm). Its answer is the same fixture to the bit (gdtfWasm.check.ts).
 * The explicit export shadows read.ts's of the same name.
 */
export function parseGdtf(bytes: Uint8Array): GdtfFixture {
  if (wasm.inUse() && wasm.warm(0)) {
    const out = wasm.call(0, [bytes]);
    if (out !== NO_WASM) return out as GdtfFixture;
  }
  return parseGdtfTs(bytes);
}

/**
 * An XML document's element tree (see read.ts's parseXml). TypeScript only (2026-12-15): op 1 loses warm at every size
 * measured (Chromium: a description.xml of 1 channel 0.29 against 1.99 first, 23 against 67 µs warm; 512 channels 3.3
 * against 11.3 first, 1,778 against 4,389 µs warm), so it does not go to the module.
 */
export function parseXml(xml: string): XmlElement {
  return parseXmlTs(xml);
}

/** The format with its reader: the fixture's mesh (its 3D look), the file read in full by `parseGdtf`. */
export const gdtf: FormatLib<MeshFile> = {
  ...gdtfSpec,
  read: (bytes) => parseGdtf(bytes).mesh,
};
