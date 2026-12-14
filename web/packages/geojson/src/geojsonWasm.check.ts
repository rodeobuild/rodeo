// Checks geojson.wasm, the GeoJSON reader in Rust, against read.ts to the bit: the flat operation (2, made into
// read.ts's answer by geojsonFlat.ts) that readGeoJson routes to, and the probes (operations 0 and 1). Run from web/:
//   node --expose-gc --import tsx packages/geojson/src/geojsonWasm.check.ts </dev/null
// Made-up files: whole documents of every shape, refused files and their messages, text sequences, a BOM, CRS names
// of every kind, properties named "__proto__" and "constructor", and random damage; then texts written by hand rather
// than by JSON.stringify (numbers of every form, escapes and lone surrogates, repeated and integer-like keys, JSON that
// JSON.parse refuses, records trimmed of Unicode spaces) and wide tables (many keys, many distinct texts, sparse
// fields, columns of every type). Then the public samples (the folder GEOJSON_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/geojson), one timed big file, and very deep files: the probes trap on those,
// the flat operation hands them to the TypeScript, and the reader gives the TypeScript's answer. Finally the routing,
// warm and not, and after wasm.use(null). A comparison is "the same" when the sets, counts and notes are equal, or both
// refuse with the same message.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { decodeText, differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { expandSets } from "@rodeo.build/shapefile";
import { parseGeoJson as parseGeoJsonTs, readGeoJson as readGeoJsonTs, type GeoJsonRead } from "./read.ts";
import { geojsonRouted, MODULE_MIN_CHARS, MODULE_WARM_MIN_CHARS, parseGeoJson as parseGeoJsonRouted, parseGeoJsonWasm as parseGeoJson, readGeoJson as readGeoJsonRouted, readGeoJsonWasm as readGeoJson } from "./index.ts";
import { type FlatRead, readOfFlat } from "./geojsonFlat.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../geojson.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geojson.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ----------------------------------------------------------------------------------------------------

type Outcome = { ok: true; value: unknown } | { ok: false; message: string; trap: boolean };

function outcome(f: () => unknown): Outcome {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    const trap = e instanceof WebAssembly.RuntimeError;
    return { ok: false, message: e instanceof Error ? e.message : String(e), trap };
  }
}

/** "" when the Rust gives the TypeScript's value (or the same message), else what differs. A trap is a failure. */
function same(rust: () => unknown, ts: () => unknown): string {
  const t = outcome(ts);
  const r = outcome(rust);
  if (!r.ok && r.trap) return `trap: ${r.message}`;
  if (t.ok !== r.ok) return `ts ${t.ok ? "gave a value" : `threw "${t.message}"`}, rust ${r.ok ? "gave a value" : `threw "${r.message}"`}`;
  if (!t.ok && !r.ok) return t.message === r.message ? "" : `messages: ts "${t.message}", rust "${r.message}"`;
  if (!t.ok || !r.ok) return "";
  return differ(r.value, t.value) || "";
}

let compared = 0;
let firstDiff = "";
function compare(label: string, rust: () => unknown, ts: () => unknown): void {
  compared++;
  const d = same(rust, ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
  if (d) failures++;
}

/** The module's reading of a file, as readGeoJson gives it: a refusal throws its message, the sets are expanded. */
function rustRead(text: string, name: string): GeoJsonRead {
  const r = wasm.strict(0, [text, name]) as GeoJsonRead | { fail: string };
  if ("fail" in r) throw new Error(r.fail);
  expandSets(r.sets);
  return r;
}

/** The module's flat reading of a file (operation 2), as readGeoJson gives it: a refusal throws its message. */
function rustFlat(text: string, name: string): GeoJsonRead {
  const r = wasm.strict(2, [text], { oneBuffer: true }) as FlatRead | { fail: string };
  if ("fail" in r) throw new Error(r.fail);
  return readOfFlat(r, name);
}

/** The module's sets for a file, as parseGeoJson gives them. */
function rustParse(text: string, name: string): unknown {
  const r = wasm.strict(1, [text, name]) as unknown;
  if (typeof r === "object" && r !== null && !Array.isArray(r) && "fail" in r) throw new Error((r as { fail: string }).fail);
  return expandSets(r);
}

/** A trapped instance restarts in the background: wait until it is back before the next call. */
async function settle(): Promise<void> {
  for (let i = 0; i < 1000 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 5));
}

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 4242;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;

