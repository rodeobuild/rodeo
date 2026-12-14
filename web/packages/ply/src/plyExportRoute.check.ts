// Times exportPly's ASCII text with the writer in the TypeScript (the module set aside) and routed to ply.wasm (exportPly
// with the module in use, which the gate moduleWritesAscii decides), on made-up models either side of the gate
// (MODULE_ASCII_MIN_NUMBERS, MODULE_ASCII_MAX_NUMBERS, MODULE_ASCII_NUMBERS_PER_PIECE). It FAILs when the gate routes an
// input the module writes slower (RUST.md rule 6: warm, and the module's first call against the TypeScript's, within 5%
// where the module's warm win is 20% or more), or when the routed text differs from the TypeScript's. That is the gate on a
// module nothing has warmed; once warmed (wasm.warmHere first, as the editor runs it while Export PLY asks,
// web/src/app/formatWarm.ts) the floor is MODULE_ASCII_WARM_MIN_NUMBERS, and an input it routes is held the same way
// against the warmed module's first call (level to LEVEL_MS counts too).
// Run from web/: node --expose-gc --import tsx packages/ply/src/plyExportRoute.check.ts </dev/null
//
// The first call of each side is timed in its own fresh process (a child of this file: node --expose-gc, the module
// instantiated from its bytes before the timing, gc() just before the call), the median of FIRSTS processes. A first call
// in one process is not a fresh program's first call otherwise: V8 keeps a module's lazily compiled code for the same
// bytes, so only the process's first instance pays the compile (about 1.5 ms). Warm: 400 ms of warm-up, then the best of
// three batches, each long enough to time (at least 20 ms).
//
// Each side's time is the whole exportPly call: the gather of the pieces plus the writer.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, type Model3D } from "@rodeo.build/format";
import { exportPly, MODULE_ASCII_MAX_NUMBERS, MODULE_ASCII_MIN_NUMBERS, MODULE_ASCII_NUMBERS_PER_PIECE, moduleWritesAscii } from "./write.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../ply.wasm", import.meta.url));
// compiled once, for the warm timings and the comparisons
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
/** A warmed first call (and a warm call) may be this much slower than the TypeScript's, and count as level. */
const LEVEL_MS = 0.05;

/** Triangles a size has (nine numbers each). */
const SIZES: Record<string, number> = { tiny: 10, medium: 1112, k30: 3334, k100: 11_112, large: 111_112, huge: 333_334 };
const COLOURS = ["#ff0000", "#00ff7f", "#abcdef", "#123456", "#808080", "#ffaa00", "#0000ff", "#000000"];

/** A grid of triangles (two per quad), with corners as integer mm (shared) or as fractional float32 mm (a scan's). */
function triangles(tris: number, pos: string): Float32Array {
  const gx = Math.ceil(Math.sqrt(tris / 2));
  const t = new Float32Array(9 * tris);
  const P = (i: number, j: number): number[] => {
    if (pos === "mm") return [i * 50 + ((i * 7 + j * 13) % 9), j * 50 + ((i * 11 + j * 5) % 7), (i * 3 + j * 17) % 40];
    const r = (k: number): number => (Math.sin(i * 12.9898 + j * 78.233 + k * 37.719) * 43758.5453) % 1;
    return [i * 50 + r(1) * 40, j * 50 + r(2) * 40, r(3) * 40];
  };
  let at = 0;
  for (let q = 0; at < 9 * tris; q++) {
    const i = q % gx;
    const j = Math.floor(q / gx);
    for (const v of [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j), P(i + 1, j + 1), P(i, j + 1)]) {
      if (at >= 9 * tris) break;
      for (const k of v) t[at++] = k;
    }
  }
  return t;
}

