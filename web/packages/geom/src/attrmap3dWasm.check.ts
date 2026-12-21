// Checks geom.wasm (rust/src/attrmap3d.rs, module 41, ops 4101 to 4105) against the TypeScript bodies of the Attribute
// Mapping tool's 3D maths (attrmap3dMath.ts: frameOfTs, coordsTs, uvOfTs, dragChangeTs, tileFromHitTs). Seeded made-up
// triangles, placements, sizes and drags: slivers and degenerate uvs (no plane), parallel frames, zero and NaN values,
// Shift on and off, flipped and unflipped placements, scale factors clamped at both ends. Each case is answered the same way:
// the same numbers to the bit (Object.is), or the same null. The routed calls run strictly, so a trap or a hand-off throws;
// every case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/attrmap3dWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  coords,
  coordsTs,
  dragChange,
  dragChangeTs,
  frameOf,
  frameOfTs,
  tileFromHit,
  tileFromHitTs,
  uvOf,
  uvOfTs,
  type DragKind,
  type Frame,
  type ImageSize,
  type Placement,
  type V2,
  type V3,
} from "./attrmap3dMath.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 4101 && op <= 4105 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// dragChange (4104) answers on the fast lane (wasm.fastInto): strict the same way
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict = false): number => {
  if (op === 4104 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastInto(op, input, out, true);
  }
  return realFastInto(op, input, out, strict);
};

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
const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

const SPECIAL = [0, -0, 1, -1, 0.5, 1e-12, -1e-9, 1e6, NaN, Infinity, -Infinity];
const num = (): number => (rnd() < 0.85 ? rnd() * 2000 - 1000 : pick(SPECIAL));
const small = (): number => (rnd() < 0.9 ? rnd() * 4 - 2 : pick(SPECIAL));

/** Values equal to the bit (-0 and NaN as the engine compares them, Object.is), arrays and nulls alike. */
function sameNum(a: number, b: number): boolean {
  return Object.is(a, b);
}
function sameV2(a: V2 | null, b: V2 | null): boolean {
  if (a === null || b === null) return a === b;
  return sameNum(a[0], b[0]) && sameNum(a[1], b[1]);
}
function sameV3(a: V3, b: V3): boolean {
  return sameNum(a[0], b[0]) && sameNum(a[1], b[1]) && sameNum(a[2], b[2]);
}
function sameFrame(a: Frame | null, b: Frame | null): boolean {
  if (a === null || b === null) return a === b;
  return sameV3(a.P0, b.P0) && sameNum(a.u0, b.u0) && sameNum(a.v0, b.v0) && sameV3(a.A, b.A) && sameV3(a.B, b.B);
}

function vec(): V3 {
  return rnd() < 0.8 ? [num(), num(), num()] : [small(), small(), small()];
}
function uvPair(): V2 {
  return rnd() < 0.8 ? [rnd() * 6 - 3, rnd() * 6 - 3] : [small(), small()];
}

/** A triangle: its corners and uvs. Some are degenerate (a sliver, collinear uvs, repeated uvs). */
function triangleCase(): { P: [V3, V3, V3]; UV: [V2, V2, V2] } {
  const kind = int(0, 9);
  const P: [V3, V3, V3] = [vec(), vec(), vec()];
  let UV: [V2, V2, V2] = [uvPair(), uvPair(), uvPair()];
  if (kind === 0) UV = [UV[0], UV[0], UV[1]];
  if (kind === 1) {
    const a = uvPair();
    UV = [a, [a[0] + 1, a[1] + 2], [a[0] + 2, a[1] + 4]];
  }
  if (kind === 2) P[2] = [P[0][0], P[0][1], P[0][2]];
  return { P, UV };
}

function frameCase(): Frame {
  const t = triangleCase();
  const f = frameOfTs(t.P, t.UV);
  if (f) return f;
  return { P0: vec(), u0: num(), v0: num(), A: vec(), B: vec() };
}

function placementCase(): Placement {
  return {
    offsetU: num(),
    offsetV: num(),
    scale: rnd() < 0.9 ? 0.001 + rnd() * 5 : pick(SPECIAL),
    rotation: rnd() < 0.9 ? rnd() * 720 - 360 : pick(SPECIAL),
    flip: rnd() < 0.5,
  };
}

function sizeCase(): ImageSize {
  return rnd() < 0.9 ? { imageSize: 1 + rnd() * 3000, aspect: 0.05 + rnd() * 3 } : { imageSize: pick(SPECIAL), aspect: pick(SPECIAL) };
}

const KINDS: readonly DragKind[] = ["move", "scale", "turn"];

let cases = 0;
let planes = 0;
let changes = 0;
let nulls = 0;

