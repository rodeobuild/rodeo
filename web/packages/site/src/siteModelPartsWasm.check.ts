// Checks site.wasm's redraw assembly (module 50, ops 5001 to 5006, rust/src/site_model_parts.rs) against siteModelParts.ts's
// TypeScript bodies on seeded made-up terrains: flat, steep, with holes (triangles cut out), one point, empty, a surface
// triangulated from random points, and levels with NaN in them; with and without a border, the smoothed style, every
// label mode (by hand, automatic, none), faint and not, and every 3D style. Each case runs the TypeScript body with the
// module off, and main's transcribed code (siteModelPartsMain.ref.ts, check-only) with the module off, and then the
// module through wasm.strict (a case the module hands back counts as handed, and is then the TypeScript's). The three
// must agree to the bit: differ() says where they first differ. Then times a redraw of a 200 by 200 terrain (both
// surfaces, every list the editor draws) with the module off and on.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/siteModelPartsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure site.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { contourLevels, flatPts2, flatPts3, heightRange, surfaceOf, type Pt3, type Surface } from "./siteModelShapes.ts";
import {
  contourLevelLines,
  contourLevelLinesTs,
  contourPlan,
  contourPlanTs,
  figureNumbers,
  figureNumbersTs,
  planBands,
  planBandsTs,
  solidParts,
  solidPartsTs,
  SOLID_STYLE,
  stripeParts,
  stripePartsTs,
  type ContourPlanInput,
  type PlanBandsInput,
  type PlanLabel,
  type PlanLevel,
  type SolidInput,
} from "./siteModelParts.ts";
import {
  mainContourLevelLines,
  mainContourPlan,
  mainFigures,
  mainPlanBands,
  mainSolidParts,
  mainStripes,
} from "./siteModelPartsMain.ref.ts";

let failures = 0;
let cases = 0;
let handed = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));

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

/** A grid of n by n cells, `spacing` mm apart, with heights from a kind; holes cut out a share of its triangles. */
function gridSurface(rand: () => number, n: number, kind: "flat" | "steep" | "holes" | "rolling"): Surface {
  const spacing = 1000;
  const points: Pt3[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = i * spacing + (rand() - 0.5) * 40;
      const y = j * spacing + (rand() - 0.5) * 40;
      let z = 5000;
      if (kind === "steep") z = 5000 + x * 0.4 + Math.sin(i * 1.7) * 900;
      else if (kind === "rolling" || kind === "holes") z = 5000 + 300 * Math.sin(i * 0.5) * Math.cos(j * 0.4) + rand() * 20;
      points.push([x, y, z]);
    }
  }
  const triangles: number[] = [];
  const at = (i: number, j: number): number => j * (n + 1) + i;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (kind === "holes" && rand() < 0.3) continue;
      triangles.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  return { points, triangles };
}

/** A surface through random points (triangulated by surfaceOf), or null when none can be made. */
function randomSurface(rand: () => number, count: number): Surface | null {
  const pts: Pt3[] = Array.from({ length: count }, () => [rand() * 8000, rand() * 8000, 4000 + rand() * 900]);
  return surfaceOf(pts, null);
}

/** The surfaces the check draws: each kind of terrain in turn. */
function terrains(rand: () => number): { name: string; surface: Surface }[] {
  const out: { name: string; surface: Surface }[] = [];
  out.push({ name: "flat", surface: gridSurface(rand, 6, "flat") });
  out.push({ name: "steep", surface: gridSurface(rand, 7, "steep") });
  out.push({ name: "holes", surface: gridSurface(rand, 9, "holes") });
  out.push({ name: "rolling", surface: gridSurface(rand, 8, "rolling") });
  out.push({ name: "one point", surface: { points: [[0, 0, 1]], triangles: [] } });
  out.push({ name: "empty", surface: { points: [], triangles: [] } });
  for (let k = 0; k < 4; k++) {
    const s = randomSurface(rand, 20 + Math.floor(rand() * 40));
    if (s) out.push({ name: `random ${k}`, surface: s });
  }
  return out;
}

