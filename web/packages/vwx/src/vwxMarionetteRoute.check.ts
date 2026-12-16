// Times the Marionette reads routed to vwx.wasm (marionette.ts: marionetteNodes op 1160, marionetteNodeAt 1161,
// marionetteWires 1162, marionetteNetworks 1163, each routed when the drawing's mirror is open and it has Marionette
// formats) against marionette.ts, on every public sample with Marionette nodes and on made-up drawings of many copies of
// their networks. Each read is timed as the editor makes it: marionetteNodeAt alone (Object Info), marionetteNodes, and
// marionetteWires and marionetteNetworks each after marionetteNodes (the Marionette Nodes dialog).
// - first calls, each in a fresh process, the median of FIRSTS processes a side: the TypeScript on the model as read (its
//   format map built, as the editor's is), and the module twice: with the mirror just opened ("cold": the module's
//   index of the drawing is built by this call) and with that index built by an earlier held read ("built");
// - warm, in this process: the best of three batches, each repeating the call for 20 ms.
// The routed calls must win all three first calls and warm (RUST.md rule 6: within 5% where the warm win is 20% or
// more), and give what marionette.ts gives. Run from web/:
// node --expose-gc --import tsx packages/vwx/src/vwxMarionetteRoute.check.ts </dev/null
// (VWX_SAMPLES as vwxMarionetteWasm.check.ts; ROUTE_FIRSTS first calls a side, default 3.)

