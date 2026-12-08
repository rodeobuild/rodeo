// @rodeo.build/alembic: reads Alembic (.abc) Ogawa archives: polygon meshes and subdivision cages placed by their transforms,
// at the first frame.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { alembicSpec } from "./info.ts";
import { readAbc } from "./read.ts";

export { alembicSpec } from "./info.ts";
export { readAbc, readAbcInfo, type AbcInfo, type AbcRead } from "./read.ts";

/** The format with its reader (a MeshModel of the archive's meshes at its first frame). */
export const alembic: FormatLib = {
  ...alembicSpec,
  read: (bytes, options) => readAbc(bytes, options?.name ?? ""),
};
