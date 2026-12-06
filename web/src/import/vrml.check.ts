// Checks the VRML and X3D reader under Node. Run from web/:
//   npx tsx src/import/vrml.check.ts
// Each scene is written here as text and read by parseVrml: a transform placing an indexed face set with a
// colour and transparency; a DEF'd shape reused under two transforms (a USE); a rotated transform; per-face
// and per-vertex colours; a Box as twelve outward triangles (signed volume 8); the tessellated Sphere, Cylinder
// and Cone; an Extrusion with caps (volume 4, scaled volume 16); the same scene as X3D XML and as classic text
// (equal parts); an X3D UNIT in millimetres; a VRML 1.0 Separator with a translation; a gzipped file; a
// PixelTexture (a PNG in the file) and an ImageTexture with a URL (left plain, warned); PROTO and ROUTE; a
// Switch's choice; an Inline (counted); a line-only file (refused); and the files that must be refused.
// With WRL_SAMPLES set to a folder, each .wrl, .x3d, .x3dv or .wrz file in it is read and a row printed.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { parseVrml } from "./vrml.ts";
import { deflate } from "../export/flate.ts";
import { crc32 } from "../core/bytes.ts";
import type { MeshFile, MeshPart } from "./mesh.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

function faces(file: MeshFile): number[][] {
  return file.parts.flatMap((p) => p.faces);
}

/** Signed volume of a closed set of faces (fans from each face's first corner), from the origin. */
function volume(file: MeshFile): number {
  let v = 0;
  for (const f of faces(file))
    for (let k = 1; k + 1 < f.length / 3; k++) {
      const a = f.slice(0, 3);
      const b = f.slice(3 * k, 3 * k + 3);
      const c = f.slice(3 * k + 3, 3 * k + 6);
      v += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  return v;
}

const corners = (f: number[]): number[][] => {
  const out: number[][] = [];
  for (let i = 0; i < f.length; i += 3) out.push([f[i], f[i + 1], f[i + 2]]);
  return out;
};

/** A gzip file of some bytes, built with Rodeo's own deflate. */
function gzip(data: Uint8Array): Uint8Array {
  const z = deflate(data);
  const raw = z.subarray(2, z.length - 4);
  const tail = new Uint8Array(8);
  const dv = new DataView(tail.buffer);
  dv.setUint32(0, crc32(data), true);
  dv.setUint32(4, data.length, true);
  const out = new Uint8Array(10 + raw.length + 8);
  out.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3], 0);
  out.set(raw, 10);
  out.set(tail, 10 + raw.length);
  return out;
}

// 1. a transform placing an indexed face set, with a colour and transparency
{
  const f = parseVrml(
    enc(`#VRML V2.0 utf8
Transform { translation 1 2 3 children [
  Shape { appearance Appearance { material Material { diffuseColor 1 0 0 transparency 0.25 } }
    geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 1 1 0, 0 1 0] } coordIndex [0 1 2 3 -1] } } ] }`),
  );
  const p = f.parts[0];
  check(f.parts.length === 1 && p.faces.length === 1, "IndexedFaceSet under Transform: one part, one face");
  const c = corners(p.faces[0]);
  check(c.length === 4 && near(c[0][0], 1) && near(c[0][1], 2) && near(c[0][2], 3) && near(c[2][0], 2) && near(c[2][1], 3), "the face sits at the translation (1 2 3) and (2 3 3) is its far corner");
  check(p.color !== undefined && near(p.color.r, 1) && near(p.color.g, 0) && p.opacity !== undefined && near(p.opacity, 0.75), "diffuseColor and transparency 0.25 give colour (1 0 0) and opacity 0.75");
  check(f.frame?.mm === 1000 && f.frame?.yUp === true, "VRML frame: metres (1000 mm) and y up");
}

// 2. a DEF'd shape reused under two transforms (a USE)
{
  const f = parseVrml(
    enc(`#VRML V2.0 utf8
DEF Cube Shape { geometry Box { size 2 2 2 } }
Transform { translation 10 0 0 children [ USE Cube ] }
Transform { translation -10 0 0 children [ USE Cube ] }`),
  );
  const xs = faces(f).flatMap((fc) => corners(fc).map((c) => c[0]));
  check(faces(f).length === 36, "a DEF'd Box used three times gives 36 triangles");
  check(near(Math.min(...xs), -11) && near(Math.max(...xs), 11), "the USE copies sit at x = -10 and +10 as well as the original (extent -11 to 11)");
}

