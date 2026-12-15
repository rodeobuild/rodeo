// Checks the 3DS reader and writer under Node. Run from web/:
//   npx tsx packages/3ds/src/threeds.check.ts
// Each file is built here, in memory, as 3DS chunks: a material with a diffuse colour and a
// transparency (as a percent, as an integer or as a float), a textured material whose picture is found
// in the files it comes with (a PNG as it is, a TGA decoded to a PNG; said when it is not, or when it is
// not one Rodeo reads), texture coordinates with a scale and an offset, the master scale (reported, not
// applied), a mesh matrix (not applied: the vertices are already placed), a light counted, cameras read
// as named views, and the files that must fail. The writer's output is read back by the reader.
// THREEDS_SAMPLES=<folder> also walks a folder of public 3DS files, one row per file, reading each
// file's pictures from the same folder.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { decodePng } from "@rodeo.build/codecs";
import { parse3ds, parse3dsZip } from "./read.ts";
import { pngOf, readTga } from "@rodeo.build/codecs";
import { zipFiles } from "@rodeo.build/codecs";
import { export3ds } from "./write.ts";
import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";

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

/** A TGA of `w` by `h` pixels given as RGBA, in the layout asked: uncompressed 32-bit, top or bottom origin. */
function tga32(w: number, h: number, rgba: (x: number, y: number) => [number, number, number, number], topOrigin: boolean): Uint8Array {
  const head = new Uint8Array(18);
  const dv = new DataView(head.buffer);
  head[2] = 2;
  dv.setUint16(12, w, true);
  dv.setUint16(14, h, true);
  head[16] = 32;
  head[17] = (topOrigin ? 0x20 : 0) | 8;
  const body = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    // stored rows: from the top when the origin bit says so, else from the bottom
    const y = topOrigin ? row : h - 1 - row;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = rgba(x, y);
      const at = (row * w + x) * 4;
      body.set([b, g, r, a], at);
    }
  }
  return concat([head, body]);
}

/** A TGA of 2 by 2 pixels, 24 bits, run-length packed: one run of two reds and one of two blues. */
const TGA_RLE = concat([
  new Uint8Array([0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0x20]),
  // packed run of 2 pixels (red: BGR 0 0 255), then a packed run of 2 pixels (blue: 255 0 0)
  new Uint8Array([0x80 | 1, 0, 0, 255, 0x80 | 1, 255, 0, 0]),
]);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

// a red material at 25 % transparency, a material with a picture (brick.png from C:\maps), a box with
// two faces: face 0 red, face 1 textured, and vertices 0 to 3 with texture coordinates
const RED = chunk(0xafff, chunk(0xa000, str("Red")), chunk(0xa020, chunk(0x0011, new Uint8Array([255, 0, 0]))), chunk(0xa050, chunk(0x0030, u16(25))));
const BRICK = chunk(0xafff, chunk(0xa000, str("Brick")), chunk(0xa200, chunk(0xa300, str("C:\\maps\\Brick.PNG"))));
const BOX_VERTS = chunk(0x4110, u16(4), floats(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0));
const BOX_UVS = chunk(0x4140, u16(4), floats(0, 0, 1, 0, 0, 1, 1, 1));
const BOX_FACES = chunk(0x4120, u16(2), u16(0, 1, 2, 7), u16(1, 3, 2, 7), chunk(0x4130, str("Red"), u16(1, 0)), chunk(0x4130, str("Brick"), u16(1, 1)));
const MATRIX = chunk(0x4160, floats(1, 0, 0, 0, 1, 0, 0, 0, 1, 100, 200, 300));
const BRICK_TGA = chunk(0xafff, chunk(0xa000, str("Brick")), chunk(0xa200, chunk(0xa300, str("C:\\maps\\Brick.TGA"))));
const BOX = chunk(0x4000, str("Box"), chunk(0x4100, BOX_VERTS, BOX_UVS, BOX_FACES, MATRIX));
const LAMP = chunk(0x4000, str("Lamp"), chunk(0x4600, floats(0, 0, 0)));
// a camera at (0, 0, 0) looking along +y, bank 0, lens 53.333 (45 degrees, as a default camera's)
const CAM = chunk(0x4000, str("Cam"), chunk(0x4700, floats(0, 0, 0, 0, 10, 0, 0, 53.333)));
const EDITOR_OF = (...c: Uint8Array[]): Uint8Array => chunk(0x3d3d, ...c);
const SCALE = chunk(0x0100, floats(2.5));

