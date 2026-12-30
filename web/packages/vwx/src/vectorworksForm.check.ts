// Checks that a .vwx Rodeo writes keeps to what Vectorworks' own files hold (vectorworksForm.ts). Run from web/:
//   npx tsx packages/vwx/src/vectorworksForm.check.ts
//   ROSETTA_DIR=<vwx-rosetta folder> npx tsx packages/vwx/src/vectorworksForm.check.ts   also every public Rosetta file,
//   which Vectorworks saved: the rules must find nothing wrong in one, and saving it must leave it byte for byte as it was.
// Every drawing here is made by the check itself. That Vectorworks opens one isn't proven by it: only that they hold to
// what its files hold.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { whitePng } from "./builtins.ts";
import { f64, i32, setF64, setI32, setU16, setU64, u16, u32, u64 } from "./bytes.ts";
import { readContainer, writeContainer } from "./container.ts";
import { type Form, formFaults, type FormNode, readForm, tagOf, typeOf, writeForm } from "./formTree.ts";
import { toYear } from "./formLayouts.ts";
import { blankStyle, kindOf } from "./formSkeleton.ts";
import { completeJoins } from "./formJoins.ts";
import { completeWall } from "./formWalls.ts";
import { DOOR_2026, WINDOW_2026 } from "./openingFields.ts";
import { type FieldDefault, openingChanges, type OpeningKind } from "./openings.ts";
import { readText } from "./encode.ts";
import { readTextFrame } from "./geometry.ts";
import { readFormat } from "./params.ts";
import { openVwx } from "./index.ts";
import { OLD_BLANK_BASE64 } from "./oldBlankTemplate.ts";
import { buildModel3d, objectTriangles } from "./model3d.ts";
import { joinRecordBytes, Rec, setNewGuidBytes, splitRecords } from "./records.ts";
import type { EditSession, NewViewport, Pt, RecordValue } from "./types.ts";
import { plainWallTemplate } from "./wallLayers.ts";
import { readTextureParts } from "./texmap.ts";
import { vectorworksForm } from "./vectorworksForm.ts";
import { lintVectorworks } from "./vectorworksLint.ts";
import { partFits } from "./xtBody.ts";
import { fileYear, madeHeader, recordsForYear } from "./yearExport.ts";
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
/** a viewport at 1:50 that shows `layers` */
const viewOf = (...layers: string[]): NewViewport => ({ scale: 50, box: { x0: -50, y0: -50, x1: 50, y1: 50 }, at: P(500, 250), layers: layers.map((id) => ({ id, visibility: "visible" as const })), classes: [] });
const newDrawing = (): EditSession => openVwx(blankDrawing("mm"), "check.vwx");

// ---- a drawing of each kind of resource and object ------------------------------------------------------------

/** walls 2.7 m high: of one 200 mm layer, and of three whose tops and bottoms differ */
const PLAIN = "plain-wall:200:2700";
const LAYERED = plainWallTemplate(2700, [
  { color: "#b06040", thickness: 100 },
  { color: "#e0d080", thickness: 50, topOffset: 40 },
  { color: "#d0d0d0", thickness: 150, bottomOffset: -150 },
]);
/** An opening 900 wide and 2100 high in wall `w`, with a plug-in object of its own set in it. */
const door = (s: EditSession, w: string, at: Pt): string => s.addWallInsert(w, "Check Door", [{ name: "Width", type: 7, value: 900 }], {}, at, { x0: -450, x1: 450, z0: 0, z1: 2100 });

/** the plug-in objects of a drawing, those in its walls among them */
const allPlugins = (s: EditSession): string[] => recordsOf(s.doc.toBytes()).filter((d) => d[0x19] === 86).map((d) => new Rec(d).guid);
/** what a door or window holds, by name (the first of a name) */
const paramsOf = (s: EditSession, id: string): { kind: string; values: Map<string, RecordValue> } | null => {
  const r = s.doc.records(id).find((q) => q.parametric);
  return r ? { kind: r.name, values: new Map([...r.fields].reverse().map((f) => [f.name, f.value])) } : null;
};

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
  ["solids added and subtracted", (s, l) => {
    const box = (x0: number, y0: number, x1: number, y1: number, height: number): string => s.extrudeObjects([s.addObject(l, { kind: "rect", x0, y0, x1, y1 })], height)[0];
    s.combineSolids([box(0, 0, 1000, 500, 300), box(500, 250, 1500, 900, 500)], false);
    s.combineSolids([box(3000, 0, 4000, 500, 300), box(3500, 250, 4500, 900, 500)], true);
  }],
  ["a wall", (s, l) => void s.addWall(l, P(0, 0), P(4000, 0), PLAIN)],
  ["a wall askew", (s, l) => void s.addWall(l, P(100, 200), P(-2900, 4200), PLAIN)],
  ["walls that meet", (s, l) => {
    const a = s.addWall(l, P(0, 0), P(4000, 0), PLAIN);
    const b = s.addWall(l, P(4000, 0), P(4000, 3000), PLAIN, undefined, { before: a });
    const c = s.addWall(l, P(4000, 3000), P(0, 3000), PLAIN, undefined, { before: b });
    s.addWall(l, P(0, 3000), P(0, 0), PLAIN, undefined, { before: c, after: a });
    const at = s.wallJoinAt(l, P(2000, 100), 200)!;
    s.addWall(l, at.at, P(2000, 2900), PLAIN, undefined, { before: at.id });
  }],
  ["a wall of layers", (s, l) => void s.addWall(l, P(0, 0), P(4000, 0), LAYERED)],
  ["a door in a wall", (s, l) => void door(s, s.addWall(l, P(0, 0), P(4000, 0), PLAIN), P(2000, 0))],
  ["two doors in a wall of layers", (s, l) => {
    const w = s.addWall(l, P(0, 0), P(6000, 0), LAYERED);
    door(s, w, P(1500, 0));
    door(s, w, P(4500, 0));
  }],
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

// ---- walls and solids keep their shape, and what an edit does to a saved one ----------------------------------

/** The volume of object `r`'s own triangles, mm³ × 10⁶, without the doors set in it, and the box round them. */
function shapeOf(s: EditSession, r: Rec): string {
  let six = 0;
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const { owner, triangles: t } of objectTriangles(s.doc as unknown as Parameters<typeof objectTriangles>[0], r)) {
    if (owner.type === 86 || owner.type === 41) continue;
    for (let i = 0; i < t.length; i += 9) {
      const [a, b, c, d, e, f, g, h, k] = t.slice(i, i + 9);
      six += a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
    }
    for (let i = 0; i < t.length; i++) {
      box[i % 3] = Math.min(box[i % 3], t[i]);
      box[3 + (i % 3)] = Math.max(box[3 + (i % 3)], t[i]);
    }
  }
  return `${Math.round(six / 6e6)} ${box.map(Math.round).join(",")}`;
}
const recsOf = (s: EditSession, type: number): Rec[] => (s.doc as unknown as { recs: Rec[] }).recs.filter((r) => r.type === type);
const shapesOf = (s: EditSession): string => recsOf(s, 68).map((r) => shapeOf(s, r)).join(" | ");
const linted = (bytes: Uint8Array): string[] => lintVectorworks(readContainer(bytes).header, recordsOf(bytes));

