// Times parseDwg with the file read in parseDwgTs and routed to dwg.wasm (operation 3, the flat answer; the gate is
// read.ts's dwgRoutes), on every public DWG sample (version-samples/dwg, never committed), on made-up AutoCAD 2000
// drawings of 0 to 100,000 entities (dwgFixture.ts, written by dwgFromDxfTs), and with xref files: made-up drawings
// that define two xrefs, given a made-up DWG and a made-up DXF of 0.1 to 2 times their size, and the public sample that
// defines xrefs, given made-up and public files. The module is timed three ways, each its first call from a collected
// heap:
// - cold: a module whose code nothing has compiled (coldModule), as a program's first read with the module handed to it
//   unwarmed; the gate is then DWG_MIN_BYTES, and a drawing it routes must win against parseDwgTs's first call (or take
//   RUST.md rule 6's tolerance);
// - warmed: an instance that has run the warm-up (warmHere) of a module this process has read with, as the editor's read
//   once the module is warmed or has read a drawing; the gate is then DWG_WARM_MIN_BYTES, and a drawing it routes must
//   win, or be level to LEVEL_MS;
// - renewed: a fresh instance of a module compiled and run before, as the slot renews one; what the cold gate routes
//   must win so too (or take the tolerance).
// Warm, each side repeats the read; a drawing with xrefs cycles through three copies of its DXF xref (a text read once
// is kept by the module, see dxf's xref_sources), so every warm read reads its files again, as the TypeScript is given
// them read. parseDwgTs's first call here is one from a collected heap in a process that has read DWG files before: its
// code is compiled and optimised, a stricter test than a program's first DWG (see RUST-COVERAGE.md for fresh processes
// and Chromium). It FAILs when a routed drawing is slower so (or warm), or differs from parseDwgTs's.
// Run from web/: node --expose-gc --import tsx packages/dwg/src/dwgReadRoute.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf } from "@rodeo.build/dxf/write";
import { dxfSource, type XrefSource } from "@rodeo.build/dxf/read";
import { DWG_MIN_BYTES, DWG_WARM_MIN_BYTES, XREF_SHARE, dwgSource, parseDwg, parseDwgTs, type DwgDrawing } from "./read.ts";
import { dwgFromDxfTs } from "./write.ts";
import { withEntities, withXrefBlocks } from "./dwgFixture.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.DWG_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dwg");
const BYTES = readFileSync(new URL("../dwg.wasm", import.meta.url));
// compiled once and warmed (so `wasm.warm(3)` holds for every instance made from it): the renewed first calls and the
// warm ones run on instances of it, as the slot renews one
const MODULE = await WebAssembly.compile(BYTES);
await wasm.use(MODULE);
wasm.warmHere();
if (!wasm.warm(3)) throw new Error("the warm-up left the module cold");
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
/** A warmed drawing's first call may be this much slower than parseDwgTs's, and count as level (a third of a per cent of a frame). */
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
const norm = (d: DwgDrawing): unknown => ({ ...d, hiddenLayers: [...d.hiddenLayers], layouts: d.layouts?.map((l) => ({ ...l, paper: { ...l.paper, hiddenLayers: [...l.paper.hiddenLayers] } })) });

