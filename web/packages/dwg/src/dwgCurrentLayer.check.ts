// Checks a DWG's current layer (the header's CLAYER handle, looked up in the layer table) and an MTEXT's background mask,
// through the TypeScript and dwg.wasm. The current layer is that of a DWG Rodeo writes from a DXF, on a shown layer and
// on 0. The mask needs a file Rodeo doesn't write: give one with MASKED=<a DWG of 2004 on with a masked MTEXT> (ACadSharp's
// public sample_AC1032.dwg has 2, LibreDWG's 2013/gh44-error.dwg 55). Run from web/:
//   npx tsx packages/dwg/src/dwgCurrentLayer.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { parseDwgTs, parseDwgWasm } from "./read.ts";
import { dwgFromDxf } from "./write.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf } from "@rodeo.build/dxf/write";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// a drawing with a line on Outline, as the R2000 DXF the DWG writer takes, saved on that layer and on 0
const session = openVwx(blankDrawing("mm"), "layer.vwx");
const layer = session.createLayer("Outline", "design", 1);
session.addObject(layer, { kind: "line", a: { x: 0, y: 0 }, b: { x: 100, y: 50 } });
const text = exportDxf(session.doc, { version: "2000" });
const shown = /\nLAYER\n(?:[^\n]*\n){2,14}?2\n(Outline[^\n]*)\n/.exec(text)?.[1] ?? "";
check(shown !== "", `the DXF has the layer (${shown})`);
const savedOn = (name: string): Uint8Array => dwgFromDxf(text.replace(/(\n9\n\$CLAYER\n\s*8\n)[^\n]*/, `$1${name}`)).bytes;
const files: [string, Uint8Array][] = [
  [shown, savedOn(shown)],
  ["0", savedOn("0")],
];
for (const [name, bytes] of files) check(parseDwgTs(bytes).currentLayer === name, `a DWG saved on ${name} reads so (${String(parseDwgTs(bytes).currentLayer)})`);

const typescript = files.map(([, bytes]) => parseDwgTs(bytes));
const masked = process.env.MASKED ? new Uint8Array(readFileSync(process.env.MASKED)) : null;
const maskedTs = masked && parseDwgTs(masked);
if (maskedTs) {
  const masks = maskedTs.entities.filter((e) => e.type === "MTEXT" && e.shape.kind === "fill");
  check(masks.length > 0, `masked texts have their box (${masks.length})`);
} else console.log("skip  no MASKED file given");

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dwg.wasm", import.meta.url))));
check(wasm.inUse(), "dwg.wasm starts");
files.forEach(([name, bytes], k) => check(!differ(parseDwgWasm(bytes), typescript[k]), `dwg.wasm reads the one saved on ${name} the same${differ(parseDwgWasm(bytes), typescript[k]) ?? ""}`));
if (masked) check(!differ(parseDwgWasm(masked), maskedTs), "dwg.wasm reads the masked texts the same");
for (const [name] of files) check(parseDwgTs(savedOn(name)).currentLayer === name, `dwg.wasm writes ${name} as the current layer`);

console.log(failures ? `${failures} failure(s)` : "all DWG current layer checks pass");
process.exit(failures ? 1 : 0);
