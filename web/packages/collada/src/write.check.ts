// Node check of the Collada export. Run from web/: npx tsx packages/collada/src/write.check.ts
// Each version is written from a small scene with every element the writer emits (two layers, a group, a
// plain and a see-through piece, a symbol and an instance of it), read back with Rodeo's own reader, and its
// parts, triangles, colours and namespace checked. The files were also checked against the Khronos schemas
// (xmllint) and imported into Blender 4.4 as a separate run, outside this check.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCollada } from "./read.ts";
import { type MeshPart, treeFaces, unfoldTree, faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";
import { COLLADA_DEFAULT, COLLADA_VERSIONS, type ColladaModel, type ColladaVersion, exportCollada, type TexturedPiece } from "./write.ts";
import type { Model3D } from "@rodeo.build/vwx/scene3d";

type V3 = [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside; `skip` leaves faces out. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip: number[] = []): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.filter((_, i) => !skip.includes(i)).flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

const piece = (color: string, triangles: number[], opacity = 1) => ({ color, opacity, triangles: new Float32Array(triangles) });

/** Two layers: walls (a red box, a group holding a red and blue lid, a symbol instance) and glass (a see-through cyan pane); a chair symbol. */
const scene = (): Model3D => ({
  layers: [
    {
      id: "L1",
      name: "Walls",
      elevation: 0,
      objects: [
        { id: "a", name: "Red box", className: "None", pieces: [piece("#ff0000", box(0, 0, 0, 1000, 1000, 1000))] },
        {
          id: "b",
          name: "Lid",
          className: "None",
          groups: [{ id: "g1", name: "Group 1" }],
          pieces: [piece("#ff0000", box(3000, 0, 0, 4000, 1000, 1000, [1])), piece("#0000ff", box(3000, 0, 0, 4000, 1000, 1000, [0, 2, 3, 4, 5]), 0.5)],
        },
        { id: "c", name: "Chair placed", className: "None", instance: { symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 6000, 0, 0] }, pieces: [] },
      ],
    },
    { id: "L2", name: "Glass", elevation: 0, objects: [{ id: "d", name: "Pane", className: "None", pieces: [piece("#00ffff", box(0, 3000, 0, 1000, 3100, 1000), 0.3)] }] },
  ],
  symbols: [{ name: "Chair", objects: [{ id: "s", name: "Seat", className: "None", pieces: [piece("#00ff00", box(0, 0, 0, 500, 500, 100))] }] }],
});

const when = new Date("2026-11-29T10:15:30Z");
const NAMESPACE: Record<ColladaVersion, string> = {
  "1.4.1": "http://www.collada.org/2005/11/COLLADASchema",
  "1.5.0": "http://www.collada.org/2008/03/COLLADASchema",
};

