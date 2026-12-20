// Checks ac3d.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/ac3d/src/ac3dWasm.check.ts </dev/null
// On AC3D texts made up here (headers and versions, MATERIAL lines with and without rgb and trans, object trees of world,
// group, poly and light objects with names, locs, rots, textures and texreps, data blocks, URLs, SURF flags of every kind,
// refs out of range, counts that don't match, blank and odd lines, the three line breaks), on the samples (default:
// ~/Desktop/openvwx-scratch/version-samples/ac, folders included, each with the pictures beside it), and on a file of
// 160,000 triangles, timed. Set AC3D_WASM_ROUNDS for more made-up texts (default 1000 rounds, three texts each).
// `npx tsx scripts/rust.ts check` makes sure ac3d.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { readAc3d as readAc3dTs } from "./read.ts";
import { readAc3d } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../ac3d.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `ac3d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Files = Map<string, Uint8Array>;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** read.ts's model or message, and ac3d.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string, files: Files | undefined): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readAc3dTs(file, name, files)), rust: run(() => wasm.strict(0, [file, name, files])) };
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
  if (d && !firstDiff) firstDiff = `${d}\n     in ${JSON.stringify(new TextDecoder().decode(file.subarray(0, 300)))}`;
}

// ---- the check's own texts ----------------------------------------------------------------------------------------

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
/** an uncompressed 32-bit TGA of w by h pixels */
function tga(w: number, h: number, seed: number): Uint8Array {
  const out = new Uint8Array(18 + w * h * 4);
  out.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 32, 8]);
  for (let i = 18; i < out.length; i++) out[i] = (i * 31 + seed * 7) & 255;
  return out;
}
const TGA = tga(2, 2, 1);

const cubeVerts = `8
-0.5 -0.5 0.5
0.5 -0.5 0.5
0.5 0.5 0.5
-0.5 0.5 0.5
-0.5 -0.5 -0.5
0.5 -0.5 -0.5
0.5 0.5 -0.5
-0.5 0.5 -0.5`;
const quads = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [1, 5, 6, 2], [0, 3, 7, 4]];
const surfs = quads.map((q) => `SURF 0x10\nmat 0\nrefs 4\n${q.map((v) => `${v} 0 0`).join("\n")}`).join("\n");
const header = `AC3Db\nMATERIAL "red" rgb 1 0 0  amb 0.2 0.2 0.2  emis 0 0 0  spec 0.2 0.2 0.2  shi 10  trans 0\n`;
const own = [
  `${header}OBJECT world\nkids 1\nOBJECT poly\nname "cube"\nnumvert ${cubeVerts}\nnumsurf 6\n${surfs}\nkids 0\n`,
  `${header}OBJECT world\nloc 0 5 0\nkids 1\nOBJECT group\nloc 10 0 0\nrot 0 -1 0  1 0 0  0 0 1\nkids 1\nOBJECT poly\nnumvert ${cubeVerts}\nnumsurf 6\n${surfs}\nkids 0\n`,
  `${header}OBJECT world\nkids 2\nOBJECT light\nname "light"\nkids 0\nOBJECT poly\nnumvert 4\n-1 0.5 0\n1 0.5 0\n1 -0.5 0\n-1 -0.5 0\nnumsurf 2\nSURF 0x21\nmat 0\nrefs 4\n3 0 0\n2 1 0\n1 1 1\n0 0 1\nSURF 0x10\nmat 0\nrefs 3\n0 0 0\n1 0 0\n2 0 0\nkids 0\n`,
  `${header}OBJECT poly\nnumvert 3\n0 0 0\n1 0 0\n0 1 0\nnumsurf 1\nSURF 0x14\nmat 0\nrefs 3\n0 0 0\n1 0 0\n2 0 0\nkids 0\n`,
  `${header}OBJECT poly\ntexture "maps/earth.png"\ntexrep 2 3\nnumvert 3\n0 0 0\n1 0 0\n0 1 0\nnumsurf 1\nSURF 0x10\nmat 0\nrefs 3\n0 0 0\n1 0.5 0.25\n2 0 1\nkids 0\n`,
  `${header}OBJECT poly\ntexture "gone.png"\nnumvert 3\n0 0 0\n1 0 0\n0 1 0\nnumsurf 1\nSURF 0x10\nmat 0\nrefs 3\n0 0 0\n1 0 0\n2 0 0\nkids 0\n`,
  "PLY\n",
  "AC3Dc\n",
  "AC3Db\nOBJECT world\nkids 0\n",
];
for (const [i, t] of own.entries()) {
  for (const files of [undefined, new Map([["earth.png", PNG]]), new Map([["maps/gone.png", JPG]]), new Map([["earth.png", TGA]])]) {
    compare(enc(t), `own ${i}`, files);
  }
}
check(!firstDiff, `the check's own texts read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up texts --------------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

