// Checks dxf.wasm (rust/src/lisp_dxf.rs, ops 170 to 175) against the TypeScript bodies of lispDxf.ts (parseCssTs, cssOfTs,
// aciOfTs, exactAciTs, arcAnglesTs, ellipseAxesTs) on the chart's own 255 colours, seeded made-up colours in both hex
// forms and in both cases, text that is no colour (wrong lengths, no #, non-hex, a trailing newline, non-ASCII, empty),
// index colours from 0 to 256 and not whole (1.5, -0, NaN, Infinity, 1e300), and angles and radii seeded from negative
// and full sweeps, zero, and non-finite values. Every value must match to the bit (Object.is). Each routed call runs
// strict, so a trap or a hand-off fails. Run from web/:
//   node --expose-gc --import tsx packages/dxf/src/lispDxfWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure dxf.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  aciOf,
  aciOfTs,
  arcAngles,
  arcAnglesTs,
  cssOf,
  cssOfTs,
  ellipseAxes,
  ellipseAxesTs,
  exactAci,
  exactAciTs,
  parseCss,
  parseCssTs,
} from "./lispDxf.ts";

let failures = 0;
let checks = 0;
function check(ok: boolean, what: string): void {
  checks++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "dxf.wasm starts");
console.log(`dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 170 && op <= 175) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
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

const rng = prng(20261221);
const hex2 = (n: number): string => n.toString(16).padStart(2, "0");
const rgbText = (r: number, g: number, b: number, upper: boolean): string => {
  const s = "#" + hex2(r) + hex2(g) + hex2(b);
  return upper ? s.toUpperCase() : s;
};

/** The results agree to the bit: numbers by Object.is (so -0 and NaN count), arrays and objects element by element. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

// the chart's own colours, both ways
const chart: string[] = [];
for (let i = 1; i <= 255; i++) chart.push(cssOfTs(i) ?? "");
let colours = 0;
for (let i = 1; i <= 255; i++) {
  check(same(cssOf(i), cssOfTs(i)), `cssOf ${i}`);
  check(same(parseCss(chart[i - 1] ?? ""), parseCssTs(chart[i - 1] ?? "")), `parseCss chart ${i}`);
  check(same(aciOf(chart[i - 1] ?? ""), aciOfTs(chart[i - 1] ?? "")), `aciOf chart ${i}`);
  check(same(exactAci(chart[i - 1] ?? ""), exactAciTs(chart[i - 1] ?? "")), `exactAci chart ${i}`);
  colours++;
}

// index colours that are not one
for (const x of [0, 256, -1, 1.5, -0, NaN, Infinity, -Infinity, 1e300, 7.000001, 255.9999]) {
  check(same(cssOf(x), cssOfTs(x)), `cssOf odd ${x}`);
}

// seeded colours, hex in both cases and in the short form, and the text that is no colour
for (let c = 0; c < 20000; c++) {
  const r = Math.floor(rng() * 256);
  const g = Math.floor(rng() * 256);
  const b = Math.floor(rng() * 256);
  const upper = rng() < 0.5;
  const text = rgbText(r, g, b, upper);
  check(same(parseCss(text), parseCssTs(text)), `parseCss ${text}`);
  check(same(aciOf(text), aciOfTs(text)), `aciOf ${text}`);
  check(same(exactAci(text), exactAciTs(text)), `exactAci ${text}`);
  colours++;
  const short = "#" + "0123456789abcdef"[r >> 4] + "0123456789abcdef"[g >> 4] + "0123456789abcdef"[b >> 4];
  check(same(parseCss(short), parseCssTs(short)), `parseCss short ${short}`);
  check(same(aciOf(short), aciOfTs(short)), `aciOf short ${short}`);
  colours++;
}
const bad = ["", "#", "#fff0", "#ffff", "#fffffff", "ffffff", "#gggggg", "#12345g", "#abc\n", "#ffffff\n", "#ééé", "#abcdé0", " #ffffff", "#FFFFFF", "#000", "rgb(1,2,3)", "#0000001"];
for (const t of bad) {
  check(same(parseCss(t), parseCssTs(t)), `parseCss bad ${JSON.stringify(t)}`);
  check(same(aciOf(t.toLowerCase()), aciOfTs(t.toLowerCase())), `aciOf bad ${JSON.stringify(t)}`);
  check(same(exactAci(t.toLowerCase()), exactAciTs(t.toLowerCase())), `exactAci bad ${JSON.stringify(t)}`);
}

// angles and radii: negative and full sweeps, zero, and the non-finite values
const angleSamples: number[] = [0, -0, 90, -90, 180, 270, 359.999, 360, -360, 720, 1e6, -1e6, 45.5, NaN, Infinity, -Infinity, 1e-12];
let angles = 0;
for (let c = 0; c < 4000; c++) {
  angleSamples.push((rng() - 0.5) * 1000);
}
for (const s of angleSamples) {
  for (const sw of [360, -360, 90, -90, 0, 359.9999999999, 180, 1e-9, NaN]) {
    check(same(arcAngles(s, sw), arcAnglesTs(s, sw)), `arcAngles ${s} ${sw}`);
    angles++;
  }
}
for (let c = 0; c < 3000; c++) {
  const rx = rng() < 0.1 ? 0 : (rng() - 0.3) * 50;
  const ry = rng() < 0.1 ? 0 : (rng() - 0.3) * 50;
  const s = angleSamples[c % angleSamples.length] ?? 0;
  const sw = rng() < 0.2 ? 360 : rng() < 0.2 ? -360 : (rng() - 0.5) * 720;
  check(same(ellipseAxes(rx, ry, s, sw), ellipseAxesTs(rx, ry, s, sw)), `ellipseAxes ${rx} ${ry} ${s} ${sw}`);
  angles++;
}
for (const [rx, ry] of [[0, 0], [1, 0], [0, 1], [NaN, 1], [1, Infinity], [1e300, 1e-300]] as const) {
  check(same(ellipseAxes(rx, ry, 10, 200), ellipseAxesTs(rx, ry, 10, 200)), `ellipseAxes odd ${rx} ${ry}`);
  angles++;
}

console.log(`${colours} colours, ${angles} angle and ellipse cases, ${checks} checks, ${moduleCalls} module calls, ${failures} failures`);
if (failures > 0) process.exit(1);
