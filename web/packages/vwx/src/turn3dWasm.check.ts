// Checks turnPointsFlat (op 1466, vwx/rust/src/turn3d.rs) against turnPointsFlatTs and turnPoint3D (the TypeScript bodies in
// turn3d.ts), to the bit: turns from rotation matrices about random axes and angles (as Rotate 3D builds them), arbitrary
// matrices and centres, point lists of 0 to 200 points including NaN, Infinity and -0. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/turn3dWasm.check.ts </dev/null
// (TURN_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { rng } from "./vwxMarionette.fixtures.ts";
import { turnedBox3D, turnedBox3DTs, turnPoint3D, turnPointsFlat, turnPointsFlatTs, type Turn3D } from "./turn3d.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.TURN_ROUNDS ?? 20000);

const rnd = rng(1466);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2.5, 100, -37.25, 1e-9, -0, NaN, Infinity, -Infinity];

let failures = 0;
const shown: string[] = [];
const counts = { turns: 0, points: 0, handedOver: 0, rotations: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

/** Rotate 3D's matrix for a unit axis and an angle (the editor's rows: cos on the diagonal, sin across the cross matrix). */
function rotation(axis: number[], deg: number, centre: number[]): Turn3D {
  const n = Math.hypot(...axis);
  const k = axis.map((v) => v / n);
  const rad = (deg * Math.PI) / 180;
  const s = Math.sin(rad);
  const c = Math.cos(rad);
  const cross = [
    [0, -k[2], k[1]],
    [k[2], 0, -k[0]],
    [-k[1], k[0], 0],
  ];
  return { rows: [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? c : 0) + s * cross[i][j] + (1 - c) * k[i] * k[j])), centre };
}

function randomTurn(): Turn3D {
  if (rnd() < 0.6) {
    const axis = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
    const deg = pick([0, 90, 180, 270, 45, 33.3, -120, 1e-7 * 7]);
    counts.rotations++;
    return rotation(axis, deg, [pick(COORDS.slice(0, 8)), pick(COORDS.slice(0, 8)), pick(COORDS.slice(0, 8))]);
  }
  const rows = [0, 1, 2].map(() => [0, 1, 2].map(() => pick(COORDS)));
  return { rows, centre: [pick(COORDS), pick(COORDS), pick(COORDS)] };
}

function randomPoints(n: number): Float64Array {
  const xyz = new Float64Array(3 * n);
  for (let i = 0; i < 3 * n; i++) xyz[i] = rnd() < 0.8 ? rnd() * 400 - 200 : pick(COORDS);
  return xyz;
}

for (let i = 0; i < ROUNDS; i++) {
  const n = rnd() < 0.05 ? 100 + Math.floor(rnd() * 100) : Math.floor(rnd() * 8);
  const xyz = randomPoints(n);
  const t = randomTurn();
  counts.turns++;
  // the TypeScript body is the point-by-point turnPoint3D: check that it is what the flat body gives
  const want = turnPointsFlatTs(xyz, t);
  for (let p = 0; p < n; p++) {
    const one = turnPoint3D(t, [xyz[3 * p], xyz[3 * p + 1], xyz[3 * p + 2]]);
    for (let k = 0; k < 3; k++) {
      if (!Object.is(one[k], want[3 * p + k])) {
        fail(`turn ${i} point ${p}: turnPointsFlatTs gives ${want[3 * p + k]} for coordinate ${k}, turnPoint3D ${one[k]}`);
        break;
      }
    }
  }
  counts.points += n;
  let got: unknown;
  try {
    got = wasm.strict(1466, [xyz, Float64Array.from([...t.rows[0], ...t.rows[1], ...t.rows[2]]), Float64Array.from(t.centre)]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      continue;
    }
    throw e;
  }
  const g = got as Float64Array;
  if (g.length !== want.length) fail(`turn ${i}: ${g.length} numbers, the TypeScript ${want.length}`);
  else {
    for (let j = 0; j < g.length; j++) {
      if (!Object.is(g[j], want[j])) {
        fail(`turn ${i} (${n} points): number ${j} is ${g[j]}, the TypeScript ${want[j]} (op 1466)`);
        break;
      }
    }
  }
  const routed = turnPointsFlat(xyz, t);
  if (routed.length !== want.length || routed.some((v, j) => !Object.is(v, want[j]))) fail(`turn ${i}: the routed turnPointsFlat differs`);
}

// turnedBox (op 1474, turnedBox3D): the plan box of a turned object's triangles, against turnedBox3DTs, to the bit; null
// for no points, NaN, -0, Infinity and partial triples (a list that is not whole triples is read up to its last whole one)
let boxes = 0;
let boxNull = 0;
for (let i = 0; i < ROUNDS; i++) {
  const n = rnd() < 0.05 ? 100 + Math.floor(rnd() * 100) : Math.floor(rnd() * 8);
  const xyz = randomPoints(n);
  const extra = rnd() < 0.1 ? Math.floor(rnd() * 3) : 0;
  const tris = extra ? xyz.slice(0, Math.max(0, xyz.length - extra)) : xyz;
  const t = randomTurn();
  const want = turnedBox3DTs(tris, t);
  if (want === null) boxNull++;
  boxes++;
  let got: unknown;
  try {
    got = wasm.strict(1474, [tris, Float64Array.from([...t.rows[0], ...t.rows[1], ...t.rows[2]]), Float64Array.from(t.centre)]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      continue;
    }
    throw e;
  }
  const g = got === null ? null : (() => {
    const b = got as Float64Array;
    return { x0: b[0], y0: b[1], x1: b[2], y1: b[3] };
  })();
  const same = g === null || want === null ? g === want : Object.is(g.x0, want.x0) && Object.is(g.y0, want.y0) && Object.is(g.x1, want.x1) && Object.is(g.y1, want.y1);
  if (!same) fail(`box ${i} (${tris.length / 3} points): module ${JSON.stringify(g)}, the TypeScript ${JSON.stringify(want)} (op 1474)`);
  const routed = turnedBox3D(tris, t);
  const rsame = routed === null || want === null ? routed === want : Object.is(routed.x0, want.x0) && Object.is(routed.y0, want.y0) && Object.is(routed.x1, want.x1) && Object.is(routed.y1, want.y1);
  if (!rsame) fail(`box ${i}: the routed turnedBox3D differs`);
}
console.log(`turn3dWasm: compared ${boxes} turned boxes (${boxNull} with no points) with turnedBox3DTs`);

// the time of both sides, warm, on 1,000 points
const time = (f: () => unknown): number => {
  for (let i = 0; i < 100; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) f();
  return ((performance.now() - t0) * 1000) / 2000;
};
const BIG = randomPoints(1000);
const T = rotation([0, 0.3, 1], 37, [5, 6, 7]);
console.log(`  turnPointsFlat, 1,000 points (us a call, warm): ${time(() => turnPointsFlatTs(BIG, T)).toFixed(2)} TS / ${time(() => turnPointsFlat(BIG, T)).toFixed(2)} routed`);
console.log(`  turnedBox3D, 1,000 points (us a call, warm): ${time(() => turnedBox3DTs(BIG, T)).toFixed(2)} TS / ${time(() => turnedBox3D(BIG, T)).toFixed(2)} routed`);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(`turn3dWasm: compared ${counts.turns} turns (${counts.rotations} rotations) over ${counts.points} points with the module, ${counts.handedOver} handed over`);
console.log(failures ? `turn3dWasm: ${failures} failures` : "turn3dWasm: all match");
if (failures) process.exit(1);
