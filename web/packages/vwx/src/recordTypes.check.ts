// Checks records.ts's types by chunk (chunkTypes) and the scans that read it (findRecOfType, filterRecsOfType) against the
// per-record answers (`r.type`, list.find, list.filter) to the bit: on blank drawings and on the public vwx samples
// (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, the 15 MB-class floor plan and smaller), after
// random edit sequences (Chunked.spliceRuns with new records added and removed) and random type changes (a type byte
// written and rekey()ed, which must bump the cache). Every position of every list is compared; every scan is compared
// with its naive form for each type present and some absent ones. Also timed: a scan of every type, naive against the
// types by chunk, on the largest sample read here.
//   npx tsx packages/vwx/src/recordTypes.check.ts </dev/null   (from web/)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { Rec, filterRecsIf, filterRecsOfType, findRecIf, findRecOfType, chunkTypes } from "./records.ts";
import type { Chunked } from "./chunked.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const EDIT_RUNS = Number(process.env.VWX_TYPE_RUNS ?? 40);
const EDIT_STEPS = Number(process.env.VWX_TYPE_STEPS ?? 30);
const MAX_SAMPLE_BYTES = Number(process.env.VWX_TYPE_MAX_BYTES ?? 20_000_000);

let failures = 0;
let listsCompared = 0;
let positions = 0;
let scans = 0;
let mutations = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 40) shown.push(`${what}: ${detail}`);
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.vwx$/i.test(name)) out.push(p);
  }
  return out;
}

/** A small seeded generator, so a failure names a run that can be repeated. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Every position of `list` against its record, as chunkTypes gives them. */
function compareTypes(list: Chunked<Rec>, tag: string): void {
  listsCompared++;
  const types = list.chunkArrays().flatMap((c) => {
    const { types, has } = chunkTypes(c);
    for (let t = 0; t < 256; t++) if (types.includes(t) !== !!(has[t >>> 5] & (1 << (t & 31)))) fail(tag, `type ${t}: its bit is wrong`);
    return [...types];
  });
  if (types.length !== list.length) return fail(tag, `length ${types.length} against ${list.length}`);
  for (let i = 0; i < list.length; i++) {
    positions++;
    const want = list.get(i)!.type;
    if (types[i] !== want) {
      fail(tag, `position ${i}: flat ${types[i]} against ${want}`);
      return;
    }
  }
}

/** Scans by each type present (and two absent ones) against list.find and list.filter, with a predicate on nameIndex. */
function compareScans(list: Chunked<Rec>, tag: string, rand: () => number): void {
  const present = new Set<number>();
  for (let i = 0; i < list.length; i++) present.add(list.get(i)!.type);
  const kinds = [...present, 254, 255];
  for (const type of kinds) {
    for (const mod of [0, 1, 2]) {
      scans++;
      const pred = mod === 0 ? undefined : (r: Rec) => r.nameIndex % mod === 0;
      const naive = list.find((r) => r.type === type && (!pred || pred(r)));
      const flat = findRecOfType(list, type, pred);
      if (naive !== flat) fail(`${tag} find`, `type ${type} mod ${mod}: differs`);
      const naiveAll = list.filter((r) => r.type === type && (!pred || pred(r)));
      const flatAll = filterRecsOfType(list, type, pred);
      if (naiveAll.length !== flatAll.length || naiveAll.some((r, k) => r !== flatAll[k])) {
        fail(`${tag} filter`, `type ${type} mod ${mod}: ${naiveAll.length} against ${flatAll.length}`);
      }
    }
  }
  // type sets (findRecIf, filterRecsIf): each present type with the next kind, and "not this type", against list.find/filter
  for (let k = 0; k < kinds.length; k++) {
    const a = kinds[k]!;
    const b = kinds[(k + 1) % kinds.length]!;
    for (const isType of [(t: number) => t === a || t === b, (t: number) => t !== a]) {
      scans++;
      const pred = (r: Rec) => r.nameIndex % 2 === 0;
      const naive = list.find((r) => isType(r.type) && pred(r));
      if (naive !== findRecIf(list, isType, pred)) fail(`${tag} findIf`, `types ${a},${b}: differs`);
      const naiveAll = list.filter((r) => isType(r.type));
      const flatAll = filterRecsIf(list, isType);
      if (naiveAll.length !== flatAll.length || naiveAll.some((r, j) => r !== flatAll[j])) {
        fail(`${tag} filterIf`, `types ${a},${b}: ${naiveAll.length} against ${flatAll.length}`);
      }
    }
  }
  // a random predicate that is false everywhere must find nothing on a type that is present
  const any = [...present][Math.floor(rand() * present.size)];
  if (any !== undefined && findRecOfType(list, any, () => false) !== undefined) fail(`${tag} find`, "a false predicate found a record");
}

