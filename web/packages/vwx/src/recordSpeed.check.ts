// Records attached on import (edit.ts attachRecords), against the body it had before (attachRecordsOld, copied here
// verbatim with `this` as `s`). Each run opens the same saved drawing (N rectangles in one layer, three record formats
// made here), attaches 3 records to every object (one entry per object and format) with each body, and compares the
// saved bytes of the two results (every byte; the GUIDs come from a seeded generator, so both runs draw the same ones).
// Also compares a second attach over records that already exist (the merge path) and a refused format.
// Timed: best of three runs of each body, each on a fresh copy of the drawing.
//   npx tsx packages/vwx/src/recordSpeed.check.ts </dev/null   (from web/)

import { readFileSync } from "node:fs";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { setQuickPlacing } from "./edit.ts";
import { wasm } from "./wasm.ts";

// the editor runs with vwx.wasm in use (the record values are written in the module): so does the check
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
import { RECORD, WriteBatch, recordFormat } from "./params.ts";
import type { Rec } from "./records.ts";
import { DROP_SHADOW } from "./shadow.ts";
import type { EditSession, RecordValue } from "./types.ts";

type Entry = { id: string; format: number; fields: Readonly<Record<string, RecordValue>> };

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

// seeded GUIDs: both bodies draw the same sequence, so their drawings can be compared byte for byte
let seed = 1;
const fill = (b: Uint8Array): Uint8Array => {
  for (let i = 0; i < b.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    b[i] = seed >>> 24;
  }
  return b;
};
(globalThis.crypto as unknown as { getRandomValues: (b: Uint8Array) => Uint8Array }).getRandomValues = fill;
// the fresh addresses' spread (edit.ts freshAddr's start) is Math.random: seeded the same way
Math.random = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};

/** attachRecords as it was before the speed pass (verbatim; `this` is `s`). */
function attachRecordsOld(s: any, entries: readonly Entry[]): void {
  // each format's definition and the defaults a new record copies, found once
  const formatRecs = s.doc.formatRecs;
  const formats = new Map<number, { fmt: any; defaults: Uint8Array }>();
  const formatOf = (format: number): { fmt: any; defaults: Uint8Array } => {
    let f = formats.get(format);
    if (f) return f;
    const fmt = s.doc.formatDef(format);
    const name = s.doc.names.get(format) ?? `#${format}`;
    if (!fmt || fmt.parametric) throw new Error(`"${name}" is not a data record format`);
    const defaults = formatRecs.get(format)?.children.find((c: Rec) => c.type === RECORD);
    if (!defaults) throw new Error(`the record format "${name}" has no default values`);
    f = { fmt, defaults: defaults.data };
    formats.set(format, f);
    return f;
  };
  // an object's entries together, a format's fields merged
  const byObject = new Map<string, Map<number, Record<string, RecordValue>>>();
  for (const { id, format, fields } of entries) {
    const mine = byObject.get(id) ?? byObject.set(id, new Map()).get(id)!;
    // a format's first entry for an object is taken as it is; a second one is merged into a copy (the same keys, in order)
    const had = mine.get(format);
    mine.set(format, had ? { ...had, ...fields } : fields);
  }
  const p = s.plan();
  const done: string[] = [];
  // every record's values written in one batch (one call into the module when it is in use), then attached object by object
  const batch = new WriteBatch();
  const hadAt: (number | undefined)[] = [];
  const objs: Rec[] = [];
  for (const [id, mine] of byObject) {
    const r = s.object(id);
    objs.push(r);
    for (const [format, fields] of mine) {
      const { fmt, defaults } = formatOf(format);
      const had = r.children.find((c: Rec) => c.type === RECORD && recordFormat(c.data) === format);
      batch.add(had ? p.cur(had.index) : s.newAux(RECORD, defaults.subarray(0x50)), fmt, fields);
      hadAt.push(had?.index);
    }
  }
  const written = batch.run();
  let k = 0;
  let o = 0;
  for (const [id, mine] of byObject) {
    const r = objs[o++];
    const fresh: Uint8Array[] = [];
    for (let f = 0; f < mine.size; f++, k++) {
      const data = written[k];
      const had = hadAt[k];
      if (had !== undefined) p.set(had, data);
      else fresh.push(data);
    }
    // with the other aux records, ahead of a drop shadow, which Vectorworks keeps last
    s.addAuxes(p, r, fresh, DROP_SHADOW);
    done.push(id);
  }
  if (done.length) s.commit(p, "objects", done);
}

const N = Number(process.env.RECORD_SPEED_OBJECTS ?? 10_000);
const LAYER_NAME = "Speed";

