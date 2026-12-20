// Holds rodeo-format's number printing (js::push_num, num_text.rs and ryu.rs: what every writer's numbers go through)
// to JavaScript's String(n), byte for byte. Run from web/:
//   npx tsx packages/format/src/floatPrint.check.ts
// It builds the probe crate (../rust/probe) to WebAssembly, as wasm.check.ts does, then compares the module's text of
// every number with String(n) on:
// - the edges: 0, -0, NaN, ±Infinity, subnormals, MIN_VALUE and MAX_VALUE, around 1e21 and 1e-6 / 1e-7 (where the
//   layout changes), every power of 2 and of 10 with the doubles either side, around 2^53, 2^47 and 1.4e14 (where
//   num_text.rs's ways change), whole numbers around each 10^k, 15, 16 and 17 significant digits, every sign;
// - ten million doubles from random bits (NaN and Infinity among them);
// - ten million CAD-like numbers: random whole numbers of 1 to 12 digits over 10^k, k from 0 to 6, scaled by 10^m
//   (m from -8 to 8) a quarter of the time, each sign;
// - a million float32 values (what PLY, glTF and STL writers print);
// - js::push_decimal (probe op 48: n × 10^-places, the fraction's trailing zeros off, what the DXF writer prints) against
//   the digits of n, on 0 to 6 places, each sign, the edges and 400,000 random n below 10^15 each;
// then times a million numbers of each kind printed in the module (a loop inside it, only the length crossing back)
// against String(n) in V8, warm. Zero differences, or it fails. FLOAT_PRINT_RANDOM sets the random counts (default
// ten million each).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { wasmSlot } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const packages = fileURLToPath(new URL("../../", import.meta.url));
const env = { ...process.env, PATH: `${homedir()}/.cargo/bin:${process.env.PATH}` };
execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "-p", "rodeo-format-probe", "--quiet"], { cwd: packages, env, stdio: "inherit" });
const slot = wasmSlot();
await slot.use(readFileSync(`${packages}target/wasm32-unknown-unknown/release/rodeo_format_probe.wasm`));

let seed = 20261214;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const view = new DataView(new ArrayBuffer(8));
const bitsOf = (v: number): bigint => (view.setFloat64(0, v), view.getBigUint64(0));
const fromBits = (b: bigint): number => (view.setBigUint64(0, BigInt.asUintN(64, b)), view.getFloat64(0));
/** a double from random bits: any of them */
function anyDouble(): number {
  view.setUint32(0, (rand() * 2 ** 32) >>> 0);
  view.setUint32(4, (rand() * 2 ** 32) >>> 0);
  return view.getFloat64(0);
}
/** v and the doubles `reach` steps either side of it (by bits, so across 0 and into subnormals as the bits go) */
function around(v: number, reach = 2): number[] {
  const b = bitsOf(v);
  const out: number[] = [];
  for (let k = -reach; k <= reach; k++) out.push(fromBits(b + BigInt(k)));
  return out;
}

/** Compares the module's push_num (probe op 41: the texts joined by "|") with String(n) on xs, a chunk at a time. */
function compare(what: string, xs: number[]): void {
  const CHUNK = 500_000;
  const bad: string[] = [];
  for (let at = 0; at < xs.length && bad.length < 10; at += CHUNK) {
    const part = xs.slice(at, at + CHUNK);
    const got = slot.strict(41, part) as string;
    const want = part.map(String).join("|");
    if (got === want) continue;
    const gotParts = got.split("|");
    for (let i = 0; i < part.length && bad.length < 10; i++) {
      if (gotParts[i] !== String(part[i])) bad.push(`${String(part[i])} (bits ${bitsOf(part[i]!).toString(16)}) as ${JSON.stringify(gotParts[i])}`);
    }
  }
  check(!bad.length, `${what}: String(n) (${xs.length.toLocaleString("en")} numbers)${bad.length ? `: ${bad.join("; ")}` : ""}`);
}

// ---- the edges ------------------------------------------------------------------------------------------------------

