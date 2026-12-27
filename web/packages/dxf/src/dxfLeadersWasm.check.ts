// Checks the multiline, tolerance, trace and solid, leader and multileader readers, the leader arrows and names, the
// placements and numericCode of dxf.wasm (probe operations 50 to 58 in ../rust/src/leader.rs and mline.rs) against the
// TypeScript: read.ts's mlineShapes and mlinePartStyle (each MLINE part), toleranceShapes, the SOLID and TRACE outline,
// the LEADER line, multileader (its lines, arrowheads, dogleg, content and block), leaderArrows, leadersNamed,
// dxfPlacements and numericCode. The same values to the bit, or the same error. Run from web/:
//   npx tsx packages/dxf/src/dxfLeadersWasm.check.ts </dev/null
// Made-up cases (a seeded generator: multilines with every style flag and cap, fills, elements with their colours and line
// types, tolerances with their codes, traces and solids, leaders and multileaders with text and blocks, the same cut short
// and with values changed, and placements of every shape kind), and the public samples under DXF_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/dxf, recursively): each of their multilines, tolerances, traces, solids, leaders
// and multileaders, their leaders' names and their drawing's placements. A trap or a difference fails. A hand-off to the
// TypeScript (the module's error, or HandedToTypeScript) is counted, not compared. Multileaders' blocks are not drawn in
// the probe (the walk has no blocks: an insert of one is handed on), so the named-block branches are checked by the
// readers that own insert.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { DxfDrawing, DxfLineType, DxfStyle, Walk } from "./read.ts";
import { applyPt, entriesOf, leaderArrow, leaderArrows, leadersNamed, lwVertices, repeatedPoints, mlinePartStyle, mlineShapes, mlineStyleOf, multileader, numericCode, parseDxf, dxfPlacements, pointOf, polylineShape, push, rawOf, readPairs, sectionsOf, same, toleranceShapes, tracePoints } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- a seeded generator ---------------------------------------------------------------------------------------------

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261210);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const chance = (p: number): boolean => rand() < p;
const int = (n: number): number => Math.floor(rand() * n);

type P = { code: number; value: string };
type E = { type: string; pairs: P[] };
type Aff = { a: number; b: number; c: number; d: number; e: number; f: number };

const VALUES: readonly string[] = ["0", "1", "-1", "0.5", "2", "3.25", "1e3", "-250.5", "1e-9", "360", "45", "90", "180", "-90", "7", "12", "2.5", "100", "abc", "", "NaN", "Infinity", "-0", "1e400", "12.5x", " 45 ", "0.25", "4", "8", "16", "64", "255", "256", "-3", "0.8", "1.6", "3", "2"];
const TEXTS: readonly string[] = ["Hello", "{\\fArial|b0;Bold} x", "\\Pline^Jnext", "\\S1^2;", "%%c25", "^J", "\\U+00e9", "", "{", "}", "a\r\nb", "\\A1;x", "\\Ffoo;y", "{\\H2x;big}", "\\C1;red", "\\pxqc;", "a\\;b;c", "x\\Ly", "tol\\X2;z", "a\rb", "\\P", "é漢"];
const LTYPE_NAMES: readonly string[] = ["BYLAYER", "ByBlock", "continuous", "DASHED", "", "Hidden", "  dashed  ", "CENTER", "missing", "byblock", "CONTINUOUS"];

/** A value from the pool, or a number's text. */
const val = (): string => (chance(0.7) ? pick(VALUES) : String(Math.round((rand() * 2 - 1) * 1000) / 10));
const num = (): string => (chance(0.85) ? String(Math.round((rand() * 2 - 1) * 100000) / 1000) : pick(VALUES));
const p = (code: number, value: string): P => ({ code, value });

