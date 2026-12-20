// Checks the slots' warming (wasm.ts, "First calls"): each package's warm-up calls (warmWith) run in its module as a
// worker runs them, with no error, trap or hand-over; warm(op) says what has run on the module in use (markWarm,
// warmHere, a real call; not another module's; kept across use(null) and back); and the gates that take warm(op) (dxf's
// parseDxf, kml's kmlDocument, shapefile's shapefileSet, glTF's moduleWritesGlb, PLY's moduleWritesPly, GeoJSON's
// readGeoJson, STEP's exportStep, IGES's exportIges, IFC's moduleWritesIfc, the worksheet's parseDelimited,
// delimitedText, readWorksheetFile, formattedRows, difText and sylkText, sh3d's readSh3d and sh3dCuts, fbx's fbxRecords) send a small input to the module once warm (one above each warm
// floor) and to the TypeScript before, with the same answer. vwx's warm-up (warm.ts: its made-up drawing held and read)
// answers on a worker's instance, and marionette.ts's gates (moduleReadsNodes, moduleReadsWires) send a drawing of 12
// nodes and 4,000 rectangles to the TypeScript while the module is cold, to it once warm with the drawing's tree built,
// to the TypeScript again once an edit drops the tree, and to the module again once the tree is built again (the idle
// rebuild warmDrawingReads makes after edits), with the same answers; the module keeps its copy in step through edits
// and undo, its tree let go and built again each time. The readers only fetched and compiled ahead (PREPARED: DWG, PDF,
// Archicad, Revit, SVG, the mesh formats) have each module built, compiled once (a module handed over, as a worker is, taken
// as it is), and started by withWasm; a dragged file's type and each extension a picker brings name their format. Run from web/:
//   node --import tsx src/app/formatWarm.check.ts

import { readFileSync } from "node:fs";
import { parseDxf } from "@rodeo.build/dxf";
import { parseDxf as parseDxfTs } from "@rodeo.build/dxf/read";
import { binaryDxf, WARM_DXF, WARM_DXF_R12 } from "../../packages/dxf/src/warm.ts";
import { wasm as dxfWasm } from "@rodeo.build/dxf/wasm";
import { moduleWritesGlb, wasm as gltfWasm } from "@rodeo.build/gltf";
import { exportPly, MODULE_ASCII_WARM_MIN_NUMBERS, MODULE_BINARY_WARM_MIN_NUMBERS, moduleWritesPly, wasm as plyWasm } from "@rodeo.build/ply";
import { kmlDocument, wasm as kmlWasm, type KmlOptions } from "@rodeo.build/kml";
import { shapefileSet, shapefileSetTs, wasm as shpWasm, type DbfColumn, type ShapeGeometry } from "@rodeo.build/shapefile";
import { geojsonRouted, MODULE_WARM_MIN_CHARS as GEOJSON_WARM_MIN_CHARS, readGeoJson, wasm as geojsonWasm } from "@rodeo.build/geojson";
import { readGeoJson as readGeoJsonTs } from "../../packages/geojson/src/read.ts";
import { wasm as cityjsonWasm } from "@rodeo.build/cityjson";
import { exportIges, exportStep, wasm as stepWasm } from "@rodeo.build/step";
import { exportStepTs } from "../../packages/step/src/write.ts";
import { exportIgesTs } from "../../packages/step/src/igesWrite.ts";
import { wasm as ifcWasm } from "@rodeo.build/ifc";
import {
  MODULE_MESH_FLOATS as IFC_COLD_FLOATS,
  MODULE_OBJECTS as IFC_COLD_OBJECTS,
  MODULE_WARM_FLOATS as IFC_WARM_FLOATS,
  MODULE_WARM_OBJECTS as IFC_WARM_OBJECTS,
  moduleWritesIfc,
} from "@rodeo.build/ifc/write";
import { zipFiles } from "@rodeo.build/codecs";
import { readSh3d, sh3dCuts, SH3D_MODULE_MIN_BYTES, SH3D_MODULE_WARM_MIN_BYTES, wasm as sh3dWasm } from "@rodeo.build/sh3d";
import { readSh3d as readSh3dTs, sh3dCuts as sh3dCutsTs } from "../../packages/sh3d/src/read.ts";
import { fbxRecords, wasm as fbxWasm } from "@rodeo.build/fbx";
import { fbxRecords as fbxRecordsTs } from "../../packages/fbx/src/read.ts";
import { ASCII_WARM_WORK_BYTES, ASCII_WORK_BYTES } from "../../packages/fbx/src/recordsRoute.ts";
import { delimitedText, difText, formattedRows, parseDelimited, readWorksheetFile, sylkText, wasm as worksheetWasm } from "@rodeo.build/worksheet";
import { delimitedText as delimitedTextTs, difText as difTextTs, sylkText as sylkTextTs } from "../../packages/worksheet/src/delimited.ts";
import { parseDelimited as parseDelimitedTs, readWorksheetFile as readWorksheetFileTs } from "../../packages/worksheet/src/read.ts";
import { formattedRows as formattedRowsTs } from "../../packages/worksheet/src/xlsx.ts";
import { wasm as vwxWasm } from "@rodeo.build/vwx/warm";
import { Model } from "../../packages/vwx/src/model.ts";
import { blankTemplate } from "../../packages/vwx/src/blank.ts";
import { crc32 } from "../../packages/vwx/src/bytes.ts";
import { Session } from "../../packages/vwx/src/edit.ts";
import { marionetteNetworks, marionetteNodes, marionetteWires, networksHere, nodesHere, wiresHere } from "../../packages/vwx/src/marionette.ts";
import { withMadeUpNodes } from "../../packages/vwx/src/vwxMarionette.fixtures.ts";
import { differ, wasmImports, type WasmSlot } from "@rodeo.build/format";
import { formatOfFile, formatWarmed, modulesOfFormat, PREPARED, startFormats, warmFormat, warmFormatOf, warmFormatsOfTypes } from "./formatWarm.ts";
import { prepareModule, preparedModules, usePrepared, withWasm } from "./formatWasm.ts";
import { FORMAT_WASM } from "./formatWasmUrls.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const compiled = (name: string): Promise<WebAssembly.Module> => WebAssembly.compile(readFileSync(new URL(`../../packages/${name}/${name}.wasm`, import.meta.url)));

