// Checks diffDocuments (diff.ts) and readUnits (units.ts) in Rust (packages/vwx/rust/src/compare_units.rs, ops 1460 and
// 1461) against the TypeScript, to the bit, in node:
//
//   cd web && perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx src/features/branches/diffWasm.check.ts
//
// Parts: (1) every public vwx sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively)
// diffed against itself and against seeded edited copies, both ways round: moves, deletes, adds, renames, class and
// layer changes, and random edits through the session; (2) blank drawings in mm and in feet and inches, and copies with
// rectangles; (3) damaged bytes of a small and a middling sample (truncations, flipped bytes, garbage), which the module
// must either hand to the TypeScript or answer with the TypeScript's own outcome, a value or the same message; (4) the
// units' summary (readUnits and its helpers: fingerprints, states, prints, names, lists, shells) for each of the above;
// (5) timings, best of three, TypeScript against the module, on the largest public sample diffed against an edited copy.
// Every outcome is compared with differ(), which holds numbers to Object.is, so -0 and NaN count. Prints counts and
// timings only, never a sample's name or content.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/vwx/wasm";
import { diffDocuments, diffDocumentsTs, type DocumentDiff } from "./diff.ts";
import { layerName, prints, readUnits, stateOf, type Units, whatOf } from "./units.ts";

const DIFF_OP = 1460;
const UNITS_OP = 1461;

const compiled = await WebAssembly.compile(readFileSync(new URL("../../../packages/vwx/vwx.wasm", import.meta.url)));
const setModule = async (on: boolean): Promise<void> => {
  await wasm.use(on ? compiled : null);
};
await setModule(true);
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

type Got = { value: unknown } | { error: string } | { handed: string };

/** Runs f and says what came of it: its value, its error's message, or a hand-over. */
function attempt(f: () => unknown): Got {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: (e as Error).message };
    return { error: (e as Error).message };
  }
}

/** The diff without its time (the module gives none; the TypeScript's ms is its own). */
function withoutMs(d: DocumentDiff | unknown): unknown {
  const { ms: _ms, ...rest } = d as DocumentDiff;
  return rest;
}

/** diffDocumentsTs with the module off, so every read in it is the TypeScript's. */
async function tsDiff(a: Uint8Array, b: Uint8Array): Promise<Got> {
  await setModule(false);
  try {
    return attempt(() => withoutMs(diffDocumentsTs(a, b)));
  } finally {
    await setModule(true);
  }
}

/** The units' summary as the TypeScript reads it: readUnits and its helpers, in the order the module gives them. */
function summaryTs(bytes: Uint8Array): unknown {
  const u: Units = readUnits(bytes);
  const pr = prints(u);
  return {
    header: u.header,
    names: [...u.names].map(([i, n]) => [i, n]),
    units: [...u.units.values()].map((x) => ({
      key: x.key,
      parent: x.parent,
      start: x.start,
      end: x.end,
      type: x.type,
      hash: x.hash,
      split: x.split,
      what: whatOf(u, x.key),
      state: stateOf(u, x.key),
      print: pr.get(x.key) ?? null,
      layerName: layerName(u, x.key),
    })),
    lists: [...u.lists].map(([k, keys]) => [k, [...keys]]),
    shells: [...u.shells].map(([k, s]) => [k, { auxEnd: s.auxEnd, term: s.term, owner: String(s.owner) }]),
    used: [...u.used].sort((x, y) => x - y),
    nameTypes: [...u.nameTypes].sort((x, y) => x[0] - y[0]).map(([i, ts]) => [i, [...ts].sort((x, y) => x - y)]),
    topName: u.topName,
  };
}

let failures = 0;
const shown: string[] = [];
const counts = { diffs: 0, equal: 0, sameError: 0, handed: 0, summaries: 0, routed: 0 };
const fail = (what: string, detail: string): void => {
  failures++;
  if (shown.length < 30) shown.push(`${what}: ${detail}`);
};

/** Compares one outcome of the module with the TypeScript's. A hand-over is allowed only for damaged input. */
function judge(label: string, want: Got, got: Got, damaged: boolean): boolean {
  if ("handed" in got) {
    if (!damaged) {
      fail(label, `handed over a valid input: ${got.handed}`);
      return false;
    }
    counts.handed++;
    return true;
  }
  if ("error" in want) {
    if ("error" in got && got.error === want.error) {
      counts.sameError++;
      return true;
    }
    fail(label, `TypeScript threw ${want.error}; module ${"error" in got ? got.error : "gave a value"}`);
    return false;
  }
  if ("error" in got) {
    fail(label, `module threw ${got.error}; TypeScript gave a value`);
    return false;
  }
  if ("handed" in want) return true;
  const d = differ(got.value, want.value);
  if (d) {
    fail(label, d);
    return false;
  }
  return true;
}

