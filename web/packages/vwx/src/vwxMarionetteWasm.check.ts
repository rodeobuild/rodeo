// Checks marionette.rs (ops 1160 to 1163: marionetteNodes, marionetteNodeAt, marionetteWires, marionetteNetworks on a
// held drawing) against marionette.ts, deep-equal to the bit and in key order, the scripts read through each node's
// getter included: on every public sample, on made-up drawings of many copies of the samples' networks, and on seeded
// mutations of the samples' nodes (their port and control JSON, names and widths, port arcs, wires, placements, GUIDs,
// formats, records cut short or taken out). The wires and networks are asked of the whole node list, of it reversed,
// of a sample with repeats, and of none. Where the TypeScript throws, the module must hand the read back; it may hand
// back otherwise only a control value with a key that UTF-8 can't hold. Then the routed functions: with the mirror
// open, each read goes where its gate says (moduleReadsNodes, moduleReadsWires: the module is warm by then) and answers
// as the TypeScript does, and with no mirror every read is made here.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxMarionetteWasm.check.ts </dev/null
// (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; VWX_ROUNDS mutations a sample, default 400.)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { marionetteFlat, marionetteNetworks, marionetteNodeAt, marionetteNodes, marionetteWires, moduleReadsNodes, moduleReadsWires, networksHere, nodeAtHere, nodesHere, wiresHere, type MarionetteNode } from "./marionette.ts";
import type { Model } from "./model.ts";
import { drawingOf, grown, modelOf, mutated, PLUGIN, rng } from "./vwxMarionette.fixtures.ts";
import { guidOf } from "./model.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const ROUNDS = Number(process.env.VWX_ROUNDS ?? 400);
const { nodesOfFlat, wiresOfFlat, networksOfFlat, recIndexes } = marionetteFlat;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { drawings: 0, withNodes: 0, nodes: 0, wires: 0, networks: 0, nodeAts: 0, mutations: 0, tsThrew: 0, handedOnKey: 0 };

type Side = { value: unknown } | { error: string } | { handed: string };
function here(f: () => unknown): Side {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
function there(f: () => unknown): Side {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: `module: ${(e as Error).message}` };
  }
}

/** Plain copies to compare: the script getter read, so a node's script is compared as a value. */
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (x === undefined ? "<undefined>" : typeof x === "number" && !Number.isFinite(x) ? `<${x}>` : Object.is(x, -0) ? "<-0>" : x)));

function same(label: string, want: Side, got: Side): void {
  if ("handed" in got) {
    if ("error" in want) {
      counts.tsThrew++;
      return;
    }
    if (/key UTF-8 can't hold/.test(got.handed)) {
      counts.handedOnKey++;
      return;
    }
    fail(`${label}: handed back (${got.handed}) where the TypeScript answers`);
    return;
  }
  if (!("value" in want) || !("value" in got)) {
    fail(`${label}: ${"error" in want ? `the TypeScript threw ${want.error}` : "the TypeScript answered"}, the module ${"error" in got ? `threw ${got.error}` : "answered"}`);
    return;
  }
  const d = differ(got.value, want.value) || differ(plain(got.value), plain(want.value));
  if (d) fail(`${label}: ${d}`);
}

/** Compares every read on a model; `deep` asks the wires and networks of more node lists. */
function compare(label: string, model: Model, rnd: () => number, deep: boolean): void {
  const held = model.heldMirror();
  if (!held) {
    fail(`${label}: the drawing was not held`);
    return;
  }
  counts.drawings++;
  const want = here(() => nodesHere(model));
  const got = there(() => nodesOfFlat(wasm.strict(1160, [held.id]) as never, model.recs));
  same(`${label} marionetteNodes`, want, got);
  if (!("value" in want)) return;
  const nodes = want.value as MarionetteNode[];
  if (nodes.length) counts.withNodes++;
  counts.nodes += nodes.length;
  // nodeAt: every node, a plug-in that is not one, and ids no record has
  const plugins = model.recs.filter((r) => r.type === PLUGIN);
  const ids = [...nodes.map((n) => n.id), ...plugins.slice(0, 5).map(guidOf), "00000000-0000-0000-0000-000000000000", "", "x".repeat(36)];
  for (const id of deep ? ids : ids.filter(() => rnd() < 0.2)) {
    counts.nodeAts++;
    same(`${label} marionetteNodeAt(${id})`, here(() => nodeAtHere(model, id)), there(() => nodesOfFlat(wasm.strict(1161, [held.id, id]) as never, model.recs)[0] ?? null));
  }
  const lists: [string, MarionetteNode[]][] = [["all", nodes]];
  if (deep || rnd() < 0.3) {
    lists.push(["reversed", [...nodes].reverse()], ["none", []]);
    const some: MarionetteNode[] = [];
    for (let i = 0; i < Math.min(nodes.length, 40); i++) some.push(nodes[Math.floor(rnd() * nodes.length)]);
    lists.push(["a sample with repeats", some]);
  }
  for (const [which, list] of lists) {
    const idx = recIndexes(model, list);
    if (!idx) {
      fail(`${label}: the ${which} nodes have no record indexes`);
      continue;
    }
    const w = here(() => wiresHere(model, list));
    same(`${label} marionetteWires(${which})`, w, there(() => wiresOfFlat(wasm.strict(1162, [held.id, idx]) as Uint32Array, list)));
    const n = here(() => networksHere(model, list));
    same(`${label} marionetteNetworks(${which})`, n, there(() => networksOfFlat(wasm.strict(1163, [held.id, idx]) as never, list)));
    if ("value" in w) counts.wires += (w.value as unknown[]).length;
    if ("value" in n) counts.networks += (n.value as unknown[]).length;
  }
  // the module's nodes read here give the same wires as the TypeScript's
  if ("value" in got && nodes.length) {
    const mine = got.value as MarionetteNode[];
    const a = here(() => plain(wiresHere(model, mine)));
    const b = here(() => plain(wiresHere(model, nodes)));
    const d = differ(a, b);
    if (d) fail(`${label}: the module's nodes give other wires here: ${d}`);
  }
}

