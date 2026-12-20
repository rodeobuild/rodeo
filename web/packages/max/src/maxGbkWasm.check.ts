// Checks max.wasm's GBK decoder (rust/src/gbk.rs, probe 3) against the engine's `new TextDecoder("gbk", { fatal: true })`,
// which read.ts's textGlyphs decodes a Text object's string with. The module decodes only what every engine decodes alike
// (ASCII and the two-byte codes its table keeps) and hands anything else to the TypeScript: each string it gives must be
// the engine's, and every kept two-byte code must be decoded, not handed over. On every byte alone, every two bytes,
// every four-byte sequence (in runs of one lead and second byte), 200,000 made-up strings and 4 MB of two-byte text,
// timed. Run from web/:
//   npx tsx packages/max/src/maxGbkWasm.check.ts

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../max.wasm", import.meta.url)));
const decoder = new TextDecoder("gbk", { fatal: true });
function engine(bytes: Uint8Array): string | null {
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}
const HANDED = Symbol("handed to the TypeScript");
function module(bytes: Uint8Array): string | typeof HANDED {
  try {
    return wasm.strict(3, [bytes]) as string;
  } catch (e) {
    if (e instanceof HandedToTypeScript) return HANDED;
    throw e;
  }
}

let compared = 0;
let handed = 0;
let failures = 0;
function fail(what: string): void {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
}
const hex = (bytes: Uint8Array): string => [...bytes.subarray(0, 16)].map((x) => x.toString(16)).join(" ");
/** The module's string is the engine's, or it hands over; returns whether it decoded. */
function same(bytes: Uint8Array, what: string): boolean {
  compared++;
  const b = module(bytes);
  if (b === HANDED) {
    handed++;
    return false;
  }
  const a = engine(bytes);
  if (a !== b) fail(`${what} [${hex(bytes)}]: engine ${JSON.stringify(a)?.slice(0, 40)}, module ${JSON.stringify(b).slice(0, 40)}`);
  return true;
}

for (let a = 0; a < 256; a++) {
  const decoded = same(new Uint8Array([a]), "one byte");
  if (a < 0x80 && !decoded) fail(`the ASCII byte ${a} is handed over`);
}
let kept = 0;
for (let a = 0; a < 256; a++) {
  for (let b = 0; b < 256; b++) {
    const pair = a >= 0x81 && a <= 0xfe && ((b >= 0x40 && b <= 0x7e) || (b >= 0x80 && b <= 0xfe));
    if (same(new Uint8Array([a, b]), "two bytes") && pair) kept++;
  }
}
if (kept !== 23839) fail(`${kept} two-byte codes decoded, not the 23,839 the table keeps`);
for (let b1 = 0x81; b1 <= 0xfe; b1++) {
  for (let b2 = 0x30; b2 <= 0x39; b2++) {
    const run: number[] = [];
    for (let b3 = 0x81; b3 <= 0xfe; b3++) for (let b4 = 0x30; b4 <= 0x39; b4++) run.push(b1, b2, b3, b4);
    same(new Uint8Array(run), `the four-byte run ${b1.toString(16)} ${b2.toString(16)}`);
    same(new Uint8Array(run.slice(0, 4)), `four bytes ${b1.toString(16)} ${b2.toString(16)} 81 30`);
  }
}

