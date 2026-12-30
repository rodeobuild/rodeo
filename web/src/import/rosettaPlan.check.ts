// Checks the plan shape of an oval (type 4, geometry.ts decodeShape) under Node, and censuses the plan
// drawing of the public Vectorworks corpus against Vectorworks' own DWG export. Run from web/:
//   npx tsx src/import/rosettaPlan.check.ts
// Built in, with no file: an oval record laid out here at the offsets vwx-objects.md gives (the frame
// at +0x8c to +0xb4, the bounds at +0x68 to +0x80), read back as an arc, as a turned arc, and as a
// closed polygon.
// ROSETTA_DIR=<vwx-rosetta folder> also walks the sources that have a visible-only DWG (104 cases): each
// source is opened as a drawing, its drawn objects on the shown design layers are counted by class and
// their union of bounds is taken, and the same is done for the DWG's entities, read by Rodeo's own DWG
// reader. The census prints one row per file and a tally of why files differ. A file that differs does
// not fail the check; a file in AGREEING_FILES that stops agreeing does.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { MOVABLE, transformRecord, translateRecord } from "@rodeo.build/vwx/encode";
import { decodeShape } from "@rodeo.build/vwx/geometry";
import { Model } from "@rodeo.build/vwx/model";
import type { Rec } from "@rodeo.build/vwx/records";
import type { Shape } from "@rodeo.build/vwx/types";
import { parseDwg } from "@rodeo.build/dwg/read";
import { textIsFilled } from "@rodeo.build/vwx/vwxTextFill";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- an oval laid out by hand --------------------------------------------------------------------

const RECORD_SIZE = 188; // the planar.oval.asym record is 188 bytes

