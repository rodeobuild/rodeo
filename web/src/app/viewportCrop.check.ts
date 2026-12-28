// Checks a sheet viewport's crop under Node: setViewportCrop sets a rectangle, a polygon, replaces them and
// takes the crop away, one undo step each; the crop reads back as the outline on the sheet (ViewportInfo.crop)
// before and after a save as .vwx and as .rodeo; a crop Vectorworks saved reads the same after a save; and the
// record Rodeo writes for the rectangle of that crop matches Vectorworks' record byte for byte, apart from the
// fields that name the object (GUID, addresses and the per-container order number) and three flag bytes that
// are not known yet (listed below). Run from web/:
//   npx tsx src/app/viewportCrop.check.ts
// The rosetta part needs the public samples: ROSETTA_DIR=<vwx-rosetta>/files (skipped when unset).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { f64 } from "@rodeo.build/vwx/bytes";
import { openVwx } from "@rodeo.build/vwx";
import { beginCropEdit, clipViewportCrop, cropRing, finishCrop, viewportDrawing } from "./viewportCrop.ts";
import { dragGrip, gripsOf, withoutVertex } from "./viewportGrips.ts";
import { cropFrames, cropVisible, graphicsOf, setCropVisible, setGraphics } from "./viewportOverrides.ts";
import { hasViewportGraphics } from "@rodeo.build/vwx/viewportGraphics";
import { exportSvg } from "@rodeo.build/svg";
import { guidOf } from "@rodeo.build/vwx/model";
import { readRodeoFile, rodeoBlob } from "./rodeoOut.ts";
import type { Rec } from "@rodeo.build/vwx/records";
import type { EditSession, Pt } from "@rodeo.build/vwx/types";

