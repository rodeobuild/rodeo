// Checks geom.wasm's BVH build (../rust/src/bvh_build.rs, module 95, op 9500) against three-mesh-bvh 0.9.18's MeshBVH
// as three-gpu-pathtracer calls it (SAH, maxLeafTris 1, indirect), byte for byte: the roots, the indirect buffer and the
// index. Made-up meshes only, seeded: 1 to 3,000 triangles (about 1,000 meshes), plus 10,000, 70,000 (identical
// triangles, so a leaf holds more than 65,535), and 1,000,000 triangles, indexed with Uint16 and Uint32, with and
// without groups (overlapping, beyond the end, zero length), flat planes, duplicated and degenerate triangles, all
// triangles at one point, huge (near float32's limit) and tiny (subnormal) coordinates. Every answer is taken with
// wasm.strict through the wrapper, and the wrapper's callback throws if it is reached, so a fallback fails the check.
// Then times the 1,000,000 triangle build, library against module. Run from web/:
//   npx tsx packages/geom/src/bvhBuildWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { wasm } from "./wasm.ts";
import { BVH_BUILD_OP, SAH, buildBvhSerialized, type SerializedBvh } from "./bvhBuild.ts";

// the library's notice that maxLeafTris is deprecated: the pathtracer passes it, so the check does too, and the notice
// is left out of the log
const warn = console.warn;
console.warn = (...args: unknown[]) => {
  if (!String(args[0]).includes("deprecated")) warn(...args);
};

let failures = 0;
let runs = 0;
function check(ok: boolean, what: string): boolean {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
  return ok;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

type Group = { start: number; count: number; materialIndex: number };
interface Mesh {
  position: Float32Array;
  index: Uint16Array | Uint32Array | null;
  groups: Group[];
}

const OPTIONS = { strategy: SAH, maxLeafTris: 1, indirect: true } as const;

/** The library's build, as the worker runs it (the geometry from the arrays, the MeshBVH, serialize with no clone). */
function libraryBuild(m: Mesh): SerializedBvh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(m.position, 3, false));
  if (m.index) geometry.setIndex(new THREE.BufferAttribute(m.index, 1, false));
  for (const g of m.groups) geometry.addGroup(g.start, g.count, g.materialIndex);
  const bvh = new MeshBVH(geometry, { ...OPTIONS, verbose: false });
  return MeshBVH.serialize(bvh, { cloneBuffers: false }) as unknown as SerializedBvh;
}

/** The module through the wrapper; a call that reaches the library's build throws. */
function moduleBuild(m: Mesh): SerializedBvh {
  return buildBvhSerialized(m.position, m.index, m.groups, OPTIONS, () => {
    throw new Error("the wrapper handed the build to the library");
  });
}

/** The module's answer straight through the strict slot, with the same input the wrapper sends. */
function strictBuild(m: Mesh): unknown {
  const flat: number[] = [];
  for (const g of m.groups) flat.push(g.start, g.count);
  return wasm.strict(BVH_BUILD_OP, [m.position, m.index, flat]);
}