/** An oval record: frame origin o, unit x axis u, width w (along u) and height h (across it), in mm. */
function ovalRecord(o: { x: number; y: number }, u: { x: number; y: number }, w: number, h: number): Rec {
  const d = new Uint8Array(RECORD_SIZE);
  const dv = new DataView(d.buffer);
  const v = { x: -u.y, y: u.x };
  const corners = [0, 1, 2, 3].map((k) => ({
    x: o.x + (k === 1 || k === 2 ? w : 0) * u.x + (k >= 2 ? h : 0) * v.x,
    y: o.y + (k === 1 || k === 2 ? w : 0) * u.y + (k >= 2 ? h : 0) * v.y,
  }));
  // bounds: top (y1) at +0x68, left (x0) at +0x70, bottom (y0) at +0x78, right (x1) at +0x80
  dv.setFloat64(0x68, Math.max(...corners.map((c) => c.y)), true);
  dv.setFloat64(0x70, Math.min(...corners.map((c) => c.x)), true);
  dv.setFloat64(0x78, Math.min(...corners.map((c) => c.y)), true);
  dv.setFloat64(0x80, Math.max(...corners.map((c) => c.x)), true);
  // frame: origin (y, x) at +0x8c, u as (sin, cos) at +0x9c and +0xa4, width at +0xac, height at +0xb4
  dv.setFloat64(0x8c, o.y, true);
  dv.setFloat64(0x94, o.x, true);
  dv.setFloat64(0x9c, u.y, true);
  dv.setFloat64(0xa4, u.x, true);
  dv.setFloat64(0xac, w, true);
  dv.setFloat64(0xb4, h, true);
  return { type: 4, data: d, children: [], parent: undefined } as unknown as Rec;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

{
  // the planar.oval.asym oval: frame at (-31.75, 4.5), 41 across and 18.5 up, unturned
  const s = decodeShape(ovalRecord({ x: -31.75, y: 4.5 }, { x: 1, y: 0 }, 41, 18.5)) as Shape;
  check(s.kind === "arc" && s.center !== undefined, "an unturned oval is an arc record over its whole ellipse");
  check(!!s.center && near(s.center.x, -11.25) && near(s.center.y, 13.75), "its centre is the frame's centre (-11.25, 13.75)");
  check(near(s.rx ?? NaN, 20.5) && near(s.ry ?? NaN, 9.25), "its radii are half the frame's sides: 20.5 across, 9.25 up");
  check(s.startAngle === 0 && s.sweepAngle === 360, "it sweeps the whole ellipse");
  check(!!s.bbox && near(s.bbox.x0, -31.75) && near(s.bbox.x1, 9.25) && near(s.bbox.y0, 4.5) && near(s.bbox.y1, 23), "its bounds are the ellipse's: x -31.75 to 9.25, y 4.5 to 23");
}

{
  // a quarter-turned oval: the frame's width runs up the page, so the ellipse's x radius is the frame's half height
  const s = decodeShape(ovalRecord({ x: 50, y: 0 }, { x: 0, y: 1 }, 30, 10)) as Shape;
  check(s.kind === "arc" && near(s.rx ?? NaN, 5) && near(s.ry ?? NaN, 15), "a quarter-turned oval is an arc with its radii on x and y swapped");
  check(!!s.center && near(s.center.x, 45) && near(s.center.y, 15), "a quarter-turned oval is centred where its frame's centre is (45, 15)");
}

{
  // a turned oval (30 degrees): no arc turns, so it is a closed polygon on the ellipse
  const a = (30 * Math.PI) / 180;
  const u = { x: Math.cos(a), y: Math.sin(a) };
  const o = { x: 0, y: 0 };
  const s = decodeShape(ovalRecord(o, u, 30, 10)) as Shape;
  const c = { x: o.x + 15 * u.x - 5 * u.y, y: o.y + 15 * u.y + 5 * u.x };
  check(s.kind === "polygon" && s.closed && s.points.length === 96, "a turned oval is a closed polygon of 96 points");
  const onEllipse = s.points.every((p) => {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const along = (dx * u.x + dy * u.y) / 15;
    const across = (-dx * u.y + dy * u.x) / 5;
    return Math.abs(along * along + across * across - 1) < 1e-9;
  });
  check(onEllipse, "every point lies on the turned ellipse (centre and radii within 1e-9 of the frame's)");
  const xs = s.points.map((p) => p.x);
  const ys = s.points.map((p) => p.y);
  // the 96 points miss the extreme by at most one chord's sagitta: 15 mm (1 - cos(pi / 96)) = 0.008 mm
  check(!!s.bbox && Math.abs(s.bbox.x1 - Math.max(...xs)) < 0.01 && Math.abs(s.bbox.y1 - Math.max(...ys)) < 0.01, "its bounds reach the points' extremes to within one chord's sagitta (0.01 mm)");
}

{
  // bounds that don't read, as a 3D view can leave them: the frame is drawn all the same
  const view = ovalRecord({ x: 0, y: 0 }, { x: 1, y: 0 }, 10, 10);
  new DataView((view.data as Uint8Array).buffer).setFloat64(0x68, NaN, true);
  const s = decodeShape(view);
  check(!!s?.bbox && s.bbox.x1 - s.bbox.x0 === 10 && s.bbox.y1 - s.bbox.y0 === 10, "an oval whose bounds don't read is drawn from its frame");
  // and no width either: nothing to draw
  const bad = ovalRecord({ x: 0, y: 0 }, { x: 1, y: 0 }, NaN, 10);
  new DataView((bad.data as Uint8Array).buffer).setFloat64(0x68, NaN, true);
  check(decodeShape(bad) === null, "an oval whose frame doesn't read has no shape");
}

{
  // moved and turned as a rectangle is: its frame moves, so the ellipse goes with it
  check(MOVABLE.has(4), "an oval is among the types a move or a transform knows");
  const r = ovalRecord({ x: -31.75, y: 4.5 }, { x: 1, y: 0 }, 41, 18.5);
  const moved = (r.data as Uint8Array).slice();
  check(translateRecord(moved, 4, 10, -5), "an oval is moved");
  const m = decodeShape({ ...r, data: moved } as unknown as Rec) as Shape;
  check(!!m.center && near(m.center.x, -1.25) && near(m.center.y, 8.75) && near(m.rx ?? NaN, 20.5), "moved by (10, -5), its centre is (-1.25, 8.75) and its radii stay");
  // a quarter turn about the origin: (x, y) -> (-y, x)
  const turned = transformRecord(r.data as Uint8Array, 4, { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 });
  const t = turned && (decodeShape({ ...r, data: turned } as unknown as Rec) as Shape);
  check(!!t && t.kind === "arc" && !!t.center && near(t.center.x, -13.75) && near(t.center.y, -11.25) && near(t.rx ?? NaN, 9.25) && near(t.ry ?? NaN, 20.5), "turned a quarter about the origin, its centre is (-13.75, -11.25) with its radii swapped");
  // turned 30 degrees: its bounds are its frame's corners', as Vectorworks keeps a turned oval's
  const a = (30 * Math.PI) / 180;
  const k = transformRecord(r.data as Uint8Array, 4, { a: Math.cos(a), b: Math.sin(a), c: -Math.sin(a), d: Math.cos(a), e: 0, f: 0 });
  const dv = k && new DataView(k.buffer, k.byteOffset);
  const corners = [{ x: -31.75, y: 4.5 }, { x: 9.25, y: 4.5 }, { x: 9.25, y: 23 }, { x: -31.75, y: 23 }].map((p) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) }));
  check(!!dv && near(dv.getFloat64(0x68, true), Math.max(...corners.map((p) => p.y))) && near(dv.getFloat64(0x70, true), Math.min(...corners.map((p) => p.x))), "turned 30 degrees, its stored bounds are its frame's corners'");
}

