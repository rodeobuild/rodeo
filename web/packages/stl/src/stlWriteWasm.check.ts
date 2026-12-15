// Checks the STL writers in Rust (stl.wasm, ../rust/src/write.rs) against write.ts: the same bytes, or the same
// text parts, to the bit. Run from web/:
//   npx tsx packages/stl/src/stlWriteWasm.check.ts </dev/null
// On seeded made-up meshes (every special number: zero and -0, NaN, infinities, tiny and huge values, halves and
// rounding edges; degenerate and repeated corners; odd lengths; empty lists; names with every kind of character),
// on the STL samples read with the reader, and on a million-triangle mesh, timed. The TypeScript is run with the
// module set aside (wasm.use(null)); the module's own operations are compared with wasm.strict, so a fallback can't pass.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, facesOf } from "@rodeo.build/format";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { parseStl as parseStlTs } from "./read.ts";
import { exportStlAscii, exportStlAsciiParts, exportStlBinary } from "./index.ts";
import { stlTriangleCount, stlTriangleCountTs } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../stl.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stl.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** the solid's name as write.ts makes it (the same two replacements; NFKD is the engine's) */
const solidOf = (name: string): string => name.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x21-\x7e]+/g, "_") || "Rodeo";

const meshOf = (triangles: Float32Array): Mesh3D => ({ triangles }) as unknown as Mesh3D;

/** write.ts, with the module set aside */
async function tsOutputs(meshes: Mesh3D[], name: string): Promise<{ bin: Uint8Array; parts: string[]; text: string }> {
  await wasm.use(null);
  try {
    return { bin: exportStlBinary(meshes), parts: exportStlAsciiParts(meshes, name), text: exportStlAscii(meshes, name) };
  } finally {
    await wasm.use(bytes);
  }
}

/** the module's own operations on the same meshes, and the exported functions with the module in use */
function rustOutputs(meshes: Mesh3D[], name: string): { bin: unknown; parts: unknown; routed: string[] } {
  const lists = meshes.map((m) => m.triangles);
  const routed = exportStlAsciiParts(meshes, name);
  return { bin: wasm.strict(1, [lists]), parts: wasm.strict(2, [lists, solidOf(name)]), routed };
}

let compared = 0;
let firstDiff = "";
async function compare(meshes: Mesh3D[], name: string, label: string): Promise<void> {
  const ts = await tsOutputs(meshes, name);
  const rs = rustOutputs(meshes, name);
  compared++;
  const d = [differ(rs.bin, ts.bin), differ(rs.parts, ts.parts), differ(rs.routed, ts.parts)].find((x) => x) ?? "";
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
  if (d) failures++;
  if (d) console.log(`     ${d}`);
}

// a seeded generator
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPECIAL = [0, -0, 1e-12, -5e-10, 5e-10, 4.99999e-10, 0.00005, 0.00015, -0.00005, 0.5, 1.5, -2.5, 1e-7, 1e21, -1e21,
  123456.78915, 3.4e38, -3.4e38, 1e-45, NaN, Infinity, -Infinity, 1 / 3, 2 / 3, 999.99995, 12.345678];

function randomValue(r: () => number): number {
  const u = r();
  if (u < 0.15) return SPECIAL[Math.floor(r() * SPECIAL.length)];
  if (u < 0.4) return Math.round(r() * 20 - 10);
  if (u < 0.7) return (r() - 0.5) * 100;
  return (r() - 0.5) * Math.pow(10, Math.floor(r() * 40) - 20);
}

/** a mesh of `tris` triangles, sometimes degenerate, with repeated corners and an odd length */
function randomMesh(r: () => number, tris: number): Float32Array {
  const t = new Float32Array(9 * tris);
  for (let i = 0; i < t.length; i++) t[i] = randomValue(r);
  for (let k = 0; k < tris; k++) {
    if (r() < 0.1) {
      // collinear or repeated corners
      const a = 9 * k;
      for (let j = 3; j < 9; j++) t[a + j] = t[a + (j % 3)];
    }
  }
  return r() < 0.1 ? t.subarray(0, Math.max(0, t.length - 1 - Math.floor(r() * 8))) : t;
}

const NAMES = ["", "Rodeo", "Wall 1", "Café ü", "a\"b<c>&d", "x".repeat(300), "\ud800", "日本", " ", "tab\there", "Ångström", "a/b\\c", "́e"];

const r = rng(7);
const ROUNDS = Number(process.env.STL_WRITE_ROUNDS ?? 300);
for (let round = 0; round < ROUNDS; round++) {
  const count = Math.floor(r() * 4);
  const meshes: Mesh3D[] = [];
  for (let m = 0; m < count; m++) meshes.push(meshOf(randomMesh(r, Math.floor(r() * (r() < 0.2 ? 400 : 12)))));
  if (round === 0) meshes.length = 0; // an empty list
  const name = NAMES[round % NAMES.length];
  await compare(meshes, name, `made-up round ${round}`);
}
check(!firstDiff, `made-up meshes agree, ${ROUNDS} lists (first difference: ${firstDiff || "none"})`);

