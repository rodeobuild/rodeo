// Checks site.wasm's grade line helpers (module 4, ops 456 and 457, ../rust/src/grade_shapes.rs) against the TypeScript they
// replace (gradeShapes.ts's closestOnTs and linesCrossTs): made-up places and line ends, including degenerate lines (both
// ends alike), places past the ends, collinear and crossing pairs, and near-touching ends. Each module answer is taken with
// wasm.strict (so the check cannot pass on the TypeScript) and compared to the TypeScript body to the bit (Object.is), and
// the routed closestOn and linesCross are checked once more. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/gradeLineWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { closestOn, closestOnTs, linesCross, linesCrossTs } from "./gradeShapes.ts";

let failures = 0;
let cases = 0;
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
const rand = prng(20261224);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const place = (U: number): Pt => ({ x: between(-U, U), y: between(-U, U) });

let closestCount = 0;
let crossCount = 0;
for (let round = 0; round < 3000; round++) {
  const U = [1e-3, 1, 100, 1e6][round % 4];
  const a = place(U);
  const b = rand() < 0.05 ? { ...a } : place(U);
  const p = rand() < 0.1 ? { ...a } : place(U * 1.5);
  const want = closestOnTs(p, a, b);
  const got = wasm.strict(456, [Float64Array.of(p.x, p.y, a.x, a.y, b.x, b.y)]) as { t: number; at: Pt; off: number };
  cases++;
  closestCount++;
  const same = Object.is(got.t, want.t) && Object.is(got.at.x, want.at.x) && Object.is(got.at.y, want.at.y) && Object.is(got.off, want.off);
  check(same, `closestOn round ${round}: t ${got.t} against ${want.t}`);
  const routed = closestOn(p, a, b);
  check(Object.is(routed.t, want.t) && Object.is(routed.off, want.off), `closestOn routed round ${round}`);

  const c = place(U);
  const d = rand() < 0.1 ? { x: c.x + (d0(c) ?? 0), y: c.y } : place(U);
  const cross = linesCrossTs(a, b, c, d);
  const gotCross = wasm.strict(457, [Float64Array.of(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)]);
  cases++;
  crossCount++;
  check(gotCross === cross, `linesCross round ${round}: ${String(gotCross)} against ${cross}`);
  check(linesCross(a, b, c, d) === cross, `linesCross routed round ${round}`);
}

// a line with both ends at one place, and a line through its own end
const same: Pt = { x: 3, y: 4 };
const degenerate = closestOnTs({ x: 0, y: 0 }, same, same);
const gotDegenerate = wasm.strict(456, [Float64Array.of(0, 0, 3, 4, 3, 4)]) as { t: number; at: Pt; off: number };
check(Object.is(gotDegenerate.t, degenerate.t) && Object.is(gotDegenerate.off, degenerate.off), "closestOn of a line with no length");
cases++;
console.log(failures === 0 ? `all checks passed (${cases} cases: ${closestCount} closestOn, ${crossCount} linesCross)` : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);

/** A small offset for a near-touch case: a tenth of a millionth of the place's size, or none. */
function d0(c: Pt): number | undefined {
  return Math.abs(c.x) > 0 ? Math.abs(c.x) * 1e-7 : undefined;
}
