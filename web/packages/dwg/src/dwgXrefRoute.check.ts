// Checks the editor's DWG import with DWG xref files in dwg.wasm (dxfImport.ts: each xref DWG's source by xrefSourceFor,
// which reads it into the module's cache with operation 4, then parseDwg's operation 3 taking it from there) against the
// read before (dwgSource of each, then parseDwg) and the TypeScript alone (parseDwgTs), and times them. Run from web/:
//   node --expose-gc --import tsx packages/dwg/src/dwgXrefRoute.check.ts </dev/null
// Values: dwgXrefSource's source (operation 4's xrefs, the rest dwgSource's when asked) is dwgSource's, field by field, on
// made-up files and the public samples under DWG_ROUTE_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/dwg);
// the drawing read with xrefSourceFor's sources is parseDwgTs's, to the bit, with one, two and three xrefs (three put one
// out of the cache, which dwgRoutes must then count); below its gate xrefSourceFor gives dwgSource's plain source.
// Timings: fresh Node processes with the module warmed as the editor's picker warms it (best of DWG_XREF_RUNS, default 3,
// first calls) and warm (a new xref file each run, so the cache never holds it; best of 14 in two interleaved rounds). Fails when the new read is
// more than 5% slower than the read before, either way.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, NO_WASM } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf } from "@rodeo.build/dxf/write";
import type { XrefSource } from "@rodeo.build/dxf/read";
import { xrefFilesOf } from "@rodeo.build/dxf/xrefFiles";
import { DWG_WARM_MIN_BYTES, dwgRoutes, dwgSource, dwgXrefSource, parseDwg, parseDwgTs, parseDwgWasm, xrefSourceFor, type DwgDrawing } from "./read.ts";
import { dwgFromDxfTs } from "./write.ts";
import { withEntities, withXrefBlocks } from "./dwgFixture.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dwg.wasm", import.meta.url)));
// the editor warms the module while File > Import DWG's picker is open (formatWarm.ts): operation 3 run on a tiny drawing
wasm.warmHere();

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ENV = { now: 0, fingerprint: "{00000000-0000-4000-8000-000000000000}", version: "{00000000-0000-4000-8000-000000000001}" };
const blank = exportDxf(openVwx(blankDrawing("mm"), "dwg-xref.vwx").doc, { version: "2000" });
/** A made-up AutoCAD 2000 drawing of `n` entities, inserting `xrefs` as external references. */
const madeDwg = (n: number, seed = 1, xrefs: readonly string[] = []): Uint8Array => dwgFromDxfTs(withXrefBlocks(withEntities(blank, n, seed), xrefs), ENV).bytes;
const norm = (d: DwgDrawing): unknown => ({ ...d, hiddenLayers: [...d.hiddenLayers], layouts: d.layouts?.map((l) => ({ ...l, paper: { ...l.paper, hiddenLayers: [...l.paper.hiddenLayers] } })) });
const FIELDS = ["entities", "blocks", "tables", "insunits", "xrefs"] as const;
const sameSource = (a: XrefSource, b: XrefSource): boolean => FIELDS.every((k) => !differ(a[k], b[k]));
const lazy = (s: XrefSource): boolean => Object.getOwnPropertyDescriptor(s, "entities")?.get !== undefined;

const ROOT = process.env.DWG_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dwg");
function samplesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? samplesIn(p) : /\.dwg$/i.test(n) ? [p] : [];
  });
}
const child = process.argv[2] === "child";

// ---- values -----------------------------------------------------------------------------------------------------------