const pics = new Map<string, Uint8Array>([["brick.png", PNG]]);
const withPics = parse3ds(file(SCALE, EDITOR_OF(RED, BRICK, BOX, LAMP, CAM)), pics);

// ---- materials and parts -------------------------------------------------------------------------

{
  const red = withPics.parts.find((p) => p.name === "Box" && p.texture === undefined);
  check(!!red && faceCount(red) === 1, "materials: face 0 is a part of its own, the red material's");
  check(!!red && red.color !== undefined && near(red.color!.r, 1) && near(red.color!.g, 0), "materials: the diffuse colour (255, 0, 0) is the part's colour");
  check(!!red && red.opacity !== undefined && near(red.opacity!, 0.75), `transparency: 25 % transparent is 0.75 opaque (got ${red?.opacity})`);
  const tex = withPics.parts.find((p) => p.texture !== undefined);
  check(!!tex && faceCount(tex) === 1 && tex.texture === 0, "texture: face 1 is textured with the one picture, a part of its own");
  check(!!tex && tex.color === undefined, "texture: a textured part has no colour of its own");
  check(!!tex && uvsOfPart(tex)?.[0]?.join(",") === "1,0,1,1,0,1", `texture coordinates: face 1's corners take the (u, v) of vertices 1, 3, 2 (got ${uvsOfPart(tex)?.[0]?.join(",")})`);
  check(withPics.textures?.length === 1 && withPics.textures[0].mime === "image/png", "texture: the picture named C:\\maps\\Brick.PNG is found as brick.png and comes in as PNG");
  check(!withPics.warnings?.some((w) => w.includes("brick")), "texture: a found picture is not reported");
}

// ---- the material each part uses, by the name its material chunk gives: a face of a declared material carries it, a face
// with no material group, or one naming a material the file does not declare, carries none ---------------------------
{
  const plainBox = chunk(0x4000, str("Plain"), chunk(0x4100, BOX_VERTS, chunk(0x4120, u16(2), u16(0, 1, 2, 7), u16(1, 3, 2, 7))));
  const undeclared = chunk(0x4000, str("Gone"), chunk(0x4100, BOX_VERTS, chunk(0x4120, u16(1), u16(0, 1, 2, 7), chunk(0x4130, str("Gone"), u16(1, 0)))));
  const mats = parse3ds(file(EDITOR_OF(RED, BRICK, BOX, plainBox, undeclared)), pics);
  const materialsOf = (name: string): string[] => mats.parts.filter((p) => p.name === name).map((p) => p.material ?? "none").sort();
  check(JSON.stringify(materialsOf("Box")) === JSON.stringify(["Brick", "Red"]), `materials: the box's parts carry their material chunk names (got ${JSON.stringify(materialsOf("Box"))})`);
  check(JSON.stringify(materialsOf("Plain")) === JSON.stringify(["none"]), "materials: faces with no material group carry none");
  check(JSON.stringify(materialsOf("Gone")) === JSON.stringify(["none"]), "materials: faces naming a material the file does not declare carry none");
}

// ---- master scale and mesh matrix ------------------------------------------------------------------

{
  const vertexAt = facesOfMaybe(withPics.parts.find((p) => p.name === "Box"))[0];
  check(!!vertexAt && near(vertexAt[3], 1) && near(vertexAt[4], 0), "mesh matrix: the vertices stay where the file places them (the matrix is not added to them)");
  check((withPics.warnings ?? []).some((w) => w.includes("master scale is 2.5") && w.includes("not applied")), "master scale: 2.5 is reported as not applied");
}

// ---- lights: a point, a spot aimed at its target, a light switched off, and one with no position (counted); a camera is a named view in metres, z up ----------------------------------

