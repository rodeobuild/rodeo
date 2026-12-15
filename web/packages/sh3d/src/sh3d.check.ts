// Checks the Sweet Home 3D reader under Node. Run from web/:
//   npx tsx packages/sh3d/src/sh3d.check.ts </dev/null
// With SH3D_SAMPLES set to a folder (default: openvwx-scratch/version-samples/sh3d), it also reads every .sh3d
// in it and prints one row per file: parts, faces, tags, skipped counts and the bounds in metres. With
// SH3D_PLAN_PNG set to a file path, it also writes a top-down plan of the first sample as a PNG, so it can be
// compared with the home's own picture (the mirror check). The homes below are written here in code: a wall, a
// sloping wall, a curved wall, a room with a hole-free L shape, furniture scaled and turned, a mirrored model,
// a model rotated in its file, a wall in the south of the plan, a pre-5.3 home and a library, which must be refused.

import { deflateSync } from "node:zlib";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readSh3d, sh3dCuts } from "./read.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** A zip archive with stored (uncompressed) entries, which the reader reads as any zip. */
function zipOf(files: Record<string, string | Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const body = typeof data === "string" ? enc.encode(data) : data;
    const nameBytes = enc.encode(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, body.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, body.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local, body);
    centrals.push(central);
    offset += local.length + body.length;
  }
  const dirSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  const all = [...locals, ...centrals, end];
  const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let p = 0;
  for (const a of all) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}

/** The bounds of every vertex of a file's parts, [minX, minY, minZ, maxX, maxY, maxZ]. */
function boundsOf(parts: readonly MeshPart[]): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (const f of facesOf(p))
      for (let i = 0; i + 2 < f.length; i += 3)
        for (let k = 0; k < 3; k++) {
          b[k] = Math.min(b[k], f[i + k]);
          b[k + 3] = Math.max(b[k + 3], f[i + k]);
        }
  return b;
}

/** The area of a part's triangles, in mm². */
function areaOf(parts: readonly MeshPart[]): number {
  let total = 0;
  for (const p of parts)
    for (const f of facesOf(p))
      for (let i = 0; i + 8 < f.length; i += 9) {
        const ax = f[i + 3] - f[i];
        const ay = f[i + 4] - f[i + 1];
        const az = f[i + 5] - f[i + 2];
        const bx = f[i + 6] - f[i];
        const by = f[i + 7] - f[i + 1];
        const bz = f[i + 8] - f[i + 2];
        total += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
      }
  return total;
}

/** A Home.xml with the given body inside a home element (the home's wallHeight is 250 unless stated). */
const home = (body: string, attrs = "wallHeight='250.0'"): string => `<?xml version='1.0'?>\n<home version='5300' name='test' ${attrs}>\n${body}\n</home>\n`;

/** A piece's model: a box in the model's own units (y up), x from 0 to 2, y from 0 to 1, z from 0 to 4. */
const boxObj = `v 0 0 0\nv 2 0 0\nv 2 1 0\nv 0 1 0\nv 0 0 4\nv 2 0 4\nv 2 1 4\nv 0 1 4\nf 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 4 8 5 1\n`;

/** A wedge whose faces all sit at the low x side of its box, for the mirror check: a triangle at x 0 and a point at x 2. */
const wedgeObj = `v 0 0 0\nv 0 1 0\nv 0 0 1\nv 2 0 0\nf 1 2 3\nf 1 4 2\nf 1 3 4\nf 2 4 3\n`;

// ---- walls ----
{
  const f = readSh3d(zipOf({ "Home.xml": home("<wall id='w1' xStart='0' yStart='0' xEnd='500' yEnd='0' height='250' thickness='20'/>") }), "wall.sh3d");
  const w = f.parts.find((p) => p.tag === "Walls");
  const b = boundsOf(f.parts);
  check(f.frame?.yUp === false && f.frame?.mm === 1, "frame is z-up millimetres");
  check(near(b[0], 0) && near(b[3], 5000), `wall spans X 0 to 5000 mm (got ${b[0]} to ${b[3]})`);
  check(near(b[1], -100) && near(b[4], 100), `wall thickness 20 cm centred on its line: Y -100 to 100 mm (got ${b[1]} to ${b[4]})`);
  check(near(b[2], 0) && near(b[5], 2500), `wall from elevation 0 to 2500 mm (got ${b[2]} to ${b[5]})`);
  check(w?.group === undefined && w?.tag === "Walls", "wall tagged Walls, no level, so no group");
}

// ---- sloping wall: heightAtEnd 100 cm ----
{
  const f = readSh3d(zipOf({ "Home.xml": home("<wall id='w2' xStart='0' yStart='0' xEnd='400' yEnd='0' height='250' heightAtEnd='100' thickness='10'/>") }), "slope.sh3d");
  const top = (x: number): number => {
    let best = -Infinity;
    for (const p of f.parts)
      for (const face of facesOf(p))
        for (let i = 0; i + 2 < face.length; i += 3) if (near(face[i], x, 1e-3) && face[i + 2] > best) best = face[i + 2];
    return best;
  };
  check(near(top(0), 2500) && near(top(4000), 1000), `sloping wall: top 2500 at the start, 1000 at the end (got ${top(0)}, ${top(4000)})`);
}

// ---- curved wall: a half circle, radius 100 cm ----
{
  const f = readSh3d(
    zipOf({ "Home.xml": home("<wall id='w3' xStart='0' yStart='0' xEnd='200' yEnd='0' height='100' thickness='0' arcExtent='3.14159265'/>") }),
    "arc.sh3d",
  );
  const b = boundsOf(f.parts);
  const reach = Math.max(Math.abs(b[1]), Math.abs(b[4]));
  check(near(b[0], 0, 1e-3) && near(b[3], 2000, 1e-3), `half circle spans X 0 to 2000 mm (got ${b[0]} to ${b[3]})`);
  check(near(reach, 1000, 1e-2), `half circle bulges 1000 mm off its chord (got ${reach})`);
}

// ---- room slab: a 400 x 300 cm rectangle at level 1, elevation 300 cm, and an L-shaped room ----
{
  const body =
    `<level id='level0' name='Ground' elevation='0' floorThickness='12' height='300' elevationIndex='0'/>` +
    `<level id='level1' name='First' elevation='300' floorThickness='12' height='250' elevationIndex='1'/>` +
    `<room level='level1' floorColor='FFAA5500' ceilingVisible='true'><point x='0' y='0'/><point x='400' y='0'/><point x='400' y='300'/><point x='0' y='300'/></room>` +
    `<room level='level0'><point x='0' y='400'/><point x='300' y='400'/><point x='300' y='500'/><point x='100' y='500'/><point x='100' y='600'/><point x='0' y='600'/></room>` +
    `<room level='level0' ceilingVisible='false'><point x='500' y='0'/><point x='600' y='0'/><point x='600' y='100'/><point x='500' y='100'/></room>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body) }), "rooms.sh3d");
  const floors = f.parts.filter((p) => p.tag === "Floors");
  const ceilings = f.parts.filter((p) => p.tag === "Ceilings");
  const rect = floors.find((p) => p.group === "First");
  check(rect !== undefined && near(areaOf([rect]), 400 * 10 * 300 * 10), `rectangle floor 4 m by 3 m is 12 m² (got ${areaOf(rect ? [rect] : []) / 1e6} m²)`);
  check(rect !== undefined && facesOf(rect).every((face) => face[2] === 3000 && face[5] === 3000 && face[8] === 3000), "floor of level 1 sits at 3000 mm");
  check(rect?.color !== undefined && near(rect.color.r, 0xaa / 255) && near(rect.color.g, 0x55 / 255), "floor takes floorColor");
  const cz = facesOfMaybe(ceilings.find((p) => p.group === "First"))[0]?.[2];
  check(cz === 300 * 10 + 250 * 10, `ceiling at the level's own height when no level is above (got ${cz})`);
  const gz = facesOfMaybe(ceilings.find((p) => p.group === "Ground"))[0]?.[2];
  check(gz === (300 - 12) * 10, `ceiling under the level above's floor, 288 cm, by default (got ${gz})`);
  check(!ceilings.some((p) => facesOf(p).some((f) => f[0] >= 5000 - 1e-6)), "no ceiling for a room with ceilingVisible=false");
  const L = floors.find((p) => p.group === "Ground");
  // L shape: 300 x 100 + 100 x 100 = 40000 cm²  => 4 m² = 4e6 mm²
  check(L !== undefined && near(areaOf([L]), 4e6, 1), `L-shaped room area is 4 m² (got ${areaOf(L ? [L] : []) / 1e6} m²)`);
}