{
  const wall = (s: EditSession): string => recsOf(s, 68)[0].guid;
  const doorOf = (s: EditSession): string => recsOf(s, 86)[0].guid;
  const EDITS: readonly (readonly [string, readonly string[], (s: EditSession) => void])[] = [
    ["left alone", ["a wall", "a wall askew", "walls that meet", "a wall of layers", "a door in a wall", "two doors in a wall of layers"], () => undefined],
    ["stretched", ["a wall", "walls that meet", "a wall of layers", "a door in a wall"], (s) => s.setWallLine(wall(s), P(-1000, 0), P(4000, 0))],
    ["made higher", ["a wall", "a wall of layers", "a door in a wall"], (s) => s.setWallHeights(wall(s), 0, 3000)],
    ["moved", ["a wall", "a door in a wall"], (s) => s.moveObjects([wall(s)], 500, 500)],
    ["split", ["a wall", "a wall of layers"], (s) => void s.splitWall(wall(s), P(1500, 0))],
    ["its door moved", ["a door in a wall", "two doors in a wall of layers"], (s) => s.moveWallInsertTo(doorOf(s), wall(s), P(3000, 0))],
    ["its door deleted", ["a door in a wall", "two doors in a wall of layers"], (s) => s.deleteObjects([doorOf(s)])],
    ["another wall joined to it", ["a wall", "a wall of layers"], (s) => {
      const at = s.wallJoinAt(designLayer(s), P(4000, 0), 200)!;
      s.addWall(designLayer(s), at.at, P(4000, 3000), PLAIN, undefined, { before: at.id });
    }],
  ];
  for (const [what, names, edit] of EDITS) {
    for (const name of names) {
      const draw = KINDS.find(([k]) => k === name)![1];
      const kept = newDrawing();
      draw(kept, designLayer(kept));
      const saved = openVwx(kept.doc.toVectorworksBytes(), "check.vwx");
      edit(kept);
      edit(saved);
      check(shapesOf(saved) === shapesOf(kept), `${name}, saved, opened and ${what}: the same shape as one never saved`);
      const out = saved.doc.toVectorworksBytes();
      const wrong = linted(out);
      const stale = recordsOf(out).filter((d) => d[0x19] === 114 && !partFits(d)).length;
      check(wrong.length === 0 && stale === 0, `  saved again, it keeps to the rules and its bodies are where they are drawn${wrong.length || stale ? ` (${stale} aren't; ${wrong.slice(0, 3).join("; ")})` : ""}`);
      check(shapesOf(openVwx(out, "check.vwx")) === shapesOf(kept), "  and is still that shape");
    }
  }
}

{
  // boxes 1000 × 500 × 300 and 1000 × 650 × 500 that share 500 × 250 × 300
  const s = newDrawing();
  KINDS.find(([k]) => k === "solids added and subtracted")![1](s, designLayer(s));
  const saved = openVwx(s.doc.toVectorworksBytes(), "check.vwx");
  const solids = recsOf(saved, 84).filter((r) => r.parent?.type === 31);
  check(solids.map((r) => shapeOf(saved, r)).join(" | ") === "438 0,0,0,1500,900,500 | 113 3000,0,0,4000,500,300", "solids added and subtracted are saved with the body the two make");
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
  check(l.scale === s.doc.layers()[0].scale, "its layer is at the scale it was");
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

// ---- what a drawing says of its layers and classes ---------------------------------------------------------------

{
  const LAYER_AT = 0x142;
  const nameOf = (d: Uint8Array): number => u16(d, 0x1a);
  const view = (bytes: Uint8Array): Uint8Array => recordsOf(bytes).find((d) => d[0x19] === 43)!;
  /** the indices a view lists after its own fields: its layers, then its classes */
  const listed = (d: Uint8Array): number[][] => {
    const layers = u16(d, 0x150);
    const at = 0x152 + 5 * layers;
    return [Array.from({ length: layers }, (_, i) => u32(d, 0x152 + 5 * i)), Array.from({ length: u16(d, at) }, (_, i) => u32(d, at + 2 + 5 * i))];
  };
  const named = (bytes: Uint8Array, type: number): number[] => recordsOf(bytes).filter((d) => d[0x19] === type).map(nameOf);
  const agrees = (bytes: Uint8Array): boolean => listed(view(bytes)).map(String).join("|") === [named(bytes, 31), named(bytes, 94)].map(String).join("|");

  const s = newDrawing();
  const first = designLayer(s);
  const upper = s.createLayer("Upper", "design", 100);
  s.createClass("Walls-Outside");
  rect(s, first);
  const sheet = s.createLayer("S-1", "sheet");
  s.createViewport(sheet, viewOf(first, upper));
  const kept = s.doc.toBytes();
  check(!agrees(kept) && lintVectorworks(readContainer(kept).header, recordsOf(kept)).some((w) => w.includes("list its layers")), "as Rodeo keeps a drawing, its view lacks the layers and classes made here, and that is found");
  const out = s.doc.toVectorworksBytes(upper);
  check(agrees(out), "saved, its view lists every layer and class in their order");
  check(u32(view(out), LAYER_AT) === named(out, 31)[recordsOf(out).filter((d) => d[0x19] === 31).findIndex((d) => (d[0x1f] & 1) !== 0)], "and names the layer that is active");
  const saved = openVwx(out, "check.vwx");
  saved.deleteClass(saved.doc.classes().find((c) => c.name === "Walls-Outside")!.index);
  saved.deleteLayer(upper);
  const less = saved.doc.toVectorworksBytes();
  const wrong = linted(less);
  check(agrees(less) && wrong.length === 0, `with a layer and a class deleted, neither it nor the viewport lists them${wrong.length ? ` (${wrong.slice(0, 3).join("; ")})` : ""}`);
}

// ---- records in an older year's layout ---------------------------------------------------------------------------

{
  // a drawing as one read from an old file is kept: stamped 2026, its records as an earlier year lays them out
  const s = newDrawing();
  const first = designLayer(s);
  s.createLayer("Upper", "design", 100);
  rect(s, first);
  s.createViewport(s.createLayer("S-1", "sheet"), viewOf(first));
  const now = s.doc.toVectorworksBytes();
  const header = readContainer(now).header;
  const OLDER = new Set([31, 43, 69, 122]);
  const older = recordsOf(now).map((d) => (OLDER.has(d[0x19]) ? recordsForYear([d], 2026, 2022)[0] : d));
  const file = (records: readonly Uint8Array[]): Uint8Array => writeContainer(header, joinRecordBytes(records as Uint8Array[]));
  check(older.filter((d, i) => d.length !== recordsOf(now)[i].length).length === 8, "layers, views, components and viewports as 2022 lays them out");
  const found = lintVectorworks(header, older).filter((w) => w.includes("isn't laid out as 2026"));
  check([...OLDER].every((t) => found.some((w) => w.includes(`type ${t} `))), "  are found wrong in a 2026 drawing");
  check(same(openVwx(file(older), "old.vwx").doc.toVectorworksBytes(), now), "  and are saved as the 2026 records they were");

  // styles as 2017 and before (72 bytes) and 2018 to 2021 (74) have them, the thickness at +0x0c
  const STYLES = [102, 107, 127];
  const oldStyle = (d: Uint8Array, length: number, thickness: number): Uint8Array => {
    const out = new Uint8Array(0x50 + length);
    out.set(d.subarray(0, 0x50));
    setU64(out, 0, BigInt(out.length));
    setF64(out, 0x5c, thickness);
    return out;
  };
  const components = (d: Uint8Array, count: number): Uint8Array => {
    // `count` layers as 2021 has them
    const one = recordsForYear([d], 2026, 2022)[0];
    const out = new Uint8Array(0x52 + 284 * count);
    out.set(one.subarray(0, 0x52));
    setU64(out, 0, BigInt(out.length));
    setU16(out, 0x50, count);
    for (let i = 0; i < count; i++) out.set(one.subarray(0x52), 0x52 + 284 * i);
    return out;
  };
  for (const length of [72, 74]) {
    const form = readForm(older)!;
    const list = form.document.find((n) => typeOf(n.data) === 57)!;
    const styles = form.document.filter((n) => STYLES.includes(typeOf(n.data)));
    const wall = styles.find((n) => typeOf(n.data) === 127)!;
    // a named wall style of three layers beside the defaults, and roof and slab styles with no layers
    const index = Math.max(...older.map((d) => u16(d, 0x1a))) + 1;
    const three = oldStyle(wall.data, length, 300);
    setU16(three, 0x1a, index);
    list.members.push({ data: three, aux: wall.aux.map((a) => ({ ...a, data: typeOf(a.data) === 69 ? components(recordsOf(now).find((d) => d[0x19] === 69)!, 3) : a.data.slice() })), members: [], end: null });
    for (const n of styles) {
      n.data = oldStyle(n.data, length, 139.7);
      if (n !== wall) n.aux = n.aux.filter((a) => typeOf(a.data) !== 69);
    }
    const was = writeForm(form, () => undefined);
    check(lintVectorworks(header, was).some((w) => /type 127 \(\d+ bytes\) isn't laid out/.test(w)), `styles of ${length} bytes are found wrong in a 2026 drawing`);
    const out = openVwx(file(was), "old.vwx").doc.toVectorworksBytes();
    const wrong = linted(out);
    const made = recordsOf(out).filter((d) => STYLES.includes(d[0x19]));
    const bodies = made.map((d) => `${d[0x19]}:${d.length - 0x50}${u16(d, 0x1a) ? " named" : ""}`).sort().join(", ");
    check(wrong.length === 0, `  saved, they keep to the rules${wrong.length ? ` (${wrong.slice(0, 3).join("; ")})` : ""}`);
    check(bodies === "102:749, 107:749, 127:1013 named, 127:837", `  at 2026's length, the named one with its three layers (${bodies})`);
    check(made.every((d) => f64(d, 0x5b) === (u16(d, 0x1a) ? 300 : 139.7)), "  and as thick as they were");
    const layers = readForm(recordsOf(out))!.document.filter((n) => typeOf(n.data) === 102).map((n) => n.aux.find((a) => typeOf(a.data) === 69)!.data);
    const kinds = readForm(recordsOf(out))!.document.filter((n) => STYLES.includes(typeOf(n.data))).map((n) => `${typeOf(n.data)}:${["frew", "lsew", "lwew"].filter((t) => n.aux.some((a) => tagOf(a.data) === t)).join()}`).sort().join(" ");
    check(kinds === "102:frew 107:lsew 127:lwew", `  each default of its own kind: a roof's, a slab's, a wall's (${kinds})`);
    check(layers.length === 1 && f64(layers[0], 0xec) - f64(layers[0], 0xf4) === 139.7, "  the layer given to one that had none as thick as it is");
  }
}

{
  // old files themselves, where they are: one of 2018, one of 2017
  const public_ = join(homedir(), "Desktop/openvwx-scratch");
  // and a drawing Vectorworks saved for 2018 and for 2022: its view, the older laid out as the newer
  const [early, late] = ["vw-2018/ladybug_install_mac_2018.vwx", "vw-2022/ladybug_install_mac_2022.vwx"].map((f) => join(public_, "version-samples/vwx", f));
  if (!existsSync(early) || !existsSync(late)) console.log("skip the drawing saved for 2018 and 2022: it isn't here");
  else {
    const [a, b] = [early, late].map((at) => recordsOf(openVwx(new Uint8Array(readFileSync(at)), "x.vwx").doc.toBytes()).filter((d) => d[0x19] === 43));
    const nodes = a.map((data): FormNode => ({ data, aux: [], members: [], end: null }));
    toYear(nodes, 2023, blankStyle);
    check(a.length > 0 && a.length === b.length && nodes.every((n, i) => same(n.data.subarray(0x130), b[i].subarray(0x130))), `${a.length} view of 2018 is laid out as Vectorworks has it in 2022`);
  }
  const OLD: readonly (readonly [string, string, readonly string[]])[] = [
    ["a 2018 file", "version-samples/vwx/2018/Entertainment_Modeling.vwx", []],
    ["another, with an odd number of classes", "version-samples/vwx/2018/Entertainment_BeamAngles.vwx", []],
    // the values of its plug-ins' records aren't read from a file so old (legacyLate.ts)
    ["a 2017 file", "public-vwx/old/scenedock-2017/base-sheet-2017.vwx", ["a record of type 86 has no 48 attached"]],
  ];
  for (const [what, path, left] of OLD) {
    const at = join(public_, path);
    if (!existsSync(at)) {
      console.log(`skip ${what}: ${path} isn't here`);
      continue;
    }
    const doc = openVwx(new Uint8Array(readFileSync(at)), "old.vwx").doc;
    const out = doc.toVectorworksBytes();
    const wrong = linted(out).filter((w) => !left.includes(w));
    const styles = recordsOf(out).filter((d) => [102, 107, 127].includes(d[0x19])).map((d) => `${d[0x19]}:${d.length - 0x50}`).sort().join(", ");
    check(linted(doc.toBytes()).length > 5 && wrong.length === 0, `${what}, opened and saved, keeps to the rules${wrong.length ? ` (${wrong.slice(0, 3).join("; ")})` : ""}`);
    check(styles === "102:749, 107:749, 127:837", `  its styles at 2026's length (${styles})`);
  }
}

// ---- planes, texts and extrudes ----------------------------------------------------------------------------------

{
  const PLANE = 0x32;
  const SCREEN = 0;
  const own = (layer: FormNode): number => u16(layer.data, 0x1a);
  /** every object on the drawing's layers, with the layer it is on and what holds it */
  const objectsOf = (bytes: Uint8Array): { n: FormNode; layer: FormNode; under: number }[] => {
    const out: { n: FormNode; layer: FormNode; under: number }[] = [];
    const look = (nodes: readonly FormNode[], layer: FormNode, under: number): void => {
      for (const n of nodes) {
        out.push({ n, layer, under });
        look(n.members, layer, typeOf(n.data));
      }
    };
    for (const l of readForm(recordsOf(bytes))!.layers) look(l.members, l, 31);
    return out;
  };
  const planeOf = (n: FormNode): number => i32(n.data, PLANE);

  const s = newDrawing();
  const first = designLayer(s);
  const upper = s.createLayer("Upper", "design", 100);
  const sheet = s.createLayer("S-1", "sheet");
  KINDS.find(([k]) => k === "shapes")![1](s, first);
  s.addObject(upper, { kind: "line", a: P(0, 0), b: P(1000, 500) });
  s.addObject(sheet, { kind: "line", a: P(0, 0), b: P(1000, 500) });
  s.groupObjects([rect(s, upper), s.addObject(upper, { kind: "line", a: P(0, 0), b: P(1000, 500) })]);
  s.extrudeObjects([rect(s, upper)], 300);
  const bare = lintVectorworks(readContainer(s.doc.toVectorworksBytes()).header, recordsOf(s.doc.toBytes()));
  check(bare.some((w) => w.includes("Screen Plane")), "as Rodeo keeps them, 2D objects lie on the Screen Plane, and that is found");
  const out = s.doc.toVectorworksBytes();
  const flat = objectsOf(out).filter(({ n, under }) => [2, 3, 5, 6, 10, 13, 17, 21].includes(typeOf(n.data)) && (under === 31 || under === 11));
  const design = flat.filter(({ layer }) => own(layer) !== own(readForm(recordsOf(out))!.layers[2]));
  check(design.length === 9 && design.every(({ n, layer }) => planeOf(n) === own(layer)), `saved, each of the ${design.length} on a design layer lies in its own layer's plane`);
  check(flat.length === 10 && flat.filter((f) => !design.includes(f)).every(({ n }) => planeOf(n) === SCREEN), "and the one on a sheet on the screen's");
  check(objectsOf(out).filter(({ under }) => under === 24).every(({ n }) => planeOf(n) === -1), "an extrude's profile lies on the extrude's ground");

  // an object moved to another layer, and one Vectorworks left on the Screen Plane
  const saved = openVwx(out, "check.vwx");
  saved.setObjectLayer(saved.doc.objects(first).map((o) => o.id), upper);
  const moved = objectsOf(saved.doc.toVectorworksBytes()).filter(({ n, under }) => under === 31 && [2, 3, 5, 6, 10, 13, 17, 21].includes(typeOf(n.data)) && own(readForm(recordsOf(out))!.layers[1]) === planeOf(n));
  check(moved.length === 7, `moved to another layer, they lie in that one's (${moved.length})`);
  const theirs = recordsOf(out).map((d) => d.slice());
  const line = theirs.find((d) => d[0x19] === 2)!;
  setI32(line, PLANE, SCREEN);
  line[0x3e] = 0x4a;
  line[0x3f] = 0x1b;
  const c = readContainer(out);
  const again = recordsOf(openVwx(writeContainer(c.header, joinRecordBytes(theirs)), "theirs.vwx").doc.toVectorworksBytes());
  check(i32(again.find((d) => d[0x19] === 2)!, PLANE) === SCREEN, "one Vectorworks put on the Screen Plane stays there");

  // what a plug-in object says it holds
  const t = newDrawing();
  const holder = t.addPluginObject(designLayer(t), "Check Box", [{ name: "Width", type: 7, value: 900 }], {}, P(0, 0), 0);
  t.setPluginDrawing(holder, [rect(t, designLayer(t)), t.extrudeObjects([rect(t, designLayer(t))], 300)[0]]);
  const boxed = objectsOf(t.doc.toVectorworksBytes()).find(({ n }) => typeOf(n.data) === 86);
  check(boxed !== undefined && boxed.n.data[0x155] === 2 && planeOf(boxed.n) === SCREEN, "a plug-in object of 2D and 3D objects says it holds both");
  check(boxed !== undefined && [0, 1, 2, 3, 4, 5].map((i) => f64(boxed.n.data, 0x9c + 8 * i)).join() === "1000,500,300,0,0,0", "  and where in 3D they are");
}

{
  // each text as Vectorworks lays it out, and as Rodeo drew it
  const s = newDrawing();
  const l = designLayer(s);
  const scale = s.doc.layers()[0].scale;
  const TEXTS: readonly (readonly [string, Parameters<EditSession["setTextStyle"]>[1]])[] = [
    ["One line", {}],
    ["Two\nlines", { hAlign: 2, vAlign: 3 }],
    ["Bold and turned", { bold: true, angle: 30, hAlign: 3, vAlign: 5 }],
    ["A", { size: 80 }],
  ];
  TEXTS.forEach(([text, style], i) => {
    const id = s.addObject(l, { kind: "text", at: P(0, 1000 * i), text, height: 200 });
    if (Object.keys(style).length) s.setTextStyle([id], style);
  });
  // `lines` is as the file has them, where it has more than one: the ones typed
  const drawn = (doc: EditSession["doc"]): string =>
    JSON.stringify(doc.objects(doc.layers()[0].id).map((o) => ({ shape: { ...o.shape, lines: o.shape?.lines ?? (o.shape?.text?.includes("\r") ? o.shape.text.split("\r") : undefined) }, attrs: o.attrs })));
  const out = s.doc.toVectorworksBytes();
  check(linted(s.doc.toBytes()).some((w) => w.includes("tab stops")), "as Rodeo keeps a text, its counts don't add up to its length, and that is found");
  const texts = recordsOf(out).filter((d) => d[0x19] === 10);
  check(texts.length === TEXTS.length && texts.every((d) => u16(d, 0xa4) === 1 && u16(d, 0xa6) === u16(d, 0xf6) && u16(d, 0xea) === 1 && u16(d, 0x102) === 1 && u16(d, 0x104) === 1), "saved, each has one style, one run and one tab stop, and says how many characters it has");
  check(texts.map((d) => u16(d, 0x100)).join() === "1,2,1,1" && u16(texts[1], 0x108) === 4, "  and a line for each it was typed with");
  const size = (d: Uint8Array): number => 0x11e + 2 * (u16(d, 0x100) - 1);
  check(texts.every((d) => Math.abs(f64(d, size(d) - 22) * (25.4 / 72) * scale - f64(d, size(d))) < 1e-9), "  its size in points on paper as in the model");
  const box = (d: Uint8Array): number[] => [0, 1, 2, 3].map((i) => f64(d, 0xc8 + 8 * i));
  const [top, left, bottom, right] = box(texts[1]);
  check(top === -bottom && left === -right && top > 200 && right > 200, "  and its box about its origin as it is justified");
  check(drawn(openVwx(out, "t.vwx").doc) === drawn(s.doc), "  and is drawn here as it was");

  // changed after it was saved
  const saved = openVwx(out, "t.vwx");
  const ids = saved.doc.objects(saved.doc.layers()[0].id).map((o) => o.id);
  saved.setText(ids[0], "Other words\nand lines\nof them");
  saved.setTextStyle([ids[1]], { size: 400 });
  const after = saved.doc.toVectorworksBytes();
  const changed = recordsOf(after).filter((d) => d[0x19] === 10);
  check(linted(after).length === 0 && u16(changed[0], 0x100) === 3 && u16(changed[0], 0xa6) === u16(changed[0], 0xf6), "a saved one given other words is laid out anew");
  check(Math.abs((box(changed[1])[0] - box(changed[1])[2]) / (top - bottom) - 2) < 1e-9, "  and one made twice as large has a box twice as high");
}

{
  const s = newDrawing();
  s.extrudeObjects([rect(s, designLayer(s))], 3000);
  s.sweepObjects([s.addObject(designLayer(s), { kind: "rect", x0: 500, y0: 0, x1: 1000, y1: 500 })], 360, 10);
  check(linted(s.doc.toBytes()).some((w) => w.includes("an extrude's height")), "as Rodeo keeps an extrude, it says another height than its box, and that is found");
  const out = recordsOf(s.doc.toVectorworksBytes());
  const [e, w] = [24, 34].map((t) => out.find((d) => d[0x19] === t)!);
  check(f64(e, 0x130) === 0 && f64(e, 0x138) === 3000, "saved, an extrude goes as far as it is drawn");
  check(f64(w, 0x130) === 0 && f64(w, 0x138) === 0, "and a sweep says nothing there");
}

// ---- arcs ------------------------------------------------------------------------------------------------------------

{
  const s = newDrawing();
  const l = designLayer(s);
  // a door's swing, drawn against the clock; the same drawn with it; most of a circle; a circle; a wedge; an ellipse's part
  const ARCS: readonly (readonly [start: number, sweep: number, radiusY?: number])[] = [[0, 45], [45, -45], [30, 300], [0, 360], [100, 60], [10, 80, 300]];
  const ids = ARCS.map(([startAngle, sweepAngle, radiusY], i) => s.addObject(l, { kind: "arc", center: P(5000 * i, 0), radius: 900, ...(radiusY ? { radiusY } : {}), startAngle, sweepAngle }));
  s.setAttributes([ids[0], ids[1], ids[2], ids[3]], { fillPattern: 0 });
  s.setLineMarkers([ids[0]], { start: { style: "arrow", size: 0.125, angle: 15, width: 0 } });
  s.setAttributes([ids[4]], { fillPattern: 1 });
  const held = s.addPluginObject(l, "Check Swing", [{ name: "Width", type: 7, value: 900 }], {}, P(0, 5000), 90);
  s.setPluginDrawing(held, [s.addObject(l, { kind: "arc", center: P(0, 0), radius: 900, startAngle: 0, sweepAngle: 90 })]);
  check(linted(s.doc.toBytes()).some((w) => w.includes("an arc is not said")), "as Rodeo keeps an arc, it isn't said as Vectorworks says one, and that is found");

  const out = s.doc.toVectorworksBytes();
  const arcs = readForm(recordsOf(out))!.layers.flatMap((n) => n.members).filter((n) => typeOf(n.data) === 6);
  const said = (d: Uint8Array): string => [0x68, 0x70, 0x78, 0x80, 0x90, 0x98, 0xa0, 0xa8, 0xc0, 0xc8].map((p) => Math.round(f64(d, p))).join() + ` ${u16(d, 0xd0).toString(16)}`;
  const slope = Math.round(900 * Math.SQRT1_2);
  check(said(arcs[0].data) === `${slope},${slope},0,900,0,900,${slope},${slope},45,45 8003`, `a swing drawn against the clock is saved clockwise, with the box of what is drawn (${said(arcs[0].data)})`);
  check(said(arcs[1].data) === `${slope},${5000 + slope},0,5900,0,5900,${slope},${5000 + slope},45,45 8003`, "  and one drawn clockwise the same");
  check(u16(arcs[2].data, 0xd0) === 0x8002 && u16(arcs[3].data, 0xd0) === 0xc002, "one of more than half a turn says so, and a circle that it is whole");
  check(f64(arcs[4].data, 0x78) === 0 && f64(arcs[4].data, 0x80) === 20000, "a filled one's box takes in its centre");
  check(u16(arcs[5].data, 0xd0) === 0 && f64(arcs[5].data, 0x68) === 300, "part of an ellipse is left as it was");
  const mark = arcs[0].aux.find((a) => typeOf(a.data) === 125)!.data;
  check(mark[0x57] === 0 && mark[0x61] === 1, "an arrow stays at the end it was put on");
  const holder = readForm(recordsOf(out))!.layers.flatMap((n) => n.members).find((n) => typeOf(n.data) === 86)!;
  check([0x68, 0x70, 0x78, 0x80].map((p) => Math.round(f64(holder.data, p))).join() === "5900,-900,5000,0", "a plug-in object that holds one goes round what is drawn");
  check(linted(out).length === 0, "nothing is wrong with them");

  // what Rodeo draws of them, whichever way round
  const drawn = (doc: EditSession["doc"]): string =>
    doc
      .objects(doc.layers()[0].id)
      .filter((o) => o.shape?.kind === "arc")
      .map(({ shape: q }) => {
        const [from, to] = [q!.startAngle!, q!.startAngle! + q!.sweepAngle!].sort((x, y) => x - y);
        return [q!.center!.x, q!.center!.y, q!.rx, q!.ry, ((from % 360) + 360) % 360, to - from].map((v) => v!.toFixed(6)).join();
      })
      .join(" ");
  const back = openVwx(out, "t.vwx");
  check(drawn(back.doc) === drawn(s.doc), "and Rodeo draws them as it did");
  check(same(back.doc.toVectorworksBytes(), out), "  and saves them as they are");
}

// ---- open and closed polylines -----------------------------------------------------------------------------------------

{
  const s = newDrawing();
  const l = designLayer(s);
  const points = [P(0, 0), P(1000, 0), P(1000, 800), P(0, 800)];
  s.addObject(l, { kind: "polyline", points, closed: false });
  s.addObject(l, { kind: "polyline", points, closed: true });
  s.addObject(l, { kind: "polyline", points, closed: true, hidden: [3] });
  const sides = (bytes: Uint8Array): string => recordsOf(bytes).filter((d) => d[0x19] === 21).map((d) => [0, 1, 2, 3].map((i) => (d[0xa0 + 36 * i] & 0x80 ? "-" : "x")).join("")).join();
  const out = s.doc.toVectorworksBytes();
  check(sides(out) === "---x,----,---x", `an open polyline has no side back to its start, which Vectorworks would close it by (${sides(out)})`);
  const back = openVwx(out, "t.vwx");
  const drawn = back.doc.objects(back.doc.layers()[0].id).map(({ shape: q }) => `${q!.closed} ${q!.points.length}`).join();
  check(drawn === "false 4,true 4,true 4", `  and each is as open here as it was (${drawn})`);
  check(same(back.doc.toVectorworksBytes(), out), "  and saved as it is");
  // one of Vectorworks' own that is closed so stays so
  const theirs = recordsOf(out).map((d) => {
    if (d[0x19] !== 21) return d;
    const e = d.slice();
    e[0x8d] = 0;
    e[0xa0 + 36 * 3] |= 0x80;
    // and its GUID is one Vectorworks makes (maker)
    e[0x3e] = 0x41;
    e[0x3f] = 0x12;
    return e;
  });
  const c = readContainer(out);
  check(sides(openVwx(writeContainer(c.header, joinRecordBytes(theirs)), "t.vwx").doc.toVectorworksBytes()) === "----,----,----", "one in a file from Vectorworks that is closed by that side keeps it");
}

// ---- doors and windows -------------------------------------------------------------------------------------------

{
  /** a format as long as Rodeo's own of 2023, with the fields named here in it */
  const formatOf = (count: number, last: string, fields: readonly FieldDefault[]): FieldDefault[] => {
    const rest = Array.from({ length: count - fields.length - 2 }, (_, i): FieldDefault => ({ name: `Filler${i}`, type: i % 3 ? 7 : 4, value: i % 3 ? i : "" }));
    return [...fields, { name: "__version", type: 1, value: 2804 }, ...rest, { name: last, type: 2, value: false }];
  };
  const fields = (values: Readonly<Record<string, string | number | boolean>>, type: (v: unknown) => number = (v) => (typeof v === "string" ? 8 : typeof v === "boolean" ? 2 : 7)): FieldDefault[] =>
    Object.entries(values).map(([name, value]) => ({ name, type: name === "Rows" || name === "Cols" ? 1 : type(value), value }));
  const DOOR = formatOf(442, "FoldingDoorShowPassageLeafSwings", fields({
    Config: "Swing Simple", Configuration: "Barn", SwingOperation: "Single", BarnOperation: "Inline", FoldingOperation: "Bi-fold Single", SizeReference: "Leaf Size", Transom: false, SideLights: false,
    DoorWidth: 900, DoorHeight: 2100, JambWidth: 50, ShimGap: 0, MasonMod: 200, Width: 762, Height: 2032, ROWidth: 800, ROHeight: 2051, MOWidth: 812, ClearArea: 1,
  }));
  const LISTS = ["CustSashOp", "CustSashWdth", "CustSashWdth2", "CustSashHght", "CustSashLock", "CustomSashConfiguration", "CustomSashOperation"];
  const WINDOW = formatOf(385, "CustomSashOperation2", [
    ...fields({ SashOperation: "Custom", Configuration: "Custom", CustomSash: true, CustSashOpPopup: "Fixed Glass", SizeReference: "Unit Size", Transom: false, Width: 1200, Height: 1200, JambWidth: 50, SashWidth: 20, ShimGap: 0, MasonMod: 200, CustMullWidth: 40, OverallWidth: 1, Rows: 3, Cols: 2 }),
    ...LISTS.map((name): FieldDefault => ({ name, type: 4, value: "" })),
  ]).map((f) => (f.name === "CustomSashOperation2" ? { ...f, name: "CustomSashOperation", type: 4, value: "" } : f)).filter((f, i, all) => f.name !== "CustomSashOperation" || i === all.length - 1);
  WINDOW.splice(-1, 0, { name: "FillerLast", type: 7, value: 0 });

  const s = newDrawing();
  const l = designLayer(s);
  const wall = s.addWall(l, P(0, 0), P(12000, 0), PLAIN);
  const place = (kind: OpeningKind, x: number, values: Record<string, RecordValue> = {}): string => {
    const id = s.addWallInsert(wall, kind, kind === "Door" ? DOOR : WINDOW, values, P(x, 0), { x0: -450, x1: 450, z0: kind === "Door" ? 0 : 900, z1: 2100 });
    s.setPluginDrawing(id, [rect(s, l), rect(s, l)]);
    return id;
  };
  place("Door", 1000);
  place("Door", 3000, { Config: "Bi-fold Bi-part", DoorWidth: 1000 });
  place("Door", 5000, { Config: "Revolving", Configuration: "Swing" });
  place("Window", 7000);
  place("Window", 9000, { SashOperation: "Casement", Rows: 1, Cols: 1 });
  check(linted(s.doc.toBytes()).some((w) => w.includes("without the parameters of 2026")), "a door of 2023's parameters in a drawing of 2026 is found");

  const out = s.doc.toVectorworksBytes();
  const back = openVwx(out, "t.vwx");
  const all = allPlugins(back).map((id) => ({ id, ...paramsOf(back, id)! }));
  const doors = all.filter((o) => o.kind === "Door").map((o) => o.values);
  const windows = all.filter((o) => o.kind === "Window").map((o) => o.values);
  check(doors.length === 3 && windows.length === 2, `each comes back (${doors.length} doors, ${windows.length} windows)`);
  const what = (v: ReadonlyMap<string, RecordValue>, ...names: string[]): string => names.map((n) => v.get(n)).join(",");
  check(what(doors[0], "Configuration", "SwingOperation", "SwingHingeSide", "SwingDirection") === "Swing,Single,Right,Out", "a swing door is saved as one, hinged where it is drawn");
  check(what(doors[0], "Width", "Height", "ROWidth", "ROHeight", "MOWidth", "ClearArea") === "900,2100,1000,2150,1000,1890000", "  with the sizes that follow from its own");
  check(what(doors[1], "Configuration", "FoldingOperation", "ROWidth", "MOWidth") === "Folding,Bi-fold Double Bi-part,1100,1200", "a folding door too");
  check(what(doors[2], "Configuration", "SwingHingeSide") === "Swing,Left", "a kind of door no file of Vectorworks' shows is left as it was");
  check(what(windows[0], "OverallWidth", "CustSashOp", "CustSashWdth", "CustSashHght", "CustSashWdth2", "CustomSashOperation") === `1200,${"1;".repeat(6)},${"530.000000;".repeat(6)},${"340.000000;".repeat(6)},,${"16;".repeat(6)}`, "a window of fixed panes lists each of them");
  check(what(windows[1], "Configuration", "CustomSash", "CustSashOp") === "Casement,false,", "one of a kind of its own is of that kind, and lists none");
  check(doors[0].size > 442 && doors[0].get("__version") === 3140 && doors[0].get("JambTexture") === undefined && doors[0].get("IntJambTexture") === -1 && doors[0].get("2DSwingPenType") === "By Object", "and each has the parameters 2026 has");
  check(linted(out).length === 0, "nothing is wrong with them");
  check(same(back.doc.toVectorworksBytes(), out), "saved again they are as they were");
  const marks = recordsOf(out).filter((d) => d[0x19] === 48 && u16(d, 0x54) > 300);
  // (the two formats' own records are left when their GUIDs could be of either's making, one in 256)
  check(marks.length >= 7 && marks.filter((d) => d.subarray(0x56, 0x56 + u16(d, 0x54)).every((b) => b === 1)).length >= marks.length - 1, "each field has its byte set");

  // changed after that, as the editor changes one
  const again = openVwx(out, "t.vwx");
  const first = allPlugins(again).find((id) => paramsOf(again, id)?.kind === "Door")!;
  const { format } = again.doc.records(first).find((r) => r.name === "Door")!;
  again.setRecordField(first, format, "Config", "Barn Bypass");
  const changes = openingChanges("Door", Object.fromEntries(paramsOf(again, first)!.values));
  check(JSON.stringify(changes) === '{"Configuration":"Barn","BarnOperation":"Bypass"}', `one whose kind is changed is to say so throughout (${JSON.stringify(changes)})`);
  check(linted(again.doc.toBytes()).some((w) => w.includes("two configurations")) && linted(again.doc.toVectorworksBytes()).length === 0, "  which is found where it doesn't, and put right by a save");
  // a kind of Vectorworks' own that Rodeo has no name for stands
  check(openingChanges("Door", { Config: "Swing Simple", Configuration: "Double Egress", SwingOperation: "Single" }).Configuration === undefined, "a configuration Rodeo doesn't know is left");
}

// ---- cameras ---------------------------------------------------------------------------------------------------------

{
  const s = newDrawing();
  const l = s.createLayer("Raised", "design", 100);
  s.setLayerElevation(l, 900);
  // the view of the one camera in Vectorworks' own demo drawings of 2024 and 2025: 2,605 mm ahead, up from 1,524 to 1,708
  const [ahead, eye, at] = [2605.4070058516336, 1524, 1708.6317429602123];
  const turn = (-28 * Math.PI) / 180;
  const id = s.addCamera(l, [4000, 3000, 900 + eye], [4000 + ahead * Math.cos(turn), 3000 + ahead * Math.sin(turn), 900 + at]);
  const second = s.addCamera(l, [0, 0, 2500], [5000, 0, 900]);
  const kept = s.doc.records(id).find((r) => r.parametric)!;
  s.setRecordFields(kept.format, [{ id, fields: { ViewAngle: 65.002779203526, AspectCustom: 1.3333, Name: "Porch", __PrevName: "Porch" } }]);
  check(linted(s.doc.toBytes()).some((w) => w.includes("a camera without the parameters")), "a camera as Rodeo keeps it lacks parameters Vectorworks has, and that is found");

  const out = s.doc.toVectorworksBytes();
  const wrong = linted(out);
  check(wrong.length === 0, `saved, nothing is wrong with it${wrong.length ? ` (${wrong.slice(0, 3).join("; ")})` : ""}`);
  const back = openVwx(out, "t.vwx");
  const seen = (d: EditSession["doc"]): string => JSON.stringify(d.cameras().map((c) => [c.id, c.name, c.eye, c.target, c.viewAngle, c.aspect, c.perspective]));
  check(seen(back.doc) === seen(s.doc), "Rodeo reads back the same view");
  const fields = back.doc.records(id).find((r) => r.parametric)!.fields;
  const get = (name: string): RecordValue | undefined => fields.find((f) => f.name === name)?.value;
  check(fields.length === 64 && fields[0].name === "CameraZPos" && fields[63].name === "__CameraActiveOnSelectedPane", "it has the 64 parameters of Vectorworks' own, in their order");
  check([get("CameraZPos"), get("LookToZPos")].map((v) => Number(v).toFixed(6)).join() === [eye, at].map((v) => v.toFixed(6)).join(), "  its heights above its layer");
  check([get("DisplayOption"), get("Projection"), get("RenderMode"), get("Name"), get("__NewObject")].join() === "2D+Name,Perspective,UseCurrentMode,Porch,false", "  and what a camera that has been placed says");
  // what Vectorworks worked out for that view
  const corners = [2517.182534218974, -1664.078842079926, 2953.59998511573, 2693.631477484293, 1664.078842079926, 463.6635008047033];
  const names = ["TopLeft_X", "TopLeft_Y", "TopLeft_Z", "BottomRight_X", "BottomRight_Y", "BottomRight_Z"];
  check(names.every((n, i) => Math.abs(Number(get(`__CameraCorner_${n}`)) - corners[i]) < 1e-6), "  the corners of its picture where Vectorworks puts them");
  const grips = { ControlPoint01X: 1098.6720146914404, ControlPoint01Y: 699.9687283508064, ControlPoint02X: 651.3517514629084, ControlPoint02Y: 0 };
  check(Object.entries(grips).every(([n, v]) => Math.abs(Number(get(n)) - v) < 1e-6), "  and its grips");

  const cameras = readForm(recordsOf(out))!.layers.flatMap((n) => n.members).filter((n) => typeOf(n.data) === 86);
  const porch = cameras.find((n) => new Rec(n.data).guid === id)!;
  check(cameras.every((n) => u16(n.data, 0x152) === 0x1cc && n.data[0x154] === 0 && n.data[0x155] === 2), "each says which plug-in it is of, and that it is of 2D and 3D objects");
  const [locus, label] = porch.members.slice(-2);
  check(typeOf(locus.data) === 9 && [0, 1, 2].every((i) => f64(locus.data, 0x66 + 8 * i) === 0) && [0, 1, 2, 3, 4, 5].every((i) => f64(porch.data, 0x9c + 8 * i) === 0), "a 3D locus stands at the eye");
  const text = readTextFrame(label.data, readText(label.data));
  const level = f64(porch.data, 0xf0) * text.u.x + f64(porch.data, 0x108) * text.u.y;
  check(readText(label.data) === "Porch" && Math.abs(text.size - ((100 * 25.4) / 72) * 10) < 1e-6 && text.hAlign === 2 && Math.abs(level - 1) < 1e-9, `its name stands by it, level, 10 points on paper (${text.size}, ${level})`);
  const parts = (d: EditSession["doc"]): string => d.objects(l).map((o) => `${o.type} ${JSON.stringify(o.shape?.points ?? null)}`).join();
  check(parts(back.doc) === parts(s.doc), "  neither of which Rodeo draws, so it is drawn here as it was");
  check(same(back.doc.toVectorworksBytes(), out), "saved again, it is the same file");

  // turned to look elsewhere, its picture goes with it; one more is a copy of it
  back.setCameraView(second, [0, 0, 2500], [0, 8000, 2500]);
  back.addCamera(l, [0, 0, 2500], [3000, 3000, 900]);
  const moved = back.doc.toVectorworksBytes();
  check(linted(back.doc.toBytes()).some((w) => w.includes("picture isn't where")) && linted(moved).length === 0, "one pointed elsewhere after that has its picture there too");
  check(openVwx(moved, "t.vwx").doc.cameras().length === 3, "  and a third is there");
  // before 2018 a plug-in object is written as what it draws
  const lost = VWX_EXPORT_YEARS.filter((year) => year >= 2018 && openVwx(exportForAnyYear(s.doc.toVectorworksBytes(undefined, year), year).bytes, "t.vwx").doc.cameras().length !== 2);
  check(lost.length === 0, `saved for each year from 2018, both are there${lost.length ? ` (not ${lost.join()})` : ""}`);
}

// ---- colour textures ---------------------------------------------------------------------------------------------

{
  const s = newDrawing();
  const l = designLayer(s);
  const made = ["Red", "Green", "Blue"].map((name, i) => s.createColorTexture(name, ["#c83232", "#32c832", "#3232c8"][i], 600, { large: whitePng(256, 256), small: whitePng(64, 64) }));
  const box = s.extrudeObjects(s.addObjects(l, [{ kind: "rect", x0: 0, y0: 0, x1: 500, y1: 500 }]), 500)[0];
  s.setObjectTexture(box, 3, { texture: made[1] });
  const own = splitRecords(readContainer(s.doc.toBytes()).raw).map((r) => r.data);
  const shaders = (records: readonly Uint8Array[]): string =>
    readForm(records)!.document.flatMap((n) => [n, ...n.aux, ...n.members]).filter((n) => typeOf(n.data) === 97).map((n) => n.aux.filter((a) => typeOf(a.data) === 48).length).join();
  const lists = shaders(own);
  check(/^(3,)*3$/.test(lists) && lists.split(",").length >= 3, `each colour texture of a drawing keeps its three shaders (${lists})`);
  check(linted(s.doc.toVectorworksBytes()).length === 0, "nothing is wrong with a drawing of three");
  // as they were written before: a colour shader that says none follows it, so that the lists didn't come out even
  const broken = own.map((d, i) => {
    if (typeOf(d) !== 48 || typeOf(own[i - 1]) !== 119) return d;
    const out = d.slice();
    setU64(out, 0x08, 0n);
    return out;
  });
  const header = readContainer(s.doc.toBytes()).header;
  const mended = vectorworksForm(header, broken);
  check(formFaults(broken).length > 0 && shaders(broken) === lists, "one saved with a break in that list reads as it should");
  check(lintVectorworks(mended.header, mended.records).length === 0, "  and is mended as it is saved");
}

// ---- viewport crops ------------------------------------------------------------------------------------------------

{
  const crops = (records: readonly Uint8Array[]): FormNode[] => {
    const out: FormNode[] = [];
    const look = (nodes: readonly FormNode[]): void => {
      for (const n of nodes) {
        if (typeOf(n.data) === 122) out.push(...n.aux.filter((g) => typeOf(g.data) === 11 && g.aux.some((x) => tagOf(x.data) === "porc")));
        look(n.members);
      }
    };
    look(readForm(records)!.layers);
    return out;
  };
  const rect = (g: FormNode): string => (g.members.length === 1 && typeOf(g.members[0].data) === 3 ? [0x68, 0x70, 0x78, 0x80].map((at) => f64(g.members[0].data, at)).join() : `${g.members.length} objects`);
  const s = newDrawing();
  const l = designLayer(s);
  s.addObjects(l, [{ kind: "rect", x0: 0, y0: 0, x1: 9000, y1: 9000 }]);
  const sheet = s.createLayer("Sheet 1", "sheet");
  const view: NewViewport = { scale: 50, box: { x0: 10, y0: 20, x1: 110, y1: 80 }, at: P(0, 0), layers: [{ id: l, visibility: "visible" }], classes: [] };
  s.createViewport(sheet, view);
  check(rect(crops(recordsOf(s.doc.toBytes()))[0]) === "0 objects", "a viewport Rodeo makes is cropped to its box, with nothing in its crop");
  const saved = s.doc.toVectorworksBytes();
  check(rect(crops(recordsOf(saved))[0]) === "4000,500,1000,5500", `  and is saved for Vectorworks with that box, times its scale, as its crop (${rect(crops(recordsOf(saved))[0])})`);
  check(linted(saved).length === 0, "  with nothing wrong");
  const again = openVwx(saved, "t.vwx").doc;
  const seen = again.viewport(again.objects(sheet).find((o) => o.type === 122)!.id)!;
  check(JSON.stringify(seen.crop) !== "null" && JSON.stringify(seen.box) === JSON.stringify(view.box), "  and opens again showing as much");
  check(same(again.toVectorworksBytes(), saved), "  and saves again as the same file");
  // Vectorworks' own uncropped viewport: its crop group is empty too, with the dictionaries its groups have
  const form = readForm(recordsOf(s.doc.toBytes()))!;
  for (const g of form.layers.flatMap((n) => n.members).flatMap((v) => v.aux).filter((g) => typeOf(g.data) === 11 && tagOf(g.aux[0]?.data ?? new Uint8Array()) === "porc")) {
    const twin = g.aux[0].data.slice();
    twin.set([0x54, 0x44, 0x43, 0x53], 0x50);
    g.aux = [{ data: twin, aux: [], members: [], end: null }, ...g.aux];
  }
  const theirs = vectorworksForm(readContainer(s.doc.toBytes()).header, writeForm(form));
  check(rect(crops(theirs.records)[0]) === "0 objects", "one Vectorworks left uncropped stays so");
  const other = openVwx(writeContainer(theirs.header, joinRecordBytes(theirs.records)), "t.vwx");
  other.createViewport(sheet, { ...view, box: { x0: 0, y0: 0, x1: 20, y1: 10 } });
  const both = crops(recordsOf(other.doc.toVectorworksBytes())).map(rect).sort();
  check(both.join(" | ") === "0 objects | 500,0,0,1000", `  while one Rodeo makes beside it is cropped (${both.join(" | ")})`);
}

// ---- how walls look ----------------------------------------------------------------------------------------------

{
  const s = newDrawing();
  const l = designLayer(s);
  s.addWall(l, P(0, 0), P(4000, 0), PLAIN);
  const layered = s.addWall(l, P(0, 3000), P(4000, 3000), LAYERED);
  const format = s.createRecordFormat("Rodeo Wall", ["Type", "Layers", "Side"].map((name) => ({ name, kind: "text" as const, value: name === "Side" ? "Left" : "" })));
  // drawn with its first layer on the right
  s.attachRecords([{ id: layered, format, fields: { Type: "Check", Layers: "Blockwork | Block | 150 | 0 | -150; Cavity | Air | 50 | 40; | Brick Red | 100", Side: "Right" } }]);
  const brick = s.createColorTexture("Brick", "#a05030", 200, { large: whitePng(256, 256), small: whitePng(64, 64) });
  s.setObjectTexture(s.doc.objects(l).filter((o) => o.parentId === layered && o.type === 11)[0].id, 3, { texture: brick });
  /** each wall's meshes: their colour, texture and box */
  const shown = (d: EditSession): string =>
    buildModel3d(d.doc as unknown as Parameters<typeof buildModel3d>[0])
      .map((m) => {
        const box = [0, 1, 2].map((k) => m.triangles.filter((_, i) => i % 3 === k)).map((v) => `${Math.round(Math.min(...v))}..${Math.round(Math.max(...v))}`);
        return `${m.color} ${m.texture === undefined ? "" : "brick "}${box.join(" ")}`;
      })
      .sort()
      .join("; ");

  const out = s.doc.toVectorworksBytes();
  const form = readForm(recordsOf(out))!;
  const [one, three] = form.layers.flatMap((n) => n.members).filter((n) => typeOf(n.data) === 68);
  const fills = (n: FormNode): string => [n, ...n.members.filter((m) => typeOf(m.data) === 84)].map((m) => u16(m.data, 0x64)).join();
  check(fills(one) === "1,1" && fills(three) === "1,1,1,1", `a wall drawn filled is filled, and its layers' solids (${fills(one)}; ${fills(three)})`);
  const textures = (n: FormNode): string => {
    const dict = n.aux.find((a) => tagOf(a.data) === "ttwr")!;
    return readTextureParts(dict.data, typeOf(n.data)).map((t) => `${t.part}:${t.texture === brick ? "brick" : t.texture}`).join(" ");
  };
  check(textures(one) === "3:-1 7:-1 8:-1 14:0" && textures(one.members.find((m) => typeOf(m.data) === 84)!) === "3:-5 7:-4 8:-3 14:0", `its textures: the whole's, its sides' and its layer's (${textures(one)})`);
  check(textures(three) === "3:-1 7:-1 8:-1 14:brick 15:0 16:0", `  one for each of three layers, one of them brick (${textures(three)})`);
  const solids = three.members.filter((m) => typeOf(m.data) === 84).map(textures).sort();
  check(solids.join(" | ") === ["3:-5 7:-4 8:-3 14:brick 15:0 16:0", "3:-5 7:-4 8:-3 14:brick 15:0 16:0", "3:brick 7:brick 8:brick 14:brick 15:0 16:0"].join(" | "), `  which its solid shows (${solids.join(" | ")})`);
  const blocks = three.aux.find((a) => typeOf(a.data) === 69)!.data;
  const named = [0, 1, 2].map((i) => new TextDecoder("utf-16le").decode(blocks.slice(0x52 + 296 * i, 0x52 + 296 * i + 64)).split("\0")[0]);
  check(named.join() === "Brick Red,Cavity,Blockwork", `  each layer has its name, from the wall's left (${named.join()})`);
  check(u32(blocks, 0x52 + 0x124) === brick && u32(blocks, 0x52 + 296 + 0x124) === 0, "  and its texture");
  check(linted(out).length === 0, "nothing is wrong with them");
  const back = openVwx(out, "t.vwx");
  check(shown(back) === shown(s) && shown(s).split("; ").length === 4, `Rodeo shows them as it did (${shown(back)})`);
  check(back.doc.records(recsOf(back, 68)[1].guid).some((r) => r.name === "Rodeo Wall"), "  and still knows what they are made of");
  check(same(back.doc.toVectorworksBytes(), out), "  and saves them as they are");
}

// ---- walls that meet ---------------------------------------------------------------------------------------------

{
  const wallsOf = (bytes: Uint8Array): FormNode[] => readForm(recordsOf(bytes))!.layers.flatMap((l) => l.members).filter((n) => typeOf(n.data) === 68);
  /** what a wall says of each of its joins: 14 a corner or 15 a tee, at its start (1), end (2) or side (-2), and the other wall */
  const joinsOf = (n: FormNode, walls: readonly FormNode[]): string[] =>
    n.aux.filter((a) => typeOf(a.data) === 110).map(({ data: d }) => `${u16(d, 0x52)} at ${(u16(d, 0x64) << 16) >> 16} to ${walls.findIndex((w) => u16(w.data, 0x1a) === u32(d, 0x54))}`).sort();
  /** the flags of the breaks at its two ends */
  const capsOf = (n: FormNode): string => {
    const CAP = 611;
    const at = n.data.length - CAP;
    let first = at;
    for (let p = 0x200; p < at; p++) if (f64(n.data, p) === -1 && n.data[p + 10] === 4) first = Math.min(first, p);
    return `${u16(n.data, first + 8)} ${u16(n.data, at + 8)}`;
  };
  const say = (bytes: Uint8Array): string => {
    const walls = wallsOf(bytes);
    return walls.map((w) => `${joinsOf(w, walls).join(", ") || "none"} (${capsOf(w)})`).join(" | ");
  };
  const lineOf = (n: FormNode): string => [0xa6, 0x9e, 0xb6, 0xae].map((p) => Math.round(f64(n.data, p))).join(",");
  const expect = (bytes: Uint8Array, want: string, what: string): void => check(say(bytes) === want && linted(bytes).length === 0, `${what}${say(bytes) === want ? "" : ` (${say(bytes)})`}`);

  const two = (at: (s: EditSession, l: string, a: string) => void): EditSession => {
    const s = newDrawing();
    const l = designLayer(s);
    at(s, l, s.addWall(l, P(0, 0), P(4000, 0), PLAIN));
    return s;
  };
  const cornered = two((s, l, a) => void s.addWall(l, P(4000, 0), P(4000, 3000), PLAIN, undefined, { before: a }));
  const corner = cornered.doc.toVectorworksBytes();
  expect(corner, "14 at 2 to 1 (32 0) | 14 at 1 to 0 (0 32)", "two walls drawn to a corner are joined there, and capped at their other ends alone");
  const teed = two((s, l) => {
    const at = s.wallJoinAt(l, P(1750, 100), 200)!;
    s.addWall(l, P(1750, 3000), at.at, PLAIN, undefined, { after: at.id });
  });
  const tee = teed.doc.toVectorworksBytes();
  expect(tee, "15 at -2 to 1 (32 32) | 15 at 2 to 0 (32 0)", "a wall drawn to another's side is joined to it");
  check(wallsOf(tee).map(lineOf).join(" | ") === "0,0,4000,0 | 1750,3000,1750,0", "  and its line runs on to the other's, as Vectorworks' does");
  check(shapesOf(openVwx(tee, "check.vwx")) === shapesOf(teed), "  while what is drawn of it stops at the face");
  const slanted = two((s, l) => {
    const at = s.wallJoinAt(l, P(1750, -100), 200)!;
    s.addWall(l, at.at, P(3000, -3000), PLAIN, undefined, { before: at.id });
  });
  expect(slanted.doc.toVectorworksBytes(), "15 at -2 to 1 (32 32) | 15 at 1 to 0 (0 32)", "so is one that comes at a slant");
  const unlike = two((s, l, a) => void s.addWall(l, P(4000, 0), P(5000, 3000), "plain-wall:100:2700", undefined, { before: a }));
  expect(unlike.doc.toVectorworksBytes(), "14 at 2 to 1 (32 0) | 14 at 1 to 0 (0 32)", "and two of unlike thickness");
  expect(two((s, l) => void s.addWall(l, P(4000, 0), P(4000, 3000), PLAIN)).doc.toVectorworksBytes(), "none (32 32) | none (32 32)", "two that only end at one point, square, are not");
  expect(two((s, l) => void s.addWall(l, P(2000, 2000), P(2000, -2000), PLAIN)).doc.toVectorworksBytes(), "none (32 32) | none (32 32)", "nor two that cross");

  const again = openVwx(corner, "check.vwx");
  const [a, b] = recsOf(again, 68).map((r) => r.guid);
  again.addWall(designLayer(again), P(4000, 3000), P(0, 3000), PLAIN, undefined, { before: b });
  expect(again.doc.toVectorworksBytes(), "14 at 2 to 1 (32 0) | 14 at 1 to 0, 14 at 2 to 2 (0 0) | 14 at 1 to 1 (0 32)", "a third wall drawn on in the file saved is joined to the second, which keeps the join it had");
  again.deleteObjects([b]);
  expect(again.doc.toVectorworksBytes(), "none (32 32) | none (32 32)", "with the middle one deleted the other two are joined to none, and capped");
  again.undo();
  again.deleteObjects([a]);
  expect(again.doc.toVectorworksBytes(), "14 at 2 to 1 (32 0) | 14 at 1 to 0 (0 32)", "with the first deleted the rest keep theirs");

  // saved, opened, changed and saved over and over: a wall's line runs on to the other's once, and what is drawn of it stays
  {
    const wallAt = (d: EditSession, i: number): string => recsOf(d, 68)[i].guid;
    const line = (d: EditSession, i: number): string => {
      const w = d.doc.wall(wallAt(d, i))!;
      return [w.start.x, w.start.y, w.end.x, w.end.y].map((v) => v.toFixed(3)).join();
    };
    const plan = (d: EditSession, i: number): string => {
      const at = d.wallFootprints([wallAt(d, i)])[0].map((q) => `${q.x.toFixed(3)},${q.y.toFixed(3)}`);
      return at.sort().join(" ");
    };
    const BETWEEN: readonly (readonly [string, (d: EditSession) => void])[] = [
      ["left alone", () => undefined],
      ["made higher", (d) => d.setWallHeights(wallAt(d, 1), 0, 3000)],
      ["stretched and put back", (d) => {
        const w = d.doc.wall(wallAt(d, 1))!;
        d.setWallLine(wallAt(d, 1), P(w.start.x, w.start.y + 100), w.end);
        d.setWallLine(wallAt(d, 1), w.start, w.end);
      }],
      ["moved and put back", (d) => {
        d.moveObjects([wallAt(d, 0), wallAt(d, 1)], 250, 100);
        d.moveObjects([wallAt(d, 0), wallAt(d, 1)], -250, -100);
      }],
    ];
    for (const slant of [0, 1200]) {
      for (const [how, change] of BETWEEN) {
        let d = newDrawing();
        const l = designLayer(d);
        d.addWall(l, P(0, 0), P(4000, 0), PLAIN);
        const at = d.wallJoinAt(l, P(1750, 100), 200)!;
        d.addWall(l, P(1750 + slant, 3000), at.at, PLAIN, undefined, { after: at.id });
        const drawn = plan(d, 1);
        const lines = new Set<string>();
        const plans = new Set<string>();
        for (let i = 0; i < 4; i++) {
          d = openVwx(d.doc.toVectorworksBytes(), "check.vwx");
          lines.add(line(d, 1));
          plans.add(plan(d, 1));
          change(d);
        }
        check(lines.size === 1 && plans.size === 1 && plans.has(drawn), `a wall drawn ${slant ? "at a slant " : ""}to another's side, ${how} between four saves: one line (${[...lines].join(" then ")}), drawn as it was`);
      }
    }
  }

  // as if Vectorworks had saved the file since: what it made of the joins is its own
  const c = readContainer(corner);
  const form = readForm(recordsOf(corner))!;
  const cut = form.layers.flatMap((l) => l.members).flatMap((w) => w.aux).find((x) => typeOf(x.data) === 116)!;
  cut.data[0x3e] = (cut.data[0x3e] & 15) | 0x40;
  cut.data[0x3f] &= 15;
  const theirs = openVwx(writeContainer(c.header, joinRecordBytes(writeForm(form))), "check.vwx");
  theirs.deleteObjects([recsOf(theirs, 68)[1].guid]);
  const kept = wallsOf(theirs.doc.toVectorworksBytes())[0];
  check(kept.aux.filter((x) => typeOf(x.data) === 110 || typeOf(x.data) === 116).length === 2, "a wall Vectorworks has cut keeps what it says");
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

/** What Rodeo keeps of a wall: its line and heights, and each layer's plan and solid. */
function asRodeoKeeps(wall: FormNode): FormNode {
  const layerOf = (n: FormNode): number => {
    const part = n.aux.find((a) => tagOf(a.data) === "dcep");
    return part ? new DataView(part.data.buffer, part.data.byteOffset).getInt32(0x72, true) : -1;
  };
  const data = new Uint8Array(0x100);
  data.set(wall.data.subarray(0, 0x68));
  data.set(wall.data.subarray(0x9e, 0xf7), 0x9e);
  const solids = wall.members.filter((m) => typeOf(m.data) === 84).sort((a, b) => layerOf(a) - layerOf(b));
  const plans = wall.members.filter((m) => typeOf(m.data) === 5 && layerOf(m) >= 0).sort((a, b) => layerOf(a) - layerOf(b));
  const groups = solids.map((n): FormNode => {
    const group = new Uint8Array(204);
    group.set(n.data.subarray(0, 0x68));
    group[0x19] = 11;
    return { data: group, aux: [], members: n.aux.filter((a) => typeOf(a.data) === 114), end: wall.end };
  });
  return { data, aux: wall.aux.filter((a) => typeOf(a.data) === 48), members: [...plans.map((n) => ({ ...n, data: n.data.slice(), aux: [] })), ...groups], end: wall.end };
}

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

  // the same drawing as Vectorworks saved it for 2022 and for 2026: the older records laid out as the newer
  const ADDRESSES = [0x8c, 0x9c];
  let pairs = 0;
  const unlike: string[] = [];
  for (const f of files.filter((n) => n.endsWith(".v2022.vwx"))) {
    const later = join(rosetta, f.replace(".v2022.", ".v2026."));
    if (!existsSync(later)) continue;
    const [form, theirs] = [join(rosetta, f), later].map((at) => readForm(splitRecords(readContainer(new Uint8Array(readFileSync(at))).raw).map((r) => r.data))!);
    for (const nodes of [form.document, form.layers]) toYear(nodes, 2026, blankStyle);
    const records = (of: Form, type: number): Uint8Array[] => {
      const out: Uint8Array[] = [];
      const look = (nodes: readonly FormNode[]): void => {
        for (const n of nodes) {
          if (typeOf(n.data) === type) out.push(n.data);
          look(n.aux);
          look(n.members);
        }
      };
      look(of.document);
      look(of.layers);
      return out;
    };
    for (const type of [43, 54, 65, 69, 78, 122]) {
      records(form, type).forEach((d, i) => {
        const t = records(theirs, type)[i];
        pairs++;
        const list = type === 54 || type === 65 || type === 78;
        // a view's phase is put in later (settleViews), and the lists' records hold two addresses
        const same = t.length === d.length && d.every((v, p) => p < 0x50 || v === t[p] || (list && p >= ADDRESSES[0] && p < ADDRESSES[1]) || (type === 43 && p >= 0x14a && p < 0x14e));
        if (!same) unlike.push(`${f}: ${type}`);
      });
    }
  }
  check(pairs >= 25 && unlike.length === 0, `${pairs} records of 2022 are laid out as Vectorworks has them in 2026${unlike.length ? ` but ${unlike.slice(0, 4).join(", ")}` : ""}`);

  // doors and windows Vectorworks saved: what each says of itself holds together as openings.ts has it, and 2026's fields are there
  let openings = 0;
  const at2027 = new Map<OpeningKind, ReturnType<typeof readFormat>>();
  for (const f of ["sources/building.door.free.vwx", "sources/building.window.free.vwx", "sources/building.wall.with_door_window_plugins.vwx", "files/building.window.free/building.window.free.v2023.vwx"]) {
    const at = join(rosetta, f);
    if (!existsSync(at)) {
      console.log(`skip ${f}: not in this checkout`);
      continue;
    }
    const s = openVwx(new Uint8Array(readFileSync(at)), f);
    for (const id of allPlugins(s)) {
      const o = paramsOf(s, id);
      if (o?.kind !== "Door" && o?.kind !== "Window") continue;
      openings++;
      const off = Object.entries(openingChanges(o.kind, Object.fromEntries(o.values))).filter(([name, v]) => typeof v !== "number" || Math.abs(v - (o.values.get(name) as number)) > 1e-6 * Math.abs(v));
      check(off.length === 0, `${f}: a ${o.kind.toLowerCase()}'s kind and sizes hold together${off.length ? ` but ${JSON.stringify(off)}` : ""}`);
      const { format } = s.doc.records(id).find((r) => r.name === o.kind)!;
      const record = recordsOf(new Uint8Array(readFileSync(at))).find((d) => d[0x19] === 47 && u16(d, 0x1a) === format)!;
      at2027.set(o.kind, readFormat(record));
    }
  }
  if (openings) {
    const inside = (kind: OpeningKind, count: number, fields: readonly FieldDefault[]): boolean => fields.every((f, i) => at2027.get(kind)?.fields[count + i]?.name === f.name && at2027.get(kind)!.fields[count + i].type === f.type);
    check(inside("Door", 442, DOOR_2026) && inside("Window", 385, WINDOW_2026), "  and their fields after 2023's begin with 2026's, in name, kind and order");
  }

  // a wall Vectorworks saved, cut down to what Rodeo keeps of one, and made whole again
  for (const f of ["sources/building.wall.straight.vwx", "files/building.wall.straight/building.wall.straight.v2023.vwx"]) {
    const at = join(rosetta, f);
    if (!existsSync(at)) {
      console.log(`skip ${f}: not in this checkout`);
      continue;
    }
    const c = readContainer(new Uint8Array(readFileSync(at)));
    const theirs = readForm(splitRecords(c.raw).map((r) => r.data))!.layers.flatMap((l) => l.members).find((n) => typeOf(n.data) === 68)!;
    const ours = asRodeoKeeps(theirs);
    completeWall(ours, fileYear(c.header)!, () => 999);
    const outline = (n: FormNode): string => `${kindOf(n.data)}(${n.aux.map(outline).join(" ")})[${n.members.map(outline).join(" ")}]`;
    check(outline(ours) === outline(theirs), `${f}: the same records in the same places as Vectorworks'`);
    check(ours.data.length === theirs.data.length, "  its wall's record as long");
    const differ = [...theirs.data].flatMap((v, i) => (i >= 0x9e && v !== ours.data[i] ? [i] : []));
    check(differ.length === 0, "  and the same from its line on");
  }

  // the textures of a new wall are what Vectorworks gave the same: of one layer, and of two
  for (const [f, layers] of [["building.wall.straight", 1], ["resource.wall_style.named", 2]] as const) {
    const at = join(rosetta, "sources", `${f}.vwx`);
    if (!existsSync(at)) {
      console.log(`skip ${f}: not in this checkout`);
      continue;
    }
    const s = newDrawing();
    s.addWall(designLayer(s), P(0, 0), P(4000, 0), layers === 1 ? PLAIN : plainWallTemplate(2700, [{ color: "#b06040", thickness: 60 }, { color: "#e0d080", thickness: 140 }]));
    const wallIn = (bytes: Uint8Array): FormNode => readForm(recordsOf(bytes))!.layers.flatMap((n) => n.members).find((n) => typeOf(n.data) === 68)!;
    const told = (n: FormNode): Uint8Array[] => [n, ...n.members.filter((m) => typeOf(m.data) === 84)].map((m) => m.aux.find((a) => tagOf(a.data) === "ttwr")!.data.subarray(0x50));
    const [ours, theirs] = [told(wallIn(s.doc.toVectorworksBytes())), told(wallIn(new Uint8Array(readFileSync(at))))];
    // the directory's spare entry and the last 6 bytes are whatever was in memory
    const alike = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i] || (i >= 0x40 && i < 0x46) || i >= a.length - 6);
    check(ours.length === theirs.length && ours.every((d, i) => alike(d, theirs[i])), `${f}: a new wall's textures, and its layers', are byte for byte as Vectorworks'`);
  }

  // its three walls that meet, cut down so with the one that ends on another's side drawn to its face, and joined again
  const joined = join(rosetta, "sources/building.wall.joined_l_t.vwx");
  if (!existsSync(joined)) console.log("skip the walls that meet: not in this checkout");
  else {
    const c = readContainer(new Uint8Array(readFileSync(joined)));
    const theirs = readForm(splitRecords(c.raw).map((r) => r.data))!.layers.flatMap((l) => l.members).filter((n) => typeOf(n.data) === 68);
    const ours = theirs.map(asRodeoKeeps);
    // a wall holding records of Vectorworks' is left to it
    const made = (n: FormNode): void => {
      n.data = n.data.slice();
      setNewGuidBytes(n.data);
      for (const m of [...n.aux, ...n.members]) made(m);
    };
    ours.forEach(made);
    setF64(ours[2].data, 0xae, 75);
    for (const n of ours) completeWall(n, 2027, () => 999);
    // the names of their cuts, in the order they are asked for
    const names = [13, 16, 14, 15];
    completeJoins({ document: [], layers: [{ data: new Uint8Array(0x50), aux: [], members: ours, end: null }] }, 2027, () => names.shift()!);
    const like = (x: number, y: number, d: Uint8Array, e: Uint8Array, at: number): boolean => {
      if (x === y) return true;
      // a number that differs in its last places alone
      for (let p = Math.max(0, at - 7); p <= at && p + 8 <= d.length; p++) if (Math.abs(f64(d, p) - f64(e, p)) < 1e-9 && (Math.abs(f64(d, p)) > 1 || Math.abs(f64(e, p)) < 1e-9)) return true;
      return false;
    };
    const same = (d: Uint8Array, e: Uint8Array, from: number): boolean => d.length === e.length && d.every((v, i) => i < from || like(v, e[i], d, e, i));
    check(theirs.every((n, i) => same(n.data, ours[i].data, 0x9e)), "three walls that meet: their records, their breaks among them, as Vectorworks'");
    const joins = (n: FormNode): FormNode[] => n.aux.filter((a) => typeOf(a.data) === 110 || typeOf(a.data) === 116).sort((a, b) => a.data.length - b.data.length || u16(a.data, 0x50) - u16(b.data, 0x50) || u16(a.data, 0x1a) - u16(b.data, 0x1a));
    const flat = (n: FormNode): Uint8Array[] => joins(n).flatMap((x) => [x, ...x.aux]).map((x) => x.data);
    check(theirs.every((n, i) => flat(n).length === flat(ours[i]).length && flat(n).every((d, k) => same(d, flat(ours[i])[k], 0x50))), "  and what they say of their joins, and each cut");
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