if (!child) {
  // dwgXrefSource against dwgSource: made-up files (one defining xrefs of its own), the public samples, and not a drawing
  const files: Uint8Array[] = [madeDwg(0), madeDwg(40, 2, ["INNER", "OTHER"]), madeDwg(2000, 3), new TextEncoder().encode("not a drawing at all, but long enough")];
  const samples = samplesIn(ROOT);
  for (const f of samples) files.push(new Uint8Array(readFileSync(f)));
  let sourceDiffs = 0;
  let handedBack = 0;
  let unreadable = 0;
  for (const bytes of files) {
    let want: XrefSource | Error;
    try {
      want = dwgSource(bytes);
    } catch (e) {
      want = e as Error;
    }
    let got: XrefSource | Error | typeof NO_WASM;
    try {
      got = dwgXrefSource(bytes);
    } catch (e) {
      got = e as Error;
    }
    if (got === NO_WASM) {
      // handed back: a file dwgSource refuses (its error is then dwgSource's own), or one the module does not read
      if (want instanceof Error) unreadable++;
      else if (parseDwgWasm(bytes) === NO_WASM) handedBack++;
      else sourceDiffs++;
    } else if (want instanceof Error || got instanceof Error || !sameSource(got, want)) sourceDiffs++;
  }
  check(sourceDiffs === 0, `dwgXrefSource gives dwgSource's source on ${files.length - handedBack - unreadable} files (${samples.length} public samples), and hands back ${unreadable} dwgSource refuses and ${handedBack} parseDwgWasm hands back too`);

  // the editor's read with them, against parseDwgTs with dwgSource's: one, two and three DWG xrefs, xrefs bigger than the
  // drawing, an xref with an xref of its own
  const cases: [string, Uint8Array, Record<string, Uint8Array>][] = [
    ["one xref half its size", madeDwg(1500, 4, ["SITE"]), { SITE: madeDwg(700, 5) }],
    ["one xref twice its size", madeDwg(600, 6, ["SITE"]), { SITE: madeDwg(1300, 7) }],
    ["two xrefs", madeDwg(800, 8, ["SITE", "PLOT"]), { SITE: madeDwg(900, 9), PLOT: madeDwg(400, 10) }],
    ["three xrefs (one put out of the cache)", madeDwg(800, 11, ["A", "B", "C"]), { A: madeDwg(500, 12), B: madeDwg(600, 13), C: madeDwg(700, 14) }],
    ["an xref with an xref of its own", madeDwg(900, 15, ["SITE"]), { SITE: madeDwg(500, 16, ["INNER"]), INNER: madeDwg(300, 17) }],
  ];
  let drawingDiffs = 0;
  let cachedRoutes = 0;
  for (const [what, main, xrefBytes] of cases) {
    const want = parseDwgTs(main, new Map(Object.entries(xrefBytes).map(([k, b]) => [k, dwgSource(b)])));
    const sources = new Map(Object.entries(xrefBytes).map(([k, b]) => [k, xrefSourceFor(b, main)]));
    const files = xrefFilesOf(sources, ["dwg", "dxf"]);
    const routes = files !== null && dwgRoutes(main, files);
    const share = Object.values(xrefBytes).reduce((n, b) => n + b.length, 0) / main.length;
    if (routes && share > 0.5) cachedRoutes++;
    const got = parseDwg(main, sources);
    if (!Object.values(xrefBytes).length || [...sources.values()].some((s) => !lazy(s))) console.log(`  (${what}: an xref read by dwgSource)`);
    if (differ(norm(got), norm(want))) {
      drawingDiffs++;
      console.log(`  differs: ${what}`);
    }
    if (what.startsWith("three") && routes) {
      // three files cannot all be in a cache of two: dwgRoutes counts them, so the drawing (1.5 times smaller) stays out
      drawingDiffs++;
      console.log("  three xrefs, one out of the cache, were counted as cached");
    }
  }
  check(drawingDiffs === 0, `the drawing read with xrefSourceFor's sources is parseDwgTs's on ${cases.length} cases, and ${cachedRoutes} with xrefs over half its size read in the module (their files cached)`);
  check(cachedRoutes >= 2, "cached xrefs over half the drawing's size no longer keep it out of the module");

  // below the gate (a drawing under DWG_WARM_MIN_BYTES) xrefSourceFor reads in the TypeScript: dwgSource's plain object
  const small = madeDwg(0, 18, ["SITE"]);
  check(small.length < DWG_WARM_MIN_BYTES && !lazy(xrefSourceFor(madeDwg(50, 19), small)), `xrefSourceFor reads the xref of a drawing under ${DWG_WARM_MIN_BYTES} bytes by dwgSource`);
}

