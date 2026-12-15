// Checks the DirectX .x reader under Node. Run from web/:
//   npx tsx packages/directx/src/directx.check.ts </dev/null
// Builds small .x files in code (text and binary) and checks counts, bounds, colours, frames, handedness and errors.
// Handedness: DirectX is left-handed, so a file point (x, y, z) must come out as (x, y, -z), and a closed mesh written
// with Direct3D's front faces must come out with outward (right-handed) faces: a positive signed volume.
// With DX_SAMPLES set (default: ~/Desktop/openvwx-scratch/version-samples/x), every .x in it is read and a row
// printed: parts, triangles, bounds, skipped.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readDirectX } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { faceCount, facesOf } from "@rodeo.build/format";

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
/** signed volume of a triangle soup: positive when the faces point outward (right-handed, counter-clockwise) */
function volume(r: MeshModel): number {
  let v = 0;
  for (const p of r.parts) for (const f of facesOf(p)) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = f as number[] as [number, number, number, number, number, number, number, number, number];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

// a closed unit cube as a Direct3D mesh: 8 vertices, 6 quads, wound with Direct3D's front faces (clockwise seen from
// outside, which is a positive signed volume in the file's own left-handed coordinates).
const V = [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]];
const Q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [1, 2, 6, 5], [0, 4, 7, 3]];
const cubeText = (colour: string) =>
  `xof 0303txt 0032\nMesh Cube {\n ${V.length};\n${V.map((v) => ` ${v.join(";")};`).join(",\n")};\n ${Q.length};\n${Q.map((q) => ` 4;${q.join(",")};`).join(",\n")};\n MeshMaterialList {\n  1;\n  ${Q.length};\n  ${Q.map(() => "0").join(",\n  ")};\n  Material {\n   ${colour};\n   1.0;\n   0.0;0.0;0.0;;\n   0.0;0.0;0.0;;\n  }\n }\n}\n`;

// 1. text cube: 12 triangles, 1-unit bounds, colour from faceColor
const text = readDirectX(enc(cubeText("1.0;0.0;0.0;1.0;")), "cube");
check(text.parts.length === 1 && triCount(text) === 12, `text cube: 1 part, 12 triangles (got ${text.parts.length}, ${triCount(text)})`);
check(bounds(text).every(([lo, hi]) => near(lo, -0.5) && near(hi, 0.5)), "text cube: bounds -0.5..0.5");
check(text.parts[0]!.color?.r === 1 && text.parts[0]!.color?.g === 0, "text cube: faceColor red");
check(text.frame?.mm === 1000 && text.frame?.yUp === true, "text cube: frame { mm 1000, yUp } as LightWave's");

// 1b. a TGA texture (the usual .x picture) comes in decoded to a PNG: a 2 by 1 true-colour TGA, blue then red
{
  const tga = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 0, 24, 0, 255, 0, 0, 0, 0, 255]);
  const textured = cubeText("1.0;1.0;1.0;1.0;").replace("   0.0;0.0;0.0;;\n  }", '   0.0;0.0;0.0;;\n   TextureFilename { "pic.tga"; }\n  }');
  const r = readDirectX(enc(textured), "tex", new Map([["pic.tga", tga]]));
  const t = r.textures?.[0];
  check(t?.mime === "image/png" && t.image[1] === 0x50 && t.image[2] === 0x4e, `TGA texture: decoded to a PNG (got ${t?.mime ?? "no texture"}${r.warnings ? `; ${r.warnings.join("; ")}` : ""})`);
}

// 2. handedness on a point: file (1, 2, 3) comes out (1, 2, -3); a Direct3D cube has outward faces (positive volume)
const pt = readDirectX(enc("xof 0303txt 0032\nMesh {\n 3;\n1;2;3;,\n0;0;0;,\n0;1;0;;\n 1;\n 3;0,1,2;;\n}\n"), "pt");
const f0 = facesOf(pt.parts[0]!)[0]!;
check(near(f0[0]!, 1) && near(f0[1]!, 2) && near(f0[2]!, -3), `handedness: file point (1, 2, 3) comes out (1, 2, -3) (got ${f0.slice(0, 3).join(", ")})`);
const onePoint = readDirectX(enc("xof 0303txt 0032\nMesh {\n 4;\n0;0;1;,\n1;0;0;,\n0;1;0;,\n0;0;0;;\n 1;\n 3;0,1,2;;\n}\n"), "zp");
const zv = [facesOf(onePoint.parts[0]!)[0]![2]!, facesOf(onePoint.parts[0]!)[0]![5]!, facesOf(onePoint.parts[0]!)[0]![8]!];
check(zv.some((z) => near(z, -1)), `handedness: a file point with z=1 comes out at z=-1 (got ${zv.join(", ")})`);
check(volume(text) > 0, `winding: Direct3D front faces (clockwise on screen, outward) keep their sense, volume ${volume(text).toFixed(3)} > 0`);

