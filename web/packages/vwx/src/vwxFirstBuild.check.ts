// Checks the first builds Model takes through the held copy (Model.heldFirst: lineTypes, resources, a sheet's viewports and
// a sheet's viewportStyles) against the TypeScript build, to the bit, and that the module is the one that answers when the
// gate says so. Each drawing is opened twice: one copy with no module (every read built here), and one whose copy is open
// with its tree built (HeldMirror.build) and whose reads are counted by what the module answered (not handed back). Then
// seeded edits go through both sessions the same way (the copy follows them and drops its tree), and the reads are
// compared again, with the tree built and not built. Made-up drawings with sheets and design-layer viewports too.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxFirstBuild.check.ts </dev/null
// (VWX_SAMPLES as vwxViewportsWasm.check.ts; VWX_EDITS, the edits after each drawing's first reads, default 6.)

import { savedBefore2013 } from "./container.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import type { HeldMirror } from "./heldModel.ts";
import type { Model } from "./model.ts";
import { madeUp, randomEdit, rng } from "./vwxViewports.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const EDITS = Number(process.env.VWX_EDITS ?? 6);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (/\.(vwx|sta)$/i.test(name) && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}

let failures = 0;
const shown: string[] = [];
const fail = (what: string, detail: string): void => {
  failures++;
  if (shown.length < 30) shown.push(`${what}: ${detail}`);
};
/** How many of the module's answers were taken, per op, for the drawing read now (a hand-back is not counted), and in all. */
const taken: Record<number, number> = {};
const total: Record<number, number> = {};
/**
 * The answers the module gave while the copy's tree was not yet built when the call was made, per op, for the drawing read
 * now. Any answered read builds the tree (HeldMirror.read), and since 2026-12-21 the object index's whole build reads the
 * layers' walks from the open copy (op 1471, model.ts moduleLayers), which builds it on a drawing's first reads. So a first
 * build may be answered after that walk, never before it: only the walk itself may answer an unbuilt tree.
 */
const takenUnbuilt: Record<number, number> = {};
/** model_index.rs's layer walk (op 1471): the one read that may answer, and so build, a tree not yet built */
const LAYER_WALK = 1471;

/** Counts the answers of the held copy's reads that the module gave (not NO_WASM). */
function counting(held: HeldMirror): void {
  const read = held.read.bind(held);
  held.read = (op: number, input: unknown[], options?: { oneBuffer?: boolean }): unknown => {
    const wasBuilt = held.built;
    const out = read(op, input, options);
    if (out !== NO_WASM && !wasBuilt) takenUnbuilt[op] = (takenUnbuilt[op] ?? 0) + 1;
    if (out !== NO_WASM) {
      taken[op] = (taken[op] ?? 0) + 1;
      total[op] = (total[op] ?? 0) + 1;
    }
    return out;
  };
}

/** The four first builds, read in the order the editor's Model takes them: every layer's viewports, every sheet's styles, line types, resources. */
function reads(m: Model): unknown {
  const layers = m.layers();
  return {
    holdsParts: m.holdsParts(),
    lineTypes: m.lineTypes(),
    resources: m.resources(),
    viewports: layers.map((l) => [l.id, m.viewports(l.id)]),
    viewportStyles: layers.filter((l) => l.kind === "sheet").map((l) => [l.id, m.viewportStyles(l.id)]),
  };
}

let coverage = 0;
/** Readings (of the samples, made-up drawings and their edits) whose drawing holds a part still in its file. */
let holdsTrue = 0;

/**
 * One reading of a drawing: the TypeScript's reads on one session, the module's on a second session of the same bytes
 * whose copy is open (built, or not). Each reading opens its own session, so the Models' caches are empty, and the first
 * builds are the ones compared. An edit is made on the TypeScript session only (the random ids a new object takes differ
 * between sessions), and the drawing it leaves is read again on a fresh session the same way.
 */
function reading(label: string, bytes: Uint8Array, name: string, built: boolean): void {
  const ts = openVwx(bytes, name).doc as Model;
  const mod = openVwx(bytes, name).doc as Model;
  const held = mod.heldMirror();
  if (!held) return fail(label, "no held copy");
  if (built) held.build();
  for (const k of Object.keys(taken)) delete taken[Number(k)];
  for (const k of Object.keys(takenUnbuilt)) delete takenUnbuilt[Number(k)];
  counting(held);
  const got = reads(mod);
  const want = reads(ts);
  if ((want as { holdsParts: boolean }).holdsParts) holdsTrue++;
  const d = differ(got, want);
  if (d) fail(`${label} ${built ? "tree built" : "tree not built"}`, d);
  const early = Object.keys(takenUnbuilt).filter((op) => Number(op) !== LAYER_WALK);
  if (!built && early.length) fail(`${label} tree not built`, `module answered before its tree was built: ${JSON.stringify(takenUnbuilt)}`);
  if (built && taken[1100] !== undefined) coverage++;
}

/** One drawing: its reads with the tree built and not built, then after each of a few seeded edits (read with the tree built, and dropped). */
function drawing(label: string, bytes: () => Uint8Array, name: string): void {
  const first = bytes();
  reading(label, first, name, true);
  reading(label, first, name, false);
  const s = openVwx(first, name);
  for (let i = 0; i < EDITS; i++) {
    const seed = 900 + i;
    // an edit the drawing can't take (a public sample with no None class for a plug-in object) is refused, and the drawing read as it is
    let what: string;
    try {
      what = randomEdit(s, rng(seed));
    } catch (e) {
      what = `refused: ${(e as Error).message}`;
    }
    const after = s.doc.toBytes();
    reading(`${label} edit ${i} (${what})`, after, name, true);
    reading(`${label} edit ${i} (${what})`, after, name, false);
  }
}

const files = walk(sampleDir);
const t0 = performance.now();
for (const p of files) {
  drawing(p.slice(sampleDir.length + 1), () => new Uint8Array(readFileSync(p)), p.split("/").pop()!);
}
console.log(`public samples: ${files.length} drawings, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
for (let seed = 1; seed <= 3; seed++) {
  drawing(`made-up ${seed}`, () => madeUp(seed, 200, 2, 4).doc.toBytes(), `made-up-${seed}.vwx`);
}
console.log(`answered by the module (calls taken): ${Object.entries(total).map(([op, n]) => `${op}: ${n}`).join(", ")}; readings with sheets: ${coverage}; readings holding parts in their file: ${holdsTrue}`);
if (!total[1110] || !total[1104] || !total[1100] || !total[1101] || !total[1108]) fail("coverage", `an op was never answered by the module: ${JSON.stringify(total)}`);
if (failures) {
  console.log(shown.join("\n"));
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log(`all first builds match the TypeScript, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
