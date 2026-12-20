// Checks site.wasm's whole path redraw (module 4, op 415, rust/src/path_plan.rs) against sitePathRedraw.ts's TypeScript
// body (sitePathRedrawTs), the same values to the bit, and against main's redraw frozen in sitePathRedrawMain.ref.ts (the
// editor's own copy cannot load under Node). Seeded made-up paths (straight and bent pathways, boundary rings), profiles,
// transverse profiles, flags and options, and degenerate ones: empty, one point, coincident and collinear points, closed
// and open rings, tiny and huge values, non-finite numbers (handed back to the TypeScript, which must still agree). Every
// finite case must be answered by the module. Then times the TypeScript against the module on a long path. Run from web/:
//   npx tsx packages/site/src/sitePathRedrawWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { differ } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { boundarySectionsTs, pathwaySectionsTs, type CrossProfile, type ProfilePoint, type Section } from "./sitePathShapes.ts";
import { redrawArgs, redrawOf, sitePathRedrawTs, type PathLook, type PathRedraw, type PathRedrawInput } from "./sitePathRedraw.ts";
import { redrawMain } from "./sitePathRedrawMain.ref.ts";

let failures = 0;
let cases = 0;
let answered = 0;
let handed = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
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

/** The app's look for a plan look, as the app writes it (pen(), solid() and the text look, without the drawing's attributes). */
function appLook(l: PathLook): Record<string, unknown> {
  if (l.kind === "pen") return { fillPattern: 0, lineStyle: l.style, lineWeight: l.mils, penFore: l.colour };
  if (l.kind === "text") return { fillPattern: 0, penFore: l.colour };
  return { fillPattern: 1, fillFore: l.colour, fillBack: l.colour, fillOpacity: 100, lineStyle: 0 };
}

/** A redraw in the form main's copy gives: the looks as the app writes them. */
function asMain(r: PathRedraw): Record<string, unknown> {
  return { figures: r.figures, shapes: r.shapes, looks: r.looks.map(appLook), faces: r.faces };
}

const label = (kind: number, value: number): string => `L${kind}:${value}`;

/** Runs f, giving its value or its thrown message. */
function outcome<T>(f: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const finiteInput = (i: PathRedrawInput): boolean =>
  [...i.sections.flatMap((s) => [s.at, s.c.x, s.c.y, s.left.x, s.left.y, s.right.x, s.right.y]), ...i.profile.flatMap((p) => [p.at, p.z]), ...i.crosses.flatMap((c) => [c.at, ...c.points.flatMap((p) => [p.off, p.rise])]), i.textPoints, i.layerScale, i.turned, i.main, i.highlight, i.dashed, i.selected, i.layerElevation].every((x) => Number.isFinite(x));

/** One case: the TypeScript body and main's copy agree, and the module (when it answers) equals the TypeScript body. */
function agree(what: string, i: PathRedrawInput): void {
  cases++;
  const ts = outcome(() => sitePathRedrawTs(i, label));
  const main = outcome(() => redrawMain(i, label));
  if (ts.ok && main.ok) {
    check(same(asMain(ts.value), main.value), `${what}: TypeScript and main agree (${differ(asMain(ts.value), main.value) || "same"})`);
  } else {
    check(ts.ok === main.ok, `${what}: TypeScript and main both throw or both answer (${ts.ok ? "" : ts.error})`);
  }
  const mod = outcome(() => wasm.strict(415, redrawArgs(i)));
  if (!mod.ok) {
    handed++;
    check(!finiteInput(i) || !ts.ok, `${what}: finite input the module hands back, with a TypeScript answer`);
    return;
  }
  answered++;
  check(ts.ok, `${what}: the module answers where the TypeScript throws (${ts.ok ? "" : ts.error})`);
  if (!ts.ok) return;
  const got = redrawOf(mod.value, label);
  check(same(got, ts.value), `${what}: module and TypeScript agree (${differ(got, ts.value) || "same"})`);
  if (Object.keys(ts.value.figures).length && ts.value.shapes.length) nonEmpty++;
}

// ---- made-up inputs ----------------------------------------------------------------------

function pointsOf(rand: () => number, kind: number, n: number, scale: number): Pt[] {
  const out: Pt[] = [];
  for (let k = 0; k < n; k++) {
    if (kind === 1 && k > 0 && rand() < 0.2) {
      out.push({ ...out[k - 1] }); // a repeated corner
    } else if (kind === 2) {
      out.push({ x: k * scale, y: 0 }); // collinear
    } else {
      out.push({ x: (rand() - 0.5) * scale, y: (rand() - 0.5) * scale });
    }
  }
  return out;
}

function sectionsOf(rand: () => number, kind: number, n: number, scale: number, width: number, boundary: boolean): Section[] {
  const pts = pointsOf(rand, kind, n, scale);
  return boundary ? boundarySectionsTs(pts) : pathwaySectionsTs(pts, width);
}

function profileOf(rand: () => number, length: number, n: number): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  for (let k = 0; k < n; k++) out.push({ at: n === 1 ? 0 : (length * k) / (n - 1), z: (rand() - 0.5) * 20 });
  return out;
}

function crossesOf(rand: () => number, length: number, n: number): CrossProfile[] {
  const out: CrossProfile[] = [];
  for (let k = 0; k < n; k++) {
    const points = Array.from({ length: Math.floor(rand() * 5) }, () => ({ off: (rand() - 0.5) * 300, rise: (rand() - 0.5) * 4 }));
    out.push({ at: rand() * length, name: `P${k}`, points } as CrossProfile);
  }
  return out;
}

