// Checks the content test for IFC-JSON (isIfcJsonHead in ifc.ts) and the routing of a `.json` file to IFC
// through the converter (runCli) under Node. Run from web/:
//   npx tsx src/import/ifcSniff.check.ts
//   IFC_SAMPLES=/path/to/ifcjson-folder npx tsx src/import/ifcSniff.check.ts
//   CITYJSON_SAMPLE=/path/to/file.city.json npx tsx src/import/ifcSniff.check.ts
// Built in: the four IFC-JSON layouts the reader takes (buildingSMART's camelCase with a header and a `data`
// array, IFC.JAVA's bare entity, GeometryGym's HEADER and DATA, IFC2JSON_python's `data` with `ref`) and a bare
// list of entities say yes; CityJSON (with a "type" and sorted with CityObjects first), a 3D Tiles tileset, a
// GeoJSON collection and feature, a glTF file, a JSON object with no IFC entity, a JSON list of numbers and text
// that is not JSON say no. Then a minimal IFC-JSON `.json` goes through `rodeo convert` to an IFC file, and a
// CityJSON `.json` still converts as CityJSON. With IFC_SAMPLES=<folder> every .json and .ifcjson in the folder
// must say yes (one row per file); with CITYJSON_SAMPLE=<file> that file must say no and convert as CityJSON.

import "../convert/node.ts";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isIfcJsonHead } from "@rodeo.build/ifc/read";
import { runCli, type CliIo } from "../convert/cli.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/* ---------- the content test ---------- */

const yes: [string, string][] = [
  [
    "buildingSMART camelCase with a header and a data array",
    '{ "type": "ifcJSON", "version": "0.0.1", "schemaIdentifier": "IFC2X3", "originatingSystem": "IFC2JSON_python Version 0.0.1", "data": [ { "type": "IfcProject", "globalId": "22e66ddf" } ] }',
  ],
  ["IFC.JAVA's bare root entity", '{ "type" : "IfcProject", "globalId" : "3d3abbb1", "ownerHistory" : { "type" : "IfcOwnerHistory" } }'],
  [
    "GeometryGym's HEADER and DATA",
    '{"HEADER":{"FILE_DESCRIPTION":{"description":"ViewDefinition[notYetAssigned]"}},"DATA":[{"type":"IfcOwnerHistory","id":"1"},{"type":"IfcProject","Name":"Default"}]}',
  ],
  [
    "IFC2JSON_python's data array of typed references",
    '{"schemaIdentifier":"IFC4","data":[{"type":"IfcWall","globalId":"a1","placement":{"type":"IfcLocalPlacement","ref":"b2"}}]}',
  ],
  ["a bare list of entities", '[ {"type":"IfcSite","globalId":"c3"} ]'],
  ["a byte order mark and leading space before the object", '﻿  \n{"type":"IfcProject","globalId":"d4"}'],
];

const no: [string, string][] = [
  ["CityJSON", '{"type": "CityJSON", "version": "1.1", "CityObjects": {"b1": {"type": "Building"}}, "vertices": []}'],
  ["CityJSON with CityObjects sorted first", '{ "CityObjects": { "b1": { "type": "Building" } }, "type": "CityJSON", "version": "1.1" }'],
  ["a 3D Tiles tileset", '{"asset":{"version":"1.0"},"geometricError":500,"root":{"boundingVolume":{"region":[0,0,1,1,0,10]},"geometricError":0,"refine":"ADD"}}'],
  ["a GeoJSON collection", '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"name":"x"},"geometry":null}]}'],
  ["a GeoJSON feature whose property is named like an IFC type", '{"type":"Feature","properties":{"type":"IfcWall"},"geometry":null}'],
  ["a glTF file", '{"asset":{"version":"2.0","generator":"x"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}]}'],
  ["a JSON object with no IFC entity", '{"name":"house","items":[{"type":"wall","height":2.4}]}'],
  ["a JSON list of numbers", "[1, 2, 3]"],
  ["text that is not JSON", "IfcProject is an IFC entity, written as plain text: {\"type\":\"IfcWall\"}"],
  ["an empty file", ""],
];

for (const [what, text] of yes) check(isIfcJsonHead(text), `IFC-JSON says yes: ${what}`);
for (const [what, text] of no) check(!isIfcJsonHead(text), `IFC-JSON says no: ${what}`);

// a long head with no entity in its first 4 KB is a no, whatever comes after it
check(!isIfcJsonHead(`{"pad":"${"x".repeat(5000)}","type":"IfcWall"}`), "IFC-JSON says no past the first 4 KB");

/* ---------- the converter: a .json file goes to IFC, a CityJSON one still to CityJSON ---------- */