/** Diffs a against b three ways: the module's op, the routed diffDocuments, and both against the TypeScript. */
async function compareDiff(label: string, a: Uint8Array, b: Uint8Array, damaged = false): Promise<void> {
  counts.diffs++;
  const want = await tsDiff(a, b);
  const direct = attempt(() => withoutMs(wasm.strict(DIFF_OP, [a, b])));
  if (judge(`${label}: diff`, want, direct, damaged) && "value" in direct && "value" in want) counts.equal++;
  const routed = attempt(() => withoutMs(diffDocuments(a, b)));
  counts.routed++;
  judge(`${label}: routed diff`, want, routed, damaged);
}

/** Compares the units' summary of one drawing: the module's op against readUnits in TypeScript. */
async function compareSummary(label: string, bytes: Uint8Array, damaged = false): Promise<void> {
  await setModule(false);
  const want = attempt(() => summaryTs(bytes));
  await setModule(true);
  const got = attempt(() => wasm.strict(UNITS_OP, [bytes]));
  counts.summaries++;
  judge(`${label}: units`, want, got, damaged);
}

/** A small seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seeded edited copy of a drawing, made through the editing session: each edit is tried, and one that the drawing
 *  does not take is left out (counted). */
let editsTried = 0;
let editsRefused = 0;
const refusals = new Map<string, number>();
function editCopy(base: Uint8Array, seed: number): Uint8Array {
  const r = rng(seed);
  const s: EditSession = openVwx(base, "check.vwx");
  const attempt1 = (label: string, f: () => void): void => {
    editsTried++;
    try {
      f();
    } catch (e) {
      editsRefused++;
      const key = `${label}: ${(e as Error).message.slice(0, 60)}`;
      refusals.set(key, (refusals.get(key) ?? 0) + 1);
    }
  };
  const designs = s.doc.layers().filter((l) => l.kind === "design");
  if (designs.length) {
    const layer = designs[Math.floor(r() * designs.length)]!;
    const objs = s.doc.objects(layer.id).filter((o) => o.parentId === null && o.shape !== null);
    const pickObj = () => objs[Math.floor(r() * objs.length)]!;
    if (objs.length >= 2) {
      const moved = pickObj();
      attempt1('move', () => s.moveObjects([moved.id], 100 + Math.floor(r() * 300), -50));
      const gone = pickObj();
      if (gone.id !== moved.id) attempt1('delete', () => s.deleteObjects([gone.id]));
      const named = pickObj();
      attempt1('rename object', () => s.setObjectName(named.id, `Check ${seed}`));
    }
    attempt1('add', () => s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 10 + seed, y1: 10 }));
    attempt1('class', () => {
      const idx = s.createClass(`Compare ${seed}`);
      if (objs.length) s.setObjectClass([objs[0]!.id], idx);
    });
    attempt1('rename layer', () => s.renameLayer(layer.id, `Renamed ${seed}`));
  }
  attempt1('layer', () => s.createLayer(`Layer ${seed}`, "design"));
  const extra = Math.floor(r() * 6);
  for (let k = 0; k < extra; k++) attempt1('class', () => s.createClass(`Extra ${seed}-${k}`));
  return s.doc.toBytes();
}

/** Blank drawings and a copy of each with rectangles on its first design layer. */
function blanks(): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const units of ["mm", "ftin"] as const) {
    const base = blankDrawing(units);
    out.push(base);
    const s = openVwx(base, "check.vwx");
    const layer = s.doc.layers().find((l) => l.kind === "design");
    if (layer) {
      for (let i = 0; i < 8; i++) s.addObject(layer.id, { kind: "rect", x0: i * 100, y0: 0, x1: i * 100 + 50, y1: 50 });
      out.push(s.doc.toBytes());
      // classes and layers: a new class takes three objects, the class and the layer are renamed, one object moves
      const idx = s.createClass("Compare A");
      const ids = s.doc.objects(layer.id).filter((o) => o.parentId === null && o.shape !== null).map((o) => o.id);
      s.setObjectClass(ids.slice(0, 3), idx);
      s.renameClass(idx, "Compare B");
      s.renameLayer(layer.id, "Renamed layer");
      if (ids[4]) s.moveObjects([ids[4]], 25, 25);
      out.push(s.doc.toBytes());
    }
  }
  return out;
}

