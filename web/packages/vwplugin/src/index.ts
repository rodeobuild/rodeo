// @rodeo.build/vwplugin: reads Vectorworks plug-in files (.vsm menu commands, .vst tools, .vso objects) made with the
// Plug-in Manager: the name, category, parameters with their types, defaults and choices, display names, icon and
// script. Plug-ins built with the SDK (.vlb) are compiled code and are refused. No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import { vwpluginSpec } from "./info.ts";
import { readVwPlugin, type VwPlugin } from "./read.ts";

export { vwpluginSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: the plug-in's name, kind, script and parameters, from the file's bytes. */
export const vwplugin: FormatLib<VwPlugin, never> = {
  ...vwpluginSpec,
  read: (bytes) => readVwPlugin(bytes),
};
