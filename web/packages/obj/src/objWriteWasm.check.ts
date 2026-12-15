// Checks the OBJ writer's pure step in Rust (obj.wasm, ../rust/src/write.rs) against write.ts's objFiles: the same
// .obj parts, .mtl and files, to the bit. Run from web/:
//   npx tsx packages/obj/src/objWriteWasm.check.ts </dev/null
// On seeded made-up meshes (layers and objects in every order, colours of every form, opacities 1, 0.5 and 0, textured
// and plain meshes with texture coordinates, textures as PNG, JPEG or neither, partial triangles, squashed and repeated
// corners, NaN and infinite and tiny coordinates, names with every kind of character), with and without a base name,
// and on a million-triangle grid, timed. The module's operation runs through wasm.strict, so a fallback can't pass.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, facesOf } from "@rodeo.build/format";
import { parseObj } from "./index.ts";
import { objFiles, type ObjMesh, type ObjNames } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../obj.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `obj.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** objFiles with the module's operation run strictly, so a fallback throws instead of passing */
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

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0, 0]);
const COLOURS = ["#ff8000", "#FF8000", "#00ff00", "#ABCDEF", "#12345", "red", "#000000", "#ffffff", "#80808080"];
const NAMES = ["Wall", "", "A & B", "<b>\"x\"</b>", "Café 日", "x".repeat(120), "a b#c\\d", "́", "tab\tname", "\u{1f600}"];
const SPECIAL = [0, -0, 1e-12, 0.0005, 0.0015, -0.0005, 1e-7, 1e21, 123456.789, NaN, Infinity, -Infinity, 1 / 3, 999.9995, 0.4];

function randomValue(r: () => number): number {
  const u = r();
  if (u < 0.2) return SPECIAL[Math.floor(r() * SPECIAL.length)];
  if (u < 0.6) return (r() - 0.5) * 4000;
  return Math.round(r() * 2000 - 1000);
}

const r = rng(21);
const TEXTURES = new Map<number, { name: string; image: Uint8Array }>([
  [1, { name: "wood", image: PNG }],
  [2, { name: "tile", image: JPG }],
  [3, { name: "gif", image: GIF }],
]);
const names: ObjNames = {
  layer: (id) => `Layer ${id} ${NAMES[id.length % NAMES.length]}`,
  object: (id) => NAMES[id.length % NAMES.length] + id,
  texture: (index) => TEXTURES.get(index),
};

function randomMeshes(count: number): ObjMesh[] {
  const meshes: ObjMesh[] = [];
  const layers = ["L1", "L2", "", "L1", "L3"];
  for (let m = 0; m < count; m++) {
    const tris = Math.floor(r() * (r() < 0.2 ? 120 : 6));
    let t = new Float32Array(9 * tris);
    for (let i = 0; i < t.length; i++) t[i] = randomValue(r);
    for (let k = 0; k < tris; k++) if (r() < 0.2) for (let j = 3; j < 9; j++) t[9 * k + j] = t[9 * k + (j % 3)];
    if (r() < 0.1) t = t.subarray(0, Math.max(0, t.length - 1 - Math.floor(r() * 7)));
    const textured = r() < 0.5;
    const texture = textured ? Math.floor(r() * 4) : 0;
    const uvs = textured && r() < 0.9 ? new Float32Array(Math.floor((2 * t.length) / 3)) : undefined;
    if (uvs) for (let i = 0; i < uvs.length; i++) uvs[i] = r() < 0.05 ? NaN : r();
    meshes.push({
      objectId: `o${Math.floor(r() * 4)}`,
      layerId: layers[Math.floor(r() * layers.length)],
      triangles: t,
      color: COLOURS[Math.floor(r() * COLOURS.length)],
      opacity: [1, 0.5, 0, 0.25, 1][Math.floor(r() * 5)],
      texture,
      uvs,
    } as unknown as ObjMesh);
  }
  return meshes;
}

let compared = 0;
let firstDiff = "";
async function compare(meshes: ObjMesh[], base: string | undefined, label: string): Promise<void> {
  // the TypeScript, with the module set aside
  await wasm.use(null);
  const ts = objFiles(meshes, names, base);
  await wasm.use(bytes);
  const rs = withStrict(() => objFiles(meshes, names, base));
  compared++;
  const d = differ(rs, ts);
  if (d) {
    failures++;
    if (!firstDiff) firstDiff = `${d}\n     in ${label}`;
    console.log(`     ${d}`);
  }
}

const ROUNDS = Number(process.env.OBJ_WRITE_ROUNDS ?? 300);
for (let round = 0; round < ROUNDS; round++) {
  const meshes = randomMeshes(Math.floor(r() * 7));
  const base = round % 3 === 0 ? undefined : ["model", "my model#1", "A\\b", ""][round % 4];
  await compare(meshes, base, `made-up round ${round}`);
}
check(!firstDiff, `${ROUNDS} made-up meshes agree (first difference: ${firstDiff || "none"})`);

await compare([], undefined, "no meshes");
await compare([], "base", "no meshes, based");
check(!firstDiff, "the empty lists agree");

// the public samples, read with the reader and written back as objFiles' meshes
const SAMPLES = process.env.OBJ_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/obj");
function walk(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.obj$/i.test(f)) out.push(p);
  }
  return out;
}
const sampleFiles = walk(SAMPLES, []);
for (const file of sampleFiles) {
  const model = parseObj(readFileSync(file, "utf8"));
  const meshes = model.parts.map((p) => {
    const t: number[] = [];
    for (const f of facesOf(p)) for (let j = 1; j + 1 < f.length / 3; j++) t.push(...f.slice(0, 3), ...f.slice(3 * j, 3 * j + 3), ...f.slice(3 * j + 3, 3 * j + 6));
    const c = p.color ? `#${[p.color.r, p.color.g, p.color.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}` : "#808080";
    return { objectId: p.name, layerId: p.group ?? "L", triangles: new Float32Array(t), color: c, opacity: p.opacity ?? 1 } as unknown as ObjMesh;
  });
  await compare(meshes, "model", `sample ${file.slice(-60)}`);
}
check(!firstDiff, `${sampleFiles.length} sample files agree (${SAMPLES})`);

