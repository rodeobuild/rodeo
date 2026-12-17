// Times parseDxf with the file read in read.ts and routed to dxf.wasm (operation 7, the gate in index.ts's parseDxf), on
// every public DXF sample that is text (version-samples/dxf, never committed) and on made-up files of 1 to 20,000 lines.
// The module is timed three ways, each its first call from a collected heap:
// - cold: a module whose code nothing has compiled (coldModule), as a program's first read with the module handed to it
//   unwarmed; the gate is then WASM_MIN_ENTITY_BYTES, and a file it routes must win against read.ts's first (or take
//   RUST.md rule 6's tolerance);
// - warmed: an instance that has run the warm-up (warmHere), as the editor's read after a picker or a drag warmed the
//   module (formatWarm.ts); the gate is then WASM_WARM_MIN_ENTITY_BYTES, and a file it routes must win, or be level to
//   LEVEL_MS;
// - renewed: a fresh instance of a module compiled and run before, as the slot renews one; what the size gate routes
//   must win so (or take RUST.md rule 6's tolerance).
// It FAILs when a routed file is slower so (and warm), or when the routed drawing differs from read.ts's.
// Run from web/: node --expose-gc --import tsx packages/dxf/src/dxfReadRoute.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { parseDxf, WASM_MIN_ENTITY_BYTES, WASM_WARM_MIN_ENTITY_BYTES } from "./index.ts";
import { parseDxf as parseDxfTs, type DxfDrawing } from "./read.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.DXF_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
const BYTES = readFileSync(new URL("../dxf.wasm", import.meta.url));
// compiled once, each renewed and warmed first call on an instance made from it, as the slot renews it
const MODULE = await WebAssembly.compile(BYTES);
let coldModules = 0;
/**
 * The module compiled from its bytes with a custom section of its own added (a number): V8 shares compiled code between
 * modules of the same bytes, so this one's first call compiles the code it reaches, as a process's first call does.
 */
function coldModule(): Promise<WebAssembly.Module> {
  const name = new TextEncoder().encode(`rodeo-cold-${coldModules++}`);
  const out = new Uint8Array(BYTES.length + 3 + name.length);
  out.set(BYTES);
  out.set([0, 1 + name.length, name.length, ...name], BYTES.length);
  return WebAssembly.compile(out);
}
/** A warmed file's first call may be this much slower than read.ts's, and count as level (a third of a per cent of a frame). */
const LEVEL_MS = 0.05;
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls timed a side; the best is kept (one first call is a single sample). */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
async function firstCall(fresh: () => unknown, f: () => unknown): Promise<number> {
  let best = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await fresh();
    gc();
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
}
/** a call's time, warm: best of three batches, each repeating the call until it has run for 20 ms */
const warm = (f: () => unknown): number => {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 20);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
};

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

/** The drawing with its Sets as arrays, to compare. */
const norm = (d: DxfDrawing): unknown => ({ ...d, hiddenLayers: [...d.hiddenLayers], layouts: d.layouts?.map((l) => ({ ...l, paper: { ...l.paper, hiddenLayers: [...l.paper.hiddenLayers] } })) });

interface Row {
  file: string;
  kb: number;
  tsFirst: number;
  ts: number;
  coldFirst: number;
  warmFirst: number;
  modFirst: number;
  mod: number;
  routed: boolean;
  warmRouted: boolean;
}
const rows: Row[] = [];
/** files the module handed back on a warm read (no timing row); the gate-0 guard reads them */
const handedBack: { file: string; bytes: number }[] = [];
let calls = 0;
const count = wasm.call;
wasm.call = (op, input, options) => {
  // a file's bytes alone go to operation 150 (parseDxfWasm); both are the module's read
  if (op === 7 || op === 150) calls++;
  return count(op, input, options);
};

async function time(file: string, text: string | Uint8Array): Promise<void> {
  const run = () => parseDxf(text);
  let expected: unknown;
  try {
    expected = norm(parseDxfTs(text));
  } catch {
    return; // a file read.ts refuses has no time to compare
  }
  const tsFirst = await firstCall(() => wasm.use(null), run);
  let routed = false;
  // on a cold module the gate is the ENTITIES size alone: whether the call went to the module says how it was routed
  const coldFirst = await firstCall(async () => {
    await wasm.use(await coldModule());
    if (wasm.warm(7)) fail("a cold module says it is warm");
  }, () => {
    const before = calls;
    run();
    routed = calls > before;
  });
  let warmRouted = false;
  const warmFirst = await firstCall(async () => {
    await wasm.use(MODULE);
    wasm.warmHere();
    if (!wasm.warm(7)) fail("the warm-up left the module cold");
  }, () => {
    const before = calls;
    run();
    warmRouted = calls > before;
  });
  const modFirst = await firstCall(() => wasm.use(MODULE), run);
  const before = calls;
  const got = run();
  if (warmRouted && calls === before) {
    console.log(`     ${file}: handed to read.ts by the module (not timed)`);
    handedBack.push({ file, bytes: typeof text === "string" ? text.length : text.length });
    return;
  }
  const d = differ(norm(got), expected);
  if (d) fail(`${file}: the routed drawing differs from read.ts's (${d})`);
  const mod = warm(run);
  await wasm.use(null);
  const ts = warm(run);
  rows.push({ file, kb: (typeof text === "string" ? text.length : text.length) / 1024, tsFirst, ts, coldFirst, warmFirst, modFirst, mod, routed, warmRouted });
}

