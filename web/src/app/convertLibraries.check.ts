// Checks that a file which isn't a .vwx gives its resources and colours the way the editor's Import
// Resources and colour palette import read them (sourceDrawing), under Node. Run from web/:
//   npx tsx src/app/convertLibraries.check.ts
// A small DXF with a BLOCK (Chair) and an INSERT of it is read through the converter: the block is
// expanded into the drawing's objects (DXF blocks are not kept as symbol definitions), so the DXF has
// objects but no symbols to bring in. A DXF with no block has none either. The samples/sample.vwx
// drawing, when present, is read through the same call (the .vwx path) and its symbols are listed.

import { existsSync, readFileSync } from "node:fs";
import { sourceDrawing } from "./convertLibraries.ts";
import "../convert/node.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const dxf = [
  "0", "SECTION", "2", "BLOCKS",
  "0", "BLOCK", "8", "0", "2", "Chair", "70", "0", "10", "0", "20", "0", "3", "Chair",
  "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "1000", "21", "0",
  "0", "LINE", "8", "0", "10", "1000", "20", "0", "11", "1000", "21", "1000",
  "0", "ENDBLK", "8", "0",
  "0", "ENDSEC",
  "0", "SECTION", "2", "ENTITIES",
  "0", "INSERT", "8", "0", "2", "Chair", "10", "5000", "20", "0",
  "0", "ENDSEC",
  "0", "EOF",
  "",
].join("\n");

const session = await sourceDrawing(new TextEncoder().encode(dxf), "parts.dxf");
check(session.doc.symbolDefs().length === 0, "a DXF block is expanded, so the DXF offers no symbol definition");
const placed = session.doc.layers().reduce((n, l) => n + session.doc.objects(l.id).length, 0);
check(placed >= 2, `the DXF block content is placed as objects (${placed})`);

// a DXF with no block has nothing to bring in
const bare = new TextEncoder().encode(["0", "SECTION", "2", "ENTITIES", "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "10", "21", "0", "0", "ENDSEC", "0", "EOF", ""].join("\n"));
const plain = await sourceDrawing(bare, "plain.dxf");
check(plain.doc.symbolDefs().length === 0, "a DXF with no block offers no symbol");

// the .vwx path: the drawing is opened as before
const sample = "../samples/sample.vwx";
if (existsSync(sample)) {
  const vwx = await sourceDrawing(new Uint8Array(readFileSync(sample)), "sample.vwx");
  console.log(`info sample.vwx symbol definitions: ${vwx.doc.symbolDefs().length}`);
  check(vwx.doc.layers().length > 0, "a .vwx is read through openVwx");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
