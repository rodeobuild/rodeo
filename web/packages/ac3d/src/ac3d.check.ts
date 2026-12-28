// Checks the AC3D reader under Node. Run from web/:
//   npx tsx packages/ac3d/src/ac3d.check.ts </dev/null
// Builds small .ac texts in code: a cube as one poly object; a child object placed by loc and rot under a world; a
// line surface (SURF 0x21) counted in skipped; a light object counted; a texture found by base name in `files`; the
// .acc-style SURF 0x14 read as a polygon; and the errors. With AC_SAMPLES set (default:
// ~/Desktop/openvwx-scratch/version-samples/ac), every .ac and .acc in it is read and a row printed.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readAc3d } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { faceCount, facesOf, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-5) => Math.abs(a - b) <= tol;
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

// a unit cube at the origin, as six quads (SURF 0x20 is a double-sided polygon; 0x0 is a single-sided one)
const cubeVerts = `8
-0.5 -0.5 0.5
0.5 -0.5 0.5
0.5 0.5 0.5
-0.5 0.5 0.5
-0.5 -0.5 -0.5
0.5 -0.5 -0.5
0.5 0.5 -0.5
-0.5 0.5 -0.5`;
const quads = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [1, 5, 6, 2], [0, 3, 7, 4]];
const surfs = quads.map((q) => `SURF 0x10\nmat 0\nrefs 4\n${q.map((v) => `${v} 0 0`).join("\n")}`).join("\n");
const header = `AC3Db\nMATERIAL "red" rgb 1 0 0  amb 0.2 0.2 0.2  emis 0 0 0  spec 0.2 0.2 0.2  shi 10  trans 0\n`;

// 1. one poly object: 6 quads, 12 triangles, bounds 1 wide, the material's red
const one = readAc3d(enc(`${header}OBJECT world\nkids 1\nOBJECT poly\nname "cube"\nnumvert ${cubeVerts}\nnumsurf 6\n${surfs}\nkids 0\n`), "cube");
check(one.parts.length === 1 && triCount(one) === 12, `poly: 1 part, 12 triangles (got ${one.parts.length}, ${triCount(one)})`);
check(bounds(one).every(([lo, hi]) => near(lo, -0.5) && near(hi, 0.5)), "poly: bounds -0.5..0.5");
check(one.parts[0]!.color?.r === 1 && one.parts[0]!.color?.g === 0, "poly: material rgb red");
check(one.parts[0]!.name === "cube", "poly: part takes the object's name");

// 2. a child with loc (10,0,0) and rot 90 degrees about z under a world with loc (0,5,0): the child's cube lands at
//    x 9.5..10.5 rotated (x,y) -> (-y,x), then moved up 5 in y
const rot90z = "0 -1 0  1 0 0  0 0 1";
const nested = readAc3d(enc(`${header}OBJECT world\nloc 0 5 0\nkids 1\nOBJECT group\nloc 10 0 0\nrot ${rot90z}\nkids 1\nOBJECT poly\nnumvert ${cubeVerts}\nnumsurf 6\n${surfs}\nkids 0\n`), "nested");
const bb = bounds(nested);
check(near(bb[0]![0], 9.5) && near(bb[0]![1], 10.5), `nested: x 9.5..10.5 after the group's loc (got ${bb[0]!.join("..")})`);
check(near(bb[1]![0], 4.5) && near(bb[1]![1], 5.5), `nested: y 4.5..5.5, rotated 90 and lifted 5 (got ${bb[1]!.join("..")})`);

