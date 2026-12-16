// Times mayaSceneOf with the file read in read.ts and routed to maya.wasm (operation 1, the scene sent flat; the gate in
// index.ts's mayaSceneRouted), on every public Maya sample and on made-up files either side of the gate: stored mesh
// grids, scenes of many small nodes, long scripts (the text read.ts is quickest on) and binary scenes, which stay in
// TypeScript at every size. The routed call is timed two ways, with no warm-up (nothing in the editor calls mayaSceneOf,
// so nothing warms it):
// - unwarmed: a fresh process's first call with the module handed over;
// - reused: this process's first call on a fresh instance of a module compiled and run before (as the slot renews one),
//   from a collected heap, the best of FIRSTS.
// What the gate routes must win warm, and on both first calls against read.ts's fresh first call (RUST.md rule 6: within
// 5% where the warm win is 20% or more). It also FAILs when a routed scene differs from read.ts's, and when an input
// either side of the gate is missing. Run from web/: node --expose-gc --import tsx packages/maya/src/mayaRoute.check.ts </dev/null
//
// Each first call is timed in its own fresh process, the median of FIRSTS processes a side: the child is this package
// bundled by esbuild and run by plain node, or under tsx where esbuild cannot be loaded. The file is read before the
// timing; gc() runs just before the call. Warm: the best of three batches, each repeating the call until it has run for
// 20 ms (or once, for a call of more than 20 ms).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { mayaSceneOf, mayaSceneRouted, MODULE_MIN_BYTES, MODULE_MIN_BYTES_BINARY } from "./index.ts";
import { mayaSceneOf as mayaSceneOfTs } from "./read.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.MAYA_ROUTE_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/maya");
const MODULE_PATH = fileURLToPath(new URL("../maya.wasm", import.meta.url));
const MODULE = await WebAssembly.compile(readFileSync(MODULE_PATH));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => {
  throw new Error("run with node --expose-gc: a first call must start from a collected heap");
});
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);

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

