// Checks houdini.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/houdini/src/houdiniWasm.check.ts </dev/null
// On Houdini files made up here (.geo text: a cube, colours, groups, open curves, loose points, packed-free meshes, and
// bad counts and indices; the same trees as .bgeo binary JSON, little-endian; then cut, scrambled and bit-flipped), on
// HOUDINI_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/houdini, .geo and .bgeo, read recursively) and on a
// big mesh, timed. Set HOUDINI_WASM_ROUNDS for more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure
// houdini.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { readHoudiniGeo as readHoudiniGeoTs } from "./read.ts";
import { readHoudiniGeo } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../houdini.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `houdini.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and houdini.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readHoudiniGeoTs(file, name)), rust: run(() => wasm.strict(0, [file, name])) };
}

let compared = 0;
let modelled = 0;
let firstDiff = "";
function compare(file: Uint8Array, name: string): void {
  const { ts, rust } = both(file, name);
  compared++;
  if (typeof ts === "object" && ts !== null && "model" in ts) modelled++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${JSON.stringify(new TextDecoder().decode(file).slice(0, 400))}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- trees, written as .geo text or .bgeo binary JSON --------------------------------------------------------------

type Tree = null | boolean | number | string | Tree[] | { [k: string]: Tree };

/** a Houdini tree for a list of polygons (corner indices into `points`), with optional colours and groups */
function geoTree(points: number[][], polys: number[][], opts: { cd?: number[][]; group?: number[]; loose?: number[][]; open?: boolean } = {}): Tree {
  // topology: each corner is a vertex number, and pointref maps vertex to point, as Houdini has it
  const pointref: number[] = [];
  const prims: Tree[] = [];
  for (const p of polys) {
    const first = pointref.length;
    pointref.push(...p);
    prims.push([{ type: "Poly" }, { vertex: p.map((_, k) => first + k), closed: !opts.open }]);
  }
  const pts = points.flat();
  const attrs: Tree[] = [[{ name: "P", type: "numeric" }, { values: { size: 3, storage: "fpreal64", tuples: pts } }]];
  if (opts.cd) {
    attrs.push([{ name: "Cd", type: "numeric" }, { values: { size: 3, tuples: opts.cd.flat() } }]);
  }
  // the top level is a flat list of keys and values, as Houdini writes it
  const tree: Tree[] = [
    "fileversion", "19.5.0",
    "pointcount", points.length,
    "vertexcount", pointref.length,
    "primitivecount", polys.length,
    "topology", { pointref: { indices: pointref } },
    "attributes", { pointattributes: attrs },
    "primitives", prims,
  ];
  if (opts.group) {
    tree.push("primitivegroups", [[{ name: "front" }, { selection: { unordered: { i8: opts.group } } }]]);
  }
  return tree;
}

const CUBE_P = [
  [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5],
  [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5],
];
const CUBE_F = [[0, 1, 3, 2], [2, 3, 5, 4], [4, 5, 7, 6], [6, 7, 1, 0], [1, 7, 5, 3], [6, 0, 2, 4]];

/** Houdini's binary JSON, little-endian: the magic, then each value (maps, lists, text, reals, booleans, null) */
function bgeo(t: Tree): Uint8Array {
  const out: number[] = [0x7f, 0x4e, 0x53, 0x4a, 0x62];
  const len = (n: number): void => {
    if (n < 0xf1) out.push(n);
    else {
      out.push(0xf2, n & 0xff, (n >> 8) & 0xff);
    }
  };
  const put = (v: Tree): void => {
    if (v === null) out.push(0x00);
    else if (v === true) out.push(0x31);
    else if (v === false) out.push(0x30);
    else if (typeof v === "number") {
      out.push(0x1a, ...new Uint8Array(new Float64Array([v]).buffer));
    } else if (typeof v === "string") {
      const b = new TextEncoder().encode(v);
      out.push(0x27);
      len(b.length);
      out.push(...b);
    } else if (Array.isArray(v)) {
      out.push(0x5b);
      v.forEach((x, i) => {
        if (i) out.push(0x2c);
        put(x);
      });
      out.push(0x5d);
    } else {
      out.push(0x7b);
      Object.entries(v).forEach(([k, x], i) => {
        if (i) out.push(0x2c);
        put(k);
        put(x);
      });
      out.push(0x7d);
    }
  };
  put(t);
  return new Uint8Array(out);
}

const FIXED: Tree[] = [
  geoTree(CUBE_P, CUBE_F),
  geoTree(CUBE_P, CUBE_F, { cd: CUBE_P.map((p) => [p[0] + 0.5, p[1] + 0.5, p[2] + 0.5]), group: [1, 0, 1, 0, 0, 1] }),
  geoTree(CUBE_P, CUBE_F, { open: true }),
  geoTree([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 1, 2, 3]]),
  geoTree([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2], [0, 2, 9]]),
  [["fileversion", "12.0"], ["pointcount", 0]],
  // points alone: a point cloud, coloured by Cd (one channel out of range, one NaN-free half way)
  geoTree(CUBE_P, [], { cd: CUBE_P.map((p, i) => [p[0] + 0.5, i === 3 ? 2 : p[1] + 0.5, i === 5 ? -1 : 0.5]) }),
  geoTree(CUBE_P, []),
  [1, 2, 3],
  {},
];
for (const [i, t] of FIXED.entries()) {
  compare(enc(JSON.stringify(t)), `fixed ${i}.geo`);
  if (!Array.isArray(t) || t.length) compare(bgeo(t), `fixed ${i}.bgeo`);
}
compare(enc("PGEOMETRY\n"), "classic");
compare(enc("\u0000\u0001 not text"), "junk");
compare(new Uint8Array(0), "empty");
check(!firstDiff, `the check's own files read the same (${FIXED.length} trees as text and binary)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
{
  // the same comparison means nothing if both sides refuse: the cube must read as a cube
  const cube = readHoudiniGeoTs(enc(JSON.stringify(FIXED[0])), "cube.geo");
  const cubeTris = cube.parts.reduce((a, p) => a + faceCount(p), 0);
  check(cubeTris === 12, `the cube reads as a model of 12 triangles (got ${cubeTris})`);
}

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pickOf = <T>(a: readonly T[]): T => a[int(a.length)]!;