// ---- the public corpus, when given --------------------------------------------------------------

/**
 * Files whose plan drawing agrees with the DWG's counts and bounds, as of 2026-12-07 (77 of 104). planar.arc.asym
 * left the list when SPLINEs came to be drawn to the curve (dxf.ts, nurbsPoints): its source holds the arc as
 * Vectorworks' own 65-point polygon (a 21 polyline), its DWG as a SPLINE, and the curve reaches 0.010 mm past the
 * polygon; it agreed while the spline was sampled at the polygon's own points. building.slab.profile and
 * resource.slab_style.named joined when a plug-in's path group was left out of the drawing (Model's unlistedPath);
 * building.site_model.points when an unfilled text's frame was no longer measured (rodeoCensus); building.space.rect
 * when a Space's kept boundaries and its ghps group were left out of the drawing too.
 */
const AGREEING_FILES: string[] = [
  "annotation.bitmap.asym", "annotation.text.asym", "annotation.viewport.elevation",
  "annotation.viewport.sheet", "building.column.free", "building.roof.two_edges", "building.site_model.points", "building.slab.profile", "building.space.rect",
  "building.stair.simple",
  "container.group.asym",
  "container.layer.design_elevated", "container.layer_link.design", "container.symbol.def_instance",
  "container.symbol.mirror_3d", "container.symbol.nested", "container.symbol.nested_3d", "control.blank.imperial", "control.blank.mm",
  "document.georeference.epsg", "document.origin.offset", "document.working_plane.tilted",
  "entertainment.lighting_device.single",
  "ix.mech.hybrid-2d-3d-class-override", "ix.mech.nested-reflected-elevated-hidden",
  "ix.mech.repeated-shared-distinct-metadata", "ix.mech.viewport-crop-annotation-visibility",
  "ix.planar.18e402f11398", "ix.planar.4c9fe9c05a47", "ix.planar.939badf6bd41", "ix.planar.acdd57e27bec",
  "ix.planar.b592862becd2", "ix.planar.b88144920570", "ix.planar.c16429abac1c", "ix.planar.d064e8d18eb2",
  "ix.spatial.156868e1946a", "ix.spatial.162f3d3ad09e", "ix.spatial.1a3ba3f36c82", "ix.spatial.479efd6c5e84",
  "ix.spatial.6a273393b8fa", "ix.spatial.6f0844765639", "ix.spatial.7f9b5bd253be", "ix.spatial.9f0fd0f5c94a",
  "ix.spatial.ac39b9ac7ebb", "ix.spatial.d26473bbb730", "landscape.plant.single",
  "nurbs.curve.cubic", "nurbs.from_conversion.extrude", "nurbs.loft.closed", "nurbs.surface.rational",
  "planar.line.asym", "planar.locus.asym", "planar.oval.asym", "planar.polygon.asym", "planar.rect.asym", "planar.rrect.asym",
  "resource.class.attributes", "resource.class.visibility", "resource.linetype.dashed", "resource.slab_style.named",
  "resource.text_style.applied", "solid.cone.asym",
  "solid.csg.add", "solid.csg.intersect", "solid.csg.subtract", "solid.generic.from_csg",
  "solid.hemisphere.tilted", "solid.shell.surface", "solid.sphere.offset", "spatial.extrude.asym",
  "spatial.light.point", "spatial.locus3d.asym", "spatial.mesh.from_group", "spatial.mesh.tetra",
  "spatial.mxtrd.asym", "spatial.poly3d.asym", "spatial.sweep.asym"
];
/** The oval cases: each must agree, because the oval is what this round drew. */
const OVAL_FILES = ["planar.oval.asym"];

type Tally = { lines: number; arcs: number; circles: number; text: number; fills: number };
type Box = { x0: number; y0: number; x1: number; y1: number };

const CLASSES: (keyof Tally)[] = ["lines", "arcs", "circles", "text", "fills"];

function growBox(b: Box | null, p: Box): Box {
  return b ? { x0: Math.min(b.x0, p.x0), y0: Math.min(b.y0, p.y0), x1: Math.max(b.x1, p.x1), y1: Math.max(b.y1, p.y1) } : { ...p };
}

