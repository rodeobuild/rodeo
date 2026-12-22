// Model.rebuild finds the tree again only where an edit changed it (rehang, and rehangSpliced where the edit says
// where it changed: the tree is walked from there until it hangs as it hung). After every edit of a
// long seeded run (adds in batches and one at a time, deletes, moves, copies, reorders, layers,
// classes, symbols, worksheets, undo and redo, which bring back records an edit took out), the
// model's records, parents, children and top-level records, and the names, classes, symbols,
// worksheets and colours read from them, are those of the same records hung again from nothing
// (buildTree). Every edit, undo and redo hands the rebuild the splices it made, which fit; splices
// that don't fit are found by walking the lists. An add to one layer keeps the other layers' lists
// of children (the tree was not built whole), and a change past a quarter of the records is built
// whole. The record formats by name (formatRecs, which the import path reads instead of scanning the records) are the first
// of each in record order, as a scan finds them, after every one of those edits, undo and redo.
// Run: node --import tsx packages/vwx/src/rebuild.check.ts [drawing.vwx]

import { readFileSync } from "node:fs";
import { readColorNames, readColorTable, readPalette } from "./attrs.ts";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import { readNameTable } from "./names.ts";
import { RECORD_FORMAT } from "./params.ts";
import { Rec, buildTree, rehangTuning } from "./records.ts";
import type { NewShape } from "./types.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const LAYER = 31;
const WORKSHEET = 18;
const at = (r: Rec | null | undefined): number => r?.index ?? -1;
const mapAt = (m: ReadonlyMap<number, Rec>): string => JSON.stringify([...m].map(([k, r]) => [k, r.index]));

/** Where the model differs from its records hung again from nothing; null when it doesn't. */
function differs(model: Model): string | null {
  const whole = model.datas.map((d) => new Rec(d));
  const roots = buildTree(whole);
  if (model.recs.length !== whole.length) return `${model.recs.length} records, ${whole.length} hung again`;
  for (let j = 0; j < whole.length; j++) {
    const a = model.recs[j];
    const b = whole[j];
    if (a.data !== model.datas[j] || a.index !== j) return `record ${j} is not where it is listed`;
    if (at(a.parent) !== at(b.parent)) return `record ${j} hangs from ${at(a.parent)}, not ${at(b.parent)}`;
    if (a.children.length !== b.children.length || a.children.some((c, k) => c.index !== b.children[k].index)) return `record ${j} holds other records`;
  }
  if (model.roots.map(at).join() !== roots.map(at).join()) return "other top-level records";
  if (model.layerRecs.map(at).join() !== roots.filter((r) => r.type === LAYER).map(at).join()) return "other layers";
  const nameTable = roots.find((r) => r.type === 55);
  if (at(model.nameTable) !== at(nameTable)) return "another name table";
  if (JSON.stringify([...model.names]) !== JSON.stringify([...(nameTable ? readNameTable(nameTable) : [])])) return "other names";
  const classList = roots.find((r) => r.type === 57);
  if (at(model.classList) !== at(classList)) return "another class list";
  const classes = new Map<number, Rec>();
  for (const c of classList?.children ?? []) if (c.type === 94) classes.set(c.nameIndex, c);
  if (mapAt(model.classRecs) !== mapAt(classes)) return "other classes";
  const symbols = new Map<number, Rec>();
  const sheets = new Map<number, Rec>();
  for (const r of whole) {
    if (r.type === 16) symbols.set(r.nameIndex, r);
    else if (r.type === WORKSHEET) sheets.set(r.nameIndex, r);
  }
  if (mapAt(model.symbols) !== mapAt(symbols)) return "other symbols";
  if (mapAt(model.worksheets) !== mapAt(sheets)) return "other worksheets";
  // the record formats by name: the first of each in record order, as a scan of the records finds it (entries sorted by name, as a kept map's order is not the records')
  const formats = new Map<number, Rec>();
  for (const r of whole) if (r.type === RECORD_FORMAT && !formats.has(r.nameIndex)) formats.set(r.nameIndex, r);
  const sorted = (m: ReadonlyMap<number, Rec>): string => JSON.stringify([...m].sort((a, b) => a[0] - b[0]).map(([k, r]) => [k, r.index]));
  if (sorted(model.formatRecs) !== sorted(formats)) return `other record formats (${sorted(model.formatRecs)} against ${sorted(formats)})`;
  const m = model as unknown as { palette: string[]; colorTable: string[]; colorNames: string[] };
  const colours = JSON.stringify([readPalette(roots.find((r) => r.type === 80)), readColorTable(roots), readColorNames(roots)]);
  if (JSON.stringify([m.palette, m.colorTable, m.colorNames]) !== colours) return "other colours";
  return null;
}

