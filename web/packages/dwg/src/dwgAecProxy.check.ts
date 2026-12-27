// Checks that an AEC object's proxy graphic is drawn: a wall, a door or a window whose graphic is its outline. The
// DomCR sample aec_objects/AecObjects.dwg (AutoCAD 2018) holds one AEC_WALL, one AEC_DOOR pair and AEC_WINDOW pair, each
// with a proxy graphic; before this, each was left out as AEC_WALL, AEC_DOOR, AEC_WINDOW. Run from web/:
//   AEC_DWG=<path to AecObjects.dwg> npx tsx packages/dwg/src/dwgAecProxy.check.ts </dev/null
// Without AEC_DWG the check says so and passes. The module (dwg.wasm) must give the same drawing as the TypeScript.
// A trap or any difference fails.

import { readFileSync, existsSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { parseDwgTs, parseDwgWasm } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const path = process.env.AEC_DWG;
if (!path || !existsSync(path)) {
  console.log("skipped: AEC_DWG is not set to AecObjects.dwg");
  process.exit(0);
}
const bytes = new Uint8Array(readFileSync(path));
await wasm.use(readFileSync(new URL("../dwg.wasm", import.meta.url)));

const d = parseDwgTs(bytes);
const lefts = Object.keys(d.skipped).filter((k) => k.startsWith("AEC_"));
check(lefts.length === 0, `no AEC object is left out (${lefts.join(", ") || "none"})`);
const outlines = d.entities.filter((e) => e.type === "LWPOLYLINE" || e.type === "POLYLINE");
check(outlines.length >= 3, `the proxy outlines of the walls, doors and windows are drawn (${outlines.length})`);

const w = parseDwgWasm(bytes);
if (w === NO_WASM) check(false, "dwg.wasm reads the file");
else check(JSON.stringify(w.entities) === JSON.stringify(d.entities) && JSON.stringify(w.skipped) === JSON.stringify(d.skipped), "dwg.wasm gives the same drawing and skipped counts as the TypeScript");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
