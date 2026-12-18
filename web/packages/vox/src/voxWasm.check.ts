// Checks vox.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/vox/src/voxWasm.check.ts </dev/null
// On the files vox.check.ts builds, on made-up MagicaVoxel files (versions 150 and 200, palettes or none, scene graphs
// with rotations, translations, groups, shapes, layers and hidden nodes, several models, unknown chunks, bad sizes and
// counts), each also cut short and scrambled, on VOX_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/vox),
// on a 256 cube with about a million voxels, timed, and with the module taken away again. Set VOX_WASM_ROUNDS for more
// made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure vox.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, type MeshModel, faceCount } from "@rodeo.build/format";
import { readVox as readVoxTs } from "./read.ts";
import { modelOf, readVox } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../vox.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `vox.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and vox.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string, merge = true): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  const input = merge ? [file, name] : [file, name, merge];
  return { ts: run(() => readVoxTs(file, name, undefined, merge)), rust: run(() => modelOf(wasm.strict(merge ? 0 : 1, input))) };
}

let compared = 0;
let firstDiff = "";
let fails = 0;
function compare(file: Uint8Array, name: string, merge = true): void {
  const { ts, rust } = both(file, name, merge);
  compared++;
  const d = differ(rust, ts);
  if (d) {
    fails++;
    if (!firstDiff) firstDiff = `${d}\n     in ${file.length} bytes, merge ${merge}`;
  }
}

// ---- builders (as vox.check.ts builds its files) ------------------------------------------------------------------

const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const str = (s: string) => [...u32(s.length), ...new TextEncoder().encode(s)];
const dict = (pairs: [string, string][]) => [...u32(pairs.length), ...pairs.flatMap(([k, v]) => [...str(k), ...str(v)])];
const chunk = (id: string, content: number[], children: number[] = []) => [...new TextEncoder().encode(id), ...u32(content.length), ...u32(children.length), ...content, ...children];
const size = (x: number, y: number, z: number) => chunk("SIZE", [...u32(x), ...u32(y), ...u32(z)]);
const xyzi = (voxels: [number, number, number, number][], claim = voxels.length) => chunk("XYZI", [...u32(claim), ...voxels.flat()]);
const rgba = (entries: [number, number, number][]) => {
  const c: number[] = [];
  for (let i = 0; i < 256; i++) {
    const e = entries[i] ?? [0, 0, 0];
    c.push(e[0], e[1], e[2], 255);
  }
  return chunk("RGBA", c);
};
const vox = (version: number, main: number[][]) => new Uint8Array([...new TextEncoder().encode("VOX "), ...u32(version), ...chunk("MAIN", [], main.flat())]);
const block = (): [number, number, number, number][] => {
  const out: [number, number, number, number][] = [];
  for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) for (let z = 0; z < 2; z++) out.push([x, y, z, 1]);
  return out;
};
const nTRN = (id: number, child: number, layer: number, attrs: [string, string][], frames: [string, string][][]) =>
  chunk("nTRN", [...u32(id), ...dict(attrs), ...u32(child), ...u32(-1 >>> 0), ...u32(layer), ...u32(frames.length), ...frames.flatMap((f) => dict(f))]);
const nGRP = (id: number, kids: number[]) => chunk("nGRP", [...u32(id), ...dict([]), ...u32(kids.length), ...kids.flatMap((k) => u32(k))]);
const nSHP = (id: number, models: number[]) => chunk("nSHP", [...u32(id), ...dict([]), ...u32(models.length), ...models.flatMap((m) => [...u32(m), ...dict([])])]);
const LAYR = (id: number, hidden: boolean) => chunk("LAYR", [...u32(id), ...dict(hidden ? [["_hidden", "1"]] : []), ...u32(-1 >>> 0)]);
const MATL = (type: string) => chunk("MATL", [...u32(1), ...dict([["_type", type]])]);

// the files vox.check.ts builds
const V_BLOCK = (): Uint8Array => vox(150, [size(2, 2, 2), xyzi(block())]);
const FIXED: Uint8Array[] = [];
FIXED.push(V_BLOCK());
FIXED.push(vox(150, [size(2, 2, 2), xyzi(block().map(([x, y, z]) => [x, y, z, x === 0 ? 1 : 2] as [number, number, number, number]))]));
{
  const palette: [number, number, number][] = [];
  palette[4] = [255, 0, 0];
  FIXED.push(vox(150, [size(1, 1, 1), xyzi([[0, 0, 0, 5]]), rgba(palette)]));
}
FIXED.push(vox(200, [size(2, 2, 2), xyzi(block()), nTRN(0, 1, 0, [], [[["_t", "5 0 0"]]]), nSHP(1, [0])]));
{
  const model = [size(1, 1, 1), xyzi([[0, 0, 0, 1]])];
  FIXED.push(
    vox(200, [
      ...model,
      ...model,
      ...model,
      nTRN(0, 1, 0, [], [[]]),
      nGRP(1, [2, 4, 6]),
      nTRN(2, 3, 0, [], [[["_t", "0 0 0"]]]),
      nSHP(3, [0]),
      nTRN(4, 5, 0, [["_hidden", "1"]], [[["_t", "10 0 0"]]]),
      nSHP(5, [1]),
      nTRN(6, 7, 1, [], [[["_t", "20 0 0"]]]),
      nSHP(7, [2]),
      LAYR(1, true),
      MATL("_metal"),
    ]),
  );
}
// the errors vox.check.ts raises
FIXED.push(new TextEncoder().encode("PLY file header text here"));
FIXED.push(vox(151, [size(1, 1, 1), xyzi([[0, 0, 0, 1]])]));
FIXED.push(vox(150, []));
FIXED.push(new Uint8Array([...new TextEncoder().encode("VOX "), ...u32(150)]));
FIXED.push(vox(150, [xyzi([[0, 0, 0, 1]])]));
FIXED.push(vox(150, [size(1, 1, 1), xyzi([[0, 0, 0, 1]], 3)]));
FIXED.push(vox(150, [size(1, 1, 1), xyzi([[0, 0, 0, 1]]), chunk("MATT", [...u32(0), ...u32(2), ...u32(0)]), chunk("ZZZZ", [1, 2, 3])]));
FIXED.push(vox(200, [size(1, 1, 1), xyzi([[0, 0, 0, 1]]), nSHP(0, [3])]));
for (const f of FIXED) {
  compare(f, "fixed");
  compare(f, "fixed", false);
}
check(!firstDiff && fails === 0, `the check's own ${FIXED.length} files read the same, merged and unmerged${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
fails = 0;

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 3291;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;

