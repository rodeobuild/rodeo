// Checks amf.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/amf/src/amfWasm.check.ts </dev/null
// On AMF texts made up here (every element and attribute the reader reads, units, colours, materials, constellations
// nested and looping, zipped files with duplicate and missing names, BOMs and UTF-16, numbers that are not numbers),
// on the same texts cut short and scrambled, on the public samples in AMF_SAMPLES (default:
// ~/Desktop/openvwx-scratch/version-samples/amf), and on a file of 320,000 triangles, timed. Set AMF_WASM_ROUNDS for more
// made-up texts (default 1). `npx tsx scripts/rust.ts check` makes sure amf.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { parseAmf as parseAmfTs } from "./read.ts";
import { parseAmf } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../amf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `amf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and amf.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parseAmfTs(file)), rust: run(() => wasm.strict(0, [file])) };
}

let compared = 0;
let models = 0;
let firstDiff = "";
function compare(file: Uint8Array, label = ""): void {
  const { ts, rust } = both(file);
  compared++;
  if ((ts as { model?: unknown }).model !== undefined) models++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}${label ? ` (${label})` : ""}\n     in ${JSON.stringify(new TextDecoder().decode(file).slice(0, 300))}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const utf16 = (s: string, be: boolean): Uint8Array => {
  const out = new Uint8Array(2 + s.length * 2);
  out.set(be ? [0xfe, 0xff] : [0xff, 0xfe]);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 + 2 * i] = be ? c >> 8 : c & 0xff;
    out[3 + 2 * i] = be ? c & 0xff : c >> 8;
  }
  return out;
};

const VERTS = `<vertices>
  <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>
  <vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex>
  <vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex>
</vertices>`;

// ---- the check's own files (the amf.check.ts examples in brief) -----------------------------------------------

const FIXED = [
  `<?xml version="1.0"?>
<amf>
  <material id="1"><color><r>1</r><g>0</g><b>0</b></color></material>
  <material id="2"><color><r>0</r><g>0</g><b>1</b><a>0.5</a></color></material>
  <object id="7"><metadata type="name">Bracket</metadata><mesh>${VERTS}
    <volume materialid="1"><metadata type="name">Red half</metadata><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume>
    <volume materialid="2"><triangle><v1>2</v1><v2>1</v2><v3>0</v3></triangle></volume>
  </mesh></object>
</amf>`,
  `<amf unit="inch"><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object></amf>`,
  `<amf><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>
  <constellation id="2">
    <instance objectid="1"><deltax>5</deltax><deltay>0</deltay><deltaz>0</deltaz><rx>90</rx><ry>0</ry><rz>0</rz></instance>
    <instance objectid="1"><deltax>-5</deltax><deltay>0</deltay><deltaz>0</deltaz></instance>
  </constellation></amf>`,
  `<amf><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>
  <constellation id="2"><instance objectid="1"><deltax>1</deltax><deltay>0</deltay><deltaz>0</deltaz></instance></constellation>
  <constellation id="3"><instance objectid="2"><deltax>0</deltax><deltay>10</deltay><deltaz>0</deltaz></instance>
    <instance objectid="2"><deltax>0</deltax><deltay>-10</deltay><deltaz>0</deltaz></instance></constellation></amf>`,
  `<amf><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3><edge><v1>0</v1><v2>1</v2><dx>0</dx></edge></triangle>
      <triangle><v1>0</v1><v2>1</v2><v3>9</v3></triangle></volume></mesh></object></amf>`,
  `<amf><object id="1"><mesh></mesh></object></amf>`,
  `<x/>`,
  "not xml at all <",
  "",
];
for (const [i, t] of FIXED.entries()) compare(enc(t), `fixed ${i}`);
check(!firstDiff, `the check's own files read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ----------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const maybe = (p: number, s: string): string => (rand() < p ? s : "");
/** a number as a file might write it: mostly plain, sometimes odd text */
const num = (): string =>
  pick([
    () => String(int(10)),
    () => (rand() * 20 - 10).toFixed(int(6)),
    () => String(rand() * 1e-3),
    () => pick(["-0", "1e3", ".5", "0x10", "NaN", "Infinity", "abc", "1_0", "", " 2 ", "+2", "1e400", "-", "3."]),
  ])();
