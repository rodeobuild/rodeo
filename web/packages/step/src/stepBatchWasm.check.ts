// Checks step.wasm's op 1 (../rust/src/batch.rs: one STEP batch's text side for readShapes) against stepBatch.ts's
// batchTextTs, to the bit, and readStep with the module against readStep without it. Run from web/:
//   npx tsx packages/step/src/stepBatchWasm.check.ts </dev/null
// The text side is compared on every public STEP sample whole and in batches of 1 MB (the samples over 1 MB), on the
// samples cut, made smaller and changed at random, and on made-up STEP texts with layers, placed solids, products and
// units. The whole read goes through occt for the small samples (whole and in batches of 300 KB) and the largest sample.
// Samples: STEP_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/step, recursively).
//
// The per-sample work (the text side of each public sample, and each whole read with the module and without) runs in
// STEP_CHECK_WORKERS worker processes (default 6), each with its own occt and step.wasm. Each comparison is the same one,
// its results come back in the order of the samples, and the made-up and mutated texts (one seeded random sequence) and
// every timing stay in the main thread, run one after another with nothing else running.

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { decodeLatin1, differ, HandedToTypeScript } from "@rodeo.build/format";
import { loadOcct } from "@rodeo.build/brep";
import { BATCH_BYTES, readStep, stepBodyTs, stepTextBytes } from "./read.ts";
import { batchTextTs, batchTextWasm, type BatchText } from "./stepBatch.ts";
import { wasm } from "./wasm.ts";

const wasmBytes = readFileSync(new URL("../step.wasm", import.meta.url));
const SAMPLES = process.env.STEP_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/step");
const WORKERS = Number(process.env.STEP_CHECK_WORKERS ?? 6);
const EXT = /\.(stp|step|stpz|stpZ|zip)$/i;
function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (EXT.test(name)) out.push(p);
  }
  return out;
}
const samples = walk(SAMPLES, []);
const sampleBytes = (f: string): Uint8Array => new Uint8Array(readFileSync(f));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- the text side: op 1 against batchTextTs ----------------------------------------------------------------------------

type Outcome = { ok: BatchText } | { error: string } | { trap: string } | { handed: string };
function run(f: () => BatchText): Outcome {
  try {
    return { ok: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: (e as Error).message };
  }
}

/** One comparison: handed to the TypeScript (`handed`), or the first difference ("" when the two agree). */
interface TextRow {
  handed: boolean;
  d: string;
}
/** op 1 on one batch against the TypeScript's. */
function textRow(input: Uint8Array, shapes: boolean): TextRow {
  const ts = run(() => batchTextTs(input, shapes));
  const rust = run(() => batchTextWasm(input, shapes));
  if ("handed" in rust) return { handed: true, d: "" };
  let d: string;
  if ("trap" in rust) d = `trap ${rust.trap}`;
  else if ("ok" in ts && "ok" in rust) d = differ(ts.ok, rust.ok);
  else if ("error" in ts && "error" in rust) d = ts.error === rust.error ? "" : `error "${rust.error}" is not "${ts.error}"`;
  else d = `${JSON.stringify(ts).slice(0, 120)} is not ${JSON.stringify(rust).slice(0, 120)}`;
  return { handed: false, d };
}

let compared = 0;
let handed = 0;
let textDiff = 0;
let firstDiff = "";
/** Counts one comparison, and reports its difference. */
function record(what: string, row: TextRow): void {
  compared++;
  if (row.handed) {
    handed++;
    return;
  }
  if (row.d) {
    textDiff++;
    if (!firstDiff) firstDiff = `${what}: ${row.d}`;
    console.log(`     text side differs: ${what}: ${row.d}`);
  }
}
function compareText(input: Uint8Array, shapes: boolean, what: string): void {
  record(what, textRow(input, shapes));
}

// the batches a whole read would give (stepBodyTs), at one size; each batch's text side is compared
function batchRows(bytes: Uint8Array, batch: number, what: string): { what: string; row: TextRow }[] {
  let body;
  try {
    body = stepBodyTs(bytes, batch);
  } catch {
    return []; // the file is refused before any text side (a zip with no or several STEP members): the same in both
  }
  return body.batches.map((b, i) => ({ what: `${what} batch ${i + 1} of ${body.batches.length}`, row: textRow(b, body.shapes !== null) }));
}

// ---- the whole reads through occt: readStep with the module and without, to the bit -----------------------------------

let occt: Awaited<ReturnType<typeof loadOcct>> | null = null;
const readWhole = async (b: Uint8Array, batch?: number): Promise<unknown> => {
  try {
    return await readStep(b, async () => occt!, batch === undefined ? {} : { batch });
  } catch (e) {
    return { error: (e as Error).message };
  }
};

