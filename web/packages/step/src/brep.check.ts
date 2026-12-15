// Checks for the OpenCascade BREP reader (readBrep in step.ts): a square face written here in BREP text, read through
// occt-import-js into two triangles a metre across; the binary, not-BREP and faceless refusals; then, with BREP_SAMPLES
// set (default: ~/Desktop/openvwx-scratch/version-samples/brep), every .brep, .brp and .rle under it is read
// and a row printed. Run: npx tsx packages/step/src/brep.check.ts

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { treeFaces, facesOf } from "@rodeo.build/format";
import { type MeshFile, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { loadOcct, type Occt } from "@rodeo.build/brep";
import { readBrep } from "./read.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

/** every face corner's x, y and z, from the tree (BREP files come in as a tree of parts) */
function corners(file: MeshFile): number[] {
  const out: number[] = [];
  const visit = (n: MeshTreeNode): void => {
    for (const p of n.parts) for (const f of facesOf(p)) out.push(...f);
    for (const g of n.groups) visit(g);
  };
  if (file.tree) visit(file.tree.top);
  for (const p of file.parts) for (const f of facesOf(p)) out.push(...f);
  return out;
}

// a 1000 by 1000 square face on the plane z = 0: four vertices, four line edges with their curves on the plane, a wire
// and the face. Shapes are numbered from the last written (1, the face) back to the first (10, the first vertex).
const SQUARE = `CASCADE Topology V1, (c) Matra-Datavision
Locations 0
Curve2ds 4
1 0 0 1 0
1 1000 0 0 1
1 1000 1000 -1 0
1 0 1000 0 -1
Curves 4
1 0 0 0 1 0 0
1 1000 0 0 0 1 0
1 1000 1000 0 -1 0 0
1 0 1000 0 0 -1 0
Polygon3D 0
PolygonOnTriangulations 0
Surfaces 1
1 0 0 0 0 0 1 1 0 0 0 1 0
Triangulations 0

TShapes 10
Ve
1e-07
0 0 0
0 0

0101100
*
Ve
1e-07
1000 0 0
0 0

0101100
*
Ve
1e-07
1000 1000 0
0 0

0101100
*
Ve
1e-07
0 1000 0
0 0

0101100
*
Ed
 1e-07 1 1 0
1  1 0 0 1000
2  1 1 0 0 1000
0

0101000
+10 0 -9 0 *
Ed
 1e-07 1 1 0
1  2 0 0 1000
2  2 1 0 0 1000
0

0101000
+9 0 -8 0 *
Ed
 1e-07 1 1 0
1  3 0 0 1000
2  3 1 0 0 1000
0

0101000
+8 0 -7 0 *
Ed
 1e-07 1 1 0
1  4 0 0 1000
2  4 1 0 0 1000
0

0101000
+7 0 -10 0 *
Wi

0101000
+6 0 +5 0 +4 0 +3 0 *
Fa
0  1e-07 1 0

0111000
+2 0 *

+1 0
0
`;

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const occt: Occt = await loadOcct();
const load = async (): Promise<Occt> => occt;
const refusal = async (bytes: Uint8Array): Promise<string> => {
  try {
    await readBrep(bytes, load);
    return "no error";
  } catch (e) {
    return (e as Error).message;
  }
};

// 1. the square: two triangles, a metre across in millimetres, flat at z 0, z up
{
  const file = await readBrep(encode(SQUARE), load);
  const xyz = corners(file);
  const xs = xyz.filter((_, i) => i % 3 === 0);
  const ys = xyz.filter((_, i) => i % 3 === 1);
  const zs = xyz.filter((_, i) => i % 3 === 2);
  check(file.tree !== undefined && treeFaces(file.tree) === 2, `square: two triangles (got ${file.tree ? treeFaces(file.tree) : "no tree"})`);
  check(Math.min(...xs) === 0 && Math.max(...xs) === 1000 && Math.min(...ys) === 0 && Math.max(...ys) === 1000, `square: 0..1000 on x and y (got x ${Math.min(...xs)}..${Math.max(...xs)}, y ${Math.min(...ys)}..${Math.max(...ys)})`);
  check(zs.every((z) => z === 0), "square: flat at z 0");
  check(file.frame?.mm === 1 && file.frame.yUp === false, `square: millimetres, z up (got ${JSON.stringify(file.frame)})`);
  check(file.warnings?.some((w) => /topology version 1/.test(w)) === true, "square: the topology version is named in the warnings");
}

// 2. Draw's header line before the topology line is read too
{
  const file = await readBrep(encode(`DBRep_DrawableShape\n\n${SQUARE}`), load);
  check(file.tree !== undefined && treeFaces(file.tree) === 2, "square after DBRep_DrawableShape: read");
}

// 3. refusals: a binary BREP, a file that is not a BREP, and a shape with no faces
check(/binary BREP/.test(await refusal(encode("Open CASCADE Topology V1 (c) Open Cascade\n\x00\x01\x02"))), "binary BREP: refused naming it");
check(/not an OpenCascade BREP/.test(await refusal(encode("ISO-10303-21;\nHEADER;\n"))), "a STEP file: refused as not a BREP");
const vertexOnly = `CASCADE Topology V1, (c) Matra-Datavision
Locations 0
Curve2ds 0
Curves 0
Polygon3D 0
PolygonOnTriangulations 0
Surfaces 0
Triangulations 0

TShapes 1
Ve
1e-07
0 0 0
0 0

0101100
*

+1 0
0
`;
check(/no faces/.test(await refusal(encode(vertexOnly))), "a lone vertex: refused as having no faces");

// 4. public files
const folder = process.env.BREP_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/brep`;
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : /\.(brep|brp|rle)$/i.test(n) ? [p] : [];
});
if (existsSync(folder)) {
  for (const p of walk(folder)) {
    const bytes = new Uint8Array(readFileSync(p));
    const head = /CASCADE Topology V\d/.exec(new TextDecoder("latin1").decode(bytes.subarray(0, 256)))?.[0] ?? "?";
    try {
      const file = await readBrep(bytes, load);
      console.log(`sample ${p.slice(folder.length + 1)} (${head}): ${file.tree ? treeFaces(file.tree) : 0} triangles`);
    } catch (e) {
      console.log(`sample ${p.slice(folder.length + 1)} (${head}): refused: ${(e as Error).message}`);
    }
  }
}

console.log(failed ? `${failed} failed` : "all BREP checks pass");
if (failed) process.exit(1);
