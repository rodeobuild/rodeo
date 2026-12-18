// Checks model_reads.rs's ops 1180 and 1181 (heightsOf and symbolPlan whole in the module, modelReads.ts) against the
// TypeScript, bit for bit, and that showsNothing (the shortcut both sides take for a record the walk finds nothing in) holds
// only where objectTriangles is empty: every object of every layer and every symbol definition's objects (heightsOf), and every symbol
// definition (symbolPlan), on every public sample. Then a stand-in decoder answers the Parasolid bodies the reads queued (a
// cube of the body's box, or nothing for every third by its section's length) and everything is compared again: the
// module's calls take the answers the TypeScript has (modelReads.ts's second call) and queue the rest as the walk here does.
// Run: node --import tsx packages/vwx/src/vwxModelReadsWasm.check.ts (VWX_SAMPLES: a folder of .vwx files instead).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { HEIGHTS_OP, SYMBOL_PLAN_OP, heightsOfAnswer, planOfAnswer, showsNothing } from "./modelReads.ts";
import { objectTriangles } from "./model3d.ts";
import { cancelXt, drainXt, waitingFor, type Box, type XtMesher } from "./parasolid.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

function walk(dir: string): string[] {
  const out: string[] = [];
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const name of names) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

const root = join(homedir(), "Desktop/openvwx-scratch/version-samples");
const dirs = process.env.VWX_SAMPLES ? [process.env.VWX_SAMPLES] : [join(root, "vwx"), join(root, "vwx-rosetta")];
const files = dirs.flatMap(walk);

let failures = 0;
const fail = (what: string, why: string): void => {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}: ${why}`);
};

const cube = (b: Box): Float64Array => {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const c = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const out: number[] = [];
  for (const [a, b2, c2, d] of quads) for (const k of [a, b2, c2, a, c2, d]) out.push(...c[k]!);
  return Float64Array.from(out);
};

type Held = { heldOfRec(op: number, rec: unknown): unknown };
let opened = 0;
let heights = 0;
let withFaces = 0;
let plans = 0;
let planFaces = 0;
let hulls = 0;
let decodedFiles = 0;
let notHeld = 0;
let empties = 0;

/** Compares every read on the two copies of one drawing; `when` names the pass. */
function compareAll(path: string, ts: Model, md: Model, when: string): void {
  const m = md as unknown as Held;
  const ids: string[] = [];
  for (const l of ts.layers()) for (const o of ts.objects(l.id)) ids.push(o.id);
  for (const d of ts.symbolDefs()) for (const o of ts.symbolObjects(d.index)) ids.push(o.id);
  for (const id of ids) {
    const rec = md.rec(id);
    if (!rec) continue;
    // showsNothing (both sides' shortcut) must hold only where the walk itself finds no faces
    const tsRec = ts.rec(id);
    if (tsRec && showsNothing(tsRec)) {
      empties++;
      let runs: number;
      try {
        runs = objectTriangles(ts, tsRec).reduce((n, r) => n + r.triangles.length, 0);
      } catch {
        runs = -1;
      }
      if (runs !== 0) fail(`showsNothing ${when} ${path} ${id}`, `the walk finds ${runs < 0 ? "an error" : `${runs / 9} triangles`}`);
    }
    let want: unknown;
    let got: unknown;
    try {
      want = { value: ts.heightsOf(id) };
    } catch (e) {
      want = { error: (e as Error).message };
    }
    try {
      const a = m.heldOfRec(HEIGHTS_OP, rec);
      if (a === undefined) {
        notHeld++;
        continue;
      }
      got = { value: heightsOfAnswer(a) };
    } catch (e) {
      got = { error: (e as Error).message };
    }
    const d = differ(got, want);
    if (d) fail(`heightsOf ${when} ${path} ${id}`, d);
    heights++;
    if ((want as { value?: unknown }).value) withFaces++;
  }
  for (const d of ts.symbolDefs()) {
    const rec = md.symbols.get(d.index);
    if (!rec) continue;
    let want: unknown;
    let got: unknown;
    try {
      want = { value: ts.symbolPlan(d.index) };
    } catch (e) {
      want = { error: (e as Error).message };
    }
    try {
      const a = m.heldOfRec(SYMBOL_PLAN_OP, rec);
      if (a === undefined) {
        notHeld++;
        continue;
      }
      got = { value: planOfAnswer(a) };
      if (a && (a as { hull?: unknown }).hull) hulls++;
    } catch (e) {
      got = { error: (e as Error).message };
    }
    const diff = differ(got, want);
    if (diff) fail(`symbolPlan ${when} ${path} ${d.index}`, diff);
    plans++;
    if (((want as { value?: unknown[] }).value ?? []).length) planFaces++;
  }
}

for (const path of files) {
  const bytes = readFileSync(path);
  let ts: Model;
  let md: Model;
  try {
    ts = openVwx(new Uint8Array(bytes), path).doc as Model;
    md = openVwx(new Uint8Array(bytes), path).doc as Model;
  } catch {
    continue;
  }
  const held = md.heldMirror();
  if (!held || !held.build()) continue;
  opened++;
  cancelXt();
  compareAll(path, ts, md, "before decoding");
  // the stand-in decoder: what it gives depends on the body alone, so both copies' bodies get the same answer
  let jobs = 0;
  const mesher: XtMesher = {
    mesh: (xt) => {
      jobs++;
      return xt.length % 3 === 2 ? new Float64Array(0) : cube(boxOf.get(xt)!);
    },
    report: () => "{}",
  };
  const boxOf = new Map<Uint8Array, Box>();
  for (const j of [...waitingFor(ts), ...waitingFor(md)]) boxOf.set(j.xt, j.box);
  if (boxOf.size) {
    drainXt(mesher);
    if (jobs) {
      decodedFiles++;
      compareAll(path, ts, md, "after decoding");
    }
  }
  cancelXt();
  held.close();
}

console.log(
  `${opened} drawings held of ${files.length}; heightsOf ${heights} objects compared (${withFaces} with faces), ${empties} of them shown empty without a walk (each walked here to prove it); symbolPlan ${plans} definitions (${planFaces} with faces, ${hulls} as an outline); ${decodedFiles} drawings compared again after a stand-in decoder answered their bodies; ${notHeld} reads the module did not answer`,
);
if (failures) {
  console.log(`FAIL: ${failures} differences`);
  process.exit(1);
}
console.log("ok");
