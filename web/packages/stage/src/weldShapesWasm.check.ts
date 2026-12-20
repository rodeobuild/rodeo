// Checks stage.wasm (the Rust in ../rust/src/weld_shapes.rs, module 23, op 2301) against weldShapes.ts's weldingSymbolTs,
// on seeded made-up symbols: AWS and ISO layouts with arrows above and below, symmetrical welds, across-the-line symbols,
// every glyph (fillets, grooves of every kind, flanges with and without a corner, spots, seams, studs, surfacing, plugs
// and slots), contours and methods, penetrations, staggered welds, weld all around, field flags, tails with notes, texts
// with ASCII and multi-byte characters, sizes from 0 to 12, and NaN and Infinity (handed to the TypeScript). Compares the
// routed export with the TypeScript body, and counts the finite cases compared. Then times the TypeScript against the
// module for a typical symbol.
// Run from web/:
//   npx tsx packages/stage/src/weldShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { weldingSymbol, weldingSymbolTs, type FieldFlag, type FinishContour, type FinishMethod, type GrooveSymbol, type WeldGlyph, type WeldingSymbol, type WeldLayout, type WeldSideData, type WeldStandard } from "./weldShapes.ts";
import { dist } from "@rodeo.build/geom/geom";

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

const rnd = prng(23001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;

const STANDARDS: WeldStandard[] = ["aws", "iso"];
const LAYOUTS: WeldLayout[] = ["aws", "symmetrical", "arrowBelow", "arrowAbove"];
const FIELDS: (FieldFlag | null)[] = [null, null, "topRight", "topLeft", "bottomRight", "bottomLeft"];
const CONTOURS: FinishContour[] = ["none", "none", "flush", "convex", "concave"];
const METHODS: FinishMethod[] = ["U", "U", "C", "G", "H", "M", "R"];
const GROOVES: GrooveSymbol[] = ["none", "bevel", "flareBevel", "flareV", "scarf", "square", "j", "u", "v", "back", "meltThrough", "backing", "backingRemove", "insert"];
const TEXTS = ["", "", "A", "2X", "1/8", "Ø", "ÄÖ", "𝔸", "3 x 50 (150)", "5", "E70XX"];
const FILLINGS = ["", "A", "PL", "Ø6", "ÄB"];
const SIZES = [0.5, 1, 2.5, 3.2, 5, 0.07, 12, 0, -1, NaN, Infinity];
const COORDS = [0, 250, -400.5, 1500, 3.25, NaN];

function glyph(): WeldGlyph {
  const k = pick(["fillet", "groove", "groove", "flange", "spot", "seam", "stud", "surfacing", "plug", "slot"] as const);
  switch (k) {
    case "groove":
      return { kind: "groove", symbol: pick(GROOVES) };
    case "flange":
      return { kind: "flange", corner: chance(0.4) };
    case "plug":
    case "slot":
      return { kind: k, filling: pick(FILLINGS) };
    default:
      return { kind: k };
  }
}

function side(): WeldSideData {
  const d: WeldSideData = {
    glyph: glyph(),
    before: Array.from({ length: Math.floor(rnd() * 3) }, () => pick(TEXTS)),
    after: Array.from({ length: Math.floor(rnd() * 4) }, () => pick(TEXTS)),
    beyond: Array.from({ length: Math.floor(rnd() * 3) }, () => pick(TEXTS)),
    contour: pick(CONTOURS),
    method: pick(METHODS),
    ...(chance(0.2) ? { penetration: true } : {}),
  };
  return d;
}

function symbol(): WeldingSymbol {
  const layout = pick(LAYOUTS);
  const across = chance(0.15) ? side() : null;
  return {
    standard: pick(STANDARDS),
    layout,
    arrowSide: across && chance(0.7) ? null : chance(0.85) ? side() : null,
    otherSide: chance(0.5) ? side() : null,
    across,
    stagger: chance(0.3),
    arrowhead: chance(0.7),
    allAround: chance(0.2),
    field: pick(FIELDS),
    reference: chance(0.6) ? Array.from({ length: Math.floor(rnd() * 3) }, () => pick(TEXTS)) : null,
  };
}

let cases = 0;
let nonEmpty = 0;
let nulls = 0;
let validCompared = 0;
let texts = 0;

const TARGET = 2000;
for (let n = 0; n < 60000 && cases < TARGET; n++) {
  const w = symbol();
  const s = chance(0.9) ? pick(SIZES.slice(0, 9)) : pick(SIZES);
  const shoulder = { x: pick(COORDS), y: pick(COORDS) };
  // the arrow's tip is mostly a few sizes from the shoulder, so that most symbols are drawn
  const far = chance(0.85) ? (2 + rnd() * 8) * (Number.isFinite(s) ? Math.abs(s) : 1) : rnd() * 40;
  const tip = { x: shoulder.x + (chance(0.5) ? far : -far), y: shoulder.y + (chance(0.5) ? far : -far) * rnd() };
  cases++;
  const ts = weldingSymbolTs(tip, shoulder, w, s);
  const routed = weldingSymbol(tip, shoulder, w, s);
  check(same(routed, ts), `weldingSymbol routed ${JSON.stringify([w, tip, shoulder, s])}`);
  if (ts === null) {
    nulls++;
    continue;
  }
  nonEmpty++;
  texts += ts.texts.length;
  if (Number.isFinite(s) && Number.isFinite(tip.x) && Number.isFinite(tip.y) && Number.isFinite(shoulder.x) && Number.isFinite(shoulder.y)) {
    validCompared++;
  }
}

// a typical symbol, timed: an AWS fillet on the arrow side with a size, a length and a root note, a flush contour, and a tail
const typical: WeldingSymbol = {
  standard: "aws",
  layout: "aws",
  arrowSide: { glyph: { kind: "fillet" }, before: ["5"], after: ["150"], beyond: [], contour: "flush", method: "M" },
  otherSide: { glyph: { kind: "groove", symbol: "v" }, before: ["3"], after: [], beyond: ["60"], contour: "none", method: "U" },
  across: null,
  stagger: false,
  arrowhead: true,
  allAround: false,
  field: "topRight",
  reference: ["E70XX"],
};
const typicalTip = { x: 60, y: 20 };
const typicalShoulder = { x: 10, y: 4 };
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => weldingSymbolTs(typicalTip, typicalShoulder, typical, 3.5));
const wasmTime = timeOf(() => weldingSymbol(typicalTip, typicalShoulder, typical, 3.5));
check(same(weldingSymbol(typicalTip, typicalShoulder, typical, 3.5), weldingSymbolTs(typicalTip, typicalShoulder, typical, 3.5)), "the typical symbol agrees");
check(dist(typicalTip, typicalShoulder) >= 3.5, "the typical arrow is long enough to draw");
console.log(`timing, weldingSymbol typical (AWS fillet arrow side with sizes, V groove other side, tail): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);

console.log(`weldingSymbol: ${cases} cases, ${nonEmpty} symbols drawn (${texts} texts), ${nulls} empty, ${validCompared} valid compared (finite inputs, drawn), failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
