// Checks the FBX writer's pure step in fbx.wasm (rust/src/write.rs) against write.ts's fbxBytes: the same bytes, to the bit.
// Run from web/:
//   npx tsx packages/fbx/src/fbxWriteWasm.check.ts </dev/null
// On made-up drawings (seeded: layers, groups, symbols and nested symbols, instances a scale places and ones it can't,
// degenerate and NaN triangles, names with every kind of character, opacities out of range, every FBX version and
// several times, the same file cut short), on the public FBX samples under FBX_SAMPLES (default:
// ~/Desktop/openvwx-scratch/version-samples/fbx, searched recursively), each read with the package's own reader,
// and timed on the largest sample and on a 1,000,000-triangle made-up drawing. Set FBX_WRITE_ROUNDS for more made-up
// drawings (default 40). exportFbx gives the same bytes with the module and without it.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type FlatFaces, facesOf, HandedToTypeScript } from "@rodeo.build/format";
import type { Model3D, ModelLayer, ModelObject, ModelPiece, ModelSymbol } from "@rodeo.build/vwx/scene3d";
import { exportFbx, FBX_VERSIONS, fbxBytes, gatherFbx, type FbxVersion } from "./write.ts";
import { parseFbx, wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytesOfModule = readFileSync(new URL("../fbx.wasm", import.meta.url));
await wasm.use(bytesOfModule);
check(wasm.inUse(), `fbx.wasm starts (${bytesOfModule.length.toLocaleString("en")} bytes)`);

/** The first byte where two files differ, or "" when they are the same. */
function firstDiff(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `length ${a.length} against ${b.length}`;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `byte ${i}: ${a[i]} against ${b[i]}`;
  return "";
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ["Wall", "", " ", "a\u0000b\u001fc", "naïve ✓", "x\ud800y", "tab\there", "<&>\"'", "𝔘nicode", "L".repeat(300), "Group 1", "  pad  "];
const COLOURS = ["#ff0000", "#00ff00", "#0A0b0C", "#123456", "zzzzzz", "", "#abcdef", "#00000"];
const OPACITIES = [1, 0.5, 0, 0.25, 2, -1, NaN, 1 / 3, 0.999];

/** Triangles: n of them, with degenerate ones, NaN and infinite corners and -0 mixed in. */
function triangles(r: () => number, n: number): Float32Array {
  const out = new Float32Array(9 * n);
  for (let i = 0; i < out.length; i++) {
    const roll = r();
    out[i] = roll < 0.02 ? NaN : roll < 0.03 ? Infinity : roll < 0.04 ? -0 : Math.round((r() * 2 - 1) * 4000) / (r() < 0.5 ? 1 : 4);
  }
  // some triangles with two equal corners
  for (let t = 0; t < n; t += 7) for (let k = 0; k < 3; k++) out[9 * t + 3 + k] = out[9 * t + k];
  return out;
}

/** A 12-number placement: a turn and a scale, a mirror, a shear, a zero axis, or random numbers. */
function matrix(r: () => number): number[] {
  const kind = Math.floor(r() * 6);
  const s = 0.5 + r() * 3;
  if (kind === 0) return [s, 0, 0, 0, s, 0, 0, 0, s, 100, -50, 25];
  if (kind === 1) {
    const a = r() * Math.PI * 2;
    return [Math.cos(a) * s, Math.sin(a) * s, 0, -Math.sin(a) * s, Math.cos(a) * s, 0, 0, 0, s, 10, 20, 30];
  }
  if (kind === 2) return [s, 0, 0, 0, -s, 0, 0, 0, s, 5, 5, 5];
  if (kind === 3) return [s, s * 0.5, 0, 0, s, 0, 0, 0, s, 0, 0, 0];
  if (kind === 4) return [0, 0, 0, 0, s, 0, 0, 0, s, 0, 0, 0];
  return Array.from({ length: 12 }, () => (r() * 2 - 1) * 1000);
}

/** A made-up drawing: `seed` picks its shape; `scale` its size (objects per layer and triangles per piece). */
function randomModel(seed: number, scale = 1): Model3D {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const groupsPool = [
    { id: "g1", name: "Group A" },
    { id: "g2", name: "B" },
    { id: "g3", name: "" },
    { id: "g1", name: "other name for g1" },
  ];
  const makeObjects = (n: number, symbolsSoFar: number, prefix: string): ModelObject[] => {
    const out: ModelObject[] = [];
    for (let i = 0; i < n; i++) {
      const groups = r() < 0.4 ? [] : groupsPool.slice(0, 1 + Math.floor(r() * 3)).reverse();
      const base = { id: `${prefix}${i}`, name: pick(NAMES), className: "None", ...(groups.length ? { groups } : {}) };
      const roll = r();
      if (symbolsSoFar > 0 && roll < 0.3) {
        const symbol = Math.floor(r() * (symbolsSoFar + 1 > 0 ? symbolsSoFar : 1));
        out.push({ ...base, pieces: [], instance: { symbol, matrix: matrix(r) } });
      } else if (roll < 0.36) {
        out.push({ ...base, pieces: [], instance: { symbol: symbolsSoFar + 7, matrix: matrix(r) } }); // a symbol that is missing
      } else {
        const pieces: ModelPiece[] = [];
        const np = Math.floor(r() * 4) + (r() < 0.1 ? 0 : 1);
        for (let p = 0; p < np; p++) {
          const n = Math.max(0, Math.floor(r() * 9 * scale) + 1);
          const t = triangles(r, n);
          pieces.push({ color: pick(COLOURS), opacity: pick(OPACITIES), triangles: r() < 0.05 ? t.subarray(0, Math.max(0, t.length - 4)) : t });
        }
        out.push({ ...base, pieces });
      }
    }
    return out;
  };
  const symbols: ModelSymbol[] = [];
  const nSymbols = Math.floor(r() * 4);
  for (let k = 0; k < nSymbols; k++) symbols.push({ name: pick(NAMES), objects: makeObjects(1 + Math.floor(r() * 3), k, `s${k}_`) });
  const layers: ModelLayer[] = [];
  const nLayers = 1 + Math.floor(r() * 3);
  for (let l = 0; l < nLayers; l++) {
    layers.push({ id: `layer${l}`, name: pick(NAMES), elevation: r() * 3000, objects: makeObjects(Math.floor(r() * 7 * scale), nSymbols, `l${l}_`) });
  }
  return nSymbols || r() < 0.5 ? { layers, symbols } : { layers };
}

const dates = [new Date(0), new Date("2026-12-09T12:34:56.789Z"), new Date(-1e12), new Date("1969-07-20T20:17:40Z"), new Date("9999-12-31T23:59:59.999Z"), new Date(-62135596800000), new Date(8.64e15), new Date(NaN)];
const versions: FbxVersion[] = [...FBX_VERSIONS];

let compared = 0;
let handed = 0;
/** One drawing, written by the TypeScript's pure step and by fbx.wasm, from the same gathered scene. */
function compareScene(what: string, model: Model3D, now: Date, version: FbxVersion): void {
  const scene = gatherFbx(model, now.getTime(), { "7.2": 7200, "7.3": 7300, "7.4": 7400, "7.5": 7500, "7.7": 7700 }[version]);
  const ts = fbxBytes(scene);
  let rust: unknown;
  try {
    rust = wasm.strict(1, scene);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw e;
  }
  compared++;
  const d = firstDiff(ts, rust as Uint8Array);
  if (d) check(false, `${what}: ${version} differs at ${d}`);
}

// 1. made-up drawings, every version, several times
const rounds = Number(process.env.FBX_WRITE_ROUNDS ?? 40);
let shapes = 0;
for (let seed = 1; seed <= rounds; seed++) {
  const model = randomModel(seed, seed % 5 === 0 ? 4 : 1);
  shapes++;
  for (const version of versions) compareScene(`made-up drawing ${seed}`, model, dates[seed % dates.length]!, version);
}
check(compared > 0 && failures === 0, `${shapes} made-up drawings in ${versions.length} versions, ${compared} written by the module and the TypeScript, ${handed} handed to the TypeScript`);

// 2. the bytes of an empty drawing, and of a drawing with nothing but a layer
for (const version of versions) {
  compareScene("empty drawing", { layers: [] }, new Date(0), version);
  compareScene("one empty layer", { layers: [{ id: "a", name: "", elevation: 0, objects: [] }] }, new Date(0), version);
}
check(failures === 0, "empty drawings agree in every version");

// 3. dates the stamp reads from the time: every date in the list, every version
for (const d of dates) for (const version of versions) compareScene(`date ${d.getTime()}`, randomModel(3), d, version);
check(failures === 0, `${dates.length} times agree in every version`);

// 4. symbols that place themselves: the TypeScript overflows its stack, and the module hands it the file
{
  const cyclic: Model3D = {
    layers: [{ id: "a", name: "A", elevation: 0, objects: [{ id: "x", name: "x", className: "None", pieces: [], instance: { symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] } }] }],
    symbols: [{ name: "loop", objects: [{ id: "y", name: "y", className: "None", pieces: [], instance: { symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] } }] }],
  };
  let threw = "";
  try {
    await wasm.use(null); // the TypeScript on its own, as the reference
    exportFbx(cyclic, new Date(0));
  } catch (e) {
    threw = (e as Error).constructor.name;
  }
  await wasm.use(bytesOfModule);
  let threwWith = "";
  try {
    exportFbx(cyclic, new Date(0));
  } catch (e) {
    threwWith = (e as Error).constructor.name;
  }
  check(threw !== "" && threw === threwWith, `a symbol that places itself fails the same way (${threw || "no error"}, ${threwWith || "no error"})`);
}

