// Checks search.wasm (the Rust in ../rust, module 0: fuzzy.rs, op 1, fuzzyMatchEach) against fuzzy.ts's TypeScript body
// (fuzzyMatchEachTs), the same values to the bit, on seeded made-up lists: ASCII, accents, CJK, emoji, empty and blank
// texts, very long texts, mixed case (final sigma, a dotted capital I that lower-cases to two units), punctuation, menu
// labels with "›", ellipses, and lists of 1 to 2,000 texts. Then times the TypeScript against the module on 10,000 names.
// Run from web/:
//   npx tsx packages/search/src/fuzzyEachWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure search.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { fuzzyMatchEach, fuzzyMatchEachTs } from "./fuzzy.ts";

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

const bytes = readFileSync(new URL("../search.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `search.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(20261219);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

const pieces = [
  "Wall", "wall", "WALL", "Round Wall", "Wall Join", "Edit › Copy", "Edit › Copy Attributes", "Modify › Rotate › Rotate…",
  "Rotate Left", "fillColour", "A-Wall", "Design Layers", "Select Similar", "File › Export › PDF…", "Unroll", "Unwalled",
  "Window › Unroll All Palettes", "Create Spaces from Walls…", "Remove Edge Cut", "Rounded Rectangle", "Rectangle",
  "Élément", "café", "naïve", "ÀÉÎ", "straße", "ẞ", "ǅungla", "Ångström", "ÇA VA",
  "墙", "窗户 › 门", "壁 线", "日本語のテキスト", "한국어 문장",
  "🧱 wall", "🏠 house 😀", "👍🏽 thumbs", "éclair", "a b", "x y",
  "ΣΊΣΥΦΟΣ", "İstanbul", "ΑΣ ΟΔΟΣ", "ǈ", "ﬁligree",
  "a-b_c/d.e,f:g;h(i)[j]&k+l'm\"n", "…", "...", "end...", "Rotate…", "(wall)", "[Layer]", "#colour",
  "  spaced  ", "\tTabbed\t", "", " ", "1234 mm", "2.5m", "x".repeat(200),
];
const queries = [
  "wall", "w a", "edit copy", "ro wa", "dl", "ssm", "roll", "", " ", "   ", "ΣΊ", "İs", "i", "a b c d", "rect", "pdf",
  "🧱", "墙", "窗户 门", "wa…", "Rotate...", "walls", "élé", "ß", "ǅu", "a-b", "wall ".repeat(20), "x".repeat(300),
  "fc", "dl ss", "Wall Join", "mm", "  edit  ", " wall", "ro wa",
];

// texts made from one to four pieces, joined by a space, a menu separator or nothing
function randomText(): string {
  const n = 1 + Math.floor(rnd() * 4);
  let s = "";
  for (let i = 0; i < n; i++) {
    if (i > 0) s += pick([" ", " › ", "", "-", "_", "  "]);
    s += pick(pieces);
  }
  if (rnd() < 0.05) s = s.repeat(1 + Math.floor(rnd() * 30));
  return s;
}

/** The same values to the bit: arrays of matches with the same scores and ranges, in order. */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** One list: the module's values against the TypeScript's, or the module hands (and the TypeScript throws too). */
function compareList(query: string, texts: string[], label: string): void {
  let tsOut: unknown = undefined;
  let tsErr: unknown = undefined;
  try {
    tsOut = fuzzyMatchEachTs(query, texts);
  } catch (e) {
    tsErr = e;
  }
  // the TypeScript throws on a list when one text throws (fuzzyMatch reads past a text that lower-cases longer, e.g. a
  // dotted capital I): then each text is compared on its own, so the others still count
  if (tsErr !== undefined && texts.length > 1) {
    for (const t of texts) compareList(query, [t], label);
    return;
  }
  let raw: unknown;
  try {
    raw = wasm.strict(1, [query, texts]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      check(tsErr !== undefined, `${label}: the module hands a text the TypeScript does not throw on (${(e as Error).message})`);
      return;
    }
    check(false, `${label}: the module trapped: ${String(e)}`);
    return;
  }
  check(tsErr === undefined, `${label}: the TypeScript throws where the module answered`);
  if (tsErr !== undefined) return;
  // the routed export decodes the module's answer; it must match the TypeScript body
  const got = fuzzyMatchEach(query, texts);
  check(same(got, tsOut), `${label}: module ${JSON.stringify(got).slice(0, 200)} against TypeScript ${JSON.stringify(tsOut).slice(0, 200)}`);
  check(raw !== undefined && raw !== null, `${label}: the module answered`);
  cases += texts.length;
  nonEmpty += (tsOut as unknown[]).filter((m) => m !== null).length;
}

// ---- seeded lists ----------------------------------------------------------------------

for (let round = 0; round < 260; round++) {
  const count = round % 13 === 0 ? 1 + Math.floor(rnd() * 2000) : 1 + Math.floor(rnd() * 40);
  const texts: string[] = [];
  for (let i = 0; i < count; i++) texts.push(randomText());
  compareList(pick(queries), texts, `round ${round}`);
}
// every query against every piece, one list each
for (const q of queries) compareList(q, pieces, `pieces for ${JSON.stringify(q).slice(0, 30)}`);
// empty lists and a long text
compareList("wall", [], "empty list");
compareList("wall", ["x".repeat(20000) + "wall"], "very long text");
compareList("", ["anything", ""], "empty query");
// dotted capital I: none hands over or throws now, and the module agrees
const handedBefore = handed;
for (const q of ["i", "ist", "İ", "bul", "lay ist", "x"]) compareList(q, ["İ", "İİİ", "İstanbul", "Layer İstanbul", "aİb", "İ İ İ", "Wall İ"], `dotted I for ${q}`);
check(handed === handedBefore, "no dotted capital I text is handed to the TypeScript");

// texts with a lone surrogate never reach the module (UTF-8 cannot hold them): the routed export takes the TypeScript
const lone = ["a\ud800b", "Wall"];
check(JSON.stringify(fuzzyMatchEach("wall", lone)) === JSON.stringify(fuzzyMatchEachTs("wall", lone)), "a lone surrogate is left to the TypeScript, same values");

// ---- timing ----------------------------------------------------------------------------

const names: string[] = [];
const words = ["Wall", "Door", "Window", "Layer", "Symbol", "Class", "Rotate", "Edit › Copy", "Modify › Rotate", "Roof", "Slab", "Stair"];
for (let i = 0; i < 10000; i++) names.push(`${pick(words)} ${i.toString().padStart(5, "0")} ${pick(words)}`);

function time(label: string, f: () => unknown): number {
  f();
  let best = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`  ${label}: ${best.toFixed(3)} ms (best of 5)`);
  return best;
}
const tsMs = time("TypeScript, 10,000 names", () => fuzzyMatchEachTs("wall", names));
const modMs = time("search.wasm, 10,000 names", () => {
  const out = wasm.strict(1, ["wall", names]);
  return out;
});
console.log(`  module against TypeScript: ${(modMs / tsMs).toFixed(2)}x`);

console.log(`fuzzy each: ${cases.toLocaleString("en")} texts checked, ${nonEmpty.toLocaleString("en")} non-empty, ${handed} handed to the TypeScript (it throws there too), ${failures} failures`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