let failures = 0;
let checks = 0;
function check(ok: boolean, what: string): void {
  checks++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

/** The outline as a sorted list of corners, so winding and start point don't matter. */
function corners(pts: readonly Pt[] | null | undefined): string {
  if (!pts) return "none";
  return pts.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`).sort().join(" ");
}

/** The bounding box of an outline. */
function boxOfPts(pts: readonly Pt[]): [number, number, number, number] {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Opens the crop group of `vp`, lists what is in it, and closes it again. */
function cropContents(s: EditSession, vp: string): { id: string | null; count: number } {
  const id = s.doc.openCrop(vp);
  const count = id ? s.doc.objects(id).length : 0;
  s.doc.openCrop(null);
  return { id, count };
}

/** A drawing with a design layer, a sheet and a 1:50 viewport of it showing the design layer. */
function drawing(name: string): { s: EditSession; vp: string } {
  const s = openVwx(blankDrawing("mm"), name);
  const design = s.createLayer("Structure", "design");
  s.addObject(design, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
  const sheet = s.createLayer("Sheet 1", "sheet");
  const none = s.doc.classes().find((c) => c.name === "None")!.index;
  const vp = s.createViewport(sheet, {
    scale: 50,
    box: { x0: 100, y0: 100, x1: 200, y1: 180 },
    at: { x: 2000, y: 1500 },
    layers: [{ id: design, visibility: "visible" }],
    classes: [{ index: none, visibility: "visible" }],
  });
  return { s, vp };
}

const count = (text: string, part: string): number => text.split(part).length - 1;
const cropBox = (x: EditSession, vp: string): string => s2(x.doc.viewport(vp)!.box);
const s2 = (b: { x0: number; y0: number; x1: number; y1: number }): string => `${tidy(b.x0)},${tidy(b.y0)} ${tidy(b.x1)},${tidy(b.y1)}`;
const tidy = (v: number): number => Math.round(v * 1e6) / 1e6;
/** a rectangle's outline */
const CUT = (x0: number, y0: number, x1: number, y1: number): Pt[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

const RECT: Pt[] = [
  { x: 110, y: 110 },
  { x: 150, y: 110 },
  { x: 150, y: 150 },
  { x: 110, y: 150 },
];
const TRIANGLE: Pt[] = [
  { x: 120, y: 120 },
  { x: 180, y: 120 },
  { x: 150, y: 170 },
];

// ---- set, replace, remove, one undo step each -------------------------------------------------
const a = drawing("viewport-crop.vwx");
const s = a.s;
const vp = a.vp;
check(s.doc.viewport(vp)!.crop === null, "a new viewport has no crop");
check(cropContents(s, vp).count === 0, "and its crop object is empty");

const depth0 = s.undoDepth;
s.setViewportCrop(vp, RECT);
const r1 = s.doc.viewport(vp)!.crop;
check(corners(r1) === corners(RECT), `a rectangle crop reads back as its corners on the sheet (${corners(r1)})`);
check(cropContents(s, vp).count === 1, "the crop object holds one shape");
check(s.undoDepth === depth0 + 1, "setting a crop is one undo step");

s.setViewportCrop(vp, TRIANGLE);
check(corners(s.doc.viewport(vp)!.crop) === corners(TRIANGLE), "a polygon crop replaces the rectangle");
check(cropContents(s, vp).count === 1, "and the crop object still holds one shape");

s.undo();
check(corners(s.doc.viewport(vp)!.crop) === corners(RECT), "undo brings back the rectangle");
s.undo();
check(s.doc.viewport(vp)!.crop === null, "undo again takes the crop away");
s.setViewportCrop(vp, RECT);

// clip: the crop becomes the intersection of the rectangle with a second one, 130..150 across and 110..130 down
s.setViewportCrop(vp, [
  { x: 130, y: 110 },
  { x: 150, y: 110 },
  { x: 150, y: 130 },
  { x: 130, y: 130 },
]);
check(corners(s.doc.viewport(vp)!.crop) === corners([{ x: 130, y: 110 }, { x: 150, y: 110 }, { x: 150, y: 130 }, { x: 130, y: 130 }]), "a clipped crop reads back as the intersection");

// save as .vwx and reopen: the crop reads the same
const savedVwx = openVwx(s.doc.toBytes(), "viewport-crop.vwx");
check(corners(savedVwx.doc.viewport(vp)!.crop) === corners(s.doc.viewport(vp)!.crop), "the crop survives a save as .vwx");

// save as .rodeo and reopen
const blob = await rodeoBlob(s, "crop.rodeo");
const opened = await readRodeoFile(new File([blob as BlobPart], "viewport-crop.rodeo"), null);
const rodeo = openVwx(new Uint8Array(await opened.model.arrayBuffer()), "viewport-crop.vwx");
check(corners(rodeo.doc.viewport(vp)!.crop) === corners(s.doc.viewport(vp)!.crop), "the crop survives a save as .rodeo");

// remove: no shape, no crop
s.setViewportCrop(vp, null);
check(s.doc.viewport(vp)!.crop === null, "taking the crop away leaves the viewport uncropped");
check(cropContents(s, vp).count === 0, "and its crop object is empty");
const emptyAgain = openVwx(s.doc.toBytes(), "viewport-crop.vwx");
check(emptyAgain.doc.viewport(vp)!.crop === null, "and an uncropped viewport saves as uncropped");

// refusals: too few points, a non-finite point
let refused = "";
try {
  s.setViewportCrop(vp, [{ x: 1, y: 1 }, { x: 2, y: 2 }]);
} catch (err) {
  refused = err instanceof Error ? err.message : String(err);
}
check(refused.includes("three points"), `a crop of two points is refused (${refused})`);

// ---- a Vectorworks-cropped viewport reads the same before and after a save --------------------
// ---- Edit Crop with nothing drawn leaves the drawing as it was ---------------------------------
// beginCropEdit + finishCrop are what Edit Crop does on enter and leave (app.ts enterCrop, exitSymbol).
const bytes = (x: EditSession): string => Buffer.from(x.doc.toBytes()).toString("base64");
/** A new viewport has an empty crop object; take it away so the viewport has none (as a Vectorworks uncropped one has). */
function withoutCropObject(x: EditSession, vp: string): void {
  const group = x.doc.openCrop(vp);
  x.doc.openCrop(null);
  if (group) x.deleteObjects([group]);
  check(x.doc.openCrop(vp) === null, "the viewport has no crop object to start with");
  x.doc.openCrop(null);
}
/** Adds a shape to the viewport's crop object (the object is opened for the add, then closed). */
function addInCrop(x: EditSession, vp: string, shape: Parameters<EditSession["addObject"]>[1]): void {
  const crop = x.doc.openCrop(vp)!;
  x.addObject(crop, shape);
  x.doc.openCrop(null);
}

{
  const e = drawing("crop-empty.vwx");
  withoutCropObject(e.s, e.vp);
  const before = bytes(e.s);
  const depth = e.s.undoDepth;
  const redo = e.s.redoSteps().length;
  const dirty = e.s.dirty;
  const begin = beginCropEdit(e.s, e.vp);
  check(begin.made !== null && e.s.undoDepth === depth + 1, "entering a viewport with no crop puts its box there to reshape (one step)");
  check(corners(e.s.doc.viewport(e.vp)!.crop) === corners(CUT(100, 100, 200, 180)), "and that rectangle is the box the viewport was cropped to");
  const note = finishCrop(e.s, e.vp, begin);
  check(note === null, "leaving with nothing drawn gives no note");
  check(bytes(e.s) === before, "enter + leave with nothing drawn: the drawing's bytes are unchanged");
  check(e.s.undoDepth === depth, "and no undo step is left");
  check(e.s.redoSteps().length === redo, "and the redo steps are as they were");
  check(e.s.dirty === dirty, "and the unsaved state is as it was");
  check(e.s.doc.viewport(e.vp)!.crop === null, "the viewport is still uncropped");
}

{
  // a redo step made before the edit survives an enter + leave with nothing drawn
  const r = drawing("crop-redo.vwx");
  r.s.setViewportCrop(r.vp, RECT);
  r.s.undo();
  check(r.s.redoSteps().length === 1, "a crop taken back leaves one redo step");
  const before = bytes(r.s);
  const begin = beginCropEdit(r.s, r.vp);
  finishCrop(r.s, r.vp, begin);
  check(bytes(r.s) === before, "enter + leave with nothing drawn keeps the redo step's drawing unchanged");
  check(r.s.redoSteps().length === 1, "and the redo step is still there");
  r.s.redo();
  check(corners(r.s.doc.viewport(r.vp)!.crop) === corners(RECT), "and redo still brings the rectangle back");
}

{
  // the crop deleted inside the edit: the viewport is uncropped, and shows all of its drawing (4000 x 3000 at 1:50)
  const d = drawing("crop-deleted.vwx");
  withoutCropObject(d.s, d.vp);
  const before = bytes(d.s);
  const depth = d.s.undoDepth;
  d.s.setViewportCrop(d.vp, RECT);
  const begin = beginCropEdit(d.s, d.vp);
  check(begin.made === null, "a viewport with a crop opens on it");
  const crop2 = d.s.doc.openCrop(d.vp)!;
  d.s.deleteObjects(d.s.doc.objects(crop2).map((o) => o.id));
  d.s.doc.openCrop(null);
  const sheet = d.s.doc.object(d.vp)!.layerId;
  finishCrop(d.s, d.vp, begin, () => viewportDrawing(d.s.doc, sheet, d.vp));
  check(d.s.doc.viewport(d.vp)!.crop === null && cropBox(d.s, d.vp) === "110,110 190,170", `a crop deleted shows the whole drawing (${cropBox(d.s, d.vp)})`);
  check(d.s.undoDepth === depth + 2, "in one step");
  d.s.undo();
  check(corners(d.s.doc.viewport(d.vp)!.crop) === corners(RECT) && cropBox(d.s, d.vp) === "110,110 150,150", "undo brings the crop and its box back");
  d.s.undo();
  check(bytes(d.s) === before, "and undo again the drawing as it was");
}

{
  // a cropped viewport entered and left with nothing drawn: nothing changes
  const c = drawing("crop-cropped-empty.vwx");
  c.s.setViewportCrop(c.vp, RECT);
  const before = bytes(c.s);
  const depth = c.s.undoDepth;
  const begin = beginCropEdit(c.s, c.vp);
  check(begin.made === null, "a viewport that has a crop object is not given another");
  finishCrop(c.s, c.vp, begin);
  check(bytes(c.s) === before && c.s.undoDepth === depth, "enter + leave on a cropped viewport changes nothing");
  check(corners(c.s.doc.viewport(c.vp)!.crop) === corners(RECT), "and its crop is still the rectangle");
}

{
  // a shape drawn over the one Edit Crop put there: the crop is the drawn one, and the edit is one step
  const k = drawing("crop-kept.vwx");
  withoutCropObject(k.s, k.vp);
  const before = bytes(k.s);
  const begin = beginCropEdit(k.s, k.vp);
  addInCrop(k.s, k.vp, { kind: "polygon", points: TRIANGLE.map((p) => ({ x: p.x, y: p.y })), closed: true });
  const note = finishCrop(k.s, k.vp, begin);
  check(k.s.doc.viewport(k.vp)!.crop !== null, "a shape drawn stays as the crop");
  check(note === null, "one closed shape gives no note");
  check(cropContents(k.s, k.vp).count === 1, "and is all the crop object holds");
  k.s.undo();
  check(bytes(k.s) === before, "one undo takes the whole edit back");
}

{
  // two closed shapes drawn: the last one drawn stays, and the note says so
  const t = drawing("crop-two.vwx");
  withoutCropObject(t.s, t.vp);
  const begin = beginCropEdit(t.s, t.vp);
  addInCrop(t.s, t.vp, { kind: "rect", x0: 0, y0: 0, x1: 4, y1: 4 });
  addInCrop(t.s, t.vp, { kind: "polygon", points: TRIANGLE.map((p) => ({ x: p.x, y: p.y })), closed: true });
  const note = finishCrop(t.s, t.vp, begin);
  check(note === "A crop is one shape: the last closed one drawn is kept.", `two closed shapes: the note says the last one drawn is kept (${note})`);
  check(cropContents(t.s, t.vp).count === 1, "and one shape is left in the crop object");
}

// ---- clip (keep inside) on a viewport ---------------------------------------------------------

// the Clip tool's cutter for a viewport: a rectangle; Inclusion keeps what is inside it (clipViewportCrop)
{
  // an uncropped viewport (box 100..200 x 100..180): the cutter 150..250 x 120..160 leaves 150..200 x 120..160
  const c = drawing("clip-uncropped.vwx");
  withoutCropObject(c.s, c.vp);
  const depth = c.s.undoDepth;
  const r = clipViewportCrop(c.s, c.vp, CUT(150, 120, 250, 160));
  check(r.changed && r.note === null, "clip (keep inside) of an uncropped viewport changes it");
  check(corners(c.s.doc.viewport(c.vp)!.crop) === corners(CUT(150, 120, 200, 160)), `the crop is the box inside the cutter (${corners(c.s.doc.viewport(c.vp)!.crop)})`);
  check(c.s.undoDepth === depth + 1, "the clip is one undo step, the crop object's creation included");
  check(cropBox(c.s, c.vp) === s2({ x0: 150, y0: 120, x1: 200, y1: 160 }), "the box goes with the crop");
  const saved = openVwx(c.s.doc.toBytes(), "clip-uncropped.vwx");
  check(corners(saved.doc.viewport(c.vp)!.crop) === corners(CUT(150, 120, 200, 160)), "the clipped crop survives a save as .vwx");
  const blob2 = await rodeoBlob(c.s, "crop.rodeo");
  const opened2 = await readRodeoFile(new File([blob2 as BlobPart], "clip-uncropped.rodeo"), null);
  const rodeo2 = openVwx(new Uint8Array(await opened2.model.arrayBuffer()), "clip-uncropped.vwx");
  check(corners(rodeo2.doc.viewport(c.vp)!.crop) === corners(CUT(150, 120, 200, 160)), "and survives a save as .rodeo");
}

{
  // a cropped viewport (crop 110..150 square): the cutter 130..200 x 100..200 leaves 130..150 x 110..150
  const c = drawing("clip-cropped.vwx");
  c.s.setViewportCrop(c.vp, RECT);
  const depth = c.s.undoDepth;
  const r = clipViewportCrop(c.s, c.vp, CUT(130, 100, 200, 200));
  check(r.changed, "clip (keep inside) of a cropped viewport changes it");
  check(corners(c.s.doc.viewport(c.vp)!.crop) === corners(CUT(130, 110, 150, 150)), `the crop is the crop inside the cutter (${corners(c.s.doc.viewport(c.vp)!.crop)})`);
  check(c.s.undoDepth === depth + 1, "the clip is one undo step");
  c.s.undo();
  check(corners(c.s.doc.viewport(c.vp)!.crop) === corners(RECT), "undo brings the crop back as it was");
  c.s.redo();
  check(corners(c.s.doc.viewport(c.vp)!.crop) === corners(CUT(130, 110, 150, 150)), "redo applies the clip again");
}

{
  // a cutter that misses the crop changes nothing and says so
  const c = drawing("clip-miss.vwx");
  c.s.setViewportCrop(c.vp, RECT);
  const before = bytes(c.s);
  const depth = c.s.undoDepth;
  const r = clipViewportCrop(c.s, c.vp, CUT(300, 300, 400, 400));
  check(!r.changed && r.note === "The rectangle doesn't cross the viewport's crop.", `a cutter that misses changes nothing (${r.note})`);
  check(bytes(c.s) === before && c.s.undoDepth === depth, "and the drawing is as it was");
}

{
  // the saved .vwx of a clipped viewport reads the clipped crop back (the same save as the crop checks above)
  const c = drawing("clip-saved.vwx");
  withoutCropObject(c.s, c.vp);
  clipViewportCrop(c.s, c.vp, CUT(150, 120, 250, 160));
  const back = openVwx(c.s.doc.toBytes(), "clip-saved.vwx");
  check(corners(back.doc.viewport(c.vp)!.crop) === corners(c.s.doc.viewport(c.vp)!.crop), "a clipped viewport reads the same after a save and reopen");
}

// ---- the crop taken further out than the box ---------------------------------------------------
{
  // the crop object reshaped in Edit Crop, as the Select tool does it: the viewport shows out to the new outline
  const w = drawing("crop-wider.vwx");
  const begin = beginCropEdit(w.s, w.vp);
  w.s.doc.openCrop(w.vp);
  w.s.setGeometry(begin.made!, { kind: "rect", x0: 80 * 50, y0: 90 * 50, x1: 230 * 50, y1: 200 * 50 });
  check(finishCrop(w.s, w.vp, begin) === null, "a crop made bigger gives no note");
  w.s.doc.openCrop(null);
  const sheet = w.s.doc.object(w.vp)!.layerId;
  const clip = w.s.doc.viewports(sheet)[0].clip;
  check(s2(clip) === "80,90 230,200", `the viewport draws out to it (${s2(clip)})`);
  check(cropBox(w.s, w.vp) === "80,90 230,200", "and its box is the crop's");
  w.s.undo();
  check(w.s.doc.viewport(w.vp)!.crop === null && cropBox(w.s, w.vp) === "100,100 200,180", "one undo takes it back, box and all");
}

{
  // a file saved with a box smaller than its crop (Rodeo before 2026-12-21) draws all of the crop
  const f = drawing("crop-small-box.vwx");
  f.s.setViewportCrop(f.vp, RECT);
  f.s.setViewportBox(f.vp, { x0: 120, y0: 120, x1: 130, y1: 130 });
  const back = openVwx(f.s.doc.toBytes(), "crop-small-box.vwx");
  const clip = back.doc.viewports(back.doc.object(f.vp)!.layerId)[0].clip;
  check(s2(clip) === "110,110 150,150", `a box smaller than the crop doesn't cut it (${s2(clip)})`);
}

{
  // an annotation outside the crop: the box takes it in, so it shows, and the crop stays
  const n = drawing("crop-note.vwx");
  n.s.setViewportCrop(n.vp, RECT);
  const notes = n.s.doc.openAnnotations(n.vp)!;
  n.s.addObject(notes, { kind: "rect", x0: 160 * 50, y0: 100 * 50, x1: 170 * 50, y1: 105 * 50 });
  n.s.doc.openAnnotations(null);
  check(cropBox(n.s, n.vp) === "110,100 170,150", `the box takes in an annotation drawn outside the crop (${cropBox(n.s, n.vp)})`);
  check(corners(n.s.doc.viewport(n.vp)!.crop) === corners(RECT), "and the crop is as it was");
  n.s.setViewportCrop(n.vp, TRIANGLE);
  check(cropBox(n.s, n.vp) === "120,100 180,170", `a new crop's box keeps the annotation in (${cropBox(n.s, n.vp)})`);
}

{
  // a circle drawn as the crop: its outline crops
  const o = drawing("crop-circle.vwx");
  const begin = beginCropEdit(o.s, o.vp);
  addInCrop(o.s, o.vp, { kind: "arc", center: { x: 150 * 50, y: 140 * 50 }, radius: 20 * 50, startAngle: 0, sweepAngle: 360 });
  finishCrop(o.s, o.vp, begin);
  o.s.doc.openCrop(null);
  const ring = o.s.doc.viewport(o.vp)!.crop ?? [];
  check(ring.length > 40 && ring.every((p) => near(Math.hypot(p.x - 150, p.y - 140), 20)), `a circle crops to its outline (${ring.length} points)`);
}

{
  // the rectangle Edit Crop put there undone, then a shape drawn: the shape is the crop (one step, as the rectangle was)
  const u = drawing("crop-undone.vwx");
  u.s.setViewportCrop(u.vp, RECT);
  u.s.doc.openCrop(u.vp);
  u.s.deleteObjects(u.s.doc.objects(u.s.doc.openCrop(u.vp)!).map((o) => o.id));
  u.s.doc.openCrop(null);
  const begin = beginCropEdit(u.s, u.vp);
  u.s.undo();
  addInCrop(u.s, u.vp, { kind: "polygon", points: TRIANGLE.map((p) => ({ x: p.x * 50, y: p.y * 50 })), closed: true });
  finishCrop(u.s, u.vp, begin);
  u.s.doc.openCrop(null);
  check(corners(u.s.doc.viewport(u.vp)!.crop) === corners(TRIANGLE), "a shape drawn after undoing that rectangle is kept");
}

// ---- grips on the sheet ------------------------------------------------------------------------
{
  const g = drawing("crop-grips.vwx");
  const ring = cropRing(g.s.doc.viewport(g.vp)!);
  const grips = gripsOf(ring);
  const at = (kind: string, x: number, y: number) => grips.find((q) => q.kind === kind && near(q.at.x, x) && near(q.at.y, y))!;
  check(grips.length === 8, "an uncropped viewport's box has a grip on each corner and side");
  check(corners(dragGrip(ring, at("corner", 200, 180), { x: 220, y: 150 })) === corners(CUT(100, 100, 220, 150)), "a corner drags with the one across from it held");
  check(corners(dragGrip(ring, at("side", 150, 100), { x: 999, y: 120 })) === corners(CUT(100, 120, 200, 180)), "the bottom side moves up alone");
  check(corners(dragGrip(ring, at("side", 200, 140), { x: 170, y: 999 })) === corners(CUT(100, 100, 170, 180)), "the right side moves across alone");
  check(corners(dragGrip(ring, at("side", 150, 180), { x: 999, y: 190 })) === corners(CUT(100, 100, 200, 190)), "the top side moves up alone");
  check(corners(dragGrip(ring, at("side", 100, 140), { x: 90, y: 999 })) === corners(CUT(90, 100, 200, 180)), "the left side moves out alone");
  check(dragGrip(ring, at("side", 100, 140), { x: 200, y: 0 }) === null, "a side dragged onto the one across from it makes nothing");
  const tri = gripsOf(TRIANGLE);
  check(tri.length === 6 && dragGrip(TRIANGLE, tri[3], { x: 150, y: 90 })?.length === 4, "a polygon has a grip on each vertex and edge, and an edge's adds a vertex");
  check(corners(dragGrip(TRIANGLE, tri[2], { x: 150, y: 200 })) === corners([TRIANGLE[0], TRIANGLE[1], { x: 150, y: 200 }]), "a vertex moves alone");
  check(withoutVertex(TRIANGLE, tri[0]) === null, "a triangle keeps its three vertices");
}

// ---- Crop Visible ------------------------------------------------------------------------------
{
  const c = drawing("crop-visible.vwx");
  const sheet = c.s.doc.object(c.vp)!.layerId;
  check(!cropVisible(c.s.doc, c.vp) && cropFrames(c.s.doc, sheet).length === 0 && !hasViewportGraphics(c.s.doc), "a crop doesn't show until it is asked to");
  const depth = c.s.undoDepth;
  c.s.batch(() => setCropVisible(c.s, c.vp, true));
  const frame = cropFrames(c.s.doc, sheet)[0];
  check(cropVisible(c.s.doc, c.vp) && corners(frame?.shape?.points) === corners(CUT(100, 100, 200, 180)), "Crop Visible on a viewport with no crop draws its box");
  check(frame?.attrs?.fillPattern === 0 && c.s.undoDepth === depth + 1, "with no fill, in one step");
  const crop = c.s.doc.openCrop(c.vp)!;
  c.s.setAttributes([c.s.doc.objects(crop)[0].id], { lineWeight: 40 });
  c.s.doc.openCrop(null);
  c.s.setViewportCrop(c.vp, RECT);
  check(cropFrames(c.s.doc, sheet)[0]?.attrs?.lineWeight === 40, "a new crop keeps the line of the one it replaces");
  const cls = c.s.doc.classes()[0].index;
  c.s.batch(() => setGraphics(c.s, c.vp, new Map([[cls, { weight: 25 }]])));
  check(cropVisible(c.s.doc, c.vp) && graphicsOf(c.s.doc, c.vp).get(cls)?.weight === 25, "a class override leaves Crop Visible on");
  const back = openVwx(c.s.doc.toBytes(), "crop-visible.vwx").doc;
  check(cropVisible(back, c.vp) && corners(cropFrames(back, sheet)[0]?.shape?.points) === corners(RECT), "and both survive a save as .vwx");
  const withFrame = exportSvg(c.s.doc, [sheet]);
  c.s.batch(() => setCropVisible(c.s, c.vp, false));
  const without = exportSvg(c.s.doc, [sheet]);
  check(count(withFrame, "<path") + count(withFrame, "<polygon") === count(without, "<path") + count(without, "<polygon") + 1, "the SVG writer draws it: one more shape than with it off");
  check(!cropVisible(c.s.doc, c.vp) && graphicsOf(c.s.doc, c.vp).get(cls)?.weight === 25, "and turning it off leaves the class override");
}

const ROSETTA = process.env.ROSETTA_DIR;
if (ROSETTA) {
  const file = join(ROSETTA, "ix.mech.viewport-crop-annotation-visibility", "ix.mech.viewport-crop-annotation-visibility.v2023.vwx");
  const src = openVwx(new Uint8Array(readFileSync(file)), "ix.mech.viewport-crop-annotation-visibility.vwx");
  const id = (src.doc as unknown as { recs: Rec[] }).recs.find((r) => r.type === 122);
  const vid = id ? guidOf(id) : "";
  const before = src.doc.viewport(vid)!.crop;
  const [x0, y0, x1, y1] = before ? boxOfPts(before) : [0, 0, 0, 0];
  check(!!before && near(x0, 9.5) && near(y0, 6.75) && near(x1, 31.25) && near(y1, 22), `the sample's crop reads as its rectangle (${[x0, y0, x1, y1].join(", ")})`);
  const reread = openVwx(src.doc.toBytes(), "sample.vwx").doc.viewport(vid)!.crop;
  check(corners(reread) === corners(before), "and reads the same after a save");

  // the rectangle record: Rodeo's for the same corners, against the sample's, field by field
  const cropGroup = id!.children.find((g) => g.type === 11 && g.children.some((c) => c.type === 76 && Buffer.from(c.data.subarray(0x50, 0x54)).toString("latin1") === "porc"));
  const sampleRect = cropGroup?.children.find((c) => c.type === 3);
  const rodeoDraw = openVwx(blankDrawing("mm"), "rect.vwx");
  const design = rodeoDraw.createLayer("Structure", "design");
  rodeoDraw.addObject(design, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
  const sheet = rodeoDraw.createLayer("Sheet 1", "sheet");
  const none = rodeoDraw.doc.classes().find((c) => c.name === "None")!.index;
  const made = rodeoDraw.createViewport(sheet, {
    scale: src.doc.viewport(vid)!.scale,
    box: src.doc.viewport(vid)!.box,
    at: { x: 2000, y: 1500 },
    layers: [{ id: design, visibility: "visible" }],
    classes: [{ index: none, visibility: "visible" }],
  });
  const cropId = rodeoDraw.doc.openCrop(made)!;
  const shape = { kind: "rect" as const, x0: 9.5, y0: 6.75, x1: 31.25, y1: 22 };
  const [rid] = rodeoDraw.addObjects(cropId, [shape]);
  rodeoDraw.doc.openCrop(null);
  const ours = (rodeoDraw.doc as unknown as { recs: Rec[] }).recs.find((r) => guidOf(r) === rid);
  if (sampleRect && ours) {
    const a0 = sampleRect.data;
    const b0 = ours.data;
    // the fields that name the object or its place: GUID (0x38-0x47), addresses (0x26-0x2b, 0x2f), the order number in its container (0x1a)
    const naming = new Set<number>([0x1a, ...Array.from({ length: 6 }, (_, i) => 0x26 + i), 0x2f, ...Array.from({ length: 16 }, (_, i) => 0x38 + i)]);
    // flag bytes that differ and are not understood yet: 0x1f (0x41 in the sample, 0x40 from Rodeo), 0x54 (2 in the
    // sample's rectangles, 10 in Rodeo's, in every layer) and 0x62 (0x20 in the crop, 0 from Rodeo)
    const unknownFlags = new Set<number>([0x1f, 0x54, 0x62]);
    const differ: number[] = [];
    for (let o = 0; o < Math.max(a0.length, b0.length); o++) if (a0[o] !== b0[o]) differ.push(o);
    const unexplained = differ.filter((o) => !naming.has(o) && !unknownFlags.has(o));
    check(a0.length === b0.length, `the rectangle record has the sample's length (${b0.length} bytes)`);
    check(unexplained.length === 0, `Rodeo's rectangle matches the sample's except naming fields and the flags listed (${unexplained.length} other bytes differ)`);
    check(f64(a0, 0x68) === f64(b0, 0x68) && f64(a0, 0x70) === f64(b0, 0x70) && f64(a0, 0x78) === f64(b0, 0x78) && f64(a0, 0x80) === f64(b0, 0x80), "and its corners at +0x68 match");
    console.log(`     bytes that differ: ${differ.map((o) => "+0x" + o.toString(16)).join(" ")}`);
  } else {
    check(false, "the sample has a crop rectangle to compare with");
  }
} else {
  console.log("skip the rosetta checks (set ROSETTA_DIR to the vwx-rosetta files folder)");
}

console.log(`${checks} checks, ${failures} failed`);
if (failures) process.exit(1);