/** a made-up tree with the faults a real file can have: wrong counts, bad indices, odd fields, missing parts */
function madeUp(): Tree {
  const np = 3 + int(10);
  const pts = Array.from({ length: np }, () => [rand() - 0.5, rand() - 0.5, rand() < 0.1 ? 0 : rand()]);
  const polys = Array.from({ length: 1 + int(8) }, () =>
    Array.from({ length: pickOf([3, 3, 4, 5, 2, 1, 0]) }, () => (rand() < 0.05 ? pickOf([-1, np, 1.5]) : int(np))),
  );
  const t = geoTree(pts, polys, {
    cd: rand() < 0.4 ? pts.map(() => [rand(), rand(), rand()]) : undefined,
    group: rand() < 0.4 ? Array.from({ length: polys.length }, () => int(2)) : undefined,
    open: rand() < 0.2,
    loose: undefined,
  });
  if (rand() < 0.1) (t as Tree[])[1] = ["pointcount", pickOf([np + 1, -1, 2.5])];
  if (rand() < 0.05) (t as Tree[]).splice(5, 1);
  return t;
}

const rounds = Number(process.env.HOUDINI_WASM_ROUNDS ?? 1);
for (let k = 0; k < 1500 * rounds; k++) {
  const t = madeUp();
  const text = JSON.stringify(t);
  const r = rand();
  if (r < 0.5) compare(enc(text), "made up.geo");
  else if (r < 0.8) compare(bgeo(t), "made up.bgeo");
  else if (r < 0.9) compare(enc(text.slice(0, int(text.length))), "cut.geo");
  else {
    const b = bgeo(t);
    b[int(b.length)] ^= 1 << int(8);
    compare(b, "flipped.bgeo");
  }
}
check(!firstDiff, `${(1500 * rounds).toLocaleString("en")} made-up files, whole, cut and bit-flipped, read the same (${modelled.toLocaleString("en")} files read to a model in all so far)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ------------------------------------------------------------------------------------------------------

const folder = process.env.HOUDINI_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/houdini`;
if (existsSync(folder)) {
  const names: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(geo|bgeo)$/i.test(n)) names.push(p);
    }
  };
  walk(folder);
  for (const p of names) compare(readFileSync(p), p.slice(folder.length + 1));
  check(!firstDiff, `${names.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no Houdini sample folder; samples not compared");

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  const n = 300;
  const pts: number[][] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) pts.push([x / n, y / n, Math.sin(x / 9) * Math.cos(y / 7)]);
  const polys: number[][] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x;
    polys.push([a, a + 1, a + n + 2, a + n + 1]);
  }
  const big = enc(JSON.stringify(geoTree(pts, polys)));
  let t = performance.now();
  const ts = readHoudiniGeoTs(big, "big.geo");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = readHoudiniGeo(big, "big.geo");
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB mesh of ${polys.length.toLocaleString("en")} quads reads the same: TypeScript ${tsMs.toFixed(0)} ms, houdini.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- JSON.parse: jsx.rs (op 99) against JSON.parse ----------------------------------------------------------------

/** JSON.parse's value or refusal, and jsx.rs's (op 99): any refusal is the same refusal, a trap fails */
function jsonBoth(text: string): { ts: unknown; rust: unknown } {
  let ts: unknown;
  try {
    ts = { value: JSON.parse(text) };
  } catch {
    ts = { refused: true };
  }
  let rust: unknown;
  try {
    rust = { value: wasm.strict(99, text) };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) rust = { trap: e.message };
    else rust = { refused: true };
  }
  return { ts, rust };
}

const KEYS = ["a", "b", "0", "1", "10", "4294967294", "4294967295", "01", "-0", "__proto__", "constructor", "x y", "日本", "a\\u0062"];
const STRS = ["", "plain", "a\\nb", "\\u0041", "\\uD83D\\uDE00", "\\uD800", "\\uDC00x", "\\/", "\\\"q\\\"", "\\\\", "日本", "\\b\\f\\r\\t", "\\u00e9"];
const NUMS = ["0", "-0", "1", "-1", "1.5", "1e400", "-1e400", "1E-7", "0.1", "123456789012345678901234567890", "5e-324", "1.7976931348623157e308", "2.5e+3", "0.30000000000000004"];
const BAD_TOKENS = ["01", "1.", "-", "+1", ".5", "NaN", "Infinity", "1e", "0x10", "'a'", "[1,]", '{"a":1,}', '"\\x"', '"a\u0001"', "tru", "nul", " ", "\u00a0", ",", "]", "}"];
const WS = ["", " ", "\n", "\t", "\r\n", "  "];

/** a made-up JSON value, written with random spacing (keys never carry a lone surrogate: JavaScript keeps it, the reader's key text cannot) */
function jsonText(depth: number): string {
  const w = () => pickOf(WS);
  const k = rand();
  if (depth <= 0 || k < 0.4) {
    const s = rand();
    if (s < 0.3) return pickOf(NUMS);
    if (s < 0.5) return `"${pickOf(STRS)}"`;
    if (s < 0.6) return pickOf(["true", "false", "null"]);
    if (s < 0.7) return pickOf(NUMS);
    return `"${pickOf(STRS)}"`;
  }
  if (k < 0.7) {
    const n = int(4);
    const parts = Array.from({ length: n }, () => `${w()}"${pickOf(KEYS)}"${w()}:${w()}${jsonText(depth - 1)}${w()}`);
    return `{${parts.join(",")}}`;
  }
  const n = int(5);
  return `[${Array.from({ length: n }, () => `${w()}${jsonText(depth - 1)}${w()}`).join(",")}]`;
}

const jsonRounds = Number(process.env.HOUDINI_WASM_ROUNDS ?? 1);
let jsonCount = 0;
let jsonDiff = "";
for (let k = 0; k < 3000 * jsonRounds; k++) {
  let text = jsonText(1 + int(5));
  const r = rand();
  if (r < 0.15) text = text.slice(0, int(text.length));
  else if (r < 0.3) text = text.slice(0, int(text.length)) + pickOf(BAD_TOKENS) + text.slice(int(text.length));
  else if (r < 0.35) text = `${pickOf(WS)}${text}${pickOf(WS)}`;
  jsonCount++;
  const { ts, rust } = jsonBoth(text);
  const d = differ(rust, ts);
  if (d && !jsonDiff) jsonDiff = `${d}\n     in ${JSON.stringify(text.slice(0, 300))}`;
}
for (const t of ["[".repeat(2000) + "]".repeat(2000), '{"a":' + "[".repeat(1500) + "]".repeat(1500) + "}", "-0", "1e400", "[0,\"\\uD800\"]", '{"0":1,"b":2,"4294967294":3,"4294967295":4,"b":5,"01":6}']) {
  jsonCount++;
  const { ts, rust } = jsonBoth(t);
  const d = differ(rust, ts);
  if (d && !jsonDiff) jsonDiff = `${d}\n     in ${JSON.stringify(t.slice(0, 80))}`;
}
check(!jsonDiff, `${jsonCount.toLocaleString("en")} JSON texts, made up, cut and broken, parse as JSON.parse does (value or refusal)${jsonDiff ? `: ${jsonDiff}` : ""}`);

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0), ""]) === NO_WASM && differ(readHoudiniGeo(enc(JSON.stringify(FIXED[0])), "cube.geo"), readHoudiniGeoTs(enc(JSON.stringify(FIXED[0])), "cube.geo")) === "", "with no module, readHoudiniGeo is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
