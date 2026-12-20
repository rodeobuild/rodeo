// Checks the ground section's geometry (studies/groundSection.ts) under Node: site.wasm's module 38 (op 3801, ../../rust/src/
// section_frame.rs) against the TypeScript body sectionFrameTs and against main's geometry frozen in groundSectionMain.ref.ts,
// the same values to the bit. Inputs: seeded sections (widths from 2 to 200 m, reliefs, dips, seeds, water tables with and
// without a water line, the four foundation kinds, trees wanted or not, scales from 0.5 to 3.7, scale bars and depth steps),
// and degenerate cases: a zero width, no relief, a water table at or below the base, the tree off, equal base and surface.
// Each pass runs twice: with the module in use (its answers also asked of wasm.strict), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/groundSectionWasm.check.ts </dev/null

import type { Pt } from "@rodeo.build/vwx";
import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { sectionFrame, sectionFrameTs, decodeSection, type SectionFrame, type SectionInput } from "./groundSection.ts";
import { sectionMain, type SectionMain } from "./groundSectionMain.ref.ts";

let failures = 0;
let comparisons = 0;
let answered = 0;
function check(ok: boolean, what: string): void {
  comparisons++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const same = (a: number, b: number): boolean => Object.is(a, b);
const samePt = (a: Pt, b: Pt): boolean => same(a.x, b.x) && same(a.y, b.y);
const samePts = (a: readonly Pt[], b: readonly Pt[]): boolean => a.length === b.length && a.every((p, i) => samePt(p, b[i]!));
const sameNums = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => same(v, b[i]!));
const samePairs = (a: readonly (readonly [Pt, Pt])[], b: readonly (readonly [Pt, Pt])[]): boolean => a.length === b.length && a.every((s, i) => samePt(s[0], b[i]![0]) && samePt(s[1], b[i]![1]));

/** The first way a frame differs from main's, or null when none. */
function differs(got: SectionFrame, want: SectionMain): string | null {
  if (!samePts(got.water, want.water)) return "water line";
  if (!samePts(got.waterMark.triangle, want.waterMark.triangle) || !samePt(got.waterMark.label, want.waterMark.label)) return "water mark";
  if ((got.tree === null) !== (want.tree === null)) return "tree shown";
  if (got.tree && want.tree) {
    if (!sameNums(got.tree.trunk, want.tree.trunk)) return "trunk";
    if (!samePt(got.tree.crown.centre, want.tree.crown.centre) || !same(got.tree.crown.radius, want.tree.crown.radius)) return "crown";
    if (!samePairs(got.tree.roots, want.tree.roots)) return "roots";
  }
  if ((got.building === null) !== (want.building === null)) return "building shown";
  if (got.building && want.building) {
    if (!sameNums(got.building.outline, want.building.outline)) return "outline";
    if (!samePt(got.building.toe, want.building.toe)) return "toe";
    if (got.building.blocks.length !== want.building.blocks.length) return "block count";
    for (let i = 0; i < want.building.blocks.length; i++) {
      const g = got.building.blocks[i]!;
      const w = want.building.blocks[i]!;
      if (g.tag !== w.tag || !sameNums(g.r, w.r)) return `block ${i}`;
    }
  }
  if (!same(got.bar.yb, want.bar.yb) || !same(got.bar.tick, want.bar.tick)) return "scale bar";
  if (!samePairs([got.bar.line], [want.bar.line])) return "scale line";
  if (!samePairs(got.bar.ticks, want.bar.ticks)) return "scale ticks";
  if (!samePairs([got.depth.axis], [want.depth.axis])) return "depth axis";
  if (got.depth.ticks.length !== want.depth.ticks.length) return "depth tick count";
  for (let i = 0; i < want.depth.ticks.length; i++) {
    const g = got.depth.ticks[i]!;
    const w = want.depth.ticks[i]!;
    if (!same(g.metres, w.metres) || !samePairs([g.seg], [w.seg]) || !samePt(g.label, w.label)) return `depth tick ${i}`;
  }
  return null;
}