/** Runs encoded calls on a new instance of `module`, as the editor's warming worker does: each call's status (0 is an answer). */
async function asWorker(module: WebAssembly.Module, calls: [number, Uint8Array][]): Promise<number[]> {
  const { exports } = await WebAssembly.instantiate(module, wasmImports());
  const x = exports as unknown as { memory: WebAssembly.Memory; rodeo_alloc(n: number): number; rodeo_call(op: number, p: number, n: number): number; rodeo_out_ptr(): number; rodeo_out_len(): number };
  return calls.map(([op, bytes]) => {
    const p = x.rodeo_alloc(bytes.length) >>> 0;
    new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
    return x.rodeo_call(op, p, bytes.length);
  });
}

/** Counts the module's calls of `op` while `f` runs. */
function callsOf<T>(slot: WasmSlot, op: number, f: () => T): [T, number] {
  const call = slot.call;
  let n = 0;
  slot.call = (o, input, options) => {
    if (o === op) n++;
    return call(o, input, options);
  };
  try {
    return [f(), n];
  } finally {
    slot.call = call;
  }
}

const slots: [string, WasmSlot, number[]][] = [
  ["dxf", dxfWasm, [7, 151]],
  ["kml", kmlWasm, [4, 0]],
  ["shapefile", shpWasm, [5, 0]],
  ["gltf", gltfWasm, [6, 0]],
  ["ply", plyWasm, [2, 0]],
  ["geojson", geojsonWasm, [2]],
  ["cityjson", cityjsonWasm, [3]],
  ["step", stepWasm, [50, 51]],
  ["ifc", ifcWasm, [100]],
  ["worksheet", worksheetWasm, [20, 21, 22, 23]],
];
const modules = new Map<string, WebAssembly.Module>();
for (const [name, slot, ops] of slots) {
  const module = await compiled(name);
  modules.set(name, module);
  check(slot.warmCalls().length === 0 || slot.module() === null, `${name}: no module in use, nothing to warm`);
  await slot.use(module);
  const calls = slot.warmCalls();
  check(calls.length > 0 && ops.every((op) => calls.some(([o]) => o === op)), `${name}: warm-up calls for operations ${ops.join(", ")} (${calls.length} calls, ${calls.reduce((n, [, b]) => n + b.length, 0)} bytes)`);
  const statuses = await asWorker(module, calls);
  check(statuses.every((s) => s === 0), `${name}: each warm-up call answers on a worker's instance (statuses ${statuses.join(", ")})`);
  check(ops.every((op) => !slot.warm(op)), `${name}: not warm before`);
  slot.markWarm(await compiled(name));
  check(ops.every((op) => !slot.warm(op)), `${name}: markWarm of another compiled module warms nothing`);
  slot.markWarm(module);
  check(ops.every((op) => slot.warm(op)), `${name}: warm after markWarm`);
  await slot.use(null);
  check(!slot.warm(ops[0]!) && slot.module() === null, `${name}: not warm with no module in use`);
  await slot.use(module);
  check(slot.warm(ops[0]!), `${name}: warm again with the same compiled module (its code is kept)`);
  await slot.use(await compiled(name));
  check(!slot.warm(ops[0]!), `${name}: not warm on a module compiled anew`);
  slot.warmHere();
  check(ops.every((op) => slot.warm(op)), `${name}: warm after warmHere`);
  check(slot.inUse(), `${name}: still in use after warmHere (no trap)`);
}

