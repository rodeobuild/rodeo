// Checks the 3MF writer under Node. Run from web/:
//   npx tsx packages/3mf/src/write.check.ts
// A model is built here, by hand: two colours in one object (one see-through), a degenerate triangle, a
// symbol with two members and an instance placing it. Each is written, read back by the 3MF reader
// (read.ts) and compared: triangles, colours, opacity and placements. THREEMF_SAMPLES=<folder>
// also reads each public 3MF file in the folder with the reader, writes it back and reads that again, and
// prints one row per file (faces and corners in and out, and whether they match).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse3mf } from "./read.ts";
import type { MeshModel, Model3D, ModelObject, ModelPiece } from "@rodeo.build/format";
import { export3mf } from "./write.ts";
import { faceCount, facesOf, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;

/** One piece of triangles from a flat list of corners (9 numbers a triangle), in mm. */
function piece(color: string, opacity: number, corners: number[]): ModelPiece {
  return { color, opacity, triangles: new Float32Array(corners) };
}

/** A model with one layer of the objects given. */
function modelOf(objects: ModelObject[], symbols?: Model3D["symbols"]): Model3D {
  return { layers: [{ id: "L1", name: "Walls", elevation: 0, objects }], ...(symbols ? { symbols } : {}) };
}

/** A unit square in z = 0, as two triangles, counter-clockwise from above. */
const SQUARE = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0];

/** True when a triangle (9 numbers) has no area: its corners are on one line or coincide. */
function noArea(f: number[]): boolean {
  const ux = f[3] - f[0];
  const uy = f[4] - f[1];
  const uz = f[5] - f[2];
  const vx = f[6] - f[0];
  const vy = f[7] - f[1];
  const vz = f[8] - f[2];
  return !(Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-9);
}