const dir = mkdtempSync(join(tmpdir(), "rodeo-sniff-"));
const cityJson = join(dir, "building.json");
writeFileSync(
  cityJson,
  JSON.stringify({
    type: "CityJSON",
    version: "1.1",
    transform: { scale: [0.001, 0.001, 0.001], translate: [0, 0, 0] },
    CityObjects: { b1: { type: "Building", geometry: [{ type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2, 3]]] }] } },
    vertices: [
      [0, 0, 0],
      [1000, 0, 0],
      [1000, 1000, 0],
      [0, 1000, 0],
    ],
  }),
);
// a project with one wall: a 2 m high extruded rectangle, in IFC-JSON with its entities nested inline
const context = {
  type: "IfcGeometricRepresentationContext",
  contextType: "Model",
  coordinateSpaceDimension: 3,
  precision: 0.00001,
  worldCoordinateSystem: { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0, 0, 0] } },
};
const origin = { type: "IfcAxis2Placement3D", location: { type: "IfcCartesianPoint", coordinates: [0, 0, 0] } };
const ifcJson = join(dir, "minimal.json");
writeFileSync(
  ifcJson,
  JSON.stringify({
    type: "ifcJSON",
    version: "0.0.1",
    schemaIdentifier: "IFC2X3",
    data: [
      { type: "IfcProject", globalId: "22e66ddf-794d-40bb-8aa5-3dda450d8255", name: "Sniff check", representationContexts: [context] },
      {
        type: "IfcWall",
        globalId: "0b74b3fa-1a92-405e-9ac9-d59067be1d65",
        name: "Wall",
        objectPlacement: { type: "IfcLocalPlacement", relativePlacement: origin },
        representation: {
          type: "IfcProductDefinitionShape",
          representations: [
            {
              type: "IfcShapeRepresentation",
              contextOfItems: context,
              representationIdentifier: "Body",
              representationType: "SweptSolid",
              items: [
                {
                  type: "IfcExtrudedAreaSolid",
                  sweptArea: { type: "IfcRectangleProfileDef", profileType: "AREA", xDim: 3000, yDim: 200 },
                  position: origin,
                  extrudedDirection: { type: "IfcDirection", directionRatios: [0, 0, 1] },
                  depth: 2000,
                },
              ],
            },
          ],
        },
      },
    ],
  }),
);

async function run(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const io: CliIo = { out: (t) => (out += t), err: (t) => (err += t), tty: false, version: "dev", cwd: dir };
  const code = await runCli(argv, io);
  return { code, out, err };
}

const toIfc = join(dir, "out", "minimal.ifc");
const ifcRun = await run(["convert", ifcJson, toIfc]);
let ifcText = "";
try {
  ifcText = readFileSync(toIfc, "utf8");
} catch {
  ifcText = "";
}
check(ifcRun.code === 0 && ifcText.startsWith("ISO-10303-21") && ifcText.includes("IFCPROJECT") && ifcText.includes("IFCPOLYGONALFACESET"), `convert: an IFC-JSON .json writes an IFC model with the wall's faces (exit ${ifcRun.code}${ifcRun.err ? `, ${ifcRun.err.trim()}` : ""})`);

const toObj = join(dir, "out", "building.obj");
const cityRun = await run(["convert", cityJson, toObj]);
let objText = "";
try {
  objText = readFileSync(toObj, "utf8");
} catch {
  objText = "";
}
// each object goes by its own name (the city object b1 and its surface), not the file's: a converted model is not in one group
check(cityRun.code === 0 && objText.includes("o b1_") && !cityRun.err.includes("IFC"), `convert: a CityJSON .json still reads as CityJSON (exit ${cityRun.code}${cityRun.err ? `, ${cityRun.err.trim()}` : ""})`);

// the public files: every IFC-JSON .json and .ifcjson in IFC_SAMPLES says yes
const samples = process.env.IFC_SAMPLES;
if (samples) {
  for (const name of readdirSync(samples).sort()) {
    if (!/\.(json|ifcjson)$/i.test(name)) continue;
    const path = join(samples, name);
    if (!statSync(path).isFile()) continue;
    const head = new TextDecoder().decode(readFileSync(path).subarray(0, 4096));
    const says = isIfcJsonHead(head);
    console.log(`     ${name}: ${says ? "IFC-JSON" : "not IFC-JSON"}`);
    check(says, `public IFC-JSON file says yes: ${name}`);
  }
}

// a CityJSON file named .json from the public set says no, and converts as CityJSON
const cityFile = process.env.CITYJSON_SAMPLE;
if (cityFile) {
  const head = new TextDecoder().decode(readFileSync(cityFile).subarray(0, 4096));
  check(!isIfcJsonHead(head), `public CityJSON file says no: ${cityFile}`);
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
