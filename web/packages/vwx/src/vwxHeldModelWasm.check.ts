// Checks that a Model's mirror in the module (heldModel.ts, held_doc.rs ops 704 to 706) holds the Model's records exactly:
// after each of seeded random edits through the session's own functions (add, delete, move, set attributes, classes,
// layers, group, paste from another drawing, worksheet cells, undo and redo), the module's digest (each record's length
// and CRC-32) is compared with the Model's datas, record by record. A mirror the module drops, or a difference, is a failure.
// Run from web/: npx tsx packages/vwx/src/vwxHeldModelWasm.check.ts </dev/null
// Parts: (1) every public sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx; .vwx and .sta files),
// and blank drawings in mm and feet and inches: seeded edits, the digest after each; (2) a made-up drawing of about 200,000 records,
// the same; (3) timings: the mirror's cost per edit (median and worst) against the edit itself, on the largest public sample
// and the made-up drawing; the sizes of the records and the MIRROR_MAX_BYTES limit. Edits through the session make their
// lists by Plan.build or spliced (noteSpliced), so every sync after one follows its runs alone, never walking the records
// (HeldMirror.walks); a walk there is a failure. (4) the detector: lists the mirror wasn't made for are refused.
// After every edit, the module's own check of the shape it kept (op 709: its holders, marks, and with its Doc built, the
// Doc's Links, records and tables against ones found fresh), and when the edit kept the module's Doc (held_doc.rs's
// patch_doc and shift_doc), the Doc's reads against a copy opened fresh. (5) random splices sent to a mirror directly, as
// no edit of the session makes them (records put in where they hang under others or under none, a holder taken out from
// under its children, the name table rewritten in the same edit as a delete far after it), op 709 after each.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { crc32 } from "./bytes.ts";
import { bytesSource, openVwx, openVwxStream } from "./index.ts";
import { HeldMirror, MIRROR_MAX_BYTES, noteSpliced, setSyncMaxBytes } from "./heldModel.ts";
import { spliced } from "./edit.ts";
import type { Model } from "./model.ts";
import type { EditSession } from "./types.ts";
import { wasm } from "./wasm.ts";
import { differ, NO_WASM } from "@rodeo.build/format";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

/** VWX_KEPT_READS=0 leaves out the kept Doc's reads (and the build before each edit), for the timings alone. */
const KEPT_READS = process.env.VWX_KEPT_READS !== "0";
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

let failures = 0;
let edits = 0;
let changed = 0;
let refused = 0;
let compared = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 30) shown.push(`${what}: ${detail}`);
};

// The mirror's time: HeldMirror.sync is timed as it runs, so each edit's mirror cost is known apart from the edit.
const syncMs: number[] = [];
const realSync = HeldMirror.prototype.sync;
HeldMirror.prototype.sync = function (this: HeldMirror, datas, runs) {
  const t = performance.now();
  const ok = realSync.call(this, datas, runs);
  syncMs.push(performance.now() - t);
  return ok;
};

/**
 * The module's Doc kept through an edit (held_doc.rs's patch_doc and shift_doc) against a copy opened fresh from the
 * same records: the reads of the Doc and its memos (the drawing's top level, every layer's object list, resources,
 * stories, symbols, cameras, viewports, the 3D build, each worksheet's rows and live reading), each answer (or
 * hand-back, or error) the same.
 */