function inputOf(rand: () => number, opts: { sections: Section[]; boundary: boolean; crossesN: number; profileN: number }): PathRedrawInput {
  const length = opts.sections.length ? opts.sections[opts.sections.length - 1].at : 0;
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  return {
    sections: opts.sections,
    profile: profileOf(rand, length, opts.profileN),
    crosses: crossesOf(rand, length, opts.crossesN),
    textPoints: pick([8, 6, 12, 0.5, 20]),
    layerScale: pick([1, 0.5, 2, 100]),
    turned: pick([0, 30, 90, 180, 270, -45, 720, 359.5]),
    main: pick([1, 2, 7]),
    highlight: pick([3, 4]),
    dashed: pick([2, 1, 4]),
    showLine: rand() < 0.8,
    showElevation: rand() < 0.7,
    showNames: rand() < 0.6,
    showSlopes: rand() < 0.7,
    arrow: rand() < 0.6,
    selected: pick([0, 1, 2, -1, 1.5, 5]),
    show3d: rand() < 0.5,
    layerElevation: pick([0, 0.2, -3]),
  };
}

const rand = prng(20261220);
const N = 700;
for (let c = 0; c < N; c++) {
  const boundary = rand() < 0.3;
  const kind = Math.floor(rand() * 3);
  const n = 2 + Math.floor(rand() * 7);
  const scale = pick3([10, 1000, 25000]);
  const width = pick3([0.5, 3, 40, 1e6]);
  const sections = sectionsOf(rand, kind, boundary ? Math.max(3, n) : n, scale, width, boundary);
  if (sections.length === 0) continue;
  const i = inputOf(rand, { sections, boundary, crossesN: Math.floor(rand() * 4), profileN: 1 + Math.floor(rand() * 6) });
  agree(`seeded ${c}`, i);
}
function pick3<T>(xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)];
}

// degenerate and edge inputs
const base = (sections: Section[], extra: Partial<PathRedrawInput> = {}): PathRedrawInput => ({
  sections,
  profile: [{ at: 0, z: 1 }, { at: 10, z: 2 }],
  crosses: [{ at: 5, name: "A", points: [{ off: -1, rise: 0.5 }, { off: 1, rise: 0.2 }] } as CrossProfile],
  textPoints: 8,
  layerScale: 1,
  turned: 0,
  main: 1,
  highlight: 3,
  dashed: 2,
  showLine: true,
  showElevation: true,
  showNames: true,
  showSlopes: true,
  arrow: true,
  selected: 0,
  show3d: true,
  layerElevation: 0,
  ...extra,
});
const line2 = pathwaySectionsTs([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2);
agree("empty sections", base([]));
agree("one section", base(pathwaySectionsTs([{ x: 0, y: 0 }], 2)));
agree("two sections", base(line2));
agree("no crosses, no profile", base(line2, { crosses: [], profile: [] }));
agree("coincident points", base(pathwaySectionsTs([{ x: 4, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 4 }], 2)));
agree("collinear points", base(pathwaySectionsTs([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 9, y: 0 }], 2)));
agree("closed ring", base(boundarySectionsTs([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])));
agree("tiny path", base(pathwaySectionsTs([{ x: 0, y: 0 }, { x: 1e-9, y: 0 }], 1e-9)));
agree("huge path", base(pathwaySectionsTs([{ x: 0, y: 0 }, { x: 1e9, y: 3e8 }], 1e6)));
agree("selected past the end", base(line2, { selected: 9 }));
agree("selected fractional", base(line2, { selected: 0.5 }));
agree("show3d off", base(line2, { show3d: false }));
agree("nan profile", base(line2, { profile: [{ at: 0, z: NaN }, { at: 10, z: 2 }] }));
agree("infinite turn", base(line2, { turned: Infinity }));
agree("nan text size", base(line2, { textPoints: NaN }));
agree("nan layer scale", base(line2, { layerScale: NaN }));
agree("nan cross", base(line2, { crosses: [{ at: NaN, name: "B", points: [] } as CrossProfile] }));

// ---- timing ------------------------------------------------------------------------------

const longLine: Pt[] = Array.from({ length: 400 }, (_, k) => ({ x: k * 12, y: Math.sin(k / 9) * 30 }));
const longSections = pathwaySectionsTs(longLine, 14);
const len = longSections[longSections.length - 1].at;
const bigBase = inputOf(rand, { sections: longSections, boundary: false, crossesN: 6, profileN: 40 });
const big: PathRedrawInput = { ...bigBase, show3d: true, profile: profileOf(rand, len, 40), crosses: crossesOf(rand, len, 6) };

function bestOf(f: () => unknown, times = 3, reps = 20): number {
  let best = Infinity;
  for (let t = 0; t < times; t++) {
    const t0 = performance.now();
    for (let r = 0; r < reps; r++) f();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}

const argsBig = redrawArgs(big);
check(same(redrawOf(wasm.strict(415, argsBig), label), sitePathRedrawTs(big, label)), "long path: module and TypeScript agree");
const tsMs = bestOf(() => sitePathRedrawTs(big, label));
const wasmMs = bestOf(() => wasm.strict(415, argsBig));
console.log(`timing (ms per redraw, warm, best of 3 x 20): long path (400 corners, 40 profile points, 6 transverse profiles, 3D on) TypeScript ${tsMs.toFixed(3)}, module ${wasmMs.toFixed(3)}`);
console.log(`site path redraw checks: ${cases} cases, ${answered} answered by the module, ${handed} handed back to the TypeScript, ${nonEmpty} with a plan, ${failures} failures`);
if (failures > 0) process.exitCode = 1;
