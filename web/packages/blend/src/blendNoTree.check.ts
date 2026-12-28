// Checks a .blend from before the node editor (its material has no node tree, so Material.nodetree is not in its layout)
// reads, with its meshes, rather than refused as "its layout has no Material.nodetree". The file is not in the repo: set
// BLEND_NO_TREE to a 2.41-era .blend (assimp's test models-nonbsd/BLEND/fleurOptonl.blend is one, BSD). Without it the check
// says so and passes. Run from web/: BLEND_NO_TREE=/path/to.blend npx tsx packages/blend/src/blendNoTree.check.ts </dev/null

import { readFileSync, existsSync } from "node:fs";
import { differ, faceCount } from "@rodeo.build/format";
import { parseBlend } from "./read.ts";
import { parseBlend as parseBlendWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

const path = process.env.BLEND_NO_TREE;
if (!path || !existsSync(path)) {
  console.log("skipped: BLEND_NO_TREE is not set to a file");
  process.exit(0);
}
let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const m = parseBlend(new Uint8Array(readFileSync(path)));
const tris = m.parts.reduce((a, p) => a + faceCount(p), 0);
check(m.parts.length > 0 && tris > 0, `the file reads with its meshes (${m.parts.length} parts, ${tris} triangles)`);
check(m.parts.every((p) => !p.color || (p.color.r >= 0 && p.color.r <= 1)), "each part's colour, where it has one, is 0..1 (its viewport colour)");
// blend.wasm reads the same file to the bit
await wasm.use(readFileSync(new URL("../blend.wasm", import.meta.url)));
check(differ(m, parseBlendWasm(new Uint8Array(readFileSync(path)))) === "", "blend.wasm gives the same model as the TypeScript");

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