const file = process.argv[2];
const s = openVwx(file ? new Uint8Array(readFileSync(file)) : blankDrawing("mm"), file ?? "blank.vwx");
const model = s.doc as Model;
// how often an edit's rebuild took the records from its splices, and how often they didn't fit
const spliced = { fit: 0, misfit: 0 };
{
  const m = model as unknown as { splicedRecs: (...a: unknown[]) => Rec[] | null };
  const own = m.splicedRecs;
  m.splicedRecs = function (this: unknown, ...a: unknown[]) {
    const out = own.apply(this, a);
    spliced[out ? "fit" : "misfit"]++;
    return out;
  };
}

// every edit walked around its splices however many there are (rehangSpliced's choice of rehang for many is only for speed)
rehangTuning.walkCost = 0;
// how often the tree was walked only around the splices (rehangSpliced), and how often whole
const walked = { around: 0, whole: 0 };
{
  const m = model as unknown as { noteIndexSpan: (before: unknown, recs: unknown, rehung: unknown) => void };
  const own = m.noteIndexSpan;
  m.noteIndexSpan = function (this: unknown, before: unknown, recs: unknown, rehung: unknown) {
    walked[rehung ? "around" : "whole"]++;
    own.call(this, before, recs, rehung);
  };
}

// a small seeded generator, so a failure repeats
let seed = 20261205;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const num = (): number => Math.round(rand() * 20000) - 10000;
const shape = (): NewShape => {
  const k = rand();
  if (k < 0.4) return { kind: "rect", x0: num(), y0: num(), x1: num(), y1: num() };
  if (k < 0.7) return { kind: "line", a: { x: num(), y: num() }, b: { x: num(), y: num() } };
  return { kind: "polygon", points: [{ x: num(), y: num() }, { x: num(), y: num() }, { x: num(), y: num() }], closed: true };
};
const design = (): string[] => s.doc.layers().filter((l) => l.kind === "design").map((l) => l.id);
const objectsOn = (layer: string): string[] => s.doc.objects(layer).map((o) => o.id);
const anyObjects = (n: number): string[] => {
  const all = design().flatMap(objectsOn);
  return Array.from({ length: Math.min(n, all.length) }, () => pick(all));
};

// a drawing big enough that one edit is a small share of it
s.batch(() => {
  for (let k = 0; k < 4; k++) s.createLayer(`Check ${k}`);
  for (let k = 0; k < 6; k++) s.createClass(`Check class ${k}`);
  for (const layer of design()) s.addObjects(layer, Array.from({ length: 300 }, shape));
});
check(differs(model) === null, `a drawing of ${model.recs.length} records hangs as built whole`);

// an add to one layer keeps the other layers' lists, so the tree was not built whole
{
  const [a, b] = design();
  const other = model.layerRecs.find((r) => r.children.length > 1 && s.doc.layers()[model.layerRecs.indexOf(r)]?.id !== a);
  const kept = other?.children;
  s.addObjects(a, [shape(), shape()]);
  check(!!b && !!kept && other!.children === kept && differs(model) === null, "an add to one layer keeps another layer's list of children");
}

