// Checks mergeDocuments (merge.ts) and keepOnly (units.ts) in Rust (packages/vwx/rust/src/branch_merge.rs, ops 1462 and
// 1463) against the TypeScript, to the bit, in node:
//
//   cd web && VWX_SAMPLES=<public samples folder> perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx src/features/branches/mergeWasm.check.ts
//
// Parts: (1) every public vwx sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively)
// merged three ways from seeded edited copies made through the editing session: non-overlapping edits that merge cleanly,
// overlapping ones that conflict, a delete against an edit, renames that touch the name table (one name both sides,
// two names, a class both sides create under one name), adds on both sides; each merge with no choices, then with every
// conflict settled ours, theirs and mixed; (2) blank drawings in mm and in feet and inches, merged in turn; (3) damaged
// bytes of a small and a middling sample as base, ours and theirs (the module must hand over or give the TypeScript's
// outcome); (4) keepOnly of each sample to a few object sets; (5) timings, best of three, on the largest sample.
// Set MERGE_TIMING_ONLY=1 to run only (5), in a fresh process, for the first-call figures.
// Every outcome is compared with differ(), which holds numbers to Object.is, so -0 and NaN count. Prints counts and
// timings only, never a sample's name or content.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/vwx/wasm";
import { type Choice, type MergeResult, mergeDocuments, mergeDocumentsTs } from "./merge.ts";
import { keepOnly, keepOnlyTs, readUnits } from "./units.ts";

const MERGE_OP = 1462;
const KEEP_OP = 1463;

