// A symbol's data records: a placed instance starts with its definition's, and a copy taken to another drawing brings them
// and their formats, so the data is still there once the file is saved. Run from web/:
// npx tsx packages/vwx/src/symbolData.check.ts
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { ClipboardData, ObjectRecord } from "./types.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};
/** The data records' names and values, as text to compare. */
const said = (list: readonly ObjectRecord[]): string => JSON.stringify(list.filter((r) => !r.parametric).map((r) => [r.name, r.fields.map((f) => [f.name, f.value])]));

const from = openVwx(blankDrawing("mm"), "from.vwx");
const layer = from.doc.layers()[0];
const format = from.createRecordFormat("Stock", [
  { name: "Maker", kind: "text", value: "None" },
  { name: "Weight", kind: "number", value: 0 },
  { name: "Rigged", kind: "boolean", value: false },
]);
const box = from.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 500, y1: 300 });
const plain = from.copyObjects([box]);
from.attachRecords([{ id: box, format, fields: { Maker: "Acme", Weight: 12.5, Rigged: true } }]);
const copy = from.copyObjects([box]);
const want = said(from.doc.records(box));
check(copy.formats?.length === 1 && copy.formats[0].name === "Stock", "a copy carries its records' formats");
check(plain.formats === undefined && plain.attached === undefined, "a copy with no records is as it was");

// a definition with the record on it (its own data, not its contents')
const record = copy.records.find((r) => r.format === "Stock")!;
const symbol = from.importSymbol("Case", { ...plain, formats: copy.formats, attached: [{ data: record.data, format: "Stock" }] });
check(said(from.doc.symbolRecords(symbol)) === want, "the definition has the record");
const placed = from.insertSymbol(layer.id, symbol, { x: 1000, y: 0 });
check(said(from.doc.records(placed)) === want, "a placed symbol starts with its definition's data");
from.undo();
check(from.doc.object(placed) === null, "one undo takes it back");
from.redo();
check(said(openVwx(from.doc.toBytes(), "again.vwx").doc.records(placed)) === want, "it saves and reopens");
// each placed one has data of its own
from.setRecordFields(format, [{ id: placed, fields: { Maker: "Other" } }]);
check(said(from.doc.symbolRecords(symbol)) === want, "an edit to one placed leaves the definition alone");

// into a drawing without the format, as text (the system clipboard)
const asText = (d: ClipboardData): ClipboardData => JSON.parse(JSON.stringify(d)) as ClipboardData;
const to = openVwx(blankDrawing("mm"), "to.vwx");
const there = to.importSymbol("Case", asText(from.copySymbol(symbol)));
check(said(to.doc.symbolRecords(there)) === want, "an imported symbol keeps its data");
const ground = to.doc.layers()[0].id;
const one = to.insertSymbol(ground, there, { x: 0, y: 0 });
const [pasted] = to.pasteObjects(ground, asText(copy));
const back = openVwx(to.doc.toBytes(), "to-saved.vwx").doc;
check(said(back.records(one)) === want && said(back.symbolRecords(there)) === want, "placed there, saved and reopened, it still has it");
check(said(back.records(pasted)) === want, "a pasted object keeps its data where the format wasn't there");

// into a drawing whose format of that name has other fields: the values of the fields both have, the rest its own
const other = openVwx(blankDrawing("mm"), "other.vwx");
const stock = other.createRecordFormat("Stock", [
  { name: "Weight", kind: "number", value: 1 },
  { name: "Notes", kind: "text", value: "-" },
  { name: "Maker", kind: "text", value: "?" },
]);
const [mixed] = other.pasteObjects(other.doc.layers()[0].id, asText(copy));
const wantMixed = JSON.stringify([["Stock", [["Weight", 12.5], ["Notes", "-"], ["Maker", "Acme"]]]]);
check(said(other.doc.records(mixed)) === wantMixed, "a format with other fields takes the ones both have");
check(said(openVwx(other.doc.toBytes(), "other-saved.vwx").doc.records(mixed)) === wantMixed, "and that saves and reopens");
const again = other.importSymbol("Case", asText(from.copySymbol(symbol)));
other.redefineSymbol(again, asText(from.copySymbol(symbol)));
check(said(other.doc.symbolRecords(again)) === wantMixed && other.doc.recordFormats().filter((f) => f.format === stock).length === 1, "redefining a symbol keeps one record of the format");
// formats that are no such thing are left out, not trusted
check(to.pasteObjects(ground, { ...asText(copy), formats: [{ name: "Bad", fields: "x" }] as never }).length === 1, "a damaged format list is left out");
if (failures) process.exit(1);
