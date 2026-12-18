// Checks flat_parts.rs (op 1420, flatParts) against flatPartsTs, to the bit: parts of made-up faces (arrays of numbers and
// faces given as typed arrays, which hand over), empty parts, a call with no parts, faces with zero corners, and values
// that are not numbers (which hand over). A hand-off counts and is not compared. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/flatPartsWasm.check.ts </dev/null (FLAT_ROUNDS, default 6,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { flatPartsTs } from "./edit.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1420);

function deepSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepSame(v, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => deepSame((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function check(parts: unknown[], label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1420, [parts]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    throw e;
  }
  compared++;
  const want = flatPartsTs(parts as never);
  if ((got as unknown[]).length > 0) nonEmpty++;
  if (!deepSame(got, want)) {
    failures++;
    if (shown.length < 6) shown.push(`${label}: module and TS differ`);
  }
}

check([], "no parts");
check([[]], "one empty part");
check([[[]]], "one face with no corners");
check([[[1, 2, 3]]], "one face");
check([[[1, 2, 3], [4, 5, 6, 7, 8, 9]], [[0, 0, 0]]], "two parts");
check([[[NaN, Infinity, -0]]], "non-finite numbers");
check([[new Float64Array([1, 2, 3])]], "a typed face hands over");
check([[[1, "2", 3]]], "a string in a face hands over");
check([[[1, 2, 3]], [[4, 5, 6]], []], "a part with no faces last");

for (let i = 0; i < 6000; i++) {
  const parts: unknown[] = [];
  const np = Math.floor(rnd() * 4);
  for (let p = 0; p < np; p++) {
    const faces: unknown[] = [];
    const nf = Math.floor(rnd() * 5);
    for (let f = 0; f < nf; f++) {
      const corners = Math.floor(rnd() * 7);
      const face: number[] = [];
      for (let c = 0; c < corners; c++) face.push(rnd() < 0.05 ? pick([NaN, -0, 1e300]) : (rnd() - 0.5) * 1000);
      faces.push(rnd() < 0.9 ? face : Float64Array.from(face));
    }
    parts.push(faces);
  }
  check(parts, `round ${i}`);
}

function pick<T>(xs: readonly T[]): T {
  return xs[Math.floor(rnd() * xs.length)] as T;
}

console.log(`flatPartsWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} with parts`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`flatPartsWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("flatPartsWasm: all match");

// timings, warm: 20 parts of 500 faces of 3 corners
{
  const parts: number[][][] = [];
  for (let p = 0; p < 20; p++) {
    const faces: number[][] = [];
    for (let f = 0; f < 500; f++) faces.push([f, f + 1, f + 2, f * 2, 1, 2, 3, 4, 5]);
    parts.push(faces);
  }
  for (let i = 0; i < 20; i++) {
    flatPartsTs(parts);
    wasm.strict(1420, [parts]);
  }
  let t0 = performance.now();
  flatPartsTs(parts);
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  wasm.strict(1420, [parts]);
  const modMs = performance.now() - t0;
  console.log(`  flatParts (20 parts, 500 faces each): ${tsMs.toFixed(3)} ms TS / ${modMs.toFixed(3)} ms module, one call`);
}
