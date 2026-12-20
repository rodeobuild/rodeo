// Checks dgn.wasm's V8 decoders (the Rust in ../rust/src/v8.rs and v8_helpers.rs) against the TypeScript to the bit: the
// revision and its zlib head (ops 40, 43, 44), the mesh records and faces (41, 55 to 58), the sheet headers (42, 59) and
// dgnV8.ts's pure helpers (50 to 54). Run from web/:
//   npx tsx packages/dgn/src/dgnV8Wasm.check.ts </dev/null
// Made-up inputs cover every case the code reads: every mesh style, matrix tag and list type, sheet paper names at the
// edges of the pattern, deflate streams cut short and damaged. The public V8 files under DGN_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/dgn, recursively) are read whole, cut short and with bytes changed. A
// hand-off to the TypeScript (HandedToTypeScript, from a damaged zlib stream) is counted, not a failure.
// Timings print at the end: the TypeScript and the module on the largest V8 file and on a big made-up mesh.

import { readFileSync, readdirSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankTextCount, cellNameOf, hasNamedCell, isDgnV8, loadCadkit, skippedKey, v8MeshesOf, type V8MeshesRead } from "./dgnV8.ts";
import { inflateZlibHead, readDgnV8Revision, revisionOfInflated } from "./dgnV8Header.ts";
import { headerOf, sheetHeadersOf } from "./dgnV8Sheet.ts";
import { facesOf, matrixTagOf, meshStyleOf, readV8MeshSurfaces, v8MeshReadOf, valuesOf, type V8MatrixList, type V8MeshElement } from "./dgnV8Mesh.ts";
import type { DxfEntity } from "@rodeo.build/dxf/read";
import { wasm } from "./wasm.ts";

const say = (s: string): void => {
  writeSync(1, `${s}\n`);
};

