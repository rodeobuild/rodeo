// Checks building.wasm (the Rust in ../rust, module 19: power.rs, op 1901 distributor and op 1902 componentGlyph) against
// powerShapes.ts's TypeScript bodies (distributorTs, componentGlyphTs): the same drawing to the bit, or the same message, on
// seeded made-up distributors (widths and depths of 0 to 2 m, 0 to 50 outputs, IDs and names blank or padded, output lengths
// null or not) and components of all five kinds at several scales and turns. A field that is not a number is handed over.
// Then checks the routed exports and times the TypeScript against the module for a typical distributor and glyph. Run from web/:
//   npx tsx packages/building/src/powerWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { componentGlyph, componentGlyphTs, distributor, distributorTs, type ComponentKind, type Distributor } from "./powerShapes.ts";

let failures = 0;
let disValid = 0;
let disPlans = 0;
let disMessages = 0;
let disHanded = 0;
let glyValid = 0;
let glyHanded = 0;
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

const rand = prng(0xb00f);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** The drawing as the module's answer lays it out: flat outline, circles and texts, and the labels. */
function flatOf(m: { outlines: { x: number; y: number }[][]; circles: { center: { x: number; y: number }; radius: number }[]; texts: { at: { x: number; y: number }; text: string; height: number }[] }): unknown {
  return {
    outline: m.outlines[0]!.flatMap((q) => [q.x, q.y]),
    circles: m.circles.flatMap((c) => [c.center.x, c.center.y, c.radius]),
    texts: m.texts.flatMap((t) => [t.at.x, t.at.y, t.height]),
    labels: m.texts.map((t) => t.text),
  };
}

function checkDistributor(d: Distributor, textSize: number, angle: number, isValid: boolean): void {
  const tsOut = tsOr(() => distributorTs(d, textSize, angle));
  const raw = strictOr(1901, [d.width, d.depth, d.outputs, d.id, d.name, d.outputLength, textSize, angle]);
  const routed = tsOr(() => distributor(d, textSize, angle));
  if (raw === HANDED) {
    disHanded++;
    check(same(routed, tsOut), `distributor: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) disValid++;
  check(tsOut !== undefined, `distributor: the TypeScript answers (valid=${isValid})`);
  if (tsOut === undefined) return;
  if (typeof tsOut === "string") {
    disMessages++;
    check(raw === tsOut, `distributor: the module gives the message "${tsOut}"`);
  } else {
    disPlans++;
    const rw = raw as { outline: ArrayLike<number>; circles: ArrayLike<number>; texts: ArrayLike<number>; labels: string[] };
    const rawFlat = { outline: Array.from(rw.outline), circles: Array.from(rw.circles), texts: Array.from(rw.texts), labels: Array.from(rw.labels) };
    check(same(rawFlat, flatOf(tsOut)), `distributor: module agrees with distributorTs`);
  }
  check(same(routed, tsOut), `distributor: routed distributor agrees with distributorTs`);
}

function checkGlyph(kind: ComponentKind, sx: number, sy: number, angle: number): void {
  const tsOut = tsOr(() => componentGlyphTs(kind, sx, sy, angle));
  const raw = strictOr(1902, [kind, sx, sy, angle]) as { base: ArrayLike<number>; top: ArrayLike<number> } | symbol;
  const routed = tsOr(() => componentGlyph(kind, sx, sy, angle));
  if (raw === HANDED) {
    glyHanded++;
    check(same(routed, tsOut), `glyph: handed input gives the TypeScript's answer`);
    return;
  }
  glyValid++;
  check(tsOut !== undefined, `glyph: the TypeScript answers (${kind})`);
  if (tsOut === undefined) return;
  const r = raw as { base: ArrayLike<number>; top: ArrayLike<number> };
  check(same({ base: Array.from(r.base), top: Array.from(r.top) }, { base: tsOut.base.flatMap((q) => [q.x, q.y]), top: tsOut.top.flatMap((q) => [q.x, q.y]) }), `glyph: module agrees with componentGlyphTs (${kind})`);
  check(same(routed, tsOut), `glyph: routed componentGlyph agrees with componentGlyphTs (${kind})`);
}

const idNames = ["D1", "", "  DB 2 ", "x", "  ", "Panel-A/3", " Main "];
for (let i = 0; i < 4000; i++) {
  const d: Distributor = {
    width: pick([between(50, 2000), between(50, 2000), between(50, 2000), between(0, 40)]),
    depth: pick([between(50, 1500), between(50, 1500), between(50, 1500), 0, -3]),
    outputs: pick([0, 1, 2, 5, 12, 24, 48, between(0, 48), between(0, 48), between(0, 48), 49, -1, 2.5]),
    id: pick(idNames),
    name: pick(idNames),
    outputLength: pick([null, null, 500, 1500, 0, -5]),
  };
  const textSize = pick([50, 120, 300, 0]);
  const angle = pick([0, between(-4, 4), Math.PI / 2, -Math.PI / 4]);
  const valid = d.width > 0 && d.depth > 0 && d.outputs >= 0 && d.outputs <= 48 && (d.outputLength === null || d.outputLength > 0);
  checkDistributor(d, textSize, angle, valid);
}
// the component glyphs: five kinds, several scales and turns
const kinds: ComponentKind[] = ["source", "input", "protector", "output", "consumer"];
for (let i = 0; i < 1500; i++) {
  checkGlyph(pick(kinds), pick([1, 0.5, 2, 3.5, between(0.1, 4), 0]), pick([1, 0.25, 1.5, between(0.1, 4), -1]), pick([0, Math.PI / 3, between(-4, 4)]));
}
// handed: a field that is not a number goes to the TypeScript, which gives its answer
for (let i = 0; i < 30; i++) {
  checkDistributor({ width: 600, depth: 300, outputs: 4, id: "D1", name: "Main", outputLength: null }, 120, 0.3, false);
  checkDistributor({ width: 600, depth: 300, outputs: "4" as unknown as number, id: "D1", name: "Main", outputLength: null }, 120, 0.3, false);
  checkGlyph("protector", "1" as unknown as number, 1, 0.2);
}

// a typical distributor and glyph: routed equals TypeScript, and timings
const typicalDist: Distributor = { width: 600, depth: 300, outputs: 8, id: "DB1", name: "Ground floor", outputLength: 1500 };
check(same(distributor(typicalDist, 120, 0.3), distributorTs(typicalDist, 120, 0.3)), "typical distributor: routed equals TypeScript");
check(same(componentGlyph("source", 1, 1, 0.3), componentGlyphTs("source", 1, 1, 0.3)), "typical glyph: routed equals TypeScript");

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
time("distributor, 8 outputs, TypeScript", () => distributorTs(typicalDist, 120, 0.3), 3000);
time("distributor, 8 outputs, module (routed)", () => distributor(typicalDist, 120, 0.3), 3000);
time("source glyph, TypeScript", () => componentGlyphTs("source", 1, 1, 0.3), 5000);
time("source glyph, module (routed)", () => componentGlyph("source", 1, 1, 0.3), 5000);

console.log(`power distributor: ${disValid} valid compared (${disPlans} drawings, ${disMessages} messages), ${disHanded} handed, ${failures} failures so far`);
console.log(`power glyph: ${glyValid} compared, ${glyHanded} handed`);
console.log(failures === 0 ? `power: all ${disValid + glyValid} valid and ${disHanded + glyHanded} handed inputs agree with the TypeScript` : `power: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
