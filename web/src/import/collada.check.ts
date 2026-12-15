// Checks the Collada reader and writer, and the KMZ reader, under Node. Run from web/:
//   npx tsx src/import/collada.check.ts
// Round trip: a hand-built model (two layers, objects, two colours and a see-through one, a name with
// markup characters) is written by exportCollada and read by parseCollada: parts, names, colours,
// groups, frame and positions. A hand-written SketchUp-style file (Z up, inches, a component instanced
// by instance_node under transformed nodes, a polylist of quads with normals and texture coordinates,
// a lines element) is read and its world coordinates checked, and again as X up. A KMZ built with
// zipFiles is read through its doc.kml, and without one. With BLENDER set to the Blender binary,
// Blender imports the exported file and reports its objects (count, world bounds in metres, material
// colours), which must match the reader; and Blender builds a scene, exports it with
// bpy.ops.wm.collada_export, and the reader's face counts and bounds must match Blender's.
// With DAE_SAMPLES set to a folder, every .dae in it is read and printed, and with BLENDER too Blender imports each
// one: its triangle count and vertex positions are compared with the reader's and printed as rows (a difference is
// reported, not failed: Blender drops or reads some files differently, as the format page says).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { exportCollada } from "@rodeo.build/collada";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { zipFiles } from "@rodeo.build/codecs";
import { decodeCollada, parseCollada, parseKmz, parseZae } from "@rodeo.build/collada";
import { treeLines, unfoldTree, type MeshPart, faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";
import { type MeshFile } from "@rodeo.build/vwx/meshFile";
import { unzip } from "@rodeo.build/codecs";
import { checkSymbolTrip, SYMBOL_MODEL } from "./symbols.fixture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** The lowest and highest corner of a part's faces (flat x, y, z triples). */
function bounds(faces: number[][]): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const f of faces) {
    for (let i = 0; i < f.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], f[i + k]);
        max[k] = Math.max(max[k], f[i + k]);
      }
    }
  }
  return { min, max };
}

/** Two lists of numbers equal to a part in a million. */
function sameNumbers(a: readonly number[], b: readonly number[], tol = 1e-6): boolean {
  return a.length === b.length && a.every((v, k) => near(v, b[k], tol));
}

/** Whether a bounds matches the given lowest and highest corners. */
function boxNear(b: { min: number[]; max: number[] }, min: number[], max: number[], tol = 1e-3): boolean {
  return min.every((v, i) => near(b.min[i], v, tol)) && max.every((v, i) => near(b.max[i], v, tol));
}

/** "#rrggbb" as three 0..1 channels. */
function rgbOf(hex: string): number[] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Whether a part's colour is the given "#rrggbb", to half a percent. */
function isColour(color: { r: number; g: number; b: number } | undefined, hex: string, tol = 0.005): boolean {
  if (!color) return false;
  const want = rgbOf(hex);
  return near(color.r, want[0], tol) && near(color.g, want[1], tol) && near(color.b, want[2], tol);
}

/** The twelve triangles of an axis-aligned box, counter-clockwise seen from outside, as a piece's triangles. */
function boxTriangles(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const at = (b: number[]): number[] => [b[0] ? x1 : x0, b[1] ? y1 : y0, b[2] ? z1 : z0];
  const quads = [
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) {
    for (const t of [[a, b, c], [a, c, d]]) for (const p of t) out.push(...at(p));
  }
  return new Float32Array(out);
}

/** Whether a part's faces are exactly a piece's triangles, in order, to a hundredth of a millimetre. */
function sameTriangles(faces: number[][], tris: Float32Array): boolean {
  if (faces.length !== tris.length / 9) return false;
  return faces.every((f, i) => f.length === 9 && f.every((v, k) => near(v, tris[9 * i + k], 0.01)));
}

/** The SketchUp-style test file: a box of 2 × 1 × 3 inches as a component, with quads, normals, texture coordinates and a line. */
function sketchUp(up: string): string {
  // the box's corners, index = x + 2y + 4z, and its six quads with their normals
  const pos = Array.from({ length: 8 }, (_, i) => [i & 1 ? 2 : 0, i & 2 ? 1 : 0, i & 4 ? 3 : 0]);
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const normals = [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]];
  const p = quads.flatMap((q, f) => q.flatMap((v, k) => [v, f, k])).join(" ");
  return `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="0.0254" name="inch"/><up_axis>${up}</up_axis></asset>
<library_effects><effect id="red-fx"><profile_COMMON><technique sid="common"><phong>
<diffuse><color>0.8 0.1 0.1 1</color></diffuse></phong></technique></profile_COMMON></effect></library_effects>
<library_materials><material id="red" name="Red"><instance_effect url="#red-fx"/></material></library_materials>
<library_geometries><geometry id="box" name="BoxMesh"><mesh>
<source id="pos"><float_array id="pos-array" count="24">${pos.map((v) => v.join(" ")).join(" ")}</float_array>
<technique_common>
<accessor source="#pos-array" count="8" stride="3">
<param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="nrm"><float_array id="nrm-array" count="18">${normals.map((v) => v.join(" ")).join(" ")}</float_array>
<technique_common>
<accessor source="#nrm-array" count="6" stride="3">
<param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="uv"><float_array id="uv-array" count="8">0 0 1 0 1 1 0 1</float_array>
<technique_common>
<accessor source="#uv-array" count="4" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>
<vertices id="verts"><input semantic="POSITION" source="#pos"/></vertices>
<lines count="1" material="Red"><input semantic="VERTEX" source="#verts" offset="0"/><p>0 1</p></lines>
<polylist material="Red" count="6">
<input semantic="VERTEX" source="#verts" offset="0"/>
<input semantic="NORMAL" source="#nrm" offset="1"/>
<input semantic="TEXCOORD" source="#uv" offset="2" set="0"/>
<vcount>4 4 4 4 4 4</vcount><p>${p}</p></polylist>
</mesh></geometry></library_geometries>
<library_nodes><node id="brick" name="Brick"><instance_geometry url="#box"><bind_material><technique_common>
<instance_material symbol="Red" target="#red"/></technique_common></bind_material></instance_geometry></node></library_nodes>
<library_visual_scenes><visual_scene id="Scene">
<node id="top" name="SketchUp">
<node id="a" name="Brick A"><matrix>1 0 0 10 0 1 0 0 0 0 1 0 0 0 0 1</matrix><instance_node url="#brick"/></node>
<node id="b" name="Brick B"><matrix>0 -1 0 30 1 0 0 0 0 0 1 0 0 0 0 1</matrix><instance_node url="#brick"/></node>
<node id="wall" name="Wall"><translate>0 0 10</translate>
<node id="c" name="Brick C"><scale>2 1 1</scale><translate>5 5 0</translate><instance_node url="#brick"/></node>
</node>
</node>
</visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#Scene"/></scene>
</COLLADA>
`;
}

// ---- round trip ------------------------------------------------------------------------

console.log("round trip");
const model: Model3D = {
  layers: [
    {
      id: "L1",
      name: "Ground",
      elevation: 0,
      objects: [
        { id: "O1", name: "Slab", className: "Walls", pieces: [{ color: "#ff0000", opacity: 1, triangles: boxTriangles(0, 0, 0, 4000, 3000, 200) }] },
        {
          id: "O2",
          name: "Column",
          className: "None",
          pieces: [
            { color: "#0000ff", opacity: 1, triangles: boxTriangles(5000, 0, 0, 5200, 200, 3000) },
            // a gap between the pieces: Blender merges the coincident faces of touching boxes on import
            { color: "#00ff00", opacity: 0.5, triangles: boxTriangles(5300, 0, 0, 5500, 200, 3000) },
          ],
        },
      ],
    },
    {
      id: "L2",
      name: "Level 2",
      elevation: 3000,
      objects: [
        {
          id: "O3",
          name: 'Beam & "Cap" <x>',
          className: "None",
          pieces: [{ color: "#ff0000", opacity: 1, triangles: boxTriangles(0, 0, 3000, 4000, 300, 3300) }],
        },
      ],
    },
  ],
};
const xml = exportCollada(model, new Date("2026-11-01T09:00:00Z"));
check(xml.includes('<unit meter="1" name="meter"/>') && xml.includes("<up_axis>Z_UP</up_axis>"), "writer: metres, z up");
const rt = parseCollada(xml);
check(rt.frame !== undefined && near(rt.frame.mm, 1000, 1e-9) && rt.frame.yUp === false, "round trip: frame is 1000 mm per unit (metres), z up");
check(rt.parts.length === 4, `round trip: four parts (${rt.parts.length})`);
const find = (name: string, hex: string): MeshPart | undefined => rt.parts.find((p) => p.name === name && isColour(p.color, hex));
const slab = find("Slab", "#ff0000");
const column = find("Column", "#0000ff");
const sheer = find("Column", "#00ff00");
const beam = find("Beam & \"Cap\" <x>", "#ff0000");
// the file is in metres; back to the drawing's millimetres for comparing with the model
const toMm = (faces: number[][]): number[][] => faces.map((f) => f.map((v) => v * (rt.frame?.mm ?? 1)));
check(!!slab && !!column && !!sheer && !!beam, "round trip: names and colours read back, markup characters kept");
check(!!slab && sameTriangles(toMm(facesOf(slab)), boxTriangles(0, 0, 0, 4000, 3000, 200)), "round trip: Slab's positions");
check(!!column && sameTriangles(toMm(facesOf(column)), boxTriangles(5000, 0, 0, 5200, 200, 3000)), "round trip: Column's blue piece positions");
check(!!sheer && sameTriangles(toMm(facesOf(sheer)), boxTriangles(5300, 0, 0, 5500, 200, 3000)), "round trip: Column's green piece positions");
check(!!beam && sameTriangles(toMm(facesOf(beam)), boxTriangles(0, 0, 3000, 4000, 300, 3300)), "round trip: Beam's positions at level 2");
check(!!slab && slab.group === "Ground" && !!beam && beam.group === "Level 2", "round trip: groups are the layers");
check(rt.parts.reduce((n, p) => n + faceCount(p), 0) === 48, "round trip: 48 faces in all");
check(!!sheer && near(sheer.opacity ?? -1, 0.5), "round trip: the see-through piece comes back at opacity 0.5");