interface Row {
  file: string;
  kb: number;
  share: number;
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
let calls = 0;
const count = wasm.call;
wasm.call = (op, input, options) => {
  if (op === 3) calls++;
  return count(op, input, options);
};

/**
 * Times one drawing both ways. `xrefs` are its xref sources, in copies that differ only in their DXF files' text (each
 * read again, see the note at the top); the first is the one compared and timed on a first call.
 */
async function time(file: string, bytes: Uint8Array, xrefs: readonly ReadonlyMap<string, XrefSource>[] = [new Map()], xrefBytes = 0): Promise<void> {
  let turn = 0;
  const run = (): DwgDrawing => parseDwg(bytes, xrefs[turn++ % xrefs.length]!);
  const first = (): DwgDrawing => parseDwg(bytes, xrefs[0]!);
  let expected: unknown;
  try {
    expected = norm(parseDwgTs(bytes, xrefs[0]));
  } catch {
    return; // a file parseDwgTs refuses has no time to compare
  }
  const tsFirst = await firstCall(() => wasm.use(null), first);
  let routed = false;
  // on a cold module the gate is DWG_MIN_BYTES: whether the call went to the module says how it was routed
  const coldFirst = await firstCall(async () => {
    await wasm.use(await coldModule());
    if (wasm.warm(3)) fail("a cold module says it is warm");
  }, () => {
    const before = calls;
    first();
    routed = calls > before;
  });
  let warmRouted = false;
  const warmFirst = await firstCall(async () => {
    // a new instance of the module this process has read with, warmed: as parseDwgTs's code here, its code is compiled by
    // the reads before (a program whose module only the warm-up has compiled is timed in fresh processes and Chromium,
    // RUST-COVERAGE.md)
    await wasm.use(MODULE);
    wasm.warmHere();
    if (!wasm.warm(3)) fail("the warm-up left the module cold");
  }, () => {
    const before = calls;
    first();
    warmRouted = calls > before;
  });
  // the slot remembers one warmed module: the cold ones above took its place, so MODULE's warm-up is noted again
  const modFirst = await firstCall(async () => {
    await wasm.use(MODULE);
    wasm.markWarm(MODULE);
    if (!wasm.warm(3)) fail("the renewed module is not taken as warm");
  }, first);
  const before = calls;
  const got = first();
  if (warmRouted && calls === before) {
    console.log(`     ${file}: handed to parseDwgTs by the module (not timed)`);
    return;
  }
  const d = differ(norm(got), expected);
  if (d) fail(`${file}: the routed drawing differs from parseDwgTs's (${d})`);
  const mod = warm(run);
  await wasm.use(null);
  const ts = warm(run);
  rows.push({ file, kb: bytes.length / 1024, share: xrefBytes / bytes.length, tsFirst, ts, coldFirst, warmFirst, modFirst, mod, routed, warmRouted });
}

// ---- made-up drawings ----------------------------------------------------------------------------------------------

const ENV = { now: 0, fingerprint: "{00000000-0000-4000-8000-000000000000}", version: "{00000000-0000-4000-8000-000000000001}" };
const blank = exportDxf(openVwx(blankDrawing("mm"), "dwg-route.vwx").doc, { version: "2000" });
const madeDwg = (n: number, seed = 1, xrefs: readonly string[] = []): Uint8Array => dwgFromDxfTs(withXrefBlocks(withEntities(blank, n, seed), xrefs), ENV).bytes;
// the bytes an entity takes in each kind of file, to size xref files against their drawing
const perDwg = (madeDwg(2000).length - madeDwg(0).length) / 2000;
const perDxf = (withEntities(blank, 2000).length - blank.length) / 2000;

/** Two xref sources (SITE a DWG, NEST a DXF) coming to about `share` of `host` bytes between them, in three copies (the DXF's text differing). */
function xrefsOf(host: number, share: number, seed: number): { maps: Map<string, XrefSource>[]; size: number } {
  const half = (host * share) / 2;
  const site = madeDwg(Math.max(0, Math.round((half - madeDwg(0).length) / perDwg)), seed);
  const nest = withEntities(blank, Math.max(0, Math.round((half - blank.length) / perDxf)), seed + 1);
  const siteSource = dwgSource(site);
  const maps = [0, 1, 2].map((k) => new Map<string, XrefSource>([["SITE", siteSource], ["NEST", dxfSource(nest + "\n".repeat(k))]]));
  return { maps, size: site.length + nest.length };
}

// ---- the public samples, then the made-up drawings and those with xrefs ----------------------------------------------

const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.dwg$/i.test(n) ? [join(d, n)] : [])) : []);
const samples = walk(ROOT);
const withXrefs: [string, Uint8Array][] = [];
const publicSources: [XrefSource, number][] = [];
for (const path of samples) {
  const bytes = new Uint8Array(readFileSync(path));
  await time(path.slice(ROOT.length + 1), bytes);
  try {
    const source = dwgSource(bytes);
    if (source.xrefs.length > 0) withXrefs.push([path.slice(ROOT.length + 1), bytes]);
    else if (publicSources.length < 6 && bytes.length < 200_000) publicSources.push([source, bytes.length]);
  } catch {
    // a file dwgSource refuses is neither
  }
}
for (const n of [0, 10, 100, 300, 1000, 3000, 10_000, 30_000, 100_000]) await time(`made-up ${n} entities`, madeDwg(n));
for (const n of [300, 3000, 30_000]) {
  const host = madeDwg(n, 1, ["SITE", "NEST"]);
  for (const share of [0.1, 0.4, 0.5, 1, 2]) {
    const { maps, size } = xrefsOf(host.length, share, n + Math.round(share * 10));
    await time(`made-up ${n} entities, xrefs ${share} times its size`, host, maps, size);
  }
}
for (const [label, bytes] of withXrefs) {
  const names = dwgSource(bytes).xrefs.map((x) => x.name.toUpperCase());
  for (const share of [0.4, 1, 2]) {
    const { maps, size } = xrefsOf(bytes.length, share, 7);
    const renamed = maps.map((m) => new Map(names.map((name, i) => [name, [...m.values()][i % 2]!] as const)));
    await time(`${label}, made-up xrefs ${share} times its size`, bytes, renamed, names.length >= 2 ? size : size / 2);
  }
  if (publicSources.length > 0) {
    const given = names.map((name, i) => [name, publicSources[i % publicSources.length]!] as const);
    await time(`${label}, public DWG xrefs`, bytes, [new Map(given.map(([name, [source]]) => [name, source] as const))], given.reduce((n, [, [, size]]) => n + size, 0));
  }
}

