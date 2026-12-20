// Checks the VRML and X3D reader under Node. Run from web/:
//   npx tsx packages/vrml/src/vrml.check.ts
// Each scene is written here as text and read by parseVrml: a transform placing an indexed face set with a
// colour and transparency; a DEF'd shape reused under two transforms (a USE); a rotated transform; per-face
// and per-vertex colours; a Box as twelve outward triangles (signed volume 8); the tessellated Sphere, Cylinder
// and Cone; an Extrusion with caps (volume 4, scaled volume 16); the same scene as X3D XML and as classic text
// (equal parts); an X3D UNIT in millimetres; a VRML 1.0 Separator with a translation; a gzipped file; a
// PixelTexture (a PNG in the file) and an ImageTexture with a URL (left plain, warned when it is not in the import);
// ROUTE; a Switch's choice; an Inline (counted when its file is not beside the scene); a line-only file (its lines
// come in as the tree's lines); PROTO and EXTERNPROTO expansion with IS; ShapeHints and ccw turning clockwise
// faces; line and point sets; Inline and ImageTexture files beside the scene; loops and depth limits; and the
// files that must be refused. With WRL_SAMPLES set to a folder, each .wrl, .x3d, .x3dv or .wrz file in it is read
// and a row printed (faces, lines, points, from the flat parts and from the tree).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { parseVrml } from "./read.ts";
import { crc32, deflate } from "@rodeo.build/codecs";
import type { MeshModel, MeshPart, MeshTreeNode } from "@rodeo.build/format";
import { faceCount, facesOf, uvsOfPart } from "@rodeo.build/format";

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

/** A tree node's parts, its own and its groups' (a file with lines or points keeps its parts in the tree). */
function treeNodeParts(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(treeNodeParts)];
}

/** Every face of a file, from its flat parts and from its tree. */
function faces(file: MeshModel): number[][] {
  return [...file.parts, ...(file.tree ? treeNodeParts(file.tree.top) : [])].flatMap((p) => facesOf(p));
}

/** The unit normal of a face's first three corners (the winding's direction, by the right-hand rule). */
function normalOf(f: number[]): number[] {
  const [a, b, c] = [f.slice(0, 3), f.slice(3, 6), f.slice(6, 9)];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}

/** Signed volume of a closed set of faces (fans from each face's first corner), from the origin. */
function volume(file: MeshModel): number {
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
  check(f.parts.length === 1 && faceCount(p) === 1, "IndexedFaceSet under Transform: one part, one face");
  const c = corners(facesOf(p)[0]);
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
  const c = corners(facesOf(f.parts[0])[0]);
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
  check(perFace.parts.length === 2 && faceCount(perFace.parts[0]) === 1 && faceCount(perFace.parts[1]) === 1, "colorPerVertex FALSE gives each face its own colour: two parts, one face each");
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
  const same = JSON.stringify(a.parts.map((p) => [p.name, p.color, facesOf(p)])) === JSON.stringify(b.parts.map((p) => [p.name, p.color, facesOf(p)]));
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
  check(f.parts.length === 1 && near(corners(facesOf(p)[0])[0][0], 1) && near(corners(facesOf(p)[0])[1][0], 2), "VRML 1.0: the Separator's translation places its face set (x from 1 to 2)");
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
  check(textured.length === 1 && uvsOfPart(textured[0]) !== undefined && uvsOfPart(textured[0])!.length === 1 && uvsOfPart(textured[0])![0].length === 6, "the textured part carries its (u, v) per corner");
  check(f.parts.length === 2 && f.warnings?.some((w) => w.includes("wood.png") && w.includes("not in the import")) === true, "the URL texture with no file beside the scene leaves its face plain and says it is not in the import");
}

