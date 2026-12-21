// Times the Marionette reads marionette.ts routes to vwx.wasm once the module is warm (warm.ts, the editor's warm-up after
// a drawing is shown: web/src/app/formatWarm.ts's warmDrawingReads) against marionette.ts, and checks the gates
// (moduleReadsNodes, moduleReadsWires) send the module only reads it wins. Each read is timed as the editor makes it:
// marionetteNodeAt alone (Object Info), marionetteNodes, and marionetteWires and marionetteNetworks after
// marionetteNodes (the Marionette Nodes dialog).
// - first calls, each in a fresh process, the median of FIRSTS processes a side, from a collected heap:
//   - TypeScript: no module;
//   - warmed: the editor's warm-up (the made-up drawing's calls run for WARM_HOT_MS on a worker's instance of the
//     module, markWarm(module, true), warmHere), then the drawing copied into the module a piece at a time
//     (Model.heldMirrorInSteps) and its tree built (HeldMirror.build), as warmDrawingReads does;
//   - warmed, edited: the same, then an edit (a node moved, Session.moveObjects: the last one an edit can reach, the one
//     read where it is), which sends the module the records it changed; the module patches its tree through the edit
//     (held_doc.rs's patch_doc, since 2026-12-18: HeldMirror.built stays true), as the editor has it;
//   - warmed, edited, rebuilt: the same edit, then HeldMirror.build (the call formatWarm.ts's warmDrawingReads makes
//     in an idle moment once edits stop; nothing to build now that the edit kept the tree);
//   - unwarmed: the module never warmed, the copy open (as an export leaves it), its tree not built.
// - warm, in this process: the best of three batches, each repeating the call for 20 ms (the module's reads called
//   whatever the gates say, the TypeScript's uncached).
// Every read a gate sends to the module must win its first call (or be level to LEVEL_MS) and warm; the routed answers
// must be marionette.ts's, before an edit, after it (the gates as the tree is then: kept through the edit) and after
// the idle rebuild's build. Also prints what the warm-up costs: the made-up drawing, and the copy of each public sample
// sent a piece at a time (its slowest piece) and its tree built.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxWarmRoute.check.ts </dev/null
// (VWX_SAMPLES as vwxMarionetteWasm.check.ts; ROUTE_FIRSTS first calls a side, default 3; ROUTE_ONLY, a comma-separated
// list, keeps the inputs whose label holds one of them, and leaves out part (3) unless it holds "costs".)

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { marionetteInModule, marionetteNetworks, marionetteNodeAt, marionetteNodes, marionetteWires, moduleReadsNodes, moduleReadsWires, networksHere, nodeAtHere, nodesHere, wiresHere, marionetteFlat, type MarionetteNode } from "./marionette.ts";
import { Model } from "./model.ts";
import { Session } from "./edit.ts";
import { drawingOf, grown, modelOf, withMadeUpNodes } from "./vwxMarionette.fixtures.ts";
import { warmDrawing, warmHere } from "./warm.ts";
import { wasm } from "./wasm.ts";
import { savedBefore2013 } from "./container.ts";

