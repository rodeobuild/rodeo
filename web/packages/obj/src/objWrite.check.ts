// Checks the OBJ writer (objFiles in write.ts) against the OBJ reader of this package: a textured
// drawing's OBJ, zipped with its .mtl and picture, comes back with its colours, textures and coordinates. Run from web/:
//   npx tsx packages/obj/src/objWrite.check.ts

import { zipFiles } from "@rodeo.build/codecs";
import { parseObjZip } from "./index.ts";
import { objFiles, type ObjMesh, type ObjNames } from "./write.ts";
import { facesOfMaybe, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

/** A 1x1 PNG, enough for the reader to see its type from its first bytes. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const enc = new TextEncoder();

// ---- the writer: a textured drawing's OBJ comes back with its colours, textures and coordinates ----

{
  // two objects: a textured quad (two triangles, in millimetres, z up) and a plain half-clear triangle
  const quad = new Float32Array([0, 0, 0, 1000, 0, 0, 1000, 1000, 0, 0, 0, 0, 1000, 1000, 0, 0, 1000, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);
  const tri = new Float32Array([0, 0, 500, 1000, 0, 500, 0, 1000, 500]);
  const meshes: ObjMesh[] = [
    { objectId: "quadobj1", layerId: "L1", triangles: quad, color: "#ff8000", opacity: 1, texture: 5, uvs },
    { objectId: "triobj22", layerId: "L1", triangles: tri, color: "#0000ff", opacity: 0.5, texture: -1 },
  ];
  const names: ObjNames = {
    layer: () => "Design_Layer",
    object: (id) => (id.startsWith("quad") ? "Wall tile" : "Blue_plate"),
    texture: (index) => (index === 5 ? { name: "Brick", image: PNG } : undefined),
  };
  const out = objFiles(meshes, names, "my model");
  const text = out.parts.join("");
  check(out.obj === "my_model.obj" && text.includes("mtllib my_model.mtl") && out.files.length === 2, "a textured drawing: mtllib my_model.mtl, and the .mtl and the image in its files");
  // the quad's two triangles share two corners (same position and coordinates), so four vt lines, not six
  check(text.includes("usemtl mat0") && text.includes("usemtl mat1") && text.split("\n").filter((l) => l.startsWith("vt ")).length === 4, "each object has its usemtl, and each distinct textured corner one vt line");
  const z = zipFiles([[out.obj, enc.encode(text)], ...out.files]);
  const f = parseObjZip(z);
  const quadPart = f.parts.find((p) => p.name === "Wall tile");
  const bluePart = f.parts.find((p) => p.name === "Blue_plate");
  check(f.textures?.length === 1 && quadPart?.texture === 0, "the zip reads back: the quad is a textured part with its image");
  check(uvsOfPart(quadPart)?.[0]?.length === 6 && near(uvsOfPart(quadPart)![0][2], 1) && near(uvsOfPart(quadPart)![0][4], 1) && near(uvsOfPart(quadPart)![0][5], 1), "the texture coordinates come back as written");
  check(near(quadPart?.color?.r ?? -1, 1) && near(quadPart?.color?.g ?? -1, 128 / 255, 0.01), "the textured quad keeps its colour (#ff8000)");
  check(near(bluePart?.color?.b ?? -1, 1) && near(bluePart?.opacity ?? -1, 0.5) && bluePart?.texture === undefined, "the plain blue triangle comes back blue, half clear, untextured");
  const c = facesOfMaybe(quadPart)[0] ?? [];
  check(c.length === 9 && near(c[0], 0) && near(c[1], 0) && near(c[2], 0) && near(c[3], 1) && near(c[5], 0), "the quad's corners come back in metres, y up (z up millimetres, y negated)");
  const plain = objFiles(meshes.slice(1), names);
  check(plain.files.length === 0 && !plain.parts.join("").includes("mtllib") && plain.obj === "model.obj", "a drawing with no textured mesh is the plain OBJ: no mtllib, no files");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