// 3. a rotated transform: a quarter turn about z moves (1, 0, 0) to (0, 1, 0)
{
  const f = parseVrml(
    enc(`#VRML V2.0 utf8
Transform { rotation 0 0 1 1.5707963267948966 children [
  Shape { geometry IndexedFaceSet { coord Coordinate { point [1 0 0, 2 0 0, 2 1 0] } coordIndex [0 1 2 -1] } } ] }`),
  );
  const c = corners(f.parts[0].faces[0]);
  check(near(c[0][0], 0, 1e-9) && near(c[0][1], 1, 1e-9) && near(c[1][1], 2, 1e-9), "a quarter turn about z takes (1 0 0) to (0 1 0) and (2 0 0) to (0 2 0)");
}

// 4. colour per face (colorPerVertex FALSE) and per vertex (averaged over the face's corners)
{
  const perFace = parseVrml(
    enc(`#VRML V2.0 utf8
Shape { appearance Appearance { material Material { diffuseColor 0 0 0 } } geometry IndexedFaceSet {
  color Color { color [1 0 0, 0 1 0] } colorPerVertex FALSE
  coord Coordinate { point [0 0 0, 1 0 0, 1 1 0, 0 1 0] } coordIndex [0 1 2 -1 0 2 3 -1] } }`),
  );
  const colours = perFace.parts.map((p) => p.color && [p.color.r, p.color.g]);
  check(perFace.parts.length === 2 && perFace.parts[0].faces.length === 1 && perFace.parts[1].faces.length === 1, "colorPerVertex FALSE gives each face its own colour: two parts, one face each");
  check(colours.some((c) => c && near(c[0], 1)) && colours.some((c) => c && near(c[1], 1)), "the parts are red (face 0) and green (face 1)");
  const perVertex = parseVrml(
    enc(`#VRML V2.0 utf8
Shape { geometry IndexedFaceSet {
  color Color { color [1 0 0, 0 1 0, 0 0 1, 0 0 0] }
  coord Coordinate { point [0 0 0, 1 0 0, 1 1 0, 0 1 0] } coordIndex [0 1 2 -1] } }`),
  );
  const col = perVertex.parts[0].color;
  check(col !== undefined && near(col.r, 1 / 3, 1e-6) && near(col.g, 1 / 3, 1e-6) && near(col.b, 1 / 3, 1e-6), "colorPerVertex TRUE averages the face's three colours to (1/3 1/3 1/3)");
}

// 5. primitives: a Box as twelve outward triangles, a tessellated Sphere, a Cylinder and a Cone
{
  const box = parseVrml(enc(`#VRML V2.0 utf8\nShape { geometry Box { size 2 2 2 } }`));
  check(faces(box).length === 12 && faces(box).every((f) => f.length === 9), "a Box is twelve triangles");
  check(near(volume(box), 8, 1e-9), "the Box's faces face out (signed volume 8)");
  const sphere = parseVrml(enc(`#VRML V2.0 utf8\nShape { geometry Sphere { radius 1 } }`));
  const sv = volume(sphere);
  check(faces(sphere).length === 528 && sv > 4.0 && sv < 4.19, `a Sphere of 24 segments, 12 rings: 528 triangles, volume ${sv.toFixed(3)} just under 4.189`);
  const cyl = parseVrml(enc(`#VRML V2.0 utf8\nShape { geometry Cylinder { radius 1 height 2 } }`));
  const cv = volume(cyl);
  check(faces(cyl).length === 96 && cv > 6.1 && cv < 6.3, `a Cylinder: 96 triangles, volume ${cv.toFixed(3)} (24-gon, about 6.21)`);
  const cone = parseVrml(enc(`#VRML V2.0 utf8\nShape { geometry Cone { bottomRadius 1 height 2 } }`));
  const kv = volume(cone);
  check(faces(cone).length === 48 && kv > 2.0 && kv < 2.1, `a Cone: 48 triangles, volume ${kv.toFixed(3)} (about 2.07)`);
}

