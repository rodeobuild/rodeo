// Checks the Navisworks module (navisworks.wasm, ../rust) against the TypeScript reader (read.ts), to the bit. Run from web/:
//   npx tsx packages/navisworks/src/navisworksWasm.check.ts
// Each input is read five ways: the TypeScript, the module raw (wasm.strict, so a trap fails rather than falling back),
// and the package's routed functions (index.ts). The values are compared as Object.is, key by key in order, and the
// errors by message. Inputs: the builders' files, the same cut, byte-changed and zeroed in seeded runs, a federation,
// a big synthetic file (timed alone against the TypeScript), and, with NWD_SAMPLES=<folder> (default: the version
// samples under the home folder when present), every public .nwc, .nwd and .nwf in it.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as routed from "./index.ts";
import {
  navisworksDirectory as directoryTs,
  navisworksModel as modelTs,
  navisworksSections as sectionsTs,
  parseNavisworks as parseTs,
  readNwf as readNwfTs,
  type NavisworksStats,
} from "./read.ts";
import { wasm } from "./wasm.ts";
import { buildFile, fragmentStream, geometrySegment, hierarchyStream, recordBytes, te, type TFrag, type TNode } from "./navisworks.fixtures.ts";

const WASM_PATH = new URL("../navisworks.wasm", import.meta.url);

// ---------------------------------------------------------------------------------------------------------------
// Comparison: Object.is on every number, keys in order, errors by message, traps failing.
// ---------------------------------------------------------------------------------------------------------------

let runs = 0;
let failures = 0;
const first: string[] = [];
function fail(label: string, what: string): void {
  failures++;
  if (first.length < 40) first.push(`${label}: ${what}`);
}

type Out = { ok: true; value: unknown } | { ok: false; message: string; trap: boolean };

function outcome(fn: () => unknown): Out {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, message: (e as Error).message, trap: false };
  }
}

/** The module raw: a trap (a RuntimeError, or the stack running out) is a failure, not a fallback. */
function raw(op: number, input: unknown[]): Out {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    const err = e as Error;
    const trap = err instanceof RangeError || err instanceof WebAssembly.RuntimeError;
    return { ok: false, message: trap ? `TRAP ${err.name}: ${err.message}` : err.message, trap };
  }
}

