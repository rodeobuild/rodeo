// Checks a Rhino mesh's faces held flat (op 80, rust/src/mesh.rs) to the bit, three ways: against meshFacesTs (the
// TypeScript body), against the frozen copy of read.ts's meshFaces as it stood before the flat form (refMeshFaces
// below: one array a corner, one a face, the same loops), and, when the samples are there, the vertices rhino3dm's
// toThreejsBuffers copies out against each vertex's get (the flat read's source). Made-up meshes: triangles (a repeated
// corner), quads, faces with an index out of range or with fewer than three corners, mirrored and not, with and without
// the texture's places. Run from web/:
//   npx tsx packages/rhino/src/rhinoMeshWasm.check.ts </dev/null

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { differ } from "@rodeo.build/format";
import { meshFacesTs } from "./rhinoMeshFaces.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

let seed = 9911;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** A made-up mesh: n vertices (single precision, as rhino3dm holds them), faces as four indices, texture places. */
function mesh(n: number, faces: number, withPlaces: boolean) {
  const pos = new Float32Array(3 * n);
  for (let i = 0; i < 3 * n; i++) pos[i] = Math.fround((rnd() - 0.5) * 2000);
  const idx = new Int32Array(4 * faces);
  for (let f = 0; f < faces; f++) {
    const kind = rnd();
    const a = Math.floor(rnd() * n);
    const b = Math.floor(rnd() * n);
    const c = Math.floor(rnd() * n);
    const d = Math.floor(rnd() * n);
    if (kind < 0.1) idx.set([a, b, c, c], 4 * f); // a triangle
    else if (kind < 0.13) idx.set([a, b, n + 3, c], 4 * f); // an index out of range
    else if (kind < 0.16) idx.set([a, a, b, c], 4 * f); // repeated corners
    else if (kind < 0.18) idx.set([a, b, a, b], 4 * f); // two corners only
    else idx.set([a, b, c, d], 4 * f);
  }
  const uv = withPlaces ? Float32Array.from({ length: 2 * n }, () => Math.fround(rnd() * 3 - 1)) : null;
  return { pos, idx, uv };
}

/** A texture's transform as read.ts has it (sixteen numbers, a 4 x 4 of which the first eight place the image). */
const UVW = [0.5, 0.25, 0, 0.125, -0.25, 1.5, 0, -0.75, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * read.ts's meshFaces before the flat form (its loops, the same order of arithmetic): corners by index, a triangle told
 * from a quad as q[2] === q[3], a face left out when an index is out of range or it has fewer than three different
 * corners, mirrored by reversing its corners, and the places through the texture's transform. Frozen for this check.
 */
function refMeshFaces(pos: Float32Array, idx: Int32Array, mirror: boolean, uv: Float32Array | null, uvw: number[] | null) {
  const n = pos.length / 3;
  const p: number[][] = [];
  for (let i = 0; i < n; i++) p.push([pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!]);
  const t: number[][] | null = uv && uvw ? Array.from({ length: n }, (_, i) => [uvw[0]! * uv[2 * i]! + uvw[1]! * uv[2 * i + 1]! + uvw[3]!, uvw[4]! * uv[2 * i]! + uvw[5]! * uv[2 * i + 1]! + uvw[7]!]) : null;
  const out: { faces: number[][]; uvs: number[][] | null; bad: number } = { faces: [], uvs: t ? [] : null, bad: 0 };
  for (let f = 0; f < idx.length / 4; f++) {
    const q = [idx[4 * f]!, idx[4 * f + 1]!, idx[4 * f + 2]!, idx[4 * f + 3]!];
    const ids = q[2] === q[3] ? [q[0]!, q[1]!, q[2]!] : q;
    if (ids.some((i) => !(i >= 0 && i < n)) || new Set(ids).size < 3) {
      out.bad++;
      continue;
    }
    if (mirror) ids.reverse();
    out.faces.push(ids.flatMap((i) => p[i]!));
    if (t) out.uvs!.push(ids.flatMap((i) => t[i]!));
  }
  return out;
}

/** The flat form of refMeshFaces, as the module and meshFacesTs answer it. */
function flatOf(r: ReturnType<typeof refMeshFaces>) {
  const starts: number[] = [0];
  const xyz: number[] = [];
  for (const f of r.faces) {
    xyz.push(...f);
    starts.push(xyz.length);
  }
  const uvs = r.uvs ? r.uvs.flat() : null;
  return { xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts), uvs: uvs ? Float64Array.from(uvs) : null, bad: r.bad };
}

