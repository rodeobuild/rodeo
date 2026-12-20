// Checks ms3d.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/ms3d/src/ms3dWasm.check.ts </dev/null
// On MS3D files made up here (versions 3, 4 and others, the magic wrong, vertex, triangle, group and material records
// with odd counts, indices past their ends, names and texture paths with and without a picked file, a TGA, a picture
// that isn't one, joints, cut short and changed), on the .ms3d samples (default: ~/Desktop/openvwx-scratch/version-samples/ms3d,
// folders included, each with the pictures beside it), and on a 65,000-triangle file, timed. Set MS3D_WASM_ROUNDS for more
// made-up files (default 1000 rounds, three files each). `npx tsx scripts/rust.ts check` makes sure ms3d.wasm was built
// from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { readMs3d as readMs3dTs } from "./read.ts";
import { readMs3d } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../ms3d.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `ms3d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Files = Map<string, Uint8Array>;

/** read.ts's model or message, and ms3d.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string, files: Files | undefined): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readMs3dTs(file, name, files)), rust: run(() => wasm.strict(0, [file, name, files])) };
}

let compared = 0;
let firstDiff = "";
const outcomes = new Map<string, number>();
function compare(file: Uint8Array, name: string, files?: Files): void {
  const { ts, rust } = both(file, name, files);
  compared++;
  const kind = (ts as { model?: unknown }).model !== undefined ? "a model" : String((ts as { error?: string }).error ?? "trap").replace(/[0-9]+/g, "N");
  outcomes.set(kind, (outcomes.get(kind) ?? 0) + 1);
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${file.length} bytes, ${JSON.stringify(new TextDecoder().decode(file.subarray(0, 40)))}`;
}

// ---- the check's own files ------------------------------------------------------------------------------------

class W {
  bytes: number[] = [];
  u8(v: number) { this.bytes.push(v & 255); }
  u16(v: number) { this.bytes.push(v & 255, (v >> 8) & 255); }
  i8(v: number) { this.bytes.push(v & 255); }
  i32(v: number) { this.bytes.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255); }
  f32(v: number) { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, v, true); this.bytes.push(...new Uint8Array(d.buffer)); }
  str(s: string, len: number) { const b = [...new TextEncoder().encode(s)].slice(0, len); while (b.length < len) b.push(0); this.bytes.push(...b); }
  out() { return new Uint8Array(this.bytes); }
}

function file(version: number, opts: { transparency: number; texture: string }): Uint8Array {
  const w = new W();
  w.str("MS3D000000", 10);
  w.i32(version);
  w.u16(3);
  for (const v of [[0, 0, 0], [1, 0, 0], [0, 2, 0]]) { w.u8(0); v.forEach((x) => w.f32(x)); w.i8(-1); w.u8(0); }
  w.u16(1);
  w.u16(0); w.u16(0); w.u16(1); w.u16(2);
  for (let i = 0; i < 9; i++) w.f32(0);
  for (const s of [0, 1, 0]) w.f32(s);
  for (const t of [0, 0, 1]) w.f32(t);
  w.u8(1); w.u8(0);
  w.u16(1);
  w.u8(0); w.str("body", 32); w.u16(1); w.u16(0); w.i8(0);
  w.u16(1);
  w.str("paint", 32);
  for (const c of [0.2, 0.2, 0.2, 1]) w.f32(c);
  for (const c of [1, 0, 0, 1]) w.f32(c);
  for (const c of [0, 0, 0, 1]) w.f32(c);
  for (const c of [0, 0, 0, 1]) w.f32(c);
  w.f32(20); w.f32(opts.transparency); w.u8(0);
  w.str(opts.texture, 128); w.str("", 128);
  w.f32(24); w.f32(0); w.i32(0); w.u16(0);
  return w.out();
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
/** an uncompressed 32-bit TGA of w by h pixels, the pixels made from a seed */
function tga(w: number, h: number, seed: number): Uint8Array {
  const out = new Uint8Array(18 + w * h * 4);
  out.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 32, 8]);
  for (let i = 18; i < out.length; i++) out[i] = (i * 31 + seed * 7) & 255;
  return out;
}
const TGA = tga(2, 2, 1);