const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
/** A first call within this of the TypeScript's counts as level (RUST.md rule 6). */
const LEVEL_MS = 0.05;
/** The editor's piece (formatWarm.ts's HELD_STEP_BYTES). */
const STEP_BYTES = 2 * 1024 * 1024;
const READS = ["nodeAt", "nodes", "wires", "networks"] as const;
type Read = (typeof READS)[number];
const OPS: Record<Read, number> = { nodes: 1160, nodeAt: 1161, wires: 1162, networks: 1163 };

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
const warmTime = (f: () => unknown): number => {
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

/** An input: a public sample as it is, grown (`copies` more copies of its networks), or with made-up nodes and rectangles added. */
interface Input {
  label: string;
  file: string;
  copies: number;
  nodes: number;
  fill: number;
}

function modelOfInput(i: { file: string; copies: number; nodes: number; fill: number }): Model {
  const bytes = new Uint8Array(readFileSync(i.file));
  const d = drawingOf(bytes);
  const m = i.copies ? modelOf(d, grown(d, i.copies, i.copies)) : new Model(bytes, "made-up.vwx");
  return i.nodes || i.fill ? withMadeUpNodes(m, i.nodes, i.fill) : m;
}

// ---- the child: one first call, in a fresh process ---------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "vwx-warm-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const FORMAT = fileURLToPath(new URL("../../format/src/index.ts", import.meta.url));
const at = (f: string): string => JSON.stringify(join(HERE, f));
const WORKER = `
import { parentPort } from "node:worker_threads";
import { warmModule } from ${JSON.stringify(FORMAT)};
parentPort.on("message", async ({ module, calls }) => parentPort.postMessage(await warmModule(module, calls)));
`;
const CHILD = `
import { readFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { wasm } from ${at("wasm.ts")};
import { Model } from ${at("model.ts")};
import { marionetteNetworks, marionetteNodeAt, marionetteNodes, marionetteWires } from ${at("marionette.ts")};
import { drawingOf, grown, modelOf, withMadeUpNodes } from ${at("vwxMarionette.fixtures.ts")};
import { recordFormat } from ${at("params.ts")};
import { makeWarmDrawing, warmEdits, warmHere } from ${at("warm.ts")};
import { Session } from ${at("edit.ts")};
const [side, file, copies, nodes, fill, read, id, moved, modulePath, workerPath, stepBytes] = process.argv.slice(2);
const bytes = new Uint8Array(readFileSync(file));
const d = drawingOf(bytes);
let model = Number(copies) ? modelOf(d, grown(d, Number(copies), Number(copies))) : new Model(bytes, "made-up.vwx");
if (Number(nodes) || Number(fill)) model = withMadeUpNodes(model, Number(nodes), Number(fill));
// the editor's state once the drawing is shown: its first redraw (every layer's objects), the parameter formats read
for (const l of model.layers()) model.objects(l.id);
try {
  for (const r of model.recs) if (r.type === 48) model.formatDef(recordFormat(r.data));
} catch {}
const extra = {};
if (side !== "ts") {
  const module = await WebAssembly.compile(readFileSync(modulePath));
  await wasm.use(module);
  if (side.startsWith("warmed")) {
    let t = performance.now();
    // made a step at a time, as the editor makes it in idle moments: the whole, and its slowest step
    const making = makeWarmDrawing();
    let made;
    let slowStep = 0;
    for (;;) {
      const s = performance.now();
      const r = making.next();
      slowStep = Math.max(slowStep, performance.now() - s);
      if (r.done) {
        made = r.value;
        break;
      }
    }
    extra.made = performance.now() - t;
    extra.madeStep = slowStep;
    const calls = wasm.warmCalls();
    const w = new Worker(workerPath);
    const ran = await new Promise((resolve) => {
      w.once("message", resolve);
      w.postMessage({ module, calls });
    });
    await w.terminate();
    if (!ran) throw new Error("the warm-up did not run");
    wasm.markWarm(module, true);
    t = performance.now();
    warmHere(made);
    warmEdits(made);
    extra.here = performance.now() - t;
    const opening = model.heldMirrorInSteps(Number(stepBytes));
    let open;
    let steps = 0;
    let slowest = 0;
    t = performance.now();
    do {
      const s = performance.now();
      open = opening.step();
      slowest = Math.max(slowest, performance.now() - s);
      steps++;
    } while (open === undefined);
    extra.copy = performance.now() - t;
    extra.steps = steps;
    extra.slowest = slowest;
    if (!open) throw new Error("the copy did not open");
    t = performance.now();
    if (!model.heldMirrorIfOpen().build()) throw new Error("the tree was not built");
    extra.build = performance.now() - t;
    if (side === "warmedEdited" || side === "warmedRebuilt") {
      // an edit: the copy kept in step (op 705), the module's tree patched through it (held_doc.rs's patch_doc)
      t = performance.now();
      new Session(model).moveObjects([moved], 10, 5);
      extra.edit = performance.now() - t;
      if (!model.heldMirrorIfOpen().built) throw new Error("the edit let the tree go");
      if (side === "warmedRebuilt") {
        // the idle rebuild once edits stop (formatWarm.ts), the old tree freed first
        t = performance.now();
        if (!model.heldMirrorIfOpen().build()) throw new Error("the tree was not built again");
        extra.rebuild = performance.now() - t;
      }
    }
  } else model.heldMirror();
}
// the nodes the dialog reads before the wires and networks (not timed)
const list = read === "wires" || read === "networks" ? marionetteNodes(model) : null;
let moduleCalls = 0;
const real = wasm.call;
wasm.call = (op, input, o) => {
  if (op >= 1160 && op <= 1163) moduleCalls++;
  return real.call(wasm, op, input, o);
};
globalThis.gc();
const s = performance.now();
if (read === "nodeAt") marionetteNodeAt(model, id);
else if (read === "nodes") marionetteNodes(model);
else if (read === "wires") marionetteWires(model, list);
else marionetteNetworks(model, list);
const ms = performance.now() - s;
console.log(JSON.stringify({ ms, routed: moduleCalls > 0, ...extra }));
`;
const childTs = join(SCRATCH, "child.ts");
const workerJs = join(SCRATCH, "worker.ts");
writeFileSync(childTs, CHILD);
writeFileSync(workerJs, WORKER);
const bundled: { child: string[]; worker: string } = await (async () => {
  try {
    const ESBUILD = "esbuild";
    const esbuild = (await import(ESBUILD)) as { buildSync(o: object): unknown };
    const tsconfig = fileURLToPath(new URL("../../../tsconfig.json", import.meta.url));
    const child = join(SCRATCH, "child.mjs");
    const worker = join(SCRATCH, "worker.mjs");
    esbuild.buildSync({ entryPoints: [childTs], bundle: true, platform: "node", format: "esm", outfile: child, tsconfig, logLevel: "warning" });
    esbuild.buildSync({ entryPoints: [workerJs], bundle: true, platform: "node", format: "esm", outfile: worker, tsconfig, logLevel: "warning" });
    return { child: [child], worker };
  } catch (e) {
    throw new Error(`esbuild did not bundle the children: ${(e as Error).message}`);
  }
})();

interface First {
  ms: number;
  routed: boolean;
  made?: number;
  madeStep?: number;
  here?: number;
  copy?: number;
  steps?: number;
  slowest?: number;
  build?: number;
  edit?: number;
  rebuild?: number;
}

function firsts(side: string, i: Input, read: Read, id: string, moved: string): First[] {
  const out: First[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const args = ["--expose-gc", ...bundled.child, side, i.file, String(i.copies), String(i.nodes), String(i.fill), read, id, moved, MODULE_PATH, bundled.worker, String(STEP_BYTES)];
    const text = execFileSync(process.execPath, args, { encoding: "utf8", maxBuffer: 1 << 20 });
    out.push(JSON.parse(text.trim().split("\n").pop()!) as First);
  }
  return out;
}
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

// ---- the inputs --------------------------------------------------------------------------------------------------

const walk = (dir: string): string[] => readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.(vwx|sta)$/i.test(n) && !savedBefore2013(readFileSync(join(dir, n))) ? [join(dir, n)] : []));
let files: string[] = [];
try {
  files = walk(ROOT);
} catch {
  console.log(`(no public samples in ${ROOT})`);
}
const label = (f: string): string => f.slice(ROOT.length + 1);
const inputs: Input[] = [];
const plain: string[] = [];
for (const f of files) {
  const m = new Model(new Uint8Array(readFileSync(f)), "x.vwx");
  if (nodesHere(m).length) {
    inputs.push({ label: label(f), file: f, copies: 0, nodes: 0, fill: 0 });
    if (m.recs.length < 20000 && /win_2022/.test(f)) for (const copies of [3, 10, 30, 100]) inputs.push({ label: `${label(f)} × ${copies + 1} (made-up)`, file: f, copies, nodes: 0, fill: 0 });
  } else plain.push(f);
}
// drawings of many records and few nodes: made-up nodes (and rectangles) added to samples that have none
const small = plain.find((f) => /CatProps/.test(f)) ?? plain[0];
if (small) for (const fill of [1700, 4000, 10000]) inputs.push({ label: `${label(small)} + ${fill} rectangles + 1 node (made-up)`, file: small, copies: 0, nodes: 1, fill });
for (const f of plain.filter((p) => statSync(p).size > 5e6).slice(0, 2)) for (const nodes of [1, 10]) inputs.push({ label: `${label(f)} + ${nodes} node${nodes > 1 ? "s" : ""} (made-up)`, file: f, copies: 0, nodes, fill: 0 });