// the objects in groups: their own nodes, named, inside a node named after each group
const grouped: Model3D = {
  layers: [
    {
      id: "L1",
      name: "Ground",
      elevation: 0,
      objects: [
        { id: "A", name: "Sink", className: "None", groups: [{ id: "G", name: "Kitchen" }], pieces: [{ color: "#ff0000", opacity: 1, triangles: boxTriangles(0, 0, 0, 600, 600, 900) }] },
        { id: "T", name: "Table", className: "None", pieces: [{ color: "#00ff00", opacity: 1, triangles: boxTriangles(2000, 0, 0, 3000, 900, 750) }] },
        { id: "B", name: "Hob", className: "None", groups: [{ id: "G", name: "Kitchen" }, { id: "C", name: "Cooking" }], pieces: [{ color: "#0000ff", opacity: 1, triangles: boxTriangles(700, 0, 0, 1300, 600, 900) }] },
      ],
    },
  ],
};
const gx = exportCollada(grouped, new Date("2026-11-01T09:00:00Z"));
check(
  /<node id="layer1" name="Ground"><node id="node\d+" name="Kitchen"><node id="node\d+" name="Sink">.*?<\/node><node id="node\d+" name="Cooking"><node id="node\d+" name="Hob">.*?<\/node><\/node><\/node><node id="node\d+" name="Table">/.test(gx),
  "groups: Sink and a Cooking node holding Hob in a Kitchen node, in the layer's node before Table",
);
const gb = parseCollada(gx);
check(
  ["Sink", "Hob", "Table"].every((n) => gb.parts.some((p) => p.name === n)) && new Set(gx.match(/id="node\d+"/g)).size === gx.match(/id="node\d+"/g)!.length,
  "groups: each member reads back by its own name, node ids unique",
);
check(!!gb.parts.find((p) => p.name === "Hob") && sameTriangles(toMm(facesOf(gb.parts.find((p) => p.name === "Hob")!)), boxTriangles(700, 0, 0, 1300, 600, 900)), "groups: Hob's positions");

// ---- symbols -------------------------------------------------------------------------------

console.log("symbols");
const symbolDae = exportCollada(SYMBOL_MODEL, new Date("2026-11-03T10:00:00Z"));
check(
  (symbolDae.match(/<node id="symbol\d+"/g) ?? []).length === 2 && (symbolDae.match(/<instance_node url="#symbol2"\/>/g) ?? []).length === 2,
  "symbols: each definition a node in library_nodes once, the Chair instanced twice",
);
checkSymbolTrip("Collada", parseCollada(symbolDae), check);

// ---- SketchUp-style file ------------------------------------------------------------------

console.log("SketchUp-style file");
const sk = parseCollada(sketchUp("Z_UP"));
check(sk.frame !== undefined && near(sk.frame.mm, 25.4, 1e-9) && sk.frame.yUp === false, "SketchUp: inches (25.4 mm), z up");
check(!!sk.tree && sk.parts.length === 0, "SketchUp: instance_node makes a tree");
const brick = sk.tree?.symbols ?? [];
check(brick.length === 1 && brick[0].name === "Brick", `SketchUp: one symbol, named after the node instanced (${brick.map((b) => b.name)})`);
const brickParts = brick[0]?.content.parts ?? [];
check(brickParts.length === 1 && faceCount(brickParts[0]) === 6 && facesOf(brickParts[0]).every((f) => f.length === 12), "SketchUp: the symbol holds the box once, six quads");
check(!!brickParts[0] && boxNear(bounds(facesOf(brickParts[0])), [0, 0, 0], [2, 1, 3]), "SketchUp: the symbol's box in its own frame");
check(!!brickParts[0] && isColour(brickParts[0].color, "#cc1a1a", 0.01), "SketchUp: colour from the phong diffuse");
check(!sk.parts.length && sk.skipped.line === undefined && (brick[0]?.content.lines?.length ?? 0) === 1, "SketchUp: the edge line is read into the symbol, not skipped");
const skTop = sk.tree?.top;
const skPlaced = [...(skTop?.instances ?? []), ...(skTop?.groups ?? []).flatMap((g) => g.instances.map((i) => ({ ...i, group: g.name })))];
const placedAs = (name: string): ((typeof skPlaced)[number] & { group?: string }) | undefined => skPlaced.find((i) => i.name === name);
const [brickA, brickB, brickC] = ["Brick A", "Brick B", "Brick C"].map(placedAs);
check(!!brickA && !!brickB && !!brickC && [brickA, brickB, brickC].every((i) => i?.symbol === 0), "SketchUp: three instances of the one symbol, named after their nodes");
check(!!brickA && sameNumbers(brickA.matrix, [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0]), "SketchUp: Brick A moved 10 in along x");
check(!!brickB && sameNumbers(brickB.matrix, [0, 1, 0, -1, 0, 0, 0, 0, 1, 30, 0, 0]), "SketchUp: Brick B turned a quarter and moved");
check(!!brickC && sameNumbers(brickC.matrix, [2, 0, 0, 0, 1, 0, 0, 0, 1, 10, 5, 10]), "SketchUp: Brick C scaled, moved and lifted under Wall");
check(
  !!brickA && brickA.group === undefined && !!brickB && brickB.group === undefined && brickC?.group === "Wall",
  "SketchUp: a node under the top node that places one component is that instance, not a group of it; Wall is a group",
);
const skFlat = sk.tree ? unfoldTree(sk.tree) : [];
check(
  skFlat.length === 3 && skFlat.some((p) => p.group === "Wall" && boxNear(bounds(facesOf(p)), [10, 5, 10], [14, 6, 13])),
  "SketchUp: unfolded, Brick C's box lands where the flat reader put it",
);

const up = parseCollada(sketchUp("X_UP"));
const upBrick = up.tree?.symbols[0]?.content.parts[0];
const upA = up.tree?.top.instances.find((i) => i.name === "Brick A");
check(up.frame !== undefined && up.frame.yUp === false, "X up: a tree is turned to z up");
check(
  !!upBrick && !!upA && boxNear(bounds(facesOf(unfoldTree({ symbols: up.tree!.symbols, top: { parts: [], groups: [], instances: [upA] } })[0])), [0, -1, 10], [3, 0, 12]),
  "X up: Brick A turned to z up (x to z, y to x, z to -y)",
);

// ---- KMZ -----------------------------------------------------------------------------------

console.log("KMZ");
const kml =
  `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>Brick</name>` +
  `<Model><Link><href>models/sketchup.dae</href></Link></Model></Placemark></kml>`;
// a decoy .dae comes first in the archive, so reading the first would give the wrong model
const kmz = parseKmz(
  zipFiles([
    ["models/decoy.dae", enc(xml)],
    ["models/sketchup.dae", enc(sketchUp("Z_UP"))],
    ["doc.kml", enc(kml)],
  ]),
);
check(kmz.tree?.top.instances.some((i) => i.name === "Brick A") === true, "KMZ: the model its doc.kml links to, not the first .dae");
const kmzFallback = parseKmz(zipFiles([["models/decoy.dae", enc(xml)], ["models/sketchup.dae", enc(sketchUp("Z_UP"))]]));
check(kmzFallback.parts.length === 4, "KMZ without a doc.kml: the first .dae");
let kmzNone = "";
try {
  parseKmz(zipFiles([["doc.kml", enc(kml)]]));
} catch (e) {
  kmzNone = (e as Error).message;
}
check(kmzNone === "it has no Collada model", "KMZ with no model: says so");

let notCollada = "";
try {
  parseCollada("<kml/>");
} catch (e) {
  notCollada = (e as Error).message;
}
check(notCollada === "it isn't a Collada file", "a non-Collada root is refused");
let notXml = "";
try {
  parseCollada("<COLLADA>");
} catch (e) {
  notXml = (e as Error).message;
}
check(notXml === "it isn't an XML file", "unclosed markup is refused");

// ---- features: opacity, textures, holes, strips, lines, cameras, morphs, packages -----------