/** Levels for a surface's height range, with the editor's counting; sometimes one with NaN. */
function levelsOf(surface: Surface, rand: () => number, withNaN: boolean): PlanLevel[] {
  const r = heightRange(surface);
  const interval = 25 + Math.floor(rand() * 60);
  const multiple = 1 + Math.floor(rand() * 4);
  const levels: PlanLevel[] = contourLevels(Number.isFinite(r.min) ? r.min : 0, Number.isFinite(r.max) ? r.max : 0, interval, multiple, 0).map((l) => ({ z: l.z, major: l.major, width: 14 + rand() * 6 }));
  if (withNaN) levels.push({ z: Number.NaN, major: false, width: 9 });
  return levels;
}

/** A contour plan's inputs, drawn at random. */
function planInputOf(surface: Surface, rand: () => number): { input: ContourPlanInput; mode: 0 | 1 | 2; auto: number } {
  const levels = levelsOf(surface, rand, rand() < 0.15);
  const mode = [0, 1, 2][Math.floor(rand() * 3)] as 0 | 1 | 2;
  const auto = Math.floor(rand() * 3);
  const r = heightRange(surface);
  const placed: PlanLabel[] = [];
  if (mode === 1 && Number.isFinite(r.min)) {
    for (const l of levels.slice(0, 4)) {
      const k = 1 + Math.floor(rand() * 3);
      for (let i = 0; i < k; i++) placed.push({ x: rand() * 6000, y: rand() * 6000, z: l.z + (rand() < 0.2 ? 0.8 : 0) });
    }
  }
  const input: ContourPlanInput = {
    levels,
    smooth: rand() < 0.4,
    stations: mode,
    auto: auto as 0 | 1 | 2,
    minDistance: rand() < 0.2 ? 0 : 100 + rand() * 900,
    maxLabels: rand() < 0.1 ? 0 : 1 + Math.floor(rand() * 12),
    placed,
    tolerance: 0.5,
    faint: rand() < 0.3,
  };
  return { input, mode, auto };
}

/** The contour plan's argument list, as the module takes it. */
function planArgs(surface: Surface, input: ContourPlanInput): unknown[] {
  return [
    flatPts3(surface.points),
    surface.triangles,
    Float64Array.from(input.levels.map((l) => l.z)),
    Float64Array.from(input.levels.map((l) => (l.major ? 1 : 0))),
    Float64Array.from(input.levels.map((l) => l.width)),
    Float64Array.of(input.smooth ? 1 : 0, input.stations, input.auto, input.minDistance, input.maxLabels, input.tolerance, input.faint ? 1 : 0),
    Float64Array.from(input.placed.flatMap((l) => [l.x, l.y, l.z])),
  ];
}

function planBandsArgs(existing: Surface, proposed: Surface, input: PlanBandsInput): unknown[] {
  return [
    flatPts3(existing.points),
    existing.triangles,
    flatPts3(proposed.points),
    proposed.triangles,
    Float64Array.of(
      input.mainIsExisting ? 1 : 0,
      input.rangeMin,
      input.rangeMax,
      input.elevation ? 1 : 0,
      input.slope ? 1 : 0,
      input.cutFill ? 1 : 0,
      input.triangles ? 1 : 0,
      input.both ? 1 : 0,
    ),
    input.border ? flatPts2(input.border) : Float64Array.of(),
    input.border ? 1 : 0,
  ];
}

function solidArgs(existing: Surface, proposed: Surface, border: readonly { x: number; y: number }[] | null, input: SolidInput): unknown[] {
  return [
    flatPts3(existing.points),
    existing.triangles,
    flatPts3(proposed.points),
    proposed.triangles,
    Float64Array.of(
      input.display,
      input.style,
      input.mesh ? 1 : 0,
      input.contours ? 1 : 0,
      input.skirt ? 1 : 0,
      input.min,
      input.rangeMin,
      input.lift,
      input.interval,
      input.offset,
      input.gridSpacing,
    ),
    border ? flatPts2(border) : Float64Array.of(),
    border ? 1 : 0,
  ];
}