/** The pairs of a multiline's vertices and elements: each vertex's position, directions and elements with their offsets. */
function mlinePairs(): P[] {
  const out: P[] = [];
  const nv = int(6);
  for (let v = 0; v < nv; v++) {
    out.push(p(11, num()), p(21, num()));
    if (chance(0.8)) out.push(p(12, num()), p(22, num()));
    if (chance(0.8)) out.push(p(13, num()), p(23, num()));
    const ne = int(5);
    for (let j = 0; j < ne; j++) {
      const k = chance(0.85) ? int(3) : int(2) + 1;
      out.push(p(74, chance(0.9) ? String(k) : val()));
      for (let q = 0; q < k; q++) out.push(p(41, num()));
    }
    if (chance(0.2)) {
      out.push(p(74, "2"), p(41, num()), p(75, "0"), p(42, num()));
    }
  }
  if (chance(0.3)) out.push(p(75, "0"));
  out.push(p(2, pick(["STANDARD", "wall", "Wall2", ""])));
  out.push(p(70, String(int(1024))));
  out.push(p(71, pick(["0", "1", "2", "3", "2", "-2", "6", "8"])));
  if (chance(0.5)) out.push(p(40, num()));
  if (chance(0.3)) out.push(p(340, pick(["1A", "2B", "3C", "ZZ"])));
  if (chance(0.2)) out.push(p(pick([62, 8, 48, 93, 370, 210, 420]), val()));
  return out;
}

/** An MLINESTYLE: its flags, fill colour and elements (offset, colour and line type). */
function mlineStylePairs(): P[] {
  const out: P[] = [p(2, pick(["STANDARD", "Wall", ""])), p(70, String(int(1024)))];
  if (chance(0.7)) out.push(p(62, pick(["256", "0", "1", "7", "300", "-1", "2.5"])));
  if (chance(0.4)) out.push(p(420, pick(["16711680", "255", "0", "16777216", "-1", "8388608", "1e9"])));
  const ne = int(6);
  for (let j = 0; j < ne; j++) {
    out.push(p(49, num()));
    if (chance(0.7)) out.push(p(62, pick(["256", "0", "1", "7", "3", "300", "255", "12"])));
    if (chance(0.3)) out.push(p(420, pick(["16711680", "255", "0", "1234567", "-2"])));
    if (chance(0.7)) out.push(p(6, pick(LTYPE_NAMES)));
  }
  if (chance(0.3)) out.push(p(3, "desc"));
  return out;
}

function tolerancePairs(): P[] {
  const out: P[] = [p(10, num()), p(20, num())];
  if (chance(0.7)) out.push(p(11, num()), p(21, num()));
  out.push(p(1, pick(TEXTS.concat(["{\\Fgdt;n}\\Ptext^Jline", "\\Fgdt;a\\Fgdt;b;c", "{\\C2;x}", "\\", "\\x", "\\Lz;y", "A\\;B;C"]))));
  if (chance(0.2)) out.push(p(10, num()), p(20, num()));
  return out;
}

function quadPairs(): P[] {
  const out: P[] = [];
  const order = chance(0.5) ? [10, 11, 12, 13] : [10, 11, 13, 12];
  const n = pick([2, 3, 4, 4, 4]);
  for (let i = 0; i < n; i++) {
    const c = order[i];
    if (chance(0.95)) out.push(p(c, num()), p(c + 10, num()));
    else out.push(p(c, val()));
  }
  if (chance(0.3)) out.push(p(10, pick(["0", "1"])), p(20, pick(["0", "1"])));
  if (chance(0.3)) out.push(p(39, pick(["0", "1", "2", "-1"])));
  return out;
}

function leaderPairs(): P[] {
  const out: P[] = [];
  const n = int(6);
  for (let i = 0; i < n; i++) out.push(p(10, num()), p(20, num()));
  if (chance(0.5)) out.push(p(76, pick(["2", "3", "0"])));
  if (chance(0.3)) out.push(p(77, num()));
  return out;
}

