// Checks a DXF whose SECTION starts with comments (group 999) before its name (group 2): ACadSharp issue 950 (a 3rd-party
// writer puts MATERIAL and QUANTITY notes after 0 SECTION). Before the fix the section was not found, so the file was
// refused ("no SECTION found") or its entities were lost. Both readers must read it the same.
// Run from web/:
//   npx tsx packages/dxf/src/dxfSectionComment.check.ts </dev/null
// The made-up file has the comments between SECTION and the name, and a comment before the first entity of ENTITIES.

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
const header = pairs("0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC");
const tables = pairs("0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "LAYER", "70", "1", "0", "LAYER", "2", "0", "70", "0",
  "62", "7", "6", "CONTINUOUS", "0", "ENDTAB", "0", "ENDSEC");
const commentsBeforeName = pairs("0", "SECTION", "999", "MATERIAL: STMM-H800-S-120G_R60", "999", "QUANTITY: 1", "2", "ENTITIES",
  "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "5", "21", "0", "0", "ENDSEC", "0", "EOF");
const commentInBody = pairs("0", "SECTION", "2", "ENTITIES", "999", "NOTE", "0", "LINE", "8", "0", "10", "0", "20", "0",
  "11", "5", "21", "5", "0", "ENDSEC", "0", "EOF");

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

for (const [name, text] of [["comments before the name", header + tables + commentsBeforeName], ["a comment in the body", header + tables + commentInBody]] as const) {
  let d;
  try {
    d = parseDxf(text);
  } catch (e) {
    d = null;
    check(false, `read.ts reads ${name} (${String(e).slice(0, 80)})`);
  }
  if (d) {
    check(d.entities.length === 1 && d.entities[0].type === "LINE", `read.ts reads the LINE after ${name} (${d.entities.length})`);
    const w = parseDxfWasm(text);
    if (w === NO_WASM) check(false, `dxf.wasm reads ${name}`);
    else check(JSON.stringify(w.entities) === JSON.stringify(d.entities) && JSON.stringify(w.skipped) === JSON.stringify(d.skipped), `dxf.wasm gives the same drawing as the TypeScript (${name})`);
  }
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
