// jsx::to_lower in Rust (operation 339, rust/src/jsx.rs) against String.prototype.toLowerCase, on the whole of UTF-16:
// every code point alone and inside words (with the Greek capital sigma's Final_Sigma contexts), every astral one, lone
// surrogates, and seeded random strings of mixed scripts, case-ignorable marks and lone surrogates. Run:
//   npx tsx packages/archicad/src/archicadLowerWasm.check.ts   (from web/)

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

const units = (s: string): number[] => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));
const CHUNK = 65536;

/** Runs the strings through the module in chunks; returns the number of differences and the first few of them. */
function run(label: string, strings: string[]): void {
  const t0 = performance.now();
  let bad = 0;
  const first: string[] = [];
  for (let i = 0; i < strings.length; i += CHUNK) {
    const part = strings.slice(i, i + CHUNK);
    const got = wasm.strict(339, part.map(units)) as number[][];
    if (!Array.isArray(got) || got.length !== part.length) throw new Error(`${label}: the module gave ${typeof got} for ${part.length} strings`);
    for (let j = 0; j < part.length; j++) {
      const want = units(part[j].toLowerCase());
      const have = Array.from(got[j]);
      const d = differ(have, want);
      if (d) {
        bad++;
        if (first.length < 8) first.push(`${JSON.stringify(part[j].split("").map((c) => c.charCodeAt(0).toString(16)))} -> ${have.map((u) => u.toString(16))} want ${want.map((u) => u.toString(16))} (${d})`);
      }
    }
  }
  const ms = performance.now() - t0;
  check(bad === 0, `${label}: ${strings.length.toLocaleString("en")} strings agree with toLowerCase${bad ? `, ${bad} differ, first: ${first.join("; ")}` : ""} (${ms.toFixed(0)} ms)`);
}

// 1. every BMP code point alone, and inside words, and in the sigma contexts
const bmp: string[] = [];
for (let c = 0; c < 0x10000; c++) {
  if (c >= 0xd800 && c < 0xe000) continue;
  const ch = String.fromCharCode(c);
  bmp.push(ch, `Ab${ch}Cd`, `Α${ch}Σ`, `Σ${ch}Α`, `Ά${ch}Σ́`, `ΑΣ${ch}́`);
}
run("BMP code points, alone and in words", bmp);

// 2. every astral code point, alone and inside words
const astral: string[] = [];
for (let cp = 0x10000; cp <= 0x10ffff; cp++) {
  const ch = String.fromCodePoint(cp);
  astral.push(ch, `aB${ch}cD`, `Α${ch}Σ`);
}
run("astral code points, alone and in words", astral);

// 3. lone surrogates alone, next to letters, and at the ends of sigma runs
const lone: string[] = [];
for (let c = 0xd800; c < 0xe000; c++) {
  const ch = String.fromCharCode(c);
  lone.push(ch, `A${ch}B`, `Α${ch}Σ`, `ΑΣ${ch}`, `${ch}ΑΣ`);
}
run("lone surrogates", lone);

// 4. seeded random strings: letters of many scripts, sigma, combining marks, case-ignorable marks, lone surrogates
let seed = 0x2f6c7;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0x100000000;
};
const pool: number[] = [
  0x41, 0x61, 0x5a, 0x7a, 0x3a3, 0x3c3, 0x3c2, 0x391, 0x3b1, 0x130, 0x131, 0xdf, 0x1e9e, 0x0301, 0x0307, 0x27, 0x2019, 0xad,
  0xb7, 0x2e, 0x3a, 0x0345, 0x200d, 0xc0, 0xe0, 0x104, 0x105, 0x410, 0x430, 0x4c0, 0x4cf, 0x10a0, 0x2c00, 0x1f88, 0x1f80,
  0x2160, 0x24b6, 0xff21, 0x10400, 0x10428, 0x118a0, 0x1e900, 0x1e922, 0x1d400, 0x20, 0x31, 0x3000, 0xfffd, 0xfffe, 0xffff,
];
const randomStrings: string[] = [];
for (let i = 0; i < 200000; i++) {
  const n = Math.floor(rnd() * 12);
  let s = "";
  for (let k = 0; k < n; k++) {
    const r = rnd();
    if (r < 0.6) s += String.fromCharCode(pool[Math.floor(rnd() * pool.length)]);
    else if (r < 0.75) s += String.fromCharCode(Math.floor(rnd() * 0x10000));
    else if (r < 0.85) s += String.fromCharCode(0xd800 + Math.floor(rnd() * 0x800));
    else s += String.fromCodePoint(0x10000 + Math.floor(rnd() * 0x100000));
  }
  randomStrings.push(s);
}
run("seeded random strings", randomStrings);

check(failures === 0, failures === 0 ? "to_lower agrees with toLowerCase on every case" : `${failures} group(s) differ`);
if (failures) process.exitCode = 1;