function pointsBox(pts: { x: number; y: number }[]): Box | null {
  if (!pts.length) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** The class a Rodeo shape counts as: lines and polylines, arcs, circles and ellipses, text, or none. */
function classOfShape(s: Shape): keyof Tally | null {
  if (s.kind === "line" || s.kind === "polyline" || s.kind === "polygon" || s.kind === "rect") return "lines";
  if (s.kind === "arc") return Math.abs(s.sweepAngle ?? 360) >= 360 ? "circles" : "arcs";
  if (s.kind === "text") return "text";
  return null;
}

/** Rodeo's census of one source: the drawn objects on the shown design layers, symbol contents included. */
function rodeoCensus(model: Model): { counts: Tally; box: Box | null } {
  const counts: Tally = { lines: 0, arcs: 0, circles: 0, text: 0, fills: 0 };
  let box: Box | null = null;
  // a class that is hidden hides its objects; the DWG of the visible drawing leaves them out
  const hiddenClass = new Set(model.classes().filter((c) => c.visibility === "hidden").map((c) => c.index));
  for (const layer of model.layers()) {
    if (layer.kind !== "design" || layer.visibility !== "visible") continue;
    for (const obj of model.objects(layer.id)) {
      // symbol and group contents are listed with their placed shapes, as the DWG explodes them
      if (hiddenClass.has(obj.classIndex)) continue;
      if (!obj.shape || obj.kind === "symbol" || obj.kind === "group") continue;
      // a 3D object's plan outline: the DWG holds it as a solid or a mesh, not as entities
      if (obj.bounds || obj.wireframe) continue;
      // an oval (type 4) is an ellipse however it is drawn: a turned one is a 96-point polygon (geometry.ts),
      // where the DWG holds an ELLIPSE
      const cls = obj.type === 4 && obj.shape.closed ? "circles" : classOfShape(obj.shape);
      if (cls) counts[cls]++;
      // Vectorworks fills an open arc or polyline as if closed, so only a line (and text) has no fill
      const fillable = obj.shape.kind === "arc" || obj.shape.kind === "polyline" || obj.shape.kind === "polygon" || obj.shape.kind === "rect";
      // a text on a layer is filled with its fill (a WIPEOUT over its frame in the DWG; vwxTextFill.ts)
      const textFilled = obj.shape.kind === "text" && textIsFilled(obj.attrs?.fillPattern ?? 0, !!obj.parentId);
      const filled = (fillable || textFilled) && (obj.attrs?.fillPattern ?? 0) !== 0;
      if (filled) counts.fills++;
      // an unfilled text is counted, not measured: its frame here is the text's own box, where the DWG's
      // MTEXT gives a corner (at) and a height, which the DWG side doesn't measure, and a text at the
      // drawing's edge reaches past it by its width (building.site_model.points, by 237.554 mm); a filled
      // one is measured by its frame, which the DWG's WIPEOUT covers
      if (obj.shape.bbox && (obj.shape.kind !== "text" || filled) && (cls || filled)) box = growBox(box, obj.shape.bbox);
    }
  }
  return { counts, box };
}

/** The DWG's census: the same classes from its entities, in millimetres (its mmPerUnit scales them). */
function dwgCensus(dwg: ReturnType<typeof parseDwg>): { counts: Tally; box: Box | null; kinds: Map<string, number> } {
  const counts: Tally = { lines: 0, arcs: 0, circles: 0, text: 0, fills: 0 };
  const kinds = new Map<string, number>();
  const k = dwg.mmPerUnit ?? 1;
  let box: Box | null = null;
  for (const e of dwg.entities as unknown as { type: string; shape: Record<string, unknown> & { kind: string } }[]) {
    kinds.set(e.type, (kinds.get(e.type) ?? 0) + 1);
    const s = e.shape as Record<string, any>;
    let cls: keyof Tally | null = null;
    let eb: Box | null = null;
    if (e.type === "LINE" || e.type === "LWPOLYLINE" || e.type === "POLYLINE" || e.type === "SPLINE") {
      cls = "lines";
      // a LINE is read as its two ends, a and b; the others as points
      eb = pointsBox((s.points ?? (s.a && s.b ? [s.a, s.b] : [])) as { x: number; y: number }[]);
    } else if (e.type === "ARC" || e.type === "CIRCLE" || e.type === "ELLIPSE") {
      const c = s.center as { x: number; y: number } | undefined;
      const rx = Number(s.radius ?? s.rx ?? 0);
      const ry = Number(s.radiusY ?? s.ry ?? rx);
      const full = Math.abs(Number(s.sweepAngle ?? 360)) >= 360;
      cls = e.type === "ARC" || !full ? "arcs" : "circles";
      // an ELLIPSE is read as the points along it
      if (c) eb = { x0: c.x - rx, y0: c.y - ry, x1: c.x + rx, y1: c.y + ry };
      else eb = pointsBox((s.points ?? []) as { x: number; y: number }[]);
    } else if (e.type === "TEXT" || e.type === "MTEXT") {
      cls = "text";
      const p = (s.anchor ?? s.point ?? s.insertion) as { x: number; y: number } | undefined;
      if (p) eb = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    } else if (e.type === "WIPEOUT" || e.type === "HATCH" || e.type === "SOLID") {
      cls = "fills";
      const rings = (s.rings ?? []) as { x: number; y: number }[][];
      eb = rings.reduce<Box | null>((b, r) => (pointsBox(r) ? growBox(b, pointsBox(r)!) : b), null);
    }
    if (cls) counts[cls]++;
    if (eb) box = growBox(box, { x0: eb.x0 * k, y0: eb.y0 * k, x1: eb.x1 * k, y1: eb.y1 * k });
  }
  return { counts, box, kinds };
}

/** Why a source's plan drawing differs from its DWG: the classes whose counts differ, and the bounds if they do. */
function reasonsOf(r: { counts: Tally; box: Box | null }, d: { counts: Tally; box: Box | null }, tol: number): string[] {
  const out: string[] = [];
  for (const c of CLASSES) if (r.counts[c] !== d.counts[c]) out.push(`${c} ${r.counts[c]} vs ${d.counts[c]}`);
  if (!r.box !== !d.box) out.push("bounds on one side only");
  else if (r.box && d.box) {
    const diff = Math.max(Math.abs(r.box.x0 - d.box.x0), Math.abs(r.box.y0 - d.box.y0), Math.abs(r.box.x1 - d.box.x1), Math.abs(r.box.y1 - d.box.y1));
    if (diff > tol) out.push(`bounds off by ${diff.toFixed(3)} mm`);
  }
  return out;
}

const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  // the DWG stores doubles, and Rodeo reads the same numbers in millimetres: a 1 micrometre tolerance is
  // the only slack the census allows for the bounds
  const TOL = 1e-3;
  const filesDir = `${rosetta}/files`;
  const cases = readdirSync(filesDir).filter((c) => existsSync(`${filesDir}/${c}/${c}.visible-only.dwg`) && existsSync(`${filesDir}/${c}/${c}.v2023.vwx`));
  const tally = new Map<string, number>();
  const agreeing: string[] = [];
  const failingOval: string[] = [];
  console.log(`census: ${cases.length} sources with a visible-only DWG and a 2023 save`);
  for (const c of cases) {
    const dir = `${filesDir}/${c}`;
    let r: { counts: Tally; box: Box | null };
    let d: ReturnType<typeof dwgCensus>;
    try {
      const model = new Model(new Uint8Array(readFileSync(`${dir}/${c}.v2023.vwx`)), `${c}.v2023.vwx`);
      r = rodeoCensus(model);
      d = dwgCensus(parseDwg(new Uint8Array(readFileSync(`${dir}/${c}.visible-only.dwg`))));
    } catch (e) {
      const why = `could not read: ${(e as Error).message.slice(0, 60)}`;
      tally.set(why, (tally.get(why) ?? 0) + 1);
      console.log(`row ${c}: ${why}`);
      if (OVAL_FILES.includes(c)) failingOval.push(c);
      continue;
    }
    const reasons = reasonsOf(r, d, TOL);
    const fmt = (t: Tally) => CLASSES.map((k) => `${k}=${t[k]}`).join(" ");
    if (reasons.length === 0) agreeing.push(c);
    else for (const why of reasons) {
      const key = why.replace(/ \d+ vs \d+$/, "").replace(/ off by .*/, "");
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
    console.log(`row ${c}: ${reasons.length ? "differs" : "agrees"} | rodeo ${fmt(r.counts)} | dwg ${fmt(d.counts)}${reasons.length ? ` | ${reasons.join("; ")}` : ""}`);
    if (OVAL_FILES.includes(c) && reasons.length) failingOval.push(c);
  }
  console.log(`tally of differences (files per reason, worst first):`);
  for (const [why, n] of [...tally.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${why}`);
  console.log(`agreeing: ${agreeing.length} of ${cases.length}`);
  check(failingOval.length === 0, `rosetta: the oval files agree with their DWG${failingOval.length ? ` (${failingOval.join(", ")})` : ""}`);
  const lost = AGREEING_FILES.filter((f) => !agreeing.includes(f));
  check(lost.length === 0, `rosetta: every file in AGREEING_FILES still agrees${lost.length ? ` (lost: ${lost.join(", ")})` : ""}`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all rosettaPlan checks passed");