// ---- (1) every public sample, and (2) made-up copies of their networks; (3) mutations --------------------------------

// the Vectorworks samples, and the small public drawings of vwx-rosetta beside them
const files: string[] = [];
for (const dir of [sampleDir, join(sampleDir, "../vwx-rosetta")]) {
  try {
    files.push(...walk(dir));
  } catch {
    console.log(`(no public samples in ${dir})`);
  }
}
const withNetworks: string[] = [];
for (const f of files) {
  let model: Model;
  try {
    model = modelOf(drawingOf(new Uint8Array(readFileSync(f))));
  } catch {
    continue;
  }
  const before = counts.nodes;
  compare(f.split("version-samples/").pop()!, model, rng(1), true);
  if (counts.nodes > before) withNetworks.push(f);
  model.dropMirror();
}
console.log(`public samples: ${counts.drawings} drawings, ${withNetworks.length} with Marionette nodes (${counts.nodes} nodes)`);

for (const f of withNetworks) {
  const d = drawingOf(new Uint8Array(readFileSync(f)));
  const name = f.split("version-samples/").pop()!;
  const big = d.records.length > 20000;
  for (const copies of big ? [1] : [1, 3, 20]) {
    const model = modelOf(d, grown(d, copies, copies));
    compare(`${name} × ${copies + 1}`, model, rng(copies), !big);
    model.dropMirror();
  }
  const rounds = big ? Math.max(4, Math.floor(ROUNDS / 50)) : ROUNDS;
  const rnd = rng(0x5eed + name.length);
  let base = modelOf(d);
  for (let k = 0; k < rounds; k++) {
    const change = await mutated(base, rnd);
    if (!change) continue;
    counts.mutations++;
    let model: Model;
    try {
      model = modelOf(d, change.records);
    } catch {
      continue;
    }
    compare(`${name} mutation ${k} (${change.what})`, model, rnd, false);
    model.dropMirror();
    // the changes pile up on a small drawing, now and then starting again
    if (!big && rnd() < 0.7) base = model;
    else if (rnd() < 0.3) base = modelOf(d);
  }
}

// ---- (4) the routed functions --------------------------------------------------------------------------------------

let routedChecked = 0;
for (const [f, copies] of withNetworks.slice(0, 2).flatMap((x) => [[x, 0], [x, 10]] as const)) {
  const d = drawingOf(new Uint8Array(readFileSync(f)));
  const records = copies ? grown(d, copies, copies) : d.records;
  const opened = modelOf(d, records);
  const plainModel = modelOf(d, records);
  let calls = 0;
  const slot = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const real = slot.call;
  slot.call = (op: number, input: unknown) => {
    if (op >= 1160 && op <= 1163) calls++;
    return real.call(wasm, op, input);
  };
  const want = { nodes: nodesHere(plainModel) as MarionetteNode[] };
  const tsWires = wiresHere(plainModel, want.nodes);
  const tsNets = networksHere(plainModel, want.nodes);
  // no mirror: read here
  const unheld = marionetteNodes(plainModel);
  if (calls !== 0 || unheld !== marionetteNodes(plainModel)) fail(`${f}: with no mirror the nodes went to the module or were not kept`);
  const held = opened.heldMirror()!;
  // what the gates say just before each read (moduleReadsNodes, moduleReadsWires: the module is warm here, its ops having
  // run above, and its copy's tree is built by the first read that goes to it)
  let expected = +moduleReadsNodes(opened.recs.length, held.built, wasm.warm(1160));
  const nodes = marionetteNodes(opened);
  const routedNodes = calls;
  if (routedNodes !== expected) fail(`${f} × ${copies + 1}: the nodes ${routedNodes ? "went" : "did not go"} to the module`);
  expected += +moduleReadsWires(nodes.length, held.built, wasm.warm(1162));
  const wires = marionetteWires(opened, nodes);
  expected += +moduleReadsWires(nodes.length, held.built, wasm.warm(1163));
  const nets = marionetteNetworks(opened, nodes);
  expected += +moduleReadsNodes(opened.recs.length, held.built, wasm.warm(1161), true);
  const at = marionetteNodeAt(opened, want.nodes[0].id);
  slot.call = real;
  if (calls !== expected) fail(`${f} × ${copies + 1}: ${calls} routed calls (${expected} expected)`);
  routedChecked += expected;
  for (const [what, a, b] of [["nodes", nodes, want.nodes], ["wires", wires, tsWires], ["networks", nets, tsNets], ["nodeAt", at, want.nodes[0]]] as const) {
    const dd = differ(plain(a), plain(b));
    if (dd) fail(`${f}: routed ${what}: ${dd}`);
  }
  if (marionetteNodes(opened) !== nodes) fail(`${f}: the routed list is not kept`);
  opened.dropMirror();
}
if (withNetworks.length && !routedChecked) fail("no routed call was checked");

console.log(
  `${counts.drawings} drawings compared (${counts.withNodes} with nodes, ${counts.nodes} nodes, ${counts.wires} wires, ${counts.networks} networks, ${counts.nodeAts} nodes by id), ` +
    `${counts.mutations} mutations; handed back where the TypeScript threw: ${counts.tsThrew}, on a key UTF-8 can't hold: ${counts.handedOnKey}`,
);
for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `vwxMarionetteWasm: ${failures} failures` : "vwxMarionetteWasm: all match");
if (failures) process.exit(1);
