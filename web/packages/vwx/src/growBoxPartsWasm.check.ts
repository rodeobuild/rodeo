// Checks growBoxParts (op 1430, rust/src/small_logic.rs) against growBoxPartsTs: seeded nodes of parts (flat faces), each part
// with 0 to 4 faces of 3 to 5 corners, points as Float64Array or plain numbers, a box given or not, with NaN, infinite and
// negative-zero points, face starts that are unsigned or not, starts past a part's points (which the module hands over),
// and parts that are empty. Each case: the module's answer (wasm.strict, so a hand-off throws and is counted) against the
// TypeScript body, and the routed growBoxParts against the same. Then the time of both sides on 2,000 made-up boxes (best of
// three, warm). Run from web/: node --expose-gc --import tsx packages/vwx/src/growBoxPartsWasm.check.ts </dev/null
// (GROW_ROUNDS, default 3,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { growBoxInput, growBoxParts, growBoxPartsTs, growBoxFacesTs } from "./edit.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.GROW_ROUNDS ?? 3000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0, unbatchable: 0 };

const rnd = rng(1430);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, -0, 1, -1, 2.5, 1e300, -1e300, 1e-300, Number.NaN, Infinity, -Infinity, 0.1, 3];

function coord(): number {
  return rnd() < 0.5 ? pick(COORDS) : (rnd() - 0.5) * 2000;
}

interface Part {
  xyz: Float64Array | number[];
  starts: Uint32Array | number[];
}

function randomPart(): Part {
  const faces = Math.floor(rnd() * 5);
  const xyz: number[] = [];
  const starts: number[] = [0];
  for (let f = 0; f < faces; f++) {
    const corners = 3 + Math.floor(rnd() * 3);
    for (let c = 0; c < corners * 3; c++) xyz.push(coord());
    starts.push(xyz.length);
  }
  // sometimes a start points past the points (the module hands over), or the list is cut short or not sorted
  const roll = rnd();
  if (roll < 0.03 && starts.length > 1) starts[starts.length - 1] = xyz.length + 3;
  else if (roll < 0.05) starts.push(xyz.length + 100);
  else if (roll < 0.06 && starts.length > 2) starts.reverse();
  else if (roll < 0.07) starts.splice(0, starts.length, Math.max(0, xyz.length - 1));
  const xyzOut: Float64Array | number[] = rnd() < 0.7 ? Float64Array.from(xyz) : xyz;
  const startsOut: Uint32Array | number[] = rnd() < 0.8 ? Uint32Array.from(starts.map((v) => Math.max(0, v))) : starts;
  return { xyz: xyzOut, starts: startsOut };
}

function randomNode(): Part[] {
  const n = Math.floor(rnd() * 7);
  const out: Part[] = [];
  for (let i = 0; i < n; i++) out.push(randomPart());
  return out;
}

function randomBox(): number[] | null {
  if (rnd() < 0.5) return null;
  const b: number[] = [];
  for (let k = 0; k < 6; k++) b.push(coord());
  return b;
}

function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || a === undefined || b === undefined) return a === b;
  const x = a as number[];
  const y = b as number[];
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
  return true;
}

function show(v: unknown): string {
  return v === null ? "null" : `[${Array.from(v as number[]).join(", ")}]`;
}

// the per-part loop, as the editor did it before (growBoxFacesTs for each part): the oracle the batch must equal
function perPart(box: number[] | null, parts: readonly Part[]): readonly number[] | null {
  let b: readonly number[] | null = box;
  for (const p of parts) b = growBoxFacesTs(b, p as never);
  return b;
}

for (let round = 0; round < ROUNDS; round++) {
  const parts = randomNode();
  const box = randomBox();
  const label = `round ${round} (${parts.length} parts)`;
  const want = growBoxPartsTs(box, parts as never);
  const oracle = perPart(box, parts);
  if (!same(want, oracle)) {
    failures++;
    shown.push(`${label}: growBoxPartsTs is not the per-part loop`);
    continue;
  }
  if (want !== null) counts.nonEmpty++;
  const routed = growBoxParts(box, parts as never);
  if (!same(routed, want)) {
    failures++;
    shown.push(`${label}: routed growBoxParts ${show(routed)} against TypeScript ${show(want)}`);
  }
  const input = growBoxInput(parts as never);
  if (!input) {
    counts.unbatchable++;
    continue;
  }
  let got: unknown;
  try {
    got = wasm.strict(1430, [box, input.xyz, input.starts, input.xyzAt, input.startsAt]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      continue;
    }
    failures++;
    shown.push(`${label}: the module threw (${(e as Error).message})`);
    continue;
  }
  counts.compared++;
  if (!same(got, want)) {
    failures++;
    shown.push(`${label}: module ${show(got)} against TypeScript ${show(want)}`);
  }
}

// timing: 2,000 made-up boxes in one node, warm, best of three
function boxPart(x: number): Part {
  const xs: number[] = [];
  const faceStarts = [0];
  for (let f = 0; f < 6; f++) {
    for (let c = 0; c < 4; c++) {
      xs.push(x + ((f + c) % 2), (f % 3) * 1.5 + (c % 2), -c);
    }
    faceStarts.push(xs.length);
  }
  return { xyz: Float64Array.from(xs), starts: Uint32Array.from(faceStarts) };
}
const timed = Array.from({ length: 2000 }, (_, i) => boxPart(i * 3));
function best(run: () => unknown): number {
  let m = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    run();
    m = Math.min(m, performance.now() - t0);
  }
  return m;
}
const tsMs = best(() => growBoxPartsTs(null, timed as never));
const perPartMs = best(() => perPart(null, timed));
const wasmMs = best(() => growBoxParts(null, timed as never));
if (!same(growBoxParts(null, timed as never), growBoxPartsTs(null, timed as never))) {
  failures++;
  shown.push("timing node: the routed box differs from the TypeScript box");
}

console.log(`cases ${ROUNDS}: compared ${counts.compared}, handed over ${counts.handedOver}, unbatchable ${counts.unbatchable}, nonEmpty ${counts.nonEmpty}`);
console.log(`2,000 boxes, best of 3 warm: per-part TypeScript ${perPartMs.toFixed(2)} ms, batched TypeScript ${tsMs.toFixed(2)} ms, module (batched) ${wasmMs.toFixed(2)} ms`);
for (const s of shown.slice(0, 10)) console.log("FAIL", s);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