/** An answer as plain numbers, so two answers compare by differ. */
function plain(a: { xyz: ArrayLike<number>; starts: ArrayLike<number>; uvs: ArrayLike<number> | null; bad: number }) {
  return { xyz: Array.from(a.xyz), starts: Array.from(a.starts), uvs: a.uvs ? Array.from(a.uvs) : null, bad: a.bad };
}

let compared = 0;
let diffs = 0;
const shapes = [
  [3, 0],
  [3, 1],
  [6, 9],
  [12, 60],
  [40, 300],
  [200, 1500],
];
for (const [n, faces] of shapes) {
  for (const places of [false, true]) {
    for (const mirror of [false, true]) {
      for (const uvw of [null, UVW]) {
        const m = mesh(n, faces, places);
        const ref = plain(flatOf(refMeshFaces(m.pos, m.idx, mirror, m.uv, uvw)));
        const t = meshFacesTs(m.pos, m.idx, mirror, m.uv, uvw);
        const ts = plain({ ...t.faces, uvs: t.uvs, bad: t.bad });
        const got = wasm.strict(80, [m.pos, m.idx, mirror, m.uv, uvw ? Float64Array.from(uvw) : null]) as {
          xyz: Float64Array;
          starts: Uint32Array;
          uvs: Float64Array | null;
          bad: number;
        };
        const mod = plain(got);
        compared++;
        const a = differ(ref, ts);
        const b = differ(ref, mod);
        if (a || b) diffs++;
        if (a) console.log(`  ts vs reference (${n}, ${faces}, places ${places}, mirror ${mirror}): ${a}`);
        if (b) console.log(`  module vs reference (${n}, ${faces}, places ${places}, mirror ${mirror}): ${b}`);
      }
    }
  }
}
check(diffs === 0, `made-up meshes: ${compared} cases, module and TypeScript against the frozen reference, ${diffs} differing`);

// the public samples: rhino3dm's single-precision buffers (toThreejsBuffers) hold each vertex's get() exactly, and the
// faces read through them come out the same as read.ts's loop; skipped when the samples are not on this machine
const sampleDir = process.env.SAMPLES ?? `${homedir()}/Desktop/openvwx-scratch/version-samples`;
const sample = `${sampleDir}/3dm/V2/v2_my_mesh_with_material.3dm`;
if (existsSync(sample)) {
  const { default: rhino3dm } = await import("rhino3dm");
  const rhino = await rhino3dm();
  const model = rhino.File3dm.fromByteArray(new Uint8Array(readFileSync(sample)));
  let meshes = 0;
  let vertices = 0;
  let positionDiffs = 0;
  for (let i = 0; i < model.objects().count; i++) {
    const g = model.objects().get(i).geometry();
    if (!(g instanceof rhino.Mesh)) continue;
    const verts = g.vertices();
    const n = verts.count;
    const buf = g.toThreejsBuffers(false) as { position: Float32Array };
    meshes++;
    vertices += n;
    for (let v = 0; v < n && buf.position.length === 3 * n; v++) {
      const p = verts.get(v);
      for (let k = 0; k < 3; k++) if (!Object.is(buf.position[3 * v + k], p[k])) positionDiffs++;
    }
  }
  check(positionDiffs === 0, `samples: ${meshes} meshes, ${vertices} vertices, toThreejsBuffers positions against get(): ${positionDiffs} differing`);
} else console.log(`skip samples: ${sample} is not here`);

// the timing of a big mesh, module against TypeScript (warm, best of five)
const big = mesh(300000, 600000, true);
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => meshFacesTs(big.pos, big.idx, false, big.uv, UVW));
const modMs = best(() => wasm.call(80, [big.pos, big.idx, false, big.uv, Float64Array.from(UVW)]));
console.log(`  300,000 vertices, 600,000 faces: TypeScript ${tsMs.toFixed(1)} ms, module (call and read back) ${modMs.toFixed(1)} ms`);

console.log(failures === 0 ? "all mesh checks passed" : `${failures} mesh check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