// the gates: a small input to the TypeScript while cold, to the module once warm, the same answer
{
  // 200 lines, about 12 KB of ENTITIES: above the warm gate (WASM_WARM_MIN_ENTITY_BYTES), below the cold one
  const lines = Array.from({ length: 200 }, (_, i) => ["0", "LINE", "8", "0", "10", String(i), "20", "2", "30", "0", "11", "3", "21", "4", "31", "0"]).flat();
  const text = ["0", "SECTION", "2", "ENTITIES", ...lines, "0", "ENDSEC", "0", "EOF", ""].join("\n");
  await dxfWasm.use(modules.get("dxf")!);
  const [cold, n0] = callsOf(dxfWasm, 7, () => parseDxf(text));
  check(n0 === 0, "dxf: a 200-line file is read in the TypeScript while the module is cold");
  dxfWasm.markWarm(modules.get("dxf")!);
  const [warm, n1] = callsOf(dxfWasm, 7, () => parseDxf(text));
  check(n1 === 1, "dxf: and in the module once warm");
  check(differ(warm, parseDxfTs(text)) === "" && differ(cold, warm) === "", "dxf: the same drawing either way");
  // the binary form: the warm-up now reads a binary of its own drawing (operation 150), so a warmed binary file is read in the module
  // (with a header that names the version: a binary without one is read as R12, with one-byte codes)
  const binary = binaryDxf(["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1015", "0", "ENDSEC"].join("\n") + "\n" + text);
  const [binWarm, b1] = callsOf(dxfWasm, 150, () => parseDxf(binary));
  check(b1 === 1, "dxf: a binary file is read in the module once warm (operation 150)");
  check(differ(binWarm, parseDxfTs(text)) === "", "dxf: the binary file gives the same drawing as the text");
  // the warm-up's own drawings (warm.ts: the AC1015 one, its R12 one, and the AC1015 one as binary) are read in the module
  // and give read.ts's drawing, so the warm-up runs what it says it runs (2026-12-17)
  for (const [name, drawing] of [["the warm-up drawing", WARM_DXF], ["the warm-up R12 drawing", WARM_DXF_R12]] as const) {
    const [got, n] = callsOf(dxfWasm, 7, () => parseDxf(drawing));
    check(n === 1 && differ(got, parseDxfTs(drawing)) === "", `dxf: ${name} is read in the module and gives read.ts's drawing`);
  }
  const warmBinary = binaryDxf(WARM_DXF);
  const [wbGot, wbN] = callsOf(dxfWasm, 150, () => parseDxf(warmBinary));
  check(wbN === 1 && differ(wbGot, parseDxfTs(WARM_DXF)) === "", "dxf: the warm-up's binary drawing is read in the module and gives read.ts's drawing");
}
{
  const meshes = [{ objectId: "o", layerId: "l", classIndex: 1, triangles: Float32Array.from([0, 0, 0, 1000, 0, 0, 0, 1000, 500]), edges: new Float32Array(), color: "#80c0ff", opacity: 1, texture: -1 }] as never[];
  const o: KmlOptions = { name: "One", layerName: (id) => id, objectName: (id) => id, place: (p) => ({ lat: 51 + p.y * 1e-8, lon: p.x * 1e-8 }), zOffset: 0 };
  const module = await compiled("kml");
  await kmlWasm.use(module);
  const [cold, n0] = callsOf(kmlWasm, 4, () => kmlDocument(meshes, o));
  check(n0 === 0, "kml: one triangle is written in the TypeScript while the module is cold");
  kmlWasm.markWarm(module);
  const [warm, n1] = callsOf(kmlWasm, 4, () => kmlDocument(meshes, o));
  check(n1 === 1 && cold === warm, "kml: and in the module once warm, the same text");
}
{
  const f: ShapeGeometry[] = [{ kind: "point", points: [{ x: 1, y: 2 }] }];
  const columns: DbfColumn[] = [{ name: "id", kind: "integer" }];
  const module = await compiled("shapefile");
  await shpWasm.use(module);
  const [cold, n0] = callsOf(shpWasm, 5, () => shapefileSet("point", f, columns, [[1]]));
  check(n0 === 0, "shapefile: one point is written in the TypeScript while the module is cold");
  shpWasm.markWarm(module);
  const [warm, n1] = callsOf(shpWasm, 5, () => shapefileSet("point", f, columns, [[1]]));
  check(n1 === 1 && differ(cold, warm) === "" && differ(warm, shapefileSetTs("point", f, columns, [[1]])) === "", "shapefile: and in the module once warm, the same files");
}