// 1. frameOf, coords, uvOf: module against TypeScript, and the frame's uvs back through uvOf
for (let i = 0; i < 4000; i++) {
  const t = triangleCase();
  const f = frameOf(t.P, t.UV);
  const fTs = frameOfTs(t.P, t.UV);
  check(sameFrame(f, fTs), `frame ${i}: module and TypeScript differ for ${JSON.stringify(t)}`);
  if (fTs) planes++;
  const w = vec();
  const A = vec();
  const B = vec();
  const c = coords(w, A, B);
  const cTs = coordsTs(w, A, B);
  check(sameV2(c, cTs), `coords ${i}: module and TypeScript differ for ${JSON.stringify({ w, A, B })}`);
  const fr = frameCase();
  const Q = vec();
  const uv = uvOf(fr, Q);
  const uvTs = uvOfTs(fr, Q);
  check(sameV2(uv, uvTs), `uvOf ${i}: module and TypeScript differ for ${JSON.stringify({ fr, Q })}`);
  cases++;
}

// 2. dragChange: every kind, Shift on and off, the picked tile's corner index from the frame
for (let i = 0; i < 6000; i++) {
  const fr = frameCase();
  const k = int(-4, 4);
  const l = int(-4, 4);
  const P = placementCase();
  const size = sizeCase();
  const at = vec();
  const grab = rnd() < 0.5 ? vec() : at;
  const shift = rnd() < 0.5;
  const kind = pick(KINDS);
  const routed = dragChange(kind, fr, k, l, P, size, at, grab, shift);
  const ts = dragChangeTs(kind, fr, k, l, P, size, at, grab, shift);
  const same =
    routed === null || ts === null
      ? routed === ts
      : sameNum(routed.offsetU, ts.offsetU) && sameNum(routed.offsetV, ts.offsetV) && sameNum(routed.value, ts.value);
  check(same, `drag ${i} (${kind}): module and TypeScript differ for ${JSON.stringify({ fr, k, l, P, size, at, grab, shift })}`);
  if (ts === null) nulls++;
  else changes++;
  cases++;
}

// 3. tileFromHit: the picked tile from the triangle's corners, uvs and the point on the plane
for (let i = 0; i < 4000; i++) {
  const t = triangleCase();
  const corners = [...t.P[0], ...t.P[1], ...t.P[2]];
  const uvs = [...t.UV[0], ...t.UV[1], ...t.UV[2]];
  const point = rnd() < 0.8 ? vec() : t.P[0];
  const routed = tileFromHit(corners, uvs, point);
  const ts = tileFromHitTs(corners, uvs, point);
  const same =
    routed === null || ts === null
      ? routed === ts
      : sameFrame(routed.frame, ts.frame) && sameNum(routed.k, ts.k) && sameNum(routed.l, ts.l);
  check(same, `tile ${i}: module and TypeScript differ for ${JSON.stringify({ corners, uvs, point })}`);
  cases++;
}

for (const op of [4101, 4102, 4103, 4104, 4105]) {
  const n = moduleCalls.get(op) ?? 0;
  check(n > 0, `op ${op} reached the module`);
  console.log(`op ${op}: ${n.toLocaleString("en")} module calls`);
}
check(planes > 0 && changes > 0 && nulls > 0, "the made-up inputs include planes, changes and nulls");
console.log(`${cases.toLocaleString("en")} inputs compared: ${planes} planes, ${changes} drag changes, ${nulls} drags changing nothing`);

// 4. timings: the drag's commit and the pick, TypeScript against the module, warm
function time(label: string, fn: () => void, reps: number): number {
  fn();
  const t0 = performance.now();
  for (let r = 0; r < reps; r++) fn();
  const ms = performance.now() - t0;
  console.log(`${label}: ${ms.toFixed(1)} ms for ${reps.toLocaleString("en")} calls`);
  return ms;
}
const fx = frameCase();
const px = placementCase();
const sx = sizeCase();
const ax = vec();
const gx = vec();
const tri = triangleCase();
const cornersX = [...tri.P[0], ...tri.P[1], ...tri.P[2]];
const uvsX = [...tri.UV[0], ...tri.UV[1], ...tri.UV[2]];
const pointX = tri.P[0];
const tsDrag = time("dragChange TypeScript", () => dragChangeTs("turn", fx, 1, 2, px, sx, ax, gx, true), 20000);
const modDrag = time("dragChange module", () => dragChange("turn", fx, 1, 2, px, sx, ax, gx, true), 20000);
const tsPick = time("tileFromHit TypeScript", () => tileFromHitTs(cornersX, uvsX, pointX), 20000);
const modPick = time("tileFromHit module", () => tileFromHit(cornersX, uvsX, pointX), 20000);
console.log(`ratio: drag ${(modDrag / tsDrag).toFixed(2)}x, pick ${(modPick / tsPick).toFixed(2)}x (module over TypeScript)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("attrmap3d module matches the TypeScript on every input");
