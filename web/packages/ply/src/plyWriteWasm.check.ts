// Checks the PLY writer in Rust (ply.wasm, ../rust/src/write.rs, operations 1 and 2, the second as exportPly sends it)
// against write.ts: the same bytes to the bit, in both versions, and the same error for a version it doesn't write, and
// operation 2's flat models that do not add up handed back. Run from web/:
//   npx tsx packages/ply/src/plyWriteWasm.check.ts </dev/null
// On seeded made-up models (layers, objects and pieces of every count, shared and repeated corners, -0, NaN and
// infinite corners, squashed triangles, odd lengths, colours as "#rrggbb", short, upper case and not CSS at all),
// on the PLY samples read with the reader, and on a million-triangle grid, timed. The TypeScript runs with the module
// set aside (wasm.use(null)); the module's operation is compared with wasm.strict, so a fallback can't pass. Point clouds
// (operation 3, the clouds after the vertices) are compared on seeded models with clouds, NaN and infinite positions and
// without colours, and on a big cloud routed through exportPly.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, type Model3D, facesOf } from "@rodeo.build/format";
import { parsePly as parsePlyTs } from "./read.ts";
import { exportPly, plyFlat } from "./index.ts";
import { MODULE_CLOUD_MIN_POINTS, PLY_BLOCK_POINTS, plyCloudBlocks } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../ply.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `ply.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const SPECIAL = [0, -0, 1e-12, 0.0005, 0.0015, -0.0005, 1e-7, 1e21, -1e21, 123456.789, 3.4e38, -3.4e38, 1e-45, NaN, Infinity, -Infinity, 1 / 3, 999.9995, 0.1, 2.5e-4];

function randomValue(r: () => number): number {
  const u = r();
  if (u < 0.15) return SPECIAL[Math.floor(r() * SPECIAL.length)];
  if (u < 0.4) return Math.round(r() * 2000 - 1000) / 2;
  if (u < 0.7) return (r() - 0.5) * 1000;
  return (r() - 0.5) * Math.pow(10, Math.floor(r() * 20) - 10);
}

/** a piece's triangles: sometimes repeated corners (shared vertices), squashed triangles, an odd length */
function randomTriangles(r: () => number, tris: number): Float32Array {
  const t = new Float32Array(9 * tris);
  for (let i = 0; i < t.length; i++) t[i] = randomValue(r);
  for (let k = 0; k < tris; k++) {
    const a = 9 * k;
    if (k > 0 && r() < 0.3) {
      // a corner the piece has before, from the triangle before
      for (let j = 0; j < 3; j++) t[a + j] = t[a - 9 + 6 + j];
    }
    if (r() < 0.1) for (let j = 3; j < 9; j++) t[a + j] = t[a + (j % 3)];
  }
  return r() < 0.1 ? t.subarray(0, Math.max(0, t.length - 1 - Math.floor(r() * 8))) : t;
}

const COLOURS = ["#ff0000", "#00FF7f", "#abcdef", "#12345", "red", "", "#zz0000", "#000000"];

function randomModel(r: () => number): Model3D {
  const layers = [];
  const layerCount = Math.floor(r() * 3);
  for (let l = 0; l < layerCount; l++) {
    const objects = [];
    for (let o = 0; o < Math.floor(r() * 3); o++) {
      const pieces = [];
      for (let p = 0; p < Math.floor(r() * 4); p++) {
        pieces.push({ color: COLOURS[Math.floor(r() * COLOURS.length)], opacity: 1, triangles: randomTriangles(r, Math.floor(r() * (r() < 0.2 ? 300 : 10))) });
      }
      objects.push({ id: `o${o}`, name: "", className: "None", pieces });
    }
    layers.push({ id: `l${l}`, name: "", elevation: 0, objects });
  }
  return { layers } as unknown as Model3D;
}

/** write.ts, with the module set aside, for each version; or the error text */
async function tsOutput(model: Model3D, version: string): Promise<unknown> {
  await wasm.use(null);
  try {
    return exportPly(model, version as never);
  } catch (e) {
    return { error: (e as Error).message };
  } finally {
    await wasm.use(bytes);
  }
}

/** the module's operation on the same model, and the exported function with the module in use */
function rustOutput(model: Model3D, version: string): unknown {
  const pieces = model.layers.flatMap((layer) => layer.objects.flatMap((obj) => obj.pieces));
  const colours = pieces.flatMap((p) => {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(p.color);
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
  });
  const direct = wasm.strict(1, [pieces.map((p) => p.triangles), colours, version]);
  // operation 2, the model flat (plyFlat), as exportPly sends it
  const flat = wasm.strict(2, [...plyFlat(pieces), version]);
  if (differ(flat, direct)) return { flatDiffers: differ(flat, direct), direct };
  const routed = exportPly(model, version as never);
  return differ(routed, direct) ? { routedDiffers: differ(routed, direct), direct } : direct;
}

function refused(model: Model3D, version: string): unknown {
  try {
    return exportPly(model, version as never);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
async function compare(model: Model3D, label: string): Promise<void> {
  for (const version of ["binary", "ascii", "big-endian"]) {
    const ts = await tsOutput(model, version);
    // a version it doesn't write is refused before the module is asked, with the module in use too
    const rs = version === "big-endian" ? refused(model, version) : rustOutput(model, version);
    compared++;
    const d = differ(rs, ts);
    if (d) {
      failures++;
      if (!firstDiff) firstDiff = `${version}: ${d}\n     in ${label}`;
      console.log(`     ${version}: ${d}`);
    }
  }
}

const r = rng(11);
const ROUNDS = Number(process.env.PLY_WRITE_ROUNDS ?? 300);
for (let round = 0; round < ROUNDS; round++) await compare(randomModel(r), `made-up round ${round}`);
check(!firstDiff, `${ROUNDS} made-up models agree in both versions (first difference: ${firstDiff || "none"})`);

// the empty model and a model with only squashed triangles
await compare({ layers: [] } as unknown as Model3D, "no layers");
await compare({ layers: [{ id: "a", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces: [{ color: "#010203", opacity: 1, triangles: new Float32Array(18) }] }] }] } as unknown as Model3D, "squashed only");
check(!firstDiff, "the empty and squashed models agree");

// operation 2's flat model: counts that do not add up are handed to the TypeScript
for (const [what, input] of [
  ["a piece longer than the floats", [new Float32Array(9), Float64Array.from([18, 1, 2, 3]), "ascii"]],
  ["floats left over", [new Float32Array(18), Float64Array.from([9, 1, 2, 3]), "binary"]],
  ["a fractional count", [new Float32Array(9), Float64Array.from([4.5, 1, 2, 3, 4.5, 1, 2, 3]), "ascii"]],
  ["counts not four a piece", [new Float32Array(9), Float64Array.from([9, 1, 2]), "ascii"]],
  ["a list one short", [[new Float32Array(9)], Float64Array.from([9, 1, 2, 3, 9, 1, 2, 3]), "binary"]],
  ["a list piece of another length", [[new Float32Array(6)], Float64Array.from([9, 1, 2, 3]), "binary"]],
] as const) {
  let handed = false;
  try {
    wasm.strict(2, input);
  } catch (e) {
    handed = e instanceof HandedToTypeScript;
  }
  check(handed, `operation 2: ${what} is handed to the TypeScript`);
}

// the samples, read with the reader and given back as pieces
const SAMPLES = process.env.PLY_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/ply");
function walk(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.ply$/i.test(f)) out.push(p);
  }
  return out;
}
const sampleFiles = walk(SAMPLES, []);
for (const file of sampleFiles) {
  const mesh = parsePlyTs(new Uint8Array(readFileSync(file)), "sample");
  const pieces = mesh.parts.map((p) => {
    const t: number[] = [];
    for (const f of facesOf(p)) for (let j = 1; j + 1 < f.length / 3; j++) t.push(...f.slice(0, 3), ...f.slice(3 * j, 3 * j + 3), ...f.slice(3 * j + 3, 3 * j + 6));
    const c = p.color ? `#${[p.color.r, p.color.g, p.color.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}` : "#000000";
    return { color: c, opacity: 1, triangles: new Float32Array(t) };
  });
  await compare({ layers: [{ id: "a", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces }] }] } as unknown as Model3D, `sample ${file.slice(-60)}`);
}
check(!firstDiff, `${sampleFiles.length} sample files agree (${SAMPLES})`);

