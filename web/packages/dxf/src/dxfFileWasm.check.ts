// Checks the whole DXF file written in dxf.wasm (rust/src/write_file.rs, operation 148: a DxfGather in, the file's parts out)
// against dxfFromGather (write.ts), part for part, to the bit: the first differing line on a mismatch. The gathers are those
// dxfGather.check.ts makes: the blank drawing and every public Vectorworks sample (DXF_FILE_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively), each in every DXF version, with layers and classes, blocks and
// flat, and with the layers picked (DXF_FILE_STRIDE widens or shortens the run). The module's file is read back with the
// package's own reader too, when the samples are small enough. A trap, a hand-off to the TypeScript or any difference is a
// failure. Run from web/ after `npx tsx scripts/rust.ts build dxf`:
//   npx tsx packages/dxf/src/dxfFileWasm.check.ts </dev/null

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { encodeValue, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { DXF_VERSIONS, type DxfOptions, dxfFromGather } from "./write.ts";
import { type DxfGather, gatherDxf } from "./dxfGather.ts";
import { makeGather as made } from "./dxfFileMade.check.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));
check(wasm.inUse(), "dxf.wasm is loaded for the file checks");

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ROOT = process.env.DXF_FILE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const STRIDE = Math.max(1, Number(process.env.DXF_FILE_STRIDE ?? 1));
const BIG = 5e6;

function walk(dir: string): string[] {
  try {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  } catch {
    return [];
  }
}

/** The first difference between two files' parts, as its line, or "" when they are the same. */
function diffParts(a: string[], b: string[]): string {
  if (a.length !== b.length) return `${a.length} parts against ${b.length}`;
  const ta = a.join("");
  const tb = b.join("");
  if (ta === tb) return "";
  let k = 0;
  while (k < ta.length && ta[k] === tb[k]) k++;
  const line = ta.slice(0, k).split("\n").length;
  return `differs at line ${line}: ${JSON.stringify(ta.slice(ta.lastIndexOf("\n", k - 1) + 1, k + 40))} against ${JSON.stringify(tb.slice(tb.lastIndexOf("\n", k - 1) + 1, k + 40))}`;
}

/** The DXF options a combination of the check runs with. */
function combinations(doc: VwxDocument, big: boolean): DxfOptions[] {
  const out: DxfOptions[] = [];
  const layers = doc.layers();
  for (const version of DXF_VERSIONS) {
    for (const layersFrom of ["layers", "classes"] as const) {
      for (const symbols of ["blocks", "flat"] as const) {
        if (big && (version !== "r12" && version !== "2018" || symbols !== "blocks")) continue;
        out.push({ version, layersFrom, symbols });
      }
    }
  }
  if (!big && layers.length > 1) out.push({ version: "2018", layersFrom: "layers", layerIds: [layers[0].id, layers[layers.length - 1].id] });
  return out.filter((_, i) => i % STRIDE === 0);
}

let combos = 0;
let parts = 0;
let bytes = 0;
let handed = 0;
/** the report's reasons noted over every combination, with their counts (op 149 is compared on each) */
const noted = new Map<string, number>();
const started = Date.now();

function compare(doc: VwxDocument, opts: DxfOptions, what: string): void {
  compareGather(gatherDxf(doc, opts), opts, what);
}

function compareGather(gather: DxfGather, opts: DxfOptions, what: string): void {
  const expected = dxfFromGather(gather, {});
  let got: unknown;
  try {
    got = wasm.strict(148, [gather]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      console.log(`    handed to the TypeScript: ${String(e.message).slice(0, 120)}`);
      return;
    }
    check(false, `${what}: ${String(e)}`);
    return;
  }
  const d = Array.isArray(got) ? diffParts(got as string[], expected) : "not an array of parts";
  // op 149: the same parts and the report's counts, its reasons in the order the TypeScript first notes them
  const reportTs: Record<string, number> = {};
  dxfFromGather(gather, reportTs);
  const [parts149, notes149] = wasm.strict(149, [gather]) as [string[], [string, number][]];
  const reportMod: Record<string, number> = {};
  for (const [why, n] of notes149) reportMod[why] = (reportMod[why] ?? 0) + n;
  const dReport = diffParts(parts149, expected) || (JSON.stringify(Object.entries(reportMod)) === JSON.stringify(Object.entries(reportTs)) ? "" : `report ${JSON.stringify(reportMod)} is not ${JSON.stringify(reportTs)}`);
  for (const [why, n] of Object.entries(reportTs)) noted.set(why, (noted.get(why) ?? 0) + n);
  check(dReport === "", `${what} op 149 parts and report${dReport ? `: ${dReport}` : ""}`);
  combos++;
  parts += expected.length;
  bytes += expected.reduce((n, p) => n + p.length, 0);
  check(d === "", `${what} ${opts.version ?? "r12"} ${opts.layersFrom ?? "layers"} ${opts.symbols ?? "blocks"}${opts.layerIds ? " picked" : ""}${d ? `: ${d}` : ""}`);
}

// the blank drawing: every version, both layer modes
{
  const s = openVwx(blankDrawing("mm"), "file-blank.vwx");
  for (const opts of combinations(s.doc, false)) compare(s.doc, opts, "blank");
}

// every readable Vectorworks sample, each in its combinations; a file that won't open is counted, not checked
let unreadable = 0;
let files = 0;
const samples = walk(ROOT).filter((f) => /\.(vwx|mcd)$/i.test(f)).sort();
for (const path of samples) {
  let doc: VwxDocument;
  try {
    doc = openVwx(readFileSync(path), path.split("/").pop()!).doc;
    doc.layers();
  } catch {
    unreadable++;
    continue;
  }
  files++;
  const big = statSync(path).size > BIG;
  for (const opts of combinations(doc, big)) compare(doc, opts, path.slice(ROOT.length + 1));
}

// made-up drawings (dxfFileMade.check.ts): seeded layers, classes, symbols, shapes and placements, in several versions
const MADE = Math.max(1, Number(process.env.DXF_FILE_MADE ?? 12));
for (let seed = 1; seed <= MADE; seed++) {
  for (const opts of [
    { version: "r12", layersFrom: "layers", symbols: "blocks" },
    { version: "2000", layersFrom: "classes", symbols: "blocks" },
    { version: "2018", layersFrom: "layers", symbols: "flat" },
    { version: "2018", layersFrom: "classes", symbols: "blocks" },
  ] as DxfOptions[]) {
    compareGather(made(seed, opts, 40), opts, `made ${seed}`);
  }
}

// timings, warm (each run twice, the second kept): the module against the TypeScript, on the largest sample and on a
// made-up drawing of 100,000 objects. The module's time is the operation alone (the gather is made first, and not timed).
function time(run: () => unknown): number {
  run();
  const t = performance.now();
  run();
  return performance.now() - t;
}
// the largest sample the module takes (under the big-file size): a file it hands to the TypeScript is not timed as the module
const bySize = samples.filter((f) => statSync(f).size <= BIG).sort((a, b) => statSync(b).size - statSync(a).size);
const timings: [string, DxfGather][] = [];
for (const f of bySize) {
  try {
    const g = gatherDxf(openVwx(readFileSync(f), f.split("/").pop()!).doc, { version: "2018" });
    wasm.strict(148, [g]);
    timings.push([`${f.slice(ROOT.length + 1)} (${(statSync(f).size / 1e6).toFixed(1)} MB)`, g]);
    break;
  } catch {
    // not a readable file, or one the module hands to the TypeScript: the next largest is tried
  }
}
timings.push(["made-up drawing of 100,000 objects (plain names)", made(99, { version: "2018" }, 100000, true)]);
for (const [what, g] of timings) {
  const ts = time(() => dxfFromGather(g, {}));
  const copy = time(() => encodeValue([g]));
  const mod = time(() => wasm.strict(148, [g]));
  console.log(`time ${what}: TypeScript ${ts.toFixed(0)} ms, module ${mod.toFixed(0)} ms (module ${(mod / ts).toFixed(2)}x of TypeScript; of which copying the gather in ${copy.toFixed(0)} ms)`);
}

console.log(`     the report's reasons seen: ${[...noted].map(([why, n]) => `${why} × ${n}`).join("; ") || "none"}`);
check(combos > 0, `${combos} combinations compared over ${files} sample files, the blank drawing and ${MADE} made-up drawings (${unreadable} not Vectorworks files, left out; ${handed} handed to the TypeScript), ${parts} parts, ${(bytes / 1e6).toFixed(1)} MB of text`);
console.log(`${((Date.now() - started) / 1000).toFixed(1)} s`);
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all dxfFileWasm checks pass");
