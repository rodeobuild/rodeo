// Checks model_reads.rs's op 1182 (model3dTree, the SketchUp export's tree, whole in the module) against the TypeScript's
// buildModelTree, bit for bit, on every public sample: the symbols (names, contents) and the objects (their pieces with
// colours, textures, triangles, uvs, a mesh's faces, a 3D polygon's line and a locus's point; their symbol instances and
// their groups). Then a stand-in decoder answers the Parasolid bodies the walks queued (a cube of the body's box, or nothing
// for every third by its section's length) and both are compared again: the module's call takes the answers the
// TypeScript has (model.ts heldAnswered's second call) and queues the rest as the walk here does.
// Run: node --import tsx packages/vwx/src/vwxModelTreeWasm.check.ts (VWX_SAMPLES: a folder of .vwx files instead).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { buildModelTree, currentTurnSteps } from "./model3d.ts";
import { checkRunCap, modelTreeByRuns, planRuns, runsRefusal } from "./model3dRuns.ts";
import type { ModelTree, ModelTreeNode } from "./types.ts";
import { TREE_OP } from "./modelReads.ts";
import { csgLimit } from "./csg.ts";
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

let opened = 0;
let decodedFiles = 0;
let notHeld = 0;
let runsSplit = 0;
let runsFell = 0;
let runsSymbols = 0;
const counts = { symbols: 0, objects: 0, pieces: 0, instances: 0, groups: 0, faces: 0, lines: 0, points: 0, uvs: 0 };

function count(n: ModelTreeNode): void {
  for (const p of n.pieces) {
    counts.pieces++;
    if (p.faces) counts.faces++;
    if (p.line) counts.lines++;
    if (p.point) counts.points++;
    if (p.uvs) counts.uvs++;
  }
  counts.instances += n.instances.length;
  for (const g of n.groups) {
    counts.groups++;
    count(g);
  }
}

function compare(path: string, ts: Model, md: Model, when: string): void {
  let want: unknown;
  let got: unknown;
  try {
    want = { value: buildModelTree(ts) };
  } catch (e) {
    want = { error: (e as Error).message };
  }
  const held = md.heldMirror()!;
  try {
    const t = (md as unknown as { heldAnswered(op: number, lead: number[]): unknown }).heldAnswered(TREE_OP, [held.id, csgLimit(), currentTurnSteps()]);
    if (t === undefined) {
      notHeld++;
      return;
    }
    got = { value: t };
  } catch (e) {
    got = { error: (e as Error).message };
  }
  const d = differ(got, want);
  if (d) fail(`model3dTree ${when} ${path}`, d);
  const tree = (want as { value?: ModelTree }).value;
  if (tree && when === "before decoding") {
    counts.symbols += tree.symbols.length;
    counts.objects += tree.objects.length;
    for (const s of tree.symbols) count(s.content);
    for (const o of tree.objects) count(o);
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
  compare(path, ts, md, "before decoding");
  // run by run (model3dRuns.ts): the tree joined from runs of a sixth of the records (no less than 4 KB) is buildModelTree's
  {
    const cap = checkRunCap(md);
    if (planRuns(md, cap, 0)) {
      runsSplit++;
      const got = modelTreeByRuns(md, cap, 0);
      if (!got) {
        // a run with symbols is the TypeScript's to build (its keys are not in the answer): counted, not a failure
        if (runsRefusal === "a run has symbols") runsSymbols++;
        else fail(path, `the tree run by run was refused: ${runsRefusal}`);
      } else {
        const d = differ(got, buildModelTree(ts));
        if (d) fail(path, `the tree run by run differs from the TypeScript's at ${d}`);
      }
      cancelXt();
    } else runsFell++;
  }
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
      compare(path, ts, md, "after decoding");
    }
  }
  cancelXt();
  held.close();
}

console.log(`run by run: ${runsSplit - runsSymbols} drawings' trees joined from runs and compared with the TypeScript's (${runsSymbols} with symbols, left to the TypeScript; ${runsFell} have no run)`);
console.log(
  `${opened} drawings held of ${files.length}; ${counts.objects} objects, ${counts.symbols} symbols, ${counts.pieces} pieces (${counts.faces} with a mesh's faces, ${counts.uvs} with uvs, ${counts.lines} lines, ${counts.points} points), ${counts.instances} instances, ${counts.groups} groups; ${decodedFiles} drawings compared again after a stand-in decoder answered their bodies; ${notHeld} trees the module did not answer`,
);
if (failures) {
  console.log(`FAIL: ${failures} differences`);
  process.exit(1);
}
console.log("ok");