let seed = 936;
const rand = (n: number): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return Math.floor((seed / 4294967296) * n);
};
const pieces = [() => rand(0x80), () => 0x80, () => 0x81 + rand(0x7e), () => 0x30 + rand(10), () => 0x40 + rand(0xbf), () => 0xff, () => rand(256)];
let madeUpDecoded = 0;
for (let i = 0; i < 200000; i++) {
  const n = 1 + rand(14);
  const bytes = new Uint8Array(n);
  for (let k = 0; k < n; k++) bytes[k] = pieces[rand(pieces.length)]!();
  if (same(bytes, "made-up")) madeUpDecoded++;
}
// made-up Chinese text: ASCII and GB2312 characters (leads B0 to F7, trails A1 to FE), the strings a Text object holds
for (let i = 0; i < 20000; i++) {
  const bytes: number[] = [];
  for (let k = 1 + rand(20); k > 0; k--) bytes.push(...(rand(4) === 0 ? [0x20 + rand(0x5f)] : [0xb0 + rand(0x48), 0xa1 + rand(0x5e)]));
  if (!same(new Uint8Array(bytes), "made-up GB2312 text")) fail(`GB2312 text handed over [${hex(new Uint8Array(bytes))}]`);
}

// a whole read with a GBK Text: the public 2012 sample's Text object (its string "SALVIA", six bytes) given six other
// bytes in place, read by read.ts and by op 0; strings every engine decodes alike stay in the module, the rest hand over
{
  const path = `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/max/2012/Text3D.max`;
  const { readMax: readMaxTs } = await import("./read.ts");
  const { differ } = await import("@rodeo.build/format");
  let sample: Uint8Array | null = null;
  try {
    sample = new Uint8Array(readFileSync(path));
  } catch {
    console.log("  (no 2012/Text3D.max: the whole-read section is skipped)");
  }
  const at = sample ? Buffer.from(sample).indexOf("SALVIA\0") : -1;
  if (sample && at < 0) fail("2012/Text3D.max has no SALVIA string");
  if (sample && at >= 0) {
    const strings: [string, number[], boolean][] = [
      ["three GB2312 characters", [0xd6, 0xd0, 0xce, 0xc4, 0xd7, 0xd6], true],
      ["glyph letters and GBK", [0x53, 0x41, 0xd6, 0xd0, 0xce, 0xc4], true],
      ["a code the engines disagree on", [0x53, 0x41, 0xa2, 0xe3, 0x4c, 0x56], false],
      ["a four-byte sequence", [0x53, 0x41, 0x81, 0x30, 0x81, 0x30], false],
      ["a 0xFF", [0x53, 0x41, 0x4c, 0x56, 0x49, 0xff], false],
      ["a lead byte cut short", [0x53, 0x41, 0x4c, 0x56, 0x49, 0xd6], false],
    ];
    for (const [label, bytes, stays] of strings) {
      const file = sample.slice();
      file.set(bytes, at);
      compared++;
      let rust: unknown;
      try {
        rust = { value: wasm.strict(0, [file, "Text3D.max"]) };
      } catch (e) {
        if (!(e instanceof HandedToTypeScript)) throw e;
        rust = HANDED;
      }
      if (rust === HANDED) {
        handed++;
        if (stays) fail(`the Text with ${label} is handed over`);
        continue;
      }
      if (!stays) fail(`the Text with ${label} stays in the module`);
      const d = differ(rust, { value: readMaxTs(file, "Text3D.max") });
      if (d) fail(`the Text with ${label}: ${d}`);
    }
  }
}

const long = new Uint8Array(4_000_000);
for (let i = 0; i < long.length; i += 2) {
  long[i] = 0xb0 + rand(0x47);
  long[i + 1] = 0xa1 + rand(0x5e);
}
if (!same(long, "4 MB of two-byte characters")) fail("4 MB of GB2312 text handed over");
const time = (f: () => unknown): number => {
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
console.log(`time 4 MB of GBK: TextDecoder ${time(() => engine(long)).toFixed(1)} ms, max.wasm ${time(() => module(long)).toFixed(1)} ms`);

console.log(`${compared} inputs compared, ${handed} handed to the TypeScript; 23,839 two-byte codes decoded; ${madeUpDecoded} of 200,000 made-up strings decoded`);
if (failures) {
  console.log(`FAIL ${failures} differences`);
  process.exit(1);
}
console.log("ok: what max.wasm decodes as GBK is what TextDecoder gives");
