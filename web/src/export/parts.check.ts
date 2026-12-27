// Node check of the text exports in pieces. Run from web/, with a big heap for the large case:
//   node --max-old-space-size=6000 --import tsx src/export/parts.check.ts

import assert from "node:assert/strict";
import { fixtureDrawing } from "../convert/fixture.ts";
import { exportDxf, exportDxfParts } from "@rodeo.build/dxf/write";
import { pageEps } from "@rodeo.build/eps/write";
import { layersPage } from "@rodeo.build/pdf/write";
import { exportCollada, exportColladaParts } from "@rodeo.build/collada";
import { exportIges } from "@rodeo.build/step/igesWrite";
import { exportIfc, exportIfcParts, MODULE_2X3_TRIANGLES, moduleHasRoom, type IfcInput } from "@rodeo.build/ifc/write";
import { exportObj, exportObjParts } from "@rodeo.build/obj";
import { encodeParts, joinParts, partsBlob } from "@rodeo.build/codecs";
import { exportStep } from "@rodeo.build/step/write";
import { exportStlAscii, exportStlAsciiParts, stlMeshes } from "@rodeo.build/stl";
import { exportSvg, exportSvgParts } from "@rodeo.build/svg/write";
import { usdScene } from "@rodeo.build/usd";
import type { Model3D } from "@rodeo.build/vwx/scene3d";

type V3 = [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

const model = (name: string, triangles: number[]): Model3D => ({
  layers: [
    {
      id: "L",
      name: "Design Layer-1",
      elevation: 0,
      objects: [{ id: "o0", name, className: "None", pieces: [{ color: "#ff0000", opacity: 1, triangles: new Float32Array(triangles) }] }],
    },
  ],
});

let failures = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// the joining rule: pieces whose concatenation is the lines joined, however they fall
check("joinParts of no lines is no pieces, of one line is that line", () => {
  assert.deepEqual(joinParts([]), []);
  assert.deepEqual(joinParts(["a"], "\n").join(""), "a");
  assert.deepEqual(joinParts(["a", "b", ""], "\n").join(""), "a\nb\n");
});

check("joinParts joins as Array.join does, whatever the separator", () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `line ${i} ${"é".repeat(i % 7)}`);
  for (const sep of ["\n", "", " , "]) assert.equal(joinParts(lines, sep).join(""), lines.join(sep));
});

check("encodeParts gives the UTF-8 bytes of the joined text", () => {
  const parts = ["héllo ", "wörld", "", "€"];
  const want = new TextEncoder().encode(parts.join(""));
  assert.deepEqual(encodeParts(parts), want);
  assert.equal(encodeParts([]).length, 0);
});

check("partsBlob takes the pieces as its text", async () => {
  const blob = partsBlob(["ab", "cd"], "text/plain");
  assert.equal(blob.type, "text/plain");
  assert.equal(await blob.text(), "abcd");
});

// each writer's pieces, joined, are the text its string form gives, and the file's bytes are those pieces encoded
const drawing = fixtureDrawing();
const doc = drawing.session.doc;
const layerIds = doc.layers().map((l) => l.id);
const meshes = stlMeshes(doc, new Set(layerIds));

check("DXF: the pieces join to the text exportDxf gives, in every version", () => {
  assert.equal(exportDxfParts(doc).join(""), exportDxf(doc));
  for (const version of ["2000", "2018"] as const) assert.equal(exportDxfParts(doc, { version }).join(""), exportDxf(doc, { version }));
  assert.equal(exportDxfParts(doc, { layersFrom: "classes", layerIds }).join(""), exportDxf(doc, { layersFrom: "classes", layerIds }));
});

check("SVG: the pieces join to the text exportSvg gives", () => {
  assert.equal(exportSvgParts(doc, layerIds).join(""), exportSvg(doc, layerIds));
});

check("EPS: the pieces join to the text pageEps gives", () => {
  const page = layersPage(doc, layerIds, 1);
  assert.ok(page, "the fixture has a page");
  const eps = pageEps(page, "fixture");
  assert.equal(eps.parts.join(""), eps.text);
  assert.ok(eps.text.endsWith("%%EOF\n"));
});

