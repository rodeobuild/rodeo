// Checks building.wasm's module 32 (rust/src/dormer.rs: op 3201 buildDormers, op 3202 parseDormers, op 3203 siteOf) against dormerShapes.ts's
// TypeScript bodies, and those against the frozen main copy (dormersMain.ref.ts, check-only), to the bit: the same faces in order, the same
// plan lines, the same roof, the same messages, on seeded made-up roofs and dormer lists. The roofs are L and square outlines, gabled and
// not, pitched from 20 to 50 degrees; the dormers are gable and shed, on or off the roof, overlapping, on hips and valleys, with zero and
// huge sizes, windows and none, and some non-finite numbers; the texts are made-up and bad ones (blanks, short rows, unknown forms, edges
// out of the outline, pitches out of range, numbers that don't read). Then times a roof with four dormers, TypeScript against the module.
// Run from web/:
//   npx tsx packages/building/src/dormersWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  buildDormersTs,
  buildDormersWasm,
  parseDormersTs,
  parseDormersWasm,
  siteOfTs,
  siteOfWasm,
  type DormerBuild,
  type DormerRoof,
  type DormerRow,
  type DormerSite,
} from "./dormerShapes.ts";
import * as main from "./dormersMain.ref.ts";
import { buildRoof, eaveTopFor, roofProblemTs, type RoofSpec } from "./roofShapes.ts";

let failures = 0;
let cases = 0;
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

/** A roof's ring from its outline (anticlockwise, the outline's own edge numbers), with the levels the editor's roof kind passes. */
function highest(faces: readonly number[][]): number {
  let top = -Infinity;
  for (const f of faces) for (let i = 2; i < f.length; i += 3) top = Math.max(top, f[i]);
  return top;
}

interface Made {
  readonly spec: RoofSpec;
  readonly roof: DormerRoof;
  readonly outline: Pt[];
}

/** A made-up roof, or null when its spec has a problem or the roof can't be built. */
function roofOf(r: () => number): Made | null {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const w = Math.round(f(8000, 20000) / 10) * 10;
  const d = Math.round(f(6000, 16000) / 10) * 10;
  const outline: Pt[] =
    r() < 0.5
      ? [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: d },
          { x: 0, y: d },
        ]
      : (() => {
          const w2 = Math.round((w * f(0.3, 0.8)) / 10) * 10;
          const d1 = Math.round((d * f(0.3, 0.8)) / 10) * 10;
          return [
            { x: 0, y: 0 },
            { x: w, y: 0 },
            { x: w, y: d1 },
            { x: w2, y: d1 },
            { x: w2, y: d },
            { x: 0, y: d },
          ];
        })();
  const gables = new Set<number>();
  for (let e = 0; e < outline.length; e++) if (r() < 0.2) gables.add(e);
  const spec: RoofSpec = {
    eave: "square",
    vertical: 0,
    thickness: Math.round(f(150, 300) / 5) * 5,
    bearingInset: Math.round(f(0, 100) / 5) * 5,
    outline,
    gables,
    pitch: (f(20, 40) * Math.PI) / 180,
    bearingHeight: 2400,
    overhang: Math.round(f(100, 400) / 5) * 5,
    gableWall: 0,
  };
  if (roofProblemTs(spec)) return null;
  const bare = buildRoof({ ...spec, gableWall: 0 });
  if (!bare) return null;
  const roof: DormerRoof = {
    ring: outline,
    eaves: bare.eaves,
    overhang: spec.overhang,
    gables: spec.gables,
    top0: eaveTopFor(spec),
    tanOf: () => Math.tan(spec.pitch),
    solid: bare.solid,
    plumb: spec.thickness / Math.cos(spec.pitch),
    ridge: highest(bare.solid),
  };
  return { spec, roof, outline };
}

