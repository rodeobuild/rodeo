// Checks directx.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/directx/src/directxWasm.check.ts </dev/null
// On .x files made up here, text (templates, frames with matrices, meshes with materials, texture coordinates and
// texture files, references, skipped types, comments, strings, stray and bad numbers, counts that run past the data,
// indices past their ends) and binary (the same tokens as 2-byte codes, 32 and 64-bit floats, templates, unknown codes,
// GUIDs), each cut short and changed, on the samples (default: ~/Desktop/openvwx-scratch/version-samples/x, folders
// included, each with the pictures beside it), and on a text and a binary file of 100,000 faces, timed. Set
// DX_WASM_ROUNDS for more made-up files (default 1000 rounds, three files each). `npx tsx scripts/rust.ts check` makes
// sure directx.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { readDirectX as readDirectXTs } from "./read.ts";
import { readDirectX } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../directx.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `directx.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Files = Map<string, Uint8Array>;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** read.ts's model or message, and directx.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string, files: Files | undefined): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readDirectXTs(file, name, files)), rust: run(() => wasm.strict(0, [file, name, files])) };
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
  if (d && !firstDiff) firstDiff = `${d}\n     in ${JSON.stringify(new TextDecoder().decode(file.subarray(0, 200)))}`;
}

// ---- the check's own files --------------------------------------------------------------------------------------

const V = [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]];
const Q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [1, 2, 6, 5], [0, 4, 7, 3]];
const cubeText = (colour: string, extra = "") =>
  `xof 0303txt 0032\nMesh Cube {\n ${V.length};\n${V.map((v) => ` ${v.join(";")};`).join(",\n")};\n ${Q.length};\n${Q.map((q) => ` 4;${q.join(",")};`).join(",\n")};\n MeshMaterialList {\n  1;\n  ${Q.length};\n  ${Q.map(() => "0").join(",\n  ")};\n  Material {\n   ${colour};\n   1.0;\n   0.0;0.0;0.0;;\n   0.0;0.0;0.0;;\n${extra}  }\n }\n}\n`;
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const f32 = (x: number) => { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, x, true); return [...new Uint8Array(d.buffer)]; };
const f64 = (x: number) => { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, x, true); return [...new Uint8Array(d.buffer)]; };
const name = (s: string) => [1, 0, ...u32(s.length), ...enc(s)];
const sym = (code: number) => [code, 0];
const flist = (xs: number[], size = 4) => [7, 0, ...u32(xs.length), ...xs.flatMap(size === 8 ? f64 : f32)];
const ilist = (xs: number[]) => [6, 0, ...u32(xs.length), ...xs.flatMap(u32)];
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
/** an uncompressed 24-bit TGA of w by h pixels */
function tga(w: number, h: number, seed: number): Uint8Array {
  const out = new Uint8Array(18 + w * h * 3);
  out.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 24, 0]);
  for (let i = 18; i < out.length; i++) out[i] = (i * 31 + seed * 7) & 255;
  return out;
}
const TGA = tga(2, 1, 1);

const own: Uint8Array[] = [
  enc(cubeText("1.0;0.0;0.0;1.0;")),
  enc(cubeText("1.0;1.0;1.0;1.0;", '   TextureFilename { "pic.tga"; }\n')),
  enc(cubeText("1.0;1.0;1.0;1.0;", '   TextureFilename { "maps\\\\PIC.png"; }\n')),
  enc(cubeText("0.2;0.4;0.6;0.5;", '   TextureFilename { "nothere.jpg"; }\n')),
  enc("xof 0303txt 0032\nMesh {\n 3;\n1;2;3;,\n0;0;0;,\n0;1;0;;\n 1;\n 3;0,1,2;;\n}\n"),
  enc("xof 0303txt 0032\nMesh {\n 4;\n0;0;1;,\n1;0;0;,\n0;1;0;,\n0;0;0;;\n 1;\n 3;0,1,2;;\n}\n"),
  enc("xof 0303txt 0032\nFrame Root {\n FrameTransformMatrix {\n  1,0,0,0, 0,1,0,0, 0,0,1,0, 2,0,0,1;;\n }\n Mesh {\n  3;\n  0;0;0;,\n  1;0;0;,\n  0;1;0;;\n  1;\n  3;0,1,2;;\n }\n}\n"),
  enc("xof 0303bzip0032\n"),
  enc("xof 0303tzip0032\nMesh { }\n"),
  enc("PLY file header, not a mesh\n"),
  enc("xof 0200txt 0032\n"),
  enc("xof 0303abcd0032\n"),
  new Uint8Array(3),
  enc("xof 0303txt 0032\nAnimationSet A { Animation { } }\nSkinWeights s { }\n"),
  enc("xof 0303txt 0032\nMesh m {\n 3;\n0;0;0;,\n1;0;0;,\n@;1;0;;\n 1;\n 3;0,1,2;;\n}\n"),
  enc("xof 0303txt 0032\nMesh m {\n 3;\n0;0;0;,\n1;0;0;,\n0;1;0;;\n 1;\n 3;0,1,7;;\n}\n"),
];
// the binary cube, from the same tokens as the text one
const bin: number[] = [...enc("xof 0303bin 0032"), ...name("Mesh"), ...name("Cube"), ...sym(10), ...ilist([V.length]), ...flist(V.flat()), ...ilist([Q.length]), ...Q.flatMap((q) => ilist([4, ...q])), ...sym(11)];
own.push(new Uint8Array(bin));
own.push(new Uint8Array([...enc("xof 0303bin 0064"), ...name("Mesh"), ...sym(10), ...ilist([3]), ...flist([0, 0, 0, 1, 0, 0, 0, 1, 0], 8), ...ilist([1]), ...ilist([3, 0, 1, 2]), ...sym(11)]));
own.push(new Uint8Array([...enc("xof 0303bin 0032"), 99, 0]));
for (const [i, t] of own.entries()) {
  for (const files of [undefined, new Map([["pic.tga", TGA]]), new Map([["maps/pic.png", PNG]]), new Map([["pic.tga", JPG]])]) {
    compare(t, `own ${i}`, files);
  }
}
check(!firstDiff, `the check's own files read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up text files ------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

