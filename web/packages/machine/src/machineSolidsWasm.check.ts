// Checks machine.wasm's solid paths (../rust/src/solid_paths.rs, module 20: ops 2001 to 2004) against machineSolids.ts's
// TypeScript bodies (coilCentreTs, torsionCoilTs, extensionLoopsTs, toothedSpansTs), and the solids that use them
// (coilSolid, torsionSolid, extensionSolid, toothedSolid) with the module on against the same solids with it off. Seeded
// made-up springs and toothed outlines: round and rectangular wire, left- and right-hand coils, ground ends, loop and hook
// ends, facing and edgewise views, every leg direction and orientation, and few and many coils. A call the module hands over
// (strict) must be one the TypeScript refuses too: the coil bounds, an infinite total. Then times the TypeScript against the
// module for a typical case. Run from web/:
//   npx tsx packages/machine/src/machineSolidsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { coilArgs, type Coils, type ExtensionSpring } from "./springShapes.ts";
import type { TorsionFront, FrontLeg, LegDirection, LegOrientation } from "./torsionShapes.ts";
import {
  coilCentre,
  coilCentreTs,
  coilSolid,
  extensionLoops,
  extensionLoopsTs,
  extensionSolid,
  toothedSolid,
  toothedSpans,
  toothedSpansTs,
  torsionCoil,
  torsionCoilTs,
  torsionSolid,
} from "./machineSolids.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
const compiled = await WebAssembly.compile(bytes);
await wasm.use(compiled);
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
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/** Equal to the bit: numbers by Object.is, arrays and objects by their items and keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number") return typeof b === "number" && Object.is(a, b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && typeof a === "object") {
    if (!b || typeof b !== "object") return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** Runs a function with the module on, then with it off, the module put back after. */
async function bothWays<T>(make: () => T): Promise<[T, T]> {
  await wasm.use(compiled);
  const on = make();
  await wasm.use(null);
  const off = make();
  await wasm.use(compiled);
  return [on, off];
}

/** The module's own answer for a call with valid arguments: it must answer, not hand over. */
function answers(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return true;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return false;
    throw err;
  }
}