// every name, on a fixed mesh
const cube: Mesh3D[] = [meshOf(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 0]))];
for (const name of NAMES) await compare(cube, name, `name ${JSON.stringify(name).slice(0, 40)}`);
check(!firstDiff, "every name agrees");

// the samples, read with the reader
const SAMPLES = process.env.STL_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/stl");
function walk(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.stl$/i.test(f)) out.push(p);
  }
  return out;
}
const sampleFiles = walk(SAMPLES, []);
let sampleMeshes = 0;
for (const file of sampleFiles) {
  const model = parseStlTs(new Uint8Array(readFileSync(file)), "sample");
  const meshes = model.parts.map((p) => {
    const t: number[] = [];
    for (const f of facesOf(p)) for (let j = 1; j + 1 < f.length / 3; j++) t.push(...f.slice(0, 3), ...f.slice(3 * j, 3 * j + 3), ...f.slice(3 * j + 3, 3 * j + 6));
    return meshOf(new Float32Array(t));
  });
  sampleMeshes += meshes.length;
  await compare(meshes, "Sample", `sample ${file.slice(-60)}`);
}
check(sampleFiles.length === 0 || !firstDiff, `${sampleFiles.length} sample files agree (${sampleMeshes} meshes; folder ${SAMPLES})`);

// the big mesh, warm, timed: the TypeScript (module set aside) against the module
const BIG = Number(process.env.STL_WRITE_BIG ?? 1_000_000);
const big = [meshOf(randomMesh(rng(99), BIG))];
const timeIt = async (f: () => unknown | Promise<unknown>): Promise<number> => {
  await f();
  const t0 = performance.now();
  await f();
  return performance.now() - t0;
};
await wasm.use(null);
const tsBin = await timeIt(() => exportStlBinary(big));
const tsAscii = await timeIt(() => exportStlAscii(big, "Big"));
await wasm.use(bytes);
const rBin = await timeIt(() => exportStlBinary(big));
const rAscii = await timeIt(() => exportStlAscii(big, "Big"));
console.log(`     big ${BIG.toLocaleString("en")} triangles: binary ${tsBin.toFixed(0)} ms TypeScript, ${rBin.toFixed(0)} ms module; ASCII ${tsAscii.toFixed(0)} ms TypeScript, ${rAscii.toFixed(0)} ms module`);
const bigTs = await tsOutputs(big, "Big");
const bigRs = rustOutputs(big, "Big");
const bigDiff = [differ(bigRs.bin, bigTs.bin), differ(bigRs.parts, bigTs.parts)].find((x) => x) ?? "";
check(!bigDiff, `the big mesh agrees${bigDiff ? `: ${bigDiff}` : ""}`);

// stlTriangleCount (operation 3): the facets counted in the module are write.ts's, for made-up lists (the specials above
// in corners and normals), normals just either side of 1e-9 (the margin where the module asks Math.hypot), and a
// NaN or infinite corner, where Math.hypot gives Infinity even with a NaN beside it
{
  let countDiff = "";
  const lists: Float32Array[][] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const m = Math.floor(r() * 4);
    lists.push(Array.from({ length: m }, () => randomMesh(r, Math.floor(r() * (r() < 0.2 ? 400 : 12)))));
  }
  for (const k of [1, 1 - 1e-7, 1 + 1e-7, 1 - 5e-6, 1 + 5e-6, 1 - 1e-12, 1 + 1e-12, 0.5, 2]) {
    // u = (a, 0, 0), v = (0, b, 0): the normal is (0, 0, a·b), of length 1e-9 · k
    const a = Math.sqrt(1e-9 * k);
    const t = new Float32Array([0, 0, 0, a, 0, 0, 0, a, 0, 0, 0, 0, a, 0, 0, 0, 0, 0]);
    lists.push([t, t.slice(0, 9)], [new Float32Array([0, 0, 0, Infinity, 0, 0, 0, NaN, 0])], [new Float32Array([NaN, 0, 0, 1, 0, 0, 0, 1, 0])]);
  }
  for (const l of lists) {
    const ts = stlTriangleCountTs(l.map(meshOf));
    const rs = wasm.strict(3, [l]);
    if (ts !== rs && !countDiff) countDiff = `TypeScript ${ts}, module ${String(rs)} for ${l.length} mesh(es)`;
  }
  // the routed function (the module from STL_COUNT_MIN_NUMBERS corner numbers) on the big mesh and on a list of its meshes
  const routedBig = stlTriangleCount(big);
  if (routedBig !== stlTriangleCountTs(big) && !countDiff) countDiff = `the routed count ${routedBig} against the TypeScript's on the big mesh`;
  check(!countDiff, `stlTriangleCount agrees on ${lists.length} lists of made-up facets, edges of the 1e-9 test and NaN or infinite corners${countDiff ? `: ${countDiff}` : ""}`);
  if (countDiff) failures++;
}

check(wasm.inUse(), "the module is still in use");
console.log(failures === 0 ? `all ${compared} comparisons agree` : `${failures} failure(s)`);
if (failures) process.exit(1);