// ---- furniture: a 2 x 1 x 4 box scaled to 100 x 40 x 80 cm, at (500, 500) ----
{
  const body =
    `<pieceOfFurniture name='Box' model='m1' x='500' y='500' angle='0' width='100' depth='40' height='80'/>` +
    `<pieceOfFurniture name='BoxTurned' model='m1' x='500' y='500' angle='1.5707963267948966' width='100' depth='40' height='80'/>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), m1: boxObj }), "furniture.sh3d");
  const straight = f.parts.filter((p) => p.name === "Box");
  const turned = f.parts.filter((p) => p.name === "BoxTurned");
  const bs = boundsOf(straight);
  const bt = boundsOf(turned);
  check(near(bs[0], 4500) && near(bs[3], 5500) && near(bs[1], -5200) && near(bs[4], -4800), `box is 100 x 40 cm at (500, 500), Y flipped: X 4500..5500, Y -5200..-4800 (got X ${bs[0]}..${bs[3]}, Y ${bs[1]}..${bs[4]})`);
  check(near(bs[5] - bs[2], 800), `box is 80 cm high (got ${bs[5] - bs[2]} mm)`);
  check(near(bt[0], 4800) && near(bt[3], 5200) && near(bt[1], -5500) && near(bt[4], -4500), `turned 90° the box is 40 wide in X and 100 in Y (got X ${bt[0]}..${bt[3]}, Y ${bt[1]}..${bt[4]})`);
  check(straight.every((p) => p.tag === "Furniture"), "furniture tagged Furniture");
}

// ---- mirrored model: the wedge's point at the low x side moves to the high side ----
{
  const body = `<pieceOfFurniture name='Plain' model='w' x='0' y='0' width='100' depth='100' height='100'/>` + `<pieceOfFurniture name='Mirror' model='w' x='0' y='0' width='100' depth='100' height='100' modelMirrored='true'/>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), w: wedgeObj }), "mirror.sh3d");
  const plain = boundsOf(f.parts.filter((p) => p.name === "Plain"));
  const mirror = boundsOf(f.parts.filter((p) => p.name === "Mirror"));
  check(near(plain[0], -500) && near(plain[3], 500), `plain model spans X -500..500 mm (got ${plain[0]}..${plain[3]})`);
  check(near(mirror[0], -500) && near(mirror[3], 500), `mirrored model still fits its width (got ${mirror[0]}..${mirror[3]})`);
  const lowSide = (parts: MeshPart[]): number => {
    const xs: number[] = [];
    for (const p of parts) for (const face of facesOf(p)) for (let i = 0; i < face.length; i += 3) xs.push(face[i]);
    return xs.reduce((s, v) => s + v, 0) / xs.length;
  };
  check(lowSide(f.parts.filter((p) => p.name === "Plain")) < 0 && lowSide(f.parts.filter((p) => p.name === "Mirror")) > 0, "mirroring moves the model's low x side to the other end of its width");
}

// ---- pitch: a box tipped 90° about its width still fills its width, depth and height after the fit ----
{
  const body = `<pieceOfFurniture name='Tipped' model='m1' x='0' y='0' width='100' depth='40' height='80' pitch='1.5707963267948966'/>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), m1: boxObj }), "pitch.sh3d");
  const b = boundsOf(f.parts);
  check(near(b[3] - b[0], 1000, 1e-3) && near(b[4] - b[1], 400, 1e-3) && near(b[5] - b[2], 800, 1e-3), `pitched box still fills 100 x 40 x 80 cm (got ${(b[3] - b[0]) / 10} x ${(b[4] - b[1]) / 10} x ${(b[5] - b[2]) / 10})`);
}

// ---- a piece's colour paints its model; a hidden level's walls are not read ----
{
  const body =
    `<pieceOfFurniture name='Red' model='m1' x='0' y='0' width='100' depth='40' height='80' color='FFFF0000'/>` +
    `<level id='l0' name='Top' elevation='300' floorThickness='12' height='250' visible='false'/>` +
    `<wall level='l0' xStart='0' yStart='0' xEnd='100' yEnd='0' height='100' thickness='10'/>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), m1: boxObj }), "colour.sh3d");
  check(f.parts.filter((p) => p.name === "Red").every((p) => p.color && near(p.color.r, 1) && near(p.color.g, 0)), "piece colour paints its parts");
  check(f.parts.every((p) => p.tag !== "Walls") && f.skipped["wall of a hidden level"] === 1, "a level with visible=false is not read");
}

