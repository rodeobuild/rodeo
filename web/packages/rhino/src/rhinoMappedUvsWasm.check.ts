// Checks the mapped-face batch in rhino.wasm (op 70, rust/src/mapping.rs's mapped_uvs_value) against mappedUvs (read.ts),
// face by face, to the bit. Seeded made-up faces: every mapping type (sphere, cylinder, box, plane, ocs, srfp, wcs,
// wcsBox, an unknown one), the projections, divided and capped records, identity and other placements, faces of 3 to 6
// corners that cross a seam (u wraps), corners on and off the mapping's surface, and normals of zero length. Then the
// timing of a few hundred faces, and the batch with no faces. Run from web/:
//   npx tsx packages/rhino/src/rhinoMappedUvsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { faceNormal, MAPPING_TYPE, type TextureMappingRecord } from "./rhinoMapping.ts";
import { mappedUvs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

// a seeded generator (mulberry32), so every run makes the same faces
let seed = 1262219;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const TYPES = [...Object.values(MAPPING_TYPE), 0, 7];

function matrix(): number[] {
  return rnd() < 0.5 ? [...IDENTITY] : IDENTITY.map((x) => x + (rnd() - 0.5) * 3);
}

function record(): TextureMappingRecord {
  return {
    id: "",
    name: "",
    type: pick(TYPES),
    projection: pick([0, 1, 2]),
    pxyz: matrix(),
    uvw: rnd() < 0.5 ? [...IDENTITY] : matrix(),
    primitive: null,
    textureSpace: pick([0, 1]),
    capped: pick([true, false]),
  } as unknown as TextureMappingRecord;
}

function coord(): number {
  const k = rnd();
  if (k < 0.1) return 0;
  if (k < 0.2) return pick([1, -1, 0.5, -0.5]);
  return (rnd() - 0.5) * 6;
}

// a face's corners as the file gives them; one in 20 has all its corners at one point (a zero normal)
function face(): number[][] {
  const n = 3 + Math.floor(rnd() * 4);
  const corners = Array.from({ length: n }, () => [coord(), coord(), coord()]);
  return rnd() < 0.05 ? corners.map(() => [...corners[0]!]) : corners;
}

const N = 1200;
const jobs = Array.from({ length: N }, () => {
  const rec = record();
  const uvw = rnd() < 0.5 ? [...IDENTITY] : matrix();
  return { rec, uvw, corners: face(), mirror: rnd() < 0.4 };
});
const args = (js: typeof jobs) => js.map((j) => [j.rec, j.uvw, j.corners, j.mirror]);
// the normal comes from the corners as given, and a mirror turns them over after it, as read.ts's readers do
const expect = jobs.map((j) => mappedUvs(j.mirror ? [...j.corners].reverse() : j.corners, j.rec, j.uvw, faceNormal(j.corners)));
const got = wasm.strict(70, [args(jobs)]) as number[][];
const d = differ(got, expect);
check(Array.isArray(got) && got.length === N && d === "", `mapped faces: ${N} seeded faces (every mapping type, seams, zero normals), ${d || "none differ"}`);
const withUvs = expect.filter((x) => x.length > 0).length;
check(withUvs > N / 2, `most of the faces have corners to place (${withUvs} of ${N})`);

check(differ(wasm.strict(70, [[]]), []) === "", "mapped faces: no faces gives an empty list");
check(differ(wasm.strict(70, [args(jobs.slice(0, 1))]), expect.slice(0, 1)) === "", "mapped faces: one face alone");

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
const tsMs = best(() => timed.map((j) => mappedUvs(j.mirror ? [...j.corners].reverse() : j.corners, j.rec, j.uvw, faceNormal(j.corners))));
const modMs = best(() => wasm.strict(70, [args(timed)]));
console.log(`  300 mapped faces: TypeScript ${tsMs.toFixed(2)} ms, module (flatten, call, read back) ${modMs.toFixed(2)} ms`);

console.log(failures === 0 ? "all mapped face checks passed" : `${failures} mapped face check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
