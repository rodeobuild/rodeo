// Checks dwg.wasm's op 2 (rust/src/write.rs, dwgFromDxf) against write.ts's dwgFromDxfTs to the bit, with the same save
// time and GUIDs (the module takes them as input, so it has no clock or randomness). Run from web/:
//   npx tsx packages/dwg/src/dwgWriteWasm.check.ts </dev/null
// Inputs: the blank drawing and the app's own drawings (blankDrawing and openVwx, exported as AutoCAD 2000 DXF with
// exportDxf; with xref blocks put in, dwgFixture.ts), a seeded made-up DXF covering every entity, table, dimension,
// viewport and layout kind (and odd names), the AC1015 DXF samples under version-samples/dxf, and the vwx samples under version-samples/vwx-rosetta (every fifth)
// and vwx (files up to 8 MB). Each output is read back with parseDwg. A module hand-off, a trap, or any difference is a
// failure; an error must match its message. Times the largest DXF sample, module and TypeScript, warm, copies included.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf } from "@rodeo.build/dxf/write";
import { parseDwg } from "./read.ts";
import { dwgFromDxfTs, type WriteEnv } from "./write.ts";
import { wasm } from "./wasm.ts";
import { withXrefBlocks } from "./dwgFixture.ts";

let failures = 0;
let compared = 0;
let handed = 0;
let readBack = 0;
const diffs: string[] = [];
function fail(what: string): void {
  failures++;
  if (diffs.length < 12) diffs.push(what);
}

const module = readFileSync(new URL("../dwg.wasm", import.meta.url));
await wasm.use(module);
console.log(`${wasm.inUse() ? "ok  " : "FAIL"} dwg.wasm starts (${module.length.toLocaleString("en")} bytes)`);
if (!wasm.inUse()) failures++;

const ENV: WriteEnv = {
  now: 1765238400123,
  fingerprint: "{0A1B2C3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D}",
  version: "{11111111-2222-4333-8444-555566667777}",
};

