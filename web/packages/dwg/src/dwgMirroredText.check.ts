// Checks text under a mirrored insert comes out of a DWG the same way it comes out of the DXF it was written from: the DXF is
// written as DWG (dwgFromDxf), read back (parseDwg), and each text's shape must equal the DXF's (both go through read.ts's
// textShape). The mirrored texts must also be readable: never turned 180 degrees off. The DXF gives every entity a handle, as
// a CAD program's does. Run from web/:
//   npx tsx packages/dwg/src/dwgMirroredText.check.ts </dev/null

import { parseDxf } from "@rodeo.build/dxf/read";
import { wasm as dxfWasm } from "@rodeo.build/dxf/wasm";
import { readFileSync } from "node:fs";
import { dwgFromDxf, parseDwg } from "./index.ts";
import { wasm as dwgWasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, label: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
}

// the DXF: a block of TEXTs (three horizontal and three vertical justifications), inserted mirrored in X, mirrored in Y, and turned
const texts: string[] = [];
let k = 0;
for (const h of [0, 1, 2]) for (const v of [0, 2, 3]) {
  texts.push("0", "TEXT", "8", "0", "10", String(k * 3), "20", "0", "40", "2.5", "1", "T", "72", String(h), "73", String(v));
  k++;
}
const inserts = [
  ["41", "-1", "42", "1", "50", "0"],
  ["41", "1", "42", "-1", "50", "0"],
  ["41", "1", "42", "1", "50", "90"],
];
const ents: string[] = [];
for (const ins of inserts) ents.push("0", "INSERT", "8", "0", "2", "TB", "10", "100", "20", "50", ...ins);
const tables = ["0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "BLOCK_RECORD", "70", "2", "0", "BLOCK_RECORD", "2", "*Model_Space", "0", "BLOCK_RECORD", "2", "TB", "0", "ENDTAB", "0", "ENDSEC"];
const modelBlock = ["0", "BLOCK", "8", "0", "2", "*Model_Space", "70", "0", "10", "0", "20", "0", "0", "ENDBLK", "8", "0"];
const raw = ["0", "SECTION", "2", "BLOCKS", ...modelBlock, "0", "BLOCK", "8", "0", "2", "TB", "70", "0", "10", "0", "20", "0", ...texts, "0", "ENDBLK", "8", "0", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", ...ents, "0", "ENDSEC", ...tables, "0", "EOF"].join("\n") + "\n";
// every entity has a handle (group 5)
let handle = 0x100;
const dxf = raw.replace(/\n0\n(TEXT|INSERT|BLOCK|BLOCK_RECORD|ENDBLK)\n/g, (_m: string, t: string) => `\n0\n${t}\n5\n${(handle++).toString(16).toUpperCase()}\n`);

await dxfWasm.use(readFileSync(new URL("../../dxf/dxf.wasm", import.meta.url)));
await dwgWasm.use(readFileSync(new URL("../dwg.wasm", import.meta.url)));

const fromDxf = parseDxf(dxf).entities.filter((e) => e.shape.kind === "text").map((e) => e.shape);
const out = dwgFromDxf(dxf);
const fromDwg = parseDwg(out.bytes, new Map(), new Map(), { strictCrc: true }).entities.filter((e) => e.shape.kind === "text").map((e) => e.shape);

check(fromDxf.length === 27 && fromDwg.length === 27, `the DXF and its DWG both hold the 27 texts (${fromDxf.length}, ${fromDwg.length})`);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
let same = fromDxf.length === fromDwg.length;
for (let i = 0; same && i < fromDxf.length; i++) {
  const a = fromDxf[i];
  const b = fromDwg[i];
  if (a.kind !== "text" || b.kind !== "text") { same = false; break; }
  same = near(a.at.x, b.at.x) && near(a.at.y, b.at.y) && near(a.rotation, b.rotation) && a.hAlign === b.hAlign && a.vAlign === b.vAlign;
}
check(same, "each DWG text has the same anchor, turn and justification as the DXF's (read.ts textShape)");
check(fromDwg.every((s) => s.kind === "text" && Math.abs((((s.rotation % 360) + 360) % 360) - 180) > 1), "no text is drawn upside down (no 180 degree turn), mirrored or not");

console.log(failures === 0 ? "all ok" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