/** A made-up dormer row on one of the outline's edges; mostly sensible, sometimes zero, huge or not a number. */
function rowOf(r: () => number, n: number, outline: readonly Pt[]): DormerRow {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const edge = 1 + Math.floor(r() * n);
  const a = outline[edge - 1];
  const b = outline[edge % n];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const pick = (v: number, bad: number): number => (r() < 0.02 ? bad : v);
  const pitch = r() < 0.5 ? null : Math.round(f(5, 70));
  return {
    edge,
    at: Math.round(f(0, len) / 10) * 10,
    width: pick(r() < 0.04 ? 0 : r() < 0.04 ? 1e6 : Math.round(f(600, 4000) / 10) * 10, Number.NaN),
    height: pick(r() < 0.05 ? 0 : Math.round(f(300, 2000) / 10) * 10, Number.POSITIVE_INFINITY),
    form: r() < 0.5 ? "Gable" : "Shed",
    setback: Math.round(f(0, 1500) / 10) * 10,
    pitch,
    window: r() < 0.6,
    overhang: Math.round(f(0, 400)),
    wall: r() < 0.05 ? f(20, 60) : Math.round(f(80, 300) / 10) * 10,
  };
}

/** A dormer that mostly fits: on the middle of an edge, sized to its wall and slope, so most cases are made. */
function goodRowOf(r: () => number, open: readonly number[], outline: readonly Pt[]): DormerRow {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const edge = open[Math.floor(r() * open.length)];
  const n = outline.length;
  const a = outline[edge - 1];
  const b = outline[edge % n];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return {
    edge,
    at: Math.round((len * f(0.3, 0.7)) / 10) * 10,
    width: Math.round(f(900, 1800) / 10) * 10,
    height: Math.round(f(400, 900) / 10) * 10,
    form: r() < 0.5 ? "Gable" : "Shed",
    setback: Math.round(f(200, 600) / 10) * 10,
    pitch: r() < 0.6 ? null : Math.round(f(20, 60)),
    window: r() < 0.6,
    overhang: Math.round(f(0, 200)),
    wall: Math.round(f(80, 200) / 10) * 10,
  };
}

/** The row as the Dormers field's text, with the odd variation the parser must read the same way. */
function textOf(r: () => number, rows: readonly DormerRow[]): string {
  const sep = r() < 0.3 ? " | " : "|";
  return rows
    .map((row) => {
      const cols = [row.edge, row.at, row.width, row.height, r() < 0.3 ? row.form.toUpperCase() : row.form, row.setback, row.pitch ?? "", row.window ? "yes" : "no", row.overhang, row.wall];
      const keep = r() < 0.2 ? 5 + Math.floor(r() * 5) : cols.length;
      return cols
        .slice(0, keep)
        .map((c) => String(c))
        .join(sep);
    })
    .join(r() < 0.5 ? ";" : "\n");
}

const BAD_TEXTS = [
  "",
  " ",
  "\n\n",
  "1|2|3|4",
  "1|2|3|4|Gable|600|||a|b|c|d|e|f",
  "9 | 1000 | 1800 | 900 | Gable",
  "1.5 | 1000 | 1800 | 900 | Gable",
  "0 | 1000 | 1800 | 900 | Gable",
  "1 | abc | 1800 | 900 | Gable",
  "1 | 1000 | 0 | 900 | Gable",
  "1 | 1000 | 1800 | 0 | Gable",
  "1 | 1000 | 1800 | 900 | Hip",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 2",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 80",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 40 | maybe",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 40 | yes | x",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 40 | yes | 150 | 40",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 40 | no | 150 | 60",
  "| 1000 | 1800 | 900 | Gable",
  "1 | 1000 | 1800 | 900 | Gable | x | 40",
  "1 | 1000 | 1800 | 900 | Shed |  |  | yes | 1e3",
  "1 | 1000 | 1800 | 900 | Gable; 2 | 1000 | 1800 | 900 | Shed",
  "﻿1 | 1000 | 1800 | 900 | Gable",
  "1 | 1000 | 1800 | 900 | Gable\u0085",
  "1 | 1000 | " + "9".repeat(400) + " | 900 | Gable",
  "1 | 1000 | 1800 | 9" + "9".repeat(400) + " | Gable",
  "1 | 1000 | 1800 | 900 | Gable | 9e9",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 5",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 75",
  "1 | 1000 | 1800 | 900 | Gable | 600 | 4.9",
];