/** A MULTILEADER: its top groups, its CONTEXT_DATA{ with the content and block, and its LEADER{s with their LEADER_LINE{s. */
function multileaderPairs(): P[] {
  const out: P[] = [p(170, pick(["0", "1", "2", "3", "-1"]))];
  if (chance(0.7)) out.push(p(291, pick(["0", "1", "2"])));
  if (chance(0.6)) out.push(p(42, num()));
  if (chance(0.4)) out.push(p(2, pick(["ARROW", "BLK", "", "_NONE", "missing"])));
  if (chance(0.5)) out.push(p(342, pick(["1A", "ZZ", "2B", ""])));
  const context: P[] = [];
  if (chance(0.8)) context.push(p(140, val()));
  if (chance(0.8)) context.push(p(290, pick(["0", "1", "1", "2"])));
  if (chance(0.8)) context.push(p(304, pick(TEXTS)));
  if (chance(0.6)) context.push(p(12, num()), p(22, num()));
  if (chance(0.6)) context.push(p(13, num()), p(23, num()));
  if (chance(0.5)) context.push(p(41, num()));
  if (chance(0.5)) context.push(p(171, pick(["1", "2", "3", "7"])));
  if (chance(0.7)) context.push(p(296, pick(["0", "1", "1"])));
  if (chance(0.5)) context.push(p(15, num()), p(25, num()));
  if (chance(0.5)) context.push(p(16, num()), p(26, num()));
  if (chance(0.4)) context.push(p(46, num()));
  if (chance(0.5)) context.push(p(341, pick(["1A", "ZZ", "2B"])));
  const leaders = int(4);
  for (let l = 0; l < leaders; l++) {
    const leader: P[] = [];
    if (chance(0.8)) leader.push(p(290, pick(["0", "1", "1"])));
    if (chance(0.8)) leader.push(p(10, num()), p(20, num()));
    if (chance(0.5)) leader.push(p(11, num()), p(21, num()));
    if (chance(0.5)) leader.push(p(40, num()));
    const lines = int(3);
    for (let k = 0; k < lines; k++) {
      const line: P[] = [];
      if (chance(0.6)) line.push(p(93, pick(["0", "1", "16", "32", "33", "48", "49", "63"])));
      if (chance(0.5)) line.push(p(170, pick(["0", "1", "2"])));
      if (chance(0.5)) line.push(p(40, num()));
      if (chance(0.5)) line.push(p(16, num()));
      if (chance(0.3)) line.push(p(341, pick(["1A", "ZZ", "2B", ""])));
      const pts = int(4);
      for (let q = 0; q < pts; q++) line.push(p(10, num()), p(20, num()));
      if (chance(0.2)) line.push(p(10, num()));
      if (chance(0.85)) leader.push(p(304, "LEADER_LINE{"), ...line, p(305, "}"));
      else leader.push(...line);
    }
    if (chance(0.85)) context.push(p(302, "LEADER{"), ...leader, p(303, "}"));
    else context.push(...leader);
  }
  if (chance(0.9)) out.push(p(300, "CONTEXT_DATA{"), ...context, p(301, "}"));
  else out.push(...context);
  if (chance(0.3)) out.push(p(340, "1A"));
  return out;
}

/** The made-up cases of one entity type: the generator, and every case cut short and with a value changed. */
function variants(gen: () => P[]): P[][] {
  const out: P[][] = [];
  for (let i = 0; i < 260; i++) {
    const base = gen();
    out.push(base);
    if (base.length > 0) {
      out.push(base.slice(0, int(base.length)));
      const changed = base.map((q) => ({ ...q }));
      changed[int(changed.length)].value = val();
      out.push(changed);
    }
  }
  return out;
}

// ---- the inputs of the probes --------------------------------------------------------------------------------------------

const AFFINES: readonly number[][] = [
  [1, 0, 0, 1, 0, 0],
  [2, 0, 0, 2, 5, -3],
  [0, 1, -1, 0, 0, 0],
  [0, 0, 0, 0, 0, 0],
  [1, 0.5, -0.25, 1, 1, 1],
  [-1, 0, 0, 1, 0, 0],
  [0.3, 0.2, 0.1, 0.7, 11, 12],
];

/** A style as the module and the TypeScript both take it: {color, index?, weight, lineType}. */
function styleInput(): { color: number; index?: number; lineType: { name: string; dashes: number[] } | null } {
  const aci = chance(0.5);
  const s: { color: number; index?: number; lineType: { name: string; dashes: number[] } | null } = aci ? { color: pick([1, 3, 7, 256, 0, 255]), index: pick([1, 3, 7, 0, 255]), lineType: null } : { color: pick([0, 0xff0000, 0x123456, 0xffffff]), lineType: null };
  if (chance(0.4)) s.lineType = { name: pick(["DASHED", "hidden", "CENTER", "continuous"]), dashes: pick([[5, -2.5], [0, 0], [10, -2, 1, -2], []]) };
  return s;
}

