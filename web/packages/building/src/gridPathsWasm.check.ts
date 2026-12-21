// Checks building.wasm's ops 802 to 806 (rust/src/grid_line.rs, module 8: nextGridLabel, offsetPath, radialPath, sideOf,
// turnedPath) against gridLineShapes.ts's TypeScript bodies to the bit, on seeded made-up input: labels of digits, letters of
// either case, points, dashes, spaces and non-ASCII characters (an astral one too), skip lists with letters, digits and blanks;
// paths of repeated points, one point, a zero-length line, NaN and very large coordinates, offsets of either sign; radial
// centres on the start and points behind the line. The routed functions run with the module strict (a hand-off or a trap
// throws), against the TypeScript bodies with the module handed back. Then times the TypeScript against the module on a
// typical case. Run from web/:
//   npx tsx packages/building/src/gridPathsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { nextGridLabel, nextGridLabelTs, offsetPath, offsetPathTs, radialPath, radialPathTs, sideOf, sideOfTs, turnedPath, turnedPathTs } from "./gridLineShapes.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const realCall = wasm.call;
// the fast lane (wasm.fast / fastNumber) is strict too while the routed functions run: nextGridLabel, offsetPath and sideOf
// are on it, so a hand-off there must fail as the general call's would
const realFast = wasm.fast;
const realFastNumber = wasm.fastNumber;
// nextGridLabel's answer comes through fastInto (kept buffers), so that is strict too
const realFastInto = wasm.fastInto;
function strictOn(): void {
  (wasm as unknown as { call: unknown }).call = (op: number, input: unknown) => wasm.strict(op, input);
  (wasm as unknown as { fast: unknown }).fast = (op: number, input: ArrayLike<number>) => realFast.call(wasm, op, input, true);
  (wasm as unknown as { fastNumber: unknown }).fastNumber = (op: number, input: ArrayLike<number>) => realFastNumber.call(wasm, op, input, true);
  (wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array) => realFastInto.call(wasm, op, input, out, true);
}
function strictOff(): void {
  (wasm as unknown as { call: unknown }).call = realCall;
  (wasm as unknown as { fast: unknown }).fast = realFast;
  (wasm as unknown as { fastNumber: unknown }).fastNumber = realFastNumber;
  (wasm as unknown as { fastInto: unknown }).fastInto = realFastInto;
}
function strictly<T>(f: () => T): T {
  strictOn();
  try {
    return f();
  } finally {
    strictOff();
  }
}

/** The TypeScript alone: the module handed back for the call, then taken again. */
async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

const pt = (x: number, y: number): Pt => ({ x, y });
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

const ALPHABET = ["0", "1", "5", "9", "A", "B", "Z", "a", "m", "z", ".", " ", "-", "é", "Ω", "😀", "I", "O", "x"];

function randomLabel(r: () => number): string {
  const n = Math.floor(r() * 7);
  let s = "";
  for (let i = 0; i < n; i++) s += pick(r, ALPHABET);
  return s;
}

function randomSkip(r: () => number): string {
  const n = Math.floor(r() * 4);
  let s = "";
  for (let i = 0; i < n; i++) s += pick(r, ["I", "O", "1", " ", "\t", "é", "😀", "x", "Z"]);
  return s;
}

function randomPath(r: () => number): Pt[] {
  const k = r();
  if (k < 0.05) return [];
  if (k < 0.1) return [pt(r() * 100, r() * 100)];
  const n = 2 + Math.floor(r() * 5);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && r() < 0.2) out.push(out[i - 1]);
    else if (r() < 0.03) out.push(pt(NaN, r()));
    else if (r() < 0.02) out.push(pt(1e12 * (r() - 0.5), 1e12 * r()));
    else out.push(pt((r() - 0.5) * 8000, (r() - 0.5) * 8000));
  }
  return out;
}

// ---- nextGridLabel ----
for (let k = 0; k < 3000; k++) {
  const r = prng(60100 + k);
  const label = randomLabel(r);
  const skip = randomSkip(r);
  const ts = await tsOnly(() => nextGridLabelTs(label, skip));
  const mod = strictly(() => nextGridLabel(label, skip));
  cases++;
  check(ts === mod, `nextGridLabel ${k}: ${JSON.stringify(label)} skip ${JSON.stringify(skip)}: ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)}`);
}
// the sequence Vectorworks gives
check(strictly(() => nextGridLabel("1")) === "2" && strictly(() => nextGridLabel("A")) === "B" && strictly(() => nextGridLabel("Z")) === "AA" && strictly(() => nextGridLabel("A1.9")) === "A2.0", "nextGridLabel steps 1 to 2, A to B, Z to AA, A1.9 to A2.0");

