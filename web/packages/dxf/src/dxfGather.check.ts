// Checks that the DXF writer's gather loses nothing (dxfGather.ts). For every Vectorworks sample under
// DXF_GATHER_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively) and a blank drawing, the
// file written from the gather (dxfFromGather(gatherDxf(doc))) must equal, part for part, the file the writer makes
// by asking the document itself (exportDxfPartsDirect), in every DXF version, with layersFrom "layers" and "classes",
// symbols as blocks and flat, and with the layers picked. The gather must also be plain: no functions, no Maps, no
// Sets (typed arrays are fine). A stride (DXF_GATHER_STRIDE, default 1) skips combinations to widen or shorten the run;
// big files (over 5 MB) take the versions r12 and 2018 with blocks only. Run from web/:
//   npx tsx packages/dxf/src/dxfGather.check.ts

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { DXF_VERSIONS, type DxfOptions, dxfFromGather, exportDxfPartsDirect } from "./write.ts";
import { gatherDxf } from "./dxfGather.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ROOT = process.env.DXF_GATHER_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const STRIDE = Math.max(1, Number(process.env.DXF_GATHER_STRIDE ?? 1));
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

/** The first difference between two files' parts, or "" when they are the same. */
function diffParts(a: string[], b: string[]): string {
  if (a.length !== b.length) return `${a.length} parts against ${b.length}`;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    let k = 0;
    while (k < a[i].length && a[i][k] === b[i][k]) k++;
    return `part ${i} differs at character ${k}`;
  }
  return "";
}

/** The first thing in a gather that is not plain data (a function, a Map or a Set), or "" when it is plain. */
function notPlain(v: unknown, path: string, seen = new Set<unknown>()): string {
  if (typeof v === "function") return path;
  if (v === null || typeof v !== "object") return "";
  if (v instanceof Map || v instanceof Set) return path;
  if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return "";
  if (seen.has(v)) return "";
  seen.add(v);
  for (const [k, x] of Object.entries(v)) {
    const at = notPlain(x, `${path}.${k}`, seen);
    if (at) return at;
  }
  return "";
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
  // the layers picked: the first and last of the drawing, the file by layer and by class
  if (!big && layers.length > 1) out.push({ version: "2018", layersFrom: "layers", layerIds: [layers[0].id, layers[layers.length - 1].id] });
  return out.filter((_, i) => i % STRIDE === 0);
}

let files = 0;
let combos = 0;
let parts = 0;
let bytes = 0;
const started = Date.now();

function compare(doc: VwxDocument, opts: DxfOptions, what: string): void {
  const direct = exportDxfPartsDirect(doc, { ...opts, report: {} });
  const gathered = dxfFromGather(gatherDxf(doc, opts), {});
  const d = diffParts(direct, gathered);
  combos++;
  parts += gathered.length;
  bytes += gathered.reduce((n, p) => n + p.length, 0);
  check(d === "", `${what} ${opts.version ?? "r12"} ${opts.layersFrom ?? "layers"} ${opts.symbols ?? "blocks"}${opts.layerIds ? " picked" : ""}${d ? `: ${d}` : ""}`);
}

// the blank drawing: every version, both layer modes
{
  const s = openVwx(blankDrawing("mm"), "gather-blank.vwx");
  for (const opts of combinations(s.doc, false)) compare(s.doc, opts, "blank");
  const plain = notPlain(gatherDxf(s.doc, { version: "2018" }), "gather");
  check(plain === "", `the gather of a blank drawing is plain data${plain ? ` (not at ${plain})` : ""}`);
}

// a version the writer does not make is refused the same way, by the gather as by the writer
{
  let a = "", b = "";
  const s = openVwx(blankDrawing("mm"), "gather-version.vwx");
  try { gatherDxf(s.doc, { version: "1999" as never }); } catch (e) { a = String(e); }
  try { exportDxfPartsDirect(s.doc, { version: "1999" as never }); } catch (e) { b = String(e); }
  check(a !== "" && a === b, `an unknown version is refused alike: ${a}`);
}

// every readable Vectorworks sample, each in its combinations; a file that won't open is counted, not checked
let unreadable = 0;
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

// the plainness of a real drawing's gather, with its symbols and sheets
if (files > 0) {
  const first = samples.find((f) => statSync(f).size <= BIG);
  if (first) {
    try {
      const doc = openVwx(readFileSync(first), first.split("/").pop()!).doc;
      const plain = notPlain(gatherDxf(doc, { version: "2018" }), "gather");
      check(plain === "", `the gather of a sample is plain data${plain ? ` (not at ${plain})` : ""}`);
    } catch {
      // an unreadable sample is counted above
    }
  }
}

check(combos > 0, `${combos} combinations compared over ${files} sample files (${unreadable} not Vectorworks files, left out), ${parts} parts, ${(bytes / 1e6).toFixed(1)} MB of text`);
console.log(`${((Date.now() - started) / 1000).toFixed(1)} s`);
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all dxfGather checks pass");
