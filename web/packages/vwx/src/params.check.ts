// writeValues sets a record's fields in one pass: the bytes and errors are those of writeValue
// called once a field, on records of a format with every kind a new field takes, for many sets of
// fields in many orders (text, numbers, true/false, whole numbers, unicode, a field set twice).
// Run: node --import tsx packages/vwx/src/params.check.ts

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { RECORD, RECORD_FORMAT, writeValue, writeValues, type FormatDef } from "./params.ts";
import type { RecordValue } from "./types.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const s = openVwx(blankDrawing("mm"));
const format = s.createRecordFormat("Values check", [
  { name: "Name", kind: "text", value: "door" },
  { name: "Count", kind: "integer", value: 2 },
  { name: "Note", kind: "text", value: "" },
  { name: "Width", kind: "number", value: 0.9 },
  { name: "Shown", kind: "boolean", value: true },
  { name: "Height", kind: "dimension", value: 2100 },
  { name: "Tag", kind: "text", value: "D-01" },
]);
const model = s.doc as Model;
const fmt = model.formatDef(format) as FormatDef;
const defaults = model.recs.find((r) => r.type === RECORD_FORMAT && r.nameIndex === format)?.children.find((c) => c.type === RECORD)?.data;
if (!fmt || !defaults) throw new Error("no format made");

// a small seeded generator, so a failure repeats
let seed = 12345;
const rand = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const TEXTS = ["", "a", "Entrance door", "ñandú", "日本語の名前", "emoji 🚪 here", "x".repeat(300)];
const valueFor = (kind: string): RecordValue =>
  kind === "text" ? pick(TEXTS) : kind === "boolean" ? rand() < 0.5 : kind === "integer" ? Math.floor(rand() * 2000) - 1000 : Math.round(rand() * 1e6) / 1000;

const folded = (d: Uint8Array, fields: Record<string, RecordValue>): Uint8Array => {
  for (const [field, value] of Object.entries(fields)) d = writeValue(d, fmt, field, value);
  return d;
};
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const outcome = (f: () => Uint8Array): Uint8Array | string => {
  try {
    return f();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
};

let tried = 0;
let alike = 0;
for (let round = 0; round < 400; round++) {
  // a record as an earlier write left it, so later ones start from a rebuilt pool too
  const start = round % 3 === 0 ? defaults : folded(defaults, { Note: pick(TEXTS), Count: 7 });
  const fields: Record<string, RecordValue> = {};
  const names = fmt.fields.map((f) => f.name);
  for (let k = 1 + Math.floor(rand() * names.length); k > 0; k--) {
    const name = pick(names);
    fields[name] = valueFor(fmt.fields.find((f) => f.name === name)!.kind ?? "other");
  }
  const a = outcome(() => folded(start, fields));
  const b = outcome(() => writeValues(start, fmt, fields));
  tried++;
  if (typeof a === "string" || typeof b === "string" ? a === b : same(a, b)) alike++;
}
check(alike === tried, `the same bytes as one field at a time (${alike}/${tried} sets of fields)`);

const errors: [string, Record<string, RecordValue>][] = [
  ["a field the format hasn't", { Width: 1, Colour: 3 }],
  ["text in a number", { Width: "wide" }],
  ["a fraction in a whole number", { Count: 1.5 }],
  ["a number in text", { Name: 4 }],
  ["infinity in a number", { Height: Infinity }],
];
for (const [what, fields] of errors) {
  const a = outcome(() => folded(defaults, fields));
  const b = outcome(() => writeValues(defaults, fmt, fields));
  check(typeof a === "string" && a === b, `the same error for ${what}: ${typeof b === "string" ? b : "none"}`);
}
check(writeValues(defaults, fmt, {}) === defaults, "no fields: the record as it was");

if (failures) {
  console.log(`\n${failures} params check(s) failed`);
  process.exit(1);
}
console.log("\nall params checks passed");
