// Checks the OFF reader under Node. Run from web/:
//   npx tsx packages/off/src/off.check.ts </dev/null
// Builds small OFF texts in code (a unit cube, the COFF, NOFF, STOFF and 4OFF variants, a concave pentagon, a bad index)
// and checks counts, bounds, colours and the errors. With OFF_SAMPLES set (default: ~/Desktop/openvwx-scratch/version-samples/off), every .off in it is read and a row printed: parts, triangles, bounds, skipped.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readOff } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;
const enc = (s: string) => new TextEncoder().encode(s);
const triCount = (r: MeshModel) => r.parts.reduce((a, p) => a + faceCount(p), 0);
function bounds(r: MeshModel): [number, number][] {
  return [0, 1, 2].map((ax) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of r.parts) for (const f of facesOf(p)) for (let i = ax; i < f.length; i += 3) {
      lo = Math.min(lo, f[i]!);
      hi = Math.max(hi, f[i]!);
    }
    return [lo, hi];
  });
}
const CUBE = `OFF
8 6 0
-0.5 -0.5 0.5
0.5 -0.5 0.5
-0.5 0.5 0.5
0.5 0.5 0.5
-0.5 0.5 -0.5
0.5 0.5 -0.5
-0.5 -0.5 -0.5
0.5 -0.5 -0.5
4 0 1 3 2
4 2 3 5 4
4 4 5 7 6
4 6 7 1 0
4 1 7 5 3
4 6 0 2 4
`;

// 1. the cube: 6 quads, 12 triangles, bounds 1 unit wide, no colour, no skipped
const cube = readOff(enc(CUBE), "cube");
check(cube.parts.length === 1 && triCount(cube) === 12, `cube: 1 part, 12 triangles (got ${cube.parts.length}, ${triCount(cube)})`);
check(bounds(cube).every(([lo, hi]) => near(lo, -0.5) && near(hi, 0.5)), "cube: bounds -0.5..0.5 on each axis");
check(cube.parts[0]!.color === undefined && Object.keys(cube.skipped).length === 0, "cube: no colour, nothing skipped");
check(cube.frame === undefined, "cube: frame left unset (OFF has no units)");

// 2. header with comments, and a COFF with two colours (0..1 and 0..255)
const coff2 = readOff(enc(`# a comment\nCOFF\n4 2 0\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n3 0 1 2 1 0 0\n3 0 1 3 0 255 0\n`), "coff2");
check(coff2.parts.length === 2, `COFF: two colour parts (got ${coff2.parts.length})`);
const c0 = coff2.parts.find((p) => p.color && p.color.r === 1)?.color;
const c1 = coff2.parts.find((p) => p.color && p.color.g === 1)?.color;
check(!!c0 && near(c0.r, 1) && near(c0.g, 0), "COFF: 0..1 colour read as is (red)");
check(!!c1 && near(c1.g, 1) && near(c1.r, 0), "COFF: 0..255 colour scaled to 0..1 (green)");

// 3. NOFF and STOFF: normals and texture coordinates after each vertex are read past
const noff = readOff(enc(`NOFF\n3 1 0\n0 0 0 0 0 1\n1 0 0 0 0 1\n0 1 0 0 0 1\n3 0 1 2\n`), "noff");
check(triCount(noff) === 1 && near(facesOf(noff.parts[0]!)[0]![3]!, 1), "NOFF: positions read past the normals");
const stoff = readOff(enc(`STOFF\n3 1 0\n0 0 0 0.1 0.2\n1 0 0 0.3 0.4\n0 1 0 0.5 0.6\n3 0 1 2\n`), "stoff");
check(triCount(stoff) === 1 && near(facesOf(stoff.parts[0]!)[0]![7]!, 1), "STOFF: positions read past the texture coordinates");

// 4. 4OFF: four numbers per vertex, divided by w
const f4 = readOff(enc(`4OFF\n3 1 0\n0 0 0 1\n2 0 0 2\n0 2 0 2\n3 0 1 2\n`), "4off");
check(triCount(f4) === 1 && near(facesOf(f4.parts[0]!)[0]![3]!, 1) && near(facesOf(f4.parts[0]!)[0]![7]!, 1), "4OFF: x and y divided by w");

// 5. a concave pentagon: earcut gives 3 triangles with the same total area as the polygon
const pent = readOff(enc(`OFF\n5 1 0\n0 0 0\n2 0 0\n2 2 0\n1 0.5 0\n0 2 0\n5 0 1 2 3 4\n`), "pent");
const area = facesOf(pent.parts[0]!).reduce((a, f) => a + Math.abs((f[3]! - f[0]!) * (f[7]! - f[1]!) - (f[4]! - f[1]!) * (f[6]! - f[0]!)) / 2, 0);
check(triCount(pent) === 3 && near(area, 2.5, 1e-6), `concave pentagon: 3 triangles, area 2.5 (got ${triCount(pent)}, ${area.toFixed(3)})`);

// 6. errors: an out-of-range vertex index, a short face line, and a non-OFF file
const bad = (text: string) => { try { readOff(enc(text), "bad"); return "no error"; } catch (e) { return (e as Error).message; } };
check(/uses vertex 7/.test(bad("OFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 7\n")), "bad index: refused, naming the vertex");
check(/lists 4 corners/.test(bad("OFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n4 0 1 2\n")), "short face: refused");
check(/not an OFF file/.test(bad("PLY\n")), "not OFF: refused");
check(/n-dimensional/.test(bad("nOFF\n3 1 0\n")), "nOFF: refused with the reason");

// 7. samples, when the folder exists
const folder = process.env.OFF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/off`;
if (existsSync(folder)) {
  for (const f of readdirSync(folder).filter((n) => n.endsWith(".off")).sort()) {
    try {
      const r = readOff(readFileSync(join(folder, f)), f);
      const b = bounds(r).map(([lo, hi]) => `${lo.toFixed(2)}..${hi.toFixed(2)}`).join(" ");
      console.log(`sample ${f}: parts ${r.parts.length}, triangles ${triCount(r)}, bounds ${b}, skipped ${JSON.stringify(r.skipped)}${r.warnings ? ` [${r.warnings.join("; ")}]` : ""}`);
    } catch (e) {
      console.log(`sample ${f}: refused: ${(e as Error).message}`);
    }
  }
} else console.log("no OFF sample folder; samples not run");

console.log(failures ? `${failures} failed` : "all OFF checks pass");
process.exitCode = failures ? 1 : 0;
