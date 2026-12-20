// Checks the sun section's beams (studies/sunSection.ts) under Node: site.wasm's module 39 (op 3901, ../../rust/src/sun_section.rs)
// against the TypeScript body sunFrameTs and against main's beamOf, shadeOf and blockedStop frozen in sunSectionMain.ref.ts, the
// same values to the bit. Inputs: seeded rooms (depths, heights, sills, heads and overhangs, sanitised by sectionOf), seeded
// profile angles from -10 to 100 degrees with nulls and NaN, and degenerate cases: no overhang, a head at the sill, a zero depth,
// the sun at the zenith and at the horizon. Each pass runs twice: with the module in use (its answers also asked of wasm.strict),
// then with it off. Run from web/:
//   npx tsx packages/site/src/studies/sunSectionWasm.check.ts </dev/null

import type { Pt } from "@rodeo.build/vwx";
import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { sectionOf, sunFrame, sunFrameTs, decodeSun, type SunDay, type Section } from "./sunSection.ts";
import { beamOf, blockedStop, sectionOf as sectionOfMain, shadeOf, type Beam } from "./sunSectionMain.ref.ts";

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

/** The first way a day's beam and stop differ from main's, or null when none. */
function differs(got: SunDay, want: { beam: Beam | null; stop: Pt | null }): string | null {
  if ((got.beam === null) !== (want.beam === null)) return "beam present";
  if (got.beam && want.beam) {
    const g = got.beam;
    const w = want.beam;
    if (!samePts(g.polygon, w.polygon)) return "patch";
    if (!samePt(g.limit, w.limit) || !samePt(g.landing, w.landing)) return "limit or landing";
    if ((g.floor === null) !== (w.floor === null) || (g.floor && w.floor && !(same(g.floor[0], w.floor[0]) && same(g.floor[1], w.floor[1])))) return "floor";
    if ((g.wall === null) !== (w.wall === null) || (g.wall && w.wall && !(same(g.wall[0], w.wall[0]) && same(g.wall[1], w.wall[1])))) return "wall";
    if (!same(g.penetration, w.penetration) || !same(g.shaded, w.shaded)) return "penetration or shade";
  }
  if ((got.stop === null) !== (want.stop === null)) return "stop present";
  if (got.stop && want.stop && !samePt(got.stop, want.stop)) return "stop";
  return null;
}

const rnd = prng(20261228);
const cases: { sec: Section; angles: (number | null)[]; label: string }[] = [];
const angleOf = (): number | null => {
  const d = rnd();
  if (d < 0.05) return null;
  if (d < 0.07) return Number.NaN;
  return -10 + 110 * rnd();
};
for (let i = 0; i < 300; i++) {
  const raw = { depth: 0.5 + 9 * rnd(), height: 2 + 3 * rnd(), sill: 3 * rnd(), head: 1 + 3 * rnd(), overhang: 3 * rnd() * (rnd() < 0.8 ? 1 : 0) };
  const angles = Array.from({ length: 1 + Math.floor(rnd() * 6) }, angleOf);
  cases.push({ sec: sectionOf(raw), angles, label: `seeded ${i}` });
}
const plain = (raw: { depth: number; height: number; sill: number; head: number; overhang: number }): Section => sectionOf(raw);
cases.push({ sec: plain({ depth: 4, height: 3, sill: 0.8, head: 2.2, overhang: 0 }), angles: [5, 20, 40, 60, 85], label: "no overhang" });
cases.push({ sec: plain({ depth: 4, height: 3, sill: 1, head: 1, overhang: 0.6 }), angles: [10, 30, 50], label: "a head at the sill" });
cases.push({ sec: plain({ depth: 0, height: 3, sill: 0.8, head: 2.2, overhang: 0.5 }), angles: [10, 30, 50], label: "a zero depth" });
cases.push({ sec: plain({ depth: 4, height: 3, sill: 0.8, head: 2.2, overhang: 0.5 }), angles: [0, 90, 0.0001, 89.9999], label: "the horizon and the zenith" });
cases.push({ sec: plain({ depth: 4, height: 3, sill: 0.8, head: 2.2, overhang: 0.5 }), angles: [], label: "no days" });

function pass(mode: "module" | "typescript"): { frames: number } {
  let frames = 0;
  for (const c of cases) {
    const wants = c.angles.map((p) => (p === null || Number.isNaN(p) ? { beam: null, stop: null } : { beam: beamOf(c.sec, p), stop: blockedStop(c.sec, p) }));
    // the shade is main's too: checked through the beams that exist
    for (const [i, p] of c.angles.entries()) {
      if (p !== null && !Number.isNaN(p) && wants[i]!.beam) check(same(shadeOf(c.sec, p), wants[i]!.beam!.shaded), `${mode} shade, ${c.label}`);
    }
    const ts = sunFrameTs(c.sec, c.angles);
    ts.forEach((g, i) => {
      const d = differs(g, wants[i]!);
      check(d === null, `${mode} TypeScript body, ${c.label}, day ${i}: ${d ?? "same"}`);
    });
    const routed = sunFrame(c.sec, c.angles);
    routed.forEach((g, i) => {
      const d = differs(g, wants[i]!);
      check(d === null, `${mode} routed, ${c.label}, day ${i}: ${d ?? "same"}`);
    });
    if (mode === "module" && c.angles.length > 0) {
      const flat = new Float64Array(6 + 2 * c.angles.length);
      flat.set([c.sec.depth, c.sec.height, c.sec.sill, c.sec.head, c.sec.overhang, c.angles.length], 0);
      c.angles.forEach((p, i) => {
        flat[6 + 2 * i] = p === null ? 0 : 1;
        flat[7 + 2 * i] = p ?? 0;
      });
      const direct = wasm.strict(3901, [flat]);
      if (direct instanceof Float64Array) {
        answered++;
        decodeSun(direct, c.angles.length).forEach((g, i) => {
          const d = differs(g, wants[i]!);
          check(d === null, `module answer, ${c.label}, day ${i}: ${d ?? "same"}`);
        });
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

console.log(`${comparisons} comparisons (module pass ${inModule.frames} rooms; TypeScript pass ${inTs.frames}; ${answered} strict module answers); ${failures} failures`);
void sectionOfMain;
