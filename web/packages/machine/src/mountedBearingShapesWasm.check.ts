// Checks machine.wasm (the Rust in ../rust/src/mounted_bearing_shapes.rs, module 7: ops 701 pillowBlock and 702 flangedBearing)
// against mountedBearingShapes.ts's TypeScript bodies (pillowBlockTs and flangedBearingTs): the same values to the bit,
// including the hidden lines, on the catalogue's UCP2, UCF2 and UCFL2 units and made-up ones; every view (front, side, top),
// screws and fittings on and off, beyond or not, and tiny, huge, zero, negative and not-a-number sizes. A call the module
// hands over (strict) is counted, not compared. Then times the TypeScript against the module for a typical unit. Run from web/:
//   npx tsx packages/machine/src/mountedBearingShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  UC_INSERTS,
  UCP,
  UCF,
  UCFL,
  SET_SCREWS,
  collarFor,
  pillowBlock,
  pillowBlockTs,
  flangedBearing,
  flangedBearingTs,
  type PillowBlock,
  type FlangedBearing,
  type UnitShow,
  type UnitView,
  type UnitDrawing,
} from "./mountedBearingShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0 };
    tally.set(name, r);
  }
  return r;
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether a unit drawing has anything in it, hidden lines included. */
function unitFull(d: UnitDrawing | null): boolean {
  return d !== null && d.outlines.length + d.lines.length + d.circles.length + d.arcs.length + d.hidden.length > 0;
}

