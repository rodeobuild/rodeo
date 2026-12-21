// Checks wallCrossing (op 1467) and wallTeeAt (op 1468, vwx/rust/src/wall_join.rs) against wallCrossingTs and wallTeeAtTs
// (the TypeScript bodies in wallJoin.ts), to the bit: made-up wall lines (crossing, parallel, nearly parallel, meeting at an
// end, collinear, zero-length ends, NaN), picks on either side of the crossing, absent and present, and tee bands lo and hi
// (equal, reversed, NaN). Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/wallJoinWasm.check.ts </dev/null
// (JOIN_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { type JoinEnd, type JoinLine, wallCrossing, wallCrossingTs, wallTeeAt, wallTeeAtTs } from "./wallJoin.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.JOIN_ROUNDS ?? 20000);

const rnd = rng(1467);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2.5, 10, 100, -37.25, 1e-9, NaN];

let failures = 0;
const shown: string[] = [];
const counts = { crossings: 0, tees: 0, handedOver: 0, withPicks: 0, atMiddle: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

/** Bit equality of two numbers (Object.is: -0 and NaN are what they are). */
const same = (a: number, b: number): boolean => Object.is(a, b);

function randomLine(): JoinLine {
  const sx = pick(COORDS);
  const sy = pick(COORDS);
  const ang = rnd() < 0.5 ? pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]) : rnd() * 2 * Math.PI;
  const len = rnd() < 0.05 ? pick([0, 0.5, 1]) : 1 + rnd() * 300;
  const ux = Math.cos(ang);
  const uy = Math.sin(ang);
  const start = { x: sx, y: sy };
  const end = { x: sx + ux * len, y: sy + uy * len };
  const lo = rnd() < 0.2 ? pick(COORDS) : -rnd() * 20;
  const hi = rnd() < 0.2 ? pick(COORDS) : rnd() * 20;
  return { start, end, u: { x: ux, y: uy }, length: len, lo, hi };
}

/** A line whose direction is a and whose start lies on b's start + t*b.u: the crossing lands at a chosen t. */
function lineThrough(b: JoinLine): JoinLine {
  const t = pick([0.5, 0, 1, -2, 0.3]) * b.length;
  const sx = b.start.x + b.u.x * t + pick([0, 1e-7, 3]);
  const sy = b.start.y + b.u.y * t;
  const ang = rnd() * 2 * Math.PI;
  const len = 1 + rnd() * 200;
  const ux = Math.cos(ang);
  const uy = Math.sin(ang);
  return { start: { x: sx, y: sy }, end: { x: sx + ux * len, y: sy + uy * len }, u: { x: ux, y: uy }, length: len, lo: 0, hi: 1 };
}