/** The module's answer, or null when it hands the case to the TypeScript. */
function moduleAnswer(op: number, args: unknown[]): unknown | null {
  try {
    return wasm.strict(op, args);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return null;
    throw err;
  }
}

/** Compares three answers: the TypeScript body (module off), main's code (module off), the module. */
async function compareAll(what: string, ts: () => unknown, main: () => unknown, op: number, args: () => unknown[]): Promise<void> {
  cases++;
  await wasm.use(null);
  const reference = ts();
  const mainOut = main();
  const d1 = differ(reference, mainOut);
  check(d1 === "", `${what}: TypeScript body against main: ${d1}`);
  await wasm.use(bytes);
  const got = moduleAnswer(op, args());
  if (got === null) {
    handed++;
    return;
  }
  nonEmpty++;
  const d2 = differ(reference, got);
  check(d2 === "", `${what}: module against TypeScript: ${d2}`);
}

await wasm.use(bytes);
const rand = prng(20261220);
let planCases = 0;
for (const { name, surface } of terrains(rand)) {
  // contour plans: every mode, smoothed or not, faint or not, the three label modes
  for (let k = 0; k < 6; k++) {
    const { input, mode, auto } = planInputOf(surface, rand);
    planCases++;
    await compareAll(
      `contourPlan ${name} mode ${mode} auto ${auto} #${k}`,
      () => contourPlanTs(surface, input),
      () => mainContourPlan(surface, input.levels, input.smooth, mode, auto, input.minDistance, input.maxLabels, input.placed, input.tolerance, input.faint),
      5001,
      () => planArgs(surface, input),
    );
  }
  // contour lines at a list of levels (the Rhino file's)
  const zs = levelsOf(surface, rand, false).map((l) => l.z);
  await compareAll(`contourLevelLines ${name}`, () => contourLevelLinesTs(surface, zs), () => mainContourLevelLines(surface, zs), 5006, () => [flatPts3(surface.points), surface.triangles, Float64Array.from(zs)]);
  // the border's stripes
  const stripe = 4 * (0.5 + rand());
  await compareAll(`stripeParts ${name}`, () => stripePartsTs(surface, { stripe }), () => mainStripes(surface, stripe), 5004, () => [flatPts3(surface.points), surface.triangles, Float64Array.of(stripe)]);
  // figures, modified or not
  const proposed = rand() < 0.5 ? surface : ({ points: surface.points.map((p): Pt3 => [p[0], p[1], p[2] + (rand() - 0.5) * 3]), triangles: surface.triangles } as Surface);
  const modified = proposed !== surface;
  const datum = rand() < 0.5 ? 0 : 4900 + rand() * 200;
  await compareAll(`figureNumbers ${name}`, () => figureNumbersTs(surface, proposed, modified, datum), () => mainFigures(surface, proposed, modified, datum), 5005, () => [
    flatPts3(surface.points),
    surface.triangles,
    flatPts3(proposed.points),
    proposed.triangles,
    Float64Array.of(modified ? 1 : 0, datum),
  ]);
  // the analysis bands and triangles, and the solid parts in every style
  const r = heightRange(surface);
  const rangeMin = Number.isFinite(r.min) ? r.min : 0;
  const rangeMax = Number.isFinite(r.max) ? r.max : 0;
  const border = rand() < 0.5 ? null : [{ x: -10, y: -10 }, { x: 9000, y: -10 }, { x: 9000, y: 9000 }, { x: -10, y: 9000 }];
  const bandInput: PlanBandsInput = {
    mainIsExisting: rand() < 0.5,
    rangeMin,
    rangeMax,
    elevation: rand() < 0.7,
    slope: rand() < 0.7,
    cutFill: modified && rand() < 0.7,
    triangles: rand() < 0.3,
    both: modified && rand() < 0.5,
    border,
  };
  await compareAll(
    `planBands ${name}`,
    () => planBandsTs(surface, proposed, bandInput),
    () => mainPlanBands(surface, proposed, bandInput),
    5002,
    () => planBandsArgs(surface, proposed, bandInput),
  );
  const styles = [SOLID_STYLE.none, SOLID_STYLE.mesh, SOLID_STYLE.meshElevation, SOLID_STYLE.meshSlope, SOLID_STYLE.grid, SOLID_STYLE.gridElevation, SOLID_STYLE.gridSlope, SOLID_STYLE.columns, SOLID_STYLE.extruded, SOLID_STYLE.extrudedColoured];
  for (const style of styles) {
    const solidInput: SolidInput = {
      display: [0, 1, 2][Math.floor(rand() * 3)] as 0 | 1 | 2,
      style,
      mesh: style >= 1 && style <= 3 ? true : rand() < 0.3,
      contours: rand() < 0.3,
      skirt: rand() < 0.5,
      min: rand() < 0.5 ? rangeMin - 50 : 4000 + rand() * 1000,
      rangeMin,
      lift: -(rand() < 0.5 ? 0 : rand() * 400),
      interval: 20 + rand() * 60,
      offset: rand() < 0.5 ? 0 : rand() * 30,
      gridSpacing: rand() < 0.5 ? 0 : 50 + rand() * 300,
    };
    await compareAll(
      `solidParts ${name} style ${style} display ${solidInput.display}`,
      () => solidPartsTs(surface, proposed, border, solidInput),
      () => mainSolidParts(surface, proposed, border, solidInput),
      5003,
      () => solidArgs(surface, proposed, border, solidInput),
    );
  }
}
check(planCases > 0, "some plan cases ran");
console.log(`cases ${cases}, module answered ${nonEmpty}, handed to the TypeScript ${handed}`);

