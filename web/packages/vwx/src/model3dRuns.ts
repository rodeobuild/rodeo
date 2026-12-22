// The 3D of a drawing too big to hold whole in the module (its records past MIRROR_MAX_BYTES, heldModel.ts): the module
// walks it a run at a time. The design layers' objects are cut into runs of about `cap` bytes; each run sends the module
// only its own records and what they refer to, opened as a mirror of their own (HeldMirror.open), with the placements of
// the whole drawing given for the symbol definitions it holds (op 1185), and the walk (op 941 for the meshes, 1182 for the
// tree) answers the run's triangles or tree. The runs' answers are joined in the order the TypeScript walks the drawing,
// so the output is the same.
//
// Why the join is the same: the walk of one top-level object (a layer's child) reads only the object's own records, the
// records above it (its layer, and each group it sits in: their own data and their children that are shells, see isShell),
// the drawing's global tables (names, classes, formats, resources: the non-design records, sent to every run), the symbol
// definitions it places (sent with it, with their subtrees), and the placements, which are counts over the whole drawing
// (placementsOf, sent as they are). Nothing else crosses from one object to the next: a group is split only where its
// members are walked one at a time (each member alone decides its own output, and a group with a body, or a wall, whose
// components are decided by its children, is never split). Each run walks its objects in the drawing's order, and the runs
// are in that order, so the meshes concatenate and a tree's nodes join by their object id in first-seen order. A tree that
// has symbols is not joined here (their keys are not in the answer): the TypeScript builds it.
//
// What a run sends is the file order of its records (each record after the ones it followed), which is what the module
// reads holders from (records.ts's buildTree: a new owner's holder is the record before it), so every record's holder
// is the same in the run as in the drawing.

import { NO_WASM } from "@rodeo.build/format";
import { u16 } from "./bytes.ts";
import { csgLimit } from "./csg.ts";
import { HeldMirror, MIRROR_MAX_BYTES } from "./heldModel.ts";
import { layerKindAt, type Model } from "./model.ts";
import { addKept, currentTurnSteps, type KeptModel, newKeptModel, NOT_GEOMETRY, placementsOf, PLAN_ONLY, type WalkAnswer, xtAnswersOf } from "./model3d.ts";
import { queueXt, xtFaces, type Box } from "./parasolid.ts";
import type { Rec } from "./records.ts";
import type { Mesh3D, ModelTree } from "./types.ts";
import { wasm } from "./wasm.ts";

/** model_reads.rs's op 1182 (the tree) and 1185 (set a run's placements), and model3d_walk.rs's 941 (the meshes, by object). */
const TREE_OP = 1182;
const SET_PLACEMENTS_OP = 1185;
const MESHES_OP = 941;
const LAYER = 31;
const GROUP = 11;
const BODY = 114;
const AUX = 76;
const SYMBOL_DEFINITION = 16;
const SYMBOL_INSTANCE = 15;

/**
 * The most record bytes a run sends: 16 MiB. Measured on the sweet home flat (1,275,126 records, 315 MB), interleaved in one
 * Node process, forced collections between, medians of five (TypeScript buildModel3d and buildModelTree, 988 and 2,547 ms):
 * 16 MiB runs 521 and 878 ms, 32 MiB 564 and 1,026 ms; a process holding the drawing's 3D peaked at 2,169 MB with 16 MiB
 * runs and 2,253 MB with 32 MiB (2,197 MB for the TypeScript alone, 2,150 MB for the open). Smaller runs cost each run's
 * fixed work more often, and the module keeps its memory's high-water mark, so the smaller the run the less it grows.
 */
export const RUN_BYTES = 16 * 1024 * 1024;

/** A top-level object of a design layer, or a group split into its members: the records above it (its ancestors, outermost first). */
interface Unit {
  readonly rec: Rec;
  readonly ancestors: readonly Rec[];
  readonly bytes: number;
}