// ---- modelRotation: the same box turned by a rotation matrix about z still fills its width and depth ----
{
  const body = `<pieceOfFurniture name='Rot' model='m1' x='0' y='0' width='100' depth='40' height='80' modelRotation='0 -1 0 1 0 0 0 0 1'/>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), m1: boxObj }), "rot.sh3d");
  const b = boundsOf(f.parts);
  check(near(b[0], -500) && near(b[3], 500) && near(b[1], -200) && near(b[4], 200), `rotated model fills 100 x 40 cm (got X ${b[0]}..${b[3]}, Y ${b[1]}..${b[4]})`);
}

// ---- plan y flip: a wall in the south of the plan (y 1000) lands at Y -10000 mm ----
{
  const f = readSh3d(zipOf({ "Home.xml": home("<wall id='s' xStart='0' yStart='1000' xEnd='100' yEnd='1000' height='250' thickness='10'/>") }), "south.sh3d");
  const b = boundsOf(f.parts);
  check(near(b[1], -10050) && near(b[4], -9950), `a wall at y 1000 cm is at Y -10000 mm (got ${b[1]}..${b[4]})`);
}

// ---- material children: a model with two named materials (the bottom and top faces are red, the sides grey, through two
// groups, with its .mtl declaring both). A grey child recolours the sides blue and the red faces keep red ----
const twoMatObj = `mtllib box2.mtl\nv 0 0 0\nv 2 0 0\nv 2 1 0\nv 0 1 0\nv 0 0 4\nv 2 0 4\nv 2 1 4\nv 0 1 4\ng a\nusemtl red\nf 1 2 3 4\nf 5 8 7 6\ng b\nusemtl grey\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 4 8 5 1\n`;
const twoMatMtl = `newmtl red\nKd 1 0 0\nnewmtl grey\nKd 0.5 0.5 0.5\n`;
/** the distinct part colours of a piece's parts, as "r,g,b" to two places, sorted */
const coloursOf = (parts: readonly MeshPart[]): string[] =>
  [...new Set(parts.map((p) => (p.color ? [p.color.r, p.color.g, p.color.b].map((c) => c.toFixed(2)).join(",") : "none")))].sort();
{
  const body =
    `<pieceOfFurniture name='Two' model='m/box2.obj' x='0' y='0' width='200' depth='100' height='400'>` +
    `<material name='grey' color='FF0000FF'/>` +
    `<material name='red' shininess='0.5'/>` +
    `</pieceOfFurniture>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), "m/box2.obj": twoMatObj, "m/box2.mtl": twoMatMtl }), "two.sh3d");
  const two = f.parts.filter((p) => p.name === "Two");
  check(JSON.stringify(coloursOf(two)) === JSON.stringify(["0.00,0.00,1.00", "1.00,0.00,0.00"]), `a material child recolours its material's parts, the other keeps its colour (got ${JSON.stringify(coloursOf(two))})`);
  check(f.skipped["material shininess (not drawn)"] === 1, `a shininess is counted, not drawn (skipped ${JSON.stringify(f.skipped)})`);
  const plain = readSh3d(zipOf({ "Home.xml": home(`<pieceOfFurniture name='Two' model='m/box2.obj' x='0' y='0' width='200' depth='100' height='400'/>`), "m/box2.obj": twoMatObj, "m/box2.mtl": twoMatMtl }), "plain.sh3d");
  check(near(areaOf(two), areaOf(plain.parts.filter((p) => p.name === "Two")), 1) && near(boundsOf(two)[3] - boundsOf(two)[0], 2000, 1e-3), "a piece with material children has the same faces as without");
}
{
  const body = `<pieceOfFurniture name='Red' model='m/box2.obj' x='0' y='0' width='200' depth='100' height='400' color='FFFF0000'><material name='grey' color='FF0000FF'/></pieceOfFurniture>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), "m/box2.obj": twoMatObj, "m/box2.mtl": twoMatMtl }), "colour-wins.sh3d");
  check(JSON.stringify(coloursOf(f.parts.filter((p) => p.name === "Red"))) === JSON.stringify(["1.00,0.00,0.00"]), "a piece's colour wins over its material children");
}
{
  // a material the model's library does not declare matches nothing (Sweet Home 3D matches the appearance name, which only a newmtl gives)
  const body = `<pieceOfFurniture name='Undeclared' model='m/box3.obj' x='0' y='0' width='200' depth='100' height='400'><material name='grey' color='FF0000FF'/></pieceOfFurniture>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), "m/box3.obj": twoMatObj.replace("mtllib box2.mtl\n", "") }), "undeclared.sh3d");
  check(JSON.stringify(coloursOf(f.parts.filter((p) => p.name === "Undeclared"))) === JSON.stringify(["none"]), "a child of a material the model does not declare changes nothing");
  check(f.skipped["material child naming no material of the model"] === 1, `and is counted (skipped ${JSON.stringify(f.skipped)})`);
}
{
  // a texture child: the home's picture entry, planar coordinates over the piece (u runs 0 to 2 across 200 cm of a 100 cm picture, v to 5)
  const body = `<pieceOfFurniture name='Tex' model='m/box2.obj' x='0' y='0' width='200' depth='100' height='400'><material name='grey'><texture name='Wood' width='100' height='100' image='tex1'/></material></pieceOfFurniture>`;
  const png = new Uint8Array(64);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const f = readSh3d(zipOf({ "Home.xml": home(body), "m/box2.obj": twoMatObj, "m/box2.mtl": twoMatMtl, tex1: png }), "tex.sh3d");
  const grey = f.parts.find((p) => p.name === "Tex" && p.texture !== undefined);
  const tex = grey?.texture !== undefined ? f.textures?.[grey.texture] : undefined;
  check(tex?.name === "Wood" && tex.mime === "image/png", `the material's texture is the home's picture (${tex?.name}, ${tex?.mime})`);
  const uvs = (uvsOfPart(grey) ?? []).flat();
  const us = uvs.filter((_, i) => i % 2 === 0);
  const vs = uvs.filter((_, i) => i % 2 === 1);
  check(grey !== undefined && grey.uvs !== undefined && (uvsOfPart(grey)?.length ?? -1) === faceCount(grey) && grey.color === undefined, "a textured part has one (u, v) list per face and no colour");
  check(Math.max(...us) > 1.99 && Math.max(...us) < 2.01 && Math.max(...vs) > 4.99 && Math.max(...vs) < 5.01, `generated coordinates run u 0 to 2 and v 0 to 5 (got ${Math.max(...us)}, ${Math.max(...vs)})`);
}