const NUMS = ["0", "1", "-1", "0.5", "-0", "2", "1e3", "1.", ".5", "+2", "1e-3", "1E+2", "1.2.3", "NaN", "abc", "1x", "9"];
const numText = (): string => (chance(0.99) ? pick([String(int(9) - 4), (rand() * 8 - 4).toFixed(3), (rand()).toFixed(1), "1e-2"]) : pick(NUMS));
const lst = (k: number): string => Array.from({ length: k }, () => numText()).join(chance(0.9) ? ";" : " ") + (chance(0.9) ? ";" : "");
const TEXNAMES = ["pic.tga", "maps\\PIC.png", "x.jpg", "bad.tga", "missing.bmp", "", "a/b/pic.tga", "é.png"];
const MATNAMES = ["Red", "", "M2", "x-y", "Red"];

function meshText(depth: number, out: string[]): void {
  const nv = pick([3, 3, 4, 5, 0, 8]);
  const nf = pick([1, 2, 2, 3, 4, 0]);
  const mname = chance(0.6) ? pick(["Mesh", "Body", "Part-1", ""]) : "";
  out.push(`Mesh ${mname} {`);
  out.push(` ${chance(0.97) ? nv : pick([nv + 1, nv - 1 < 0 ? 0 : nv - 1, 2.5])};`);
  for (let v = 0; v < nv; v++) out.push(` ${lst(3)}${chance(0.9) ? "," : ";"}`);
  out.push(` ${nf};`);
  for (let f = 0; f < nf; f++) {
    const c = pick([3, 3, 4, 3, 2, 0]);
    const idx = Array.from({ length: c }, () => (chance(0.97) && nv ? int(nv) : pick([nv, -1, 1.5])));
    out.push(` ${chance(0.97) ? c : pick([c + 1, 1])};${idx.join(",")};${chance(0.9) ? "," : ";"}`);
  }
  if (chance(0.7)) {
    const mats = pick([1, 1, 2]);
    out.push(" MeshMaterialList {", `  ${mats};`, `  ${nf};`);
    out.push(`  ${Array.from({ length: nf }, () => (chance(0.97) ? int(mats) : pick([mats, -1, 0.5]))).join(",")};`);
    for (let m = 0; m < mats; m++) {
      if (chance(0.2)) {
        out.push(`  { ${pick(MATNAMES.filter(Boolean))} }`);
        continue;
      }
      out.push(`  Material ${pick(MATNAMES)} {`, `   ${lst(4)};`, `   ${chance(0.9) ? "20.0" : "x"};`, `   ${lst(3)};`, `   ${lst(3)};`);
      if (chance(0.5)) out.push(`   TextureFilename { "${pick(TEXNAMES)}"; }`);
      if (chance(0.1)) out.push(`   // a comment with } braces`);
      out.push("  }");
    }
    out.push(" }");
  }
  if (chance(0.5)) {
    const nt = pick([nv, nv, 2, 0]);
    out.push(" MeshTextureCoords {", ` ${nt};`);
    for (let t = 0; t < nt; t++) out.push(` ${lst(2)}${chance(0.9) ? "," : ";"}`);
    out.push(" }");
  }
  if (chance(0.3)) out.push(" MeshNormals { 1; 0;0;1;; 1; 3;0,0,0;; }");
  if (depth > 0 && chance(0.2)) out.push(" { Missing }");
  out.push("}");
}

