// @rodeo.build/vwplugin: reads Vectorworks plug-in files (.vsm menu commands, .vst tools, .vso objects) made with the
// Plug-in Manager: the name, category, parameters with their types, defaults and choices, display names, icon and
// script. Plug-ins built with the SDK (.vlb) are compiled code and are refused. No DOM and no Node APIs. Its reader is
// also in Rust (vwplugin.wasm), which gives the same plug-in once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { vwpluginSpec } from "./info.ts";
import { readVwPlugin as readVwPluginTs, type VwPlugin } from "./read.ts";
import { wasm } from "./wasm.ts";

export { vwpluginSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/**
 * Reads a plug-in file: in vwplugin.wasm when `wasm` has the module, else in TypeScript; the same plug-in either way.
 * Throws the same message either way when the bytes are not a plug-in file.
 */
export function readVwPlugin(bytes: Uint8Array): VwPlugin {
  const plugin = wasm.call(0, [bytes]);
  return plugin === NO_WASM ? readVwPluginTs(bytes) : (plugin as VwPlugin);
}

/** The format with its reader: the plug-in's name, kind, script and parameters, from the file's bytes. */
export const vwplugin: FormatLib<VwPlugin, never> = {
  ...vwpluginSpec,
  read: (bytes) => readVwPlugin(bytes),
};