const ops: [string, () => unknown][] = [
  ["add", () => s.addObjects(pick(design()), Array.from({ length: 1 + Math.floor(rand() * 20) }, shape))],
  ["add in a batch", () => s.batch(() => { for (let k = 0; k < 5; k++) s.addObjects(pick(design()), [shape(), shape()]); })],
  ["delete", () => s.deleteObjects(anyObjects(1 + Math.floor(rand() * 10)))],
  ["move", () => s.moveObjects(anyObjects(3), num(), num())],
  ["copy", () => s.duplicateObjects(anyObjects(3), 10, 10)],
  ["arrange", () => s.arrangeObjects(anyObjects(2), pick(["front", "back", "forward", "backward"] as const))],
  ["class", () => s.setObjectClass(anyObjects(4), pick(s.doc.classes()).index)],
  ["new class", () => s.createClass(`Class ${Math.floor(rand() * 1e9)}`)],
  ["new layer", () => s.createLayer(`Layer ${Math.floor(rand() * 1e9)}`)],
  ["reorder layers", () => s.reorderLayers([...s.doc.layers().map((l) => l.id)].sort(() => rand() - 0.5))],
  ["delete layer", () => design().length > 3 && s.deleteLayer(pick(design()))],
  ["symbol", () => s.createSymbol(anyObjects(2), `Symbol ${Math.floor(rand() * 1e9)}`)],
  ["place symbol", () => s.insertSymbol(pick(design()), pick(s.doc.symbolDefs()).index, { x: num(), y: num() })],
  ["worksheet", () => s.createWorksheet({ name: `Sheet ${Math.floor(rand() * 1e9)}`, widths: [72, 72], rowHeight: 18, rows: [[{ value: "Door" }, { value: 2 }], [null, { value: 0.9 }]] })],
  ["record format", () => s.createRecordFormat(`Check format ${Math.floor(rand() * 1e9)}`, [{ name: "Count", kind: "integer", value: 2 }, { name: "Name", kind: "text", value: "door" }])],
  ["attach record", () => s.attachRecord(anyObjects(2), pick([...model.names].filter(([, n]) => n.startsWith("Check format")).map(([i]) => i)))],
  ["heliodon", () => s.makeHeliodon(pick(design()), { x: num(), y: num() })],
  // a record that holds others put back changed, in its place: what it holds hangs on the new one
  ["hide a layer", () => s.setLayerVisibility(pick(design()), pick(["visible", "hidden", "grayed"] as const))],
  ["layer scale", () => s.setLayerScale(pick(design()), 1 + Math.floor(rand() * 100))],
  ["group", () => s.groupObjects(s.doc.objects(pick(design())).filter((o) => o.parentId === null).slice(0, 4).map((o) => o.id))],
  ["move in a group", () => {
    const inside = design().flatMap((l) => s.doc.objects(l)).filter((o) => o.parentId !== null && !o.id.includes("/") && s.doc.object(o.parentId)?.type === 11);
    if (!inside.length) throw new Error("no group yet");
    s.moveObjects([pick(inside).id], num(), num());
  }],
  ["undo", () => s.undo()],
  ["undo twice", () => { s.undo(); s.undo(); }],
  ["redo", () => s.redo()],
];
const tried = new Map<string, number>();
let first: string | null = null;
for (let step = 0; step < 600 && !first; step++) {
  const [name, op] = pick(ops);
  try {
    op();
  } catch {
    continue; // an edit this drawing refuses (nothing to place, the last layer...)
  }
  tried.set(name, (tried.get(name) ?? 0) + 1);
  const d = differs(model);
  if (d) first = `after ${name} (step ${step}): ${d}`;
}
check(first === null, first ?? `600 edits hang as built whole (${[...tried].map(([k, v]) => `${k} ${v}`).join(", ")})`);
check(tried.size === ops.length, `every kind of edit was made (${ops.filter(([k]) => !tried.has(k)).map(([k]) => k).join(", ") || "all"})`);

// an edit with a splice every few records (every object on the layers moved) is hung again whole, for speed, and
// hangs as built whole
{
  rehangTuning.walkCost = 128;
  const whole = walked.whole;
  s.moveObjects(design().flatMap(objectsOn).filter((id) => !id.includes("/")), 5, 5);
  check(walked.whole > whole && differs(model) === null, "moving every object walks the tree whole and hangs as built whole");
  rehangTuning.walkCost = 0;
}

// a change past a quarter of the records is built whole: no list is kept
{
  const other = model.layerRecs.find((r) => r.children.length > 1);
  const kept = other?.children;
  s.batch(() => { for (const layer of design()) s.addObjects(layer, Array.from({ length: 400 }, shape)); });
  check(!!kept && other!.children !== kept && differs(model) === null, "a change of most of the drawing is built whole");
}

// a record's owner and type as the tree walks read them follow its bytes: set through it, or another array of them
{
  const r = new Rec(model.recs[model.recs.length - 2].data.slice());
  r.owner = 0x1234567890abn;
  const set = r.ownerLo === 0x567890ab && r.ownerHi === 0x1234;
  const other = r.data.slice();
  other[0x26] = 7;
  other[0x19] = 0;
  r.data = other;
  buildTree([r]);
  check(set && r.ownerLo === 0x56789007 && r.kind === 0, "a record's owner and type, kept for the tree walks, follow its bytes");
}

check(spliced.misfit === 0 && spliced.fit > 500, `every edit, undo and redo gave its rebuild splices that fit (${spliced.fit} fit, ${spliced.misfit} didn't)`);
// (a change past a quarter of this small drawing's records is built whole)
check(walked.around > walked.whole * 3, `most rebuilds walked the tree only around their splices (${walked.around} around, ${walked.whole} whole)`);

// splices that don't fit the records are found again by walking the lists
{
  const [a] = design();
  s.addObjects(a, [shape()]);
  const misfit = spliced.misfit;
  const datas = model.datas;
  const last = model.recs.length - 1;
  // a record replaced by a copy of its bytes, with splices that say nothing changed beside it
  const copy = datas.slice();
  copy[last - 1] = datas[last - 1].slice();
  model.datas = copy;
  model.rebuild([{ start: last, del: 0, add: 0 }]);
  const same = differs(model) === null && model.recs[last - 1].data === model.datas[last - 1];
  // and splices longer than the drawing
  model.rebuild([{ start: last, del: 5, add: 0 }]);
  check(same && differs(model) === null && spliced.misfit === misfit + 2, "splices that don't fit the records are walked instead");
}

if (failures) {
  console.log(`\n${failures} rebuild check(s) failed`);
  process.exit(1);
}
console.log("\nall rebuild checks passed");