{
  const edges: number[] = [0, -0, NaN, -NaN, Infinity, -Infinity, fromBits(0x7ff8000000000001n), fromBits(0xfff0000000000001n)];
  edges.push(Number.MIN_VALUE, Number.MAX_VALUE, Number.EPSILON, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER);
  edges.push(...around(Number.MIN_VALUE, 40), ...around(Number.MAX_VALUE, 40));
  // subnormals: the largest, the smallest normal, and random ones of every width
  edges.push(...around(2.2250738585072014e-308, 40));
  for (let w = 1; w <= 52; w++) for (let k = 0; k < 40; k++) edges.push(fromBits(BigInt(Math.floor(rand() * 2 ** w)) | (1n << BigInt(w - 1))));
  // where the layout changes: 1e21, 1e-6, 1e-7
  for (const v of [1e21, 1e-6, 1e-7, 1e20, 1e22, 999999999999999900000, 1e21 - 65536, 9.999999e-7, 9.999999999999999e-7, 1.0000000000000001e-7, 0.000001, 0.0000012345678901234567]) edges.push(...around(v, 30));
  // every power of 2 and of 10 the doubles hold, with the doubles either side
  for (let e = -1074; e <= 1023; e++) edges.push(...around(2 ** e, 2));
  for (let e = -323; e <= 308; e++) edges.push(...around(Number(`1e${e}`), 3));
  // where num_text.rs's ways change: 2^53 (whole numbers), 2^47 and 1.4e14 (short decimals), and the short-decimal
  // limit of 2^51 for a × 10^P, with a fraction
  for (const v of [2 ** 53, 2 ** 52, 2 ** 51, 2 ** 50, 2 ** 47, 1.4e14, 2 ** 47 + 0.5, 1.4e14 + 0.5, 2 ** 46 + 0.25]) edges.push(...around(v, 40));
  for (let e = 0; e <= 70; e++) for (const f of [1, 1.5, 1.1, 1.9999999999999998]) edges.push(...around(f * 2 ** (e - 20), 2));
  // whole numbers around each 10^k, and 10^k's neighbours of few digits
  for (let k = 0; k <= 22; k++) {
    const p = 10 ** k;
    for (let d = -3; d <= 3; d++) edges.push(p + d, p * (1 + d / 1000), (p + d) / 10 ** 7);
  }
  // 15, 16 and 17 significant digits, at many magnitudes
  for (let k = 0; k < 20_000; k++) {
    const digits = 15 + (k % 3);
    let s = String(1 + int(9));
    for (let i = 1; i < digits; i++) s += String(int(10));
    edges.push(Number(`${s}e${int(60) - 40}`));
  }
  // halves, quarters and thirds, and the old checks' specials
  for (let k = -2000; k <= 2000; k++) edges.push(k / 2, k / 4, k / 3, k / 8 + 1e-9, k / 1024);
  edges.push(0.1, 0.2, 0.3, 0.1 + 0.2, 1 / 3, 2 / 3, 1.005, 1.45, 8.345, 10.235, 123.456, 1e100, 1.2e-100, 123e-20, 2 ** 31, 2 ** 32 + 0.5, 4294967295.5);
  const all = [...edges, ...edges.map((v) => -v)];
  compare("the edges", all);
}

// ---- random ---------------------------------------------------------------------------------------------------------

