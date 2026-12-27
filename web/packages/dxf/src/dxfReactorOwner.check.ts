// Checks that a paper-space entity's owner is read past its reactor list. An entity holds its reactors in a 102
// {ACAD_REACTORS ... 102 } group, each as a 330; the owner is the 330 after that group. mozman's text_in_viewports.dxf
// has LWPOLYLINEs and ELLIPSEs whose first 330 is a reactor, so they were counted as orphans and never drawn.
// Run from web/:
//   npx tsx packages/dxf/src/dxfReactorOwner.check.ts </dev/null
// A made-up R2000 file: a LAYOUT whose paper block is 1F, and two paper LWPOLYLINEs owned by 1F, one with a reactor (330 AB)
// in its ACAD_REACTORS group before the owner. Both must be on the sheet; dxf.wasm must give the same drawing.

import { NO_WASM } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import { parseDxf } from "./read.ts";
import { parseDxfWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const pairs = (...p: string[]): string => p.map((v) => `${v}\n`).join("");
const text = [
  pairs("0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1015", "0", "ENDSEC"),
  pairs("0", "SECTION", "2", "TABLES", "0", "ENDSEC"),
  pairs("0", "SECTION", "2", "BLOCKS", "0", "ENDSEC"),
  pairs("0", "SECTION", "2", "OBJECTS", "0", "LAYOUT", "5", "2A", "100", "AcDbPlotSettings", "1", "Layout1",
    "100", "AcDbLayout", "1", "Layout1", "71", "1", "330", "1F", "0", "ENDSEC"),
  pairs("0", "SECTION", "2", "ENTITIES"),
  pairs("0", "LWPOLYLINE", "8", "0", "67", "1", "102", "{ACAD_REACTORS", "330", "AB", "102", "}", "330", "1F",
    "100", "AcDbPolyline", "90", "2", "70", "0", "10", "0", "20", "0", "10", "5", "20", "5"),
  pairs("0", "LWPOLYLINE", "8", "0", "67", "1", "330", "1F", "100", "AcDbPolyline", "90", "2", "70", "0",
    "10", "1", "20", "1", "10", "3", "20", "3"),
  pairs("0", "ENDSEC", "0", "EOF"),
].join("");

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));
const d = parseDxf(text);
const sheet = d.layouts?.[0];
check((sheet?.paper.entities.length ?? 0) === 2, `both paper polylines are on the sheet, the one with reactors too (${sheet?.paper.entities.length})`);
check(d.skipped["PAPER SPACE"] === undefined, "no paper entity is counted as left out");
const w = parseDxfWasm(text);
if (w === NO_WASM) check(false, "dxf.wasm reads the file");
else check(JSON.stringify(w.layouts) === JSON.stringify(d.layouts) && JSON.stringify(w.skipped) === JSON.stringify(d.skipped), "dxf.wasm gives the same sheet and skipped counts as the TypeScript");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
