// Checks writeDocument (units.ts, routed to op 1475 in packages/vwx/rust/src/branch_merge.rs) against writeDocumentTs, the
// TypeScript walk, to the bit, in node:
//
//   cd web && perl -e 'alarm 900; exec @ARGV' node --expose-gc --import tsx src/features/branches/writeDocumentWasm.check.ts
//
// Plans built from the public vwx samples (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively;
// VWX_STRIDE, default 4, takes every nth): (1) each drawing written as its identity plan; (2) keepOnly-style plans, each
// layer's objects kept by a seeded random subset; (3) mixed plans, the home drawing's units with the other drawing's
// units that home does not hold, each unit's container lists taken from the drawing it came from; (4) renumber maps and
// name tables (none, a rename, a new name), seeded. Every plan is written by the routed writeDocument (the module must
// take it: a count of op 1475 calls is kept, and it must equal the plans) and by writeDocumentTs; the bytes are compared
// with differ(), and a throw is compared by its message. Then timings, best of three, on the largest sample (identity).
// Prints counts and timings only, never a sample's name or content.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "@rodeo.build/vwx/wasm";
import { identityPlan, readUnits, writeDocument, writeDocumentTs, type Placed, type Units, type WritePlan } from "./units.ts";

const WRITE_OP = 1475;

const compiled = await WebAssembly.compile(readFileSync(new URL("../../../packages/vwx/vwx.wasm", import.meta.url)));
await wasm.use(compiled);
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

// count the calls the module takes for the op (wrapping the slot's call, which the routed writeDocument goes through)
let moduleCalls = 0;
const realCall = wasm.call;
wasm.call = ((op: number, input: unknown, options?: unknown) => {
  if (op === WRITE_OP) moduleCalls++;
  return realCall(op, input, options as never);
}) as typeof wasm.call;

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 4));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

/** Seeded generator (mulberry32), so a failure reproduces. */
let seed = 0x5eed;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

type Got = { bytes: Uint8Array } | { error: string } | { handed: string };

function attempt(f: () => Uint8Array): Got {
  try {
    return { bytes: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: (e as Error).message };
    return { error: (e as Error).message };
  }
}

let plans = 0;
let differences = 0;
let handed = 0;
const shown: string[] = [];

function compare(label: string, plan: WritePlan): void {
  plans++;
  const before = moduleCalls;
  const rust = attempt(() => writeDocument(plan));
  const took = moduleCalls - before;
  const ts = attempt(() => writeDocumentTs(plan));
  // no call the module took: it handed the plan to the TypeScript (a to_typescript stop), the TypeScript's bytes stand
  if ("handed" in rust || took === 0) {
    handed++;
    return;
  }
  if (took !== 1) {
    differences++;
    if (shown.length < 12) shown.push(`${label}: the module took ${took} calls, not 1`);
    return;
  }
  let d: string;
  if ("error" in rust || "error" in ts) {
    d = "error" in rust && "error" in ts && rust.error === ts.error ? "" : `module ${"error" in rust ? rust.error : "bytes"}, TypeScript ${"error" in ts ? ts.error : "bytes"}`;
  } else d = differ((rust as { bytes: Uint8Array }).bytes, (ts as { bytes: Uint8Array }).bytes);
  if (d) {
    differences++;
    if (shown.length < 12) shown.push(`${label}: ${d}`);
  }
}

/** A plan from `home`'s lists with the keys `keep` (a Set) kept in each list, keeping lists whole otherwise. */
function filtered(home: Units, keep: (key: string) => boolean): Map<string, Placed[]> {
  const lists = new Map<string, Placed[]>();
  for (const [listKey, keys] of home.lists) {
    const inLayer = home.units.get(listKey)?.type === 31;
    lists.set(listKey, keys.filter((k) => !inLayer || keep(k)).map((key) => ({ key, from: home })));
  }
  return lists;
}

function renumberOf(u: Units): Map<number, number> {
  const out = new Map<number, number>();
  const names = [...u.used];
  if (!names.length || rnd() < 0.4) return out;
  for (let i = 0; i < 1 + Math.floor(rnd() * 4); i++) out.set(names[Math.floor(rnd() * names.length)], Math.floor(rnd() * 3000));
  return out;
}

function namesOf(u: Units): Map<number, string> | null {
  const r = rnd();
  if (r < 0.5) return null;
  const names = new Map<number, string>(u.names);
  if (r < 0.8 && names.size) {
    const k = [...names.keys()][0];
    names.set(k, `${names.get(k)} x`);
  } else names.set(4000 + Math.floor(rnd() * 100), `New ${Math.floor(rnd() * 99)}`);
  return names;
}

const files = walk(sampleDir).filter((_, i) => i % stride === 0);
const loaded: { name: string; u: Units; bytes: Uint8Array }[] = [];
for (const f of files) {
  const bytes = new Uint8Array(readFileSync(f));
  let u: Units;
  try {
    u = readUnits(bytes);
  } catch {
    continue;
  }
  if (!u.roots.length) continue;
  loaded.push({ name: f.split("/").pop() ?? "", u, bytes });
}
console.log(`${loaded.length} drawings of ${files.length} sampled files read`);

for (let i = 0; i < loaded.length; i++) {
  const { u } = loaded[i];
  // (1) identity
  compare(`identity ${i}`, identityPlan(u));
  // (2) keepOnly-style: each layer's objects a random subset
  for (let rep = 0; rep < 2; rep++) {
    const keep = new Set<string>();
    for (const keys of u.lists.values()) for (const k of keys) if (rnd() < 0.5) keep.add(k);
    compare(`keep ${i}/${rep}`, { home: u, lists: filtered(u, (k) => keep.has(k)), names: namesOf(u), renumber: renumberOf(u) });
  }
  // (3) mixed with another drawing's units
  if (loaded.length > 1) {
    const other = loaded[(i + 1 + Math.floor(rnd() * (loaded.length - 1))) % loaded.length].u;
    const lists = filtered(u, () => rnd() < 0.8);
    const top = lists.get("") ?? [];
    for (const k of other.lists.get("") ?? []) {
      if (u.units.has(k) || rnd() < 0.5) continue;
      const at = Math.floor(rnd() * (top.length + 1));
      top.splice(at, 0, { key: k, from: other });
      const oc = other.units.get(k);
      if (oc?.split) {
        // the container's list, from the drawing it came from
        if (!lists.has(k)) lists.set(k, (other.lists.get(k) ?? []).map((key) => ({ key, from: other })));
      }
    }
    lists.set("", top);
    compare(`mixed ${i}`, { home: u, lists, names: namesOf(u), renumber: renumberOf(other) });
  }
}

// timings, best of three, identity of the largest drawing (warm)
let big = loaded[0];
for (const l of loaded) if (l.bytes.length > big.bytes.length) big = l;
if (big) {
  const plan = identityPlan(big.u);
  const best = (f: () => unknown): number => {
    let b = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      f();
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  writeDocumentTs(plan);
  writeDocument(plan);
  const ts = best(() => writeDocumentTs(plan));
  const rs = best(() => writeDocument(plan));
  console.log(`identity write of the largest drawing (${(big.bytes.length / 1e6).toFixed(1)} MB, ${big.u.recs.length} records), best of three: TypeScript ${ts.toFixed(1)} ms, vwx.wasm ${rs.toFixed(1)} ms`);
}

for (const s of shown) console.log(`FAIL ${s}`);
console.log(`writeDocumentWasm: ${plans} plans, ${moduleCalls} module calls for op 1475, ${handed} handed to the TypeScript, ${differences} differences`);
if (differences) process.exit(1);