// a million-triangle grid, its vertices shared, timed warm
const N = Number(process.env.PLY_WRITE_GRID ?? 707);
const grid = new Float32Array(N * N * 18);
let g = 0;
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const corner = (cx: number, cy: number): number[] => [cx * 0.5, cy * 0.5, Math.sin(cx * 0.01) * 3];
    const [a, b, c, d] = [corner(x, y), corner(x + 1, y), corner(x + 1, y + 1), corner(x, y + 1)];
    for (const v of [a, b, c, a, c, d]) for (const k of v) grid[g++] = k;
  }
const bigModel = { layers: [{ id: "a", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces: [{ color: "#4080c0", opacity: 1, triangles: grid }] }] }] } as unknown as Model3D;
const timeIt = async (f: () => unknown): Promise<number> => {
  await f();
  const t0 = performance.now();
  await f();
  return performance.now() - t0;
};
await wasm.use(null);
const tsBin = await timeIt(() => exportPly(bigModel, "binary"));
const tsAscii = await timeIt(() => exportPly(bigModel, "ascii"));
await wasm.use(bytes);
const rBin = await timeIt(() => exportPly(bigModel, "binary"));
const rAscii = await timeIt(() => exportPly(bigModel, "ascii"));
console.log(`     big ${(N * N * 2).toLocaleString("en")} triangles: binary ${tsBin.toFixed(0)} ms TypeScript, ${rBin.toFixed(0)} ms module; ASCII ${tsAscii.toFixed(0)} ms TypeScript, ${rAscii.toFixed(0)} ms module`);
const bigDiff = [differ(rustOutput(bigModel, "binary"), await tsOutput(bigModel, "binary")), differ(rustOutput(bigModel, "ascii"), await tsOutput(bigModel, "ascii"))].find((x) => x) ?? "";
check(!bigDiff, `the grid agrees${bigDiff ? `: ${bigDiff}` : ""}`);