console.log("features");
/** A Collada document with its libraries (given as their XML) and one visual scene, z up and metres unless given. */
function daeDoc(p: { body?: string; scene: string; up?: string; unit?: string }): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="${p.unit ?? "1"}" name="meter"/><up_axis>${p.up ?? "Z_UP"}</up_axis></asset>
${p.body ?? ""}
<library_visual_scenes><visual_scene id="Scene">${p.scene}</visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#Scene"/></scene>
</COLLADA>`;
}
const QUAD_POS = "0 0 0 1 0 0 1 1 0 0 1 0";
const QUAD_UV = "0 0 1 0 1 1 0 1";
/** A square 1 × 1 in the plane z = 0: one polylist quad with a TEXCOORD input (set 0) and a material. */
function quadGeometry(id: string, symbol: string): string {
  return `<geometry id="${id}"><mesh>
<source id="${id}-pos"><float_array id="${id}-pos-a" count="12">${QUAD_POS}</float_array><technique_common><accessor source="#${id}-pos-a" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="${id}-uv"><float_array id="${id}-uv-a" count="8">${QUAD_UV}</float_array><technique_common><accessor source="#${id}-uv-a" count="4" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>
<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-pos"/></vertices>
<polylist material="${symbol}" count="1"><input semantic="VERTEX" source="#${id}-v" offset="0"/><input semantic="TEXCOORD" source="#${id}-uv" offset="1" set="0"/><vcount>4</vcount><p>0 0 1 1 2 2 3 3</p></polylist>
</mesh></geometry>`;
}
/** A lambert effect with a diffuse colour and optional transparent/transparency XML. */
function lambertFx(id: string, diffuse: string, transparency = ""): string {
  return `<effect id="${id}"><profile_COMMON><technique sid="common"><lambert><diffuse>${diffuse}</diffuse>${transparency}</lambert></technique></profile_COMMON></effect>`;
}
/** A node placing a geometry through a material symbol bound to a material. */
function instanceOf(name: string, geom: string, symbol: string, material: string, binding = ""): string {
  return `<node name="${name}"><instance_geometry url="#${geom}"><bind_material><technique_common><instance_material symbol="${symbol}" target="#${material}">${binding}</instance_material></technique_common></bind_material></instance_geometry></node>`;
}
const materialXml = (id: string, fx: string): string => `<material id="${id}"><instance_effect url="#${fx}"/></material>`;

// opacity: A_ONE alpha, A_ONE with a factor, RGB_ZERO (black is opaque), and no transparent colour at all
const opacityFile = parseCollada(
  daeDoc({
    body: `<library_effects>
${lambertFx("fa", "<color>1 0 0 1</color>", '<transparent opaque="A_ONE"><color>1 1 1 0.4</color></transparent><transparency><float>1</float></transparency>')}
${lambertFx("fb", "<color>0 1 0 1</color>", '<transparent opaque="A_ONE"><color>1 1 1 1</color></transparent><transparency><float>0.5</float></transparency>')}
${lambertFx("fc", "<color>0 0 1 1</color>", '<transparent opaque="RGB_ZERO"><color>0.2 0.2 0.2 1</color></transparent>')}
${lambertFx("fd", "<color>1 1 1 1</color>")}
</library_effects>
<library_materials>${materialXml("ma", "fa")}${materialXml("mb", "fb")}${materialXml("mc", "fc")}${materialXml("md", "fd")}</library_materials>
<library_geometries>${quadGeometry("g", "M")}</library_geometries>`,
    scene: `${instanceOf("A", "g", "M", "ma")}${instanceOf("B", "g", "M", "mb")}${instanceOf("C", "g", "M", "mc")}${instanceOf("D", "g", "M", "md")}`,
  }),
);
const opacityOfPart = (name: string): number | undefined => opacityFile.parts.find((p) => p.name === name)?.opacity;
check(near(opacityOfPart("A") ?? -1, 0.4), "opacity: A_ONE alpha 0.4 reads 0.4");
check(near(opacityOfPart("B") ?? -1, 0.5), "opacity: A_ONE alpha 1 times a factor 0.5 reads 0.5");
check(near(opacityOfPart("C") ?? -1, 0.8), "opacity: RGB_ZERO, black is opaque, colour 0.2 grey reads 0.8");
// the Illusoft 1.4.0 way: an opaque white colour at factor 0 is opaque; a factor of 0.4 on it is see-through at 0.4
const illusoft = parseCollada(daeDoc({ body: `<library_effects>${lambertFx("fi", "<color>1 1 1 1</color>", "<transparent><color>1 1 1 1</color></transparent><transparency><float>0</float></transparency>")}${lambertFx("fj", "<color>1 1 1 1</color>", "<transparent><color>1 1 1 1</color></transparent><transparency><float>0.4</float></transparency>")}</library_effects><library_materials>${materialXml("mi", "fi")}${materialXml("mj", "fj")}</library_materials><library_geometries>${quadGeometry("gi", "M")}</library_geometries>`, scene: instanceOf("I", "gi", "M", "mi") + instanceOf("J", "gi", "M", "mj") }));
check(illusoft.parts.find((p) => p.name === "I")?.opacity === undefined && near(illusoft.parts.find((p) => p.name === "J")?.opacity ?? -1, 0.4), "opacity: an opaque white at factor 0 stays opaque (Illusoft); factor 0.4 reads 0.4");
check(opacityOfPart("D") === undefined && opacityFile.parts.find((p) => p.name === "D")?.color !== undefined, "opacity: no transparent colour leaves the part opaque (no opacity field)");

// textures: the full sampler chain from an embedded image, from a package path, and the two refusals
const TEXTURED = (image: string, texcoord = "CH1"): string =>
  daeDoc({
    body: `<library_images><image id="img1" name="brick"><init_from>${image}</init_from></image></library_images>
<library_effects><effect id="ft"><profile_COMMON>
<newparam sid="surf"><surface type="2D"><init_from>img1</init_from></surface></newparam>
<newparam sid="samp"><sampler2D><source>surf</source></sampler2D></newparam>
<technique sid="common"><lambert><diffuse><texture texture="samp" texcoord="${texcoord}"/></diffuse></lambert></technique>
</profile_COMMON></effect></library_effects>
<library_materials>${materialXml("mt", "ft")}</library_materials>
<library_geometries>${quadGeometry("gt", "M")}</library_geometries>`,
    scene: instanceOf("Brick", "gt", "M", "mt", '<bind_vertex_input semantic="CH1" input_semantic="TEXCOORD" input_set="0"/>'),
  });
const embedded = parseCollada(TEXTURED("data:image/png;base64,iVBORw0KGgo="));
check(embedded.textures?.length === 1 && embedded.textures[0].mime === "image/png", "texture: an embedded PNG is read through the sampler chain");
check(embedded.parts.length === 1 && embedded.parts[0].texture === 0 && embedded.parts[0].color === undefined, "texture: the part shows texture 0, and no flat colour");
check(sameNumbers(uvsOfPart(embedded.parts[0])?.[0] ?? [], [0, 0, 1, 0, 1, 1, 0, 1]), "texture: the face's uvs come from the TEXCOORD input of set 0");
const packed = parseCollada(TEXTURED("textures/brick.png"), (path) => (path === "textures/brick.png" ? new Uint8Array([137, 80, 78, 71]) : undefined));
check(packed.textures?.length === 1 && packed.textures[0].image.length === 4 && packed.textures[0].size === 1, "texture: a package path reads its bytes, one metre across");
const bare = parseCollada(TEXTURED("textures/brick.png"));
check(bare.textures === undefined && bare.parts[0].texture === undefined && (bare.skipped["texture image not saved in the file"] ?? 0) === 1, "texture: a bare .dae's missing image is skipped and counted");
check(!!bare.warnings?.some((w) => w.includes("brick")), "texture: and warned by name");
const tga = parseCollada(TEXTURED("textures/brick.tga"), () => new Uint8Array([1, 2, 3]));
check(tga.textures === undefined && (tga.skipped["unreadable TGA picture"] ?? 0) === 1, "texture: a broken TGA is counted as unreadable");
// a 2 by 1 true-colour TGA (type 2, 24 bits, top-down): decoded to a PNG
const goodTga = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 0, 24, 0x20, 0, 0, 255, 0, 255, 0]);
const tgaRead = parseCollada(TEXTURED("textures/brick.tga"), () => goodTga);
check(tgaRead.textures?.length === 1 && tgaRead.textures[0].mime === "image/png" && tgaRead.textures[0].image[1] === 0x50, "texture: a TGA is decoded to a PNG");
check(Object.keys(tgaRead.skipped).length === 0, `texture: a good TGA leaves nothing skipped (got ${JSON.stringify(tgaRead.skipped)})`);

// holes: a square with a square hole cut out of it, its triangles covering 12 of the 16 square units
const holed = parseCollada(
  daeDoc({
    body: `<library_effects>${lambertFx("fh", "<color>0.5 0.5 0.5 1</color>")}</library_effects>