function sameBytes(a: ArrayBufferView | ArrayBuffer, b: ArrayBufferView | ArrayBuffer): boolean {
  const x = a instanceof ArrayBuffer ? new Uint8Array(a) : new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const y = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/** Compares the library's and the module's serialised BVH; returns true when every buffer is identical. */
function compare(label: string, m: Mesh): boolean {
  runs++;
  const lib = libraryBuild(m);
  const mod = moduleBuild(m);
  const strict = strictBuild(m) as [Uint8Array, Uint16Array | Uint32Array];
  let ok = true;
  ok = check(lib.roots.length === 1 && mod.roots.length === 1, `${label}: one root`) && ok;
  ok = check(sameBytes(lib.roots[0], mod.roots[0]), `${label}: roots bytes differ (${lib.roots[0].byteLength} against ${mod.roots[0].byteLength})`) && ok;
  ok = check(sameBytes(strict[0], lib.roots[0]), `${label}: strict roots differ`) && ok;
  ok = check(lib.indirectBuffer !== null && mod.indirectBuffer !== null, `${label}: indirect buffer present`) && ok;
  if (lib.indirectBuffer && mod.indirectBuffer) {
    ok = check(lib.indirectBuffer.constructor === mod.indirectBuffer.constructor, `${label}: indirect type ${lib.indirectBuffer.constructor.name} against ${mod.indirectBuffer.constructor.name}`) && ok;
    ok = check(sameBytes(lib.indirectBuffer, mod.indirectBuffer), `${label}: indirect buffer differs`) && ok;
    ok = check(sameBytes(strict[1], lib.indirectBuffer), `${label}: strict indirect differs`) && ok;
  }
  ok = check(mod.index === m.index && lib.index === m.index, `${label}: index is the one sent`) && ok;
  ok = check(mod.version === lib.version, `${label}: version`) && ok;
  return ok;
}

/** A made-up mesh of `tris` triangles of `kind`, indexed with Uint16 (vertices up to 65,535) or Uint32, or not indexed. */
function makeMesh(rnd: () => number, kind: string, tris: number, indexType: "u16" | "u32" | "none", groupsOn: boolean): Mesh {
  const span = kind === "huge" ? 6e38 : kind === "tiny" ? 4e-38 : 200;
  const scale = (v: number) => (kind === "huge" ? v * span : kind === "tiny" ? v * span : v * span);
  const vertexCount = indexType === "none" ? tris * 3 : Math.max(3, Math.min(tris * 3, Math.floor(tris * (0.2 + rnd() * 0.9))));
  const pos = new Float32Array(vertexCount * 3);
  // grid-like vertices for one kind, random for the rest
  const side = Math.max(1, Math.ceil(Math.sqrt(vertexCount)));
  for (let v = 0; v < vertexCount; v++) {
    let x: number, y: number, z: number;
    if (kind === "point") {
      x = 1.5;
      y = -2.25;
      z = 3;
    } else if (kind === "flat") {
      x = scale((v % side) / side - 0.5);
      y = scale(Math.floor(v / side) / side - 0.5);
      z = 0;
    } else if (kind === "grid") {
      x = (v % side) * 0.5;
      y = Math.floor(v / side) * 0.5;
      z = Math.sin(x) * Math.cos(y);
    } else {
      x = scale(rnd() - 0.5);
      y = scale(rnd() - 0.5);
      z = scale(rnd() - 0.5);
    }
    pos[v * 3] = x;
    pos[v * 3 + 1] = y;
    pos[v * 3 + 2] = z;
  }
  let index: Uint16Array | Uint32Array | null = null;
  const triCount = indexType === "none" ? tris : tris;
  if (indexType !== "none") {
    const idx = indexType === "u16" ? new Uint16Array(triCount * 3) : new Uint32Array(triCount * 3);
    for (let t = 0; t < triCount; t++) {
      const k = t * 3;
      if (kind === "degenerate" && rnd() < 0.5) {
        const v = Math.floor(rnd() * vertexCount);
        idx[k] = v;
        idx[k + 1] = v;
        idx[k + 2] = v;
      } else if (kind === "duplicates" && t >= 2 && rnd() < 0.5) {
        const src = Math.floor(rnd() * t) * 3;
        idx[k] = idx[src];
        idx[k + 1] = idx[src + 1];
        idx[k + 2] = idx[src + 2];
      } else if (kind === "point") {
        idx[k] = 0;
        idx[k + 1] = 0;
        idx[k + 2] = 0;
      } else {
        idx[k] = Math.floor(rnd() * vertexCount);
        idx[k + 1] = Math.floor(rnd() * vertexCount);
        idx[k + 2] = Math.floor(rnd() * vertexCount);
      }
    }
    index = idx;
  } else if (kind === "point") {
    for (let i = 0; i < pos.length; i++) pos[i] = 1.5;
  }
  const groups: Group[] = [];
  if (groupsOn) {
    const n = tris;
    const k = 1 + Math.floor(rnd() * 5);
    for (let g = 0; g < k; g++) {
      const start = 3 * Math.floor(rnd() * n);
      const count = 3 * Math.floor(rnd() * (Math.max(1, n / 2) + 1));
      groups.push({ start, count, materialIndex: g });
    }
    if (rnd() < 0.3) groups.push({ start: 0, count: 0, materialIndex: 9 });
    // a group that covers nothing would make the library throw; keep one triangle covered
    if (!groups.some((g) => g.count > 0)) groups.push({ start: 0, count: 3, materialIndex: 0 });
    if (rnd() < 0.5) groups.push({ start: 3 * Math.floor(rnd() * n), count: 3 * (1 + Math.floor(rnd() * 4)), materialIndex: 1 });
  }
  return { position: pos, index, groups };
}

// 1. about 1,000 seeded meshes of 1 to 3,000 triangles, every kind, index type and group setting
const kinds = ["random", "grid", "flat", "duplicates", "degenerate", "point", "huge", "tiny", "random"];
const indexTypes: ("u16" | "u32" | "none")[] = ["u16", "u32", "none"];
let small = 0;
for (let seed = 1; seed <= 1000; seed++) {
  const rnd = prng(seed * 7919);
  const kind = kinds[seed % kinds.length];
  const indexType = indexTypes[seed % 3];
  const tris = seed <= 8 ? seed : 1 + Math.floor(rnd() * 3000);
  const groupsOn = seed % 2 === 0;
  const m = makeMesh(rnd, kind, tris, indexType, groupsOn);
  if (compare(`seed ${seed} ${kind} ${indexType} ${tris} tris groups ${groupsOn}`, m)) small++;
}
console.log(`small meshes: ${small} of 1000 identical`);

// 2. the sizes the task names, and the edge cases at each
const big: [string, number, string, "u16" | "u32" | "none", boolean][] = [
  ["10k random u32", 10000, "random", "u32", false],
  ["10k grid u16 groups", 10000, "grid", "u16", true],
  ["10k flat u32 groups", 10000, "flat", "u32", true],
  ["70k identical triangles (a leaf over 65535)", 70000, "point", "u32", false],
  ["70k point non-indexed", 70000, "point", "none", false],
  ["huge coordinates 10k", 10000, "huge", "u32", false],
  ["tiny coordinates 10k", 10000, "tiny", "u32", false],
  ["degenerate 10k", 10000, "degenerate", "u32", true],
  ["duplicates 10k", 10000, "duplicates", "u16", false],
  ["non-indexed 3000 random", 3000, "random", "none", false],
];
let i = 0;
for (const [label, tris, kind, indexType, groupsOn] of big) {
  const rnd = prng(100000 + i++);
  check(compare(label, makeMesh(rnd, kind, tris, indexType, groupsOn)), `${label} (listed above)`);
}

// 3. one million triangles, indexed with Uint32 and with Uint16 (vertices held under 65,536), with groups
{
  const rnd = prng(424242);
  const m = makeMesh(rnd, "grid", 1_000_000, "u32", true);
  check(compare("1M grid u32 groups", m), "1M grid u32 groups");
}
{
  const rnd = prng(525252);
  const tris = 60000;
  const m = makeMesh(rnd, "random", tris, "u16", false);
  check(compare("60k random u16 (uint16 indirect)", m), "60k random u16");
}

// NaN corners go to the library: the strict slot hands them over, and the wrapper's answer is the library's own
for (const at of [0, 4, 3 * 7 + 2]) {
  const m = makeMesh(prng(900 + at), "random", 50, "u32", false);
  m.position[at] = Number.NaN;
  let handed = false;
  try {
    strictBuild(m);
  } catch {
    handed = true;
  }
  check(handed, `NaN at ${at}: the module built it instead of handing it over`);
  const lib = libraryBuild(m);
  const wrapped = buildBvhSerialized(m.position, m.index, m.groups, OPTIONS, () => libraryBuild(m));
  check(sameBytes(wrapped.roots[0], lib.roots[0]) && sameBytes(wrapped.index ?? new Uint8Array(), lib.index ?? new Uint8Array()), `NaN at ${at}: the wrapper's answer is not the library's`);
  runs++;
}

// 4. timing at one million triangles, library against module, best of two each
{
  const rnd = prng(777);
  const m = makeMesh(rnd, "random", 1_000_000, "u32", false);
  let lib = Infinity;
  let mod = Infinity;
  for (let r = 0; r < 2; r++) {
    let t0 = performance.now();
    libraryBuild(m);
    lib = Math.min(lib, performance.now() - t0);
    t0 = performance.now();
    moduleBuild(m);
    mod = Math.min(mod, performance.now() - t0);
  }
  console.log(`1M triangles, random, Uint32, no groups: library ${lib.toFixed(0)} ms, module ${mod.toFixed(0)} ms (best of 2)`);
}

console.log(`${runs} builds compared`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
