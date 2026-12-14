// Times shapefileSet's TypeScript (shapefileSetTs) against shapefile.wasm (shapefileSetWasm, what shapefileSet runs for a
// set of MODULE_MIN_FEATURES features or more) on made-up sets of points, lines and polygons from 10 features to 100,000
// (and 200,000 polygon corners), and checks that the routed output (shapefileSet) and the module's output are the
// TypeScript's bytes. The module is timed three ways:
// - unwarmed: a fresh process's first call with the module handed over and never warmed, where the gate is
//   MODULE_MIN_FEATURES; a set it routes must win (RUST.md rule 6: warm, and the first call against the TypeScript's,
//   within 5% where the module's warm win is 20% or more);
// - warmed: a fresh process's first shapefileSet after the module's warm-up (wasm.warmHere, as the editor's Export
//   Shapefile dialog runs it while asking, web/src/app/formatWarm.ts), where every set is routed (wasm.warm(5)); each
//   must win against the TypeScript's fresh first call, or be level to LEVEL_MS, and warm;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS; printed.
// It also FAILs when the bytes differ. Run from web/: node --expose-gc --import tsx packages/shapefile/src/shapefileExportRoute.check.ts </dev/null
//
// The first call of each side is timed in its own fresh process (a child of this file: node --expose-gc, the module
// instantiated from its bytes before the timing, gc() just before the call), the median of FIRSTS processes. A first call
// in one process is not a fresh program's first call otherwise: V8 keeps a module's lazily compiled code for the same
// bytes, so only the process's first instance pays the compile (about 1.5 ms). Warm: the best of five batches, each
// repeating the call until it has run for 2 ms, after 400 ms of calls.
//
// Each side's time is the whole call: shapefileSetTs, or shapefileSetWasm (which includes the crossing of the features
// and the reading of the set back). The features are made the same way on both sides.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import type { DbfValue, Pt3, ShapeGeometry } from "./read.ts";
import { MODULE_MIN_FEATURES, shapefileSet, shapefileSetTs, shapefileSetWasm, type DbfColumn } from "./write.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../shapefile.wasm", import.meta.url));
// compiled once, for the warm timings and the comparisons
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** A warmed first call (and a warm call) may be this much slower than the TypeScript's, and count as level. */
const LEVEL_MS = 0.05;
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);

type Kind = ShapeGeometry["kind"];
interface Input {
  kind: Kind;
  features: number;
  /** vertices per part or ring (a point has one) */
  verts: number;
  /** whether each vertex has a height (a Z type) */
  z: boolean;
}

const COLUMNS: DbfColumn[] = [
  { name: "NAME", kind: "text" },
  { name: "AREA", kind: "number" },
  { name: "COUNT", kind: "integer" },
  { name: "FLAG", kind: "boolean" },
];

/** A made-up set: a seeded generator, non-grid coordinates, every feature a shape of the kind. */
function madeUp({ kind, features, verts, z }: Input): { features: (ShapeGeometry | null)[]; rows: DbfValue[][] } {
  let s = 12345;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const pt = (x: number, y: number): Pt3 => (z ? { x, y, z: rnd() * 100 } : { x, y });
  const out: (ShapeGeometry | null)[] = [];
  const rows: DbfValue[][] = [];
  for (let i = 0; i < features; i++) {
    const cx = 1e5 + rnd() * 1e4;
    const cy = 2e5 + rnd() * 1e4;
    if (kind === "point") out.push({ kind, points: [pt(cx, cy)] });
    else if (kind === "line") {
      const line: Pt3[] = [];
      for (let j = 0; j < verts; j++) line.push(pt(cx + j * rnd() * 10, cy + j * rnd() * 10));
      out.push({ kind, parts: [line] });
    } else {
      const r = 50 + rnd() * 50;
      const ring = (radius: number, n: number): Pt3[] => {
        const p: Pt3[] = [];
        for (let j = 0; j < n; j++) {
          const a = (2 * Math.PI * j) / n + rnd() * 0.01;
          p.push(pt(cx + radius * Math.cos(a), cy + radius * Math.sin(a)));
        }
        return p;
      };
      out.push({ kind, polygons: [{ outer: ring(r, verts), holes: verts >= 8 ? [ring(r / 4, 4)] : [] }] });
    }
    rows.push([`feature ${i}`, rnd() * 1000, i, i % 3 === 0]);
  }
  return { features: out, rows };
}

/** A call's time, warm: after 400 ms of calls, the best of five batches, each repeating the call for at least 2 ms. */
function warm(f: () => unknown): number {
  const end = performance.now() + 400;
  while (performance.now() < end) f();
  let best = Infinity;
  for (let round = 0; round < 5; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 2);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
}

// a child process: one first call, timed. "ts": shapefileSetTs; "module": shapefileSetWasm with the module in use;
// "warmed": shapefileSet after the module's warm-up.
// Prints the time as JSON on its last line.
if (process.argv[2] === "--first") {
  const [side, spec] = process.argv.slice(3);
  const input = JSON.parse(spec) as Input;
  const { features, rows } = madeUp(input);
  if (side !== "ts") await wasm.use(readFileSync(MODULE_PATH));
  if (side === "warmed") wasm.warmHere();
  if (side === "warmed" && !wasm.warm(5)) throw new Error("the warm-up left the module cold");
  gc();
  const s = performance.now();
  const out = side === "ts" ? shapefileSetTs(input.kind, features, COLUMNS, rows) : side === "warmed" ? shapefileSet(input.kind, features, COLUMNS, rows) : shapefileSetWasm(input.kind, features, COLUMNS, rows);
  const ms = performance.now() - s;
  if (out === undefined) throw new Error("the module handed the set back (no module, a trap or a fallback)");
  console.log(JSON.stringify({ ms }));
  process.exit(0);
}