/** The difference between readStep with the module and without on one sample ("" when they agree). */
async function wholeDiffOf(f: string, batch?: number): Promise<string> {
  const b = sampleBytes(f);
  await wasm.use(wasmBytes);
  const withModule = await readWhole(b, batch);
  await wasm.use(null);
  const without = await readWhole(new Uint8Array(sampleBytes(f)), batch);
  await wasm.use(wasmBytes);
  return differ(withModule, without) || "";
}

// ---- the worker processes: jobs in, results out, in the order given ------------------------------------------------------
// Each worker is this file run again as a child process (under tsx, as the parent runs it), so it resolves packages the
// same way the parent does.

type Job = { kind: "samples"; f: string } | { kind: "whole"; f: string; batch?: number };
type Result = { rows: { what: string; row: TextRow }[] } | { d: string };

/**
 * Runs each job in a worker process; the results come back in the order of the jobs. The biggest files go first (a
 * big read is the one that sets the time), so no worker waits on the last of them.
 */
function runJobs(jobs: Job[]): Promise<Result[]> {
  return new Promise((resolve, reject) => {
    const results = new Array<Result>(jobs.length);
    if (jobs.length === 0) return resolve(results);
    const order = jobs.map((_, i) => i).sort((a, b) => statSync(jobs[b]!.f).size - statSync(jobs[a]!.f).size);
    let next = 0;
    let done = 0;
    const children: ChildProcess[] = [];
    const stop = (): void => {
      for (const c of children) c.kill();
    };
    const feed = (c: ChildProcess): void => {
      const id = order[next++]!;
      c.stdin!.write(`${JSON.stringify({ id, job: jobs[id] })}\n`);
    };
    for (let k = 0; k < Math.min(WORKERS, jobs.length); k++) {
      const c = spawn(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url)], {
        env: { ...process.env, STEP_CHECK_WORKER: "1" },
        stdio: ["pipe", "pipe", "inherit"],
      });
      children.push(c);
      createInterface({ input: c.stdout! }).on("line", (line) => {
        const { id, result } = JSON.parse(line) as { id: number; result: Result };
        results[id] = result;
        done++;
        if (done === jobs.length) {
          stop();
          resolve(results);
        } else if (next < jobs.length) feed(c);
      });
      c.on("error", (e) => {
        stop();
        reject(e);
      });
      c.on("exit", (code) => {
        if (done < jobs.length) {
          stop();
          reject(new Error(`a worker exited (${code}) with ${jobs.length - done} jobs left`));
        }
      });
      feed(c);
    }
  });
}

/** A worker process: its own module (and occt, for the whole reads), one job at a time. */
async function serve(): Promise<void> {
  console.log = console.error; // stdout carries the results only
  await wasm.use(wasmBytes);
  let queue: Promise<void> = Promise.resolve();
  createInterface({ input: process.stdin }).on("line", (line) => {
    queue = queue.then(async () => {
      const { id, job } = JSON.parse(line) as { id: number; job: Job };
      let result: Result;
      if (job.kind === "samples") {
        const rows: { what: string; row: TextRow }[] = batchRows(sampleBytes(job.f), BATCH_BYTES, job.f);
        if (statSync(job.f).size > 1_000_000) rows.push(...batchRows(sampleBytes(job.f), 1_000_000, `${job.f} (1 MB batches)`));
        result = { rows };
      } else {
        occt ??= await loadOcct();
        result = { d: await wholeDiffOf(job.f, job.batch) };
      }
      process.stdout.write(`${JSON.stringify({ id, result })}\n`);
    });
  });
}

