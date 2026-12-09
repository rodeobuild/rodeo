// Checks the Collada writer's document in collada.wasm (rust/src/write.rs) against write.ts's colladaPartsTs: the same
// text, to the character. Run from web/:
//   npx tsx packages/collada/src/colladaWriteWasm.check.ts </dev/null
// On made-up models (seeded: layers, groups, symbols and instances a matrix places, degenerate and NaN triangles,
// textured pieces with uvs that match or don't, textures with and without pictures Collada can carry, names with every
// kind of character and lone surrogates, colours that do and don't read, opacities out of range, both versions, several
// times, and the time the document can't stamp), on the public samples under COLLADA_SAMPLES (default:
// ~/Desktop/openvwx-scratch/version-samples/collada, searched recursively), each read with the package's own reader,
// and timed on the largest drawing. FBX_WRITE_ROUNDS-style: COLLADA_WRITE_ROUNDS sets the made-up count (default 40).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { ModelLayer, ModelObject, ModelPiece, ModelSymbol } from "@rodeo.build/vwx/scene3d";
import { colladaPartsTs, COLLADA_VERSIONS, type ColladaModel, type ColladaTexture, type ColladaVersion, exportColladaParts } from "./write.ts";
import { parseCollada, parseKmz, parseZae, wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const moduleBytes = readFileSync(new URL("../collada.wasm", import.meta.url));
await wasm.use(moduleBytes);
check(wasm.inUse(), `collada.wasm starts (${moduleBytes.length.toLocaleString("en")} bytes)`);

/** The first character where two documents differ, or "" when they are the same. */
function firstDiff(a: string, b: string): string {
  if (a === b) return "";
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `character ${i}: ${JSON.stringify(a.slice(i, i + 40))} against ${JSON.stringify(b.slice(i, i + 40))}`;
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

const NAMES = ["Wall", "", " ", "a\u0000b\u001fc", "naïve ✓", "x\ud800y", "tab\there", "<&>\"'", "𝔘nicode", "L".repeat(300), "1st floor", "-.x_", "  pad  ", "￾￿"];
const COLOURS = ["#ff0000", "#00ff00", "#0A0b0C", "#123456", "zzzzzz", "", "#abcdef", "#00000", "#12g456", "cccccc"];
const OPACITIES = [1, 0.5, 0, 0.25, 2, -1, NaN, 1 / 3, 0.999, 0.123456789];

function triangles(r: () => number, n: number): Float32Array {
  const out = new Float32Array(9 * n);
  for (let i = 0; i < out.length; i++) {
    const roll = r();
    out[i] = roll < 0.02 ? NaN : roll < 0.03 ? Infinity : roll < 0.04 ? -0 : Math.round((r() * 2 - 1) * 4000) / (r() < 0.5 ? 1 : 7);
  }
  for (let t = 0; t < n; t += 7) for (let k = 0; k < 3; k++) out[9 * t + 3 + k] = out[9 * t + k];
  return out;
}

function matrix(r: () => number): number[] {
  const kind = Math.floor(r() * 4);
  const s = 0.5 + r() * 3;
  if (kind === 0) return [s, 0, 0, 0, s, 0, 0, 0, s, 100, -50, 25];
  if (kind === 1) return [s, s * 0.3, 0, 0, s, 0, 0, 0, s, 0, 0, 0];
  if (kind === 2) return [0, 0, 0, 0, s, 0, 0, 0, s, 0, 0, 0];
  return Array.from({ length: 12 }, () => (r() * 2 - 1) * 1000);
}

/** A picture's bytes: a PNG, JPEG, GIF, BMP or WebP header and some random bytes, or something Collada can't carry. */
function picture(r: () => number, kind: number): Uint8Array {
  const heads: number[][] = [
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    [0xff, 0xd8, 0xff, 0xe0],
    [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
    [0x42, 0x4d, 0x36, 0x00],
    [0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
    [0x00, 0x01, 0x02],
  ];
  const head = heads[kind % heads.length]!;
  const n = 1 + Math.floor(r() * 300);
  const out = new Uint8Array(head.length + n);
  out.set(head, 0);
  for (let i = head.length; i < out.length; i++) out[i] = Math.floor(r() * 256);
  return out;
}

function randomModel(seed: number, scale = 1): ColladaModel {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const textures: ColladaTexture[] = [];
  const mimes: ColladaTexture["mime"][] = ["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"];
  const nTex = Math.floor(r() * 4);
  for (let t = 0; t < nTex; t++) textures.push({ name: pick(NAMES) || "tex", image: picture(r, Math.floor(r() * 6)), mime: pick(mimes) });
  const groupsPool = [
    { id: "g1", name: "Group A" },
    { id: "g2", name: "B" },
    { id: "g3", name: "" },
    { id: "g1", name: "other name for g1" },
    { id: "g4", name: "x\ud800y" },
  ];
  const makeObjects = (n: number, symbols: number, prefix: string): ModelObject[] => {
    const out: ModelObject[] = [];
    for (let i = 0; i < n; i++) {
      const groups = r() < 0.4 ? [] : groupsPool.slice(0, 1 + Math.floor(r() * 3)).reverse();
      const base = { id: `${prefix}${i}`, name: pick(NAMES), className: "None", ...(groups.length ? { groups } : {}) };
      const roll = r();
      if (symbols > 0 && roll < 0.25) {
        out.push({ ...base, pieces: [], instance: { symbol: Math.floor(r() * symbols), matrix: matrix(r) } });
      } else if (roll < 0.3) {
        out.push({ ...base, pieces: [], instance: { symbol: symbols + 5, matrix: matrix(r) } });
      } else {
        const pieces: ModelPiece[] = [];
        const np = Math.floor(r() * 4) + (r() < 0.1 ? 0 : 1);
        for (let p = 0; p < np; p++) {
          const n3 = Math.max(0, Math.floor(r() * 9 * scale) + 1);
          const tris = triangles(r, n3);
          const piece: ModelPiece & { texture?: number; uvs?: Float32Array } = { color: pick(COLOURS), opacity: pick(OPACITIES), triangles: tris };
          if (r() < 0.35 && nTex) {
            piece.texture = Math.floor(r() * (nTex + 2)) - 1 < 0 ? 0 : Math.floor(r() * (nTex + 2));
            const uvCount = r() < 0.85 ? 2 * (tris.length / 9) * 3 : 5;
            piece.uvs = Float32Array.from({ length: uvCount }, () => r());
          }
          pieces.push(piece);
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
  for (let l = 0; l < nLayers; l++) layers.push({ id: `layer${l}`, name: pick(NAMES), elevation: r() * 3000, objects: makeObjects(Math.floor(r() * 7 * scale), nSymbols, `l${l}_`) });
  const model: ColladaModel = nSymbols || r() < 0.5 ? { layers, symbols } : { layers };
  return nTex || r() < 0.5 ? { ...model, textures } : model;
}

const dates = [new Date(0), new Date("2026-12-09T12:34:56.789Z"), new Date(-1e12), new Date("1969-07-20T20:17:40Z"), new Date("9999-12-31T23:59:59.999Z"), new Date(-62135596800000), new Date(8.64e15), new Date(NaN)];

let compared = 0;
let handed = 0;
/** One model, written by the TypeScript and by collada.wasm: the same text, or the module handed it back. */
function compareModel(what: string, model: ColladaModel, now: Date, version: ColladaVersion): void {
  const ts = (() => {
    try {
      return colladaPartsTs(model, now, version).join("");
    } catch (e) {
      return `threw ${(e as Error).constructor.name}`;
    }
  })();
  let rust: string;
  try {
    const parts = exportColladaParts(model, now, version);
    rust = parts.join("");
  } catch (e) {
    rust = `threw ${(e as Error).constructor.name}`;
  }
  if (ts.startsWith("threw ") || rust.startsWith("threw ")) {
    if (ts !== rust) check(false, `${what}: ${version}: ${ts} against ${rust}`);
    return;
  }
  compared++;
  const d = firstDiff(ts, rust);
  if (d) check(false, `${what}: ${version} differs at ${d}`);
}

/** The module's write as a count of handed-over documents, for the report (the strict call throws on those). */
function handedCount(model: ColladaModel, now: Date, version: ColladaVersion): boolean {
  try {
    wasm.strict(4, { layers: model.layers, symbols: model.symbols ?? null, textures: model.textures ?? null, now: now.getTime(), version });
    return false;
  } catch (e) {
    // a string with a lone surrogate can't cross into WebAssembly: that is handed to the TypeScript too
    if (e instanceof HandedToTypeScript || (e as Error).message.includes("unpaired surrogate")) return true;
    throw e;
  }
}

// 1. made-up models, both versions, several times
const rounds = Number(process.env.COLLADA_WRITE_ROUNDS ?? 40);
for (let seed = 1; seed <= rounds; seed++) {
  const model = randomModel(seed, seed % 5 === 0 ? 4 : 1);
  for (const version of COLLADA_VERSIONS) {
    const now = dates[seed % dates.length]!;
    if (handedCount(model, now, version)) handed++;
    compareModel(`made-up model ${seed}`, model, now, version);
  }
}
check(failures === 0 && compared > 0, `${rounds} made-up models in ${COLLADA_VERSIONS.length} versions, ${compared} written the same, ${handed} handed to the TypeScript`);

// 2. the empty drawing, and the times, in every version
for (const version of COLLADA_VERSIONS) {
  compareModel("empty drawing", { layers: [] }, new Date(0), version);
  compareModel("one empty layer", { layers: [{ id: "a", name: "", elevation: 0, objects: [] }] }, new Date(0), version);
  for (const d of dates) compareModel(`time ${d.getTime()}`, randomModel(3), d, version);
}
check(failures === 0, "empty drawings and every time agree in both versions");

// 3. a picture of every kind, shown by a piece, and the same drawing without its pictures
{
  const r = rng(77);
  for (let kind = 0; kind < 6; kind++) {
    const textures: ColladaTexture[] = [{ name: "pic", image: picture(r, kind), mime: "image/png" }];
    const tris = triangles(r, 3);
    const model: ColladaModel = {
      layers: [{ id: "l", name: "L", elevation: 0, objects: [{ id: "o", name: "O", className: "None", pieces: [{ color: "#336699", opacity: 1, triangles: tris, texture: 0, uvs: Float32Array.from({ length: 18 }, () => r()) }] }] }],
      textures,
    };
    for (const version of COLLADA_VERSIONS) compareModel(`picture kind ${kind}`, model, new Date(0), version);
  }
  check(failures === 0, "pictures of every kind agree in both versions");
}

// 4. the public samples: each read with the package's own reader and written both ways
const samplesDir = process.env.COLLADA_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/collada");
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}
type ReadFile = { parts: { name: string; faces: number[][]; color?: { r: number; g: number; b: number }; opacity?: number }[] };
/** A read file's meshes as a drawing: one layer, each part an object, each face fanned into triangles. */
function modelOfMeshFile(file: ReadFile): ColladaModel {
  const objects: ModelObject[] = file.parts.map((part, i) => {
    const hex = part.color ? `#${[part.color.r, part.color.g, part.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}` : "#cccccc";
    const flat: number[] = [];
    for (const face of part.faces) for (let c = 1; c + 1 < face.length / 3; c++) for (const k of [0, c, c + 1]) flat.push(face[3 * k]!, face[3 * k + 1]!, face[3 * k + 2]!);
    const pieces: ModelPiece[] = flat.length ? [{ color: hex, opacity: part.opacity ?? 1, triangles: Float32Array.from(flat) }] : [];
    return { id: `p${i}`, name: part.name || `Part ${i}`, className: "None", pieces };
  });
  return { layers: [{ id: "file", name: "file", elevation: 0, objects }] };
}
let sampleModels = 0;
let sampleTriangles = 0;
let biggest: { model: ColladaModel; triangles: number } | null = null;
for (const path of listFiles(samplesDir).filter((f) => /\.(dae|kmz|zae)$/i.test(f))) {
  let file: ReadFile;
  try {
    const data = readFileSync(path);
    if (/\.dae$/i.test(path)) file = parseCollada(data.toString("utf8")) as unknown as ReadFile;
    else if (/\.kmz$/i.test(path)) file = parseKmz(new Uint8Array(data)) as unknown as ReadFile;
    else file = parseZae(new Uint8Array(data)) as unknown as ReadFile;
  } catch {
    continue;
  }
  const model = modelOfMeshFile(file);
  let tris = 0;
  for (const o of model.layers[0]!.objects) for (const p of o.pieces) tris += p.triangles.length / 9;
  sampleModels++;
  sampleTriangles += tris;
  if (!biggest || tris > biggest.triangles) biggest = { model, triangles: tris };
  for (const version of COLLADA_VERSIONS) compareModel(`sample ${path}`, model, new Date("2026-12-09T08:00:00.000Z"), version);
}
check(sampleModels > 0 && sampleTriangles > 0 && failures === 0, `${sampleModels} public samples (${Math.round(sampleTriangles).toLocaleString("en")} triangles) read and written in both versions (${samplesDir})`);

// 5. timing: the largest sample and a 1,000,000-triangle drawing, warm, module against TypeScript
async function timeIt(label: string, model: ColladaModel): Promise<void> {
  const now = new Date("2026-12-09T08:00:00.000Z");
  const run = (): number => {
    exportColladaParts(model, now, "1.4.1");
    const t0 = performance.now();
    exportColladaParts(model, now, "1.4.1");
    return performance.now() - t0;
  };
  await wasm.use(moduleBytes);
  const rust = run();
  await wasm.use(null);
  const ts = run();
  console.log(`     ${label}: module ${rust.toFixed(0)} ms, TypeScript ${ts.toFixed(0)} ms`);
  await wasm.use(moduleBytes);
}
if (biggest) await timeIt(`largest sample (${Math.round(biggest.triangles).toLocaleString("en")} triangles)`, biggest.model);
{
  const r = rng(99);
  const pieces: ModelPiece[] = [];
  for (let p = 0; p < 3; p++) pieces.push({ color: `#${(0x3366aa + p * 0x111111).toString(16).padStart(6, "0")}`, opacity: 1, triangles: triangles(r, Math.floor(1_000_000 / 9)) });
  const big: ColladaModel = { layers: [{ id: "big", name: "Big", elevation: 0, objects: [{ id: "o", name: "Big", className: "None", pieces }] }] };
  await timeIt("1,000,000-triangle drawing", big);
  // and the same text, byte for byte, from the module and the TypeScript on it
  compareModel("1,000,000-triangle drawing", big, new Date("2026-12-09T08:00:00.000Z"), "1.4.1");
}

console.log(failures ? `${failures} failed` : `ok: ${compared} documents written the same by the module and the TypeScript`);
if (failures) process.exit(1);
