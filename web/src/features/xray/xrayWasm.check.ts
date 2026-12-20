// Checks File X-ray's analysis in Rust (vwx's xray.rs, op 1136, reached through Model.heldXray) against analyse.ts's body,
// to the bit and in key order, on drawings held in the module. Every drawing is analysed twice: with the module's answer
// (its held read, which must not hand over) and with the TypeScript body (heldXray stubbed to null). Parts: (1) every
// public sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; .vwx and .sta) and blank
// drawings in mm and in feet and inches; (2) made-up drawings with seeded random edits through the session, compared after
// each, with the file's size given both as bytes and as a number; (3) timings, best of five, TypeScript against the module,
// on the largest public sample and on a made-up drawing of VWX_BIG objects.
// Run from web/: perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx src/features/xray/xrayWasm.check.ts </dev/null

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "../../../packages/vwx/src/blank.ts";
import { openVwx } from "../../../packages/vwx/src/index.ts";
import type { Model } from "../../../packages/vwx/src/model.ts";
import type { EditSession } from "../../../packages/vwx/src/types.ts";
import { madeUp, randomEdit, rng } from "../../../packages/vwx/src/vwxViewports.fixtures.ts";
import { wasm } from "../../../packages/vwx/src/wasm.ts";
import { analyse } from "./analyse.ts";

await wasm.use(readFileSync(new URL("../../../packages/vwx/vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const BIG = Number(process.env.VWX_BIG ?? 200000);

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
const fail = (what: string, detail: string): void => {
  failures++;
  if (shown.length < 30) shown.push(`${what}: ${detail}`);
};
const counts = { drawings: 0, edits: 0, routed: 0, handed: 0, findings: 0, items: 0, byteSizes: 0, numberSizes: 0 };

type Hookable = { heldXray: Model["heldXray"] };

/** The analysis of `m` both ways: the module's (its held read, must not hand over) and the TypeScript body's. */
async function both(m: Model, file: Uint8Array | number): Promise<{ module: unknown; ts: unknown; handed: boolean }> {
  const inst = m as unknown as Hookable;
  const routed = m.heldXray.bind(m);
  let answer: unknown = undefined;
  inst.heldXray = (...args) => {
    answer = routed(...args);
    return answer;
  };
  let moduleReport: unknown;
  try {
    moduleReport = await analyse(m, file);
  } finally {
    inst.heldXray = () => null;
  }
  const tsReport = await analyse(m, file);
  delete (inst as unknown as { heldXray?: unknown }).heldXray;
  return { module: moduleReport, ts: tsReport, handed: answer === null || answer === undefined };
}

/** Compares analyse's two answers on one drawing with the file given as `file`. */
async function compare(label: string, m: Model, file: Uint8Array | number): Promise<void> {
  if (!m.heldMirror()) {
    fail(label, "not held");
    return;
  }
  counts.drawings++;
  const r = await both(m, file);
  if (r.handed) {
    counts.handed++;
    fail(label, "handed over to the TypeScript (the module answered null)");
    return;
  }
  counts.routed++;
  const rep = r.ts as { findings: unknown[]; categories: { items: unknown[] }[] };
  counts.findings += rep.findings.length;
  for (const c of rep.categories) counts.items += c.items.length;
  const d = differ(r.module, r.ts);
  if (d) fail(label, d);
}

async function editsCheck(label: string, s: EditSession, seed: number, count: number): Promise<void> {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    let what: string;
    try {
      what = randomEdit(s, r);
    } catch (e) {
      what = `refused (${(e as Error).message.slice(0, 40)})`;
    }
    counts.edits++;
    await compare(`${label} edit ${i} (${what})`, s.doc as Model, (s.doc as Model).toBytes());
  }
}

const t0 = performance.now();

// (1) the public samples and blank drawings
const samples = walk(sampleDir);
let largest: { path: string; size: number } | null = null;
for (const p of samples) {
  const bytes = new Uint8Array(readFileSync(p));
  if (!largest || bytes.length > largest.size) largest = { path: p, size: bytes.length };
  let s: EditSession;
  try {
    s = openVwx(bytes, p.split("/").pop()!);
  } catch (e) {
    console.log(`skip ${p.slice(sampleDir.length + 1)}: ${(e as Error).message.slice(0, 80)}`);
    continue;
  }
  const name = p.slice(sampleDir.length + 1);
  await compare(name, s.doc as Model, bytes);
  await compare(`${name} (size only)`, s.doc as Model, bytes.length);
  counts.byteSizes++;
  await editsCheck(name, s, 11, 6);
}
for (const units of ["mm", "ftin"] as const) {
  const bytes = blankDrawing(units);
  const s = openVwx(bytes, `blank-${units}.vwx`);
  await compare(`blank ${units}`, s.doc as Model, bytes);
  await compare(`blank ${units} (size only)`, s.doc as Model, bytes.length);
  await editsCheck(`blank ${units}`, s, 5, 12);
}
console.log(`samples: ${samples.length}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// (2) made-up drawings, then seeded edits on them
for (let seed = 1; seed <= 8; seed++) {
  const s = madeUp(seed, 200 + seed * 50, 1 + (seed % 3), 1 + (seed % 4));
  const m = s.doc as Model;
  await compare(`made-up ${seed}`, m, m.toBytes());
  await compare(`made-up ${seed} (size only)`, m, 123456 + seed);
  await editsCheck(`made-up ${seed}`, s, 100 + seed, 10);
}
console.log(`made-up drawings and edits: ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(
  `compared: ${counts.drawings} drawings (${counts.routed} answered by the module, ${counts.handed} handed over), ${counts.edits} edits, ` +
    `${counts.findings} findings, ${counts.items} items`,
);
if (counts.routed === 0) fail("coverage", "no drawing answered by the module");

/** The best of `runs` runs of an async read, in ms. */
async function bestAsync(runs: number, f: () => Promise<unknown>): Promise<number> {
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    await f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}

async function timing(label: string, bytes: Uint8Array, m: Model): Promise<void> {
  const inst = m as unknown as Hookable;
  const routed = m.heldXray.bind(m);
  const tsCold = await bestAsync(5, async () => {
    inst.heldXray = () => null;
    await analyse(m, bytes);
  });
  inst.heldXray = routed;
  const modWarm = await bestAsync(5, () => analyse(m, bytes));
  delete (inst as unknown as { heldXray?: unknown }).heldXray;
  console.log(`| ${label} | ${m.recs.length} records | ${tsCold.toFixed(1)} | ${modWarm.toFixed(1)} |`);
}
console.log("| drawing | records | TS ms | module ms |");
console.log("|---|---|---|---|");
if (largest) {
  const bytes = new Uint8Array(readFileSync(largest.path));
  const s = openVwx(bytes, "largest.vwx");
  await timing(largest.path.split("/").pop()!, bytes, s.doc as Model);
}
{
  const s = madeUp(7, BIG, 4, 6);
  const m = s.doc as Model;
  await timing(`made-up, ${BIG} objects`, m.toBytes(), m);
}

if (failures) {
  console.log(shown.join("\n"));
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log(`all xray checks pass, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