/** A made-up model for a case id "size-colour-pos": one piece with one colour, a piece per 64 triangles ("many"), a piece of N triangles ("pN"), or a piece per triangle ("each"). */
function model(id: string): Model3D {
  const [size, colour, pos] = id.split("-");
  const tris = SIZES[size!]!;
  const whole = triangles(tris, pos!);
  const per = colour === "each" ? 1 : colour === "many" ? 64 : colour!.startsWith("p") ? Number(colour!.slice(1)) : tris;
  const pieces: { color: string; opacity: number; triangles: Float32Array }[] = [];
  for (let s = 0; s < tris; s += per) {
    pieces.push({ color: COLOURS[(s / per) % COLOURS.length]!, opacity: 1, triangles: whole.subarray(9 * s, 9 * Math.min(tris, s + per)) });
  }
  return { layers: [{ id: "a", name: "", elevation: 0, objects: [{ id: "o", name: "", className: "None", pieces }] }] } as unknown as Model3D;
}

// The cases: each side of the gate in numbers (tiny, medium and k30 below 100,000; k100 and large inside), the numbers at
// the top of the gate (huge), each side of the piece floor (2 and 4 triangles a piece, and a piece per triangle, which the
// gate keeps here), and both kinds of position.
const CASES = process.env.ROUTE_CASES ? process.env.ROUTE_CASES.split(",") : [
  "tiny-one-mm",
  "medium-one-mm",
  "k30-one-mm",
  "k30-many-float",
  "k100-one-mm",
  "k100-one-float",
  "k100-many-mm",
  "k100-p2-mm",
  "k100-p4-mm",
  "k100-each-mm",
  "large-one-float",
  "large-many-mm",
  "huge-one-mm",
];

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

/** A call's time, warm: 400 ms of warm-up, then the best of three batches, each repeating the call until it has run for 20 ms */
const warm = (f: () => unknown): number => {
  const end = performance.now() + 400;
  while (performance.now() < end) f();
  let calls = 1;
  for (;;) {
    const s = performance.now();
    for (let i = 0; i < calls; i++) f();
    if (performance.now() - s >= 20) break;
    calls *= 2;
  }
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const s = performance.now();
    for (let i = 0; i < calls; i++) f();
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
};

// a child process: one first call, timed. "ts": the TypeScript; "routed": exportPly with the module in use (the gate
// decides); "warmed": the same after the module's warm-up; "forced": the module's writer on its own. Prints the time as
// JSON on its last line.
if (process.argv[2] === "--first") {
  const [side, id] = process.argv.slice(3);
  const m = model(id!);
  if (side !== "ts") await wasm.use(readFileSync(MODULE_PATH));
  if (side === "warmed") wasm.warmHere();
  const pieces = m.layers.flatMap((layer) => layer.objects.flatMap((obj) => obj.pieces));
  const tri = pieces.map((p) => p.triangles);
  const cols = pieces.flatMap((p) => {
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(p.color);
    return hex ? [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)] : [0, 0, 0];
  });
  gc();
  const s = performance.now();
  if (side === "forced") wasm.strict(1, [tri, cols, "ascii"]);
  else exportPly(m, "ascii");
  console.log(JSON.stringify({ ms: performance.now() - s }));
  process.exit(0);
}

/** The median of FIRSTS first calls, each in a fresh process (the child mode above), for "ts", "routed" or "forced". */
function freshFirst(side: "ts" | "routed" | "warmed" | "forced", id: string): number {
  const times: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", fileURLToPath(import.meta.url), "--first", side, id], {
      encoding: "utf8",
      maxBuffer: 1 << 20,
    });
    times.push((JSON.parse(out.trim().split("\n").pop()!) as { ms: number }).ms);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

interface Row {
  id: string;
  numbers: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  warmedFirst: number;
  mod: number;
  forcedFirst: number;
  forced: number;
  routed: boolean;
  warmRouted: boolean;
}
const rows: Row[] = [];

