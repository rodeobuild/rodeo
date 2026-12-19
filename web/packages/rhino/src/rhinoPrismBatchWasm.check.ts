// Checks the piece batch of prisms in rhino.wasm (op 72, rust/src/prism.rs's prisms_value) against prismOfTs (prism.ts),
// piece by piece, to the bit; and that primePrisms, which an export calls once, answers prismOf from the batch.
// Seeded made-up pieces: upright prisms (convex outlines of 3 to 9 corners, far from the origin, with their ends facing
// either way), and things that are not prisms (a tilted end, a corner lifted, random triangles, a piece with no floats,
// a piece whose float count is not a multiple of 9). Then the timing of a few hundred pieces, and the batch with no
// pieces. Run from web/:
//   npx tsx packages/rhino/src/rhinoPrismBatchWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { prismFromNums, prismOfTs, prismOf, prismsOf, primePrisms } from "./prism.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

// a seeded generator (mulberry32), so every run makes the same pieces
let seed = 1262221;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

type P3 = [number, number, number];

/** An upright prism over a convex outline (anticlockwise, fan-capped), its ends facing out, plus its walls. */
function prism(cx: number, cy: number, r: number, n: number, z0: number, z1: number, flip: boolean): number[] {
  const ring: [number, number][] = [];
  const a0 = rnd() * 2 * Math.PI;
  for (let i = 0; i < n; i++) {
    const a = a0 + (2 * Math.PI * i) / n;
    const rr = r * (0.6 + 0.4 * rnd());
    ring.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  const at = (p: [number, number], z: number): P3 => [p[0], p[1], z];
  const out: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const [a, b, c] = [ring[0], ring[i], ring[i + 1]];
    out.push(...at(a, z1), ...at(b, z1), ...at(c, z1));
    if (flip) out.push(...at(a, z0), ...at(b, z0), ...at(c, z0));
    else out.push(...at(a, z0), ...at(c, z0), ...at(b, z0));
  }
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    out.push(...at(a, z0), ...at(b, z0), ...at(b, z1), ...at(a, z0), ...at(b, z1), ...at(a, z1));
  }
  return out;
}

const SCALE = [1, 1, 1, 1e3, 1e4];
function piece(): Float32Array {
  const k = rnd();
  const s = SCALE[Math.floor(rnd() * SCALE.length)];
  if (k < 0.55) {
    const n = 3 + Math.floor(rnd() * 7);
    const z0 = (rnd() - 0.5) * 20;
    const z1 = z0 + 0.5 + rnd() * 30;
    return new Float32Array(prism((rnd() - 0.5) * 2 * s, (rnd() - 0.5) * 2 * s, 1 + rnd() * 5, n, z0, z1, rnd() < 0.5));
  }
  if (k < 0.7) {
    // a prism with one corner of its top lifted: not an upright prism
    const t = prism(0, 0, 3, 4, 0, 5, false);
    t[2] += 1 + rnd();
    return new Float32Array(t);
  }
  if (k < 0.8) return new Float32Array(0);
  if (k < 0.9) {
    // random triangles, of a length that may not be a whole number of triangles
    const len = 9 * Math.floor(rnd() * 12) + (rnd() < 0.3 ? 1 + Math.floor(rnd() * 8) : 0);
    return new Float32Array(Array.from({ length: len }, () => (rnd() - 0.5) * 8 * s));
  }
  // a tilted end: the top's corners at different heights
  const t = prism(0, 0, 2, 5, 0, 4, false);
  for (let i = 0; i < t.length; i += 9) t[i + 5] += rnd() * 2;
  return new Float32Array(t);
}

const N = 1200;
const pieces = Array.from({ length: N }, piece);
const expect = pieces.map((t) => prismOfTs(t));
const flat = new Float32Array(pieces.reduce((n, t) => n + t.length, 0));
{
  let at = 0;
  for (const t of pieces) {
    flat.set(t, at);
    at += t.length;
  }
}
const counts = pieces.map((t) => t.length);
const got = (wasm.strict(72, [flat, counts]) as (number[] | null)[]).map((x) => (x === null ? null : prismFromNums(x)));
const d = differ(got, expect);
check(Array.isArray(got) && got.length === N && d === "", `prism batch: ${N} seeded pieces (prisms, lifted and tilted ends, random triangles, none), ${d || "none differ"}`);
const prisms = expect.filter((x) => x !== null).length;
check(prisms > N / 4 && prisms < N, `both prisms and other pieces are in the batch (${prisms} prisms of ${N})`);

check(differ(wasm.strict(72, [new Float32Array(0), []]), []) === "", "prism batch: no pieces gives an empty list");
check(differ(prismsOf(pieces.slice(0, 1)), expect.slice(0, 1)) === "", "prism batch: one piece alone (prismsOf)");
check(differ(prismsOf(pieces), expect) === "", "prismsOf answers every seeded piece as prismOfTs does");

// primePrisms, then prismOf answers each piece from the batch, as an export does
primePrisms(pieces);
const viaPrime = pieces.map((t) => prismOf(t));
check(differ(viaPrime, expect) === "", "primePrisms: prismOf answers each primed piece as prismOfTs does");

// timing: a few hundred pieces, the TypeScript piece by piece against the module's one call (flatten, call, read back)
const timed = pieces.slice(0, 300);
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => timed.map((t) => prismOfTs(t)));
const modMs = best(() => prismsOf(timed));
console.log(`  300 pieces: TypeScript (prismOfTs, piece by piece) ${tsMs.toFixed(2)} ms, module (one call, flatten and read back) ${modMs.toFixed(2)} ms`);

console.log(failures === 0 ? "all prism batch checks passed" : `${failures} prism batch check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
