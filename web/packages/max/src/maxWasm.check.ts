// Checks max.wasm (the Rust in ../rust) against the TypeScript reader: readMax (the scene as its parts), scanMax (what the
// streams hold) and maxRelease (the release a summary names), the same result or the same error, to the bit. Run from web/:
//   npx tsx packages/max/src/maxWasm.check.ts </dev/null
// On the scenes max.check.ts builds, made-up scenes (streams left out, the Scene damaged, cut short, bytes changed or a
// window removed), made-up summary streams, every .max file under MAX_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/max), and the largest readable sample timed alone. A HandedToTypeScript from the
// module hands the file to the TypeScript: it is counted as a fallback, not compared. `npx tsx scripts/rust.ts check`
// makes sure max.wasm was built from the Rust as it is.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM, faceCount } from "@rodeo.build/format";
import { readMax as readMaxTs, scanMax as scanMaxTs, maxRelease as maxReleaseTs } from "./read.ts";
import { readMax, scanMax, maxRelease, wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../max.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `max.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let rnd = 4242;
const rand = (): number => (rnd = (Math.imul(rnd, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

let compared = 0;
let fallbacks = 0;
let diffs = 0;
let firstDiff = "";

/** the TypeScript's value or error, and the module's: a trap counts as a difference, never as a fallback */
function both(ts: () => unknown, op: number, input: unknown[]): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { value: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      if (e instanceof HandedToTypeScript) return { handed: true };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(ts), rust: run(() => wasm.strict(op, input)) };
}

function compare(label: string, ts: () => unknown, op: number, input: unknown[]): void {
  const { ts: a, rust: b } = both(ts, op, input);
  compared++;
  if ((b as { handed?: boolean }).handed) {
    fallbacks++;
    return;
  }
  const d = differ(b, a);
  if (d) {
    diffs++;
    if (!firstDiff) firstDiff = `${d} (${label})`;
  }
}

function sectionDone(label: string, started: number): void {
  check(diffs === 0, `${label} read the same${diffs ? ` (${diffs} differ; first: ${firstDiff})` : ""}`);
  console.log(`    ${((performance.now() - started) / 1000).toFixed(1)} s`);
  diffs = 0;
  firstDiff = "";
}

// --- byte writers ---------------------------------------------------------------------------------------------

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const u32b = (n: number): Uint8Array => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const f32b = (...xs: number[]): Uint8Array => {
  const b = new Uint8Array(xs.length * 4);
  const v = new DataView(b.buffer);
  xs.forEach((x, i) => v.setFloat32(i * 4, x, true));
  return b;
};
const utf16b = (s: string): Uint8Array => {
  const b = new Uint8Array((s.length + 1) * 2);
  for (let i = 0; i < s.length; i++) new DataView(b.buffer).setUint16(i * 2, s.charCodeAt(i), true);
  return b;
};

/** A primitive chunk: type, signed size counting the 6-byte header, payload. */
function prim(type: number, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(6 + payload.length);
  const v = new DataView(b.buffer);
  v.setUint16(0, type, true);
  v.setInt32(2, 6 + payload.length, true);
  b.set(payload, 6);
  return b;
}

/** A container chunk: the negative size marks it; `wide` uses the 64-bit size form (size 0, then a signed 8-byte size). */
function container(type: number, kids: Uint8Array[], wide = false): Uint8Array {
  const body = concat(kids);
  if (!wide) {
    const total = 6 + body.length;
    const b = new Uint8Array(total);
    const v = new DataView(b.buffer);
    v.setUint16(0, type, true);
    v.setUint32(2, (total | 0x80000000) >>> 0, true); // the sign bit marks a container
    b.set(body, 6);
    return b;
  }
  const total = 14 + body.length;
  const b = new Uint8Array(total);
  const v = new DataView(b.buffer);
  v.setUint16(0, type, true);
  v.setInt32(2, 0, true);
  v.setBigUint64(6, BigInt(total) | (1n << 63n), true); // the sign bit marks a container
  b.set(body, 14);
  return b;
}

/** A class-table entry: a container of 0x2060 (dll, combined id, superclass) and 0x2042 (name). */
function classEntry(dll: number, id: bigint, sup: number, name: string): Uint8Array {
  const rec = new Uint8Array(16);
  const v = new DataView(rec.buffer);
  v.setInt32(0, dll, true);
  v.setBigUint64(4, id, true);
  v.setUint32(12, sup, true);
  return container(0x2040, [prim(0x2060, rec), prim(0x2042, utf16b(name))]);
}

// --- a minimal compound file writer (version 3, 512-byte sectors, no mini stream) -----------------------------

const END = 0xfffffffe, NONE = 0xffffffff, FATSECT = 0xfffffffd;
function buildCfb(streams: [string, Uint8Array][]): Uint8Array {
  const SECT = 512;
  const dirEntries = 1 + streams.length;
  const dirSectors = Math.ceil(dirEntries / 4);
  const streamSectors = streams.map(([, d]) => Math.max(1, Math.ceil(d.length / SECT)));
  const total = 1 + 1 + dirSectors + streamSectors.reduce((a, b) => a + b, 0); // FAT, dir, streams
  const fatSectors = Math.ceil(total / (SECT / 4));
  // layout: sector 0 .. fatSectors-1 = FAT, then the directory, then each stream
  const dirStart = fatSectors;
  let next = dirStart + dirSectors;
  const starts: number[] = [];
  for (const n of streamSectors) { starts.push(next); next += n; }
  const sectorTotal = next;
  const out = new Uint8Array(SECT * (1 + sectorTotal));
  const v = new DataView(out.buffer);
  // header
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  v.setUint16(0x18, 0x3e, true); v.setUint16(0x1a, 3, true); v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true); v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, fatSectors, true); v.setUint32(0x30, dirStart, true);
  v.setUint32(0x38, 0, true); v.setUint32(0x3c, END, true); v.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, i < fatSectors ? i : NONE, true);
  // FAT
  const fat = new Uint32Array(fatSectors * (SECT / 4)).fill(NONE);
  for (let i = 0; i < fatSectors; i++) fat[i] = FATSECT;
  const chain = (from: number, count: number) => { for (let i = 0; i < count; i++) fat[from + i] = i + 1 < count ? from + i + 1 : END; };
  chain(dirStart, dirSectors);
  streams.forEach((_, i) => chain(starts[i], streamSectors[i]));
  fat.forEach((n, i) => v.setUint32(SECT + i * 4, n, true));
  // directory: root, then streams as a right-linked list under the root
  const dir = new Uint8Array(dirSectors * SECT);
  const dv = new DataView(dir.buffer);
  for (let e = 0; e < dirSectors * 4; e++) {
    const at = e * 128;
    dv.setUint32(at + 0x44, NONE, true); dv.setUint32(at + 0x48, NONE, true); dv.setUint32(at + 0x4c, NONE, true);
  }
  const entry = (e: number, name: string, type: number, child: number, right: number, start: number, size: number) => {
    const at = e * 128;
    const nb = utf16b(name);
    dir.set(nb, at);
    dv.setUint16(at + 0x40, nb.length, true);
    dir[at + 0x42] = type; dir[at + 0x43] = 1;
    dv.setUint32(at + 0x44, NONE, true); dv.setUint32(at + 0x48, right, true); dv.setUint32(at + 0x4c, child, true);
    dv.setUint32(at + 0x74, start, true); dv.setUint32(at + 0x78, size, true);
  };
  entry(0, "Root Entry", 5, streams.length ? 1 : NONE, NONE, END, 0);
  streams.forEach(([name, d], i) => entry(i + 1, name, 2, NONE, i + 1 < streams.length ? i + 2 : NONE, starts[i], d.length));
  out.set(dir, (dirStart + 1) * SECT);
  streams.forEach(([, d], i) => out.set(d, (starts[i] + 1) * SECT));
  return out;
}

// --- the scene -----------------------------------------------------------------------------------------------

const NODE = 1n, MESH = 0xe44f10b3n, POLY = 0x192f60981bf8338dn, DERIVED = 0x405f22f529263a68n;
const classTable = [
  classEntry(-1, NODE, 1, "Node"), // 0
  classEntry(-1, MESH, 0x10, "Editable Mesh"), // 1
  classEntry(-1, POLY, 0x10, "Editable Poly"), // 2
  classEntry(-1, DERIVED, 0x10, "Object-space wrapper"), // 3 (the wrapper's chunk type is 0x2032, not this index)
  classEntry(-1, 0x77566f65081f1dfcn, 0x10, "Plane"), // 4
  classEntry(-1, 0x7f9e00001017n, 0x810, "Bevel"), // 5
  classEntry(-1, 2n, 1, "RootNode"), // 6
];
const cdir3 = concat(classTable);

/** A node: parent (scene index), name, translation, object reference in slot 1, optional controller in slot 0 and material in slot 3. */
function node(parent: number, name: string, t: number[], object: number | null, controller: number | null = null, material: number | null = null): Uint8Array {
  const keyed = [] as Uint8Array[];
  if (controller !== null) keyed.push(u32b(0), u32b(controller));
  if (object !== null) keyed.push(u32b(1), u32b(object));
  if (material !== null) keyed.push(u32b(3), u32b(material));
  const header = u32b(0);
  const kv = concat([header, ...keyed]);
  return container(0x0000, [
    prim(0x0960, concat([u32b(parent), u32b(0)])),
    prim(0x0962, utf16b(name)),
    prim(0x096a, f32b(...t)),
    prim(0x096b, f32b(0, 0, 0, 1)),
    prim(0x096c, f32b(1, 1, 1)),
    prim(0x2035, kv),
  ]);
}

/** The scene list, in order. Scene index 2 is an Editable Mesh with a 64-bit size form, 4 vertices and 2 triangles. */
function sceneKids(opts: { badMeshIndex?: boolean; cycle?: boolean } = {}): Uint8Array[] {
  // class index 1 is the Editable Mesh; a face record is 20 bytes: three indices, smoothing, flags
  const mesh = container(1, [container(0x08fe, [
    prim(0x0914, concat([u32b(4), f32b(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0)])),
    prim(0x0912, concat([u32b(2),
      u32b(0), u32b(1), u32b(2), u32b(0), u32b(0), // face 0: 0 1 2, smoothing 0, flags 0
      u32b(0), u32b(2), u32b(3), u32b(0), u32b(0)])), // face 1: 0 2 3
  ], true)]);
  const badMesh = opts.badMeshIndex ? concat([u32b(1), u32b(0), u32b(1), u32b(9), u32b(0), u32b(0)]) : null;
  const meshWithBad = badMesh ? container(1, [container(0x08fe, [
    prim(0x0914, concat([u32b(3), f32b(0, 0, 0, 1, 0, 0, 0, 1, 0)])),
    prim(0x0912, badMesh),
  ])]) : mesh;
  // class index 2 is the Editable Poly
  const poly = container(2, [container(0x08fe, [
    prim(0x0100, concat([u32b(4), u32b(10), f32b(0, 0, 0), u32b(11), f32b(1, 0, 0), u32b(12), f32b(1, 1, 0), u32b(13), f32b(0, 1, 0)])),
    container(0x0118, [
      prim(0x0110, concat([u32b(4), u32b(10), u32b(11), u32b(12), u32b(13)])),
      prim(0x0130, new Uint8Array([2, 0])),
    ]),
  ])]);
  // a derived wrapper has the fixed chunk type 0x2032: its positional references are the modifier then the base
  const wrapper = container(0x2032, [prim(0x2034, concat([u32b(7), u32b(2)]))]);
  return [
    prim(0x0006, u32b(0)), // 0: the RootNode (class index 6): not a node
    node(0, "Box", [10, 0, 0], 2, 0), // 1: a node on the Editable Mesh (scene index 2), with a controller in slot 0
    meshWithBad, // 2
    node(0, "Poly", [0, 5, 0], 4), // 3
    poly, // 4
    node(0, "Wrapper", [0, 0, 0], 6), // 5
    wrapper, // 6: a derived object: modifier at 7, base mesh at 2 (the last reference)
    prim(0x0005, u32b(0)), // 7: the Bevel modifier, counted in skipped
    node(0, "Light", [0, 0, 0], 9), // 8
    prim(0x0004, u32b(0)), // 9: a Plane primitive, counted in skipped
    node(0, "Empty", [0, 0, 0], null), // 10: a node with no object
    ...(opts.cycle ? [node(12, "CycleA", [0, 0, 0], 2), node(11, "CycleB", [0, 0, 0], 2)] : []), // 11 and 12: each the other's parent
  ];
}

function sceneTop(opts: Parameters<typeof sceneKids>[0] = {}): Uint8Array {
  return container(0x200e, sceneKids(opts));
}


const dllDir = prim(0x21c0, u32b(10)); // a version header only
const summary = concat([new Uint8Array(48), utf16b("General"), new Uint8Array(4), utf16b("3ds max Version: 9.0")]);
const summary14 = concat([new Uint8Array(48), utf16b("3ds Max "), utf16b(": 14.00")]);

// ---- made-up scenes -----------------------------------------------------------------------------------------------------

function makeScene(): Uint8Array {
  const opts = { badMeshIndex: rand() < 0.2, cycle: rand() < 0.1 };
  const streams: [string, Uint8Array][] = [];
  if (rand() < 0.9) streams.push(["Scene", rand() < 0.9 ? sceneTop(opts) : container(0x200e, [container(0x0000, [prim(0x0001, u32b(int(9)))], true)])]);
  if (rand() < 0.9) streams.push(["ClassDirectory3", cdir3]);
  if (rand() < 0.5) streams.push(["DllDirectory", dllDir]);
  if (rand() < 0.5) streams.push(["\x05DocumentSummaryInformation", pick([summary, summary14])]);
  if (rand() < 0.1) streams.push(["Extra", new Uint8Array(int(64))]);
  return buildCfb(streams);
}

/** the same bytes cut short, with bytes changed, with a window removed */
function damage(file: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.3) return file.slice(0, int(file.length));
  if (r < 0.7) {
    const out = file.slice();
    for (let k = 0, m = 1 + int(12); k < m; k++) out[int(out.length)] = int(256);
    return out;
  }
  if (r < 0.85) {
    const out = file.slice();
    out[int(Math.min(out.length, 600))] = pick([0, 0x66, 0x4f, 0x80, 0x20, 0x2e, 0xff]);
    return out;
  }
  const at = int(file.length);
  const len = 1 + int(Math.min(4000, file.length - at));
  return new Uint8Array([...file.subarray(0, at), ...file.subarray(at + len)]);
}

/** a summary stream: a release string in various forms, with padding and odd code units */
function makeSummary(): Uint8Array {
  const pieces = ["General", "3ds max Version: 9.0", "3ds Max : 14.00", "3ds Max ", ": 2016", "", "x", "3ds Max Version: 18.0", "\uD800", "é", "3ds Max: 7.00"];
  const parts: Uint8Array[] = [new Uint8Array(int(64))];
  for (let i = 0, n = 1 + int(4); i < n; i++) {
    parts.push(utf16b(pick(pieces)));
    parts.push(new Uint8Array(int(6)));
  }
  return concat(parts);
}

const FILES = Number(process.env.MAX_WASM_FILES ?? 1500);
{
  const started = performance.now();
  let made = 0;
  let madeOk = 0;
  let madeRefused = 0;
  for (let k = 0; k < FILES; k++) {
    const scene = makeScene();
    made++;
    compare(`made-up scene ${k}`, () => readMaxTs(scene, "made.max"), 0, [scene, "made.max"]);
    compare(`made-up scene ${k} scan`, () => scanMaxTs(scene), 1, [scene]);
    try {
      readMaxTs(scene, "made.max");
      madeOk++;
    } catch {
      madeRefused++;
    }
    const d = damage(scene);
    compare(`damaged scene ${k}`, () => readMaxTs(d, "damaged.max"), 0, [d, "damaged.max"]);
    compare(`damaged scene ${k} scan`, () => scanMaxTs(d), 1, [d]);
    const s = makeSummary();
    compare(`summary ${k}`, () => maxReleaseTs(s), 2, [s]);
  }
  console.log(`  made-up scenes, whole and damaged, with summaries: ${(made * 5).toLocaleString("en")} compared in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  console.log(`    whole made-up scenes: ${madeOk} read, ${madeRefused} refused (both readers say so)`);
  sectionDone("made-up scenes", started);
}