<library_materials>${materialXml("mh", "fh")}</library_materials>
<library_geometries><geometry id="gh"><mesh>
<source id="hp"><float_array id="hp-a" count="24">0 0 0 4 0 0 4 4 0 0 4 0 1 1 0 3 1 0 3 3 0 1 3 0</float_array><technique_common><accessor source="#hp-a" count="8" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="hv"><input semantic="POSITION" source="#hp"/></vertices>
<polygons material="M"><input semantic="VERTEX" source="#hv" offset="0"/><ph><p>0 1 2 3</p><h>4 5 6 7</h></ph></polygons>
</mesh></geometry></library_geometries>`,
    scene: instanceOf("Frame", "gh", "M", "mh"),
  }),
);
const holeFaces = holed.parts.flatMap((p) => facesOf(p));
const area2 = (f: number[]): number => Math.abs((f[3] - f[0]) * (f[7] - f[1]) - (f[6] - f[0]) * (f[4] - f[1])) / 2;
const holeArea = holeFaces.reduce((s, f) => s + area2(f), 0);
const inHole = holeFaces.some((f) => {
  const cx = (f[0] + f[3] + f[6]) / 3;
  const cy = (f[1] + f[4] + f[7]) / 3;
  return cx > 1 && cx < 3 && cy > 1 && cy < 3;
});
check(near(holeArea, 12, 1e-6), `holes: the triangles cover the square less the hole (${holeArea.toFixed(3)} of 12)`);
check(!inHole && !holed.skipped.hole, "holes: no triangle lies in the hole, and none is counted as a hole");

// strips and fans: a tristrip of four corners is two triangles (the second winding flipped), a trifan two around the first
const strips = parseCollada(
  daeDoc({
    body: `<library_effects>${lambertFx("fs", "<color>0 1 1 1</color>")}</library_effects>
<library_materials>${materialXml("ms", "fs")}</library_materials>
<library_geometries><geometry id="gs"><mesh>
<source id="sp"><float_array id="sp-a" count="12">0 0 0 1 0 0 1 1 0 0 1 0</float_array><technique_common><accessor source="#sp-a" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="sv"><input semantic="POSITION" source="#sp"/></vertices>
<tristrips material="M" count="1"><input semantic="VERTEX" source="#sv" offset="0"/><p>0 1 2 3</p></tristrips>
</mesh></geometry>
<geometry id="gf"><mesh>
<source id="fp"><float_array id="fp-a" count="12">0 0 0 1 0 0 1 1 0 0 1 0</float_array><technique_common><accessor source="#fp-a" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="fv"><input semantic="POSITION" source="#fp"/></vertices>
<trifans material="M" count="1"><input semantic="VERTEX" source="#fv" offset="0"/><p>0 1 2 3</p></trifans>
</mesh></geometry></library_geometries>`,
    scene: `${instanceOf("Strip", "gs", "M", "ms")}${instanceOf("Fan", "gf", "M", "ms")}`,
  }),
);
const strip = facesOfMaybe(strips.parts.find((p) => p.name === "Strip")) ?? [];
const fan = facesOfMaybe(strips.parts.find((p) => p.name === "Fan")) ?? [];
check(strip.length === 2 && sameNumbers(strip[0], [0, 0, 0, 1, 0, 0, 1, 1, 0]) && sameNumbers(strip[1], [1, 1, 0, 1, 0, 0, 0, 1, 0]), "strips: a tristrip is (0,1,2) then (2,1,3), each facing its way");
check(fan.length === 2 && sameNumbers(fan[0], [0, 0, 0, 1, 0, 0, 1, 1, 0]) && sameNumbers(fan[1], [0, 0, 0, 1, 1, 0, 0, 1, 0]), "strips: a trifan is (0,1,2) then (0,2,3)");

// lines: a lines element and a linestrip, under a node moved 10 along x; a file with lines is a tree (z up)
const linesFile = parseCollada(
  daeDoc({
    body: `<library_effects>${lambertFx("fl", "<color>0 0 0 1</color>")}</library_effects>
<library_materials>${materialXml("ml", "fl")}</library_materials>
<library_geometries><geometry id="gl"><mesh>
<source id="lp"><float_array id="lp-a" count="9">0 0 0 1 0 0 1 1 0</float_array><technique_common><accessor source="#lp-a" count="3" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="lv"><input semantic="POSITION" source="#lp"/></vertices>
<lines material="M" count="1"><input semantic="VERTEX" source="#lv" offset="0"/><p>0 2</p></lines>
<linestrips material="M" count="1"><input semantic="VERTEX" source="#lv" offset="0"/><p>0 1 2</p></linestrips>
</mesh></geometry></library_geometries>`,
    scene: `<node name="Edges"><translate>10 0 0</translate><instance_geometry url="#gl"><bind_material><technique_common><instance_material symbol="M" target="#ml"/></technique_common></bind_material></instance_geometry></node>`,
  }),
);
const lineList = linesFile.tree?.top.lines ?? [];
check(!!linesFile.tree && linesFile.parts.length === 0 && lineList.length === 2, "lines: a file with lines is a tree, its lines in the top node");
check(lineList.length === 2 && sameNumbers(lineList[0].points, [10, 0, 0, 11, 1, 0]), "lines: a lines element's pair is one line, moved with its node");
check(lineList.length === 2 && sameNumbers(lineList[1].points, [10, 0, 0, 11, 0, 0, 11, 1, 0]), "lines: a linestrip is one polyline through its corners");

// cameras: a perspective camera turned to look along +z (rotated 90 about x), and an orthographic one
const camFile = parseCollada(
  daeDoc({
    body: `<library_cameras><camera id="cp"><optics><technique_common><perspective><yfov>40</yfov><aspect_ratio>1.5</aspect_ratio><znear>0.5</znear><zfar>100</zfar></perspective></technique_common></optics></camera>
<camera id="co"><optics><technique_common><orthographic><xmag>5</xmag><ymag>3</ymag><znear>1</znear><zfar>50</zfar></orthographic></technique_common></optics></camera></library_cameras>`,
    scene: `<node name="Cam"><translate>0 -10 2</translate><rotate>1 0 0 90</rotate><instance_camera url="#cp"/></node>
<node name="Plan"><translate>0 0 20</translate><instance_camera url="#co"/></node>`,
    up: "Y_UP",
  }),
);
const cams = camFile.views?.named ?? [];
const perspCam = cams.find((v) => v.name === "Cam");
check(cams.length === 2 && !!perspCam && perspCam.projection === "perspective", "cameras: two instance_camera nodes become two named views");
check(!!perspCam && sameNumbers([...perspCam.location], [0, -2000, -10000], 1e-6), "cameras: the position is the node's, in millimetres and z up");
check(!!perspCam && sameNumbers([...perspCam.direction], [0, 0, 1], 1e-9) && sameNumbers([...perspCam.up], [0, -1, 0], 1e-9), "cameras: looks along the node's -z, turned to z up (direction and up)");
check(!!perspCam && sameNumbers([...perspCam.right], [1, 0, 0], 1e-9), "cameras: right is the view's cross product of direction and up");
check(!!perspCam && near(perspCam.frustum.top, 500 * Math.tan((20 * Math.PI) / 180), 1e-6) && near(perspCam.frustum.right, 500 * 1.5 * Math.tan((20 * Math.PI) / 180), 1e-6), "cameras: yfov 40 with aspect 1.5 at znear 0.5 m gives the frustum in mm");
const plan = cams.find((v) => v.name === "Plan");
check(!!plan && plan.projection === "parallel" && near(plan.frustum.right, 5000) && near(plan.frustum.top, 3000), "cameras: an orthographic camera's frustum is its magnification in mm");

// lights: a point under a translated node, a spot under a rotated and scaled node, a directional light, and an
// ambient one (counted, not placed); each light is in its node's frame, its direction turned by the rotation only
const lightFile = parseCollada(
  daeDoc({
    body: `<library_lights>
<light id="lp" name="LampLight"><technique_common><point><color>1 0.5 0</color></point></technique_common></light>
<light id="ls"><technique_common><spot><color>0 0 1</color><falloff_angle>60</falloff_angle></spot></technique_common></light>
<light id="ld"><technique_common><directional><color>1 1 1</color></directional></technique_common></light>
<light id="la"><technique_common><ambient><color>0.2 0.2 0.2</color></ambient></technique_common></light></library_lights>`,
    scene: `<node name="Lamp"><translate>10 20 30</translate><instance_light url="#lp"/></node>
<node name="Spot"><translate>0 0 5</translate><rotate>1 0 0 90</rotate><scale>2 2 2</scale><instance_light url="#ls"/></node>
<node name="Sun"><instance_light url="#ld"/></node>
<node name="Fill"><instance_light url="#la"/></node>`,
  }),
);
const lamp = lightFile.lights?.find((l) => l.kind === "point");
check(lamp?.kind === "point" && sameNumbers(lamp.at, [10, 20, 30], 1e-9) && lamp.direction === undefined, "lights: a point light is at its node's origin, with no direction");
check(!!lamp && sameNumbers([lamp.color!.r, lamp.color!.g, lamp.color!.b], [1, 0.5, 0], 1e-9) && lamp.brightness === 1 && lamp.on && lamp.name === "Lamp", "lights: colour 1 0.5 0 read, brightness 1 (Collada has none), on, named after its node");
const spot = lightFile.lights?.find((l) => l.kind === "spot");
check(!!spot && sameNumbers(spot.at, [0, 0, 5], 1e-9) && sameNumbers(spot.direction ?? [], [0, 1, 0], 1e-9), "lights: a spot under a rotated node shines along the node's -z (rotated 90 about x: +y), at the node's origin");
check(!!spot && spot.spread !== undefined && near(spot.spread, Math.PI / 3, 1e-9) && spot.beam === undefined, "lights: falloff_angle 60 degrees is the full cone, spread pi/3, no beam");
const sun = lightFile.lights?.find((l) => l.kind === "directional");
check(!!sun && sameNumbers(sun.direction ?? [], [0, 0, -1], 1e-9) && sun.spread === undefined, "lights: a directional light with no rotation shines down -z");
check(lightFile.lights?.length === 3 && lightFile.skipped["ambient light"] === 1, "lights: the ambient light is counted, not placed; three others placed");
check(!lightFile.warnings?.some((w) => /light/.test(w)), "lights: no 'not read' warning remains for the lights that are read");

// a light under an X-up file's node is turned to y up with the parts (x becomes y), its direction turned the same way
const xLight = parseCollada(
  daeDoc({
    up: "X_UP",
    body: `<library_lights><light id="l"><technique_common><directional><color>1 1 1</color></directional></technique_common></light></library_lights>`,
    scene: `<node name="XSun"><translate>10 0 0</translate><instance_light url="#l"/></node>`,
  }),
);
const xs = xLight.lights?.[0];
check(!!xs && sameNumbers(xs.at, [0, 10, 0], 1e-9) && sameNumbers(xs.direction ?? [], [-1, 0, 0], 1e-9), "lights: in an X-up file the light is turned to y up with its parts (at and direction)");

// lights in a component (an instance_node symbol) are counted: a symbol holds no lights
const compLight = parseCollada(
  daeDoc({
    body: `<library_lights><light id="l"><technique_common><point><color>1 1 1</color></point></technique_common></light></library_lights>
