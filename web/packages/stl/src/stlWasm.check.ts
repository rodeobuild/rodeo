// Checks stl.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/stl/src/stlWasm.check.ts </dev/null
// On STL files made up here (binary with and without a header colour, VisCAM colours, ASCII with several solids,
// CRLF, tabs, upper case keywords, NaN and degenerate facets, stored normals against the winding, long loops), then
// the same files cut short and changed, on STL_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/stl,
// walked recursively) and on a big binary and a big ASCII file, timed. Set STL_WASM_ROUNDS for more made-up files
// (default 1). `npx tsx scripts/rust.ts check` makes sure stl.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parseStl as parseStlTs } from "./read.ts";
import { parseStl } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../stl.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stl.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and stl.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parseStlTs(file, name)), rust: run(() => wasm.strict(0, [file, name])) };
}

let compared = 0;
let firstDiff = "";
function compare(file: Uint8Array, name: string): void {
  const { ts, rust } = both(file, name);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${file.length} bytes, head ${JSON.stringify(new TextDecoder("latin1").decode(file.subarray(0, 120)))}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A binary STL from facets: each [normal (3), corners (9), attribute] as the file keeps them. */
function binary(facets: { n: number[]; v: number[]; attr?: number }[], header = "Rodeo test", countOverride?: number): Uint8Array {
  const out = new Uint8Array(84 + 50 * facets.length);
  const dv = new DataView(out.buffer);
  out.fill(0x20, 0, 80);
  out.set(new TextEncoder().encode(header).subarray(0, 80), 0);
  dv.setUint32(80, countOverride ?? facets.length, true);
  facets.forEach((f, i) => {
    const at = 84 + 50 * i;
    [...f.n, ...f.v].forEach((x, k) => dv.setFloat32(at + 4 * k, x, true));
    dv.setUint16(at + 48, f.attr ?? 0, true);
  });
  return out;
}

const TRI = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const NORMAL_Z = [0, 0, 1];
const CUBE_TRIS = [
  [0, 0, 0, 0, 1, 0, 1, 1, 0],
  [0, 0, 0, 1, 1, 0, 1, 0, 0],
  [0, 0, 1, 1, 0, 1, 1, 1, 1],
  [0, 0, 1, 1, 1, 1, 0, 1, 1],
  [0, 0, 0, 1, 0, 0, 1, 0, 1],
  [0, 0, 0, 1, 0, 1, 0, 0, 1],
  [0, 1, 0, 0, 1, 1, 1, 1, 1],
  [0, 1, 0, 1, 1, 1, 1, 1, 0],
  [1, 0, 0, 1, 1, 0, 1, 1, 1],
  [1, 0, 0, 1, 1, 1, 1, 0, 1],
  [0, 0, 0, 0, 0, 1, 0, 1, 1],
  [0, 0, 0, 0, 1, 1, 0, 1, 0],
];

// ---- the check's own files (stl.check.ts's builders) -------------------------------------------------------

const FIXED: Uint8Array[] = [
  binary([{ n: NORMAL_Z, v: TRI }]),
  binary([{ n: NORMAL_Z, v: TRI, attr: 0x8000 | 31 }, { n: NORMAL_Z, v: TRI, attr: 0x8000 | (31 << 5) }, { n: NORMAL_Z, v: TRI }], "viscam"),
  (() => {
    const h = binary([{ n: NORMAL_Z, v: TRI }, { n: NORMAL_Z, v: TRI }], "COLOR=");
    h.set([0, 128, 255, 255], 6);
    return h;
  })(),
  (() => {
    const h = binary([{ n: NORMAL_Z, v: TRI, attr: 0x8000 | 31 }, { n: NORMAL_Z, v: TRI }], "COLOR=");
    h.set([0, 128, 255, 255], 6);
    return h;
  })(),
  binary([{ n: NORMAL_Z, v: TRI }, { n: NORMAL_Z, v: [0, 0, 0, 0, 0, 0, 1, 0, 0] }, { n: NORMAL_Z, v: [0, 0, 0, Number.NaN, 0, 0, 0, 1, 0] }]),
  binary([{ n: [0, 0, -1], v: TRI }, { n: NORMAL_Z, v: TRI }]),
  binary([], "solid empty"),
  enc("solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0 0 0\nvertex 1 0 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex nan 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n"),
  enc("solid a b\r\nfacet normal 0 0 1\r\n outer loop\r\n vertex 0 0 0\r\n vertex 1 0 0\r\n vertex 0 1 0\r\n endloop\r\n endfacet\r\nendsolid a b\r\nsolid\tsecond\nFACET NORMAL 0 0 -1\nOUTER LOOP\nVERTEX 0 0 0\nVERTEX 0 1 0\nVERTEX 1 0 0\nENDLOOP\nENDFACET\nENDSOLID\n"),
  enc("not an stl file at all, no count"),
  enc("solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nvertex 1 1 1\nendloop\nendfacet\nendsolid x\n"),
  enc("solid\n"),
  enc(""),
];
FIXED.forEach((f, i) => compare(f, `fixed ${i}`));
check(!firstDiff, `the check's own files read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ---------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const coord = (): number => pick([() => int(4), () => rand() * 10 - 5, () => -0, () => 1e-7, () => 1e30, () => Number.NaN, () => Infinity])();
const coordText = (): string => pick([() => String(int(4)), () => (rand() * 10 - 5).toFixed(int(6)), () => "-0", () => "1e-7", () => pick(["nan", "NaN", "inf", "abc", "1_0", "0x1f", "", "+2", "-.5", "1e400"])])();

function madeUpBinary(): Uint8Array {
  const n = pick([0, 1, 2, 3, 5, 12, 40]);
  const facets: { n: number[]; v: number[]; attr?: number }[] = [];
  for (let i = 0; i < n; i++) {
    const v = rand() < 0.7 ? CUBE_TRIS[int(CUBE_TRIS.length)]! : Array.from({ length: 9 }, coord);
    if (rand() < 0.05) v.splice(int(9), 1, Number.NaN);
    if (rand() < 0.05) v.splice(0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    const normal = rand() < 0.2 ? [0, 0, 0] : rand() < 0.3 ? [0, 0, -1] : NORMAL_Z;
    const attr = rand() < 0.3 ? 0x8000 | int(0x8000) : rand() < 0.1 ? int(0x10000) : 0;
    facets.push({ n: normal, v, attr });
  }
  const header = pick(["Rodeo test", "solid cube", "COLOR=", "COLOR=\u0080ÿ", "solid", "SOLID x", "x", "", "solidfacet"]);
  const count = rand() < 0.1 ? int(20) : undefined;
  const file = binary(facets, header, count);
  if (header.startsWith("COLOR=") && rand() < 0.5) file.set([int(256), int(256), int(256), 255], 6);
  if (rand() < 0.05) return file.subarray(0, int(file.length));
  if (rand() < 0.05) return new Uint8Array([...file, 0, 0, 0]);
  return file;
}

function madeUpAscii(): string {
  const br = pick(["\n", "\r\n", "\r"]);
  const ws = pick([" ", "  ", "\t", " \t "]);
  const kw = (w: string): string => pick([w, w.toUpperCase(), w[0]!.toUpperCase() + w.slice(1), w]);
  const lines: string[] = [];
  const solids = 1 + (rand() < 0.2 ? int(3) : 0);
  for (let s = 0; s < solids; s++) {
    lines.push(`${kw("solid")}${rand() < 0.7 ? ws + pick(["part", "a b", "", "日本", "x y"]) : ""}`);
    const facets = int(6);
    for (let f = 0; f < facets; f++) {
      const normal = rand() < 0.1 ? "" : rand() < 0.1 ? `${ws}${coordText()}` : `${ws}${coordText()}${ws}${coordText()}${ws}${coordText()}${rand() < 0.1 ? ws + "9" : ""}`;
      lines.push(`${ws}${kw("facet")} ${kw("normal")}${normal}`);
      lines.push(`${ws}${kw("outer")} ${kw("loop")}`);
      const corners = pick([3, 3, 3, 3, 4, 2, 0, 5, 9]);
      for (let c = 0; c < corners; c++) {
        const v = rand() < 0.8 ? [int(3), int(3), int(3)].map(String) : [coordText(), coordText(), coordText()];
        if (rand() < 0.03) v.length = int(3);
        lines.push(`${ws}${kw("vertex")}${v.length ? ws + v.join(ws) : ""}${rand() < 0.05 ? ws + "extra" : ""}`);
      }
      if (rand() < 0.95) lines.push(`${ws}${kw("endloop")}`);
      if (rand() < 0.95) lines.push(`${ws}${kw("endfacet")}`);
    }
    if (rand() < 0.9) lines.push(`${kw("endsolid")}${rand() < 0.5 ? " " + pick(["part", ""]) : ""}`);
  }
  let text = lines.join(br) + (rand() < 0.7 ? br : "");
  if (rand() < 0.1) text = "﻿" + text;
  return text;
}

function cutOrChange(bytesIn: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.15) return bytesIn.subarray(0, int(bytesIn.length + 1));
  if (r < 0.25 && bytesIn.length) {
    const out = bytesIn.slice();
    out[int(out.length)] = int(256);
    return out;
  }
  return bytesIn;
}

const rounds = Number(process.env.STL_WASM_ROUNDS ?? 1);
for (let k = 0; k < 2000 * rounds; k++) {
  const file = rand() < 0.5 ? madeUpBinary() : enc(madeUpAscii());
  compare(file, pick(["model", "", "日本 part", "a b"]));
  compare(cutOrChange(file), "cut");
}
check(!firstDiff, `${(2000 * rounds).toLocaleString("en")} made-up files, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// a facet of many corners (a long loop) and a file of many solids, each one read the same
{
  const corners = Array.from({ length: 400 }, (_, i) => `vertex ${i} ${(i * 7) % 13} ${(i * 3) % 5}`).join("\n");
  const long = enc(`solid long\nfacet normal 0 0 1\nouter loop\n${corners}\nendloop\nendfacet\nendsolid\n`);
  compare(long, "long");
  // more than 32 corners with one repeated, and a -0 that repeats a 0: degenerate, both ways of reading it
  const dup = enc(`solid dup\nfacet normal 0 0 1\nouter loop\n${corners}\nvertex 5 ${(5 * 7) % 13} ${(5 * 3) % 5}\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex -0 0 0\n${corners}\nvertex 0 0 0\nendloop\nendfacet\nendsolid\n`);
  compare(dup, "dup");
  check(parseStl(dup, "dup").skipped["degenerate facet"] === 2, "long loops with a repeated corner are degenerate");
  const many = enc(Array.from({ length: 50 }, (_, i) => `solid s${i}\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 ${i} 0\nvertex 0 1 ${i}\nendloop\nendfacet\nendsolid s${i}`).join("\n"));
  compare(many, "many");
  check(!firstDiff, `long loops and many solids read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- samples ----------------------------------------------------------------------------------------------------

const folder = process.env.STL_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/stl`;
if (existsSync(folder)) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.stl$/i.test(n) ? [p] : [];
    });
  const files = walk(folder).sort();
  for (const f of files) compare(new Uint8Array(readFileSync(f)), f.slice(folder.length + 1));
  check(!firstDiff, `${files.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no STL sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 200;
  const facets: { n: number[]; v: number[]; attr?: number }[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const p = (i: number, j: number): number[] => [i / n, j / n, Math.sin(i / 9) * Math.cos(j / 7)];
      facets.push({ n: NORMAL_Z, v: [...p(x, y), ...p(x + 1, y), ...p(x, y + 1)], attr: (x % 2) * (0x8000 | 31) });
      facets.push({ n: NORMAL_Z, v: [...p(x + 1, y), ...p(x + 1, y + 1), ...p(x, y + 1)], attr: 0 });
    }
  const big = binary(facets, "big");
  let t = performance.now();
  const ts = parseStlTs(big, "big");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(0, [big, "big"]);
  const rustMs = performance.now() - t;
  // index.ts keeps such a file in TypeScript, which is faster here
  check(differ(rust, ts) === "", `a binary STL of ${facets.length.toLocaleString("en")} facets reads the same: TypeScript ${tsMs.toFixed(0)} ms, stl.wasm ${rustMs.toFixed(0)} ms (parseStl reads it in TypeScript)`);

  const lines: string[] = ["solid big"];
  for (const f of facets) {
    lines.push(`facet normal 0 0 1`, "outer loop", `vertex ${f.v[0]} ${f.v[1]} ${f.v[2]}`, `vertex ${f.v[3]} ${f.v[4]} ${f.v[5]}`, `vertex ${f.v[6]} ${f.v[7]} ${f.v[8]}`, "endloop", "endfacet");
  }
  lines.push("endsolid big");
  const text = enc(lines.join("\n"));
  t = performance.now();
  const ts2 = parseStlTs(text, "big");
  const ts2Ms = performance.now() - t;
  t = performance.now();
  const rust2 = parseStl(text, "big");
  const rust2Ms = performance.now() - t;
  check(differ(rust2, ts2) === "", `an ASCII STL of ${facets.length.toLocaleString("en")} facets (${(text.length / 1e6).toFixed(1)} MB) reads the same: TypeScript ${ts2Ms.toFixed(0)} ms, stl.wasm ${rust2Ms.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0), ""]) === NO_WASM && differ(parseStl(FIXED[0]!, "cube"), parseStlTs(FIXED[0]!, "cube")) === "", "with no module, parseStl is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
