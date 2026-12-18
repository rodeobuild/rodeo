// Checks vwx.wasm's recalculateWorksheets on a held drawing (slice 14: rust/src/model_recalc.rs, op 1093) against the
// session's own (edit.ts's recalcInPlan, the TypeScript), to the bit: every record the recalculation leaves, and the
// worksheets it says changed, in order. Run from web/:
//   npx tsx packages/vwx/src/vwxRecalcWasm.check.ts </dev/null
//
// Every public sample under VWX_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively) with a
// worksheet: all worksheets, then each one alone with formulas the editor holds (circular, a missing sheet, another
// sheet, #DIV 0!, a count); then seeded edits through the session (objects moved, restyled, deleted and added, record
// fields set, cells and formulas written), each followed by both recalculations compared, the routed one applied, and
// the module's object index (op 1090, worksheet images' cells included) compared with Model.objects on every layer.
// Made-up schedules on blank drawings: doors made as plug-in objects, a worksheet with a database row over them and
// COUNT formulas, then seeded edits (widths and fields set, doors added, deleted and moved, formulas written), compared
// the same way; a door just made has no name index, so the recalculation after it goes to the TypeScript, which allots
// one (counted). Then the largest public sheet and made-up 2,000- and 20,000-row sheets put in its drawing: compared, and timed as the
// editor runs it, right after an edit (an object moved, so the Model's index and the module's Doc are built again).
// At every recalculation compared, Model.worksheetLive of each worksheet it works out is compared too (op 1183).
// A hand-over to the TypeScript is counted by its reason, not failed; a trap or any difference fails.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { gridOfFlat, guidOf, type Model } from "./model.ts";
import { readWorksheet } from "./worksheet.ts";
import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import type { PluginFieldSpec } from "./types.ts";
import { wasm } from "./wasm.ts";
import { encode } from "./formula/tokens.ts";
import { parse } from "./formula/text.ts";
import { formulaCheck, readLive, type WorksheetLive } from "./worksheetLive.ts";
import { readSheet, insertRows, setFormulaCell, plainValue, laySheet } from "./worksheetItems.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const samplesDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const EDIT_STEPS = Number(process.env.VWX_RECALC_STEPS ?? 14);

type Session = ReturnType<typeof openVwx>;
type Kept = Map<number, Map<string, string>>;
interface Plan {
  cur(i: number): Uint8Array;
  set(i: number, d: Uint8Array): void;
}
interface Inside {
  plan(): Plan;
  recalcInPlan(p: Plan, kept: Kept, only?: readonly number[]): number[];
  commit(p: Plan, kind: string, ids: string[]): void;
}

