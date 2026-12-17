// Checks the code page decoders of dxf.wasm (../rust/src/codepage.rs, operation 38 and the \M+ escape of operation 39 in
// ../rust/src/text.rs) against the TypeScript's TextDecoder, which the DWG and DXF readers use (dwg's fileOf and the
// dxf reader's multibyteChar). Where the module gives a text, it must be the TypeScript's text to the bit; where it
// gives -1 (or the module hands the input over), the TypeScript decides and that is counted, not compared. Run from web/:
//   node --expose-gc --import tsx packages/dxf/src/dxfCodePageWasm.check.ts </dev/null
// Every one-byte code page: each byte alone (all 256), and seeded random strings of 0 to 16 bytes (4,000 a page), with
// invalid sequences among them. Every two-byte code page (Shift_JIS, Big5, EUC-KR, GBK): every two-byte input (65,536
// each), and random strings biased to lead and trail bytes, 4,000 a page. UTF-16LE: random strings with odd lengths,
// lone surrogates and byte order marks. The \M+ escape for pages 0 to 9 and every four-digit code of pages 1, 2, 3 and 5.
// A difference or a trap fails. The labels: the ones codepage.rs has a table for, and "utf-16le".

import { readFileSync } from "node:fs";
import { multibyteChar } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const SINGLE_LABELS = [
  "iso-8859-1", "iso-8859-2", "iso-8859-3", "iso-8859-4", "iso-8859-5", "iso-8859-6", "iso-8859-7", "iso-8859-8",
  "iso-8859-9", "ibm866", "windows-1250", "windows-1251", "windows-1253", "windows-1254", "windows-1255",
  "windows-1256", "windows-1257", "windows-1258", "windows-874", "macintosh", "shift_jis", "big5", "euc-kr", "gbk",
];
const MULTI = ["shift_jis", "big5", "euc-kr", "gbk"];

// a seeded generator, so a failure is the same on every run
let seed = 0x2545f491;
const rand = (n: number): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
};

/** The TypeScript's answer: TextDecoder with the label, as the readers make it (no fatal flag, no byte order mark taken). */
function tsText(label: string, input: Uint8Array): string {
  return new TextDecoder(label).decode(input);
}

type Tally = { compared: number; handed: number; diffs: number };
const tallies = new Map<string, Tally>();
function tally(label: string): Tally {
  let t = tallies.get(label);
  if (!t) {
    t = { compared: 0, handed: 0, diffs: 0 };
    tallies.set(label, t);
  }
  return t;
}
let firstDiff = "";

/** Decodes a batch in the module, and compares each answer with the TypeScript's on the same bytes. */
function compareBatch(label: string, inputs: Uint8Array[]): void {
  const items = inputs.map((b) => [label, b]);
  const got = wasm.strict(38, [items]) as unknown[];
  const t = tally(label);
  inputs.forEach((input, i) => {
    const expect = tsText(label, input);
    const g = got[i];
    if (g === -1) {
      t.handed++;
      return;
    }
    t.compared++;
    if (g !== expect) {
      t.diffs++;
      if (!firstDiff) firstDiff = `${label} ${[...input].map((x) => x.toString(16).padStart(2, "0")).join(" ")}: module ${JSON.stringify(g)}, TypeScript ${JSON.stringify(expect)}`;
    }
  });
}

// ---- one-byte pages ---------------------------------------------------------------------------------------------------
for (const label of SINGLE_LABELS) {
  const exhaustive: Uint8Array[] = [];
  for (let b = 0; b < 256; b++) exhaustive.push(Uint8Array.of(b));
  compareBatch(label, exhaustive);
  const random: Uint8Array[] = [];
  for (let k = 0; k < 4000; k++) {
    const n = rand(17);
    random.push(Uint8Array.from({ length: n }, () => rand(256)));
  }
  compareBatch(label, random);
}

// ---- two-byte pages -----------------------------------------------------------------------------------------------------
const FAVOURED_LEADS = [0x81, 0x9f, 0xa1, 0xe0, 0xfc, 0xfe, 0xfd, 0x80, 0xff, 0x8f];
for (const label of MULTI) {
  const exhaustive: Uint8Array[] = [];
  for (let lead = 0; lead < 256; lead++) for (let trail = 0; trail < 256; trail++) exhaustive.push(Uint8Array.of(lead, trail));
  compareBatch(label, exhaustive);
  const random: Uint8Array[] = [];
  for (let k = 0; k < 4000; k++) {
    const n = rand(17);
    random.push(
      Uint8Array.from({ length: n }, (_, i) => {
        const r = rand(10);
        if (r < 4) return FAVOURED_LEADS[rand(FAVOURED_LEADS.length)]!;
        if (r < 6 && i % 2 === 1) return 0x30 + rand(0xcf); // trails and the four-byte digits
        return rand(256);
      }),
    );
  }
  compareBatch(label, random);
}

// ---- UTF-16LE -----------------------------------------------------------------------------------------------------------
{
  const random: Uint8Array[] = [];
  for (let k = 0; k < 4000; k++) {
    const n = rand(17);
    random.push(
      Uint8Array.from({ length: n }, (_, i) => {
        const r = rand(12);
        if (r === 0) return i % 2 === 0 ? 0xff : 0xfe; // a byte order mark, or a stray one
        if (r === 1) return 0x00;
        if (r === 2) return 0xd8 + rand(8); // high surrogate halves
        if (r === 3) return 0xdc + rand(4); // low surrogate halves
        return rand(256);
      }),
    );
  }
  random.push(Uint8Array.of(0xff, 0xfe, 0x41, 0x00), Uint8Array.of(0x3d, 0xd8, 0x00, 0xde), Uint8Array.of(0x3d, 0xd8));
  compareBatch("utf-16le", random);
}

// ---- the \M+ escape (read.ts's multibyteChar) ---------------------------------------------------------------------------
{
  const hex4 = (n: number): string => n.toString(16).padStart(4, "0");
  const pages = ["0", "1", "2", "3", "5", "6", "9"];
  for (const page of pages) {
    const items: [string, string][] = [];
    for (let n = 0; n < 65536; n++) items.push([page, hex4(n)]);
    const got = wasm.strict(39, [items]) as unknown[];
    const label = page === "1" ? "\\M+1" : page === "2" ? "\\M+2" : page === "3" ? "\\M+3" : page === "5" ? "\\M+5" : `\\M+${page}`;
    const t = tally(label);
    items.forEach(([p, code], i) => {
      const expect = multibyteChar(p, code);
      const g = got[i];
      if (g === -1) {
        t.handed++;
        return;
      }
      t.compared++;
      const want = expect === null ? null : expect;
      if (g !== want) {
        t.diffs++;
        if (!firstDiff) firstDiff = `\\M+${p}${code}: module ${JSON.stringify(g)}, TypeScript ${JSON.stringify(want)}`;
      }
    });
  }
}

// ---- report -------------------------------------------------------------------------------------------------------------
let compared = 0;
let handed = 0;
let diffs = 0;
for (const [label, t] of tallies) {
  compared += t.compared;
  handed += t.handed;
  diffs += t.diffs;
  console.log(`     ${label.padEnd(14)} compared ${t.compared}, handed to the TypeScript ${t.handed}, differing ${t.diffs}`);
}
check(diffs === 0, `${compared} decodes compared, ${handed} handed to the TypeScript, none differing${firstDiff ? `: first ${firstDiff}` : ""}`);
check(compared > 0, "the module decodes some text");
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks pass");