/** The parse of a text, three ways: the TypeScript body, the module alone, and the main copy. */
function compareParse(typed: string, count: number, what: string): void {
  cases++;
  const ts = parseDormersTs(typed, count);
  const wasmOut = parseDormersWasm(typed, count);
  const mainOut = main.parseDormers(typed, count);
  check(same(ts, wasmOut), `parse ${what}: module vs TypeScript`);
  check(same(ts, mainOut), `parse ${what}: TypeScript vs main`);
}

/** The site of a row on a roof's ring edge, three ways. */
function compareSite(row: DormerRow, ringEdge: number, outline: readonly Pt[], what: string): DormerSite | string {
  cases++;
  const ts = siteOfTs(row, ringEdge, outline, outline);
  const wasmOut = siteOfWasm(row, ringEdge, outline, outline);
  const mainOut = main.siteOf(row, ringEdge, outline, outline);
  check(same(ts, wasmOut), `site ${what}: module vs TypeScript`);
  check(same(ts, mainOut), `site ${what}: TypeScript vs main`);
  return ts;
}

/** Every dormer of a roof, three ways: the module, the TypeScript body and the main copy. */
function compareBuild(rows: readonly DormerRow[], sites: readonly DormerSite[], roof: DormerRoof, what: string): DormerBuild {
  cases++;
  const ts = buildDormersTs(rows, sites, roof);
  const wasmOut = buildDormersWasm(rows, sites, roof);
  const mainOut = main.buildDormers(rows, sites, roof);
  check(same(ts, wasmOut), `build ${what}: module vs TypeScript`);
  check(same(ts, mainOut), `build ${what}: TypeScript vs main`);
  return ts;
}

const rand = prng(20261220);
const why = new Map<string, number>();
let built = 0;
let failed = 0;
let siteFailed = 0;
let siteOk = 0;
let roofs = 0;
let hit = 0;
for (let k = 0; k < 260; k++) {
  const made = roofOf(rand);
  if (!made) continue;
  roofs++;
  const { roof, outline } = made;
  const n = outline.length;
  const open = Array.from({ length: n }, (_, e) => e + 1).filter((e) => !roof.gables.has(e - 1));
  if (open.length === 0) continue;
  const count = 1 + Math.floor(rand() * 4);
  const rows: DormerRow[] = [];
  const sites: DormerSite[] = [];
  let ok = true;
  const good = k % 2 === 0;
  for (let i = 0; i < count; i++) {
    const row = good ? goodRowOf(rand, open, outline) : rowOf(rand, n, outline);
    // on most cases the dormer's ring edge is its edge; now and then it isn't on the outline at all
    const ringEdge = rand() < 0.03 ? -1 : row.edge - 1;
    const site = compareSite(row, ringEdge, outline, `case ${k} row ${i}`);
    if (typeof site === "string") {
      siteFailed++;
      ok = false;
      continue;
    }
    siteOk++;
    rows.push(row);
    sites.push(site);
  }
  if (!ok || rows.length === 0) {
    // a dormer off the outline: the messages still have to match, the rest of the case is skipped
    if (rows.length === 0) continue;
  }
  // a text of these rows, and the parse of it, with a count that sometimes leaves an edge out
  const typed = textOf(rand, rows);
  compareParse(typed, n - (rand() < 0.1 ? 1 : 0), `case ${k}`);
  const b = compareBuild(rows, sites, roof, `case ${k}`);
  built++;
  if (b.problem !== null) {
    failed++;
    const kind = b.problem.replace(/^Dormers? [\d ]+(and \d+ )?(: |overlap)?/, "").replace(/\d+/g, "N");
    why.set(kind, (why.get(kind) ?? 0) + 1);
  }
  if (b.roofSolid) hit++;
}
for (const [kind, c] of why) console.log(`  ${c} x ${kind}`);
console.log(`roofs ${roofs}, dormer builds ${built} (${failed} with a problem, ${hit} with a cut roof); sites ${siteOk} on the outline, ${siteFailed} off it`);