// a spot at (1, 2, 3) aimed at (1, 2, 0) (so -z), colour 1 0.5 0 as floats, multiplier 2.5, hotspot 20 and falloff 45
// degrees (full cones); an off light with a 24-bit colour (255, 0, 128); a light with no full position (counted)
const SPOT_LIGHT = chunk(0x4000, str("Spot"), chunk(0x4600, floats(1, 2, 3), chunk(0x0010, floats(1, 0.5, 0)), chunk(0x465b, floats(2.5)), chunk(0x4610, floats(1, 2, 0, 20, 45))));
const OFF_LIGHT = chunk(0x4000, str("Off"), chunk(0x4600, floats(0, 0, 0), chunk(0x0011, new Uint8Array([255, 0, 128])), chunk(0x4620)));
const SHORT_LIGHT = chunk(0x4000, str("Short"), chunk(0x4600, floats(1)));
const lit = parse3ds(file(EDITOR_OF(SPOT_LIGHT, OFF_LIGHT, LAMP, SHORT_LIGHT)));
const spotLit = lit.lights?.find((l) => l.name === "Spot");
check(lit.lights?.length === 3 && lit.skipped.light === 1, `lights: three read, a light with no position counted (${lit.lights?.length} read, skipped ${JSON.stringify(lit.skipped)})`);
check(!!spotLit && spotLit.kind === "spot" && spotLit.at.every((v, i) => near(v, [1, 2, 3][i], 1e-6)) && !!spotLit.direction && near(spotLit.direction[2], -1, 1e-6) && near(spotLit.direction[0], 0, 1e-6), `lights: a spot is aimed from its place to its target (direction ${spotLit?.direction})`);
check(!!spotLit && near(spotLit.brightness, 2.5, 1e-6) && spotLit.color?.g !== undefined && near(spotLit.color.g, 0.5, 1e-6) && spotLit.on, "lights: the multiplier 2.5 is the brightness, the float colour is read, the light is on");
check(!!spotLit && near(spotLit.spread ?? 0, Math.PI / 4, 1e-6) && near(spotLit.beam ?? 0, (20 * Math.PI) / 180, 1e-6), "lights: falloff 45 and hotspot 20 degrees are the spread and the beam, in radians");
const offLit = lit.lights?.find((l) => l.name === "Off");
check(!!offLit && offLit.on === false && offLit.kind === "point" && offLit.direction === undefined && near(offLit.color?.b ?? 0, 128 / 255, 1e-6), "lights: LIGHT_OFF switches a light off; a 24-bit colour is read as 0 to 1");
const lamp = withPics.lights?.[0];
check(withPics.lights?.length === 1 && lamp?.kind === "point" && lamp.on && lamp.brightness === 1 && lamp.color === undefined && withPics.skipped.light === undefined, "lights: a light with only a position is a point of brightness 1, and is not counted as skipped");
{
  const v = withPics.views?.named[0];
  check(withPics.views?.named.length === 1 && v?.name === "Cam" && v.projection === "perspective", "camera: one named perspective view, called for its object");
  check(!!v && near(v.location[0], 0) && near(v.location[1], 0), "camera: its position is the origin");
  check(!!v && near(v.direction[1], 1) && near(v.direction[0], 0) && near(v.direction[2], 0), `camera: it looks along the target (got ${v?.direction.join(",")})`);
  check(!!v && v.target !== null && near(v.target![1], 10000), "camera: the target is kept, in millimetres (10 metres)");
  // a 45-degree lens on a 4:3 frame, its near plane 100 mm: across is 100 * tan(22.5 degrees), up is three quarters of it
  const across = 100 * Math.tan(Math.PI / 8);
  check(!!v && near(v.frustum.right, across, 1e-3) && near(v.frustum.top, across * 0.75, 1e-3) && near(v.frustum.near, 100), `camera: a 53.333 lens is 45 degrees across (frustum right ${v?.frustum.right.toFixed(3)}, want ${across.toFixed(3)})`);
  check(!!v && near(v.up[2], 1) && near(v.right[0], 1) && near(v.up[0], 0), "camera: with no bank, up is z and right is +x when it looks along +y");
}

// ---- without the pictures, or with ones that are not pictures Rodeo opens ----------------------------