const compiled = await WebAssembly.compile(readFileSync(new URL("../../../packages/vwx/vwx.wasm", import.meta.url)));
const setModule = async (on: boolean): Promise<void> => {
  await wasm.use(on ? compiled : null);
  // the swap must have taken: a module that did not start would make the TypeScript side look like the module
  if (wasm.inUse() !== on) throw new Error(`the module is ${on ? "not" : "still"} in use after the swap`);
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

/** mergeDocumentsTs with the module off, so every read and write in it is the TypeScript's. */
async function tsMerge(base: Uint8Array, ours: Uint8Array, theirs: Uint8Array, choices: Map<string, Choice>): Promise<Got> {
  await setModule(false);
  try {
    return attempt(() => mergeDocumentsTs(base, ours, theirs, choices));
  } finally {
    await setModule(true);
  }
}

/** keepOnlyTs with the module off. */
async function tsKeep(bytes: Uint8Array, keep: Set<string>): Promise<Got> {
  await setModule(false);
  try {
    return attempt(() => keepOnlyTs(readUnits(bytes), keep));
  } finally {
    await setModule(true);
  }
}

let failures = 0;
const shown: string[] = [];
const counts = { merges: 0, equal: 0, sameError: 0, handed: 0, clean: 0, conflicted: 0, undecided: 0, choices: 0, keeps: 0, routed: 0 };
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

/** A merge's shape for the counts: clean, conflicted, or undecided (conflicts with no choice yet). */
function tally(r: unknown): void {
  const m = r as MergeResult;
  if (m.conflicts.length) counts.conflicted++;
  else counts.clean++;
  if (m.bytes === null) counts.undecided++;
}

/** Merges three ways: the module's op, the routed mergeDocuments, and both against the TypeScript. Returns the TypeScript's outcome. */
async function compareMerge(label: string, base: Uint8Array, ours: Uint8Array, theirs: Uint8Array, choices: Map<string, Choice>, damaged = false): Promise<Got> {
  counts.merges++;
  const want = await tsMerge(base, ours, theirs, choices);
  const direct = attempt(() => wasm.strict(MERGE_OP, [base, ours, theirs, [...choices]]));
  if (judge(`${label}: merge`, want, direct, damaged) && "value" in direct && "value" in want) counts.equal++;
  // the routed merge is what the editor runs (mergeFlow): it must be the module's answer, not a quiet TypeScript one
  const routed = attempt(() => mergeDocuments(base, ours, theirs, choices));
  counts.routed++;
  if (!wasm.inUse()) fail(`${label}: routed merge`, "the module is not in use");
  judge(`${label}: routed merge`, want, routed, damaged);
  if ("value" in direct && "value" in routed) {
    const d = differ(routed.value, direct.value);
    if (d) fail(`${label}: routed merge against the module`, d);
  }
  if ("value" in want) tally(want.value);
  return want;
}

/** A merge with no choices, then with every conflict settled ours, theirs and mixed. */
async function compareChoices(label: string, base: Uint8Array, ours: Uint8Array, theirs: Uint8Array): Promise<void> {
  const first = await compareMerge(label, base, ours, theirs, new Map());
  if (!("value" in first)) return;
  const conflicts = (first.value as MergeResult).conflicts;
  if (!conflicts.length) return;
  const all = (pick: (i: number) => Choice): Map<string, Choice> => new Map(conflicts.map((c, i) => [c.key, pick(i)] as [string, Choice]));
  counts.choices++;
  await compareMerge(`${label} all ours`, base, ours, theirs, all(() => "ours"));
  await compareMerge(`${label} all theirs`, base, ours, theirs, all(() => "theirs"));
  await compareMerge(`${label} mixed`, base, ours, theirs, all((i) => (i % 2 ? "theirs" : "ours")));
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

/** A seeded edited copy of a drawing, made through the editing session; an edit the drawing does not take is left out. */
function editCopy(base: Uint8Array, seed: number): Uint8Array {
  const r = rng(seed);
  const s: EditSession = openVwx(base, "check.vwx");
  const attempt1 = (f: () => void): void => {
    try {
      f();
    } catch {
      // refused by the drawing: left out
    }
  };
  const designs = s.doc.layers().filter((l) => l.kind === "design");
  if (designs.length) {
    const layer = designs[Math.floor(r() * designs.length)]!;
    const objs = s.doc.objects(layer.id).filter((o) => o.parentId === null && o.shape !== null);
    const pickObj = () => objs[Math.floor(r() * objs.length)]!;
    if (objs.length >= 2) {
      const moved = pickObj();
      attempt1(() => s.moveObjects([moved.id], 100 + Math.floor(r() * 300), -50));
      const gone = pickObj();
      if (gone.id !== moved.id) attempt1(() => s.deleteObjects([gone.id]));
      const named = pickObj();
      attempt1(() => s.setObjectName(named.id, `Check ${seed}`));
    }
    attempt1(() => s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 10 + seed, y1: 10 }));
    attempt1(() => {
      const idx = s.createClass(`Compare ${seed}`);
      if (objs.length) s.setObjectClass([objs[0]!.id], idx);
    });
    attempt1(() => s.renameLayer(layer.id, `Renamed ${seed}`));
  }
  attempt1(() => s.createLayer(`Layer ${seed}`, "design"));
  const extra = Math.floor(r() * 6);
  for (let k = 0; k < extra; k++) attempt1(() => s.createClass(`Extra ${seed}-${k}`));
  return s.doc.toBytes();
}

/** The design layer's plain objects of a drawing, in the order the session gives them, and the layer. */
function firstLayerObjects(base: Uint8Array): { s: EditSession; layerId: string; objs: { id: string }[] } | null {
  const s = openVwx(base, "check.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design");
  if (!layer) return null;
  const objs = s.doc.objects(layer.id).filter((o) => o.parentId === null && o.shape !== null);
  return { s, layerId: layer.id, objs };
}