/** One run: its records in the drawing's file order, and the placements (record index in the run, count) pairs of its definitions. */
export interface Run {
  readonly recs: readonly Rec[];
  readonly placed: readonly number[];
}

/**
 * A child that is only a shell of its parent: an auxiliary tag, a type the walk skips, or the record that ends a list (its
 * kind is 0). Every run that holds its parent holds it, since the walk asks the parent whether it has such a child.
 */
function isShell(c: Rec): boolean {
  return c.children.length === 0 && (NOT_GEOMETRY.has(c.type) || PLAN_ONLY.has(c.type) || c.type === AUX || c.kind === 0);
}

/** The record after the last one `r` holds, or after `r` itself: a record and everything it holds stand together in the file's order. */
function endOf(r: Rec): number {
  let last = r;
  while (last.children.length) last = last.children[last.children.length - 1]!;
  return last.index + 1;
}

/** What a record and everything it holds take, for any record of `doc`: the difference of two running totals. */
function subtreeSizes(doc: Model): (r: Rec) => number {
  const upTo = new Float64Array(doc.dataList.length + 1);
  let i = 0;
  let total = 0;
  for (const d of doc.dataList) upTo[++i] = total += d.length;
  return (r) => upTo[endOf(r)]! - upTo[r.index]!;
}

/** Records by their places in the drawing, as [start, end) pairs, each place once. */
class Places {
  readonly pairs: number[] = [];
  private readonly has: Uint8Array;

  constructor(records: number, from?: Places) {
    this.has = new Uint8Array(records);
    if (from) for (let k = 0; k < from.pairs.length; k += 2) this.add(from.pairs[k]!, from.pairs[k + 1]!);
  }

  /** Adds the records of [start, end), whose first holds the rest; nothing when that one is in already. */
  add(start: number, end: number): void {
    if (this.has[start]) return;
    this.has.fill(1, start, end);
    this.pairs.push(start, end);
  }

  /** Calls `each` with every place, in order. */
  inOrder(each: (i: number) => void): void {
    const starts = Array.from({ length: this.pairs.length / 2 }, (_, k) => 2 * k).sort((a, b) => this.pairs[a]! - this.pairs[b]!);
    let at = 0;
    for (const k of starts) for (at = Math.max(at, this.pairs[k]!); at < this.pairs[k + 1]!; at++) each(at);
  }
}

/**
 * The runs of `doc` at `cap` bytes each, or null when the drawing has no run to walk: it is within `whole` bytes altogether
 * (MIRROR_MAX_BYTES: a drawing the module holds whole is not walked here; a check passes 0 to walk any drawing), or it has
 * no design layers' objects in the shape runs need (a group with a body, or an object over `cap` that is not a plain
 * group), or its tables are bigger than half the cap.
 */
export function planRuns(doc: Model, cap: number = RUN_BYTES, whole: number = MIRROR_MAX_BYTES): Plan | null {
  const had = planned.get(doc);
  if (had && had.at === doc.dataList && had.cap === cap && had.whole === whole) return had.plan;
  const plan = makePlan(doc, cap, whole);
  planned.set(doc, { at: doc.dataList, cap, whole, plan });
  return plan;
}

/** The plan each drawing had, kept while its records are the same (a build and a tree read the same runs). */
const planned = new WeakMap<Model, { at: unknown; cap: number; whole: number; plan: Plan | null }>();

/** The runs and what every run shares (see planRuns). */
interface Plan {
  readonly runs: Unit[][];
  readonly globals: Places;
  readonly defs: ReadonlyMap<number, Rec>;
  readonly placements: ReadonlyMap<Rec, number>;
}

/**
 * The run size a check cuts a drawing at: a sixth of its records, and at least twice the drawing's tables (what is not in its
 * design layers, which every run sends), so that a small drawing with big tables still has runs (no less than 4 KB).
 */