<library_geometries>${quadGeometry("G", "")}</library_geometries>
<library_nodes><node id="C" name="Comp"><instance_geometry url="#G"/><instance_light url="#l"/></node></library_nodes>`,
    scene: `<node name="Top"><translate>1 0 0</translate><instance_light url="#l"/></node>
<node name="Holder"><instance_node url="#C"/></node>`,
  }),
);
check((compLight.lights?.length ?? 0) === 1 && compLight.skipped["light in a component"] === 1, "lights: a light in a component is counted (skipped), the scene's own is placed");

// morphs and missing geometry are counted, not silently dropped
const morphFile = parseCollada(
  daeDoc({
    body: `<library_controllers><controller id="mc"><morph source="#gm"><targets/></morph></controller></library_controllers>
<library_geometries>${quadGeometry("gm", "M")}</library_geometries>`,
    scene: `<node name="Morph"><instance_controller url="#mc"/></node><node name="Gone"><instance_geometry url="#nothere"/></node>`,
  }),
);
check(morphFile.parts.length === 0 && morphFile.skipped["morph controller"] === 1, "morphs: a morph controller places nothing and is counted once");
check(morphFile.skipped["missing geometry"] === 1, "morphs: an instance of a missing geometry is counted once");

// a morph is drawn as its blend: NORMALIZED gives base × (1 − Σw) + Σ wᵢ × targetᵢ, RELATIVE gives base + Σ wᵢ × targetᵢ.
// The check compares the morph's output with a plain mesh of the expected points, so no unit or axis mapping is assumed.
{
  const tri = (id: string, pts: number[]): string =>
    `<geometry id="${id}" name="${id}"><mesh><source id="${id}-p"><float_array count="9" id="${id}-p-array">${pts.join(" ")}</float_array>` +
    `<technique_common><accessor count="3" stride="3" source="#${id}-p-array"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>` +
    `<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-p"/></vertices><triangles count="1"><input semantic="VERTEX" offset="0" source="#${id}-v"/><p>0 1 2</p></triangles></mesh></geometry>`;
  const docOf = (geoms: string, lib: string, scene: string): string =>
    `<?xml version="1.0"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><unit meter="1" name="meter"/><up_axis>Y_UP</up_axis></asset>` +
    `<library_geometries>${geoms}</library_geometries>${lib}<library_visual_scenes><visual_scene id="vs"><node id="n">${scene}</node></visual_scene></library_visual_scenes>` +
    `<scene><instance_visual_scene url="#vs"/></scene></COLLADA>`;
  const base = [0, 0, 0, 10, 0, 0, 0, 10, 0];
  const t1 = [0, 0, 5, 10, 0, 5, 0, 10, 5];
  const t2 = [0, 0, -2, 10, 0, -2, 0, 10, -2];
  const morphDoc = (method: string, w1: number, w2: number): string =>
    docOf(
      tri("base", base) + tri("t1", t1) + tri("t2", t2),
      `<library_controllers><controller id="mc"><morph source="#base"${method ? ` method="${method}"` : ""}>` +
        `<source id="targets"><IDREF_array count="2" id="targets-a">t1 t2</IDREF_array></source>` +
        `<source id="weights"><float_array count="2" id="weights-a">${w1} ${w2}</float_array></source>` +
        `<targets><input semantic="MORPH_TARGET" source="#targets"/><input semantic="MORPH_WEIGHT" source="#weights"/></targets>` +
        `</morph></controller></library_controllers>`,
      `<instance_controller url="#mc"/>`,
    );
  const plainDoc = (pts: number[]): string => docOf(tri("blend", pts), "", `<instance_geometry url="#blend"/>`);
  const outOf = (xml: string): number[] => {
    const f = parseCollada(xml);
    return f.parts.flatMap((p) => facesOf(p).flat());
  };
  // NORMALIZED with weights 0.5 and 0.25: the base keeps 0.25 of itself, z = 0.5 × 5 + 0.25 × -2 = 2 at every corner
  const normal = [0, 0, 2, 10, 0, 2, 0, 10, 2];
  const got = outOf(morphDoc("NORMALIZED", 0.5, 0.25));
  const want = outOf(plainDoc(normal));
  check(got.length === 9 && want.length === 9 && got.every((v, i) => Math.abs(v - want[i]) < 1e-6), `NORMALIZED morph: base × (1 − Σw) + Σ wᵢ × targetᵢ (got ${got.map((v) => v.toFixed(1)).join(",")})`);
  // RELATIVE: the same weights added to the base: (10,0,0) + 0.5 × (10,0,5) + 0.25 × (10,0,-2) = (17.5, 0, 2)
  const relative = [0, 0, 2, 17.5, 0, 2, 0, 17.5, 2];
  const gotRel = outOf(morphDoc("RELATIVE", 0.5, 0.25));
  const wantRel = outOf(plainDoc(relative));
  check(gotRel.length === 9 && gotRel.every((v, i) => Math.abs(v - wantRel[i]) < 1e-6), `RELATIVE morph: base + Σ wᵢ × targetᵢ (got ${gotRel.map((v) => v.toFixed(1)).join(",")})`);
  // NORMALIZED is the default: no method attribute gives the NORMALIZED blend
  const dflt = outOf(morphDoc("", 0.5, 0.25));
  check(dflt.length === 9 && dflt.every((v, i) => Math.abs(v - got[i]) < 1e-9), "a morph with no method is NORMALIZED");
  // a target with a different number of triangles is not blended: the controller is counted as before
  const two = tri("t1", t1).replace('<triangles count="1"><input semantic="VERTEX" offset="0" source="#t1-v"/><p>0 1 2</p>', '<triangles count="2"><input semantic="VERTEX" offset="0" source="#t1-v"/><p>0 1 2 0 1 2</p>');
  const mismatch = parseCollada(docOf(tri("base", base) + two, `<library_controllers><controller id="mc"><morph source="#base"><source id="targets"><IDREF_array count="1" id="targets-a">t1</IDREF_array></source><source id="weights"><float_array count="1" id="weights-a">1</float_array></source><targets><input semantic="MORPH_TARGET" source="#targets"/><input semantic="MORPH_WEIGHT" source="#weights"/></targets></morph></controller></library_controllers>`, `<instance_controller url="#mc"/>`));
  check(mismatch.parts.length === 0 && mismatch.skipped["morph controller"] === 1, "a morph whose target does not match the base is counted, not blended");
}

// lookat and skew: a lookat stands its node at the eye facing the point, z up; a skew moves x by y at 45 degrees;
// one that can't be read (the eye on the point, axes not at right angles) is counted and left out
const lookFile = parseCollada(
  daeDoc({
    body: `<library_geometries>${quadGeometry("gl", "M")}</library_geometries>`,
    scene: `<node name="Look"><lookat>5 0 0 0 0 0 0 0 1</lookat><instance_geometry url="#gl"/></node>
<node name="Skew"><skew>45 0 1 0 1 0 0</skew><instance_geometry url="#gl"/></node>
<node name="BadSkew"><skew>45 1 1 0 1 0 0</skew><instance_geometry url="#gl"/></node>
<node name="BadLook"><lookat>1 1 1 1 1 1 0 0 1</lookat><instance_geometry url="#gl"/></node>`,
  }),
);
const partBounds = (name: string): { min: number[]; max: number[] } => bounds(lookFile.parts.filter((p) => p.name === name).flatMap((p) => facesOf(p)));
const lookB = partBounds("Look");
check(boxNear(lookB, [5, 0, 0], [5, 1, 1], 1e-9), `lookat: the quad stands at the eye, facing back along x (${lookB.min} .. ${lookB.max})`);
const skewFaces = lookFile.parts.filter((p) => p.name === "Skew").flatMap((p) => facesOf(p));
check(skewFaces.length === 1 && near(skewFaces[0][6], 2) && near(skewFaces[0][7], 1) && near(skewFaces[0][9], 1) && near(skewFaces[0][10], 1), "skew: 45 degrees along y towards x moves (1, 1) to (2, 1) and (0, 1) to (1, 1)");
check(boxNear(partBounds("BadSkew"), [0, 0, 0], [1, 1, 0], 1e-9) && lookFile.skipped["unreadable skew"] === 1, "skew: axes not at right angles are counted and left out");
check(boxNear(partBounds("BadLook"), [0, 0, 0], [1, 1, 0], 1e-9) && lookFile.skipped["unreadable lookat"] === 1, "lookat: an eye on its own point is counted and left out");