function frameText(depth: number, out: string[]): void {
  out.push(`Frame ${chance(0.8) ? pick(["Root", "Hip", "", "a b"]) : ""} {`);
  if (chance(0.7)) {
    const m = Array.from({ length: chance(0.95) ? 16 : pick([12, 15, 17]) }, () => (chance(0.8) ? pick(["1", "0", "2.5", "-1"]) : numText()));
    out.push(` FrameTransformMatrix {\n  ${m.join(",")};;\n }`);
  }
  if (depth < 2 && chance(0.5)) frameText(depth + 1, out);
  for (let k = 0; k < pick([0, 1, 1, 2]); k++) meshText(depth, out);
  out.push("}");
}

function textFile(): string {
  const out: string[] = [`xof ${pick(["0303", "0303", "0302", "0304"])}txt ${pick(["0032", "0032", "0064"])}`];
  if (chance(0.1)) out.push("template Foo { <3D82AB43-62DA-11CF-AB39-0020AF71E433> DWORD x; [...] }");
  if (chance(0.1)) out.push("// a line comment", "# a hash comment");
  for (let k = 0; k < pick([1, 1, 2, 3]); k++) {
    const r = int(10);
    if (r < 4) frameText(0, out);
    else if (r < 7) meshText(0, out);
    else if (r < 8) out.push(`Material ${pick(MATNAMES)} { 0.1;0.2;0.3;1.0;; 5.0; 0.0;0.0;0.0;; 0.0;0.0;0.0;; TextureFilename { "${pick(TEXNAMES)}"; } }`);
    else if (r < 9) out.push(`AnimationSet a { Animation { } }`, "Animation b { { Frame } }");
    else out.push(`SkinWeights s { "x"; 1; 0; ${lst(2)} }`, `Unknown ${pick(["u", "", "1x"])} { "s" }`);
  }
  let text = out.join(pick(["\n", "\r\n", "\r"])) + "\n";
  if (chance(0.05)) text = "﻿" + text;
  return text;
}

function cutText(t: string): string {
  return t.slice(0, int(t.length + 1));
}
function changedText(t: string): string {
  const chars = [...t];
  for (let k = 0; k < 1 + int(4); k++) if (chars.length) chars[int(chars.length)] = pick(["", " ", "x", "\"", "9", "-", ";", "{", "}", "é", "@", "\n", "."]);
  return chars.join("");
}

// ---- made-up binary files ----------------------------------------------------------------------------------------

function binFile(): Uint8Array {
  const size = pick([4, 4, 8]);
  const t: number[] = [...enc(`xof 0303bin ${size === 8 ? "0064" : "0032"}`)];
  const nv = pick([3, 4, 0]);
  const nf = pick([1, 2]);
  const many = (k: number) => Array.from({ length: k }, () => int(3) - 1 + rand());
  for (let k = 0; k < pick([1, 2]); k++) {
    const r = int(8);
    if (r < 5) {
      t.push(...name("Mesh"), ...name(pick(["m", "", "x y"])), ...sym(10));
      t.push(...ilist([chance(0.95) ? nv : pick([nv + 1, 2])]), ...flist(many(nv * 3), size));
      t.push(...ilist([nf]));
      for (let f = 0; f < nf; f++) t.push(...ilist([chance(0.95) ? 3 : 4, ...[0, 1, chance(0.97) ? (nv ? 2 : 0) : 9]]));
      if (chance(0.5)) t.push(...name("MeshMaterialList"), ...sym(10), ...ilist([1, nf, ...Array(nf).fill(0)]), ...name("Material"), ...sym(10), ...flist([0.1, 0.2, 0.3, 1]), ...name("TextureFilename"), ...sym(10), ...[2, 0, ...u32(7), ...enc("pic.tga")], ...sym(11), ...sym(11), ...sym(11));
      t.push(...sym(11));
    } else if (r < 6) {
      t.push(...name("Frame"), ...name("F"), ...sym(10), ...name("FrameTransformMatrix"), ...sym(10), ...flist(Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? 1 : 0)), size), ...sym(11), ...sym(11));
    } else if (r < 7) {
      t.push(...name("template"), ...sym(10), ...[40 + int(13), 0], ...sym(11));
    } else if (r < 8 && chance(0.5)) {
      t.push(...[5, 0], ...Array.from({ length: 16 }, () => int(256)));
    } else {
      t.push(...[99, 0]);
    }
  }
  return new Uint8Array(t);
}