// 12. ROUTE, a Switch, an Inline with no file beside the scene, a Text and a line set
{
  const f = parseVrml(
    enc(`#VRML V2.0 utf8
DEF Clock TimeSensor { cycleInterval 2 }
DEF Pick Switch { whichChoice 1 choice [
  Shape { geometry Box { size 1 1 1 } }
  Shape { geometry Box { size 4 4 4 } } ] }
DEF Sensor Transform { children [ Inline { url "other.wrl" } ] }
Shape { geometry Text { string ["hi"] } }
Shape { geometry IndexedLineSet { coord Coordinate { point [0 0 0, 1 1 1] } coordIndex [0 1 -1] } }
ROUTE Clock.fraction_changed TO Pick.set_whichChoice`),
  );
  check(f.skipped.Inline === 1 && (f.warnings ?? []).some((w) => w.includes("other.wrl") && w.includes("not in the import")), "an Inline with no file beside the scene is counted and its URL named in a warning");
  check(f.skipped.Text === 1 && f.skipped.IndexedLineSet === undefined, "a Text is counted as skipped, and a line set is not");
  check(f.tree?.top.lines?.length === 1, "the line set comes in as one line of the tree");
  const reach = Math.max(...faces(f).flatMap((fc) => fc.map(Math.abs)));
  check(faces(f).length === 12 && near(reach, 2), "the Switch draws its second choice (a 4 unit box: 12 triangles, reaching 2) and not the first");
}

// 13. ShapeHints and ccw: a clockwise face list is turned, so its normal points out (counter-clockwise: +z)
{
  const tri = "coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] }";
  const f1 = parseVrml(enc(`#VRML V1.0 ascii
Separator { ShapeHints { vertexOrdering CLOCKWISE } Coordinate3 { point [0 0 0, 1 0 0, 0 1 0] } DEF Cw IndexedFaceSet { coordIndex [0 1 2 -1] } }
Separator { Coordinate3 { point [0 0 0, 1 0 0, 0 1 0] } DEF Plain IndexedFaceSet { coordIndex [0 1 2 -1] } }
Separator { ShapeHints { vertexOrdering COUNTERCLOCKWISE } Coordinate3 { point [0 0 0, 1 0 0, 0 1 0] } DEF Ccw IndexedFaceSet { coordIndex [0 1 2 -1] } }`));
  const nz = (name: string): number => normalOf(facesOf(f1.parts.find((p) => p.name === name)!)[0])[2];
  check(nz("Cw") < 0 && nz("Plain") > 0 && nz("Ccw") > 0, "VRML 1.0 ShapeHints CLOCKWISE turns its faces; the next Separator's plain faces and COUNTERCLOCKWISE are not turned");
  const f2 = parseVrml(enc(`#VRML V2.0 utf8
DEF Flipped Shape { geometry IndexedFaceSet { ccw FALSE ${tri} coordIndex [0 1 2 -1] } }
DEF Kept Shape { geometry IndexedFaceSet { ${tri} coordIndex [0 1 2 -1] } }`));
  const nz2 = (name: string): number => normalOf(facesOf(f2.parts.find((p) => p.name === name)!)[0])[2];
  check(nz2("Flipped") < 0, "VRML97 ccw FALSE turns its faces (normal -z)");
  check(nz2("Kept") > 0, "a face list with the default ccw TRUE keeps its winding");
}

// 14. line and point sets: the tree's lines and points, z up in metres, coloured by the file's Color node
{
  const f = parseVrml(enc(`#VRML V2.0 utf8
Shape { geometry IndexedLineSet { coord Coordinate { point [0 0 0, 1 0 0, 1 1 0] } coordIndex [0 1 2 -1]
  color Color { color [1 0 0, 0 1 0, 0 0 1] } } }
Shape { geometry PointSet { coord Coordinate { point [0 0 0, 2 0 0] } color Color { color [1 0 0, 0 0 1] } } }`));
  check(f.parts.length === 0 && f.tree !== undefined && f.frame?.yUp === false && f.frame?.mm === 1000, "lines and points come in through the tree, z up, in metres");
  const l = f.tree!.top.lines![0];
  check(l.points.length === 9 && near(l.points[6], 1) && near(l.points[7], 0) && near(l.points[8], 1) && near(l.points[5], 0), "a line's points are turned y up to z up ((1, 1, 0) becomes (1, 0, 1))");
  check(f.tree!.top.points!.length === 2 && near(f.tree!.top.points![1].at[0], 2), "a PointSet's points come in as the tree's points, each one");
  const tags = f.tags ?? [];
  check(tags.some((t) => t.name === "Lines 555555" && t.color !== undefined) && tags.some((t) => t.name === "Points ff0000") && tags.some((t) => t.name === "Points 0000ff"), "each line and point colour is a class with the file's colour");
  const pv = parseVrml(enc(`#VRML V1.0 ascii
Separator { Coordinate3 { point [0 0 0, 1 0 0, 2 0 0, 3 0 0] } PointSet { startIndex 1 numPoints 2 } }
Separator { Coordinate3 { point [0 0 0, 0 1 0, 0 2 0] } Material { diffuseColor [1 0 0, 0 1 0, 0 0 1] } MaterialBinding { value PER_VERTEX } IndexedLineSet { coordIndex [0 1 2 -1] } }`));
  const pts = pv.tree!.top.points!;
  check(pts.length === 2 && near(pts[0].at[0], 1) && near(pts[1].at[0], 2), "VRML 1.0 PointSet takes startIndex and numPoints");
  check(pv.tree!.top.lines!.length === 1 && pv.tags!.some((t) => t.name.startsWith("Lines ") && t.color !== undefined), "a VRML 1.0 IndexedLineSet with per-vertex material is one coloured line");
}

