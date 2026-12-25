// Checks vwx.wasm's solids without a body (rust/src/model3d_solids.rs, ops 650 to 676) against model3d.ts, to the bit.
// Run from web/:
//   npx tsx packages/vwx/src/vwxModel3dSolidsWasm.check.ts </dev/null
// Sections: the public samples (every record of every file under VWX_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; VWX_STRIDE=n takes every n-th file, default 1), then made-up
// rings, mutated sample extrudes, sweeps and lofts (cut short, NaN and huge turn counts), groups and aux records, TIN
// terrain, solids' operands, deep nesting and the turn-step normalisation (seeded: VWX_ROUNDS scales the counts, default 1).
// A trap or a difference fails; an error must have the same message on both sides. A hand-off to the TypeScript
// (HandedToTypeScript) is counted, not compared. Ends with the timing of extrude + sweep + loft over the largest sample.
// `npx tsx scripts/rust.ts check` makes sure vwx.wasm was built from the Rust as it is.

import { savedBefore2013 } from "./container.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { csgLimit } from "./csg.ts";
import { readContainer } from "./container.ts";
import { objectChildren } from "./model.ts";
import {
  auxTag,
  bridgesOf,
  currentTurnSteps,
  extrudeGeometry,
  hasAuxTag,
  heldData,
  isPathGroup,
  isProfileGroup,
  isSelectionGroup,
  isSourceGroup,
  isWallHoleGroup,
  joined,
  leastTwist,
  multiExtrudeGeometry,
  operandOf,
  ovalRing,
  profileRing,
  ringTurning,
  selectionHidden3d,
  setTurnSteps,
  signedArea,
  splitTo,
  subtractionOf,
  sweepGeometry,
  tdmdRec,
  tinGeometry,
} from "./model3d.ts";
import { buildTree, Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
const ROUNDS = Math.max(1, Number(process.env.VWX_ROUNDS ?? 1));
const CREASE_COS = Math.cos((20 * Math.PI) / 180);
let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];
const timing = new Map<string, { module: number; ts: number; calls: number; values: number }>();

function fail(what: string): void {
  failures++;
  if (shown.length < 400) shown.push(what);
}

type Outcome = { v: unknown } | { err: string };

