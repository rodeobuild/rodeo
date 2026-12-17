// Checks the editor's DXF import with xref files in dxf.wasm (dxfImport.ts: each xref DXF's source by xrefSourceFor, then
// the drawing read again with them by index.ts's parseDxf) against read.ts (dxfSource of each, parseDxf of the pieces), and
// times the two. Run from web/:
//   node --expose-gc --import tsx packages/dxf/src/dxfXrefRoute.check.ts </dev/null
// Values: dxfXrefSource's source (operation 8's xrefs, the rest read.ts's when asked) is dxfSource's, field by field, on
// made-up xrefs (with xrefs of their own) and the public samples under DXF_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/dxf); the drawing read with them is read.ts's, to the bit; xrefSourceFor below
// its gate gives read.ts's source. Timings: each case is timed in fresh Node processes (the module warmed as the editor
// warms it while its picker is open; best of DXF_XREF_RUNS, default 5, first calls) and warm (a new xref file each run, so
// the module's xref cache never holds it; best of 6), and fails when the module is more than 5% slower either way.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, NO_WASM } from "@rodeo.build/format";
import { dxfXrefSource, parseDxf as parseDxfRouted, parseDxfWasm, WASM_WARM_MIN_ENTITY_BYTES, xrefSourceFor } from "./index.ts";
import { type DxfDrawing, dxfSource, parseDxf, type XrefSource } from "./read.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A made-up xref file of `n` entities (lines, closed polylines, circles and texts on several layers), its BLOCKS defining `inner` as xrefs of its own. */
function xrefFile(n: number, seed: number, inner: string[] = []): string {
  const out: string[] = ["  0", "SECTION", "  2", "HEADER", "  9", "$INSUNITS", " 70", "4", "  0", "ENDSEC"];
  out.push("  0", "SECTION", "  2", "BLOCKS");
  inner.forEach((name, i) => out.push("  0", "BLOCK", "  8", "0", "  2", name, " 70", i % 2 ? "12" : "4", " 10", String(i), " 20", "2.5", " 30", "0", "  1", `..\\sub\\${name.toLowerCase()}.dxf`, "  0", "ENDBLK"));
  out.push("  0", "ENDSEC", "  0", "SECTION", "  2", "ENTITIES");
  let s = seed;
  const r = (): string => (((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32) * 1000).toFixed(3);
  for (let i = 0; i < n; i++) {
    const k = i % 4;
    if (k === 0) out.push("  0", "LINE", "  8", `L${i % 30}`, " 10", r(), " 20", r(), " 30", "0", " 11", r(), " 21", r(), " 31", "0");
    else if (k === 1) out.push("  0", "LWPOLYLINE", "  8", `P${i % 20}`, " 90", "4", " 70", "1", " 10", r(), " 20", r(), " 10", r(), " 20", r(), " 10", r(), " 20", r(), " 10", r(), " 20", r());
    else if (k === 2) out.push("  0", "CIRCLE", "  8", "C", " 10", r(), " 20", r(), " 30", "0", " 40", "2.5");
    else out.push("  0", "TEXT", "  8", "T", " 10", r(), " 20", r(), " 30", "0", " 40", "1.8", "  1", `Lot ${i}`);
  }
  out.push("  0", "ENDSEC", "  0", "EOF");
  return out.join("\n") + "\n";
}

/** A drawing of `lines` lines that inserts each xref in `names` `inserts` times. */
function mainFile(lines: number, names: string[], inserts = 1): string {
  const out = ["  0", "SECTION", "  2", "HEADER", "  9", "$INSUNITS", " 70", "4", "  0", "ENDSEC", "  0", "SECTION", "  2", "BLOCKS"];
  for (const name of names) out.push("  0", "BLOCK", "  8", "0", "  2", name, " 70", "4", " 10", "0", " 20", "0", " 30", "0", "  1", `${name.toLowerCase()}.dxf`, "  0", "ENDBLK");
  out.push("  0", "ENDSEC", "  0", "SECTION", "  2", "ENTITIES");
  names.forEach((name, j) => {
    for (let i = 0; i < inserts; i++) out.push("  0", "INSERT", "  8", "0", "  2", name, " 10", String(i * 2000), " 20", String(j * 2000), " 30", "0", " 50", String(15 * i));
  });
  for (let i = 0; i < lines; i++) out.push("  0", "LINE", "  8", "A", " 10", String(i), " 20", "0", " 30", "0", " 11", String(i + 1), " 21", "5", " 31", "0");
  out.push("  0", "ENDSEC", "  0", "EOF");
  return out.join("\n") + "\n";
}

/** Text in pieces, as readDxfText gives it (here 1 MB each). */
function pieces(t: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < t.length; i += 1 << 20) out.push(t.slice(i, i + (1 << 20)));
  return out.length ? out : [""];
}