// 15. PROTO: instances expanded with their field values (the instance's, else the default), an IS connection, and
// an EXTERNPROTO's definition taken from its file beside the scene; an unresolved EXTERNPROTO counted as skipped
{
  const f = parseVrml(
    enc(`#VRML V2.0 utf8
PROTO Cube [ field SFVec3f size 1 1 1 exposedField SFVec3f at 0 0 0 ] { Transform { translation IS at children [ Shape { geometry Box { size IS size } } ] } }
DEF Big Cube { size 2 2 2 at 5 0 0 }
Cube { }`),
  );
  const xs = faces(f).flatMap((fc) => fc.filter((_, i) => i % 3 === 0));
  check(faces(f).length === 24 && near(Math.max(...xs), 6) && near(Math.min(...xs), -0.5), "a PROTO's two instances draw: the given size and place (its far face at x 6), and the default (x from -0.5 to 0.5)");
  check(f.skipped.Cube === undefined && (f.warnings ?? []).length === 0, "a PROTO instance is no longer counted as skipped");
  const lib = new Map([["lib.wrl", enc(`#VRML V2.0 utf8
PROTO Ext [ field SFVec3f size 1 1 1 ] { Shape { geometry Box { size IS size } } }`)]]);
  const g = parseVrml(enc(`#VRML V2.0 utf8
EXTERNPROTO Ext [ field SFVec3f size ] "lib.wrl"
Ext { size 3 3 3 }`), lib);
  check(faces(g).length === 12 && near(Math.max(...faces(g).flatMap((fc) => fc.filter((_, i) => i % 3 === 0))), 1.5), "an EXTERNPROTO's definition comes from its file beside the scene");
  const h = parseVrml(enc(`#VRML V2.0 utf8
EXTERNPROTO Ext [ field SFVec3f size ] "lib.wrl"
Shape { geometry Box { } }
Ext { size 3 3 3 }`));
  check(h.skipped.Ext === 1 && (h.warnings ?? []).some((w) => w.includes("EXTERNPROTO Ext") && w.includes("not in the import")), "an EXTERNPROTO with no file beside the scene is counted and named");
}