// 5. exportFbx with the module and without it: the same file
for (const version of versions) {
  const model = randomModel(11, 2);
  const now = new Date("2026-12-09T08:00:00.000Z");
  await wasm.use(bytesOfModule);
  const withModule = exportFbx(model, now, version);
  await wasm.use(null);
  const without = exportFbx(model, now, version);
  await wasm.use(bytesOfModule);
  const d = firstDiff(withModule, without);
  check(d === "", `exportFbx ${version} with and without the module${d ? `: ${d}` : ""}`);
}
check(wasm.inUse(), "the module is in use again after the TypeScript runs");

// 6. the public samples, each read with the package's own reader and written both ways
const samplesDir = process.env.FBX_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/fbx");
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}
/** A read file's meshes as a drawing: one layer, each part an object, each face fanned into triangles. */
function modelOfMeshFile(file: { parts: ({ name: string; color?: { r: number; g: number; b: number }; opacity?: number } & FlatFaces)[] }): Model3D {
  const objects: ModelObject[] = file.parts.map((part, i) => {
    const hex = part.color ? `#${[part.color.r, part.color.g, part.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}` : "#cccccc";
    const pieces: ModelPiece[] = [];
    const flat: number[] = [];
    for (const face of facesOf(part)) {
      for (let c = 1; c + 1 < face.length / 3; c++) {
        // corners 0, c, c+1 of the face, each an x, y, z triple
        for (const k of [0, c, c + 1]) flat.push(face[3 * k]!, face[3 * k + 1]!, face[3 * k + 2]!);
      }
    }
    if (flat.length) pieces.push({ color: hex, opacity: part.opacity ?? 1, triangles: Float32Array.from(flat) });
    return { id: `p${i}`, name: part.name || `Part ${i}`, className: "None", pieces };
  });
  return { layers: [{ id: "file", name: "file", elevation: 0, objects }] };
}
const sampleFiles = listFiles(samplesDir).filter((f) => /\.(fbx)$/i.test(f));
let sampleModels = 0;
let sampleTriangles = 0;
let biggest: { path: string; bytes: Uint8Array; size: number; triangles: number } | null = null;
for (const path of sampleFiles) {
  const data = readFileSync(path);
  let file: Parameters<typeof modelOfMeshFile>[0];
  try {
    file = parseFbx(new Uint8Array(data)) as unknown as Parameters<typeof modelOfMeshFile>[0];
  } catch {
    continue;
  }
  const model = modelOfMeshFile(file);
  sampleModels++;
  let fileTriangles = 0;
  for (const layer of model.layers) for (const o of layer.objects) for (const pc of o.pieces) fileTriangles += pc.triangles.length / 9;
  sampleTriangles += fileTriangles;
  if (!biggest || fileTriangles > biggest.triangles) biggest = { path, bytes: new Uint8Array(data), size: data.length, triangles: fileTriangles };
  compareScene(`sample ${path}`, model, new Date("2026-12-09T08:00:00.000Z"), "7.4");
  compareScene(`sample ${path}`, model, new Date("2026-12-09T08:00:00.000Z"), "7.7");
}
check(sampleModels > 0 && sampleTriangles > 0 && failures === 0, `${sampleModels} public samples (${Math.round(sampleTriangles).toLocaleString("en")} triangles) read and written, in 7.4 and 7.7 (${samplesDir})`);

