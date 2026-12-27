// Checks that a page's drawing is written deflated (/Filter /FlateDecode) and reads back to the same text, and that a
// plan of many lines is at most half its text size (20,000 lines were 1 MB uncompressed, 0.29 MB deflated). The module
// is checked to the byte against this writer in pdfWriteWasm.check.ts.
// Run from web/:
//   npx tsx packages/pdf/src/pdfContentDeflate.check.ts

import { inflateSync } from "node:zlib";
import { writePdfTs, type Page } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const lines: string[] = [];
for (let i = 0; i < 20000; i++) {
  const x = (i * 37) % 2000;
  const y = (i * 91) % 2000;
  lines.push(`${x} ${y} m ${x + 40} ${y + 12} l S`);
}
const content = lines.join("\n");
const page: Page = {
  width: 842,
  height: 595,
  content,
  states: new Map(),
  shadings: new Map(),
  images: new Set(),
  fonts: new Set(),
  groups: new Set(),
} as unknown as Page;
const pdf = writePdfTs([page], [], "", "1.6", { objects: [], roots: new Map() }, []);
const text = new TextDecoder("latin1").decode(pdf);

const m = /\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/.exec(text);
check(m !== null, "the page's drawing is written with /Filter /FlateDecode");
if (m) {
  const start = m.index + m[0].length;
  const body = Buffer.from(pdf.subarray(start, start + Number(m[1])));
  check(inflateSync(body).toString("latin1") === content, "inflated, the drawing is the text it was given");
  check(Number(m[1]) * 2 < content.length, `deflated to half or less (${m[1]} of ${content.length} bytes)`);
}

console.log(failures === 0 ? "all PDF content deflate checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
