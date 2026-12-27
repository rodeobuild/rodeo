// Checks that a .vwx Rodeo writes keeps to what Vectorworks' own files hold (vectorworksForm.ts). Run from web/:
//   npx tsx packages/vwx/src/vectorworksForm.check.ts
//   ROSETTA_DIR=<vwx-rosetta folder> npx tsx packages/vwx/src/vectorworksForm.check.ts   also every public Rosetta file,
//   which Vectorworks saved: the rules must find nothing wrong in one, and saving it must leave it byte for byte as it was.
// Every drawing here is made by the check itself. That Vectorworks opens one isn't proven by it: only that they hold to
// what its files hold.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { whitePng } from "./builtins.ts";
import { u16, u32, u64 } from "./bytes.ts";
import { readContainer, writeContainer } from "./container.ts";
import { formFaults, readForm, typeOf } from "./formTree.ts";
import { kindOf } from "./formSkeleton.ts";
import { openVwx } from "./index.ts";
import { OLD_BLANK_BASE64 } from "./oldBlankTemplate.ts";
import { joinRecordBytes, splitRecords } from "./records.ts";
import type { EditSession, Pt } from "./types.ts";
import { lintVectorworks } from "./vectorworksLint.ts";
import { madeHeader } from "./yearExport.ts";
import { exportForAnyYear } from "./oldYearExport.ts";
import { VWX_EXPORT_YEARS } from "./info.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const P = (x: number, y: number): Pt => ({ x, y });
const recordsOf = (bytes: Uint8Array): Uint8Array[] => splitRecords(readContainer(bytes).raw).map((r) => r.data);
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const previews = (): Map<number, Uint8Array> => new Map([[256, whitePng(256, 256)], [64, whitePng(64, 64)]]);
const designLayer = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "design")!.id;
const newDrawing = (): EditSession => openVwx(blankDrawing("mm"), "check.vwx");

// ---- a drawing of each kind of resource and object ------------------------------------------------------------

const rect = (s: EditSession, l: string): string => s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 });

const KINDS: readonly (readonly [string, (s: EditSession, layer: string) => void])[] = [
  ["nothing", () => undefined],
  ["a line", (s, l) => void s.addObject(l, { kind: "line", a: P(0, 0), b: P(1000, 500) })],
  ["a hatch in use", (s, l) => {
    const h = s.createHatch("Hatch A", { lines: [{ base: P(0, 0), period: P(10, 0), offset: P(0, 4), dash: 1, color: 257, weight: 4 }], page: true, background: 256 }, previews());
    s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 }, undefined, { fillPattern: -h });
  }],
  ["a line type in use", (s, l) => {
    const t = s.createLineType("Dash A", [0.25, 0.1], new Map());
    s.addObject(l, { kind: "line", a: P(0, 0), b: P(1000, 500) }, undefined, { lineStyle: -t });
  }],
  ["a gradient", (s) => void s.createGradient("Gradient A", [{ at: 0, color: "#ff0000", opacity: 1, midpoint: 0.5 }, { at: 1, color: "#0000ff", opacity: 1, midpoint: 0.5 }], previews())],
  ["classes and layers", (s) => {
    s.createClass("Walls-Outside");
    s.createLayer("Upper", "design", 100);
    s.createLayer("S-1", "sheet");
  }],
  ["a viewport on a sheet", (s, l) => {
    s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 });
    const sheet = s.createLayer("S-1", "sheet");
    s.createViewport(sheet, { scale: 50, box: { x0: -50, y0: -50, x1: 50, y1: 50 }, at: P(500, 250), layers: [{ id: l, visibility: "visible" }], classes: [] });
  }],
  ["a record format on an object", (s, l) => {
    const f = s.createRecordFormat("Asset", [{ name: "Note", kind: "text", value: "a" }]);
    s.attachRecord([s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 })], f);
  }],
  ["shapes", (s, l) => {
    s.addObject(l, { kind: "polygon", points: [P(0, 0), P(1000, 0), P(500, 800)], closed: true });
    s.addObject(l, { kind: "polyline", points: [P(0, 0), P(1000, 0), P(500, 800), P(0, 900)], closed: false, smooth: true });
    s.addObject(l, { kind: "roundrect", x0: 0, y0: 0, x1: 1000, y1: 500, rx: 100, ry: 100 });
    s.addObject(l, { kind: "arc", center: P(0, 0), radius: 500, startAngle: 30, sweepAngle: 120 });
    s.addObject(l, { kind: "text", at: P(0, 0), text: "Two\nlines", height: 200 });
    s.addObject(l, { kind: "locus", at: P(100, 100) });
  }],
  ["a group", (s, l) => void s.groupObjects([rect(s, l), s.addObject(l, { kind: "line", a: P(0, 0), b: P(1000, 500) })])],
  ["a symbol", (s, l) => {
    s.createSymbol([rect(s, l)], "Table");
    s.insertSymbol(l, s.doc.resources().find((r) => r.kind === "symbol")!.index, P(3000, 0));
  }],
  ["extrudes and a sweep", (s, l) => {
    s.extrudeObjects([rect(s, l)], 300);
    s.multiExtrudeObjects([rect(s, l), s.addObject(l, { kind: "rect", x0: 200, y0: 100, x1: 800, y1: 400 })], 300);
    s.sweepObjects([s.addObject(l, { kind: "rect", x0: 500, y0: 0, x1: 1000, y1: 500 })], 360, 10);
  }],
  ["a mesh and 3D polygons", (s, l) => {
    s.addMeshes(l, [[[0, 0, 0, 1000, 0, 0, 0, 1000, 0], [0, 0, 0, 0, 1000, 0, 0, 0, 1000], [0, 0, 0, 0, 0, 1000, 1000, 0, 0], [1000, 0, 0, 0, 0, 1000, 0, 1000, 0]]]);
    s.add3DPolygons(l, [{ points: [0, 0, 0, 1000, 0, 0, 1000, 500, 300], closed: true }]);
    s.add3DLoci(l, [[0, 0, 0]]);
  }],
  ["lights", (s, l) => {
    s.addObject(l, { kind: "light", at: P(0, 0), z: 2500, light: "point" });
    s.addObject(l, { kind: "light", at: P(1000, 0), z: 2500, light: "spot" });
  }],
  ["a plug-in object", (s, l) => void s.addCamera(l, [0, 0, 1600], [5000, 5000, 1600])],
];