const SCRATCH = mkdtempSync(join(tmpdir(), "maya-route-"));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const CHILD = `
import { readFileSync } from "node:fs";
import { mayaSceneOf, mayaSceneRouted, wasm } from ${JSON.stringify(join(HERE, "index.ts"))};
import { mayaSceneOf as mayaSceneOfTs } from ${JSON.stringify(join(HERE, "read.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const bytes = new Uint8Array(readFileSync(file));
if (side !== "ts") await wasm.use(readFileSync(modulePath));
const routed = side !== "ts" && mayaSceneRouted(bytes);
globalThis.gc();
const s = performance.now();
if (side === "ts") mayaSceneOfTs(bytes, "route.ma");
else mayaSceneOf(bytes, "route.ma");
const ms = performance.now() - s;
console.log(JSON.stringify({ ms, routed }));
`;
const childTs = join(SCRATCH, "child.ts");
writeFileSync(childTs, CHILD);
/** The child as plain node runs it (an esbuild bundle), or under tsx where esbuild cannot be loaded. */
const childArgs: string[] = await (async () => {
  try {
    // esbuild as web/ has it (vite's), when there; not a dependency of the package, so named at run time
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

/** The median of FIRSTS first calls, each in a fresh process, and whether the gate routed the file there. */
function freshFirst(side: "ts" | "unwarmed", file: string): { ms: number; routed: boolean } {
  const times: number[] = [];
  let routed = false;
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", ...childArgs, side, file, MODULE_PATH], { encoding: "utf8", maxBuffer: 1 << 20 });
    const r = JSON.parse(out.trim().split("\n").pop()!) as { ms: number; routed: boolean };
    times.push(r.ms);
    routed = r.routed;
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(times.length / 2)]!, routed };
}

// ---- the inputs ------------------------------------------------------------------------------------------------

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** An n × n grid mesh stored in the file (vertices, edges and polyFaces), as Maya writes a mesh with no history. */
function grid(n: number): Uint8Array {
  const vs: string[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) vs.push(`${x * 0.5} ${Math.sin(x * 0.1 + y * 0.3).toFixed(6)} ${y * -0.5}`);
  const eds: string[] = [];
  const h = (x: number, y: number): number => y * n + x;
  const H = n * (n + 1);
  const v = (x: number, y: number): number => H + y * (n + 1) + x;
  for (let y = 0; y <= n; y++) for (let x = 0; x < n; x++) eds.push(`${y * (n + 1) + x} ${y * (n + 1) + x + 1} 0`);
  for (let y = 0; y < n; y++) for (let x = 0; x <= n; x++) eds.push(`${y * (n + 1) + x} ${(y + 1) * (n + 1) + x} 0`);
  const fcs: string[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) fcs.push(`\t\tf 4 ${h(x, y)} ${v(x + 1, y)} ${-(h(x, y + 1) + 1)} ${-(v(x, y) + 1)}\n\t\tmu 0 4 0 1 2 3`);
  const V = (n + 1) * (n + 1);
  return enc(`//Maya ASCII 2024 scene
requires maya "2024";
currentUnit -l centimeter -a degree -t film;
createNode transform -n "grid";
createNode mesh -n "gridShape" -p "grid";
	setAttr -k off ".v";
	setAttr -s ${V} ".vt[0:${V - 1}]"  ${vs.join(" ")};
	setAttr -s ${eds.length} ".ed[0:${eds.length - 1}]"  ${eds.join(" ")};
	setAttr -s ${n * n} -ch ${4 * n * n} ".fc[0:${n * n - 1}]" -type "polyFaces"
${fcs.join("\n")};
select -ne :time1;
	setAttr ".o" 1;
connectAttr "gridShape.iog" ":initialShadingGroup.dsm" -na;
`);
}

/** Many small nodes: transforms with their channels, shapes, primitives and connections. */
function nodes(n: number): Uint8Array {
  const out: string[] = ["//Maya ASCII 2024 scene", 'requires maya "2024";', "currentUnit -l centimeter -a degree -t film;"];
  for (let i = 0; i < n; i++) {
    out.push(`createNode transform -n "obj${i}";`, `\tsetAttr ".t" -type "double3" ${i} ${i * 0.5} 0 ;`, `\tsetAttr ".r" -type "double3" 0 ${i % 360} 0 ;`);
    out.push(`createNode mesh -n "obj${i}Shape" -p "obj${i}";`, `\tsetAttr -k off ".v";`, `\tsetAttr ".uvst[0].uvsn" -type "string" "map1";`);
    out.push(`createNode polyCube -n "polyCube${i}";`, `\tsetAttr ".cuv" 4;`);
    out.push(`connectAttr "polyCube${i}.out" "obj${i}Shape.i";`, `connectAttr "obj${i}Shape.iog" ":initialShadingGroup.dsm" -na;`, `relationship "link" ":lightLinker1" "x${i}.message";`);
  }
  return enc(out.join("\n") + "\n");
}

/** Script nodes of long quoted scripts with escapes, as Maya writes its panel layouts: the text read.ts reads quickest. */
function scripts(n: number): Uint8Array {
  const line = '"                -activeOnly 0\\n                -ignorePanZoom 0\\n                -rendererName \\"vp2Renderer\\" \\n                -grid 1\\n"';
  const out: string[] = ["//Maya ASCII 2024 scene", 'requires maya "2024";'];
  for (let i = 0; i < n; i++) {
    out.push(`createNode script -n "uiConfigurationScriptNode${i}";`, `\tsetAttr ".b" -type "string" (`);
    for (let k = 0; k < 18; k++) out.push(`\t\t${k ? "+ " : ""}${line}`);
    out.push("\t\t);", '\tsetAttr ".st" 3;');
  }
  return enc(out.join("\n") + "\n");
}

/** A FOR8 scene of n transforms, each with a CREA and three DBL3 chunks, and their connections. */
function binary(n: number): Uint8Array {
  const out: number[] = [];
  const be = (x: number, w: number): number[] => Array.from({ length: w }, (_, k) => (k < w - 4 ? 0 : (x >>> (8 * (w - 1 - k))) & 255));
  const f64 = (x: number): number[] => {
    const d = new DataView(new ArrayBuffer(8));
    d.setFloat64(0, x, false);
    return [...new Uint8Array(d.buffer)];
  };
  const str = (s: string): number[] => [...enc(s), 0];
  const tag = (t: string): number[] => [...t].map((c) => c.charCodeAt(0));
  const pad = (k: number): number[] => new Array((8 - (k % 8)) % 8).fill(0);
  const chunk = (t: string, d: number[]): number[] => [...tag(t), 0, 0, 0, 0, ...be(d.length, 8), ...d, ...pad(d.length)];
  const group = (form: string, kids: number[][]): number[] => {
    const body = tag(form);
    for (const k of kids) for (const b of k) body.push(b);
    const head = [...tag("FOR8"), 0, 0, 0, 0, ...be(body.length, 8)];
    for (const b of body) head.push(b);
    for (const b of pad(body.length)) head.push(b);
    return head;
  };
  const kids: number[][] = [group("HEAD", [chunk("VERS", str("2024")), chunk("LUNI", str("cm")), chunk("AUNI", str("deg"))])];
  const conns: number[][] = [];
  for (let i = 0; i < n; i++) {
    kids.push(group("XFRM", [chunk("CREA", [0, ...str(`obj${i}`)]), chunk("DBL3", [...str("t"), 0x20, ...f64(i), ...f64(i * 0.5), ...f64(0)]), chunk("DBL3", [...str("r"), 0x20, ...f64(0), ...f64(i % 360), ...f64(0)]), chunk("DBL3", [...str("s"), 0x20, ...f64(1), ...f64(1), ...f64(1)])]));
    conns.push(chunk("CWFL", [0, ...str(`obj${i}.wm`), ...str(`dummy${i}.i`)]));
  }
  kids.push(group("CONN", conns));
  for (const k of kids) for (const b of k) out.push(b);
  return new Uint8Array(group("Maya", [out]));
}

const inputs: [string, Uint8Array][] = [];
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.(ma|mb)$/i.test(n) ? [join(d, n)] : []));
try {
  for (const f of walk(ROOT)) inputs.push([f.slice(ROOT.length + 1), new Uint8Array(readFileSync(f))]);
} catch {
  console.log(`(no public samples in ${ROOT})`);
}
for (const n of [10, 25, 30, 50, 70, 100, 300, 700]) inputs.push([`made-up ${n} × ${n} mesh grid`, grid(n)]);
for (const n of [10, 100, 300, 450, 500, 1000, 10_000]) inputs.push([`made-up ${n.toLocaleString("en")} nodes`, nodes(n)]);
for (const n of [10, 40, 70, 75, 80, 200, 1000]) inputs.push([`made-up ${n.toLocaleString("en")} scripts`, scripts(n)]);
for (const n of [10, 1000, 20_000]) inputs.push([`made-up binary of ${n.toLocaleString("en")} nodes`, binary(n)]);