const RANDOM = Number(process.env.FLOAT_PRINT_RANDOM ?? 10_000_000);
{
  const t = performance.now();
  const xs: number[] = [];
  for (let i = 0; i < RANDOM; i++) xs.push(anyDouble());
  compare("doubles from random bits", xs);
  console.log(`     ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
{
  const t = performance.now();
  const xs: number[] = [];
  for (let i = 0; i < RANDOM; i++) {
    const whole = Math.floor(rand() * 10 ** (1 + int(12)));
    let v = whole / 10 ** int(7);
    if (rand() < 0.25) v *= 10 ** (int(17) - 8);
    xs.push(rand() < 0.5 ? -v : v);
  }
  compare("CAD-like decimals", xs);
  console.log(`     ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
{
  const xs: number[] = [];
  for (let i = 0; i < 1_000_000; i++) xs.push(Math.fround(i % 2 ? (rand() - 0.5) * 10 ** (int(12) - 4) : anyDouble()));
  compare("float32 values", xs);
}

// ---- push_decimal: n × 10^-places, the fraction's trailing zeros off (the DXF writer's numbers) -----------------------

{
  /** what push_decimal writes, from the digits (BigInt, no rounding) */
  const want = (n: number, places: number, negative: boolean): string => {
    const s = BigInt(n).toString().padStart(places + 1, "0");
    const whole = s.slice(0, s.length - places);
    const frac = s.slice(s.length - places).replace(/0+$/, "");
    return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
  };
  for (const places of [0, 1, 2, 3, 6]) {
    for (const negative of [false, true]) {
      const ns: number[] = [0, 1, 9, 10, 99, 100, 999_999, 1_000_000, 1_000_001, 10 ** 15 - 1, 2 ** 40, 2 ** 40 - 1];
      for (let k = 0; k <= 15; k++) ns.push(10 ** k, 10 ** k - 1, 10 ** k + 1, 5 * 10 ** k, 10 ** k * 123);
      for (let i = 0; i < 400_000; i++) ns.push(Math.floor(rand() * 10 ** (1 + int(15))));
      const xs = ns.filter((n) => n < 10 ** 15);
      const got = (slot.strict(48, [xs, places, negative ? 1 : 0]) as string).split("|");
      const bad = xs.filter((n, i) => got[i] !== want(n, places, negative)).slice(0, 10);
      check(!bad.length, `push_decimal, ${places} places${negative ? ", negative" : ""} (${xs.length.toLocaleString("en")} numbers)${bad.length ? `: ${bad.map((n) => `${n} as ${got[xs.indexOf(n)]}`).join("; ")}` : ""}`);
    }
  }
}

// ---- timing ---------------------------------------------------------------------------------------------------------

{
  const N = 1_000_000;
  const kinds: Record<string, () => number> = {
    "whole numbers": () => int(2_000_001) - 1_000_000,
    "CAD decimals (k ≤ 6 places)": () => (int(20_000_001) - 10_000_000) / 10 ** int(7),
    "three places": () => (int(2_000_001) - 1_000_000) / 1000,
    float32: () => Math.fround((rand() - 0.5) * 2000),
    "random digits": () => (rand() - 0.5) * 2000,
    "random bits": () => {
      let v: number;
      do v = anyDouble();
      while (!Number.isFinite(v));
      return v;
    },
  };
  console.log("     a million numbers printed, warm (best of 5): V8's String(n) | the module's push_num");
  for (const [name, make] of Object.entries(kinds)) {
    const xs = Array.from({ length: N }, make);
    // V8 the faster of two ways (one text grown, or the texts' lengths summed), each the best of 5
    let v8 = Infinity;
    for (let k = 0; k < 5; k++) {
      let t = performance.now();
      let s = "";
      for (let i = 0; i < N; i++) {
        s += String(xs[i]);
        s += " ";
      }
      if (s.length < N) throw new Error("short");
      v8 = Math.min(v8, performance.now() - t);
      t = performance.now();
      let n = 0;
      for (let i = 0; i < N; i++) n += String(xs[i]).length + 1;
      if (n < N) throw new Error("short");
      v8 = Math.min(v8, performance.now() - t);
    }
    // in the module: six rounds less one, so the numbers' crossing is left out
    const time = (reps: number): number => {
      let best = Infinity;
      for (let k = 0; k < 5; k++) {
        const t = performance.now();
        slot.strict(47, [xs, reps]);
        best = Math.min(best, performance.now() - t);
      }
      return best;
    };
    time(1);
    const module = (time(6) - time(1)) / 5;
    console.log(`     ${name.padEnd(28)} ${v8.toFixed(1).padStart(6)} ms | ${module.toFixed(1).padStart(6)} ms`);
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
