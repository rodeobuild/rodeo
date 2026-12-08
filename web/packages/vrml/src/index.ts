// @rodeo.build/vrml: reads VRML 1.0 and 97 and X3D (XML and classic text), gzipped or not: shapes placed through their
// transforms, colours, textures, lines and points, PROTOs expanded and Inline files read when given.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { vrmlSpec } from "./info.ts";
import { parseVrml } from "./read.ts";

export { vrmlSpec } from "./info.ts";
export { parseVrml } from "./read.ts";

/** The format with its reader (a MeshModel of the scene's shapes, with its tree). */
export const vrml: FormatLib = {
  ...vrmlSpec,
  read: (bytes, options) => parseVrml(bytes, options?.files, options?.name ?? ""),
};
