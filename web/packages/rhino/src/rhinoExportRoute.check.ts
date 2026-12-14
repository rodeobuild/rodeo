// Times export3dm with the prisms and flat surfaces found in rhino.wasm (prismOf and flatOf, ops 60 and 61) against the
// TypeScript, and checks that the routed file is the same drawing. Run from web/:
//   node --expose-gc --import tsx packages/rhino/src/rhinoExportRoute.check.ts </dev/null
//
// Made-up drawings of boxes (prisms), flat floors and tilted boxes (meshes), each object one piece. Checks:
// - each piece's prismOf and flatOf, routed, give the TypeScript's answer to the bit (differ; a flat's `at` included);
// - the file written with the module in use, read back through parse3dm, is the TypeScript's file, with the ids and
//   uuids left out (Rhino's object ids are random, so the bytes differ by those alone);
// - the first call of export3dm in a fresh process, from a collected heap, the median of FIRSTS processes a side, with
//   the module handed over and not warmed. FAILs when the routed call is more than TOLERANCE slower than the
//   TypeScript's (RUST.md rule 6). Warm calls are timed in this process, best of three batches, and reported.
// The children are this file's writer bundled by esbuild and run by plain node (tsx wraps closures, which skews a
// timing), or under tsx where esbuild cannot be loaded.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import rhino3dm from "rhino3dm";
import { differ } from "@rodeo.build/format";
import type { Model3D, ModelPiece } from "@rodeo.build/format";
import { flatOf, flatOfTs, type Flat } from "./flat.ts";
import { prismOf, prismOfTs } from "./prism.ts";
import { export3dm } from "./write.ts";
import { parse3dm, type Rhino } from "./read.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../rhino.wasm", import.meta.url));
const HERE = fileURLToPath(new URL(".", import.meta.url));
/** A routed first call may be this much slower than the TypeScript's, as a share of it (RUST.md rule 6). */
const TOLERANCE = 0.05;
/** First calls: this many fresh processes a side, the median kept. */
const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const SIZES = [1000, 10000];

let failures = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

// ---- the drawings --------------------------------------------------------------------------------------------------

/** The twelve triangles of an axis-aligned box, outward (flat numbers, mm). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const quads = [
    [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
    [[x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]],
    [[x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]],
    [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]],
    [[x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) out.push(...a!, ...b!, ...c!, ...a!, ...c!, ...d!);
  return out;
}

/** A made-up drawing of n objects, 200 to a layer: boxes (prisms), a flat floor and a tilted box, in turn. */
function drawing(n: number): Model3D {
  let seed = 12345;
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const layers: Model3D["layers"] = [];
  for (let i = 0; i < n; i++) {
    if (i % 200 === 0) layers.push({ id: `L${layers.length}`, name: `Layer ${layers.length}`, elevation: 0, objects: [] });
    const x = Math.floor(rnd() * 200000) - 100000;
    const y = Math.floor(rnd() * 200000) - 100000;
    const kind = i % 5;
    let tris: number[];
    if (kind === 0 || kind === 3) tris = box(x, y, 0, x + 3000 + (i % 7) * 100, y + 2000, 2700);
    else if (kind === 1) tris = [x, y, 0, x + 4000, y, 0, x + 4000, y + 3000, 0, x, y, 0, x + 4000, y + 3000, 0, x, y + 3000, 0];
    else tris = box(x, y, 0, x + 1000, y + 1000, 1000).map((v, j) => (j % 3 === 2 ? v + (j % 2) * 300 : v));
    const piece: ModelPiece = { color: "#c08040", opacity: 1, triangles: new Float32Array(tris) };
    layers.at(-1)!.objects.push({ id: `o${i}`, name: `Obj ${i}`, className: "Walls", pieces: [piece] });
  }
  return { layers };
}

/** The drawing as JSON for a child process (its triangles as plain numbers). */
function toJson(model: Model3D): string {
  return JSON.stringify({ layers: model.layers.map((l) => ({ ...l, objects: l.objects.map((o) => ({ ...o, pieces: o.pieces.map((p) => ({ ...p, triangles: [...p.triangles] })) })) })) });
}

// ---- correctness -----------------------------------------------------------------------------------------------------

const rhino: Rhino = await rhino3dm();
// the ids and uuids (random per object), and the revision times (the clock), left out
const noIds = (v: unknown): unknown =>
  JSON.parse(
    JSON.stringify(v, (k, x) =>
      k === "id" || k === "uuid" || k === "revisions" ? undefined : typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x) ? "<uuid>" : x,
    ),
  );

/** A flat surface with each region point's model position read (`at` is a function, which differ cannot compare). */
function flatWithAt(f: Flat | null) {
  if (!f) return null;
  return {
    origin: f.origin,
    u: f.u,
    v: f.v,
    n: f.n,
    regions: f.regions.map((g) => ({
      outer: g.outer,
      outerAt: g.outer.map((p) => f.at(p)),
      holes: g.holes,
      holesAt: g.holes.map((h) => h.map((p) => f.at(p))),
    })),
  };
}