{
  // one mesh of 9 numbers: under the 400,000-number and 1,000-mesh floors (the bytes: gltfWriteWasm.check.ts)
  const module = await compiled("gltf");
  await gltfWasm.use(module);
  check(!moduleWritesGlb(9, 1) && !gltfWasm.hot(6), "gltf: one mesh of 9 numbers is left to the TypeScript while the module is cold");
  gltfWasm.markWarm(module);
  check(moduleWritesGlb(9, 1) && !moduleWritesGlb(0, 0) && !gltfWasm.hot(6), "gltf: and goes to the module once warm (a scene of no meshes still does not)");
  await gltfWasm.use(module);
  check(gltfWasm.warm(6) && !gltfWasm.hot(6), "gltf: a fresh instance of the same module is still warm, not hot");
  gltfWasm.markWarm(module, true);
  check(gltfWasm.hot(6) && moduleWritesGlb(9, 1, false), "gltf: hot after markWarm(module, true), which routes every scene with a mesh");
  await gltfWasm.use(null);
  await gltfWasm.use(module);
  check(gltfWasm.hot(6), "gltf: still hot after use(null) and back");
  gltfWasm.markWarm(await compiled("gltf"), true);
  check(gltfWasm.warm(6) && gltfWasm.hot(6), "gltf: markWarm of another compiled module leaves the one in use as it was");
}
{
  // pieces of 32 triangles, just over the warm floor
  const tris = Math.ceil(MODULE_ASCII_WARM_MIN_NUMBERS / 9 / 32) * 32;
  const pieces = Array.from({ length: tris / 32 }, (_, k) => ({ triangles: Float32Array.from({ length: 288 }, (_, i) => ((i * 7 + k * 13) % 997) / 3), color: k % 2 ? "#ff0000" : "#00ff7f" }));
  const model = { layers: [{ name: "L", objects: [{ name: "O", pieces }] }] } as never;
  const module = await compiled("ply");
  await plyWasm.use(module);
  const [cold, n0] = callsOf(plyWasm, 2, () => exportPly(model, "ascii"));
  const [coldBinary, b0] = callsOf(plyWasm, 2, () => exportPly(model, "binary"));
  check(n0 === 0 && b0 === 0, `ply: ${tris * 9} numbers, text and binary, are written in the TypeScript while the module is cold`);
  plyWasm.markWarm(module);
  const [warm, n1] = callsOf(plyWasm, 2, () => exportPly(model, "ascii"));
  const [warmBinary, b1] = callsOf(plyWasm, 2, () => exportPly(model, "binary"));
  check(n1 === 1 && b1 === 1 && differ(cold, warm) === "" && differ(coldBinary, warmBinary) === "" && !plyWasm.hot(2), "ply: and in the module once warm, the same bytes");
  await plyWasm.use(module);
  plyWasm.markWarm(module, true);
  check(plyWasm.hot(2) && moduleWritesPly(MODULE_BINARY_WARM_MIN_NUMBERS, 1, false, false), "ply: hot after markWarm(module, true), which routes from the warm floors");
}

{
  // 20 points, about 2.5 KB: above the warm gate (MODULE_WARM_MIN_CHARS), far below the cold one
  const text = JSON.stringify({ type: "FeatureCollection", features: Array.from({ length: 20 }, (_, i) => ({ type: "Feature", properties: { i, name: `p${i}` }, geometry: { type: "Point", coordinates: [i, -i] } })) });
  const module = await compiled("geojson");
  await geojsonWasm.use(module);
  const [cold, n0] = callsOf(geojsonWasm, 2, () => readGeoJson(text, "g"));
  check(n0 === 0 && !geojsonRouted(text), "geojson: a file of 20 points is read in read.ts while the module is cold");
  geojsonWasm.markWarm(module);
  const [warm, n1] = callsOf(geojsonWasm, 2, () => readGeoJson(text, "g"));
  check(text.length >= GEOJSON_WARM_MIN_CHARS && n1 === 1 && differ(cold, warm) === "" && differ(warm, readGeoJsonTs(text, "g")) === "", "geojson: and in the module once warm, the same sets");
}

{
  // one triangle: at the warm floor (MODULE_STEP_WARM_FLOATS, MODULE_IGES_WARM_FLOATS), far below the cold ones
  const model = { layers: [{ id: "L", name: "L", elevation: 0, objects: [{ id: "o", name: "O", className: "None", pieces: [{ color: "#ff0000", opacity: 1, triangles: Float32Array.from([0, 0, 0, 1000, 0, 0, 0, 1000, 500]) }] }] }] } as never;
  const when = new Date(0);
  const text = (e: { parts: string[] }): string => e.parts.join("");
  const module = await compiled("step");
  await stepWasm.use(module);
  const [coldStep, n0] = callsOf(stepWasm, 50, () => text(exportStep(model, false, "w", when)));
  const [coldIges, m0] = callsOf(stepWasm, 51, () => text(exportIges(model, false, "w", when)));
  check(n0 === 0 && m0 === 0, "step: one triangle is written as STEP and IGES in the TypeScript while the module is cold");
  stepWasm.markWarm(module);
  const [warmStep, n1] = callsOf(stepWasm, 50, () => text(exportStep(model, false, "w", when)));
  const [warmIges, m1] = callsOf(stepWasm, 51, () => text(exportIges(model, false, "w", when)));
  check(n1 === 1 && m1 === 1 && coldStep === warmStep && warmStep === text(exportStepTs(model, false, "w", when)) && coldIges === warmIges && warmIges === text(exportIgesTs(model, false, "w", when)), "step: and in the module once warm, the same files");
  const empty = { layers: [{ id: "L", name: "L", elevation: 0, objects: [] }] } as never;
  const [, n2] = callsOf(stepWasm, 50, () => exportStep(empty, false, "w", when));
  check(n2 === 0, "step: an empty model stays in the TypeScript, warm or not");
}