const t0 = performance.now();
const paths = statSync(sampleDir, { throwIfNoEntry: false })?.isDirectory() ? walk(sampleDir) : [];
const samples: Uint8Array[] = [];
for (const p of paths) {
  try {
    const src = new Uint8Array(readFileSync(p));
    samples.push(openVwx(src, "check.vwx").doc.toBytes());
  } catch {
    console.log(`skip sample ${samples.length + paths.length}: did not open`);
  }
}
console.log(`samples: ${samples.length}, read in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// (1) the samples: against themselves, and against seeded edited copies both ways round
let index = 0;
for (const base of samples) {
  index++;
  await compareDiff(`sample ${index} vs itself`, base, base);
  await compareSummary(`sample ${index}`, base);
  for (const seed of [1, 2, 3]) {
    const edited = editCopy(base, seed * 7919 + index);
    await compareDiff(`sample ${index} seed ${seed}`, base, edited);
    await compareDiff(`sample ${index} seed ${seed} back`, edited, base);
    await compareSummary(`sample ${index} seed ${seed} edited`, edited);
  }
}
console.log(`samples checked: ${samples.length} (${counts.diffs} diffs so far, ${((performance.now() - t0) / 1000).toFixed(1)} s)`);

// (2) blank drawings
const blankList = blanks();
for (let i = 0; i < blankList.length; i++) {
  await compareDiff(`blank ${i}`, blankList[i]!, blankList[i]!);
  await compareSummary(`blank ${i}`, blankList[i]!);
  for (let j = 0; j < blankList.length; j++) if (i !== j) await compareDiff(`blank ${i} vs ${j}`, blankList[i]!, blankList[j]!);
}

// (3) damaged bytes, of the smallest sample and of a middling one
const bySize = [...samples].sort((a, b) => a.length - b.length);
const damagedBases = [bySize[0], bySize[Math.floor(bySize.length / 2)]].filter((x): x is Uint8Array => x !== undefined);
const damage = (base: Uint8Array, seed: number): Uint8Array[] => {
  const r = rng(seed);
  const out: Uint8Array[] = [new Uint8Array(0), base.slice(0, 1), base.slice(0, 64), base.slice(0, base.length >> 1), base.slice(0, base.length - 1), base.slice(0, 300)];
  for (let k = 0; k < 10; k++) {
    const copy = base.slice();
    const at = Math.floor(r() * copy.length);
    copy[at] ^= 0xff;
    out.push(copy);
  }
  const garbage = new Uint8Array(4096);
  for (let k = 0; k < garbage.length; k++) garbage[k] = Math.floor(r() * 256);
  out.push(garbage);
  return out;
};
for (const [bi, base] of damagedBases.entries()) {
  const cases = damage(base, 99 + bi);
  for (const [ci, bad] of cases.entries()) {
    await compareDiff(`damaged ${bi}.${ci} as a`, bad, base, true);
    await compareDiff(`damaged ${bi}.${ci} as b`, base, bad, true);
    await compareSummary(`damaged ${bi}.${ci}`, bad, true);
  }
}
console.log(`damaged cases checked (${counts.handed} handed over, ${counts.sameError} threw the TypeScript's message)`);

// (4) timings: the largest public sample against an edited copy, best of three, each side
const largest = bySize[bySize.length - 1];
if (largest) {
  const edited = editCopy(largest, 4242);
  const best = (f: () => number): number => {
    let b = Infinity;
    for (let i = 0; i < 3; i++) b = Math.min(b, f());
    return b;
  };
  await setModule(false);
  const tsMs = best(() => diffDocumentsTs(largest, edited).ms);
  await setModule(true);
  const modMs = best(() => {
    const t = performance.now();
    diffDocuments(largest, edited);
    return performance.now() - t;
  });
  console.log(`timing, largest sample (${(largest.length / 1e6).toFixed(2)} MB) against an edited copy, best of 3: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms`);
}

console.log(
  `checked: ${counts.diffs} diffs (${counts.equal} equal to the bit, ${counts.sameError} the same error, ${counts.handed} handed over on damaged input), ${counts.summaries} unit summaries, ${counts.routed} routed; ${editsTried} edits tried, ${editsRefused} refused by the drawing`,
);
for (const [key, n] of [...refusals].sort()) console.log(`refused ${n} x ${key}`);
for (const line of shown) console.log(`FAIL ${line}`);
console.log(failures === 0 ? "ok: the module matches the TypeScript" : `FAILED: ${failures}`);
if (failures) process.exitCode = 1;
