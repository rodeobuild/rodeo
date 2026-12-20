// Checks the Curved Wall kind as it is now (kinds/curvedWall.ts, which builds its solids, plan and cuts through
// @rodeo.build/building/curvedWallShapes and building.wasm's ops 2801 and 2802) against main's kind as it was at 8a81afc33
// (kinds/curvedWallMain.ref.ts, a frozen copy): the same problem for the same settings, and for the settings that build, the
// same built result to the bit (plan, solids and the info values), on seeded made-up settings: arcs of several shapes, one to
// four layers from the build-ups and of one's own, openings with and without doors, cut lines at the ends (some that miss),
// flips, piece lengths, heights and bottoms. Run from web/:
//   npx tsx src/features/building/kinds/curvedWallRoute.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "@rodeo.build/building/wasm";
import type { RecordValue } from "@rodeo.build/vwx";
import { contextOf, renderBuilding } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { WALL_BUILD_UPS } from "../wallBuildUps.ts";
import { curvedWall } from "./curvedWall.ts";
import { curvedWall as mainWall } from "./curvedWallMain.ref.ts";

const bytes = readFileSync(new URL("../../../../packages/building/building.wasm", import.meta.url));
await wasm.use(bytes);
let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
check(wasm.inUse(), "building.wasm is in use, so the routed kind runs the module");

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

const r = prng(0xbeef);
const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
const pick = <T,>(xs: readonly T[]): T => xs[i(0, xs.length - 1)];

function randomPath(): string {
  const shape = r();
  if (shape < 0.1) return JSON.stringify([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 2000, y: 0 }]); // straight: refused
  const x = f(500, 6000);
  const y = f(-3000, 3000);
  const mid = { x: f(-2000, 6000), y: f(-3000, 3000) };
  return JSON.stringify([{ x: 0, y: 0 }, mid, { x, y }]);
}

function randomCutText(): string {
  if (r() < 0.5) return "";
  return [f(-500, 6000), f(-3000, 3000), f(-1, 1), f(-1, 1)].map((v) => Math.round(v * 1000) / 1000).join(",");
}

function randomOpenings(): string {
  const rows: string[] = [];
  const n = i(0, 3);
  let at = 0;
  for (let k = 0; k < n; k++) {
    const width = Math.round(f(400, 1500));
    const centre = at + width / 2 + f(-200, 1500);
    const door = r() < 0.4;
    const sill = door ? 0 : Math.round(f(300, 1000));
    const id = r() < 0.5 ? ` | d${k}` : "";
    rows.push(`${Math.round(centre)} | ${width} | ${Math.round(f(900, 2400))} | ${sill}${id}`);
    at = centre + width / 2;
  }
  return rows.join("; ");
}

function randomLayers(): string {
  if (r() < 0.6) return pick(WALL_BUILD_UPS).layers;
  const n = i(1, 4);
  return Array.from({ length: n }, (_, k) => `Own ${k + 1} | ${pick(["Brick Red", "Render White", "Insulation"])} | ${i(20, 300)}`).join("; ");
}

function randomSettings(): Record<string, RecordValue> {
  return {
    Path: randomPath(),
    Height: r() < 0.05 ? 50 : Math.round(f(900, 4000)),
    Bottom: r() < 0.8 ? 0 : Math.round(f(-300, 300)),
    Layers: randomLayers(),
    Openings: r() < 0.6 ? randomOpenings() : "",
    Smooth: r() < 0.1 ? Math.round(f(1, 30)) : Math.round(f(80, 600)),
    FlipSides: r() < 0.5,
    StartCut: randomCutText(),
    EndCut: randomCutText(),
    Mark: pick(["", " ", "Wall 3", "North"]),
  };
}

/** The two kinds' answers: the problem they give, else the built result, or the error both threw. */
function outcome(kind: BuildingKind, given: Record<string, RecordValue>, scale: number): { problem: string | null; built?: unknown; error?: string } {
  const problem = kind.problem?.(valuesOf(kind, given)) ?? null;
  try {
    const built = renderBuilding(kind, given, contextOf(scale, "Millimeters"));
    return { problem, built };
  } catch (e) {
    return { problem, error: String(e instanceof Error ? e.message : e) };
  }
}

let cases = 0;
let built = 0;
let withCuts = 0;
let withDoors = 0;
const N = 600;
for (let k = 0; k < N; k++) {
  const given = randomSettings();
  const scale = f(0.5, 2);
  const want = outcome(mainWall as unknown as BuildingKind, given, scale);
  const got = outcome(curvedWall, given, scale);
  cases++;
  check(same(want.problem, got.problem), `case ${k}: the problem is the same (main "${want.problem}", now "${got.problem}")`);
  check(same(want.error, got.error), `case ${k}: the error is the same (main "${want.error}", now "${got.error}")`);
  check(same(want.built, got.built), `case ${k}: the built result is the same to the bit`);
  if (got.built) {
    built++;
    if (given.StartCut || given.EndCut) withCuts++;
    if (String(given.Openings).includes("| d")) withDoors++;
  }
}
check(built >= 200, `at least 200 settings build (${built} of ${cases})`);
console.log(`compared ${cases} settings: ${built} built (${withCuts} with cut ends, ${withDoors} with doors), failures ${failures}`);
console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
