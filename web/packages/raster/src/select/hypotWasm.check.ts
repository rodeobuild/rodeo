// Checks raster.wasm's Math.hypot (the Rust in ../../rust, mask.rs, ops 811 and 812: js::hypot, V8's algorithm) against
// the engine's Math.hypot, bit for bit (Object.is), on seeded made-up numbers: edge values (0, -0, subnormals, the
// largest finite, Infinity, NaN, equal values, both orders), random bit patterns and ordinary ranges, for pairs and
// triples. The default run checks 200,000 pairs and 200,000 triples. `--full` checks 20,000,000 pairs and triples.
// Run from web/:
//   npx tsx packages/raster/src/select/hypotWasm.check.ts </dev/null
//   npx tsx packages/raster/src/select/hypotWasm.check.ts --full </dev/null
// The check stops at the first difference and prints its inputs. Safari's Math.hypot is not checked here.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";

const FULL = process.argv.includes("--full");
const COUNT = FULL ? 20_000_000 : 200_000;
const CHUNK = 65_536;

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) throw new Error("raster.wasm did not start");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes); ${COUNT.toLocaleString("en")} pairs and triples`);

// a seeded generator (xorshift32), so every run checks the same numbers
let state = 0x9e3779b9;
function next32(): number {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state >>> 0;
}
const f64Buf = new Float64Array(1);
const u32Buf = new Uint32Array(f64Buf.buffer);
function randomBits(): number {
  // any 64-bit pattern: subnormals, huge values, NaNs and infinities all come up
  u32Buf[0] = next32();
  u32Buf[1] = next32();
  return f64Buf[0];
}
function ordinary(): number {
  // a value in a range the module is used in: pixels, coordinates, distances
  const r = next32() / 4294967296;
  const pick = next32() % 6;
  if (pick === 0) return Math.floor(r * 256);
  if (pick === 1) return (r - 0.5) * 2e4;
  if (pick === 2) return r * 1e-300;
  if (pick === 3) return (r - 0.5) * 1e300;
  if (pick === 4) return r * 1e-310; // subnormal range
  return (r - 0.5) * 4;
}
const EDGE = [
  0, -0, 1, -1, 0.5, 5e-324, -5e-324, 2.2250738585072014e-308, -2.2250738585072014e-308, 1.7976931348623157e308,
  -1.7976931348623157e308, 1e308, 3e-200, Infinity, -Infinity, NaN, 255, -255, 1e-320, 4.9e-324,
];
function value(): number {
  const pick = next32() % 10;
  if (pick === 0) return EDGE[next32() % EDGE.length];
  if (pick < 4) return randomBits();
  return ordinary();
}

function firstDifference(arity: number, args: Float64Array, got: Float64Array): string | null {
  for (let i = 0; i < got.length; i++) {
    const want = arity === 2 ? Math.hypot(args[2 * i], args[2 * i + 1]) : Math.hypot(args[3 * i], args[3 * i + 1], args[3 * i + 2]);
    if (!Object.is(got[i], want)) {
      const inputs = Array.from(args.subarray(arity * i, arity * i + arity));
      return `hypot${arity} input ${JSON.stringify(inputs.map(String))} module ${got[i]} (bits ${bitsOf(got[i])}) Math.hypot ${want} (bits ${bitsOf(want)})`;
    }
  }
  return null;
}
function bitsOf(x: number): string {
  f64Buf[0] = x;
  return `${u32Buf[1].toString(16).padStart(8, "0")}${u32Buf[0].toString(16).padStart(8, "0")}`;
}

let checked = 0;
for (const arity of [2, 3] as const) {
  let remaining = COUNT;
  while (remaining > 0) {
    const n = Math.min(CHUNK, remaining);
    const args = new Float64Array(n * arity);
    for (let i = 0; i < args.length; i++) args[i] = value();
    // the operand pair in both orders, and equal values, on some of each chunk
    for (let i = 0; i < n; i += 16) {
      const a = args[arity * i];
      for (let k = 1; k < arity; k++) args[arity * i + k] = a;
      if (i % 32 === 0) for (let k = 0; k < arity; k++) args[arity * i + k] = -args[arity * i + k];
    }
    const op = arity === 2 ? 811 : 812;
    const got = wasm.strict(op, [args]) as Float64Array;
    if (got.length !== n) throw new Error(`hypot${arity}: the module answered ${got.length} values for ${n} inputs`);
    const bad = firstDifference(arity, args, got);
    if (bad) {
      console.log(`FAIL ${bad}`);
      process.exit(1);
    }
    checked += n;
    remaining -= n;
  }
}
console.log(`${checked.toLocaleString("en")} pairs and triples compared, all bit-equal to Math.hypot`);
console.log("hypotWasm.check: all checks passed");
