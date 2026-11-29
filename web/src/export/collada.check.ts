// Node check of the Collada export. Run from web/: npx tsx src/export/collada.check.ts
// Each version is written from a small scene with every element the writer emits (two layers, a group, a
// plain and a see-through piece, a symbol and an instance of it), read back with Rodeo's own reader, and its
// parts, triangles, colours and namespace checked. The files were also checked against the Khronos schemas
// (xmllint) and imported into Blender 4.4 as a separate run, outside this check.

import assert from "node:assert/strict";
import { parseCollada } from "../import/collada.ts";
import { type MeshPart, treeFaces, unfoldTree } from "../import/mesh.ts";
import { COLLADA_DEFAULT, COLLADA_VERSIONS, type ColladaVersion, exportCollada } from "./collada.ts";
import type { Model3D } from "./scene3d.ts";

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
  const tris = parts.reduce((n, p) => n + p.faces.length, 0);
  assert.equal(tris, expected.triangles, `${version}: triangles read back`);
  assert.equal(f.tree ? treeFaces(f.tree) : tris, expected.triangles, `${version}: the tree holds each face once`);
  const colours = [...new Set(parts.map(hexOf).filter((h) => h !== ""))].sort();
  assert.deepEqual(colours, expected.colours, `${version}: colours read back`);
  // the red box is a 1 m cube from the origin: its corners in the file's units (frame.mm to a unit) give 0 to 1000 mm
  const redBox = parts.find((p) => p.name === "Red box" && hexOf(p) === "#ff0000");
  assert.ok(redBox, `${version}: the red box is read`);
  const xs = redBox.faces.flatMap((tri) => tri.filter((_, i) => i % 3 === 0));
  assert.deepEqual([Math.min(...xs) * f.frame!.mm, Math.max(...xs) * f.frame!.mm], [0, 1000], `${version}: the red box is 1000 mm across x`);
  readings.set(version, parts);
  console.log(`ok   Collada ${version}: namespace ${NAMESPACE[version]}, ${parts.length} parts, ${tris} triangles, ${colours.length} colours`);
}

// both versions read the same geometry and colours
{
  const key = (ps: MeshPart[]): string[] => ps.map((p) => `${p.name} ${hexOf(p)} ${p.faces.length}`).sort();
  assert.deepEqual(key(readings.get("1.5.0")!), key(readings.get("1.4.1")!), "1.5.0 reads as 1.4.1 does");
  console.log("ok   Collada: 1.5.0 and 1.4.1 read back the same parts, colours and triangles");
}

// the default is 1.4.1, and a version not in the list is refused
{
  assert.equal(COLLADA_DEFAULT, "1.4.1");
  assert.equal(exportCollada(scene(), when), exportCollada(scene(), when, "1.4.1"), "the default is 1.4.1");
  assert.throws(() => exportCollada(scene(), when, "2.0" as ColladaVersion), { message: "Rodeo doesn't write COLLADA 2.0 (it writes 1.4.1, 1.5.0)" });
  console.log("ok   Collada: the default is 1.4.1; an unknown version is refused");
}

console.log("collada: all passed");
