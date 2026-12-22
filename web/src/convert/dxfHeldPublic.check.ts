// Checks the DXF the module writes against the TypeScript's, part for part, on every public drawing the converter opens: the
// Vectorworks files (vwx and vwx-rosetta), DWG and DXF, and every 4th IFC and Rhino file (DXF_PUBLIC_STRIDE sets the step).
// Each is read by readAny as the converter reads it, and written in R12 and 2018 both ways:
//   cold  the converter's own export, with no dialog warm-up: the module answers only once the drawing's index is built, so
//         a drawing it has not built is handed back before anything is copied or built, and the TypeScript writes it;
//   warm  after the editor's dialog warm-up (warmExportDxf run to its end): the module's held route answers, and the
//         hand-backs left are the ones the module can't answer (dxf_held.rs).
// A difference is a failure. Counts: drawings opened, files compared, files the held route handed back, differences.
//
//   cd web && npx tsx src/convert/dxfHeldPublic.check.ts
//
// Samples are read from ~/Desktop/openvwx-scratch/version-samples (SAMPLES=<folder> looks elsewhere). Nothing is written there.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { homedir } from "node:os";
import "./node.ts";
import { readAny } from "./index.ts";
import { withWasm } from "../app/formatWasm.ts";
import { exportDxfHeld, exportDxfParts, exportDxfPartsTs, warmExportDxf } from "@rodeo.build/dxf/write";
import type { Model } from "@rodeo.build/vwx/model";

await withWasm(import("@rodeo.build/dxf/wasm"), "dxf");

const root = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
const stride = Math.max(1, Number(process.env.DXF_PUBLIC_STRIDE ?? 4));
const VERSIONS = ["r12", "2018"] as const;

/** The files to open: every Vectorworks, DWG and DXF file, and every stride-th IFC and Rhino file. */
function walk(dir: string, out: string[]): string[] {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const all = walk(join(root, "vwx"), []).concat(walk(join(root, "vwx-rosetta"), []), walk(join(root, "dwg"), []), walk(join(root, "dxf"), []));
const sparse = [...walk(join(root, "ifc"), []), ...walk(join(root, "3dm"), [])];
const files = [
  ...all.filter((p) => [".vwx", ".dwg", ".dxf"].includes(extname(p).toLowerCase())),
  ...sparse.filter((p) => [".ifc", ".3dm"].includes(extname(p).toLowerCase())).filter((_, i) => i % stride === 0),
];

let opened = 0;
let unreadable = 0;
const unreadableBy = new Map<string, number>();
let compared = 0;
let handed = 0;
let differences = 0;
const handedBy = new Map<string, number>();

/** The first place two part lists differ, shown with a little of each (or the count when they differ in number). */
function firstDiff(got: readonly string[], want: readonly string[]): string {
  if (got.length !== want.length) return `${got.length} parts against ${want.length}`;
  for (let i = 0; i < want.length; i++) {
    const a = got[i]!;
    const b = want[i]!;
    if (a === b) continue;
    let k = 0;
    while (k < a.length && k < b.length && a[k] === b[k]) k++;
    return `part ${i} at ${k}: ${JSON.stringify(a.slice(Math.max(0, k - 40), k + 40))} against ${JSON.stringify(b.slice(Math.max(0, k - 40), k + 40))}`;
  }
  return "";
}

/** Compares the converter's route (exportDxfParts) with the TypeScript's for one drawing and version. */
function compare(what: string, doc: Model, version: (typeof VERSIONS)[number], from: string, phase: string): void {
  const opts = { version, layersFrom: from === "dwg" || from === "dxf" ? "classes" : "layers" } as const;
  const want = exportDxfPartsTs(doc, { ...opts } as never);
  const got = exportDxfParts(doc, { ...opts } as never);
  compared++;
  const d = firstDiff(got, want);
  if (d !== "") {
    differences++;
    if (differences <= 30) console.log(`FAIL ${what} ${version} ${phase}: ${d}`);
  }
}

for (const path of files) {
  const name = basename(path);
  let drawing: Awaited<ReturnType<typeof readAny>>;
  try {
    drawing = await readAny(new Uint8Array(readFileSync(path)), name);
  } catch {
    unreadable++;
    const ext = extname(path).toLowerCase();
    unreadableBy.set(ext, (unreadableBy.get(ext) ?? 0) + 1);
    continue;
  }
  opened++;
  const doc = drawing.session.doc as unknown as Model;
  const what = path.slice(root.length + 1);
  const from = drawing.from;
  // cold: the converter's own call, before any dialog warm-up
  for (const version of VERSIONS) compare(what, doc, version, from, "cold");
  // warm: the editor's dialog warm-up run to its end, then the held route answers where it can
  let step = warmExportDxf(doc as never);
  for (let guard = 0; step && guard < 50; guard++) step = step();
  for (const version of VERSIONS) {
    const opts = { version, layerIds: undefined, layersFrom: from === "dwg" || from === "dxf" ? "classes" : "layers", symbols: "blocks" };
    const held = exportDxfHeld(doc as never, opts as never, false);
    if (held === null) {
      handed++;
      const key = `${from} ${version}`;
      handedBy.set(key, (handedBy.get(key) ?? 0) + 1);
    }
    compare(what, doc, version, from, "warm");
  }
}

console.log(`${differences === 0 ? "ok  " : "FAIL"} ${opened} public drawings opened (${unreadable} the converter can't read), ${compared} files compared, ${differences} differences`);
if (unreadable) console.log(`not read by readAny: ${[...unreadableBy].map(([e, n]) => `${n} ${e}`).join(", ")}`);
console.log(`warm route handed back ${handed} of ${VERSIONS.length * (opened)} warm exports${handedBy.size ? ": " + [...handedBy].map(([k, n]) => `${n} ${k}`).join(", ") : ""}`);
if (differences > 0) process.exitCode = 1;
