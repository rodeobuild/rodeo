// Checks building.wasm's op 2601 (rust/src/curtain_wall.rs, module 26) against curtainWallShapes.ts's TypeScript body (curtainWallGeometryTs):
// the same parts, plan, bay count and width, glass area and frame length to the bit, on seeded made-up walls: every system (stick,
// frameless, sliding, bifold, shopfront), the stick frame on and off, transoms (sorted, cut at doors, some blank and some not
// numbers), panel rows (every bay and row, every kind, some bad text), marks and blanks, lengths from a bay to forty bays. Then the
// walls both bodies refuse (more bays than the bound, and more bifold leaves than the bound) are refused by both (the module by
// handing over). Then times the TypeScript against the module on a typical stick wall and on a sliding wall. Run from web/:
//   npx tsx packages/building/src/curtainWallWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { CURTAIN_BIFOLD, CURTAIN_SYSTEMS, curtainWallGeometryTs, curtainWallGeometryWasm, type CurtainInput } from "./curtainWallShapes.ts";

let failures = 0;
let cases = 0;
let handed = 0;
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

const MATERIALS = ["Aluminium Black", "Aluminium", "Oak", "Steel"];
const COLOURS = ["#2b2b2b", "#c0c0c0", "#8b5a2b"];

/** Made-up panel rows: a bay (or every bay), a row, and a kind, separated by semicolons; sometimes blank or bad. */
function randomPanels(r: () => number, bays: number, rows: number): string {
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const kinds = ["Solid", "Door", "Open"];
  const pieces: string[] = [];
  const count = r() < 0.2 ? 0 : i(1, 5);
  for (let k = 0; k < count; k++) {
    const bay = r() < 0.2 ? "*" : String(i(1, bays));
    pieces.push(`${bay}, ${i(1, rows)} = ${kinds[i(0, 2)]}`);
  }
  if (r() < 0.05) pieces.push("nonsense");
  return pieces.join("; ");
}

/** A made-up wall, mostly valid: every system, the stick frame, transoms, panels, marks and blanks, lengths across their range. */
function randomWall(r: () => number): CurtainInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const pick = <T,>(xs: readonly T[]): T => xs[i(0, xs.length - 1)];
  const length = Math.round(f(300, 12000) / 5) * 5;
  const height = Math.round(f(300, 4000) / 5) * 5;
  const bayWidth = Math.round(f(100, 2000) / 5) * 5;
  const bays = Math.max(1, Math.ceil(length / Math.max(100, bayWidth) - 1e-9));
  const rowCount = i(1, 4);
  const transomList: string[] = [];
  for (let k = 0; k < i(0, 3); k++) transomList.push(String(Math.round(f(100, height)) ));
  const transoms = r() < 0.05 ? "abc" : r() < 0.1 ? "" : transomList.join(", ");
  return {
    system: pick(CURTAIN_SYSTEMS),
    length,
    height,
    bottom: r() < 0.5 ? 0 : Math.round(f(-500, 500)),
    bayWidth,
    transoms,
    mullionWidth: f(30, 120),
    mullionDepth: f(60, 300),
    transomWidth: f(30, 120),
    frame: r() < 0.6,
    glassThk: f(4, 40),
    panels: randomPanels(r, bays, rowCount + 1),
    frameMat: pick(MATERIALS),
    panelMat: pick(MATERIALS),
    frameColor: pick(COLOURS),
    panelColor: pick(COLOURS),
    mark: r() < 0.3 ? "" : r() < 0.5 ? "  Wall A  " : "W" + i(1, 99),
    scale: f(10, 100),
  };
}

for (let k = 0; k < 1200; k++) {
  const input = randomWall(prng(6000 + k));
  const ts = curtainWallGeometryTs(input);
  let mod: ReturnType<typeof curtainWallGeometryWasm>;
  try {
    mod = curtainWallGeometryWasm(input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw err;
  }
  cases++;
  check(same(ts, mod), `wall ${k} differs: ${JSON.stringify(input).slice(0, 300)}`);
}
check(cases >= 1000, `at least 1,000 valid walls compared (${cases})`);

// the walls both bodies refuse: more bays than the bound, and more bifold leaves than the bound (the module hands them over,
// the TypeScript throws)
const refused: CurtainInput[] = [
  { ...randomWall(prng(3)), system: "Stick (Mullions and Transoms)", length: 1000100, bayWidth: 100 },
  { ...randomWall(prng(4)), system: CURTAIN_BIFOLD, length: 8000000, bayWidth: 8000000 },
];
for (const input of refused) {
  let tsRefused = false;
  try {
    curtainWallGeometryTs(input);
  } catch {
    tsRefused = true;
  }
  let modHanded = false;
  try {
    curtainWallGeometryWasm(input);
  } catch (err) {
    modHanded = err instanceof HandedToTypeScript;
  }
  check(tsRefused && modHanded, `a wall both bodies refuse is refused (ts ${tsRefused}, module ${modHanded})`);
}

// not an empty comparison: a built wall has parts, faces, a plan and its bays
{
  const made = curtainWallGeometryWasm({ ...randomWall(prng(7)), system: "Stick (Mullions and Transoms)", length: 4000, height: 2700, bayWidth: 1000, transoms: "2100", panels: "2, 1 = Door; 1, 2 = Solid; 3, 2 = Open", frame: true, mark: "W1" });
  const faces = made.parts.reduce((sum, p) => sum + p.faces.length, 0);
  check(made.parts.length > 4 && faces > 100 && made.plan.length > 10 && made.bays === 4, `a built stick wall has parts, faces, a plan and four bays (${made.parts.length} parts, ${faces} faces, ${made.plan.length} plan items, ${made.bays} bays)`);
}

// timing: a typical stick wall of four bays with a transom and a door, and a sliding wall of six bays
const typical: CurtainInput = {
  system: "Stick (Mullions and Transoms)", length: 4000, height: 2700, bottom: 0, bayWidth: 1000, transoms: "2100", mullionWidth: 50, mullionDepth: 150,
  transomWidth: 50, frame: true, glassThk: 24, panels: "2, 1 = Door; 2, 2 = Open", frameMat: "Aluminium Black", panelMat: "Aluminium",
  frameColor: "#2b2b2b", panelColor: "#c0c0c0", mark: "", scale: 50,
};
const sliding: CurtainInput = { ...typical, system: "Sliding Doors", length: 6000, transoms: "", panels: "" };

function time(label: string, input: CurtainInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) curtainWallGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) curtainWallGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per wall (best of 3 x ${calls})`);
}
time("typical stick wall, four bays, a door", typical);
time("sliding doors, six bays", sliding);

console.log(`curtainWallWasm check: ${cases} valid walls compared, ${handed} handed to the TypeScript, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