function crossingCheck(label: string, a: JoinLine, b: JoinLine, pa: { x: number; y: number } | undefined, pb: { x: number; y: number } | undefined): void {
  counts.crossings++;
  if (pa || pb) counts.withPicks++;
  const want = wallCrossingTs(a, b, pa, pb);
  const input = Float64Array.from([
    a.start.x, a.start.y, a.end.x, a.end.y, a.u.x, a.u.y, a.length,
    b.start.x, b.start.y, b.end.x, b.end.y, b.u.x, b.u.y, b.length,
    pa ? 1 : 0, pa?.x ?? 0, pa?.y ?? 0, pb ? 1 : 0, pb?.x ?? 0, pb?.y ?? 0,
  ]);
  let raw: unknown;
  try {
    raw = wasm.strict(1467, [input]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    throw e;
  }
  const f = raw as Float64Array;
  const got = [f[0], f[1], f[2], f[3] ? "end" : "start", f[4] ? "end" : "start", f[5], f[6]];
  const exp: [number, number, number, JoinEnd, JoinEnd, number, number] = [want.sin, want.ta, want.tb, want.ea, want.eb, want.at.x, want.at.y];
  for (let i = 0; i < 7; i++) {
    const g = got[i];
    const w = exp[i];
    const ok = typeof w === "number" ? same(g as number, w) : g === w;
    if (!ok) {
      fail(`${label} (wallCrossing, op 1467): field ${i} is ${String(g)}, the TypeScript ${String(w)}`);
      break;
    }
  }
  const routed = wallCrossing(a, b, pa, pb);
  const r = [routed.sin, routed.ta, routed.tb, routed.ea, routed.eb, routed.at.x, routed.at.y];
  for (let i = 0; i < 7; i++) {
    const g = r[i];
    const w = exp[i];
    const ok = typeof w === "number" ? same(g as number, w) : g === w;
    if (!ok) {
      fail(`${label} (routed wallCrossing): field ${i} is ${String(g)}, the TypeScript ${String(w)}`);
      break;
    }
  }
  if (want.ta === want.ta && Math.abs(want.ta - a.length / 2) < 1e-9) counts.atMiddle++;
}

function teeCheck(label: string, a: JoinLine, b: JoinLine, ea: JoinEnd): void {
  counts.tees++;
  const want = wallTeeAtTs(a, b, ea);
  const input = Float64Array.from([
    a.start.x, a.start.y, a.end.x, a.end.y, a.u.x, a.u.y, a.length,
    b.start.x, b.start.y, b.end.x, b.end.y, b.u.x, b.u.y, b.length, b.lo as number, b.hi as number,
    ea === "end" ? 1 : 0,
  ]);
  let raw: unknown;
  try {
    raw = wasm.strict(1468, [input]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    throw e;
  }
  const f = raw as Float64Array;
  const exp = [want.rest, want.face, want.dot, want.t, want.at.x, want.at.y, want.along];
  for (let i = 0; i < 7; i++) {
    if (!same(f[i], exp[i])) {
      fail(`${label} (wallTeeAt, op 1468): field ${i} is ${f[i]}, the TypeScript ${exp[i]}`);
      break;
    }
  }
  const routed = wallTeeAt(a, b, ea);
  const r = [routed.rest, routed.face, routed.dot, routed.t, routed.at.x, routed.at.y, routed.along];
  for (let i = 0; i < 7; i++) {
    if (!same(r[i], exp[i])) {
      fail(`${label} (routed wallTeeAt): field ${i} is ${r[i]}, the TypeScript ${exp[i]}`);
      break;
    }
  }
}

for (let i = 0; i < ROUNDS; i++) {
  const a = randomLine();
  const b = rnd() < 0.6 ? lineThrough(randomLine()) : randomLine();
  const pa = rnd() < 0.5 ? undefined : { x: pick(COORDS) * (rnd() < 0.5 ? 1 : 0.1), y: rnd() * 50 - 25 };
  const pb = rnd() < 0.5 ? undefined : { x: rnd() * 50 - 25, y: pick(COORDS) };
  crossingCheck(`join ${i}`, a, b, pa, pb);
  teeCheck(`tee ${i}`, a, b, rnd() < 0.5 ? "start" : "end");
}

// a clean L, a clean T and a clean X, each with picks either side
const L1: JoinLine = { start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, u: { x: 1, y: 0 }, length: 100, lo: -2, hi: 2 };
const L2: JoinLine = { start: { x: 50, y: -50 }, end: { x: 50, y: 50 }, u: { x: 0, y: 1 }, length: 100, lo: -2, hi: 2 };
crossingCheck("L-shape", L1, L2, undefined, undefined);
crossingCheck("L-shape, picks", L1, L2, { x: 90, y: 0 }, { x: 50, y: 40 });
crossingCheck("L-shape, picks past the crossing", L1, L2, { x: 10, y: 0 }, { x: 50, y: -40 });
crossingCheck("parallel", L1, { ...L1, start: { x: 0, y: 5 }, end: { x: 100, y: 5 } }, undefined, undefined);
teeCheck("T", L2, L1, "start");
teeCheck("T, end", L2, L1, "end");

// the time of both sides, warm
const time = (f: () => unknown): number => {
  for (let i = 0; i < 2000; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 200000; i++) f();
  return ((performance.now() - t0) * 1000) / 200000;
};
console.log(
  `  wallCrossing (us a call, warm): ${time(() => wallCrossingTs(L1, L2, { x: 90, y: 0 }, { x: 50, y: 40 })).toFixed(3)} TS / ${time(() => wallCrossing(L1, L2, { x: 90, y: 0 }, { x: 50, y: 40 })).toFixed(3)} routed`,
);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(
  `wallJoinWasm: compared ${counts.crossings} crossings and ${counts.tees} tees with the module (${counts.withPicks} with picks, ${counts.atMiddle} crossing at the first wall's middle), ${counts.handedOver} handed over`,
);
console.log(failures ? `wallJoinWasm: ${failures} failures` : "wallJoinWasm: all match");
if (failures) process.exit(1);
