// Checks USD references to another file of the picks, by name or by base name (a reference "./part.usda" in a file that
// came with part.usda beside it). Without the other file the reference is missing and named (missingReferences). Made up
// in code. Run from web/: npx tsx packages/usd/src/usdRefs.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, faceCount } from "@rodeo.build/format";
import { parseUsd } from "./read.ts";
import { parseUsd as parseUsdWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const enc = (s: string) => new TextEncoder().encode(s);
const PART = `#usda 1.0
def Xform "Part"
{
    def Mesh "Tri"
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
    }
}
`;
const MAIN = `#usda 1.0
(
    defaultPrim = "Root"
)
def Xform "Root" (
    references = @./part.usda@</Part>
)
{
}
`;
const tris = (f: ReturnType<typeof parseUsd>) => (f.parts.length ? f.parts : f.tree?.top.parts ?? []).reduce((a, p) => a + faceCount(p), 0);

const alone = parseUsd(enc(MAIN));
check(alone.missingReferences?.length === 1 && alone.skipped["reference to another file"] === 1, `with no file beside it, the reference is missing and named (${JSON.stringify(alone.missingReferences)})`);
check(tris(alone) === 0, "and nothing is drawn from it");

const named = parseUsd(enc(MAIN), new Map([["part.usda", enc(PART)]]));
check(tris(named) === 1, "the reference reads the picked file of its name (one triangle)");
check(named.missingReferences === undefined && named.skipped["reference to another file"] === undefined, "and nothing is reported missing");

const byFolder = parseUsd(enc(MAIN), new Map([["/somewhere/Parts/PART.usda", enc(PART)]]));
check(tris(byFolder) === 1, "a picked file in another folder is found by its base name, without case");

// the same reads through usd.wasm, which must give the same model to the bit
await wasm.use(readFileSync(new URL("../usd.wasm", import.meta.url)));
for (const [label, files] of [["no file", undefined], ["by name", new Map([["part.usda", enc(PART)]])], ["by base name", new Map([["/somewhere/Parts/PART.usda", enc(PART)]])]] as const) {
  check(differ(parseUsd(enc(MAIN), files), parseUsdWasm(enc(MAIN), files)) === "", `usd.wasm gives the same model as the TypeScript (${label})`);
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
