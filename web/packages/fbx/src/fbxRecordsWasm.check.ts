// Checks fbx.wasm's operation 2 (rust/src/flat.rs, made into records by fbxFlat.ts) against read.ts's fbxRecords: the
// same record tree, or the same error, to the bit (numbers by Object.is, bigints, texts, bytes, and every typed array
// of the same kind and length with a buffer of its own). Run from web/:
//   node --expose-gc --import tsx packages/fbx/src/fbxRecordsWasm.check.ts
// On binary files made up here (versions 6100 to 7700, every property type, raw and zlib arrays, names and texts that
// aren't UTF-8 or start with a byte order mark, arrays cut short or in an unknown encoding), ASCII files made up token
// by token (nested blocks, `a` lines holding words, texts, big whole numbers and blocks of their own, counts, commas,
// comments), the same files cut short and scrambled, the public samples under FBX_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/fbx) and big files, timed. Set FBX_RECORDS_ROUNDS for more made-up files.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { recordsOfFlat, type FlatRecords } from "./fbxFlat.ts";
import { asciiFbx, binaryFbx, gridScene, manyModels, type MadeNode, type MadeProp } from "./fbxMadeUp.check.ts";
import { fbxRecords as fbxRecordsTs, type Node } from "./read.ts";
import { fbxRecords, wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const module = readFileSync(new URL("../fbx.wasm", import.meta.url));
await wasm.use(module);
check(wasm.inUse(), `fbx.wasm starts (${module.length.toLocaleString("en")} bytes)`);

/** Where a typed array in the tree doesn't have a buffer of its own (read.ts gives each its own), or "". */
function sharedBuffer(top: Node[], at = ""): string {
  for (let i = 0; i < top.length; i++) {
    const n = top[i]!;
    for (let j = 0; j < n.props.length; j++) {
      const p = n.props[j];
      if (ArrayBuffer.isView(p) && (p.byteOffset !== 0 || p.buffer.byteLength !== p.byteLength)) return `${at}[${i}].props[${j}] shares a buffer`;
    }
    const d = sharedBuffer(n.children, `${at}[${i}].children`);
    if (d) return d;
  }
  return "";
}

const outcome = (f: () => Node[]): unknown => {
  try {
    const top = f();
    const shared = sharedBuffer(top);
    return shared ? { shared } : { top };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
};

let compared = 0;
let read = 0;
let refused = 0;
let firstDiff = "";
function compare(file: Uint8Array): void {
  const rust = outcome(() => recordsOfFlat(wasm.strict(2, [file]) as FlatRecords, file));
  const ts = outcome(() => fbxRecordsTs(file));
  compared++;
  if ((ts as { top?: unknown }).top) read++;
  else refused++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     first bytes ${JSON.stringify(new TextDecoder().decode(file.subarray(0, 160)))}`;
}
function report(what: string): void {
  check(!firstDiff, `${what}, ${read.toLocaleString("en")} read and ${refused.toLocaleString("en")} refused${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
  read = refused = 0;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

let seed = 11;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

// ---- the check's own files ----------------------------------------------------------------------------------------

const FIXED: Uint8Array[] = [
  binaryFbx(7400, gridScene(7400, 2, 2)),
  binaryFbx(6100, gridScene(6100, 1, 1, { floats: true })),
  binaryFbx(7500, gridScene(7500, 3, 2, { zlib: true })),
  binaryFbx(7700, manyModels(7700, 3, { zlib: true })),
  asciiFbx(7400, gridScene(7400, 2, 3)),
  asciiFbx(7500, manyModels(7500, 3)),
  enc("; FBX 7.4.0 project file\nA: 1, 2 {\n\ta: 1,2,3\n\tB: \"x\"\n\ta: 4 {\n\t\ta: 5\n\t}\n}\n"),
  enc("; FBX 7.4.0 project file\nA: 123456789012345678901234567890, -9007199254740993, +0, -0, 007, 1., .5, 1.e5, 1E+05 {\n\ta: 123456789012345678901234567890,x,\"3\",nan,-0\n}\n"),
  enc("﻿; FBX 7.4.0 project file\nA: w , : 1\n"),
  enc("; FBX 7.4.0 project file\nA: \"unclosed\n"),
  enc("; FBX 7.4.0 project file\n}\n"),
  enc("; FBX 7.4.0 project file\nA: {\n"),
  enc("; FBX 7.4.0 project file\n: x\n"),
  enc("; FBX 7.4.0 project file\na: 1,2\nb: { a: 3 { c: 4 } a: \"q\" }\n"),
  enc("; FBX\nA: *3 { a: 1,2,3 } B: *x\n"),
  Uint8Array.from([...enc("; FBX 7.4.0 project file\nA: \""), 0xff, 0xfe, ...enc("\" { a: 1 }\n")]),
  enc("Kaydara FBX Binary  \0"),
  enc("not an FBX file at all"),
  new Uint8Array(0),
];
for (const f of FIXED) compare(f);
report(`the check's own files give the same records (${FIXED.length})`);

// ---- made-up binary files ------------------------------------------------------------------------------------------

const NAMES: (string | Uint8Array)[] = ["Objects", "Model", "P", "Properties70", "a", "", "é名", Uint8Array.from([0xef, 0xbb, 0xbf, 0x41]), Uint8Array.from([0xff, 0x41, 0xc3])];
const TEXTS: (string | Uint8Array)[] = ["", "Lcl Translation", "Grid\x00\x01Model", "x".repeat(70), "名前", Uint8Array.from([0xef, 0xbb, 0xbf]), Uint8Array.from([0xc3, 0x28, 0x41]), Uint8Array.from([0xed, 0xa0, 0x80])];

function madeProp(): MadeProp {
  const r = int(14);
  const nums = (n: number, f: () => number): number[] => Array.from({ length: n }, f);
  switch (r) {
    case 0: return { t: "Y", v: int(65536) - 32768 };
    case 1: return { t: "C", v: int(3) };
    case 2: return { t: "I", v: int(2 ** 32) - 2 ** 31 };
    case 3: return { t: "F", v: pick([rand(), -0, NaN, Infinity, 1e-45, 3.4e38]) };
    case 4: return { t: "D", v: pick([rand() * 1e6, -0, NaN, -Infinity, 5e-324, Number.MAX_VALUE]) };
    case 5: return { t: "L", v: pick([0, 1, -1, 2 ** 53 + 1, -(2 ** 60), 2 ** 62]) };
    case 6: return { t: "S", v: pick(TEXTS) };
    case 7: return { t: "R", v: Uint8Array.from(nums(int(9), () => int(256))) };
    case 8: return { arr: "d", v: nums(int(12), () => pick([rand(), -0, NaN, 1e300])), zlib: rand() < 0.5 };
    case 9: return { arr: "f", v: nums(int(12), () => pick([rand(), -0, NaN, 1e-40])), zlib: rand() < 0.5 };
    case 10: return { arr: "i", v: nums(int(12), () => int(2 ** 32) - 2 ** 31), zlib: rand() < 0.5 };
    case 11: return { arr: "l", v: nums(int(6), () => int(1e9) - 5e8), zlib: rand() < 0.5 };
    case 12: return { arr: "b", v: nums(int(9), () => int(2)), zlib: rand() < 0.5 };
    default: return { arr: "c", v: nums(int(9), () => int(2)), zlib: rand() < 0.5 };
  }
}

function madeNode(depth: number): MadeNode {
  const props = Array.from({ length: int(6) }, madeProp);
  const children = depth < 4 && rand() < 0.5 ? Array.from({ length: 1 + int(4) }, () => madeNode(depth + 1)) : undefined;
  return { name: pick(NAMES), props, children };
}

/** A binary file whose array headers may then be made to lie (count past the data, an unknown encoding). */
function madeBinary(): Uint8Array {
  const version = pick([6100, 7100, 7200, 7300, 7400, 7500, 7700]);
  const top = rand() < 0.3 ? gridScene(version, 1 + int(4), 1 + int(4), { zlib: rand() < 0.5, floats: rand() < 0.5 }) : Array.from({ length: 1 + int(4) }, () => madeNode(0));
  const file = binaryFbx(version, top);
  if (rand() < 0.15) {
    // find an array header ("d", "f", "i", "l", "b" or "c" before a count) and make its count or encoding lie
    for (let tries = 0; tries < 40; tries++) {
      const at = int(file.length - 13);
      if (!"dfilbc".includes(String.fromCharCode(file[at]!))) continue;
      const dv = new DataView(file.buffer, file.byteOffset + at + 1, 12);
      if (rand() < 0.5) dv.setUint32(0, dv.getUint32(0, true) + 1 + int(5), true);
      else dv.setUint32(4, pick([2, 3, 0xffffffff]), true);
      break;
    }
  }
  return file;
}

// ---- made-up ASCII files -------------------------------------------------------------------------------------------

const WORDS = ["a", "a", "A", "Name", "P", "Vertices", "x", "nan", "inf", "-", "+", ".5e", "1e", "0x10", "Infinity", "é", "名"];
const NUMBERS = ["0", "1", "-1", "123456789012345678901234567890", "-9007199254740993", "9007199254740992", "+0", "-0", "007", "1.", ".5", "1.e5", "1E+05", "-1.5e-3", "1e999", "4.9e-324", "0.1", "2.5"];

function asciiValue(): string {
  const r = rand();
  if (r < 0.55) return pick(NUMBERS);
  if (r < 0.75) return pick(WORDS);
  if (r < 0.9) return `"${pick(["", "x", "a: 1", "{", "Lcl Translation", "名前", "12", "-0", "𝄞 clef", "café", "x".repeat(80) + "é"])}"`;
  return pick(["*3", "*", ",", ", ,"]);
}

function asciiRecord(depth: number, indent: string): string {
  const name = rand() < 0.25 ? "a" : pick(["Objects", "Model", "P", "A", "B", "Vertices"]);
  const values = Array.from({ length: int(6) }, asciiValue).join(pick([", ", ",", " "]));
  let out = `${indent}${name}: ${values}`;
  if (depth < 4 && rand() < 0.45) {
    const kids = Array.from({ length: 1 + int(4) }, () => asciiRecord(depth + 1, `${indent}\t`));
    out += ` {\n${kids.join("")}${indent}}`;
  }
  if (rand() < 0.1) out += ` ;${pick(["", " comment", " \"q", " {"])}`;
  return `${out}\n`;
}

function madeAscii(): Uint8Array {
  const head = pick(["; FBX 7.4.0 project file\n", "  ; FBX 6.1.0\n", "﻿; FBX 7.5.0 project file\n", "; FBX\n"]);
  const body = Array.from({ length: 1 + int(5) }, () => asciiRecord(0, "")).join("");
  return enc(head + body);
}

/** The same file cut short, with bytes changed, or with a stretch moved. */
function damaged(file: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.3) return file.slice(0, int(file.length + 1));
  const out = file.slice();
  if (r < 0.8) {
    const flips = 1 + int(4);
    for (let i = 0; i < flips; i++) out[int(out.length)] = rand() < 0.5 ? int(256) : pick([0x22, 0x3a, 0x7b, 0x7d, 0x2c, 0x2a, 0x3b, 0x0a, 0x61, 0x30]);
    return out;
  }
  const a = int(out.length), b = int(out.length);
  out.copyWithin(Math.min(a, b), Math.max(a, b), Math.max(a, b) + 1 + int(40));
  return out;
}

const rounds = Number(process.env.FBX_RECORDS_ROUNDS ?? 1);
for (const [what, make] of [["binary", madeBinary], ["ASCII", madeAscii]] as const) {
  const made = 2000 * rounds;
  const t0 = performance.now();
  for (let k = 0; k < made; k++) {
    const file = make();
    compare(file);
    compare(damaged(file));
    compare(damaged(file));
  }
  report(`${(made * 3).toLocaleString("en")} made-up ${what} files, whole, cut and scrambled, give the same records (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- samples --------------------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const folder = process.env.FBX_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/fbx`;
if (existsSync(folder)) {
  const files = walk(folder).filter((p) => /\.fbx$/i.test(p)).sort();
  for (const f of files) {
    const bytes = new Uint8Array(readFileSync(f));
    compare(bytes);
    for (let i = 0; i < 20; i++) compare(damaged(bytes));
  }
  report(`${files.length} samples, and 20 damaged copies of each, give the same records`);
} else console.log("no FBX sample folder; samples not compared");

// ---- nested past the module's depth ---------------------------------------------------------------------------------

{
  const fresh = async (): Promise<void> => {
    while (!wasm.inUse()) await new Promise((r) => setTimeout(r, 5));
  };
  const chain = (d: number): MadeNode => (d <= 1 ? { name: "Leaf", props: [{ t: "I", v: 1 }] } : { name: "N", props: [], children: [chain(d - 1)] });
  const deep: [string, Uint8Array][] = [
    ["a binary file nested 600 deep", binaryFbx(7400, [chain(600)])],
    ["an ASCII file nested 600 deep", enc(`; FBX 7.4.0 project file\n${"N: {\n".repeat(600)}a: 1\n${"}\n".repeat(600)}`)],
  ];
  for (const [what, file] of deep) {
    await fresh();
    const routed = outcome(() => fbxRecords(file));
    await fresh();
    let trapped = false;
    try {
      wasm.strict(2, [file]);
    } catch (e) {
      trapped = e instanceof WebAssembly.RuntimeError || e instanceof RangeError;
    }
    check(trapped && differ(routed, outcome(() => fbxRecordsTs(file))) === "", `${what}: the module traps and fbxRecords gives read.ts's`);
  }
  await fresh();
}

// ---- big, timed (warm, best of 5) -------------------------------------------------------------------------------------

{
  const best = (f: () => unknown): number => {
    let b = Infinity;
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      f();
      b = Math.min(b, performance.now() - t);
    }
    return b;
  };
  const big: [string, Uint8Array][] = [
    ["binary, 90,000 quads, raw arrays", binaryFbx(7400, gridScene(7400, 300, 300))],
    ["binary, 90,000 quads, zlib arrays", binaryFbx(7500, gridScene(7500, 300, 300, { zlib: true }))],
    ["ASCII, 90,000 quads", asciiFbx(7400, gridScene(7400, 300, 300))],
    ["binary, 5,000 models, zlib arrays", binaryFbx(7500, manyModels(7500, 5000, { zlib: true }))],
    ["ASCII, 5,000 models", asciiFbx(7400, manyModels(7400, 5000))],
  ];
  for (const [what, file] of big) {
    const same = differ(recordsOfFlat(wasm.strict(2, [file]) as FlatRecords, file), fbxRecordsTs(file)) === "";
    const ts = best(() => fbxRecordsTs(file));
    const rust = best(() => recordsOfFlat(wasm.strict(2, [file]) as FlatRecords, file));
    check(same, `${what} (${(file.length / 1e6).toFixed(1)} MB) gives the same records: TypeScript ${ts.toFixed(1)} ms, fbx.wasm ${rust.toFixed(1)} ms warm`);
  }
}

// ---- routing --------------------------------------------------------------------------------------------------------

{
  const file = binaryFbx(7500, manyModels(7500, 400, { zlib: true }));
  check(differ(outcome(() => fbxRecords(file)), outcome(() => fbxRecordsTs(file))) === "", "fbxRecords routed gives read.ts's records");
  await wasm.use(null);
  check(wasm.call(2, [file]) === NO_WASM && differ(outcome(() => fbxRecords(file)), outcome(() => fbxRecordsTs(file))) === "", "with no module, fbxRecords is read.ts's");
}

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