{
  // IFC's gate: a drawing at the warm floors (MODULE_WARM_FLOATS mesh numbers, or MODULE_WARM_OBJECTS objects) goes to
  // the module once warm, not cold; a drawing of many objects goes to it either way, meshes or not (exportIfcParts reads
  // moduleWritesIfc, and sends the module only what it reads)
  const module = await compiled("ifc");
  await ifcWasm.use(module);
  check(!moduleWritesIfc(IFC_WARM_FLOATS, 1) && moduleWritesIfc(IFC_COLD_FLOATS, 1), "ifc: a small drawing stays in the TypeScript while the module is cold, a big one goes to it");
  check(!moduleWritesIfc(0, IFC_WARM_OBJECTS) && moduleWritesIfc(0, IFC_COLD_OBJECTS), "ifc: cold, a drawing of many objects and no meshes goes to the module, a few stay in the TypeScript");
  ifcWasm.markWarm(module);
  check(moduleWritesIfc(IFC_WARM_FLOATS, 1) && !moduleWritesIfc(IFC_WARM_FLOATS - 1, 1), "ifc: once warm, the module from its warm floor");
  check(moduleWritesIfc(0, IFC_WARM_OBJECTS) && !moduleWritesIfc(0, IFC_WARM_OBJECTS - 1), "ifc: once warm, a drawing of no meshes from its warm floor of objects");
  check(moduleWritesIfc(IFC_WARM_FLOATS, 100_000), "ifc: warm, many objects for the numbers go to the module too");
  await ifcWasm.use(null);
}

{
  // 200 rows of four cells: far below the cold gates (10,000 rows to parse and write, 800 to read a file, 7,500 to
  // format, 8,000 to write DIF and SYLK), so the module is not used while cold
  const rows = Array.from({ length: 200 }, (_, i) => [String(i), `item ${i}`, i % 3 ? "1.5" : "", `"q";${i}`]);
  const text = delimitedTextTs(rows, "comma");
  const bytes = new TextEncoder().encode(text);
  const grid = { name: "g", colWidths: [], rowHeights: [], cells: rows.flatMap((row, i) => row.map((t, j) => ({ row: i, col: j, rowSpan: 1, colSpan: 1, text: t, align: "center", bold: j === 0 }))) } as never;
  const module = await compiled("worksheet");
  await worksheetWasm.use(module);
  const cases: [string, number, () => unknown, unknown][] = [
    ["parseDelimited", 20, () => parseDelimited(text, ","), parseDelimitedTs(text, ",")],
    ["delimitedText", 21, () => delimitedText(rows, "comma"), text],
    ["readWorksheetFile", 22, () => readWorksheetFile("t.csv", bytes), readWorksheetFileTs("t.csv", bytes)],
    ["formattedRows", 23, () => formattedRows(rows, grid), formattedRowsTs(rows, grid)],
    ["difText", 18, () => difText(rows, "t"), difTextTs(rows, "t")],
    ["sylkText", 19, () => sylkText(rows), sylkTextTs(rows)],
  ];
  for (const [name, op, f, ts] of cases) {
    const [cold, n0] = callsOf(worksheetWasm, op, f);
    check(n0 === 0 && differ(cold, ts) === "", `worksheet: ${name} of 200 rows in the TypeScript while the module is cold`);
  }
  worksheetWasm.markWarm(module);
  // once warm, each op's floor is the one index.ts gives a warm module (delimitedText 24,000 cells, difText and sylkText
  // 300 rows, the others below 200 rows): so the same comparison on 6,000 rows of four cells, which clears every floor
  const big = Array.from({ length: 6000 }, (_, i) => [String(i), `item ${i}`, i % 3 ? "1.5" : "", `"q";${i}`]);
  const bigText = delimitedTextTs(big, "comma");
  const bigBytes = new TextEncoder().encode(bigText);
  const bigGrid = { name: "g", colWidths: [], rowHeights: [], cells: big.flatMap((row, i) => row.map((t, j) => ({ row: i, col: j, rowSpan: 1, colSpan: 1, text: t, align: "center", bold: j === 0 }))) } as never;
  const warmCases: [string, number, () => unknown, unknown][] = [
    ["parseDelimited", 20, () => parseDelimited(bigText, ","), parseDelimitedTs(bigText, ",")],
    ["delimitedText", 21, () => delimitedText(big, "comma"), bigText],
    ["readWorksheetFile", 22, () => readWorksheetFile("t.csv", bigBytes), readWorksheetFileTs("t.csv", bigBytes)],
    ["formattedRows", 23, () => formattedRows(big, bigGrid), formattedRowsTs(big, bigGrid)],
    ["difText", 18, () => difText(big, "t"), difTextTs(big, "t")],
    ["sylkText", 19, () => sylkText(big), sylkTextTs(big)],
  ];
  for (const [name, op, f, ts] of warmCases) {
    const [warm, n1] = callsOf(worksheetWasm, op, f);
    check(n1 === 1 && differ(warm, ts) === "", `worksheet: ${name} in the module once warm, the same answer`);
  }
}

