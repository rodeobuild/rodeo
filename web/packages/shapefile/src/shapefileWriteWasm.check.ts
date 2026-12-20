// Checks shapefile.wasm's writer (rust/src/write.rs) against write.ts's TypeScript: the same .shp, .shx, .dbf and .cpg bytes,
// to the bit, or the same error. Run from web/:
//   npx tsx packages/shapefile/src/shapefileWriteWasm.check.ts </dev/null
// Made-up sets (seeded: points, multipoints, lines and polygons with holes, with and without heights, null features,
// empty parts, rings closed already, columns of every kind with names that clean up, collide, run long or are not
// ASCII, values of every kind: long and multibyte text, numbers with and without decimals, NaN, infinity, booleans,
// numeric text, nothing) go out through the module's probes (shapefileSetWasm, dbfTableWasm) and the TypeScript
// (shapefileSet, dbfTable), and must give the same bytes. The public samples (version-samples/shp, folder by folder)
// are written the same way, a long set is timed both ways, and shapefileSet's route (warm, or MODULE_MIN_FEATURES) is checked.
// The clock is pinned, so the .dbf headers match.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { readShapefiles, type DbfColumn, type Pt3, type ShapeGeometry, type Shapefile } from "./index.ts";
import { DBF_MODULE_MIN_ROWS, DBF_MODULE_WARM_MIN_ROWS, dbfTable, dbfTableWasm, MODULE_MIN_FEATURES, shapefileSet, shapefileSetTs, shapefileSetWasm } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const mod = await WebAssembly.compile(readFileSync(new URL("../shapefile.wasm", import.meta.url)));
await wasm.use(mod);
check(wasm.inUse(), "shapefile.wasm starts");

// the clock: pinned, so both write the same .dbf header date
const FIXED = Date.UTC(2026, 11, 6, 12, 30, 45);
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(FIXED);
    else super(...(args as ConstructorParameters<typeof RealDate>));
  }
}
globalThis.Date = FixedDate as DateConstructor;

let calls = 0;
let handed = 0;
const callCounter = wasm.call;
wasm.call = (op: number, input: unknown) => {
  calls++;
  const r = callCounter(op, input);
  if (r === NO_WASM) {
    handed++;
    // why the module handed it back: its own reason, for the first few
    if (handed <= 3) {
      try {
        wasm.strict(op, input);
      } catch (e) {
        console.log(`     handed back (op ${op}): ${(e as Error).message}`);
      }
    }
  }
  return r;
};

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
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

const COLUMN_NAMES = ["name", "Name", "NAME", "café", "Ünï code", "a b c", "1st", "", "   ", "a_very_long_column_name_here", "x", "X", "💩", "naïve ﬁ", "__", "height_m"];
const KINDS: DbfColumn["kind"][] = ["text", "number", "integer", "boolean"];
const TEXTS = ["", "Wall", "café", "naïve", "x".repeat(300), "emoji 🙂 end", "12.5", " spaced ", "a\nb", "Ü".repeat(200), "0"];
const NUMBERS = [0, 1, -1, 12.5, 0.1 + 0.2, 1e21, 1e-7, 123456789.123456, -0, Number.NaN, Number.POSITIVE_INFINITY, 3.5, 1000000];

function value(r: () => number, kind: DbfColumn["kind"]): unknown {
  if (r() < 0.1) return pick(r, [null, undefined]);
  if (kind === "boolean") return r() < 0.5;
  if (kind === "text") return r() < 0.7 ? pick(r, TEXTS) : pick(r, NUMBERS);
  if (r() < 0.2) return pick(r, TEXTS);
  return r() < 0.6 ? pick(r, NUMBERS) : Math.round((r() - 0.5) * 1e6) / 1000;
}

function coord(r: () => number): number {
  return r() < 0.8 ? Math.round((r() - 0.5) * 2000 * 100) / 100 : pick(r, [0, -0, 1e9, 1e-9, Number.NaN]);
}