// ---- timing ------------------------------------------------------------------------------------------------------

interface Row {
  input: string;
  kb: number;
  tsFirst: number;
  ts: number;
  unwarmedFirst: number;
  reusedFirst: number;
  mod: number;
  routed: boolean;
}
const rows: Row[] = [];

let fileNo = 0;
for (const [input, bytes] of inputs) {
  let expected: unknown;
  try {
    expected = mayaSceneOfTs(bytes, "route.ma");
  } catch {
    continue; // a file read.ts refuses has no time to compare
  }
  await wasm.use(MODULE);
  const routed = mayaSceneRouted(bytes);
  {
    const d = differ(mayaSceneOf(bytes, "route.ma"), expected);
    if (d) fail(`${input}: the routed scene differs from read.ts's (${d})`);
  }
  const file = join(SCRATCH, `file-${fileNo++ % 2}.m`);
  writeFileSync(file, bytes);
  const tsFirst = freshFirst("ts", file).ms;
  const unwarmed = freshFirst("unwarmed", file);
  if (unwarmed.routed !== routed) fail(`${input}: routed here and in the child differ`);
  let reusedFirst = Infinity;
  for (let k = 0; k < FIRSTS; k++) {
    await wasm.use(MODULE);
    gc();
    const s = performance.now();
    mayaSceneOf(bytes, "route.ma");
    reusedFirst = Math.min(reusedFirst, performance.now() - s);
  }
  // the module's own time warm, whether routed or not: what the gate weighs
  await wasm.use(MODULE);
  const mod = routed ? warm(() => mayaSceneOf(bytes, "route.ma")) : warm(() => wasm.call(1, [bytes, "route.ma"]));
  await wasm.use(null);
  const ts = warm(() => mayaSceneOfTs(bytes, "route.ma"));
  rows.push({ input, kb: bytes.length / 1024, tsFirst, ts, unwarmedFirst: unwarmed.ms, reusedFirst, mod, routed });
}
rmSync(SCRATCH, { recursive: true, force: true });

const f = (x: number): string => x.toFixed(3);
console.log(`gate: ASCII from ${MODULE_MIN_BYTES.toLocaleString("en")} bytes, binary from ${MODULE_MIN_BYTES_BINARY.toLocaleString("en")}; first calls the median of ${FIRSTS} fresh processes (${childArgs.length === 1 ? "esbuild bundle, plain node" : "tsx"})`);
console.log("| input | KB | read.ts first / warm (ms) | routed first: unwarmed / reused (ms) | module warm (raw where not routed) | route |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.input} | ${r.kb.toFixed(1)} | ${f(r.tsFirst)} / ${f(r.ts)} | ${r.routed ? `${f(r.unwarmedFirst)} / ${f(r.reusedFirst)}` : "-"} | ${f(r.mod)} | ${r.routed ? "module" : "read.ts"} |`);
for (const r of rows) {
  if (!r.routed) continue;
  if (r.mod > r.ts) fail(`${r.input}: routed, but the module takes ${f(r.mod)} ms warm against read.ts's ${f(r.ts)}`);
  const slack = r.mod <= 0.8 * r.ts ? 1.05 : 1;
  for (const [how, ms] of [["unwarmed", r.unwarmedFirst], ["reused", r.reusedFirst]] as const) {
    if (ms > r.tsFirst * slack) fail(`${r.input}: routed, but the module's ${how} first call takes ${f(ms)} ms against read.ts's ${f(r.tsFirst)}`);
    else if (ms > r.tsFirst) console.log(`     ${r.input}: routed on the tolerance (${how} first call ${f(ms)} against ${f(r.tsFirst)} ms, warm ${(r.ts / r.mod).toFixed(2)} times faster)`);
  }
}
if (!rows.some((r) => r.routed) || !rows.some((r) => !r.routed && r.kb * 1024 < MODULE_MIN_BYTES)) fail("the gate went untested (an ASCII input either side of MODULE_MIN_BYTES)");
console.log(failures ? `${failures} failures` : `all mayaRoute checks pass (${rows.length} inputs timed, ${rows.filter((r) => r.routed).length} routed)`);
if (failures) process.exit(1);
