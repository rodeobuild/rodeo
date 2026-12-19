// Checks stage.wasm (the Rust in ../rust/src/focus_path.rs, module 32, op 3201) against focusTargetsTs in focusPathShapes.ts,
// on seeded made-up inputs: open and closed paths (repeated points, collinear runs, one- and two-point paths, an empty
// path), devices on the path, beside it and past its ends, devices in ties (the same along, the same x) so the order
// breaks ties, all three distributions, and bad numbers (handed to the TypeScript). Compares the routed export with the
// TypeScript body the same to the bit, and counts the module's answers (a call the module hands back is not an answer).
// Then times the TypeScript against the module for a typical object.
// Run from web/:
//   npx tsx packages/stage/src/focusPathWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { focusTargets, focusTargetsTs, type FocusDistribution } from "./focusPathShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// the ones the module answered (not handed back to the TypeScript)
const answers = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  const out = realCall(op, args as never);
  if (out !== NO_WASM) answers.set(op, (answers.get(op) ?? 0) + 1);
  return out;
};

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

/** What a call gives: the targets, or the error it throws. */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

const rnd = prng(0x3201);
const chance = (p: number): boolean => rnd() < p;
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const MODES: FocusDistribution[] = ["closest", "between", "inside"];

/** A coordinate: mostly on a 100 mm grid (so ties happen), sometimes free. */
const coord = (): number => (chance(0.5) ? Math.round((rnd() * 60 - 30) * 10) * 100 : rnd() * 6000 - 3000);

function pathOf(valid: boolean): Pt[] {
  const n = valid ? 2 + Math.floor(rnd() * 5) : Math.floor(rnd() * 3);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) pts.push({ x: coord(), y: coord() });
  if (valid && chance(0.2) && n > 1) pts.push({ ...pts[0]! });
  if (valid && chance(0.2) && n > 1) pts.push({ x: pts[0]!.x, y: pts[0]!.y });
  if (valid && chance(0.1) && n > 0) pts.push({ ...pts[pts.length - 1]! });
  if (!valid && chance(0.4) && n > 0) pts[0] = { x: NaN, y: 0 };
  return pts;
}

function devicesOf(valid: boolean, path: Pt[]): Pt[] {
  const n = valid ? Math.floor(rnd() * 7) : 1 + Math.floor(rnd() * 3);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (path.length > 0 && chance(0.3)) {
      // on the path or beside it
      const q = pick(path);
      out.push({ x: q.x + (chance(0.5) ? 0 : coord() / 50), y: q.y });
    } else if (out.length > 0 && chance(0.2)) {
      // a tie: the same along the path and the same x as another device
      out.push({ ...out[0]! });
    } else {
      out.push({ x: coord(), y: coord() });
    }
  }
  if (!valid && chance(0.3) && out.length > 0) out[0] = { x: 1, y: NaN };
  return out;
}

let valid = 0;
let nonEmpty = 0;
let handed = 0;
let threw = 0;
const CASES = 2000;
for (let c = 0; c < CASES; c++) {
  const isValid = chance(0.9);
  const path = pathOf(isValid);
  const devices = devicesOf(isValid, path);
  const closed = chance(0.4);
  const mode = pick(MODES);
  const before = answers.get(3201) ?? 0;
  const ts = outcome(() => focusTargetsTs(devices, path, closed, mode));
  const routed = outcome(() => focusTargets(devices, path, closed, mode));
  const answered = (answers.get(3201) ?? 0) - before;
  if (!same(routed, ts)) check(false, `case ${c} (${mode}, closed ${closed}, ${path.length} points) differs: ${JSON.stringify(ts).slice(0, 200)}`);
  if (typeof ts === "object" && ts !== null && "threw" in ts) {
    threw++;
    continue;
  }
  if (answered === 0) {
    handed++;
    continue;
  }
  valid++;
  if ((ts as Pt[]).length > 0) nonEmpty++;
}
check(valid >= 1000, `at least 1,000 valid compared (${valid})`);
console.log(`valid compared ${valid.toLocaleString("en")} (non-empty ${nonEmpty.toLocaleString("en")}), handed to the TypeScript ${handed}, TypeScript threw ${threw}, of ${CASES}`);

// named cases: an empty path, one point, a closed square with devices in a row, devices level with each end
const square: Pt[] = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 3000 },
  { x: 0, y: 3000 },
];
const row: Pt[] = [{ x: 500, y: -200 }, { x: 1500, y: -200 }, { x: 2500, y: -200 }, { x: 3500, y: 50 }];
const named: [string, Pt[], Pt[], boolean, FocusDistribution][] = [
  ["empty path", [], row, false, "between"],
  ["one point, closest", [{ x: 7, y: 7 }], row, false, "closest"],
  ["square, closed, evenly between", square, row, true, "between"],
  ["square, open, evenly inside", square, row, false, "inside"],
  ["square, closest", square, row, true, "closest"],
  ["one device evenly between", square, [{ x: 2000, y: 100 }], false, "between"],
  ["no length, evenly inside", [{ x: 1, y: 1 }, { x: 1, y: 1 }], row, false, "inside"],
];
for (const [name, p, devices, closed, mode] of named) {
  const ts = outcome(() => focusTargetsTs(devices, p, closed, mode));
  const routed = outcome(() => focusTargets(devices, p, closed, mode));
  check(same(routed, ts), `named case "${name}" differs`);
  console.log(`named "${name}": ${JSON.stringify(ts).slice(0, 80)}`);
}

// time the TypeScript against the module for a typical object: six devices along a 12 m path, evenly between
const typicalPath: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 12000, y: 1500 },
];
const typicalDevices: Pt[] = Array.from({ length: 6 }, (_, i) => ({ x: i * 1800 + 200, y: 900 - i * 150 }));
{
  const reps = 20000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) focusTargetsTs(typicalDevices, typicalPath, false, "between");
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) focusTargets(typicalDevices, typicalPath, false, "between");
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing six devices along a 12 m path, evenly between (${reps} calls): TypeScript ${tsUs.toFixed(2)} us, module ${wasmUs.toFixed(2)} us`);
  }
}

console.log(failures === 0 ? "focusPathWasm.check: all passed" : `focusPathWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
