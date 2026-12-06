// Checks the 3DS reader under Node. Run from web/:
//   npx tsx src/import/threeds.check.ts
// Each file is built here, in memory, as 3DS chunks: a material with a diffuse colour and a
// transparency, a textured material whose picture is found in the files it comes with (and said when
// it is not), texture coordinates, the master scale (reported, not applied), a mesh matrix (not applied:
// the vertices are already placed), a light and a camera counted, and the files that must fail.
// THREEDS_SAMPLES=<folder> also walks a folder of public 3DS files, one row per file, reading each
// file's pictures from the same folder.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse3ds, parse3dsZip } from "./mesh.ts";
import { zipFiles } from "../export/zip.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** One 3DS chunk: its id, a 6-byte header with its length, and its body. */
function chunk(id: number, ...parts: Uint8Array[]): Uint8Array {
  const body = concat(parts);
  const out = new Uint8Array(6 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, id, true);
  dv.setUint32(2, 6 + body.length, true);
  out.set(body, 6);
  return out;
}

/** Joined byte arrays. */
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Bytes of a text, with its zero end. */
const str = (s: string): Uint8Array => new Uint8Array([...new TextEncoder().encode(s), 0]);

/** Little-endian bytes of floats. */
function floats(...v: number[]): Uint8Array {
  const out = new Uint8Array(4 * v.length);
  const dv = new DataView(out.buffer);
  v.forEach((x, i) => dv.setFloat32(4 * i, x, true));
  return out;
}

/** Little-endian bytes of unsigned 16-bit numbers. */
function u16(...v: number[]): Uint8Array {
  const out = new Uint8Array(2 * v.length);
  const dv = new DataView(out.buffer);
  v.forEach((x, i) => dv.setUint16(2 * i, x, true));
  return out;
}