/** The first difference between two values, or null. */
function diff(a: unknown, b: unknown, path = "$"): string | null {
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (Object.prototype.toString.call(a) !== Object.prototype.toString.call(b)) return `${path}: typed array kinds differ`;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return `${path}: length ${x.length} vs ${y.length}`;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return `${path}[${i}]: ${x[i]} vs ${y[i]}`;
    return null;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return `${path}: array against not-array`;
    if (a.length !== b.length) return `${path}: length ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = diff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a !== null && typeof a === "object" && b !== null && typeof b === "object") {
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return `${path}: prototypes differ`;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.join("\u0000") !== kb.join("\u0000")) return `${path}: keys [${ka.join(",")}] vs [${kb.join(",")}]`;
    for (const k of ka) {
      const d = diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return Object.is(a, b) ? null : `${path}: ${String(a)} vs ${String(b)}`;
}

/** The TypeScript's outcome against the routed (module) outcome: the same value, or the same message. */
function expectSame(label: string, ts: Out, got: Out): void {
  runs++;
  if (ts.ok !== got.ok) return fail(label, `ok ${ts.ok} vs ${got.ok}: ${ts.ok ? "" : ts.message} / ${got.ok ? "" : got.message}`);
  if (!ts.ok && !got.ok) {
    if (ts.message !== got.message) fail(label, `message "${ts.message}" vs "${got.message}"`);
    return;
  }
  if (ts.ok && got.ok) {
    const d = diff(ts.value, got.value);
    if (d) fail(label, d);
  }
}

/** The module raw against the TypeScript: the same ok, the same message, and never a trap. */
function expectRaw(label: string, ts: Out, rawOut: Out): void {
  runs++;
  if (!rawOut.ok && rawOut.trap) return fail(label, `module trapped: ${rawOut.ok ? "" : rawOut.message}`);
  if (ts.ok !== rawOut.ok) return fail(label, `raw ok ${rawOut.ok} against TypeScript ok ${ts.ok}: ${ts.ok ? "" : ts.message} / ${rawOut.ok ? "" : rawOut.message}`);
  if (!ts.ok && !rawOut.ok && ts.message !== rawOut.message) fail(label, `raw message "${rawOut.message}" vs "${ts.message}"`);
}

/** Every reader over one input. */
function battery(label: string, bytes: Uint8Array, name: string): void {
  const tsSec = outcome(() => sectionsTs(bytes));
  expectSame(`${label} sections`, tsSec, outcome(() => routed.navisworksSections(bytes)));
  expectRaw(`${label} sections`, tsSec, raw(0, [bytes]));

  const tsDir = outcome(() => directoryTs(bytes));
  expectSame(`${label} directory`, tsDir, outcome(() => routed.navisworksDirectory(bytes)));
  expectRaw(`${label} directory`, tsDir, raw(1, [bytes]));

  const tsNwf = outcome(() => readNwfTs(bytes));
  expectSame(`${label} readNwf`, tsNwf, outcome(() => routed.readNwf(bytes)));
  expectRaw(`${label} readNwf`, tsNwf, raw(3, [bytes]));

  const tsModel = outcome(() => modelTs(bytes, name));
  expectSame(`${label} model`, tsModel, outcome(() => routed.navisworksModel(bytes, name)));
  expectRaw(`${label} model`, tsModel, raw(4, [bytes, name]));

  const parse = (f: typeof parseTs): (() => { model: unknown; stats: NavisworksStats }) => {
    return () => {
      const stats = {} as NavisworksStats;
      const model = f(bytes, name, stats);
      return { model, stats };
    };
  };
  const tsParse = outcome(parse(parseTs));
  expectSame(`${label} parse`, tsParse, outcome(parse(routed.parseNavisworks)));
  expectRaw(`${label} parse`, tsParse, raw(2, [bytes, name]));
}

// ---------------------------------------------------------------------------------------------------------------
// Seeded inputs: the cut, changed and zeroed copies of a file.
// ---------------------------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mutants(base: Uint8Array, count: number, seed: number): Uint8Array[] {
  const next = rng(seed);
  const out: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const kind = i % 4;
    if (kind === 0) {
      out.push(base.slice(0, Math.floor(next() * base.length)));
    } else if (kind === 1) {
      const b = base.slice();
      const n = 1 + Math.floor(next() * 4);
      for (let k = 0; k < n; k++) b[Math.floor(next() * b.length)] = Math.floor(next() * 256);
      out.push(b);
    } else if (kind === 2) {
      const b = base.slice();
      const at = Math.floor(next() * b.length);
      b.fill(0, at, Math.min(b.length, at + 1 + Math.floor(next() * 16)));
      out.push(b);
    } else {
      // a changed run of bytes in the file's own text: a header, a directory name, a segment's length
      const b = base.slice();
      const at = Math.floor(next() * Math.min(b.length, 400));
      for (let k = 0; k < 4 && at + k < b.length; k++) b[at + k] = Math.floor(next() * 256);
      out.push(b);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The builders' files (the tree, the fragments with each pose kind, the records of each class, a federation).
// ---------------------------------------------------------------------------------------------------------------

const positions = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
];
const s2 = Math.SQRT1_2;
const top: TNode[] = [
  {
    cls: 53,
    name: "Level 1",
    children: [
      { cls: 22, name: "Wall A", tabs: [{ name: "Pset", props: [{ key: "Load", type: 1, value: 1.5 }, { key: "Note", type: 4, value: "x" }] }] },
      { cls: 22, name: "Wall B" },
    ],
  },
  {
    cls: 53,
    name: "Level 2",
    children: [
      {
        cls: 22,
        name: "Door",
        tabs: [
          {
            name: "Fire",
            props: [
              { key: "Rating", type: 2, value: 60 },
              { key: "Finish", type: 4, value: "Oak" },
              { key: "Width", type: 1, value: 0.9 },
            ],
          },
        ],
      },
      { cls: 22, name: "Line" },
    ],
  },
];
const records = [
  recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4 }),
  recordBytes({ cls: 94, positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], lengths: [3], bits: 3 }),
  recordBytes({ cls: 95, positions: positions.slice(0, 4), lengths: [2, 2], bits: 3 }),
  recordBytes({ cls: 96, positions: positions.slice(0, 2) }),
  recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4, normalBits: 8 }),
  recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4, normalBits: 16 }),
];
const frags: TFrag[] = [
  { seq: 2, record: 1, primitives: 2, pose: { kind: 15, t: [10, 0, 0], q: [0, 0, s2, s2] }, colour: [0.2, 0.4, 0.6], centre: [0, 0, 0] },
  { seq: 3, record: 2, primitives: 1, pose: { kind: 14, t: [0, 5, 0] }, colour: [1, 0, 0], centre: [0, 0, 0] },
  { seq: 5, record: 1, primitives: 2, pose: { kind: 17, rows: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 20] }, colour: [0, 1, 0], centre: [0, 0, 0] },
  { seq: 6, record: 3, primitives: 2, pose: { kind: "null" }, colour: [0, 0, 1], centre: [0, 0, 0] },
  { seq: 2, record: 4, primitives: 0, pose: { kind: "null" }, colour: [0, 0, 0], centre: [0, 0, 0] },
  { seq: 2, record: 2, primitives: 1, pose: { kind: "null" }, colour: [0.2, 0.4, 0.6], centre: [0, 0, 0] },
  { seq: 4, record: 5, primitives: 2, pose: { kind: 16, t: [1, 2, 3], q: [0, 0, 0, 1], s: 2 }, colour: [0.5, 0.5, 0.5], centre: [0, 0, 0] },
  { seq: 9, record: 6, primitives: 2, pose: { kind: "null" }, colour: [0, 1, 1], centre: [0, 0, 0] },
  { seq: 1, record: 1, primitives: 2, pose: { kind: "null" }, colour: [1, 1, 1], centre: [0, 0, 0] },
];

const STANDARD = [
  { name: "cache\\LcOpNwdLogicalHierarchy", data: hierarchyStream(top), kind: "zlib" as const },
  { name: "cache\\LcOpNwdFragments", data: fragmentStream(frags), kind: "zlib" as const },
];

function geometryOf(recs: Uint8Array[]): { name: string; data: Uint8Array; kind: "geometry"; b: number } {
  const g = geometrySegment(recs);
  return { name: "cache\\LcOpNwdGeometry", data: g.seg, kind: "geometry", b: g.b };
}

const revit = buildFile([...STANDARD, geometryOf(records)], "LcNwcLoaderPlugin:lcldrevit");
const plain = buildFile([...STANDARD, geometryOf(records)], null);
const headerOnly = te("#LcUStream-V1.1 binary double release C lichunk-008\n#LcUStream-V1.1 binary double release utf8 navisworks:238");
const empty = buildFile([], null);
const federation = buildFile(
  [
    {
      name: "cache\\LcOpNwfSceneSet",
      data: te("scene\\\\models\\\\level one.nwc\u0000 junk \u0080 ok.NWD and \u0001 sub\\\\x.nwf tail"),
      kind: "zlib",
    },
    { name: "cache\\LcOpNwfPathMap", data: te("D:\\\\site\\\\a.nwc  b.nwc"), kind: "zlib" },
  ],
  null,
);

// A leaf whose tabs are named like Object.prototype's keys: the sets keep them as own keys in both readers.
const oddTop: TNode[] = [{ cls: 53, name: "Top", children: [{ cls: 22, name: "Leaf", tabs: [{ name: "constructor", props: [{ key: "K", type: 4, value: "v" }] }, { name: "__proto__", props: [{ key: "P", type: 2, value: 3 }] }] }] }];
const oddGeo = geometrySegment([records[0]]);
const odd = buildFile(
  [
    { name: "cache\\LcOpNwdLogicalHierarchy", data: hierarchyStream(oddTop), kind: "zlib" },
    { name: "cache\\LcOpNwdFragments", data: fragmentStream([{ seq: 2, record: 1, primitives: 0, pose: { kind: "null" }, colour: [0, 0, 0], centre: [0, 0, 0] }]), kind: "zlib" },
    { name: "cache\\LcOpNwdGeometry", data: oddGeo.seg, kind: "geometry", b: oddGeo.b },
  ],
  null,
);

const bases: [string, Uint8Array, string][] = [
  ["revit", revit, "synthetic.nwc"],
  ["plain", plain, "plain.nwd"],
  ["header-only", headerOnly, "skel.nwc"],
  ["empty", empty, "empty.nwc"],
  ["federation", federation, "site.nwf"],
  ["odd tab names", odd, "odd.nwc"],
];

// ---------------------------------------------------------------------------------------------------------------
// Run.
// ---------------------------------------------------------------------------------------------------------------

await wasm.use(readFileSync(WASM_PATH));
console.log(`module in use: ${wasm.inUse()}`);

for (const [label, bytes, name] of bases) battery(label, bytes, name);

// Seeded cut, changed and zeroed copies of each base.
let mutated = 0;
for (const [label, bytes, name] of bases) {
  if (label === "empty" || label === "header-only") continue;
  for (const [i, m] of mutants(bytes, 1200, 0x9e3779b9 ^ label.length).entries()) {
    mutated++;
    battery(`${label} mutant ${i}`, m, name);
  }
}

// readNwf's scanner against the module on random text: printable runs, extensions in any case, backslashes, bytes past 0x7e.
{
  const alphabet = [..."nwcNWDnwf.\\/ aZ:", "\u0001", "\u0080", "ÿ", "\u007f", "\t", "\r", "\n", ".nwc", ".NWD", ".nwf", "\\\\", " .nwc"];
  const next = rng(0x51ed270b);
  for (let i = 0; i < 1500; i++) {
    let text = "";
    const n = 1 + Math.floor(next() * 60);
    for (let k = 0; k < n; k++) text += alphabet[Math.floor(next() * alphabet.length)];
    const bytes = buildFile([{ name: "cache\\LcOpNwfPathMap", data: Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff), kind: "zlib" }], null);
    battery(`nwf text ${i}`, bytes, "site.nwf");
  }
}

// A file of one record each, on the null pose (the records' own shapes, 8- and 16-bit normals, the token maps).
for (const [i, rec] of records.entries()) {
  const one = buildFile(
    [
      { name: "cache\\LcOpNwdLogicalHierarchy", data: hierarchyStream([]), kind: "zlib" },
      { name: "cache\\LcOpNwdFragments", data: fragmentStream([{ seq: 0, record: 1, primitives: 0, pose: { kind: "null" }, colour: [0, 0, 0], centre: [0, 0, 0] }]), kind: "zlib" },
      geometryOf([rec]),
    ],
    null,
  );
  battery(`one record ${i}`, one, "one.nwc");
}

// The public samples, one row per file in the folder, the same battery on each.
const samplesDir = process.env.NWD_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "nwd");
const samples: { file: string; bytes: Uint8Array }[] = [];
if (existsSync(samplesDir)) {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  for (const file of walk(samplesDir).filter((f) => /\.(nwc|nwd|nwf)$/i.test(f))) {
    samples.push({ file, bytes: new Uint8Array(readFileSync(file)) });
  }
}
for (const { file, bytes } of samples) {
  const name = file.slice(samplesDir.length + 1);
  battery(`sample ${name}`, bytes, name);
}
console.log(`samples: ${samples.length} files from ${existsSync(samplesDir) ? "the samples folder" : "no samples folder"}`);

// The biggest sample, timed alone: the TypeScript first, then the module, each read once.
const biggest = samples.reduce<{ file: string; bytes: Uint8Array } | null>((a, s) => (a && a.bytes.length >= s.bytes.length ? a : s), null);
if (biggest) {
  const name = biggest.file.slice(samplesDir.length + 1);
  const t0 = performance.now();
  parseTs(biggest.bytes, name, {} as NavisworksStats);
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  wasm.strict(2, [biggest.bytes, name]);
  const wasmMs = performance.now() - t1;
  console.log(`largest sample ${name} (${(biggest.bytes.length / 1e6).toFixed(2)} MB): TypeScript ${tsMs.toFixed(0)} ms, module ${wasmMs.toFixed(0)} ms`);
}

// A big synthetic file: 20,000 fragments over 6 records, read by the TypeScript and by the module each alone, timed.
const bigFrags: TFrag[] = [];
for (let i = 0; i < 20000; i++) {
  const r = 1 + (i % 6);
  const seq = [2, 3, 5, 6, 4, 2][i % 6];
  const pose: TFrag["pose"] =
    i % 3 === 0
      ? { kind: "null" }
      : i % 3 === 1
        ? { kind: 14, t: [i * 0.01, 0, 0] }
        : { kind: 15, t: [0, i * 0.01, 0], q: [0, 0, 0.6, 0.8] };
  bigFrags.push({ seq, record: r, primitives: 0, pose, colour: [(i % 7) / 7, 0.5, 0.25], centre: [0, 0, 0] });
}
const bigRecords = Array.from({ length: 6 }, (_, i) =>
  recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4, p1: 4 + i * 0 }),
);
const big = buildFile([...STANDARD.slice(0, 1), { name: "cache\\LcOpNwdFragments", data: fragmentStream(bigFrags), kind: "zlib" }, geometryOf(bigRecords)], "LcNwcLoaderPlugin:lcldrevit");
{
  const timed = (fn: () => unknown): number => {
    const t0 = performance.now();
    fn();
    return performance.now() - t0;
  };
  const tsMs = timed(() => parseTs(big, "big.nwc", {} as NavisworksStats));
  const wasmMs = timed(() => wasm.strict(2, [big, "big.nwc"]));
  console.log(`big synthetic file (${(big.length / 1e6).toFixed(2)} MB, ${bigFrags.length} fragments): TypeScript ${tsMs.toFixed(0)} ms, module ${wasmMs.toFixed(0)} ms`);
  battery("big synthetic", big, "big.nwc");
}

// Routing: with the module taken away the package's functions are the TypeScript's, and the module is not in use.
await wasm.use(null);
{
  const was = wasm.inUse();
  runs++;
  if (was) fail("routing", "the module is still in use after use(null)");
  const tsOut = outcome(() => parseTs(revit, "synthetic.nwc", {} as NavisworksStats));
  expectSame("routing parse", tsOut, outcome(() => routed.parseNavisworks(revit, "synthetic.nwc", {} as NavisworksStats)));
  runs++;
  const strictOut = outcome(() => wasm.strict(2, [revit, "synthetic.nwc"]));
  if (strictOut.ok) fail("routing", "wasm.strict gave a value with no module in use");
}

console.log(`${mutated} mutated files, ${runs} comparisons, ${failures} failure(s)`);
for (const f of first) console.log(`FAIL ${f}`);
console.log(failures === 0 ? "all navisworks module checks passed" : `${failures} navisworks module check(s) failed`);
if (failures) process.exit(1);