// 3. a line surface (SURF 0x21: a closed line) is a tree line, not a face; a light object is counted
const withLine = readAc3d(enc(`${header}OBJECT world\nkids 2\nOBJECT light\nname "light"\nkids 0\nOBJECT poly\nnumvert 4\n-1 0.5 0\n1 0.5 0\n1 -0.5 0\n-1 -0.5 0\nnumsurf 2\nSURF 0x21\nmat 0\nrefs 4\n3 0 0\n2 1 0\n1 1 1\n0 0 1\nSURF 0x10\nmat 0\nrefs 3\n0 0 0\n1 0 0\n2 0 0\nkids 0\n`), "lines");
check(withLine.skipped.line === undefined && withLine.skipped.light === 1 && (withLine.tree?.top.lines ?? []).length === 1, `a closed line is a tree line, a light counted (got ${JSON.stringify(withLine.skipped)})`);
check((withLine.tree?.top.parts ?? []).reduce((a, p) => a + faceCount(p), 0) === 1, "the polygon surface beside the line is drawn (1 triangle)");

// 4. a SURF 0x14 (the .acc sample's polygon flags) is a polygon
const acc = readAc3d(enc(`${header}OBJECT poly\nnumvert 3\n0 0 0\n1 0 0\n0 1 0\nnumsurf 1\nSURF 0x14\nmat 0\nrefs 3\n0 0 0\n1 0 0\n2 0 0\nkids 0\n`), "acc");
check(triCount(acc) === 1 && !acc.skipped.line, "SURF 0x14 is read as a polygon");

// 5. a texture found by base name in `files`, with its uv scaled by texrep
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const tex = readAc3d(enc(`${header}OBJECT poly\ntexture "maps/earth.png"\ntexrep 2 3\nnumvert 3\n0 0 0\n1 0 0\n0 1 0\nnumsurf 1\nSURF 0x10\nmat 0\nrefs 3\n0 0 0\n1 0.5 0.25\n2 0 1\nkids 0\n`), "tex", new Map([["elsewhere/earth.png", png]]));
check(tex.textures?.length === 1 && tex.parts[0]!.texture === 0, "texture: found by base name, placed on the part");
check(uvsOfPart(tex.parts[0]!)?.[0]?.[2] === 1 && uvsOfPart(tex.parts[0]!)?.[0]?.[3] === 0.75, "texture: corner 1 uv (0.5, 0.25) times texrep (2, 3)");
const missing = readAc3d(enc(`${header}OBJECT poly\ntexture "gone.png"\nnumvert 3\n0 0 0\n1 0 0\n0 1 0\nnumsurf 1\nSURF 0x10\nmat 0\nrefs 3\n0 0 0\n1 0 0\n2 0 0\nkids 0\n`), "missing");
check(missing.parts[0]!.texture === undefined && (missing.warnings ?? []).length === 1, "texture not picked: part drawn plain, one warning");

// 6. errors
const bad = (text: string) => { try { readAc3d(enc(text), "bad"); return "no error"; } catch (e) { return (e as Error).message; } };
check(/not an AC3D/.test(bad("PLY\n")), "not AC3D: refused");
check(/version "c"/.test(bad("AC3Dc\n")), "AC3Dc: refused (only AC3Db is read)");
check(/no polygon faces/.test(bad("AC3Db\nOBJECT world\nkids 0\n")), "no faces: refused");

// 7. samples
const folder = process.env.AC_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/ac`;
if (existsSync(folder)) {
  const tex = new Map<string, Uint8Array>();
  for (const f of readdirSync(folder)) if (/\.(jpg|png|tga)$/i.test(f)) tex.set(f, readFileSync(join(folder, f)));
  for (const f of readdirSync(folder).filter((n) => /\.acc?$/.test(n)).sort()) {
    try {
      const r = readAc3d(readFileSync(join(folder, f)), f, tex);
      const b = bounds(r).map(([lo, hi]) => `${lo.toFixed(2)}..${hi.toFixed(2)}`).join(" ");
      console.log(`sample ${f}: parts ${r.parts.length}, triangles ${triCount(r)}, bounds ${b}, skipped ${JSON.stringify(r.skipped)}${r.warnings ? ` [${r.warnings.join("; ")}]` : ""}`);
    } catch (e) {
      console.log(`sample ${f}: refused: ${(e as Error).message}`);
    }
  }
} else console.log("no AC sample folder; samples not run");

console.log(failures ? `${failures} failed` : "all AC3D checks pass");
process.exitCode = failures ? 1 : 0;