/** Whether machine.wasm hands this call over to the TypeScript (the call is made strictly, so the hand-off throws). */
function handedOver(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

/** A seeded made-up size: zero, negative, tiny, huge, a typical millimetre figure, or not a number. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.03) return 0;
  if (k < 0.06) return -(r() * 40);
  if (k < 0.08) return 1e-7 * (1 + r());
  if (k < 0.1) return 1e5 * (1 + r());
  if (k < 0.11) return NaN;
  return Math.round(r() * 8000) / 100 + 0.5;
}
function nullableSize(r: () => number, pNull: number): number | null {
  return r() < pNull ? null : size(r);
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

const VIEWS: readonly UnitView[] = ["front", "side", "top"];

/** A made-up pillow block: sized like one half the time, else any sizes. */
function pillowOf(r: () => number): PillowBlock {
  const sized = r() < 0.5;
  const bore = sized ? 20 + r() * 60 : size(r);
  const collarDiameter = sized ? bore + 4 + r() * 20 : size(r);
  const top = sized ? collarDiameter / 2 + 4 + r() * 25 : size(r);
  const baseLength = sized ? 100 + r() * 150 : size(r);
  const holeCentres = sized ? baseLength * (0.4 + r() * 0.3) : size(r);
  return {
    bore,
    centre: sized ? top + 2 + r() * 20 : size(r),
    housingWidth: sized ? 20 + r() * 40 : size(r),
    top,
    baseLength,
    baseWidth: sized ? 30 + r() * 40 : size(r),
    baseThickness: sized ? 8 + r() * 12 : size(r),
    holeCentres,
    slotWidth: sized ? 8 + r() * 10 : size(r),
    slotLength: sized ? 10 + r() * 20 : size(r),
    collarWidth: sized ? 10 + r() * 20 : size(r),
    collarDiameter,
    screw: sized ? 6 + r() * 6 : size(r),
  };
}

/** A made-up flanged bearing: sized like one half the time, else any sizes. */
function flangedOf(r: () => number): FlangedBearing {
  const sized = r() < 0.5;
  const bore = sized ? 20 + r() * 60 : size(r);
  const collarDiameter = sized ? bore + 4 + r() * 20 : size(r);
  const housingDiameter = sized ? collarDiameter + 10 + r() * 50 : size(r);
  const baseLength = sized ? housingDiameter * (1.3 + r() * 0.8) : size(r);
  const holeCentres = sized ? baseLength * (0.6 + r() * 0.2) : size(r);
  const housingThickness = sized ? 20 + r() * 30 : size(r);
  return {
    holes: r() < 0.5 ? 2 : 4,
    bore,
    collarDiameter,
    housingDiameter,
    baseLength,
    baseWidth: sized ? baseLength * (0.5 + r() * 0.4) : size(r),
    holeCentres,
    holeSize: sized ? 8 + r() * 8 : size(r),
    baseThickness: sized ? 8 + r() * 10 : size(r),
    housingThickness,
    overall: sized ? housingThickness + 10 + r() * 30 : size(r),
    screw: sized ? 6 + r() * 6 : size(r),
  };
}

/** The catalogue's pillow blocks (UCP2 with its UC2 insert) as the units take them. */
function catalogue(): { pillows: PillowBlock[]; flanges: FlangedBearing[] } {
  const screwOf = (value: string) => SET_SCREWS.find((s) => s.value === value)?.diameter ?? 6;
  const pillows: PillowBlock[] = [];
  for (const [id, H, L, A, J, N, N1, H1, H2] of UCP) {
    const ins = UC_INSERTS[id]!;
    pillows.push({
      bore: ins.d,
      centre: H,
      housingWidth: A,
      top: H2 - H,
      baseLength: L,
      baseWidth: A,
      baseThickness: H1,
      holeCentres: J,
      slotWidth: N,
      slotLength: N1,
      collarWidth: ins.B,
      collarDiameter: collarFor(ins),
      screw: screwOf(ins.screw),
    });
  }
  const flanges: FlangedBearing[] = [];
  for (const [id, L, A, J, N, A1, A0] of UCF) {
    const ins = UC_INSERTS[id]!;
    flanges.push({ holes: 4, bore: ins.d, collarDiameter: collarFor(ins), housingDiameter: ins.D, baseLength: L, baseWidth: L, holeCentres: J, holeSize: N, baseThickness: A1, housingThickness: A, overall: A0, screw: screwOf(ins.screw) });
  }
  for (const [id, H, L, A, J, N, A1, A0] of UCFL) {
    const ins = UC_INSERTS[id]!;
    flanges.push({ holes: 2, bore: ins.d, collarDiameter: collarFor(ins), housingDiameter: ins.D, baseLength: H, baseWidth: L, holeCentres: J, holeSize: N, baseThickness: A1, housingThickness: A, overall: A0, screw: screwOf(ins.screw) });
  }
  return { pillows, flanges };
}

/** The pillow block's crossing, as the routed export writes it (mirrors pillowArgs in mountedBearingShapes.ts). */
function pillowArgsOf(p: PillowBlock, view: UnitView, show: UnitShow): unknown[] {
  return [p.bore, p.centre, p.housingWidth, p.top, p.baseLength, p.baseWidth, p.baseThickness, p.holeCentres, p.slotWidth, p.slotLength, p.collarWidth, p.collarDiameter, p.screw, view, show.screws ? 1 : 0, show.fitting ? 1 : 0, show.beyond];
}

/** The flanged bearing's crossing, as the routed export writes it (mirrors flangedArgs). */
function flangedArgsOf(f: FlangedBearing, view: UnitView, show: UnitShow): unknown[] {
  return [f.holes, f.bore, f.collarDiameter, f.housingDiameter, f.baseLength, f.baseWidth, f.holeCentres, f.holeSize, f.baseThickness, f.housingThickness, f.overall, f.screw, view, show.screws ? 1 : 0, show.fitting ? 1 : 0, show.beyond];
}

const CASES = 900;

// 701 pillowBlock and 702 flangedBearing: the catalogue, a seeded made-up series, and a grid of tiny, huge, zero, negative and
// not-a-number sizes, every view, screws and fitting on and off, beyond or not
{
  const rng = prng(701);
  const r1 = row("pillowBlock");
  const r2 = row("flangedBearing");
  const cat = catalogue();
  const shows: UnitShow[] = [];
  for (const screws of [true, false]) for (const fitting of [true, false]) for (const beyond of [null, 4]) shows.push({ screws, fitting, beyond });

  const pillowCases: { p: PillowBlock; view: UnitView; show: UnitShow; tag: string }[] = [];
  const flangedCases: { f: FlangedBearing; view: UnitView; show: UnitShow; tag: string }[] = [];
  for (const p of cat.pillows) for (const view of VIEWS) for (const show of shows) pillowCases.push({ p, view, show, tag: `catalogue ${p.bore}` });
  for (const f of cat.flanges) for (const view of VIEWS) for (const show of shows) flangedCases.push({ f, view, show, tag: `catalogue ${f.bore} holes ${f.holes}` });
  for (let i = 0; i < CASES; i++) {
    pillowCases.push({ p: pillowOf(rng), view: pick(rng, VIEWS), show: { screws: rng() < 0.5, fitting: rng() < 0.5, beyond: nullableSize(rng, 0.4) }, tag: `case ${i}` });
    flangedCases.push({ f: flangedOf(rng), view: pick(rng, VIEWS), show: { screws: rng() < 0.5, fitting: rng() < 0.5, beyond: nullableSize(rng, 0.4) }, tag: `case ${i}` });
  }
  const GRID_P: PillowBlock[] = [
    { bore: 25, centre: 30, housingWidth: 40, top: 30, baseLength: 120, baseWidth: 50, baseThickness: 12, holeCentres: 90, slotWidth: 12, slotLength: 20, collarWidth: 20, collarDiameter: 40, screw: 6 },
    { bore: 0, centre: 0, housingWidth: 0, top: 0, baseLength: 0, baseWidth: 0, baseThickness: 0, holeCentres: 0, slotWidth: 0, slotLength: 0, collarWidth: 0, collarDiameter: 0, screw: 0 },
    { bore: 1e-7, centre: 2e-7, housingWidth: 1e-7, top: 1e-7, baseLength: 1e-7, baseWidth: 1e-7, baseThickness: 1e-7, holeCentres: 1e-7, slotWidth: 1e-7, slotLength: 1e-7, collarWidth: 1e-7, collarDiameter: 1e-7, screw: 1e-7 },
    { bore: 1e5, centre: 1.2e5, housingWidth: 1e4, top: 1e4, baseLength: 1e5, baseWidth: 1e4, baseThickness: 1e4, holeCentres: 1e5, slotWidth: 1e3, slotLength: 1e3, collarWidth: 1e3, collarDiameter: 1e5, screw: 10 },
    { bore: 20, centre: -30, housingWidth: -5, top: 30, baseLength: 80, baseWidth: 40, baseThickness: -3, holeCentres: 60, slotWidth: 8, slotLength: 10, collarWidth: 10, collarDiameter: 30, screw: 6 },
    { bore: NaN, centre: 30, housingWidth: 40, top: 30, baseLength: 120, baseWidth: 50, baseThickness: 12, holeCentres: 90, slotWidth: 12, slotLength: 20, collarWidth: 20, collarDiameter: 40, screw: 6 },
  ];
  const GRID_F: FlangedBearing[] = [
    { holes: 4, bore: 30, collarDiameter: 40, housingDiameter: 60, baseLength: 90, baseWidth: 90, holeCentres: 70, holeSize: 10, baseThickness: 10, housingThickness: 30, overall: 45, screw: 6 },
    { holes: 2, bore: 30, collarDiameter: 40, housingDiameter: 60, baseLength: 120, baseWidth: 60, holeCentres: 90, holeSize: 10, baseThickness: 10, housingThickness: 30, overall: 45, screw: 6 },
    { holes: 4, bore: 0, collarDiameter: 0, housingDiameter: 0, baseLength: 0, baseWidth: 0, holeCentres: 0, holeSize: 0, baseThickness: 0, housingThickness: 0, overall: 0, screw: 0 },
    { holes: 2, bore: 1e-7, collarDiameter: 2e-7, housingDiameter: 3e-7, baseLength: 1e-7, baseWidth: 1e-7, holeCentres: 1e-7, holeSize: 1e-7, baseThickness: 1e-7, housingThickness: 2e-7, overall: 3e-7, screw: 1e-7 },
    { holes: 4, bore: 1e5, collarDiameter: 1.2e5, housingDiameter: 1.4e5, baseLength: 2e5, baseWidth: 2e5, holeCentres: 1.5e5, holeSize: 1e4, baseThickness: 1e4, housingThickness: 1e4, overall: 3e4, screw: 12 },
    { holes: 2, bore: 20, collarDiameter: -30, housingDiameter: 50, baseLength: 80, baseWidth: 40, holeCentres: 60, holeSize: 8, baseThickness: -3, housingThickness: 20, overall: 30, screw: 6 },
    { holes: 4, bore: NaN, collarDiameter: 40, housingDiameter: 60, baseLength: 90, baseWidth: 90, holeCentres: 70, holeSize: 10, baseThickness: 10, housingThickness: 30, overall: 45, screw: 6 },
  ];
  for (const p of GRID_P) for (const view of VIEWS) for (const show of shows) pillowCases.push({ p, view, show, tag: "grid" });
  for (const f of GRID_F) for (const view of VIEWS) for (const show of shows) flangedCases.push({ f, view, show, tag: "grid" });

  for (const { p, view, show, tag } of pillowCases) {
    r1.cases++;
    if (handedOver(701, pillowArgsOf(p, view, show))) r1.handed++;
    const want = pillowBlockTs(p, view, show);
    check(same(pillowBlock(p, view, show), want), `pillowBlock ${view} ${tag}`);
    if (unitFull(want)) r1.nonEmpty++;
  }
  for (const { f, view, show, tag } of flangedCases) {
    r2.cases++;
    if (handedOver(702, flangedArgsOf(f, view, show))) r2.handed++;
    const want = flangedBearingTs(f, view, show);
    check(same(flangedBearing(f, view, show), want), `flangedBearing ${view} ${tag}`);
    if (unitFull(want)) r2.nonEmpty++;
  }
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed`);
}

// Timing: a typical unit, the TypeScript body against the routed export (module in use).
function time(label: string, n: number, ts: () => unknown, mod: () => unknown): void {
  for (let i = 0; i < 50; i++) {
    ts();
    mod();
  }
  let t0 = performance.now();
  for (let i = 0; i < n; i++) ts();
  const tsMs = (performance.now() - t0) / n;
  t0 = performance.now();
  for (let i = 0; i < n; i++) mod();
  const modMs = (performance.now() - t0) / n;
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const p = catalogue().pillows[5]!;
  const f = catalogue().flanges[2]!;
  const show: UnitShow = { screws: true, fitting: true, beyond: 4 };
  time("pillowBlock (UCP 209, front, beyond)", 2000, () => pillowBlockTs(p, "front", show), () => pillowBlock(p, "front", show));
  time("flangedBearing (UCF 206, front, beyond)", 2000, () => flangedBearingTs(f, "front", show), () => flangedBearing(f, "front", show));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