function coord(): number {
  return chance(0.4) ? pick([0, -0, 1, -1, 180, -180, 90, -90, 1e6, 0.1, 151.2, 1e-7]) : rand() * 400 - 200;
}

function pos(): unknown {
  switch (int(20)) {
    case 0:
      return null;
    case 1:
      return [coord()];
    case 2:
      return ["x", coord()];
    case 3:
      return [coord(), coord(), coord()];
    case 4:
      return [coord(), coord(), coord(), coord()];
    case 5:
      return { lon: 1 };
    default:
      return [coord(), coord()];
  }
}

function ring(): unknown[] {
  const n = int(7);
  const out: unknown[] = Array.from({ length: n }, () => pos());
  if (n && chance(0.5)) out.push(out[0]);
  return out;
}

function geometry(depth: number): unknown {
  const k = int(30);
  if (k === 0) return null;
  if (k === 1) return { type: "Blorp", coordinates: [] };
  if (k === 2) return { coordinates: [0, 0] };
  if (k === 3) return "text";
  if (k === 4) return [1, 2];
  const type = pick(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"]);
  if (type === "GeometryCollection") {
    if (chance(0.05)) return { type, geometries: "no" };
    const members = Array.from({ length: int(4) }, () => (depth > 0 ? geometry(depth - 1) : null));
    return { type, geometries: members };
  }
  if (chance(0.03)) return { type, coordinates: "nope" };
  switch (type) {
    case "Point":
      return { type, coordinates: pos() };
    case "MultiPoint":
      return { type, coordinates: Array.from({ length: int(5) }, () => pos()) };
    case "LineString":
      return { type, coordinates: Array.from({ length: int(5) }, () => pos()) };
    case "MultiLineString":
      return { type, coordinates: Array.from({ length: int(4) }, () => (chance(0.1) ? null : Array.from({ length: int(5) }, () => pos()))) };
    case "Polygon":
      return { type, coordinates: Array.from({ length: int(4) }, () => (chance(0.1) ? null : ring())) };
    default:
      return { type, coordinates: Array.from({ length: int(4) }, () => (chance(0.1) ? null : Array.from({ length: int(3) }, () => ring()))) };
  }
}

const KEYS = ["name", "id", "__proto__", "constructor", "0", "12", "a b", "é", "x", "value", "toString", "bad\uD800"];
const TEXTS = ["abc", "  a b ", "é", "日本", "", "x\u0000y", "NaN", "2020-01-02", "bad\uD800"];

function value(depth: number): unknown {
  switch (int(depth > 1 ? 6 : 9)) {
    case 0:
      return coord();
    case 1:
      return pick(TEXTS);
    case 2:
      return chance(0.5);
    case 3:
      return null;
    case 4:
      return 42.5;
    case 5:
      return [1, "a", null];
    case 6:
      return { p: 1 };
    default:
      return [{ q: [1, { r: "s" }] }];
  }
}

/** Properties with own keys (defineProperty, so "__proto__" is a key, not the prototype). */
function props(): unknown {
  if (chance(0.05)) return pick([null, [1], "str", 5]);
  const o: Record<string, unknown> = {};
  const n = int(5);
  for (let i = 0; i < n; i++) Object.defineProperty(o, pick(KEYS), { value: value(0), enumerable: true, writable: true, configurable: true });
  return o;
}

function feature(): unknown {
  const f: Record<string, unknown> = { type: chance(0.03) ? "Fetaure" : "Feature" };
  if (chance(0.9)) f.geometry = geometry(2);
  if (chance(0.9)) f.properties = props();
  if (chance(0.2)) f.id = pick([7, "abc", null, { k: 1 }, [2]]);
  return f;
}

const CRS_NAMES = [
  "urn:ogc:def:crs:OGC:1.3:CRS84", "CRS84", "crs:84", "CRS: 84", "crs 84 ", "EPSG:4326", "EPSG::3857", "EPSG:900913", "urn:ogc:def:crs:EPSG::32633",
  "urn:ogc:def:crs:EPSG::32760", "EPSG:32701", "EPSG:26910", "EPSG:26923", "EPSG:25830", "EPSG:27700", "EPSG:4269", "EPSG:9999", "EPSG:99999x",
  "foo", "", "EPSG 2154 ", "epsg-3035", "EPSG:0032633", "EPSG4326", "bad\uD800", "EPSG:4258", "EPSG:3031 ",
];

function crs(): unknown {
  switch (int(8)) {
    case 0:
      return null;
    case 1:
      return { type: "link", properties: { href: "x" } };
    case 2:
      return 5;
    case 3:
      return { type: "name", properties: "nope" };
    default:
      return { type: "name", properties: { name: pick(CRS_NAMES) } };
  }
}

/** One file: its text and the name it is read under. Some are whole, some sequences, some refused. */
function document(): { text: string; name: string } {
  const name = pick(["shore", "a.b", "", "Lines", "file"]);
  const kind = int(14);
  if (kind <= 3) {
    const features = Array.from({ length: int(6) }, () => feature());
    return { text: JSON.stringify({ type: "FeatureCollection", features, crs: chance(0.4) ? crs() : undefined }), name };
  }
  if (kind === 4) return { text: JSON.stringify(feature()), name };
  if (kind === 5) return { text: JSON.stringify(geometry(2)), name };
  if (kind === 6) return { text: JSON.stringify(pick([[1, 2], "x", 5, null, true, { type: "Nope" }, { type: "Topology" }, { type: "FeatureCollection", features: "no" }])), name };
  if (kind === 7) {
    const parts = Array.from({ length: 1 + int(3) }, () => JSON.stringify(chance(0.5) ? feature() : geometry(1)));
    return { text: parts.join(pick(["\x1e", "\n", "\n\n"])), name };
  }
  if (kind === 8) return { text: pick(["{bad json", "", "   \n", "not json at all", "{}{}"]), name };
  if (kind === 9) return { text: "﻿" + JSON.stringify({ type: "FeatureCollection", features: [feature()] }), name };
  if (kind === 10) return { text: JSON.stringify({ type: "FeatureCollection", features: Array.from({ length: 3 }, () => feature()), crs: crs() }), name };
  // a damaged document: cut short or with one character changed
  const whole = JSON.stringify({ type: "FeatureCollection", features: [feature(), feature()] });
  const at = int(whole.length);
  return { text: chance(0.5) ? whole.slice(0, at) : whole.slice(0, at) + pick(["}", ",", "x", "]"]) + whole.slice(at + 1), name };
}

const DOCUMENTS = Number(process.env.GEOJSON_WASM_DOCUMENTS ?? 3000);
for (let k = 0; k < DOCUMENTS; k++) {
  const { text, name } = document();
  compare(`document ${k}`, () => rustRead(text, name), () => readGeoJsonTs(text, name));
  compare(`flat document ${k}`, () => rustFlat(text, name), () => readGeoJsonTs(text, name));
  if (k % 4 === 0) compare(`parse ${k}`, () => rustParse(text, name), () => parseGeoJsonTs(text, name));
}
check(!firstDiff, `${DOCUMENTS.toLocaleString("en")} made-up files read the same (sets, counts, notes or refusals) by the probes and the flat operation, and their sets parse the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- texts written by hand: numbers, strings, keys and JSON as JSON.stringify never writes them ----------------------

const NUMBERS = [
  "0", "-0", "1", "-1", "0.0", "-0.0", "1.5", "1e5", "1E5", "1e+5", "1e-5", "-1.25e-3", "0.1", "0.30000000000000004", "123456789012345678",
  "1234567890123456789", "12345678901234567890", "9007199254740993", "9007199254740992.5", "0.1234567890123456789", "3.141592653589793238",
  "1e21", "1e22", "1e-7", "5e-324", "1e-400", "1e400", "-1e400", "179.99999999999997", "90.000000000000001", "12.3456789", "100000000000000000000000",
  "00", "01", "-", "1.", ".5", "+1", "1e", "1e+", "0x10", "1_0", "--1", "NaN", "Infinity",
];
const STRINGS = [
  '"plain"', '""', '"a\\"b"', '"\\u00e9"', '"\\ud83d\\ude00"', '"\\ud800"', '"\\udc00"', '"x\\ud800y"', '"\\ud800\\ud800"', '"\\ud800\\u0041"',
  '"\\ud83d"', '"\\/\\b\\f\\n\\r\\t"', '"é日本😀"', '"\u2028\u2029"', '"tab\there"', '"\\x41"', '"\\u12"', '"\\u00G0"', '"bad \\q"',
  '"unclosed', '"control \u0001"', '"\u00a0"', '"__proto__"', '"constructor"',
];
const KEYS2 = ['"a"', '"id"', '"name"', '"0"', '"1"', '"10"', '"01"', '"4294967294"', '"4294967295"', '"-1"', '"1.5"', '"__proto__"', '"\\u0041"', '"\\ud800"', '"é"', '""'];
const SPACES = ["", " ", "\t", "\r\n", "\u00a0", "\ufeff", "\u2028", "\u3000", "\u000b", "\u000c", "\u0085", "\u180e"];

function rawValue(depth: number): string {
  switch (int(depth > 2 ? 5 : 8)) {
    case 0:
    case 1:
      return pick(NUMBERS);
    case 2:
      return pick(STRINGS);
    case 3:
      return pick(["true", "false", "null", "tru", "nul", "True"]);
    case 4:
      return pick(["[]", "{}", "[ ]", "{ }", "[1,]", "{,}", "[,1]"]);
    case 5:
      return `[${Array.from({ length: int(4) }, () => rawValue(depth + 1)).join(pick([",", " , ", ",\n"]))}]`;
    default:
      return rawObject(depth + 1);
  }
}

function rawObject(depth: number): string {
  const n = int(6);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) parts.push(`${pick(KEYS2)}${pick([":", " : ", ":\n"])}${rawValue(depth)}`);
  return `{${parts.join(",")}}`;
}

function rawPosition(): string {
  if (chance(0.1)) return `[${pick(NUMBERS)},${pick(NUMBERS)}]`;
  return `[${coord()},${coord()}${chance(0.1) ? `,${pick(NUMBERS)}` : ""}]`;
}

function rawGeometry(): string {
  const ring = (): string => {
    const pts = Array.from({ length: 3 + int(4) }, rawPosition);
    if (chance(0.7)) pts.push(pts[0]!);
    return `[${pts.join(",")}]`;
  };
  switch (int(5)) {
    case 0:
      return `{"type":"Point","coordinates":${rawPosition()}}`;
    case 1:
      return `{"type":"LineString","coordinates":[${Array.from({ length: int(5) }, rawPosition).join(",")}]}`;
    case 2:
      return `{"coordinates":[${Array.from({ length: 1 + int(3) }, ring).join(",")}],"type":"Polygon","type":"Polygon"}`;
    case 3:
      return `{"type":"MultiPolygon","coordinates":[[${ring()}],[${ring()},${ring()}]]}`;
    default:
      return `{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":${rawPosition()}},{"type":"Polygon","coordinates":[${ring()}]}]}`;
  }
}

function rawFeature(): string {
  const parts = [`"type":"Feature"`, `"properties":${chance(0.9) ? rawObject(0) : pick(["null", "[]", '"s"', "1"])}`, `"geometry":${rawGeometry()}`];
  if (chance(0.3)) parts.push(`"id":${rawValue(1)}`);
  if (chance(0.05)) parts.push(`"type":"Feature"`);
  return `{${parts.join(",")}}`;
}

function rawDocument(): string {
  const features = Array.from({ length: 1 + int(5) }, rawFeature);
  if (chance(0.3)) {
    // a text sequence: each record on its own line, wrapped in JavaScript's whitespace (which trim takes off)
    return features.map((f) => `${pick(["", "\x1e"])}${pick(SPACES)}${f}${pick(SPACES)}`).join(pick(["\n", "\x1e", "\n\n"]));
  }
  const crsPart = chance(0.2) ? `,"crs":{"type":"name","properties":{"name":${pick(['"EPSG:3857"', '"urn:ogc:def:crs:OGC:1.3:CRS84"', '"\\u0045PSG:4326"', '"x\\ud800"'])}}}` : "";
  return `${pick(["", " ", "\n", "\ufeff"])}{"type":"FeatureCollection"${crsPart},"features":[${features.join(pick([",", ",\n", " , "]))}]}${pick(["", " ", "\n", "\t"])}`;
}

for (let k = 0; k < DOCUMENTS; k++) {
  const text = rawDocument();
  compare(`hand-written ${k}`, () => rustFlat(text, "h"), () => readGeoJsonTs(text, "h"));
  if (k % 3 === 0) compare(`hand-written probe ${k}`, () => rustRead(text, "h"), () => readGeoJsonTs(text, "h"));
}
check(!firstDiff, `${DOCUMENTS.toLocaleString("en")} hand-written texts (numbers, escapes, lone surrogates, repeated and integer-like keys, refused JSON, trimmed records) read the same in the flat operation${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// wide and sparse tables: many keys (past the 16 a field is searched for one by one), many distinct texts, a key on
// some features only, the same key a number on one feature and a text on another, nested values as JSON
for (let k = 0; k < 200; k++) {
  const features: unknown[] = [];
  const keyCount = 1 + int(40);
  const rows = 1 + int(120);
  for (let i = 0; i < rows; i++) {
    const props: Record<string, unknown> = {};
    for (let j = 0; j < keyCount; j++) {
      if (chance(0.3)) continue;
      const key = `k${(j * 7 + k) % keyCount}`;
      switch ((j + k) % 7) {
        case 0:
          props[key] = chance(0.9) ? i * 3 + j : `t${i % 40}`;
          break;
        case 1:
          props[key] = chance(0.9) ? (i + 0.5) / (j + 1) : null;
          break;
        case 2:
          props[key] = i % 2 === 0;
          break;
        case 3:
          props[key] = `text ${int(rows)} ${pick(TEXTS)}`;
          break;
        case 4:
          props[key] = chance(0.5) ? { a: [i, "b"], c: null } : [i, true];
          break;
        case 5:
          props[key] = pick([1e21, -0, 1e-7, 123.456, 2 ** 53 + 2, 0.1 + 0.2]);
          break;
        default:
          props[key] = null;
      }
    }
    features.push({ type: "Feature", id: chance(0.2) ? i : undefined, properties: props, geometry: { type: pick(["Point", "Point", "LineString"]), coordinates: [i, k] } });
  }
  // a LineString of one position is dropped: those features have no geometry
  const text = JSON.stringify({ type: "FeatureCollection", features });
  compare(`wide table ${k}`, () => rustFlat(text, "w"), () => readGeoJsonTs(text, "w"));
}
check(!firstDiff, `200 wide and sparse tables read the same in the flat operation${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the public samples -------------------------------------------------------------------------------------------

const SAMPLES = process.env.GEOJSON_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/geojson");
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(geojson|json)$/i.test(entry)) out.push(p);
  }
  return out;
}
let sampleCount = 0;
try {
  for (const file of filesUnder(SAMPLES).sort()) {
    const text = decodeText(readFileSync(file));
    const name = basename(file).replace(/\.[^.]+$/, "") || "GeoJSON";
    sampleCount++;
    compare(`sample ${file}`, () => rustRead(text, name), () => readGeoJsonTs(text, name));
    compare(`flat sample ${file}`, () => rustFlat(text, name), () => readGeoJsonTs(text, name));
  }
  check(!firstDiff, `${sampleCount.toLocaleString("en")} sample files under ${SAMPLES} read the same by the probes and the flat operation${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  check(true, `no sample folder at ${SAMPLES} (set GEOJSON_SAMPLES to test the public samples)`);
}

// ---- a big file, timed --------------------------------------------------------------------------------------------

{
  const features: unknown[] = [];
  for (let i = 0; i < 100_000; i++) {
    features.push({ type: "Feature", properties: { id: i, name: `p${i}`, ok: i % 2 === 0 }, geometry: { type: "Point", coordinates: [i % 400, Math.floor(i / 400)] } });
  }
  for (let i = 0; i < 20_000; i++) {
    const x = (i % 200) * 2;
    const y = Math.floor(i / 200) * 2;
    features.push({ type: "Feature", properties: { id: i }, geometry: { type: "Polygon", coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]] } });
  }
  const text = JSON.stringify({ type: "FeatureCollection", features });
  let t = performance.now();
  const ts = readGeoJsonTs(text, "big");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rs = rustRead(text, "big");
  const rustMs = performance.now() - t;
  t = performance.now();
  const fl = rustFlat(text, "big");
  const flatMs = performance.now() - t;
  const d = differ(rs, ts) || differ(fl, ts) || "";
  check(!d, `a ${(text.length / 1e6).toFixed(1)} MB file of 120,000 features reads the same: TypeScript ${tsMs.toFixed(0)} ms, geojson.wasm's probe ${rustMs.toFixed(0)} ms, its flat operation ${flatMs.toFixed(0)} ms (each a first call here)${d ? `: ${d}` : ""}`);
}

// ---- very deep files: the module traps, and the routed reader gives read.ts's answer ------------------------------

for (const depth of [10_000, 100_000]) {
  const deepProps = `{"type":"Feature","geometry":null,"properties":{"deep":${"[".repeat(depth)}${"]".repeat(depth)}}}`;
  const deepCollection = `{"type":"Feature","properties":null,"geometry":${'{"type":"GeometryCollection","geometries":['.repeat(depth)}${"]}".repeat(depth)}}`;
  for (const [label, text] of [["properties", deepProps], ["collections", deepCollection]] as const) {
    let trapped = false;
    try {
      wasm.strict(0, [text, "deep"]);
    } catch (e) {
      trapped = e instanceof WebAssembly.RuntimeError || e instanceof RangeError;
    }
    await settle();
    check(trapped, `${label} nested ${depth.toLocaleString("en")} deep: the module throws (RuntimeError or RangeError)`);
    let handed = false;
    try {
      wasm.strict(2, [text]);
    } catch (e) {
      handed = e instanceof HandedToTypeScript;
    }
    await settle();
    check(handed, `${label} nested ${depth.toLocaleString("en")} deep: the flat operation hands it to the TypeScript`);
    compare(`deep routed ${label} ${depth}`, () => readGeoJsonRouted(text, "deep"), () => readGeoJsonTs(text, "deep"));
    compare(`deep ${label} ${depth}`, () => readGeoJson(text, "deep"), () => readGeoJsonTs(text, "deep"));
    await settle();
  }
}

// ---- the route: readGeoJson and parseGeoJson ------------------------------------------------------------------

{
  await wasm.use(await WebAssembly.compile(bytes));
  const calls = { n: 0 };
  const call = wasm.call;
  wasm.call = (op, input, options) => {
    if (op === 2) calls.n++;
    return call(op, input, options);
  };
  const small = JSON.stringify({ type: "FeatureCollection", features: Array.from({ length: 60 }, (_, i) => ({ type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: [i, i] } })) });
  const big = JSON.stringify({ type: "FeatureCollection", features: Array.from({ length: Math.ceil(MODULE_MIN_CHARS / 70) }, (_, i) => ({ type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: [i, i] } })) });
  check(small.length >= MODULE_WARM_MIN_CHARS && small.length < MODULE_MIN_CHARS && big.length >= MODULE_MIN_CHARS, "the route's texts lie either side of its gates");
  check(!wasm.warm(2) && !geojsonRouted(small) && geojsonRouted(big), `unwarmed: a text of ${big.length.toLocaleString("en")} characters goes to the module, one of ${small.length.toLocaleString("en")} does not`);
  compare("routed small unwarmed", () => readGeoJsonRouted(small, "s"), () => readGeoJsonTs(small, "s"));
  compare("routed big unwarmed", () => readGeoJsonRouted(big, "b"), () => readGeoJsonTs(big, "b"));
  check(calls.n === 1, `unwarmed, the module read the big text only (${calls.n} calls)`);
  check(wasm.warm(2) && geojsonRouted(small), "once operation 2 has run, the small text goes to the module");
  compare("routed small warm", () => readGeoJsonRouted(small, "s"), () => readGeoJsonTs(small, "s"));
  compare("routed sets", () => parseGeoJsonRouted(small, "s"), () => parseGeoJsonTs(small, "s"));
  check(calls.n === 3, `warm, the module read the small text (${calls.n} calls)`);
  const tiny = '{"type":"Point","coordinates":[1,2]}';
  check(tiny.length < MODULE_WARM_MIN_CHARS && !geojsonRouted(tiny), "a text below the warm gate stays in read.ts");
  // a lone surrogate in the text: the slot hands it to read.ts
  const lone = big.replace('"i":1}', '"i":"\uD800"}');
  compare("routed lone surrogate", () => readGeoJsonRouted(lone, "l"), () => readGeoJsonTs(lone, "l"));
  wasm.call = call;
  check(!firstDiff, `the routed readers give read.ts's answers${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- without the module ------------------------------------------------------------------------------------------

await wasm.use(null);
{
  const name = "none";
  const text = JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { a: 1 }, geometry: { type: "Point", coordinates: [1, 2] } }] });
  check(wasm.call(0, [text, name]) === NO_WASM && !differ(readGeoJson(text, name), readGeoJsonTs(text, name)), "with no module, readGeoJsonWasm is read.ts's");
  check(wasm.call(1, [text, name]) === NO_WASM && !differ(parseGeoJson(text, name), parseGeoJsonTs(text, name)), "with no module, parseGeoJsonWasm is read.ts's");
  check(!geojsonRouted(text) && wasm.call(2, [text]) === NO_WASM, "with no module, readGeoJson reads in read.ts");
}

console.log(`\n${compared.toLocaleString("en")} comparisons`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