/** Runs the TypeScript body: a throw returns its message. */
function threw(f: () => unknown): string | null {
  try {
    f();
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

// Made-up springs and outlines.

function coilsOf(r: () => number): Coils {
  const round = r() < 0.5;
  const width = 0.2 + r() * 2;
  const total = 0.5 + r() * 11;
  const length = 1 + r() * 20;
  const along =
    r() < 0.5
      ? [
          { u: 0, s: 0 },
          { u: total, s: length },
        ]
      : [
          { u: 0, s: 0 },
          { u: total * (0.2 + r() * 0.5), s: length * (0.2 + r() * 0.5) },
          { u: total, s: length },
        ];
  const wire = round ? { kind: "round" as const, width } : { kind: "rect" as const, width, height: 0.2 + r() * 2 };
  return { wire, total, along, r0: 1 + r() * 5, r1: 1 + r() * 5, length, ground: r() < 0.5, leftHand: r() < 0.5 };
}

function legOf(r: () => number): FrontLeg | null {
  if (r() < 0.2) return null;
  const direction: LegDirection = pick(r, ["up", "down"] as const);
  const orientation: LegOrientation = pick(r, ["normal", "forward", "rearward"] as const);
  return { length: 5 + r() * 30, direction, orientation };
}

function torsionOf(r: () => number): TorsionFront {
  const wire = 0.5 + r() * 3;
  return { outside: wire * 2 + r() * 20, wire, coils: 0.5 + r() * 8, left: legOf(r), right: legOf(r), leftHand: r() < 0.5 };
}

function extensionOf(r: () => number): ExtensionSpring {
  const wire = 0.5 + r() * 3;
  const hook = wire + r() * 4;
  const free = 2 * hook + wire * (2 + r() * 8);
  return {
    outside: wire * 2 + r() * 6,
    wire,
    free,
    length: free + r() * 3,
    hook,
    style: pick(r, ["loop", "hook"] as const),
    view: pick(r, ["facing", "edgewise"] as const),
    allCoils: r() < 0.5,
    leftHand: r() < 0.5,
  };
}

/** A toothed outline (teeth on a circle, root and tip alternating) and section outlines to cut through it. */
function toothedOf(r: () => number): { toothed: Pt[]; section: Pt[][] } {
  const teeth = 6 + Math.floor(r() * 20);
  const outer = 5 + r() * 5;
  const root = outer * (0.6 + r() * 0.3);
  const toothed: Pt[] = Array.from({ length: 2 * teeth }, (_, i) => {
    const a = (i * Math.PI) / teeth;
    const rad = i % 2 ? outer : root;
    return { x: rad * Math.cos(a), y: rad * Math.sin(a) };
  });
  const section: Pt[][] = Array.from({ length: 1 + Math.floor(r() * 3) }, () =>
    Array.from({ length: 3 + Math.floor(r() * 4) }, () => ({ x: r() * outer, y: (r() - 0.5) * 2 * outer })),
  );
  return { toothed, section };
}

function points(r: () => number, n: number): Pt[] {
  return Array.from({ length: n }, () => ({ x: (r() - 0.5) * 20, y: (r() - 0.5) * 20 }));
}

const CASES = 1200;

// 2001 coilCentre
{
  const name = "coilCentre";
  const r = prng(2001);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const c = coilsOf(r);
    const from = r() < 0.5 ? 0 : (r() - 0.5) * 8;
    const args = [...coilArgs(c), from];
    check(answers(2001, args), `${name} ${i}: the module answers a valid spring`);
    check(same(coilCentre(c, from), coilCentreTs(c, from)), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  // a total past the bound, and an infinite one: both bodies refuse with the same message
  const huge: Coils = { ...coilsOf(r), total: 1e7 };
  const inf: Coils = { ...coilsOf(r), total: Infinity };
  for (const [label, c] of [["huge", huge], ["infinite", inf]] as const) {
    check(!answers(2001, [...coilArgs(c), 0]), `${name} ${label}: the module hands over`);
    check(threw(() => coilCentreTs(c, 0)) === "A spring with too many coils to draw", `${name} ${label}: the TypeScript refuses`);
    check(threw(() => coilCentre(c, 0)) === "A spring with too many coils to draw", `${name} ${label}: the routed export refuses`);
  }
  console.log(`${name}: ${compared} valid compared, the bounds 2`);
}

// 2002 torsionCoil
{
  const name = "torsionCoil";
  const r = prng(2002);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const t = torsionOf(r);
    const from = pick(r, [0, Math.PI / 2, -Math.PI / 2, Math.PI]) + (r() < 0.3 ? (r() - 0.5) : 0);
    const wanted = r() < 0.3 ? null : pick(r, [0, Math.PI / 2, -Math.PI / 2, Math.PI]) + (r() - 0.5) * 4;
    const args = [t.outside, t.wire, t.coils, t.leftHand ? 1 : 0, from, wanted];
    check(answers(2002, args), `${name} ${i}: the module answers a valid coil`);
    check(same(torsionCoil(t, from, wanted), torsionCoilTs(t, from, wanted)), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  const t: TorsionFront = { ...torsionOf(r), coils: 1e7 };
  check(!answers(2002, [t.outside, t.wire, t.coils, 0, 0, null]), `${name} huge: the module hands over`);
  check(threw(() => torsionCoilTs(t, 0, null)) === "A spring with too many coils to draw", `${name} huge: the TypeScript refuses`);
  console.log(`${name}: ${compared} valid compared, the bounds 2`);
}

// 2003 extensionLoops
{
  const name = "extensionLoops";
  const r = prng(2003);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const e = extensionOf(r);
    const args = [e.hook, e.wire, e.length, e.style === "hook" ? 1 : 0, e.view !== "edgewise" ? 1 : 0];
    check(answers(2003, args), `${name} ${i}: the module answers a valid spring`);
    check(same(extensionLoops(e), extensionLoopsTs(e)), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  console.log(`${name}: ${compared} valid compared`);
}

// 2004 toothedSpans
{
  const name = "toothedSpans";
  const r = prng(2004);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const { toothed, section } = toothedOf(r);
    const profiles = i % 3 === 0 ? [points(r, 3 + Math.floor(r() * 5))] : section;
    check(same(toothedSpans(toothed, profiles), toothedSpansTs(toothed, profiles)), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  // no outline at all: no root, no spans
  check(same(toothedSpans([], []), toothedSpansTs([], [])), `${name}: empty input`);
  compared++;
  console.log(`${name}: ${compared} valid compared`);
}

// The solids built from them, the module on against the module off.
{
  const r = prng(2100);
  let n = 0;
  for (let i = 0; i < CASES; i++) {
    const c = coilsOf(r);
    const up = r() < 0.3;
    const [a, b] = await bothWays(() => coilSolid(c, up));
    check(same(a, b), `coilSolid ${i}`);
    n++;
    const t = torsionOf(r);
    const [ta, tb] = await bothWays(() => torsionSolid(t));
    check(same(ta, tb), `torsionSolid ${i}`);
    n++;
    const e = extensionOf(r);
    const [ea, eb] = await bothWays(() => extensionSolid(e));
    check(same(ea, eb), `extensionSolid ${i}`);
    n++;
    const { toothed, section } = toothedOf(r);
    const [xa, xb] = await bothWays(() => toothedSolid(toothed, section));
    check(same(xa, xb), `toothedSolid ${i}`);
    n++;
  }
  console.log(`routed solids: ${n} valid compared (coilSolid, torsionSolid, extensionSolid, toothedSolid, ${CASES} each)`);
}

// Timings: a typical case, the TypeScript against the module, best of three.
function best(f: () => unknown, n: number): number {
  let bestMs = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    for (let j = 0; j < n; j++) f();
    bestMs = Math.min(bestMs, (performance.now() - t0) / n);
  }
  return bestMs * 1000;
}
{
  const c: Coils = { wire: { kind: "round", width: 1 }, total: 10, along: [{ u: 0, s: 0 }, { u: 10, s: 40 }], r0: 4, r1: 4, length: 40, ground: true, leftHand: false };
  const r = prng(77);
  const { toothed, section } = toothedOf(r);
  const ext: ExtensionSpring = { outside: 12, wire: 1.5, free: 60, length: 62, hook: 3, style: "hook", view: "facing", allCoils: true, leftHand: false };
  const t: TorsionFront = { outside: 12, wire: 1.5, coils: 4, left: { length: 20, direction: "up", orientation: "normal" }, right: { length: 20, direction: "down", orientation: "normal" }, leftHand: false };
  await wasm.use(compiled);
  const modOn = (f: () => unknown) => best(f, 200);
  const rows: [string, () => unknown, () => unknown][] = [
    ["coilCentre (10 coils)", () => coilCentre(c, 0), () => coilCentreTs(c, 0)],
    ["extensionLoops (hook)", () => extensionLoops(ext), () => extensionLoopsTs(ext)],
    ["torsionCoil (4 coils)", () => torsionCoil(t, 0, null), () => torsionCoilTs(t, 0, null)],
    ["toothedSpans (teeth)", () => toothedSpans(toothed, section), () => toothedSpansTs(toothed, section)],
  ];
  for (const [label, routed, ts] of rows) {
    await wasm.use(null);
    const tsUs = modOn(ts);
    await wasm.use(compiled);
    const modUs = modOn(routed);
    console.log(`time ${label}: TypeScript ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us`);
  }
  await wasm.use(null);
  const coilOff = modOn(() => coilSolid(c));
  await wasm.use(compiled);
  const coilOn = modOn(() => coilSolid(c));
  console.log(`time coilSolid (10 coils): TypeScript ${coilOff.toFixed(1)} us, module ${coilOn.toFixed(1)} us`);
  await wasm.use(compiled);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
