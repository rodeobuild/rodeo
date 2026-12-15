// Checks cityjson.wasm (the Rust in ../rust) against read.ts: the same model, counts or error, to the bit, on every input
// it is given. Run from web/:
//   npx tsx packages/cityjson/src/cityjsonWasm.check.ts </dev/null
// It checks the JSON reader (operation 99 against JSON.parse and JSON.stringify): the edge cases, thousands of generated
// JSON texts and thousands of those changed, lone surrogates included. Then the readers: the coverage documents (every
// geometry kind, templates, textures, a geographic CRS, a CityJSONSeq with features), made-up documents (CITYJSON_WASM_FILES,
// default 6000: well-formed ones and random ones, each whole, cut and scrambled), every public sample under CITYJSON_SAMPLES
// (default ~/Desktop/openvwx-scratch/version-samples/citygml: the 32 CityJSON files in cityjson-1.0, cityjson-1.1 and
// cityjson-2.0), one big file (CITYJSON_BIG objects, default 40000) timed, and the routing of index.ts. Every model is
// read by operation 0, by operation 2 (its faces made rows in index.ts) and by operation 3, the flat reading
// parseCityJson routes to (its model made in cityjsonFlat.ts); names that hold U+0001, the bucket key's separator, are
// read too, so that the buckets operation 3 finds by object come out as read.ts's joined keys find them.
// `npx tsx scripts/rust.ts check` makes sure cityjson.wasm was built from the Rust as it is.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { differ, NO_WASM, type MeshModel, faceCount } from "@rodeo.build/format";
import { parseCityJson as parseCityJsonTs, readCityJson as readCityJsonTs } from "./read.ts";
import { cityjsonRouted, MODULE_MIN_CHARS, MODULE_WARM_MIN_CHARS, parseCityJson, parseCityJsonFlat, parseCityJsonWasm, readCityJson, readCityJsonFlat, readCityJsonRouted } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../cityjson.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `cityjson.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** Runs f: its value, its error message, or a trap (which fails the check, since the module must never trap). */
function run(f: () => unknown): { value?: unknown; error?: string; trap?: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
let diffs = 0;
function diff(what: string): void {
  diffs++;
  if (!firstDiff) firstDiff = what;
}
const outcome = { models: 0, errors: 0, parts: 0, faces: 0, lines: 0, points: 0, instances: 0, skipped: 0 };
// a text with an unpaired surrogate: the slot refuses it (UTF-8 cannot hold one), so the module is compared on the same
// text with each such unit written as an escape (\uD800), which decodes to the same units
const LONE_G = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const escapeLone = (text: string): string => text.replace(LONE_G, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const lone = { raw: 0 };
function refusesRaw(text: string, op: number, label: string): void {
  lone.raw++;
  const r = run(() => wasm.strict(op, [text]));
  if (r.error === undefined || !r.error.includes("unpaired surrogate")) diff(`${label}: the slot should refuse the raw text, it gave ${r.error ?? r.value ?? r.trap}`);
}
/** Compares one reading (op 0 the model, op 1 the model and stats) of a text: TypeScript against the module. */
function compare(text: string, op: 0 | 1, label: string): void {
  if (LONE.test(text)) {
    refusesRaw(text, op, label);
    compare(escapeLone(text), op, `${label} (escaped)`);
    return;
  }
  const ts = run(() => (op === 0 ? parseCityJsonTs(text) : readCityJsonTs(text)));
  const rust = run(() => wasm.strict(op, [text]));
  compared++;
  if (rust.trap !== undefined || ts.trap !== undefined) {
    diff(`${label}: trap ${rust.trap ?? ts.trap}`);
    return;
  }
  const model = (ts.value as { mesh?: MeshModel } | MeshModel | undefined) ?? undefined;
  const m = op === 0 ? (model as MeshModel | undefined) : (model as { mesh: MeshModel } | undefined)?.mesh;
  if (m) {
    outcome.models++;
    outcome.parts += m.parts.length;
    outcome.faces += m.parts.reduce((n, p) => n + faceCount(p), 0);
    outcome.lines += m.tree?.top.lines?.length ?? 0;
    outcome.points += m.tree?.top.points?.length ?? 0;
    outcome.skipped += Object.values(m.skipped).reduce((n, c) => n + c, 0);
  } else outcome.errors++;
  const d = differ(rust.value !== undefined ? rust.value : { error: rust.error }, ts.value !== undefined ? ts.value : { error: ts.error });
  if (d) diff(`${label} (op ${op}): ${d}\n     in ${JSON.stringify(text.slice(0, 300))}`);
  if (op === 1) {
    // readCityJson's reading: operation 4, the flat lists with the stats (cityjsonFlat.ts makes the mesh)
    const flat4 = run(() => readCityJsonFlat(text));
    flat4Compared++;
    if (flat4.value === NO_WASM) diff(`${label} (op 4): handed to the TypeScript`);
    else {
      const d4 = differ(flat4.value !== undefined ? flat4.value : { error: flat4.error }, ts.value !== undefined ? ts.value : { error: ts.error });
      if (d4) diff(`${label} (op 4): ${d4}\n     in ${JSON.stringify(text.slice(0, 300))}`);
    }
  }
  if (op === 0) {
    // the route's reading: operation 2, its flat faces made rows in index.ts
    const rows = run(() => parseCityJsonWasm(text));
    flatCompared++;
    if (rows.value === NO_WASM) diff(`${label} (op 2): handed to the TypeScript`);
    else {
      const d2 = differ(rows.value !== undefined ? rows.value : { error: rows.error }, ts.value !== undefined ? ts.value : { error: ts.error });
      if (d2) diff(`${label} (op 2 + rows): ${d2}\n     in ${JSON.stringify(text.slice(0, 300))}`);
    }
    // the flat reading: operation 3, its model made in cityjsonFlat.ts
    const flat = run(() => parseCityJsonFlat(text));
    listsCompared++;
    if (flat.value === NO_WASM) diff(`${label} (op 3): handed to the TypeScript`);
    else {
      const d3 = differ(flat.value !== undefined ? flat.value : { error: flat.error }, ts.value !== undefined ? ts.value : { error: ts.error });
      if (d3) diff(`${label} (op 3): ${d3}\n     in ${JSON.stringify(text.slice(0, 300))}`);
    }
  }
}
let flatCompared = 0;
let listsCompared = 0;
let flat4Compared = 0;

/** JSON.parse and JSON.stringify against the module's operation 99, on one text. */
const json = { accepted: 0, refused: 0, loneSurrogates: 0 };
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
function jsonCompare(text: string): void {
  if (LONE.test(text)) {
    json.loneSurrogates++;
    refusesRaw(text, 99, `json ${JSON.stringify(text.slice(0, 40))}`);
    jsonCompare(escapeLone(text));
    return;
  }
  const ts = run(() => JSON.stringify(JSON.parse(text)));
  const rust = run(() => wasm.strict(99, [text]));
  compared++;
  if (ts.error === undefined) json.accepted++;
  else json.refused++;
  if (rust.trap !== undefined) {
    diff(`json: trap ${rust.trap} on ${JSON.stringify(text.slice(0, 120))}`);
    return;
  }
  const ok = ts.error !== undefined ? rust.error !== undefined : ts.value === rust.value;
  if (!ok) diff(`json: ${JSON.stringify(text.slice(0, 200))}: JSON.parse gives ${ts.value ?? ts.error}, the module ${rust.value ?? rust.error}`);
}
/** The section's check: no difference since `start` (the count before it). */
function section(start: number, what: string): void {
  check(diffs === start, what);
  if (diffs !== start) console.log(`     first difference: ${firstDiff}`);
}

// ---- the JSON reader on edge cases ---------------------------------------------------------------------------------

const edgeJson = [
  '{"a":1,"a":2}',
  '{"b":1,"2":2,"1":3,"a":4,"4294967294":5,"4294967295":6,"01":7}',
  '{"__proto__":{"x":1},"constructor":2}',
  '{"\\ud800":1,"\\ud83d\\ude00":2}',
  '["\\uD800\\uDC00","\\uDC00x","a\\ud800"]',
  "[-0, 0, 1e400, -1e400, 1e-400, 1.5e3, 12345678901234567890]",
  "[5e-324, 1.7976931348623157e308, 0.30000000000000004, 1E+2, 1e-7, 3.14159265358979323846264338327950288]",
  ' \t\n\r{"x": [1, 2.5e3, -0.0, true, false, null]} \n',
  " \f{}",
  " {}",
  "01",
  "1.",
  "1e",
  '{"a":1,}',
  "[1,]",
  "nul",
  '"\\x"',
  '"\\u12"',
  '"\\u12G4"',
  '"\\u+123"',
  '"a\u0001b"',
  '"é中😀"',
  '{"x":"\\u00e9\\n\\t\\"\\\\\\/\\b\\f\\r"}',
  "[]",
  "{}",
  '{"":1,"":2}',
  "[".repeat(200) + "]".repeat(200),
  '{"a":{"b":{"c":[{"d":null}]}}}',
  "tru",
  "",
  "   ",
  '["\uD800"]',
  '["\uDC00"]',
  '["😀"]',
  '["\uD83D"]',
  '"\uD800"',
  '{"\uD800":1}',
  '["a\u0000b"]',
  '["\\u0000"]',
  '["\u001f"]',
  "[ ]",
  "﻿[]",
  '{"0":1,"10":2,"9":3,"-1":4,"1.5":5}',
];
let s0 = diffs;
for (const t of edgeJson) jsonCompare(t);
section(s0, `the JSON reader agrees with JSON.parse and JSON.stringify on ${edgeJson.length} edge cases`);

// ---- random values and texts -----------------------------------------------------------------------------------------

let seed = 20261209;
const rnd = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

const JNUMS = ["0", "-0", "-0.0", "1", "-1", "1.5", "1e400", "-1e400", "1e-400", "5e-324", "1.7976931348623157e308", "0.1", "0.30000000000000004", "123456789012345678901234567890", "1E+2", "1e-7", "2.5e-8", "-1.25E-3", "3.14159265358979323846264338327950288", "0.000001", "1e21", "9007199254740993", "-0e5", "4.9406564584124654e-324", "1e+308", "2e308"];
const JSTRS = ['""', '"a"', '"\\n\\t\\r\\b\\f\\"\\\\\\/"', '"\\u0041\\u00e9\\u4e2d"', '"\\ud83d\\ude00"', '"\\ud800"', '"\\udc00x"', '"é中😀"', '"\\u0000"', '"\\u001F"', '"__proto__"', '"constructor"', '"12"', "\"\uD800\"", "\"x\uDC00y\"", "\"😀\"", "\"\\uDBFF\\uDFFF\"", '"\\"\\\\"'];
const JKEYS = ['"0"', '"1"', '"10"', '"2"', '"4294967294"', '"4294967295"', '"4294967296"', '"01"', '"-1"', '"1.5"', '"__proto__"', '"constructor"', '"a"', '""', '"\\u0061"', '"\uD800"', '"b"', '"9"'];
const WS = [" ", "\t", "\n", "\r", "", "", ""];
const MUT = ["{", "}", "[", "]", ",", ":", '"', "\\", "x", "0", "-", ".", "e", "+", " ", "\u0001", "\uD800", "\f", " ", "﻿", "\n"];

/** A random JSON text (valid, with the number, string and key forms above). */
function randJson(depth: number): string {
  const k = rnd();
  if (depth <= 0 || k < 0.45) {
    const p = rnd();
    return p < 0.4 ? pick(JNUMS) : p < 0.75 ? pick(JSTRS) : pick(["true", "false", "null"]);
  }
  const ws = (): string => pick(WS);
  if (k < 0.7) {
    const n = int(0, 6);
    return "[" + ws() + Array.from({ length: n }, () => randJson(depth - 1) + ws()).join(",") + "]";
  }
  const n = int(0, 7);
  const entries = Array.from({ length: n }, () => ws() + pick(JKEYS) + ws() + ":" + ws() + randJson(depth - 1) + ws());
  return "{" + entries.join(",") + "}";
}

/** A text with one character added, changed or removed (what a broken file looks like to JSON.parse). */
function mutate(t: string): string {
  const at = int(0, t.length);
  if (rnd() < 0.4) return t.slice(0, at) + t.slice(at + 1);
  return t.slice(0, at) + pick(MUT) + t.slice(at);
}

const JSON_TEXTS = Number(process.env.CITYJSON_JSON_TEXTS ?? 4000);
s0 = diffs;
for (let i = 0; i < JSON_TEXTS; i++) {
  const t = randJson(int(0, 5));
  jsonCompare(t);
  jsonCompare(mutate(t));
  jsonCompare(mutate(mutate(t)));
}
section(s0, `the JSON reader agrees with JSON.parse on ${JSON_TEXTS} generated texts, each and two changed copies (${json.accepted.toLocaleString("en")} accepted, ${json.refused.toLocaleString("en")} refused; ${json.loneSurrogates.toLocaleString("en")} with a raw lone surrogate, refused by the slot and compared escaped)`);

// ---- documents --------------------------------------------------------------------------------------------------------

const CRS = [
  "urn:ogc:def:crs,crs:EPSG::25832",
  "EPSG:4326",
  "EPSG::4979",
  "https://www.opengis.net/def/crs/EPSG/0/6697",
  "urn:ogc:def:crs:EPSG::28992",
  "EPSG:/6707/",
  "no crs here",
  "EPSG:12345:9",
  "EPSG::4000",
  "epsg:5000",
  "EPSG:1234:5",
  "EPSG:::4999",
  "EPSG\uD800:4326",
  "EPSG:7844",
  4326,
  null,
  "",
];
const OBJ_TYPES = ["Building", "BuildingPart", "Bridge", "TINRelief", "WaterBody", "GenericCityObject", "+Noise", "Road", "Room", 5, null, ""];
const GEOM = ["MultiSurface", "CompositeSurface", "Solid", "MultiSolid", "CompositeSolid", "MultiPoint", "MultiLineString", "GeometryInstance", "Triangle", "Pyramid", "LineString", 7];
const GEOM_GOOD = ["MultiSurface", "CompositeSurface", "Solid", "MultiSolid", "CompositeSolid", "MultiPoint", "MultiLineString", "GeometryInstance"];
const TMPL_TYPES = ["MultiSurface", "CompositeSurface", "Solid"];
const SEM = ["RoofSurface", "WallSurface", "GroundSurface", "Window", "Door", "OuterCeilingSurface", "WaterSurface", "+Noise", "", 3, "Marks\uD800"];
const SEM_GOOD = ["RoofSurface", "WallSurface", "GroundSurface", "ClosureSurface", "OuterCeilingSurface", "OuterFloorSurface", "InteriorWallSurface", "FloorSurface", "CeilingSurface", "WaterSurface", "WaterGroundSurface", "WaterClosureSurface", "TINRelief", "Window", "Door", "+Noise"];
const DEPTH: Record<string, number> = { MultiSurface: 1, CompositeSurface: 1, Solid: 2, MultiSolid: 3, CompositeSolid: 3 };

const idx = (nv: number): unknown => pick([int(0, nv), int(0, nv), int(0, nv), int(0, nv), nv + 3, -1, 1.5, "x", null]);
function gen(depth: number, nv: number): unknown {
  if (depth === 0) return Array.from({ length: int(1, 2) }, () => Array.from({ length: int(0, 5) }, () => idx(nv)));
  return Array.from({ length: int(0, 3) }, () => gen(depth - 1, nv));
}
function genVals(depth: number, n: number): unknown {
  if (depth === 0) return rnd() < 0.1 ? null : pick([int(0, n), int(0, n), n + 2]);
  return Array.from({ length: int(0, 3) }, () => genVals(depth - 1, n));
}
function genGeom(nv: number, nsurf: number, nmat: number): Record<string, unknown> {
  const type = pick(GEOM);
  const g: Record<string, unknown> = { type, lod: pick([0, 1, 1, 2, 2.1, "2.1", "x", -1, -5, null, undefined]) };
  if (type === "MultiPoint") g.boundaries = Array.from({ length: int(0, 4) }, () => idx(nv));
  else if (type === "MultiLineString") g.boundaries = Array.from({ length: int(0, 3) }, () => Array.from({ length: int(0, 4) }, () => idx(nv)));
  else if (type === "GeometryInstance") {
    g.template = pick([0, 0, 1, -1, "0", 5, 0.5]);
    g.boundaries = [idx(nv)];
    g.transformationMatrix = pick([[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [1, 2, 3], [2, 0, 0, 5, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1], undefined]);
  } else {
    const depth = DEPTH[type] ?? 1;
    g.boundaries = gen(depth, nv);
    if (rnd() < 0.7) {
      g.semantics = {
        surfaces: Array.from({ length: int(0, 4) }, () => (rnd() < 0.85 ? { type: pick(SEM) } : pick([{ type: 5 }, null, "RoofSurface", {}]))),
        values: genVals(depth, nsurf),
      };
    }
    if (rnd() < 0.4) g.material = { [pick(["theme", "other", "t\uD800"])]: { values: genVals(depth, nmat) } };
    if (rnd() < 0.2) g.texture = { theme: { values: genVals(depth, 2) } };
  }
  return g;
}

function genObject(_id: string, nv: number, nsurf: number, nmat: number, ids: string[]): Record<string, unknown> {
  const o: Record<string, unknown> = { type: pick(OBJ_TYPES) };
  if (rnd() < 0.8) {
    o.attributes = {
      name: pick(["Hus", "  Pad  ", "", 5, "Rot\uD800", undefined]),
      height: pick([12.5, 3, -0, "12", null]),
      class: pick(["1000", "0042"]),
      list: pick([[1, 2], ["a", "b"], [{ x: 1 }], [], "solo"]),
      nested: { a: { b: pick([true, false, null]) }, "dotted.key": pick([1, "t"]) },
      nul: null,
    };
  }
  if (rnd() < 0.25) o.parents = [pick([...ids, "missing", 3])];
  if (rnd() < 0.15) o.geometry = "not a list";
  else if (rnd() < 0.05) o.geometry = [null, 5, "x"];
  else o.geometry = Array.from({ length: int(0, 3) }, () => genGeom(nv, nsurf, nmat));
  return o;
}

function genDoc(): Record<string, unknown> {
  const nv = int(0, 22);
  const verts = Array.from({ length: nv }, () => (rnd() < 0.97 ? [int(-50, 500), int(-50, 500), int(0, 40)] : pick([[1, 2], "x", null, [1, 2, "3"], [1.5, 2, 3]])));
  const nsurf = int(0, 4);
  const nmat = int(0, 3);
  const ids: string[] = Array.from({ length: int(0, 9) }, (_, i) => pick(["a", "b", "2", "10", "constructor", "__proto__", "x y", "Ä", "p\uD800", `o${i}`]));
  const doc: Record<string, unknown> = {
    type: rnd() < 0.95 ? "CityJSON" : "Other",
    version: pick(["1.0", "1.1", "2.0", "2.0", "x", 2, null, undefined]),
    vertices: rnd() < 0.97 ? verts : pick([null, 5, "x", {}]),
  };
  if (rnd() < 0.7) doc.metadata = { referenceSystem: pick(CRS) };
  if (rnd() < 0.6) doc.transform = pick([{ scale: [0.001, 0.001, 0.001], translate: [1000, 2000, 0] }, { scale: [1, 1, 1], translate: [0, 0, 0] }, { scale: [1, 2], translate: [0, 0, 0] }, { scale: [0.5, 0.5, 0.5] }, { scale: [1, 1, 1, 9], translate: [1, 2, 3] }, "bad", null]);
  const co: Record<string, unknown> = {};
  for (const id of ids.length ? ids : ["z"]) {
    if (rnd() < 0.2) co[id] = null;
    else co[id] = genObject(id, nv, nsurf, nmat, ids);
  }
  doc.CityObjects = rnd() < 0.97 ? co : pick([null, [], "x"]);
  if (rnd() < 0.5) {
    doc.appearance = {
      materials: Array.from({ length: nmat }, () => (rnd() < 0.9 ? { diffuseColor: [rnd(), rnd(), rnd()] } : pick([null, { diffuseColor: "red" }, { diffuseColor: [0.5] }]))),
      "default-theme-material": pick(["theme", "zz", 5, undefined]),
    };
  }
  if (rnd() < 0.3) {
    doc["geometry-templates"] = {
      templates: Array.from({ length: int(0, 2) }, () => genGeom(3, nsurf, nmat)),
      "vertices-templates": Array.from({ length: int(0, 5) }, () => [rnd(), rnd(), rnd()]),
    };
  }
  return doc;
}

// well-formed documents: valid indices, every geometry kind, templates, textures, a geographic CRS, a CityJSONSeq

type Shape = number | Shape[];
const makeShape = (depth: number): Shape => (depth === 0 ? int(1, 2) : Array.from({ length: int(1, 3) }, () => makeShape(depth - 1)));
const mapShape = (s: Shape, f: (n: number) => unknown): unknown => (Array.isArray(s) ? s.map((x) => mapShape(x, f)) : f(s));

/** A ring of 3 to 5 distinct vertices (of nv). */
function goodRing(nv: number): number[] {
  const all = Array.from({ length: nv }, (_, i) => i).sort(() => rnd() - 0.5);
  return all.slice(0, int(3, Math.min(5, nv)));
}

function goodGeom(type: string, nv: number, nsurf: number, nmat: number, ntmpl: number): Record<string, unknown> {
  const g: Record<string, unknown> = { type, lod: pick([0, 1, 2, 2.2, 3]) };
  if (type === "MultiPoint") g.boundaries = Array.from({ length: int(1, 3) }, () => int(0, nv - 1));
  else if (type === "MultiLineString") g.boundaries = Array.from({ length: int(1, 2) }, () => Array.from({ length: int(2, 4) }, () => int(0, nv - 1)));
  else if (type === "GeometryInstance") {
    g.template = int(0, Math.max(0, ntmpl - 1));
    g.boundaries = [int(0, nv - 1)];
    g.transformationMatrix = [1, 0, 0, int(-5, 5), 0, 1, 0, int(-5, 5), 0, 0, 1, 0, 0, 0, 0, 1];
  } else {
    const shape = makeShape(DEPTH[type] ?? 1);
    g.boundaries = mapShape(shape, (n) => Array.from({ length: n }, () => goodRing(nv)));
    if (rnd() < 0.8) {
      g.semantics = {
        surfaces: Array.from({ length: nsurf }, () => ({ type: pick(SEM_GOOD) })),
        values: mapShape(shape, () => int(0, Math.max(0, nsurf - 1))),
      };
    }
    if (rnd() < 0.7) g.material = { theme: { values: mapShape(shape, () => int(0, Math.max(0, nmat - 1))) } };
    if (rnd() < 0.4) g.texture = { theme: { values: mapShape(shape, () => int(0, 1)) } };
  }
  return g;
}

function goodObject(id: string, nv: number, nsurf: number, nmat: number, ntmpl: number, ids: string[]): Record<string, unknown> {
  const o: Record<string, unknown> = {
    type: pick(["Building", "BuildingPart", "Bridge", "TINRelief", "WaterBody", "GenericCityObject", "+Noise"]),
    attributes: { measuredHeight: pick([6.5, 12, 0.25]), class: "1000", name: `Hus ${id}`, nested: { a: pick([1, "x"]) } },
  };
  if (ids.length && rnd() < 0.3) o.parents = [pick(ids)];
  o.geometry = Array.from({ length: int(1, 3) }, () => goodGeom(pick(GEOM_GOOD), nv, nsurf, nmat, ntmpl));
  return o;
}

const appearanceOf = (nmat: number): Record<string, unknown> => ({
  materials: Array.from({ length: nmat }, () => ({ diffuseColor: [rnd(), rnd(), rnd()] })),
  textures: [{ type: "PNG", image: "tex.png" }],
  "vertices-texture": [[0, 0], [1, 0], [1, 1], [0, 1]],
  "default-theme-material": pick(["theme", "zz"]),
});

function goodDoc(): Record<string, unknown> {
  const nv = int(4, 24);
  const geo = rnd() < 0.25;
  const verts = Array.from({ length: nv }, () => (geo ? [int(0, 100000), int(0, 100000), int(0, 500)] : [int(-50, 500), int(-50, 500), int(0, 40)]));
  const nsurf = int(1, 4);
  const nmat = int(1, 3);
  const tv = int(3, 8);
  const ntmpl = int(0, 3);
  const ids = Array.from({ length: int(1, 6) }, (_, i) => `o${i}`);
  const co: Record<string, unknown> = {};
  for (const id of ids) co[id] = goodObject(id, nv, nsurf, nmat, ntmpl, ids);
  const doc: Record<string, unknown> = {
    type: "CityJSON",
    version: pick(["1.0", "1.1", "2.0"]),
    transform: geo ? { scale: [0.00001, 0.00001, 0.01], translate: [4.3, 52.0, 0] } : pick([{ scale: [0.001, 0.001, 0.001], translate: [500000, 5400000, 0] }, { scale: [1, 1, 1], translate: [0, 0, 0] }]),
    metadata: { referenceSystem: geo ? pick(["EPSG:4326", "urn:ogc:def:crs:EPSG::4979", "https://www.opengis.net/def/crs/EPSG/0/6697"]) : pick(["urn:ogc:def:crs:EPSG::25832", "EPSG:7415"]) },
    CityObjects: co,
    vertices: verts,
    appearance: appearanceOf(nmat),
  };
  if (ntmpl > 0 || rnd() < 0.5) {
    doc["geometry-templates"] = {
      templates: Array.from({ length: ntmpl }, () => goodGeom(pick(TMPL_TYPES), tv, nsurf, nmat, 0)),
      "vertices-templates": Array.from({ length: tv }, () => [rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2]),
    };
  }
  return doc;
}

function goodSeq(): string {
  const nmat = int(1, 2);
  const ntmpl = int(0, 2);
  const header = {
    type: "CityJSON",
    version: "2.0",
    transform: { scale: [0.01, 0.01, 0.01], translate: [100, 200, 0] },
    metadata: { referenceSystem: pick(["urn:ogc:def:crs:EPSG::7415", "EPSG:4326"]) },
    CityObjects: {},
    vertices: [],
    appearance: appearanceOf(nmat),
    "geometry-templates": { templates: Array.from({ length: ntmpl }, () => goodGeom(pick(TMPL_TYPES), 4, 2, nmat, 0)), "vertices-templates": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]] },
  };
  const lines = [JSON.stringify(header)];
  const nf = int(1, 4);
  for (let f = 0; f < nf; f++) {
    const nv = int(4, 12);
    const verts = Array.from({ length: nv }, () => [int(0, 900), int(0, 900), int(0, 90)]);
    const id = `f${f}`;
    const feature = { type: "CityJSONFeature", id, CityObjects: { [id]: goodObject(id, nv, 2, nmat, ntmpl, []) }, vertices: verts };
    lines.push(JSON.stringify(feature));
  }
  return lines.join("\n");
}

/** A document with one object holding the given geometry, for the coverage set. */
function docWith(geometries: Record<string, unknown>[], nv: number, extra: Record<string, unknown> = {}): string {
  const verts = Array.from({ length: nv }, (_, i) => [(i * 37) % 101, (i * 53) % 97, (i * 17) % 23]);
  return JSON.stringify({
    type: "CityJSON",
    version: "2.0",
    transform: { scale: [0.1, 0.1, 0.1], translate: [10, 20, 0] },
    metadata: { referenceSystem: "urn:ogc:def:crs:EPSG::25832" },
    CityObjects: { obj: { type: "Building", attributes: { measuredHeight: 3.5 }, geometry: geometries } },
    vertices: verts,
    appearance: appearanceOf(2),
    ...extra,
  });
}

/** Deterministic coverage: each geometry kind, every semantic kind, templates, textures, geographic and seq forms. */
function coverageTexts(): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  for (const type of GEOM_GOOD) {
    out.push({ name: `geometry ${type}`, text: docWith([goodGeom(type, 12, 4, 2, 2)], 12) });
  }
  const kinds = SEM_GOOD.map((t) => ({ type: t }));
  const ring = (a: number, b: number, c: number): number[] => [a, b, c];
  out.push({
    name: "every semantic kind on a Solid",
    text: docWith([{ type: "Solid", lod: 2, boundaries: kinds.map((_, i) => [[ring(i % 12, (i + 1) % 12, (i + 2) % 12)]]), semantics: { surfaces: kinds, values: kinds.map((_, i) => [i]) } }], 12),
  });
  out.push({
    name: "every semantic kind on a MultiSolid",
    text: docWith([{ type: "MultiSolid", lod: 2, boundaries: [[kinds.map((_, i) => [ring(i % 12, (i + 1) % 12, (i + 2) % 12)])]], semantics: { surfaces: kinds, values: [[kinds.map((_, i) => i)]] } }], 12),
  });
  out.push({
    name: "templates and instances",
    text: docWith(
      [{ type: "GeometryInstance", template: 0, boundaries: [3], transformationMatrix: [2, 0, 0, 5, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] }],
      12,
      { "geometry-templates": { templates: [{ type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2, 3]]] }], "vertices-templates": [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]] } },
    ),
  });
  out.push({ name: "a geographic CRS", text: JSON.stringify({ type: "CityJSON", version: "2.0", transform: { scale: [0.00001, 0.00001, 0.01], translate: [4.3, 52, 0] }, metadata: { referenceSystem: "https://www.opengis.net/def/crs/EPSG/0/6697" }, CityObjects: { a: { type: "Building", geometry: [{ type: "MultiSurface", lod: 1, boundaries: [[[0, 1, 2]]] }] } }, vertices: [[0, 0, 0], [4000, 2000, 0], [1000, 4000, 0], [0, 0, 500]] }) });
  out.push({ name: "a CityJSONSeq with features", text: goodSeq() });
  out.push({ name: "a CityJSONSeq with templates", text: goodSeq() });
  for (let i = 0; i < 6; i++) out.push({ name: `well-formed document ${i}`, text: JSON.stringify(goodDoc()) });
  return out;
}

/** A made-up file: a well-formed or a random CityJSON document, or a CityJSONSeq (its header, then its features). */
function madeUpText(i: number): string {
  if (i % 5 === 3) return goodSeq();
  if (i % 5 === 4) {
    const header = { type: "CityJSON", version: "2.0", transform: { scale: [0.01, 0.01, 0.01], translate: [0, 0, 0] }, metadata: { referenceSystem: pick(CRS) }, CityObjects: {}, vertices: [] };
    const lines = [JSON.stringify(header)];
    const n = int(0, 4);
    for (let f = 0; f < n; f++) {
      const feature = { type: "CityJSONFeature", id: `f${f}`, CityObjects: { [`f${f}`]: genObject(`f${f}`, 4, 2, 1, []) }, vertices: [[int(0, 900), int(0, 900), int(0, 90)], [int(0, 900), int(0, 900), 0], [int(0, 900), int(0, 900), 5], [1, 2, 3]] };
      lines.push(rnd() < 0.05 ? "not json" : rnd() < 0.05 ? JSON.stringify({ type: "Other" }) : JSON.stringify(feature));
    }
    return lines.join(pick(["\n", "\r\n", "\n\n"]));
  }
  if (i % 5 === 1 || i % 5 === 2) return JSON.stringify(goodDoc());
  return JSON.stringify(genDoc());
}

/** The text cut short or with a character changed (what a broken file looks like). */
function damaged(text: string): string {
  const k = rnd();
  if (k < 0.5) return text.slice(0, int(0, text.length));
  const at = int(0, Math.max(0, text.length - 1));
  return text.slice(0, at) + pick(["{", "}", "[", "]", ",", ":", '"', "\\", "x", "1", " ", "é"]) + text.slice(at + 1);
}

// the coverage set
const coverage = coverageTexts();
s0 = diffs;
let coverageModels = 0;
for (const { name, text } of coverage) {
  compare(text, 0, name);
  compare(text, 1, name);
  jsonCompare(text);
  if (run(() => parseCityJsonTs(text)).value !== undefined) coverageModels++;
}
check(coverageModels === coverage.length, `every coverage document reads to a model (${coverageModels} of ${coverage.length})`);
section(s0, `the coverage set: ${coverage.length} documents (every geometry kind, every semantic kind, templates, textures, geographic CRS, CityJSONSeq with features) read the same`);

// the made-up files
const files = Number(process.env.CITYJSON_WASM_FILES ?? 6000);
s0 = diffs;
for (let i = 0; i < files; i++) {
  const text = madeUpText(i);
  compare(text, 0, `made-up ${i}`);
  compare(text, 1, `made-up ${i}`);
  jsonCompare(text);
  compare(damaged(text), 0, `made-up ${i} cut`);
  compare(damaged(text), 1, `made-up ${i} scrambled`);
}
section(s0, `made-up files: ${files.toLocaleString("en")} files (well-formed and random, CityJSON and CityJSONSeq), each whole, cut and scrambled (${compared.toLocaleString("en")} comparisons so far)`);
console.log(`  outcomes: ${outcome.models.toLocaleString("en")} models (${outcome.parts.toLocaleString("en")} parts, ${outcome.faces.toLocaleString("en")} triangles, ${outcome.lines.toLocaleString("en")} lines, ${outcome.points.toLocaleString("en")} points), ${outcome.errors.toLocaleString("en")} refused`);

// ---- the public samples -----------------------------------------------------------------------------------------------

const folder = process.env.CITYJSON_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/citygml");
const samples: string[] = [];
function walk(dir: string): void {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(json|jsonl)$/i.test(f)) samples.push(p);
  }
}
for (const version of ["cityjson-1.0", "cityjson-1.1", "cityjson-2.0"]) {
  try {
    walk(join(folder, version));
  } catch {
    check(false, `public samples: ${join(folder, version)} is missing`);
  }
}
check(samples.length === 32, `the 32 public CityJSON samples (1.0, 1.1, 2.0 and the CityJSONSeq) were found: ${samples.length}`);
s0 = diffs;
for (const p of samples) {
  const text = readFileSync(p, "utf8");
  compare(text, 0, relative(folder, p));
  compare(text, 1, relative(folder, p));
  jsonCompare(text);
}
section(s0, `public samples in ${folder}: ${samples.length} files read the same, op 0 and op 1, and as JSON`);

// ---- names with U+0001 ---------------------------------------------------------------------------------------------------
// read.ts finds a part's bucket by top, own name, kind and colour joined with U+0001, so two objects whose names hold it
// can share a bucket that their names alone would keep apart; operation 3 finds buckets by object unless a string has the
// escape \u0001 (the only way U+0001 can be in JSON text), and then by the joined key, as read.ts does

{
  const box = (b: number): number[][][] => [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map((f) => [f.map((k) => b + k)]);
  const verts: number[][] = [];
  for (let i = 0; i < 4; i++) for (const [dx, dy, dz] of [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0], [0, 0, 6], [10, 0, 6], [10, 8, 6], [0, 8, 6]]) verts.push([i * 20 + dx!, dy!, dz!]);
  const sem = { surfaces: [{ type: "GroundSurface" }, { type: "RoofSurface" }, { type: "WallSurface" }, { type: "Wall\u0001Surface" }], values: [0, 1, 2, 3, 2, 2] };
  const shapes: [string, Record<string, unknown>][] = [
    // the root "A" with the part "B\u0001C", and the root "A\u0001B" with the part "C": the same joined key
    ["roots and parts", { A: { name: "A", parts: [] }, "A\u0001B": { name: "A\u0001B" }, P1: { name: "B\u0001C", parent: "A" }, P2: { name: "C", parent: "A\u0001B" } }],
    ["names and kinds", { X: { name: "a\u0001" }, Y: { name: "a" } }],
    ["one name", { X: { name: "\u0001" }, Y: { name: "\u0001" }, Z: { name: "plain" } }],
  ];
  let k0 = diffs;
  for (const [label, objs] of shapes) {
    const co: Record<string, unknown> = {};
    let i = 0;
    for (const [id, o] of Object.entries(objs)) {
      const parent = (o as { parent?: string }).parent;
      co[id] = {
        type: parent ? "BuildingPart" : "Building",
        ...(parent ? { parents: [parent] } : {}),
        attributes: { name: (o as { name: string }).name },
        geometry: [{ type: "MultiSurface", lod: 2, boundaries: box((i++ % 4) * 8), semantics: sem }],
      };
    }
    const text = JSON.stringify({ type: "CityJSON", version: "2.0", CityObjects: co, vertices: verts });
    check(text.includes("\\u0001"), `U+0001 names, ${label}: the text has the escape`);
    compare(text, 0, `U+0001 names, ${label}`);
    // the same names with no escape: the buckets found by object
    compare(text.replace(/\\u0001/g, "~"), 0, `U+0001 names, ${label}, as ~`);
  }
  section(k0, "names holding U+0001: the joined bucket keys read.ts makes, by operations 0, 2 and 3");
}

// ---- one big file, timed ----------------------------------------------------------------------------------------------

const big = Number(process.env.CITYJSON_BIG ?? 40000);
function bigFile(n: number): string {
  const verts: number[][] = [];
  const co: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) {
    const x = (i % 100) * 12;
    const y = Math.floor(i / 100) * 12;
    const base = verts.length;
    for (const [dx, dy, dz] of [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0], [0, 0, 6], [10, 0, 6], [10, 8, 6], [0, 8, 6]]) verts.push([x + dx, y + dy, dz + (i % 5)]);
    const v = (k: number): number => base + k;
    const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map((f) => [f.map(v)]);
    co[`B${i}`] = {
      type: "Building",
      attributes: { name: `Block ${i}`, measuredHeight: 6 + (i % 5) },
      geometry: [{ type: "MultiSurface", lod: 2, boundaries: faces, semantics: { surfaces: [{ type: "GroundSurface" }, { type: "RoofSurface" }, { type: "WallSurface" }, { type: "WallSurface" }, { type: "WallSurface" }, { type: "WallSurface" }], values: [0, 1, 2, 3, 4, 5] } }],
    };
  }
  return JSON.stringify({ type: "CityJSON", version: "2.0", transform: { scale: [0.001, 0.001, 0.001], translate: [500000, 5400000, 0] }, metadata: { referenceSystem: "urn:ogc:def:crs:EPSG::25832" }, CityObjects: co, vertices: verts.map((p) => p.map((c) => Math.round(c * 1000))) });
}
const bigText = bigFile(big);
let t0 = performance.now();
const tsBig = readCityJsonTs(bigText);
const tsMs = performance.now() - t0;
t0 = performance.now();
const rustBig = wasm.strict(1, [bigText]);
const rustMs = performance.now() - t0;
t0 = performance.now();
JSON.parse(bigText);
const jsonMs = performance.now() - t0;
t0 = performance.now();
const tsBig0 = parseCityJsonTs(bigText);
const tsMs0 = performance.now() - t0;
t0 = performance.now();
const rustBig0 = wasm.strict(0, [bigText]);
const rustMs0 = performance.now() - t0;
t0 = performance.now();
const rustBig3 = parseCityJsonFlat(bigText);
const rustMs3 = performance.now() - t0;
t0 = performance.now();
const rustBig4 = readCityJsonFlat(bigText);
const rustMs4 = performance.now() - t0;
check(rustBig4 !== NO_WASM && differ(rustBig4, tsBig) === "", `the big file's readCityJson (operation 4) reads the same as read.ts, mesh and stats`);
check(differ(rustBig, tsBig) === "" && differ(rustBig0, tsBig0) === "" && differ(rustBig3, tsBig0) === "", `the big file (${(bigText.length / 1e6).toFixed(1)} MB, ${big.toLocaleString("en")} buildings) reads the same, op 0, op 1 and op 3`);
console.log(`  JSON.parse (V8):      ${jsonMs.toFixed(0)} ms`);
console.log(`  read.ts:              ${tsMs.toFixed(0)} ms (op 1), ${tsMs0.toFixed(0)} ms (op 0)`);
console.log(`  cityjson.wasm:        ${rustMs.toFixed(0)} ms (op 1), ${rustMs0.toFixed(0)} ms (op 0), ${rustMs3.toFixed(0)} ms (op 3 with its model made), ${rustMs4.toFixed(0)} ms (op 4 with its mesh made)`);