// ---- offsetPath ----
// where the TypeScript throws (a segment that has no length, a NaN offset), the routed call must throw too
for (let k = 0; k < 2500; k++) {
  const r = prng(61100 + k);
  const path = randomPath(r);
  const by = r() < 0.05 ? NaN : (r() - 0.5) * 2000;
  let ts: Pt[] | null = null;
  let tsThrew = false;
  try {
    ts = await tsOnly(() => offsetPathTs(path, by));
  } catch {
    tsThrew = true;
  }
  let mod: Pt[] | null = null;
  let modThrew = false;
  try {
    mod = strictly(() => offsetPath(path, by));
  } catch {
    modThrew = true;
  }
  cases++;
  if (tsThrew || modThrew) check(tsThrew && modThrew, `offsetPath ${k}: the TypeScript ${tsThrew ? "throws" : "answers"}, the module ${modThrew ? "throws" : "answers"}`);
  else check(same(ts, mod), `offsetPath ${k} differs: ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)}`);
}

// ---- radialPath ----
for (let k = 0; k < 2500; k++) {
  const r = prng(62100 + k);
  const c = r() < 0.1 ? pt(0, 0) : pt((r() - 0.5) * 6000, (r() - 0.5) * 6000);
  const s = r() < 0.1 ? c : pt((r() - 0.5) * 6000, (r() - 0.5) * 6000);
  const to = r() < 0.1 ? s : pt((r() - 0.5) * 9000, (r() - 0.5) * 9000);
  const ts = await tsOnly(() => radialPathTs(c, s, to));
  const mod = strictly(() => radialPath(c, s, to));
  cases++;
  check(same(ts, mod), `radialPath ${k} differs: ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)}`);
}

// ---- sideOf ----
for (let k = 0; k < 2500; k++) {
  const r = prng(63100 + k);
  const path = randomPath(r);
  const p = r() < 0.05 ? pt(NaN, 0) : pt((r() - 0.5) * 9000, (r() - 0.5) * 9000);
  const ts = await tsOnly(() => sideOfTs(path, p));
  const mod = strictly(() => sideOf(path, p));
  cases++;
  check(Object.is(ts, mod), `sideOf ${k} differs: ts ${ts}, module ${mod}`);
}

// ---- turnedPath ----
for (let k = 0; k < 2500; k++) {
  const r = prng(64100 + k);
  const path = randomPath(r);
  const centre = pt((r() - 0.5) * 6000, (r() - 0.5) * 6000);
  const angle = r() < 0.1 ? 0 : (r() - 0.5) * 12;
  const ts = await tsOnly(() => turnedPathTs(path, centre, angle));
  const mod = strictly(() => turnedPath(path, centre, angle));
  cases++;
  check(same(ts, mod), `turnedPath ${k} differs`);
}

// timing: a cornered grid line of four points, TypeScript then module, warm
function time(label: string, f: () => unknown, reps: number): number {
  for (let i = 0; i < 1000; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  const per = ((performance.now() - t0) * 1000) / reps;
  console.log(`  ${label}: ${per.toFixed(3)} µs per call`);
  return per;
}
{
  const path = [pt(0, 0), pt(4000, 0), pt(4000, 3000), pt(9000, 3000)];
  console.log("a cornered grid line of four points");
  const tsO = await tsOnly(() => time("offsetPath TypeScript", () => offsetPathTs(path, 300), 50000));
  const modO = time("offsetPath module", () => strictly(() => offsetPath(path, 300)), 50000);
  const tsN = await tsOnly(() => time("nextGridLabel TypeScript", () => nextGridLabelTs("A12", "IO"), 50000));
  const modN = time("nextGridLabel module", () => strictly(() => nextGridLabel("A12", "IO")), 50000);
  const tsS = await tsOnly(() => time("sideOf TypeScript", () => sideOfTs(path, pt(100, 50)), 50000));
  const modS = time("sideOf module", () => strictly(() => sideOf(path, pt(100, 50))), 50000);
  console.log(`  ratios (module / TypeScript): offsetPath ${(modO / tsO).toFixed(2)}, nextGridLabel ${(modN / tsN).toFixed(2)}, sideOf ${(modS / tsS).toFixed(2)}`);
}

console.log(`${cases} inputs compared, ${failures} differences`);
if (failures) process.exit(1);