{
  // sh3d: a home of two walls (well under SH3D_MODULE_MIN_BYTES) read and its cuts reported in the TypeScript while the
  // module is cold, in the module once warm (warm floor SH3D_MODULE_WARM_MIN_BYTES), with the same answers
  let body = "";
  for (let i = 0; i < 2; i++) body += `<wall xStart='${i * 700}' yStart='0' xEnd='${i * 700 + 600}' yEnd='0' thickness='15' height='250'/>\n<doorOrWindow name='D' x='${i * 700 + 200}' y='0' width='80' depth='15' height='210'/>\n`;
  const home = zipFiles([["Home.xml", new TextEncoder().encode(`<?xml version='1.0'?>\n<home version='5300' name='t' wallHeight='250.0'>\n${body}</home>\n`)]]);
  check(home.length < SH3D_MODULE_MIN_BYTES && home.length >= SH3D_MODULE_WARM_MIN_BYTES, `sh3d: the made-up home (${home.length} bytes) is below the cold gate and past the warm floor`);
  const module = await compiled("sh3d");
  await sh3dWasm.use(module);
  const cases: [string, number, () => unknown, unknown][] = [
    ["readSh3d", 0, () => readSh3d(home, "t.sh3d"), readSh3dTs(home, "t.sh3d")],
    ["sh3dCuts", 1, () => sh3dCuts(home, "t.sh3d"), sh3dCutsTs(home, "t.sh3d")],
  ];
  for (const [name, op, f, ts] of cases) {
    const [cold, n0] = callsOf(sh3dWasm, op, f);
    check(n0 === 0 && differ(cold, ts) === "", `sh3d: ${name} of a small home in the TypeScript while the module is cold`);
  }
  sh3dWasm.markWarm(module);
  for (const [name, op, f, ts] of cases) {
    const [warm, n1] = callsOf(sh3dWasm, op, f);
    check(n1 === 1 && differ(warm, ts) === "", `sh3d: ${name} in the module once warm, the same answer`);
  }
  await sh3dWasm.use(null);
}

{
  // fbx: an ASCII file of one mesh's numbers (between ASCII_WARM_WORK_BYTES and ASCII_WORK_BYTES) read by fbxRecords in
  // the TypeScript while the module is cold, in the module once warm, with the same records
  const xs = Array.from({ length: 1200 }, (_, i) => ((i * 37) % 1000) / 8).join(",");
  const file = new TextEncoder().encode(`; FBX 7.4.0 project file\nObjects:  {\n\tGeometry: 1, "Geometry::G", "Mesh" {\n\t\tVertices: *1200 {\n\t\t\ta: ${xs}\n\t\t}\n\t}\n}\n`);
  check(file.length < ASCII_WORK_BYTES && file.length >= ASCII_WARM_WORK_BYTES, `fbx: the made-up file (${file.length} bytes) is below the cold gate and past the warm floor`);
  const module = await compiled("fbx");
  await fbxWasm.use(module);
  const ts = fbxRecordsTs(file);
  const [cold, n0] = callsOf(fbxWasm, 2, () => fbxRecords(file));
  check(n0 === 0 && differ(cold, ts) === "", "fbx: fbxRecords of a small file in the TypeScript while the module is cold");
  fbxWasm.markWarm(module);
  const [warm, n1] = callsOf(fbxWasm, 2, () => fbxRecords(file));
  check(n1 === 1 && differ(warm, ts) === "", "fbx: fbxRecords in the module once warm, the same records");
  await fbxWasm.use(null);
}

