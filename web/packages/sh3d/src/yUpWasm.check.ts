// Checks sh3d.wasm's yUpModel (operation 2, rust/src/y_up.rs) against read.ts's, to the bit. Run from web/:
//   node --expose-gc --import tsx packages/sh3d/src/yUpWasm.check.ts </dev/null
// On made-up files (seeded: frames y up, z up, missing or null, with mm or without; trees of groups, nested and mirrored
// instances, symbols past the end, symbols placing themselves, named and unnamed groups; parts with keys of their own;
// faces of every length, including ones not a multiple of 3), the same files mutated, the models of the public 3DS and
// Collada samples (~/Desktop/openvwx-scratch/version-samples/3ds and collada) as read.ts reads them, and the 3DS and
// Collada models inside the public Sweet Home 3D homes (version-samples/sh3d). The module takes the same flat
// file the TypeScript does (MeshPart flat, xyz and starts), and it answers flat; RUST-COVERAGE.md has the numbers.
// Operations 0 and 1 already turn the models they read in model.rs.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, facesOf, flatPart, NO_WASM, type MeshPartDraft } from "@rodeo.build/format";
import { parse3ds } from "@rodeo.build/3ds";
import { parseCollada, parseKmz, parseZae } from "@rodeo.build/collada";
import { unzip } from "@rodeo.build/codecs";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { yUpModelInModule, yUpModelTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../sh3d.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `sh3d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let compared = 0;
let handed = 0;
let firstDiff = "";
/**
 * A made-up file with its drafted parts (one array a face, as the generator makes them) made flat the way a reader's parts
 * are (flatPart), its parts and its tree's parts, groups and symbols alike. Both sides of the check take this file.
 */
function flatOf(file: MeshFile): MeshFile {
  const part = (p: MeshFile["parts"][number]): MeshFile["parts"][number] => {
    const d = p as unknown as { faces?: unknown; starts?: unknown };
    return Array.isArray(d.faces) && d.starts === undefined ? (flatPart(p as unknown as MeshPartDraft) as unknown as MeshFile["parts"][number]) : p;
  };
  const node = (n: Record<string, any>): Record<string, any> => ({ ...n, parts: (n.parts as MeshFile["parts"]).map(part), groups: (n.groups as Record<string, any>[]).map(node) });
  const out: Record<string, unknown> = { ...file };
  if (Array.isArray(file.parts)) out.parts = file.parts.map(part);
  const tree = file.tree as unknown;
  if (tree !== null && typeof tree === "object") {
    const t = tree as Record<string, any>;
    out.tree = { ...t, top: node(t.top), ...(Array.isArray(t.symbols) ? { symbols: t.symbols.map((s: Record<string, any>) => ({ ...s, content: node(s.content) })) } : {}) };
  }
  return out as unknown as MeshFile;
}
function compare(what: string, file: MeshFile): void {
  compared++;
  const outcome = (f: () => unknown): unknown => {
    try {
      return { file: f() };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  // both sides take the same flat file: the TypeScript's yUpModelTs, and the module's corner turn (yUpModelInModule, strict:
  // it throws when the module hands the model over, which the check counts)
  const flat = flatOf(file);
  const ts = outcome(() => yUpModelTs(flat));
  let rust: unknown;
  try {
    rust = { file: yUpModelInModule(flat, true) };
  } catch (e) {
    if ((e as Error).constructor.name === "HandedToTypeScript" || (e as Error).message.includes("unpaired surrogate")) {
      handed++;
      return;
    }
    rust = { error: `module: ${(e as Error).message}` };
  }
  if (rust && typeof rust === "object" && "file" in rust && (rust as { file: unknown }).file === NO_WASM) {
    throw new Error("yUpModelInModule gave NO_WASM under strict");
  }
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${what}: ${d} (typescript: ${"error" in (ts as object) ? (ts as { error: string }).error : "a file"}; module: ${"error" in (rust as object) ? (rust as { error: string }).error : "a file"})`;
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

/** A made-up reader's file: parts or a tree, a frame or none, keys of its own. */
function madeUp(seed: number): MeshFile {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const num = (): number => (r() < 0.03 ? pick([NaN, -0, Infinity]) : Math.round((r() * 2 - 1) * 1000) / pick([1, 3, 7]));
  const face = (): number[] => Array.from({ length: r() < 0.08 ? Math.floor(r() * 8) : 3 * (3 + Math.floor(r() * 3)) }, num);
  const part = (i: number): Record<string, unknown> => {
    const p: Record<string, unknown> = r() < 0.1 ? { faces: [] as number[][], name: `p${i}` } : { name: `p${i}`, faces: [] };
    p.faces = Array.from({ length: Math.floor(r() * 4) }, face);
    if (r() < 0.3) p.color = { r: r(), g: r(), b: r() };
    if (r() < 0.2) p.texture = 0;
    if (r() < 0.1) p.group = "own";
    if (r() < 0.1) delete p.faces, (p.faces = [face()]);
    return p;
  };
  const matrix = (): number[] => {
    const kind = Math.floor(r() * 4);
    if (kind === 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1, num(), num(), num()];
    if (kind === 1) return [-1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0];
    if (kind === 2) return Array.from({ length: 12 }, num);
    return Array.from({ length: Math.floor(r() * 12) }, num);
  };
  const node = (depth: number, symbols: number): Record<string, unknown> => ({
    parts: Array.from({ length: Math.floor(r() * 3) }, (_, i) => part(i)),
    groups: depth < 2 ? Array.from({ length: Math.floor(r() * 3) }, () => ({ ...(r() < 0.8 ? { name: pick(["G", "", "H"]) } : r() < 0.5 ? { name: null } : {}), ...node(depth + 1, symbols) })) : [],
    instances: Array.from({ length: symbols ? Math.floor(r() * 3) : 0 }, () => ({ symbol: r() < 0.9 ? Math.floor(r() * (symbols + 1)) : pick([0.5, -1, NaN]), matrix: matrix() })),
  });
  const file: Record<string, unknown> = { parts: [], skipped: { thing: 1 }, warnings: [] as string[] };
  if (r() < 0.5) {
    const n = Math.floor(r() * 4);
    const symbols = Array.from({ length: n }, (_, k) => ({ name: `S${k}`, content: node(1, n) }));
    file.tree = { symbols, top: node(0, n) };
    if (r() < 0.2) file.parts = [part(9)];
  } else {
    file.parts = Array.from({ length: Math.floor(r() * 5) }, (_, i) => part(i));
    if (r() < 0.05) file.tree = null;
  }
  const f = r();
  if (f < 0.5) file.frame = { mm: pick([1, 25.4, 1000]), yUp: false };
  else if (f < 0.7) file.frame = { yUp: false };
  else if (f < 0.8) file.frame = { mm: 10, yUp: true };
  else if (f < 0.85) file.frame = null;
  if (r() < 0.2) file.textures = [{ name: "t", image: new Uint8Array([1, 2]), mime: "image/png", size: 1 }];
  if (r() < 0.1) file.hiddenTags = ["hidden"];
  if (r() < 0.1) return { frame: { mm: 1, yUp: false }, ...file } as unknown as MeshFile;
  return file as unknown as MeshFile;
}

/** The file with a few things changed: a face cut short, a frame flipped, a matrix scrambled, a part's key dropped. */
function mutated(seed: number, file: MeshFile): MeshFile {
  const r = rng(seed * 17 + 3);
  const copy = structuredClone(file) as unknown as Record<string, any>;
  const parts: Record<string, any>[] = [...(copy.parts ?? [])];
  const visit = (n: Record<string, any> | undefined): void => {
    if (!n) return;
    parts.push(...(n.parts ?? []));
    for (const g of n.groups ?? []) visit(g);
    for (const i of n.instances ?? []) if (r() < 0.2) i.matrix = i.matrix.map((x: number) => x * -1.5);
  };
  if (copy.tree) {
    visit(copy.tree.top);
    for (const s of copy.tree.symbols) visit(s.content);
  }
  for (const p of parts) {
    if (r() < 0.2 && p.faces[0]) p.faces[0] = p.faces[0].slice(0, Math.floor(r() * p.faces[0].length));
    if (r() < 0.1) delete p.name;
  }
  if (r() < 0.3) copy.frame = copy.frame ? { ...copy.frame, yUp: !copy.frame.yUp } : { mm: 2, yUp: false };
  return copy as unknown as MeshFile;
}

// 1. made-up files, whole and mutated
const rounds = Number(process.env.SH3D_YUP_ROUNDS ?? 3000);
for (let seed = 1; seed <= rounds; seed++) {
  const file = madeUp(seed);
  compare(`made-up ${seed}`, file);
  compare(`made-up ${seed} mutated`, mutated(seed, file));
}
check(!firstDiff, `${(rounds * 2).toLocaleString("en")} made-up and mutated files turn the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// 2. the public models: 3DS and Collada samples, and the models inside the Sweet Home 3D homes
const root = process.env.SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples");
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}
/** A model's bytes as read.ts reads it for a piece: a 3DS z up, a Collada text, a KMZ; null for anything else. */
function modelFile(b: Uint8Array, name: string): MeshFile | null {
  try {
    if (b[0] === 0x4d && b[1] === 0x4d) return { ...parse3ds(b), frame: { mm: 1, yUp: false } };
    if (/\.zae$/i.test(name)) return parseZae(b);
    if (b[0] === 0x50 && b[1] === 0x4b) return [...unzip(b).keys()].some((p) => /\.dae$/i.test(p)) ? parseKmz(b) : null;
    const head = new TextDecoder().decode(b.subarray(0, 2000));
    if (/<COLLADA/i.test(head)) return parseCollada(new TextDecoder().decode(b));
  } catch {
    return null;
  }
  return null;
}
let models = 0;
let corners = 0;
let biggest: { file: MeshFile; corners: number } | null = null;
const take = (what: string, file: MeshFile | null): void => {
  if (!file) return;
  models++;
  let n = 0;
  for (const p of file.parts) for (const f of facesOf(p)) n += f.length / 3;
  corners += n;
  if (!biggest || n > biggest.corners) biggest = { file, corners: n };
  compare(what, file);
};
for (const path of [...listFiles(join(root, "3ds")), ...listFiles(join(root, "collada"))].filter((p) => /\.(3ds|dae|kmz|zae)$/i.test(p)).sort()) {
  take(path, modelFile(new Uint8Array(readFileSync(path)), path));
}
const sampleModels = models;
for (const home of listFiles(join(root, "sh3d")).filter((p) => /\.sh3d$/i.test(p)).sort()) {
  let entries: Map<string, () => Uint8Array>;
  try {
    entries = unzip(new Uint8Array(readFileSync(home)));
  } catch {
    continue;
  }
  for (const [name, read] of entries) {
    if (name === "Home" || name === "Home.xml" || name.endsWith("/")) continue;
    take(`${home} ${name}`, modelFile(read(), name));
  }
}
check(models > 0 && !firstDiff, `${models} public models (${sampleModels} 3DS and Collada samples, ${models - sampleModels} inside the homes; ${Math.round(corners).toLocaleString("en")} corners) turn the same${firstDiff ? `: ${firstDiff}` : ""}`);

// 3. timed on the largest, warm
if (biggest) {
  const { file, corners: n } = biggest as { file: MeshFile; corners: number };
  const best = (f: () => unknown): number => {
    let ms = Infinity;
    for (let k = 0; k < 5; k++) {
      const t = performance.now();
      f();
      ms = Math.min(ms, performance.now() - t);
    }
    return ms;
  };
  console.log(`     the largest public model (${Math.round(n).toLocaleString("en")} corners): read.ts ${best(() => yUpModelTs(flatOf(file))).toFixed(2)} ms, sh3d.wasm ${best(() => yUpModelInModule(flatOf(file), true)).toFixed(2)} ms`);
}

console.log(`\n${compared.toLocaleString("en")} files compared, ${handed} handed to the TypeScript`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