// ---- timings -----------------------------------------------------------------------------------------------------------

/** The timed cases: [what, drawing's entities, xref's entities]. */
const TIMED: [string, number, number][] = [
  // the smallest drawing with an xref that xrefSourceFor reads in the module (47 KB; 300 entities, 25 KB, is under its gate)
  ["600 entities, xref of 600", 600, 600],
  ["2,000 entities, xref of 1,000", 2000, 1000],
  ["2,000 entities, xref of 4,000", 2000, 4000],
  ["10,000 entities, xref of 10,000", 10000, 10000],
];

const gc = (globalThis as { gc?: () => void }).gc ?? ((): void => {});

/** The editor's read of `main` with `xref`: "before" (dwgSource, then parseDwg), "now" (xrefSourceFor, then parseDwg) or "ts". */
function editorRead(main: Uint8Array, xref: Uint8Array, how: string): number {
  gc();
  const t = performance.now();
  if (how === "ts") parseDwgTs(main, new Map([["SITE", dwgSource(xref)]]));
  else parseDwg(main, new Map([["SITE", how === "now" ? xrefSourceFor(xref, main) : dwgSource(xref)]]));
  return performance.now() - t;
}

if (child) {
  const [, which, how] = process.argv.slice(2);
  const [, n, x] = TIMED[Number(which)]!;
  console.log(editorRead(madeDwg(n, 21, ["SITE"]), madeDwg(x, 22), how!).toFixed(2));
} else {
  const RUNS = Number(process.env.DWG_XREF_RUNS ?? 3);
  const self = fileURLToPath(import.meta.url);
  const first = (i: number, how: string): number => {
    let best = Infinity;
    for (let r = 0; r < RUNS; r++) {
      const out = spawnSync(process.execPath, ["--expose-gc", "--import", "tsx", self, "child", String(i), how], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
      best = Math.min(best, Number(out.stdout.trim().split("\n").pop()));
    }
    return best;
  };
  console.log("\n| case | first call: TS / before / now (ms) | warm: TS / before / now (ms) |\n|---|---|---|");
  TIMED.forEach(([what, n, x], i) => {
    const main = madeDwg(n, 21, ["SITE"]);
    // a new xref file each warm run (its seed), so neither the module's cache nor dxf's holds it
    const xrefs = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => madeDwg(x, 30 + k));
    const warm = (how: string): number => {
      let best = Infinity;
      xrefs.forEach((xr, k) => {
        const ms = editorRead(main, xr, how);
        if (k > 0) best = Math.min(best, ms);
      });
      return best;
    };
    const [fTs, fBefore, fNow] = [first(i, "ts"), first(i, "before"), first(i, "now")];
    // twice each, interleaved, so a slow moment of the machine does not fall on one side only
    const [wTs, wBefore, wNow] = [warm("ts"), warm("before"), warm("now")];
    const [wTs2, wBefore2, wNow2] = [warm("now"), warm("before"), warm("ts")].reverse();
    const [bTs, bBefore, bNow] = [Math.min(wTs, wTs2), Math.min(wBefore, wBefore2), Math.min(wNow, wNow2)];
    console.log(`| ${what} | ${fTs.toFixed(1)} / ${fBefore.toFixed(1)} / ${fNow.toFixed(1)} | ${bTs.toFixed(2)} / ${bBefore.toFixed(2)} / ${bNow.toFixed(2)} |`);
    check(fNow <= Math.min(fTs, fBefore) * 1.05 && bNow <= Math.min(bTs, bBefore) * 1.05, `${what}: the new read is no slower than the read before or the TypeScript, on a first call or warm`);
  });
  console.log(failures ? `${failures} failed` : "all dwgXrefRoute checks pass");
  process.exitCode = failures ? 1 : 0;
}