// vwx: the warm-up's calls on a worker's instance, then the Marionette gates on the held drawing
{
  const module = await compiled("vwx");
  check(vwxWasm.warmCalls().length === 0 || vwxWasm.module() === null, "vwx: no module in use, nothing to warm");
  await vwxWasm.use(module);
  const calls = vwxWasm.warmCalls();
  const ops = [1106, 1160, 1161, 1162, 1163, 1090, 1092, 1100, 1101, 1110];
  check(ops.every((op) => calls.some(([o]) => o === op)), `vwx: warm-up calls for operations ${ops.join(", ")} (${calls.length} calls, ${calls.reduce((n, [, b]) => n + b.length, 0)} bytes)`);
  const statuses = await asWorker(module, calls);
  check(statuses.every((st) => st === 0), `vwx: each warm-up call answers on a worker's instance (statuses ${statuses.join(", ")})`);
  const bytes = withMadeUpNodes(new Model(blankTemplate("mm"), "t.vwx"), 12, 4000).toBytes();
  /**
   * The Marionette reads of a fresh copy of the drawing (its mirror open, its tree built), `edits` rectangles added first
   * with no read between (the module patches its tree through four, held_doc.rs's shift_doc, and lets it go at the
   * fifth), and with `rebuild` the tree built again after them: the answers, the module's calls.
   */
  const reads = (edits: number, rebuild = false): [unknown, unknown, number] => {
    const m = new Model(bytes, "t.vwx");
    m.heldMirror()?.build();
    const s = new Session(m);
    for (let e = 0; e < edits; e++) s.addObject(m.layers().find((l) => l.kind === "design")!.id, { kind: "rect", x0: e, y0: 0, x1: e + 1, y1: 1 });
    if (rebuild) m.heldMirrorIfOpen()?.build();
    const call = vwxWasm.call;
    let n = 0;
    vwxWasm.call = (o, input, options) => {
      if (o >= 1160 && o <= 1163) n++;
      return call(o, input, options);
    };
    try {
      const nodes = marionetteNodes(m);
      const got = { nodes, wires: marionetteWires(m, nodes), networks: marionetteNetworks(m, nodes) };
      const ts = nodesHere(m);
      return [JSON.parse(JSON.stringify(got)), JSON.parse(JSON.stringify({ nodes: ts, wires: wiresHere(m, ts), networks: networksHere(m, ts) })), n];
    } finally {
      vwxWasm.call = call;
    }
  };
  const [cold, coldTs, n0] = reads(0);
  check(n0 === 0 && differ(cold, coldTs) === "", "vwx: 12 nodes in 4,000 records read in the TypeScript while the module is cold");
  vwxWasm.markWarm(module, true);
  const [warm, warmTs, n1] = reads(0);
  check(n1 === 3 && differ(warm, warmTs) === "" && differ(warm, cold) === "", `vwx: their nodes, wires and networks in the module once warm, the same answers (${n1} calls)`);
  const [kept, keptTs, nk] = reads(1);
  check(nk === 3 && differ(kept, keptTs) === "", `vwx: and still in the module after an edit, its tree patched through it, the same answers (${nk} calls)`);
  const [edited, editedTs, n2] = reads(5);
  check(n2 === 0 && differ(edited, editedTs) === "", "vwx: and in the TypeScript again after edits that let the module's tree go");
  const [rebuilt, rebuiltTs, n3] = reads(5, true);
  check(n3 === 3 && differ(rebuilt, rebuiltTs) === "", `vwx: and in the module again once the tree is built again (the idle rebuild), the same answers (${n3} calls)`);
  {
    // edits, an undo and a redo, the tree built between some of them and not others (held_doc.rs keeps the tree an edit
    // lets go of until the next build frees it): the module's copy stays the records, and each build reads them
    const m = new Model(bytes, "t.vwx");
    const s = new Session(m);
    const held = m.heldMirror()!;
    held.build();
    const layer = m.layers().find((l) => l.kind === "design")!.id;
    const node = nodesHere(m).at(-1)!.id;
    let same = true;
    let steps = 0;
    const agree = (): void => {
      const d = held.digest();
      same &&= !!d && d.length === 2 * m.datas.length && m.datas.every((r, k) => d[2 * k] === r.length && d[2 * k + 1] === crc32(r) >>> 0);
      const nodes = marionetteNodes(m);
      same &&= differ(JSON.parse(JSON.stringify({ nodes, wires: marionetteWires(m, nodes), networks: marionetteNetworks(m, nodes) })), JSON.parse(JSON.stringify({ nodes: nodesHere(m), wires: wiresHere(m, nodesHere(m)), networks: networksHere(m, nodesHere(m)) }))) === "";
      steps++;
    };
    for (let k = 0; k < 6; k++) {
      if (k % 3 === 0) s.moveObjects([node], 5, 0);
      else if (k % 3 === 1) s.addObject(layer, { kind: "rect", x0: k, y0: 0, x1: k + 1, y1: 1 });
      else s.undo();
      if (k % 2) held.build();
      agree();
    }
    s.redo();
    held.build();
    agree();
    check(same && m.heldMirrorIfOpen() === held, `vwx: the module's copy follows ${steps} edits, undos and redos with its tree built between some, the reads the TypeScript's`);
  }
}