// ---- material children of Collada and 3DS models: each part carries its material's name (Collada: the material's `name`
// attribute, as Sweet Home 3D's DAELoader names an appearance; 3DS: the material chunk's name), and a child names a part's
// material by that name. The model is a box of two materials, red (the bottom) and grey (the rest), in both formats ----
{
  const BOX8 = "0 0 0 2 0 0 2 1 0 0 1 0 0 0 4 2 0 4 2 1 4 0 1 4";
  const daeTwoMaterials = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="1" name="meter"/><up_axis>Y_UP</up_axis></asset>
<library_effects>
<effect id="fr"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>1 0 0 1</color></diffuse></lambert></technique></profile_COMMON></effect>
<effect id="fg"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>0.5 0.5 0.5 1</color></diffuse></lambert></technique></profile_COMMON></effect>
</library_effects>
<library_materials><material id="mRed" name="red"><instance_effect url="#fr"/></material><material id="mGrey" name="grey"><instance_effect url="#fg"/></material></library_materials>
<library_geometries><geometry id="g"><mesh>
<source id="pos"><float_array id="pa" count="24">${BOX8}</float_array><technique_common><accessor count="8" source="#pa" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="vs"><input semantic="POSITION" source="#pos"/></vertices>
<triangles count="2" material="red"><input semantic="VERTEX" source="#vs" offset="0"/><p>0 1 2 0 2 3</p></triangles>
<triangles count="10" material="grey"><input semantic="VERTEX" source="#vs" offset="0"/><p>4 5 6 4 6 7 0 1 5 0 5 4 1 2 6 1 6 5 2 3 7 2 7 6 3 0 4 3 4 7</p></triangles>
</mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="vs1"><node name="Two"><instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="red" target="#mRed"/><instance_material symbol="grey" target="#mGrey"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#vs1"/></scene>
</COLLADA>
`;
  // the same box as a 3DS file (its own chunks; the 3DS reader takes the vertices as the file has them)
  const c3 = (id: number, ...parts: Uint8Array[]): Uint8Array => {
    const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      body.set(p, at);
      at += p.length;
    }
    const out = new Uint8Array(6 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, id, true);
    dv.setUint32(2, 6 + body.length, true);
    out.set(body, 6);
    return out;
  };
  const s3 = (s: string): Uint8Array => new Uint8Array([...new TextEncoder().encode(s), 0]);
  const u16 = (...v: number[]): Uint8Array => {
    const out = new Uint8Array(2 * v.length);
    v.forEach((x, i) => new DataView(out.buffer).setUint16(2 * i, x, true));
    return out;
  };
  const f32 = (...v: number[]): Uint8Array => {
    const out = new Uint8Array(4 * v.length);
    v.forEach((x, i) => new DataView(out.buffer).setFloat32(4 * i, x, true));
    return out;
  };
  const colourChunk = (r: number, g: number, b: number): Uint8Array => c3(0x0011, new Uint8Array([r, g, b]));
  const mat3 = (name: string, r: number, g: number, b: number): Uint8Array => c3(0xafff, c3(0xa000, s3(name)), c3(0xa020, colourChunk(r, g, b)));
  const tris: number[] = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const faces: Uint8Array = c3(0x4120, u16(12), u16(...tris.flatMap((v, i) => (i % 3 === 2 ? [v, 0] : [v]))), c3(0x4130, s3("red"), u16(2, 0, 1)), c3(0x4130, s3("grey"), u16(10, ...Array.from({ length: 10 }, (_, i) => i + 2))));
  const mesh3 = c3(0x4000, s3("Two"), c3(0x4100, c3(0x4110, u16(8), f32(...BOX8.split(" ").map(Number))), faces));
  const threeDs = c3(0x4d4d, c3(0x0002, u16(3, 0)), c3(0x3d3d, mat3("red", 255, 0, 0), mat3("grey", 128, 128, 128), mesh3));
  const piece = (name: string, model: string, children: string, attrs = ""): string =>
    `<pieceOfFurniture name='${name}' model='${model}' x='0' y='0' width='200' depth='100' height='400'${attrs}>${children}</pieceOfFurniture>`;
  const greyBlue = `<material name='grey' color='FF0000FF'/>`;
  const dae = (body: string, extra: Record<string, Uint8Array | string> = {}) => readSh3d(zipOf({ "Home.xml": home(body), "m/two.dae": daeTwoMaterials, ...extra }), "dae.sh3d");
  const ddd = (body: string) => readSh3d(zipOf({ "Home.xml": home(body), "m/two.3ds": threeDs }), "3ds.sh3d");

  // Collada: the grey child recolours the grey parts blue; the red keeps its own colour; the parts carry their names
  const col = dae(piece("Col", "m/two.dae", greyBlue) + piece("Plain", "m/two.dae", ""));
  check(JSON.stringify(coloursOf(col.parts.filter((p) => p.name === "Col"))) === JSON.stringify(["0.00,0.00,1.00", "1.00,0.00,0.00"]), `a Collada material child recolours its material's parts by name (got ${JSON.stringify(coloursOf(col.parts.filter((p) => p.name === "Col")))})`);
  check(JSON.stringify(coloursOf(col.parts.filter((p) => p.name === "Plain"))) === JSON.stringify(["0.50,0.50,0.50", "1.00,0.00,0.00"]), "the same Collada piece with no child keeps both colours");
  check(near(areaOf(col.parts.filter((p) => p.name === "Col")), areaOf(col.parts.filter((p) => p.name === "Plain")), 1), "a Collada piece with a material child has the same faces as without");
  // a child named for a material's id matches nothing (Sweet Home 3D matches the material's name), and is counted
  const byId = dae(piece("ById", "m/two.dae", `<material name='mGrey' color='FF0000FF'/>`));
  check(JSON.stringify(coloursOf(byId.parts.filter((p) => p.name === "ById"))) === JSON.stringify(["0.50,0.50,0.50", "1.00,0.00,0.00"]), "a Collada child named for a material's id changes nothing");
  check(byId.skipped["material child naming no material of the model"] === 1, `and is counted (skipped ${JSON.stringify(byId.skipped)})`);
  // the piece's own colour wins over the child, as for OBJ
  const own = dae(piece("Own", "m/two.dae", greyBlue, " color='FFFF0000'"));
  check(JSON.stringify(coloursOf(own.parts.filter((p) => p.name === "Own"))) === JSON.stringify(["1.00,0.00,0.00"]), "a Collada piece's colour wins over its material children");

  // 3DS: the same, the grey material's chunk name is the child's name
  const tds = ddd(piece("Tds", "m/two.3ds", greyBlue) + piece("TdsPlain", "m/two.3ds", ""));
  check(JSON.stringify(coloursOf(tds.parts.filter((p) => p.name === "Tds"))) === JSON.stringify(["0.00,0.00,1.00", "1.00,0.00,0.00"]), `a 3DS material child recolours its material's parts by name (got ${JSON.stringify(coloursOf(tds.parts.filter((p) => p.name === "Tds")))})`);
  check(near(areaOf(tds.parts.filter((p) => p.name === "Tds")), areaOf(tds.parts.filter((p) => p.name === "TdsPlain")), 1), "a 3DS piece with a material child has the same faces as without");
  const tdsUndeclared = ddd(piece("TdsNo", "m/two.3ds", `<material name='green' color='FF00FF00'/>`));
  check(tdsUndeclared.skipped["material child naming no material of the model"] === 1 && JSON.stringify(coloursOf(tdsUndeclared.parts.filter((p) => p.name === "TdsNo"))) === JSON.stringify(["0.50,0.50,0.50", "1.00,0.00,0.00"]), "a 3DS child of a name the file does not declare changes nothing and is counted");

  // a 3DS model is z up in its file, and taller than it is deep: a pyramid on a base 2 by 1 at z 0, its apex at z 4 over the
  // base's middle. Max3DSLoader turns it (rotX(-PI/2)) before the piece is sized, so its height goes up the piece's height (400 cm):
  // the piece is 200 wide, 100 deep, 400 high, so the parts span 2000 by 1000 by 4000 mm, and the apex is at the top, over the middle
  const PYR = [0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0, 1, 0.5, 4];
  const pyrTris = [0, 2, 1, 0, 3, 2, 0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4];
  const pyrFaces = c3(0x4120, u16(6), u16(...pyrTris.flatMap((v, i) => (i % 3 === 2 ? [v, 0] : [v]))));
  const pyr3ds = c3(0x4d4d, c3(0x0002, u16(3, 0)), c3(0x3d3d, c3(0x4000, s3("Pyr"), c3(0x4100, c3(0x4110, u16(5), f32(...PYR)), pyrFaces))));
  const pyr = readSh3d(zipOf({ "Home.xml": home(piece("Pyr", "m/pyr.3ds", "")), "m/pyr.3ds": pyr3ds }), "pyr.sh3d");
  const pyrParts = pyr.parts.filter((p) => p.name === "Pyr");
  const pb = boundsOf(pyrParts);
  check(near(pb[3] - pb[0], 2000, 1) && near(pb[4] - pb[1], 1000, 1) && near(pb[5] - pb[2], 4000, 1) && near(pb[2], 0, 1), `a 3DS model's width, depth and height go along x, y and z (extent ${(pb[3] - pb[0]).toFixed(1)} x ${(pb[4] - pb[1]).toFixed(1)} x ${(pb[5] - pb[2]).toFixed(1)} mm, from z ${pb[2].toFixed(1)})`);
  const apexes = pyrParts.flatMap((p) => facesOf(p).flatMap((f) => Array.from({ length: f.length / 3 }, (_, k) => [f[3 * k], f[3 * k + 1], f[3 * k + 2]]))).filter((v) => near(v[2], pb[5], 1));
  check(apexes.length > 0 && apexes.every((v) => near(v[0], (pb[0] + pb[3]) / 2, 1) && near(v[1], (pb[1] + pb[4]) / 2, 1)), `the 3DS apex is at the piece's top, over its middle (${apexes.length} corners at z ${pb[5].toFixed(1)})`);
}

