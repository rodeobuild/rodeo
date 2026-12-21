// Checks geom.wasm's Deform preview ops (../rust/src/deform.rs, module 13: op 1314 mappedLines, op 1315 protractor
// ring) against the TypeScript bodies in deformShapes.ts (mappedLinesTs, protractorRingTs). Seeded made-up input: lines of
// 0 to 12 segments (short, long, degenerate, zero-length, NaN-free), spec-mapped with twist, twistFace, taper, bulge
// (symmetric or not) and bend, or with no spec at all (identity); longest distances from tiny to infinite. Protractor
// rings over made-up centres, normals (along each axis, oblique, nearly vertical, zero), sizes from zero to large.
// Every output is compared to the bit (Object.is). The routed calls run strictly, so every case must reach the module.
// Then times the TypeScript against the module on 2,000 lines and on 2,000 rings.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/deformLinesWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as D from "./deformShapes.ts";

type Vec3 = [number, number, number];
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
  if ((op === 1314 || op === 1315) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

let seed = 0x1314;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const vec = (lo: number, hi: number): Vec3 => [range(lo, hi), range(lo, hi), range(lo, hi)];
const unitVec = (): Vec3 => {
  const v = vec(-1, 1);
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const axes: Vec3[] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, 1, 0], [0.1, 0, 0.995], [0, 0, 0], [0.6, 0.8, 0]];

function frame(): D.Frame {
  return { center: vec(-50, 50), axis: pick([unitVec(), ...axes]), across: unitVec() };
}

function sameValue(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
}

function specOf(): D.DeformSpec | null {
  const kind = pick(["none", "twist", "twistFace", "taper", "bulge", "bend"] as const);
  if (kind === "none") return null;
  const f = frame();
  if (kind === "bend") {
    const bend: D.Bend = { start: vec(-20, 20), along: unitVec(), toward: unitVec(), length: range(0, 200), degrees: range(-180, 180), symmetric: rnd() < 0.5, finite: rnd() < 0.5 };
    return { kind, frame: f, far: 0, amount: 0, symmetric: false, bend };
  }
  return { kind, frame: f, far: pick([range(-200, 200), 0, 40]), amount: pick([range(-180, 180), range(0, 3), 1.5]), symmetric: rnd() < 0.5 };
}

function lines(): [Vec3, Vec3][] {
  const n = int(0, 12);
  const out: [Vec3, Vec3][] = [];
  for (let i = 0; i < n; i++) {
    const a = vec(-100, 100);
    const b = pick<Vec3>([vec(-100, 100), a, [a[0] + 1e-9, a[1], a[2]], vec(-1e4, 1e4)]);
    out.push([a, b]);
  }
  return out;
}

let lineCases = 0;
for (let i = 0; i < 3000; i++) {
  const ls = lines();
  const spec = specOf();
  const longest = pick([range(0.5, 50), range(1, 1000), Infinity, 1e-6]);
  const want = D.mappedLinesTs(ls, spec ? D.mapOf(spec) : (p) => p, spec ? longest : Infinity);
  const got = D.mappedLinesOf(ls, spec, spec ? longest : Infinity);
  check(sameValue(got, want), `mappedLines case ${i} (${ls.length} lines, ${spec ? spec.kind : "no spec"}, longest ${longest})`);
  lineCases++;
}

let ringCases = 0;
for (let i = 0; i < 3000; i++) {
  const centre = vec(-100, 100);
  const normal = pick([unitVec(), ...axes]);
  const size = pick([range(0, 300), 0, -0, 1e-9, 1e6]);
  check(sameValue(D.protractorRing(centre, normal, size), D.protractorRingTs(centre, normal, size)), `protractorRing case ${i}`);
  ringCases++;
}

const many = Array.from({ length: 2000 }, () => [vec(-100, 100), vec(-100, 100)] as [Vec3, Vec3]);
const spec: D.DeformSpec = { kind: "taper", frame: frame(), far: 120, amount: 1.5, symmetric: false };
let t0 = performance.now();
D.mappedLinesTs(many, D.mapOf(spec), 8);
const tsLines = performance.now() - t0;
t0 = performance.now();
D.mappedLinesOf(many, spec, 8);
const modLines = performance.now() - t0;
t0 = performance.now();
for (let k = 0; k < 2000; k++) D.protractorRingTs([k, 0, 0], [0, 0, 1], 50);
const tsRing = performance.now() - t0;
t0 = performance.now();
for (let k = 0; k < 2000; k++) D.protractorRing([k, 0, 0], [0, 0, 1], 50);
const modRing = performance.now() - t0;

console.log(`mappedLines: ${lineCases} line sets compared; TS ${tsLines.toFixed(2)} ms, module ${modLines.toFixed(2)} ms (2,000 lines, taper)`);
console.log(`protractorRing: ${ringCases} rings compared; TS ${tsRing.toFixed(2)} ms, module ${modRing.toFixed(2)} ms (2,000 rings)`);
console.log(`module calls: 1314 ${moduleCalls.get(1314) ?? 0}, 1315 ${moduleCalls.get(1315) ?? 0}`);
check((moduleCalls.get(1314) ?? 0) >= lineCases && (moduleCalls.get(1315) ?? 0) >= ringCases, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
