// Checks the 3DS writer's chunks in Rust (3ds.wasm, ../rust/src/write.rs) against write.ts's export3ds: the same file
// bytes, to the bit. Run from web/:
//   npx tsx packages/3ds/src/threedsWriteWasm.check.ts </dev/null
// On seeded made-up drawings (meshes on several layers with repeated and shared corners, degenerate and partial
// triangles, NaN and infinite and tiny coordinates, colours of every form, opacities 1, 0.5, 0 and above 1, one drawing
// with over 65,535 vertices so it is split), on the 3DS samples read with the reader, and on a grid of a million
// triangles, timed. The module's operation runs through wasm.strict, so a fallback can't pass.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, facesOf } from "@rodeo.build/format";
import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { parse3ds } from "./index.ts";
import { export3ds, export3dsWasm } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../3ds.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `3ds.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** export3ds with the module's operation run strictly, so a fallback throws instead of passing */
function withStrict<T>(f: () => T): T {
  const slot = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const was = slot.call;
  slot.call = (op, input) => wasm.strict(op, input as never);
  try {
    return f();
  } finally {
    slot.call = was;
  }
}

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

const COLOURS = ["#ff8000", "#FF8000", "#00ff00", "#ABCDEF", "#12345", "red", "#000000", "#ffffff", "#808080"];
const SPECIAL = [0, -0, 1e-12, 0.0005, 0.0015, -0.0005, 1e-7, 1e21, 123456.789, NaN, Infinity, -Infinity, 1 / 3, 999.9995, 0.4];

function randomValue(r: () => number): number {
  const u = r();
  if (u < 0.2) return SPECIAL[Math.floor(r() * SPECIAL.length)];
  if (u < 0.6) return (r() - 0.5) * 4000;
  return Math.round(r() * 2000 - 1000);
}

function randomMeshes(r: () => number, count: number): Mesh3D[] {
  const meshes: Mesh3D[] = [];
  for (let m = 0; m < count; m++) {
    const tris = Math.floor(r() * (r() < 0.2 ? 150 : 6));
    let t = new Float32Array(9 * tris);
    for (let i = 0; i < t.length; i++) t[i] = randomValue(r);
    for (let k = 0; k < tris; k++) if (r() < 0.25) for (let j = 3; j < 9; j++) t[9 * k + j] = t[9 * k + (j % 3)];
    if (r() < 0.1) t = t.subarray(0, Math.max(0, t.length - 1 - Math.floor(r() * 7)));
    meshes.push({
      objectId: `o${Math.floor(r() * 4)}`,
      layerId: ["L1", "L2", "L3"][Math.floor(r() * 3)],
      classIndex: 1,
      triangles: t,
      edges: new Float32Array(),
      color: COLOURS[Math.floor(r() * COLOURS.length)],
      opacity: [1, 0.5, 0, 0.25, 1.5][Math.floor(r() * 5)],
      texture: -1,
    } as unknown as Mesh3D);
  }
  return meshes;
}

const doc = (meshes: Mesh3D[]): VwxDocument => ({ model3d: () => meshes }) as unknown as VwxDocument;
const LAYERS = new Set(["L1", "L2", "L3"]);

let compared = 0;
let firstDiff = "";
async function compare(meshes: Mesh3D[], label: string): Promise<void> {
  await wasm.use(null);
  const ts = export3ds(doc(meshes), LAYERS);
  await wasm.use(bytes);
  const rs = withStrict(() => export3dsWasm(doc(meshes), LAYERS));
  compared++;
  const d = differ(rs, ts);
  if (d) {
    failures++;
    if (!firstDiff) firstDiff = `${d} in ${label}`;
    console.log(`     ${d}`);
  }
}

const r = rng(31);
const ROUNDS = Number(process.env.THREEDS_WRITE_ROUNDS ?? 300);
for (let round = 0; round < ROUNDS; round++) await compare(randomMeshes(r, Math.floor(r() * 7)), `made-up round ${round}`);
check(!firstDiff, `${ROUNDS} made-up drawings agree (first difference: ${firstDiff || "none"})`);

await compare([], "no meshes");
await compare(randomMeshes(rng(4), 1).map((m) => ({ ...m, layerId: "Other" }) as unknown as Mesh3D), "a mesh on no kept layer");
check(!firstDiff, "the empty drawings agree");

// the samples, read with the reader and written back as the drawing's meshes
const SAMPLES = process.env.THREEDS_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/3ds");
function walk(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.3ds$/i.test(f)) out.push(p);
  }
  return out;
}
const sampleFiles = walk(SAMPLES, []);
for (const file of sampleFiles) {
  const model = parse3ds(new Uint8Array(readFileSync(file)));
  const meshes: Mesh3D[] = [];
  for (const p of model.parts ?? []) {
    const t: number[] = [];
    for (const f of facesOf(p)) for (let j = 1; j + 1 < f.length / 3; j++) t.push(...f.slice(0, 3), ...f.slice(3 * j, 3 * j + 3), ...f.slice(3 * j + 3, 3 * j + 6));
    const c = p.color ? `#${[p.color.r, p.color.g, p.color.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}` : "#808080";
    meshes.push({ objectId: p.name, layerId: "L1", classIndex: 1, triangles: new Float32Array(t), edges: new Float32Array(), color: c, opacity: p.opacity ?? 1, texture: -1 } as unknown as Mesh3D);
  }
  await compare(meshes, `sample ${file.slice(-60)}`);
}
check(!firstDiff, `${sampleFiles.length} sample files agree (${SAMPLES})`);

// a grid of a million triangles (vertices shared, so one part per 65,535 vertices), timed
const N = Number(process.env.THREEDS_WRITE_GRID ?? 707);
const grid = new Float32Array(N * N * 18);
let g = 0;
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const corner = (cx: number, cy: number): number[] => [cx * 0.5, cy * 0.5, Math.sin(cx * 0.01) * 3];
    const [a, b, c, d] = [corner(x, y), corner(x + 1, y), corner(x + 1, y + 1), corner(x, y + 1)];
    for (const v of [a, b, c, a, c, d]) for (const k of v) grid[g++] = k;
  }
const bigMeshes = [{ objectId: "b", layerId: "L1", classIndex: 1, triangles: grid, edges: new Float32Array(), color: "#4080c0", opacity: 1, texture: -1 }] as unknown as Mesh3D[];
const timeIt = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};
await wasm.use(null);
const tsMs = timeIt(() => export3ds(doc(bigMeshes), LAYERS));
const ts = export3ds(doc(bigMeshes), LAYERS);
await wasm.use(bytes);
const rsMs = timeIt(() => export3dsWasm(doc(bigMeshes), LAYERS));
const rs = withStrict(() => export3dsWasm(doc(bigMeshes), LAYERS));
console.log(`     big ${(grid.length / 9).toLocaleString("en")} triangles: ${tsMs.toFixed(0)} ms TypeScript, ${rsMs.toFixed(0)} ms module`);
const bigDiff = differ(rs, ts);
check(!bigDiff, `the grid agrees${bigDiff ? `: ${bigDiff}` : ""}`);

check(wasm.inUse(), "the module is still in use");
console.log(failures === 0 ? `all ${compared} comparisons agree` : `${failures} failure(s)`);
if (failures) process.exit(1);
