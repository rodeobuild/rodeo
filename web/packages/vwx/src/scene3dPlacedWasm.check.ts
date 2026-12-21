// Checks scene3d.ts's placed (vwx op 1473, rust/src/scene_place.rs) against placedTs, to the bit, on made-up input:
// triangle lists of every length from 0 up (including those that are not whole triangles), corners with negative, zero
// and fractional values, placements with positive, negative and zero determinants, NaN and infinite entries, and short
// placements (handed to the TypeScript). Then the time on 300,000 triangles, warm, best of three.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/scene3dPlacedWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { placed, placedTs } from "./scene3d.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(0x3d5ca);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const VALUES = [0, -0, 1, -1, 0.5, -3.25, 1e6, -1e-7, Number.NaN, Number.POSITIVE_INFINITY, 12345.678];
const val = (): number => (rnd() < 0.85 ? rnd() * 200 - 100 : pick(VALUES));

function tris(n: number): Float32Array {
  const t = new Float32Array(n);
  for (let i = 0; i < n; i++) t[i] = val();
  return t;
}

function matrix(): number[] {
  const m = Array.from({ length: 12 }, () => val());
  if (rnd() < 0.3) {
    // a rotation about z (positive determinant) or a mirror (negative), with the placement's offset
    const a = rnd() * Math.PI * 2;
    const s = rnd() < 0.5 ? 1 : -1;
    m.splice(0, 9, Math.cos(a), Math.sin(a), 0, -Math.sin(a) * s, Math.cos(a) * s, 0, 0, 0, 1);
  }
  return m;
}

let compared = 0;
let differences = 0;
let handed = 0;
const shown: string[] = [];

function same(got: Float32Array, want: Float32Array, label: string): void {
  compared++;
  const d = differ(Array.from(got), Array.from(want));
  if (d) {
    differences++;
    if (shown.length < 10) shown.push(`${label}: ${d}`);
  }
}

for (let round = 0; round < 6000; round++) {
  const n = round < 40 ? round : Math.floor(rnd() * 200);
  const t = tris(n);
  const m = round % 9 === 0 ? matrix().slice(0, 10) : matrix();
  if (m.length < 12) {
    // the module hands a short placement over: placed must still answer as the TypeScript does
    const want = placedTs(t, m);
    const got = placed(t, m);
    same(got, want, `short placement, round ${round}`);
    if (wasm.call(1473, [t, m]) === NO_WASM) handed++;
    continue;
  }
  let got: Float32Array;
  try {
    got = wasm.strict(1473, [t, m]) as Float32Array;
  } catch (e) {
    if (e instanceof HandedToTypeScript) handed++;
    else throw e;
    continue;
  }
  same(got, placedTs(t, m), `round ${round} (${n} values)`);
}

if (shown.length) console.log(shown.join("\n"));
console.log(
  `scene3dPlacedWasm: ${compared} placements compared with placedTs, ${differences} differences, ${handed} handed over to the TypeScript`,
);
if (differences) process.exitCode = 1;

// Timing: 300,000 triangles.
{
  const t = tris(300000 * 9);
  const m = [0.6, 0.8, 0, -0.8, 0.6, 0, 0, 0, 1, 4, 5, 6];
  const best = (f: () => unknown): number => {
    f();
    let b = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      f();
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  const ts = best(() => placedTs(t, m));
  const mod = best(() => wasm.call(1473, [t, m]));
  console.log(`  300,000 triangles, TypeScript ${ts.toFixed(2)} ms, module ${mod.toFixed(2)} ms (best of three, warm)`);
}
