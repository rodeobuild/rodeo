// Holds model3d()'s route (model.ts model3dInModule, gated by model3d.ts model3dRouted; slice 9l7) to its measurements: on
// every public Vectorworks sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx) and on made-up mixes
// of 2D and 3D objects, the first 3D build in the module against the TypeScript's, each on a newly opened drawing, and
// fails when the gate sends a drawing to the module that the module doesn't win warm (best of VWX_RUNS, default 5) and on
// a fresh instance's first call. Then each edit's cost with the mirror open (its sync) against without, on bedlam-v2.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxModel3dRoute.check.ts </dev/null
//
// Every first call starts from a collected heap with nothing from the comparison still held, on an instance made from
// the module compiled once (as the editor's slot renews it): a first call timed while the other side's answer was held
// paid to collect it (RUST.md, rule 6).
//
// The module's side of a drawing the gate keeps here is timed as the route would run it (HeldMirror.open, op 941, the
// decode, keptFromWalk), so the table shows what the gate leaves; a routed drawing's is model3d() itself, gate included.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { csgLimit } from "./csg.ts";
import { HeldMirror } from "./heldModel.ts";
import { openVwx } from "./index.ts";
import { buildModel3d, currentTurnSteps, keptFromWalk, model3dRouted, newKeptModel, xtAnswersOf, type WalkAnswer } from "./model3d.ts";
import { checkRunCap, model3dByRuns, planRuns } from "./model3dRuns.ts";
import type { Model } from "./model.ts";
import { cancelXt } from "./parasolid.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE = await WebAssembly.compile(readFileSync(new URL("../vwx.wasm", import.meta.url)));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
const RUNS = Number(process.env.VWX_RUNS ?? 5);
/** First calls timed a side, each on a newly opened drawing and (the module) a fresh instance; the best is kept. */
const FIRSTS = Number(process.env.VWX_FIRSTS ?? 3);
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
const ms = (f: () => unknown): number => {
  const s = performance.now();
  f();
  return performance.now() - s;
};

/** T rectangles on a design layer, every Nth extruded (2 m) or swept (a quarter turn in 15 steps), in groups of G when G > 0. */
function madeMix(kind: "extrude" | "sweep", t: number, every: number, group = 0): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "made-up.vwx");
  const layer = s.createLayer("Made-up design", "design", 50);
  const ids = s.addObjects(layer, Array.from({ length: t }, (_, i) => ({ kind: "rect" as const, x0: (i % 500) * 1500, y0: Math.floor(i / 500) * 1500, x1: (i % 500) * 1500 + 1000, y1: Math.floor(i / 500) * 1500 + 1000 })));
  const picked = ids.filter((_, i) => i % every === 0);
  const made = kind === "extrude" ? s.extrudeObjects(picked, 2000) : s.sweepObjects(picked, 360, 15);
  if (group > 0) for (let i = 0; i < made.length; i += group) s.groupObjects(made.slice(i, i + group));
  return s.doc.toBytes();
}

/** The route's own steps on a drawing, as model3dInModule runs them (for the drawings the gate keeps here). */
function moduleBuild(doc: Model): unknown[] | null {
  // (the chunked list, as Model.heldMirror passes it: doc.datas would add a flat copy of every record the editor never makes)
  const held = HeldMirror.open(doc.dataList);
  if (!held) return null;
  try {
    const out = wasm.strict(941, [held.id, csgLimit(), currentTurnSteps(), xtAnswersOf(doc)], { oneBuffer: true });
    return keptFromWalk(doc, out as WalkAnswer).meshes;
  } finally {
    held.close();
  }
}

interface Row {
  drawing: string;
  records: number;
  routed: boolean;
  gate: number;
  tsFirst: number;
  ts: number;
  modFirst: number;
  mod: number;
  load: string;
}
const rows: Row[] = [];

/** The route's steps on a drawing whose mirror is open already (the mirrored rows): the walk alone. */
function moduleBuildHeld(doc: Model): unknown[] | null {
  const held = doc.heldMirror();
  if (!held) return null;
  const out = wasm.strict(941, [held.id, csgLimit(), currentTurnSteps(), xtAnswersOf(doc)], { oneBuffer: true });
  return keptFromWalk(doc, out as WalkAnswer).meshes;
}

/**
 * Times a drawing's first build both ways. `mirrored`: with the module's copy of its records opened and its tree built
 * first, untimed, as the editor's idle steps leave it (the gate then sees it open: Model.mirrorHeld), for the drawings
 * past 60,000 records.
 */
