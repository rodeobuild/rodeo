// Checks the import-side prints of rhino.wasm (op 73, rust/src/trip.rs's print_groups_value) against printGroupsTs
// (rhinoTrip.ts), group by group, to the bit. Seeded made-up groups: each group a few pieces, each piece a fan of 3 to 10
// points (meshPieces' shape), in millimetres at scales from a few to a few million, some pieces empty or short, some
// groups with no pieces at all. Then the timing of a few hundred groups, and the batch with no groups. Run from web/:
//   npx tsx packages/rhino/src/rhinoPrintsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { printGroupsTs, type PieceGroups } from "./rhinoTrip.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

// a seeded generator (mulberry32), so every run makes the same groups
let seed = 1262222;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const SCALES = [1, 10, 1e3, 1e5, 2e6];

/** A piece: a fan of 3 to 10 points, x y z each, about one scale from the origin (or empty, or short). */
function piece(): number[] {
  const k = rnd();
  if (k < 0.05) return [];
  if (k < 0.1) return [rnd() * 5, rnd() * 5, rnd() * 5];
  const s = SCALES[Math.floor(rnd() * SCALES.length)]!;
  const off = (rnd() - 0.5) * 2 * s;
  const n = 3 + Math.floor(rnd() * 8);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const flatZ = rnd() < 0.3;
    out.push(off + (rnd() - 0.5) * s, off * 0.5 + (rnd() - 0.5) * s, flatZ ? 0 : (rnd() - 0.5) * s);
  }
  return out;
}

/** Groups of pieces, the pieces laid end to end, each piece's float count and each group's piece count. */
function groupsOf(count: number): PieceGroups {
  const flat: number[] = [];
  const lens: number[] = [];
  const groups: number[] = [];
  for (let g = 0; g < count; g++) {
    const pieces = rnd() < 0.04 ? 0 : 1 + Math.floor(rnd() * 4);
    groups.push(pieces);
    for (let p = 0; p < pieces; p++) {
      const q = piece();
      for (const v of q) flat.push(v);
      lens.push(q.length);
    }
  }
  return { flat, lens, groups };
}

const N = 1200;
const list = groupsOf(N);
const expect = printGroupsTs(list);
const got = wasm.strict(73, [list.flat, list.lens, list.groups]) as number[][];
const d = differ(got, expect);
check(Array.isArray(got) && got.length === N && d === "", `prints: ${N} seeded groups of fans (mm scales, empty and short pieces), ${d || "none differ"}`);
const empties = expect.filter((r) => !Number.isFinite(r[0]!)).length;
check(empties > 0 && empties < N, `some groups have no pieces (${empties} of ${N}), and the rest have reach`);
const areas = expect.filter((r) => r[6]! > 0).length;
check(areas > N / 2, `most groups have area (${areas} of ${N})`);

check(differ(wasm.strict(73, [[], [], []]), []) === "", "prints: no groups gives an empty list");
const one = groupsOf(1);
check(differ(wasm.strict(73, [one.flat, one.lens, one.groups]), printGroupsTs(one)) === "", "prints: one group alone");

// timing: a few hundred groups, the TypeScript against the module (one call, flatten and read back)
const timed = groupsOf(300);
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => printGroupsTs(timed));
const modMs = best(() => wasm.strict(73, [timed.flat, timed.lens, timed.groups]));
console.log(`  300 groups: TypeScript ${tsMs.toFixed(2)} ms, module (flatten, call, read back) ${modMs.toFixed(2)} ms`);

console.log(failures === 0 ? "all print checks passed" : `${failures} print check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