// point clouds alone, in blocks (operation 4, plyCloudBlocks): the same bytes as the TypeScript, in both forms
function randomCloudModel(r: () => number, points: number[]): Model3D {
  const objects = points.map((n, k) => {
    const xyz = new Float32Array(3 * n);
    for (let i = 0; i < xyz.length; i++) xyz[i] = Math.fround(randomValue(r) * (r() < 0.5 ? 1 : 1e4));
    if (n > 3 && r() < 0.5) {
      xyz[0] = NaN;
      xyz[4] = Infinity;
      xyz[5] = -0;
    }
    const origin: [number, number, number] = r() < 0.5 ? [530_099_000 + k, 180_098_000, 20_000] : [Math.round((r() - 0.5) * 1e6), Math.round((r() - 0.5) * 1e6), 0];
    const rgb = r() < 0.6 ? Uint8Array.from({ length: 3 * n }, () => Math.floor(r() * 256)) : undefined;
    return { id: `c${k}`, name: "", className: "None", pieces: [], points: { origin, xyz, ...(rgb ? { rgb } : {}) } };
  });
  return { layers: [{ id: "l", name: "", elevation: 0, objects }] } as unknown as Model3D;
}

let cloudCompared = 0;
let cloudDiffs = 0;
const cloudRounds = Number(process.env.PLY_WRITE_CLOUD_ROUNDS ?? 120);
for (let round = 0; round < cloudRounds; round++) {
  const counts = Array.from({ length: 1 + Math.floor(r() * 3) }, () => (r() < 0.2 ? 0 : Math.floor(r() * 400)));
  const model = randomCloudModel(r, counts);
  const clouds = model.layers.flatMap((layer) => layer.objects.flatMap((obj) => (obj.points ? [obj.points] : [])));
  for (const version of ["binary", "ascii"] as const) {
    const ts = await tsOutput(model, version);
    const blocks = plyCloudBlocks(clouds, version);
    cloudCompared++;
    const d = blocks ? differ(blocks, ts) : "the module handed a block back";
    if (d) {
      cloudDiffs++;
      failures++;
      if (cloudDiffs <= 3) console.log(`     clouds ${version} round ${round}: ${d}`);
    }
  }
}
check(cloudDiffs === 0, `${cloudCompared} models of point clouds in blocks agree (binary and ASCII, colours or none, NaN and infinite positions): ${cloudDiffs} differ`);

// clouds of several blocks, and a model with a mesh (written in TypeScript, as before), and a million points timed warm
{
  const n = 2 * PLY_BLOCK_POINTS + 123;
  const xyz = new Float32Array(3 * n);
  for (let i = 0; i < xyz.length; i++) xyz[i] = Math.fround(((i * 2654435761) % 100000) / 10 - 5000);
  const rgb = Uint8Array.from({ length: 3 * n }, (_, i) => i % 251);
  const big = { layers: [{ id: "l", name: "", elevation: 0, objects: [{ id: "c", name: "", className: "None", pieces: [], points: { origin: [530_099_000, 180_098_000, 20_000] as [number, number, number], xyz, rgb } }] }] } as unknown as Model3D;
  for (const version of ["binary", "ascii"] as const) {
    const ts = await tsOutput(big, version);
    const routed = exportPly(big, version as never);
    const d = differ(routed, ts);
    console.log(`     cloud of ${n.toLocaleString("en")} points in blocks, ${version}: ${d ? "DIFFERS" : "same bytes"}`);
    if (d) failures++;
  }
  const meshed = { layers: [{ id: "l", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces: [{ color: "#4080c0", opacity: 1, triangles: randomTriangles(r, 20) }], points: { origin: [0, 0, 0] as [number, number, number], xyz: new Float32Array(30) } }] }] } as unknown as Model3D;
  const dm = differ(exportPly(meshed, "binary"), await tsOutput(meshed, "binary"));
  check(!dm, `a model with a mesh and a cloud is written as before (TypeScript)${dm ? `: ${dm}` : ""}`);
  const timeIt = async (f: () => unknown): Promise<number> => {
    await f();
    const xs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      await f();
      xs.push(performance.now() - t0);
    }
    return xs.sort((a, b) => a - b)[1]!;
  };
  await wasm.use(null);
  const tsBin = await timeIt(() => exportPly(big, "binary"));
  await wasm.use(bytes);
  const rBin = await timeIt(() => exportPly(big, "binary"));
  console.log(`     ${n.toLocaleString("en")} points binary: ${tsBin.toFixed(0)} ms TypeScript, ${rBin.toFixed(0)} ms module blocks (median of three, warm)`);
  check(MODULE_CLOUD_MIN_POINTS > 0, `the cloud gate is ${MODULE_CLOUD_MIN_POINTS.toLocaleString("en")} points`);
}

check(wasm.inUse(), "the module is still in use");
console.log(failures === 0 ? `all ${compared} comparisons agree` : `${failures} failure(s)`);
if (failures) process.exit(1);