async function time(drawing: string, bytes: Uint8Array, mirrored = false): Promise<void> {
  const opened = (): Model => openVwx(bytes, drawing).doc as Model;
  const open = (): Model => {
    const d = opened();
    // the copy opened and its tree built, as the editor's idle steps leave a drawing (formatWarm.ts: copied, then built)
    if (mirrored && !d.heldMirror()?.build()) throw new Error(`${drawing}: no mirror`);
    return d;
  };
  const viaModule = (d: Model): unknown[] | null => (mirrored ? moduleBuildHeld(d) : moduleBuild(d));
  let gate = 0;
  let routed = false;
  let records = 0;
  {
    if (mirrored) await wasm.use(MODULE);
    const probe = open();
    gate = ms(() => model3dRouted(probe));
    routed = model3dRouted(probe);
    records = probe.recs.length;
    probe.dropMirror();
  }
  if (mirrored) drawing += " (mirror open)";
  const load = loadavg()[0].toFixed(1);
  // the answers compared first, and let go before anything is timed
  {
    await wasm.use(MODULE);
    const a = opened();
    const want = buildModel3d(a, newKeptModel());
    cancelXt(a);
    const b = open();
    const got = routed ? b.model3d() : viaModule(b);
    cancelXt(b);
    b.dropMirror();
    if (got === null) {
      console.log(`     ${drawing}: no mirror (past its cap)`);
      return;
    }
    const d = differ(got, want);
    if (d) fail(`${drawing}: the module's meshes differ from the TypeScript's at ${d}`);
  }
  // each side's first build in a newly opened drawing from a collected heap; the module's on a fresh instance, as the
  // first drawing of a session finds it
  // best of FIRSTS first calls a side, each its own fresh start: one first call is a single sample, and on drawings where
  // the two sides are within a few per cent it decided the gate by the noise
  let tsFirst = Infinity;
  let modFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    {
      const ts1 = opened();
      gc();
      tsFirst = Math.min(tsFirst, ms(() => buildModel3d(ts1, newKeptModel())));
      cancelXt(ts1);
    }
    await wasm.use(MODULE);
    {
      const m1 = open();
      gc();
      modFirst = Math.min(modFirst, ms(() => (routed ? m1.model3d() : viaModule(m1))));
      cancelXt(m1);
      m1.dropMirror();
    }
  }
  const tsAll: number[] = [];
  const modAll: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const a = opened();
    tsAll.push(ms(() => buildModel3d(a, newKeptModel())));
    cancelXt(a);
    const b = open();
    modAll.push(ms(() => (routed ? b.model3d() : viaModule(b))));
    cancelXt(b);
    b.dropMirror();
  }
  rows.push({ drawing, records, routed, gate, tsFirst, ts: Math.min(...tsAll), modFirst, mod: Math.min(...modAll), load });
}

for (const path of walk(ROOT)) {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
    openVwx(bytes, path);
  } catch {
    continue;
  }
  await time(path.slice(ROOT.length + 1), bytes);
  if (rows.at(-1)!.records > 60_000) await time(path.slice(ROOT.length + 1), bytes, true);
}
const made: [string, () => Uint8Array][] = [
  ["made-up 20,000 rectangles, every 50th extruded", () => madeMix("extrude", 20_000, 50)],
  ["made-up 20,000 rectangles, every 2,000th extruded", () => madeMix("extrude", 20_000, 2000)],
  ["made-up 20,000 rectangles, every 200th swept", () => madeMix("sweep", 20_000, 200)],
  ["made-up 4,000 sweeps among 20,000 rectangles, in groups of 20", () => madeMix("sweep", 20_000, 5, 20)],
  ["made-up 100,000 rectangles, every 500th extruded", () => madeMix("extrude", 100_000, 500)],
  ["made-up 20,000 extrusions", () => madeMix("extrude", 20_000, 1)],
  ["made-up 20,000 extrusions in groups of 100", () => madeMix("extrude", 20_000, 1, 100)],
];
for (const [name, make] of made) {
  const bytes = make();
  await time(name, bytes);
  if (rows.at(-1)!.records > 60_000) await time(name, bytes, true);
}