const TEXTURES = ["maps/earth.png", "Earth.PNG", "a\\b\\tex.jpg", "x.tga", "bad.tga", "bad.png", "missing.jpg", "empty_texture_no_mapping", "", "t.png.bak", "é.png"];
const NUMS = ["0", "1", "-1", "0.5", "-0", "2", "1e3", "NaN", "Infinity", "abc", "", "0x10", "1.5", "-0.25", "7"];
const FLAGS = ["0x10", "0x20", "0x0", "0x1", "0x2", "0x14", "0x21", "0x11", "16", "x", "", "-1", "0x23"];
const TYPES = ["world", "group", "poly", "poly", "poly", "poly", "poly", "light", "", "poly", "poly"];

function num(): string {
  return chance(0.995) ? String(Math.round((rand() * 20 - 10) * 100) / 100) : pick(NUMS);
}
function nums(k: number): string {
  const out: string[] = [];
  for (let i = 0; i < k; i++) out.push(chance(0.997) ? num() : pick(NUMS));
  return out.join(pick([" ", "  ", "\t"]));
}

function objectText(depth: number, lines: string[]): void {
  const type = pick(TYPES);
  lines.push(`OBJECT ${type}`.trimEnd());
  if (chance(0.7)) lines.push(pick([`name "${pick(["cube", "", "a b", "é"])}"`, "name leaf", "name", `name "x"  `]));
  if (chance(0.4)) lines.push(`loc ${nums(chance(0.9) ? 3 : pick([2, 4]))}`);
  if (chance(0.35)) lines.push(`rot ${nums(chance(0.9) ? 9 : pick([8, 10]))}`);
  if (chance(0.3)) lines.push(`texture "${pick(TEXTURES)}"`);
  if (chance(0.2)) lines.push(`texrep ${nums(2)}`);
  if (chance(0.05)) lines.push("url http://example.invalid/x");
  if (chance(0.05)) lines.push("data 5", "hello");
  if (chance(0.05)) lines.push("subdiv 2");
  const nv = pick([0, 3, 4, 8, 3, 5]);
  if (type === "poly" || chance(0.2)) {
    lines.push(`numvert ${chance(0.95) ? nv : pick([2, 2.5, -1, nv + 1])}`);
    for (let v = 0; v < nv; v++) lines.push(chance(0.99) ? nums(3) : pick([nums(2), nums(4), "1 2 x", `"1" 2 3`, ""]));
    const ns = pick([1, 1, 2, 3, 4, 0]);
    lines.push(`numsurf ${chance(0.95) ? ns : pick([1, 2, -1, 0.5])}`);
    for (let s = 0; s < ns; s++) {
      lines.push(`SURF ${chance(0.98) ? pick(FLAGS.slice(0, 7)) : pick(FLAGS)}`);
      if (chance(0.8)) lines.push(`mat ${chance(0.9) ? pick([0, 0, 1, 2]) : pick([-1, 0.5, 9, -0, 1e9])}`);
      const rn = pick([3, 3, 3, 4, 3, 2, 0, 5]);
      if (chance(0.9)) {
        lines.push(`refs ${rn}`);
        for (let r = 0; r < rn; r++) {
          const v = chance(0.99) && nv ? int(nv) : pick([nv, -1, 0.5, nv + 2]);
          lines.push(chance(0.995) ? `${v} ${num()} ${num()}` : pick([`${v}`, `${v} 1 2 3`, "", "a b c"]));
        }
      } else lines.push(pick(["refs x", "mat 0", "kids 0", "SURF 0x10"]));
    }
  }
  if (depth < 3 && chance(0.5)) {
    const kids = pick([0, 1, 1, 2]);
    lines.push(`kids ${chance(0.98) ? kids : pick([kids + 1, kids - 1 < 0 ? 0 : kids - 1])}`);
    for (let k = 0; k < kids; k++) objectText(depth + 1, lines);
  } else lines.push("kids 0");
}

