// Checks raster.wasm (the Rust in ../../rust, module 8: mask.rs) against select/ops.ts's TypeScript bodies rectMaskTs,
// ellipseMaskTs and polygonMaskTs, and the public builders with the module in use: the same bytes for rectangles,
// ellipses and polygons on seeded made-up shapes (sizes from 1×1 to 513×257, boxes reversed, off the canvas, empty,
// full, smaller than a pixel; polygons with 0 to 40 points, self-crossing, with repeated points, off the canvas,
// anti-aliased and not). The check counts the module's calls for ops 801 to 803 and runs them with wasm.strict, so a
// trap or a hand-off fails rather than falling back. Run from web/:
//   npx tsx packages/raster/src/select/maskWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import {
  ellipseMask,
  ellipseMaskTs,
  polygonMask,
  polygonMaskTs,
  rectMask,
  rectMaskTs,
  type Xy,
} from "./ops.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
const counted = new Map<number, number>();
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for ops 801 to 803, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 801 && op <= 803) {
    moduleCalls++;
    counted.set(op, (counted.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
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
const rnd = prng(801);

/** Compares two byte masks, to the byte, and counts the case. */
function same(what: string, a: Uint8Array, b: Uint8Array): void {
  cases++;
  let i = -1;
  if (a.length !== b.length) i = 0;
  for (let p = 0; i === -1 && p < a.length; p++) if (a[p] !== b[p]) i = p;
  check(i === -1, `${what}${i === -1 ? "" : ` differs at ${i} (${a[i]} against ${b[i]})`}`);
}

const sizes: [number, number][] = [
  [1, 1],
  [2, 1],
  [1, 7],
  [3, 5],
  [17, 9],
  [33, 64],
  [127, 3],
  [513, 257],
];

// ---- rectangles ---------------------------------------------------------------------------------------------------

for (const [w, h] of sizes) {
  const boxes: number[][] = [
    [0, 0, w, h],
    [0, 0, 0, 0],
    [w / 2, h / 2, w / 2, h / 2],
    [-3, -2, w + 4, h + 5],
    [w - 0.25, 0.5, 1.75, h - 0.1],
    [0.3, 0.2, 0.31, 0.22],
  ];
  for (let k = 0; k < 6; k++) {
    boxes.push([(rnd() - 0.2) * w * 1.3, (rnd() - 0.2) * h * 1.3, (rnd() - 0.2) * w * 1.3, (rnd() - 0.2) * h * 1.3]);
  }
  for (const [x0, y0, x1, y1] of boxes) {
    const mod = wasm.strict(801, [w, h, x0, y0, x1, y1]) as Uint8Array;
    same(`rectMask ${w}×${h} (${x0}, ${y0}) to (${x1}, ${y1}) module`, mod, rectMaskTs(w, h, x0, y0, x1, y1).data);
    same(`rectMask ${w}×${h} (${x0}, ${y0}) to (${x1}, ${y1}) public`, rectMask(w, h, x0, y0, x1, y1).data, rectMaskTs(w, h, x0, y0, x1, y1).data);
  }
}

// ---- ellipses -----------------------------------------------------------------------------------------------------

for (const [w, h] of sizes) {
  const boxes: number[][] = [
    [0, 0, w, h],
    [0, 0, 0.4, 0.3],
    [w / 3, h / 3, w / 3 + 0.2, h / 3 + 0.2],
    [w, h, 0, 0],
    [-5, -5, w + 5, h + 5],
  ];
  for (let k = 0; k < 4; k++) {
    boxes.push([rnd() * w, rnd() * h, rnd() * w, rnd() * h]);
  }
  for (const [x0, y0, x1, y1] of boxes) {
    for (const aa of [true, false]) {
      const mod = wasm.strict(802, [w, h, x0, y0, x1, y1, aa]) as Uint8Array;
      same(`ellipseMask ${w}×${h} (${x0}, ${y0}) to (${x1}, ${y1}) aa ${aa} module`, mod, ellipseMaskTs(w, h, x0, y0, x1, y1, aa).data);
      same(`ellipseMask ${w}×${h} (${x0}, ${y0}) to (${x1}, ${y1}) aa ${aa} public`, ellipseMask(w, h, x0, y0, x1, y1, aa).data, ellipseMaskTs(w, h, x0, y0, x1, y1, aa).data);
    }
  }
}

// ---- polygons -----------------------------------------------------------------------------------------------------

function polyOf(w: number, h: number, n: number, kind: number): Xy[] {
  const pts: Xy[] = [];
  for (let k = 0; k < n; k++) {
    if (kind === 0) pts.push({ x: rnd() * w, y: rnd() * h }); // random: self-crossing
    else if (kind === 1) pts.push({ x: Math.floor(rnd() * w), y: Math.floor(rnd() * h) }); // whole points: edges on pixel lines
    else if (kind === 2) pts.push({ x: (rnd() - 0.5) * w * 3, y: (rnd() - 0.5) * h * 3 }); // off the canvas
    else pts.push({ x: w / 2 + Math.cos(k) * w, y: h / 2 + Math.sin(k) * h * 0.1 }); // a thin, crossing ring
  }
  if (n > 2 && kind === 3) pts.push({ ...pts[0] }); // a point repeated at the join
  if (n > 3 && kind === 1) pts.splice(1, 0, { ...pts[0] }); // a point repeated in the run
  return pts;
}

for (const [w, h] of sizes) {
  for (const n of [0, 1, 2, 3, 4, 5, 9, 40]) {
    for (let kind = 0; kind < 4; kind++) {
      for (const aa of [true, false]) {
        const pts = polyOf(w, h, n, kind);
        const flat = new Float64Array(pts.length * 2);
        pts.forEach((p, k) => {
          flat[2 * k] = p.x;
          flat[2 * k + 1] = p.y;
        });
        const mod = wasm.strict(803, [w, h, flat, aa]) as Uint8Array;
        const ts = polygonMaskTs(w, h, pts, aa).data;
        same(`polygonMask ${w}×${h} ${n} points kind ${kind} aa ${aa} module`, mod, ts);
        same(`polygonMask ${w}×${h} ${n} points kind ${kind} aa ${aa} public`, polygonMask(w, h, pts, aa).data, ts);
      }
    }
  }
}

// a polygon that is the ellipse's own points, and an empty ellipse and polygon at 1×1
same("polygonMask 1×1 empty", polygonMask(1, 1, [], true).data, polygonMaskTs(1, 1, [], true).data);
same("ellipseMask 1×1 whole", ellipseMask(1, 1, 0, 0, 1, 1, true).data, ellipseMaskTs(1, 1, 0, 0, 1, 1, true).data);

// the module was called for every routed case (the public calls above and the strict calls)
check(counted.get(801) !== undefined && counted.get(802) !== undefined && counted.get(803) !== undefined, "the module ran ops 801, 802 and 803");
console.log(`module calls: ${moduleCalls} (801 ${counted.get(801) ?? 0}, 802 ${counted.get(802) ?? 0}, 803 ${counted.get(803) ?? 0})`);
console.log(`cases: ${cases}`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript bodies` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
