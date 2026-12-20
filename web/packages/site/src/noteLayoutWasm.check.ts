// Checks site.wasm's redline tag and general notes layout (the Rust in ../rust/src/note_layout.rs, module 22: op 2201
// redlineTag, 2202 generalNotes) against the TypeScript they replace (noteShapes.ts's redlineTagTs and generalNotesTs), the
// same values to the bit, texts included. Made-up inputs, seeded: outlines of 3 to 12 corners and rectangles, tags with 0
// to 3 information lines (some empty), notations of words with line breaks, every alignment; notes of 0 to 6 texts (some
// empty), a title or none, every numbering, columns from 1 to 4 (some fractional), gutters, indents wider than the column,
// spacing from 0 to 4 blank rows (some fractional) and one refused for being over 1000, breaks across columns or not.
// Each valid case must be answered by the module (wasm.strict does not hand it back) and must match the TypeScript, null
// included; the routed exports match too. Non-finite numbers and unknown alignments must be handed back, and then the
// normal call gives what the TypeScript gives. Then times the TypeScript against the module on typical inputs. Run from web/:
//   npx tsx packages/site/src/noteLayoutWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  generalNotes,
  generalNotesTs,
  redlineTag,
  redlineTagTs,
  type BodyAlign,
  type GeneralNotesLook,
  type NoteNumbers,
  type RedlineTag,
  type TagAlign,
} from "./noteShapes.ts";

let failures = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// Routed calls go through wasm.strict while `strict` is on, so each answer is the module's own (a hand-off throws).
const original = wasm.call;
let strict = true;
(wasm as { call: unknown }).call = (op: number, input: unknown, options?: unknown) => {
  if (strict) {
    try {
      return wasm.strict(op, input, options as never);
    } catch (e) {
      handed++;
      throw e;
    }
  }
  return original(op, input as never, options as never);
};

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const r = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const coord = (span: number): number => (r() - 0.5) * span;
const pt = (span: number): Pt => ({ x: coord(span), y: coord(span) });

type Stats = { compared: number; nonEmpty: number; invalid: number };
const stats = new Map<string, Stats>();
function statsOf(name: string): Stats {
  const s = stats.get(name) ?? { compared: 0, nonEmpty: 0, invalid: 0 };
  stats.set(name, s);
  return s;
}

function run(name: string, routed: () => unknown, ts: () => unknown): void {
  const s = statsOf(name);
  s.compared++;
  const handedBefore = handed;
  let a: unknown;
  try {
    a = routed();
  } catch (e) {
    check(false, `${name} (case ${s.compared}) handed back a valid input: ${(e as Error).message.slice(0, 120)}`);
    return;
  }
  check(handed === handedBefore, `${name} (case ${s.compared}) was handed back`);
  const b = ts();
  if (a !== null && a !== undefined) s.nonEmpty++;
  check(same(a, b), `${name} (case ${s.compared})`);
  if (!same(a, b) && failures < 20) console.log(`  module ${JSON.stringify(a)?.slice(0, 300)}\n  ts     ${JSON.stringify(b)?.slice(0, 300)}`);
}

function runInvalid(name: string, routed: () => unknown, ts: () => unknown): void {
  const s = statsOf(name);
  s.invalid++;
  const handedBefore = handed;
  let threw = false;
  strict = true;
  try {
    routed();
  } catch {
    threw = true;
  }
  check(threw && handed === handedBefore + 1, `${name} invalid (case ${s.invalid}) was not handed back`);
  strict = false;
  check(same(routed(), ts()), `${name} invalid fallback (case ${s.invalid})`);
  strict = true;
}

// ---- redlineTag ----

const WORDS = ["", "Rev", "Revised the north wall", "A", "Check the cladding setout", "Install by 3 Feb", "x y z", "very-long-word-without-breaks-anywhere"];
const NOTATIONS = ["", "Check", "Confirm the level of the slab and report back before pouring.", "Line one\nLine two is longer than the rest of it\n\nLine four", "  spaced   out  words  "];
function outline(span: number): Pt[] {
  if (r() < 0.35) {
    const c = pt(span);
    const [w, h] = [span * (0.05 + r()), span * (0.05 + r())];
    return [{ x: c.x, y: c.y }, { x: c.x + w, y: c.y }, { x: c.x + w, y: c.y + h }, { x: c.x, y: c.y + h }];
  }
  const n = 3 + Math.floor(r() * 10);
  return Array.from({ length: n }, () => pt(span));
}
for (let i = 0; i < 2000; i++) {
  const o = r() < 0.03 ? outline(100).slice(0, 2) : outline(pick([300, 5000, 40000]));
  const tag: RedlineTag = {
    info: Array.from({ length: Math.floor(r() * 4) }, () => pick(WORDS)),
    notation: pick(NOTATIONS),
    align: pick(["auto", "left", "right"] as TagAlign[]),
    length: pick([0, 80, 600, 2500, 9000]) * (0.5 + r()),
    height: pick([0, 40, 120, 250, 900]) * (0.5 + r()),
    offset: pick([0, 40, 250, -120, 4000]),
  };
  run("redlineTag", () => redlineTag(o, tag), () => redlineTagTs(o, tag));
}
{
  const o: Pt[] = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 3000 }, { x: 0, y: 3000 }];
  const tag: RedlineTag = { info: ["12 Mar 2026", "Approved: J", "Assigned: K", ""], notation: "Line one of the notation, then a second line for the wrap check", align: "left", length: 2400, height: 200, offset: 300 };
  run("redlineTag", () => redlineTag(o, tag), () => redlineTagTs(o, tag));
  run("redlineTag", () => redlineTag(o, { ...tag, align: "right", info: [] }), () => redlineTagTs(o, { ...tag, align: "right", info: [] }));
}
{
  const tag: RedlineTag = { info: [], notation: "x", align: "auto", length: 100, height: 10, offset: 0 };
  runInvalid("redlineTag", () => redlineTag([{ x: Number.NaN, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }], tag), () => redlineTagTs([{ x: Number.NaN, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }], tag));
  runInvalid("redlineTag", () => redlineTag([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }], { ...tag, offset: Number.POSITIVE_INFINITY }), () => redlineTagTs([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }], { ...tag, offset: Number.POSITIVE_INFINITY }));
}