import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { marionetteFlat, marionetteNodeAt, marionetteNodes, marionetteNetworks, marionetteWires, moduleReadsNodes, moduleReadsWires, networksHere, nodeAtHere, nodesHere, wiresHere, type MarionetteNode, MODULE_MIN_NODES } from "./marionette.ts";
import { drawingOf, grown, modelOf } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const { nodesOfFlat, wiresOfFlat, networksOfFlat, recIndexes } = marionetteFlat;
/** The reads marionette.ts sends to the module; the others are timed as they would be, to say why they are not. */
const ROUTED = new Set(["wires", "networks"]);
/** An index-building held read (viewportIds of no viewports), for the "built" first calls. */
const VIEWPORT_IDS_OP = 1106;

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};
const warm = (f: () => unknown): number => {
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

// ---- the child: one first call, in a fresh process ---------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "vwx-marionette-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
import { marionetteFlat, marionetteNodeAt, marionetteNodes, marionetteNetworks, marionetteWires } from ${JSON.stringify(join(HERE, "marionette.ts"))};
import { drawingOf, grown, modelOf } from ${JSON.stringify(join(HERE, "vwxMarionette.fixtures.ts"))};
import { recordFormat } from ${JSON.stringify(join(HERE, "params.ts"))};
const [side, file, copies, read, id, modulePath] = process.argv.slice(2);
const d = drawingOf(new Uint8Array(readFileSync(file)));
const model = modelOf(d, Number(copies) ? grown(d, Number(copies), Number(copies)) : d.records);
// the format map built, as the editor's is once the drawing is read
try {
  for (const r of model.recs) if (r.type === 48) model.formatDef(recordFormat(r.data));
} catch {}
let held = null;
if (side !== "ts") {
  await wasm.use(await WebAssembly.compile(readFileSync(modulePath)));
  held = model.heldMirror();
  if (side === "built") wasm.call(${VIEWPORT_IDS_OP}, [held.id, ["x"]]);
}
const nodes = read === "nodeAt" || read === "nodes" ? null : marionetteNodes(model);
globalThis.gc();
const s = performance.now();
// the reads the editor keeps here are timed in the module by its ops, as they would be routed
if (read === "nodeAt") held ? marionetteFlat.nodesOfFlat(wasm.call(1161, [held.id, id]), model.recs) : marionetteNodeAt(model, id);
else if (read === "nodes") held ? marionetteFlat.nodesOfFlat(wasm.call(1160, [held.id]), model.recs) : marionetteNodes(model);
else if (read === "wires") marionetteWires(model, nodes);
else marionetteNetworks(model, nodes);
const ms = performance.now() - s;
console.log(JSON.stringify({ ms }));
`;
const childTs = join(SCRATCH, "child.ts");
writeFileSync(childTs, CHILD);
const childArgs: string[] = await (async () => {
  try {
    const ESBUILD = "esbuild";
    const esbuild = (await import(ESBUILD)) as { buildSync(o: object): unknown };
    const out = join(SCRATCH, "child.mjs");
    esbuild.buildSync({ entryPoints: [childTs], bundle: true, platform: "node", format: "esm", outfile: out, tsconfig: fileURLToPath(new URL("../../../tsconfig.json", import.meta.url)), logLevel: "warning" });
    return [out];
  } catch {
    console.log("(esbuild did not load: the children run under tsx)");
    return ["--import", "tsx", childTs];
  }
})();

type Side = "ts" | "cold" | "built";
/**
 * The median of FIRSTS first calls a side, each in its own fresh process. The children of one row (one input and read)
 * run CONCURRENCY at a time: each still times one first call from a fresh process, and rows never overlap. A child's
 * own clock starts only once it has loaded and built its drawing, so the wait for a slot does not reach the timing.
 */
const CONCURRENCY = 3;
function runChild(args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, args, { encoding: "utf8", maxBuffer: 1 << 20 }, (err, out) => {
      if (err) return reject(err);
      resolve((JSON.parse(out.trim().split("\n").pop()!) as { ms: number }).ms);
    });
  });
}
async function freshFirsts(sides: Side[], file: string, copies: number, read: string, id: string): Promise<Record<Side, number>> {
  const jobs: { side: Side; args: string[] }[] = [];
  for (const side of sides) for (let k = 0; k < FIRSTS; k++) jobs.push({ side, args: ["--expose-gc", ...childArgs, side, file, String(copies), read, id, MODULE_PATH] });
  const times: Partial<Record<Side, number[]>> = {};
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const job = jobs[next++]!;
      (times[job.side] ??= []).push(await runChild(job.args));
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  const median = (side: Side): number => {
    const sorted = [...times[side]!].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  };
  return { ts: median("ts"), cold: median("cold"), built: median("built") };
}

// ---- the inputs --------------------------------------------------------------------------------------------------

const walk = (dir: string): string[] => readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
const inputs: { label: string; file: string; copies: number }[] = [];
try {
  for (const f of walk(ROOT)) {
    const d = drawingOf(new Uint8Array(readFileSync(f)));
    if (!nodesHere(modelOf(d)).length) continue;
    const label = f.slice(ROOT.length + 1);
    const big = d.records.length > 20000;
    for (const copies of big ? [0, 1] : [0, 3, 6, 10, 100]) inputs.push({ label: copies ? `${label} × ${copies + 1} (made-up)` : label, file: f, copies });
  }
} catch {
  console.log(`(no public samples in ${ROOT})`);
}

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  read: string;
  nodes: number;
  tsFirst: number;
  cold: number;
  built: number;
  ts: number;
  mod: number;
}
const rows: Row[] = [];
for (const { label, file, copies } of inputs) {
  const d = drawingOf(new Uint8Array(readFileSync(file)));
  const records = copies ? grown(d, copies, copies) : d.records;
  const tsModel = modelOf(d, records);
  const model = modelOf(d, records);
  const nodes = nodesHere(tsModel) as MarionetteNode[];
  const id = nodes[nodes.length >> 1]!.id;
  await wasm.use(MODULE);
  const held = model.heldMirror()!;
  // what the routed calls give, and that they are routed
  const routed = { nodes: marionetteNodes(model) };
  const want = { nodes, wires: wiresHere(tsModel, nodes), networks: networksHere(tsModel, nodes), nodeAt: nodeAtHere(tsModel, id) };
  let calls = 0;
  const slot = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const real = slot.call;
  slot.call = (op: number, input: unknown) => {
    if (op >= 1160 && op <= 1163) calls++;
    return real.call(wasm, op, input);
  };
  // what the gates say just before each read (the module is warm once an op has run on it here: moduleReadsWires and
  // moduleReadsNodes, which vwxWarmRoute.check.ts times); before the first input's warm loops, the unwarmed gate
  let expected = 0;
  expected += +moduleReadsWires(routed.nodes.length, held.built, wasm.warm(1162));
  const wires = marionetteWires(model, routed.nodes);
  expected += +moduleReadsWires(routed.nodes.length, held.built, wasm.warm(1163));
  const networks = marionetteNetworks(model, routed.nodes);
  expected += +moduleReadsNodes(model.recs.length, held.built, wasm.warm(1161), true);
  const got = { nodes: routed.nodes, wires, networks, nodeAt: marionetteNodeAt(model, id) };
  slot.call = real;
  if (calls !== expected) fail(`${label}: ${calls} reads went to the module (${expected} expected)`);
  for (const k of ["nodes", "wires", "networks", "nodeAt"] as const) {
    const dd = differ(JSON.parse(JSON.stringify(got[k])), JSON.parse(JSON.stringify(want[k])));
    if (dd) fail(`${label}: routed ${k} differ from marionette.ts's (${dd})`);
  }
  const idx = recIndexes(model, routed.nodes)!;
  const modWarm = {
    nodeAt: warm(() => nodesOfFlat(wasm.strict(1161, [held.id, id]) as never, model.recs)),
    nodes: warm(() => nodesOfFlat(wasm.strict(1160, [held.id]) as never, model.recs)),
    wires: warm(() => wiresOfFlat(wasm.strict(1162, [held.id, recIndexes(model, routed.nodes)!]) as Uint32Array, routed.nodes)),
    networks: warm(() => networksOfFlat(wasm.strict(1163, [held.id, idx]) as never, routed.nodes)),
  };
  model.dropMirror();
  await wasm.use(null);
  const tsWarm = {
    nodeAt: warm(() => nodeAtHere(tsModel, id)),
    nodes: warm(() => nodesHere(tsModel)),
    wires: warm(() => wiresHere(tsModel, nodes)),
    networks: warm(() => networksHere(tsModel, nodes)),
  };
  for (const read of ["nodeAt", "nodes", "wires", "networks"] as const) {
    const firsts = await freshFirsts(["ts", "cold", "built"], file, copies, read, id);
    rows.push({
      input: label,
      read,
      nodes: nodes.length,
      tsFirst: firsts.ts,
      cold: firsts.cold,
      built: firsts.built,
      ts: tsWarm[read],
      mod: modWarm[read],
    });
  }
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(3);
const routes = (r: Row): boolean => ROUTED.has(r.read) && r.nodes >= MODULE_MIN_NODES;
console.log(`gate: wires and networks of ${MODULE_MIN_NODES} nodes or more`);
console.log(`first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| input | read | nodes | TypeScript first / warm (ms) | module first: cold / built (ms) | module warm | route |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.read} | ${r.nodes} | ${f(r.tsFirst)} / ${f(r.ts)} | ${f(r.cold)} / ${f(r.built)} | ${f(r.mod)} | ${routes(r) ? "module" : "TypeScript"} |`);
for (const r of rows) {
  if (!routes(r)) continue;
  const what = `${r.input} ${r.read}`;
  if (r.mod > r.ts) fail(`${what}: the module takes ${f(r.mod)} ms warm against the TypeScript's ${f(r.ts)}`);
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  for (const [how, ms] of [["cold", r.cold], ["built", r.built]] as const) {
    if (ms > r.tsFirst * slack) fail(`${what}: the module's ${how} first call takes ${f(ms)} ms against the TypeScript's ${f(r.tsFirst)}`);
    else if (ms > r.tsFirst) console.log(`     ${what}: on the tolerance (${how} first call ${f(ms)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  }
}
if (!rows.some(routes) || !rows.some((r) => ROUTED.has(r.read) && !routes(r))) fail("the gate went untested (an input either side of it)");
console.log(failures ? `${failures} failures` : `all vwxMarionetteRoute checks pass (${rows.length} reads timed)`);
if (failures) process.exit(1);