export function checkRunCap(doc: Model): number {
  let total = 0;
  for (const d of doc.dataList) total += d.length;
  let design = 0;
  const bytesOf = subtreeSizes(doc);
  for (const l of doc.layerRecs) if (l.data[layerKindAt(l.data)] === 1) design += bytesOf(l);
  return Math.max(4096, Math.floor(total / 6) + 2 * (total - design));
}

/** Why the last run walk gave no answer (for a check to count): "" when it gave one. */
export let runsRefusal = "";

/** Why the last plan had no runs (for a check to count): "" when it had some. */
export let planRefusal = "";

function makePlan(doc: Model, cap: number, whole: number): Plan | null {
  planRefusal = "";
  const bytesOf = subtreeSizes(doc);
  let total = 0;
  for (const r of doc.roots) total += bytesOf(r);
  if (total <= whole) {
    planRefusal = "within the whole-drawing size";
    return null;
  }
  const design = new Set(doc.layerRecs.filter((l) => l.data[layerKindAt(l.data)] === 1));
  const units: Unit[] = [];
  const planNode = (n: Rec, ancestors: readonly Rec[]): boolean => {
    const bytes = bytesOf(n);
    if (bytes <= cap) {
      units.push({ rec: n, ancestors, bytes });
      return true;
    }
    if (n.type !== GROUP) planRefusal = `an object of ${bytes} bytes, type ${n.type}, over the run size`;
    if (n.type !== GROUP || n.children.some((k) => k.type === BODY)) {
      if (n.type === GROUP) planRefusal = "a group with a body, over the run size";
      return false;
    }
    const inner = [...ancestors, n];
    for (const c of n.children) if (!isShell(c) && !planNode(c, inner)) return false;
    return true;
  };
  for (const l of design) {
    for (const c of l.children) if (!isShell(c) && !planNode(c, [l])) return null;
  }
  // the drawing's other records: every top-level record but the design layers, whole (names, classes, formats, resources,
  // the symbols on top), and the other layers as shells of themselves
  const globals = new Places(doc.dataList.length);
  let globalBytes = 0;
  const share = (r: Rec): void => {
    globals.add(r.index, endOf(r));
    globalBytes += bytesOf(r);
  };
  for (const r of doc.roots) {
    if (design.has(r)) continue;
    if (r.type === LAYER) {
      globals.add(r.index, r.index + 1);
      globalBytes += r.data.length;
      for (const c of r.children) if (isShell(c)) share(c);
    } else share(r);
  }
  if (globalBytes * 2 > cap) {
    planRefusal = "the drawing's tables are over half a run";
    return null;
  }
  // each run: the units in order, while they and their ancestors' shells fit
  const runs: Unit[][] = [];
  let cur: Unit[] = [];
  let seen = new Set<Rec>();
  let size = globalBytes;
  const costOf = (u: Unit): number => {
    let n = u.bytes;
    for (const a of u.ancestors) if (!seen.has(a)) n += a.data.length + a.children.filter(isShell).reduce((s, c) => s + bytesOf(c), 0);
    return n;
  };
  for (const u of units) {
    if (cur.length && size + costOf(u) > cap) {
      runs.push(cur);
      cur = [];
      seen = new Set();
      size = globalBytes;
    }
    size += costOf(u);
    for (const a of u.ancestors) seen.add(a);
    cur.push(u);
  }
  if (cur.length) runs.push(cur);
  return { runs, globals, defs: doc.symbols, placements: placementsOf(doc) };
}

/**
 * The records of one run, in file order, and the placements of the definitions among them.
 */