for (const [name, draw] of KINDS) {
  const s = newDrawing();
  draw(s, designLayer(s));
  const out = s.doc.toVectorworksBytes();
  const wrong = lintVectorworks(readContainer(out).header, recordsOf(out));
  check(wrong.length === 0, `${name}: nothing no genuine file holds${wrong.length ? ` (${wrong.slice(0, 4).join("; ")})` : ""}`);
  const kept = recordsOf(s.doc.toBytes());
  const before = lintVectorworks(readContainer(out).header, kept);
  if (kept.length !== recordsOf(out).length) check(before.length > 0, "  the rules find what Rodeo's own records lack");
  const again = openVwx(out, "check.vwx").doc;
  check(same(again.toVectorworksBytes(), out), `${name}: opened again and saved, the same file`);
}

// ---- a drawing started from Rodeo's old blank ------------------------------------------------------------------

{
  const blank = Uint8Array.from(atob(OLD_BLANK_BASE64), (c) => c.charCodeAt(0));
  const s = openVwx(blank, "old.vwx");
  const layer = designLayer(s);
  s.createClass("Old Class");
  const [orange] = s.addColors(["#c86432"]);
  const rect = s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 }, undefined, { fillPattern: 1, fillFore: orange, fillBack: orange });
  const before = recordsOf(s.doc.toBytes());
  check(madeHeader(readContainer(blank).header) !== null, "the old blank's header is made a Vectorworks 2026 one");
  check(formFaults(before).length > 0 && lintVectorworks(readContainer(s.doc.toBytes()).header, before).length > 5, "as Rodeo keeps it, the drawing lacks what every genuine file has");
  const out = s.doc.toVectorworksBytes();
  const wrong = lintVectorworks(readContainer(out).header, recordsOf(out));
  check(wrong.length === 0, `saved, it has it all${wrong.length ? ` (${wrong.slice(0, 4).join("; ")})` : ""}`);
  const doc = openVwx(out, "old.vwx").doc;
  const l = doc.layers().find((x) => x.kind === "design")!;
  const drawn = doc.objects(l.id).find((o) => o.id === rect);
  check(doc.layers().length === 1 && l.name === s.doc.layers()[0].name && drawn !== undefined, "its layer and rectangle are still there");
  check(drawn?.attrs?.fillPattern === 1 && doc.color(drawn.attrs.fillBack).toLowerCase() === "#c86432", "the rectangle keeps the colour the person picked");
  check(doc.classes().some((c) => c.name === "Old Class"), "and the class they made");
}

// ---- the active layer ------------------------------------------------------------------------------------------