// ---- (1) the routed answers are marionette.ts's, and the gates route as they say -------------------------------------

await wasm.use(MODULE);
{
  // this process's module warmed as the editor warms it (here, not on a worker: the same compiled code)
  const made = warmDrawing();
  wasm.markWarm(MODULE, true);
  warmHere(made);
}
const SIDES = ["ts", "warmed", "warmedEdited", "warmedRebuilt", "unwarmed"] as const;
interface Row {
  input: string;
  read: Read;
  records: number;
  nodes: number;
  first: Record<(typeof SIDES)[number], number>;
  routed: Record<(typeof SIDES)[number], boolean>;
  ts: number;
  mod: number;
}
const rows: Row[] = [];
const costs: string[] = [];
const only = process.env.ROUTE_ONLY?.split(",");
let made = 0;
let editChecks = 0;
const rebuilds: string[] = [];
for (const input of only ? inputs.filter((x) => only.some((o) => x.label.includes(o))) : inputs) {
  // a made-up drawing is made once and saved, then opened from those bytes by every side (making it again would give
  // its new objects other GUIDs)
  let i = input;
  if (i.copies || i.nodes || i.fill) {
    const file = join(SCRATCH, `made-up-${made++}.vwx`);
    writeFileSync(file, modelOfInput(i).toBytes());
    i = { ...i, file, copies: 0, nodes: 0, fill: 0 };
  }
  const tsModel = modelOfInput(i);
  const model = modelOfInput(i);
  const nodes = nodesHere(tsModel) as MarionetteNode[];
  const id = nodes.at(-1)!.id;
  // the node the edits move: the last one an edit can reach (one inside a symbol definition can't be moved by itself)
  const moved = [...nodes].reverse().find((n) => !n.id.includes("/") && model.rec(n.id))?.id;
  if (!moved) throw new Error(`${i.label}: no node an edit can move`);
  const opening = model.heldMirrorInSteps(STEP_BYTES)!;
  while (opening.step() === undefined);
  const held = model.heldMirrorIfOpen()!;
  held.build();
  // the routed calls give marionette.ts's answers
  const got = { nodes: marionetteNodes(model), nodeAt: marionetteNodeAt(model, id) } as Record<string, unknown>;
  got.wires = marionetteWires(model, got.nodes as MarionetteNode[]);
  got.networks = marionetteNetworks(model, got.nodes as MarionetteNode[]);
  const want = { nodes, nodeAt: nodeAtHere(tsModel, id), wires: wiresHere(tsModel, nodes), networks: networksHere(tsModel, nodes) } as Record<string, unknown>;
  for (const k of READS) {
    const dd = differ(JSON.parse(JSON.stringify(got[k])), JSON.parse(JSON.stringify(want[k])));
    if (dd) fail(`${i.label}: routed ${k} differ from marionette.ts's (${dd})`);
  }
  const idx = marionetteFlat.recIndexes(model, nodes.length ? (got.nodes as MarionetteNode[]) : [])!;
  const list = got.nodes as MarionetteNode[];
  const modWarm: Record<Read, number> = {
    nodeAt: warmTime(() => marionetteInModule.nodeAt(model, held, id)),
    nodes: warmTime(() => marionetteInModule.nodes(model, held)),
    wires: warmTime(() => marionetteInModule.wires(held, idx, list)),
    networks: warmTime(() => marionetteInModule.networks(held, idx, list)),
  };
  const tsWarm: Record<Read, number> = {
    nodeAt: warmTime(() => nodeAtHere(tsModel, id)),
    nodes: warmTime(() => nodesHere(tsModel)),
    wires: warmTime(() => wiresHere(tsModel, nodes)),
    networks: warmTime(() => networksHere(tsModel, nodes)),
  };
  // an edit (a node moved, as the timed sides move it), which the module's tree is patched through: the reads go where
  // the gates say for the tree as the edit leaves it (built), and after another edit and the idle rebuild's build
  // where they say for a built one; each time with marionette.ts's answers for the drawing as it is then (the routed
  // reads first: nodesHere keeps its list for marionetteNodes)
  for (const rebuilt of [false, true]) {
    new Session(model).moveObjects([moved], 10, 5);
    if (held !== model.heldMirrorIfOpen() || !held.built) fail(`${i.label}: the edit dropped the copy, or let its tree go`);
    if (rebuilt && !held.build()) fail(`${i.label}: the tree was not built again after the edit`);
    const calls: Record<Read, number> = { nodeAt: 0, nodes: 0, wires: 0, networks: 0 };
    const real = wasm.call;
    wasm.call = (op, input, o) => {
      for (const k of READS) if (op === OPS[k]) calls[k]++;
      return real.call(wasm, op, input, o);
    };
    let after: Record<string, unknown>;
    try {
      after = { nodes: marionetteNodes(model), nodeAt: marionetteNodeAt(model, id) };
      after.wires = marionetteWires(model, after.nodes as MarionetteNode[]);
      after.networks = marionetteNetworks(model, after.nodes as MarionetteNode[]);
    } finally {
      wasm.call = real;
    }
    const here = nodesHere(model);
    const want = { nodes: here, nodeAt: nodeAtHere(model, id), wires: wiresHere(model, here), networks: networksHere(model, here) } as Record<string, unknown>;
    const n = here.length;
    for (const k of READS) {
      const dd = differ(JSON.parse(JSON.stringify(after[k])), JSON.parse(JSON.stringify(want[k])));
      if (dd) fail(`${i.label}: ${k} after an edit${rebuilt ? " and the rebuild" : ""} differ from marionette.ts's (${dd})`);
      const gate = k === "nodes" || k === "nodeAt" ? moduleReadsNodes(model.recs.length, held.built, true, k === "nodeAt") : n > 0 && moduleReadsWires(n, held.built, true);
      if (calls[k] > 0 !== gate) fail(`${i.label}: ${k} after an edit${rebuilt ? " and the rebuild" : ", before the rebuild,"} went to the ${calls[k] ? "module" : "TypeScript"} where the gate says ${gate ? "module" : "TypeScript"}`);
    }
    editChecks++;
  }
  model.dropMirror();
  for (const read of READS) {
    const first = {} as Row["first"];
    const routed = {} as Row["routed"];
    for (const side of SIDES) {
      const fs = firsts(side, i, read, id, moved);
      first[side] = median(fs.map((f) => f.ms));
      routed[side] = fs[0].routed;
      if (fs.some((f) => f.routed !== routed[side])) fail(`${i.label} ${read} ${side}: routed in some processes, not others`);
      if (side === "warmed" && read === "nodeAt") {
        const c = (k: keyof First): string => median(fs.map((f) => f[k] as number)).toFixed(2);
        costs.push(`| ${i.label} | ${model.recs.length} | ${c("made")} (${c("madeStep")}) | ${c("here")} | ${c("copy")} (${fs[0].steps}) | ${c("slowest")} | ${c("build")} |`);
      }
      if (side === "warmedRebuilt" && read === "nodeAt") {
        const c = (k: keyof First): string => median(fs.map((f) => f[k] as number)).toFixed(2);
        rebuilds.push(`| ${i.label} | ${model.recs.length} | ${c("edit")} | ${c("rebuild")} |`);
      }
    }
    rows.push({ input: i.label, read, records: model.recs.length, nodes: nodes.length, first, routed, ts: tsWarm[read], mod: modWarm[read] });
  }
}