/** The median of FIRSTS first calls, each in a fresh process (the child mode above). */
function freshFirst(side: "ts" | "module" | "warmed", input: Input): number {
  const times: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", fileURLToPath(import.meta.url), "--first", side, JSON.stringify(input)], {
      encoding: "utf8",
      maxBuffer: 1 << 20,
    });
    times.push((JSON.parse(out.trim().split("\n").pop()!) as { ms: number }).ms);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

interface Row {
  input: Input;
  tsFirst: number;
  ts: number;
  modFirst: number;
  warmedFirst: number;
  reusedFirst: number;
  mod: number;
  routed: boolean;
}
const rows: Row[] = [];

const name = (i: Input): string => `${i.kind} ${i.features.toLocaleString("en")} features, ${i.verts} per part${i.z ? ", Z" : ""}`;

async function time(input: Input): Promise<void> {
  const { features, rows: dbfRows } = madeUp(input);
  // the bytes: the routed call and the module's call against the TypeScript's
  await wasm.use(null);
  const expected = shapefileSetTs(input.kind, features, COLUMNS, dbfRows);
  await wasm.use(MODULE);
  const routedOut = shapefileSet(input.kind, features, COLUMNS, dbfRows);
  const d = differ(routedOut, expected);
  if (d) fail(`${name(input)}: the routed set differs from the TypeScript's (${d})`);
  const modOut = shapefileSetWasm(input.kind, features, COLUMNS, dbfRows);
  if (modOut === undefined) fail(`${name(input)}: the module handed the set back (a trap or a fallback)`);
  else if (differ(modOut, expected)) fail(`${name(input)}: the module's set differs from the TypeScript's`);
  // the times
  const tsFirst = freshFirst("ts", input);
  const modFirst = freshFirst("module", input);
  const warmedFirst = freshFirst("warmed", input);
  let reusedFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await wasm.use(MODULE);
    gc();
    const s = performance.now();
    shapefileSetWasm(input.kind, features, COLUMNS, dbfRows);
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
  await wasm.use(null);
  const ts = warm(() => shapefileSetTs(input.kind, features, COLUMNS, dbfRows));
  await wasm.use(MODULE);
  const mod = warm(() => shapefileSetWasm(input.kind, features, COLUMNS, dbfRows));
  rows.push({ input, tsFirst, ts, modFirst, warmedFirst, reusedFirst, mod, routed: input.features >= MODULE_MIN_FEATURES });
}

// sizes either side of the gate, and the large inputs
const CASES: Input[] = [];
for (const kind of ["point", "line", "polygon"] as Kind[]) {
  const verts = kind === "point" ? 1 : 6;
  for (const features of [1, 3, 10, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 100_000]) CASES.push({ kind, features, verts, z: false });
}
CASES.push({ kind: "point", features: 300, verts: 1, z: true });
CASES.push({ kind: "point", features: 1500, verts: 1, z: true });
CASES.push({ kind: "point", features: 2000, verts: 1, z: true });
CASES.push({ kind: "polygon", features: 300, verts: 6, z: true });
CASES.push({ kind: "polygon", features: 1500, verts: 6, z: true });
CASES.push({ kind: "polygon", features: 2000, verts: 100, z: false }); // 200,000 corners
for (const c of CASES) await time(c);

const f = (x: number): string => x.toFixed(3);
console.log("| kind | features | per part | Z | TS first / warm (ms) | module first: unwarmed / warmed / reused (ms) | module warm | warm ratio | unwarmed route |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(
    `| ${r.input.kind} | ${r.input.features.toLocaleString("en")} | ${r.input.verts} | ${r.input.z ? "yes" : "no"} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.warmedFirst)} / ${f(r.reusedFirst)} | ${f(r.mod)} | ${(r.ts / r.mod).toFixed(2)} | ${r.routed ? "module" : "TypeScript"} |`,
  );
}
for (const r of rows) {
  // warmed: every set goes to the module
  if (r.mod > r.ts + LEVEL_MS) fail(`${name(r.input)}: the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  if (r.warmedFirst > r.tsFirst + LEVEL_MS) fail(`${name(r.input)}: warmed, the module's first call takes ${f(r.warmedFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
  else if (r.warmedFirst > r.tsFirst || r.mod > r.ts) console.log(`     ${name(r.input)}: level within ${LEVEL_MS} ms (warmed first ${f(r.warmedFirst)} against ${f(r.tsFirst)}, warm ${f(r.mod)} against ${f(r.ts)})`);
  // unwarmed: what the size gate routes
  if (!r.routed) continue;
  if (r.mod > r.ts) fail(`${name(r.input)}: routed, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  // the first call: level is enough where the warm win is 20% or more (a single first call is noisy), else it must win
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  if (r.modFirst > r.tsFirst * slack) fail(`${name(r.input)}: routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no set reached the gate: the route went untested");
if (!rows.some((r) => !r.routed)) fail("no set was kept below the gate: the gate went untested");
console.log(failures ? `${failures} failures` : `all shapefileExportRoute checks pass (${rows.length} sets timed, all routed warmed, ${rows.filter((r) => r.routed).length} unwarmed; the unwarmed gate is ${MODULE_MIN_FEATURES} features)`);
if (failures) process.exit(1);
