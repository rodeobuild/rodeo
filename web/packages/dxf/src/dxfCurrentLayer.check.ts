// Checks the layer a DXF or DWG was saved on ($CLAYER, group 8 of the header) is read as the drawing's currentLayer, which an
// opened drawing starts on (dxfImport.ts). The file here is an ezdxf-written one, cut down to its header, tables and two
// lines (ezdxf reads it back with $CLAYER "Doors"); without $CLAYER the drawing has no currentLayer, and a file Rodeo wrote
// gives back the layer it was active on, in R12 with its names' spaces as underscores (as dxfHeaderVars.check.ts writes them).
// The module (dxf.wasm) and read.ts must agree. Run from web/:
//   npx tsx packages/dxf/src/dxfCurrentLayer.check.ts </dev/null

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf, type DxfVersion } from "./write.ts";
import { parseDxf } from "./read.ts";
import { parseDxfWasm } from "./index.ts";
import { NO_WASM } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const EZDXF = [
  "0",
  "SECTION",
  "2",
  "HEADER",
  "9",
  "$ACADVER",
  "1",
  "AC1009",
  "9",
  "$CLAYER",
  "8",
  "Doors",
  "9",
  "$INSUNITS",
  "70",
  "4",
  "0",
  "ENDSEC",
  "0",
  "SECTION",
  "2",
  "TABLES",
  "0",
  "TABLE",
  "2",
  "LAYER",
  "70",
  "3",
  "0",
  "LAYER",
  "2",
  "0",
  "70",
  "0",
  "62",
  "7",
  "6",
  "CONTINUOUS",
  "0",
  "LAYER",
  "2",
  "Walls",
  "70",
  "0",
  "62",
  "1",
  "6",
  "CONTINUOUS",
  "0",
  "LAYER",
  "2",
  "Doors",
  "70",
  "0",
  "62",
  "3",
  "6",
  "CONTINUOUS",
  "0",
  "ENDTAB",
  "0",
  "ENDSEC",
  "0",
  "SECTION",
  "2",
  "ENTITIES",
  "0",
  "LINE",
  "8",
  "Walls",
  "10",
  "0",
  "20",
  "0",
  "11",
  "10",
  "21",
  "0",
  "0",
  "LINE",
  "8",
  "Doors",
  "10",
  "0",
  "20",
  "5",
  "11",
  "10",
  "21",
  "5",
  "0",
  "ENDSEC",
  "0",
  "EOF",
].join("\n") + "\n";

// the same file with its $CLAYER pair taken out
const noClayer = EZDXF.replace("9\n$CLAYER\n8\nDoors\n", "");

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

{
  const d = parseDxf(EZDXF);
  check(d.currentLayer === "Doors", `an ezdxf file's $CLAYER is its currentLayer (${d.currentLayer})`);
  check(d.entities.length === 2, "and its two lines are read");
  const mod = parseDxfWasm(EZDXF);
  check(mod !== NO_WASM && mod.currentLayer === "Doors", "the module gives the same currentLayer");
  const none = parseDxf(noClayer);
  check(none.currentLayer === undefined, "a file with no $CLAYER has none");
  const modNone = parseDxfWasm(noClayer);
  check(modNone !== NO_WASM && modNone.currentLayer === undefined, "and the module gives none too");
}

// a file Rodeo writes gives back the layer it was active on
for (const version of ["r12", "2000", "2018"] as DxfVersion[]) {
  const s = openVwx(blankDrawing("mm"), "currentLayer.vwx");
  const active = s.doc.layers().find((l) => l.kind === "design" && l.active)!;
  const text = exportDxf(s.doc, { version });
  const want = version === "r12" ? active.name.replace(/ /g, "_") : active.name;
  check(parseDxf(text).currentLayer === want, `${version}: the layer it was written on (${want}) reads back`);
}

console.log(failures ? `${failures} failure(s)` : "all currentLayer checks pass");
process.exit(failures ? 1 : 0);
