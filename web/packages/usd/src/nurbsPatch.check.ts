// Checks the USD reader's NurbsPatch under Node. Run from web/:
//   npx tsx packages/usd/src/nurbsPatch.check.ts
// A weighted 4 x 4 cubic patch (the points and weights of a sample) is tessellated into its
// surface, not counted as left out: 8 x 8 quads of 2 triangles (one knot span each way, 8 samples), its corners on its first and
// last control points, inside the control hull, and its weights pull it towards the heavy points.
// A patch whose points do not fit its counts is left out and counted.

import { differ, faceCount, facesOf } from "@rodeo.build/format";
import { parseUsda } from "./read.ts";
import { parseUsda as parseUsdaWasm } from "./index.ts";
import { wasm } from "./wasm.ts";
import { readFileSync } from "node:fs";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) < tol;

const patch = (points: string, weights: string, extra = ""): string => `#usda 1.0
def Xform "World"
{
    def NurbsPatch "WeightedPatch"
    {
        int uVertexCount = 4
        int vVertexCount = 4
        int uOrder = 4
        int vOrder = 4
        double[] uKnots = [0, 0, 0, 0, 1, 1, 1, 1]
        double[] vKnots = [0, 0, 0, 0, 1, 1, 1, 1]
        double2 uRange = (0, 1)
        double2 vRange = (0, 1)
        ${extra}
        point3f[] points = [${points}]
        double[] pointWeights = [${weights}]
    }
}
`;
const POINTS = [
  "(-1.5, -0.8, -0.8), (-0.5, -0.8, -1.0), (0.5, -0.8, -1.0), (1.5, -0.8, -0.8)",
  "(-1.5, -0.25, -0.3), (-0.5, -0.15, 0.55), (0.5, -0.15, 0.55), (1.5, -0.25, -0.3)",
  "(-1.5, 0.35, 0.25), (-0.5, 0.45, 0.85), (0.5, 0.45, 0.85), (1.5, 0.35, 0.25)",
  "(-1.5, 0.9, -0.4), (-0.5, 0.9, -0.1), (0.5, 0.9, -0.1), (1.5, 0.9, -0.4)",
].join(", ");
const WEIGHTS = "1, 1, 1, 1, 1, 2.5, 2.5, 1, 1, 2.5, 2.5, 1, 1, 1, 1, 1";

const back = parseUsda(patch(POINTS, WEIGHTS));
check(!back.skipped.surface, "a NurbsPatch is not counted as a surface left out");
check(back.parts.length === 1, "one part for the patch");
// every corner of every triangle, as [x, y, z]
const cornersOf = (f: typeof back): number[][] => (f.parts[0] ? facesOf(f.parts[0]) : []).flatMap((tri) => [0, 1, 2].map((i) => [tri[3 * i], tri[3 * i + 1], tri[3 * i + 2]]));
const triangles = back.parts[0] ? faceCount(back.parts[0]) : 0;
check(triangles === 2 * 8 * 8, `8 x 8 quads of two triangles (got ${triangles})`);
const corners = cornersOf(back);
const hit = (x: number, y: number, z: number): boolean => corners.some((c) => near(c[0], x) && near(c[1], y) && near(c[2], z));
check(hit(-1.5, -0.8, -0.8), "the surface starts on its first control point");
check(hit(1.5, 0.9, -0.4), "and ends on its last");
check(corners.every((c) => Math.abs(c[0]) <= 1.5 + 1e-9 && c[1] >= -0.8 - 1e-9 && c[1] <= 0.9 + 1e-9 && c[2] >= -1.0 - 1e-9 && c[2] <= 0.85 + 1e-9), "every corner lies inside the control points' box");

// the heavy points pull the surface towards them: the nearest corner to the heavy point is nearer with weights
const plain = parseUsda(patch(POINTS, Array(16).fill("1").join(", ")));
const nearest = (f: typeof back): number => Math.min(...cornersOf(f).map((c) => Math.hypot(c[0] + 0.5, c[1] - 0.45, c[2] - 0.85)));
check(nearest(back) < nearest(plain) - 0.01, `the weights draw the surface nearer the heavy point (${nearest(back).toFixed(3)} against ${nearest(plain).toFixed(3)} unweighted)`);

// points that do not fit the counts are left out and counted
const bad = parseUsda(patch(POINTS.split(", ").slice(0, 45).join(", "), WEIGHTS));
check(bad.parts.length === 0 && Object.values(bad.skipped).reduce((a, b) => a + b, 0) === 1, "a patch whose points do not fit its counts is left out and counted");

// usd.wasm (the Rust port of the same tessellation) reads the same patches, to the bit
const bytes = readFileSync(new URL("../usd.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "usd.wasm starts");
for (const [label, text] of [["the weighted patch", patch(POINTS, WEIGHTS)], ["the plain patch", patch(POINTS, Array(16).fill("1").join(", "))], ["the bad patch", patch(POINTS.split(", ").slice(0, 45).join(", "), WEIGHTS)], ["an empty patch", `#usda 1.0\ndef NurbsPatch "S" { }\n`]] as const) {
  const ts = parseUsda(text as string);
  const rs = parseUsdaWasm(text as string);
  const d = differ(ts, rs);
  check(d === "", `${label}: usd.wasm and the TypeScript read give the same parts, to the bit${d ? ` (${d.slice(0, 120)})` : ""}`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