// 7. timing: the largest sample and a 1,000,000-triangle drawing, warm, module against TypeScript
async function timeIt(label: string, model: Model3D, now: Date): Promise<void> {
  await wasm.use(bytesOfModule);
  exportFbx(model, now, "7.4");
  const runs = 3;
  const time = (): number => {
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) exportFbx(model, now, "7.4");
    return (performance.now() - t0) / runs;
  };
  const rust = time();
  await wasm.use(null);
  const ts = time();
  console.log(`     ${label}: module ${rust.toFixed(0)} ms, TypeScript ${ts.toFixed(0)} ms`);
  await wasm.use(bytesOfModule);
}
if (biggest) {
  const file = parseFbx(biggest.bytes) as unknown as Parameters<typeof modelOfMeshFile>[0];
  await timeIt(`largest sample (${Math.round(biggest.triangles).toLocaleString("en")} triangles)`, modelOfMeshFile(file), new Date("2026-12-09T08:00:00.000Z"));
}
{
  const r = rng(99);
  const n = 1_000_000 / 3;
  const pieces: ModelPiece[] = [];
  for (let p = 0; p < 3; p++) pieces.push({ color: `#${(0x3366aa + p * 0x111111).toString(16).padStart(6, "0")}`, opacity: 1, triangles: triangles(r, Math.floor(n)) });
  const big: Model3D = { layers: [{ id: "big", name: "Big", elevation: 0, objects: [{ id: "o", name: "Big", className: "None", pieces }] }] };
  await timeIt("1,000,000-triangle drawing", big, new Date("2026-12-09T08:00:00.000Z"));
}

// 8. the module's bytes against the TypeScript's, on the largest drawing too: every byte of a big file
{
  const bigModel = randomModel(7, 3);
  compareScene("scaled drawing", bigModel, new Date("2026-12-09T08:00:00.000Z"), "7.5");
}

console.log(failures ? `${failures} failed` : `ok: ${compared} drawings written the same by the module and the TypeScript`);
if (failures) process.exit(1);