function cutBytes(b: Uint8Array): Uint8Array {
  return b.slice(0, int(b.length + 1));
}
function changedBytes(b: Uint8Array): Uint8Array {
  const out = b.slice();
  for (let k = 0; k < 1 + int(4); k++) if (out.length) out[int(out.length)] = int(256);
  return out;
}

const rounds = Number(process.env.DX_WASM_ROUNDS ?? 1000);
for (let k = 0; k < rounds; k++) {
  const tf = textFile();
  const textFiles: Files = new Map();
  if (chance(0.5)) textFiles.set("pic.tga", TGA);
  if (chance(0.3)) textFiles.set("maps/pic.png", PNG);
  if (chance(0.2)) textFiles.set("x.jpg", JPG);
  compare(enc(tf), "frame", textFiles);
  compare(enc(cutText(tf)), "frame", textFiles);
  const ct = changedText(tf);
  compare(enc(ct), pick(["", "pic", "x.x"]), textFiles);
  const bf = binFile();
  compare(bf, "bin", textFiles);
  compare(cutBytes(bf), "bin", textFiles);
  const cb = changedBytes(bf);
  compare(cb, "bin", textFiles);
}
check(!firstDiff, `${(rounds * 6).toLocaleString("en")} made-up files, text and binary, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ------------------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const folder = process.env.DX_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/x`;
if (existsSync(folder)) {
  let n = 0;
  for (const path of walk(folder).filter((p) => /\.x$/i.test(p))) {
    const files: Files = new Map();
    const dir = path.slice(0, path.lastIndexOf("/"));
    for (const f of readdirSync(dir)) if (/\.(png|jpg)$/i.test(f)) files.set(f, new Uint8Array(readFileSync(join(dir, f))));
    compare(new Uint8Array(readFileSync(path)), path.slice(path.lastIndexOf("/") + 1), files);
    n++;
  }
  check(!firstDiff, `${n} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no .x sample folder; samples not compared");

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  const n = 300;
  const rows: string[] = ["xof 0303txt 0032", "Mesh Big {", ` ${(n + 1) * (n + 1)};`];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) rows.push(` ${x / n};${y / n};${Math.sin(x / 9) * Math.cos(y / 7)};,`);
  rows.push(` ${n * n};`);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x;
    rows.push(` 4;${a},${a + 1},${a + n + 2},${a + n + 1};,`);
  }
  rows.push(" MeshMaterialList {", " 1;", ` ${n * n};`, `${Array.from({ length: n * n }, () => "0").join(",")};`, " Material { 1;1;1;1;; 1.0;; 0;0;0;; 0;0;0;; }", " }", "}");
  const text = enc(rows.join("\n"));
  const big = new Uint8Array([...enc("xof 0303bin 0032"), ...name("Mesh"), ...sym(10), ...ilist([(n + 1) * (n + 1)]), ...flist(Array.from({ length: (n + 1) * (n + 1) }, (_, i) => [(i % (n + 1)) / n, Math.floor(i / (n + 1)) / n, Math.sin((i % (n + 1)) / 9) * Math.cos(Math.floor(i / (n + 1)) / 7)]).flat()), ...ilist([n * n]), ...Array.from({ length: n * n }, (_, i) => { const y = Math.floor(i / n), x = i % n, a = y * (n + 1) + x; return ilist([4, a, a + 1, a + n + 2, a + n + 1]); }).flat(), ...sym(11)]);
  for (const [label, file] of [["text", text], ["binary", big]] as const) {
    let t = performance.now();
    const ts = readDirectXTs(file, label);
    const tsMs = performance.now() - t;
    t = performance.now();
    const rust = readDirectX(file, label);
    const rustMs = performance.now() - t;
    const tris = ts.parts.reduce((a, p) => a + faceCount(p), 0);
    check(differ(rust, ts) === "", `a ${label} file of ${(file.length / 1e6).toFixed(1)} MB, ${tris.toLocaleString("en")} triangles, reads the same: TypeScript ${tsMs.toFixed(0)} ms, directx.wasm ${rustMs.toFixed(0)} ms`);
  }
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const one = enc(cubeText("1.0;0.0;0.0;1.0;"));
check(wasm.call(0, [one, "x", undefined]) === NO_WASM && differ(readDirectX(one, "x"), readDirectXTs(one, "x")) === "", "with no module, readDirectX is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared; outcomes:`);
for (const [k, n] of [...outcomes].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${n.toString().padStart(6)}  ${k}`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