function attempt(f: () => unknown): Outcome {
  try {
    return { v: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

/** The module's result for `op` against the TypeScript's `ts`, to the bit, or the same error message from both. */
function same(op: number, input: unknown[], ts: () => unknown, label: string, group = `op ${op}`): void {
  compared++;
  if (compared % 5000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  const a = performance.now();
  let got: Outcome;
  try {
    got = { v: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    got = { err: (e as Error).message ?? String(e) };
  }
  const b = performance.now();
  const want = attempt(ts);
  const c = performance.now();
  const t = timing.get(group) ?? { module: 0, ts: 0, calls: 0, values: 0 };
  t.module += b - a;
  t.ts += c - b;
  t.calls++;
  if ("v" in got && got.v !== null && got.v !== undefined) t.values++;
  timing.set(group, t);
  if ("err" in want || "err" in got) {
    if (!("err" in want && "err" in got && want.err === got.err)) {
      fail(`${label}: module ${"err" in got ? `threw "${got.err}"` : "returned a value"}, TypeScript ${"err" in want ? `threw "${want.err}"` : "returned a value"}`);
    }
    return;
  }
  const d = differ(got.v, want.v);
  if (d) fail(`${label}: ${d}`);
}

/** Seeded made-up inputs: mulberry32, so a failure's seed reproduces it. */
class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)]!;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

function section(name: string): void {
  console.log(`${name}: ${compared.toLocaleString("en")} comparisons so far, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

// ---- records as plain values -----------------------------------------------------------------------------------------

type Snap = Record<string, unknown>;

/** A record's parent chain, shallow: the fields the walks read of each record above it. */
function up(r: Rec): Snap {
  const o: Snap = { type: r.type, data: r.data, hasNext: r.hasNext };
  if (r.parent) o.parent = up(r.parent);
  return o;
}

/** A record as the module reads it: its children in full, its parents shallow (a child's parent is its owner). */
function snap(r: Rec, top = true): Snap {
  const o: Snap = { type: r.type, data: r.data, hasNext: r.hasNext, children: r.children.map((c) => snap(c, false)) };
  if (top && r.parent) o.parent = up(r.parent);
  return o;
}

/** A record made from `data`, held by `children` (each re-parented to it), above `parent`. */
function made(data: Uint8Array, children: Rec[] = [], parent: Rec | null = null): Rec {
  const r = new Rec(data);
  r.children = children;
  r.parent = parent;
  for (const c of children) c.parent = r;
  return r;
}

/** The shortest a record can be: its owner ends here (Rec reads it), so no cut goes below it. */
const RECORD_HEAD = 0x2e;

/** A copy of `r`'s data, changed by `edit`, as a record with `r`'s children (their parent is `r`, unchanged). */
function withData(r: Rec, edit: (d: Uint8Array) => void, cut = 0): Rec {
  let d = r.data.slice();
  edit(d);
  if (cut > 0 && cut < d.length) d = d.slice(0, Math.max(RECORD_HEAD, d.length - cut));
  const m = new Rec(d);
  m.children = r.children;
  m.parent = r.parent;
  return m;
}

function setF64(d: Uint8Array, at: number, v: number): void {
  if (at + 8 <= d.length) new DataView(d.buffer, d.byteOffset, d.byteLength).setFloat64(at, v, true);
}

function setU32(d: Uint8Array, at: number, v: number): void {
  if (at + 4 <= d.length) new DataView(d.buffer, d.byteOffset, d.byteLength).setUint32(at, v, true);
}

function setTag(d: Uint8Array, at: number, tag: string): void {
  for (let i = 0; i < 4 && at + i < d.length; i++) d[at + i] = tag.charCodeAt(i) & 0xff;
}

// ---- the public samples ---------------------------------------------------------------------------------------------

function walkDir(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkDir(p));
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (/\.(vwx|sta)$/i.test(name) && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}

const OWN_BOX_Z1 = 0x9c + 16;
const OWN_BOX_Z0 = 0x9c + 40;
const PROFILE_TYPES = new Set([2, 3, 4, 5, 6, 9, 17, 21]);
/** Records kept from the samples for the made-up sections to change. */
const pool = { extrude: [] as Rec[], sweep: [] as Rec[], multi: [] as Rec[], solid: [] as Rec[], plugin: [] as Rec[], tin: [] as Rec[] };
const typeCount = new Map<number, number>();
const CAP_TRIANGLES = 60000;
/** Profiles (rect, polygon, polyline with no children) and every solid record of the samples, for the synthetic sections and the timing. */
const profPool: Rec[] = [];
const allSolids: Rec[] = [];

/** The solid of an operand, as the TypeScript's runs give it: its extrude's or sweep's triangles, else none. */
/** The value of f, or null when it throws (the module must then throw the same message, which same() checks). */
/** bridgesOf gives a Set (or null): its members in order, as the module gives them. */
function asList(s: Set<number> | null): number[] | null {
  return s === null ? null : [...s];
}

/** A copy of profile p held by owner, with its header's hasNext set so its aux count reads it as an object (the original keeps its own parent). */
function adopt(p: Rec, owner: Rec): Rec {
  const d = p.data.slice();
  d[0x08] = 1;
  const c = new Rec(d);
  c.parent = owner;
  return c;
}

function safe<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

function runsOf(op: Rec): { triangles: Float64Array }[] {
  const g = safe(() => (op.type === 24 ? extrudeGeometry(op) : op.type === 34 ? sweepGeometry(op) : null));
  return g ? [{ triangles: g.triangles }] : [];
}

function sampleSection(): void {
  const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
  const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));
  const files = walkDir(dir).filter((_, i) => i % stride === 0);
  setTurnSteps(48);
  let records = 0;
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(file));
    let recs: Rec[];
    try {
      recs = splitRecords(readContainer(bytes).raw);
    } catch (e) {
      console.log(`not read as a container: ${file.split("/").pop()} (${(e as Error).message})`);
      continue;
    }
    buildTree(recs);
    const label = (what: string) => `${file.split("/").pop()} ${what}`;
    for (const r of recs) {
      records++;
      typeCount.set(r.type, (typeCount.get(r.type) ?? 0) + 1);
      const s = () => snap(r);
      if (r.type === 24) {
        same(654, [s(), 48], () => extrudeGeometry(r), label(`extrude ${r.index}`), "extrudeGeometry");
        if (pool.extrude.length < 400) pool.extrude.push(r);
      }
      if (r.type === 34) {
        same(655, [s(), 48], () => sweepGeometry(r), label(`sweep ${r.index}`), "sweepGeometry");
        if (pool.sweep.length < 400) pool.sweep.push(r);
      }
      if (r.type === 38) {
        same(656, [s(), 48], () => multiExtrudeGeometry(r), label(`loft ${r.index}`), "multiExtrudeGeometry");
        if (pool.multi.length < 400) pool.multi.push(r);
      }
      if (r.type === 24 || r.type === 34 || r.type === 38) allSolids.push(r);
      if (r.type === 4) same(650, [s(), 48], () => ovalRing(r, 48), label(`oval ${r.index}`), "ovalRing");
      if (PROFILE_TYPES.has(r.type)) {
        same(652, [s(), 48], () => profileRing(r), label(`profile ${r.index}`), "profileRing");
        const ring = safe(() => profileRing(r));
        if (ring && (r.type === 3 || r.type === 5 || r.type === 21) && r.children.length === 0 && profPool.length < 300) profPool.push(r);
        if (ring) {
          same(651, [ring, 1], () => ringTurning(ring, 1), label(`turn ${r.index}`), "ringTurning");
          same(651, [ring, -1], () => ringTurning(ring, -1), label(`unturn ${r.index}`), "ringTurning");
          same(653, [ring], () => asList(bridgesOf(ring)), label(`bridges ${r.index}`), "bridgesOf");
          same(657, [ring], () => signedArea(ring), label(`area ${r.index}`), "signedArea");
          same(658, [ring, ring.length / 2 + 2], () => splitTo(ring, ring.length / 2 + 2), label(`split ${r.index}`), "splitTo");
          same(659, [ring, ringTurning(ring, -1)], () => leastTwist(ring, ringTurning(ring, -1)), label(`twist ${r.index}`), "leastTwist");
        }
      }
      if (r.children.length) {
        same(660, [s()], () => heldData(r), label(`held ${r.index}`), "heldData");
        same(674, [s()], () => objectChildren(r).map((c) => r.children.indexOf(c)), label(`objects ${r.index}`), "objectChildren");
        same(665, [s()], () => isProfileGroup(r), label(`profile group ${r.index}`), "isProfileGroup");
        same(666, [s()], () => isSelectionGroup(r), label(`selection group ${r.index}`), "isSelectionGroup");
        same(668, [s()], () => isPathGroup(r), label(`path group ${r.index}`), "isPathGroup");
        same(669, [s()], () => isWallHoleGroup(r), label(`wall hole group ${r.index}`), "isWallHoleGroup");
        same(670, [s()], () => isSourceGroup(r), label(`source group ${r.index}`), "isSourceGroup");
        same(667, [s(), "gtap"], () => hasAuxTag(r, "gtap"), label(`aux tag ${r.index}`), "hasAuxTag");
        same(671, [s()], () => selectionHidden3d(r), label(`selection hidden ${r.index}`), "selectionHidden3d");
        same(673, [s(), "htap"], () => tdmdRec(r, "htap"), label(`tdmd ${r.index}`), "tdmdRec");
        same(672, [s()], () => tinGeometry(r), label(`tin ${r.index}`), "tinGeometry");
        if (r.type === 84) {
          pool.solid.push(r);
          const ops = objectChildren(r);
          const runs = ops.map((op) => runsOf(op));
          const total = runs.reduce((n, rs) => n + rs.reduce((m, o) => m + o.triangles.length / 9, 0), 0);
          if (total <= CAP_TRIANGLES) {
            const operands = ops.map((op, i) => operandOf(op, runs[i]!, csgLimit()));
            ops.forEach((op, i) => {
              same(662, [snap(op), runs[i]!.map((o) => o.triangles), CREASE_COS, csgLimit()], () => operandOf(op, runs[i]!, csgLimit()), label(`operand ${r.index}.${i}`), "operandOf");
            });
            same(663, [operands, CREASE_COS, csgLimit()], () => subtractionOf(operands), label(`subtraction ${r.index}`), "subtractionOf");
            same(661, [runs.flat().map((o) => o.triangles)], () => joined(runs.flat()), label(`joined ${r.index}`), "joined");
          }
        }
        if (r.type === 11 || r.type === 86) pool.plugin.push(r);
      }
      if (r.type === 76) same(664, [r.data], () => auxTag(r.data), label(`aux ${r.index}`), "auxTag");
    }
  }
  console.log(`public samples: ${files.length} files, ${records} records; types: ${[...typeCount].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([t, c]) => `${t}:${c}`).join(" ")}`);
  console.log(`  pools: ${pool.extrude.length} extrudes, ${pool.sweep.length} sweeps, ${pool.multi.length} lofts, ${pool.solid.length} solids, ${pool.plugin.length} groups`);
  section("public samples");
}

// ---- made-up rings ----------------------------------------------------------------------------------------------------

function randomRing(rng: Rng, pairs: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < pairs; i++) {
    const roll = rng.next();
    const v = (): number => {
      if (roll < 0.6) return rng.range(-100, 100);
      if (roll < 0.75) return rng.int(-3, 3);
      if (roll < 0.8) return -0;
      if (roll < 0.85) return NaN;
      if (roll < 0.88) return Infinity;
      return rng.range(-1, 1);
    };
    if (i > 0 && rng.chance(0.12)) {
      out.push(out[out.length - 2]!, out[out.length - 1]!);
    } else {
      out.push(v(), v());
    }
  }
  return out;
}

function ringSection(rng: Rng, rounds: number): void {
  for (let k = 0; k < rounds; k++) {
    const pairs = rng.chance(0.05) ? rng.int(250, 260) : rng.int(0, 40);
    const ring = randomRing(rng, pairs);
    const label = `ring ${k}`;
    same(651, [ring, 1], () => ringTurning(ring, 1), `${label} turn`, "ringTurning");
    same(651, [ring, -1], () => ringTurning(ring, -1), `${label} unturn`, "ringTurning");
    same(653, [ring], () => asList(bridgesOf(ring)), `${label} bridges`, "bridgesOf");
    same(657, [ring], () => signedArea(ring), `${label} area`, "signedArea");
    const n = pairs + rng.int(-2, 6);
    same(658, [ring, n], () => splitTo(ring, n), `${label} split`, "splitTo");
    const base = rng.chance(0.5) ? ring.slice().reverse() : randomRing(rng, rng.chance(0.03) ? rng.int(510, 520) : rng.int(0, 30));
    same(659, [base, ring], () => leastTwist(base, ring), `${label} twist`, "leastTwist");
  }
  // edge cases, by hand
  const edge: number[][] = [[], [0, 0], [1, 2, 3, 4], [0, 0, 0, 0, 0, 0], [1, 1, 2, 2, 1, 1], [0, 0, 1, 0, 0, 1], [NaN, 0, 1, 1, 2, 3]];
  for (const e of edge) {
    same(651, [e, 1], () => ringTurning(e, 1), `edge ${e.length} turn`, "ringTurning");
    same(653, [e], () => asList(bridgesOf(e)), `edge ${e.length} bridges`, "bridgesOf");
    same(657, [e], () => signedArea(e), `edge ${e.length} area`, "signedArea");
    same(658, [e, 3], () => splitTo(e, 3), `edge ${e.length} split`, "splitTo");
    same(659, [e, e], () => leastTwist(e, e), `edge ${e.length} twist`, "leastTwist");
  }
  section("made-up rings");
}

// ---- mutated sample solids -----------------------------------------------------------------------------------------

const ZS = [NaN, Infinity, -Infinity, 0, 1e300, -5];

function mutatedSolids(rng: Rng, rounds: number): void {
  const steps = [8, 48, 96];
  for (let k = 0; k < rounds; k++) {
    const st = rng.pick(steps);
    setTurnSteps(st);
    if (pool.extrude.length) {
      const base = rng.pick(pool.extrude);
      if (!base.children.some((c) => c.type === 4)) {
        const cut = rng.chance(0.25) ? rng.int(1, 0xcc) : 0;
        const z1 = rng.chance(0.5) ? rng.pick(ZS) : rng.range(-500, 5000);
        const z0 = rng.chance(0.5) ? rng.pick(ZS) : rng.range(-500, 5000);
        const r = withData(
          base,
          (d) => {
            setF64(d, OWN_BOX_Z1, z1);
            setF64(d, OWN_BOX_Z0, z0);
          },
          cut,
        );
        same(654, [snap(r), st], () => extrudeGeometry(r), `mutated extrude ${k} at ${st}`, "extrudeGeometry");
      }
    }
    if (pool.multi.length) {
      const base = rng.pick(pool.multi);
      const z1 = rng.chance(0.5) ? rng.pick(ZS) : rng.range(-500, 5000);
      const cut = rng.chance(0.2) ? rng.int(1, 0xcc) : 0;
      const r = withData(
        base,
        (d) => {
          setF64(d, OWN_BOX_Z1, z1);
          setF64(d, OWN_BOX_Z0, rng.range(-10, 10));
        },
        cut,
      );
      same(656, [snap(r), st], () => multiExtrudeGeometry(r), `mutated loft ${k} at ${st}`, "multiExtrudeGeometry");
    }
    if (pool.sweep.length) {
      const base = rng.pick(pool.sweep);
      const arc = rng.pick([NaN, -1, 0, 0.5, 359.9, 360, 360.5, 3600, 1e9, 1e300, -Infinity, Infinity, rng.range(0, 720)]);
      const pitch = rng.pick([0, NaN, 1e6, -3.5, 1e300, 0.001, rng.range(-50, 50)]);
      const segment = rng.pick([0, -1, 1e-4, 5, 90, 90.5, NaN, 5e-324, rng.range(0.5, 30)]);
      const start = rng.pick([NaN, 0, 720.5, -1e9, rng.range(-360, 360)]);
      const cut = rng.chance(0.2) ? rng.int(1, 0x160) : 0;
      const r = withData(
        base,
        (d) => {
          setF64(d, 0x158, arc);
          setF64(d, 0x140, pitch);
          setF64(d, 0x148, segment);
          setF64(d, 0x150, start);
        },
        cut,
      );
      same(655, [snap(r), st], () => sweepGeometry(r), `mutated sweep ${k} at ${st}`, "sweepGeometry");
    }
  }
  setTurnSteps(48);
  section("mutated solids");
}

// ---- made-up groups, aux and TIN records ----------------------------------------------------------------------------

const TAGS = ["gorp", "gles", "gtap", "gchw", "ggcw", "TDMD", "pNIT", "tNIT", "eNIT", "xxxx", "gtap", "gles"];
const KINDS = ["htap", "ttwr", "eMeT", "gtap", "xxxx"];
const TYPES = [11, 76, 86, 24, 25, 34, 38, 40, 83, 84, 114, 15, 0, 21, 3, 17];

function randomRecord(rng: Rng, depth: number): Rec {
  const type = rng.pick(TYPES);
  const len = type === 76 && rng.chance(0.2) ? rng.int(0x30, 0x58) : rng.int(0x80, 0x180);
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) if (rng.chance(0.05)) d[i] = rng.int(0, 255);
  d[0x19] = type;
  d[0x08] = rng.chance(0.3) ? 1 : 0;
  if (type === 76) {
    setTag(d, 0x50, rng.pick(TAGS));
    if (rng.chance(0.5)) setTag(d, 0x56, rng.pick(KINDS));
  }
  const kids: Rec[] = [];
  if (depth > 0) {
    const n = rng.int(0, 4);
    for (let i = 0; i < n; i++) kids.push(randomRecord(rng, depth - 1));
  }
  return made(d, kids);
}

function groupSection(rng: Rng, rounds: number): void {
  for (let k = 0; k < rounds; k++) {
    const r = randomRecord(rng, 3);
    const label = `group ${k}`;
    same(665, [snap(r)], () => isProfileGroup(r), `${label} profile`, "isProfileGroup");
    same(666, [snap(r)], () => isSelectionGroup(r), `${label} selection`, "isSelectionGroup");
    same(668, [snap(r)], () => isPathGroup(r), `${label} path`, "isPathGroup");
    same(669, [snap(r)], () => isWallHoleGroup(r), `${label} wall hole`, "isWallHoleGroup");
    same(670, [snap(r)], () => isSourceGroup(r), `${label} source`, "isSourceGroup");
    const tag = rng.pick(["gtap", "gles", "TDMD", "xxxx", ""]);
    same(667, [snap(r), tag], () => hasAuxTag(r, tag), `${label} has ${tag}`, "hasAuxTag");
    same(671, [snap(r)], () => selectionHidden3d(r), `${label} hidden`, "selectionHidden3d");
    const kind = rng.pick(KINDS);
    same(673, [snap(r), kind], () => tdmdRec(r, kind), `${label} tdmd ${kind}`, "tdmdRec");
    same(674, [snap(r)], () => objectChildren(r).map((c) => r.children.indexOf(c)), `${label} objects`, "objectChildren");
    same(660, [snap(r)], () => heldData(r), `${label} held`, "heldData");
    same(664, [r.data], () => auxTag(r.data), `${label} aux tag`, "auxTag");
  }
  section("made-up groups");
}

function tinOwner(rng: Rng): Rec {
  const np = rng.int(0, 12);
  const stride = rng.pick([24, 32, 40, rng.int(20, 60)]);
  const pBytes = 0x58 + stride * np + (rng.chance(0.2) ? rng.int(1, 9) : 0);
  const p = new Uint8Array(pBytes);
  p[0x19] = 76;
  setTag(p, 0x50, "pNIT");
  for (let i = 0x58; i + 8 <= pBytes; i += 8) setF64(p, i, rng.chance(0.03) ? NaN : rng.range(-200, 200));
  const nt = rng.int(0, 10);
  const tBytes = 0x58 + 51 * nt + (rng.chance(0.2) ? rng.int(1, 50) : 0);
  const t = new Uint8Array(tBytes);
  t[0x19] = 76;
  setTag(t, 0x50, "tNIT");
  for (let i = 0; i < nt; i++) {
    for (let j = 0; j < 3; j++) setU32(t, 0x58 + 51 * i + 8 * j, rng.chance(0.05) ? np + rng.int(0, 2) : rng.int(0, Math.max(0, np - 1)));
    setU32(t, 0x58 + 51 * i + 12, rng.chance(0.05) ? 1 : 0);
  }
  const counted = rng.int(0, np + 2);
  const e = new Uint8Array(0x58 + 8 * counted);
  e[0x19] = 76;
  setTag(e, 0x50, "eNIT");
  const kids = [made(p), made(t)];
  if (rng.chance(0.7)) kids.push(made(e));
  const owner = made(new Uint8Array(0x100), kids);
  owner.data[0x19] = 86;
  owner.rekey();
  return owner;
}

function tinSection(rng: Rng, rounds: number): void {
  for (let k = 0; k < rounds; k++) {
    const owner = tinOwner(rng);
    same(672, [snap(owner)], () => tinGeometry(owner), `tin ${k}`, "tinGeometry");
  }
  section("made-up terrain");
}

// ---- made-up solids: operands as meshes -----------------------------------------------------------------------------

/** An axis-aligned box as 12 triangles. */
function boxTris(x: number, y: number, z: number, s: number): number[] {
  const p = (i: number): number[] => [x + (i & 1 ? s : 0), y + (i & 2 ? s : 0), z + (i & 4 ? s : 0)];
  const faces = [
    [0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of faces) for (const [i, j, k] of [[a, b, c], [a, c, d]]) out.push(...p(i!), ...p(j!), ...p(k!));
  return out;
}

function solidSection(rng: Rng, rounds: number): void {
  for (let k = 0; k < rounds; k++) {
    const kind = rng.pick([1, 3, 0]);
    const type = rng.chance(0.85) ? 84 : 24;
    const data = new Uint8Array(0x180);
    data[0x19] = type;
    data[0x17d] = kind;
    const opRec = made(data);
    const nRuns = rng.int(0, 3);
    const runs: Float64Array[] = [];
    for (let i = 0; i < nRuns; i++) {
      const boxes = rng.int(1, 2);
      const all: number[] = [];
      for (let b = 0; b < boxes; b++) all.push(...boxTris(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1), rng.range(0.5, 2)));
      runs.push(Float64Array.from(all));
    }
    const objs = runs.map((t) => ({ triangles: t }));
    same(662, [snap(opRec), runs, CREASE_COS, csgLimit()], () => operandOf(opRec, objs, csgLimit()), `operand ${k}`, "operandOf");
    const operands = runs.map((t) => operandOf(opRec, [{ triangles: t }], csgLimit()));
    same(663, [operands, CREASE_COS, csgLimit()], () => subtractionOf(operands, csgLimit()), `subtraction ${k}`, "subtractionOf");
    same(661, [runs], () => joined(objs), `joined ${k}`, "joined");
  }
  section("made-up solids");
}

// ---- deep nesting and the turn-step normalisation -----------------------------------------------------------------

function deepSection(): void {
  for (const depth of [1000, 1100, 1400]) {
    let inner = made(new Uint8Array(0x80), []);
    inner.data[0x19] = 84;
    inner.rekey();
    for (let i = 0; i < depth; i++) {
      const d = new Uint8Array(0x80);
      d[0x19] = 11;
      inner = made(d, [inner]);
    }
    const plugin = inner;
    same(671, [snap(plugin)], () => selectionHidden3d(plugin), `deep ${depth} hidden`, "selectionHidden3d");
    same(670, [snap(plugin)], () => isSourceGroup(plugin), `deep ${depth} source`, "isSourceGroup");
  }
  section("deep nesting");
}

function turnSection(): void {
  for (const s of [0, 1, 7.6, 8, 8.4, 48, 96.5, 96, NaN, Infinity, -Infinity, -3, 2.5]) {
    setTurnSteps(s);
    const want = currentTurnSteps();
    same(675, [s], () => want, `turn steps ${s}`, "turnSteps");
  }
  setTurnSteps(48);
}

// ---- made-up solids from real profiles: sweeps and lofts ---------------------------------------------------------------

function syntheticSolids(rng: Rng, rounds: number): void {
  if (profPool.length < 2) {
    console.log("synthetic solids: no profiles in the samples to build from");
    return;
  }
  const pick = (): Rec => rng.pick(profPool);
  for (let k = 0; k < rounds; k++) {
    const d = new Uint8Array(0x170);
    d[0x19] = 34;
    setF64(d, 0x158, rng.pick([360, 180, 720, 90]));
    setF64(d, 0x148, rng.pick([5.625, 15, 2, 0.5]));
    setF64(d, 0x140, rng.pick([0, 0, 4.25, -20]));
    setF64(d, 0x150, rng.pick([0, 12.5, -45]));
    const sweep = new Rec(d);
    const kids: Rec[] = [];
    if (rng.chance(0.6)) {
      const ld = new Uint8Array(0x80);
      ld[0x19] = 17;
      ld[0x08] = 1;
      setF64(ld, 0x70, rng.range(-300, 300));
      kids.push(new Rec(ld));
    }
    kids.push(adopt(pick(), sweep));
    sweep.children = kids;
    kids.forEach((c) => (c.parent = sweep));
    const label = `synthetic sweep ${k}`;
    setTurnSteps(48);
    same(655, [snap(sweep), 48], () => sweepGeometry(sweep), label, "sweepGeometry");
    const bad = withData(sweep, (x) => setF64(x, 0x158, rng.pick([NaN, 1e9, -1, 1e300])), rng.chance(0.2) ? rng.int(1, 0x40) : 0);
    same(655, [snap(bad), 16], () => sweepGeometry(bad), `${label} varied`, "sweepGeometry");

    const ld2 = new Uint8Array(0x100);
    ld2[0x19] = 38;
    const loft = new Rec(ld2);
    const n = rng.int(2, 4);
    loft.children = [];
    for (let i = 0; i < n; i++) loft.children.push(adopt(pick(), loft));
    same(656, [snap(loft), 48], () => multiExtrudeGeometry(loft), `synthetic loft ${k}`, "multiExtrudeGeometry");
    const lz = withData(loft, (x) => {
      setF64(x, OWN_BOX_Z1, rng.pick(ZS));
      setF64(x, OWN_BOX_Z0, rng.range(-20, 20));
    });
    same(656, [snap(lz), 24], () => multiExtrudeGeometry(lz), `synthetic loft ${k} z`, "multiExtrudeGeometry");
    const ex = new Rec(new Uint8Array(0x100));
    ex.data[0x19] = 24;
    ex.rekey();
    ex.children = [adopt(pick(), ex)];
    setF64(ex.data, OWN_BOX_Z1, rng.range(10, 900));
    setF64(ex.data, OWN_BOX_Z0, rng.range(-100, 10));
    same(654, [snap(ex), 48], () => extrudeGeometry(ex), `synthetic extrude ${k}`, "extrudeGeometry");
  }
  setTurnSteps(48);
  section("made-up sweeps and lofts");
}

// ---- made-up ovals, and the workload for the timing --------------------------------------------------------------------

/** An oval profile: its rectangle layout's frame (origin, unit x axis, width, height) and its box, as the samples store them. */
function makeOval(rng: Rng): Rec {
  const d = new Uint8Array(0xc0);
  d[0x19] = 4;
  d[0x08] = 1;
  const x0 = rng.range(-50, 50);
  const y0 = rng.range(-50, 50);
  const w = rng.chance(0.1) ? rng.pick([0, -4, NaN]) : rng.range(0.5, 80);
  const h = rng.range(0.5, 80);
  setF64(d, 0x68, y0);
  setF64(d, 0x70, x0);
  setF64(d, 0x78, y0 + h);
  setF64(d, 0x80, x0 + w);
  setF64(d, 0x8c, y0);
  setF64(d, 0x94, x0);
  setF64(d, 0x9c, 0);
  setF64(d, 0xa4, 1);
  setF64(d, 0xac, w);
  setF64(d, 0xb4, h);
  return new Rec(d);
}

function ovalSection(rng: Rng, rounds: number): void {
  for (let k = 0; k < rounds; k++) {
    const o = makeOval(rng);
    const steps = rng.pick([8, 16, 48, 96]);
    setTurnSteps(steps);
    same(650, [snap(o), steps], () => ovalRing(o, steps), `oval ${k}`, "ovalRing");
    same(652, [snap(o), steps], () => profileRing(o), `oval profile ${k}`, "profileRing");
    const ex = new Rec(new Uint8Array(0x100));
    ex.data[0x19] = 24;
    ex.rekey();
    ex.children = [adopt(o, ex)];
    setF64(ex.data, OWN_BOX_Z1, rng.range(1, 50));
    setF64(ex.data, OWN_BOX_Z0, 0);
    same(654, [snap(ex), steps], () => extrudeGeometry(ex), `oval extrude ${k}`, "extrudeGeometry");
  }
  setTurnSteps(48);
  section("made-up ovals");
}

/** A sweep of one of the samples' profiles (or a 3 to 6 profile loft), for the timing. */
function workSolid(rng: Rng): Rec {
  if (rng.chance(0.5)) {
    const d = new Uint8Array(0x170);
    d[0x19] = 34;
    setF64(d, 0x158, 360);
    setF64(d, 0x148, rng.pick([5.625, 2.5]));
    const sw = new Rec(d);
    sw.children = [adopt(rng.pick(profPool), sw)];
    return sw;
  }
  const lo = new Rec(new Uint8Array(0x100));
  lo.data[0x19] = 38;
  lo.rekey();
  lo.children = [];
  const n = rng.int(3, 6);
  for (let i = 0; i < n; i++) lo.children.push(adopt(rng.pick(profPool), lo));
  return lo;
}

// ---- run ----------------------------------------------------------------------------------------------------------

sampleSection();
const rng = new Rng(20261211);
ringSection(rng, 1500 * ROUNDS);
mutatedSolids(rng, 400 * ROUNDS);
syntheticSolids(rng, 150 * ROUNDS);
ovalSection(rng, 150 * ROUNDS);
groupSection(rng, 1500 * ROUNDS);
tinSection(rng, 300 * ROUNDS);
solidSection(rng, 300 * ROUNDS);
deepSection();
turnSection();

// ---- timing: extrude + sweep + loft over every such record: the largest public sample, then all of the samples ----------

function timeSolids(name: string, all: Rec[]): void {
  const tsOf = (r: Rec) => (r.type === 24 ? extrudeGeometry(r) : r.type === 34 ? sweepGeometry(r) : multiExtrudeGeometry(r));
  // records whose TypeScript throws (a short record read past its end) are compared in the sections above, not timed
  const recs = all.filter((r) => {
    try {
      tsOf(r);
      return true;
    } catch {
      return false;
    }
  });
  const tsPass = () => {
    setTurnSteps(48);
    const t = performance.now();
    const out = recs.map(tsOf);
    return { ms: performance.now() - t, out };
  };
  const modPass = () => {
    const t = performance.now();
    const input = recs.map((r) => snap(r));
    const out = wasm.strict(676, [input, 48]);
    return { ms: performance.now() - t, out };
  };
  tsPass();
  const ts = tsPass();
  modPass();
  const mod = modPass();
  const diff = differ(mod.out, ts.out);
  if (diff) fail(`timing list (${name}): ${diff}`);
  const kinds = [24, 34, 38].map((t) => `${recs.filter((r) => r.type === t).length} of type ${t}`).join(", ");
  console.log(`${name}: ${recs.length} solids (${kinds}), warm, copy in and out included`);
  const gave = ts.out.filter((x) => x !== null).length;
  console.log(`  ${gave} of ${recs.length} gave geometry; TypeScript ${ts.ms.toFixed(1)} ms, module ${mod.ms.toFixed(1)} ms (${(ts.ms / mod.ms).toFixed(2)}x)`);
}

{
  const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
  let big = "";
  let bigSize = 0;
  for (const f of walkDir(dir)) {
    const n = statSync(f).size;
    if (n > bigSize) [big, bigSize] = [f, n];
  }
  const recs = splitRecords(readContainer(new Uint8Array(readFileSync(big))).raw);
  buildTree(recs);
  timeSolids(`largest public sample ${big.split("/").pop()}`, recs.filter((r) => r.type === 24 || r.type === 34 || r.type === 38));
  timeSolids(`all public samples`, allSolids);
}

{
  // a made-up workload of sweeps and lofts over the samples' profiles, which the samples themselves are too small to show
  if (profPool.length) {
    const r2 = new Rng(7);
    const work: Rec[] = [];
    for (let i = 0; i < 300 * 2; i++) work.push(workSolid(r2));
    timeSolids("made-up: 600 sweeps and lofts over the samples' profiles", work);
  }
  // splitTo on long rings: the TypeScript and the module, which both scan the ring for its longest edge at each split
  for (const pts of [500, 1000, 2000]) {
    const ring = Array.from({ length: pts * 2 }, (_, i) => Math.sin(i * 0.37) * 100 + (i % 7));
    setTurnSteps(48);
    const t = performance.now();
    const want = splitTo(ring, pts * 4);
    const tsMs = performance.now() - t;
    const m = performance.now();
    const got = wasm.strict(658, [ring, pts * 4]);
    const modMs = performance.now() - m;
    const diff = differ(got, want);
    if (diff) fail(`splitTo ${pts} points: ${diff}`);
    console.log(`splitTo, ${pts} points to ${pts * 4}: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms`);
  }
}

console.log("");
console.log("timings (module vs TypeScript, summed over each operation's comparisons; both run on the same input):");
for (const [name, t] of timing) {
  console.log(`  ${name}: ${t.calls} calls (${t.values} gave a value, not null), module ${t.module.toFixed(1)} ms, TypeScript ${t.ts.toFixed(1)} ms`);
}
console.log(`handed to the TypeScript: ${handed}`);
console.log(`${compared.toLocaleString("en")} comparisons in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (shown.length) console.log(shown.join("\n"));
console.log(failures === 0 ? "all ok" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