/** Compares the module's op 2 with dwgFromDxfTs on one DXF text, then reads the module's file back. */
function same(label: string, text: string): void {
  let expected: unknown;
  try {
    expected = { value: dwgFromDxfTs(text, ENV) };
  } catch (e) {
    expected = { error: (e as Error).message };
  }
  let got: unknown;
  try {
    got = { value: wasm.strict(2, [text, ENV.now, ENV.fingerprint, ENV.version]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      fail(`${label}: the module handed it to TypeScript (${(e as Error).message})`);
      return;
    }
    got = { error: (e as Error).message };
  }
  compared++;
  const d = differ(got, expected);
  if (d) fail(`${label}: ${d}`);
  const value = (got as { value?: { bytes: Uint8Array } }).value;
  if (value) {
    try {
      parseDwg(value.bytes);
      readBack++;
    } catch (e) {
      fail(`${label}: the module's file does not read back (${(e as Error).message})`);
    }
  }
}

// ---- made-up DXF text -------------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LAYERS = ["0", "Walls", "Design Layer-1", "odd name !@#", "Ünïcode", "a/b", "x".repeat(40)];

/** A DXF text with a seeded mix of every entity kind the writer takes, with odd values, missing groups and odd names. */
function madeUp(seed: number, count: number): string {
  const r = rng(seed);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const num = (lo: number, hi: number): number => +(lo + (hi - lo) * r()).toFixed(6);
  const out: string[] = [];
  const g = (code: number, v: string | number): void => {
    out.push(String(code), String(v));
  };
  let handle = 0x100 + seed * 1000;
  const ent = (type: string): void => {
    g(0, type);
    g(5, (handle++).toString(16).toUpperCase());
    g(8, pick(LAYERS));
  };
  const pt = (code: number): void => {
    g(code, num(-500, 500));
    g(code + 10, num(-500, 500));
    g(code + 20, r() < 0.2 ? 0 : num(-50, 50));
  };
  const kinds: Array<() => void> = [
    () => { ent("LINE"); pt(10); pt(11); },
    () => { ent("CIRCLE"); pt(10); g(40, num(0, 80)); },
    () => { ent("ARC"); pt(10); g(40, num(0, 80)); g(50, num(0, 360)); g(51, num(0, 360)); },
    () => { ent("ELLIPSE"); pt(10); pt(11); g(40, num(0.01, 1)); g(41, 0); g(42, Math.PI * 2); },
    () => { ent("POINT"); pt(10); },
    () => { ent("SOLID"); pt(10); pt(11); pt(12); pt(13); },
    () => { ent("3DFACE"); pt(10); pt(11); pt(12); pt(13); },
    () => { ent("TEXT"); pt(10); g(40, num(1, 20)); g(1, pick(["Hello", "a\\Ptwo", "", "ümlaut"])); g(50, num(0, 90)); g(7, pick(["Standard", "txt", "Missing"])); },
    () => { ent("MTEXT"); pt(10); g(40, num(1, 20)); g(1, "line one\\Pline two {\\fArial;x}"); g(71, 1); },
    () => {
      ent("LWPOLYLINE");
      const n = 2 + Math.floor(r() * 5);
      g(90, n);
      g(70, r() < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        g(10, num(-100, 100));
        if (r() < 0.8) g(20, num(-100, 100));
      }
    },
    () => {
      ent("POLYLINE");
      g(66, 1);
      g(70, pick([0, 8, 16, 64]));
      for (let i = 0; i < 3; i++) { g(0, "VERTEX"); g(8, pick(LAYERS)); pt(10); }
      g(0, "SEQEND");
    },
    () => { ent("SPLINE"); g(70, 8); g(71, 3); g(73, 4); g(74, 0); g(40, 0); g(40, 0); g(40, 1); g(40, 1); for (let i = 0; i < 4; i++) pt(10); },
    () => {
      ent("INSERT");
      g(2, pick(["BLK", "BLK", "Missing block", "*Model_Space"]));
      pt(10);
      g(41, num(0.5, 2)); g(42, 1); g(43, 1); g(50, num(0, 360));
      g(66, 1);
      g(0, "ATTRIB"); g(8, "0"); pt(10); g(1, "ATTR VALUE"); g(2, "TAG");
      g(0, "SEQEND");
    },
    () => { ent("HATCH"); g(2, "SOLID"); g(70, 1); g(71, 0); g(91, 1); g(92, 2); g(93, 3); pt(10); pt(11); pt(12); g(97, 0); },
    () => {
      ent("DIMENSION");
      g(2, "*D1");
      g(70, pick([0, 1, 2, 3, 4, 5, 6, 32, 64]));
      pt(10); pt(11); pt(12); pt(13); pt(14);
      g(1, "<>"); g(3, "Standard"); g(40, num(0.5, 2));
    },
    () => { ent("VIEWPORT"); pt(10); g(40, num(10, 300)); g(41, num(10, 200)); g(68, 2); g(69, 1); },
    () => { ent("IMAGE"); pt(10); g(340, "0"); },
    () => { ent("HIDDEN_PAYLOAD"); pt(10); },
  ];
  for (let i = 0; i < count; i++) pick(kinds)();
  const head = [
    "0", "SECTION", "2", "HEADER",
    "9", "$ACADVER", "1", "AC1015",
    "9", "$INSUNITS", "70", String(Math.floor(r() * 25)),
    "9", "$MEASUREMENT", "70", String(Math.floor(r() * 2)),
    "9", "$DIMSCALE", "40", num(0.1, 5).toString(),
    "0", "ENDSEC",
  ];
  const tables = [
    "0", "SECTION", "2", "TABLES",
    "0", "TABLE", "2", "LAYER",
    ...LAYERS.flatMap((name, i) => ["0", "LAYER", "5", (0x20 + i).toString(16), "100", "AcDbLayerTableRecord", "2", name, "70", "0", "62", String(i + 1), "6", "CONTINUOUS"]),
    "0", "ENDTAB",
    "0", "ENDSEC",
  ];
  const blocks = [
    "0", "SECTION", "2", "BLOCKS",
    "0", "BLOCK", "8", "0", "2", "BLK", "70", "0",
    "0", "LINE", "8", "0", "10", "0", "20", "0", "30", "0", "11", "10", "21", "10", "31", "0",
    "0", "ENDBLK",
    "0", "ENDSEC",
  ];
  const body = ["0", "SECTION", "2", "ENTITIES", ...out, "0", "ENDSEC", "0", "EOF"];
  return [...head, ...tables, ...blocks, ...body].join("\n") + "\n";
}

for (let seed = 1; seed <= 60; seed++) same(`made-up seed ${seed}`, madeUp(seed, 10 + ((seed * 7) % 60)));
same("made-up empty", "0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n");
same("made-up empty text", "");
same("made-up bad group", "0\nSECTION\nxx\nHEADER\n");

// ---- the app's own drawings, and the samples ----------------------------------------------------------------------------

const scratch = join(homedir(), "Desktop/openvwx-scratch/version-samples");

function filesUnder(dir: string, keep: (name: string) => boolean): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) found.push(...filesUnder(p, keep));
    else if (keep(name)) found.push(p);
  }
  return found;
}