/** Targeted pairs of edits to one drawing: each returns (ours, theirs), or null when the drawing lacks the objects. */
function scenarios(base: Uint8Array): { name: string; ours: Uint8Array; theirs: Uint8Array }[] {
  const out: { name: string; ours: Uint8Array; theirs: Uint8Array }[] = [];
  const edit = (f: (s: EditSession, layerId: string, objs: { id: string }[]) => void): Uint8Array | null => {
    const got = firstLayerObjects(base);
    if (!got) return null;
    try {
      f(got.s, got.layerId, got.objs);
    } catch {
      return null;
    }
    return got.s.doc.toBytes();
  };
  const pair = (name: string, fo: Parameters<typeof edit>[0], ft: Parameters<typeof edit>[0]): void => {
    const ours = edit(fo);
    const theirs = edit(ft);
    if (ours && theirs) out.push({ name, ours, theirs });
  };
  // non-overlapping: each side moves a different object (merges cleanly)
  pair("move apart", (s, _l, o) => o.length >= 2 && s.moveObjects([o[0]!.id], 120, 0), (s, _l, o) => o.length >= 2 && s.moveObjects([o[o.length - 1]!.id], 0, 80));
  // overlapping: both move the same object (a conflict)
  pair("move same", (s, _l, o) => o.length >= 1 && s.moveObjects([o[0]!.id], 100, 0), (s, _l, o) => o.length >= 1 && s.moveObjects([o[0]!.id], -50, 25));
  // a delete against an edit (a conflict)
  pair("delete vs move", (s, _l, o) => o.length >= 1 && s.deleteObjects([o[0]!.id]), (s, _l, o) => o.length >= 1 && s.moveObjects([o[0]!.id], 10, 10));
  // renames: different names on the two sides of one object (name table), and of two objects (clean)
  pair("rename one object", (s, _l, o) => o.length >= 2 && s.setObjectName(o[1]!.id, "Alpha"), (s, _l, o) => o.length >= 2 && s.setObjectName(o[1]!.id, "Beta"));
  pair("rename two objects", (s, _l, o) => o.length >= 2 && s.setObjectName(o[0]!.id, "Ours name"), (s, _l, o) => o.length >= 2 && s.setObjectName(o[1]!.id, "Theirs name"));
  // both sides add a class under one name (a resource both added: Main's stands)
  pair("class both sides", (s) => s.createClass("Shared"), (s) => s.createClass("Shared"));
  // adds on both sides (clean)
  pair("adds both sides", (s, l) => s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 30, y1: 30 }), (s, l) => s.addObject(l, { kind: "rect", x0: 200, y0: 0, x1: 240, y1: 40 }));
  // a layer renamed on one side, an object renamed on the other (clean)
  pair("layer and object", (s, l) => s.renameLayer(l, "Ours layer"), (s, _l, o) => o.length >= 1 && s.setObjectName(o[0]!.id, "Theirs object"));
  return out;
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

/** Damaged copies of a drawing: truncations, flipped bytes and garbage. */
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
const bySize = [...samples].sort((a, b) => a.length - b.length);
const largest = bySize[bySize.length - 1];

