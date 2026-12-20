// Checks stage.wasm (the Rust in ../rust/src/venue_section.rs, module 51, op 5101) against venueSection.ts's beamsOfTs, on
// seeded made-up instruments: focused and unfocused, lenses on either side of the stage and far off, foci above and below
// the floor, fields from narrow to wide, borders with and without cloth (some cutting the beams, some not), a front-row
// sightline on and off, and numbers that are not finite. Compares the routed beamsOf with beamsOfTs, the same to the bit
// (every point, every border cut, the flags' order), then runs the whole lightingSection with stage.wasm and without it on
// a sample of venues (the same section to the bit, flags included). Counts the module's answers and its hand-offs (through
// wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/venueSectionWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { beamsOf, beamsOfTs, lightingSection, type BeamBorder, type BeamSight, type SectionInput } from "./venueSection.ts";
import { audienceOf, DEFAULT_VENUE } from "./venueShapes.ts";
import type { Fixture } from "./fixture.ts";
import type { Lineset, LinesetKind, VenueInfo } from "./showTypes.ts";
import type { StageFrame } from "./stageFrame.ts";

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

const moduleCalls = new Map<number, number>();
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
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

const rnd = prng(51001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const num = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const TARGET = 1500;
const KINDS: LinesetKind[] = ["border", "electric", "drop", "leg", "truss", "border"];

/** Instruments, borders and a sightline for the beam maths. */
function beamCase(valid: boolean): { fixtures: Fixture[]; borders: BeamBorder[]; frame: StageFrame; sight: BeamSight | null } {
  const frame: StageFrame = { x: num(-3000, 3000), y: num(-3000, 3000), upDeg: pick([90, 0, 45, 180, 270, num(-720, 720)]) };
  const fixtures = Array.from({ length: int(0, 14) }, (_, k) => {
    const focused = chance(0.85);
    const at = { x: num(-9000, 9000), y: num(-9000, 9000) };
    const focus = focused ? { x: at.x + num(-6000, 6000), y: at.y + num(-6000, 6000), z: num(-200, 6000) } : undefined;
    const heightMm = valid ? num(3000, 12000) : pick([NaN, num(0, 3000)]);
    return { id: `i${k}`, at, heightMm, focus, fieldDeg: pick([10, 25, 45, 90, num(1, 120), 0]), unit: chance(0.5) ? int(1, 99) : 0, label: "Fixture", position: pick(["1", "", "Drop"]) } as unknown as Fixture;
  });
  const borders: BeamBorder[] = Array.from({ length: int(0, 4) }, () => {
    const top = num(4000, 16000);
    return { upMm: num(-6000, 9000), topMm: top, bottomMm: chance(0.2) ? top : num(0, top) };
  });
  const sight: BeamSight | null = chance(0.6)
    ? { eye: { x: num(-9000, -1000), y: num(900, 2000) }, over: { x: num(0, 3000), y: num(4000, 9000) } }
    : null;
  // beamsOf is given the focused instruments only (lightingSection filters them)
  return { fixtures: fixtures.filter((f) => f.focus), borders, frame, sight: valid ? sight : pick([null, sight]) };
}

let beamCases = 0;
let beamValid = 0;
let beamsCut = 0;
for (let n = 0; n < 60000 && (beamCases < TARGET || beamValid < 1000); n++) {
  const valid = chance(0.92);
  const c = beamCase(valid);
  beamCases++;
  const before = moduleCalls.get(5101) ?? 0;
  const ts = beamsOfTs(c.frame, c.fixtures, c.borders, c.sight);
  const routed = beamsOf(c.frame, c.fixtures, c.borders, c.sight);
  check(same(routed, ts), `beamsOf ${JSON.stringify([c.frame, c.borders, c.sight, c.fixtures.length])}`);
  check((moduleCalls.get(5101) ?? 0) === before + 1, "beamsOf went to the module");
  if (valid) beamValid++;
  if (ts.some((b) => b.cutBy.length > 0)) beamsCut++;
}

// whole sections: the section with stage.wasm and without it, the same to the bit
const LINE_NAMES = ["1", "2", "3"];
function sectionCase(): SectionInput {
  const kind = pick(["proscenium", "thrust", "arena", "blackbox", "traverse"] as const);
  const spec = { ...DEFAULT_VENUE, kind, stageDepthMm: num(6000, 12000), gridHeightMm: num(12000, 20000) };
  const venue = spec as unknown as VenueInfo;
  const linesets: Lineset[] = Array.from({ length: int(0, 6) }, (_, k) => ({
    id: `l${k}`,
    name: pick(LINE_NAMES),
    upMm: num(-500, 9000),
    battenMm: num(2000, 12000),
    capacityKg: num(0, 1500),
    inTrimMm: num(3000, 16000),
    outTrimMm: num(3000, 16000),
    kind: pick(KINDS),
    hung: "",
    weightKg: num(0, 80),
    clothMm: chance(0.3) ? 0 : num(0, 5000),
  }));
  const frame: StageFrame = { x: num(-1000, 1000), y: num(-1000, 1000), upDeg: pick([90, 45, 0]) };
  const fixtures = Array.from({ length: int(0, 12) }, (_, k) => ({
    id: `f${k}`,
    at: { x: num(-6000, 6000), y: num(-6000, 6000) },
    heightMm: num(3000, 12000),
    focus: chance(0.8) ? { x: num(-8000, 8000), y: num(-8000, 8000), z: num(0, 4000) } : undefined,
    fieldDeg: pick([15, 30, 60]),
    unit: chance(0.5) ? k + 1 : 0,
    label: "PC",
    position: pick(LINE_NAMES),
    weightKg: 3,
  }) as unknown as Fixture);
  return {
    venue,
    audience: audienceOf(spec),
    linesets,
    fixtures,
    frame,
    labelMm: num(150, 400),
    scale: pick([50, 100]),
    format: (mm: number) => `${Math.round(mm)} mm`,
  };
}

let sections = 0;
for (let n = 0; n < 120; n++) {
  const input = sectionCase();
  await wasm.use(null);
  const ts = lightingSection(input);
  await wasm.use(bytes);
  const before = moduleCalls.get(5101) ?? 0;
  const routed = lightingSection(input);
  check(same(routed, ts), `lightingSection ${n}`);
  check((moduleCalls.get(5101) ?? 0) === before + 1, "lightingSection went to the module once");
  sections++;
}

// timings: a proscenium with twelve focused instruments and two borders
const typicalFixtures = Array.from({ length: 12 }, (_, k) => ({ id: `t${k}`, at: { x: k * 400, y: 2000 }, heightMm: 7000, focus: { x: 0, y: 2000 + k * 200, z: 1000 }, fieldDeg: 30, unit: k + 1, label: "PC", position: "1" }) as unknown as Fixture);
const typicalBorders: BeamBorder[] = [
  { upMm: 1000, topMm: 14000, bottomMm: 11000 },
  { upMm: 3000, topMm: 14000, bottomMm: 9000 },
];
const typicalFrame: StageFrame = { x: 0, y: 0, upDeg: 90 };
const typicalSight: BeamSight = { eye: { x: -6000, y: 1100 }, over: { x: 4000, y: 9000 } };
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => beamsOfTs(typicalFrame, typicalFixtures, typicalBorders, typicalSight));
const wasmTime = timeOf(() => beamsOf(typicalFrame, typicalFixtures, typicalBorders, typicalSight));
console.log(`timing, beamsOf (12 instruments, 2 borders): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`beamsOf cases ${beamCases}, valid compared ${beamValid}, with a border cut ${beamsCut}; lightingSection sections compared ${sections}`);
console.log(`module handed ${handed} of ${moduleCalls.get(5101) ?? 0} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
