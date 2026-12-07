// Checks the OBJ reader under Node. Run from web/:
//   npx tsx src/import/obj.check.ts
//   OBJ_SAMPLES=/path/to/folder npx tsx src/import/obj.check.ts   (also walks the public sample files)
// Every case here is hand-written text or bytes built in code: negative vertex, texture and normal
// indices, a bad face and a bad normal reference, two materials in one group, `d` against `Tr`, a
// `map_Kd` with `-s` and a file name with spaces, a trailing comment, CRLF line ends, a 0..255 colour
// file against a 0..1 one, `l` and `p` lines, a missing library, a UTF-16 file, a zip, and an image
// that cannot be shown. With OBJ_SAMPLES set, every .obj (and .zip) under that folder is read and one
// row printed for it: parts, faces, textured parts, materials, lines, points, skipped and warnings.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { objText, parseObj, parseObjZip, readObj, type MeshFile, type MeshPart } from "./mesh.ts";
import { objFiles, type ObjMesh, type ObjNames } from "../export/model3d.ts";
import { zipFiles } from "../export/zip.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

/** A 1x1 PNG, enough for the reader to see its type from its first bytes. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const enc = new TextEncoder();

/** A stored (uncompressed) zip of the named files, as bytes. */
function zip(files: Record<string, Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const names = Object.keys(files);
  for (const name of names) {
    const nameBytes = enc.encode(name);
    const data = files[name];
    const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0)]);
    chunks.push(local, nameBytes, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(at)]), nameBytes);
    at += local.length + nameBytes.length + data.length;
  }
  const cdStart = at;
  let cdLength = 0;
  for (const c of central) {
    chunks.push(c);
    cdLength += c.length;
  }
  chunks.push(new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(names.length), ...u16(names.length), ...u32(cdLength), ...u32(cdStart), ...u16(0)]));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** Every face of a file's parts, in the flat parts or the tree's top. */
function partsOf(file: MeshFile): MeshPart[] {
  return file.tree ? file.tree.top.parts : file.parts;
}

const faceCount = (file: MeshFile): number => partsOf(file).reduce((n, p) => n + p.faces.length, 0);

// ---- indices and faces ----

{
  const f = parseObj("v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf -4 -3 -2 -1\n");
  check(f.parts.length === 1 && f.parts[0].faces.length === 1, "negative vertex indices: one quad face");
  check(f.parts[0].faces[0].length === 12 && near(f.parts[0].faces[0][3], 1) && near(f.parts[0].faces[0][7], 1), "negative indices read back to the vertices they count from");
}

{
  // a negative texture index counts back from the texture coordinates read so far
  const text = "mtllib t.mtl\nusemtl wood\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/-3 2/-2 3/-1\n";
  const mtl = "newmtl wood\nmap_Kd wood.png\n";
  const f = parseObj(text, new Map([["t.mtl", enc.encode(mtl)], ["wood.png", PNG]]));
  const p = f.parts[0];
  check(p.texture === 0 && p.uvs?.length === 1 && p.uvs[0].length === 6, "negative texture indices: a textured part with 6 coordinates per face");
  check(near(p.uvs?.[0][2] ?? -9, 1) && near(p.uvs?.[0][5] ?? -9, 1), "negative texture indices read back as the coordinates they count from");
}

{
  // a bad vertex reference is a bad face; a bad normal or texture reference keeps its face
  const text = "v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 1\nf 1 2 99\nf 1 2\nf 1//1 2//1 3//7\nf 1 2 3\n";
  const { file } = readObj(text);
  check(file.skipped["bad face"] === 2, "a bad vertex index and a two-corner face are bad faces");
  check(faceCount(file) === 2, "the good faces are kept, the bad normal reference does not drop its face");
  check(!!file.warnings?.some((w) => w.includes("normal")), "a bad normal reference is said, not dropped");
}