function runOf(doc: Model, units: readonly Unit[], plan: Plan): Run {
  const places = new Places(doc.dataList.length, plan.globals);
  const shared = places.pairs.length;
  const ancestors = new Set<Rec>();
  for (const u of units) {
    for (const a of u.ancestors) {
      if (ancestors.has(a)) continue;
      ancestors.add(a);
      // the ancestor itself and its shells: its other members are the other runs'
      places.add(a.index, a.index + 1);
      for (const c of a.children) if (isShell(c)) places.add(c.index, endOf(c));
    }
    places.add(u.rec.index, endOf(u.rec));
  }
  // the symbol definitions the run's instances place, and the ones they place, until none is new
  for (let k = shared; k < places.pairs.length; k += 2) {
    const at = doc.recReader();
    for (let i = places.pairs[k]!; i < places.pairs[k + 1]!; i++) {
      const r = at(i)!;
      if (r.type !== SYMBOL_INSTANCE) continue;
      const def = plan.defs.get(u16(r.data, 0x8e));
      if (def) places.add(def.index, endOf(def));
    }
  }
  const at = doc.recReader();
  const recs: Rec[] = [];
  const placed: number[] = [];
  places.inOrder((i) => {
    const r = at(i)!;
    const n = r.type === SYMBOL_DEFINITION ? plan.placements.get(r) : undefined;
    if (n !== undefined) placed.push(recs.length, n);
    recs.push(r);
  });
  return { recs, placed };
}

/** The records of a run as the module holds them (HeldMirror's list), with its placements set; null when it can't be held. */
function openRun(run: Run): HeldMirror | null {
  const held = HeldMirror.open(run.recs.map((r) => r.data));
  if (!held) return null;
  if (wasm.inUse()) {
    let ok: unknown = NO_WASM;
    try {
      ok = held.read(SET_PLACEMENTS_OP, [held.id, Float64Array.from(run.placed)]);
    } catch (e) {
      held.lastError = (e as Error).message;
    }
    if (ok !== true) {
      held.close();
      return null;
    }
  }
  return held;
}

/** The Parasolid answers of the drawing that are in a run, by their index in the run. */
function answersIn(doc: Model, run: Run, answers: readonly { i: number; f: Float64Array | null | undefined }[]): { i: number; f: Float64Array | null | undefined }[] {
  const local = new Map<Rec, number>();
  run.recs.forEach((r, i) => local.set(r, i));
  const out: { i: number; f: Float64Array | null | undefined }[] = [];
  for (const a of answers) {
    const r = doc.recAt(a.i);
    const i = r && local.get(r);
    if (i !== undefined) out.push({ i, f: a.f });
  }
  return out;
}

/** The bodies a run's walk met without an answer: the answers the drawing has for them now, then the rest are queued for the decoder. */
interface Queued {
  index: number;
  start: number;
  end: number;
  box: { min: number[]; max: number[] };
  area: number;
}

function queueRun(doc: Model, run: Run, queued: readonly Queued[]): void {
  for (const q of queued) {
    const data = run.recs[q.index]!.data;
    queueXt(data, data.subarray(q.start, q.end), { min: [q.box.min[0], q.box.min[1], q.box.min[2]], max: [q.box.max[0], q.box.max[1], q.box.max[2]] } as Box, q.area, doc);
  }
}

/** The bodies of the run that have answers in the drawing now (for a second call). */
function knownOf(run: Run, queued: readonly Queued[]): { i: number; f: Float64Array | null }[] {
  const known: { i: number; f: Float64Array | null }[] = [];
  for (const q of queued) {
    const f = xtFaces(run.recs[q.index]!.data);
    if (f !== undefined) known.push({ i: q.index, f });
  }
  return known;
}

/**
 * The 3D meshes of a drawing run by run, in the order buildModel3d makes them (see the head of this file), and the KeptModel
 * that build would leave (so the build after an edit walks only what it reached); null when a run can't be held or walked
 * (the caller builds the drawing in TypeScript).
 */