const blank = exportDxf(openVwx(blankDrawing("mm"), "dwg-check.vwx").doc, { version: "2000" });
same("blank drawing", blank);
// xref blocks (a BLOCK of group 70 bit 4, and bit 8 overlaid, keeping its path) as xref block records
same("blank drawing with two xrefs", withXrefBlocks(blank, ["SITE", "NEST"]));
same("blank drawing with an overlaid xref", withXrefBlocks(blank, ["OVER"]).replace("2\nOVER\n70\n4\n", "2\nOVER\n70\n12\n"));

let dxfs = 0;
let largest = { path: "", text: "" };
for (const path of filesUnder(join(scratch, "dxf/AC1015"), (n) => n.endsWith(".dxf"))) {
  const text = readFileSync(path, "utf8");
  dxfs++;
  if (text.length > largest.text.length) largest = { path, text };
  same(path.slice(scratch.length + 1), text);
}

let vwxs = 0;
let vwxSkipped = 0;
const rosetta = filesUnder(join(scratch, "vwx-rosetta"), (n) => n.endsWith(".vwx"));
const vwxAll = [...rosetta.filter((_, i) => i % 5 === 0), ...filesUnder(join(scratch, "vwx"), (n) => n.endsWith(".vwx"))];
for (const path of vwxAll) {
  const bytes = readFileSync(path);
  if (bytes.length > 8 * 1024 * 1024) {
    vwxSkipped++;
    continue;
  }
  let text: string;
  try {
    text = exportDxf(openVwx(bytes, path.split("/").pop()!).doc, { version: "2000" });
  } catch {
    vwxSkipped++;
    continue;
  }
  vwxs++;
  same(path.slice(scratch.length + 1), text);
}

// ---- timing: the largest AC1015 sample, warm, copies in and out included -----------------------------------------------

function median(f: () => unknown): number {
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    f();
    times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[1]!;
}
const tsMs = median(() => dwgFromDxfTs(largest.text, ENV));
const modMs = median(() => wasm.strict(2, [largest.text, ENV.now, ENV.fingerprint, ENV.version]));

console.log(`${failures === 0 ? "ok  " : "FAIL"} ${compared} DXF texts compared to the bit (${handed} handed to TypeScript, ${readBack} read back)`);
console.log(`     made-up: 60 seeds + 3 edge cases; blank drawing; ${dxfs} AC1015 DXF samples; ${vwxs} vwx files (${vwxSkipped} skipped: over 8 MB or not exported)`);
console.log(`     largest DXF ${largest.path.slice(scratch.length + 1)} (${(largest.text.length / 1e6).toFixed(2)} MB): TypeScript ${tsMs.toFixed(0)} ms, module ${modMs.toFixed(0)} ms (median of 3)`);
for (const d of diffs) console.log(`     ${d}`);
if (failures) {
  console.log(`FAIL ${failures} failure(s)`);
  process.exit(1);
}
console.log("ok   dwgWriteWasm.check passes");