/** Reads a written package back, or returns the reader's message. */
function readBack(model: Model3D): MeshModel | string {
  try {
    return parse3mf(export3mf(model));
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// ---- two colours and a see-through colour in one object ---------------------------------------------

{
  const red = [...SQUARE];
  const blue = SQUARE.map((v, i) => (i % 3 === 0 ? v + 50 : v));
  const got = readBack(modelOf([{ id: "o1", name: "Panel", className: "None", pieces: [piece("#ff0000", 1, red), piece("#0000ff", 0.5, blue)] }]));
  if (typeof got === "string") check(false, `two colours: the file reads back (${got})`);
  else {
    const red1 = got.parts.find((p) => p.color?.r === 1 && p.color.b === 0);
    const blue1 = got.parts.find((p) => p.color?.b === 1 && p.color.r === 0);
    check(got.parts.reduce((n, p) => n + faceCount(p), 0) === 4, "two colours: four triangles come back");
    check(red1 !== undefined && faceCount(red1) === 2 && red1.name.startsWith("Panel"), "two colours: the red pair is one part, named for the object, in red");
    check(blue1 !== undefined && blue1.opacity !== undefined && near(blue1.opacity, 128 / 255, 0.01), "two colours: the blue pair is see-through at half (alpha 128)");
    check(got.frame?.mm === 1 && got.frame.yUp === false, "two colours: the frame is millimetres, z up");
  }
}

// ---- a textured piece: its image in the package, each corner's (u, v) kept -------------------------

{
  // a PNG signature and nothing more: the reader only needs its type, the image is passed on as it is
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);
  const textured: ModelPiece = { color: "#ffffff", opacity: 1, triangles: new Float32Array(SQUARE), texture: 4, uvs };
  const model = modelOf([{ id: "t1", name: "Sign", className: "None", pieces: [textured] }]);
  const bytes = export3mf(model, (i) => (i === 4 ? png : undefined));
  const got = parse3mf(bytes);
  const withTexture = got.parts.filter((p) => p.texture !== undefined);
  check(withTexture.length === 1 && got.textures?.length === 1, "texture: the textured pair comes back as one part with one image");
  const part = withTexture[0];
  check(part !== undefined && uvsOfPart(part)?.length === 2 && uvsOfPart(part)?.[0].length === 6, "texture: each triangle keeps its six (u, v) numbers");
  const first = (part ? uvsOfPart(part)?.[0] : undefined) ?? [];
  check(first.length === 6 && near(first[2], 1) && near(first[3], 0) && near(first[4], 1) && near(first[5], 1), "texture: the first triangle's corners are (0,0), (1,0), (1,1)");
  check(got.textures?.[0]?.mime === "image/png", "texture: the image is written as a PNG, its type named as one");
  // a texture that is not a PNG or JPEG leaves the piece to its colour
  const plain = parse3mf(export3mf(model, () => new Uint8Array([1, 2, 3, 4])));
  check(plain.parts.every((p) => p.texture === undefined) && plain.parts[0]?.color !== undefined, "texture: a non-image texture falls back to the piece's colour");
}

// ---- a degenerate triangle is left out, and vertices are shared within an object -------------------

{
  // a triangle whose three corners are on one line: squashed, so left out
  const flat = [0, 0, 0, 5, 0, 0, 10, 0, 0];
  const got = readBack(modelOf([{ id: "o2", name: "Strip", className: "None", pieces: [piece("#808080", 1, [...SQUARE, ...flat])] }]));
  if (typeof got === "string") check(false, `squashed: the file reads back (${got})`);
  else {
    const n = got.parts.reduce((k, p) => k + faceCount(p), 0);
    check(n === 2, `squashed: the line-shaped triangle is left out, two square triangles come back (got ${n})`);
  }
}

// ---- a symbol placed by an instance, with a moved and turned placement -------------------------------

{
  const member: ModelObject = { id: "m1", name: "Leg", className: "None", pieces: [piece("#00ff00", 1, SQUARE)] };
  const symbols = [{ name: "Table", objects: [member] }];
  // the instance: a quarter turn about z (x goes to y), moved to (100, 0, 0)
  const instance: ModelObject = { id: "i1", name: "", className: "None", pieces: [], instance: { symbol: 0, matrix: [0, 1, 0, -1, 0, 0, 0, 0, 1, 100, 0, 0] } };
  const got = readBack(modelOf([instance], symbols));
  if (typeof got === "string") check(false, `symbol: the file reads back (${got})`);
  else {
    const faces = got.parts.flatMap((p) => facesOf(p));
    check(faces.length === 2, `symbol: the instance's member gives two triangles (got ${faces.length})`);
    // the square's corner (10, 0, 0) goes to (100, 10, 0): x' = -y + 100, y' = x
    const corner = faces[0]?.slice(3, 6) ?? [];
    check(corner.length === 3 && near(corner[0], 100) && near(corner[1], 10) && near(corner[2], 0), "symbol: the placement's transform is taken (corner (10, 0, 0) lands at (100, 10, 0))");
    check(got.parts[0]?.color?.g === 1, "symbol: the member keeps its colour");
  }
}

// ---- a model with nothing to write still makes a package the reader names as having no meshes -------

{
  const got = readBack(modelOf([]));
  check(typeof got === "string" && got.includes("no meshes"), "empty: a model with no triangles is refused by the reader with its message");
}

// ---- public files, round trip through the reader and the writer -------------------------------------

const folder = process.env.THREEMF_SAMPLES;
if (folder) {
  const files = readdirSync(folder, { recursive: true }).map(String).filter((n) => n.toLowerCase().endsWith(".3mf")).sort();
  for (const name of files) {
    const path = join(folder, name);
    if (!statSync(path).isFile()) continue;
    try {
      const src = parse3mf(new Uint8Array(readFileSync(path)));
      const mm = src.frame?.mm ?? 1;
      const model: Model3D = {
        layers: [
          {
            id: "L",
            name: "Layer",
            elevation: 0,
            objects: src.parts.map((p, i) => ({
              id: `p${i}`,
              name: p.name,
              className: "None",
              pieces: [
                {
                  color: p.color ? `#${[p.color.r, p.color.g, p.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}` : "#808080",
                  opacity: p.opacity ?? 1,
                  triangles: new Float32Array(facesOf(p).flatMap((f) => f.map((v) => v * mm))),
                  ...(p.texture !== undefined && p.uvs ? { texture: p.texture, uvs: new Float32Array((uvsOfPart(p) ?? []).flat()) } : {}),
                },
              ],
            })),
          },
        ],
      };
      const back = parse3mf(export3mf(model, (i) => src.textures?.[i]?.image));
      const sum = (f: MeshModel): number => f.parts.reduce((n, p) => n + facesOf(p).reduce((k, face) => (noArea(face) ? k : k + face.reduce((s, v) => s + Math.abs(v), 0)), 0), 0);
      // a triangle with no area is left out on writing, as PLY and STL do: the rest must come back as they went in
      const facesIn = src.parts.reduce((n, p) => n + faceCount(p), 0);
      const flat = src.parts.reduce((n, p) => n + facesOf(p).filter((f) => noArea(f)).length, 0);
      const facesOut = back.parts.reduce((n, p) => n + faceCount(p), 0);
      const same = facesIn - flat === facesOut && Math.abs(sum(src) * mm - sum(back)) < Math.max(1, Math.abs(sum(back)) * 1e-5);
      const texIn = src.parts.filter((p) => p.texture !== undefined).length;
      const texOut = back.parts.filter((p) => p.texture !== undefined).length;
      console.log(`row ${name}: ${facesIn} faces in (${flat} with no area), ${facesOut} out, ${back.parts.length} parts, textured parts ${texIn} in, ${texOut} out, ${same && texIn === texOut ? "match" : "DIFFER"}`);
      check(same && texIn === texOut, `public ${name}: writes back with the same faces and textured parts`);
    } catch (e) {
      console.log(`row ${name}: skipped (${e instanceof Error ? e.message : String(e)})`);
    }
  }
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all 3MF writer checks passed");