const f = (x: number): string => x.toFixed(1);
console.log(`runs ${RUNS} (best of), ms; module: model3d() for a routed drawing, the route's steps for one kept here`);
console.log("| drawing | records | gate | TS first / warm | module first / warm | ratio warm | route | load |");
console.log("|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(`| ${r.drawing} | ${r.records} | ${r.gate.toFixed(2)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.modFirst)} / ${f(r.mod)} | ${(r.ts / r.mod).toFixed(2)} | ${r.routed ? "module" : "TypeScript"} | ${r.load} |`);
}
// the gate must never route a drawing the module loses on, warm or on a fresh instance's first call. One tolerance
// (RUST.md, rule 6): a drawing the module wins warm by 20% or more may take up to 5% longer on its first call, as a
// session's instance grows once and every later build in it runs warm; it is printed, and widens no gate
for (const r of rows) {
  if (!r.routed) continue;
  if (r.mod > r.ts) fail(`${r.drawing}: routed, but the module takes ${f(r.mod)} ms against the TypeScript's ${f(r.ts)}`);
  if (r.modFirst <= r.tsFirst) continue;
  if (r.ts >= 1.2 * r.mod && r.modFirst <= 1.05 * r.tsFirst) console.log(`     ${r.drawing}: routed on the tolerance (first call ${f(r.modFirst)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  else fail(`${r.drawing}: routed, but the module's first call takes ${f(r.modFirst)} ms against the TypeScript's ${f(r.tsFirst)}`);
}

// each edit's cost with the mirror open (the sync of its splices) against without, on bedlam-v2: a rectangle added, then moved
{
  const path = walk(ROOT).find((p) => p.endsWith("bedlam-v2.vwx"));
  if (path) {
    const bytes = readFileSync(path);
    const edits = (held: boolean): number[] => {
      const s = openVwx(bytes, "bedlam-v2.vwx");
      const doc = s.doc as Model;
      if (held && !doc.heldMirror()) throw new Error("bedlam-v2: no mirror");
      const layer = doc.layers().find((l) => l.kind === "design")!;
      const out: number[] = [];
      for (let i = 0; i < 12; i++) {
        out.push(ms(() => s.addObjects(layer.id, [{ kind: "rect", x0: i * 100, y0: 0, x1: i * 100 + 50, y1: 50 }])));
      }
      doc.dropMirror();
      return out.slice(2).sort((a, b) => a - b);
    };
    const median = (xs: number[]): number => xs[xs.length >> 1];
    const without = edits(false);
    const withMirror = edits(true);
    console.log(`bedlam-v2: an edit (a rectangle added) takes ${f(median(without))} ms without the mirror, ${f(median(withMirror))} ms with it (its sync: about ${f(median(withMirror) - median(without))} ms; medians of 10)`);
  }
}

// run by run (model3dRuns.ts): each drawing cut into runs of about a sixth of its records (no less than 4 KB), each run walked
// in the module, the runs joined: the same meshes as buildModel3d to the bit. A drawing whose object is bigger than a run
// (and not a plain group) has no runs and goes to the TypeScript, which is counted; the made-up mixes too.
{
  await wasm.use(MODULE);
  let drawings = 0;
  let split = 0;
  let fell = 0;
  let runs = 0;
  const cases: [string, Uint8Array][] = [];
  for (const path of walk(ROOT)) {
    try {
      cases.push([path.slice(ROOT.length + 1), readFileSync(path)]);
    } catch {
      // unreadable: not a case
    }
  }
  for (const [name, make] of made) cases.push([name, make()]);
  for (const [name, bytes] of cases) {
    let doc: Model;
    try {
      doc = openVwx(bytes, name).doc as Model;
    } catch {
      continue;
    }
    drawings++;
    const cap = checkRunCap(doc);
    const plan = planRuns(doc, cap, 0);
    if (!plan) {
      fell++;
      continue;
    }
    split++;
    runs += plan.runs.length;
    const wantKept = newKeptModel();
    const want = buildModel3d(openVwx(bytes, name).doc as Model, wantKept);
    const built = model3dByRuns(doc, cap, 0);
    const got = built?.meshes;
    if (!built) {
      fail(`${name}: the runs were refused`);
      continue;
    }
    const d = differ(got, want);
    if (d) fail(`${name}: the meshes run by run differ from the TypeScript's at ${d}`);
    // what the runs keep for the build after an edit is what the TypeScript's build keeps
    const flat = (k: typeof wantKept): unknown =>
      [...k.objects].map(([r, o]) => ({ i: r.index, meshes: o.meshes, placed: o.placed && [...o.placed].map(([def, n]) => [def.index, n]).sort((x, y) => x[0]! - y[0]!) })).sort((x, y) => x.i - y.i);
    const k = differ(flat(built.kept), flat(wantKept));
    if (k) fail(`${name}: the objects the runs keep differ from the TypeScript's at ${k}`);
    cancelXt(doc);
  }
  console.log(`run by run: ${drawings} drawings, ${split} cut into ${runs} runs at a sixth of their records (the rest have no run: ${fell}), each joined to the TypeScript's meshes`);
}

console.log(failures ? `${failures} failures` : `all vwxModel3dRoute checks pass (${rows.length} drawings timed, ${rows.filter((r) => r.routed).length} routed)`);
if (failures) process.exit(1);