// the timing: a redraw of a 200 by 200 terrain, both surfaces, every list the editor draws (best of three)
const big = gridSurface(prng(7), 200, "rolling");
const bigProposed = { points: big.points.map((p): Pt3 => [p[0], p[1], p[2] - 0.8]), triangles: big.triangles } as Surface;
const bigR = heightRange(big);
const bigLevels = contourLevels(bigR.min, bigR.max, 30, 4, 0).map((l) => ({ z: l.z, major: l.major, width: 16 }));
const bigPlan: ContourPlanInput = { levels: bigLevels, smooth: false, stations: 0, auto: 1, minDistance: 200, maxLabels: 6, placed: [], tolerance: 0.5, faint: false };
const bigBands: PlanBandsInput = { mainIsExisting: true, rangeMin: bigR.min, rangeMax: bigR.max, elevation: true, slope: true, cutFill: true, triangles: false, both: true, border: null };
const bigSolid: SolidInput = { display: 1, style: SOLID_STYLE.grid, mesh: false, contours: true, skirt: false, min: bigR.min, rangeMin: bigR.min, lift: 0, interval: 30, offset: 0, gridSpacing: 0 };
// the editor's calls: each list through its wrapper, which answers in the module when it is on
function redraw(): void {
  contourPlan(big, bigPlan);
  contourPlan(bigProposed, bigPlan);
  planBands(big, bigProposed, bigBands);
  solidParts(big, bigProposed, null, bigSolid);
  stripeParts(big, { stripe: 4 });
  figureNumbers(big, bigProposed, true, bigR.min);
  contourLevelLines(big, bigLevels.map((l) => l.z));
}
function best(fn: () => void): number {
  let out = Number.POSITIVE_INFINITY;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    fn();
    out = Math.min(out, performance.now() - t);
  }
  return out;
}
// the wrappers with the module off (the TypeScript) and on (each list answered by its module op)
await wasm.use(null);
const tsMs = best(redraw);
await wasm.use(bytes);
const moduleMs = best(redraw);
console.log(`200 by 200 redraw (both surfaces, 20+ levels, grid, bands, figures, stripes): TypeScript ${tsMs.toFixed(1)} ms, module ${moduleMs.toFixed(1)} ms`);

console.log(failures === 0 ? `ok (${cases} cases)` : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