/** The whole file: MAIN with the given children (the file's own length is written in). */
function file(...children: Uint8Array[]): Uint8Array {
  return chunk(0x4d4d, chunk(0x0002, u16(3, 0)), ...children);
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const TGA = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

// a red material at 25 % transparency, a material with a picture (brick.png from C:\maps), a box with
// two faces: face 0 red, face 1 textured, and vertices 0 to 3 with texture coordinates
const RED = chunk(0xafff, chunk(0xa000, str("Red")), chunk(0xa020, chunk(0x0011, new Uint8Array([255, 0, 0]))), chunk(0xa050, chunk(0x0030, u16(25))));
const BRICK = chunk(0xafff, chunk(0xa000, str("Brick")), chunk(0xa200, chunk(0xa300, str("C:\\maps\\Brick.PNG"))));
const BOX_VERTS = chunk(0x4110, u16(4), floats(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0));
const BOX_UVS = chunk(0x4140, u16(4), floats(0, 0, 1, 0, 0, 1, 1, 1));
const BOX_FACES = chunk(0x4120, u16(2), u16(0, 1, 2, 7), u16(1, 3, 2, 7), chunk(0x4130, str("Red"), u16(1, 0)), chunk(0x4130, str("Brick"), u16(1, 1)));
const MATRIX = chunk(0x4160, floats(1, 0, 0, 0, 1, 0, 0, 0, 1, 100, 200, 300));
const BOX = chunk(0x4000, str("Box"), chunk(0x4100, BOX_VERTS, BOX_UVS, BOX_FACES, MATRIX));
const LAMP = chunk(0x4000, str("Lamp"), chunk(0x4600, floats(0, 0, 0)));
const CAM = chunk(0x4000, str("Cam"), chunk(0x4700, floats(0, 0, 0, 1, 1, 1)));
const EDITOR_OF = (...c: Uint8Array[]): Uint8Array => chunk(0x3d3d, ...c);
const SCALE = chunk(0x0100, floats(2.5));

const pics = new Map<string, Uint8Array>([["brick.png", PNG]]);
const withPics = parse3ds(file(SCALE, EDITOR_OF(RED, BRICK, BOX, LAMP, CAM)), pics);

// ---- materials and parts -------------------------------------------------------------------------

{
  const red = withPics.parts.find((p) => p.name === "Box" && p.texture === undefined);
  check(!!red && red.faces.length === 1, "materials: face 0 is a part of its own, the red material's");
  check(!!red && red.color !== undefined && near(red.color!.r, 1) && near(red.color!.g, 0), "materials: the diffuse colour (255, 0, 0) is the part's colour");
  check(!!red && red.opacity !== undefined && near(red.opacity!, 0.75), `transparency: 25 % transparent is 0.75 opaque (got ${red?.opacity})`);
  const tex = withPics.parts.find((p) => p.texture !== undefined);
  check(!!tex && tex.faces.length === 1 && tex.texture === 0, "texture: face 1 is textured with the one picture, a part of its own");
  check(!!tex && tex.color === undefined, "texture: a textured part has no colour of its own");
  check(!!tex && tex.uvs?.[0]?.join(",") === "1,0,1,1,0,1", `texture coordinates: face 1's corners take the (u, v) of vertices 1, 3, 2 (got ${tex?.uvs?.[0]?.join(",")})`);
  check(withPics.textures?.length === 1 && withPics.textures[0].mime === "image/png", "texture: the picture named C:\\maps\\Brick.PNG is found as brick.png and comes in as PNG");
  check(!withPics.warnings?.some((w) => w.includes("brick")), "texture: a found picture is not reported");
}

// ---- master scale and mesh matrix ------------------------------------------------------------------

{
  const vertexAt = withPics.parts.find((p) => p.name === "Box")?.faces[0];
  check(!!vertexAt && near(vertexAt[3], 1) && near(vertexAt[4], 0), "mesh matrix: the vertices stay where the file places them (the matrix is not added to them)");
  check((withPics.warnings ?? []).some((w) => w.includes("master scale is 2.5") && w.includes("not applied")), "master scale: 2.5 is reported as not applied");
}

// ---- lights and cameras are counted, not drawn ------------------------------------------------------

check(withPics.skipped.light === 1 && withPics.skipped.camera === 1, `light and camera: one of each is counted (skipped ${JSON.stringify(withPics.skipped)})`);

// ---- without the pictures, or with one that is not a picture the browser opens ----------------------

{
  const none = parse3ds(file(EDITOR_OF(RED, BRICK, BOX)));
  check(none.textures === undefined && none.parts.every((p) => p.texture === undefined), "no pictures with the file: the textured face is drawn plain");
  check((none.warnings ?? []).some((w) => w.includes("brick.png is not with the 3DS")), "no pictures with the file: the missing picture is said");
  const tga = parse3ds(file(EDITOR_OF(RED, BRICK, BOX)), new Map([["brick.png", TGA]]));
  check(tga.textures === undefined && (tga.warnings ?? []).some((w) => w.includes("not a PNG, JPEG, GIF or BMP")), "a TGA picture is said to be a type it does not show, and the face is drawn plain");
  // a zip of the .3ds with its picture in a folder of its own, as one is often passed around
  const zipped = parse3dsZip(zipFiles([["model/box.3ds", file(EDITOR_OF(RED, BRICK, BOX))], ["model/maps/Brick.png", PNG]]));
  check(zipped.textures?.length === 1 && zipped.parts.some((p) => p.texture === 0), "a zip of the 3DS and its picture in a subfolder: the picture is found and the face textured");
  let refused = "";
  try {
    parse3dsZip(zipFiles([["readme.txt", new TextEncoder().encode("hi")]]));
  } catch (e) {
    refused = e instanceof Error ? e.message : String(e);
  }
  check(refused.includes("no 3DS file"), "a zip with no 3DS in it is refused saying so");
}

// ---- files that must fail, and an empty editor ---------------------------------------------------------

check(throwsWith(() => parse3ds(new TextEncoder().encode("solid not 3ds file")), "it isn't a 3DS file"), "a text file is refused as not a 3DS file");
{
  const f = parse3ds(file());
  check(f.parts.length === 0 && Object.keys(f.skipped).length === 0, "a file with no editor chunk gives no parts");
}
{
  // a face with a repeated corner is left out and counted
  const bad = chunk(0x4000, str("B"), chunk(0x4100, BOX_VERTS, chunk(0x4120, u16(1), u16(0, 0, 2, 7))));
  const f = parse3ds(file(EDITOR_OF(bad)));
  check((f.skipped["bad face"] ?? 0) === 1 && f.parts.length === 0, "a face with two equal corners is left out and counted");
}

// ---- public files: THREEDS_SAMPLES=<folder> walks the 3DS files under it, one row each -----------

const folder = process.env.THREEDS_SAMPLES;
if (folder) {
  const all = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? all(p) : [p];
    });
  const files3 = all(folder).filter((p) => /\.3ds$/i.test(p));
  // the pictures a file is read with: the files of its own folder, else any picture under the folder (a
  // set of samples often keeps its pictures in another folder), by base name without case
  const pictures = new Map<string, Uint8Array>();
  for (const p of all(folder)) if (!/\.3ds$/i.test(p)) pictures.set(p.split("/").pop()!.toLowerCase(), new Uint8Array(readFileSync(p)));
  for (const file3 of files3) {
    const name = file3.slice(folder.length + 1);
    const dir = file3.slice(0, file3.lastIndexOf("/"));
    const siblings = new Map(pictures);
    for (const n of readdirSync(dir)) if (!statSync(join(dir, n)).isDirectory()) siblings.set(n.toLowerCase(), new Uint8Array(readFileSync(join(dir, n))));
    try {
      const f = parse3ds(new Uint8Array(readFileSync(file3)), siblings);
      const faces = f.parts.reduce((n, p) => n + p.faces.length, 0);
      const textured = f.parts.filter((p) => p.texture !== undefined).length;
      console.log(`row  ${name}: ${f.parts.length} parts, ${faces} faces, ${textured} textured parts, ${f.textures?.length ?? 0} textures, skipped ${JSON.stringify(f.skipped)}${f.warnings ? `, warnings ${JSON.stringify(f.warnings)}` : ""}`);
    } catch (e) {
      console.log(`row  ${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
if (failures) process.exit(1);
