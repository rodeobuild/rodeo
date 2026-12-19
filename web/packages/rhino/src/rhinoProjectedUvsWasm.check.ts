// Checks the projected-face batch in rhino.wasm (op 71, rust/src/mapping.rs's projected_uvs_value) against projectedUvsTs
// (read.ts), face by face, to the bit. Seeded made-up faces: the model's x and y (Planar (WCS)) and the box sides
// (Planar (WCS box)), every normal direction (x, y and z dominant, both signs, zero area), faces of 3 to 6 corners,
// corners at and off the origin, and placements that are identity or not. Then the timing of a few hundred faces, and
// the batch with no faces. Run from web/:
//   npx tsx packages/rhino/src/rhinoProjectedUvsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { projectedUvsTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

// a seeded generator (mulberry32), so every run makes the same faces
let seed = 1262220;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function uvw(): number[] {
  return rnd() < 0.5 ? [...IDENTITY] : IDENTITY.map((x) => x + (rnd() - 0.5) * 3);
}

function coord(): number {
  const k = rnd();
  if (k < 0.1) return 0;
  if (k < 0.2) return pick([1, -1, 0.5, -0.5, 1e6, -1e6]);
  return (rnd() - 0.5) * 6;
}

function face(): number[][] {
  const n = 3 + Math.floor(rnd() * 4);
  // a planar face on one axis now and then, so one normal component dominates
  const flat = rnd() < 0.3 ? Math.floor(rnd() * 3) : -1;
  const c0 = coord();
  return Array.from({ length: n }, () => {
    const q = [coord(), coord(), coord()];
    if (flat >= 0) q[flat] = c0;
    return q;
  });
}

const N = 1200;
const jobs = Array.from({ length: N }, () => ({ corners: face(), box: rnd() < 0.5, uvw: uvw() }));
const args = (js: typeof jobs) => js.map((j) => [j.corners, j.box, j.uvw]);
const expect = jobs.map((j) => projectedUvsTs(j.corners, j.box, j.uvw));
const got = wasm.strict(71, [args(jobs)]) as number[][];
const d = differ(got, expect);
check(Array.isArray(got) && got.length === N && d === "", `projected faces: ${N} seeded faces (plane and box sides, every normal, both placements), ${d || "none differ"}`);
const withUvs = expect.filter((x) => x.length > 0).length;
check(withUvs > N / 2, `most of the faces have corners to place (${withUvs} of ${N})`);
const boxed = jobs.filter((j) => j.box).length;
check(boxed > N / 4 && boxed < (3 * N) / 4, `both projections are in the batch (${boxed} boxed of ${N})`);

check(differ(wasm.strict(71, [[]]), []) === "", "projected faces: no faces gives an empty list");
check(differ(wasm.strict(71, [args(jobs.slice(0, 1))]), expect.slice(0, 1)) === "", "projected faces: one face alone");

// timing: a few hundred faces, the TypeScript against the module (flatten, call, read back)
const timed = jobs.slice(0, 300);
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => timed.map((j) => projectedUvsTs(j.corners, j.box, j.uvw)));
const modMs = best(() => wasm.strict(71, [args(timed)]));
console.log(`  300 projected faces: TypeScript ${tsMs.toFixed(2)} ms, module (flatten, call, read back) ${modMs.toFixed(2)} ms`);

console.log(failures === 0 ? "all projected face checks passed" : `${failures} projected face check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