/** a MagicaVoxel file made up at random: most are sound, some carry an unusual field */
function madeUp(): Uint8Array {
  const version = rand() < 0.02 ? pick([151, 0, -1]) : rand() < 0.4 ? 150 : 200;
  const main: number[][] = [];
  const nModels = 1 + int(4);
  const dims: [number, number, number][] = [];
  for (let m = 0; m < nModels; m++) {
    const d: [number, number, number] = [1 + int(12), 1 + int(12), 1 + int(12)];
    dims.push(d);
    main.push(size(...d));
    const nv = int(60);
    const voxels: [number, number, number, number][] = [];
    for (let v = 0; v < nv; v++) {
      const x = int(d[0] + 2) - (rand() < 0.1 ? 1 : 0);
      const y = int(d[1]);
      const z = int(d[2]);
      voxels.push([x, y, z, rand() < 0.05 ? 0 : 1 + int(255)]);
    }
    // a voxel list can name more than it holds, with the count cut short or grown
    const claim = rand() < 0.04 ? nv + 1 + int(6) : nv;
    main.push(xyzi(voxels, claim));
  }
  if (version === 150 && rand() < 0.2) main.push(chunk("MATT", [...u32(0), ...u32(pick([0, 1, 2, 3, 4])), ...u32(0)]));
  if (rand() < 0.5) {
    const entries: [number, number, number][] = [];
    for (let i = 0; i < 256; i++) entries[i] = [int(256), int(256), int(256)];
    main.push(rgba(entries));
  }
  if (rand() < 0.2) main.push(chunk(pick(["NOTE", "rOBJ", "rCAM", "IMAP", "ZZZZ", " ABC", "\0\0\0\0"]), [1, 2, 3, 4]));
  if (rand() < 0.2) main.push(chunk("PACK", [...u32(1 + int(3))]));
  if (rand() < 0.3) main.push(MATL(pick(["_diffuse", "_metal", "_glass", "_emit", "", "_plastic"])));
  if (rand() < 0.2) main.push(LAYR(int(3), rand() < 0.5));
  if (version === 200 && rand() < 0.85) {
    // a scene graph: node 0 at the root, groups, transforms with rotation and translation, shapes of the models
    let nextId = 1;
    const rot = () => pick([0, 4, 9, 16, 17, 20, 34, 36, 37, 49, 50, 65, 66, 96, 127, 255]);
    const trans = () => `${int(9) - 4} ${int(9) - 4} ${int(5) - 2}`;
    const build = (depth: number, id: number): void => {
      const r = rand();
      if (depth > 3 || r < 0.35) {
        main.push(nSHP(id, [int(nModels + (rand() < 0.05 ? 2 : 0))]));
      } else if (r < 0.7) {
        const child = rand() < 0.05 ? 900 + int(5) : nextId++;
        const frame: [string, string][] = [];
        if (rand() < 0.8) frame.push(["_r", String(rot())]);
        if (rand() < 0.8) frame.push(["_t", trans()]);
        if (rand() < 0.05) frame.push(["_t", " 1  2 3 "]);
        const attrs: [string, string][] = rand() < 0.15 ? [["_hidden", "1"]] : [];
        main.push(nTRN(id, child, int(3), attrs, rand() < 0.1 ? [] : [frame, ...(rand() < 0.1 ? [[["_t", "9 9 9"]]] : [])] as [string, string][][]));
        if (child < 900) build(depth + 1, child);
      } else {
        const n = 1 + int(3);
        const kids: number[] = [];
        for (let i = 0; i < n; i++) kids.push(nextId++);
        main.push(nGRP(id, kids));
        for (const k of kids) build(depth + 1, k);
      }
    };
    build(0, 0);
  }
  const body = [...new TextEncoder().encode("VOX "), ...u32(version), ...chunk("MAIN", [], main.flat())];
  return new Uint8Array(body);
}