// 3. the same cube in binary (bin 0032), built from the same tokens: names, lists and braces
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const f32 = (x: number) => { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, x, true); return [...new Uint8Array(d.buffer)]; };
const name = (s: string) => [1, 0, ...u32(s.length), ...enc(s)];
const sym = (code: number) => [code, 0];
const flist = (xs: number[]) => [7, 0, ...u32(xs.length), ...xs.flatMap(f32)];
const ilist = (xs: number[]) => [6, 0, ...u32(xs.length), ...xs.flatMap(u32)];
const bin: number[] = [...enc("xof 0303bin 0032"), ...name("Mesh"), ...name("Cube"), ...sym(10), ...ilist([V.length]), ...flist(V.flat()), ...ilist([Q.length]), ...Q.flatMap((q) => ilist([4, ...q])), ...sym(11)];
const binary = readDirectX(new Uint8Array(bin), "bin");
check(binary.parts.length === 1 && triCount(binary) === 12, `binary cube: 12 triangles (got ${triCount(binary)})`);
check(near(volume(binary), volume(text), 1e-6), "binary cube: same volume as the text cube (same handedness)");

// 4. a frame's FrameTransformMatrix (row vectors, translation in the last row) places its mesh: translate by (2, 0, 0)
const framed = readDirectX(enc("xof 0303txt 0032\nFrame Root {\n FrameTransformMatrix {\n  1,0,0,0, 0,1,0,0, 0,0,1,0, 2,0,0,1;;\n }\n Mesh {\n  3;\n  0;0;0;,\n  1;0;0;,\n  0;1;0;;\n  1;\n  3;0,1,2;;\n }\n}\n"), "framed");
check(near(bounds(framed)[0]![0], 2) || near(bounds(framed)[0]![1], 3), `frame: the mesh moves by its frame's translation (x ${bounds(framed)[0]!.join("..")})`);

// 5. errors: compressed, unknown version, not a .x file
const bad = (bytes: Uint8Array) => { try { readDirectX(bytes, "bad"); return "no error"; } catch (e) { return (e as Error).message; } };
check(/compressed/.test(bad(enc("xof 0303bzip0032\n"))), "bzip: refused with the reason");
check(/not a DirectX/.test(bad(enc("PLY file header, not a mesh\n"))), "not .x: refused");
check(/0302 and 0303|not read/.test(bad(enc("xof 0200txt 0032\n"))), "unknown template version: refused");

// 6. samples
const folder = process.env.DX_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/x`;
if (existsSync(folder)) {
  const tex = new Map<string, Uint8Array>();
  for (const f of readdirSync(folder)) if (/\.(png|jpg)$/i.test(f)) tex.set(f, readFileSync(join(folder, f)));
  for (const f of readdirSync(folder).filter((n) => /\.x$/i.test(n)).sort()) {
    try {
      const r = readDirectX(readFileSync(join(folder, f)), f, tex);
      const b = bounds(r).map(([lo, hi]) => `${lo.toFixed(2)}..${hi.toFixed(2)}`).join(" ");
      console.log(`sample ${f}: parts ${r.parts.length}, triangles ${triCount(r)}, bounds ${b}, volume ${volume(r).toFixed(3)}, skipped ${JSON.stringify(r.skipped)}${r.warnings ? ` [${r.warnings.join("; ")}]` : ""}`);
    } catch (e) {
      console.log(`sample ${f}: refused: ${(e as Error).message}`);
    }
  }
} else console.log("no .x sample folder; samples not run");

console.log(failures ? `${failures} failed` : "all DirectX checks pass");
process.exitCode = failures ? 1 : 0;