export function model3dByRuns(doc: Model, cap = RUN_BYTES, whole = MIRROR_MAX_BYTES): { meshes: Mesh3D[]; kept: KeptModel } | null {
  if (!wasm.inUse()) return null;
  const plan = planRuns(doc, cap, whole);
  if (!plan) return null;
  runsRefusal = "";
  const answers = xtAnswersOf(doc);
  const out: Mesh3D[] = [];
  const kept = newKeptModel();
  kept.placements = new Map(plan.placements);
  const outside = new Set<Rec>();
  const steps = currentTurnSteps();
  const max = csgLimit();
  for (const units of plan.runs) {
    const run = runOf(doc, units, plan);
    const held = openRun(run);
    if (!held) return refuse("a run could not be held");
    try {
      let xt = answersIn(doc, run, answers);
      let res: (WalkAnswer & { queued: Queued[] }) | null = null;
      for (let pass = 0; pass < 2; pass++) {
        const got = held.read(MESHES_OP, [held.id, max, steps, xt], { oneBuffer: true }) as (WalkAnswer & { queued: Queued[] }) | typeof NO_WASM;
        if (got === NO_WASM) return refuse("the module gave no answer to a run");
        res = got;
        const known = knownOf(run, got.queued);
        if (pass === 0 && known.length) {
          xt = [...xt, ...known];
          continue;
        }
        break;
      }
      if (!res) return refuse("a run had no answer");
      queueRun(doc, run, res.queued.filter((q) => xtFaces(run.recs[q.index]!.data) === undefined));
      addKept(kept, res, (i) => run.recs[i]!, outside);
      for (const m of res.meshes) out.push(m);
    } catch (e) {
      held.lastError = (e as Error).message;
      return refuse(`a run threw: ${held.lastError}`);
    } finally {
      held.close();
    }
  }
  return { meshes: out, kept };
}

/** A run walk's refusal: the reason is kept for a check, and the answer is null (the caller builds the drawing in TypeScript). */
function refuse(why: string): null {
  runsRefusal = why;
  return null;
}

/**
 * The model tree of a drawing run by run (buildModelTree's answer), joined by object id in the order the drawing gives; null
 * when a run can't be held or walked, or a run has symbols (their keys are not in the answer: the caller builds the tree).
 */
export function modelTreeByRuns(doc: Model, cap = RUN_BYTES, whole = MIRROR_MAX_BYTES): ModelTree | null {
  if (!wasm.inUse()) return null;
  const plan = planRuns(doc, cap, whole);
  if (!plan) return null;
  runsRefusal = "";
  const answers = xtAnswersOf(doc);
  const steps = currentTurnSteps();
  const max = csgLimit();
  const objects: ModelTree["objects"] = [];
  const byId = new Map<string, ModelTree["objects"][number]>();
  for (const units of plan.runs) {
    const run = runOf(doc, units, plan);
    const held = openRun(run);
    if (!held) return refuse("a run could not be held");
    try {
      let xt = answersIn(doc, run, answers);
      let tree: ModelTree | null = null;
      let queued: Queued[] = [];
      for (let pass = 0; pass < 2; pass++) {
        const got = held.read(TREE_OP, [held.id, max, steps, xt]) as ModelTree | { a: ModelTree; q: Queued[] } | typeof NO_WASM;
        if (got === NO_WASM) return refuse("the module gave no answer to a run");
        if (!("q" in got)) {
          tree = got;
          queued = [];
          break;
        }
        tree = got.a;
        queued = got.q;
        const known = knownOf(run, queued);
        if (pass === 0 && known.length) {
          xt = [...xt, ...known];
          continue;
        }
        break;
      }
      if (!tree) return refuse("a run had no answer");
      if (tree.symbols.length) return refuse("a run has symbols");
      queueRun(doc, run, queued.filter((q) => xtFaces(run.recs[q.index]!.data) === undefined));
      for (const o of tree.objects) {
        const had = byId.get(o.id);
        if (!had) {
          byId.set(o.id, o);
          objects.push(o);
        } else {
          had.pieces.push(...o.pieces);
          had.instances.push(...o.instances);
          had.groups.push(...o.groups);
        }
      }
    } catch (e) {
      held.lastError = (e as Error).message;
      return refuse(`a run threw: ${held.lastError}`);
    } finally {
      held.close();
    }
  }
  return { symbols: [], objects };
}
