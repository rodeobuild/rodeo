// Checks qr.wasm (the Rust in ../rust) against qrCode.ts's TypeScript: the same modules, and the same rectangles, to the bit.
// Run from web/:
//   npx tsx packages/qr/src/qrCodeWasm.check.ts </dev/null
// On every text length from 0 to 2331 bytes of ASCII (every version, both sides of every version's edge, and the first
// text too long for one: 2332 cases), on 1,500 made-up texts (seeded: ASCII, Latin-1, CJK, emoji, combining marks, lone
// surrogates, a text of every byte value) and the routed exports. Then times a typical link both ways.
// `npx tsx scripts/rust.ts check` makes sure qr.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { moduleRects, qrModules } from "./index.ts";
import { moduleRectsTs, qrModulesTs, type ModuleRect } from "./qrCode.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../qr.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `qr.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The module's answer for the text's modules, in the TypeScript's shape (boolean[][], or null when too long). */
function modulesOf(text: string): boolean[][] | null {
  const flat = wasm.strict(0, [new TextEncoder().encode(text)]) as Uint8Array;
  if (flat.length === 0) return null;
  const n = Math.round(Math.sqrt(flat.length));
  const dark: boolean[][] = [];
  for (let y = 0; y < n; y++) dark.push(Array.from({ length: n }, (_, x) => flat[y * n + x] !== 0));
  return dark;
}

/** The module's rectangles for a dark matrix, in the TypeScript's shape. */
function rectsOf(dark: boolean[][]): ModuleRect[] {
  const lens = dark.map((r) => r.length);
  const cells = new Uint8Array(lens.reduce((a, b) => a + b, 0));
  let k = 0;
  for (const row of dark) for (const b of row) cells[k++] = b ? 1 : 0;
  const flat = wasm.strict(1, [cells, lens]) as Float64Array;
  const out: ModuleRect[] = [];
  for (let i = 0; i < flat.length; i += 4) out.push({ x: flat[i]!, y: flat[i + 1]!, w: flat[i + 2]!, h: flat[i + 3]! });
  return out;
}

let compared = 0;
let versions = new Set<number>();
let firstDiff = "";
function compare(text: string): void {
  const ts = qrModulesTs(text);
  const rust = modulesOf(text);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${JSON.stringify(text.slice(0, 80))} (${text.length} chars)`;
  if (ts) {
    versions.add((ts.length - 17) / 4);
    const rects = rectsOf(ts);
    const dr = differ(rects, moduleRectsTs(ts));
    if (dr && !firstDiff) firstDiff = `rects: ${dr}\n     in ${JSON.stringify(text.slice(0, 80))}`;
  }
}

// every length of ASCII from 0 up to the first that no version holds
const ASCII = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 :/.-_";
let tooLong = -1;
for (let len = 0; len <= 2400 && tooLong < 0; len++) {
  const text = Array.from({ length: len }, (_, i) => ASCII[(i * 7 + len) % ASCII.length]).join("");
  if (qrModulesTs(text) === null) {
    tooLong = len;
    // the module refuses it the same way
    check(modulesOf(text) === null, `${len} bytes is too long for any version, the module refuses it too`);
    break;
  }
  compare(text);
}
check(tooLong === 2332, `the longest text is 2331 bytes at level M (first too long: ${tooLong})`);
check(versions.size === 40, `every version 1 to 40 was reached (${versions.size} seen)`);

// made-up texts from a seeded generator
let seed = 0x9e3779b9;
const rand = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (s: string): string => s[Math.floor(rand() * s.length)]!;
const pieces: (() => string)[] = [
  () => pick("abcXYZ019 ~!?#&="),
  () => String.fromCharCode(0xc0 + Math.floor(rand() * 0x3f)), // Latin-1 letters
  () => String.fromCharCode(0x4e00 + Math.floor(rand() * 0x5000)), // CJK
  () => String.fromCodePoint(0x1f300 + Math.floor(rand() * 0x300)), // emoji (surrogate pairs)
  () => String.fromCharCode(0x300 + Math.floor(rand() * 0x70)), // combining marks
  () => String.fromCharCode(0xd800 + Math.floor(rand() * 0x800)), // surrogates, some lone
  () => String.fromCharCode(Math.floor(rand() * 0x100)), // every byte value
];
for (let t = 0; t < 1500; t++) {
  const len = Math.floor(rand() * rand() * 900);
  let text = "";
  for (let i = 0; i < len; i++) text += pieces[Math.floor(rand() * pieces.length)]!();
  compare(text);
}
check(compared >= 1000, `${compared.toLocaleString("en")} texts compared, each matrix and its rectangles`);
check(firstDiff === "", `the module's modules and rectangles are the TypeScript's${firstDiff ? `: ${firstDiff}` : ""}`);

// the routed exports give the TypeScript's answer, whichever side answers
const probe = "https://rodeo.build/en/file?name=site-plan&rev=3";
const routed = qrModules(probe);
const tsProbe = qrModulesTs(probe);
check(!differ(routed, tsProbe), "qrModules (routed) gives the TypeScript's modules");
check(!differ(moduleRects(routed!), moduleRectsTs(tsProbe!)), "moduleRects (routed) gives the TypeScript's rectangles");
check(qrModules("x".repeat(2332)) === null && qrModulesTs("x".repeat(2332)) === null, "a text too long for any version is null both ways");

// time a typical link: the TypeScript against the module, warm, best of five of 200 calls
const timeIt = (f: () => unknown): number => {
  let best = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) f();
    best = Math.min(best, (performance.now() - t0) / 200);
  }
  return best;
};
const typical = "https://rodeo.build/en/drawings/site-plan-rev3?from=hyperlink&page=2";
const tsMs = timeIt(() => qrModulesTs(typical));
const rustMs = timeIt(() => modulesOf(typical));
console.log(`time  a ${typical.length}-byte link: TypeScript ${tsMs.toFixed(3)} ms, module ${rustMs.toFixed(3)} ms per encode (warm, best of 5 x 200; the module side includes its decode into boolean rows)`);

console.log(failures ? `\n${failures} failed` : "\nall checks pass");
process.exit(failures ? 1 : 0);
