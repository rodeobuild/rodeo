// Checks the daylight study's geometry (studies/daylight.ts) under Node: site.wasm's module 35 (op 3501, ../../rust/src/
// daylight_frame.rs) against the TypeScript body daylightFrameTs and against main's code frozen in daylightMain.ref.ts, the
// same values to the bit. Inputs: seeded years of 365 or 366 days with one or four altitudes (sun rows with up, down and
// crossing windows, zero and non-finite figures, rise after set, shifts of summer time), chart and ring forms at sizes from
// zero to 300, and degenerate cases: the sun up or down all year, a NaN noon, a zero size, equal rise and set. Each pass runs
// twice: with the module in use (its answers also asked of wasm.strict), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/daylightWasm.check.ts </dev/null

import type { Pt } from "@rodeo.build/vwx";
import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import type { SunCrossing, SunRow } from "../daylight.ts";
import { daylightFrame, daylightFrameTs, decodeDaylight, type DaylightFrame, type DaylightInput } from "./daylight.ts";
import { daylightMain, type DaylightMain } from "./daylightMain.ref.ts";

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

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
function num(rnd: () => number, lo: number, hi: number, degenerate = 0.02): number {
  const d = rnd();
  if (d < degenerate / 2) return 0;
  if (d < degenerate) return NON_FINITE[Math.floor(rnd() * 3)]!;
  return lo + (hi - lo) * rnd();
}

const same = (a: number, b: number): boolean => Object.is(a, b);
const samePt = (a: Pt, b: Pt): boolean => same(a.x, b.x) && same(a.y, b.y);
const samePts = (a: readonly Pt[], b: readonly Pt[]): boolean => a.length === b.length && a.every((p, i) => samePt(p, b[i]!));
const sameNums = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => same(v, b[i]!));

/** The first way a frame differs from main's, or null when none. */
function differs(got: DaylightFrame | DaylightMain, want: DaylightMain): string | null {
  if (!sameNums(got.lens, want.lens)) return "day lengths";
  if (!same(got.maxLen, want.maxLen)) return "longest day";
  if (!same(got.minLen, want.minLen)) return "shortest day";
  if (!samePts(got.noon, want.noon)) return "noon line";
  if (!samePts(got.lower, want.lower)) return "lower line";
  if (!samePts(got.upper, want.upper)) return "upper line";
  if (got.bands.length !== want.bands.length) return "band count";
  for (let k = 0; k < want.bands.length; k++) if (!samePts(got.bands[k]!, want.bands[k]!)) return `band ${k} outline`;
  return null;
}

const ALTS_1 = 1;
const ALTS_4 = 4;

/** A year's sun: n rows of K crossings each, seeded or degenerate. */
function sunOf(rnd: () => number, n: number, K: number, degenerate: number): SunRow[] {
  return Array.from({ length: n }, () => {
    const noon = num(rnd, -2, 26, degenerate);
    const crossings: SunCrossing[] = Array.from({ length: K }, () => {
      const d = rnd();
      if (d < 0.1) return "up";
      if (d < 0.2) return "down";
      return { rise: num(rnd, -3, 27, degenerate), set: num(rnd, -3, 27, degenerate) };
    });
    return { noon, crossings };
  });
}