// 6. an Extrusion: the default square section along the default spine, with caps; then scaled
{
  const e = parseVrml(enc(`#VRML V2.0 utf8\nShape { geometry Extrusion { } }`));
  check(faces(e).length === 12, "an Extrusion of the default square has 8 side and 4 cap triangles");
  check(near(volume(e), 4, 1e-9), "its volume is 4 (a 2 by 2 section over a length of 1), faces out");
  const s = parseVrml(enc(`#VRML V2.0 utf8\nShape { geometry Extrusion { scale [2 2] } }`));
  check(near(volume(s), 16, 1e-9), "scale 2 2 on the section gives volume 16");
}

// 7. X3D XML and classic text of one scene give equal parts
{
  const classic = `#X3D V3.3 utf8
PROFILE Interchange
DEF Spin Transform { rotation 0 1 0 0.5 translation 2 0 0 children [
  Shape { appearance Appearance { material Material { diffuseColor 0 1 0 } }
    geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 1 1 0, 0 1 0] } coordIndex [0 1 2 3 -1] } } ] }
Shape { geometry Box { size 1 2 3 } }`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<X3D profile="Interchange" version="3.3">
  <Scene>
    <Transform DEF="Spin" rotation="0 1 0 0.5" translation="2 0 0">
      <Shape>
        <Appearance><Material diffuseColor="0 1 0"/></Appearance>
        <IndexedFaceSet coordIndex="0 1 2 3 -1">
          <Coordinate point="0 0 0, 1 0 0, 1 1 0, 0 1 0"/>
        </IndexedFaceSet>
      </Shape>
    </Transform>
    <Shape><Box size="1 2 3"/></Shape>
  </Scene>
</X3D>`;
  const a = parseVrml(enc(classic));
  const b = parseVrml(enc(xml));
  const same = JSON.stringify(a.parts.map((p) => [p.name, p.color, p.faces])) === JSON.stringify(b.parts.map((p) => [p.name, p.color, p.faces]));
  check(same && a.parts.length > 0, "the X3D XML file and the classic text of one scene give the same parts, faces and colours");
}

// 8. X3D UNIT: a factor of 0.001 metre per unit is one millimetre a unit
{
  const f = parseVrml(enc(`#X3D V3.3 utf8\nUNIT length "mm" 0.001\nShape { geometry Box { size 1000 1000 1000 } }`));
  check(f.frame?.mm === 1 && f.frame.yUp, "X3D UNIT length 0.001 gives one millimetre a unit");
}

// 9. VRML 1.0: a Separator holding a translation, a colour and a face set
{
  const f = parseVrml(
    enc(`#VRML V1.0 ascii
Separator {
  Transform { translation 1 0 0 }
  Material { diffuseColor [0 0 1] }
  Coordinate3 { point [0 0 0, 1 0 0, 0 1 0] }
  IndexedFaceSet { coordIndex [0, 1, 2, -1] }
}
Separator { Coordinate3 { point [5 5 5] } }`),
  );
  const p = f.parts[0];
  check(f.parts.length === 1 && near(corners(p.faces[0])[0][0], 1) && near(corners(p.faces[0])[1][0], 2), "VRML 1.0: the Separator's translation places its face set (x from 1 to 2)");
  check(p.color !== undefined && near(p.color.b, 1), "VRML 1.0: the Material's diffuseColor colours it blue");
  check(f.frame?.mm === 1000, "VRML 1.0 frame: metres");
}

// 10. a gzipped file reads as the file itself
{
  const text = enc(`#VRML V2.0 utf8\nShape { geometry Box { size 2 2 2 } }`);
  const plain = parseVrml(text);
  const packed = parseVrml(gzip(text));
  check(faces(packed).length === faces(plain).length && near(volume(packed), 8, 1e-9), "a gzipped .wrz reads like the plain file (12 triangles, volume 8)");
}

// 11. a PixelTexture (an image in the file) and an ImageTexture with a URL (left plain, warned)
{
  const f = parseVrml(
    enc(`#VRML V2.0 utf8
Shape { appearance Appearance { texture PixelTexture { image 2 1 3 0xff0000 0x00ff00 } }
  geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 1 1 0] } coordIndex [0 1 2 -1]
    texCoord TextureCoordinate { point [0 0, 1 0, 1 1] } } }
Shape { appearance Appearance { texture ImageTexture { url "wood.png" } }
  geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 1 1 0] } coordIndex [0 1 2 -1]
    texCoord TextureCoordinate { point [0 0, 1 0, 1 1] } } }`),
  );
  const t = f.textures?.[0];
  check(t !== undefined && t.mime === "image/png" && t.image[1] === 0x50 && t.image[2] === 0x4e, "a PixelTexture's pixels are written as a PNG texture");
  const textured = f.parts.filter((p) => p.texture !== undefined);
  check(textured.length === 1 && textured[0].uvs !== undefined && textured[0].uvs.length === 1 && textured[0].uvs[0].length === 6, "the textured part carries its (u, v) per corner");
  check(f.parts.length === 2 && f.warnings?.some((w) => w.includes("wood.png")) === true, "the URL texture leaves its face plain and says the file is not read");
}