const f = (x: number): string => x.toFixed(3);
console.log("| drawing | KB | xrefs / size | parseDwgTs first / warm (ms) | routed first: cold / warmed / renewed (ms) | routed warm | route: cold / warm |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.file} | ${r.kb.toFixed(0)} | ${r.share.toFixed(2)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.coldFirst)} / ${f(r.warmFirst)} / ${f(r.modFirst)} | ${f(r.mod)} | ${r.routed ? "module" : "TS"} / ${r.warmRouted ? "module" : "TS"} |`);
for (const r of rows) {
  if (r.routed && !r.warmRouted) fail(`${r.file}: routed on a cold module but not on a warm one`);
  // what the warm gate keeps in parseDwgTs was timed as parseDwgTs both sides
  if (!r.warmRouted) continue;
  if (r.mod > r.ts + LEVEL_MS) fail(`${r.file}: the module takes ${f(r.mod)} ms warm against parseDwgTs's ${f(r.ts)}`);
  if (r.warmFirst > r.tsFirst + LEVEL_MS) fail(`${r.file}: warmed, the module's first call takes ${f(r.warmFirst)} ms against parseDwgTs's ${f(r.tsFirst)}`);
  else if (r.warmFirst > r.tsFirst || r.mod > r.ts) console.log(`     ${r.file}: level within ${LEVEL_MS} ms (warmed first ${f(r.warmFirst)} against ${f(r.tsFirst)}, warm ${f(r.mod)} against ${f(r.ts)})`);
  if (!r.routed) continue;
  // what the cold gate routes, on a cold module and on a renewed instance (one tolerance, RUST.md rule 6: a drawing the
  // module wins warm by 20% or more may take up to 5% longer on its first call)
  for (const [how, ms] of [["cold", r.coldFirst], ["renewed", r.modFirst]] as const) {
    if (ms <= r.tsFirst) continue;
    if (r.ts >= 1.2 * r.mod && ms <= 1.05 * r.tsFirst) console.log(`     ${r.file}: routed on the tolerance (${how} first call ${f(ms)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
    else fail(`${r.file}: routed, but the module's first call (${how}) takes ${f(ms)} ms against parseDwgTs's ${f(r.tsFirst)}`);
  }
}
if (!rows.some((r) => r.routed)) fail("no drawing reached the gate: the cold route went untested");
if (!rows.some((r) => !r.routed)) fail("no drawing was kept below the cold gate: the gate went untested");
if (!rows.some((r) => r.share > 0 && r.warmRouted)) fail("no drawing with xrefs was routed: the xref route went untested");
console.log(
  failures
    ? `${failures} failures`
    : `all dwgReadRoute checks pass (${rows.length} drawings timed, ${rows.filter((r) => r.warmRouted).length} routed warmed, ${rows.filter((r) => r.routed).length} cold; the gates are ${DWG_WARM_MIN_BYTES / 1024} KB warm, ${DWG_MIN_BYTES / 1024} KB cold, xref files up to ${XREF_SHARE} times the drawing warm, none cold)`,
);
if (failures) process.exit(1);