let failures = 0;
function check(ok: boolean, what: string): void {
  say(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the module is loaded first: a check that never loads it waits for it on every call
const wasmBytes = readFileSync(new URL("../dgn.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `dgn.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

// ---- the comparison --------------------------------------------------------------------------------------------------

let compared = 0;
let handed = 0;
const diffs: string[] = [];

type Out = { value: unknown } | { error: string };

/** Runs a TypeScript function (sync or async), giving its value or its error message. */
async function settle(f: () => unknown): Promise<Out> {
  try {
    return { value: await f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Compares operation `op` on `input` with the TypeScript `ts`, to the bit (differ); a hand-off to the TypeScript is counted. */
async function cmp(label: string, op: number, input: unknown, ts: () => unknown): Promise<void> {
  const t = await settle(ts);
  let r: Out;
  try {
    // operation 41 answers flat; v8MeshReadOf rebuilds the V8MeshRead the TypeScript returns
    r = { value: op === 41 ? v8MeshReadOf(wasm.strict(op, input)) : wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    r = { error: (e as Error).message };
  }
  compared++;
  const d = differ(r, t);
  if (d) {
    failures++;
    if (diffs.length < 20) diffs.push(`${label}: ${d}`);
  }
}

/** Ends a section: its check passes when none of its comparisons differed. */
function section(what: string, failuresBefore: number, comparedBefore: number): void {
  const n = compared - comparedBefore;
  const bad = failures - failuresBefore;
  check(bad === 0, `${what} (${n.toLocaleString("en")} compared${bad ? `, ${bad} differ` : ""})`);
  for (const d of diffs.splice(0)) say(`     first difference ${d}`);
}

// ---- made-up inputs -----------------------------------------------------------------------------------------------------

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

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const int = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

function randomBytes(r: () => number, n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(r() * 256);
  return b;
}

/** A compound-file header (the signature and zeros): recognised as one. */
function emptyCompound(): Uint8Array {
  const b = new Uint8Array(1024);
  b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  return b;
}

/** A matrix data element as the file holds it (dgnV8.check.ts's layout): 120 bytes, the values, 4 spare bytes. */
function matrixData(type: number, values: readonly number[]): Uint8Array {
  const width = type === 103 ? 8 : 4;
  const out = new Uint8Array(120 + values.length * width + 4);
  const v = new DataView(out.buffer);
  v.setUint32(104, values.length, true);
  values.forEach((x, i) => (width === 8 ? v.setFloat64(120 + i * 8, x, true) : v.setInt32(120 + i * 4, x, true)));
  return out;
}

/** Damages bytes the way a cut or a scramble does: sometimes truncated, sometimes with bytes flipped or padded. */
function mutate(r: () => number, b: Uint8Array): Uint8Array {
  const x = r();
  if (x < 0.15 && b.length > 0) return b.slice(0, int(r, 0, b.length - 1));
  if (x < 0.3) {
    const out = new Uint8Array(b.length + int(r, 1, 9));
    out.set(b);
    for (let i = b.length; i < out.length; i++) out[i] = Math.floor(r() * 256);
    return out;
  }
  if (x < 0.4 && b.length >= 124) {
    const out = b.slice();
    new DataView(out.buffer).setUint32(104, int(r, 0, 9), true);
    return out;
  }
  return b;
}

const PLANTED = [1374.99725, 874.99825, 1000 / 48, 1374.99725 + 0.0005, 874.99825 - 0.002, 1000 / 48 - 0.0009, NaN, Infinity, -Infinity, 1.5, 0];
const PAPERS = [
  "ANSI B (Cut Sheet)",
  "ARCH E1 (Final)",
  "ISO A4 (x)",
  "ANSI A (caf\xe9)",
  "ANSI A (\x80\x9f)",
  `ANSI B (${"x".repeat(40)})`,
  `ANSI B (${"x".repeat(41)})`,
  "ANSI  B (x)",
  "ANSI B (a\x01b)",
  "ANSI B ()",
  "ISO A4 (x",
  "xANSI C1 (y)",
  "ANSI B2 (a)ISO A1 (b)",
  "ARCH3 (z) ISO (q)",
];

/** A model header's inflated bytes: random, with doubles planted at 8-byte offsets and a paper name somewhere. */
function headerBytes(r: () => number): Uint8Array {
  const n = pick(r, [0, 8, 16, 100, 280, 284, 288, 300, 511, 1024, 1576, 1600]);
  const b = randomBytes(r, n);
  const v = new DataView(b.buffer);
  for (let k = int(r, 0, 4); k > 0 && n >= 8; k--) v.setFloat64(8 * int(r, 0, Math.floor(n / 8) - 1), pick(r, PLANTED), true);
  if (r() < 0.7) {
    const paper = Uint8Array.from(pick(r, PAPERS), (c) => c.charCodeAt(0));
    if (paper.length <= n) b.set(paper, int(r, 0, n - paper.length));
  }
  return b;
}

/** An entity tree as cadkit gives it (groups with children, texts with a value), for the helpers that read one. */
function entityTree(r: () => number, depth = 0): unknown[] {
  const n = int(r, 0, 3);
  return Array.from({ length: n }, () => entityNode(r, depth));
}
function entityNode(r: () => number, depth: number): Record<string, unknown> {
  if (depth < 3 && r() < 0.4) {
    return {
      kind: {
        type: "group",
        group_kind: pick(r, ["cell", "point string", "plain"]),
        name: pick(r, ["", "GFB2", "T06", null]),
        children: entityTree(r, depth + 1),
      },
    };
  }
  return { kind: { type: "text", value: pick(r, ["", " ", " ", "﻿", "\t\n", "x", " y ", " "]) } };
}

/** A mesh element as readV8MeshSurfaces gets them: a style and lists of { tag, type, bytes } (the TypeScript's shapes). */
function randomMesh(r: () => number): V8MeshElement {
  const style = pick(r, [1, 1, 1, 0, 2, null] as const);
  const lists: V8MatrixList[] = [];
  for (let k = int(r, 0, 4); k > 0; k--) {
    const tag = pick(r, [2, 1, null, 6, 3] as const);
    const type = pick(r, [103, 102] as const);
    const count = int(r, 0, 30);
    const values = Array.from({ length: count }, () => {
      if (type === 103) return r() < 0.05 ? pick(r, [NaN, Infinity] as const) : r() * 100 - 50;
      return r() < 0.3 ? 0 : int(r, -count - 2, count + 2);
    });
    lists.push({ tag, type, bytes: mutate(r, matrixData(type, values)) });
  }
  return { style, lists } as V8MeshElement;
}

// ---- the pure helpers -----------------------------------------------------------------------------------------------------

{
  const failuresBefore = failures;
  const comparedBefore = compared;
  const r = rng(11);
  for (let i = 0; i < 200; i++) {
    const n = pick(r, [0, 10, 511, 512, 513, 1024, 1536]);
    const b = randomBytes(r, n);
    if (r() < 0.4 && n >= 8) b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    await cmp(`isDgnV8 ${n}`, 50, b, () => isDgnV8(b));
  }
  await cmp("isDgnV8 empty compound", 50, emptyCompound(), () => isDgnV8(emptyCompound()));
  for (let i = 0; i < 300; i++) {
    const pairs: unknown[] = Array.from({ length: int(r, 0, 4) }, () => ({ code: pick(r, [1000, 1001, 0]), value: pick(r, ["", "GFB2", " ", "T06", "x"]) }));
    // the module gets the entity's own CADKIT_GROUP pairs (nothing when it has none), as the TypeScript reads them
    const entity = r() < 0.2 ? {} : { xdata: { CADKIT_GROUP: pairs } };
    const input = "xdata" in entity ? pairs : undefined;
    await cmp(`cellNameOf ${i}`, 51, input, () => cellNameOf(entity as unknown as DxfEntity));
  }
  const messages = ["dgn.type_36: left out", "dgn.type_0036", "dgn.type_", "dgn.type_36x", ":abc", "", "Some warning: details", "dgn.type_99999999999999999999", "dgn.type_7"];
  for (let i = 0; i < 200; i++) {
    const message = pick(r, messages);
    const code = pick(r, ["dgn.code", ""]);
    await cmp(`skippedKey ${message}|${code}`, 52, { message, code }, () => skippedKey({ message, code } as never));
  }
  for (let i = 0; i < 400; i++) {
    const tree = entityTree(r);
    await cmp(`hasNamedCell ${i}`, 53, tree, () => hasNamedCell(tree as never));
    await cmp(`blankTextCount ${i}`, 54, tree, () => blankTextCount(tree as never));
  }
  section("the pure helpers (isDgnV8, cellNameOf, skippedKey, hasNamedCell, blankTextCount)", failuresBefore, comparedBefore);
}

// ---- mesh records and faces -------------------------------------------------------------------------------------------------

{
  const failuresBefore = failures;
  const comparedBefore = compared;
  const r = rng(22);
  for (const n of [0, 50, 111, 112, 119, 120, 121, 200]) {
    for (let i = 0; i < 20; i++) {
      const b = randomBytes(r, n);
      await cmp(`meshStyleOf ${n}`, 55, b, () => meshStyleOf(b));
      await cmp(`matrixTagOf ${n}`, 56, b, () => matrixTagOf(b));
    }
  }
  for (let i = 0; i < 600; i++) {
    const type = pick(r, [102, 103, 101]);
    const count = int(r, 0, 6);
    const values = Array.from({ length: count }, () => (type === 103 ? (r() < 0.05 ? pick(r, [NaN, -0, Infinity] as const) : r() * 10 - 5) : int(r, -9, 9)));
    const bytes = mutate(r, matrixData(type, values));
    const list = { tag: 1, type, bytes } as unknown as V8MatrixList;
    await cmp(`valuesOf ${i}`, 57, { type, bytes }, () => valuesOf(list));
  }
  for (let i = 0; i < 600; i++) {
    const loops = Array.from({ length: int(r, 0, 12) }, () => (r() < 0.3 ? 0 : pick(r, [1, 2, 3, 4, -2, -5, 6, -1, 9, -9])));
    const coords = Array.from({ length: pick(r, [0, 3, 6, 9, 12, 5, 7]) }, () => (r() < 0.03 ? NaN : r() * 200 - 100));
    const upm = pick(r, [1, 1000, 0, -1, NaN, Infinity, 3.5, 25.4]);
    await cmp(`facesOf ${i}`, 58, { loops, coords, uorPerMaster: upm }, () => facesOf(loops, coords, upm));
  }
  for (let i = 0; i < 500; i++) {
    const meshes = Array.from({ length: int(r, 0, 4) }, () => randomMesh(r));
    const upm = pick(r, [1000, 1, 0, -1, NaN, Infinity, 25.4]);
    await cmp(`readV8MeshSurfaces ${i}`, 41, [meshes, upm], () => readV8MeshSurfaces(meshes, upm));
  }
  // made-up meshes whose coordinates include -0 and NaN (and infinities), loops with out-of-range and negative vertices
  for (let i = 0; i < 400; i++) {
    const coords = Array.from({ length: 3 * int(r, 1, 10) }, () => pick(r, [-0, 0, NaN, -Infinity, -1000, 1000, 0.5, -0.5, r() * 300 - 150] as number[]));
    const loops = Array.from({ length: int(r, 0, 16) }, () => (r() < 0.25 ? 0 : int(r, -12, 12)));
    const meshes: V8MeshElement[] = [{ style: 1, lists: [{ tag: 2, type: 103, bytes: matrixData(103, coords) }, { tag: 1, type: 102, bytes: matrixData(102, loops) }] } as unknown as V8MeshElement];
    if (r() < 0.3) meshes.push(randomMesh(r));
    const upm = pick(r, [1000, 1, -0, 25.4, NaN, 0] as number[]);
    await cmp(`readV8MeshSurfaces with -0 and NaN coordinates ${i}`, 41, [meshes, upm], () => readV8MeshSurfaces(meshes, upm));
  }
  section("mesh records, matrix values and faces (meshStyleOf, matrixTagOf, valuesOf, facesOf, readV8MeshSurfaces)", failuresBefore, comparedBefore);
}

// ---- sheet headers and the revision ------------------------------------------------------------------------------------------

{
  const failuresBefore = failures;
  const comparedBefore = compared;
  const r = rng(33);
  for (let i = 0; i < 500; i++) {
    const b = headerBytes(r);
    const storage = pick(r, ["#000001", "#12", "#000123"]);
    await cmp(`headerOf ${i}`, 59, [storage, b], () => headerOf(storage, b));
    await cmp(`revisionOfInflated ${i}`, 44, b, () => revisionOfInflated(b));
  }
  for (let i = 0; i < 300; i++) {
    const inflated = randomBytes(r, pick(r, [0, 100, 284, 288, 1576, 1700]));
    if (inflated.length >= 284) new DataView(inflated.buffer).setUint32(280, int(r, 0, 0xffffffff), true);
    const zlib = deflateSync(inflated, { level: pick(r, [0, 1, 6, 9] as const) });
    const variants: Uint8Array[] = [zlib, zlib.subarray(0, int(r, 0, zlib.length)), mutate(r, zlib)];
    const damaged = zlib.slice();
    if (damaged.length > 2) damaged[int(r, 0, 1)] ^= 0x55;
    variants.push(damaged);
    for (const z of variants) {
      const want = pick(r, [284, 284, int(r, 1, 300)]);
      await cmp(`inflateZlibHead ${i} ${want}`, 43, [z, want], () => inflateZlibHead(z, want));
    }
  }
  section("the revision's inflate, cut short and damaged (inflateZlibHead, revisionOfInflated, headerOf)", failuresBefore, comparedBefore);
}

// ---- the public V8 files -----------------------------------------------------------------------------------------------------

const samples = process.env.DGN_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "dgn");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const v8Files: { path: string; bytes: Uint8Array; size: number; meshes: V8MeshesRead | null }[] = [];
{
  const cad = await loadCadkit();
  const failuresBefore = failures;
  const comparedBefore = compared;
  let cuts = 0;
  let damage = 0;
  for (const path of walk(samples)) {
    const bytes = readFileSync(path);
    if (!isDgnV8(bytes)) continue;
    say(`file ${path.slice(samples.length + 1)} (${bytes.length.toLocaleString("en")} bytes)`);
    let meshes: V8MeshesRead | null = null;
    try {
      meshes = v8MeshesOf(cad, bytes);
    } catch {
      meshes = null;
    }
    v8Files.push({ path, bytes, size: bytes.length, meshes });
    await cmp(`readDgnV8Revision ${path}`, 40, bytes, () => readDgnV8Revision(bytes));
    await cmp(`sheetHeadersOf ${path}`, 42, bytes, () => sheetHeadersOf(bytes));
    if (meshes) await cmp(`readV8MeshSurfaces ${path}`, 41, [meshes.meshes, meshes.uorPerMaster], () => readV8MeshSurfaces(meshes.meshes, meshes.uorPerMaster));
    const r = rng(bytes.length);
    for (let k = 1; k <= 9; k++) {
      const cut = bytes.subarray(0, Math.floor((bytes.length * k) / 10));
      await cmp(`cut revision ${path} ${k}`, 40, cut, () => readDgnV8Revision(cut));
      await cmp(`cut sheets ${path} ${k}`, 42, cut, () => sheetHeadersOf(cut));
      cuts++;
    }
    for (let k = 0; k < 4; k++) {
      const scrambled = bytes.slice();
      for (let j = 0; j < 8; j++) scrambled[int(r, 0, scrambled.length - 1)] = Math.floor(r() * 256);
      await cmp(`damaged revision ${path} ${k}`, 40, scrambled, () => readDgnV8Revision(scrambled));
      await cmp(`damaged sheets ${path} ${k}`, 42, scrambled, () => sheetHeadersOf(scrambled));
      damage++;
    }
  }
  say(`${v8Files.length} V8 files, ${cuts} cut-short and ${damage} damaged copies`);
  section("the public V8 files, whole, cut short and damaged (revision, sheets, meshes)", failuresBefore, comparedBefore);
}

// ---- timings -----------------------------------------------------------------------------------------------------------------

check(wasm.inUse(), "the module is still in use after the comparisons");
check(handed < 50, `hand-offs to the TypeScript stay rare (${handed} counted)`);

async function timeAsync(f: () => unknown, runs: number): Promise<number> {
  await f();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) await f();
  return (performance.now() - t0) / runs;
}

{
  const largest = v8Files.reduce((a, b) => (b.size > a.size ? b : a), v8Files[0]);
  if (largest) {
    const { bytes } = largest;
    say(`timings on the largest V8 file, ${largest.path.slice(samples.length + 1)} (${bytes.length.toLocaleString("en")} bytes), warm`);
    const rev = [await timeAsync(() => readDgnV8Revision(bytes), 20), await timeAsync(() => wasm.strict(40, bytes), 20)];
    say(`  readDgnV8Revision  TypeScript ${rev[0].toFixed(3)} ms   module ${rev[1].toFixed(3)} ms`);
    const sheets = [await timeAsync(() => sheetHeadersOf(bytes), 5), await timeAsync(() => wasm.strict(42, bytes), 5)];
    say(`  sheetHeadersOf     TypeScript ${sheets[0].toFixed(3)} ms   module ${sheets[1].toFixed(3)} ms`);
    const withMeshes = v8Files.filter((f) => f.meshes && f.meshes.meshes.length > 0).reduce((a, b) => ((b.meshes?.meshes.length ?? 0) > (a.meshes?.meshes.length ?? 0) ? b : a), v8Files[0]);
    if (withMeshes?.meshes) {
      const m = withMeshes.meshes;
      const input = [m.meshes, m.uorPerMaster];
      const t = [
        await timeAsync(() => readV8MeshSurfaces(m.meshes, m.uorPerMaster), 20),
        await timeAsync(() => v8MeshReadOf(wasm.strict(41, input)), 20),
      ];
      say(`  readV8MeshSurfaces (${m.meshes.length} meshes) TypeScript ${t[0].toFixed(3)} ms   module ${t[1].toFixed(3)} ms`);
    }
  }

  // a big made-up mesh: a grid of 300 x 300 vertices, two triangles a cell (about 180,000 faces)
  const side = 300;
  const coords: number[] = [];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) coords.push(x * 1000, y * 1000, Math.sin(x * 0.1) * 500);
  const loops: number[] = [];
  const vertex = (x: number, y: number): number => y * side + x + 1;
  for (let y = 0; y < side - 1; y++)
    for (let x = 0; x < side - 1; x++) {
      loops.push(vertex(x, y), vertex(x + 1, y), vertex(x + 1, y + 1), 0);
      loops.push(vertex(x, y), vertex(x + 1, y + 1), vertex(x, y + 1), 0);
    }
  const big: V8MeshElement[] = [{ style: 1, lists: [{ tag: 2, type: 103, bytes: matrixData(103, coords) }, { tag: 1, type: 102, bytes: matrixData(102, loops) }] } as V8MeshElement];
  const input = [big, 1000];
  const same = differ(v8MeshReadOf(wasm.strict(41, input)), readV8MeshSurfaces(big, 1000));
  check(!same, "the big made-up mesh reads the same");
  const t = [await timeAsync(() => readV8MeshSurfaces(big, 1000), 5), await timeAsync(() => v8MeshReadOf(wasm.strict(41, input)), 5)];
  say(`  readV8MeshSurfaces (big made-up mesh, ${(loops.length / 4).toLocaleString("en")} faces) TypeScript ${t[0].toFixed(1)} ms   module ${t[1].toFixed(1)} ms`);
}

check(failures === 0, `dgnV8Wasm: ${compared.toLocaleString("en")} comparisons, ${handed} handed to the TypeScript, ${failures} differ`);
if (failures > 0) process.exitCode = 1;