const UNITS = ["millimeter", "inch", "MILLIMETER", "micron", "foot", "feet", "meter", "centimeter", "constructor", "toString", "__proto__", "", "parsec", "hasOwnProperty"];
const COLOUR = (): string =>
  rand() < 0.85
    ? `<color>${rand() < 0.9 ? `<r>${num()}</r>` : ""}<g>${num()}</g><b>${num()}</b>${maybe(0.4, `<a>${num()}</a>`)}</color>`
    : "";

function vertex(): string {
  const coords = rand() < 0.95 ? `<coordinates>${rand() < 0.97 ? `<x>${num()}</x>` : ""}<y>${num()}</y>${rand() < 0.97 ? `<z>${num()}</z>` : ""}</coordinates>` : "";
  return `<vertex>${maybe(0.2, COLOUR())}${coords}</vertex>`;
}

function triangle(nv: number): string {
  const v = (): string => (rand() < 0.04 ? pick(["", "x", "-1", "1.5", String(nv), "00", " 1 "]) : String(int(nv)));
  const body = [
    rand() < 0.97 ? `<v1>${v()}</v1>` : "",
    rand() < 0.97 ? `<v2>${v()}</v2>` : "",
    rand() < 0.97 ? `<v3>${v()}</v3>` : "",
  ].join("");
  return `<triangle>${maybe(0.3, COLOUR())}${body}${maybe(0.05, "<edge><v1>0</v1><v2>1</v2></edge>")}${maybe(0.05, "<texmap><u>1</u></texmap>")}</triangle>`;
}

function volume(nv: number, matIds: string[]): string {
  const tris = Array.from({ length: 1 + int(4) }, () => triangle(nv)).join("");
  const mat = rand() < 0.5 ? ` materialid="${pick([...matIds, "missing", "", "constructor"])}"` : "";
  return `<volume${mat}>${maybe(0.4, `<metadata type="${pick(["name", "name", "other"])}">${pick(["Part", " Part ", "", "a\u0001b"])}</metadata>`)}${maybe(0.3, COLOUR())}${tris}</volume>`;
}

function madeUp(): string {
  const nObj = 1 + int(3);
  const matIds: string[] = [];
  const parts: string[] = [];
  const nMat = int(3);
  for (let m = 0; m < nMat; m++) {
    const id = pick(["1", "2", "x", "", "7"]);
    matIds.push(id);
    parts.push(`<material${rand() < 0.9 ? ` id="${id}"` : ""}>${maybe(0.5, `<metadata type="name">mat ${m}</metadata>`)}${COLOUR()}</material>`);
  }
  const objIds: string[] = [];
  for (let o = 0; o < nObj; o++) {
    const id = rand() < 0.85 ? String(10 + o) : pick(["1", "x", "constellation 1", "2"]);
    objIds.push(id);
    const nv = 1 + int(6);
    const verts = Array.from({ length: nv }, () => vertex()).join("");
    const vols = Array.from({ length: int(3) }, () => volume(nv, matIds)).join("");
    parts.push(
      `<object${rand() < 0.9 ? ` id="${id}"` : ""}>${maybe(0.4, `<metadata type="name">${pick(["Obj", "Obj 2", "", " padded "])}</metadata>`)}${maybe(0.3, COLOUR())}<mesh><vertices>${verts}</vertices>${vols}</mesh></object>`,
    );
  }
  const nCon = int(3);
  const conIds = ["constellation 1", "2", "3", "2"];
  for (let c = 0; c < nCon; c++) {
    const insts = Array.from({ length: 1 + int(3) }, () => {
      const target = rand() < 0.1 ? "missing" : rand() < 0.3 ? pick(conIds) : pick(objIds);
      const fields = ["deltax", "deltay", "deltaz", "rx", "ry", "rz"].map((f) => (rand() < 0.7 ? `<${f}>${num()}</${f}>` : "")).join("");
      return `<instance${rand() < 0.95 ? ` objectid="${target}"` : ""}>${fields}</instance>`;
    }).join("");
    parts.push(`<constellation${rand() < 0.85 ? ` id="${pick(conIds)}"` : ""}>${insts}</constellation>`);
  }
  // parts are placed in a shuffled order so constellations come before and after the objects
  for (let i = parts.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [parts[i], parts[j]] = [parts[j]!, parts[i]!];
  }
  const unit = rand() < 0.6 ? "" : ` unit="${pick(UNITS)}"`;
  const br = pick(["\n", "\r\n", "\r"]);
  const head = rand() < 0.5 ? `<?xml version="1.0"?>${br}` : "";
  return `${head}<amf${unit}>${br}${parts.join(br)}${br}</amf>`;
}

