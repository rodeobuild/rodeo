// Checks a file with no LAYOUT objects (R12 and older) whose paper space holds a polyline: its vertices stay with it, and
// the paper space is one sheet "Paper space" (read.ts paperSheetOf; rust/src/source.rs paper_sheet_of, the same values).
// Run from web/:
//   npx tsx packages/dxf/src/dxfPaperSheet.check.ts </dev/null
// A made-up R12 file: a model line, and in paper space (group 67 = 1) a polyline with two vertices, a line, and a
// viewport that is off. The paper's polyline must come through with its vertices, and the sheet must hold both paper
// entities. A trap or any difference fails.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { parseDxf } from "./read.ts";
import { parseDxfWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const pairs = (...p: string[]): string => p.map((v) => `${v}\n`).join("");
const body = [
  pairs("0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009", "0", "ENDSEC"),
  pairs("0", "SECTION", "2", "ENTITIES"),
  pairs("0", "LINE", "8", "0", "10", "0", "20", "0", "11", "5", "21", "5"),
  pairs("0", "POLYLINE", "8", "0", "67", "1", "66", "1", "10", "0", "20", "0", "30", "0", "70", "0"),
  pairs("0", "VERTEX", "8", "0", "67", "1", "10", "0", "20", "0", "30", "0", "70", "0"),
  pairs("0", "VERTEX", "8", "0", "67", "1", "10", "4", "20", "0", "30", "0", "70", "0"),
  pairs("0", "SEQEND", "8", "0", "67", "1"),
  pairs("0", "LINE", "8", "0", "67", "1", "10", "1", "20", "1", "11", "3", "21", "3"),
  pairs("0", "ENDSEC", "0", "EOF"),
].join("");

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));
const d = parseDxf(body);
const sheet = d.layouts?.[0];
check(d.layouts?.length === 1 && sheet?.name === "Paper space", `one sheet "Paper space" for a file with no LAYOUT objects (${d.layouts?.length})`);
const polys = sheet?.paper.entities.filter((e) => e.type === "POLYLINE") ?? [];
check(polys.length === 1 && polys[0].shape.kind === "polyline" && polys[0].shape.points.length === 2, `the paper polyline keeps its two vertices (${polys.length} polyline)`);
check((sheet?.paper.entities.length ?? 0) === 2, `the sheet holds the polyline and the line, not the vertices on their own (${sheet?.paper.entities.length})`);
check(d.entities.length === 1 && d.entities[0].type === "LINE", "the model line is the model, and the paper entities are not in it");

// the same file through dxf.wasm: the same drawing
const w = parseDxfWasm(body);
if (w === NO_WASM) check(false, "dxf.wasm reads the file");
else {
  const same = JSON.stringify(w.layouts) === JSON.stringify(d.layouts) && JSON.stringify(w.entities) === JSON.stringify(d.entities);
  check(same, "dxf.wasm gives the same paper sheet and model as the TypeScript");
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