{
  const none = parse3ds(file(EDITOR_OF(RED, BRICK, BOX)));
  check(none.textures === undefined && none.parts.every((p) => p.texture === undefined), "no pictures with the file: the textured face is drawn plain");
  check((none.warnings ?? []).some((w) => w.includes("brick.png is not with the 3DS")), "no pictures with the file: the missing picture is said");
  const junk = parse3ds(file(EDITOR_OF(RED, BRICK, BOX)), new Map([["brick.png", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])]]));
  check(junk.textures === undefined && (junk.warnings ?? []).some((w) => w.includes("not a PNG, JPEG, GIF or BMP")), "a picture that is no known type is said, and the face is drawn plain");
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

// ---- TGA pictures: the usual 3DS picture comes in as a PNG of the same pixels -----------------------

{
  const px = (x: number, y: number): [number, number, number, number] => [x * 100, y * 100, 40, x === y ? 255 : 128];
  const tgaTop = tga32(2, 2, px, true);
  const tgaBottom = tga32(2, 2, px, false);
  for (const [label, bytes] of [
    ["top origin", tgaTop],
    ["bottom origin", tgaBottom],
  ] as const) {
    const f = parse3ds(file(EDITOR_OF(RED, BRICK_TGA, BOX)), new Map([["brick.tga", bytes]]));
    // the picture's own name is the map's base name, the TGA is decoded to PNG, so the face is textured
    const img = f.textures?.[0];
    check(f.textures?.length === 1 && img?.mime === "image/png" && f.parts.some((p) => p.texture === 0), `TGA ${label}: the 3DS map brick.tga comes in as a PNG and the face is textured`);
    const back = img ? decodePng(img.image) : null;
    const ok = !!back && back.width === 2 && back.height === 2 && [0, 1, 2, 3].every((i) => {
      const x = i % 2;
      const y = Math.floor(i / 2);
      const want = px(x, y);
      const at = 4 * (y * 2 + x);
      return back!.rgba[at] === want[0] && back!.rgba[at + 1] === want[1] && back!.rgba[at + 2] === want[2] && back!.rgba[at + 3] === want[3];
    });
    check(ok, `TGA ${label}: the decoded PNG's pixels are the TGA's, with the top row first`);
  }
  const rle = parse3ds(file(EDITOR_OF(RED, BRICK_TGA, BOX)), new Map([["brick.tga", TGA_RLE]]));
  const rleBack = rle.textures?.[0] ? decodePng(rle.textures[0].image) : null;
  // the first row is the red run (top origin), the second row the blue run: RGBA of pixel 0 is red, of pixel 2 blue
  check(!!rleBack && rleBack.rgba[0] === 255 && rleBack.rgba[1] === 0 && rleBack.rgba[2] === 0 && rleBack.rgba[8] === 0 && rleBack.rgba[10] === 255, "TGA run-length packed: the red and blue runs come in as their pixels");
  // a TGA with a picture type Rodeo does not read is said, and the face is drawn plain
  const bad = parse3ds(file(EDITOR_OF(RED, BRICK_TGA, BOX)), new Map([["brick.tga", new Uint8Array([0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0])]]));
  check(bad.textures === undefined && (bad.warnings ?? []).some((w) => w.includes("brick.tga") && w.includes("cannot read")), "a TGA of an unknown image type is said as one Rodeo cannot read, and drawn plain");
  check(throwsWith(() => readTga(new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 32, 0x80])), "interleaved"), "a TGA interleaved by its descriptor is refused");
  check(throwsWith(() => readTga(tgaTop.subarray(0, 30)), "cut short"), "a TGA whose pixels stop short is refused");
  check(throwsWith(() => readTga(new Uint8Array(10)), "too short"), "a TGA too short for its header is refused");
}

// ---- PNG output: what pngOf writes is read back the same ---------------------------------------------

{
  const rgba = new Uint8Array(5 * 3 * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37 + 11) & 255;
  const back = decodePng(pngOf(5, 3, rgba));
  check(back.width === 5 && back.height === 3 && back.rgba.every((v, i) => v === rgba[i]), "pngOf: a 5 by 3 RGBA picture is read back by decodePng with the same pixels");
}

