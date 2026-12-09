// Checks off.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/off/src/offWasm.check.ts </dev/null
// On OFF texts made up here (every header letter, counts on either line, comments, three kinds of line break, BOMs
// and UTF-16, colours 0..1 and 0..255, short, flat and concave faces, bad indices and counts, then the same texts
// cut and scrambled), on OFF_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/off) and on a 400,000-face
// mesh, timed. Set OFF_WASM_ROUNDS for more made-up texts (default 1). `npx tsx scripts/rust.ts check` makes sure
// off.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { readOff as readOffTs } from "./read.ts";
import { readOff } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../off.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `off.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and off.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readOffTs(file, name)), rust: run(() => wasm.strict(0, [file, name])) };
}

let compared = 0;
let firstDiff = "";
function compare(file: Uint8Array, name: string): void {
  const { ts, rust } = both(file, name);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${JSON.stringify(new TextDecoder().decode(file).slice(0, 400))}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const utf16 = (s: string, be: boolean): Uint8Array => {
  const out = new Uint8Array(2 + s.length * 2);
  out.set(be ? [0xfe, 0xff] : [0xff, 0xfe]);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 + 2 * i] = be ? c >> 8 : c & 0xff;
    out[3 + 2 * i] = be ? c & 0xff : c >> 8;
  }
  return out;
};

// ---- the check's own files --------------------------------------------------------------------------------------

const FIXED = [
  "OFF\n8 6 0\n-0.5 -0.5 0.5\n0.5 -0.5 0.5\n-0.5 0.5 0.5\n0.5 0.5 0.5\n-0.5 0.5 -0.5\n0.5 0.5 -0.5\n-0.5 -0.5 -0.5\n0.5 -0.5 -0.5\n4 0 1 3 2\n4 2 3 5 4\n4 4 5 7 6\n4 6 7 1 0\n4 1 7 5 3\n4 6 0 2 4\n",
  "# a comment\nCOFF\n4 2 0\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n3 0 1 2 1 0 0\n3 0 1 3 0 255 0\n",
  "NOFF\n3 1 0\n0 0 0 0 0 1\n1 0 0 0 0 1\n0 1 0 0 0 1\n3 0 1 2\n",
  "STOFF\n3 1 0\n0 0 0 0.1 0.2\n1 0 0 0.3 0.4\n0 1 0 0.5 0.6\n3 0 1 2\n",
  "4OFF\n3 1 0\n0 0 0 1\n2 0 0 2\n0 2 0 2\n3 0 1 2\n",
  "OFF\n5 1 0\n0 0 0\n2 0 0\n2 2 0\n1 0.5 0\n0 2 0\n5 0 1 2 3 4\n",
  "OFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 7\n",
  "OFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n4 0 1 2\n",
  "PLY\n",
  "nOFF\n3 1 0\n",
  "",
  "# only a comment\n\n",
  "OFF\n3 1\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n",
  "OFF\n3\n1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n",
  "OFF 3 1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2 0.2 0.4 0.6 0.8\n",
  "OFF\n3 2 0\n0 0 0\n1 0 0\n2 0 0\n3 0 1 2\n2 0 1\n",
  "COFF\n3 2 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2 -0 0 0\n3 2 1 0 0 0 0\n",
  "OFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2 # trailing comment\n",
  "OFF\n3 1 0\n0 0 0 # not a comment\n1 0 0\n0 1 0\n3 0 1 2\n",
];
for (const [i, t] of FIXED.entries()) compare(enc(t), `fixed ${i}`);
check(!firstDiff, `the check's own files read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ----------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const num = (): string => pick([() => String(int(10)), () => (rand() * 20 - 10).toFixed(int(8)), () => String(rand() * 1e-3), () => pick(["-0", "1e3", ".5", "0x10", "NaN", "Infinity", "abc", "1_0", "", "+2"])])();
const KEYWORDS = ["OFF", "OFF", "OFF", "COFF", "NOFF", "STOFF", "4OFF", "CNOFF", "STCNOFF", "4STCNOFF", "nOFF", "3OFF", "10OFF", "OFFX", "off", "PLY", "4NOFF"];