{
  // a face before any vertex (or past the vertices read) has no vertex to name
  const { file } = readObj("f 1 2 3\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  check(file.skipped["bad face"] === 1 && faceCount(file) === 1, "a face before its vertices is a bad face");
}

// ---- materials ----

{
  // two materials in one group become two parts, named after the group and the material
  const text = "o chair\nusemtl wood\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nf 1 2 3\nusemtl metal\nf 2 4 3\n";
  const f = parseObj(text, new Map([["x.mtl", enc.encode("newmtl wood\nKd 0.5 0.25 0\nnewmtl metal\nKd 0.5 0.5 0.5\n")]]), "x");
  check(f.parts.map((p) => p.name).join("|") === "chair (wood)|chair (metal)", "two materials in one group: parts named chair (wood) and chair (metal)");
  check(near(f.parts[0].color?.g ?? -1, 0.25) && near(f.parts[1].color?.r ?? -1, 0.5), "each part takes its own material's colour");
}

{
  // one material in a group keeps the group's name; a group without any material is named as it is
  const f = parseObj("o cube\nusemtl only\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", new Map([["a.mtl", enc.encode("newmtl only\nKd 1 0 0\n")]]));
  check(f.parts[0].name === "cube", "one material in a group: the part keeps the group's name");
}

{
  // d and Tr: d wins when a material has both; Tr alone is 1 - Tr
  const mtl = "newmtl both\nd 0.75\nTr 0.5\nnewmtl tronly\nTr 0.25\nnewmtl halo\nd -halo 0.4\nnewmtl opaque\nd 1\n";
  const text = "mtllib m.mtl\n" + ["both", "tronly", "halo", "opaque"].map((m, i) => `o m${i}\nusemtl ${m}\nv 0 0 ${i}\nv 1 0 ${i}\nv 0 1 ${i}\nf ${3 * i + 1} ${3 * i + 2} ${3 * i + 3}\n`).join("");
  const f = parseObj(text, new Map([["m.mtl", enc.encode(mtl)]]));
  const op = partsOf(f).map((p) => p.opacity);
  check(op[0] !== undefined && near(op[0], 0.75), "d and Tr in one material: the d value (0.75) is used");
  check(op[1] !== undefined && near(op[1], 0.75), "Tr alone: 1 - Tr (0.75)");
  check(op[2] !== undefined && near(op[2], 0.4), "d -halo 0.4: the number after the option is the value");
  check(op[3] === undefined, "d 1 is opaque and gives no opacity");
}

{
  // a map_Kd with -s and -o options and a file name with spaces, found by a path with other slashes and case
  const mtl = "newmtl oak\nmap_Kd -s 2 2 -o 0.1 0.1 -clamp on -blendu off Maps\\WOOD GRAIN.PNG\n";
  const text = "mtllib m.mtl\nusemtl oak\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n";
  const { file, materials } = readObj(text, new Map([["m.mtl", enc.encode(mtl)], ["wood grain.png", PNG]]));
  check(materials === 1 && file.textures?.length === 1 && file.textures[0].mime === "image/png", "map_Kd: the image with spaces in its name is found and read as a PNG");
  check(!file.warnings?.some((w) => w.includes("-s")), "map_Kd -s and -o are applied, so nothing is said about them");
  check(file.textures?.[0].size === 1 && file.textures?.[0].name === "oak", "the texture is named for its material, size 1 like glTF's");
  // -s 2 2 and -o 0.1 0.1: u' = 2u + 0.1, so the corner (1, 0) is at (2.1, 0.1) and (0, 1) at (0.1, 2.1)
  const uvOut = file.parts[0].uvs?.[0] ?? [];
  check(near(uvOut[0], 0.1) && near(uvOut[1], 0.1) && near(uvOut[2], 2.1) && near(uvOut[3], 0.1), "map -s 2 2 -o 0.1 0.1 places the corners as 2u + 0.1, 2v + 0.1 (as Blender's importer does)");
}

{
  // a texture that cannot be shown is said, and its faces drawn plain
  const tga = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 24, 0]);
  const text = "mtllib a.mtl\nusemtl a\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n";
  const { file } = readObj(text, new Map([["a.mtl", enc.encode("newmtl a\nKd 0 1 0\nmap_Kd a.tga\n")], ["a.tga", tga]]));
  check(!file.textures && faceCount(file) === 1, "a TGA image is not read: no texture, the face is kept");
  check(!!file.warnings?.some((w) => w.includes("a.tga")), "a TGA image is said in the warnings");
  check(file.parts[0].color?.g === 1, "a plain face keeps its material's colour");
}

