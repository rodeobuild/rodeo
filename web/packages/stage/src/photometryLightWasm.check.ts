// Checks stage.wasm (the Rust in ../rust, module 3: photometry.rs, ops 303 luxOn and 304 coverage) against photometry.ts's
// TypeScript bodies (luxOnTs and coverageTs): the same values to the bit, on seeded made-up lamp sets (0 to 6 lamps, with and
// without focus, beams narrow and wide, field narrower than beam, zero lumens, zero and partial levels, gels by code, hex and
// nothing) and grids of 1 to 40 by 1 to 30 cells. The TypeScript reference is computed with stage.wasm switched off, so it
// is the TypeScript alone. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/photometryLightWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { coverageTs, gelBrightness, luxOnTs, type Photometric, type Point3, type Rect } from "./photometry.ts";
import { GELS } from "./gels.ts";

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
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** One instrument as the module reads it (photometry.ts's lampOf): level times gel brightness, lens, focus, catalogue. */
function wire(f: Photometric, k: number): number[] {
  const fp = f.focus;
  return [k, f.at.x, f.at.y, f.heightMm, fp ? 1 : 0, fp ? fp.x : 0, fp ? fp.y : 0, fp ? fp.z : 0, f.beamDeg, f.fieldDeg, f.lumens];
}

const COLORS = [...GELS.map((g) => g.code), GELS[0].hex, `${GELS[1].code}+${GELS[2].code}`, "#ff8800", "#ffffff", "", "not a colour"];

// The cases, made once: each with its lamps, levels, points and grids.
interface LuxCase {
  readonly lamps: Photometric[];
  readonly levels: Record<string, number>;
  readonly point: Point3;
  readonly normal: Point3;
}
interface CovCase {
  readonly lamps: Photometric[];
  readonly levels: Record<string, number>;
  readonly rect: Rect;
  readonly cols: number;
  readonly rows: number;
  readonly zPlane: number;
}

const lightCases: LuxCase[] = [];
const covCases: CovCase[] = [];
for (let seed = 1; seed <= 1500; seed++) {
  const rand = prng(seed * 7919);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const n = rand() < 0.05 ? 0 : 1 + Math.floor(rand() * 6);
  const levels: Record<string, number> = { "1": rand() < 0.15 ? 0 : rand(), "2": rand(), "3": rand() < 0.5 ? 1 : rand() };
  const lamps: Photometric[] = [];
  for (let i = 0; i < n; i++) {
    const beam = rand() < 0.05 ? 0.2 : r(5, 70);
    const field = rand() < 0.2 ? r(0.5, beam) : r(beam, beam * 2.5);
    lamps.push({
      at: { x: r(-6000, 6000), y: r(-6000, 6000) },
      heightMm: r(0, 9000),
      focus: rand() < 0.8 ? { x: r(-6000, 6000), y: r(-6000, 6000), z: r(-100, 2000) } : null,
      beamDeg: beam,
      fieldDeg: field,
      lumens: rand() < 0.05 ? 0 : r(200, 30000),
      channel: String(1 + Math.floor(rand() * 3)),
      color: COLORS[Math.floor(rand() * COLORS.length)],
    } as unknown as Photometric);
  }
  lightCases.push({
    lamps,
    levels,
    point: { x: r(-6000, 6000), y: r(-6000, 6000), z: rand() < 0.3 ? 0 : r(-100, 2000) },
    normal: rand() < 0.5 ? { x: 0, y: 0, z: 1 } : { x: r(-1, 1), y: r(-1, 1), z: r(-1, 1) },
  });
  const x0 = r(-8000, 0);
  const y0 = r(-8000, 0);
  covCases.push({
    lamps,
    levels,
    rect: rand() < 0.1 ? { x0, y0, x1: x0, y1: y0 } : { x0, y0, x1: r(0, 8000), y1: r(0, 8000) },
    cols: 1 + Math.floor(rand() * 40),
    rows: 1 + Math.floor(rand() * 30),
    zPlane: r(-100, 2000),
  });
}

const levelFor = (levels: Record<string, number>) => (channel: string) => levels[channel] ?? 1;
const wireLamps = (c: LuxCase | CovCase) => c.lamps.map((f) => wire(f, levelFor(c.levels)(f.channel) * gelBrightness(f.color)));

// 1. The TypeScript reference, with stage.wasm off
await wasm.use(null);
const luxWant = lightCases.map((c) => luxOnTs(c.lamps, levelFor(c.levels), c.point, c.normal));
const covWant = covCases.map((c) => coverageTs(c.lamps, levelFor(c.levels), c.rect, c.cols, c.rows, c.zPlane));

// 2. The module, against the reference
await wasm.use(bytes);
lightCases.forEach((c, i) => {
  cases++;
  if (luxWant[i] > 0) nonEmpty++;
  const got = strictOr(303, [wireLamps(c), [c.point.x, c.point.y, c.point.z], [c.normal.x, c.normal.y, c.normal.z]]);
  if (got === HANDED) handed++;
  else check(same(got, luxWant[i]), `luxOn case ${i + 1}`);
});
covCases.forEach((c, i) => {
  cases++;
  const want = covWant[i];
  if (want.lux.some((v) => v > 0)) nonEmpty++;
  const got = strictOr(304, [wireLamps(c), [c.rect.x0, c.rect.y0, c.rect.x1, c.rect.y1], c.cols, c.rows, c.zPlane]) as
    | { cols: number; rows: number; lux: number[]; stats: unknown }
    | symbol;
  if (got === HANDED) handed++;
  else if (typeof got === "symbol") check(false, `coverage case ${i + 1}: no answer`);
  else
    check(
      same(got.cols, want.cols) && same(got.rows, want.rows) && same(got.lux, Array.from(want.lux)) && same(got.stats, want.stats),
      `coverage case ${i + 1}`,
    );
});

// 3. Timing: a six-lamp set, luxOn over 2000 points and a 40 by 40 coverage grid; the TypeScript first (module off), then the module
const timeLamps = lightCases.find((c) => c.lamps.length === 6)!;
const timeCov = covCases.find((c) => c.lamps.length === 6)!;
const timeIt = (f: () => unknown, reps: number): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < reps; n++) f();
  return (performance.now() - t0) / reps;
};
const points: Point3[] = Array.from({ length: 2000 }, (_, i) => ({ x: (i % 40) * 150 - 3000, y: Math.floor(i / 40) * 150 - 3000, z: 0 }));
const runLux = () => points.map((p) => luxOnTs(timeLamps.lamps, levelFor(timeLamps.levels), p, { x: 0, y: 0, z: 1 }));
const runCov = () => coverageTs(timeCov.lamps, levelFor(timeCov.levels), { x0: -4000, y0: -4000, x1: 4000, y1: 4000 }, 40, 40, 0);
await wasm.use(null);
const tsLux = timeIt(runLux, 20);
const tsCov = timeIt(runCov, 20);
await wasm.use(bytes);
const modLuxOne = () => strictOr(303, [wireLamps(timeLamps), [0, 0, 0], [0, 0, 1]]);
const modLux = timeIt(() => points.map((p) => strictOr(303, [wireLamps(timeLamps), [p.x, p.y, p.z], [0, 0, 1]])), 20);
const modCov = timeIt(
  () => strictOr(304, [wireLamps(timeCov), [-4000, -4000, 4000, 4000], 40, 40, 0]),
  20,
);
check(modLuxOne() !== HANDED, "the timing lamp set is not handed");

console.log(`luxOn and coverage: ${cases} cases, ${nonEmpty} non-empty, ${handed} handed, ${failures} failures`);
console.log(
  `timing: luxOn 2000 points TypeScript ${tsLux.toFixed(3)} ms, module (one call per point) ${modLux.toFixed(3)} ms; ` +
    `coverage 40 by 40 TypeScript ${tsCov.toFixed(3)} ms, module ${modCov.toFixed(3)} ms`,
);
if (failures > 0) process.exitCode = 1;