/** The TypeScript and the routed call on one input: compared, then timed (each first call in a fresh process, then warm). */
async function time(id: string): Promise<void> {
  const m = model(id);
  const pieces = m.layers.flatMap((layer) => layer.objects.flatMap((obj) => obj.pieces));
  const numbers = pieces.reduce((n, p) => n + p.triangles.length, 0);
  const tsFirst = freshFirst("ts", id);
  const modFirst = freshFirst("routed", id);
  const forcedFirst = freshFirst("forced", id);
  const warmRouted = moduleWritesAscii(pieces, true);
  const warmedFirst = warmRouted ? freshFirst("warmed", id) : NaN;
  {
    await wasm.use(null);
    const expected = exportPly(m, "ascii");
    await wasm.use(MODULE);
    const d = differ(exportPly(m, "ascii"), expected);
    if (d) fail(`${id}: the routed text differs from the TypeScript's (${d})`);
    const tri = pieces.map((p) => p.triangles);
    const cols = pieces.flatMap((p) => {
      const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(p.color);
      return hex ? [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)] : [0, 0, 0];
    });
    const forcedText = wasm.strict(1, [tri, cols, "ascii"]) as Uint8Array;
    if (differ(forcedText, expected)) fail(`${id}: the module's text differs from the TypeScript's`);
  }
  await wasm.use(null);
  const ts = warm(() => exportPly(m, "ascii"));
  await wasm.use(MODULE);
  const mod = warm(() => exportPly(m, "ascii"));
  const tri = pieces.map((p) => p.triangles);
  const cols = pieces.flatMap((p) => {
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(p.color);
    return hex ? [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)] : [0, 0, 0];
  });
  const forced = warm(() => wasm.strict(1, [tri, cols, "ascii"]));
  rows.push({ id, numbers, tsFirst, ts, modFirst, warmedFirst, mod, forcedFirst, forced, routed: moduleWritesAscii(pieces, false), warmRouted });
}

for (const id of CASES) await time(id);

const f = (x: number): string => x.toFixed(3);
console.log(`gate: ${MODULE_ASCII_MIN_NUMBERS} to ${MODULE_ASCII_MAX_NUMBERS} numbers, pieces of ${MODULE_ASCII_NUMBERS_PER_PIECE} numbers or more on average`);
console.log("| case | numbers | TS first / warm (ms) | routed first: unwarmed / warmed | routed warm | module writer first / warm (ms) | route: unwarmed / warm |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.id} | ${r.numbers.toLocaleString("en")} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${r.warmRouted ? f(r.warmedFirst) : "-"} | ${f(r.mod)} | ${f(r.forcedFirst)} / ${f(r.forced)} | ${r.routed ? "module" : "TypeScript"} / ${r.warmRouted ? "module" : "TypeScript"} |`);
for (const r of rows) {
  if (r.routed && !r.warmRouted) fail(`${r.id}: routed unwarmed but not warm`);
  if (!r.warmRouted) continue;
  // warmed: the warm gate's inputs (r.mod is the routed call on a warm module)
  if (r.mod > r.ts + LEVEL_MS) fail(`${r.id} (${r.numbers} numbers): routed warm, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  if (r.warmedFirst > Math.max(r.tsFirst * slack, r.tsFirst + LEVEL_MS)) fail(`${r.id} (${r.numbers} numbers): warmed, the module's first call takes ${f(r.warmedFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
for (const r of rows) {
  if (!r.routed) continue;
  if (r.mod > r.ts) fail(`${r.id} (${r.numbers} numbers): routed, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  // the first call: level is enough where the warm win is 20% or more (a single first call is noisy), else it must win
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  if (r.modFirst > r.tsFirst * slack) fail(`${r.id} (${r.numbers} numbers): routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no input reached the gate: the route went untested");
if (!rows.some((r) => !r.routed)) fail("no input was kept below the gate: the gate went untested");
console.log(failures ? `${failures} failures` : `all plyExportRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} unwarmed)`);
if (failures) process.exit(1);