check("OBJ: the pieces join to the text exportObj gives (mesh names are random per run, so they're compared without them)", () => {
  const set = new Set(layerIds);
  const strip = (s: string): string => s.replace(/^o mesh_\w+$/gm, "o mesh");
  assert.equal(strip(exportObjParts(doc, set).join("")), strip(exportObj(doc, set)));
});

check("STL ascii: the pieces join to the text exportStlAscii gives", () => {
  assert.equal(exportStlAsciiParts(meshes, "fixture").join(""), exportStlAscii(meshes, "fixture"));
});

check("USD: the scene's pieces join to its text", () => {
  const scene = usdScene(doc, doc.model3d(), { organization: "layer", combine: false, records: true, textures: true }, "fixture");
  assert.equal(scene.parts.join(""), scene.text);
});

const when = new Date("2026-11-03T12:00:00Z");
check("STEP: the pieces join to the text exportStep gives", () => {
  const r = exportStep(model("Cube", box(0, 0, 0, 1000, 1000, 1000)), false, "Test", when);
  assert.equal(r.parts.join(""), r.text);
  assert.ok(r.text.endsWith("END-ISO-10303-21;\n"));
});

check("IGES: the pieces join to the text exportIges gives", () => {
  const r = exportIges(model("Cube", box(0, 0, 0, 1000, 1000, 1000)), false, "Test", when);
  assert.equal(r.parts.join(""), r.text);
  assert.ok(r.text.endsWith("\n"));
});

check("Collada: the pieces join to the text exportCollada gives", () => {
  const m = model("Cube", box(0, 0, 0, 1000, 1000, 1000));
  assert.equal(exportColladaParts(m, when).join(""), exportCollada(m, when));
});

check("IFC: the pieces join to the text exportIfc gives (the GUIDs are random per run, so they're compared without them)", () => {
  const set = new Set(layerIds);
  const strip = (s: string): string => s.replace(/'[0-9A-Za-z_$]{22}'/g, "'GUID'");
  assert.equal(strip(exportIfcParts(doc, set, "fixture.vwx", when).join("")), strip(exportIfc(doc, set, "fixture.vwx", when)));
});

check("IFC: pieces handed to a sink as they fill are the same text, and none are kept", () => {
  const strip = (s: string): string => s.replace(/'[0-9A-Za-z_$]{22}'/g, "'GUID'");
  for (const version of ["2x3", "4", "4x3"] as const) {
    const got: string[] = [];
    assert.deepEqual(exportIfcParts(doc, new Set(layerIds), "fixture.vwx", when, version, (piece) => got.push(piece)), []);
    assert.equal(strip(got.join("")), strip(exportIfcParts(doc, new Set(layerIds), "fixture.vwx", when, version).join("")));
    assert.ok(got.join("").endsWith("ENDSEC;\nEND-ISO-10303-21;\n"));
  }
});

check("IFC 2x3: a drawing past the module's room goes to the writer that gives its text away; the other versions stay", () => {
  const triangles = new Float32Array((MODULE_2X3_TRIANGLES + 1) * 9);
  const input = (version: string): IfcInput => ({ version, meshes: [{ triangles }] }) as unknown as IfcInput;
  assert.equal(moduleHasRoom(input("2x3")), false);
  assert.equal(moduleHasRoom(input("4")), true);
  assert.equal(moduleHasRoom({ ...input("2x3"), meshes: [{ triangles: triangles.subarray(9) }] } as unknown as IfcInput), true);
});

// a file bigger than V8's string limit: 600 MB of text in 1000-character lines, which no one string can hold
check("a 600 MB text goes through the pieces to its bytes", () => {
  const lines = 600_000;
  const width = 1000;
  const line = "x".repeat(width);
  const all = new Array<string>(lines).fill(line);
  const parts = joinParts(all, "\n");
  const expected = lines * width + (lines - 1);
  assert.ok(parts.length > 1, "the text is in more than one piece");
  for (const p of parts) assert.ok(p.length <= 64 * 1024 * 1024, "each piece is well under V8's string limit");
  assert.equal(parts.reduce((n, p) => n + p.length, 0), expected, "the pieces hold the whole text");
  const bytes = encodeParts(parts);
  assert.equal(bytes.length, expected);
  assert.equal(bytes[width], 10, "a newline after the first line");
  assert.equal(bytes[bytes.length - 1], 120, "the last line is all x");
});

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