/** A drawing with its Sets as arrays, for differ. */
function norm(d: DxfDrawing): unknown {
  const out: Record<string, unknown> = { ...d, hiddenLayers: [...d.hiddenLayers] };
  if (d.layouts) out.layouts = d.layouts.map((l) => ({ ...l, paper: { ...l.paper, hiddenLayers: [...l.paper.hiddenLayers] } }));
  return out;
}

const FIELDS = ["entities", "blocks", "tables", "insunits", "xrefs", "groups", "sun", "paper", "materials"] as const;

/** Whether a source is another's, field by field. */
function sameSource(a: XrefSource, b: XrefSource): boolean {
  return FIELDS.every((k) => !differ(a[k], b[k]));
}

const ROOT = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
function samplesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? samplesIn(p) : /\.dxf$/i.test(n) ? [p] : [];
  });
}
const samples = samplesIn(ROOT);
const largest = samples.length ? samples.reduce((a, b) => (statSync(a).size >= statSync(b).size ? a : b)) : null;
const child = process.argv[2] === "child";

// ---- values -----------------------------------------------------------------------------------------------------------

if (!child) {
  // dxfXrefSource against dxfSource: made-up files (with xrefs of their own, overlays and attached) and the public samples
  let sourceDiffs = 0;
  let handedBack = 0;
  const files: (string | Uint8Array)[] = [xrefFile(0, 1), xrefFile(7, 2, ["INNER"]), xrefFile(400, 3, ["A", "B", "C"]), xrefFile(3000, 4, ["DEEP"]), "not a drawing"];
  for (const f of samples) files.push(new Uint8Array(readFileSync(f)), readFileSync(f, "latin1"));
  for (const text of files) {
    let want: XrefSource | Error;
    try {
      want = dxfSource(text);
    } catch (e) {
      want = e as Error;
    }
    let got: XrefSource | Error | typeof NO_WASM;
    try {
      got = dxfXrefSource(text);
    } catch (e) {
      got = e as Error;
    }
    // a file the module hands back (as parseDxfWasm hands it back: Johab bytes) is read in read.ts by xrefSourceFor
    if (got === NO_WASM && !(want instanceof Error) && parseDxfWasm(text) === NO_WASM) handedBack++;
    else if (want instanceof Error ? !(got instanceof Error) || got.message !== want.message : got === NO_WASM || got instanceof Error || !sameSource(got, want)) sourceDiffs++;
  }
  check(sourceDiffs === 0, `dxfXrefSource gives dxfSource's source (or its error) on ${files.length - handedBack} files, and hands back ${handedBack} that parseDxfWasm hands back too (${samples.length} public samples as bytes and text)`);

  // the editor's read with them: xrefSourceFor's sources and the routed parseDxf of the joined text, against read.ts on pieces
  const cases: [string, string, Record<string, string>][] = [
    ["one xref", mainFile(200, ["SITE"]), { SITE: xrefFile(2000, 5) }],
    ["two xrefs, each inserted three times", mainFile(50, ["SITE", "PLOT"], 3), { SITE: xrefFile(1500, 6), PLOT: xrefFile(800, 7) }],
    ["an xref with an xref of its own", mainFile(10, ["SITE"]), { SITE: xrefFile(600, 8, ["INNER"]), INNER: xrefFile(300, 9) }],
    ["a tiny xref under the gate", mainFile(2, ["SITE"]), { SITE: xrefFile(3, 10) }],
  ];
  if (largest) cases.push(["the largest public sample as the xref", mainFile(100, ["SITE"]), { SITE: readFileSync(largest, "latin1") }]);
  let drawingDiffs = 0;
  let inModule = 0;
  for (const [what, main, xrefTexts] of cases) {
    const want = parseDxf(pieces(main), new Map(Object.entries(xrefTexts).map(([k, t]) => [k, dxfSource(pieces(t))])), new Map());
    const sources = new Map(Object.entries(xrefTexts).map(([k, t]) => [k, xrefSourceFor(t, main)]));
    if ([...sources.values()].some((s) => Object.getOwnPropertyDescriptor(s, "entities")?.get)) inModule++;
    if (differ(norm(parseDxfRouted(main, sources, new Map())), norm(want))) {
      drawingDiffs++;
      console.log(`  differs: ${what}`);
    }
  }
  check(drawingDiffs === 0, `the drawing read with xrefSourceFor's sources is read.ts's on ${cases.length} cases (${inModule} with xrefs read in the module)`);

  // below the gate xrefSourceFor reads in read.ts: dxfSource's plain object, not dxfXrefSource's getters
  const small = xrefSourceFor(xrefFile(1, 11), "  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n  0\nEOF\n");
  if (WASM_WARM_MIN_ENTITY_BYTES > 0) {
    check(Object.getOwnPropertyDescriptor(small, "entities")?.get === undefined, `xrefSourceFor reads a file under the gate (${WASM_WARM_MIN_ENTITY_BYTES} bytes of ENTITIES once warm) in read.ts`);
  } else {
    // at gate 0 the file under the old 2 KB gate is read in the module (its source has getters); the drawing read with it is
    // read.ts's, as the "a tiny xref under the gate" case above compares
    check(Object.getOwnPropertyDescriptor(small, "entities")?.get !== undefined, "at gate 0 xrefSourceFor reads a file under the old gate (2048 bytes) in the module");
  }
}

