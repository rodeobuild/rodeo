// Checks building.wasm (the Rust in ../rust/src/speaker.rs, module 13, op 1306 speakerArray) against mepShapes.ts's TypeScript
// body (speakerArrayTs): the same problem string or the same plan to the bit, on seeded made-up arrays. Most inputs are valid
// (a bumper, one to three kinds of box with counts that sum to 48 or fewer, with and without dispersion, array angles,
// one or two hoists, guides, a column ID, a few kinds the bumper covers); a smaller set is invalid (a bumper of 0, no box
// hung, a count that is not whole, 49 boxes, a dispersion angle over 180, a throw of 0, a listening height at or above the
// bottom speaker, a column ID that is not a string, a kinds list that is not a list, hoists that are not a number). Invalid
// inputs the module hands over must give the TypeScript's answer (or its throw). Then checks the routed export and times the
// TypeScript against the module for a typical array. Run from web/:
//   npx tsx packages/building/src/speakerArrayWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { speakerArray, speakerArrayTs, speakerPlanOf, type ArraySpeaker, type SpeakerArray } from "./mepShapes.ts";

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

const rand = prng(0x1306);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const round = (x: number): number => Math.round(x * 10) / 10;

const COLUMN_IDS = ["", "   ", "A1", " L-2 ", "Left array", "x".repeat(24), "\tC\n"];
const TILTS = [0, 5, -3, 12.5, 20];

/** One kind of box: a count of 0 to 16, with dimensions that sometimes match the bumper's (to take the dedupe path). */
function kindOf(bumperW: number, bumperD: number, maxCount: number): ArraySpeaker {
  const sameAsBumper = rand() < 0.15;
  return {
    count: Math.floor(rand() * (maxCount + 1)),
    width: sameAsBumper ? bumperW : round(between(200, 700)),
    height: round(between(150, 500)),
    depth: sameAsBumper ? bumperD : round(between(100, 500)),
    horizontal: round(between(10, 170)),
    vertical: round(between(10, 170)),
    splay: rand() < 0.4 ? 0 : round(between(-20, 40)),
  };
}

/** A valid array: bumper and kinds within the tool's ranges, the trim above the boxes and the listening height above the floor below them. */
function validArray(): SpeakerArray {
  const bumperWidth = round(between(300, 900));
  const bumperDepth = round(between(100, 400));
  const kinds = [kindOf(bumperWidth, bumperDepth, 12), kindOf(bumperWidth, bumperDepth, 12), kindOf(bumperWidth, bumperDepth, 12)];
  const boxes = kinds.reduce((n, k) => n + k.count, 0);
  if (boxes > 48) kinds[2] = { ...kinds[2]!, count: 0 };
  // at least one box hangs (a valid array has one)
  if (kinds.every((k) => k.count === 0)) kinds[0] = { ...kinds[0]!, count: 2 };
  const hung = kinds.reduce((h, k) => h + k.count * k.height, 0);
  const bottomGap = round(between(800, 3000));
  const trim = round(hung + bottomGap);
  return {
    columnId: pick(COLUMN_IDS),
    bumperWidth,
    bumperDepth,
    bumperHeight: round(between(0, 300)),
    trim,
    bumperTilt: pick(TILTS),
    kinds,
    listening: round(between(300, bottomGap - 100)),
    throwDistance: round(between(1000, 30000)),
    arrayAngles: rand() < 0.4,
    dispersion: rand() < 0.85,
    hoists: rand() < 0.5 ? 1 : 2,
    guides: rand() < 0.5,
    textHeight: round(between(1, 5)),
  };
}