// ---- percent transparency as a float, and texture scale and offset ------------------------------------

{
  const FLOAT_CLEAR = chunk(0xafff, chunk(0xa000, str("Glass")), chunk(0xa020, chunk(0x0010, floats(0, 0.5, 1))), chunk(0xa050, chunk(0x0031, floats(40))));
  const TILED = chunk(
    0xafff,
    chunk(0xa000, str("Tiled")),
    chunk(0xa200, chunk(0xa300, str("tile.png")), chunk(0xa354, floats(2)), chunk(0xa356, floats(3)), chunk(0xa358, floats(0.5)), chunk(0xa35a, floats(0.25)), chunk(0xa351, u16(0))),
  );
  const GLASS = chunk(0x4000, str("Glass"), chunk(0x4100, chunk(0x4110, u16(3), floats(0, 0, 0, 1, 0, 0, 0, 1, 0)), chunk(0x4120, u16(1), u16(0, 1, 2, 7), chunk(0x4130, str("Glass"), u16(1, 0)))));
  const TILE = chunk(0x4000, str("Tile"), chunk(0x4100, chunk(0x4110, u16(3), floats(0, 0, 0, 1, 0, 0, 0, 1, 0)), chunk(0x4140, u16(3), floats(0, 0, 1, 0, 0, 1)), chunk(0x4120, u16(1), u16(0, 1, 2, 7), chunk(0x4130, str("Tiled"), u16(1, 0)))));
  const f = parse3ds(file(EDITOR_OF(FLOAT_CLEAR, TILED, GLASS, TILE)), new Map([["tile.png", PNG]]));
  const glass = f.parts.find((p) => p.name === "Glass");
  check(!!glass && glass.opacity !== undefined && near(glass.opacity!, 0.6), `percent as a float: 40 % (float 0x0031) is 0.6 opaque (got ${glass?.opacity})`);
  check(!!glass && glass.color !== undefined && near(glass.color!.g, 0.5), "percent as a float: the material's own colour is kept with it");
  const tile = f.parts.find((p) => p.texture !== undefined);
  // u' = u * 2 + 0.5, v' = v * 3 + 0.25: the corners (0,0), (1,0), (0,1) become (0.5, 0.25), (2.5, 0.25), (0.5, 3.25)
  check(!!tile && uvsOfPart(tile)?.[0]?.join(",") === "0.5,0.25,2.5,0.25,0.5,3.25", `texture scale and offset: u' = 2u + 0.5, v' = 3v + 0.25 (got ${uvsOfPart(tile)?.[0]?.join(",")})`);
  check(!f.warnings?.some((w) => w.includes("mirror") || w.includes("decal")), "tiling 0 (wrap): nothing is said about it");
  const MIR = chunk(0xafff, chunk(0xa000, str("Mir")), chunk(0xa200, chunk(0xa300, str("tile.png")), chunk(0xa351, u16(2))));
  const MIRROR_MESH = chunk(0x4000, str("M"), chunk(0x4100, chunk(0x4110, u16(3), floats(0, 0, 0, 1, 0, 0, 0, 1, 0)), chunk(0x4140, u16(3), floats(0, 0, 1, 0, 0, 1)), chunk(0x4120, u16(1), u16(0, 1, 2, 7), chunk(0x4130, str("Mir"), u16(1, 0)))));
  const mirrored = parse3ds(file(EDITOR_OF(MIR, MIRROR_MESH)), new Map([["tile.png", PNG]]));
  check((mirrored.warnings ?? []).some((w) => w.includes("mirrored picture")), "tiling mirror: said as drawn repeating, the mirror not read");
}

// ---- the writer's output read back by the reader ------------------------------------------------------