/** a made-up file, cut short, or with bytes changed, or left as it is */
function mutate(file: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.3) return file;
  if (r < 0.6) return file.slice(0, int(file.length + 1));
  const out = file.slice();
  const n = 1 + int(4);
  for (let i = 0; i < n; i++) out[int(out.length)] = pick([0, 255, int(256), 0x80]);
  return out;
}

const rounds = Number(process.env.VOX_WASM_ROUNDS ?? 1);
for (let k = 0; k < 2000 * rounds; k++) {
  const f = madeUp();
  compare(f, pick(["model", "", "日本 part", "a b"]), rand() < 0.8);
  compare(mutate(f), "mutated", rand() < 0.8);
}
check(fails === 0, `${(2000 * rounds).toLocaleString("en")} made-up files, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
fails = 0;

// ---- samples ------------------------------------------------------------------------------------------------------

const root = process.env.VOX_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/vox`;
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : n.endsWith(".vox") ? [p] : [];
  });
if (existsSync(root)) {
  const files = walk(root).sort();
  for (const f of files) {
    const data = readFileSync(f);
    compare(data, f.split("/").pop()!);
    compare(data, f.split("/").pop()!, false);
  }
  check(fails === 0, `${files.length} samples read the same, merged and unmerged${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no VOX sample folder; samples not compared");
firstDiff = "";
fails = 0;

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  // a 256 cube: a ball of radius 110 with about a third of its cells filled, in 16 colours, and a second model beside it
  const voxels: [number, number, number, number][] = [];
  let s = 77;
  const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296;
  for (let x = 0; x < 256; x++)
    for (let y = 0; y < 256; y++)
      for (let z = 0; z < 256; z++) {
        const dx = x - 128;
        const dy = y - 128;
        const dz = z - 128;
        if (dx * dx + dy * dy + dz * dz < 110 * 110 && rnd() < 0.33) voxels.push([x, y, z, 1 + int(16)]);
      }
  const big = vox(200, [size(256, 256, 256), xyzi(voxels), nTRN(0, 1, 0, [], [[["_t", "0 0 0"]]]), nSHP(1, [0])]);
  let t = performance.now();
  const ts = readVoxTs(big, "big") as MeshModel;
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = readVox(big, "big");
  const rustMs = performance.now() - t;
  const faces = ts.parts.reduce((a, p) => a + faceCount(p), 0);
  check(differ(rust, ts) === "", `a 256 cube of ${voxels.length.toLocaleString("en")} voxels (${faces.toLocaleString("en")} triangles) reads the same: TypeScript ${tsMs.toFixed(0)} ms, vox.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- modelOf (operation 2) on the raw answers of made-up files (operation 0), and on made-up raw rectangles ----------

{
  const { modelOfTs } = await import("./index.ts");
  let raws = 0;
  let mismatches = 0;
  let faces = 0;
  for (let i = 0; i < 1500; i++) {
    const file = i % 3 === 0 ? V_BLOCK() : madeUp();
    let raw: unknown;
    try {
      raw = wasm.strict(0, [file, "m"]);
    } catch {
      continue; // a file the reader refuses has no raw answer
    }
    const a = modelOfTs(raw);
    if (differ(wasm.strict(2, raw), a) !== "") mismatches++;
    raws++;
    faces += a.parts.reduce((s, p) => s + faceCount(p), 0);
  }
  // made-up rectangles: a part per index, every axis, the sign of the direction, and a few with no rectangle at all
  const synthetic = (): unknown => {
    const nParts = int(5);
    const parts = Array.from({ length: nParts }, (_, i) => ({ name: `p${i}`, color: rand() < 0.5 ? [int(256), int(256), int(256), 255] : undefined }));
    const rows: number[] = [];
    const count = int(40);
    for (let r = 0; r < count && nParts; r++) rows.push(int(nParts), int(3), rand() < 0.5 ? -1 : 1, Math.round(rand() * 20), Math.round(rand() * 20), Math.round(rand() * 20), 1 + Math.round(rand() * 9), 1 + Math.round(rand() * 9));
    const warnings = rand() < 0.3 ? ["w"] : undefined;
    return { parts, rects: new Float64Array(rows), skipped: { a: 1 }, frame: { mm: 1, yUp: false }, ...(warnings ? { warnings } : {}) };
  };
  for (let i = 0; i < 2000; i++) {
    const raw = synthetic();
    if (differ(wasm.strict(2, raw), modelOfTs(raw)) !== "") mismatches++;
    raws++;
  }
  check(mismatches === 0, `modelOf: ${raws.toLocaleString("en")} raw models (${faces.toLocaleString("en")} triangles of the made-up files), the module as modelOfTs (${mismatches} mismatches)`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const probe = V_BLOCK();
check(wasm.call(0, [probe, "x"]) === NO_WASM && differ(readVox(probe, "x"), readVoxTs(probe, "x")) === "", "with no module, readVox is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