{
  const FLAGS = 0x1f;
  const layersOf = (bytes: Uint8Array): Uint8Array[] => recordsOf(bytes).filter((d) => d[0x19] === 31);
  const flagged = (bytes: Uint8Array): number[] => layersOf(bytes).flatMap((d, i) => (d[FLAGS] & 1 ? [i] : []));
  const s = newDrawing();
  const first = designLayer(s);
  const second = s.createLayer("Upper");
  const sheet = s.createLayer("S-1", "sheet");
  const copy = s.duplicateLayer(first, "Copy");
  check(flagged(s.doc.toBytes()).length === 1, "new layers and a copied one leave the drawing with one active layer");
  const ids = s.doc.layers().map((l) => l.id);
  const inFile = (bytes: Uint8Array): string => openVwx(bytes, "a.vwx").doc.layers()[flagged(bytes)[0]].id;
  check(flagged(s.doc.toVectorworksBytes(second)).length === 1 && inFile(s.doc.toVectorworksBytes(second)) === second, "a file opens on the layer the writer is told");
  check(inFile(s.doc.toVectorworksBytes(sheet)) === sheet, "on a sheet too");
  check(inFile(s.doc.toVectorworksBytes("nowhere")) === first && inFile(s.doc.toVectorworksBytes()) === first, "and on the drawing's own when told none it has");
  s.deleteLayer(first);
  check(flagged(s.doc.toBytes()).length === 1 && ids.length === 4 && copy !== first, "deleting the active layer makes another the active one");
  s.undo();
  check(flagged(s.doc.toBytes()).length === 1 && inFile(s.doc.toBytes()) === first, "and undoing that gives it back");

  // as Rodeo saved them before: no layer flagged, or every one
  for (const [name, bit] of [["none", 0], ["every layer", 1]] as const) {
    const t = newDrawing();
    const upper = t.createLayer("Upper");
    t.addObject(upper, { kind: "line", a: P(0, 0), b: P(1000, 500) });
    const c = readContainer(t.doc.toBytes());
    const records = splitRecords(c.raw).map((r) => r.data);
    for (const d of records) if (d[0x19] === 31) d[FLAGS] = 0x40 | bit;
    const before = writeContainer(c.header, joinRecordBytes(records));
    check(flagged(before).length === (bit ? 2 : 0), `a drawing with ${name} flagged, as saved before`);
    check(lintVectorworks(c.header, records).some((w) => w.includes("active one")), "  is found wrong");
    const doc = openVwx(before, "b.vwx").doc;
    check(flagged(doc.toBytes()).length === 1 && inFile(doc.toBytes()) === upper, "  opens with one: the visible design layer with something on it");
    check(flagged(doc.toVectorworksBytes()).length === 1, "  and is saved with one");
  }

  // the older years too
  for (const year of VWX_EXPORT_YEARS) {
    const out = exportForAnyYear(s.doc.toVectorworksBytes(second), year);
    // read as the file has it: opening it would settle the layer
    check(flagged(out.bytes).length === 1, `saved for ${year}, one layer is the active one`);
  }
}

// ---- the lists themselves --------------------------------------------------------------------------------------

{
  // the directory of names (record 33): an address for each class, format and layer, wherever a class number leads
  const s = newDrawing();
  for (let i = 0; i < 12; i++) s.createClass(`Class ${i}`);
  const directory = (bytes: Uint8Array): Uint8Array => recordsOf(bytes).find((d) => d[0x19] === 33)!;
  const highest = (bytes: Uint8Array): number => Math.max(...recordsOf(bytes).map((d) => u16(d, 0x1a)));
  const kept = s.doc.toBytes();
  const out = s.doc.toVectorworksBytes();
  check(u32(directory(kept), 0x50) <= highest(kept), "as Rodeo keeps a drawing, new classes are past the end of its directory of names");
  const d = directory(out);
  check(u32(d, 0x50) > highest(out) && d.length === 0x54 + 12 * u32(d, 0x50), "saved, the directory has an entry for every name");
  check(recordsOf(out).every((r) => u16(r, 0x1a) === 0 || u64(d, 0x54 + 12 * u16(r, 0x1a)) !== 0n), "and an address in it for each in use");
  const cut = recordsOf(out).map((r) => (r === undefined || r[0x19] !== 33 ? r : r.slice(0, 0x54 + 12 * 5)));
  check(lintVectorworks(readContainer(out).header, cut).some((w) => w.includes("directory")), "one cut short is found");
  const form = readForm(recordsOf(out))!;
  check(form.document.some((n) => kindOf(n.data) === "76:NDCD"), "the colour table is there");
  check(form.layers.every((n) => typeOf(n.data) !== 31 || n.end?.length === 0x58), "each list ends in a terminator as long as Vectorworks'");
}

// ---- Vectorworks' own files ------------------------------------------------------------------------------------

const rosetta = process.env.ROSETTA_DIR;
if (!rosetta || !existsSync(rosetta)) console.log("skip Rosetta's files: set ROSETTA_DIR to a checkout of github.com/lkraider/vwx-rosetta");
else {
  const files = (readdirSync(rosetta, { recursive: true }) as string[]).filter((f) => f.endsWith(".vwx")).sort();
  let clean = 0;
  let kept = 0;
  const said: string[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(readFileSync(join(rosetta, f)));
    const c = readContainer(bytes);
    const records = splitRecords(c.raw).map((r) => r.data);
    const wrong = lintVectorworks(c.header, records);
    if (wrong.length === 0) clean++;
    else if (said.length < 6) said.push(`${f}: ${wrong.slice(0, 2).join("; ")}`);
    const doc = openVwx(bytes, "x.vwx").doc;
    if (same(doc.toVectorworksBytes(), doc.toBytes())) kept++;
  }
  check(files.length > 0 && clean === files.length, `the rules find nothing wrong in ${clean} of ${files.length} files Vectorworks saved ${said.join(" | ")}`);
  check(kept === files.length, `${kept} of ${files.length} are saved as they were`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