for (const [i, t] of [
  file(4, { transparency: 0.25, texture: "textures\\paint.png" }),
  file(3, { transparency: 0, texture: "" }),
  file(5, { transparency: 0, texture: "" }),
  file(4, { transparency: 1, texture: "paint.tga" }),
  file(4, { transparency: -0, texture: "missing.png" }),
  file(4, { transparency: NaN, texture: "paint.bmp" }),
].entries()) {
  for (const files of [undefined, new Map([["paint.png", PNG]]), new Map([["paint.tga", TGA]]), new Map([["paint.bmp", JPG]])]) {
    compare(t, `fixed ${i}`, files);
  }
}
check(!firstDiff, `the check's own files read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files --------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

const NAMES = ["body", "", "group", "a b", "é", "日本", "x\u0000y", "long name that goes past the thirty two bytes allowed"];
const TEXTURES = ["paint.png", "textures\\PAINT.png", "dir/paint.png", "paint.tga", "TGA.tga", "bad.tga", "photo.jpg", "bad.bmp", "missing.png", "", "noext", ".hidden", "paint.png.bak", "é.png"];
const FLOATS = [0, 1, -1, 0.5, -0, 2, 1e-30, 1e30, NaN, Infinity, -Infinity, 0.25, 0.84];

function madeUp(): { bytes: Uint8Array; files: Files } {
  const w = new W();
  w.str(chance(0.95) ? "MS3D000000" : pick(["MS3D00000", "MS3D999999", "ms3d000000"]), 10);
  w.i32(pick([4, 4, 4, 4, 4, 3, 3, 3, 5, 0]));
  const nv = pick([0, 1, 3, 3, 4, 6, 12, 12, 12]);
  w.u16(nv);
  for (let v = 0; v < nv; v++) {
    w.u8(int(3));
    for (let k = 0; k < 3; k++) w.f32(chance(0.9) ? int(9) - 4 : pick(FLOATS));
    w.i8(-1);
    w.u8(int(2));
  }
  const nt = pick([1, 1, 2, 3, 5, 8]);
  w.u16(nt);
  for (let t = 0; t < nt; t++) {
    w.u16(int(2));
    for (let k = 0; k < 3; k++) w.u16(chance(0.97) && nv ? int(nv) : int(nv + 3));
    for (let k = 0; k < 9; k++) w.f32(rand() - 0.5);
    for (let k = 0; k < 6; k++) w.f32(chance(0.9) ? rand() : pick(FLOATS));
    w.u8(0); w.u8(int(2));
  }
  const ng = pick([1, 1, 1, 2, 3]);
  w.u16(ng);
  for (let g = 0; g < ng; g++) {
    w.u8(0);
    w.str(pick(NAMES), 32);
    const n = pick([1, 2, 3, 3, 4, 6]);
    w.u16(n);
    for (let k = 0; k < n; k++) w.u16(chance(0.96) ? int(nt) : int(nt + 3));
    w.i8(pick([-1, 0, 0, 0, 1, 1, 2, -2, 127]));
  }
  const nm = pick([1, 1, 2, 3]);
  w.u16(nm);
  for (let m = 0; m < nm; m++) {
    w.str(pick(NAMES), 32);
    for (let k = 0; k < 4; k++) w.f32(rand());
    for (let k = 0; k < 4; k++) w.f32(rand());
    for (let k = 0; k < 4; k++) w.f32(rand());
    for (let k = 0; k < 4; k++) w.f32(rand());
    w.f32(rand() * 100);
    w.f32(pick([0, 0.5, 1, 0.84, 1.5, -0, NaN, 0.25, 0.999]));
    w.u8(0);
    w.str(pick(TEXTURES), 128);
    w.str("", 128);
  }
  w.f32(24); w.f32(0); w.i32(0);
  const joints = pick([0, 0, 1, 3]);
  w.u16(joints);
  for (let k = 0; k < joints * 5; k++) w.u8(int(256));
  if (chance(0.2)) for (let k = 0; k < int(9); k++) w.u8(int(256));
  const files: Files = new Map();
  for (const t of ["paint.png", "dir\\paint.tga", "photo.jpg", "bad.bmp", "bad.tga"]) {
    if (chance(0.5)) files.set(t, t.endsWith("tga") ? (t.startsWith("bad") ? JPG : TGA) : t.endsWith("jpg") ? JPG : t.endsWith("bmp") ? JPG : PNG);
  }
  if (chance(0.3)) files.set("PAINT.png", PNG);
  return { bytes: w.out(), files };
}

/** the file cut short, or with a few bytes changed */
function cut(b: Uint8Array): Uint8Array {
  return b.slice(0, int(b.length + 1));
}
function changed(b: Uint8Array): Uint8Array {
  const out = b.slice();
  for (let k = 0; k < 1 + int(4); k++) if (out.length) out[int(out.length)] = int(256);
  return out;
}

const rounds = Number(process.env.MS3D_WASM_ROUNDS ?? 1000);
for (let k = 0; k < rounds; k++) {
  const m = madeUp();
  compare(m.bytes, "model", m.files);
  compare(cut(m.bytes), "model", m.files);
  compare(changed(m.bytes), pick(["", "paint", "x.ms3d"]), m.files);
}
check(!firstDiff, `${(rounds * 3).toLocaleString("en")} made-up files, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ----------------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const folder = process.env.MS3D_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/ms3d`;
if (existsSync(folder)) {
  let n = 0;
  for (const path of walk(folder).filter((p) => p.endsWith(".ms3d"))) {
    // the pictures beside the file, as the package's own check passes them
    const files: Files = new Map();
    const dir = path.slice(0, path.lastIndexOf("/"));
    for (const f of readdirSync(dir)) if (/\.(png|jpe?g)$/i.test(f)) files.set(f, new Uint8Array(readFileSync(join(dir, f))));
    compare(new Uint8Array(readFileSync(path)), path.slice(folder.length + 1), files);
    n++;
  }
  check(!firstDiff, `${n} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no MS3D sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const nv = 65000;
  const nt = 65000;
  const w = new W();
  w.str("MS3D000000", 10);
  w.i32(4);
  w.u16(nv);
  for (let v = 0; v < nv; v++) {
    w.u8(0);
    w.f32(Math.sin(v) * 10); w.f32(Math.cos(v * 0.3) * 10); w.f32(v / nv);
    w.i8(-1); w.u8(0);
  }
  w.u16(nt);
  for (let t = 0; t < nt; t++) {
    w.u16(0);
    w.u16(t % nv); w.u16((t * 7 + 1) % nv); w.u16((t * 13 + 2) % nv);
    for (let k = 0; k < 9; k++) w.f32(0.5);
    for (let k = 0; k < 6; k++) w.f32((t % 7) / 7);
    w.u8(1); w.u8(t % 4);
  }
  w.u16(4);
  for (let g = 0; g < 4; g++) {
    w.u8(0); w.str(`group ${g}`, 32);
    const first = g * 16250;
    w.u16(16250);
    for (let k = 0; k < 16250; k++) w.u16(first + k);
    w.i8(g);
  }
  w.u16(4);
  for (let m = 0; m < 4; m++) {
    w.str(`mat ${m}`, 32);
    for (let k = 0; k < 4; k++) w.f32(0.2 + m * 0.1);
    for (let k = 0; k < 4; k++) w.f32(0);
    for (let k = 0; k < 4; k++) w.f32(0);
    for (let k = 0; k < 4; k++) w.f32(0);
    w.f32(20); w.f32(m === 2 ? 0.5 : 0); w.u8(0);
    w.str(m === 1 ? "tile.tga" : "", 128); w.str("", 128);
  }
  w.f32(24); w.f32(0); w.i32(0); w.u16(0);
  const big = w.out();
  const tex: Files = new Map([["tile.tga", tga(64, 64, 3)]]);
  let t = performance.now();
  const ts = readMs3dTs(big, "big", tex);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = readMs3d(big, "big", tex);
  const rustMs = performance.now() - t;
  const tris = ts.parts.reduce((a, p) => a + faceCount(p), 0);
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB file of ${tris.toLocaleString("en")} triangles reads the same: TypeScript ${tsMs.toFixed(0)} ms, ms3d.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const one = file(4, { transparency: 0.25, texture: "paint.png" });
check(wasm.call(0, [one, "x", undefined]) === NO_WASM && differ(readMs3d(one, "x", new Map([["paint.png", PNG]])), readMs3dTs(one, "x", new Map([["paint.png", PNG]]))) === "", "with no module, readMs3d is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared; outcomes:`);
for (const [k, n] of [...outcomes].sort((a, b) => b[1] - a[1])) console.log(`  ${n.toString().padStart(6)}  ${k}`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
