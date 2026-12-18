// Checks vwplugin.wasm (the Rust in ../rust) against read.ts: the same plug-in, or the same error, to the bit, and the same
// routing. Run from web/:
//   npx tsx packages/vwplugin/src/vwpluginWasm.check.ts </dev/null
// On the plug-in files vwplugin.check.ts builds (its builders copied here), thousands of made-up plug-in files (every kind,
// every parameter type, popups and radio buttons with and without names for their choices, encrypted and Python and
// Vectorscript scripts, CR and BOM and zero bytes in them, invalid UTF-8 for the windows-1252 fallback, icons that are PNG
// and not, headers with counts and offsets out of range), the same files cut short and with bytes and header fields changed,
// and a 20 MB plug-in timed (TypeScript, then WebAssembly). Set VWPLUGIN_WASM_ROUNDS for more made-up files (default 1).
// `npx tsx scripts/rust.ts check` makes sure vwplugin.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { controlPointsOfTs, objectShapeTs, readVwPlugin as readVwPluginTs, type VwParam } from "./read.ts";
import { readVwPlugin } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../vwplugin.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `vwplugin.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's plug-in or message, and vwplugin.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readVwPluginTs(file)), rust: run(() => wasm.strict(0, [file])) };
}

let compared = 0;
let firstDiff = "";
function compare(file: Uint8Array, what = ""): void {
  const { ts, rust } = both(file);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${what} (${file.length} bytes, starts ${JSON.stringify(Array.from(file.subarray(0, 16)))})`;
}

// ---- the check's own files (vwplugin.check.ts's builders) ----------------------------------------------------------

const utf8 = new TextEncoder();

/** A Pascal string in a field `size` bytes long (or just as long as it is, with size 0). Text or raw bytes. */
function pascal(text: string | Uint8Array, size = 0): Uint8Array {
  const b = typeof text === "string" ? utf8.encode(text) : text;
  const n = Math.min(b.length, size ? size - 1 : 255);
  const out = new Uint8Array(size || n + 1);
  out[0] = n;
  out.set(b.subarray(0, n), 1);
  return out;
}

interface Param {
  name: string | Uint8Array;
  label: string | Uint8Array;
  type: number;
  dflt: string | Uint8Array;
  metric?: string | Uint8Array;
  choices?: [string | Uint8Array, string | Uint8Array][];
}