/** A made-up file of `n` lines on five layers. */
function lines(n: number): string {
  const out: string[] = ["0", "SECTION", "2", "ENTITIES"];
  for (let i = 0; i < n; i++) out.push("0", "LINE", "8", `L${i % 5}`, "10", String(i), "20", String(i * 0.5), "30", "0", "11", String(i + 10), "21", String(i * 0.5 + 3), "31", "0");
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n") + "\n";
}

const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.dxf$/i.test(n) ? [join(d, n)] : [])) : []);
for (const path of walk(ROOT)) {
  const bytes = new Uint8Array(readFileSync(path));
  // text files only: the editor hands the module text (a binary DXF's pieces stay in read.ts there)
  if (new TextDecoder().decode(bytes.subarray(0, 22)).startsWith("AutoCAD Binary DXF")) continue;
  await time(path.slice(ROOT.length + 1), bytes);
}
for (const n of [1, 10, 100, 300, 700, 1000, 2000, 5000, 20_000]) await time(`made-up ${n} lines`, lines(n));

const f = (x: number): string => x.toFixed(3);
console.log("| file | KB | read.ts first / warm (ms) | routed first: cold / warmed / renewed (ms) | routed warm | route: cold / warm |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.file} | ${r.kb.toFixed(0)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.coldFirst)} / ${f(r.warmFirst)} / ${f(r.modFirst)} | ${f(r.mod)} | ${r.routed ? "module" : "read.ts"} / ${r.warmRouted ? "module" : "read.ts"} |`);
for (const r of rows) {
  if (r.routed && !r.warmRouted) fail(`${r.file}: routed on a cold module but not on a warm one`);
  // what the warm gate keeps in read.ts was timed as read.ts both sides
  if (!r.warmRouted) continue;
  if (r.mod > r.ts + LEVEL_MS) fail(`${r.file}: the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  if (r.warmFirst > r.tsFirst + LEVEL_MS) fail(`${r.file}: warmed, the module's first call takes ${f(r.warmFirst)} ms against read.ts's ${f(r.tsFirst)}`);
  else if (r.warmFirst > r.tsFirst || r.mod > r.ts) console.log(`     ${r.file}: level within ${LEVEL_MS} ms (warmed first ${f(r.warmFirst)} against ${f(r.tsFirst)}, warm ${f(r.mod)} against ${f(r.ts)})`);
  // what the size gate routes, on a renewed instance (one tolerance, RUST.md rule 6: an input the module wins warm by 20% or more may take up to 5% longer on its first call)
  if (r.routed && r.modFirst > r.tsFirst && r.ts >= 1.2 * r.mod && r.modFirst <= 1.05 * r.tsFirst) console.log(`     ${r.file}: routed on the tolerance (renewed first call ${f(r.modFirst)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  else if (r.routed && r.modFirst > r.tsFirst) fail(`${r.file}: routed, but the module's first call on a renewed instance takes ${f(r.modFirst)} ms against read.ts's ${f(r.tsFirst)}`);
}
if (!rows.some((r) => r.routed)) fail("no file reached the gate: the size route went untested");
if (!rows.some((r) => !r.routed)) fail("no file was kept below the gate: the gate went untested");
if (WASM_WARM_MIN_ENTITY_BYTES > 0) {
  if (!rows.some((r) => r.warmRouted && !r.routed) || !rows.some((r) => !r.warmRouted)) fail("the warm gate went untested (a file either side of WASM_WARM_MIN_ENTITY_BYTES)");
} else {
  // at gate 0 there is no gate to test: instead every warm read of a file under the old warm gate (2 KB, the value before
  // the gate went to 0) must have gone to the module (operation 7 or 150), and its drawing equals read.ts's (time() FAILs a
  // difference). A file the module hands back counts as a failure here too.
  const OLD_WARM_BYTES = 2 * 1024;
  const under = rows.filter((r) => r.kb * 1024 < OLD_WARM_BYTES);
  for (const r of under) if (!r.warmRouted) fail(`${r.file}: under the old warm gate (${OLD_WARM_BYTES} bytes), the warm read did not go to the module`);
  for (const file of handedBack) if (file.bytes < OLD_WARM_BYTES) fail(`${file.file}: under the old warm gate, the module handed the read back to read.ts`);
  if (under.length + handedBack.filter((f) => f.bytes < OLD_WARM_BYTES).length === 0) fail("no file under the old warm gate: the gate-0 guard went untested");
}
console.log(failures ? `${failures} failures` : `all dxfReadRoute checks pass (${rows.length} files timed, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} cold; the gates are ${WASM_WARM_MIN_ENTITY_BYTES / 1024} KB of ENTITIES warm, ${WASM_MIN_ENTITY_BYTES / 1024} KB cold)`);
if (failures) process.exit(1);
