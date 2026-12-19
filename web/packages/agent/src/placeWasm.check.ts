// Checks paletteIndices (agent.wasm operation 451, in ../rust/src/place.rs) against paletteIndicesTs, the TypeScript that
// placeParts' colour matching runs. Made-up palettes and wanted colours, seeded: valid "#rrggbb" in both cases, prefixes
// with trailing text (the regex takes the first six digits), "#rgb" (not read: grey), short and empty strings, colours
// that are not hex, duplicated palette entries (ties: the first wins), an empty palette (index 0), palette entries that
// cannot be read (left out), and a timing run on a larger drawing. Run from web/:
//   npx tsx packages/agent/src/placeWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { paletteIndicesTs } from "./place.ts";

let failures = 0;
let cases = 0;
let withPalette = 0;

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) {
  console.log("FAIL agent.wasm did not start");
  process.exit(1);
}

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
const rnd = prng(20261220);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const hex = (n: number): string => Math.floor(n).toString(16).padStart(2, "0");
const hexColour = (): string => `#${hex(rnd() * 256)}${hex(rnd() * 256)}${hex(rnd() * 256)}`;

/** css strings the drawing or the build might carry */
function css(): string {
  return pick([
    hexColour(),
    hexColour().toUpperCase(),
    hexColour() + " trailing text",
    `${hexColour()}ff`,
    `#${hex(rnd() * 256).slice(0, 1)}bc`,
    "#abc",
    "#12345",
    "#gg0000",
    "rgb(1, 2, 3)",
    "red",
    "",
    "#",
    "#aabbc",
    "x#aabbcc",
    "#ÄÄÄÄÄÄ",
    hexColour(),
    hexColour(),
  ]);
}

function check(label: string, palette: { index: number; css: string }[], wants: string[]): void {
  cases++;
  if (palette.length) withPalette++;
  const got = wasm.strict(451, [palette, wants]);
  const ts = paletteIndicesTs(palette, wants);
  const d = differ(got, ts, label);
  if (d) {
    failures++;
    console.log(`FAIL ${label}: ${d.slice(0, 240)}`);
  }
}

for (let n = 0; n < 1500; n++) {
  const size = pick([0, 1, 2, 5, 12, 40, 64]);
  const palette = Array.from({ length: size }, (_, i) => ({ index: pick([i, i, i + 100, i * 2 + 1]), css: css() }));
  if (rnd() < 0.2 && palette.length) palette.push({ ...palette[0], index: 999 });
  const wants = Array.from({ length: Math.floor(rnd() * 30) }, () => css());
  check(`random ${n}`, palette, wants);
}
check("empty palette", [], ["#112233", "#445566"]);
check("no wants", [{ index: 3, css: "#000000" }], []);
check("ties keep the first", [{ index: 7, css: "#808080" }, { index: 9, css: "#808080" }], ["#808080"]);
check("unreadable palette left out", [{ index: 4, css: "red" }, { index: 5, css: "#ffffff" }], ["#000000"]);
check("only unreadable palette", [{ index: 4, css: "red" }], ["#000000"]);

// timing: a palette of 256 colours against 2,000 wanted ones (the check prints the two)
const bigPalette = Array.from({ length: 256 }, (_, i) => ({ index: i, css: hexColour() }));
const bigWants = Array.from({ length: 2000 }, () => hexColour());
function best(fn: () => unknown, n: number): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t = performance.now();
    for (let k = 0; k < n; k++) fn();
    b = Math.min(b, (performance.now() - t) / n);
  }
  return b;
}
const modMs = best(() => wasm.strict(451, [bigPalette, bigWants]), 20);
const tsMs = best(() => paletteIndicesTs(bigPalette, bigWants), 20);
console.log(`timing, 256 palette colours and 2,000 wanted: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, with a palette ${withPalette}, failures ${failures}`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