// ---- stair cut-outs: a staircase on level 0 reaching level 1 takes its footprint out of the level 1 floor (and out of the
// level 0 ceiling below its top); a stair that stops short takes nothing ----
{
  const levels =
    `<level id='l0' name='Ground' elevation='0' floorThickness='12' height='250' elevationIndex='0'/>` +
    `<level id='l1' name='First' elevation='262' floorThickness='12' height='250' elevationIndex='1'/>`;
  const square = `<point x='0' y='0'/><point x='400' y='0'/><point x='400' y='300'/><point x='0' y='300'/>`;
  const rooms = `<room level='l1'>${square}</room><room level='l0'>${square}</room>`;
  // an L of 95% of the 100 x 100 cm box: its area is 0.95 m²
  const stair = (h: number): string =>
    `<pieceOfFurniture name='Stair' level='l0' model='m/box2.obj' x='200' y='150' width='100' depth='100' height='${h}' staircaseCutOutShape='M0,0 v0.9 h0.5 v0.1 h0.5 v-1 z'/>`;
  const files = (h: number) => zipOf({ "Home.xml": home(levels + rooms + stair(h)), "m/box2.obj": twoMatObj, "m/box2.mtl": twoMatMtl });
  const up = readSh3d(files(300), "stair.sh3d");
  const floorFirst = up.parts.filter((p) => p.tag === "Floors" && p.group === "First");
  const ceilGround = up.parts.filter((p) => p.tag === "Ceilings" && p.group === "Ground");
  const floorGround = up.parts.filter((p) => p.tag === "Floors" && p.group === "Ground");
  const ceilFirst = up.parts.filter((p) => p.tag === "Ceilings" && p.group === "First");
  check(near(areaOf(floorFirst), 12e6 - 0.95e6, 1e2), `the level 1 floor has the 0.95 m² cut-out taken out (area ${areaOf(floorFirst) / 1e6} m², expected 11.05)`);
  check(near(areaOf(ceilGround), 12e6 - 0.95e6, 1e2), `the level 0 ceiling under the stair's top is cut the same (area ${areaOf(ceilGround) / 1e6} m²)`);
  check(near(areaOf(floorGround), 12e6, 1) && near(areaOf(ceilFirst), 12e6, 1), "the level 0 floor (the stair starts on it) and the top level's ceiling are not cut");
  // plan (cm) of the cut's inside point (175, 150) is under no floor triangle; (175, 195) is outside the L and under one
  const under = (parts: readonly MeshPart[], x: number, y: number): number => {
    let n = 0;
    const s = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => (ax - cx) * (by - cy) - (bx - cx) * (ay - cy);
    for (const p of parts)
      for (const f of facesOf(p))
        for (let i = 0; i + 8 < f.length; i += 9) {
          const [ax, ay, bx, by, cx, cy] = [f[i], f[i + 1], f[i + 3], f[i + 4], f[i + 6], f[i + 7]];
          const d1 = s(x * 10, -y * 10, ax, ay, bx, by);
          const d2 = s(x * 10, -y * 10, bx, by, cx, cy);
          const d3 = s(x * 10, -y * 10, cx, cy, ax, ay);
          if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) n++;
        }
    return n;
  };
  check(under(floorFirst, 175, 150) === 0 && under(floorFirst, 175, 195) > 0, `no level 1 floor under the cut (${under(floorFirst, 175, 150)} triangles) and floor under the rest of the room (${under(floorFirst, 175, 195)})`);
  const low = readSh3d(files(100), "stair-low.sh3d");
  check(near(areaOf(low.parts.filter((p) => p.tag === "Floors" && p.group === "First")), 12e6, 1) && near(areaOf(low.parts.filter((p) => p.tag === "Ceilings" && p.group === "Ground")), 12e6, 1), "a stair 1 m high reaches neither the level 1 floor nor the level 0 ceiling, so nothing is cut");
}

// ---- refusals ----
check(throwsWith(() => readSh3d(zipOf({ Home: "\xac\xed\x00\x05" }), "old.sh3d"), "older than 5.3"), "a pre-5.3 home (only Home) is refused with the 5.3 message");
check(throwsWith(() => readSh3d(zipOf({ "Home.xml": home("") }), "chair.sh3f"), "furniture library"), "a .sh3f furniture library is refused");
check(throwsWith(() => readSh3d(zipOf({ "Home.xml": home("") }), "tex.sh3t"), "texture library"), "a .sh3t texture library is refused");
check(throwsWith(() => readSh3d(zipOf({ "Home.xml": home("") }), "plug.sh3p"), "plugin"), "a .sh3p plugin is refused");

// ---- skipped pieces are counted ----
{
  const body =
    `<pieceOfFurniture name='NoFile' model='missing' x='0' y='0' width='10' depth='10' height='10'/>` +
    `<pieceOfFurniture name='Hidden' model='m1' x='0' y='0' width='10' depth='10' height='10' visible='false'/>` +
    `<dimensionLine xStart='0' yStart='0' xEnd='1' yEnd='1' offset='0'/>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), m1: boxObj }), "skips.sh3d");
  check(f.skipped["missing model"] === 1 && f.skipped["invisible piece"] === 1 && f.skipped["dimension line"] === 1, `skips counted: ${JSON.stringify(f.skipped)}`);
}

// ---- a SketchUp Collada model: inches, z up, with an edge <lines> (so the reader makes it a tree whose faces sit
// on the tree, not in its parts), and its picture in a subfolder of the model's folder. The faces must come in,
// turned to y up and fitted to the piece's 100 x 40 x 80 cm box, and the picture must be found ----
{
  const sketchup = `<?xml version="1.0" encoding="UTF-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="0.0254" name="inch"/><up_axis>Z_UP</up_axis></asset>
<library_images><image id="im1"><init_from>model/tex.png</init_from></image></library_images>
<library_effects><effect id="e1"><profile_COMMON>
<newparam sid="surf"><surface type="2D"><init_from>im1</init_from></surface></newparam>
<newparam sid="samp"><sampler2D><source>surf</source></sampler2D></newparam>
<technique sid="COMMON"><lambert><diffuse><texture texture="samp" texcoord="UVSET0"/></diffuse></lambert></technique>
</profile_COMMON></effect></library_effects>
<library_materials><material id="m1" name="wood"><instance_effect url="#e1"/></material></library_materials>
<library_geometries><geometry id="g"><mesh>
<source id="pos"><float_array id="pa" count="24">0 0 0 2 0 0 2 4 0 0 4 0 0 0 1 2 0 1 2 4 1 0 4 1</float_array>
<technique_common><accessor count="8" source="#pa" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="vs"><input semantic="POSITION" source="#pos"/></vertices>
<triangles count="12" material="m1"><input semantic="VERTEX" source="#vs" offset="0"/><p>0 2 1 0 3 2 4 5 6 4 6 7 0 1 5 0 5 4 3 6 2 3 7 6 0 4 7 0 7 3 1 2 6 1 6 5</p></triangles>
<lines count="1" material="m1"><input semantic="VERTEX" source="#vs" offset="0"/><p>0 4</p></lines>
</mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="vs1"><node name="Box"><instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="m1" target="#m1"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#vs1"/></scene>
</COLLADA>
`;
  const body = `<pieceOfFurniture name='Box' model='m/model.dae' x='0' y='0' width='100' depth='40' height='80'/>`;
  const f = readSh3d(zipOf({ "Home.xml": home(body), "m/model.dae": sketchup, "m/model/tex.png": new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) }), "sketchup.sh3d");
  const box = f.parts.filter((p) => p.name === "Box");
  const faces = box.reduce((n, p) => n + faceCount(p), 0);
  const b = boundsOf(box);
  check(faces === 12, `a SketchUp Collada model with edge lines gives its 12 faces (got ${faces})`);
  check(!f.skipped["model with no faces read"], `the model is not skipped as having no faces (skipped ${JSON.stringify(f.skipped)})`);
  check(near(b[3] - b[0], 1000) && near(b[4] - b[1], 400) && near(b[5] - b[2], 800), `the box fills 100 x 40 x 80 cm (got ${b[3] - b[0]} x ${b[4] - b[1]} x ${b[5] - b[2]} mm)`);
  check(near(b[2], 0), `the box sits on the floor (bottom ${b[2]} mm)`);
  check((f.textures ?? []).length === 1 && !(f.warnings ?? []).some((w) => /not saved in the file/.test(w)), `the picture in the model's subfolder is read (textures ${(f.textures ?? []).length})`);
  // the same model without its edges, so the picture is the only thing this one tests
  const plain = readSh3d(zipOf({ "Home.xml": home(body), "m/model.dae": sketchup.replace(/<lines[\s\S]*?<\/lines>/, ""), "m/model/tex.png": new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) }), "plain.sh3d");
  check((plain.textures ?? []).length === 1 && plain.parts.some((p) => p.name === "Box" && faceCount(p) === 12), `a model with no edges gives its faces and its subfolder picture (textures ${(plain.textures ?? []).length})`);
}

// ---- the sample homes, when the folder is there ----

