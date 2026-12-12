// Checks that `dxf.read` (the FormatLib), which hands a text DXF's bytes to parseDxf as they are, gives the drawing that
// decoding the text first gave (UTF-8 when the bytes are valid UTF-8, else the code page $DWGCODEPAGE names, Windows-1252
// when it names none): on the public DXF samples (~/Desktop/openvwx-scratch/version-samples/dxf, recursively, or
// DXF_SAMPLES), a made-up 10 MB file, and copies with a byte order mark, cut short, with a byte past ASCII, and a file
// in Windows-1252; with dxf.wasm handed over and without. Then it times the two. Run from web/:
//   npx tsx packages/dxf/src/dxfBytes.check.ts

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { dxf, parseDxf, wasm } from "./index.ts";
import { dxfCodePage, dxfTextDecoder, isBinaryDxf, type DxfDrawing } from "./read.ts";

const module = readFileSync(new URL("../dxf.wasm", import.meta.url));

/** The text the FormatLib decoded before giving it to parseDxf (what it did up to 2026-12-12). */
function dxfText(bytes: Uint8Array): string {
  let utf8 = true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    utf8 = false;
  }
  return dxfTextDecoder(utf8 ? "utf-8" : (dxfCodePage(bytes) ?? "windows-1252")).decode(bytes);
}

const read = (bytes: Uint8Array): DxfDrawing => (dxf.read as (b: Uint8Array) => DxfDrawing)(bytes);
const plain = (d: DxfDrawing): unknown => ({ ...d, hiddenLayers: [...d.hiddenLayers] });
function outcome(f: () => DxfDrawing): unknown {
  try {
    return plain(f());
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const root = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
const files: string[] = [];
(function walk(dir: string): void {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.dxf$/i.test(n)) files.push(p);
  }
})(root);
files.sort();

const cases: [string, Uint8Array][] = [];
for (const p of files) {
  const b = new Uint8Array(readFileSync(p));
  if (isBinaryDxf(b)) continue;
  const label = p.slice(root.length + 1);
  cases.push([label, b]);
  cases.push([`${label} with a byte order mark`, new Uint8Array([0xef, 0xbb, 0xbf, ...b])]);
  cases.push([`${label} cut`, b.slice(0, Math.floor(b.length * 0.37))]);
  const c = b.slice();
  c[Math.floor(c.length / 2)] = 0xe9;
  cases.push([`${label} with a byte past ASCII`, c]);
}
const enc = new TextEncoder();
cases.push(["a Windows-1252 file", enc.encode("0\nSECTION\n2\nHEADER\n9\n$DWGCODEPAGE\n3\nANSI_1252\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n1\nX\n0\nENDSEC\n0\nEOF\n").map((x) => (x === 0x58 ? 0xe9 : x))]);
const lines = Array.from({ length: 200000 }, (_, i) => `0\nLINE\n8\nL${i % 50}\n10\n${i}\n20\n${i % 89}\n30\n0\n11\n${i % 13}\n21\n${i % 7}\n31\n0`).join("\n");
const big = enc.encode(`0\nSECTION\n2\nENTITIES\n${lines}\n0\nENDSEC\n0\nEOF\n`);
cases.push(["a made-up 10 MB file", big]);

let failures = 0;
for (const withModule of [true, false]) {
  await wasm.use(withModule ? module : null);
  for (const [label, bytes] of cases) {
    const d = differ(outcome(() => read(bytes)), outcome(() => parseDxf(dxfText(bytes), new Map(), new Map())));
    if (d) {
      failures++;
      if (failures <= 20) console.log(`FAIL ${label} (${withModule ? "module" : "TypeScript"}): ${d}`);
    }
  }
}
console.log(`${cases.length} files read both ways, with the module and without`);

await wasm.use(module);
function best(f: () => unknown): number {
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    try {
      f();
    } catch {
      // a cut file may not read; it is timed all the same
    }
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
let bytesMs = 0;
let textMs = 0;
for (const p of files) {
  const b = new Uint8Array(readFileSync(p));
  if (isBinaryDxf(b)) continue;
  bytesMs += best(() => read(b));
  textMs += best(() => parseDxf(dxfText(b)));
}
console.log(`time the public text DXF files with the module: bytes ${bytesMs.toFixed(0)} ms, decoded first ${textMs.toFixed(0)} ms`);
console.log(`time the made-up 10 MB file: bytes ${best(() => read(big)).toFixed(0)} ms, decoded first ${best(() => parseDxf(dxfText(big))).toFixed(0)} ms`);

if (failures > 0) {
  console.log(`FAIL ${failures} differences`);
  process.exit(1);
}
console.log("ok: dxf.read gives the drawing decoding the text first gave");