/** A random edit: runs that delete and add records (added records are new Recs of copies of others' bytes). */
function randomEdit(list: Chunked<Rec>, rand: () => number): Chunked<Rec> {
  const runs: { start: number; del: number; add: Rec[] }[] = [];
  const n = list.length;
  let at = 0;
  const count = 1 + Math.floor(rand() * 4);
  for (let k = 0; k < count && at < n; k++) {
    const start = at + Math.floor(rand() * Math.max(1, (n - at) / (count - k + 1)));
    if (start >= n) break;
    const del = Math.min(n - start, Math.floor(rand() * 3));
    const add: Rec[] = [];
    const adds = Math.floor(rand() * 3);
    for (let a = 0; a < adds; a++) {
      const src = list.get(Math.floor(rand() * n))!;
      add.push(new Rec(src.data.slice()));
    }
    runs.push({ start, del, add });
    at = start + del + 1;
  }
  return runs.length ? list.spliceRuns(runs) : list;
}

/** A type change: a random record's type byte written and rekeyed. Returns the record (its lists keep it). */
function mutateType(list: Chunked<Rec>, rand: () => number): void {
  if (list.length === 0) return;
  const r = list.get(Math.floor(rand() * list.length))!;
  const next = Math.floor(rand() * 256);
  r.data[0x19] = next;
  r.rekey();
  mutations++;
}

async function main(): Promise<void> {
  // 1. blank drawings and random edit sequences
  for (const units of ["mm", "ftin"] as const) {
    const base = (openVwx(blankDrawing(units), `blank-${units}.vwx`).doc as Model).recChunks;
    const rand = rng(units.length * 7919 + 1);
    let list = base;
    for (let run = 0; run < EDIT_RUNS; run++) {
      list = base;
      for (let step = 0; step < EDIT_STEPS; step++) {
        list = randomEdit(list, rand);
        compareTypes(list, `blank ${units} run ${run} step ${step}`);
        if (step % 5 === 0) compareScans(list, `blank ${units} run ${run} step ${step}`, rand);
        if (rand() < 0.3) {
          mutateType(list, rand);
          compareTypes(list, `blank ${units} run ${run} step ${step} after type change`);
        }
      }
    }
  }

  // 2. the public samples (each opened, read as its list, then edited the same way)
  const samples = walk(sampleDir).filter((p) => statSync(p).size <= MAX_SAMPLE_BYTES).sort();
  let sampleCount = 0;
  for (const p of samples) {
    let model: Model;
    try {
      model = openVwx(new Uint8Array(readFileSync(p)), p.split("/").pop()!).doc as Model;
    } catch {
      continue;
    }
    sampleCount++;
    const rand = rng(sampleCount * 104729 + 3);
    const base = model.recChunks;
    compareTypes(base, `sample ${p.split("/").pop()} as read`);
    compareScans(base, `sample ${p.split("/").pop()} as read`, rand);
    let list = base;
    for (let step = 0; step < EDIT_STEPS; step++) {
      list = randomEdit(list, rand);
      compareTypes(list, `sample ${p.split("/").pop()} step ${step}`);
      if (step % 10 === 0) compareScans(list, `sample ${p.split("/").pop()} step ${step}`, rand);
      mutateType(list, rand);
      compareTypes(list, `sample ${p.split("/").pop()} step ${step} after type change`);
    }
  }

  // 3. timing: a scan of every present type, naive against the flat array, on the largest sample read here
  let big: Chunked<Rec> | null = null;
  let bigPath = "";
  for (const p of samples) {
    if (statSync(p).size > MAX_SAMPLE_BYTES) continue;
    if (!bigPath || statSync(p).size > statSync(bigPath).size) bigPath = p;
  }
  if (bigPath) big = (openVwx(new Uint8Array(readFileSync(bigPath)), "big.vwx").doc as Model).recChunks;
  if (big) {
    const present = new Set<number>();
    for (const c of big.chunkArrays()) for (const r of c) present.add(r.type);
    const types = [...present];
    const timeIt = (f: () => void) => {
      let best = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        f();
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    const naive = timeIt(() => {
      for (const t of types) big!.filter((r) => r.type === t);
    });
    const flat = timeIt(() => {
      for (const t of types) filterRecsOfType(big!, t);
    });
    console.log(`timing on ${bigPath.split("/").pop()} (${big.length} records, ${types.length} types, best of 3): ` +
      `filter by type naive ${naive.toFixed(2)} ms, by chunk ${flat.toFixed(2)} ms`);
  }

  console.log(`samples read: ${sampleCount}; lists compared: ${listsCompared}; positions compared: ${positions}; ` +
    `scans compared: ${scans}; type changes: ${mutations}; differences: ${failures}`);
  for (const s of shown) console.log("  " + s);
  if (failures) process.exitCode = 1;
}

await main();