function writePlugin(kind: number, name: string | Uint8Array, category: string | Uint8Array, script: Uint8Array, params: Param[], icon: Uint8Array, version = 13): Uint8Array {
  const parts: Uint8Array[] = [];
  let end = 0x8b0 + 2 + 4 * params.length;
  const place = (b: Uint8Array): number => {
    const at = end;
    parts.push(b);
    end += b.length;
    return at;
  };
  const scriptAt = place(script);
  const labels = new Uint8Array(65 * params.length);
  params.forEach((p, i) => labels.set(pascal(p.label, 65), 65 * i));
  const labelsAt = place(labels);
  const iconAt = place(icon);
  const paramAt = params.map((p) => {
    const choices = (p.choices ?? []).flatMap(([v, l]) => [pascal(v), pascal(l)]);
    const head = new Uint8Array(21 + 2 + 128 + 128 + 2);
    head.set(pascal(p.name, 21));
    new DataView(head.buffer).setUint16(21, p.type, true);
    head.set(pascal(p.dflt, 128), 23);
    head.set(pascal(p.metric ?? "", 128), 23 + 128);
    new DataView(head.buffer).setUint16(23 + 256, choices.length / 2, true);
    return place(new Uint8Array([...head, ...choices.flatMap((c) => [...c])]));
  });
  const out = new Uint8Array(end);
  const v = new DataView(out.buffer);
  out.set(utf8.encode("MCVS"));
  out[4] = kind;
  out.set(pascal(name, 64), 0x06);
  out.set(pascal(category, 64), 0x46);
  v.setUint16(0x86, version, true);
  v.setUint32(0x88, scriptAt, true);
  v.setUint32(0x8c, script.length, true);
  v.setUint32(0x94, labelsAt, true);
  v.setUint32(0x98, labelsAt + labels.length, true);
  v.setUint32(0xe2, iconAt, true);
  v.setUint32(0xe6, icon.length, true);
  v.setUint16(0x8b0, params.length, true);
  paramAt.forEach((at, i) => v.setUint32(0x8b2 + 4 * i, at, true));
  let at = 0x8b2 + 4 * params.length;
  for (const b of parts) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const SCRIPT = "import vs\r\nok, name, h, rec, wall = vs.GetCustomObjectInfo()\r\nvs.Rect(0, -vs.PBoxHeight / 2, vs.PBoxWidth, vs.PBoxHeight / 2)\r\n";
const PARAMS: Param[] = [
  { name: "Depth", label: "Depth of shelf", type: 7, dflt: '12"', metric: "300" },
  { name: "Finish", label: "Finish", type: 8, dflt: "Oak", choices: [["Oak", "Oak veneer"], ["Ash", ""]] },
  { name: "Show Legs", label: "Show legs", type: 2, dflt: "True" },
  { name: "Note", label: "Ünïcode note", type: 4, dflt: "Größe" },
];

{
  compare(writePlugin(2, "Shelf", "Furniture", utf8.encode(SCRIPT + "\0junk"), PARAMS, PNG), "the check's shelf");
  compare(writePlugin(0, "Locked", "", new Uint8Array([0x80, 0xfc, 0xff, 0xff, 0x9e, 0x8d]), [], new Uint8Array(0)), "the check's locked command");
  compare(writePlugin(1, "Tool", "", utf8.encode(SCRIPT), [], PNG, 11), "a tool, version 11");
  compare(new Uint8Array(0), "empty");
  compare(new Uint8Array(8), "eight zeros");
  compare(writePlugin(2, "Shelf", "Furniture", utf8.encode(SCRIPT + "\0junk"), PARAMS, PNG).subarray(0, 0x200), "the check's shelf cut to 512 bytes");
}
check(!firstDiff, `the check's own files read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files -------------------------------------------------------------------------------------------------

let seed = 7741;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const NAMES = ["Shelf", "", "Ünïcode", "a\u{1F4A9}b", "x".repeat(70), "tab\there", "BOM", "﻿bom", "日本語の名前", "nul\0in", "lone\uD800"];
const BAD_UTF8 = new Uint8Array([0x52, 0xe9, 0x73, 0x75, 0x6d, 0xe9, 0xff, 0xfe, 0xc3]);
const LABELS = ["Depth", "Show legs", "", "Größe", "x".repeat(80), "ok"];
const TYPES = [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 18, 0, 5, 6, 12, 999, 65535];
const SCRIPTS = [
  SCRIPT,
  "PROCEDURE Shelf;\r\nBEGIN\r\nEND;\r\n",
  "{ comment }\n  function Thing(x: integer): integer;\n",
  "(* block *)\n// line\nprocedure  _x (a);",
  "procedure 9bad;",
  "FUNCTION Ok_1(a);",
  "procedure Ok　;",
  "﻿procedure Bom;",
  "\n\n\r\r\nimport vs\r",
  "procedure Ünï;",
  "",
  "print('hi')\0ignored",
];

function madeUpScriptBytes(): Uint8Array {
  if (int(5) === 0) {
    const n = int(200);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = int(256);
    return out;
  }
  if (int(8) === 0) return new Uint8Array([0x80, 0xfc, 0xff, 0xff, ...Array.from({ length: int(20) }, () => int(256))]);
  if (int(6) === 0) return new Uint8Array([0xef, 0xbb, 0xbf, ...utf8.encode(pick(SCRIPTS))]);
  if (int(7) === 0) return BAD_UTF8;
  return utf8.encode(pick(SCRIPTS));
}

function madeUpParam(): Param {
  const choices: [string | Uint8Array, string | Uint8Array][] = [];
  const nc = int(4) === 0 ? int(5) : 0;
  for (let k = 0; k < nc; k++) choices.push([pick(["Oak", "", "Ash", "Ünï", "x"]), rand() < 0.4 ? "" : pick(["Oak veneer", "Ash", "Größe", "y".repeat(60)])]);
  if (rand() < 0.05) choices.push([BAD_UTF8, new Uint8Array([0x80, 0x9f])]);
  return {
    name: rand() < 0.05 ? BAD_UTF8 : pick(["Depth", "Show Legs", "", "P", "Ünï", "x".repeat(30), "Finish"]),
    label: rand() < 0.3 ? "" : rand() < 0.05 ? BAD_UTF8 : pick(LABELS),
    type: pick(TYPES),
    dflt: pick(['12"', "Oak", "", "True", "1.5", "Größe", "\u{1F600}".repeat(40)]),
    metric: rand() < 0.5 ? pick(["300", "", "1,2"]) : undefined,
    choices,
  };
}

function madeUpPlugin(): Uint8Array {
  const kind = pick([0, 1, 2, 2, 1, 0, 3]);
  const name = pick(NAMES);
  const category = pick(["Furniture", "", "Ünï", "Walls"]);
  const params = Array.from({ length: int(4) === 0 ? 0 : int(7) }, madeUpParam);
  const icon = rand() < 0.6 ? PNG : rand() < 0.5 ? new Uint8Array(0) : new Uint8Array(Array.from({ length: int(30) }, () => int(256)));
  const version = pick([13, 11, 12, 0, 65535, 14]);
  return writePlugin(kind, name, category, madeUpScriptBytes(), params, icon, version);
}

/** A plug-in cut short, or with bytes or header fields changed, as a damaged file is. */
function damaged(file: Uint8Array): Uint8Array {
  const out = file.slice();
  const r = rand();
  if (r < 0.25) return out.slice(0, int(out.length + 1));
  if (r < 0.5) {
    for (let k = 0; k < 1 + int(4); k++) if (out.length) out[int(out.length)] = int(256);
    return out;
  }
  if (r < 0.75 && out.length > 0x100) {
    // a u32 header field (script, labels, icon, a parameter's offset) replaced
    const at = pick([0x88, 0x8c, 0x94, 0x98, 0xe2, 0xe6, 0x8b2, 0x8b6, 0x8ba, int(Math.min(out.length - 4, 0x900))]);
    if (at + 4 <= out.length) new DataView(out.buffer).setUint32(at, pick([0, 1, 0xffffffff, out.length, out.length - 1, int(out.length + 64), 0x7fffffff]), true);
    return out;
  }
  if (out.length >= 0x8b2) new DataView(out.buffer).setUint16(0x8b0, pick([0, 1, 65535, int(65536)]), true);
  return out;
}

const rounds = Number(process.env.VWPLUGIN_WASM_ROUNDS ?? 1);
for (let k = 0; k < 4000 * rounds; k++) {
  const file = madeUpPlugin();
  compare(file, `made-up plug-in ${k}`);
  if (k % 2 === 0) compare(damaged(file), `damaged plug-in ${k}`);
}
for (let k = 0; k < 2000 * rounds; k++) {
  const r = rand();
  // any bytes at all, with the MCVS start and the kind byte, and with none
  const n = 5 + int(300);
  const file = new Uint8Array(n);
  for (let i = 0; i < n; i++) file[i] = int(256);
  if (r < 0.7) file.set(utf8.encode("MCVS"));
  if (r < 0.7) file[4] = pick([0, 1, 2, 3]);
  compare(file, `random bytes ${k}`);
}
check(!firstDiff, `${(6000 * rounds).toLocaleString("en")} made-up and damaged plug-ins read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// every cut length of a plug-in with two parameters, choices and an icon
{
  const whole = writePlugin(2, "Shelf", "Furniture", utf8.encode(SCRIPT), PARAMS, PNG);
  for (let n = 0; n <= whole.length; n++) compare(whole.slice(0, n), `the shelf cut to ${n} bytes`);
  check(!firstDiff, `the shelf cut at each of its ${whole.length + 1} lengths reads the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
  // and each byte of its header changed to each of a few values
  let changed = 0;
  for (let at = 0; at < 0x900; at++) {
    for (const v of [0, 0xff, 0x80, 0x0d]) {
      const f = whole.slice();
      f[at] = v;
      compare(f, `the shelf with byte ${at} = ${v}`);
      changed++;
    }
  }
  check(!firstDiff, `the shelf with ${changed.toLocaleString("en")} header bytes changed reads the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- a big plug-in, timed ------------------------------------------------------------------------------------------

{
  const line = "vs.Rect(0, -vs.PBoxHeight / 2, vs.PBoxWidth, vs.PBoxHeight / 2)  # a line of script\r\n";
  let script = "";
  while (script.length < 20_000_000) script += line;
  const bigParams: Param[] = Array.from({ length: 3000 }, (_, i) => ({
    name: `P${i}`,
    label: `Parameter ${i}`,
    type: pick([3, 8, 7, 10, 11]),
    dflt: String(i),
    metric: "1",
    choices: Array.from({ length: 5 }, (_, k) => [`v${k}`, `Value ${k}`] as [string, string]),
  }));
  const big = writePlugin(2, "Big", "Stress", utf8.encode(script), bigParams, PNG);
  let t = performance.now();
  const ts = readVwPluginTs(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(0, [big]);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB plug-in with 3,000 parameters reads the same: TypeScript ${tsMs.toFixed(0)} ms, vwplugin.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- controlPointsOf (operation 1) and objectShape (operation 2) on made-up parameters and scripts ----------------------

{
  let s = 0x7b1d;
  const rnd = (): number => {
    // mulberry32
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  let mismatches = 0;
  let withPairs = 0;
  let pairsTotal = 0;
  const kinds = ["x", "y", "x", "y", "integer", "other", "static", "dimension"] as const;
  for (let i = 0; i < 4000; i++) {
    const n = Math.floor(rnd() * 15);
    const params = Array.from({ length: n }, () => ({ kind: pick(kinds) }) as VwParam);
    const expected = controlPointsOfTs(params).flatMap((p) => [params.indexOf(p.x), params.indexOf(p.y)]);
    const got = wasm.strict(1, params.map((p) => p.kind));
    if (differ(got, expected) !== "") mismatches++;
    if (expected.length) withPairs++;
    pairsTotal += expected.length / 2;
  }
  check(mismatches === 0, `controlPointsOf: 4,000 made-up parameter lists, ${withPairs} with pairs (${pairsTotal} pairs), the module as controlPointsOfTs (${mismatches} mismatches)`);

  const words = [
    "vs.GetCustomObjectPath(h)", "GETCUSTOMOBJECTPATH", "GetCustomObjectProfileGroup", "GetCustomObjectPathX", "xGetCustomObjectPath",
    "PBoxWidth", "pboxheight", "PBoxWidthé", "é PBoxHeight", "PBoxWidth_", "PLineLength", "x = PLineLength", "PLineLengths",
    "ſPLineLength", "PControlPoint01X", "vs.Rect(0,0,1,1)", "", "\n", "Path", "PBoxHeight\n",
  ];
  const shapes: Record<string, number> = {};
  let shapeMismatches = 0;
  for (let i = 0; i < 4000; i++) {
    const sources = Array.from({ length: Math.floor(rnd() * 4) }, () => Array.from({ length: Math.floor(rnd() * 4) }, () => pick(words)).join(pick([" ", "\n", "(", ""])));
    const expected = objectShapeTs(sources);
    if (wasm.strict(2, sources) !== expected) shapeMismatches++;
    shapes[expected] = (shapes[expected] ?? 0) + 1;
  }
  check(shapeMismatches === 0, `objectShape: 4,000 made-up script sets (${Object.entries(shapes).map(([k, v]) => `${k} ${v}`).join(", ")}), the module as objectShapeTs (${shapeMismatches} mismatches)`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const shelf = writePlugin(2, "Shelf", "Furniture", utf8.encode(SCRIPT + "\0junk"), PARAMS, PNG);
check(differ(readVwPlugin(shelf), readVwPluginTs(shelf)) === "" && wasm.call(0, [shelf]) === NO_WASM, "with no module, readVwPlugin is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