{
  // a red box of two triangles, a green one at half opacity, one triangle with a repeated corner (left out)
  const tri = (x: number, y: number, z: number, s = 1000): number[] => [x, y, z, x + s, y, z, x, y + s, z];
  const red = new Float32Array([...tri(0, 0, 0), ...tri(0, 0, 1000)]);
  const green = new Float32Array([...tri(5000, 0, 0), 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const meshes: Mesh3D[] = [
    { objectId: "a", layerId: "L1", classIndex: 0, triangles: red, edges: new Float32Array(), color: "#ff0000", opacity: 1, texture: -1 },
    { objectId: "b", layerId: "L1", classIndex: 0, triangles: green, edges: new Float32Array(), color: "#00ff00", opacity: 0.5, texture: -1 },
  ];
  const doc = { model3d: () => meshes } as unknown as VwxDocument;
  const bytes = export3ds(doc, new Set(["L1"]));
  const back = parse3ds(bytes);
  const r = back.parts.find((p) => p.color && near(p.color.r, 1) && near(p.color.g, 0));
  const g = back.parts.find((p) => p.color && near(p.color.g, 1) && near(p.color.r, 0));
  check(back.parts.reduce((n, p) => n + faceCount(p), 0) === 3, `writer read back: the 3 faces come back (got ${back.parts.reduce((n, p) => n + faceCount(p), 0)})`);
  check(!!r && faceCount(r) === 2 && near(facesOf(r)[0][3], 1) && near(facesOf(r)[0][7], 1) && near(facesOf(r)[1][2], 1), "writer read back: the red box's two faces are at their places, in metres (1000 mm is 1 m)");
  check(!!g && g.opacity !== undefined && near(g.opacity!, 0.5) && faceCount(g) === 1, "writer read back: the green face keeps its colour and its half opacity");
  check(back.skipped["bad face"] === undefined, "writer read back: no face is read back bad");
  // more vertices than one 3DS mesh holds: the writer splits it, and every face comes back
  const many = new Float32Array(25000 * 9);
  for (let i = 0; i < 25000; i++) many.set(tri(i * 3, 0, 0, 1), i * 9);
  const big = parse3ds(export3ds({ model3d: () => [{ objectId: "c", layerId: "L1", classIndex: 0, triangles: many, edges: new Float32Array(), color: "#123456", opacity: 1, texture: -1 }] } as unknown as VwxDocument, new Set(["L1"])));
  const bigFaces = big.parts.reduce((n, p) => n + faceCount(p), 0);
  check(big.parts.length >= 2 && bigFaces === 25000, `writer read back: 75 000 vertices are split into parts and all 25 000 faces come back (got ${big.parts.length} parts, ${bigFaces} faces)`);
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
{
  // a camera whose target is its own position has no direction: it is counted as skipped, not read as a view
  const still = chunk(0x4000, str("Still"), chunk(0x4700, floats(1, 2, 3, 1, 2, 3, 0, 53.333)));
  const f = parse3ds(file(EDITOR_OF(still)));
  check(!f.views && f.skipped.camera === 1, "a camera with no direction is counted as skipped and no view is made");
  // two cameras of one name are two views, the second called for its count
  const two = parse3ds(file(EDITOR_OF(CAM, CAM)));
  check(two.views?.named.map((v) => v.name).join("|") === "Cam|Cam 2", `two cameras of one name: named Cam and Cam 2 (got ${two.views?.named.map((v) => v.name).join("|")})`);
  // a bank of 90 degrees turns right into up: a camera looking along +y with its up along +x
  const banked = parse3ds(file(EDITOR_OF(chunk(0x4000, str("Bank"), chunk(0x4700, floats(0, 0, 0, 0, 10, 0, 90, 53.333))))));
  const bv = banked.views?.named[0];
  check(!!bv && near(bv.up[0], 1, 1e-4) && near(bv.up[2], 0, 1e-4), `bank: a 90 degree roll puts the up vector on +x (got ${bv?.up.join(",")})`);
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
      const faces = f.parts.reduce((n, p) => n + faceCount(p), 0);
      const textured = f.parts.filter((p) => p.texture !== undefined).length;
      console.log(`row  ${name}: ${f.parts.length} parts, ${faces} faces, ${textured} textured parts, ${f.textures?.length ?? 0} textures, ${f.views?.named.length ?? 0} views, ${f.lights?.length ?? 0} lights, skipped ${JSON.stringify(f.skipped)}${f.warnings ? `, warnings ${JSON.stringify(f.warnings)}` : ""}`);
    } catch (e) {
      console.log(`row  ${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
if (failures) process.exit(1);