// ---- (2) the gates against the times ------------------------------------------------------------------------------

const f = (x: number): string => (x < 0.1 ? x.toFixed(4) : x.toFixed(2));
console.log(`first calls the median of ${FIRSTS} fresh processes (esbuild bundle, plain node); warm the best of three 20 ms batches`);
console.log("| input | read | records | nodes | TypeScript first / warm | warmed first | warmed, edited first | warmed, edited, rebuilt first | unwarmed first | module warm | routed (warmed / edited / rebuilt / unwarmed) |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  const route = SIDES.slice(1)
    .map((s) => (r.routed[s] ? "module" : "TS"))
    .join(" / ");
  console.log(`| ${r.input} | ${r.read} | ${r.records} | ${r.nodes} | ${f(r.first.ts)} / ${f(r.ts)} | ${f(r.first.warmed)} | ${f(r.first.warmedEdited)} | ${f(r.first.warmedRebuilt)} | ${f(r.first.unwarmed)} | ${f(r.mod)} | ${route} |`);
}
for (const r of rows) {
  const what = `${r.input} ${r.read}`;
  if (r.routed.ts) fail(`${what}: routed with no module`);
  // what the gates say for each side, against what the child saw
  const op = OPS[r.read];
  const expect = {
    warmed: r.read === "nodes" || r.read === "nodeAt" ? moduleReadsNodes(r.records, true, true, r.read === "nodeAt") : moduleReadsWires(r.nodes, true, true),
    // (the edit keeps the tree built: held_doc.rs's patch_doc)
    warmedEdited: r.read === "nodes" || r.read === "nodeAt" ? moduleReadsNodes(r.records, true, true, r.read === "nodeAt") : moduleReadsWires(r.nodes, true, true),
    warmedRebuilt: r.read === "nodes" || r.read === "nodeAt" ? moduleReadsNodes(r.records, true, true, r.read === "nodeAt") : moduleReadsWires(r.nodes, true, true),
    unwarmed: r.read === "nodes" || r.read === "nodeAt" ? moduleReadsNodes(r.records, false, false, r.read === "nodeAt") : moduleReadsWires(r.nodes, false, false),
  };
  for (const side of ["warmed", "warmedEdited", "warmedRebuilt", "unwarmed"] as const) {
    // nodes cached from the dialog's first read, or none: nothing to send
    const nothing = r.nodes === 0 && r.read !== "nodeAt";
    if (!nothing && r.routed[side] !== expect[side]) fail(`${what} ${side}: ${r.routed[side] ? "routed" : "not routed"} where the gate says ${expect[side] ? "module" : "TypeScript"} (op ${op})`);
    if (!r.routed[side]) continue;
    if (r.first[side] > r.first.ts + LEVEL_MS) fail(`${what}: routed ${side}, but the module's first call takes ${f(r.first[side])} ms against the TypeScript's ${f(r.first.ts)}`);
    if (r.mod > r.ts + LEVEL_MS / 10) fail(`${what}: routed ${side}, but the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  }
}
for (const read of READS) {
  const rs = rows.filter((r) => r.read === read);
  if (!rs.some((r) => r.routed.warmed) || !rs.some((r) => !r.routed.warmed && r.nodes > 0)) {
    if (!only && (read === "nodeAt" || read === "nodes")) fail(`${read}: the warmed gate went untested (an input either side of it)`);
  }
}

// ---- (3) what the warm-up costs ---------------------------------------------------------------------------------

console.log("\nthe warm-up, ms (medians): the made-up drawing made a step at a time (its slowest step), warmHere, the drawing copied into the module in pieces of 2 MB (pieces), its slowest piece, its tree built");
console.log("| input | records | made-up drawing (slowest step) | warmHere | copy (pieces) | slowest piece | tree |");
console.log("|---|---|---|---|---|---|---|");
for (const c of costs) console.log(c);
console.log("\nafter the drawing is warmed: the edit (the node moved, the copy kept in step) and the idle rebuild's build of the tree, ms (medians)");
console.log("| input | records | edit | tree built again |");
console.log("|---|---|---|---|");
for (const c of rebuilds) console.log(c);
// every public sample, Marionette or not: the copy and the tree, in this process (the module warm)
if (!only || only.includes("costs")) {
console.log("\nevery public sample, in this process, ms: the copy in pieces (pieces, slowest), the tree, the records' bytes");
console.log("| sample | records | MB | copy (pieces) | slowest piece | tree |");
console.log("|---|---|---|---|---|---|");
for (const file of files) {
  const m = new Model(new Uint8Array(readFileSync(file)), "x.vwx");
  const mb = m.datas.reduce((n, d) => n + d.length, 0) / 1048576;
  globalThis.gc?.();
  const opening = m.heldMirrorInSteps(STEP_BYTES);
  if (!opening) {
    console.log(`| ${label(file)} | ${m.recs.length} | ${mb.toFixed(1)} | refused | | |`);
    continue;
  }
  let steps = 0;
  let slowest = 0;
  let open: boolean | undefined;
  const t0 = performance.now();
  do {
    const s = performance.now();
    open = opening.step();
    slowest = Math.max(slowest, performance.now() - s);
    steps++;
  } while (open === undefined);
  const copy = performance.now() - t0;
  const t1 = performance.now();
  const built = m.heldMirrorIfOpen()?.build();
  const tree = performance.now() - t1;
  if (!open || !built) fail(`${label(file)}: the copy or its tree failed`);
  console.log(`| ${label(file)} | ${m.recs.length} | ${mb.toFixed(1)} | ${copy.toFixed(1)} (${steps}) | ${slowest.toFixed(1)} | ${tree.toFixed(1)} |`);
  m.dropMirror();
}
}

rmSync(SCRATCH, { recursive: true, force: true });
console.log(failures ? `${failures} failures` : `all vwxWarmRoute checks pass (${rows.length} reads timed, ${editChecks} edits checked)`);
if (failures) process.exit(1);