// ---- openings cut the walls they sit in (a volume and position check of each cut) ----
/** The volume of a part's triangles (signed, so it is only right when every face faces out), in cm³. */
function volumeOf(parts: readonly MeshPart[]): number {
  let v = 0;
  for (const p of parts)
    for (const f of facesOf(p))
      for (let i = 0; i + 8 < f.length; i += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = f.slice(i, i + 9);
        v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
      }
  return v / 1000; // mm³ to cm³
}
/** The walls of a home made with one wall and the given openings: its volume in cm³ and the cut report. */
function wallWith(walls: string, openings: string, extra: Record<string, string | Uint8Array> = {}) {
  const f = readSh3d(zipOf({ "Home.xml": home(walls + openings), "box.obj": boxObj, ...extra }), "cut.sh3d");
  return { f, walls: f.parts.filter((p) => p.tag === "Walls"), vol: volumeOf(f.parts.filter((p) => p.tag === "Walls")) };
}
const wall500 = `<wall id='w' xStart='0' yStart='0' xEnd='500' yEnd='0' thickness='20' height='250'/>`;
const door = (attrs: string): string => `<doorOrWindow name='Door' model='box.obj' ${attrs}/>`;
const FULL = 500 * 20 * 250; // the wall, cm³
{
  // a door 100 wide, 210 high, 20 deep at the middle of the wall cuts 100 x 20 x 210 cm through it
  const a = wallWith(wall500, door("x='250' y='0' angle='0' width='100' depth='20' height='210'"));
  check(near(a.vol, FULL - 100 * 20 * 210, 1e-3), `a door cuts its full width and height through the wall (volume ${a.vol} cm³, expected ${FULL - 42000})`);
  check(a.f.skipped["missing model"] === undefined && sh3dCuts(zipOf({ "Home.xml": home(wall500 + door("x='250' y='0' angle='0' width='100' depth='20' height='210'")), "box.obj": boxObj }), "c.sh3d").cut === 1, "the cut is counted as one opening in one wall");
  // a window: the cut is the wall part that is left in the file (wallLeft, wallWidth, wallTop, wallHeight), up from the floor
  const w = wallWith(wall500, door("x='250' y='0' angle='0' width='100' depth='20' height='200' elevation='100' wallLeft='0.25' wallWidth='0.5' wallHeight='0.5' wallTop='0.25'"));
  check(near(w.vol, FULL - 50 * 20 * 100, 1e-3), `a window with wall parts cuts 50 x 20 x 100 cm (volume ${w.vol} cm³, expected ${FULL - 100000})`);
  // a door shallower than the wall, not both sides: a pocket, 10 cm deep; with wallCutOutOnBothSides it goes through
  const pocket = wallWith(wall500, door("x='250' y='0' angle='0' width='100' depth='10' height='210'"));
  check(near(pocket.vol, FULL - 100 * 10 * 210, 1e-3), `a 10 cm door in a 20 cm wall cuts a 10 cm pocket (volume ${pocket.vol} cm³)`);
  const both = wallWith(wall500, door("x='250' y='0' angle='0' width='100' depth='10' height='210' wallCutOutOnBothSides='true'"));
  check(near(both.vol, FULL - 100 * 20 * 210, 1e-3), `wallCutOutOnBothSides cuts the wall through (volume ${both.vol} cm³)`);
  // two doors in one wall are two cuts
  const two = wallWith(wall500, door("x='100' y='0' angle='0' width='80' depth='20' height='210'") + door("x='400' y='0' angle='0' width='80' depth='20' height='210'"));
  check(near(two.vol, FULL - 2 * 80 * 20 * 210, 1e-3), `two doors cut two holes (volume ${two.vol} cm³)`);
  // a door on the wall's side but outside its thickness cuts nothing
  const off = wallWith(wall500, door("x='250' y='100' angle='0' width='100' depth='20' height='210'"));
  check(near(off.vol, FULL, 1e-3), `a door 1 m off the wall cuts nothing (volume ${off.vol} cm³)`);
  // the cut sits where the door is: no wall face centre falls inside the hole, on the left of the wall or the right
  const inside = (f: MeshFile, x0: number, x1: number): number => {
    let n = 0;
    for (const p of f.parts.filter((q) => q.tag === "Walls"))
      for (const face of facesOf(p))
        for (let i = 0; i + 8 < face.length; i += 9) {
          const cx = (face[i] + face[i + 3] + face[i + 6]) / 3;
          const cy = (face[i + 1] + face[i + 4] + face[i + 7]) / 3;
          const cz = (face[i + 2] + face[i + 5] + face[i + 8]) / 3;
          // the wall's side faces sit at y ±1000 mm and its ends in the hole's own jambs at x0 and x1: strictly inside the
          // hole's x and z, and across the wall, a face centre there means the cut did not take
          if (cx > x0 && cx < x1 && cy >= -1000 && cy <= 1000 && cz > 0 && cz < 2100) n++;
        }
    return n;
  };
  // the jambs of a cut sit in planes x = const: a cut from x 2000 to 2250 has its jambs at 2000 and 2250 (in mm)
  const jambsAt = (f: MeshFile, x: number): number => {
    let n = 0;
    for (const p of f.parts.filter((q) => q.tag === "Walls"))
      for (const face of facesOf(p))
        for (let i = 0; i + 8 < face.length; i += 9)
          if (Math.abs(face[i] - x) < 1e-6 && Math.abs(face[i + 3] - x) < 1e-6 && Math.abs(face[i + 6] - x) < 1e-6) n++;
    return n;
  };
  const left = wallWith(wall500, door("x='250' y='0' angle='0' width='100' depth='20' height='210' wallLeft='0' wallWidth='0.25'"));
  check(inside(left.f, 2001, 2249) === 0 && jambsAt(left.f, 2250) > 0 && jambsAt(left.f, 2750) === 0, `a left part of the door (wallLeft 0, wallWidth 0.25) cuts x 2000 to 2250 mm: its jamb at 2250 (${jambsAt(left.f, 2250)} faces), none at 2750 (${jambsAt(left.f, 2750)})`);
  const mirrored = wallWith(wall500, door("x='250' y='0' angle='0' width='100' depth='20' height='210' wallLeft='0' wallWidth='0.25' modelMirrored='true'"));
  check(inside(mirrored.f, 2751, 2999) === 0 && jambsAt(mirrored.f, 2750) > 0 && jambsAt(mirrored.f, 2250) === 0, `a mirrored door's cut moves to x 2750 to 3000 mm: its jamb at 2750 (${jambsAt(mirrored.f, 2750)} faces), none at 2250 (${jambsAt(mirrored.f, 2250)})`);
  // a sloping wall: 250 cm at the start, 150 cm at the end, the cut from the floor to 210 cm
  const slope = wallWith(`<wall id='s' xStart='0' yStart='0' xEnd='500' yEnd='0' thickness='20' height='250' heightAtEnd='150'/>`, door("x='250' y='0' angle='0' width='100' depth='20' height='210'"));
  // the cut is the wall's top (250 - 0.2 s) from s 200 to 300, times 20 cm: 400 000 cm³
  check(near(slope.vol, 2000000 - 400000, 1e-3), `a door in a sloping wall cuts up to the sloping top (volume ${slope.vol} cm³, expected 1600000)`);
  // a cut-out shape: a rectangle inside the door's 0..1 square, y down, is cut by its bounds
  const shaped = wallWith(wall500, door("x='250' y='0' angle='0' width='100' depth='20' height='200' cutOutShape='M0.11,0.06 v0.875 h0.78 v-0.875 z'"));
  check(near(shaped.vol, FULL - 78 * 20 * (0.94 - 0.065) * 200, 1e-3), `a rectangular cut-out shape cuts its bounds (volume ${shaped.vol} cm³)`);
  // a cut-out shape with an arc is cut as its outline: an arch of 0.9571 of the unit square (a rectangle 0.8 tall and
  // a half ellipse 0.5 by 0.2 on top), so 100 x 210 cm x 0.9571 x 20 cm deep, through the whole wall
  const arcShape = `cutOutShape='M0,1 v-0.8 a0.5,0.2 0 1,1 1,0 v0.8 z'`;
  const arc = wallWith(wall500, door(`x='250' y='0' angle='0' width='100' depth='20' height='210' ${arcShape}`));
  const archCm3 = (0.8 + (Math.PI * 0.5 * 0.2) / 2) * 100 * 210 * 20;
  check(near(FULL - arc.vol, archCm3, archCm3 * 1e-3), `a cut-out shape with an arc is cut as its outline (removed ${FULL - arc.vol} cm³, expected ${archCm3.toFixed(0)})`);
  check(sh3dCuts(zipOf({ "Home.xml": home(wall500 + door(`x='250' y='0' angle='0' width='100' depth='20' height='210' ${arcShape}`)), "box.obj": boxObj }), "a.sh3d").outlined === 1, "the arch-shaped opening is counted as outlined");
  // a cut-out shape that is an SVG document (as Blender writes them) is not read: its box is cut and it is counted as unread
  const svgShape = `cutOutShape='&lt;?xml version=&quot;1.0&quot;?&gt;&lt;svg viewBox=&quot;0 0 0 0&quot;&gt;&lt;/svg&gt;'`;
  check(sh3dCuts(zipOf({ "Home.xml": home(wall500 + door(`x='250' y='0' angle='0' width='100' depth='20' height='210' ${svgShape}`)), "box.obj": boxObj }), "u.sh3d").unread === 1, "an SVG cut-out shape is counted as unread and cut by its box");
  // a door with no cut-out shape in the file is cut by the front outline of its model (ModelManager.getFrontArea with no shape):
  // the faces that look along +z, here one triangle (0,0), (2,0), (1,2) in the front, with its back triangle, which does not count.
  // The door is 100 wide and 210 high, so the cut is the triangle's half of the box, 0.5 x 100 x 210 x 20 cm³
  const triObj = `v 0 0 0\nv 2 0 0\nv 1 2 0\nv 0 0 1\nv 2 0 1\nv 1 2 1\nf 4 5 6\nf 1 3 2\nf 1 2 5 4\nf 2 3 6 5\nf 3 1 4 6\n`;
  const doorOf = (model: string, attrs: string): string => `<doorOrWindow name='Door' model='${model}' ${attrs}/>`;
  const dim = "x='250' y='0' angle='0' width='100' depth='20' height='210'";
  const tri = wallWith(wall500, doorOf("tri.obj", dim), { "tri.obj": triObj });
  check(near(tri.vol, FULL - 0.5 * 100 * 210 * 20, FULL * 1e-3), `a door with no cut-out shape is cut by its model's front triangle (volume ${tri.vol} cm³, expected ${FULL - 210000})`);
  const triCuts = sh3dCuts(zipOf({ "Home.xml": home(wall500 + doorOf("tri.obj", dim)), "box.obj": boxObj, "tri.obj": triObj }), "t.sh3d");
  check(triCuts.frontOutlined === 1 && triCuts.outlined === 1, `and is counted as cut by the front outline (frontOutlined ${triCuts.frontOutlined})`);
  const triWarn = readSh3d(zipOf({ "Home.xml": home(wall500 + doorOf("tri.obj", dim)), "box.obj": boxObj, "tri.obj": triObj }), "t.sh3d");
  check(!!triWarn.warnings?.some((w) => w.includes("front outline")), "the import notes say so");
  // a box model with no cut-out shape: its front is a rectangle, so the cut is the box, and it is not counted as outlined
  const boxFront = wallWith(wall500, doorOf("box.obj", dim));
  check(near(boxFront.vol, FULL - 100 * 20 * 210, 1e-3) && sh3dCuts(zipOf({ "Home.xml": home(wall500 + doorOf("box.obj", dim)), "box.obj": boxObj }), "b.sh3d").frontOutlined === 0, `a box model with no cut-out shape is cut by its box (volume ${boxFront.vol} cm³)`);
  // a model with no face looking along +z (only its back triangle) has no front outline: the box is cut
  const backObj = `v 0 0 0\nv 2 0 0\nv 1 2 0\nf 1 3 2\n`;
  const backOnly = wallWith(wall500, doorOf("back.obj", dim), { "back.obj": backObj });
  check(near(backOnly.vol, FULL - 100 * 20 * 210, 1e-3), `a model with no face toward +z is cut by its box (volume ${backOnly.vol} cm³)`);
  // an explicit default cut-out shape is the box, whatever the model's front is
  const explicitBox = wallWith(wall500, doorOf("tri.obj", dim + " cutOutShape='M0,0 v1 h1 v-1 z'"), { "tri.obj": triObj });
  check(near(explicitBox.vol, FULL - 100 * 20 * 210, 1e-3), `a door with the default cut-out shape is cut by its box (volume ${explicitBox.vol} cm³)`);
  // a door on a hidden level, or in a hidden group, cuts nothing
  const hiddenLevel = readSh3d(zipOf({ "Home.xml": home(`<level id='l0' elevation='0' height='250' floorThickness='12' visible='false'/><level id='l1' elevation='0' height='250' floorThickness='12'/>` + wall500.replace("<wall ", "<wall level='l1' ") + door("x='250' y='0' angle='0' width='100' depth='20' height='210' level='l0'")), "box.obj": boxObj }), "lv.sh3d");
  check(hiddenLevel.parts.filter((p) => p.tag === "Walls").length > 0 && near(volumeOf(hiddenLevel.parts.filter((p) => p.tag === "Walls")), FULL, 1e-3), "a door on a hidden level does not cut a wall on a shown one");
  // a door 0.2 degrees off its wall is cut as if parallel; a door 10 degrees off is not cut (counted as skewed)
  const near02 = wallWith(wall500, door("x='250' y='0' angle='0.0035' width='100' depth='20' height='210'"));
  check(near(near02.vol, FULL - 100 * 20 * 210, 5), `a door 0.2 degrees off its wall is cut (volume ${near02.vol} cm³)`);
  const skew = wallWith(wall500, door("x='250' y='0' angle='0.1745' width='100' depth='20' height='210'"));
  check(near(skew.vol, FULL, 1e-3) && sh3dCuts(zipOf({ "Home.xml": home(wall500 + door("x='250' y='0' angle='0.1745' width='100' depth='20' height='210'")), "box.obj": boxObj }), "s.sh3d").skewed === 1, `a door 10 degrees off its wall is not cut and is counted (volume ${skew.vol} cm³)`);
  // a door in a curved wall is not cut, and is counted as curved
  const curvedWall = `<wall id='c' xStart='0' yStart='0' xEnd='500' yEnd='0' thickness='20' height='250' arcExtent='1.5707963'/>`;
  check(sh3dCuts(zipOf({ "Home.xml": home(curvedWall + door("x='250' y='-60' angle='0' width='100' depth='20' height='210'")), "box.obj": boxObj }), "r.sh3d").curved === 1, "a door inside a curved wall's box is counted as curved, not cut");
  // a door in a curved wall cuts a hole of its footprint: a quarter circle of radius 100 cm (its centre at (0, 100), its
  // band 90 to 110 cm from the centre), from (0, 0) to (100, 100), 20 cm thick. A door 60 cm wide and 30 cm deep sits on
  // its middle, turned to the wall's tangent, at (70.71, 29.29): its footprint covers the band there, and reaches past
  // both faces (a footprint exactly as deep as the wall would leave the chords' faces on its boundary)
  const quarter = `<wall id='q' xStart='0' yStart='0' xEnd='100' yEnd='100' thickness='20' height='250' arcExtent='1.5707963267948966'/>`;
  const qDoor = (extra = ""): string => door(`x='70.7107' y='29.2893' angle='0.7853981633974483' width='60' depth='30' height='210' ${extra}`);
  const qWall = wallWith(quarter, "");
  const qCut = wallWith(quarter, qDoor());
  // the footprint's area inside the band, from a fine sampling of the footprint (1 mm steps), in cm²
  const footprintInBand = (): number => {
    const ux = Math.cos(Math.PI / 4);
    const uy = Math.sin(Math.PI / 4);
    let inside = 0;
    let total = 0;
    for (let i = 0; i < 600; i++)
      for (let j = 0; j < 200; j++) {
        const a = -30 + ((i + 0.5) * 60) / 600;
        const b = -15 + ((j + 0.5) * 30) / 200;
        const px = 70.7107 + ux * a - uy * b;
        const py = 29.2893 + uy * a + ux * b;
        const r = Math.hypot(px, py - 100);
        total++;
        if (r >= 90 && r <= 110) inside++;
      }
    return (inside / total) * 60 * 30;
  };
  const expected = footprintInBand() * 210;
  const removed = qWall.vol - qCut.vol;
  check(near(removed, expected, expected * 0.005), `a door in a curved wall removes its footprint's part of the wall (removed ${removed.toFixed(0)} cm³, expected ${expected.toFixed(0)})`);
  // a ray through the middle of the hole, along the door's depth at mid height, crosses no face; the same ray through
  // the whole wall with no door crosses its two faces
  const rayHits = (parts: readonly MeshPart[], o: number[], d: number[]): number => {
    let hits = 0;
    for (const p of parts)
      for (const f of facesOf(p))
        for (let i = 0; i + 8 < f.length; i += 9) {
          const e1 = [f[i + 3] - f[i], f[i + 4] - f[i + 1], f[i + 5] - f[i + 2]];
          const e2 = [f[i + 6] - f[i], f[i + 7] - f[i + 1], f[i + 8] - f[i + 2]];
          const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
          const a = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
          if (Math.abs(a) < 1e-12) continue;
          const s = [o[0] - f[i], o[1] - f[i + 1], o[2] - f[i + 2]];
          const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / a;
          if (u < 0 || u > 1) continue;
          const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
          const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / a;
          if (v < 0 || u + v > 1) continue;
          const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / a;
          if (t > 0 && t < 1) hits++;
        }
    return hits;
  };
  // in mm, the footprint's middle is (707.1, -292.9, 1050) on the output's plan (y flipped), and the wall's normal there is
  // (0.7071, 0.7071): the ray runs 30 cm to either side of it, across the wall at mid height
  const nrm = [Math.SQRT1_2, Math.SQRT1_2, 0];
  const mid = [707.107, -292.893, 1050];
  const ray = { o: [mid[0] - 300 * nrm[0], mid[1] - 300 * nrm[1], 1050], d: [600 * nrm[0], 600 * nrm[1], 0] };
  check(rayHits(qCut.f.parts.filter((p) => p.tag === "Walls"), ray.o, ray.d) === 0, "a ray through the hole's middle crosses no wall face");
  check(rayHits(qWall.f.parts.filter((p) => p.tag === "Walls"), ray.o, ray.d) === 2, "the same ray through the whole wall crosses its two faces");
  check(sh3dCuts(zipOf({ "Home.xml": home(quarter + qDoor()), "box.obj": boxObj }), "q.sh3d").curved === 0 && sh3dCuts(zipOf({ "Home.xml": home(quarter + qDoor()), "box.obj": boxObj }), "q.sh3d").cut === 1, "the door in the curved wall is counted as cut");
  // a door 1 m from the curved wall cuts nothing
  const far = wallWith(quarter, door("x='170.7107' y='129.2893' angle='0.7853981633974483' width='60' depth='20' height='210'"));
  check(near(far.vol, qWall.vol, 1e-3), `a door off the curved wall cuts nothing (volume ${far.vol} cm³)`);
}