/** The drawing's line types (the module's table and the TypeScript's Map give the same names). */
function lineTypesInput(): { name: string; dashes: number[] }[] {
  const pool = [
    { name: "DASHED", dashes: [5, -2.5] },
    { name: "hidden", dashes: [0, 0] },
    { name: " center ", dashes: [10, -2, 1, -2] },
    { name: "CONTINUOUS", dashes: [] },
    { name: "ByBlock", dashes: [1, -1] },
    { name: "dashed", dashes: [2, -2] },
  ];
  return pool.filter(() => chance(0.6));
}

/** The probe input: the affine, the layer, the entity's own and insert's styles, the line types and $LTSCALE. */
function ctxInput(): Record<string, unknown> {
  return {
    m: pick(AFFINES),
    layer: pick(["0", "WALLS", "dims"]),
    own: styleInput(),
    byBlock: styleInput(),
    ltscale: pick([1, 0.5, 2, 0, -1]),
    lineTypes: lineTypesInput(),
    blocks: [] as string[],
  };
}

function affineOf(m: number[]): Aff {
  return { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] };
}

/** The walk of a probe: its tables hold the line types the input gives, as the TypeScript's Map (last name wins). */
function walkOf(input: Record<string, unknown>): Walk {
  const lineTypes = new Map<string, DxfLineType>();
  for (const lt of input.lineTypes as { name: string; dashes: number[] }[]) lineTypes.set(lt.name.trim().toUpperCase(), { name: lt.name, dashes: lt.dashes });
  const w = {
    blocks: new Map(),
    tables: { layers: new Map(), lineTypes, styles: new Map(), ltscale: input.ltscale as number, views: [] },
    insunits: 0,
    xrefs: new Map(),
    materials: new Map(),
    sources: new Map(),
    images: new Map(),
    missing: new Set(),
    underlays: new Set(),
    underlayFrames: [],
    open: [],
    hidden: new Set(),
    entities: [] as unknown[],
    skipped: {} as Record<string, number>,
    copies: 0,
    meshes: [],
    solids: [],
    rays: [],
    current: null,
    lights: [],
    faceRun: null,
  };
  return w as unknown as Walk;
}

/** The style of an input as a DxfStyle (no weight given, as the probes give it). */
function dxfStyle(s: { color: number; index?: number; lineType: { name: string; dashes: number[] } | null }): DxfStyle {
  const o: Record<string, unknown> = { color: s.color, weight: null, lineType: s.lineType ? { name: s.lineType.name, dashes: s.lineType.dashes } : null };
  if (s.index !== undefined) o.index = s.index;
  return o as unknown as DxfStyle;
}

function placeOf(input: Record<string, unknown>): Record<string, unknown> {
  return { m: affineOf(input.m as number[]), m3: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], layer: null, prefix: "", depth: 0, byBlock: dxfStyle(input.byBlock as never) };
}

/** An entity's output as the module gives it: its type, layer, shape and style (with no handle, data or attribute). */
function normStyle(s: DxfStyle): Record<string, unknown> {
  const o: Record<string, unknown> = { color: s.color };
  if (s.index !== undefined) o.index = s.index;
  o.weight = null;
  o.lineType = s.lineType ? { name: s.lineType.name, dashes: [...s.lineType.dashes] } : null;
  return o;
}

function normEntity(x: { type: string; layer: string; shape: unknown; style: DxfStyle }): Record<string, unknown> {
  return { type: x.type, layer: x.layer, shape: x.shape, style: normStyle(x.style) };
}

/** The output of a walk: its entities and its skip counts. */
function walkOut(w: Walk): Record<string, unknown> {
  return { entities: (w.entities as { type: string; layer: string; shape: unknown; style: DxfStyle }[]).map(normEntity), skipped: { ...w.skipped } };
}

// ---- comparing one call -------------------------------------------------------------------------------------------------

const counts: Record<string, { compared: number; handed: number; diffs: number }> = {};
let firstDiff = "";
let firstHanded = "";
const coverage: Record<string, number> = {};
function tally(key: string, n = 1): void {
  coverage[key] = (coverage[key] ?? 0) + n;
}

