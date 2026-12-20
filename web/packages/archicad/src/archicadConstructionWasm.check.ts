// Checks archicad.wasm's construction slice (the Rust in ../rust: mesh_cache.rs, probes 120 to 125; construction and
// geometry come next) against the TypeScript, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadConstructionWasm.check.ts </dev/null
// Made-up mesh cache payloads (seeded): vertex tables with NaN, infinities and -0, edge records (kinds 0, 2, 4, 12,
// with and without the -1 pairs), triangles that group and don't, outlines that loop and don't, payloads cut short
// and with bytes changed; and the public projects' mesh caches (ARCHICAD_SAMPLES, default ~/Desktop/openvwx-scratch/
// version-samples/pln and plan, recursively; never committed), read with objectsInFile.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { MESH_CACHE_CLASS, cacheHeightAt, readMeshCacheEdges, readMeshCacheOutline, readMeshCacheTriangles, readMeshCacheVertices, trianglesCoverOutline, type CacheVertex } from "./meshCache.ts";
import { objectsInFile } from "./objects.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `archicad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handedOver = 0;
let firstDiff = "";
function same(label: string, ts: () => unknown, rust: () => unknown): void {
  compared++;
  let r: unknown;
  try {
    r = rust();
  } catch (e) {
    r = { error: (e as Error).message };
  }
  if (r === NO_WASM) {
    handedOver++;
    return;
  }
  const d = differ(outcome(() => r), outcome(ts));
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- made-up payloads -------------------------------------------------------------------------------------------

let seed = 3131;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const le32 = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const hexBytes = (h: string): number[] => Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(2 * i, 2 * i + 2), 16));
const f64Bytes = (v: number): number[] => Array.from(new Uint8Array(new Float64Array([v]).buffer));

/** A cache payload: the class GUID, the 23-byte object header, 5 bytes of class data, the count at 44, the vertices,
 *  the edge words (each a list of i32s), and the 40-byte link block at the end. */
function cachePayload(cls: string, verts: readonly CacheVertex[], words: readonly number[], tail: number[] = new Array<number>(40).fill(0)): Uint8Array {
  const b: number[] = [...hexBytes(cls), 2, 0, 0, ...le32(7), ...le32(0), ...le32(1234), ...le32(0), ...le32(0), 0, 0, 0, 0, 0];
  b.push(...le32(verts.length));
  for (const v of verts) b.push(...f64Bytes(v.x), ...f64Bytes(v.y), ...f64Bytes(v.z));
  for (const w of words) b.push(...le32(w >>> 0));
  b.push(...tail);
  return Uint8Array.from(b);
}

/** A cache of a square of two triangles: four outline edges (kind 12, one side), a diagonal (kind 2, both sides),
 *  as Archicad 27 lays them out. */
function squareCache(z: number[]): Uint8Array {
  const verts: CacheVertex[] = [
    { x: 0, y: 0, z: z[0] },
    { x: 4, y: 0, z: z[1] },
    { x: 4, y: 4, z: z[2] },
    { x: 0, y: 4, z: z[3] },
  ];
  const words = [12, 0, -1, 0, 1, -1, -1, 12, 1, -1, 1, 2, -1, -1, 12, 0, -1, 2, 3, -1, -1, 12, 0, -1, 3, 0, -1, -1, 2, 0, 1, 0, 2, -1, -1];
  return cachePayload(MESH_CACHE_CLASS, verts, words);
}

/** Vertices with the awkward values the TypeScript reads as given. */
function madeUpVertices(n: number): CacheVertex[] {
  const val = (): number => pick([0, -0, 1, -1, 2.5, 4, 1e-12, 1e300, -1e300, NaN, Infinity, -Infinity, rand() * 10 - 5]);
  return Array.from({ length: n }, () => ({ x: val(), y: val(), z: val() }));
}

/** Edge words: records of 7 (or 8 for kind 4 with its two ids) i32s, and some junk words between them. */
function madeUpWords(n: number): number[] {
  const out: number[] = [];
  const records = int(12);
  for (let k = 0; k < records; k++) {
    const kind = pick([12, 0, 2, 4, 12, 2, 7]);
    const a = pick([-1, 0, 1, 2, 3, -2, 5]);
    const b = pick([-1, 0, 1, 2, 3, -1, 6]);
    const from = pick([0, 1, 2, 3, n - 1, n, -1, int(n + 2)]);
    const to = pick([0, 1, 2, 3, n - 1, n, -1, int(n + 2)]);
    out.push(kind, a, b, from, to);
    if (kind === 4) out.push(pick([0, 1, 5]), pick([1, 2, 6]));
    else out.push(-1, pick([-1, 0]));
    if (rand() < 0.2) out.push(1);
    if (rand() < 0.15) out.push(int(100), -7);
  }
  return out;
}

