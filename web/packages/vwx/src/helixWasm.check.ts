// Checks helixPoints (op 1465, vwx/rust/src/edit_sweep.rs) against helixPointsTs (the TypeScript body in sweep.ts), to the bit:
// made-up paths of 1 to 10 points in 3D (repeated points, points on a line, runs that double back, NaN), closed and open,
// turns of 0.25 to 30 (and a few past the point cap), radii from 0 to 10 (and negative), start angles in degrees (multiples of
// 90 and not), clockwise and anticlockwise. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/helixWasm.check.ts </dev/null
// (HELIX_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { helixPoints, helixPointsTs } from "./sweep.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.HELIX_ROUNDS ?? 20000);

const rnd = rng(1465);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2, 0.5, 10, -37.25, 100, NaN];
const TURNS = [0.25, 0.5, 1, 1.5, 2.5, 4, 10, 30];
const RADII = [0, 0, 1, 2.5, 5, 10, -3];
const ANGLES = [0, 45, 90, -270, 720, 33.3, 180, -90];

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, points: 0, messages: 0, handedOver: 0, withPoints: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

/** Calls the module strictly: a hand-over to the TypeScript counts as handed over, not as an answer. */
function strict(args: unknown[]): { value: unknown } | "handed" {
  try {
    return { value: wasm.strict(1465, args) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    throw e;
  }
}

function randomPath(m: number): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < m; i++) {
    const r = rnd();
    if (i > 0 && r < 0.1) pts.push([...pts[i - 1]]);
    else if (i > 1 && r < 0.25) {
      const a = pts[i - 2];
      const b = pts[i - 1];
      const t = pick([0.5, 2, -1, 3]);
      pts.push([0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t));
    } else if (i > 1 && r < 0.32) {
      const a = pts[i - 2];
      const b = pts[i - 1];
      pts.push([0, 1, 2].map((k) => b[k] + (b[k] - a[k]) * 0.3));
    } else pts.push([pick(COORDS), pick(COORDS), rnd() < 0.5 ? 0 : pick(COORDS) * (rnd() < 0.5 ? 1 : 7)]);
  }
  return pts;
}

function helixCheck(label: string, path: number[][], closed: boolean, turns: number, r0: number, r1: number, angle: number, reverse: boolean): void {
  // an empty path stays TypeScript (sweep.ts), so it is not compared with the module
  if (path.length === 0) return;
  const want = helixPointsTs(path, closed, turns, r0, r1, angle, reverse);
  if (typeof want === "string") counts.messages++;
  else if (want.length) counts.withPoints++;
  const got = strict([path, closed, turns, r0, r1, angle, reverse]);
  if (got === "handed") counts.handedOver++;
  else {
    counts.compared++;
    if (Array.isArray(want)) counts.points += want.length;
    const d = differ(got.value, want);
    if (d) fail(`${label} (helixPoints, op 1465): ${d}`);
  }
  const d2 = differ(helixPoints(path, closed, turns, r0, r1, angle, reverse), want);
  if (d2) fail(`${label} (routed helixPoints): ${d2}`);
}

for (let i = 0; i < ROUNDS; i++) {
  const m = 1 + Math.floor(rnd() * 10);
  const path = randomPath(m);
  const closed = rnd() < 0.4;
  const turns = rnd() < 0.02 ? 500 : pick(TURNS);
  helixCheck(
    `helix ${i} (${m} points, closed ${closed}, turns ${turns})`,
    path,
    closed,
    turns,
    pick(RADII),
    pick(RADII),
    pick(ANGLES),
    rnd() < 0.5,
  );
}

// a square of runs round (closed), a climb (open), a path that folds back, one point, and the point cap
const SQUARE = [
  [0, 0, 0],
  [100, 0, 0],
  [100, 100, 0],
  [0, 100, 0],
];
const CLIMB = [
  [0, 0, 0],
  [10, 0, 10],
  [20, 5, 30],
  [20, 5, 60],
];
for (const closed of [true, false]) {
  for (const reverse of [true, false]) {
    for (const turns of [1, 3, 8]) helixCheck(`square closed ${closed} reverse ${reverse} turns ${turns}`, SQUARE, closed, turns, 5, 15, 0, reverse);
  }
}
helixCheck("climb, 2 turns", CLIMB, false, 2, 2, 6, 45, true);
helixCheck("climb, cone", CLIMB, false, 6, 10, 1, 0, false);
helixCheck("one point", [[1, 2, 3]], false, 2, 1, 1, 0, true);
helixCheck("folds back", [[0, 0, 0], [10, 0, 0], [0, 0, 0]], false, 2, 1, 1, 0, true);
helixCheck("point cap", SQUARE, true, 500, 1, 1, 0, true);

// the time of both sides, warm, on a four-point square and a 3-turn coil of a 12-point path
const time = (f: () => unknown): number => {
  for (let i = 0; i < 200; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 4000; i++) f();
  return ((performance.now() - t0) * 1000) / 4000;
};
const LONG = Array.from({ length: 12 }, (_, i) => [Math.cos(i * 0.4) * 50 + i, Math.sin(i * 0.4) * 40, i * 0.5]);
console.log(
  `  helixPoints, square, 3 turns (us a call, warm): ${time(() => helixPointsTs(SQUARE, true, 3, 5, 15, 0, true)).toFixed(2)} TS / ${time(() => helixPoints(SQUARE, true, 3, 5, 15, 0, true)).toFixed(2)} routed`,
);
console.log(
  `  helixPoints, 12-point path, 3 turns (us a call, warm): ${time(() => helixPointsTs(LONG, false, 3, 5, 15, 0, true)).toFixed(2)} TS / ${time(() => helixPoints(LONG, false, 3, 5, 15, 0, true)).toFixed(2)} routed`,
);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(
  `helixWasm: compared ${counts.compared} answers with the module (${counts.points} points, ${counts.withPoints} with points, ${counts.messages} answered with a message), ${counts.handedOver} handed over`,
);
console.log(failures ? `helixWasm: ${failures} failures` : "helixWasm: all match");
if (failures) process.exit(1);