// vertex colours: a COLOR input splits faces by colour, its alpha an opacity; a COLOR in <vertices> is read per
// vertex and averaged over a face; a material colour tints them; more than 16 colour groups join the nearest
/** A quad as two triangles with a colour source; `colour` is "prim" (its own offset) or "vertices" (a colour per vertex). */
function colouredQuad(id: string, colours: string, params: string, where: "prim" | "vertices", symbol = ""): string {
  const n = colours.trim().split(/\s+/).length / params.length;
  const colourInput = `<input semantic="COLOR" source="#${id}-col"${where === "prim" ? ' offset="1"' : ""}/>`;
  return `<geometry id="${id}"><mesh>
<source id="${id}-pos"><float_array id="${id}-pos-a" count="12">${QUAD_POS}</float_array><technique_common><accessor source="#${id}-pos-a" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="${id}-col"><float_array id="${id}-col-a">${colours}</float_array><technique_common><accessor source="#${id}-col-a" count="${n}" stride="${params.length}">${[...params].map((c) => `<param name="${c}" type="float"/>`).join("")}</accessor></technique_common></source>
<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-pos"/>${where === "vertices" ? colourInput : ""}</vertices>
<triangles${symbol ? ` material="${symbol}"` : ""} count="2"><input semantic="VERTEX" source="#${id}-v" offset="0"/>${where === "prim" ? colourInput : ""}<p>${where === "prim" ? "0 0 1 0 2 0 0 1 2 1 3 1" : "0 1 2 0 2 3"}</p></triangles>
</mesh></geometry>`;
}
const vcFile = parseCollada(
  daeDoc({
    body: `<library_effects>${lambertFx("fg", "<color>0.5 0.5 0.5 1</color>")}</library_effects><library_materials>${materialXml("mg", "fg")}</library_materials>
<library_geometries>${colouredQuad("ca", "1 0 0 0 0 1", "RGB", "prim")}${colouredQuad("cb", "1 0 0 0.5 0 0 1 1", "RGBA", "prim")}${colouredQuad("cc", "1 0 0 1 0 0 1 0 0 0 0 1", "RGB", "vertices", "M")}</library_geometries>`,
    scene: `<node name="Prim"><instance_geometry url="#ca"/></node><node name="Alpha"><instance_geometry url="#cb"/></node>${instanceOf("Tinted", "cc", "M", "mg")}`,
  }),
);
const vcParts = (name: string): MeshPart[] => vcFile.parts.filter((p) => p.name === name);
check(vcParts("Prim").length === 2 && isColour(vcParts("Prim")[0].color, "#ff0000", 0.01) && isColour(vcParts("Prim")[1].color, "#0000ff", 0.01), "vertex colours: a COLOR input splits the quad into a red and a blue part");
check(near(vcParts("Alpha")[0]?.opacity ?? -1, 0.5) && vcParts("Alpha")[1]?.opacity === undefined, "vertex colours: a colour's alpha 0.5 is the part's opacity, alpha 1 none");
const tinted = vcParts("Tinted");
check(
  tinted.length === 2 && isColour(tinted[0].color, "#800000", 0.01) && near(tinted[1].color?.r ?? -1, 1 / 3) && near(tinted[1].color?.b ?? -1, 1 / 6),
  `vertex colours: per-vertex colours averaged over each face and tinted by the grey material (${tinted.map((p) => JSON.stringify(p.color))})`,
);
// twenty triangles in twenty colour cells: the sixteen biggest kept, the rest joined to the nearest
const manyPos: number[] = [];
const manyCol: number[] = [];
for (let i = 0; i < 20; i++) {
  manyPos.push(i, 0, 0, i + 1, 0, 0, i, 1, 0);
  manyCol.push((i % 4) / 4 + 0.1, (Math.floor(i / 4) % 4) / 4 + 0.1, Math.floor(i / 16) / 4 + 0.1);
}
const manyFile = parseCollada(
  daeDoc({
    body: `<library_geometries><geometry id="gm"><mesh>
<source id="gm-pos"><float_array id="gm-pos-a">${manyPos.join(" ")}</float_array><technique_common><accessor source="#gm-pos-a" count="60" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="gm-col"><float_array id="gm-col-a">${manyCol.join(" ")}</float_array><technique_common><accessor source="#gm-col-a" count="20" stride="3"><param name="R" type="float"/><param name="G" type="float"/><param name="B" type="float"/></accessor></technique_common></source>
<vertices id="gm-v"><input semantic="POSITION" source="#gm-pos"/></vertices>
<triangles count="20"><input semantic="VERTEX" source="#gm-v" offset="0"/><input semantic="COLOR" source="#gm-col" offset="1"/><p>${Array.from({ length: 20 }, (_, i) => `${3 * i} ${i} ${3 * i + 1} ${i} ${3 * i + 2} ${i}`).join(" ")}</p></triangles>
</mesh></geometry></library_geometries>`,
    scene: `<node name="Many"><instance_geometry url="#gm"/></node>`,
  }),
);
check(manyFile.parts.length === 16 && manyFile.parts.reduce((n, p) => n + faceCount(p), 0) === 20, `vertex colours: twenty colours make sixteen parts, every face kept (${manyFile.parts.length})`);

// packages: a ZAE whose manifest names its model, and whose model's picture is in the package
const zaeBytes = zipFiles([
  ["META-INF/manifest.xml", enc('<?xml version="1.0"?><manifest><dae_root>./models/box%20one.dae</dae_root></manifest>')],
  [
    "models/box one.dae",
    enc(
      TEXTURED("../textures/brick.png"),
    ),
  ],
  ["textures/brick.png", new Uint8Array([137, 80, 78, 71, 1])],
]);
const zae = parseZae(zaeBytes);
check(zae.textures?.length === 1 && zae.textures[0].image.length === 5 && zae.parts[0]?.texture === 0, "packages: a ZAE reads the root its manifest names, and the picture beside it");

// concave polygons, decimal commas, UTF-16 files and an unnamed primitive under one material

const L_SHAPE = daeDoc({
  body: `<library_effects>${lambertFx("fl2", "<color>0 0 1 1</color>")}</library_effects>
<library_materials>${materialXml("ml2", "fl2")}</library_materials>
<library_geometries><geometry id="gL"><mesh>
<source id="lsp"><float_array id="lsp-a" count="18">0 0 0 2 0 0 2 1 0 1 1 0 1 2 0 0 2 0</float_array><technique_common><accessor source="#lsp-a" count="6" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="lsv"><input semantic="POSITION" source="#lsp"/></vertices>
<polylist material="M"><input semantic="VERTEX" source="#lsv" offset="0"/><vcount>6</vcount><p>0 1 2 3 4 5</p></polylist>
</mesh></geometry></library_geometries>`,
  scene: instanceOf("L", "gL", "M", "ml2"),
});
const lShape = parseCollada(L_SHAPE);
const lFaces = lShape.parts.flatMap((p) => facesOf(p));
const lArea = lFaces.reduce((t, f) => t + area2(f), 0);
check(lFaces.length === 4 && lFaces.every((f) => f.length === 9), "concave: an L-shaped hexagon is four triangles, not a fan");
check(near(lArea, 3, 1e-9), "concave: the four triangles cover the L (area 3)");
check(lShape.parts[0]?.color !== undefined && isColour(lShape.parts[0].color, "#0000ff", 0.01), "unnamed primitive: one instance material gives its colour");

const commas = parseCollada(daeDoc({
  body: `<library_geometries><geometry id="gc"><mesh>
<source id="cp"><float_array id="cp-a" count="9">0,5 0,25 0 1 0 0 0 1 0</float_array><technique_common><accessor source="#cp-a" count="3" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="cv"><input semantic="POSITION" source="#cp"/></vertices>
<triangles><input semantic="VERTEX" source="#cv" offset="0"/><p>0 1 2</p></triangles>
</mesh></geometry></library_geometries>`,
  scene: `<node name="Comma"><instance_geometry url="#gc"/></node>`,
}));
check(sameNumbers(facesOfMaybe(commas.parts[0])[0] ?? [], [0.5, 0.25, 0, 1, 0, 0, 0, 1, 0]), "decimal comma: 0,5 and 0,25 read as points");

const utf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from(TEXTURED("data:image/png;base64,iVBORw0KGgo=").replace(/^<\?xml[^>]*>/, "").trimStart(), "utf16le")]);
check(decodeCollada(utf16).startsWith("<COLLADA") && parseCollada(decodeCollada(utf16)).parts.length === 1, "UTF-16 with a byte order mark is read as its text");
check(decodeCollada(enc("\uFEFF<COLLADA/>")) === "<COLLADA/>", "a UTF-8 byte order mark is dropped");