/** One array's check: the module against the TypeScript body, then the routed export. */
function checkOne(name: string, a: unknown, isValid: boolean): void {
  const tsOut = tsOr(() => speakerArrayTs(a as SpeakerArray));
  const raw = strictOr(1306, [a]);
  if (raw === HANDED) {
    handed++;
    const routed = tsOr(() => speakerArray(a as SpeakerArray));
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
    if (isValid) check(false, `${name}: a valid array was refused: ${tsOut}`);
    problems++;
    check(raw === tsOut, `${name}: module gives the same problem`);
  } else {
    if (isValid) {
      valid++;
      if (tsOut.outlines.length + tsOut.lines.length + tsOut.zone.length + tsOut.hidden.length + tsOut.texts.length > 0) nonEmpty++;
    }
    check(typeof raw === "object" && raw !== null && same(speakerPlanOf(raw as never), tsOut), `${name}: module agrees with the TypeScript body`);
  }
  check(same(tsOr(() => speakerArray(a as SpeakerArray)), tsOut), `${name}: routed export agrees with the TypeScript body`);
}

const N_VALID = 2000;
const N_INVALID = 200;

for (let i = 0; i < N_VALID; i++) checkOne("speakerArray", validArray(), true);

for (let i = 0; i < N_INVALID; i++) {
  const a = validArray();
  const k = i % 10;
  if (k === 0) checkOne("speakerArray", { ...a, bumperWidth: 0 }, false);
  else if (k === 1) checkOne("speakerArray", { ...a, kinds: a.kinds.map((x) => ({ ...x, count: 0 })) }, false);
  else if (k === 2) checkOne("speakerArray", { ...a, kinds: [{ ...a.kinds[0]!, count: 1.5 }, ...a.kinds.slice(1)] }, false);
  else if (k === 3) checkOne("speakerArray", { ...a, kinds: [{ ...a.kinds[0]!, count: 30 }, { ...a.kinds[1]!, count: 19 }, { ...a.kinds[2]!, count: 0 }] }, false);
  else if (k === 4) checkOne("speakerArray", { ...a, dispersion: true, kinds: [{ ...a.kinds[0]!, count: 2, horizontal: 200 }, ...a.kinds.slice(1)] }, false);
  else if (k === 5) checkOne("speakerArray", { ...a, dispersion: true, throwDistance: 0 }, false);
  else if (k === 6) checkOne("speakerArray", { ...a, dispersion: true, listening: a.trim + 10 }, false);
  else if (k === 7) checkOne("speakerArray", { ...a, columnId: 7 as unknown as string }, false);
  else if (k === 8) checkOne("speakerArray", { ...a, kinds: undefined as unknown as ArraySpeaker[] }, false);
  else checkOne("speakerArray", { ...a, hoists: "2" as unknown as 1 | 2 }, false);
}

// the routed export on a typical array: a bumper with two kinds of box below it, dispersion and guides shown
const TYPICAL: SpeakerArray = {
  columnId: "L1",
  bumperWidth: 600,
  bumperDepth: 300,
  bumperHeight: 150,
  trim: 6000,
  bumperTilt: 5,
  kinds: [
    { count: 4, width: 500, height: 400, depth: 350, horizontal: 90, vertical: 30, splay: 6 },
    { count: 3, width: 400, height: 300, depth: 300, horizontal: 60, vertical: 24, splay: 4 },
    { count: 0, width: 300, height: 200, depth: 200, horizontal: 40, vertical: 20, splay: 0 },
  ],
  listening: 1200,
  throwDistance: 12000,
  arrayAngles: false,
  dispersion: true,
  hoists: 2,
  guides: true,
  textHeight: 2.5,
};
check(same(speakerArray(TYPICAL), speakerArrayTs(TYPICAL)), "typical array: routed equals TypeScript");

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
time("speaker array (7 boxes), TypeScript", () => speakerArrayTs(TYPICAL), 3000);
time("speaker array (7 boxes), module (routed)", () => speakerArray(TYPICAL), 3000);

console.log(`speakerArray: ${valid} valid compared (${nonEmpty} with parts, ${problems} refused with a problem), ${handed} handed (${refused} refused by both), ${failures} failures`);
console.log(failures === 0 ? `speakerArray: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `speakerArray: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