// the texts the parser must refuse or read the same way, bad ones included
for (const [i, t] of BAD_TEXTS.entries()) compareParse(t, 4, `bad ${i}`);
for (let k = 0; k < 120; k++) {
  const alphabet = "0123456789.|;\n Gablesh ShedYES no";
  let s = "";
  const len = Math.floor(rand() * 60);
  for (let j = 0; j < len; j++) s += alphabet[Math.floor(rand() * alphabet.length)];
  compareParse(s, 1 + Math.floor(rand() * 6), `junk ${k}`);
}

// the dormers' own messages: an overlap, a dormer off the roof, a dormer on a gable, a too-narrow one, with fixed numbers
{
  const made = roofOf(prng(7)) ?? roofOf(prng(8));
  if (made) {
    const { roof, outline } = made;
    const base: DormerRow = { edge: 1, at: 1000, width: 1800, height: 900, form: "Gable", setback: 600, pitch: null, window: true, overhang: 150, wall: 150 };
    const sites = [0, 1].map((): DormerSite => ({ e: 0, s: 1000 }));
    compareBuild([base, { ...base, at: 1100 }], sites, roof, "overlap");
    compareBuild([{ ...base, width: 100 }], [{ e: 0, s: 1000 }], roof, "too narrow");
    compareBuild([{ ...base, form: "Shed", pitch: 90 }], [{ e: 0, s: 1000 }], roof, "shed steeper than the slope");
    compareBuild([{ ...base, height: 1e9 }], [{ e: 0, s: 1000 }], roof, "over the ridge");
    compareBuild([{ ...base, height: 0, window: false, wall: 60 }], [{ e: 0, s: 1000 }], roof, "shallow");
    compareBuild([{ ...base, overhang: 1e6 }], [{ e: 0, s: 1000 }], roof, "overhang past the slope");
    compareBuild([{ ...base, width: 1e6 }], [{ e: 0, s: 1000 }], roof, "huge width");
    compareBuild([{ ...base, width: Number.NaN }], [{ e: 0, s: 1000 }], roof, "not a number width");
    compareBuild([{ ...base, edge: 2 }], [{ e: 1, s: 500 }], roof, "second edge");
    compareSite({ ...base, edge: 1, at: 1e9 }, 0, outline, "past its end");
    compareSite(base, -1, outline, "off the outline");
  }
}

// time a roof with four dormers that are made, TypeScript against the module
{
  const r = prng(99);
  let rows: DormerRow[] = [];
  let sites: DormerSite[] = [];
  let timed: Made | null = null;
  for (let k = 0; k < 400 && !timed; k++) {
    const made = roofOf(r);
    if (!made) continue;
    const open = Array.from({ length: made.outline.length }, (_, e) => e + 1).filter((e) => !made.roof.gables.has(e - 1));
    const tryRows: DormerRow[] = [];
    const trySites: DormerSite[] = [];
    for (let i = 0; i < 4 && open.length; i++) {
      const row = goodRowOf(r, open, made.outline);
      const site = siteOfTs(row, row.edge - 1, made.outline, made.outline);
      if (typeof site === "string") continue;
      tryRows.push(row);
      trySites.push(site);
    }
    if (tryRows.length < 4) continue;
    if (buildDormersTs(tryRows, trySites, made.roof).problem !== null) continue;
    timed = made;
    rows = tryRows;
    sites = trySites;
  }
  if (timed) {
    const roof = timed.roof;
    const calls = 60;
    let tsBest = Infinity;
    let wasmBest = Infinity;
    for (let rep = 0; rep < 3; rep++) {
      let t0 = performance.now();
      for (let c = 0; c < calls; c++) buildDormersTs(rows, sites, roof);
      tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
      t0 = performance.now();
      for (let c = 0; c < calls; c++) buildDormersWasm(rows, sites, roof);
      wasmBest = Math.min(wasmBest, (performance.now() - t0) / calls);
    }
    const faces = buildDormersTs(rows, sites, roof);
    console.log(`four dormers on a roof (${rows.length} made, ${faces.roofSolid ? "cut" : "no cut"}): TypeScript ${tsBest.toFixed(3)} ms, module ${wasmBest.toFixed(3)} ms (best of 3 x ${calls})`);
  } else console.log("no roof with four dormers found for timing");
}

console.log(`cases ${cases}, failures: ${failures}`);
if (failures) process.exitCode = 1;