await wasm.use(readFileSync(MODULE_PATH));
const model = drawing(600);
const pieces = model.layers.flatMap((l) => l.objects.flatMap((o) => o.pieces));
let prisms = 0;
let flats = 0;
let pieceDiffer = "";
for (const p of pieces) {
  const tsPrism = prismOfTs(p.triangles);
  const routedPrism = prismOf(p.triangles);
  if (tsPrism) prisms++;
  const dp = differ(routedPrism, tsPrism);
  if (dp && !pieceDiffer) pieceDiffer = `prismOf: ${dp}`;
  const tsFlat = flatOfTs(p.triangles);
  const routedFlat = flatOf(p.triangles);
  if (tsFlat) flats++;
  const df = differ(flatWithAt(routedFlat), flatWithAt(tsFlat));
  if (df && !pieceDiffer) pieceDiffer = `flatOf: ${df}`;
}
if (pieceDiffer) fail(`a piece's prism or flat surface differs from the TypeScript's (${pieceDiffer})`);
else console.log(`ok   prismOf and flatOf, routed, agree with the TypeScript on ${pieces.length} pieces (${prisms} prisms, ${flats} flat surfaces)`);

const routedBytes = export3dm(drawing(600), [], new Map(), rhino, "8");
await wasm.use(null);
const tsBytes = export3dm(drawing(600), [], new Map(), rhino, "8");
const readDiff = differ(noIds(parse3dm(routedBytes, rhino)), noIds(parse3dm(tsBytes, rhino)));
if (readDiff) fail(`the routed file reads back differently from the TypeScript's: ${readDiff}`);
else console.log(`ok   the routed file reads back as the TypeScript's (${routedBytes.length} bytes; ids and uuids left out)`);

// ---- timing ----------------------------------------------------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "rhino-route-"));
const RHINO3DM = fileURLToPath(import.meta.resolve("rhino3dm"));
const CHILD = join(SCRATCH, "child.ts");
writeFileSync(
  CHILD,
  `import { readFileSync } from "node:fs";
import rhino3dm from ${JSON.stringify(RHINO3DM)};
import { export3dm } from ${JSON.stringify(join(HERE, "write.ts"))};
import { wasm } from ${JSON.stringify(join(HERE, "wasm.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const rhino = await rhino3dm();
const model = JSON.parse(readFileSync(file, "utf8"));
for (const l of model.layers) for (const o of l.objects) for (const p of o.pieces) p.triangles = new Float32Array(p.triangles);
if (side === "wasm") await wasm.use(readFileSync(modulePath));
globalThis.gc();
const s = performance.now();
export3dm(model, [], new Map(), rhino, "8");
console.log(JSON.stringify({ ms: performance.now() - s }));
`,
);
/** The child as plain node runs it (an esbuild bundle, with rhino3dm left as it is), or under tsx where esbuild cannot be loaded. */
const childArgs: string[] = await (async () => {
  try {
    // esbuild as web/ has it (vite's), named at run time: it is not a dependency of the package
    const ESBUILD = "esbuild";
    const esbuild = (await import(ESBUILD)) as { buildSync(o: object): unknown };
    const out = join(SCRATCH, "child.mjs");
    esbuild.buildSync({ entryPoints: [CHILD], bundle: true, platform: "node", format: "esm", outfile: out, tsconfig: fileURLToPath(new URL("../../../tsconfig.json", import.meta.url)), external: [RHINO3DM, "ws"], logLevel: "warning" });
    return [out];
  } catch {
    console.log("(esbuild did not load: the children run under tsx)");
    return ["--import", "tsx", CHILD];
  }
})();

/** The median of FIRSTS first calls, each in a fresh process, a side ("ts" or "wasm"). */
function freshFirst(side: "ts" | "wasm", file: string): number {
  const times: number[] = [];
  for (let k = 0; k < FIRSTS; k++) {
    const out = execFileSync(process.execPath, ["--expose-gc", ...childArgs, side, file, MODULE_PATH], { encoding: "utf8", maxBuffer: 1 << 20 });
    times.push((JSON.parse(out.trim().split("\n").pop()!) as { ms: number }).ms);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

/** Warm: the best of three batches, each repeating the export until it has run for 300 ms, in this process. */
async function warm(useModule: boolean, m: Model3D): Promise<number> {
  await wasm.use(useModule ? readFileSync(MODULE_PATH) : null);
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      export3dm(m, [], new Map(), rhino, "8");
      calls++;
    } while (performance.now() - s < 300);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
}

for (const n of SIZES) {
  const file = join(SCRATCH, `drawing-${n}.json`);
  const m = drawing(n);
  writeFileSync(file, toJson(m));
  const ts = freshFirst("ts", file);
  const routed = freshFirst("wasm", file);
  const warmTs = await warm(false, m);
  const warmRouted = await warm(true, m);
  const line = `${n.toLocaleString("en")} objects: first call (median of ${FIRSTS} fresh processes) ${ts.toFixed(1)} ms TypeScript, ${routed.toFixed(1)} ms routed; warm ${warmTs.toFixed(1)} ms TypeScript, ${warmRouted.toFixed(1)} ms routed`;
  if (routed > ts * (1 + TOLERANCE)) fail(`routed export is slower than the TypeScript's at ${n} objects: ${line}`);
  else console.log(`ok   ${line}`);
}

rmSync(SCRATCH, { recursive: true, force: true });
console.log(failures ? `${failures} check(s) FAILED` : "ok: the routed export agrees with the TypeScript and is not slower");
process.exit(failures ? 1 : 0);