function madeUp(): string {
  const kw = pick(KEYWORDS);
  const dim = kw.startsWith("4") ? 4 : 3;
  const extra = (kw.includes("N") ? 3 : 0) + (kw.includes("ST") ? 2 : 0);
  const nv = 3 + int(12);
  const nf = 1 + int(10);
  const br = pick(["\n", "\r\n", "\r"]);
  const lines: string[] = [];
  if (rand() < 0.3) lines.push(`# ${pick(["made up", "x#y", "日本"])}`);
  if (rand() < 0.4) lines.push(`${kw} ${nv} ${nf} 0`);
  else lines.push(kw, `${nv} ${nf} ${pick(["0", "", "12"])}`);
  const flat = rand() < 0.5;
  for (let v = 0; v < nv; v++) {
    const a = (v / nv) * Math.PI * 2;
    const r = rand() < 0.3 ? 0.4 : 1;
    const p = [Math.cos(a) * r, Math.sin(a) * r, flat ? 0 : rand()].map((x) => (rand() < 0.03 ? num() : String(x)));
    if (dim === 4) p.push(pick(["1", "2", "0.5", "0", "-1"]));
    for (let e = 0; e < extra; e++) p.push(String(rand()));
    lines.push(p.join(pick([" ", "  ", "\t"])) + (rand() < 0.1 ? " # vertex" : ""));
  }
  for (let f = 0; f < nf; f++) {
    const n = pick([3, 3, 4, 5, 6, nv, 2, 1, 0]);
    const idx = Array.from({ length: n }, (_, i) => (rand() < 0.03 ? pick(["-1", String(nv), "1.5", "x"]) : String(rand() < 0.7 ? (i * Math.max(1, Math.floor(nv / Math.max(n, 1)))) % nv : int(nv))));
    const colour = rand() < 0.5 ? (rand() < 0.5 ? [rand(), rand(), rand()].map((c) => c.toFixed(2)) : [int(256), int(256), int(256)].map(String)) : [];
    if (colour.length && rand() < 0.2) colour.push("1");
    lines.push([String(n), ...idx, ...colour].join(" "));
  }
  if (rand() < 0.2) lines.splice(1 + int(lines.length - 1), 0, "");
  let text = lines.join(br) + (rand() < 0.7 ? br : "");
  // cut or scrambled
  const r = rand();
  if (r < 0.1) text = text.slice(0, int(text.length));
  else if (r < 0.15) {
    const all = text.split(br);
    all.splice(1 + int(all.length - 1), 1);
    text = all.join(br);
  } else if (r < 0.2) text = text.replace(/\d/, pick(["", "x", "9", "-"]));
  return text;
}

const rounds = Number(process.env.OFF_WASM_ROUNDS ?? 1);
for (let k = 0; k < 4000 * rounds; k++) {
  const text = madeUp();
  const r = rand();
  const file = r < 0.85 ? enc(text) : r < 0.9 ? enc(`﻿${text}`) : utf16(text, r < 0.95);
  compare(file, pick(["model", "", "日本 part", "a b"]));
}
check(!firstDiff, `${(4000 * rounds).toLocaleString("en")} made-up files, whole, cut and scrambled, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ----------------------------------------------------------------------------------------------------

const folder = process.env.OFF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/off`;
if (existsSync(folder)) {
  const files = readdirSync(folder).filter((n) => n.endsWith(".off")).sort();
  for (const f of files) compare(readFileSync(join(folder, f)), f);
  check(!firstDiff, `${files.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no OFF sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 200;
  const rows: string[] = [`OFF\n${(n + 1) * (n + 1)} ${n * n * 2} 0`];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) rows.push(`${x / n} ${y / n} ${Math.sin(x / 9) * Math.cos(y / 7)}`);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      rows.push(`3 ${a} ${a + 1} ${a + n + 2} ${x % 2} 0.5 0.25`, `4 ${a} ${a + n + 2} ${a + n + 1} ${a}`);
    }
  const big = enc(rows.join("\n"));
  let t = performance.now();
  const ts = readOffTs(big, "big");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = readOff(big, "big");
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB mesh of ${(n * n * 2).toLocaleString("en")} faces reads the same: TypeScript ${tsMs.toFixed(0)} ms, off.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0), ""]) === NO_WASM && differ(readOff(enc(FIXED[0]!), "cube"), readOffTs(enc(FIXED[0]!), "cube")) === "", "with no module, readOff is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