function pt(r: () => number, withZ: boolean): Pt3 {
  const p: Pt3 = { x: coord(r), y: coord(r) };
  if (withZ && r() < 0.9) p.z = r() < 0.9 ? Math.round((r() * 50 - 5) * 100) / 100 : pick(r, [Number.NaN, Number.POSITIVE_INFINITY, 0]);
  return p;
}

function ring(r: () => number, withZ: boolean): Pt3[] {
  const n = 1 + Math.floor(r() * 6);
  const pts = Array.from({ length: n }, () => pt(r, withZ));
  if (r() < 0.3 && pts.length) pts.push({ ...pts[0] }); // already closed
  return pts;
}

/** A made-up set of one kind: its features and their rows. */
function set(seed: number): { kind: ShapeGeometry["kind"]; features: (ShapeGeometry | null)[]; columns: DbfColumn[]; rows: unknown[][] } {
  const r = rng(seed);
  const kind = pick(r, ["point", "line", "polygon"] as const);
  const withZ = r() < 0.5;
  const features: (ShapeGeometry | null)[] = [];
  const n = Math.floor(r() * 8);
  for (let i = 0; i < n; i++) {
    if (r() < 0.1) {
      features.push(null);
      continue;
    }
    if (kind === "point") {
      const count = r() < 0.7 ? 1 : Math.floor(r() * 4);
      features.push({ kind: "point", points: Array.from({ length: count }, () => pt(r, withZ)) });
    } else if (kind === "line") {
      features.push({ kind: "line", parts: Array.from({ length: Math.floor(r() * 3) }, () => ring(r, withZ)) });
    } else {
      features.push({
        kind: "polygon",
        polygons: Array.from({ length: 1 + Math.floor(r() * 2) }, () => ({ outer: ring(r, withZ), holes: Array.from({ length: Math.floor(r() * 2) }, () => ring(r, withZ)) })),
      });
    }
  }
  const columns: DbfColumn[] = Array.from({ length: Math.floor(r() * 5) }, () => ({ name: pick(r, COLUMN_NAMES), kind: pick(r, KINDS) }));
  const rows = features.map(() => columns.map((c) => value(r, c.kind)));
  return { kind, features, columns, rows };
}

let compared = 0;
let firstDiff = "";
function compare(where: string, a: unknown, b: unknown): void {
  compared++;
  const d = differ(a, b);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

const rounds = Number(process.env.SHAPEFILE_WRITE_ROUNDS ?? 400);
for (let seed = 1; seed <= rounds; seed++) {
  const s = set(seed);
  compare(`shapefileSet ${seed}`, { value: shapefileSetTs(s.kind, s.features, s.columns, s.rows as never) }, { value: shapefileSetWasm(s.kind, s.features, s.columns, s.rows as never) });
  compare(`dbfTable ${seed}`, { value: dbfTable(s.columns, s.rows as never) }, { value: dbfTableWasm(s.columns, s.rows as never) });
}
check(compared > 0 && firstDiff === "", `${rounds} made-up sets written as .shp, .shx, .dbf: the module's bytes are the TypeScript's`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);

// the samples: each folder's sets, written as shapefileFiles writes them
const SAMPLES = process.env.SHP_SAMPLES ? process.env.SHP_SAMPLES.split(":") : [join(homedir(), "Desktop/openvwx-scratch/version-samples/shp")];
function folders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const here = readdirSync(dir).some((f) => /\.shp$/i.test(f)) ? [dir] : [];
  return [...here, ...readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? folders(join(dir, f)) : []))];
}
let sets = 0;
let skipped = 0;
for (const root of SAMPLES) {
  for (const dir of folders(root)) {
    const files = new Map<string, Uint8Array>();
    for (const f of readdirSync(dir)) if (statSync(join(dir, f)).isFile()) files.set(f, readFileSync(join(dir, f)));
    let read: Shapefile[];
    try {
      read = readShapefiles(files);
    } catch {
      skipped++;
      continue;
    }
    for (const s of read) {
      // the columns and kind as shapefileFiles gives them to shapefileSet
      const kinds = new Set(s.features.flatMap((f) => (f ? [f.kind] : [])));
      if (kinds.size > 1) continue;
      const kind = (kinds.values().next().value ?? "point") as ShapeGeometry["kind"];
      const columns: DbfColumn[] = s.fields.map((f) => ({ name: f.name, kind: f.type === "N" ? (f.decimals === 0 ? "integer" : "number") : f.type === "L" ? "boolean" : "text" }));
      sets++;
      compare(`${dir} ${s.name}`, { value: shapefileSetTs(kind, s.features, columns, s.rows) }, { value: shapefileSetWasm(kind, s.features, columns, s.rows) });
    }
  }
}
check(sets > 0 && !firstDiff.includes("version-samples"), `${sets} public sets written (${skipped} folders the reader refuses): the same`);