const samples = process.env.SH3D_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/sh3d");
if (existsSync(samples)) {
  const files = readdirSync(samples).filter((n) => /\.sh3d$/i.test(n)).sort();
  for (const n of files) {
    const path = join(samples, n);
    const t0 = Date.now();
    try {
      const f: MeshFile = readSh3d(new Uint8Array(readFileSync(path)), n);
      const b = boundsOf(f.parts);
      const faces = f.parts.reduce((s, p) => s + faceCount(p), 0);
      const tags: Record<string, number> = {};
      for (const p of f.parts) tags[p.tag ?? "-"] = (tags[p.tag ?? "-"] ?? 0) + 1;
      const cuts = sh3dCuts(new Uint8Array(readFileSync(path)), n);
      console.log(
        `${n}: ${f.parts.length} parts, ${faces} faces, ${(Date.now() - t0) / 1000}s, tags ${JSON.stringify(tags)}, skipped ${JSON.stringify(f.skipped)}, cuts ${JSON.stringify(cuts)}, ` +
          `extent ${((b[3] - b[0]) / 1000).toFixed(2)} x ${((b[4] - b[1]) / 1000).toFixed(2)} x ${((b[5] - b[2]) / 1000).toFixed(2)} m` +
          (f.warnings ? ` warnings ${f.warnings.length}` : ""),
      );
      if (process.env.SH3D_PLAN_PNG && n === (process.env.SH3D_PLAN_FILE ?? files[0])) writePlanPng(f, process.env.SH3D_PLAN_PNG);
    } catch (e) {
      console.log(`${n}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/** A top-down PNG of the walls (dark) and floors (tinted), Y up as the plan is seen from above, to compare with the home's picture. */
function writePlanPng(f: MeshFile, out: string): void {
  const W = 900;
  const b = boundsOf(f.parts);
  const scale = (W - 20) / Math.max(b[3] - b[0], b[4] - b[1]);
  const H = Math.ceil((b[4] - b[1]) * scale) + 20;
  const px = new Uint8Array(W * H * 3).fill(255);
  const fill = (p: MeshPart, rgb: [number, number, number]): void => {
    for (const face of facesOf(p))
      for (let i = 0; i + 8 < face.length; i += 9) {
        const xs = [face[i], face[i + 3], face[i + 6]].map((x) => 10 + (x - b[0]) * scale);
        const ys = [face[i + 1], face[i + 4], face[i + 7]].map((y) => 10 + (b[4] - y) * scale);
        const x0 = Math.max(0, Math.floor(Math.min(...xs)));
        const x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
        const y0 = Math.max(0, Math.floor(Math.min(...ys)));
        const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const cx = x + 0.5;
            const cy = y + 0.5;
            const d = (xs[1] - xs[0]) * (cy - ys[0]) - (ys[1] - ys[0]) * (cx - xs[0]);
            const e = (xs[2] - xs[1]) * (cy - ys[1]) - (ys[2] - ys[1]) * (cx - xs[1]);
            const g = (xs[0] - xs[2]) * (cy - ys[2]) - (ys[0] - ys[2]) * (cx - xs[2]);
            if ((d >= 0 && e >= 0 && g >= 0) || (d <= 0 && e <= 0 && g <= 0)) {
              const o = (y * W + x) * 3;
              px[o] = rgb[0];
              px[o + 1] = rgb[1];
              px[o + 2] = rgb[2];
            }
          }
      }
  };
  for (const p of f.parts) if (p.tag === "Floors") fill(p, [220, 235, 250]);
  for (const p of f.parts) if (p.tag === "Walls") fill(p, [40, 40, 40]);
  const rows = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    rows[y * (W * 3 + 1)] = 0;
    rows.set(px.subarray(y * W * 3, (y + 1) * W * 3), y * (W * 3 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
  console.log(`plan written to ${out}`);
}

function crc32(buf: Buffer): number {
  let c: number;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return crc ^ 0xffffffff;
}

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