// the readers whose modules are only fetched and compiled ahead (formatWarm.ts's PREPARED, formatWasm.ts's prepareModule)
{
  // a module handed over (as a worker is, usePrepared) is the one prepareModule gives, with nothing fetched
  const handed = await compiled("sh3d");
  usePrepared({ sh3d: handed, nonsense: {} as WebAssembly.Module });
  check((await prepareModule("sh3d")) === handed && preparedModules(["sh3d", "nonsense"]).sh3d === handed && !("nonsense" in preparedModules(["sh3d", "nonsense"])), "prepared: a module handed over is the one prepareModule gives, and something not a module is not taken");
  check((await prepareModule("no-such-package")) === null, "prepared: a package with no module prepares to null");
  // a dragged file's type warms its reader: an SVG
  check(!formatWarmed("svg"), "prepared: svg not warmed before a drag");
  warmFormatsOfTypes(["text/plain", "IMAGE/SVG+XML"]);
  check((await warmFormat("svg")) && formatWarmed("svg") && preparedModules(["svg"]).svg instanceof WebAssembly.Module, "prepared: a dragged image/svg+xml file fetches and compiles svg.wasm");
  check(!(await warmFormat("no-such-format")), "prepared: an unknown format warms nothing");
  // every PREPARED format: its modules are built, compile, and are the ones withWasm then starts with
  for (const [name, mods] of Object.entries(PREPARED)) {
    check(mods.length > 0 && mods.every((m) => m in FORMAT_WASM) && differ([...modulesOfFormat(name)], [...mods]) === "", `prepared: ${name}'s modules (${mods.join(", ")}) are each in formatWasmUrls.ts`);
    const t = performance.now();
    const ok = await warmFormat(name);
    const ms = performance.now() - t;
    const got = preparedModules(mods);
    check(ok && formatWarmed(name) && mods.every((m) => got[m] instanceof WebAssembly.Module), `prepared: ${name} fetched and compiled (${ms.toFixed(0)} ms)`);
    check(mods.every((m) => got[m] === preparedModules([m])[m]) && (await prepareModule(mods[0]!)) === got[mods[0]!], `prepared: ${name} compiled once (prepareModule gives the same module again)`);
  }
  // withWasm starts a reader with the module prepared, not one fetched again
  for (const [name, load] of [
    ["dwg", () => import("@rodeo.build/dwg")],
    ["pdf", () => import("@rodeo.build/pdf/wasm")],
    ["archicad", () => import("@rodeo.build/archicad")],
    ["svg", () => import("@rodeo.build/svg")],
  ] as [string, () => Promise<{ wasm: WasmSlot }>][]) {
    const m = await withWasm(load(), name);
    check(m.wasm.inUse() && m.wasm.module() === preparedModules([name])[name], `prepared: withWasm starts ${name} with the module prepared ahead`);
  }
  // each extension a picker or drop can bring is read by a format warmed one way or the other; the rest warm nothing
  const extensions = ["dwg", "pdf", "pln", "pla", "tpl", "rvt", "rfa", "svg", "svgz", "dwf", "dwfx", "plt", "hpgl", "sh3d", "obj", "fbx", "stl", "3ds", "dae", "3mf", "blend", "usdz", "3dm", "e57", "dxf", "kmz", "xlsx"];
  const unknown = extensions.filter((e) => modulesOfFormat(formatOfFile(`a.${e.toUpperCase()}`) ?? "").length === 0);
  check(unknown.length === 0, `prepared: ${extensions.length} extensions each map to a format with modules${unknown.length ? ` (not: ${unknown.join(", ")})` : ""}`);
  check(formatOfFile("a.pln") === "archicad" && formatOfFile("m.rfa") === "revit" && formatOfFile("b.3dm") === "rhino" && formatOfFile("x.city.json") === "cityjson", "prepared: .pln is Archicad, .rfa Revit, .3dm Rhino, .city.json CityJSON");
  check(formatOfFile("a.vwx") === undefined && formatOfFile("a.json") === undefined && formatOfFile("noextension") === undefined, "prepared: .vwx, a bare .json and a name with no extension warm nothing");
  // the early warm (a file's name known at pick or drop, app.ts openNamed and openDropped) and the start screen's warm-up
  // share one promise per format: asking again, by name or by a file of the same format, starts no second warm-up
  const first = warmFormat("dxf");
  warmFormatOf("drawing.DXF");
  warmFormatOf("second.dxf");
  check(warmFormat("dxf") === first && warmFormat("dxf") === first, "early warm: a format's warm-up is one promise however often a file of it is named");
  const dwgFirst = warmFormat("dwg");
  warmFormatOf("sample.dwg");
  check(warmFormat("dwg") === dwgFirst, "early warm: a dwg named at pick or drop shares the start screen's dwg warm-up");
  // the start screen warms vwx, dwg and dxf when the user has opened nothing yet (no localStorage here: no recent formats)
  check(startFormats().join(",") === "vwx,dwg,dxf", "start warm: with no recent formats, vwx, dwg and dxf");
}

console.log(failures ? `${failures} failures` : "all formatWarm checks pass");
if (failures) process.exit(1);