// 12. PROTO definitions and their instances, ROUTE, a Switch, an Inline, a Text and a line set
{
  const f = parseVrml(
    enc(`#VRML V2.0 utf8
PROTO Thing [ field SFFloat size 1 ] { Shape { geometry Box { size 1 1 1 } } }
Thing { size 2 }
DEF Clock TimeSensor { cycleInterval 2 }
DEF Pick Switch { whichChoice 1 choice [
  Shape { geometry Box { size 1 1 1 } }
  Shape { geometry Box { size 4 4 4 } } ] }
DEF Sensor Transform { children [ Inline { url "other.wrl" } ] }
Shape { geometry Text { string ["hi"] } }
Shape { geometry IndexedLineSet { coord Coordinate { point [0 0 0, 1 1 1] } coordIndex [0 1 -1] } }
ROUTE Clock.fraction_changed TO Pick.set_whichChoice`),
  );
  check(f.skipped.Thing === 1, "a PROTO instance is counted by its name");
  check(f.skipped.Inline === 1 && (f.warnings ?? []).some((w) => w.includes("other.wrl")), "an Inline is counted and its URL named in a warning");
  check(f.skipped.Text === 1 && f.skipped.IndexedLineSet === 1, "a Text and a line set are counted as skipped");
  const reach = Math.max(...faces(f).flatMap((fc) => fc.map(Math.abs)));
  check(faces(f).length === 12 && near(reach, 2), "the Switch draws its second choice (a 4 unit box: 12 triangles, reaching 2) and not the first");
}

// 13. files that must be refused
{
  check(throwsWith(() => parseVrml(enc("X3DB\0\0\0\0")), "x3db"), "X3D binary (.x3db) is refused, saying so");
  check(throwsWith(() => parseVrml(enc("hello world")), "isn't a VRML or X3D file"), "a text that is not VRML or X3D is refused");
  check(throwsWith(() => parseVrml(enc("<html><body></html>")), "isn't an X3D XML file"), "an HTML page is refused as not X3D XML");
  check(throwsWith(() => parseVrml(enc("#VRML V2.0 utf8\nShape { geometry IndexedLineSet { coord Coordinate { point [0 0 0, 1 1 1] } coordIndex [0 1 -1] } }")), "no meshes"), "a file of lines only is refused as having no meshes");
}

// the files a folder holds, when WRL_SAMPLES names it
const dir = process.env.WRL_SAMPLES;
if (dir) {
  const walkDir = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walkDir(p) : [p];
    });
  const wanted = new Set([".wrl", ".x3d", ".x3dv", ".wrz", ".x3dz", ".gz"]);
  for (const path of walkDir(dir).filter((p) => wanted.has(extname(p).toLowerCase()) || p.endsWith(".x3d.gz"))) {
    const name = path.slice(dir.length + 1);
    const bytes = new Uint8Array(readFileSync(path));
    const head = bytes[0] === 0x1f ? "gzip" : new TextDecoder().decode(bytes.subarray(0, 40)).split("\n")[0].trim().slice(0, 28);
    try {
      const f = parseVrml(bytes);
      const textured = f.parts.filter((p: MeshPart) => p.texture !== undefined).length;
      const n = faces(f).length;
      const sk = Object.entries(f.skipped)
        .map(([k, v]) => `${k} ${v}`)
        .join(", ");
      console.log(`row  ${name} | ${head} | parts ${f.parts.length} | faces ${n} | textured ${textured} | skipped ${sk || "-"} | warnings ${f.warnings?.length ?? 0}${f.warnings?.[0] ? ` (${f.warnings[0].slice(0, 90)})` : ""}`);
    } catch (e) {
      console.log(`row  ${name} | ${head} | refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all VRML and X3D checks pass");
