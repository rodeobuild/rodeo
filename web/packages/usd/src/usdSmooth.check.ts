// USD subdivision surfaces, on small files made up here: read.ts and usd.wasm subdivide them the same, and only a mesh
// that says catmullClark. Run from web/: npx tsx packages/usd/src/usdSmooth.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { parseUsd as parseUsdTs } from "./read.ts";
import { wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../usd.wasm", import.meta.url)));

function read(text: string, what: string): ReturnType<typeof parseUsdTs> {
  const file = new TextEncoder().encode(text);
  const ts = parseUsdTs(file);
  const d = differ(wasm.strict(0, [file]), ts);
  check(!d, `${what}: the module reads it as the TypeScript does${d ? ` (${d})` : ""}`);
  return ts;
}

// a cube of side 2, y up, in metres
const cube = (extra: string): string => `#usda 1.0
(
    upAxis = "Y"
    metersPerUnit = 1
)
def Mesh "Cube"
{
    int[] faceVertexCounts = [4, 4, 4, 4, 4, 4]
    int[] faceVertexIndices = [0, 3, 2, 1, 4, 5, 6, 7, 0, 1, 5, 4, 2, 3, 7, 6, 1, 2, 6, 5, 0, 4, 7, 3]
    point3f[] points = [(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]
${extra}}
`;

const facesOf = (m: ReturnType<typeof parseUsdTs>): number => m.parts.reduce((n, p) => n + p.starts.length - 1, 0);
// how far the farthest corner is from the middle, along x
const reach = (m: ReturnType<typeof parseUsdTs>): number => Math.max(...m.parts.flatMap((p) => Array.from(p.xyz).filter((_, k) => k % 3 === 0)));
const has = (m: ReturnType<typeof parseUsdTs>, v: number): boolean =>
  m.parts.some((p) => {
    for (let k = 0; k < p.xyz.length; k += 3) if (Math.abs(p.xyz[k] - v) + Math.abs(p.xyz[k + 1] - v) + Math.abs(p.xyz[k + 2] - v) < 1e-9) return true;
    return false;
  });

{
  const m = read(cube('    uniform token subdivisionScheme = "catmullClark"\n'), "a catmullClark cube");
  // level 2 puts the corner at 55/108
  check(facesOf(m) === 96 && has(m, 55 / 108), `96 faces, its corner at 55/108 (${facesOf(m)})`);
}
for (const [what, line] of [
  ["that leaves the scheme out", ""],
  ['with scheme "none"', '    uniform token subdivisionScheme = "none"\n'],
] as const) {
  const m = read(cube(line), `a cube ${what}`);
  check(facesOf(m) === 6 && reach(m) === 1, `stays its polygons (${facesOf(m)})`);
}
{
  const ring = "    uniform token subdivisionScheme = \"catmullClark\"\n    int[] creaseIndices = [0, 1, 2, 3, 0]\n    int[] creaseLengths = [5]\n    float[] creaseSharpnesses = [10]\n";
  const m = read(cube(ring), "a cube creased round one face");
  check(has(m, -1) === false && m.parts.some((p) => Array.from({ length: p.xyz.length / 3 }, (_, k) => k).some((k) => p.xyz[3 * k + 2] === -1)), "keeps that face flat where it was");
  const corner = read(cube('    uniform token subdivisionScheme = "catmullClark"\n    int[] cornerIndices = [6]\n    float[] cornerSharpnesses = [10]\n'), "a cube with a sharp corner");
  check(has(corner, 1) && !has(corner, -1), "keeps that corner alone");
}
{
  // a GeomSubset names a face of the mesh: its sixteen pieces go with it
  const subset = `    uniform token subdivisionScheme = "catmullClark"
    def GeomSubset "one"
    {
        uniform token familyName = "materialBind"
        int[] indices = [1]
    }
`;
  const m = read(cube(subset), "a smoothed cube with a subset");
  const counts = m.parts.map((p) => p.starts.length - 1);
  check(counts.join(",") === "16,80", `16 faces in the subset and 80 in the rest (${counts})`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