// ---- the scenes max.check.ts builds -------------------------------------------------------------------------------------

{
  const started = performance.now();
  const kinds: Array<[string, Parameters<typeof sceneKids>[0]]> = [
    ["plain", {}],
    ["bad mesh index", { badMeshIndex: true }],
    ["cycle", { cycle: true }],
  ];
  for (const [label, opts] of kinds) {
    const scene = buildCfb([["Scene", sceneTop(opts)], ["ClassDirectory3", cdir3], ["DllDirectory", dllDir], ["\x05DocumentSummaryInformation", summary]]);
    compare(`scene ${label}`, () => readMaxTs(scene, "built.max"), 0, [scene, "built.max"]);
    compare(`scene ${label} scan`, () => scanMaxTs(scene), 1, [scene]);
    compare(`scene ${label} release`, () => maxReleaseTs(summary14), 2, [summary14]);
  }
  sectionDone("the built scenes", started);
}

// ---- samples -----------------------------------------------------------------------------------------------------------

const SAMPLES = process.env.MAX_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/max`;
const found: string[] = [];
const readable: string[] = [];
if (existsSync(SAMPLES)) {
  const walk = (d: string): void => {
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.max$/i.test(e)) found.push(p);
    }
  };
  walk(SAMPLES);
}
{
  const started = performance.now();
  for (const p of found) {
    const file = new Uint8Array(readFileSync(p));
    compare(`sample ${p}`, () => readMaxTs(file, p), 0, [file, p]);
    compare(`sample ${p} scan`, () => scanMaxTs(file), 1, [file]);
    let outcome: string;
    try {
      const m = readMaxTs(file, p);
      readable.push(p);
      outcome = `${m.parts.length} parts, ${m.parts.reduce((n, x) => n + faceCount(x), 0)} triangles`;
    } catch (e) {
      outcome = `refused: ${(e as Error).message}`;
    }
    console.log(`    ${p.slice(SAMPLES.length + 1)}: ${outcome}`);
  }
  check(diffs === 0, `${found.length} samples read the same${diffs ? ` (${diffs} differ; first: ${firstDiff})` : ""}`);
  console.log(`    ${((performance.now() - started) / 1000).toFixed(1)} s`);
  diffs = 0;
  firstDiff = "";
}
if (!found.length) console.log("no .max samples found; samples not compared");

// the largest readable sample, each reader alone
const bigSample = readable.map((p) => ({ p, size: statSync(p).size })).sort((a, b) => b.size - a.size)[0];
if (bigSample) {
  const file = new Uint8Array(readFileSync(bigSample.p));
  let t = performance.now();
  const ts = readMaxTs(file, bigSample.p);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(0, [file, bigSample.p]);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `the largest sample (${(file.length / 1e6).toFixed(2)} MB) reads the same: TypeScript ${tsMs.toFixed(0)} ms, max.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing -------------------------------------------------------------------------------------------------------------

{
  const f = buildCfb([["Scene", sceneTop()], ["ClassDirectory3", cdir3], ["DllDirectory", dllDir], ["\x05DocumentSummaryInformation", summary]]);
  await wasm.use(bytes);
  check(differ(readMax(f, "r.max"), readMaxTs(f, "r.max")) === "", "with the module, readMax gives read.ts's scene");
  check(differ(scanMax(f), scanMaxTs(f)) === "" && differ(maxRelease(summary14), maxReleaseTs(summary14)) === "", "with the module, scanMax and maxRelease give the TypeScript's");
  await wasm.use(null);
  check(wasm.call(0, [f, "x"]) === NO_WASM && differ(readMax(f, "r.max"), readMaxTs(f, "r.max")) === "", "with no module, readMax is read.ts's");
}

console.log(`\n${compared.toLocaleString("en")} comparisons, ${fallbacks.toLocaleString("en")} handed to the TypeScript by the module`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
