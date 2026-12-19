// Checks site.wasm's existing tree (the Rust in ../rust/src/tree_shapes.rs, module 14, op 1401) against the TypeScript it
// replaces (treeShapes.ts's existingTreeTs), the same values to the bit: every action (retain, remove, transplant original
// and proposed), root display (none, zones, ball), protection (none, circle, dbh), with the critical, primary and ball
// sizes zero, negative, NaN and set, the canopies round, oval and turned, the sizes that make no tree (zero, negative,
// a minimum above the maximum), and made-up random trees and places. Each case must be answered by the module (wasm.strict
// does not hand it back) and must match the TypeScript, null included; the routed existingTree() matches too. Then times
// the TypeScript against the module on a typical tree. Run from web/:
//   npx tsx packages/site/src/treeShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { polylinesOf } from "./curbShapes.ts";
import { existingTree, existingTreeTs, type ExistingTree } from "./treeShapes.ts";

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

/** Made-up sizes: mostly ordinary, sometimes zero, negative, tiny or large. */
function size(r: () => number, lo: number, hi: number): number {
  const pick = r();
  if (pick < 0.05) return 0;
  if (pick < 0.1) return -(lo + r() * hi);
  if (pick < 0.13) return 1e-9 + r() * 1e-7;
  if (pick < 0.16) return 1e4 * (1 + r());
  return lo + r() * (hi - lo);
}

const ACTIONS: ExistingTree["action"][] = ["retain", "remove", "transplant-original", "transplant-proposed"];
const ROOTS: ExistingTree["roots"][] = ["none", "zones", "ball"];
const PROTECTIONS: ExistingTree["protection"][] = ["none", "circle", "dbh"];

function randomTree(r: () => number): { t: ExistingTree; at: Pt; angle: number } {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const canopyMax = size(r, 2000, 12000);
  return {
    t: {
      action: pick(ACTIONS),
      canopyMax,
      canopyMin: r() < 0.5 ? canopyMax : size(r, 1000, 9000),
      canopyRotate: r() < 0.5 ? 0 : (r() - 0.5) * 7,
      dbh: size(r, 100, 900),
      roots: pick(ROOTS),
      critical: pick([0, 0, 1500, -4, NaN, 3000]),
      primary: pick([0, 0, 4000, -2, NaN]),
      ball: pick([0, 0, 800, -1]),
      protection: pick(PROTECTIONS),
      tpzRadius: pick([0, 2500, -3, NaN]),
    },
    at: { x: (r() - 0.5) * 1e5, y: (r() - 0.5) * 1e5 },
    angle: r() < 0.5 ? 0 : (r() - 0.5) * 20,
  };
}

function runTree(t: ExistingTree, at: Pt, angle: number, what: string): void {
  cases++;
  const ts = existingTreeTs(t, at, angle);
  check(same(existingTree(t, at, angle), ts), `${what}: existingTree() matches existingTreeTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1401, [ACTIONS.indexOf(t.action), t.canopyMax, t.canopyMin, t.canopyRotate, t.dbh, ROOTS.indexOf(t.roots), t.critical, t.primary, t.ball, PROTECTIONS.indexOf(t.protection), t.tpzRadius, at.x, at.y, angle]);
  } catch {
    handed++;
    return;
  }
  if (ts === null) {
    check(raw === null, `${what}: the module answers null`);
    return;
  }
  const v = raw as [ArrayLike<number>, ArrayLike<number> | null, ArrayLike<number>, [ArrayLike<number>, ArrayLike<number>], ArrayLike<number>, ArrayLike<number> | null];
  const pts = (f: ArrayLike<number>): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
    return out;
  };
  const circleAt = (f: ArrayLike<number>, i: number) => ({ center: { x: f[i]!, y: f[i + 1]! }, radius: f[i + 2]! });
  check(same(pts(v[0]), ts.canopy), `${what}: module canopy`);
  check(v[1] === null ? ts.inner === null : same(pts(v[1]), ts.inner), `${what}: module inner ring`);
  check(same(circleAt(v[2], 0), ts.trunk), `${what}: module trunk`);
  check(same(polylinesOf(v[3][0], v[3][1]), ts.cross), `${what}: module cross`);
  const zones: unknown[] = [];
  for (let i = 0; i < v[4].length; i += 3) zones.push(circleAt(v[4], i));
  check(same(zones, ts.rootZones), `${what}: module root zones`);
  check(v[5] === null ? ts.protection === null : same(circleAt(v[5], 0), ts.protection), `${what}: module protection`);
  nonEmpty++;
}

const CENTRE: Pt = { x: 1200, y: -800 };
const TYPICAL: ExistingTree = {
  action: "remove",
  canopyMax: 6000,
  canopyMin: 4500,
  canopyRotate: 0.3,
  dbh: 350,
  roots: "zones",
  critical: 0,
  primary: 0,
  ball: 0,
  protection: "dbh",
  tpzRadius: 0,
};
// every action, root display and protection, with the sizes that make and break a tree
for (const action of ACTIONS)
  for (const roots of ROOTS)
    for (const protection of PROTECTIONS)
      for (const [canopyMax, canopyMin] of [
        [6000, 6000],
        [6000, 4500],
        [4500, 6000],
        [0, 1],
        [-3000, 2000],
      ] as const)
        for (const angle of [0, 0.7, -2, 1e-300])
          runTree({ ...TYPICAL, action, roots, protection, canopyMax, canopyMin }, CENTRE, angle, `grid ${action}/${roots}/${protection}/${canopyMax}-${canopyMin}/${angle}`);
// the critical, primary, ball and protection sizes, each as zero, negative, NaN and set
for (const critical of [0, -4, NaN, 1500])
  for (const primary of [0, NaN, 4000])
    for (const ball of [0, -1, 800])
      for (const tpzRadius of [0, -3, NaN, 2500])
        runTree({ ...TYPICAL, roots: "zones", critical, primary, ball, tpzRadius, protection: "circle", action: "transplant-proposed" }, CENTRE, 0.2, `sizes ${critical}/${primary}/${ball}/${tpzRadius}`);
for (const dbh of [0, -1, NaN, 1e-9, 1e6]) runTree({ ...TYPICAL, dbh }, CENTRE, 0, `dbh ${dbh}`);
for (let seed = 1; seed <= 3000; seed++) {
  const r = prng(seed * 6151);
  const { t, at, angle } = randomTree(r);
  runTree(t, at, angle, `random seed ${seed}`);
}

console.log(`existing tree module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: a typical tree (a 6 m canopy to be removed, with its root zones and a dbh protection zone)
function time(run: () => unknown): number {
  for (let i = 0; i < 50; i++) run();
  const reps = 5000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tTs = time(() => existingTreeTs(TYPICAL, CENTRE, 0.3));
const tMod = time(() => existingTree(TYPICAL, CENTRE, 0.3));
console.log(`timing existingTree (ms per call, 6 m canopy to remove, root zones, dbh protection): TypeScript ${tTs.toFixed(4)}, module ${tMod.toFixed(4)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("treeShapes wasm ok");