// a million triangles on a grid, textured and plain, timed (the TypeScript with the module set aside)
const N = Number(process.env.OBJ_WRITE_GRID ?? 707);
const grid = new Float32Array(N * N * 18);
const uvGrid = new Float32Array(N * N * 12);
let g = 0;
let q = 0;
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const corner = (cx: number, cy: number): number[] => [cx * 0.5, cy * 0.5, Math.sin(cx * 0.01) * 3];
    const [a, b, c, d] = [corner(x, y), corner(x + 1, y), corner(x + 1, y + 1), corner(x, y + 1)];
    for (const v of [a, b, c, a, c, d]) for (const k of v) grid[g++] = k;
    for (const u of [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]) uvGrid[q++] = u;
  }
const plain: ObjMesh = { objectId: "o", layerId: "L", triangles: grid, color: "#4080c0", opacity: 1 } as unknown as ObjMesh;
const textured: ObjMesh = { objectId: "t", layerId: "L", triangles: grid, color: "#4080c0", opacity: 1, texture: 1, uvs: uvGrid } as unknown as ObjMesh;
const timeIt = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};
const cases: [string, ObjMesh[], string][] = [
  ["plain", [plain], "model"],
  ["textured", [textured], "model"],
];
for (const [label, meshes, base] of cases) {
  await wasm.use(null);
  const tsMs = timeIt(() => objFiles(meshes as ObjMesh[], names, base));
  const ts = objFiles(meshes as ObjMesh[], names, base);
  await wasm.use(bytes);
  const rsMs = timeIt(() => objFiles(meshes as ObjMesh[], names, base));
  const rs = withStrict(() => objFiles(meshes as ObjMesh[], names, base));
  console.log(`     big ${label} ${(grid.length / 9).toLocaleString("en")} triangles: ${tsMs.toFixed(0)} ms TypeScript, ${rsMs.toFixed(0)} ms module`);
  const d = differ(rs, ts);
  check(!d, `the big ${label} drawing agrees${d ? `: ${d}` : ""}`);
}

check(wasm.inUse(), "the module is still in use");
console.log(failures === 0 ? `all ${compared} comparisons agree` : `${failures} failure(s)`);
if (failures) process.exit(1);