/** The module's answer on the arguments: its value, or handed when the module gives the TypeScript the input. */
function rustCall(op: number, args: unknown[]): { ok?: unknown; handed?: boolean; error?: string } {
  try {
    return { ok: wasm.strict(op, args) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: true };
    if (e instanceof WebAssembly.RuntimeError) return { error: `TRAP ${e.message}` };
    return { error: (e as Error).message };
  }
}

/** The TypeScript's answer, or the message it throws. */
function tsRun(f: () => unknown): { ok?: unknown; error?: string } {
  try {
    return { ok: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Compares one probe call on one input with the TypeScript's run of it. */
function compareCase(group: string, op: number, input: Record<string, unknown>, ts: () => unknown): void {
  const c = (counts[group] ??= { compared: 0, handed: 0, diffs: 0 });
  const r = rustCall(op, [input]);
  if (r.handed) {
    c.handed++;
    firstHanded ||= `${group}: ${JSON.stringify(input).slice(0, 160)}`;
    return;
  }
  c.compared++;
  if (r.error !== undefined) {
    c.diffs++;
    if (!firstDiff) firstDiff = `${group}: ${r.error}`;
    return;
  }
  const t = tsRun(ts);
  if (t.error !== undefined) {
    c.diffs++;
    if (!firstDiff) firstDiff = `${group}: the TypeScript throws ${t.error} where the module gives a value`;
    return;
  }
  const d = differ(r.ok, t.ok);
  if (d) {
    c.diffs++;
    if (!firstDiff) firstDiff = `${group}: ${d} (input ${JSON.stringify(input).slice(0, 200)})`;
  }
}

// ---- the probes -----------------------------------------------------------------------------------------------------------

/** The MLINE case of read.ts (its parts, each pushed with its part's style). */
function mlineTs(input: Record<string, unknown>, entity: E, style: E | null): () => unknown {
  return () => {
    const w = walkOf(input);
    const sty = style ? mlineStyleOf(style) : undefined;
    const m = affineOf(input.m as number[]);
    const parts = mlineShapes(m, entity, sty);
    const place = placeOf(input) as never;
    const own = dxfStyle(input.own as never);
    if (parts.length === 0) w.skipped[entity.type] = (w.skipped[entity.type] ?? 0) + 1;
    for (const part of parts) push(w, entity.type, input.layer as string, part.shape, mlinePartStyle(w, entity as never, place, own, sty, part.element));
    tally(`MLINE parts ${parts.length > 0 ? "drawn" : "none"}`);
    tally(sty ? "MLINE with a style" : "MLINE plain");
    return walkOut(w);
  };
}

function toleranceTs(input: Record<string, unknown>, entity: E): () => unknown {
  return () => {
    const w = walkOf(input);
    const shapes = toleranceShapes(affineOf(input.m as number[]), entity as never);
    if (shapes.length === 0) w.skipped[entity.type] = (w.skipped[entity.type] ?? 0) + 1;
    for (const s of shapes) push(w, entity.type, input.layer as string, s, dxfStyle(input.own as never));
    tally(`TOLERANCE shapes ${shapes.length}`);
    return walkOut(w);
  };
}

function solidTs(input: Record<string, unknown>, entity: E): () => unknown {
  return () => {
    const w = walkOf(input);
    const m = affineOf(input.m as number[]);
    const pts = [10, 11, 13, 12].map((c) => pointOf(entity as never, c)).filter((q): q is { x: number; y: number } => q !== null);
    const outline = pts.filter((q, i) => i === 0 || !same(q, pts[i - 1]));
    if (outline.length > 1 && same(outline[0], outline[outline.length - 1])) outline.pop();
    push(w, entity.type, input.layer as string, outline.length >= 3 ? { kind: "fill", rings: [outline.map((q) => applyPt(m, q))] } : null, dxfStyle(input.own as never));
    tally(`${entity.type} outline ${outline.length >= 3 ? "filled" : "none"}`);
    return walkOut(w);
  };
}

function leaderTs(input: Record<string, unknown>, entity: E): () => unknown {
  return () => {
    const w = walkOf(input);
    const m = affineOf(input.m as number[]);
    const pts = entity.pairs.filter((q) => q.code === 10).length;
    const shape = pts >= 2 ? polylineShape(m, tracePoints(lwVertices(entity as never), false), false) : null;
    push(w, entity.type, input.layer as string, shape, dxfStyle(input.own as never));
    // its arrowhead (read.ts's LEADER case): the first point, toward the second, unless group 71 is 0, sized by leadersNamed's group
    const [tip, toward] = repeatedPoints(entity as never, 10);
    const arrow = tip && toward && Number(entity.pairs.find((q) => q.code === 71)?.value ?? 1) !== 0;
    if (arrow) leaderArrow(w, placeOf(input) as never, m, entity as never, input.layer as string, dxfStyle(input.own as never), tip, toward, Number(entity.pairs.find((q) => q.code === 9001)?.value ?? 2.5), "");
    tally(`LEADER ${shape ? "drawn" : "none"}`);
    return walkOut(w);
  };
}

function multileaderTs(input: Record<string, unknown>, entity: E): () => unknown {
  return () => {
    const w = walkOf(input);
    const m = affineOf(input.m as number[]);
    multileader(w, placeOf(input) as never, m, entity as never, input.layer as string, dxfStyle(input.own as never));
    tally("MULTILEADER", 1);
    return walkOut(w);
  };
}

/** Probe 50 to 54 on one entity with its input. */
function probes(group: string, input: Record<string, unknown>, entity: E): void {
  const ent = { type: entity.type, pairs: entity.pairs };
  if (entity.type === "MLINE") {
    compareCase(`${group} MLINE`, 50, { ...input, entity: ent, mlineStyle: null }, mlineTs(input, ent, null));
  } else if (entity.type === "TOLERANCE") {
    compareCase(`${group} TOLERANCE`, 51, { ...input, entity: ent }, toleranceTs(input, ent));
  } else if (entity.type === "TRACE" || entity.type === "SOLID") {
    compareCase(`${group} ${entity.type}`, 52, { ...input, entity: ent }, solidTs(input, ent));
  } else if (entity.type === "LEADER") {
    compareCase(`${group} LEADER`, 53, { ...input, entity: ent }, leaderTs(input, ent));
  } else if (entity.type === "MULTILEADER") {
    compareCase(`${group} MULTILEADER`, 54, { ...input, entity: ent }, multileaderTs(input, ent));
  }
}

// ---- the made-up cases ----------------------------------------------------------------------------------------------------

for (const pairs of variants(mlinePairs)) {
  const input = ctxInput();
  const entity: E = { type: "MLINE", pairs };
  const withStyle: Record<string, unknown> = { ...input, entity, mlineStyle: { type: "MLINESTYLE", pairs: mlineStylePairs() } };
  const style = withStyle.mlineStyle as E;
  compareCase("MLINE with style", 50, withStyle, mlineTs(input, entity, style));
  compareCase("MLINE plain", 50, { ...input, entity, mlineStyle: null }, mlineTs(input, entity, null));
}

for (const pairs of variants(tolerancePairs)) {
  const input = ctxInput();
  probes("tolerance", input, { type: "TOLERANCE", pairs });
}
for (const pairs of variants(quadPairs)) {
  const input = ctxInput();
  probes("outline", input, { type: pick(["SOLID", "TRACE"]), pairs });
}
for (const pairs of variants(leaderPairs)) {
  const input = ctxInput();
  probes("leader", input, { type: "LEADER", pairs });
}
for (const pairs of variants(multileaderPairs)) {
  const input = ctxInput();
  probes("multileader", input, { type: "MULTILEADER", pairs });
}

// the leader arrows: a handle's block is the name the names give (or "")
const arrowCases = variants(multileaderPairs);
for (let i = 0; i < 700; i++) {
  const pairs = arrowCases[int(arrowCases.length)] ?? [];
  const names: Record<string, string> = {};
  for (const h of ["1A", "ZZ", "2B", "", "  1a "]) if (chance(0.5)) names[h.trim().toUpperCase()] = pick(["ARROW", "_NONE", "BLK", "", "dot"]);
  const names2 = new Map(Object.entries(names));
  compareCase("leader arrows", 55, { pairs, names }, () => leaderArrows(pairs as never, (h) => names2.get(h.trim().toUpperCase()) ?? ""));
}
tally("leader arrows", 700);

// the names of the leaders: the entities against the tables' block records
for (let i = 0; i < 400; i++) {
  const entities: E[] = [];
  for (let k = 0; k < 1 + int(3); k++) entities.push({ type: chance(0.8) ? "MULTILEADER" : "LINE", pairs: multileaderPairs() });
  const tables: E[] = [];
  for (let k = 0; k < int(4); k++) tables.push({ type: chance(0.8) ? "BLOCK_RECORD" : "LAYER", pairs: [p(5, pick(["1A", "ZZ", "2B", " 1a ", ""])), p(2, pick(["ARROW", "BLK", " dot ", ""]))] });
  compareCase("leaders named", 56, { entities, tables }, () => leadersNamed(entities as never, tables as never));
}
tally("leaders named", 400);

// the placements of made-up shapes of every kind
function randomShape(): Record<string, unknown> {
  const pt = (): { x: number; y: number } => ({ x: Math.round((rand() * 2 - 1) * 900) / 10, y: Math.round((rand() * 2 - 1) * 900) / 10 });
  const kind = pick(["point", "line", "polyline", "arc", "text", "fill", "picture", "strokes"]);
  tally(`placement ${kind}`);
  switch (kind) {
    case "point":
      return chance(0.2) ? { kind, at: pt(), z: 3 } : { kind, at: pt() };
    case "line":
      return { kind, a: pt(), b: pt() };
    case "polyline":
      return { kind, points: Array.from({ length: int(5) }, pt), closed: chance(0.5) };
    case "arc": {
      const o: Record<string, unknown> = { kind, center: pt(), radius: pick([1, 2.5, 0, 100]), startAngle: pick([0, 90, 1.5]), sweepAngle: pick([90, 360, -45]) };
      if (chance(0.4)) o.radiusY = pick([3, 0.5]);
      return o;
    }
    case "text": {
      const o: Record<string, unknown> = { kind, at: pt(), text: pick(["abc", "", "x y"]), height: pick([2.5, 0, 10, 0.72]), rotation: pick([0, 45, 270]), hAlign: pick([1, 2, 3]), vAlign: pick([1, 2, 3, 5]) };
      if (chance(0.7)) o.font = pick(["arial.ttf", "txt", "ISOCPEUR.ttf", "", "simplex.shx", "C:\\fonts\\Times.TTF"]);
      if (chance(0.5)) o.widthFactor = pick([1, 0.8]);
      if (chance(0.5)) o.oblique = pick([0, 15]);
      return o;
    }
    case "fill": {
      const rings = Array.from({ length: int(3) }, () => Array.from({ length: 3 + int(3) }, pt));
      return { kind, rings };
    }
    case "picture": {
      // read.ts gives a picture in one of two forms: an OLE picture's (no display facts) or an IMAGE's (all five)
      const clip = chance(0.5) ? Array.from({ length: int(4) }, pt) : null;
      const o: Record<string, unknown> = { kind, corners: [pt(), pt(), pt(), pt()], clip, file: pick(["a.png", "b.jpg", ""]), bytes: new Uint8Array(int(6)).map(() => int(256)) };
      if (chance(0.7)) Object.assign(o, { inverted: clip !== null && chance(0.5), fade: pick([0, 25, 50]), brightness: pick([50, 5]), contrast: pick([50, 80]), transparent: chance(0.5) });
      return o;
    }
    default:
      return { kind, segments: Array.from({ length: int(4) }, () => [pt(), pt()]) };
  }
}

for (let i = 0; i < 1500; i++) {
  const n = 1 + int(5);
  const scale = pick([1, 25.4, 0.001, 2.5]);
  const entities = Array.from({ length: n }, () => ({
    type: pick(["LINE", "TEXT", "HATCH", "IMAGE", "MTEXT", "LWPOLYLINE", "SOLID", "WIPEOUT"]),
    layer: pick(["0", "WALLS"]),
    shape: randomShape(),
    style: dxfStyle({ color: pick([0, 255, 0x123456]), lineType: chance(0.3) ? { name: "DASHED", dashes: [5, -2] } : null, ...(chance(0.3) ? { index: 3 } : {}) }),
  }));
  // the module's input: each entity's style and shape as the probe reads them, and the drawing's placements
  const input = { scale, entities: entities.map((x) => ({ type: x.type, layer: x.layer, style: normStyle(x.style), shape: x.shape })) };
  compareCase("placements", 57, input, () => dxfPlacements({ entities: input.entities } as unknown as DxfDrawing, scale));
}
tally("placements", 1500);

// numericCode: every group code, and the made-up numbers around the ranges
const codes: number[] = [];
for (let c = -2; c <= 420; c++) codes.push(c, c + 0.5);
for (let i = 0; i < 300; i++) codes.push(int(500) + pick([0, 0.5, -1]));
for (const c of codes) compareCase("numericCode", 58, { code: c }, () => numericCode(c));
tally("numericCode", codes.length);

// ---- the public samples ------------------------------------------------------------------------------------------------

function handleOf(e: E): string {
  return (rawOf(e as never, 5) ?? "").trim().toUpperCase();
}

{
  const root = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
  const paths: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const q = join(dir, name);
      if (statSync(q).isDirectory()) walk(q);
      else if (/\.dxf$/i.test(name)) paths.push(q);
    }
  };
  walk(root);
  const t0 = performance.now();
  let files = 0;
  let entities = 0;
  for (const path of paths) {
    const data = new Uint8Array(readFileSync(path));
    let pairs: ReturnType<typeof readPairs>;
    try {
      pairs = readPairs(data);
    } catch {
      continue;
    }
    files++;
    const sec = sectionsOf(pairs);
    const ents = entriesOf(sec.get("ENTITIES") ?? []) as unknown as E[];
    const objects = new Map<string, E>();
    for (const o of entriesOf(sec.get("OBJECTS") ?? []) as unknown as E[]) objects.set(handleOf(o), o);
    const tables = entriesOf(sec.get("TABLES") ?? []) as unknown as E[];
    const base = { m: [1, 0, 0, 1, 0, 0], layer: "0", own: { color: 0 }, byBlock: { color: 0 }, ltscale: 1, lineTypes: [], blocks: [] };
    for (const e of ents) {
      if (!["MLINE", "TOLERANCE", "TRACE", "SOLID", "LEADER", "MULTILEADER"].includes(e.type)) continue;
      entities++;
      tally(`sample ${e.type}`);
      if (e.type === "MLINE") {
        const style = objects.get((rawOf(e as never, 340) ?? "").trim().toUpperCase());
        const sty = style && style.type === "MLINESTYLE" ? style : null;
        compareCase("samples MLINE", 50, { ...base, entity: e, mlineStyle: sty }, mlineTs(base as never, e, sty));
      } else {
        probes("samples", base as never, e);
      }
    }
    // the leaders' names against the file's tables, and the drawing's placements
    if (ents.some((e) => e.type === "MULTILEADER")) {
      compareCase("samples leaders named", 56, { entities: ents, tables }, () => leadersNamed(ents as never, tables as never));
    }
    let drawing: DxfDrawing | null = null;
    try {
      drawing = parseDxf(data) as unknown as DxfDrawing;
    } catch {
      drawing = null;
    }
    if (drawing) {
      const scale = drawing.mmPerUnit;
      const input = {
        scale,
        entities: drawing.entities.map((x) => ({ type: x.type, layer: x.layer, shape: x.shape, style: normStyle(x.style) })),
      };
      compareCase("samples placements", 57, input, () => dxfPlacements({ entities: input.entities.map((x) => ({ ...x, style: x.style })) as never } as unknown as DxfDrawing, scale));
    }
  }
  console.log(`samples: ${files} DXF files under ${root}, ${entities} multilines, tolerances, traces, solids, leaders and multileaders (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- the counts -----------------------------------------------------------------------------------------------------------

for (const [group, c] of Object.entries(counts)) {
  console.log(`${c.diffs === 0 ? "ok  " : "FAIL"} ${group}: ${c.compared.toLocaleString("en")} compared, ${c.handed.toLocaleString("en")} handed to the TypeScript, ${c.diffs} differ`);
  if (c.diffs > 0) failures++;
}
console.log(`coverage (what the TypeScript drew or read): ${Object.entries(coverage).map(([k, v]) => `${k} ${v}`).join("; ")}`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);
if (firstHanded) console.log(`first hand-off: ${firstHanded}`);
check(failures === 0, "the multiline, leader and placement readers give the TypeScript's answer to the bit");
process.exitCode = failures === 0 ? 0 : 1;