function madeUp(): { text: string; files: Files } {
  const lines: string[] = [];
  lines.push(chance(0.9) ? "AC3Db" : pick(["AC3Dc", "AC3D", "xAC3Db", "AC3Db 1.0"]));
  for (let m = pick([0, 1, 1, 2, 3]); m > 0; m--) {
    const r = chance(0.95) ? pick(["rgb 1 0 0", "rgb 0.2 0.5 0.9", "rgb 1 0 0", "", "rgb 0 1 0"]) : "rgb x y z";
    lines.push(`MATERIAL "m${m}" ${r} amb 0.2 0.2 0.2 emis 0 0 0 spec 0.2 0.2 0.2 shi 10 trans ${pick(["0", "0.5", "1", "-0", "abc", "", "0.25"])}`);
    if (chance(0.1)) lines.push("");
  }
  const roots = pick([1, 1, 2]);
  lines.push(`OBJECT world`);
  lines.push(`kids ${roots}`);
  for (let r = 0; r < roots; r++) objectText(0, lines);
  const sep = pick(["\n", "\r\n", "\r"]);
  let text = lines.join(sep) + (chance(0.5) ? sep : "");
  if (chance(0.1)) text = text.replace(/\n/, "\n\n\n");
  const files: Files = new Map();
  for (const t of ["earth.png", "maps/earth.png", "Earth.PNG", "tex.jpg", "x.tga", "bad.tga", "bad.png"]) {
    if (chance(0.4)) files.set(t, t.endsWith("tga") ? (t.startsWith("bad") ? JPG : TGA) : t.endsWith("jpg") ? JPG : t.startsWith("bad") ? enc("junk") : PNG);
  }
  return { text, files };
}

function cut(t: string): string {
  return t.slice(0, int(t.length + 1));
}
function changed(t: string): string {
  const chars = [...t];
  for (let k = 0; k < 1 + int(4); k++) if (chars.length) chars[int(chars.length)] = pick(["", " ", "x", "\"", "9", "-", "\n", "OBJECT", "SURF", "é"]);
  return chars.join("");
}

const rounds = Number(process.env.AC3D_WASM_ROUNDS ?? 1000);
for (let k = 0; k < rounds; k++) {
  const m = madeUp();
  compare(enc(m.text), "model", m.files);
  compare(enc(cut(m.text)), "model", m.files);
  compare(enc(changed(m.text)), pick(["", "earth", "x.ac"]), m.files);
}
check(!firstDiff, `${(rounds * 3).toLocaleString("en")} made-up texts, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ----------------------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const folder = process.env.AC_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/ac`;
if (existsSync(folder)) {
  let n = 0;
  for (const path of walk(folder).filter((p) => /\.acc?$/.test(p))) {
    const files: Files = new Map();
    const dir = path.slice(0, path.lastIndexOf("/"));
    for (const f of readdirSync(dir)) if (/\.(jpg|png|tga)$/i.test(f)) files.set(f, new Uint8Array(readFileSync(join(dir, f))));
    compare(new Uint8Array(readFileSync(path)), path.slice(path.lastIndexOf("/") + 1), files);
    n++;
  }
  check(!firstDiff, `${n} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no AC sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------------

{
  const lines: string[] = ["AC3Db", "MATERIAL \"a\" rgb 1 0 0 trans 0", "MATERIAL \"b\" rgb 0 1 0 trans 0.5", "OBJECT world", "kids 4"];
  for (let o = 0; o < 4; o++) {
    const n = 40000;
    lines.push("OBJECT poly", `name "part ${o}"`, `loc ${o} 0 0`);
    if (o === 1) lines.push("texture \"earth.png\"", "texrep 2 2");
    lines.push(`numvert ${n}`);
    for (let v = 0; v < n; v++) lines.push(`${Math.sin(v * 0.01) * 5} ${Math.cos(v * 0.013) * 5} ${(v % 97) / 97}`);
    const ns = 20000;
    lines.push(`numsurf ${ns}`);
    for (let s = 0; s < ns; s++) {
      const a = (s * 2) % (n - 3);
      lines.push("SURF 0x10", `mat ${s % 2}`, "refs 4", `${a} 0 0`, `${a + 1} 1 0`, `${a + 2} 1 1`, `${a + 3} 0 1`);
    }
    lines.push("kids 0");
  }
  const big = enc(lines.join("\n"));
  let t = performance.now();
  const ts = readAc3dTs(big, "big", new Map([["earth.png", PNG]]));
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = readAc3d(big, "big", new Map([["earth.png", PNG]]));
  const rustMs = performance.now() - t;
  const tris = ts.parts.reduce((a, p) => a + faceCount(p), 0);
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB file of ${tris.toLocaleString("en")} triangles reads the same: TypeScript ${tsMs.toFixed(0)} ms, ac3d.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ----------------------------------------------------------------------------------------------------------

await wasm.use(null);
const one = enc(own[0]!);
check(wasm.call(0, [one, "x", undefined]) === NO_WASM && differ(readAc3d(one, "x"), readAc3dTs(one, "x")) === "", "with no module, readAc3d is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared; outcomes:`);
for (const [k, n] of [...outcomes].sort((a, b) => b[1] - a[1])) console.log(`  ${n.toString().padStart(6)}  ${k}`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
