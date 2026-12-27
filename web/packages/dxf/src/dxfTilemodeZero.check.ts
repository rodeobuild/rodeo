// Checks a TILEMODE 0 file whose paper entities are owned by no LAYOUT's paper block (embedded-image-print.dxf in the
// public fixtures): the model space is empty, so the paper space is drawn, as the DWG reader does. A file that has a
// model entity keeps its model alone, and a paper space that holds drawing on a layout keeps its sheet.
// Run from web/:
//   npx tsx packages/dxf/src/dxfTilemodeZero.check.ts </dev/null
// A made-up R2000 file: a LAYOUT whose paper block (handle 1F) holds nothing, and two paper lines (group 67 = 1) owned by
// block AB, which is no layout's. The paper lines must be drawn; with a model line added, only the model line is drawn.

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
const head = [
  pairs("0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1015", "9", "$TILEMODE", "70", "0", "0", "ENDSEC"),
  pairs("0", "SECTION", "2", "TABLES", "0", "ENDSEC"),
  pairs("0", "SECTION", "2", "BLOCKS", "0", "ENDSEC"),
].join("");
const objects = pairs("0", "SECTION", "2", "OBJECTS", "0", "LAYOUT", "5", "2A", "100", "AcDbPlotSettings", "1", "Layout1",
  "100", "AcDbLayout", "1", "Layout1", "71", "1", "330", "1F", "0", "ENDSEC");
const paperLines = [
  pairs("0", "LINE", "8", "0", "67", "1", "330", "AB", "10", "0", "20", "0", "11", "5", "21", "5"),
  pairs("0", "LINE", "8", "0", "67", "1", "330", "AB", "10", "1", "20", "1", "11", "3", "21", "3"),
].join("");
const modelLine = pairs("0", "LINE", "8", "0", "10", "7", "20", "7", "11", "8", "21", "8");
const end = pairs("0", "ENDSEC", "0", "EOF");

const tilemodeZero = head + objects + pairs("0", "SECTION", "2", "ENTITIES") + paperLines + end;
const withModel = head + objects + pairs("0", "SECTION", "2", "ENTITIES") + modelLine + paperLines + end;

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

const d = parseDxf(tilemodeZero);
check(d.entities.length === 2 && d.entities.every((e) => e.type === "LINE"), `the paper lines are drawn when the model space is empty (${d.entities.length})`);
const m = parseDxf(withModel);
check(m.entities.length === 1 && m.entities[0].type === "LINE", `a model line alone is the drawing; the paper lines are not drawn (${m.entities.length})`);

check(d.skipped["PAPER SPACE"] === undefined, "the paper lines drawn are not counted as left out");
check(m.skipped["PAPER SPACE"] === 2, `with a model line the two paper lines are left out as PAPER SPACE (${m.skipped["PAPER SPACE"]})`);

for (const [name, text] of [["TILEMODE 0", tilemodeZero], ["with a model line", withModel]] as const) {
  const w = parseDxfWasm(text);
  const ts = name === "TILEMODE 0" ? d : m;
  if (w === NO_WASM) check(false, `dxf.wasm reads ${name}`);
  else check(JSON.stringify(w.entities) === JSON.stringify(ts.entities) && JSON.stringify(w.layouts) === JSON.stringify(ts.layouts) && JSON.stringify(w.skipped) === JSON.stringify(ts.skipped), `dxf.wasm gives the same drawing and skipped counts as the TypeScript (${name})`);
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