// timing: a long set of polygons with heights, both ways, warm
{
  const r = rng(11);
  const features: ShapeGeometry[] = [];
  for (let i = 0; i < 200_000; i++) {
    const cx = r() * 1e5;
    const cy = r() * 1e5;
    features.push({ kind: "polygon", polygons: [{ outer: [0, 1, 2, 3].map((k) => ({ x: cx + (k % 2), y: cy + (k >> 1), z: r() * 10 })), holes: [] }] });
  }
  const columns: DbfColumn[] = [{ name: "id", kind: "integer" }, { name: "label", kind: "text" }];
  const rows = features.map((_, i) => [i, `polygon ${i}`]);
  // the best of three, after a first call each
  const time = (f: () => unknown): number => {
    f();
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const wasmMs = time(() => shapefileSetWasm("polygon", features, columns, rows as never));
  const tsMs = time(() => shapefileSetTs("polygon", features, columns, rows as never));
  console.log(`     200,000 polygons with heights, warm, gathered and copied both ways: the module ${wasmMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms`);
  check(wasmMs > 0 && tsMs > 0, "the module and the TypeScript both write the 200,000-polygon set");
}

// the route: shapefileSet writes every set in the module once operation 5 has run on it (warm), and on a module whose
// code nothing has compiled (cold: its bytes with a custom section of their own, so V8 shares no code with the module
// above) a set of MODULE_MIN_FEATURES or more, a smaller one in the TypeScript; the same bytes either way
{
  const pts = (n: number): ShapeGeometry[] => Array.from({ length: n }, (_, i) => ({ kind: "point", points: [{ x: i, y: -i }] }));
  const columns: DbfColumn[] = [{ name: "id", kind: "integer" }];
  let routed = 0;
  const count = wasm.call;
  wasm.call = (op: number, input: unknown) => {
    if (op === 5) routed++;
    return count(op, input as never);
  };
  const bytes = readFileSync(new URL("../shapefile.wasm", import.meta.url));
  const tag = new TextEncoder().encode("rodeo-cold-route");
  const cold = new Uint8Array(bytes.length + 3 + tag.length);
  cold.set(bytes);
  cold.set([0, 1 + tag.length, tag.length, ...tag], bytes.length);
  for (const [n, warm] of [[1, true], [MODULE_MIN_FEATURES - 1, true], [MODULE_MIN_FEATURES - 1, false], [MODULE_MIN_FEATURES, false]] as const) {
    await wasm.use(warm ? mod : await WebAssembly.compile(cold));
    check(wasm.warm(5) === warm, `the module is ${warm ? "warm" : "cold"}`);
    const f = pts(n);
    const rows = f.map((_, i) => [i]);
    const before = routed;
    const got = shapefileSet("point", f, columns, rows as never);
    const inModule = warm || n >= MODULE_MIN_FEATURES;
    check(differ(got, shapefileSetTs("point", f, columns, rows as never)) === "", `shapefileSet of ${n} points gives the TypeScript's bytes`);
    check((routed > before) === inModule, `shapefileSet of ${n} points on a ${warm ? "warm" : "cold"} module is written ${inModule ? "in the module" : "in the TypeScript"}`);
  }
  await wasm.use(mod);
  wasm.call = count;
}

// dbfTable's route: in the module from DBF_MODULE_WARM_MIN_ROWS rows once operation 6 has run on it (warm), from
// DBF_MODULE_MIN_ROWS on a cold one, else in the TypeScript, with the same bytes; and warm, the module wins from the
// warm floor (the best of nine batches of 20 ms each way)
{
  const columns: DbfColumn[] = [{ name: "Name", kind: "text" }, { name: "Area", kind: "number" }, { name: "Count", kind: "integer" }, { name: "Open", kind: "boolean" }];
  const table = (n: number): (string | number | boolean | null)[][] => Array.from({ length: n }, (_, i) => [`Room ${i}`, i * 1.25 + 0.003, i, i % 2 === 0]);
  let routed = 0;
  const count = wasm.call;
  wasm.call = (op: number, input: unknown) => {
    if (op === 6) routed++;
    return count(op, input as never);
  };
  const bytes = readFileSync(new URL("../shapefile.wasm", import.meta.url));
  const tag = new TextEncoder().encode("rodeo-cold-dbf");
  const cold = new Uint8Array(bytes.length + 3 + tag.length);
  cold.set(bytes);
  cold.set([0, 1 + tag.length, tag.length, ...tag], bytes.length);
  await wasm.use(mod);
  dbfTableWasm(columns, table(1));
  for (const [n, warm] of [[DBF_MODULE_WARM_MIN_ROWS - 1, true], [DBF_MODULE_WARM_MIN_ROWS, true], [DBF_MODULE_MIN_ROWS - 1, false], [DBF_MODULE_MIN_ROWS, false]] as const) {
    await wasm.use(warm ? mod : await WebAssembly.compile(cold));
    check(wasm.warm(6) === warm, `the module is ${warm ? "warm" : "cold"} for dbfTable`);
    const rows = table(n);
    const before = routed;
    const got = dbfTable(columns, rows as never);
    const inModule = warm ? n >= DBF_MODULE_WARM_MIN_ROWS : n >= DBF_MODULE_MIN_ROWS;
    check((routed > before) === inModule, `dbfTable of ${n} rows on a ${warm ? "warm" : "cold"} module is written ${inModule ? "in the module" : "in the TypeScript"}`);
    await wasm.use(null);
    check(differ(got, dbfTable(columns, rows as never)) === "", `dbfTable of ${n} rows gives the TypeScript's bytes`);
  }
  wasm.call = count;
  await wasm.use(mod);
  const best = (f: () => unknown): number => {
    let b = Infinity;
    for (let r = 0; r < 9; r++) {
      let c = 0;
      const t = performance.now();
      do {
        f();
        c++;
      } while (performance.now() - t < 20);
      b = Math.min(b, (performance.now() - t) / c);
    }
    return b;
  };
  for (const n of [DBF_MODULE_WARM_MIN_ROWS, 30, 300]) {
    const rows = table(n);
    const m = best(() => dbfTableWasm(columns, rows as never));
    await wasm.use(null);
    const t = best(() => dbfTable(columns, rows as never));
    await wasm.use(mod);
    check(m < t, `warm, the module writes ${n} rows faster (${(m * 1000).toFixed(1)} µs against the TypeScript's ${(t * 1000).toFixed(1)})`);
  }
}

check(calls > 100, `the module ran for ${calls} calls`);
check(handed === 0, `the module handed nothing to the TypeScript (${handed} calls did)`);
globalThis.Date = RealDate;
console.log(failures === 0 ? "shapefile write check passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