/** A part's colour as #rrggbb, or "" for none. */
function hexOf(p: MeshPart): string {
  if (!p.color) return "";
  return "#" + [p.color.r, p.color.g, p.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
}

/** The parts of a read file with its instances placed (a file with no symbols gives its parts alone). */
function partsOfFile(f: ReturnType<typeof parseCollada>): MeshPart[] {
  return f.tree ? unfoldTree(f.tree) : f.parts;
}

// the parts, triangles and colours of every version, the same as the scene holds
const expected = { parts: ["Lid", "Lid", "Pane", "Red box", "Seat"], triangles: 48, colours: ["#0000ff", "#00ff00", "#00ffff", "#ff0000"] };
const readings = new Map<ColladaVersion, MeshPart[]>();

for (const version of COLLADA_VERSIONS) {
  const text = exportCollada(scene(), when, version);
  assert.ok(text.startsWith('<?xml version="1.0" encoding="utf-8"?>\n'), "the XML declaration");
  assert.ok(text.includes(`<COLLADA xmlns="${NAMESPACE[version]}" version="${version}">`), `${version}: the namespace and version`);
  assert.equal(text.includes(version === "1.4.1" ? "2008/03" : "2005/11"), false, `${version}: no other version's namespace`);
  assert.ok(text.includes("<unit meter=\"1\" name=\"meter\"/><up_axis>Z_UP</up_axis>"), `${version}: metres, z up`);
  assert.equal(text.match(/<COLLADA /g)?.length, 1, `${version}: one COLLADA root`);

  const f = parseCollada(text);
  assert.equal(f.frame?.mm, 1000, `${version}: read as metres`);
  assert.equal(f.frame?.yUp, false, `${version}: read as z up`);
  const parts = partsOfFile(f);
  assert.deepEqual(parts.map((p) => p.name).sort(), expected.parts, `${version}: parts read back`);
  const tris = parts.reduce((n, p) => n + faceCount(p), 0);
  assert.equal(tris, expected.triangles, `${version}: triangles read back`);
  assert.equal(f.tree ? treeFaces(f.tree) : tris, expected.triangles, `${version}: the tree holds each face once`);
  const colours = [...new Set(parts.map(hexOf).filter((h) => h !== ""))].sort();
  assert.deepEqual(colours, expected.colours, `${version}: colours read back`);
  // the red box is a 1 m cube from the origin: its corners in the file's units (frame.mm to a unit) give 0 to 1000 mm
  const redBox = parts.find((p) => p.name === "Red box" && hexOf(p) === "#ff0000");
  assert.ok(redBox, `${version}: the red box is read`);
  const xs = facesOf(redBox).flatMap((tri) => tri.filter((_, i) => i % 3 === 0));
  assert.deepEqual([Math.min(...xs) * f.frame!.mm, Math.max(...xs) * f.frame!.mm], [0, 1000], `${version}: the red box is 1000 mm across x`);
  readings.set(version, parts);
  console.log(`ok   Collada ${version}: namespace ${NAMESPACE[version]}, ${parts.length} parts, ${tris} triangles, ${colours.length} colours`);
}

// both versions read the same geometry and colours
{
  const key = (ps: MeshPart[]): string[] => ps.map((p) => `${p.name} ${hexOf(p)} ${faceCount(p)}`).sort();
  assert.deepEqual(key(readings.get("1.5.0")!), key(readings.get("1.4.1")!), "1.5.0 reads as 1.4.1 does");
  console.log("ok   Collada: 1.5.0 and 1.4.1 read back the same parts, colours and triangles");
}

// the default is 1.4.1, and a version not in the list is refused
{
  assert.equal(COLLADA_DEFAULT, "1.4.1");
  assert.equal(exportCollada(scene(), when), exportCollada(scene(), when, "1.4.1"), "the default is 1.4.1");
// a `name` attribute is an XML NCName in the 1.4.1 schema: no spaces, no symbols, no digit first. The writer makes
// each name one (the real name is kept in the node's extra). With COLLADA_XSD set to the 1.4.1 schema
// (COLLADASchema.xsd), the 1.4.1 file is also validated by xmllint --schema.
for (const version of COLLADA_VERSIONS) {
  const text = exportCollada(scene(), when, version);
  const names = [...text.matchAll(/ name="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(names.every((n) => /^[A-Za-z_][A-Za-z0-9._-]*$/.test(n)), `${version}: every name attribute is an NCName (${names.filter((n) => !/^[A-Za-z_][A-Za-z0-9._-]*$/.test(n)).join(", ")})`);
  assert.ok(text.includes("<title>Red box</title>") && text.includes("<title>Chair placed</title>"), `${version}: a name the NCName form changes is kept whole in the extra`);
}
console.log("ok   Collada names: every name attribute is an NCName, the real names kept in the Rodeo extra");
if (process.env.COLLADA_XSD) {
  const dir = mkdtempSync(join(tmpdir(), "dae-schema-"));
  try {
    const file = join(dir, "scene.dae");
    writeFileSync(file, exportCollada(scene(), when, "1.4.1"));
    execFileSync("xmllint", ["--noout", "--schema", process.env.COLLADA_XSD, file], { stdio: "pipe" });
    console.log("ok   Collada 1.4.1: the drawing validates against the schema (xmllint --schema)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
  assert.throws(() => exportCollada(scene(), when, "2.0" as ColladaVersion), { message: "Rodeo doesn't write COLLADA 2.0 (it writes 1.4.1, 1.5.0)" });
  console.log("ok   Collada: the default is 1.4.1; an unknown version is refused");
}

// textures: a piece that shows one of the model's images is written with the picture in library_images, its
// (u, v) pairs as a TEXCOORD source and a textured diffuse on its material; read back, it is a textured part
// with the same faces, uvs and picture. A piece whose uvs do not fit its triangles, or whose texture is not
// in the model, is written plain.
{
  const brick = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3, 250, 251]);
  // a 1 m square in the plane y = 0, as two triangles (9 numbers each, in mm, z up), and its uvs, 6 per triangle
  const square = new Float32Array([0, 0, 0, 1000, 0, 0, 1000, 0, 1000, 0, 0, 0, 1000, 0, 1000, 0, 0, 1000]);
  const squareUvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);
  const wall: TexturedPiece = { color: "#ffffff", opacity: 1, triangles: square, texture: 0, uvs: squareUvs };
  const badUvs: TexturedPiece = { color: "#ffffff", opacity: 1, triangles: square, texture: 0, uvs: new Float32Array(6) };
  const missing: TexturedPiece = { color: "#ffffff", opacity: 1, triangles: square, texture: 3, uvs: squareUvs };
  const model: ColladaModel = {
    layers: [
      {
        id: "T",
        name: "Textured",
        elevation: 0,
        objects: [
          { id: "w", name: "Wall", className: "None", pieces: [wall, piece("#ff0000", box(2000, 0, 0, 3000, 1000, 1000))] },
          { id: "u", name: "Bad uvs", className: "None", pieces: [badUvs] },
          { id: "m", name: "Missing texture", className: "None", pieces: [missing] },
        ],
      },
    ],
    textures: [{ name: "Brick", image: brick, mime: "image/png" }],
  };
  for (const version of COLLADA_VERSIONS) {
    const text = exportCollada(model, when, version);
    assert.equal(text.match(/<library_images>/g)?.length, 1, `${version} texture: one library_images`);
    assert.ok(text.includes(`<image id="img1" name="Brick"><init_from>data:image/png;base64,${Buffer.from(brick).toString("base64")}</init_from></image>`), `${version} texture: the picture inside the file`);
    assert.ok(text.indexOf("<library_images>") < text.indexOf("<library_effects>"), `${version} texture: images before effects (the schema's order)`);
    assert.equal(text.match(/<texture texture="fx\d+-sampler" texcoord="CHANNEL1"\/>/g)?.length, 1, `${version} texture: one textured material`);
    assert.ok(text.includes('<input semantic="TEXCOORD" source="#geom1-uvs" offset="1" set="0"/>'), `${version} texture: the TEXCOORD input`);

    const f = parseCollada(text);
    assert.equal(f.textures?.length, 1, `${version} texture: one texture read`);
    const read = f.textures![0];
    assert.equal(read.name, "Brick", `${version} texture: its name`);
    assert.equal(read.mime, "image/png", `${version} texture: its media type`);
    assert.deepEqual(Array.from(read.image), Array.from(brick), `${version} texture: its bytes`);

    const parts = partsOfFile(f);
    const wall = parts.find((p) => p.name === "Wall" && p.texture === 0);
    assert.ok(wall, `${version} texture: the wall is a textured part`);
    assert.equal(faceCount(wall), 2, `${version} texture: two triangles`);
    assert.equal(wall.color, undefined, `${version} texture: a textured part has no flat colour`);
    const mm = f.frame!.mm;
    for (let i = 0; i < 2; i++) {
      const want = Array.from(square.slice(9 * i, 9 * i + 9));
      const got: number[] = facesOf(wall)[i].map((v: number) => v * mm);
      assert.ok(got.every((v: number, k: number) => Math.abs(v - want[k]) < 1e-3), `${version} texture: triangle ${i} corners in mm`);
      assert.deepEqual(uvsOfPart(wall)?.[i].map((v) => Math.round(v * 1e6) / 1e6), Array.from(squareUvs.slice(6 * i, 6 * i + 6)), `${version} texture: triangle ${i} uvs`);
    }
    const plain = parts.find((p) => p.name === "Wall" && p.texture === undefined);
    assert.equal(facesOfMaybe(plain).length, 12, `${version} texture: the plain red box beside it`);
    assert.ok(parts.some((p) => p.name === "Bad uvs" && p.texture === undefined && faceCount(p) === 2), `${version} texture: uvs that do not fit make a plain piece`);
    assert.ok(parts.some((p) => p.name === "Missing texture" && p.texture === undefined && faceCount(p) === 2), `${version} texture: a texture not in the model makes a plain piece`);
  }
  console.log("ok   Collada textures: the picture, uvs and textured material round-trip; a bad uvs or texture is written plain");
}

console.log("collada: all passed");