let failures = 0;
let compared = 0;
let recordsCompared = 0;
let changedSeen = 0;
let indexLists = 0;
let routedRecalcs = 0;
let databaseRows = 0;
let notHeld = 0;
let livesCompared = 0;
let gridsCompared = 0;
let checksCompared = 0;
let liveDatabaseRows = 0;
const handed = new Map<string, number>();
const shown: string[] = [];
const fail = (what: string, detail: string): void => {
  failures++;
  if (shown.length < 40) shown.push(`${what}: ${detail}`);
};

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function keptIn(kept: Kept): unknown {
  return [...kept].map(([index, cells]) => [index, [...cells].map(([key, text]) => [...key.split(",").map(Number), text])]);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

type Outcome = { ok: true; value: { sets: [number, Uint8Array][]; changed: number[] } } | { ok: false; handed: string } | { ok: false; error: string };

/** The module's recalculation of the session's drawing as it stands (op 1093), or why it gave none. */
function moduleRecalc(model: Model, kept: Kept, only?: readonly number[]): Outcome | null {
  const mirror = model.heldMirror();
  if (!mirror) return null;
  try {
    const value = wasm.strict(1093, [mirror.id, model.info.units, keptIn(kept), only ? [...only] : null] as never) as { sets: [number, Uint8Array][]; changed: number[] };
    return { ok: true, value };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { ok: false, handed: e.message };
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Model.worksheetLive of each worksheet the recalculation works out (`only`, or all), with the formulas the editor holds
 * for it: the TypeScript's readLive over the Model's database index against the module's op 1183, to the bit.
 */
function compareLive(model: Model, label: string, kept: Kept, only?: readonly number[]): void {
  const mirror = model.heldMirror();
  if (!mirror || typeof model.info.units !== "string") return;
  for (const [index, rec] of model.worksheets) {
    if (only && !only.includes(index)) continue;
    const cells = kept.get(index) ?? new Map<string, string>();
    let want: unknown;
    let got: unknown;
    try {
      want = { value: readLive(rec, model.databaseIndex(), cells) };
    } catch (e) {
      want = { error: (e as Error).message };
    }
    try {
      got = { value: wasm.strict(1183, [mirror.id, model.info.units, index, [...cells].map(([key, text]) => [...key.split(",").map(Number), text])] as never) };
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        const why = `worksheetLive: ${e.message.replace(/^handed to the TypeScript: /, "")}`;
        handed.set(why, (handed.get(why) ?? 0) + 1);
        continue;
      }
      got = { error: (e as Error).message };
    }
    const d = differ(got, want);
    if (d) fail(`${label} worksheetLive ${index}`, d);
    livesCompared++;
    // worksheetGrid (op 1133's flat answer, and the routed Model.worksheetGrid) against readWorksheet, key for key in order
    const units = (model as unknown as { meta: { units: string } }).meta.units;
    const tsGrid = readWorksheet(rec, model.names, units);
    const grids = { "op 1133": gridOfFlat(wasm.strict(1133, [mirror.id, index, units, rec.index] as never)), routed: model.worksheetGrid(index) };
    for (const [how, g] of Object.entries(grids)) {
      const dg = differ(g, tsGrid) ?? (JSON.stringify(g) !== JSON.stringify(tsGrid) ? "the keys' order" : undefined);
      if (dg) fail(`${label} worksheetGrid ${index} (${how})`, dg);
    }
    gridsCompared++;
    // checkWorksheetFormula (op 1184, the module's parse context kept with its Doc) against formulaCheck with
    // formulaContext: the sheet's formulas and database columns as typed, and texts that name layers, records and fields
    const live = (want as { value?: WorksheetLive | null }).value;
    const texts: [number, number, string][] = [];
    for (const f of live?.formulas.slice(0, 30) ?? []) texts.push([f.row, f.col, f.text]);
    for (const d of live?.database ?? []) {
      texts.push([d.row, 0, d.criteria]);
      d.columns.forEach((c, k) => c && texts.push([d.row, k, c.text]));
    }
    const layer = model.layers()[0]?.name ?? "Layer";
    const recs = model.formulaRecords().slice(0, 3);
    for (const t of ["=(", "=Nope(1)", "=1+", "=A1+'Missing':B2", `=COUNT(L='${layer}')`, `='${layer}'`, ...recs.flatMap((r) => [`=SUM('${r.name}'.'${r.fields[0] ?? "x"}')`, `=COUNT(R IN ['${r.name}'])`])]) texts.push([0, 0, t]);
    for (const [row, col, text] of texts.slice(0, 60)) {
      let tsAnswer: unknown;
      try {
        tsAnswer = { value: formulaCheck(text, model.formulaContext(), { row, col }) };
      } catch (e) {
        tsAnswer = { error: (e as Error).message };
      }
      let modAnswer: unknown;
      try {
        modAnswer = { value: wasm.strict(1184, [mirror.id, text, row, col] as never) };
      } catch (e) {
        if (e instanceof HandedToTypeScript) {
          handed.set("checkWorksheetFormula", (handed.get("checkWorksheetFormula") ?? 0) + 1);
          continue;
        }
        modAnswer = { error: (e as Error).message };
      }
      const dc = differ(modAnswer, tsAnswer) ?? (JSON.stringify(modAnswer) !== JSON.stringify(tsAnswer) ? "the keys' order" : undefined);
      if (dc) fail(`${label} checkWorksheetFormula ${index} ${JSON.stringify(text)}`, dc);
      checksCompared++;
    }
    liveDatabaseRows += ((want as { value?: { database: unknown[] } | null }).value?.database.length ?? 0);
  }
}

/** Both recalculations of the drawing as it stands, compared record by record (nothing applied). */
function compareRecalc(s: Session, label: string, kept: Kept, only?: readonly number[]): void {
  const model = s.doc as Model;
  const inside = s as unknown as Inside;
  const mod = moduleRecalc(model, kept, only);
  if (!mod) {
    // a drawing too big to hold (MIRROR_MAX_BYTES): the session works it out in the TypeScript
    notHeld++;
    return;
  }
  compared++;
  compareLive(model, label, kept, only);
  const p = inside.plan();
  let tsChanged: number[] | null = null;
  let tsError: string | null = null;
  try {
    tsChanged = inside.recalcInPlan(p, kept, only);
  } catch (e) {
    tsError = (e as Error).message;
  }
  if (!mod.ok && "handed" in mod) {
    const why = mod.handed.replace(/^handed to the TypeScript: /, "");
    handed.set(why, (handed.get(why) ?? 0) + 1);
    return;
  }
  if (!mod.ok) {
    if (tsError === null) fail(label, `the module threw ${mod.error}; the TypeScript didn't`);
    else if (tsError !== mod.error) fail(label, `thrown messages differ: module ${mod.error}, TypeScript ${tsError}`);
    return;
  }
  if (tsError !== null) {
    fail(label, `the TypeScript threw ${tsError}; the module didn't`);
    return;
  }
  const dc = differ(mod.value.changed, tsChanged);
  if (dc) fail(`${label} changed`, dc);
  changedSeen += tsChanged!.length;
  const datas = model.datas;
  const sets = new Map(mod.value.sets);
  // the records the TypeScript set, and those the module answers, are the same ones
  const tsSet: number[] = [];
  for (let i = 0; i < datas.length; i++) if (p.cur(i) !== datas[i]) tsSet.push(i);
  const ds = differ(mod.value.sets.map(([i]) => i), tsSet);
  if (ds) fail(`${label} records set`, ds);
  let diffs = 0;
  let first = -1;
  for (let i = 0; i < datas.length; i++) {
    const a = sets.get(i) ?? datas[i]!;
    if (!sameBytes(a, p.cur(i))) {
      diffs++;
      if (first < 0) first = i;
    }
  }
  recordsCompared += datas.length;
  if (diffs) fail(label, `${diffs} records differ, the first #${first}`);
}

/** The module's object index against Model.objects on every layer (worksheet images' cells read from the sheets). */
function compareIndex(model: Model, label: string): void {
  const mirror = model.heldMirror();
  if (!mirror) return;
  model.layerRecs.forEach((layer, k) => {
    let got: unknown;
    try {
      got = wasm.strict(1090, [mirror.id, k, model.info.units] as never);
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        handed.set("index", (handed.get("index") ?? 0) + 1);
        return;
      }
      fail(`${label} index layer ${k}`, `module: ${(e as Error).message}`);
      return;
    }
    indexLists++;
    const d = differ(got, model.objects(guidOf(layer)));
    if (d) fail(`${label} index layer ${k}`, d);
  });
}

/** The session's own recalculation (routed to the module where it can be), applied; then the index compared. */
function routed(s: Session, label: string, kept: Kept, only?: readonly number[]): void {
  try {
    s.recalculateWorksheets(kept, only);
    routedRecalcs++;
  } catch (e) {
    fail(`${label} routed`, (e as Error).message);
  }
  compareIndex(s.doc as Model, `${label} after`);
}

/** The formulas the editor may hold for a sheet (cell references and other sheets' names are held as text). */
function keptCases(model: Model, index: number): [string, Map<string, string>][] {
  const rec = model.worksheets.get(index);
  const s = rec ? readSheet(rec.data) : null;
  if (!s || s.rows < 3 || s.cols < 2) return [["none", new Map()]];
  const others = [...model.worksheets.keys()].filter((x) => x !== index).map((x) => model.names.get(x)).filter((n): n is string => n !== undefined);
  const cases: [string, [number, number, string][]][] = [
    ["none", []],
    ["circular", [[1, 0, "=B2+1"], [1, 1, "=A2"]]],
    ["missing sheet", [[1, 0, "='NoSuchSheet':A1+1"]]],
    ["other sheet", [[1, 0, others.length ? `='${others[0]}':A1+1` : "=A1+1"]]],
    ["div zero", [[1, 0, "=1/0"]]],
    ["count", [[1, 0, "=COUNT(DATABASE('x'))"]]],
  ];
  return cases.map(([what, cells]) => [what, new Map(cells.map(([r, c, t]) => [`${r},${c}`, t]))]);
}

/** Every worksheet, then each alone with the formulas the editor may hold. */
function compareAll(s: Session, label: string): void {
  const model = s.doc as Model;
  compareRecalc(s, `${label} all`, new Map());
  for (const index of model.worksheets.keys()) {
    for (const [what, cells] of keptCases(model, index)) compareRecalc(s, `${label} sheet ${index} ${what}`, new Map([[index, cells]]), [index]);
  }
}

/** One seeded edit through the session; true when it took. */
function edit(s: Session, r: () => number, step: number): boolean {
  const model = s.doc as Model;
  const layers = model.layers().filter((l) => l.kind === "design");
  if (!layers.length) return false;
  const layer = layers[Math.floor(r() * layers.length)]!.id;
  const own = model.objects(layer).filter((o) => !o.id.includes("/") && !o.parentId).map((o) => o.id);
  const pick = (): string => own[Math.floor(r() * own.length)]!;
  const sheets = [...model.worksheets.keys()];
  const k = Math.floor(r() * 8);
  try {
    if (k === 0 && own.length) s.moveObjects([pick()], Math.floor(r() * 4000) - 2000, Math.floor(r() * 4000) - 2000);
    else if (k === 1 && own.length) s.setAttributes([pick()], { penFore: Math.floor(r() * 8) });
    else if (k === 2 && own.length) s.deleteObjects([pick()]);
    else if (k === 3) {
      // a record field set on an object that has one (what a database row's columns and criteria read)
      const withRecs = model.layers().flatMap((l) => model.objects(l.id)).filter((o) => !o.id.includes("/") && model.records(o.id).length);
      if (!withRecs.length) return false;
      const o = withRecs[Math.floor(r() * withRecs.length)]!;
      const recs = model.records(o.id);
      const rec = recs[Math.floor(r() * recs.length)]!;
      if (!rec.fields.length) return false;
      const f = rec.fields[Math.floor(r() * rec.fields.length)]!;
      const value = typeof f.value === "number" ? f.value + 1 + Math.floor(r() * 10) : typeof f.value === "boolean" ? !f.value : `${f.value}${step}`;
      s.setRecordField(o.id, rec.format, f.name, value);
    } else if (k === 4 && sheets.length) {
      const index = sheets[Math.floor(r() * sheets.length)]!;
      const sh = readSheet(model.worksheets.get(index)!.data);
      if (!sh || !sh.rows || !sh.cols) return false;
      s.setWorksheetCell(index, Math.floor(r() * sh.rows), Math.floor(r() * sh.cols), r() < 0.7 ? Math.floor(r() * 1000) : `t${step}`);
    } else if (k === 5 && sheets.length) {
      // a formula written: the session works the sheet out again after it (routed)
      const index = sheets[Math.floor(r() * sheets.length)]!;
      const sh = readSheet(model.worksheets.get(index)!.data);
      if (!sh || !sh.rows || !sh.cols) return false;
      s.setWorksheetFormula(index, Math.floor(r() * sh.rows), Math.floor(r() * sh.cols), ["=1+2", "=2*21", "=3/4"][Math.floor(r() * 3)]!);
    } else {
      const x = Math.floor(r() * 20000);
      const y = Math.floor(r() * 20000);
      s.addObject(layer, { kind: "rect", x0: x, y0: y, x1: x + 1000, y1: y + 700 });
    }
    return true;
  } catch {
    return false;
  }
}

const DOOR: readonly PluginFieldSpec[] = [
  { name: "IDLabel", type: 4, value: "" },
  { name: "Width", type: 7, value: 900 },
  { name: "Height", type: 7, value: 2100 },
  { name: "OnSched", type: 2, value: true },
];

/** A blank drawing with doors and a schedule of them, edited at random; both recalculations compared after each edit. */
function schedule(run: number): number {
  const r = rng(0x14100 + run);
  const s = openVwx(blankDrawing(run % 2 ? "mm" : "ftin"), `schedule-${run}.vwx`);
  const model = s.doc as Model;
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  const doors: string[] = [];
  const door = (): void => {
    const n = doors.length;
    doors.push(s.addPluginObject(layer, "Door", DOOR, { IDLabel: `D${Math.floor(r() * 50)}`, Width: 700 + Math.floor(r() * 600), OnSched: r() < 0.8 }, { x: 1000 * n, y: Math.floor(r() * 3000) }, 0));
  };
  for (let i = 0; i < 3 + Math.floor(r() * 6); i++) door();
  const index = s.createWorksheet({
    name: `Doors ${run}`,
    widths: [80, 80, 80],
    rowHeight: 18,
    rows: [[{ value: "Mark" }, { value: "Width" }, { value: "Height" }], [], [{ value: "Doors" }], []],
  });
  if (run % 3 === 2) s.createWorksheet({ name: `Other ${run}`, widths: [80, 80], rowHeight: 18, rows: [[{ value: 1 }, { value: 2 }], []] });
  const sorts = ["ascending", "none"] as const;
  s.setDatabaseRow(index, 1, {
    criteria: r() < 0.5 ? "=DATABASE(((R IN ['Door']) & ('Door'.'OnSched'=TRUE)))" : "=DATABASE((R IN ['Door']))",
    columns: [{ text: "='Door'.'IDLabel'", sort: sorts[Math.floor(r() * 2)], precedence: 1 }, { text: "=('Door'.'Width')", format: 5, accuracy: 0, summarize: r() < 0.3 }, { text: "='Door'.'Height'", format: 5, accuracy: 0, sum: r() < 0.5 }],
  });
  s.setWorksheetFormula(index, 2, 1, "=COUNT((R IN ['Door']))");
  const label = `schedule ${run}`;
  compareAll(s, label);
  routed(s, label, new Map());
  let edits = 0;
  for (let step = 0; step < 12; step++) {
    const live = doors.filter((id) => model.object(id));
    const k = Math.floor(r() * 7);
    try {
      if (k <= 1 && live.length) {
        const id = live[Math.floor(r() * live.length)]!;
        const format = model.records(id).find((x) => x.name === "Door")!.format;
        if (k === 0) s.setRecordField(id, format, "Width", 600 + Math.floor(r() * 900));
        else s.setRecordField(id, format, "OnSched", r() < 0.5);
      } else if (k === 2) door();
      else if (k === 3 && live.length) s.deleteObjects([live[Math.floor(r() * live.length)]!]);
      else if (k === 4 && live.length) s.moveObjects([live[Math.floor(r() * live.length)]!], 500, 0);
      else if (k === 5) s.setWorksheetFormula(index, 3, Math.floor(r() * 3), ["=COUNT((R IN ['Door']))", "=COUNT(('Door'.'Width'>1000))", "=1+2"][Math.floor(r() * 3)]!);
      else s.setWorksheetCell(index, 3, 2, Math.floor(r() * 100));
      edits++;
    } catch (e) {
      fail(`${label} edit ${step}`, (e as Error).message);
      continue;
    }
    compareRecalc(s, `${label} edit ${step} all`, new Map());
    compareRecalc(s, `${label} edit ${step} kept`, new Map([[index, new Map([["3,0", "=B3*2"]])]]), [index]);
    routed(s, `${label} edit ${step}`, new Map());
  }
  return edits;
}

function bigSheet(data: Uint8Array, rows: number, model: Model): Uint8Array {
  const s0 = readSheet(data);
  if (!s0) throw new Error("the sample's worksheet can't be read");
  let s = insertRows(s0, s0.rows, rows, 15);
  const ctx = model.formulaContext();
  for (let i = 0; i < rows; i++) {
    const r = s0.rows + i;
    s = plainValue(s, r, 0, i + 1);
    s = setFormulaCell(s, r, 1, encode(parse(`=${i + 1}*2`, { ...ctx, at: { row: r, col: 1 } })), 0);
  }
  return laySheet(s);
}

/** The best of `reps` runs of `f`, each right after `before` (not timed). */
function timeAfter(reps: number, before: () => void, f: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < reps; i++) {
    before();
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

async function main(): Promise<void> {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(vwx|sta)$/i.test(n)) files.push(p);
    }
  };
  walk(samplesDir);
  const t0 = performance.now();
  let drawings = 0;
  let edits = 0;
  let largest: { path: string; index: number; size: number } | null = null;
  for (const f of files) {
    let s: Session;
    try {
      s = openVwx(new Uint8Array(readFileSync(f)), f.split("/").pop()!);
    } catch {
      continue;
    }
    const model = s.doc as Model;
    if (model.worksheets.size === 0) continue;
    drawings++;
    const label = `drawing ${drawings}`;
    for (const index of model.worksheets.keys()) databaseRows += model.worksheetLive(index)?.database.length ?? 0;
    for (const [index, rec] of model.worksheets) if ((!largest || rec.data.length > largest.size) && readSheet(rec.data)) largest = { path: f, index, size: rec.data.length };
    compareAll(s, label);
    routed(s, label, new Map());
    const r = rng(0x14000 + drawings);
    for (let step = 0; step < EDIT_STEPS; step++) {
      if (!edit(s, r, step)) continue;
      edits++;
      compareRecalc(s, `${label} edit ${step} all`, new Map());
      routed(s, `${label} edit ${step}`, new Map());
    }
    compareAll(s, `${label} edited`);
  }
  let scheduleEdits = 0;
  for (let run = 0; run < 12; run++) scheduleEdits += schedule(run);
  console.log(`made-up schedules: 12 drawings, ${scheduleEdits} edits`);
  console.log(`${drawings} drawings with worksheets (${databaseRows} database rows), ${edits} edits; ${compared} recalculations compared (${recordsCompared} records), ${changedSeen} worksheets changed`);
  console.log(`${routedRecalcs} routed recalculations applied; ${indexLists} layer lists compared after them`);
  console.log(`${livesCompared} worksheetLive readings compared with op 1183 (${liveDatabaseRows} database rows among them); ${gridsCompared} worksheetGrid readings with op 1133 and the route; ${checksCompared} formula checks with op 1184`);
  for (const [k, v] of handed) console.log(`handed to the TypeScript: ${k} x${v}`);
  if (notHeld) console.log(`not compared, the drawing too big for the module to hold: ${notHeld}`);

  if (largest) {
    const bytes = new Uint8Array(readFileSync(largest.path));
    const timings: string[] = [];
    const lives: string[] = [];
    const gridTimes: string[] = [];
    const copies: string[] = [];
    for (const rows of [0, 2000, 20000]) {
      const s = openVwx(bytes, "timed.vwx");
      const model = s.doc as Model;
      const inside = s as unknown as Inside;
      const index = largest.index;
      if (rows) {
        const rec = model.worksheets.get(index)!;
        const p = inside.plan();
        p.set(rec.index, bigSheet(rec.data, rows, model));
        inside.commit(p, "all", []);
      }
      const what = rows ? `made-up ${rows}-row sheet` : "largest public sheet";
      const before = failures;
      compareRecalc(s, `${what} alone`, new Map(), [index]);
      compareRecalc(s, `${what} all`, new Map());
      routed(s, what, new Map(), [index]);
      console.log(`${what} (${model.worksheets.get(index)!.data.length} bytes): ${failures === before ? "no differences" : `${failures - before} differences`}`);
      // an edit the recalculation follows: an object moved there and back, so the Model's index and the module's Doc
      // and index are built again (the module's copy synced by the edit, not timed)
      const ids = model.layers().flatMap((l) => model.objects(l.id)).filter((o) => !o.id.includes("/") && !o.parentId).map((o) => o.id);
      let flip = 1;
      const nudge = (): void => {
        if (ids.length) s.moveObjects([ids[0]!], flip, 0);
        else s.setWorksheetCell(index, 0, 0, flip);
        flip = -flip;
      };
      // what holding the drawing in the module costs the editor: opening the copy, and each edit's sync after it
      model.dropMirror();
      const t1 = performance.now();
      model.heldMirror();
      const openMs = performance.now() - t1;
      const editHeld = timeAfter(5, () => undefined, nudge);
      model.dropMirror();
      const editAlone = timeAfter(5, () => undefined, nudge);
      model.heldMirror();
      copies.push(`${what}: opening the module's copy ${openMs.toFixed(1)} ms; an edit (an object moved) ${editAlone.toFixed(2)} ms without it, ${editHeld.toFixed(2)} ms with it synced`);
      for (const only of [[index], undefined] as (number[] | undefined)[]) {
        const reps = rows === 20000 ? 3 : 5;
        const ts = timeAfter(reps, nudge, () => inside.recalcInPlan(inside.plan(), new Map(), only));
        const mod = timeAfter(reps, nudge, () => moduleRecalc(model, new Map(), only));
        const warmTs = timeAfter(reps, () => model.objects(guidOf(model.layerRecs[0]!)), () => inside.recalcInPlan(inside.plan(), new Map(), only));
        const warmMod = timeAfter(reps, () => undefined, () => moduleRecalc(model, new Map(), only));
        timings.push(`| ${what} | ${only ? "that sheet" : `all ${model.worksheets.size}`} | moved | ${ts.toFixed(2)} | ${mod.toFixed(2)} | ${warmTs.toFixed(2)} | ${warmMod.toFixed(2)} |`);
        // an object deleted, then the delete undone (held_doc.rs's shift_doc patches the module's copy through both)
        const target = ids.at(-1);
        if (target) {
          let gone = false;
          const restructure = (): void => {
            if (gone) s.undo();
            else s.deleteObjects([target]);
            gone = !gone;
          };
          const ts2 = timeAfter(reps, restructure, () => inside.recalcInPlan(inside.plan(), new Map(), only));
          const mod2 = timeAfter(reps, restructure, () => moduleRecalc(model, new Map(), only));
          if (gone) s.undo();
          timings.push(`| ${what} | ${only ? "that sheet" : `all ${model.worksheets.size}`} | deleted or put back | ${ts2.toFixed(2)} | ${mod2.toFixed(2)} | | |`);
        }
      }
      // Model.worksheetLive of that sheet (the worksheet editor opening it): readLive over the Model's index against op 1183
      {
        const reps = rows === 20000 ? 3 : 5;
        const rec = (): never => model.worksheets.get(index)! as never;
        const lead = (): unknown[] => [model.heldMirror()!.id, model.info.units, index, []];
        const ts = timeAfter(reps, nudge, () => readLive(rec(), model.databaseIndex(), new Map()));
        const mod = timeAfter(reps, nudge, () => wasm.strict(1183, lead() as never));
        // after an edit, the module's copy of the drawing is read again by the first held read, whichever it is (the redraw's
        // index, a recalculation); here the edit's first held read is another one (op 1183 for no worksheet)
        const docBuilt = timeAfter(reps, () => {
          nudge();
          wasm.strict(1183, [model.heldMirror()!.id, model.info.units, 65535, []] as never);
        }, () => wasm.strict(1183, lead() as never));
        // the route (model.ts): the module when its copy is read or the sheet is big, else the TypeScript
        const route = timeAfter(reps, nudge, () => model.worksheetLive(index));
        const warmTs = timeAfter(reps, () => undefined, () => readLive(rec(), model.databaseIndex(), new Map()));
        const warmMod = timeAfter(reps, () => undefined, () => wasm.strict(1183, lead() as never));
        // Model.worksheetGrid (worksheetExport): readWorksheet against the route (op 1133 on the held copy)
        {
          const units = (model as unknown as { meta: { units: string } }).meta.units;
          const gTs = timeAfter(reps, nudge, () => readWorksheet(rec(), model.names, units));
          const gRoute = timeAfter(reps, nudge, () => model.worksheetGrid(index));
          const gTsWarm = timeAfter(reps, () => undefined, () => readWorksheet(rec(), model.names, units));
          const gRouteWarm = timeAfter(reps, () => undefined, () => model.worksheetGrid(index));
          const lead = [model.heldMirror()!.id, index, units, (rec() as { index: number }).index];
          const opOnly = timeAfter(reps, () => undefined, () => wasm.strict(1133, lead as never));
          const answer = wasm.strict(1133, lead as never);
          const decodeOnly = timeAfter(reps, () => undefined, () => gridOfFlat(answer));
          const rowsRoute = timeAfter(reps, () => undefined, () => model.worksheetRows(index));
          const inner = model as unknown as { mirror: unknown };
          const away = inner.mirror;
          inner.mirror = undefined;
          const rowsTs = timeAfter(reps, () => undefined, () => model.worksheetRows(index));
          inner.mirror = away;
          gridTimes.push(`| ${what} | ${gTs.toFixed(2)} | ${gRoute.toFixed(2)} | ${gTsWarm.toFixed(2)} | ${gRouteWarm.toFixed(2)} | ${opOnly.toFixed(2)} + ${decodeOnly.toFixed(2)} | ${rowsTs.toFixed(2)} | ${rowsRoute.toFixed(2)} |`);
        }
        lives.push(`| ${what} | moved | ${ts.toFixed(2)} | ${mod.toFixed(2)} | ${docBuilt.toFixed(2)} | ${route.toFixed(2)} | ${warmTs.toFixed(2)} | ${warmMod.toFixed(2)} |`);
        // an edit that takes records out and puts them back: an object deleted, then the delete undone (held_doc.rs's
        // shift_doc patches the copy through both)
        const target = ids.at(-1);
        if (target) {
          let gone = false;
          const restructure = (): void => {
            if (gone) s.undo();
            else s.deleteObjects([target]);
            gone = !gone;
          };
          const ts2 = timeAfter(reps, restructure, () => readLive(rec(), model.databaseIndex(), new Map()));
          const route2 = timeAfter(reps, restructure, () => model.worksheetLive(index));
          if (gone) s.undo();
          lives.push(`| ${what} | deleted or put back | ${ts2.toFixed(2)} | | | ${route2.toFixed(2)} | | |`);
        }
      }
    }
    console.log("\nrecalculateWorksheets right after an edit, best of 5 (3 at 20,000 rows), ms; warm: no edit before it");
    console.log("| sheet | worked out | the edit | TypeScript | module | TypeScript warm | module warm |");
    console.log("|---|---|---|---|---|---|---|");
    for (const t of timings) console.log(t);
    console.log("\nworksheetLive of that sheet right after an edit, best of 5 (3 at 20,000 rows), ms; warm: no edit before it");
    console.log("| sheet | the edit | TypeScript | module | module, its copy read by another read first | Model.worksheetLive (the route) | TypeScript warm | module warm |");
    console.log("|---|---|---|---|---|---|---|---|");
    for (const t of lives) console.log(t);
    console.log("\nworksheetGrid of that sheet, best of 5 (3 at 20,000 rows), ms: right after an edit (an object moved), and warm; then worksheetRows warm");
    console.log("| sheet | TypeScript | Model.worksheetGrid (the route) | TypeScript warm | route warm | op 1133 + its decode, warm | worksheetRows TypeScript warm | worksheetRows route warm |");
    console.log("|---|---|---|---|---|---|---|---|");
    for (const t of gridTimes) console.log(t);
    for (const c of copies) console.log(c);
  }
  for (const x of shown) console.log(`FAIL ${x}`);
  console.log(`${failures} failure(s), ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  if (failures) process.exitCode = 1;
}

await main();