type Case = { input: DaylightInput; label: string };
const cases: Case[] = [];
const rnd = prng(20261224);
const sizes = [0, 50, 170, 300];
for (let i = 0; i < 300; i++) {
  const n = rnd() < 0.5 ? 365 : 366;
  const K = rnd() < 0.5 ? ALTS_1 : ALTS_4;
  const sun = sunOf(rnd, n, K, 0.02);
  const shifts = Array.from({ length: n }, () => (rnd() < 0.5 ? 1 : 0));
  const ring = rnd() < 0.5;
  const size = sizes[Math.floor(rnd() * sizes.length)]!;
  cases.push({ input: { ring, size, sun, shifts }, label: `seeded ${i}` });
}
// degenerate cases: the sun up or down all year, a NaN noon, a zero size, equal rise and set
const flatSun = (n: number, c: SunCrossing, noon = 12): SunRow[] => Array.from({ length: n }, () => ({ noon, crossings: [c] }));
const zeros = (n: number): number[] => Array.from({ length: n }, () => 0);
cases.push({ input: { ring: false, size: 170, sun: flatSun(365, "up"), shifts: zeros(365) }, label: "sun up all year (chart)" });
cases.push({ input: { ring: true, size: 170, sun: flatSun(365, "up"), shifts: zeros(365) }, label: "sun up all year (ring)" });
cases.push({ input: { ring: false, size: 170, sun: flatSun(366, "down"), shifts: zeros(366) }, label: "sun down all year (chart)" });
cases.push({ input: { ring: true, size: 170, sun: flatSun(366, "down", 0), shifts: zeros(366) }, label: "sun down all year, noon 0 (ring)" });
cases.push({ input: { ring: false, size: 170, sun: flatSun(365, { rise: 6, set: 18 }), shifts: zeros(365) }, label: "the same crossing every day" });
cases.push({ input: { ring: false, size: 0, sun: flatSun(365, { rise: 6, set: 18 }), shifts: zeros(365) }, label: "a zero size (chart)" });
cases.push({ input: { ring: true, size: 0, sun: flatSun(365, { rise: 6, set: 18 }), shifts: zeros(365) }, label: "a zero size (ring)" });
cases.push({ input: { ring: false, size: 170, sun: flatSun(365, { rise: 7, set: 7 }), shifts: zeros(365) }, label: "equal rise and set" });
{
  const sun = sunOf(prng(7), 365, ALTS_4, 0);
  sun[100] = { noon: Number.NaN, crossings: sun[100]!.crossings };
  cases.push({ input: { ring: false, size: 170, sun, shifts: zeros(365) }, label: "a NaN noon (chart)" });
  cases.push({ input: { ring: true, size: 170, sun, shifts: zeros(365) }, label: "a NaN noon (ring)" });
}

function pass(mode: "module" | "typescript"): { frames: number } {
  let frames = 0;
  for (const c of cases) {
    const want = daylightMain(c.input.ring, c.input.size, c.input.sun, c.input.shifts);
    const ts = daylightFrameTs(c.input);
    const d1 = differs(ts, want);
    check(d1 === null, `${mode} TypeScript body, ${c.label}: ${d1 ?? "same"}`);
    const routed = daylightFrame(c.input);
    const d2 = differs(routed, want);
    check(d2 === null, `${mode} routed, ${c.label}: ${d2 ?? "same"}`);
    if (mode === "module") {
      const n = c.input.sun.length;
      const k = c.input.sun[0]!.crossings.length;
      const block = 2 + 3 * k;
      const flat = new Float64Array(4 + n * block);
      flat[0] = c.input.ring ? 1 : 0;
      flat[1] = c.input.size;
      flat[2] = n;
      flat[3] = k;
      c.input.sun.forEach((s, i) => {
        const b = 4 + i * block;
        flat[b] = s.noon;
        flat[b + 1] = c.input.shifts[i]!;
        s.crossings.forEach((cr, j) => {
          const q = b + 2 + 3 * j;
          if (cr === "up") flat[q] = 0;
          else if (cr === "down") flat[q] = 1;
          else {
            flat[q] = 2;
            flat[q + 1] = cr.rise;
            flat[q + 2] = cr.set;
          }
        });
      });
      const direct = wasm.strict(3501, [flat]);
      if (direct instanceof Float64Array) {
        answered++;
        const d3 = differs(decodeDaylight(direct, n, k, c.input.ring), want);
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

console.log(`${comparisons} comparisons (module pass ${inModule.frames} frames; TypeScript pass ${inTs.frames}; ${answered} strict module answers); ${failures} failures`);