{
  // the library the file names is found by name; with no mtllib line the .obj's own name is used
  const mtl = "newmtl red\nKd 1 0 0\n";
  const text = "usemtl red\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
  const named = parseObj(text, new Map([["Lib.MTL", enc.encode(mtl)]]));
  check(named.parts[0].color === undefined, "without an mtllib line and no objName, the library is not guessed");
  const byName = parseObj(text, new Map([["Thing.mtl", enc.encode(mtl)]]), "thing");
  check(byName.parts[0].color?.r === 1, "without an mtllib line the .obj's own name finds its .mtl");
  const missing = parseObj("mtllib gone.mtl\nusemtl red\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  check(!!missing.warnings?.some((w) => w.includes("gone.mtl")), "a library the file names but the files do not hold is said");
  check(missing.parts.length === 1 && missing.parts[0].color === undefined, "its faces are drawn in the default colour");
}

{
  // a vertex colour wins over the material's Kd when both are present
  const text = "mtllib c.mtl\nusemtl m\nv 0 0 0 0.2 0.4 0.6\nv 1 0 0 0.2 0.4 0.6\nv 0 1 0 0.2 0.4 0.6\nf 1 2 3\n";
  const f = parseObj(text, new Map([["c.mtl", enc.encode("newmtl m\nKd 1 1 1\n")]]));
  check(near(f.parts[0].color?.b ?? -1, 0.6), "a vertex colour wins over the material's Kd");
}

// ---- comments, line ends and colour ranges ----

{
  const f = parseObj("# a whole-line comment\nv 0 0 0 # origin\nv 1 0 0\nv 0 1 0\nf 1 2 3 # note\n");
  check(faceCount(f) === 1 && !f.skipped["bad face"], "trailing # comments: the face reads and the vertex keeps its position");
}

{
  const crlf = "v 0 0 0\r\nv 1 0 0\r\nv 0 1 0\r\nf 1 2 3\r\n";
  const f = parseObj(crlf);
  check(faceCount(f) === 1 && near(f.parts[0].faces[0][3], 1), "CRLF line ends read the same as LF");
}

{
  // a file whose colours are 0..255: one vertex with all three past 1 says so
  const text = "v 0 0 0 255 0 0\nv 1 0 0 0 255 0\nv 0 1 0 0 0 255\nf 1 2 3\n";
  const f = parseObj(text);
  check(f.parts[0].color !== undefined && near(f.parts[0].color.r, 1) && near(f.parts[0].color.g, 0), "0..255 colours: the first corner's red 255 reads as 1");
  const unit = parseObj("v 0 0 0 0.5 0 0\nv 1 0 0 0 0.5 0\nv 0 1 0 0 0 0.5\nf 1 2 3\n");
  check(near(unit.parts[0].color?.r ?? -1, 0.5), "0..1 colours: a file where no vertex is past 1 keeps its values");
  const mixed = parseObj("v 0 0 0 0 0 1\nv 1 0 0 200 100 50\nv 0 1 0 0 0 0\nf 1 2 3\n");
  // the first corner is the vertex (0 0 0) whose colour is 0 0 1: 1 out of 255 once the file is 0..255
  check(near(mixed.parts[0].color?.b ?? -1, 1 / 255), "a file with one vertex past 1 on all three is 0..255 for every vertex: blue 1 reads as 1/255");
}

// ---- lines and points ----

{
  const f = parseObj("v 0 0 0\nv 1 0 0\nv 1 1 0\nl 1 2 3\np 2\nf 1 2 3\n");
  check(!!f.tree && f.tree.top.lines?.length === 1 && f.tree.top.lines[0].points.length === 9, "l 1 2 3 is one line of three points, in a tree");
  check(f.tree?.top.points?.length === 1 && near(f.tree.top.points[0].at[0], 1), "p 2 is one point, in the tree");
  check(faceCount(f) === 1 && f.parts.length === 0 && f.tree?.top.parts.length === 1, "with lines or points the faces go in the tree's top, the flat parts empty");
}

{
  const f = parseObj("v 0 0 0\nv 1 0 0\nl 1 9\np 9\n");
  check(f.skipped["bad line"] === 1 && f.skipped["bad point"] === 1, "a line or point naming no vertex is counted, not drawn");
}

// ---- files as a whole ----

{
  // a UTF-16 file with its byte order mark reads as its text
  const utf16 = new Uint8Array(Buffer.from("﻿v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", "utf16le"));
  const be = Buffer.from(Buffer.from(utf16));
  for (let i = 2; i + 1 < be.length; i += 2) [be[i], be[i + 1]] = [be[i + 1], be[i]];
  const be16 = new Uint8Array([0xfe, 0xff, ...be.subarray(2)]);
  check(faceCount(parseObj(objText(be16))) === 1, "a UTF-16 big-endian file (byte order mark FE FF) reads");
  check(faceCount(parseObj(objText(utf16))) === 1, "a UTF-16 little-endian file (byte order mark FF FE) reads");
}

{
  // a zip: the .obj, its .mtl in a folder, and the image it names
  const z = zip({
    "model/chair.obj": enc.encode("mtllib materials/chair.mtl\nusemtl oak\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nf 1/1 2/2 3/3\n"),
    "model/materials/chair.mtl": enc.encode("newmtl oak\nmap_Kd textures/Oak.PNG\n"),
    "model/textures/Oak.PNG": PNG,
  });
  const f = parseObjZip(z);
  check(f.textures?.length === 1 && f.parts[0].texture === 0, "a zip: the .obj's material and its image in folders read as a textured part");
  check(throwsWith(() => parseObjZip(zip({ "a.txt": enc.encode("x") })), "no OBJ file"), "a zip with no .obj is refused with a clear message");
}

// ---- homogeneous vertices ----

{
  // a fourth value on a v line is a weight, not a division: the coordinates are read as written, as Blender reads them
  const f = parseObj("v 2 0 0 2\nv 0 2 0 1\nv 0 0 2 0.5\nf 1 2 3\n");
  const c = partsOf(f)[0].faces[0];
  check(c.length === 9 && near(c[0], 2) && near(c[1], 0) && near(c[4], 2) && near(c[8], 2), "v x y z w: the coordinates are read as written, w is not divided out");
}

// ---- material library: the keys Rodeo has no field for are counted ----

{
  // what changes the look is counted once per material (map_d, map_Ks and bump as maps, Pr, a lit Ke); Kd, d and
  // map_Kd are read; the classic constants (Ka, Ks, Ns, Ni, illum, Tf) and a black Ke are neither read nor counted
  const mtl = [
    "newmtl a",
    "Ka 0.1 0.1 0.1",
    "Kd 0.5 0.5 0.5",
    "Ks 0.9 0.9 0.9",
    "Ns 96",
    "Ni 1.45",
    "illum 2",
    "d 0.5",
    "map_d alpha.png",
    "map_Ks spec.png",
    "bump bump.png",
    "Pr 0.4",
    "Tf 1 1 1",
    "Ke 0 0 0",
    "Foo 1 2 3",
    "newmtl b",
    "Kd 1 0 0",
    "Ka 0 0 0",
    "Ke 0.8 0.2 0",
    "newmtl c",
    "Kd 0 1 0",
    "Ke 0 0 0",
  ].join("\n");
  const text = "mtllib m.mtl\no one\nusemtl a\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\no two\nusemtl b\nf 1 2 3\n";
  const { file } = readObj(text, new Map([["m.mtl", enc.encode(mtl)]]));
  check(file.skipped["other material map"] === 1, "map_d, map_Ks and bump in one material count as one other material map");
  check(file.skipped["physically based setting"] === 1 && file.skipped["emissive colour"] === 1, "Pr counts, and only the lit Ke (material b), not the black one");
  check(["ambient colour", "specular colour", "shininess setting", "illumination model"].every((k) => file.skipped[k] === undefined), "Ka, Ks, Ns and illum are not counted");
  const [one, two] = partsOf(file);
  check(near(one.color?.r ?? -1, 0.5) && near(one.opacity ?? -1, 0.5), "the Kd colour and d opacity of the same material are still read");
  check(two.color?.r === 1 && two.opacity === undefined, "a material with only Kd keeps its colour and no opacity");
  check(Object.keys(file.skipped).length === 3 && file.warnings === undefined, "exactly three kinds are counted here, with no warnings");
}

{
  // the PBR and map keys of the public pbr-mat-ext file are counted once per material by kind, not read as colours
  const { file } = readObj("mtllib p.mtl\nusemtl m\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", new Map([["p.mtl", enc.encode("newmtl m\nKd 0.2 0.4 0.6\nmap_Pr roughness.tex\nmap_Pm metallic.tex\nmap_Ps sheen.tex\nmap_Ke emissive.tex\nPr 0.3\nPm 0\n")]]));
  check(file.skipped["other material map"] === 1 && file.skipped["physically based setting"] === 1, "map_Pr, map_Pm, map_Ps, map_Ke, Pr and Pm count once each kind");
  check(near(partsOf(file)[0].color?.g ?? -1, 0.4), "the colour of a PBR material is still read");
}

// ---- free-form curves: bezier and bspline curv statements are drawn as lines ----

{
  // a cubic bezier through four vertices: it starts at the first, ends at the last, and at u 0.5 is (P0 + 3P1 + 3P2 + P3) / 8
  const text = "v 0 0 0\nv 1 0 0\nv 2 2 0\nv 3 0 0\ncstype bezier\ndeg 3\ncurv 0 1 1 2 3 4\nend\n";
  const { file } = readObj(text);
  const pts = file.tree?.top.lines?.[0]?.points ?? [];
  const n = pts.length / 3;
  check(file.tree?.top.lines?.length === 1 && n >= 8, "a bezier curv is one line of sampled points");
  check(near(pts[0], 0) && near(pts[3 * (n - 1)], 3) && near(pts[3 * (n - 1) + 1], 0), "the bezier line starts at its first vertex and ends at its last");
  const mid = (n - 1) / 2;
  check(Number.isInteger(mid) && near(pts[3 * mid], 1.5) && near(pts[3 * mid + 1], 0.75), "the bezier at its middle is (P0 + 3P1 + 3P2 + P3) / 8, which is (1.5, 0.75)");
  check(file.skipped["curve or surface"] === undefined, "an evaluated curve is not counted as skipped");
}

{
  // a clamped quadratic bspline on three vertices, knots 0 0 0 1 1 1: at u 0.5 it is (P0 + 2P1 + P2) / 4
  const text = "v 0 0 0\nv 2 4 0\nv 4 0 0\ncstype bspline\ndeg 2\ncurv 0 1 1 2 3\nparm u 0 0 0 1 1 1\nend\n";
  const pts = readObj(text).file.tree?.top.lines?.[0]?.points ?? [];
  const n = pts.length / 3;
  const mid = (n - 1) / 2;
  check(Number.isInteger(mid) && near(pts[3 * mid], 2) && near(pts[3 * mid + 1], 2), "a bspline with its knots in any order of parm: the curve at u 0.5 is (2, 2)");
}

{
  // the knots may come after the curv (as Rhino writes them); a rational basis, a knot count that does not fit,
  // and a curve with no degree are counted, not drawn
  const ok = readObj("v 0 0 0\nv 1 0 0\nv 1 1 0\ncstype bspline\ndeg 1\ncurv 0 1 1 2\nparm u 0 0 1 1\nend\n").file;
  check(ok.tree?.top.lines?.length === 1, "parm after curv: the knots still apply");
  const rat = readObj("v 0 0 0\nv 1 0 0\nv 1 1 0\ncstype rat bspline\ndeg 1\ncurv 0 1 1 2\nparm u 0 0 1 1\nend\n").file;
  check(!rat.tree && rat.skipped["curve or surface"] === 1, "a rational curve is counted, not drawn");
  const bad = readObj("v 0 0 0\nv 1 0 0\nv 1 1 0\ncstype bspline\ndeg 1\ncurv 0 1 1 2\nparm u 0 1\nend\n").file;
  check(!bad.tree && bad.skipped["curve or surface"] === 1, "a bspline whose knots do not fit its points is counted");
  const nodeg = readObj("v 0 0 0\nv 1 0 0\nv 1 1 0\ncstype bspline\ncurv 0 1 1 2\nparm u 0 0 1 1\nend\n").file;
  check(!nodeg.tree && nodeg.skipped["curve or surface"] === 1, "a curve with no deg is counted");
  const surf = readObj("v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\ncstype bspline\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 0 1 1\nparm v 0 0 1 1\nend\n").file;
  check(surf.skipped["curve or surface"] === undefined && (surf.parts ?? []).reduce((n, p) => n + p.faces.length, 0) === 128, "a bspline surf is drawn as 128 triangles (a 9 by 9 grid), not counted");
}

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
  check(quadPart?.uvs?.[0]?.length === 6 && near(quadPart.uvs[0][2], 1) && near(quadPart.uvs[0][4], 1) && near(quadPart.uvs[0][5], 1), "the texture coordinates come back as written");
  check(near(quadPart?.color?.r ?? -1, 1) && near(quadPart?.color?.g ?? -1, 128 / 255, 0.01), "the textured quad keeps its colour (#ff8000)");
  check(near(bluePart?.color?.b ?? -1, 1) && near(bluePart?.opacity ?? -1, 0.5) && bluePart?.texture === undefined, "the plain blue triangle comes back blue, half clear, untextured");
  const c = quadPart?.faces[0] ?? [];
  check(c.length === 9 && near(c[0], 0) && near(c[1], 0) && near(c[2], 0) && near(c[3], 1) && near(c[5], 0), "the quad's corners come back in metres, y up (z up millimetres, y negated)");
  const plain = objFiles(meshes.slice(1), names);
  check(plain.files.length === 0 && !plain.parts.join("").includes("mtllib") && plain.obj === "model.obj", "a drawing with no textured mesh is the plain OBJ: no mtllib, no files");
}

