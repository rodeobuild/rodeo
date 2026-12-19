// Checks stage.wasm (the Rust in ../rust, module 4: lighting.rs, ops 401 and 402) against lightingDeviceShapes.ts's
// lightingDeviceTs and lightingDeviceSolids.ts's lensHeightTs: the same values to the bit, on seeded made-up devices of
// all five instruments, with 0 to 4 accessories (named, unknown and repeated), labels blank or set, aims over a full turn,
// some drawn by a body, some with a legend. Then 400 lens heights, hanging and standing. Then times the TypeScript against
// the module.
// Run from web/:
//   npx tsx packages/stage/src/lightingDeviceWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { ACCESSORIES, INSTRUMENT_CODE, lightingDevice, lightingDeviceTs, type DeviceBody, type DeviceLabels, type Instrument } from "./lightingDeviceShapes.ts";
import { lensHeight, lensHeightTs } from "./lightingDeviceSolids.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const HANDED: symbol = Symbol("handed");
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const r = prng(20261220);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const INSTRUMENTS: Instrument[] = ["ellipsoidal", "fresnel", "par", "moving", "wash"];
const WORDS = ["", "  ", "Front", "Key light", "12", "3A", "Bar 2 - spot", "Ünïcode", "LX1, LX2"];

/** The accessories' places in ACCESSORIES for a set of names, as stage.wasm takes them. */
const placesOf = (names: readonly string[]): number[] => names.flatMap((n) => {
  const i = ACCESSORIES.findIndex((x) => x.name === n);
  return i < 0 ? [] : [i];
});

const ACC_NAMES = [...ACCESSORIES.map((a) => a.name), "Not A Real Accessory"];

for (let i = 0; i < 1200; i++) {
  const type = pick(INSTRUMENTS);
  const factor = 0.3 + r() * 2.7;
  const aim = (r() * 2 - 1) * Math.PI * 1.5;
  const accNames = Array.from({ length: Math.floor(r() * 5) }, () => pick(ACC_NAMES));
  const labels: DeviceLabels = {
    channel: pick(WORDS),
    unit: pick(WORDS),
    color: pick(WORDS),
    purpose: pick(WORDS),
    accessories: r() < 0.3 ? undefined : accNames,
  };
  const textSize = 40 + r() * 360;
  const body: DeviceBody | undefined = r() < 0.1 ? { front: -r() * 400, back: r() * 400, half: 50 + r() * 300 } : undefined;
  const legend = r() < 0.05 ? { items: [], nonRotating: r() < 0.5 } : undefined;
  cases++;
  const raw = strictOr(401, [INSTRUMENT_CODE[type], factor, aim, placesOf(labels.accessories ?? [])]);
  if (raw === HANDED) handed++;
  const want = lightingDeviceTs(type, factor, labels, textSize, aim, body, legend);
  const got = lightingDevice(type, factor, labels, textSize, aim, body, legend);
  if (want.outlines.length + want.circles.length > 0) nonEmpty++;
  check(same(got, want), `lightingDevice ${i} (${type}, aim ${aim.toFixed(3)})`);
}

for (let i = 0; i < 400; i++) {
  const glyph = pick(INSTRUMENTS);
  const factor = 0.3 + r() * 2.7;
  const height = r() * 4000;
  cases++;
  const raw = strictOr(402, [INSTRUMENT_CODE[glyph], factor, height]);
  if (raw === HANDED) handed++;
  const want = lensHeightTs(glyph, factor, height);
  const got = lensHeight(glyph, factor, height);
  check(same(got, want), `lensHeight ${i} (${glyph}, height ${height.toFixed(1)})`);
}
check(handed === 0, `no case handed to the TypeScript (${handed})`);

// timing: a device with three accessories, and a lens height, best of three runs
function perCall(f: () => unknown, iterations: number): number {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) f();
    best = Math.min(best, (performance.now() - t0) / iterations);
  }
  return best;
}
const timedLabels: DeviceLabels = { channel: "12", unit: "3A", color: "R27", purpose: "Key", accessories: ["Barn Doors", "Iris", "C-Clamp"] };
const devTs = perCall(() => lightingDeviceTs("ellipsoidal", 1, timedLabels, 120, 0.7), 2000);
const devMod = perCall(() => lightingDevice("ellipsoidal", 1, timedLabels, 120, 0.7), 2000);
const lensTs = perCall(() => lensHeightTs("moving", 1.2, 3000), 20000);
const lensMod = perCall(() => lensHeight("moving", 1.2, 3000), 20000);
console.log(`time lightingDevice (ellipsoidal, 3 accessories, labels): TypeScript ${devTs.toFixed(4)} ms, module ${devMod.toFixed(4)} ms`);
console.log(`time lensHeight: TypeScript ${lensTs.toFixed(5)} ms, module ${lensMod.toFixed(5)} ms`);

console.log(`lighting devices: ${cases} cases (devices and lens heights), ${nonEmpty} devices with outlines or circles, ${handed} handed, ${failures} failures`);
if (failures > 0) process.exitCode = 1;