const payloads: Uint8Array[] = [squareCache([0, 1, 2, 3]), squareCache([0, 0, 0, 0]), squareCache([NaN, 1, 2, 3])];
for (let t = 0; t < 900; t++) {
  const n = int(9);
  const verts = madeUpVertices(n);
  const words = madeUpWords(n);
  const tail = Array.from({ length: 40 }, () => (rand() < 0.5 ? 0 : int(256)));
  const cls = rand() < 0.9 ? MESH_CACHE_CLASS : "00112233445566778899aabbccddeeff";
  payloads.push(cachePayload(cls, verts, words, tail));
}
// cut short and changed
const base = payloads.slice(0, 40);
for (const p of base) {
  for (let c = 0; c < 6; c++) payloads.push(p.slice(0, int(p.length + 1)));
  const q = p.slice();
  for (let c = 0; c < 4 && q.length; c++) q[int(q.length)] = int(256);
  payloads.push(q);
}

for (const d of payloads) {
  const verts = readMeshCacheVertices(d);
  same("readMeshCacheVertices", () => verts, () => wasm.strict(120, [d]));
  const vs = verts ?? [];
  for (const n of [vs.length, int(vs.length + 2), 0]) {
    same("readMeshCacheEdges", () => readMeshCacheEdges(d, n), () => wasm.strict(121, [d, n]));
  }
  same("readMeshCacheTriangles", () => readMeshCacheTriangles(d), () => wasm.strict(122, [d]));
  same("readMeshCacheOutline", () => readMeshCacheOutline(d), () => wasm.strict(123, [d]));
  // trianglesCoverOutline on a made-up triangle list and contours
  const tris = Array.from({ length: int(4) }, () => (rand() < 0.85 ? [int(vs.length + 1), int(vs.length + 1), int(vs.length + 1)] : [0.5, 1]));
  const contours = Array.from({ length: 1 + int(2) }, () => Array.from({ length: int(5) }, () => ({ x: pick([0, 4, 2, NaN, -1, 1e-3]), y: pick([0, 4, 1, 2, -0, 3]) })));
  same("trianglesCoverOutline", () => trianglesCoverOutline(tris, vs, contours), () => wasm.strict(124, [d, tris, contours]));
  for (let k = 0; k < 2; k++) {
    const x = vs.length && rand() < 0.7 ? pick(vs).x : pick([0, 4, NaN, 1e-10]);
    const y = vs.length && rand() < 0.7 ? pick(vs).y : pick([0, 4, -0, 2]);
    same("cacheHeightAt", () => cacheHeightAt(vs, x, y), () => wasm.strict(125, [d, x, y]));
  }
}

// ---- the public projects' mesh caches -------------------------------------------------------------------------

const SAMPLE_ROOTS = (process.env.ARCHICAD_SAMPLES ?? `${homedir()}/Desktop/openvwx-scratch/version-samples`).split(",");
const SAMPLE_FOLDERS = ["pln", "plan"];
const EXT = /\.(pln|pla|tpl|plan)$/i;

function sampleFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sampleFiles(p, out);
    else if (EXT.test(name)) out.push(p);
  }
  return out;
}

const files = SAMPLE_ROOTS.flatMap((r) => SAMPLE_FOLDERS.flatMap((f) => sampleFiles(join(r, f)))).sort();
const wanted = new Set([MESH_CACHE_CLASS]);
let caches = 0;
for (const f of files) {
  const size = statSync(f).size;
  let objects: Map<string, { guid: string; data: Uint8Array }[]>;
  try {
    objects = objectsInFile(readFileSync(f), wanted);
  } catch {
    continue; // not an Archicad 17 file (an older one, or a zip)
  }
  for (const o of objects.get(MESH_CACHE_CLASS) ?? []) {
    caches++;
    const d = o.data;
    const vs = readMeshCacheVertices(d) ?? [];
    same("sample vertices", () => readMeshCacheVertices(d), () => wasm.strict(120, [d]));
    same("sample edges", () => readMeshCacheEdges(d, vs.length), () => wasm.strict(121, [d, vs.length]));
    same("sample triangles", () => readMeshCacheTriangles(d), () => wasm.strict(122, [d]));
    same("sample outline", () => readMeshCacheOutline(d), () => wasm.strict(123, [d]));
    if (size < 20 * 1024 * 1024) {
      for (let c = 0; c < 3; c++) {
        const cut = d.slice(0, int(d.length + 1));
        same("sample cut", () => readMeshCacheTriangles(cut), () => wasm.strict(122, [cut]));
        same("sample cut outline", () => readMeshCacheOutline(cut), () => wasm.strict(123, [cut]));
      }
    }
  }
}
console.log(`     ${files.length} project files, ${caches} mesh caches read`);

// ---- report ---------------------------------------------------------------------------------------------------------

console.log(`     ${compared.toLocaleString("en")} comparisons, ${handedOver} handed to the TypeScript`);
check(firstDiff === "", firstDiff ? `first difference: ${firstDiff}` : "every mesh cache probe agrees with the TypeScript, to the bit");
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("archicadConstructionWasm.check: all passed");
