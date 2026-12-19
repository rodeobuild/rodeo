// Checks building.wasm (the Rust in ../rust/src/speaker.rs, module 13, op 1305 speaker) against mepShapes.ts's TypeScript
// body (speakerTs): the same problem string or the same plan to the bit, on seeded made-up speakers. Most inputs are valid
// (box and ceiling speakers within the ranges the tool offers, with and without dispersion, flipped, asymmetric, tilted); a
// smaller set is invalid (a grill or face of 0, a back larger than the front, a dispersion angle over 90, a throw of 0, a
// listening height above the elevation, a tilt out of range, a field that is not a number or a flag, a missing field).
// Invalid inputs the module hands over must give the TypeScript's answer (or its throw). Then checks the routed export and
// times the TypeScript against the module for a typical speaker. Run from web/:
//   npx tsx packages/building/src/speakerWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { speaker, speakerPlanOf, speakerTs, type Speaker } from "./mepShapes.ts";

let failures = 0;
let valid = 0;
let nonEmpty = 0;
let problems = 0;
let handed = 0;
let refused = 0;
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

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const rand = prng(0x1305);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const round = (x: number): number => Math.round(x * 10) / 10;

const TILTS = [0, 90, -90, 45, -30, 12.5, 60, -75];

/** A valid speaker: a box (or a ceiling grill) within the tool's ranges, mostly with dispersion. */
function validSpeaker(): Speaker {
  const ceiling = rand() < 0.3;
  const frontWidth = round(between(120, 900));
  const frontHeight = round(between(120, 700));
  const backWidth = rand() < 0.3 ? 0 : round(between(60, frontWidth));
  const backHeight = rand() < 0.3 ? 0 : round(between(60, frontHeight));
  const elevation = round(between(1500, 6000));
  const listening = round(between(500, elevation - 50));
  const asymmetric = rand() < 0.4;
  return {
    ceiling,
    frontWidth,
    frontHeight,
    backWidth,
    backHeight,
    depth: round(between(60, 500)),
    grill: round(between(100, 600)),
    cutout: rand() < 0.5 ? 0 : round(between(60, 700)),
    flip: rand() < 0.2,
    asymmetric,
    horizFull: round(between(10, 180)),
    horizLeft: round(between(5, 90)),
    horizRight: round(between(5, 90)),
    vertical: round(between(5, 180)),
    throwDistance: round(between(500, 30000)),
    elevation,
    listening,
    tilt: rand() < 0.4 ? pick(TILTS) : round(between(-90, 90)),
    dispersion: rand() < 0.85,
  };
}

/** One speaker's check: the module against the TypeScript body, then the routed export. */
function checkOne(name: string, s: unknown, isValid: boolean): void {
  const tsOut = tsOr(() => speakerTs(s as Speaker));
  const raw = strictOr(1305, [s]);
  if (raw === HANDED) {
    handed++;
    const routed = tsOr(() => speaker(s as Speaker));
    check(same(routed, tsOut), `${name}: handed input gives the TypeScript's answer`);
    if (tsOut === undefined) refused++;
    return;
  }
  check(tsOut !== undefined, `${name}: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) {
    refused++;
    return;
  }
  if (typeof tsOut === "string") {
    if (isValid) check(false, `${name}: a valid speaker was refused: ${tsOut}`);
    problems++;
    check(raw === tsOut, `${name}: module gives the same problem`);
  } else {
    if (isValid) {
      valid++;
      if (tsOut.outlines.length + tsOut.lines.length + tsOut.zone.length + tsOut.hidden.length + tsOut.circles.length > 0) nonEmpty++;
    }
    check(typeof raw === "object" && raw !== null && same(speakerPlanOf(raw as never), tsOut), `${name}: module agrees with the TypeScript body`);
  }
  check(same(tsOr(() => speaker(s as Speaker)), tsOut), `${name}: routed export agrees with the TypeScript body`);
}

const N_VALID = 2000;
const N_INVALID = 200;

for (let i = 0; i < N_VALID; i++) checkOne("speaker", validSpeaker(), true);

for (let i = 0; i < N_INVALID; i++) {
  const s = validSpeaker();
  const k = i % 10;
  if (k === 0) checkOne("speaker", { ...s, ceiling: true, grill: 0 }, false);
  else if (k === 1) checkOne("speaker", { ...s, ceiling: false, frontWidth: 0 }, false);
  else if (k === 2) checkOne("speaker", { ...s, ceiling: false, backWidth: s.frontWidth + 10 }, false);
  else if (k === 3) checkOne("speaker", { ...s, dispersion: true, asymmetric: false, horizFull: 200 }, false);
  else if (k === 4) checkOne("speaker", { ...s, dispersion: true, throwDistance: 0 }, false);
  else if (k === 5) checkOne("speaker", { ...s, dispersion: true, elevation: 1000, listening: 1200 }, false);
  else if (k === 6) checkOne("speaker", { ...s, dispersion: true, tilt: 100 }, false);
  else if (k === 7) checkOne("speaker", { ...s, frontHeight: "300" as unknown as number }, false);
  else if (k === 8) checkOne("speaker", { ...s, flip: 1 as unknown as boolean }, false);
  else {
    const { throwDistance: _omit, ...rest } = s;
    checkOne("speaker", rest, false);
  }
}

// the routed export on a typical speaker: a box with dispersion, and a ceiling grill
const TYPICAL_BOX: Speaker = {
  ceiling: false,
  frontWidth: 300,
  frontHeight: 200,
  backWidth: 200,
  backHeight: 150,
  depth: 150,
  grill: 0,
  cutout: 0,
  flip: false,
  asymmetric: false,
  horizFull: 90,
  horizLeft: 45,
  horizRight: 45,
  vertical: 60,
  throwDistance: 5000,
  elevation: 2500,
  listening: 1200,
  tilt: 30,
  dispersion: true,
};
const TYPICAL_CEILING: Speaker = { ...TYPICAL_BOX, ceiling: true, grill: 200, cutout: 260, tilt: 0 };
for (const [name, s] of [
  ["box", TYPICAL_BOX],
  ["ceiling", TYPICAL_CEILING],
] as const) {
  check(same(speaker(s), speakerTs(s)), `${name}: typical routed equals TypeScript`);
}

function time(label: string, f: () => unknown, n: number): void {
  for (let i = 0; i < 200; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
}
for (const [name, s] of [
  ["speaker box", TYPICAL_BOX],
  ["speaker ceiling", TYPICAL_CEILING],
] as const) {
  time(`${name}, TypeScript`, () => speakerTs(s), 5000);
  time(`${name}, module (routed)`, () => speaker(s), 5000);
}

console.log(`speaker: ${valid} valid compared (${nonEmpty} with parts, ${problems} refused with a problem), ${handed} handed (${refused} refused by both), ${failures} failures`);
console.log(failures === 0 ? `speaker: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `speaker: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
