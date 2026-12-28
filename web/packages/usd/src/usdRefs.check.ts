// Checks USD references to another file of the picks, by name or by base name (a reference "./part.usda" in a file that
// came with part.usda beside it). Without the other file the reference is missing and named (missingFiles). Made up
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
check(alone.missingFiles?.length === 1 && alone.skipped["reference to another file"] === 1, `with no file beside it, the reference is missing and named (${JSON.stringify(alone.missingFiles)})`);
check(tris(alone) === 0, "and nothing is drawn from it");

const named = parseUsd(enc(MAIN), new Map([["part.usda", enc(PART)]]));
check(tris(named) === 1, "the reference reads the picked file of its name (one triangle)");
check(named.missingFiles === undefined && named.skipped["reference to another file"] === undefined, "and nothing is reported missing");

const byFolder = parseUsd(enc(MAIN), new Map([["/somewhere/Parts/PART.usda", enc(PART)]]));
check(tris(byFolder) === 1, "a picked file in another folder is found by its base name, without case");

// a picture beside the file, and a layer that itself names one more
const LOOK = (file: string) => `#usda 1.0
def Mesh "Tri"
{
    int[] faceVertexCounts = [3]
    int[] faceVertexIndices = [0, 1, 2]
    point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
    texCoord2f[] primvars:st = [(0, 0), (1, 0), (0, 1)] ( interpolation = "vertex" )
    rel material:binding = </Look>
}
def Material "Look"
{
    token outputs:surface.connect = </Look/S.outputs:surface>
    def Shader "S"
    {
        uniform token info:id = "UsdPreviewSurface"
        color3f inputs:diffuseColor.connect = </Look/T.outputs:rgb>
        token outputs:surface
    }
    def Shader "T"
    {
        uniform token info:id = "UsdUVTexture"
        asset inputs:file = @${file}@
        float3 outputs:rgb
    }
}
`;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const bare = parseUsd(enc(LOOK("./textures/brick.png")));
check(JSON.stringify(bare.missingFiles) === '["textures/brick.png"]' && !bare.textures?.length, `a picture that isn't there is named (${JSON.stringify(bare.missingFiles)})`);
const dressed = parseUsd(enc(LOOK("./textures/brick.png")), new Map([["brick.png", PNG]]));
check(dressed.missingFiles === undefined && dressed.textures?.length === 1, "and is on the model when it is");
const NEXT = MAIN.replace("part.usda", "middle.usda").replace("</Part>", "</Root>");
const between = parseUsd(enc(NEXT), new Map([["middle.usda", enc(MAIN)]]));
check(JSON.stringify(between.missingFiles) === '["./part.usda"]', `a layer that a layer names is asked for in turn (${JSON.stringify(between.missingFiles)})`);
check(tris(parseUsd(enc(NEXT), new Map([["middle.usda", enc(MAIN)], ["part.usda", enc(PART)]]))) === 1, "and read when it is there");
check(tris(parseUsd(enc(MAIN.replace("part.usda", "main.usda").replace("</Part>", "</Root>")), new Map([["main.usda", enc(MAIN.replace("part.usda", "main.usda").replace("</Part>", "</Root>"))]]))) === 0, "a file that references itself ends");

// the same reads through usd.wasm, which must give the same model to the bit
await wasm.use(readFileSync(new URL("../usd.wasm", import.meta.url)));
for (const [label, files] of [["no file", undefined], ["by name", new Map([["part.usda", enc(PART)]])], ["by base name", new Map([["/somewhere/Parts/PART.usda", enc(PART)]])]] as const) {
  check(differ(parseUsd(enc(MAIN), files), parseUsdWasm(enc(MAIN), files)) === "", `usd.wasm gives the same model as the TypeScript (${label})`);
}
for (const files of [undefined, new Map([["brick.png", PNG]])]) {
  const text = enc(LOOK("./textures/brick.png"));
  check(differ(parseUsd(text, files), parseUsdWasm(text, files)) === "", `and the same picture (${files ? "there" : "not there"})`);
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