// ---- the material each part uses: its material's `name` attribute (what Sweet Home 3D matches a material child against),
// unset for a material with no name, a symbol bound to nothing, and a material element that is not there ----------
{
  const named = parseCollada(
    daeDoc({
      body: `<library_effects>${lambertFx("fr", "<color>1 0 0 1</color>")}${lambertFx("fg", "<color>0.5 0.5 0.5 1</color>")}${lambertFx("fn", "<color>0 1 0 1</color>")}</library_effects>
<library_materials><material id="mRed" name="red"><instance_effect url="#fr"/></material><material id="mGrey" name="grey"><instance_effect url="#fg"/></material><material id="mNone"><instance_effect url="#fn"/></material></library_materials>
<library_geometries>${quadGeometry("GQ", "red")}${quadGeometry("GR", "grey")}${quadGeometry("GN", "none")}${quadGeometry("GL", "nope")}</library_geometries>`,
      scene:
        instanceOf("Red", "GQ", "red", "mRed") +
        instanceOf("Grey", "GR", "grey", "mGrey") +
        instanceOf("Unnamed", "GN", "none", "mNone") +
        instanceOf("Loose", "GL", "other", "mRed"),
    }),
  );
  const materialOf = (name: string): string | undefined => named.parts.find((p) => p.name === name)?.material;
  check(materialOf("Red") === "red" && materialOf("Grey") === "grey", "materials: a part carries its bound material's name attribute (red, grey)");
  check(materialOf("Unnamed") === undefined && named.parts.some((p) => p.name === "Unnamed"), "materials: a material with no name attribute leaves its part with none");
  check(materialOf("Loose") === undefined && named.parts.some((p) => p.name === "Loose"), "materials: a part whose symbol is bound to nothing has none");
  // the id is not the name: a child could only match the name, so a part of material id 'mRed' is still 'red'
  check(named.parts.filter((p) => p.name === "Red").every((p) => p.material === "red" && p.color !== undefined), "materials: the name is the attribute, not the id, and the colour is unchanged");
}

// ---- real public files: DAE_SAMPLES names a folder, every .dae, .kmz and .zae in it is read -----------

const samples = process.env.DAE_SAMPLES;
/** The public .dae files read above that have a visual scene, for the Blender comparison below. */
const sampleReads: { file: string; flat: MeshPart[]; mm: number }[] = [];
if (samples) {
  console.log(`samples in ${samples}`);
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : /\.(dae|kmz|zae)$/i.test(e.name) ? [join(dir, e.name)] : [],
    );
  for (const file of walk(samples).sort()) {
    const name = relative(samples, file);
    try {
      const bytes = new Uint8Array(readFileSync(file));
      const lower = file.toLowerCase();
      const read: MeshFile = lower.endsWith(".kmz") ? parseKmz(bytes) : lower.endsWith(".zae") ? parseZae(bytes) : parseCollada(decodeCollada(bytes));
      // the version and up axis are the document's own (for a package, its first .dae)
      const archive = lower.endsWith(".dae") ? null : unzip(bytes);
      const daeName = archive ? [...archive.keys()].find((n) => /\.dae$/i.test(n)) : undefined;
      const source = archive ? decodeCollada(archive.get(daeName ?? "")?.() ?? new Uint8Array()) : decodeCollada(bytes);
      const version = /<COLLADA[^>]*\sversion="([^"]*)"/.exec(source)?.[1] ?? "?";
      const up = /<up_axis>\s*([^<]*?)\s*</.exec(source)?.[1] ?? "(none)";
      const unit = /<unit[^>]*\smeter="([^"]*)"/.exec(source)?.[1] ?? "(none)";
      const flat = read.tree ? unfoldTree(read.tree) : read.parts;
      if (lower.endsWith(".dae")) sampleReads.push({ file, flat, mm: read.frame?.mm ?? 1 });
      const faces = flat.reduce((n, p) => n + faceCount(p), 0);
      const textured = flat.filter((p) => p.texture !== undefined).length;
      const lines = read.tree ? treeLines(read.tree).lines : 0;
      const cameras = read.views?.named.length ?? 0;
      const warn = read.warnings?.length ? ` | warnings ${read.warnings.length}` : "";
      console.log(
        `  ${name} | Collada ${version} | up ${up} | unit ${unit} | parts ${flat.length} | faces ${faces} | textured ${textured} | lines ${lines} | cameras ${cameras} | lights ${read.lights?.length ?? 0} | skipped ${JSON.stringify(read.skipped)}${warn}`,
      );
    } catch (e) {
      // a file with no visual scene (a physics or kinematics sample) has nothing to draw: its refusal is right
      const why = (e as Error).message;
      if (/no visual scene/.test(why)) console.log(`  ${name} | refused: ${why}`);
      else check(false, `sample ${name} reads (${why})`);
    }
  }
}

// ---- Blender scripts ----------------------------------------------------------------------

/** Imports the file given after -- with Blender's default options, and prints each mesh object's world bounds, faces and material colours. */
const IMPORT_PY = `
import bpy, json, sys
argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.collada_import(filepath=argv[0])
bpy.context.view_layer.update()
objects = []
for ob in bpy.context.scene.objects:
    if ob.type != "MESH":
        continue
    me = ob.data
    me.calc_loop_triangles()
    pts = [ob.matrix_world @ v.co for v in me.vertices]
    colours = []
    for slot in ob.material_slots:
        m = slot.material
        c = None
        if m is not None:
            if m.use_nodes:
                bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if bsdf is not None:
                    c = list(bsdf.inputs["Base Color"].default_value)[:3]
            if c is None:
                c = list(m.diffuse_color)[:3]
        colours.append(c)
    objects.append({
        "name": ob.name,
        "min": [min(p[i] for p in pts) for i in range(3)],
        "max": [max(p[i] for p in pts) for i in range(3)],
        "colours": colours,
        "faces": len(me.loop_triangles),
    })
print("JSON " + json.dumps({"objects": objects}))
`;

/** Imports a Collada file and prints each mesh object's bounds through the transforms Blender read, its parent inverses left out. */
const PLACED_PY = `
import bpy, json, sys
argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.collada_import(filepath=argv[0])
def placed(ob):
    return placed(ob.parent) @ ob.matrix_basis if ob.parent else ob.matrix_basis
objects = []
for ob in bpy.context.scene.objects:
    if ob.type != "MESH":
        continue
    me = ob.data
    me.calc_loop_triangles()
    m = placed(ob)
    pts = [m @ v.co for v in me.vertices]
    objects.append({"name": ob.name, "faces": len(me.loop_triangles),
                    "min": [min(p[i] for p in pts) for i in range(3)], "max": [max(p[i] for p in pts) for i in range(3)]})
print("JSON " + json.dumps({"objects": objects}))
`;

/** Builds a rotated, scaled cube under a moved empty and a sphere with two materials, exports it, and prints what Blender holds. */
const BUILD_PY = `
import bpy, json, math, sys
argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0))
cube = bpy.context.active_object
cube.name = "Cube"
cube.rotation_euler = (0, 0, math.radians(30))
cube.scale = (1, 2, 0.5)
holder = bpy.data.objects.new("Holder", None)
bpy.context.collection.objects.link(holder)
holder.location = (5, -3, 1)
cube.parent = holder
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, location=(-2, 0, 0))
sphere = bpy.context.active_object
sphere.name = "Sphere"
for name, rgb in (("Red", (1, 0, 0)), ("Green", (0, 1, 0))):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = (rgb[0], rgb[1], rgb[2], 1)
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (rgb[0], rgb[1], rgb[2], 1)
    sphere.data.materials.append(mat)
for poly in sphere.data.polygons:
    poly.material_index = 1 if poly.center.z > 0 else 0
bpy.ops.wm.collada_export(filepath=argv[0], triangulate=True, selected=False)
objects = []
for ob in bpy.context.scene.objects:
    if ob.type != "MESH":
        continue
    me = ob.data
    me.calc_loop_triangles()
    pts = [ob.matrix_world @ v.co for v in me.vertices]
    per = {}
    for tri in me.loop_triangles:
        i = me.polygons[tri.polygon_index].material_index
        per[i] = per.get(i, 0) + 1
    slots = []
    for i, slot in enumerate(ob.material_slots):
        slots.append({"colour": list(slot.material.diffuse_color)[:3], "faces": per.get(i, 0)})
    objects.append({
        "name": ob.name,
        "min": [min(p[i] for p in pts) for i in range(3)],
        "max": [max(p[i] for p in pts) for i in range(3)],
        "faces": len(me.loop_triangles),
        "slots": slots,
    })
print("JSON " + json.dumps({"objects": objects}))
`;

/** Imports each file given after -- with Blender's importer and prints each mesh object's triangles and world vertices (metres, Z up). */
const DUMP_PY = `
import bpy, json, math, sys
argv = sys.argv[sys.argv.index("--") + 1:]
out = {}
def finite(v):
    return v if math.isfinite(v) else None
for path in argv:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        bpy.ops.wm.collada_import(filepath=path)
    except Exception as e:
        out[path] = {"error": str(e)}
        continue
    bpy.context.view_layer.update()
    objs = []
    for ob in bpy.context.scene.objects:
        if ob.type != "MESH":
            continue
        me = ob.data
        me.calc_loop_triangles()
        # the corners of its triangles, in the world, as the reader's faces are
        verts = [[finite(c) for c in (ob.matrix_world @ me.vertices[i].co)] for tri in me.loop_triangles for i in tri.vertices]
        nan = sum(1 for v in verts for c in v if c is None)
        objs.append({"faces": len(me.loop_triangles), "verts": verts, "nan": nan})
    out[path] = {"objects": objs}
print("JSON " + json.dumps(out))
`;