// 16. Inline and ImageTexture files beside the scene; a loop and a depth limit are left out, not followed
{
  const part = enc("#VRML V2.0 utf8\nShape { geometry Box { size 1 1 1 } }");
  const f = parseVrml(enc("#VRML V2.0 utf8\nInline { url \"part.wrl\" }\nTransform { translation 10 0 0 children [ Inline { url \"part.wrl\" } ] }"), new Map([["part.wrl", part]]));
  const far = faces(f).filter((fc) => fc.every((v, i) => i % 3 !== 0 || v > 5)).length;
  check(faces(f).length === 24 && far === 12 && f.skipped.Inline === undefined, "two Inlines of a file beside the scene draw it twice, the second moved 10 along x");
  const loop = parseVrml(enc("#VRML V2.0 utf8\nShape { geometry Box { size 1 1 1 } }\nInline { url \"self.wrl\" }"), new Map([["self.wrl", enc("#VRML V2.0 utf8\nInline { url \"self.wrl\" }\nShape { geometry Box { size 1 1 1 } }")]]), "self.wrl");
  check(faces(loop).length === 12 && loop.skipped.Inline === 1 && (loop.warnings ?? []).some((w) => w.includes("loop")), "an Inline that loops back to a file being read is left out (named as a loop)");
  const chain = new Map<string, Uint8Array>();
  for (let i = 0; i < 12; i++) chain.set(`c${i}.wrl`, enc(`#VRML V2.0 utf8\nInline { url "c${i + 1}.wrl" }\nShape { geometry Box { size 1 1 1 } }`));
  const deep = parseVrml(enc("#VRML V2.0 utf8\nInline { url \"c0.wrl\" }"), chain);
  check((deep.warnings ?? []).some((w) => w.includes("nested more than")) && faces(deep).length > 0, "an Inline chain past the depth limit is cut short with a warning");
  // a PixelTexture's PNG as the picture beside the scene
  const pix = parseVrml(enc("#VRML V2.0 utf8\nShape { appearance Appearance { texture PixelTexture { image 2 1 3 0xff0000 0x00ff00 } } geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 1 1 0] } coordIndex [0 1 2 -1] texCoord TextureCoordinate { point [0 0, 1 0, 1 1] } } }"));
  const png = pix.textures![0].image;
  const sib = parseVrml(enc("#VRML V2.0 utf8\nShape { appearance Appearance { texture ImageTexture { url \"pic.png\" } } geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 1 1 0] } coordIndex [0 1 2 -1] texCoord TextureCoordinate { point [0 0, 1 0, 1 1] } } }"), new Map([["pic.png", png]]));
  check(sib.textures?.length === 1 && sib.textures[0].mime === "image/png" && sib.parts[0].texture === 0 && (sib.warnings ?? []).length === 0, "an ImageTexture's picture beside the scene is its part's texture");
  // a Sphere takes the picture too, with (u, v) in 0..1 at each corner
  const ball = parseVrml(enc("#VRML V2.0 utf8\nShape { appearance Appearance { texture ImageTexture { url \"pic.png\" } } geometry Sphere { } }"), new Map([["pic.png", png]]));
  const bp = ball.parts[0];
  const uvs = (uvsOfPart(bp) ?? []).flat();
  const perFace = (uvsOfPart(bp) ?? []).length === faceCount(bp) && (uvsOfPart(bp) ?? []).every((u, i) => u.length === (facesOf(bp)[i].length / 3) * 2);
  check(ball.parts.length === 1 && bp.texture === 0 && perFace && uvs.length > 0 && uvs.every((v) => v >= -1e-9 && v <= 1 + 1e-9), "a Sphere carries the picture: (u, v) at every corner of every face, within 0..1");
  // X3D XML: a LineProperties before the Material does not hide the material
  const xml = parseVrml(enc('<X3D version="3.3"><Scene><Shape><Appearance><LineProperties linewidthScaleFactor="2"/><Material diffuseColor="1 0 0"/></Appearance><Box/></Shape></Scene></X3D>'));
  check(xml.parts[0].color?.r === 1 && xml.parts[0].color?.g === 0, "an X3D Appearance's LineProperties before its Material leaves the material's colour");
}

// 17. files that must be refused
{
  check(throwsWith(() => parseVrml(enc("X3DB\0\0\0\0")), "x3db"), "X3D binary (.x3db) is refused, saying so");
  check(throwsWith(() => parseVrml(enc("hello world")), "isn't a VRML or X3D file"), "a text that is not VRML or X3D is refused");
  check(throwsWith(() => parseVrml(enc("<html><body></html>")), "isn't an X3D XML file"), "an HTML page is refused as not X3D XML");
  check(throwsWith(() => parseVrml(enc("#VRML V2.0 utf8\nGroup { }")), "no meshes, lines or points"), "a file with nothing to draw is refused as having no meshes, lines or points");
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
      const textured = [...f.parts, ...(f.tree ? treeNodeParts(f.tree.top) : [])].filter((p: MeshPart) => p.texture !== undefined).length;
      const n = faces(f).length;
      const lines = f.tree?.top.lines?.length ?? 0;
      const points = f.tree?.top.points?.length ?? 0;
      const sk = Object.entries(f.skipped)
        .map(([k, v]) => `${k} ${v}`)
        .join(", ");
      console.log(`row  ${name} | ${head} | parts ${faces(f).length ? (f.parts.length || (f.tree ? treeNodeParts(f.tree.top).length : 0)) : 0} | faces ${n} | lines ${lines} | points ${points} | textured ${textured} | skipped ${sk || "-"} | warnings ${f.warnings?.length ?? 0}${f.warnings?.[0] ? ` (${f.warnings[0].slice(0, 90)})` : ""}`);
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
