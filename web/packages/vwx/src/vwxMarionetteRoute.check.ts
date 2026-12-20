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

import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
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
console.log("ready");
await new Promise((go) => process.stdin.once("data", go));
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

// ---- the children: each first call in its own fresh process, set up WIDTH at a time ----------------------------------
// A child loads, reads its input and sets up exactly as before, then prints "ready" and waits on stdin. The parent waits
// until the batch is ready, then starts the children one at a time: each one's clock starts on its "go" with nothing else
// running (the others sit idle, waiting), so each timed call runs as the sequential check ran it.

/** Children set up at once (PREP_WIDTH, default 4). */
const WIDTH = Number(process.env.PREP_WIDTH ?? 4);

/** What a child prints last: its clock, and for the children that route (ifc) whether the gate routed. */
interface Report {
  ms: number;
  routed?: boolean;
}
interface Child {
  proc: ChildProcessByStdio<Writable, Readable, null>;
  ready: Promise<void>;
  done: Promise<Report>;
}
function startChild(args: string[]): Child {
  const proc = spawn(process.execPath, args, { stdio: ["pipe", "pipe", "inherit"] });
  proc.stdin.on("error", () => {}); // a child that died is reported by done
  let out = "";
  let markReady!: () => void;
  const ready = new Promise<void>((r) => (markReady = r));
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => {
    out += chunk;
    if (out.includes("ready\n")) markReady();
  });
  const done = new Promise<Report>((resolve, reject) => {
    proc.on("close", (code) => {
      markReady();
      if (code !== 0) return reject(new Error(`child exited ${code}: ${args.slice(-6).join(" ")}`));
      resolve(JSON.parse(out.trim().split("\n").pop()!) as Report);
    });
  });
  return { proc, ready, done };
}
/** What each child (argument lists) reports, in order. */
async function timeChildren(argvs: string[][]): Promise<Report[]> {
  const reports: Report[] = [];
  for (let i = 0; i < argvs.length; i += WIDTH) {
    const batch = argvs.slice(i, i + WIDTH).map(startChild);
    await Promise.all(batch.map((c) => c.ready));
    for (const c of batch) {
      c.proc.stdin.end("go\n");
      reports.push(await c.done);
    }
  }
  return reports;
}
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const SIDES = ["ts", "cold", "built"] as const;
const READS = ["nodeAt", "nodes", "wires", "networks"] as const;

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
  // the first calls: each read, each side, FIRSTS fresh processes, set up WIDTH at a time and timed one at a time
  const argvs: string[][] = [];
  for (const read of READS) for (const side of SIDES) for (let k = 0; k < FIRSTS; k++) argvs.push(["--expose-gc", ...childArgs, side, file, String(copies), read, id, MODULE_PATH]);
  const times = (await timeChildren(argvs)).map((r) => r.ms);
  for (const [ri, read] of READS.entries()) {
    const firsts = SIDES.map((_, si) => median(times.slice((ri * SIDES.length + si) * FIRSTS, (ri * SIDES.length + si + 1) * FIRSTS)));
    rows.push({
      input: label,
      read,
      nodes: nodes.length,
      tsFirst: firsts[0]!,
      cold: firsts[1]!,
      built: firsts[2]!,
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
