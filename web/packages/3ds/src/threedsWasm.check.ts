// Checks 3ds.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/3ds/src/threedsWasm.check.ts </dev/null
// On 3DS files made up here (materials with colours, percentages and maps; meshes with texture coordinates, material
// groups, bad faces and counts; cameras, lights and their spots; the master scale; pictures that are or are not with the
// file, PNG, TGA and junk), the same files cut and bit-flipped, zips of them, on THREEDS_SAMPLES (default:
// ~/Desktop/openvwx-scratch/version-samples/3ds, .3ds read as 3DS and .zip as a zip), and on a big mesh, timed.
// Set THREEDS_WASM_ROUNDS for more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure 3ds.wasm was
// built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { parse3ds as parse3dsTs, parse3dsZip as parse3dsZipTs } from "./read.ts";
import { parse3ds, parse3dsZip } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytesWasm = readFileSync(new URL("../3ds.wasm", import.meta.url));
await wasm.use(bytesWasm);
check(wasm.inUse(), `3ds.wasm starts (${bytesWasm.length.toLocaleString("en")} bytes)`);

let compared = 0;
let firstDiff = "";
/** read.ts's model or message, and 3ds.wasm's: a trap fails, rather than falling back */
function compare(run: "3ds" | "zip", file: Uint8Array, files?: Map<string, Uint8Array>, label = ""): void {
  const go = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  const ts = go(() => (run === "3ds" ? parse3dsTs(file, files) : parse3dsZipTs(file)));
  const rust = go(() => (run === "3ds" ? wasm.strict(0, [file, files]) : wasm.strict(1, [file])));
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
}

// ---- 3DS chunks, built here ---------------------------------------------------------------------------------------

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function chunk(id: number, ...parts: Uint8Array[]): Uint8Array {
  const body = concat(parts);
  const out = new Uint8Array(6 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, id, true);
  dv.setUint32(2, 6 + body.length, true);
  out.set(body, 6);
  return out;
}

const str = (s: string): Uint8Array => new Uint8Array([...new TextEncoder().encode(s), 0]);
function floats(...v: number[]): Uint8Array {
  const out = new Uint8Array(4 * v.length);
  const dv = new DataView(out.buffer);
  v.forEach((x, i) => dv.setFloat32(4 * i, x, true));
  return out;
}
function u16(...v: number[]): Uint8Array {
  const out = new Uint8Array(2 * v.length);
  const dv = new DataView(out.buffer);
  v.forEach((x, i) => dv.setUint16(2 * i, x, true));
  return out;
}
/** a whole file: the main chunk around its children */
const file3ds = (...children: Uint8Array[]): Uint8Array => chunk(0x4d4d, ...children);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JUNK = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