// ---- the public sample files ----

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const samples = process.env.OBJ_SAMPLES;
if (samples) {
  const all = walk(samples, []);
  const objDirs = new Map<string, Map<string, Uint8Array>>();
  console.log("\nfile | parts | faces | textured | materials | lines | points | skipped | warnings");
  for (const p of all.filter((q) => /\.(obj|zip)$/i.test(q))) {
    try {
      let file: MeshFile;
      let materials = 0;
      if (/\.zip$/i.test(p)) file = parseObjZip(readFileSync(p));
      else {
        // the folder's other files are the libraries and images it names
        const dir = p.slice(0, p.lastIndexOf("/"));
        let files = objDirs.get(dir);
        if (!files) {
          files = new Map<string, Uint8Array>();
          for (const q of all) if (q.startsWith(dir + "/")) files.set(q.split("/").pop() ?? q, readFileSync(q));
          objDirs.set(dir, files);
        }
        const name = (p.split("/").pop() ?? p).replace(/\.obj$/i, "");
        const read = readObj(objText(readFileSync(p)), files, name);
        file = read.file;
        materials = read.materials;
      }
      const top = partsOf(file);
      const textured = top.filter((q) => q.texture !== undefined).length;
      const lines = file.tree?.top.lines?.length ?? 0;
      const points = file.tree?.top.points?.length ?? 0;
      const skipped = Object.entries(file.skipped).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
      const warnings = file.warnings?.length ?? 0;
      console.log(`${p.slice(samples.length + 1)} | ${top.length} | ${faceCount(file)} | ${textured} | ${materials} | ${lines} | ${points} | ${skipped} | ${warnings}${warnings ? ` (${file.warnings?.[0]})` : ""}`);
    } catch (e) {
      failures++;
      console.log(`FAIL ${p}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