/** The saved drawing the runs open: N rectangles on one layer and three record formats (two fields each). */
function baseBytes(): { bytes: Uint8Array; ids: string[]; formats: number[] } {
  const s = openVwx(blankDrawing("mm"), "speed.vwx");
  const layer = s.createLayer(LAYER_NAME, "design", 1);
  const shapes = Array.from({ length: N }, (_, i) => {
    const x = (i % 100) * 1000;
    const y = Math.floor(i / 100) * 1000;
    return { kind: "rect" as const, x0: x, y0: y, x1: x + 800, y1: y + 800 };
  });
  const ids = s.addObjects(layer, shapes);
  const formats = ["Speed A", "Speed B", "Speed C"].map((name, f) =>
    s.createRecordFormat(name, [
      { name: "X", kind: "number", value: f },
      { name: "Y", kind: "integer", value: 10 * f },
    ]),
  );
  return { bytes: s.doc.toBytes(), ids, formats };
}

/** The entries of an import: each object's three formats, with values that differ by object. */
function entriesOf(ids: string[], formats: number[], shift: number): Entry[] {
  const out: Entry[] = [];
  ids.forEach((id, i) => formats.forEach((format, f) => out.push({ id, format, fields: { X: i * 0.5 + f + shift, Y: (i + f + shift) % 1000 } })));
  return out;
}

function timed(run: () => void): number {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    run();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

const base = baseBytes();
// the GUID pool (edit.ts) keeps its place between sessions: setQuickPlacing empties it, so each run draws the same bytes
const session = (): EditSession => {
  setQuickPlacing(true);
  const s = openVwx(base.bytes, "speed.vwx");
  // the object index is built on first use (as in the editor, where it is built before an import): built here, not timed
  (s.doc as unknown as { rec(id: string): unknown }).rec(base.ids[0]);
  return s;
};
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const firstDiffs = (a: Uint8Array, b: Uint8Array): string => {
  const out: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length) && out.length < 8; i++) if (a[i] !== b[i]) out.push(i);
  return `lengths ${a.length} ${b.length}, first differing offsets ${out.join(" ")}`;
};

{
  // the import, both bodies on the same drawing: the saved bytes must match
  const entries = entriesOf(base.ids, base.formats, 0);
  seed = 7;
  const a = session();
  attachRecordsOld(a, entries);
  const oldBytes = a.doc.toBytes();
  seed = 7;
  const b = session();
  b.attachRecords(entries);
  const newBytes = b.doc.toBytes();
  seed = 7;
  const a2 = session();
  attachRecordsOld(a2, entries);
  console.log(`(old against old: ${sameBytes(oldBytes, a2.doc.toBytes()) ? "identical" : firstDiffs(oldBytes, a2.doc.toBytes())})`);
  check(sameBytes(oldBytes, newBytes), `import of ${N} objects x 3 records: saved drawings identical (${firstDiffs(oldBytes, newBytes)})`);

  // the merge path: a second attach over records already there (500 objects, fields changed)
  const again = entriesOf(base.ids.slice(0, 500), base.formats, 3);
  seed = 9;
  const c = session();
  attachRecordsOld(c, entries);
  attachRecordsOld(c, again);
  seed = 9;
  const d = session();
  d.attachRecords(entries);
  d.attachRecords(again);
  check(sameBytes(c.doc.toBytes(), d.doc.toBytes()), "a second attach over existing records (500 objects): saved drawings identical");

  // a refused format throws the same message from both bodies
  const bad: Entry[] = [{ id: base.ids[0], format: 999999, fields: {} }];
  let threw = "";
  let threwOld = "";
  try {
    session().attachRecords(bad);
  } catch (e) {
    threw = (e as Error).message;
  }
  try {
    attachRecordsOld(session(), bad);
  } catch (e) {
    threwOld = (e as Error).message;
  }
  check(threw !== "" && threw === threwOld, `a bad format throws the same message (${threw})`);
}

{
  // timings: the import of N objects x 3 records, each body on a fresh copy of the drawing (the open is timed apart)
  const entries = entriesOf(base.ids, base.formats, 0);
  const tOld = timed(() => attachRecordsOld(session(), entries));
  const tNew = timed(() => session().attachRecords(entries));
  const tOpen = timed(() => session());
  console.log(`time: attach ${N} objects x 3 records: old ${tOld.toFixed(1)} ms, new ${tNew.toFixed(1)} ms (best of 3; opening the copy alone ${tOpen.toFixed(1)} ms)`);
}

console.log(failures ? `${failures} FAILED` : "all ok");
process.exit(failures ? 1 : 0);
