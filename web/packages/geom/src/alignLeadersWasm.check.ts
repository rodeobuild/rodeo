// Checks geom.wasm's alignLeaders (../rust/src/leader_align.rs, module 33, op 3304) against alignLeadersTs (alignLeaders.ts,
// the editor's Modify > Align > Align/Distribute Leader Lines maths) on seeded made-up leaders: every combination of the
// options (shoulders, labels, moveShoulders, the three spacings), with and without a reference line, a horizontal and a
// near-horizontal reference, one leader, many leaders with equal and tied shoulder heights, leaders with a vertical or
// horizontal target line, and no leaders. Each module answer is taken straight from geom.wasm through wasm.strict, so a
// hand-off or a trap fails it. The answers are compared to the bit (Object.is), messages word for word. Run from web/:
//   npx tsx packages/geom/src/alignLeadersWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { alignLeadersTs, type Leader, type LeaderAlign, type LeaderSpacing } from "./alignLeaders.ts";

let failures = 0;
let cases = 0;
let placed = 0;
let messages = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const SPACING: Record<LeaderSpacing, number> = { none: 0, parallel: 1, equal: 2 };
const SPACINGS: LeaderSpacing[] = ["none", "parallel", "equal"];

/** The module's answer, straight from geom.wasm, as the TypeScript returns it (a message or the placed points). */
function moduleAnswer(leaders: readonly Leader[], o: LeaderAlign, ref: readonly [Pt, Pt] | null): unknown {
  const flat = new Float64Array(leaders.length * 6);
  leaders.forEach((l, i) => flat.set([l.target.x, l.target.y, l.shoulder.x, l.shoulder.y, l.label.x, l.label.y], i * 6));
  const flags = [o.shoulders ? 1 : 0, o.labels ? 1 : 0, o.moveShoulders ? 1 : 0, SPACING[o.spacing]];
  const out = wasm.strict(3304, [flat, flags, ref ? [ref[0].x, ref[0].y, ref[1].x, ref[1].y] : null]);
  if (typeof out === "string") return out;
  const f = out as Float64Array;
  const res: { shoulder: Pt; label: Pt }[] = [];
  for (let i = 0; i < f.length; i += 4) res.push({ shoulder: { x: f[i]!, y: f[i + 1]! }, label: { x: f[i + 2]!, y: f[i + 3]! } });
  return res;
}

/** Same to the bit: messages exact, points by Object.is on each number. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "string" || typeof b === "string") return a === b;
  const x = a as { shoulder: Pt; label: Pt }[];
  const y = b as { shoulder: Pt; label: Pt }[];
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) {
    const p = [x[i]!.shoulder.x, x[i]!.shoulder.y, x[i]!.label.x, x[i]!.label.y];
    const q = [y[i]!.shoulder.x, y[i]!.shoulder.y, y[i]!.label.x, y[i]!.label.y];
    for (let k = 0; k < 4; k++) if (!Object.is(p[k], q[k])) return false;
  }
  return true;
}

function run(leaders: readonly Leader[], o: LeaderAlign, ref: readonly [Pt, Pt] | null, what: string): void {
  cases++;
  const ts = alignLeadersTs(leaders, o, ref);
  const mod = moduleAnswer(leaders, o, ref);
  if (typeof ts === "string") messages++;
  else if (ts.length) placed++;
  check(same(mod, ts), `${what}: ${typeof ts === "string" ? ts : `${ts.length} leaders`}`);
}

// Edge cases by hand.
const ref: [Pt, Pt] = [
  { x: 0, y: 0 },
  { x: 10, y: 20 },
];
const flatRef: [Pt, Pt] = [
  { x: 0, y: 5 },
  { x: 10, y: 5 },
];
const nearFlat: [Pt, Pt] = [
  { x: 0, y: 5 },
  { x: 1e9, y: 5 + 1e-12 },
];
const one: Leader = { target: { x: 1, y: 1 }, shoulder: { x: 3, y: 4 }, label: { x: 8, y: 4 } };
const tied: Leader[] = [
  { target: { x: 0, y: 0 }, shoulder: { x: 2, y: 5 }, label: { x: 6, y: 5 } },
  { target: { x: 1, y: 0 }, shoulder: { x: 3, y: 5 }, label: { x: 7, y: 6 } },
  { target: { x: 2, y: 0 }, shoulder: { x: 4, y: 5 }, label: { x: 9, y: 5 } },
];
const vertical: Leader = { target: { x: 4, y: 0 }, shoulder: { x: 4, y: 9 }, label: { x: 9, y: 9 } };
const cases0: [Leader[], readonly [Pt, Pt] | null][] = [
  [[], ref],
  [[one], null],
  [[one], ref],
  [[one], flatRef],
  [[one], nearFlat],
  [tied, ref],
  [[...tied, vertical], ref],
  [[vertical], ref],
];
const ALL: LeaderAlign[] = [];
for (const shoulders of [false, true])
  for (const labels of [false, true])
    for (const moveShoulders of [false, true])
      for (const spacing of SPACINGS) ALL.push({ shoulders, labels, moveShoulders, spacing });

for (const [leaders, r] of cases0) for (const o of ALL) run(leaders, o, r, `hand ${leaders.length} leaders ${JSON.stringify(o)} ref ${r ? "yes" : "no"}`);

// Seeded made-up leaders and reference lines.
for (let seed = 1; seed <= 150; seed++) {
  const rnd = prng(seed * 7919);
  const n = 1 + Math.floor(rnd() * 7);
  const leaders: Leader[] = [];
  for (let i = 0; i < n; i++) {
    const q = (lo: number, hi: number): number => Math.round((lo + (hi - lo) * rnd()) * 4) / 4; // quarters: ties happen
    leaders.push({
      target: { x: q(-20, 20), y: q(-20, 20) },
      shoulder: { x: q(-20, 20), y: q(-20, 20) },
      label: { x: q(-20, 40), y: q(-20, 40) },
    });
  }
  const r: [Pt, Pt] = [
    { x: Math.round((rnd() - 0.5) * 40), y: Math.round((rnd() - 0.5) * 40) },
    { x: Math.round((rnd() - 0.5) * 40), y: Math.round((rnd() - 0.5) * 40) + 3 },
  ];
  for (const o of ALL) run(leaders, o, rnd() < 0.85 ? r : null, `seeded ${seed} ${JSON.stringify(o)}`);
}

console.log(`${cases} comparisons (${placed} placed leaders, ${messages} messages), ${failures} differences`);
if (failures > 0) process.exit(1);
