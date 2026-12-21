// Checks worksheet.wasm's text helpers, op 4 (decode_text, read.ts's decodeTextTs) and op 3 (csv_separator, csvSeparatorTs),
// through index.ts's routed decodeText and csvSeparator, to the bit against the TypeScript bodies. Run from web/:
//   npx tsx packages/worksheet/src/worksheetTextWasm.check.ts </dev/null
// Made-up bytes: UTF-8 with and without a byte order mark, UTF-16 LE and BE with their marks, Windows-1252 (invalid UTF-8),
// empty, one byte, random bytes. Made-up CSV texts: commas, semicolons, quotes, breaks, CR LF, lone quotes, no break. Each
// is also compared with the module off (wasm.use(null)). Timed on a 2.3 MB UTF-8 text and a 50,000-row CSV.

import { readFileSync } from "node:fs";
import { csvSeparatorTs, decodeTextTs } from "./read.ts";
import { csvSeparator, decodeText } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const mod = await WebAssembly.compile(readFileSync(new URL("../worksheet.wasm", import.meta.url)));
await wasm.use(mod);
check(wasm.inUse(), "worksheet.wasm starts");

let seed = 7;
const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const int = (n: number): number => Math.floor(rnd() * n);

const bytesCases: Uint8Array[] = [];
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const utf16 = (s: string, be: boolean): Uint8Array => {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (be) {
      out[i * 2] = c >> 8;
      out[i * 2 + 1] = c & 255;
    } else {
      out[i * 2] = c & 255;
      out[i * 2 + 1] = c >> 8;
    }
  }
  return out;
};
const withBom = (b: Uint8Array, bom: number[]): Uint8Array => new Uint8Array([...bom, ...b]);
const texts = ["a,b\n1,2\n", "name;qty\r\nx;3\r\n", "été,€5\n", "\"q,\"\"x\";1\n", "", "\n", ";", ",", "no break", "a b", "\ud800x"];
for (const t of texts) {
  bytesCases.push(utf8(t), withBom(utf8(t), [0xef, 0xbb, 0xbf]), utf16(t, false), utf16(t, true));
  bytesCases.push(withBom(utf16(t, false), [0xff, 0xfe]), withBom(utf16(t, true), [0xfe, 0xff]));
}
bytesCases.push(new Uint8Array([0xe9, 0x80, 0x93, 0x41]), new Uint8Array([0x80, 0x81, 0x9f, 0xa0]), new Uint8Array(0), new Uint8Array([0x41]));
for (let i = 0; i < 400; i++) {
  const n = int(64);
  bytesCases.push(Uint8Array.from({ length: n }, () => int(256)));
}

let firstDiff = "";
const same = (a: unknown, b: unknown): boolean => Object.is(a, b);
for (const b of bytesCases) {
  const ts = decodeTextTs(b);
  const routed = decodeText(b);
  compared++;
  if (!same(routed, ts) && firstDiff === "") firstDiff = `decodeText of ${b.length} bytes`;
  await wasm.use(null);
  const off = decodeText(b);
  await wasm.use(mod);
  if (!same(off, ts) && firstDiff === "") firstDiff = `decodeText with no module, ${b.length} bytes`;
}
check(firstDiff === "", `${bytesCases.length} byte strings through decodeText: the module's text is the TypeScript's (${firstDiff || "0 differences"})`);

check(wasm.inUse(), "the module is in use again for the separator comparisons");
const csvCases: string[] = [];
const alphabet = [",", ";", '"', "\n", "\r", "\r\n", "a", "1", " ", "é", " ", "\ud800"];
for (let i = 0; i < 4000; i++) {
  let s = "";
  const n = int(40);
  for (let j = 0; j < n; j++) s += alphabet[int(alphabet.length)];
  csvCases.push(s);
}
csvCases.push("", "a,b;c\n", "a;b,c\n", "\"a;b\",c;d\n", "a\nb;c\n", "\"unterminated;;,\n");
firstDiff = "";
for (const s of csvCases) {
  const ts = csvSeparatorTs(s);
  const routed = csvSeparator(s);
  compared++;
  if (!same(routed, ts) && firstDiff === "") firstDiff = `csvSeparator of ${JSON.stringify(s)}`;
}
check(firstDiff === "", `${csvCases.length} texts through csvSeparator: the module's separator is the TypeScript's (${firstDiff || "0 differences"})`);
check(compared > 4000, `${compared} comparisons in all`);

// the module itself answers (not a fallback): op 3 and op 4 give a value, not NO_WASM, for these inputs
check(wasm.call(4, [utf8("x,y")]) === "x,y" && wasm.call(3, ["a;b"]) === ";", "worksheet.wasm answers ops 3 and 4 itself (not NO_WASM)");

// timings: a 2.3 MB UTF-8 text (decodeText) and a 50,000-row CSV (csvSeparator), median of five warm runs
const big = utf8("name;qty;price\n" + "widget;3;4,50\n".repeat(160_000));
const csvBig = "name,qty,price\n" + "widget,3,4.50\n".repeat(50_000);
const median = (f: () => unknown): number => {
  for (let i = 0; i < 2; i++) f();
  const xs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    f();
    xs.push(performance.now() - t0);
  }
  return xs.sort((a, b) => a - b)[2]!;
};
const decTs = median(() => decodeTextTs(big));
const decMod = median(() => decodeText(big));
const sepTs = median(() => csvSeparatorTs(csvBig));
const sepMod = median(() => csvSeparator(csvBig));
console.log(`     decodeText, ${big.length} bytes: TypeScript ${decTs.toFixed(2)} ms, module ${decMod.toFixed(2)} ms (median of 5 warm)`);
console.log(`     csvSeparator, ${csvBig.length} characters: TypeScript ${sepTs.toFixed(3)} ms, module ${sepMod.toFixed(3)} ms (median of 5 warm)`);

console.log(failures === 0 ? "all passed" : `${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