function zipOf(text: string): Uint8Array {
  const r = rand();
  if (r < 0.5) return zipFiles([["model.amf", enc(text)]]);
  if (r < 0.7) return zipFiles([["readme.txt", enc("x")], ["Model.AMF", enc(text)], ["other.amf", enc("<nope/>")]]);
  if (r < 0.85) return zipFiles([["model.amf", enc("<nope/>")], ["model.amf", enc(text)]], true);
  return zipFiles([["texture.png", enc(text)]]);
}

const rounds = Number(process.env.AMF_WASM_ROUNDS ?? 1);
for (let k = 0; k < 4000 * rounds; k++) {
  const text = madeUp();
  const r = rand();
  const file = r < 0.8 ? enc(text) : r < 0.85 ? enc(`﻿${text}`) : r < 0.92 ? utf16(text, r < 0.88) : zipOf(text);
  compare(file, `made-up ${k}`);
  // the same text cut short, and scrambled
  const cut = enc(text.slice(0, int(text.length + 1)));
  compare(cut, `cut ${k}`);
  const at = int(text.length);
  compare(enc(text.slice(0, at) + pick(["<", ">", "&", "\u0000", "x", "/", "\"", "#", "<!--", "<![CDATA["]) + text.slice(at + 1)), `scrambled ${k}`);
}
check(!firstDiff, `${(4000 * rounds).toLocaleString("en")} made-up files, whole, cut and scrambled, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the constellations that loop or multiply ----------------------------------------------------------------------

const LOOPS = [
  `<amf><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>
  <constellation id="a"><instance objectid="b"/><instance objectid="1"/></constellation>
  <constellation id="b"><instance objectid="a"/></constellation>
  <constellation id="t"><instance objectid="a"/></constellation></amf>`,
  `<amf><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>
  <constellation id="a"><instance objectid="a"/><instance objectid="a"/><instance objectid="a"/></constellation>
  <constellation id="top"><instance objectid="a"/></constellation></amf>`,
];
for (const [i, t] of LOOPS.entries()) {
  const started = performance.now();
  compare(enc(t), `loop ${i}`);
  const ms = performance.now() - started;
  check(ms < 5000, `a constellation that places itself finishes (${i}: ${ms.toFixed(0)} ms for both readers)`);
}
check(!firstDiff, `constellations that loop read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
{
  const f = parseAmfTs(enc(LOOPS[0]!));
  check(f.skipped["constellation loops"] !== undefined && f.parts.length === 1, "a loop is left out and counted (constellation loops)");
}

// ---- samples ----------------------------------------------------------------------------------------------------

const folder = process.env.AMF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/amf`;
if (existsSync(folder)) {
  const files = readdirSync(folder).filter((n) => /\.amf$|\.xml$/i.test(n)).sort();
  for (const f of files) compare(new Uint8Array(readFileSync(join(folder, f))), f);
  check(!firstDiff, `${files.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no AMF sample folder; samples not compared");
firstDiff = "";

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 400;
  const rows: string[] = [`<amf unit="inch"><object id="1"><mesh><vertices>`];
  for (let y = 0; y <= n; y++)
    for (let x = 0; x <= n; x++)
      rows.push(`<vertex><coordinates><x>${x / n}</x><y>${y / n}</y><z>${(Math.sin(x / 9) * Math.cos(y / 7)).toFixed(6)}</z></coordinates></vertex>`);
  rows.push(`</vertices><volume>`);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      const colour = (x + y) % 7 === 0 ? `<color><r>0.2</r><g>0.4</g><b>0.6</b></color>` : "";
      rows.push(`<triangle>${colour}<v1>${a}</v1><v2>${a + 1}</v2><v3>${a + n + 2}</v3></triangle>`, `<triangle><v1>${a}</v1><v2>${a + n + 2}</v2><v3>${a + n + 1}</v3></triangle>`);
    }
  rows.push(`</volume></mesh></object></amf>`);
  const big = enc(rows.join("\n"));
  let t = performance.now();
  const ts = parseAmfTs(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parseAmf(big);
  const rustMs = performance.now() - t;
  const faces = ts.parts.reduce((s, p) => s + faceCount(p), 0);
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB AMF of ${faces.toLocaleString("en")} triangles reads the same: TypeScript ${tsMs.toFixed(0)} ms, amf.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0)]) === NO_WASM && differ(parseAmf(enc(FIXED[0]!)), parseAmfTs(enc(FIXED[0]!))) === "", "with no module, parseAmf is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared, ${models.toLocaleString("en")} read as models, the rest refused`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