async function main(): Promise<void> {
  await wasm.use(wasmBytes);
  check(wasm.inUse(), `step.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

  // ---- the text side: op 1 against batchTextTs, on the public samples (whole, and in batches of 1 MB) -------------------

  // the public samples' text sides and the whole reads (below) are all jobs for the worker processes, run together
  const t0 = performance.now();
  const smallWhole = samples.filter((f) => statSync(f).size < 1_000_000 && !/\.zip$/i.test(f));
  const batched = samples.filter((f) => statSync(f).size >= 1_000_000 && statSync(f).size < 2_000_000 && !/\.zip$/i.test(f));
  const wholeJobs: Job[] = [
    ...smallWhole.map((f): Job => ({ kind: "whole", f })),
    ...batched.map((f): Job => ({ kind: "whole", f, batch: 300_000 })),
  ];
  const pooled = await runJobs([...samples.map((f): Job => ({ kind: "samples", f })), ...wholeJobs]);
  const sampleResults = pooled.slice(0, samples.length) as { rows: { what: string; row: TextRow }[] }[];
  const wholeResults = pooled.slice(samples.length);
  console.log(`     samples and whole reads in ${((performance.now() - t0) / 1000).toFixed(1)} s (${WORKERS} worker processes)`);
  for (const { rows } of sampleResults) for (const { what, row } of rows) record(what, row);
  check(textDiff === 0, `op 1 on ${compared} batches of ${samples.length} public samples, whole and in 1 MB batches: the text side to the bit (${textDiff} differ, ${handed} handed to the TypeScript)`);

  // ---- cut, lengthened and changed samples -----------------------------------------------------------------------------

  type Rng = () => number;
  function mulberry32(seed: number): Rng {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rng = mulberry32(20261209);
  const int = (lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

  /** A mutant of a text: cut short, its lines dropped, doubled or joined, or digits and letters changed. */
  function mutate(text: string): string {
    const k = int(0, 4);
    if (k === 0) return text.slice(0, int(1, text.length));
    const lines = text.split("\n");
    if (k === 1) return lines.filter(() => rng() > 0.05).join("\n");
    if (k === 2) return lines.flatMap((l) => (rng() < 0.03 ? [l, l] : [l])).join("\n");
    if (k === 3) return text.replace(/\d/g, (c) => (rng() < 0.01 ? String((+c + 1) % 10) : c));
    return text.replace(/#(\d+)/g, (m, n) => (rng() < 0.02 ? `#${int(1, Number(n) + 3)}` : m));
  }

  const small = samples.filter((f) => statSync(f).size < 2_000_000 && !/\.zip$/i.test(f));
  let mutants = 0;
  for (const f of small) {
    const text = decodeLatin1(sampleBytes(f));
    for (let m = 0; m < 6; m++) {
      const cut = mutate(text);
      const input = new Uint8Array(Buffer.from(cut, "latin1"));
      mutants++;
      compareText(input, false, `${f} mutant ${m}`);
      compareText(input, true, `${f} mutant ${m} (layers read for shapes)`);
    }
  }
  check(textDiff === 0, `op 1 on ${mutants} cut and changed mutants of ${small.length} samples, with and without the shapes flag (${textDiff} differ in all)`);

  // ---- made-up texts: layers, products, solids on layers, units --------------------------------------------------------

  const NAMES = ["Part", "Hole", "", "constructor", "__proto__", "P 1", "Plate ''A''", "toString"];
  const LAYERS = ["A", "B", "Hidden", "", "x''y", "Layer 1"];
  const CNUM = ["0", "1", "-2.5", "1.E3", "0.0254", "-0", "12345.678"];
  function madeUp(): string {
    const out: string[] = [];
    let n = 1;
    const id = (): string => `#${n++}`;
    const ctx = id();
    const unit = id();
    const units = ["SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT(.CENTI.,.METRE.)", "SI_UNIT($,.METRE.)", "SI_UNIT(.MILLI.,.METRE.)"];
    out.push(`${unit}=(LENGTH_UNIT() NAMED_UNIT(*) ${units[int(0, units.length - 1)]});`);
    out.push(`${ctx}=( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((${unit})) REPRESENTATION_CONTEXT('','') );`);
    const layerItems = new Map<string, string[]>();
    const count = int(1, 5);
    for (let p = 0; p < count; p++) {
      const name = NAMES[int(0, NAMES.length - 1)] as string;
      const prod = id();
      const pdf = id();
      const pd = id();
      const pds = id();
      out.push(`${prod}=PRODUCT('${name}','${name}','',());`);
      out.push(`${pdf}=PRODUCT_DEFINITION_FORMATION('','',${prod});`);
      out.push(`${pd}=PRODUCT_DEFINITION('','',${pdf},$);`);
      out.push(`${pds}=PRODUCT_DEFINITION_SHAPE('','',${pd});`);
      const items: string[] = [];
      for (let s = 0; s < int(1, 3); s++) {
        const v1 = id();
        const v2 = id();
        const p1 = id();
        const p2 = id();
        const solid = id();
        const at = (): string => `(${CNUM[int(0, CNUM.length - 1)]},${CNUM[int(0, CNUM.length - 1)]},${CNUM[int(0, CNUM.length - 1)]})`;
        out.push(`${p1}=CARTESIAN_POINT('',${at()});`);
        out.push(`${p2}=CARTESIAN_POINT('',${at()});`);
        out.push(`${v1}=VERTEX_POINT('',${p1});`);
        out.push(`${v2}=VERTEX_POINT('',${p2});`);
        out.push(`${solid}=MANIFOLD_SOLID_BREP('',${v1},${v2});`);
        items.push(solid);
        if (rng() < 0.7) {
          const layer = LAYERS[int(0, LAYERS.length - 1)] as string;
          layerItems.set(layer, [...(layerItems.get(layer) ?? []), solid]);
        }
      }
      const rep = id();
      out.push(`${rep}=SHAPE_REPRESENTATION('',(${items.join(",")}),${ctx});`);
      out.push(`${id()}=SHAPE_DEFINITION_REPRESENTATION(${pds},${rep});`);
    }
    for (const [layer, items] of layerItems) out.push(`${id()}=PRESENTATION_LAYER_ASSIGNMENT('${layer.replace(/'/g, "''")}','',(${items.join(",")}));`);
    return `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AP214_AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 4 }'));\nENDSEC;\nDATA;\n${out.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
  }
  const madeUpCount = 300;
  for (let i = 0; i < madeUpCount; i++) {
    const text = madeUp();
    const input = new Uint8Array(Buffer.from(text, "latin1"));
    compareText(input, false, `made-up ${i}`);
    compareText(input, true, `made-up ${i} (layers read for shapes)`);
    if (i % 3 === 0) {
      const cut = mutate(text);
      compareText(new Uint8Array(Buffer.from(cut, "latin1")), i % 2 === 0, `made-up ${i} mutant`);
    }
  }
  check(textDiff === 0, `op 1 on ${madeUpCount} made-up layered texts (products, placed solids, units, layer names with quotes), and their mutants (${textDiff} differ in all)`);
  if (textDiff > 0) console.log(`first difference: ${firstDiff}`);

  // ---- the whole reads through occt: readStep with the module and without, to the bit (in the workers) -----------------

  let wholeDiff = 0;
  let wholeCount = 0;
  wholeResults.forEach((result, i) => {
    const job = wholeJobs[i]!;
    wholeCount++;
    const d = "d" in result ? result.d : "";
    if (d) {
      wholeDiff++;
      console.log(`     readStep differs: ${job.f}${job.kind === "whole" && job.batch ? ` (batches of ${job.batch})` : ""}: ${d}`);
    }
  });
  check(wholeDiff === 0, `readStep through occt, with the module and without, on ${wholeCount} public samples (${smallWhole.length} whole, ${batched.length} in 300 KB batches; ${wholeDiff} differ)`);

  // ---- timings: the text side and the whole read on the largest sample (main thread, nothing else running) -------------

  occt = await loadOcct();
  const largest = [...samples].filter((f) => !/\.zip$/i.test(f)).sort((a, b) => statSync(b).size - statSync(a).size)[0] as string;
  const big = stepTextBytes(sampleBytes(largest));
  const bigBatches = stepBodyTs(sampleBytes(largest), BATCH_BYTES);
  const time = (label: string, f: () => unknown, reps = 3): number => {
    f();
    let best = Infinity;
    for (let i = 0; i < reps; i++) {
      const t = performance.now();
      f();
      best = Math.min(best, performance.now() - t);
    }
    console.log(`time ${label}: ${best.toFixed(0)} ms (best of ${reps})`);
    return best;
  };
  console.log(`largest sample ${largest} (${(big.length / 1e6).toFixed(1)} MB, ${bigBatches.batches.length} batch(es))`);
  for (const [i, b] of bigBatches.batches.entries()) {
    const shapes = bigBatches.shapes !== null;
    time(`text side TS, batch ${i + 1}`, () => batchTextTs(b, shapes));
    time(`text side op 1, batch ${i + 1}`, () => batchTextWasm(b, shapes));
  }
  // the whole read is awaited (readStep is async): each side once warm, then timed
  const timeWhole = async (label: string): Promise<void> => {
    await readWhole(sampleBytes(largest));
    const t = performance.now();
    const got = await readWhole(sampleBytes(largest));
    const ms = performance.now() - t;
    const error = got !== null && typeof got === "object" && "error" in got ? ` (refused: ${String(got.error)})` : "";
    console.log(`time ${label}: ${ms.toFixed(0)} ms${error}`);
  };
  await wasm.use(wasmBytes);
  await timeWhole("whole read through occt, module");
  await wasm.use(null);
  await timeWhole("whole read through occt, TypeScript");
  await wasm.use(wasmBytes);

  console.log(failures === 0 ? "all checks pass" : `${failures} check(s) FAILED`);
  if (failures > 0) process.exitCode = 1;
}

if (process.env.STEP_CHECK_WORKER === "1") await serve();
else await main();