// ---- Blender ------------------------------------------------------------------------------

const blender = process.env.BLENDER;
if (!blender) {
  console.log("skipped Blender checks: BLENDER is not set");
} else {
  console.log("Blender");
  const work = mkdtempSync(join(tmpdir(), "rodeo-collada-"));
  /** Runs a Blender script headless; its one `JSON ` line is returned parsed. */
  const runBlender = (source: string, args: string[]): any => {
    const script = join(work, `script-${Math.random().toString(36).slice(2)}.py`);
    writeFileSync(script, source);
    const out = execFileSync(blender, ["--background", "--factory-startup", "--python", script, "--", ...args], {
      encoding: "utf8",
      maxBuffer: 512 << 20,
    });
    const line = out.split("\n").find((l) => l.startsWith("JSON "));
    if (!line) throw new Error("Blender gave no JSON");
    return JSON.parse(line.slice(5));
  };

  try {
    // (a) Blender reads our file
    const daePath = join(work, "rodeo.dae");
    writeFileSync(daePath, xml);
    const imported = runBlender(IMPORT_PY, [daePath]);
    console.log(`  Blender imported ${imported.objects.length} object(s): ${imported.objects.map((o: { name: string }) => o.name).join(", ")}`);
    const ours = new Map<string, { parts: MeshPart[] }>();
    for (const p of rt.parts) {
      const e = ours.get(p.name) ?? { parts: [] };
      e.parts.push(p);
      ours.set(p.name, e);
    }
    check(imported.objects.length === ours.size, `Blender: ${ours.size} objects, as the file has`);
    for (const [name, { parts }] of ours) {
      // the file's name attribute is an NCName (the writer's form of the name); Blender shows that, and the real name
      // rides in the Rodeo extra, which Blender does not read
      const schemaName = name.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^(?![A-Za-z_])/, "_");
      const b = imported.objects.find((o: { name: string }) => o.name === schemaName);
      check(!!b, `Blender: object "${schemaName}" present (the NCName of "${name}")`);
      if (!b) continue;
      const faces = parts.flatMap((p) => facesOf(p));
      const mine = bounds(faces);
      const k = (rt.frame?.mm ?? 1) / 1000;
      const metres = { min: mine.min.map((v) => v * k), max: mine.max.map((v) => v * k) };
      check(
        boxNear(metres, b.min, b.max, 1e-5),
        `Blender: "${name}" world bounds match (${b.min.map((v: number) => v.toFixed(4)).join(", ")} to ` +
          `${b.max.map((v: number) => v.toFixed(4)).join(", ")} m)`,
      );
      check(b.faces === faces.length, `Blender: "${name}" has ${faces.length} triangles`);
      const colours = parts.map((p) => p.color).filter((c): c is { r: number; g: number; b: number } => !!c);
      check(
        colours.length === b.colours.length &&
          colours.every((c) => b.colours.some((bc: number[]) => bc && near(bc[0], c.r, 0.01) && near(bc[1], c.g, 0.01) && near(bc[2], c.b, 0.01))),
        `Blender: "${name}" material colours match`,
      );
    }

    // (b) Blender writes a scene, the reader reads it back
    const built = join(work, "built.dae");
    const scene = runBlender(BUILD_PY, [built]);
    const written = parseCollada(readFileSync(built, "utf8"));
    const metresOf = (v: number, file: MeshFile): number => (v * (file.frame?.mm ?? 1)) / 1000;
    for (const obj of scene.objects as { name: string; min: number[]; max: number[]; faces: number; slots: { colour: number[]; faces: number }[] }[]) {
      const parts = written.parts.filter((p) => p.name === obj.name);
      const total = parts.reduce((n, p) => n + faceCount(p), 0);
      check(total === obj.faces, `Blender export: "${obj.name}" has ${obj.faces} triangles (read ${total})`);
      const wb = bounds(parts.flatMap((p) => facesOf(p)));
      const bb = { min: wb.min.map((v) => metresOf(v, written)), max: wb.max.map((v) => metresOf(v, written)) };
      check(boxNear(bb, obj.min, obj.max, 1e-5), `Blender export: "${obj.name}" world bounds match Blender's`);
      for (const slot of obj.slots) {
        const got = parts.find((p) => isColour(p.color, `#${slot.colour.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`, 0.01));
        check(!!got && faceCount(got) === slot.faces, `Blender export: "${obj.name}" material ${slot.colour.join("/")} has ${slot.faces} triangles`);
      }
    }
    check(written.frame !== undefined && near(written.frame.mm, 1000, 1e-6), `Blender export: frame ${written.frame?.mm} mm per unit (metres)`);

    // (c) Blender reads our symbols' placements: each instance_node a copy of its node. Blender 4's importer
    // gives the nodes inside a library node a parent inverse that undoes the instancing node's placement
    // (SketchUp's nested components land at the origin too), so this follows the transforms it read instead
    const symbolPath = join(work, "symbols.dae");
    writeFileSync(symbolPath, symbolDae);
    const placed = runBlender(PLACED_PY, [symbolPath]).objects as { name: string; min: number[]; max: number[]; faces: number }[];
    const seatAt = (min: number[], max: number[]): boolean => placed.some((o) => o.faces === 12 && boxNear(o, min, max, 1e-5));
    check(placed.length === 7, `Blender symbols: two Seats, four Legs and the Table (${placed.length} objects)`);
    check(seatAt([1.5, 1, 0.7], [2, 1.5, 0.75]) && seatAt([4.5, 0, 0.4], [5, 0.5, 0.45]), "Blender symbols: the turned and the mirrored Chair's Seats where they were");
    check(placed.some((o) => boxNear(o, [4.5, 0.46, 0], [4.54, 0.5, 0.4], 1e-5)), "Blender symbols: a mirrored Chair's Leg, placed through both instances, where it was");
    // (d) Blender reads each public .dae the reader read: the triangle count and the set of vertex positions must agree,
    // with the file's axes or Blender's (Y up turned to Z up). Blender gives NaN for lookat and skew and drops some faces
    // it cannot read, so a file that differs is printed as a row and counted, not failed
    if (sampleReads.length) {
      // a NaN (Blender's answer for a lookat or skew) comes out as null
      const batch = runBlender(DUMP_PY, sampleReads.map((s) => s.file)) as Record<string, { error?: string; objects?: { faces: number; verts: (number | null)[][]; nan: number }[] }>;
      // a point's cell at a tenth of a millimetre; two files' points agree when each is in a cell next to the other's
      const cell = (v: (number | null)[]): number[] | null => (v.every((c) => c !== null) ? v.map((c) => Math.round((c as number) * 1e4)) : null);
      const cellKey = (c: number[]): string => c.join(" ");
      const near = (c: number[], into: Set<string>): boolean => {
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (into.has(cellKey([c[0] + dx, c[1] + dy, c[2] + dz]))) return true;
        return false;
      };
      let agree = 0;
      for (const { file, flat, mm } of sampleReads) {
        const name = relative(samples!, file);
        const b = batch[file];
        const objects = b?.objects ?? [];
        const k = mm / 1000;
        // the reader's corners, in metres (its faces are in the file's units, scaled to millimetres by the frame)
        const mine: number[][] = flat.flatMap((p) =>
          facesOf(p).flatMap((f) => {
            const corners: number[][] = [];
            for (let i = 0; i + 2 < f.length; i += 3) corners.push([f[i] * k, f[i + 1] * k, f[i + 2] * k]);
            return corners;
          }),
        );
        const tris = flat.reduce((n, p) => n + facesOf(p).reduce((m, f) => m + f.length / 3 - 2, 0), 0);
        const blenderTris = objects.reduce((n, o) => n + o.faces, 0);
        const blenderCells = objects.flatMap((o) => o.verts.map(cell)).filter((c): c is number[] => c !== null);
        const nan = objects.reduce((n, o) => n + o.nan, 0);
        const blenderSet = new Set(blenderCells.map(cellKey));
        // every point of one side has a point of the other in its cell or a neighbour, both ways
        const agrees = (mine2: number[][]): boolean => {
          const own = new Set(mine2.map((v) => cellKey(v.map((c) => Math.round(c * 1e4)))));
          return mine2.every((v) => near(v.map((c) => Math.round(c * 1e4)), blenderSet)) && blenderCells.every((c) => near(c, own));
        };
        const yUp = (v: number[]): number[] => [v[0], -v[2], v[1]];
        const matches = nan > 0 ? "NaN from Blender" : agrees(mine) ? "as the file" : agrees(mine.map(yUp)) ? "Y up turned to Z up" : "no";
        if (b?.error || (matches !== "no" && matches !== "NaN from Blender" && tris === blenderTris)) agree++;
        console.log(`  Blender ${name} | triangles reader ${tris} Blender ${blenderTris} | vertex positions ${matches}${b?.error ? ` | Blender: ${b.error}` : ""}`);
      }
      console.log(`  Blender agrees on ${agree} of ${sampleReads.length} public .dae files (triangles and vertex positions)`);
    }
  } catch (e) {
    check(false, `Blender checks ran (${(e as Error).message})`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");