// ---- generalNotes ----

const NOTES = ["", "Set out to the grid.", "Fix the level of the slab to the datum shown on sheet A-101 before pouring.", "Verify all dimensions on site before ordering materials.", "x", "A note that runs on, and on, and on, to make a few rows of text in the column"];
function look(): GeneralNotesLook {
  return {
    title: pick(["", "General notes", "NOTES"]),
    numbers: pick(["1", "1.", "A", "A.", "a", "a."] as NoteNumbers[]),
    prefix: pick(["", "("]),
    suffix: pick(["", ")"]),
    width: pick([400, 1800, 4000, 9000]) * (0.6 + r() * 0.8),
    indent: pick([0, 150, 400, 800, 20000]),
    spacing: pick([0, 0, 1, 2, 1.4, 4, 1e9]),
    columns: pick([1, 1, 2, 3, 4, 2.5, 0]),
    gutter: pick([0, 200, 600]),
    breakAcross: r() < 0.5,
    align: pick(["left", "centre", "right"] as BodyAlign[]),
    titleHeight: pick([250, 400]),
    height: pick([0, 120, 180, 260, 400]),
  };
}
function notesList(): string[] {
  const n = pick([0, 1, 2, 3, 4, 5, 6]);
  return Array.from({ length: n }, () => pick(NOTES));
}
for (let i = 0; i < 2000; i++) {
  const at = pt(20000);
  const notes = notesList();
  const lk = look();
  run("generalNotes", () => generalNotes(at, notes, lk), () => generalNotesTs(at, notes, lk));
}
{
  const at = { x: 1000, y: 9000 };
  const notes = ["Set out to the grid.", "Fix the level of the slab to the datum shown on sheet A-101 before pouring.", "", "Verify all dimensions on site before ordering materials."];
  const lk: GeneralNotesLook = { title: "General notes", numbers: "1.", prefix: "", suffix: "", width: 4000, indent: 400, spacing: 1, columns: 2, gutter: 300, breakAcross: false, align: "left", titleHeight: 300, height: 180 };
  run("generalNotes", () => generalNotes(at, notes, lk), () => generalNotesTs(at, notes, lk));
  run("generalNotes", () => generalNotes(at, notes, { ...lk, breakAcross: true, columns: 3 }), () => generalNotesTs(at, notes, { ...lk, breakAcross: true, columns: 3 }));
  run("generalNotes", () => generalNotes(at, notes, { ...lk, spacing: 1e9 }), () => generalNotesTs(at, notes, { ...lk, spacing: 1e9 }));
}
{
  const at = { x: 0, y: 0 };
  const lk: GeneralNotesLook = { title: "", numbers: "A", prefix: "", suffix: "", width: 4000, indent: 400, spacing: 0, columns: 1, gutter: 0, breakAcross: true, align: "centre", titleHeight: 300, height: 180 };
  runInvalid("generalNotes", () => generalNotes(at, ["x"], { ...lk, spacing: Number.NaN }), () => generalNotesTs(at, ["x"], { ...lk, spacing: Number.NaN }));
  runInvalid("generalNotes", () => generalNotes(at, ["x"], { ...lk, align: "justified" as BodyAlign }), () => generalNotesTs(at, ["x"], { ...lk, align: "justified" as BodyAlign }));
}

// ---- report ----

for (const [name, s] of stats) {
  console.log(`${name}: ${s.compared} valid compared (${s.nonEmpty} non-empty), ${s.invalid} invalid`);
  check(s.compared >= 1000, `${name} has at least 1000 valid cases`);
}

// ---- timing: typical objects, the normal path (strict off) ----

function time(label: string, ts: () => unknown, routed: () => unknown, reps = 3000): void {
  strict = false;
  for (let i = 0; i < 200; i++) {
    ts();
    routed();
  }
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) ts();
  const tTs = (performance.now() - t0) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) routed();
  const tWasm = (performance.now() - t0) / reps;
  console.log(`time ${label}: TS ${tTs.toFixed(4)} ms, module ${tWasm.toFixed(4)} ms`);
  strict = true;
}
const plot: Pt[] = [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }, { x: 0, y: 30000 }];
const tag: RedlineTag = { info: ["12 Mar 2026", "Approved: J"], notation: "Confirm the level of the slab and report back before pouring.", align: "auto", length: 2400, height: 200, offset: 300 };
time("redlineTag (4-corner outline, 2 info lines)", () => redlineTagTs(plot, tag), () => redlineTag(plot, tag));
const at0 = { x: 0, y: 0 };
const lk0: GeneralNotesLook = { title: "General notes", numbers: "1.", prefix: "", suffix: "", width: 4000, indent: 400, spacing: 1, columns: 2, gutter: 300, breakAcross: false, align: "left", titleHeight: 300, height: 180 };
const notes0 = ["Set out to the grid.", "Fix the level of the slab to the datum before pouring.", "Verify all dimensions on site.", "Check the drains."];
time("generalNotes (4 notes, 2 columns)", () => generalNotesTs(at0, notes0, lk0), () => generalNotes(at0, notes0, lk0), 1000);

console.log(`handed back by the module: ${handed} (the invalid cases only)`);
if (failures === 0) console.log("all passed");
else {
  console.log(`${failures} failed`);
  process.exit(1);
}
