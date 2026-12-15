// @rodeo.build/tekla: reads Tekla Structures model databases (.db1) of internal format 8.95: the steel members (beams, columns,
// braces, angles, channels, tubes, bars and plates) swept from their frames with their standard sections, in millimetres, z up;
// the bolts, welds, rebar, concrete and contour objects are counted, not drawn. Other internal formats are refused by name.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (tekla.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { teklaSpec } from "./info.ts";
import { readTekla as readTeklaTs } from "./read.ts";
import { readTeklaContainer as readTeklaContainerTs, type TeklaContainer } from "./tekla-container.ts";
import { teklaSection as teklaSectionTs, type TeklaSection } from "./tekla-profile.ts";
import { wasm } from "./wasm.ts";

export { teklaSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A .db1 as its MeshFile of members: read in tekla.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readTekla(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? readTeklaTs(bytes, name) : (flatWasmModel(model as MeshFile));
}

/** A .db1's container (its header and tables), read in tekla.wasm when `wasm` has the module, else in TypeScript. */
export function readTeklaContainer(bytes: Uint8Array): TeklaContainer {
  const c = wasm.call(1, [bytes]);
  return c === NO_WASM ? readTeklaContainerTs(bytes) : (c as TeklaContainer);
}

/** A profile string's section, read in tekla.wasm when `wasm` has the module, else in TypeScript. */
export function teklaSection(profile: string): TeklaSection | null {
  const s = wasm.call(2, [profile]);
  return s === NO_WASM ? teklaSectionTs(profile) : (s as TeklaSection | null);
}

/** The format with its reader: a .db1 as its MeshFile of members. */
export const tekla: FormatLib<MeshFile> = {
  ...teklaSpec,
  read: (bytes, options) => readTekla(bytes, options?.name ?? ""),
};