const rnd = prng(20261227);
const BUILDINGS = ["none", "pad", "basement", "piles"] as const;
const geo = (width: number, relief: number, dip: number, seed: number) => ({ layers: [], width, relief, dip, wavy: 0.4, seed });
const cases: { label: string; s: SectionInput }[] = [];
function input(width: number, relief: number, seed: number, label: string, o: Partial<SectionInput> = {}): void {
  const base = o.base ?? 0;
  const k = o.k ?? 1;
  cases.push({
    label,
    s: {
      geo: geo(width, relief, -4 + 8 * rnd(), seed),
      total: 30,
      k,
      text: 1 + 4 * rnd(),
      small: 0.8 + 2 * rnd(),
      waterTable: o.waterTable ?? 4.5,
      building: o.building ?? BUILDINGS[Math.floor(rnd() * 4)]!,
      foundDepth: 0.3 + 8 * rnd(),
      tree: o.tree ?? rnd() < 0.5,
      base,
      s0: o.s0 ?? base + 50 * rnd(),
      barLength: [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000][Math.floor(rnd() * 11)]!,
      depthStep: [0.5, 1, 2, 5][Math.floor(rnd() * 4)]!,
      ...o,
    },
  });
}
for (let i = 0; i < 300; i++) input(2 + 198 * rnd(), 30 * rnd(), 1 + Math.floor(rnd() * 999), `seeded ${i}`, { k: [0.5, 1, 3.7][Math.floor(rnd() * 3)] });
input(0, 1.2, 1, "a zero width", { k: 1 });
input(30, 0, 2, "no relief", { k: 1 });
input(30, Number.NaN, 2, "a NaN relief", { k: 1 });
input(30, 1.2, 3, "a water table at the base", { waterTable: 0 });
input(30, 1.2, 3, "a water table below the section", { waterTable: 40 });
input(30, 1.2, 4, "the tree off", { tree: false, building: "none" });
input(9, 1.2, 4, "a narrow section with a basement", { building: "basement", tree: true });
input(150, 2, 5, "the widest tree", { building: "none", tree: true });
input(160, 2, 5, "too wide for a tree", { building: "none", tree: true });
input(30, 1.2, 6, "equal base and surface", { base: 10, s0: 10 });

function pass(mode: "module" | "typescript"): { frames: number } {
  let frames = 0;
  for (const c of cases) {
    const want = sectionMain(c.s);
    const ts = sectionFrameTs(c.s);
    const d1 = differs(ts, want);
    check(d1 === null, `${mode} TypeScript body, ${c.label}: ${d1 ?? "same"}`);
    const routed = sectionFrame(c.s);
    const d2 = differs(routed, want);
    check(d2 === null, `${mode} routed, ${c.label}: ${d2 ?? "same"}`);
    if (mode === "module") {
      const flat = Float64Array.of(c.s.k, c.s.geo.width, c.s.geo.relief, c.s.geo.seed, c.s.waterTable, c.s.text, c.s.small, c.s.building === "none" ? 0 : c.s.building === "pad" ? 1 : c.s.building === "basement" ? 2 : 3, c.s.foundDepth, c.s.tree ? 1 : 0, c.s.base, c.s.s0, c.s.barLength, c.s.depthStep, c.s.total, 0, 0, 0, 0);
      const direct = wasm.strict(3801, [flat]);
      if (direct instanceof Float64Array) {
        answered++;
        const d3 = differs(decodeSection(direct, c.s), want);
        check(d3 === null, `module answer, ${c.label}: ${d3 ?? "same"}`);
      }
    }
    frames++;
  }
  return { frames };
}

const inModule = pass("module");
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript pass");
const inTs = pass("typescript");

console.log(`${comparisons} comparisons (module pass ${inModule.frames} sections; TypeScript pass ${inTs.frames}; ${answered} strict module answers); ${failures} failures`);