// ---- routing ----------------------------------------------------------------------------------------------------------

check(flat4Compared > 0,`operation 4 (readCityJson) reads the same as read.ts on ${flat4Compared.toLocaleString("en")} texts`);
check(flatCompared > 0 && listsCompared === flatCompared, `operation 2 with its rows made in index.ts, and operation 3 with its model made in cityjsonFlat.ts, read the same as read.ts on ${flatCompared.toLocaleString("en")} texts`);
const sample = bigFile(3);
const mid = bigFile(2000);
{
  // a fresh instance of the module: not warm, so the size gate holds; then warm
  await wasm.use(await WebAssembly.compile(bytes));
  const takes = (s: string, warm: boolean): boolean => s.length >= (warm ? MODULE_WARM_MIN_CHARS : MODULE_MIN_CHARS);
  const routes = [sample, mid, bigText].map((s) => cityjsonRouted(s) === takes(s, false) && readCityJsonRouted(s) === takes(s, false));
  check(!wasm.warm(3) && routes.every(Boolean), `unwarmed, parseCityJson routes by MODULE_MIN_CHARS (${[sample, mid, bigText].map((s) => `${s.length.toLocaleString("en")} characters to ${takes(s, false) ? "the module" : "read.ts"}`).join(", ")})`);
  wasm.warmHere();
  check(wasm.warm(3) && [sample, mid].every((s) => cityjsonRouted(s) === takes(s, true)), `warmed, by MODULE_WARM_MIN_CHARS (${sample.length.toLocaleString("en")} characters to ${takes(sample, true) ? "the module" : "read.ts"})`);
}
check(differ(parseCityJson(mid), parseCityJsonTs(mid)) === "", "a routed parseCityJson gives read.ts's model (the mid-sized text)");
check(differ(parseCityJson(sample), parseCityJsonTs(sample)) === "", "a routed parseCityJson gives read.ts's model");
const viaRouting = parseCityJson(sample);
const viaRoutingStats = readCityJson(sample);
await wasm.use(null);
check(!wasm.inUse(), "with the module off, the slot gives NO_WASM");
check(wasm.call(0, [sample]) === NO_WASM, "the call gives NO_WASM with the module off");
check(differ(parseCityJson(sample), viaRouting) === "" && differ(readCityJson(sample), viaRoutingStats) === "", "with the module off, index.ts gives read.ts's model and stats");
await wasm.use(bytes);

console.log(`  ${compared.toLocaleString("en")} comparisons, ${lone.raw.toLocaleString("en")} raw lone-surrogate texts refused by the slot as expected`);
console.log(failures === 0 && diffs === 0 ? "every comparison in this run agreed" : `${firstDiff || "a check failed"}`);
console.log(failures === 0 && diffs === 0 ? "all passed" : `${failures} check(s) failed`);
if (failures > 0 || diffs !== 0) process.exit(1);