const CUBE_VERTS = chunk(0x4110, u16(8), floats(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1));
const CUBE_UVS = chunk(0x4140, u16(8), floats(0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 1, 1, 1));
const CUBE_FACES = chunk(
  0x4120,
  u16(4),
  u16(0, 1, 2, 7),
  u16(1, 3, 2, 7),
  u16(4, 5, 6, 7),
  u16(5, 4, 1, 0),
  chunk(0x4130, str("Red"), u16(2, 0, 2)),
  chunk(0x4130, str("Brick"), u16(1, 1)),
);
const FIXED: Uint8Array[] = [
  file3ds(chunk(0x0100, floats(1)), chunk(0x3d3d, chunk(0xafff, chunk(0xa000, str("Red")), chunk(0xa020, chunk(0x0011, new Uint8Array([255, 0, 0]))), chunk(0xa050, chunk(0x0030, u16(25)))), chunk(0x4000, str("Box"), chunk(0x4100, CUBE_VERTS, CUBE_UVS, CUBE_FACES)))),
  file3ds(chunk(0x3d3d, chunk(0xafff, chunk(0xa000, str("Brick")), chunk(0xa200, chunk(0xa300, str("C:\\maps\\Brick.PNG"))), chunk(0xa020, chunk(0x0010, floats(0.2, 0.4, 0.6)))), chunk(0x4000, str("Box"), chunk(0x4100, CUBE_VERTS, CUBE_UVS, CUBE_FACES)))),
  file3ds(chunk(0x3d3d, chunk(0x4000, str("Cam"), chunk(0x4700, floats(0, 0, 0, 0, 10, 0, 0, 53.333))), chunk(0x4000, str("Cam"), chunk(0x4700, floats(0, 0, 0, 0, 10, 0, 0, 53.333))), chunk(0x4000, str("Lamp"), chunk(0x4600, floats(1, 2, 3), chunk(0x4610, floats(1, 2, 0, 20, 45)), chunk(0x465b, floats(2.5)))))),
  file3ds(chunk(0x3d3d, chunk(0xafff, chunk(0xa000, str("M")), chunk(0xa200, chunk(0xa300, str("a.png")), chunk(0xa351, u16(2)), chunk(0xa354, floats(0)), chunk(0xa358, floats(0.5)))), chunk(0x4000, str("O"), chunk(0x4100, CUBE_VERTS, CUBE_UVS, CUBE_FACES)))),
  file3ds(),
  new Uint8Array([0x4d, 0x4d]),
  new Uint8Array(0),
];
const pics = new Map<string, Uint8Array>([["brick.png", PNG], ["a.png", JUNK]]);
for (const [i, f] of FIXED.entries()) {
  compare("3ds", f, pics, `fixed ${i}`);
  compare("3ds", f, undefined, `fixed ${i} (no pictures)`);
}
check(!firstDiff, `the check's own files read the same (${FIXED.length} files, with and without pictures)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
{
  // the same comparison means nothing if both sides refuse: the box must read as a box
  const box = parse3dsTs(FIXED[0]!, undefined);
  const tris = (box.parts ?? []).reduce((n, p) => n + faceCount(p), 0);
  check(tris === 4 && (box.parts ?? []).length === 3, `the box reads as a model of 4 triangles in 3 parts (got ${tris})`);
}

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 2026;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pickOf = <T>(a: readonly T[]): T => a[int(a.length)]!;

function madeUp(): Uint8Array {
  const kids: Uint8Array[] = [];
  if (rand() < 0.5) kids.push(chunk(0x0100, floats(pickOf([1, 0.001, 2.5, NaN, 0]))));
  const mats: Uint8Array[] = [];
  for (let m = 0; m < int(4); m++) {
    const parts: Uint8Array[] = [chunk(0xa000, str(pickOf(["Red", "Brick", "M", "", "Glass"])))];
    if (rand() < 0.6) parts.push(chunk(0xa020, chunk(pickOf([0x0011, 0x0010, 0x0012, 0x0013]), rand() < 0.5 ? new Uint8Array([int(256), int(256), int(256)]) : floats(rand(), rand(), rand()))));
    if (rand() < 0.5) parts.push(chunk(0xa050, chunk(pickOf([0x0030, 0x0031]), rand() < 0.5 ? u16(int(120)) : floats(rand() * 120))));
    if (rand() < 0.6) {
      const tex: Uint8Array[] = [chunk(0xa300, str(pickOf(["brick.png", "C:\\maps\\BRICK.PNG", "a.png", "x.tga", "missing.jpg"])))];
      if (rand() < 0.4) tex.push(chunk(0xa351, u16(pickOf([0, 0x2, 0x10, 0x3]))));
      if (rand() < 0.4) tex.push(chunk(0xa354, floats(pickOf([0, 2, NaN, -1]))));
      if (rand() < 0.4) tex.push(chunk(0xa358, floats(rand())));
      if (rand() < 0.4) tex.push(chunk(0xa356, floats(pickOf([1, 0, -2, NaN, 0.5]))));
      if (rand() < 0.4) tex.push(chunk(0xa35a, floats(rand() - 0.5)));
      parts.push(chunk(0xa200, ...tex));
    }
    mats.push(chunk(0xafff, ...parts));
  }
  const kidsObj: Uint8Array[] = [];
  for (let o = 0; o < 1 + int(3); o++) {
    const np = 3 + int(6);
    const verts: number[] = [];
    for (let i = 0; i < np; i++) verts.push(rand() - 0.5, rand() - 0.5, rand() * 2);
    const nf = 1 + int(6);
    const faces: number[] = [];
    for (let f = 0; f < nf; f++) faces.push(rand() < 0.05 ? pickOf([np, 0]) : int(np), int(np), int(np), 0);
    const faceChunks: Uint8Array[] = [chunk(0x4120, u16(nf), u16(...faces))];
    if (rand() < 0.5) faceChunks.push(chunk(0x4130, str(pickOf(["Red", "Brick", "M"])), u16(1, 0)));
    const mesh: Uint8Array[] = [chunk(0x4110, u16(np), floats(...verts)), ...faceChunks];
    if (rand() < 0.5) mesh.push(chunk(0x4140, u16(np), floats(...verts.slice(0, 2 * np))));
    kidsObj.push(chunk(0x4000, str(pickOf(["Box", "", "Obj"])), chunk(0x4100, ...mesh)));
  }
  if (rand() < 0.3) kidsObj.push(chunk(0x4000, str("Cam"), chunk(0x4700, floats(0, 0, 0, 0, 10, 0, 0, pickOf([53.333, 0, 30])))));
  if (rand() < 0.3) kidsObj.push(chunk(0x4000, str("L"), chunk(0x4600, floats(1, 2, 3), ...(rand() < 0.5 ? [chunk(0x4610, floats(0, 0, 0, 20, 45))] : []), ...(rand() < 0.4 ? [chunk(0x4620)] : []), ...(rand() < 0.3 ? [chunk(0x465b, floats(pickOf([2.5, 0, -1])))] : []))));
  kids.push(chunk(0x3d3d, ...mats, ...kidsObj));
  let out = file3ds(...kids);
  const r = rand();
  if (r < 0.1) out = out.slice(0, int(out.length));
  else if (r < 0.2) {
    out = out.slice();
    out[int(out.length)] ^= 1 << int(8);
  }
  return out;
}

const rounds = Number(process.env.THREEDS_WASM_ROUNDS ?? 1);
const madeFiles = new Map<string, Uint8Array>([["brick.png", PNG], ["x.tga", JUNK]]);
for (let k = 0; k < 1500 * rounds; k++) {
  const f = madeUp();
  compare("3ds", f, rand() < 0.7 ? madeFiles : undefined, `made up ${k}`);
}
check(!firstDiff, `${(1500 * rounds).toLocaleString("en")} made-up files, whole, cut and bit-flipped, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// zips of them: the first 3DS beside its pictures, a second 3DS, a folder entry, and a missing 3DS
for (let k = 0; k < 60 * rounds; k++) {
  const model = FIXED[int(4)]!;
  const entries: [string, Uint8Array][] = [["dir/", new Uint8Array(0)], ["maps/brick.png", PNG], ["maps/a.png", JUNK], ["model.3DS", model]];
  if (rand() < 0.3) entries.push(["second.3ds", FIXED[0]!]);
  if (rand() < 0.1) entries.splice(3, 1);
  compare("zip", zipFiles(entries), undefined, `zip ${k}`);
}
check(!firstDiff, `${60 * rounds} zips of 3DS files with their pictures read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ------------------------------------------------------------------------------------------------------

const folder = process.env.THREEDS_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/3ds`;
if (existsSync(folder)) {
  const names: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(3ds|zip)$/i.test(n)) names.push(p);
    }
  };
  walk(folder);
  for (const p of names) {
    const bytes = readFileSync(p);
    compare(/\.zip$/i.test(p) ? "zip" : "3ds", bytes, undefined, p.slice(folder.length + 1));
  }
  check(!firstDiff, `${names.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no 3DS sample folder; samples not compared");

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  const n = 300;
  const verts: number[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) verts.push(x / n, y / n, Math.sin(x / 9) * Math.cos(y / 7));
  const faces: number[] = [];
  let nf = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      faces.push(a, a + 1, a + n + 2, 0, a, a + n + 2, a + n + 1, 0);
      nf += 2;
    }
  // arrays of any length (spreading 300,000 numbers into a call would overflow the stack)
  const floatArr = (v: number[]): Uint8Array => {
    const out = new Uint8Array(4 * v.length);
    const dv = new DataView(out.buffer);
    v.forEach((x, i) => dv.setFloat32(4 * i, x, true));
    return out;
  };
  const u16Arr = (v: number[]): Uint8Array => {
    const out = new Uint8Array(2 * v.length);
    const dv = new DataView(out.buffer);
    v.forEach((x, i) => dv.setUint16(2 * i, x, true));
    return out;
  };
  const big = file3ds(chunk(0x3d3d, chunk(0x4000, str("Big"), chunk(0x4100, chunk(0x4110, u16((n + 1) * (n + 1)), floatArr(verts)), chunk(0x4120, u16Arr([nf, ...faces]))))));
  let t = performance.now();
  const ts = parse3dsTs(big, undefined);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parse3ds(big, undefined);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB mesh of ${nf.toLocaleString("en")} triangles reads the same: TypeScript ${tsMs.toFixed(0)} ms, 3ds.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0), undefined]) === NO_WASM && differ(parse3ds(FIXED[0]!, pics), parse3dsTs(FIXED[0]!, pics)) === "", "with no module, parse3ds is read.ts's");
check(wasm.call(1, [new Uint8Array(0)]) === NO_WASM && differ(parse3dsZip(zipFiles([["m.3ds", FIXED[0]!]])), parse3dsZipTs(zipFiles([["m.3ds", FIXED[0]!]]))) === "", "with no module, parse3dsZip is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