let keptEdits = 0;
let keptReads = 0;
function keptDocDiffs(label: string, kept: HeldMirror, model: Model): void {
  const fresh = HeldMirror.open(model.datas);
  if (!fresh) return;
  const units = model.info.units;
  const reads: [string, (id: number) => unknown[]][] = [
    ["docIndex", (id) => [id]],
    ["resources", (id) => [id]],
    ["stories", (id) => [id]],
    ["symbolDefs", (id) => [id]],
    ["cameraRecs", (id) => [id]],
    ["viewportIds", (id) => [id, model.layerRecs.map((l) => guidOfRec(l))]],
    ["buildModel3d", (id) => [id, 100000, 0]],
  ];
  const ops: Record<string, number> = { docIndex: 956, resources: 1110, stories: 1125, symbolDefs: 1127, cameraRecs: 1131, viewportIds: 1106, buildModel3d: 940 };
  const all: [string, number, (id: number) => unknown[]][] = reads.map(([n, f]) => [n, ops[n]!, f]);
  for (let k = 0; k < model.layerRecs.length; k++) all.push([`objects ${k}`, 1090, (id) => [id, k, units]]);
  for (const index of model.worksheets.keys()) {
    all.push([`worksheetRows ${index}`, 1129, (id) => [id, index, units, -1]]);
    all.push([`worksheetLive ${index}`, 1183, (id) => [id, units, index, []]]);
  }
  // typed formulas checked (op 1184) with names the parse looks up: a layer, a record format's field (the module keeps
  // its parse context through edits that touch none of them, op 709 compares it with a fresh one)
  for (const text of formulaProbes(model)) all.push([`checkWorksheetFormula ${text}`, 1184, (id) => [id, text, 0, 0]]);
  const run = (op: number, args: unknown[]): unknown => {
    try {
      const out = wasm.call(op, args as never);
      return out === NO_WASM ? { handed: true } : { value: out };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  for (const [name, op, args] of all) {
    const want = run(op, args(fresh.id));
    const got = run(op, args(kept.id));
    const d = differ(got, want);
    if (d) fail(label, `the kept Doc's ${name} differs from a fresh copy's: ${d}`);
    keptReads++;
  }
  fresh.close();
}

/** Formulas naming the drawing's first layers and record formats' fields (checkWorksheetFormula's parse looks them up). */
function formulaProbes(model: Model): string[] {
  const out = ["=A1+B2"];
  for (const l of model.layers().slice(0, 2)) out.push(`=COUNT(L='${l.name}')`);
  for (const r of model.formulaRecords().slice(0, 2)) out.push(`=SUM('${r.name}'.'${r.fields[0] ?? "x"}')`);
  return out;
}

function guidOfRec(r: { data: Uint8Array }): string {
  const d = r.data;
  const order = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
  let out = "";
  order.forEach((k, i) => {
    out += (d[0x38 + k] ?? 0).toString(16).padStart(2, "0");
    if (i === 3 || i === 5 || i === 7 || i === 9) out += "-";
  });
  return out;
}

/** Op 709: where the module's kept holders, marks, Links and Doc tables differ from fresh ones (none when it agrees). */
let shapeChecks = 0;
function shapeCheck(id: number): string[] {
  shapeChecks++;
  return wasm.strict(709, [id] as never) as string[];
}

/** The TypeScript's digest of datas: each record's length and CRC-32, as digest_op gives them. */
function tsDigest(datas: readonly Uint8Array[]): Uint32Array {
  const out = new Uint32Array(2 * datas.length);
  datas.forEach((d, i) => {
    out[2 * i] = d.length;
    out[2 * i + 1] = crc32(d) >>> 0;
  });
  return out;
}

/** The module's digest against the Model's datas: the number of records or values that differ (0 when they agree). */
function digestDiffs(m: HeldMirror, datas: readonly Uint8Array[]): number {
  const got = m.digest();
  if (!got) return -1;
  const want = tsDigest(datas);
  if (got.length !== want.length) return Math.abs(got.length - want.length) + 1;
  let diffs = 0;
  for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) diffs++;
  return diffs;
}

/** A small seeded generator (mulberry32): the same edits on every run. */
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

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

/** One seeded edit through the session; a refused edit (the session throws) is fine, the records must still agree. */
function randomEdit(s: EditSession, other: EditSession, r: () => number, made: string[]): string {
  const doc = s.doc;
  const designs = doc.layers().filter((l) => l.kind === "design");
  if (designs.length === 0) return "none";
  const layer = pick(r, designs).id;
  const ids = doc.objects(layer).map((o) => o.id);
  const k = Math.floor(r() * 14);
  const x = Math.floor(r() * 20000);
  const y = Math.floor(r() * 20000);
  const rect = { kind: "rect" as const, x0: x, y0: y, x1: x + 500 + Math.floor(r() * 3000), y1: y + 300 + Math.floor(r() * 2000) };
  switch (k) {
    case 0:
    case 1:
      s.addObject(layer, rect, undefined, { penFore: Math.floor(r() * 8) });
      return "add";
    case 2:
      if (ids.length) s.deleteObjects([pick(r, ids)]);
      return "delete";
    case 3:
      if (ids.length) s.moveObjects([pick(r, ids)], Math.floor(r() * 400) - 200, Math.floor(r() * 400) - 200);
      return "move";
    case 4:
      if (ids.length) s.setAttributes([pick(r, ids)], { penFore: Math.floor(r() * 8), fillPattern: Math.floor(r() * 3) });
      return "attributes";
    case 5: {
      const name = `Check-${Math.floor(r() * 50)}`;
      made.push(String(s.createClass(name)));
      return "class";
    }
    case 6: {
      const name = `Layer ${Math.floor(r() * 50)}`;
      made.push(s.createLayer(name, "design"));
      return "layer";
    }
    case 7:
      if (made.length && r() < 0.5) {
        const id = made[made.length - 1];
        if (doc.layers().some((l) => l.id === id)) s.deleteLayer(id);
      }
      return "delete layer";
    case 8:
      if (ids.length >= 2) s.groupObjects([ids[0], ids[1]]);
      return "group";
    case 9: {
      const otherLayer = other.doc.layers().find((l) => l.kind === "design")!.id;
      const theirs = other.doc.objects(otherLayer).map((o) => o.id);
      if (theirs.length) s.pasteObjects(layer, other.copyObjects([pick(r, theirs)]), 100, 0);
      return "paste";
    }
    case 10: {
      const sheets = [...(doc as Model).worksheets.keys()];
      if (sheets.length) s.setWorksheetCell(pick(r, sheets), Math.floor(r() * 3), Math.floor(r() * 3), r() < 0.5 ? Math.floor(r() * 100) : `t${Math.floor(r() * 9)}`);
      return "worksheet cell";
    }
    case 11:
      if (ids.length) s.ungroupObjects([pick(r, ids)]);
      return "ungroup";
    case 12:
      if (s.canUndo()) s.undo();
      return "undo";
    default:
      if (s.canRedo()) s.redo();
      return "redo";
  }
}

/** Runs `count` seeded edits on `s`, checking the mirror after each; returns the edit times and the mirror times. */
function editsCheck(label: string, s: EditSession, other: EditSession, seed: number, count: number): { edit: number[]; mirror: number[] } {
  const model = s.doc as Model;
  const edit: number[] = [];
  const mirror: number[] = [];
  let held = model.heldMirror();
  if (!held) {
    console.log(`note ${label}: not held (${(model.datas.reduce((t, d) => t + d.length, 0) / 1048576).toFixed(1)} MB of records, past ${MIRROR_MAX_BYTES / 1048576} MB, or no module)`);
    return { edit, mirror };
  }
  const r = rng(seed);
  const made: string[] = [];
  let walks = 0;
  let syncs = 0;
  const first = digestDiffs(held, model.datas);
  compared++;
  if (first !== 0) fail(label, `before any edit: ${first} differences`);
  for (let i = 0; i < count; i++) {
    // the module's copy read before the edit, so an edit that keeps it (patch_doc) has a Doc to keep
    if (KEPT_READS) held.build();
    syncMs.length = 0;
    const walked = held.walks;
    const t = performance.now();
    let what: string;
    const before = model.datas;
    try {
      what = randomEdit(s, other, r, made);
    } catch (e) {
      what = `refused (${(e as Error).message.slice(0, 40)})`;
      refused++;
    }
    const total = performance.now() - t;
    edits++;
    if (model.datas !== before) changed++;
    const now = model.heldMirror();
    if (now !== held) {
      // the mirror was dropped (a change it could not follow, or the module lost it) and opened again, or not at all
      fail(label, `edit ${i} (${what}): the mirror was dropped`);
      if (!now) break;
      held = now;
    }
    if (!held) break;
    if (now === held) {
      walks += held.walks - walked;
      syncs += syncMs.length;
    }
    const diffs = digestDiffs(held, model.datas);
    compared++;
    if (diffs !== 0) fail(label, `edit ${i} (${what}): ${diffs} differences; ${held.lastError ?? ""}`);
    for (const d of shapeCheck(held.id)) fail(label, `edit ${i} (${what}): the module's ${d}`);
    if (KEPT_READS && held.built && model.datas !== before) {
      keptEdits++;
      keptDocDiffs(`${label} edit ${i} (${what})`, held, model);
    }
    // the timings are of the edits that changed the records (an edit that changed nothing has no mirror cost to speak of)
    if (model.datas !== before) {
      edit.push(total);
      mirror.push(syncMs.reduce((a, b) => a + b, 0));
    }
  }
  const mb = model.datas.reduce((t, d) => t + d.length, 0) / 1048576;
  if (walks) fail(label, `${walks} of ${syncs} syncs walked every record (an edit's list should be noted by how it was made)`);
  console.log(`${walks ? "FAIL" : "ok  "} ${label}: ${count} seeded edits, digest after each, ${syncs - walks} of ${syncs} syncs by their runs alone; the records are ${mb.toFixed(1)} MB`);
  return { edit, mirror };
}

const median = (xs: number[]): number => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const worst = (xs: number[]): number => (xs.length ? Math.max(...xs) : NaN);

// (1) the public samples and blank drawings
const samples = walk(sampleDir);
let largest: { path: string; bytes: number } | null = null;
const timed: Record<string, { edit: number[]; mirror: number[] }> = {};
let opened = 0;
let skipped = 0;
for (const p of samples) {
  const bytes = readFileSync(p);
  const size = bytes.length;
  if (!largest || size > largest.bytes) largest = { path: p, bytes: size };
  let s: EditSession;
  let other: EditSession;
  try {
    s = openVwx(new Uint8Array(bytes), p.split("/").pop()!);
    other = openVwx(blankDrawing("mm"), "other.vwx");
  } catch (e) {
    skipped++;
    console.log(`skip ${p.slice(sampleDir.length + 1)}: ${(e as Error).message.slice(0, 80)}`);
    continue;
  }
  opened++;
  // the open by runs (recordRuns.ts, 2026-12-18): read from its bytes and read as the editor streams it, the drawing's
  // records go by their runs, cut by their size fields, no plan is refused, and the mirror holds the very records
  for (const [how, doc] of [["bytes", s.doc as Model], ["stream", (await openVwxStream(bytesSource(new Uint8Array(bytes)), "x")).doc as Model]] as const) {
    const cutBefore = HeldMirror.chunksByFields;
    const refusedBefore = HeldMirror.plansRefused;
    const m = HeldMirror.open(doc.dataList);
    if (!m) continue;
    const diffs = digestDiffs(m, doc.datas);
    compared++;
    if (diffs) fail(p, `opened by runs from its ${how}: ${diffs} differences`);
    if (HeldMirror.plansRefused !== refusedBefore) fail(p, `opened from its ${how}: the module refused the plan`);
    if (doc.datas.length >= 4096 && HeldMirror.chunksByFields === cutBefore) fail(p, `opened from its ${how}: no chunk went by its runs`);
    m.close();
  }
  const count = size > 8 * 1024 * 1024 ? 12 : size > 1024 * 1024 ? 40 : 80;
  const res = editsCheck(p.slice(sampleDir.length + 1), s, other, 17 + opened, count);
  timed[p] = res;
}
for (const units of ["mm", "ftin"] as const) {
  const s = openVwx(blankDrawing(units), `blank-${units}.vwx`);
  const other = openVwx(blankDrawing(units), "other.vwx");
  editsCheck(`blank drawing (${units})`, s, other, 99, 120);
}

// (2) a made-up drawing of about 200,000 records: objects added, then copies of them pasted until the count is reached
{
  const s = openVwx(blankDrawing("mm"), "big.vwx");
  const other = openVwx(blankDrawing("mm"), "other.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  const first: string[] = [];
  for (let i = 0; i < 1000; i++) first.push(s.addObject(layer, { kind: "rect", x0: i * 10, y0: 0, x1: i * 10 + 5, y1: 5 }));
  const clip = s.copyObjects(first);
  const start = (s.doc as Model).datas.length;
  while ((s.doc as Model).datas.length < 200000 - 1200) {
    s.pasteObjects(layer, clip, 0, 0);
  }
  console.log(`made-up drawing: ${(s.doc as Model).datas.length} records (${start} before the pastes)`);
  const res = editsCheck("made-up drawing of about 200,000 records", s, other, 7, 25);
  timed["made-up"] = res;
}

// (3) timings
const printTiming = (label: string, t: { edit: number[]; mirror: number[] }) => {
  console.log(
    `time ${label}: edit median ${median(t.edit).toFixed(1)} ms, worst ${worst(t.edit).toFixed(1)} ms; mirror median ${median(t.mirror).toFixed(2)} ms, worst ${worst(t.mirror).toFixed(2)} ms`,
  );
};
if (largest) {
  console.log(`largest public sample: ${largest.path.slice(sampleDir.length + 1)} (${(largest.bytes / 1048576).toFixed(1)} MB file)`);
  if (timed[largest.path]) printTiming("largest public sample", timed[largest.path]);
}
if (timed["made-up"]) printTiming("made-up 200,000 records", timed["made-up"]);

// a run whose size field is not its record's length: the module refuses the plan, the open goes record by record, and
// the mirror still holds the very records (a drawing's own records are never so: the readers cut them by that field)
{
  const s = openVwx(blankDrawing("mm"), "runs.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  for (let i = 0; i < 3000; i++) s.addObject(layer, { kind: "rect", x0: i, y0: 0, x1: i + 1, y1: 1 });
  const bytes = s.doc.toBytes();
  const doc = openVwx(bytes, "runs.vwx").doc as Model;
  const datas = doc.datas;
  // a record of the first chunk told it is 8 bytes longer than it is
  const r = datas[5]!;
  new DataView(r.buffer, r.byteOffset, 8).setUint32(0, r.length + 8, true);
  const refusedBefore = HeldMirror.plansRefused;
  const m = HeldMirror.open(doc.dataList);
  const diffs = m ? digestDiffs(m, datas) : -1;
  compared++;
  const ok = m !== null && diffs === 0 && HeldMirror.plansRefused === refusedBefore + 1;
  console.log(`${ok ? "ok  " : "FAIL"} a run with a wrong size field: refused and opened record by record (${diffs} differences)`);
  if (!ok) fail("runs", "a run with a wrong size field was not refused, or the mirror differs");
  m?.close();
}

// a drawing past the limit is not held (the module is not asked to hold it)
{
  const big = HeldMirror.open([new Uint8Array(MIRROR_MAX_BYTES + 1)]);
  console.log(`${big === null ? "ok  " : "FAIL"} a drawing of more than ${MIRROR_MAX_BYTES / 1048576} MB is not held`);
  if (big !== null) fail("limit", "a drawing past the limit was held");
}
console.log(`${opened} samples opened, ${skipped} skipped; ${edits} edits (${changed} changed the records, ${refused} refused), ${compared} digests compared`);
// the detector can fail: a mirror of a copy is given wrong changes, and must refuse them without sending anything
{
  const s = openVwx(blankDrawing("mm"), "probe.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 9, y1: 9 });
  const datas = (s.doc as Model).datas;
  const probe = HeldMirror.open(datas);
  if (!probe) throw new Error("the probe mirror did not open");
  const wrong = datas.slice();
  wrong[0] = datas[0].slice().map((b, i) => (i === 0x50 ? b ^ 1 : b));
  // the change is at record 0, the runs say record 1: the records after the runs don't match datas
  const refusedWrong = !probe.sync(wrong, [{ start: 1, del: 1, add: 1 }]);
  // no runs at all for a change the records make: nothing is sent, and the mirror refuses it
  const refusedNoRuns = !probe.sync(wrong, []);
  const extra = datas.slice(0, -1);
  const refusedShort = !probe.sync(extra, [{ start: 0, del: 1, add: 0 }]) && probe.digest() !== null;
  // a list noted as made from the mirror's list by other runs than the ones given, or from another list, is walked: refused
  const changed = datas[1].slice();
  const made = spliced(datas, 1, 1, [changed]);
  const refusedOtherRuns = !probe.sync(made, [{ start: 2, del: 1, add: 1 }]);
  const elsewhere = datas.slice();
  const madeElsewhere = elsewhere.slice();
  madeElsewhere[0] = wrong[0];
  noteSpliced(madeElsewhere, elsewhere, [{ start: 1, del: 1, add: 1 }]);
  const refusedOtherList = !probe.sync(madeElsewhere, [{ start: 1, del: 1, add: 1 }]);
  const probeDiffs = digestDiffs(probe, datas);
  // a list noted as made from the mirror's list by the runs given is followed by them alone (no walk), and agrees after
  const walked = probe.walks;
  const followed = probe.sync(made, [{ start: 1, del: 1, add: 1 }]) && probe.walks === walked && digestDiffs(probe, made) === 0;
  const refused = refusedWrong && refusedNoRuns && refusedShort && refusedOtherRuns && refusedOtherList;
  console.log(
    `${refused && probeDiffs === 0 && followed ? "ok  " : "FAIL"} the detector refuses changes the records don't make (${refusedWrong}, ${refusedNoRuns}, ${refusedShort}, ${refusedOtherRuns}, ${refusedOtherList}); the probe still agrees (${probeDiffs} differences); a noted list is followed by its runs alone (${followed})`,
  );
  if (!(refused && probeDiffs === 0)) fail("probe", "the mirror accepted a change the records don't make");
  if (!followed) fail("probe", "a list noted as made from the mirror's list was not followed by its runs alone");
  probe.close();
  // an edit past the limit lets the copy go, and the next read opens one that agrees
  const model = s.doc as Model;
  model.heldMirror();
  const was = setSyncMaxBytes(64);
  s.addObject(layer, { kind: "rect", x0: 20, y0: 0, x1: 29, y1: 9 });
  setSyncMaxBytes(was);
  const letGo = model.heldMirrorIfOpen() === null;
  const again = model.heldMirror();
  const reopened = letGo && again !== null && digestDiffs(again, model.datas) === 0;
  console.log(`${reopened ? "ok  " : "FAIL"} a big edit lets the copy go (${letGo}), and the next read's agrees`);
  if (!reopened) fail("probe", "a big edit did not let the copy go, or the one opened after it differs");
}
// (5) random splices sent to a mirror directly (op 705), each after a read (so the module patches its Doc where it can),
// op 709 and the digest after each; the records' holders found here as records.rs's tree_parents finds them
{
  const holdersOf = (recs: readonly Uint8Array[]): Int32Array => {
    const out = new Int32Array(recs.length);
    const stack: [number, number, number][] = [];
    const u32 = (d: Uint8Array, at: number): number => (d.length >= at + 4 ? new DataView(d.buffer, d.byteOffset + at, 4).getUint32(0, true) : 0);
    recs.forEach((d, i) => {
      const l = u32(d, 0x26);
      const h = u32(d, 0x2a);
      const top = stack.at(-1);
      if (!(top && top[0] === l && top[1] === h)) {
        let k = stack.length - 1;
        while (k >= 0 && !(stack[k]![0] === l && stack[k]![1] === h)) k--;
        if (k >= 0) stack.length = k + 1;
        else stack.push([l, h, i - 1]);
      }
      out[i] = stack.at(-1)?.[2] ?? -1;
      if ((d[0x19] ?? 0) === 0) stack.pop();
    });
    return out;
  };
  const subtreeEnd = (par: Int32Array, i: number): number => {
    let j = i + 1;
    outer: while (j < par.length) {
      for (let p = par[j]!; p >= 0; p = par[p]!) {
        if (p === i) {
          j++;
          continue outer;
        }
        if (p < i) break;
      }
      break;
    }
    return j;
  };
  const kinds = ["subtree deleted", "subtree copied", "deleted with the name table rewritten", "one record deleted", "a record put in anywhere", "a holder rewritten, its last child deleted"];
  const sources = Object.keys(timed).filter((k) => k !== "made-up").sort((a, b) => statSync(b).size - statSync(a).size).slice(0, 2);
  let spliceEdits = 0;
  for (const path of sources) {
    const doc = openVwx(new Uint8Array(readFileSync(path)), "splices.vwx").doc as Model;
    let recs: Uint8Array[] = doc.datas.slice();
    const m = HeldMirror.open(recs);
    if (!m) continue;
    const r = rng(path.length * 7919);
    const probes = formulaProbes(doc);
    const below = (n: number): number => Math.floor(r() * n);
    const tally = kinds.map(() => [0, 0]);
    for (let e = 0; e < 150; e++) {
      const par = holdersOf(recs);
      const n = recs.length;
      const nameTable = recs.findIndex((d, i) => par[i] === -1 && d[0x19] === 55);
      const pick = (): number => {
        for (;;) {
          const i = below(n);
          if (par[i]! >= 0 && (recs[i]![0x19] ?? 0) !== 0) return i;
        }
      };
      const kind = below(kinds.length);
      let runs: [number, number, Uint8Array[]][];
      if (kind === 0) {
        const i = pick();
        runs = [[i, subtreeEnd(par, i) - i, []]];
      } else if (kind === 1) {
        const i = pick();
        const end = subtreeEnd(par, i);
        runs = [[end, 0, recs.slice(i, end)]];
      } else if (kind === 2) {
        const i = pick();
        const end = subtreeEnd(par, i);
        runs = nameTable >= 0 && nameTable < i ? [[nameTable, 1, [recs[nameTable]!.slice()]], [i, end - i, []]] : [[i, end - i, []]];
      } else if (kind === 3) {
        runs = [[below(n), 1, []]];
      } else if (kind === 4) {
        runs = [[below(n + 1), 0, [recs[below(n)]!.slice()]]];
      } else {
        const i = pick();
        const end = subtreeEnd(par, i);
        runs = end > i + 1 ? [[i, 1, [recs[i]!.slice()]], [end - 1, 1, []]] : [[i, 1, [recs[i]!.slice()]]];
      }
      // a read before each (the Doc built, its unread patches counted from 0), as the editor's reads come between edits,
      // and a typed formula checked (its parse context kept with the Doc, op 709 comparing it after the splice)
      m.built = false;
      m.build();
      wasm.call(1184, [m.id, probes[e % probes.length], 0, 0] as never);
      const flat: number[] = [];
      const lengths: number[] = [];
      const added: Uint8Array[] = [];
      for (const [start, del, add] of runs) {
        flat.push(start, del, add.length);
        for (const d of add) {
          lengths.push(d.length);
          added.push(d);
        }
      }
      const bytes = new Uint8Array(added.reduce((t, d) => t + d.length, 0));
      let at = 0;
      for (const d of added) {
        bytes.set(d, at);
        at += d.length;
      }
      const out = wasm.strict(705, [m.id, Uint32Array.from(flat), Uint32Array.from(lengths), bytes, true] as never) as number[];
      for (const [start, del, add] of [...runs].reverse()) recs.splice(start, del, ...add);
      recs = recs.slice();
      tally[kind]![out[1] === 1 ? 0 : 1]!++;
      spliceEdits++;
      const label = `splices on ${path.slice(sampleDir.length + 1)}`;
      if (out[0] !== recs.length) fail(label, `edit ${e} (${kinds[kind]}): the module holds ${out[0]} records, not ${recs.length}`);
      const diffs = digestDiffs(m, recs);
      compared++;
      if (diffs !== 0) fail(label, `edit ${e} (${kinds[kind]}): ${diffs} differences`);
      for (const d of shapeCheck(m.id)) fail(label, `edit ${e} (${kinds[kind]}): the module's ${d}`);
    }
    m.close();
    console.log(`splices on ${path.slice(sampleDir.length + 1)}: ${kinds.map((k, i) => `${k} ${tally[i]![0]} kept, ${tally[i]![1]} let go`).join("; ")}`);
  }
  console.log(`${spliceEdits} random splices sent to a mirror, op 709 after each`);
}

for (const line of shown) console.log(`FAIL ${line}`);
console.log(`${keptEdits} edits kept the module's Doc (patch_doc, shift_doc); ${keptReads} of its reads compared with a fresh copy's; ${shapeChecks} shape checks (op 709)`);
console.log(failures === 0 ? "ok   every digest matches the Model's datas" : `FAIL ${failures} differences`);
if (failures) process.exitCode = 1;