// ---- timings -----------------------------------------------------------------------------------------------------------

/** The timed cases: [what, main drawing, xref file]. */
function timedCases(): [string, string, string][] {
  const out: [string, string, string][] = [
    ["ENTITIES of 5 KB (50 xref entities)", mainFile(20, ["SITE"]), xrefFile(50, 12)],
    ["46 KB (500 xref entities)", mainFile(100, ["SITE"]), xrefFile(500, 13)],
    ["174 KB (2,000)", mainFile(200, ["SITE"]), xrefFile(2000, 14)],
    ["10,000 xref entities", mainFile(500, ["SITE"]), xrefFile(10000, 15)],
    ["40,000 xref entities", mainFile(2000, ["SITE"]), xrefFile(40000, 16)],
  ];
  if (largest) out.push(["the largest public sample as the xref", mainFile(2000, ["SITE"]), readFileSync(largest, "latin1")]);
  return out;
}

const gc = (globalThis as { gc?: () => void }).gc ?? ((): void => {});
let runNo = 0;

/** The editor's read of `main` with `xref` (a new file each run): read.ts's, or the module's. */
function editorRead(main: string, xref: string, module: boolean): number {
  const x = xref.replace("$INSUNITS", `$RODEORUN\n  1\nrun${runNo++}\n  9\n$INSUNITS`);
  const [mp, xp] = [pieces(main), pieces(x)];
  gc();
  const t = performance.now();
  if (module) {
    const joined = mp.join("");
    parseDxfRouted(joined, new Map([["SITE", xrefSourceFor(xp.join(""), joined)]]), new Map());
  } else {
    parseDxf(mp, new Map([["SITE", dxfSource(xp)]]), new Map());
  }
  return performance.now() - t;
}

if (child) {
  // one first call in this fresh process, the module warmed as the editor's picker warms it (operation 7)
  const [, which, kind] = process.argv.slice(2);
  const [, main, xref] = timedCases()[Number(which)];
  parseDxfWasm("  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n  0\nEOF\n");
  console.log(editorRead(main, xref, kind === "module").toFixed(2));
} else {
  const RUNS = Number(process.env.DXF_XREF_RUNS ?? 5);
  const self = fileURLToPath(import.meta.url);
  const first = (i: number, kind: string): number => {
    let best = Infinity;
    for (let r = 0; r < RUNS; r++) {
      const out = spawnSync(process.execPath, ["--expose-gc", "--import", "tsx", self, "child", String(i), kind], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
      best = Math.min(best, Number(out.stdout.trim().split("\n").pop()));
    }
    return best;
  };
  const warm = (main: string, xref: string, module: boolean): number => {
    editorRead(main, xref, module);
    let best = Infinity;
    for (let r = 0; r < 6; r++) best = Math.min(best, editorRead(main, xref, module));
    return best;
  };
  console.log("\n| case | first call: read.ts / module (ms) | warm: read.ts / module (ms) |\n|---|---|---|");
  timedCases().forEach(([what, main, xref], i) => {
    const [fTs, fMod] = [first(i, "ts"), first(i, "module")];
    const [wTs, wMod] = [warm(main, xref, false), warm(main, xref, true)];
    console.log(`| ${what} | ${fTs.toFixed(1)} / ${fMod.toFixed(1)} | ${wTs.toFixed(2)} / ${wMod.toFixed(2)} |`);
    check(fMod <= fTs * 1.05 && wMod <= wTs * 1.05, `${what}: the module is no slower on a first call or warm`);
  });
  console.log(failures ? `${failures} failed` : "all dxfXrefRoute checks pass");
  process.exitCode = failures ? 1 : 0;
}