if (process.env.MERGE_TIMING_ONLY !== "1") {
  console.log(`samples: ${samples.length}, read in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

  // (1) the samples: the scenarios, and seeded edited copies merged three ways round
  let index = 0;
  for (const base of samples) {
    index++;
    const label = `sample ${index}`;
    await compareMerge(`${label} same`, base, base, base, new Map());
    for (const sc of scenarios(base)) await compareChoices(`${label} ${sc.name}`, base, sc.ours, sc.theirs);
    for (const seed of [1, 2, 3]) {
      const ours = editCopy(base, seed * 7919 + index);
      const theirs = editCopy(base, seed * 104729 + index);
      await compareChoices(`${label} seed ${seed}`, base, ours, theirs);
      await compareMerge(`${label} seed ${seed} theirs unchanged`, base, ours, base, new Map());
      await compareMerge(`${label} seed ${seed} ours unchanged`, base, base, theirs, new Map());
    }
  }
  console.log(`samples checked: ${samples.length} (${counts.merges} merges so far, ${((performance.now() - t0) / 1000).toFixed(1)} s)`);

  // (2) blank drawings, merged in turn
  const blankList = blanks();
  for (let i = 0; i < blankList.length; i++) {
    const j = (i + 1) % blankList.length;
    const k = (i + 2) % blankList.length;
    await compareChoices(`blank ${i}`, blankList[i]!, blankList[j]!, blankList[k]!);
    await compareMerge(`blank ${i} same`, blankList[i]!, blankList[i]!, blankList[i]!, new Map());
  }

  // (3) damaged bytes, of the smallest sample and of a middling one, as base, ours and theirs
  const damagedBases = [bySize[0], bySize[Math.floor(bySize.length / 2)]].filter((x): x is Uint8Array => x !== undefined);
  for (const [bi, base] of damagedBases.entries()) {
    for (const [ci, bad] of damage(base, 99 + bi).entries()) {
      await compareMerge(`damaged ${bi}.${ci} as base`, bad, base, base, new Map(), true);
      await compareMerge(`damaged ${bi}.${ci} as ours`, base, bad, base, new Map(), true);
      await compareMerge(`damaged ${bi}.${ci} as theirs`, base, base, bad, new Map(), true);
    }
  }
  console.log(`damaged cases checked (${counts.handed} handed over, ${counts.sameError} threw the TypeScript's message)`);

  // (4) keepOnly: a few object sets of each sample, and the empty and full sets
  for (const [i, base] of samples.entries()) {
    const objects = [...readUnits(base).units.values()].filter((x) => x.split === false && x.parent !== "").map((x) => x.key);
    const sets: Set<string>[] = [new Set(), new Set(objects), new Set(objects.filter((_, n) => n % 3 === 0))];
    for (const [si, keep] of sets.entries()) {
      counts.keeps++;
      const want = await tsKeep(base, keep);
      const direct = attempt(() => wasm.strict(KEEP_OP, [base, [...keep]]));
      judge(`keep ${i}.${si}: module`, want, direct, false);
      const routed = attempt(() => keepOnly(readUnits(base), keep));
      judge(`keep ${i}.${si}: routed`, want, routed, false);
    }
  }
  console.log(`keepOnly sets checked: ${counts.keeps}`);

  console.log(
    `checked: ${counts.merges} merges (${counts.equal} equal to the bit, ${counts.clean} clean, ${counts.conflicted} with conflicts, ${counts.undecided} left undecided, ${counts.choices} settled with choices), ${counts.sameError} the same error, ${counts.handed} handed over on damaged input; ${counts.routed} routed; ${counts.keeps} keepOnly sets`,
  );
}

// (5) timings: the largest public sample merged with an edited copy, best of three, each side. MERGE_TIMING_ONLY=1
// runs only this, first in a fresh process, so the first call of each side is printed too.
if (largest) {
  const ours = editCopy(largest, 4242);
  const theirs = editCopy(largest, 5151);
  const once = async (): Promise<{ ts: number; mod: number }> => {
    await setModule(false);
    const a = performance.now();
    mergeDocumentsTs(largest, ours, theirs, new Map());
    const ts = performance.now() - a;
    await setModule(true);
    const b = performance.now();
    mergeDocuments(largest, ours, theirs, new Map());
    return { ts, mod: performance.now() - b };
  };
  const first = await once();
  console.log(`timing, first call, largest sample (${(largest.length / 1e6).toFixed(2)} MB): TypeScript ${first.ts.toFixed(0)} ms, module ${first.mod.toFixed(0)} ms`);
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let i = 0; i < 3; i++) {
    const r = await once();
    tsBest = Math.min(tsBest, r.ts);
    modBest = Math.min(modBest, r.mod);
  }
  console.log(`timing, warm, best of 3: TypeScript ${tsBest.toFixed(0)} ms, module ${modBest.toFixed(0)} ms`);
}

console.log(`time: ${((performance.now() - t0) / 1000).toFixed(1)} s`);
for (const line of shown) console.log(`FAIL ${line}`);
console.log(failures === 0 ? "ok: the module matches the TypeScript" : `FAILED: ${failures}`);
if (failures) process.exitCode = 1;
