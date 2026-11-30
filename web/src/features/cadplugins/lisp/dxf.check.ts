// Checks the DXF mapping (dxf.ts): colours, handles, the arc and ellipse conventions, MTEXT text, and the
// two directions of the entity lists (Rodeo to AutoCAD's list, and a list back to Rodeo's shape). Run from web/:
//   npx tsx src/features/cadplugins/lisp/dxf.check.ts

import { done, kit, ok, same } from "./checkKit.ts";
import { arcAngles, aciOf, cssOf, dxfToNew, ellipseAxes, enameFor, entToDxf, exactAci, handleFor, idForHandle, lookOf, parseCss, plainMtext, renameId, splitSub, subId, vertexDxf, isOldPolyline, lookupEnt } from "./dxf.ts";
import { readOne } from "./reader.ts";
import { Cons, LispError, toArray, type Val } from "./types.ts";

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;
const TAU = 2 * Math.PI;

/** An INT as a JavaScript number, so the checks compare plain numbers. */
const plain = (v: Val): Val => (typeof v === "bigint" ? Number(v) : v);

/** The value of group `code` in an entity list, or undefined. */
function grp(list: Val, code: number): Val | undefined {
  const c = toArray(list).find((p): p is Cons => p instanceof Cons && p.car === BigInt(code));
  return c === undefined ? undefined : plain(c.cdr);
}

/** Every value of group `code`, in order. */
function grps(list: Val, code: number): Val[] {
  return toArray(list)
    .filter((p): p is Cons => p instanceof Cons && p.car === BigInt(code))
    .map((p) => plain(p.cdr));
}

/** A point or a scalar group's numbers, as plain numbers. */
const nums = (v: Val | undefined): number[] => (v === undefined ? [] : v instanceof Cons ? toArray(v).map((x) => Number(x)) : [Number(v)]);

// ---- index colours -----------------------------------------------------------------------------

const STANDARD: readonly [number, string][] = [
  [1, "#ff0000"],
  [2, "#ffff00"],
  [3, "#00ff00"],
  [4, "#00ffff"],
  [5, "#0000ff"],
  [6, "#ff00ff"],
  [7, "#000000"],
  [8, "#414141"],
  [9, "#808080"],
];
for (const [i, css] of STANDARD) same(cssOf(i), css, `index colour ${i} is ${css}`);
for (const [i, css] of STANDARD) same(aciOf(css), i, `${css} is index colour ${i}`);
same(aciOf("#ffffff"), 7, "white is index 7 (the light-background black)");
same(aciOf("#FF0000"), 1, "colours are read in any case");
same(aciOf("#fe0000"), 1, "a colour near red is red");
same(aciOf("#f00"), 1, "three-digit colours are read");
same(parseCss("#abc")[0], 170, "three-digit colour expands each digit");
same(exactAci("#ff3f00"), 20, "an exact colour gives its index");
same(exactAci("#123456"), null, "a colour that is no index colour gives none");
same(exactAci("#ffffff"), 7, "white gives 7 exactly");
{
  // every index colour maps back to an index of the same colour (1 and 10 are both red, as in AutoCAD;
  // 255 is white, which reads as 7 by rule)
  let bad = -1;
  for (let i = 1; i <= 254; i++) if (cssOf(aciOf(cssOf(i))) !== cssOf(i) && bad < 0) bad = i;
  same(bad, -1, "every index colour 1 to 254 maps back to an index of the same colour");
  same(aciOf(cssOf(10)), 1, "index 10 is the same red as 1, and reads back as 1");
}
{
  let threw = false;
  try {
    cssOf(0);
  } catch (e) {
    threw = e instanceof LispError;
  }
  ok(threw, "colour 0 (ByBlock) has no colour");
  threw = false;
  try {
    cssOf(256);
  } catch (e) {
    threw = e instanceof LispError;
  }
  ok(threw, "colour 256 (ByLayer) has no colour");
}
same(cssOf(250), "#333333", "grey 250 is #333333");
same(cssOf(255), "#ffffff", "index 255 is white");

// ---- arcs and ellipses ---------------------------------------------------------------------------

{
  const a = arcAngles(10, 90);
  ok(near(a.start, (10 * Math.PI) / 180) && near(a.end, (100 * Math.PI) / 180), "a counter-clockwise arc keeps its start and end");
  const b = arcAngles(90, -90);
  ok(near(b.start, 0) && near(b.end, Math.PI / 2), "a clockwise sweep is written as the counter-clockwise arc AutoCAD has");
  const c = arcAngles(0, -180);
  ok(near(c.start, Math.PI) && near(c.end, 0), "a clockwise half turn runs from pi to 0");
  const d = arcAngles(350, 20);
  ok(near(d.start, (350 * Math.PI) / 180) && near(d.end, (10 * Math.PI) / 180), "an arc crossing zero keeps its angles in [0, 2pi)");
}
{
  const full = ellipseAxes(2, 1, 0, 360);
  ok(full.major[0] === 2 && full.major[1] === 0 && near(full.ratio, 0.5) && near(full.start, 0) && near(full.end, TAU), "a whole ellipse has its wide axis as major and parameters 0 to 2pi");
  const tall = ellipseAxes(1, 2, 0, 360);
  ok(tall.major[0] === 0 && tall.major[1] === 2 && near(tall.ratio, 0.5), "an ellipse taller than wide takes its height as the major axis");
  // Rodeo's point at parameter 90 degrees is (0, ry); AutoCAD's parameter for it, from the y major axis, is 0.
  const quarter = ellipseAxes(1, 2, 90, 90);
  ok(near(quarter.start, 0) && near(quarter.end, Math.PI / 2), "a quarter ellipse turns its parameters a quarter back for a tall one");
  const cw = ellipseAxes(2, 1, 0, -90);
  ok(near(cw.start, (270 * Math.PI) / 180) && near(cw.end, 0), "a clockwise ellipse sweep is written from its start, counter-clockwise");
}

// ---- handles ------------------------------------------------------------------------------------

{
  const k = kit();
  same(handleFor(k.it, "obj-a"), "1F0", "the first handle is 1F0");
  same(handleFor(k.it, "obj-b"), "1F1", "the next object gets the next handle");
  same(handleFor(k.it, "obj-a"), "1F0", "an object keeps its handle");
  same(idForHandle(k.it, "1f1"), "obj-b", "a handle finds its object (case-insensitive)");
  ok(idForHandle(k.it, "FFFF") === null, "an unknown handle finds nothing");
  const e1 = enameFor(k.it, "obj-a");
  ok(enameFor(k.it, "obj-a") === e1, "the same object gives the same Ename");
  renameId(k.it, "obj-a", "obj-z");
  same(handleFor(k.it, "obj-z"), "1F0", "a renamed object keeps its handle");
  same(e1.id, "obj-z", "a renamed object's Ename follows it");
  same(idForHandle(k.it, "1F0"), "obj-z", "the handle now names the new id");
  const sub = subId("obj-z", 3);
  same(sub, "obj-z#v3", "vertex ids are <owner>#v<n>");
  same(subId("obj-z", "seqend"), "obj-z#seqend", "SEQEND ids are <owner>#seqend");
  const parts = splitSub("obj-z#v3");
  ok(parts !== null && parts.base === "obj-z" && parts.part === 3, "a vertex id splits into its owner and index");
  ok(splitSub("obj-z") === null, "an object's own id is not a sub-entity");
}

// ---- MTEXT text ------------------------------------------------------------------------------------

same(plainMtext("Hi\\PYou"), "Hi\nYou", "\\P is a new paragraph");
same(plainMtext("{\\fArial|b1;Bold} text"), "Bold text", "font and style groups are dropped");
same(plainMtext("\\A1;Centre"), "Centre", "alignment codes are dropped");
same(plainMtext("A\\S1^2;B"), "A1/2B", "a stacked fraction reads as a slash");
same(plainMtext("50\\~%"), "50 %", "a non-breaking space is a space");
same(plainMtext("a\\\\b \\{x\\}"), "a\\b {x}", "escaped characters are kept");

// ---- Rodeo to DXF --------------------------------------------------------------------------------

{
  const k = kit();
  const id = k.doc.add({ kind: "line", a: [0, 0, 0], b: [10, 0, 0] }, { layer: "Walls", pen: "#ff0000" });
  const ent = k.doc.get(id);
  if (!ent) throw new Error("the line was not added");
  const L = entToDxf(k.it, ent);
  same(grp(L, 0) as string, "LINE", "a line is a LINE");
  same(grp(L, 8) as string, "Walls", "layer is group 8");
  same(grp(L, 62) as number, 1, "a red pen is colour 1");
  ok(grp(L, 420) === undefined, "an index colour has no true colour group");
  const b = nums(grp(L, 11));
  ok(near(b[0] ?? 0, 10) && near(b[1] ?? 0, 0), "the end point is group 11");
  ok(grp(L, 6) === undefined, "linetype is not written for a line");
  ok(grp(L, 210) !== undefined && nums(grp(L, 210)).join(",") === "0,0,1", "the extrusion is up (210)");
  ok(typeof grp(L, 5) === "string" && grp(L, 5) === handleFor(k.it, id), "group 5 is the handle");
  ok(grp(L, 330) === undefined, "a top-level object has no owner group");
  const e = grp(L, -1 as number);
  ok(e !== undefined && (e as { id?: string }).id === id, "group -1 is the Ename");
}
{
  const k = kit({ units: "ftin" });
  const id = k.doc.add({ kind: "line", a: [0, 0, 0], b: [304.8, 0, 0] });
  const L = entToDxf(k.it, k.doc.get(id) as never);
  ok(near(nums(grp(L, 11))[0] ?? 0, 12), "in feet and inches a 304.8 mm line is 12 units long");
}
{
  const k = kit();
  const id = k.doc.add({ kind: "circle", center: [5, 6, 0], radius: 250 }, { pen: "bylayer", layer: "Walls" });
  const L = entToDxf(k.it, k.doc.get(id) as never);
  same(grp(L, 0) as string, "CIRCLE", "a circle is a CIRCLE");
  same(nums(grp(L, 40))[0] ?? 0, 250, "radius is group 40");
  ok(grp(L, 62) === undefined, "a ByLayer colour gives no colour group");
  same(nums(grp(L, 10)).join(","), "5,6,0", "the centre is group 10");
}
{
  const k = kit();
  const id = k.doc.add({ kind: "arc", center: [0, 0, 0], radius: 100, start: 30, sweep: 90 });
  const L = entToDxf(k.it, k.doc.get(id) as never);
  same(grp(L, 0) as string, "ARC", "an arc is an ARC");
  ok(near(nums(grp(L, 50))[0] ?? 0, Math.PI / 6) && near(nums(grp(L, 51))[0] ?? 0, Math.PI / 6 + Math.PI / 2), "the arc's start and end are in radians");
}
{
  const k = kit();
  const id = k.doc.add({ kind: "polyline", points: [[0, 0, 0], [100, 0, 0], [100, 50, 0]], closed: true });
  const L = entToDxf(k.it, k.doc.get(id) as never);
  same(grp(L, 0) as string, "LWPOLYLINE", "a 2D polyline is an LWPOLYLINE");
  same(grp(L, 90) as number, 3, "vertex count is group 90");
  same(grp(L, 70) as number, 1, "closed is group 70 bit 1");
  same(grps(L, 10).length, 3, "one group 10 per vertex");
}
{
  const k = kit();
  const id = k.doc.add({ kind: "text", at: [10, 20, 0], text: "Hi", height: 25, angle: 90, hAlign: 2, vAlign: 3 });
  const L = entToDxf(k.it, k.doc.get(id) as never);
  same(grp(L, 0) as string, "TEXT", "text is TEXT");
  same(grp(L, 1) as string, "Hi", "the string is group 1");
  same(grp(L, 72) as number, 1, "centre is 72 = 1");
  same(grp(L, 73) as number, 2, "middle is 73 = 2");
  ok(near(nums(grp(L, 50))[0] ?? 0, Math.PI / 2), "rotation is in radians");
}
{
  const k = kit();
  const id = k.doc.add({ kind: "polyline", points: [[0, 0, 0], [0, 0, 100], [0, 100, 200]], closed: false });
  const ent = k.doc.get(id);
  if (!ent) throw new Error("no 3D polyline");
  const L = entToDxf(k.it, ent);
  same(grp(L, 0) as string, "POLYLINE", "a 3D polyline of three points is an old-style POLYLINE header");
  same(grp(L, 66) as number, 1, "vertices follow (66 = 1)");
  same(grp(L, 70) as number, 8, "open 3D polyline is 70 = 8");
  ok(isOldPolyline(ent), "the header is old-style");
  const v = vertexDxf(k.it, ent, 2);
  same(grp(v, 0) as string, "VERTEX", "a vertex is a VERTEX");
  same(nums(grp(v, 10)).join(","), "0,100,200", "a vertex has its point");
  same(grp(vertexDxf(k.it, ent, "seqend"), 0) as string, "SEQEND", "the end is a SEQEND");
}
{
  const k = kit();
  const id = k.doc.add({ kind: "polyline", points: [[0, 0, 0], [0, 0, 300]], closed: false });
  same(grp(entToDxf(k.it, k.doc.get(id) as never), 0) as string, "LINE", "a 3D line of two points is a LINE with z");
}
{
  const k = kit();
  const id = k.doc.add({ kind: "line", a: [0, 0, 0], b: [10, 0, 0] }, { pen: "#123456" });
  const L = entToDxf(k.it, k.doc.get(id) as never);
  same(grp(L, 420) as number, 0x123456, "a colour that is no index colour is written as true colour 420");
  ok(grp(L, 62) !== undefined, "and its nearest index colour is still given as 62");
  const w = k.doc.add({ kind: "line", a: [0, 0, 0], b: [10, 0, 0] }, { weight: 0.5 });
  const went = k.doc.get(w);
  if (!went) throw new Error("no weighted line");
  same(grp(entToDxf(k.it, went), 370), Math.round(went.weight * 100), "370 is the drawing's weight in hundredths of a millimetre");
  ok(near(went.weight, 0.5, 0.02), "the drawing keeps a 0.5 mm weight to the nearest 0.01 inch unit");
}

// ---- DXF to Rodeo --------------------------------------------------------------------------------

{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "LINE") (8 . "Walls") (10 0.0 0.0 0.0) (11 10.0 0.0) (62 . 1))'));
  ok(r.ent.kind === "line" && r.ent.b[0] === 10, "a LINE list is a line");
  same(r.look.layer as string, "Walls", "layer from group 8");
  same(r.look.pen as string, "#ff0000", "colour 1 is red");
}
{
  const k = kit({ units: "ftin" });
  const r = dxfToNew(k.it, readOne('((0 . "LINE") (10 0 0 0) (11 12 0 0))'));
  ok(r.ent.kind === "line" && near(r.ent.b[0], 304.8), "in feet and inches 12 units is 304.8 mm");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "ARC") (10 0 0 0) (40 . 100.0) (50 . 0.0) (51 . 3.14159265))'));
  ok(r.ent.kind === "arc" && near(r.ent.start ?? -1, 0, 1e-4) && near(r.ent.sweep ?? -1, 180, 1e-4), "an ARC from 0 to pi is 180 degrees from 0");
  const q = dxfToNew(k.it, readOne('((0 . "ARC") (10 0 0 0) (40 . 100.0) (50 . 4.71238898) (51 . 1.57079633))'));
  ok(q.ent.kind === "arc" && near(q.ent.sweep ?? -1, 180, 1e-4), "an ARC whose end is before its start sweeps the way round");
  const whole = dxfToNew(k.it, readOne('((0 . "ARC") (10 0 0 0) (40 . 100.0) (50 . 1.0) (51 . 1.0))'));
  ok(whole.ent.kind === "arc" && near(whole.ent.sweep ?? -1, 360, 1e-6), "an ARC whose start and end are the same angle is a whole turn");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "ELLIPSE") (10 0 0 0) (11 200 0 0) (40 . 0.5) (41 . 0.0) (42 . 3.14159265))'));
  ok(r.ent.kind === "ellipse" && near(r.ent.radius ?? -1, 200) && near(r.ent.radiusY ?? -1, 100) && near(r.ent.sweep ?? -1, 180, 1e-4), "an ELLIPSE's axes and parameters become Rodeo's");
  const full = dxfToNew(k.it, readOne('((0 . "ELLIPSE") (10 0 0 0) (11 100 0 0) (40 . 1.0) (41 . 0.0) (42 . 6.28318531))'));
  same(full.ent.kind === "ellipse" ? full.ent.sweep : -1, 360, "an ELLIPSE from 0 to 2pi is whole");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "LWPOLYLINE") (90 . 3) (70 . 1) (10 0.0 0.0) (42 . 0.5) (10 100.0 0.0) (10 100.0 100.0))'));
  ok(r.ent.kind === "polyline" && r.ent.points.length === 3 && r.ent.closed === true, "an LWPOLYLINE with its flag is a closed polyline");
  ok(r.ent.kind === "polyline" && r.ent.bulges?.[0] === 0.5 && r.ent.bulges?.[1] === 0, "a bulge in group 42 belongs to the vertex before it");
  const e = dxfToNew(k.it, readOne('((0 . "LWPOLYLINE") (38 . 500.0) (10 0.0 0.0) (10 1.0 1.0))'));
  ok(e.ent.kind === "polyline" && e.ent.points[0]?.[2] === 500, "an LWPOLYLINE elevation is the z of its points");
  ok(e.ent.kind === "polyline" && e.ent.closed === false, "no flag 70 means open");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "SOLID") (10 0.0 0.0) (11 100.0 0.0) (12 0.0 100.0) (13 100.0 100.0))'));
  ok(r.ent.kind === "polyline" && r.ent.points.length === 4 && r.ent.points[2]?.[0] === 100 && r.ent.points[2]?.[1] === 100, "SOLID's third and fourth corners are swapped");
  const t = dxfToNew(k.it, readOne('((0 . "3DFACE") (10 0.0 0.0) (11 100.0 0.0) (12 0.0 100.0) (13 0.0 100.0))'));
  ok(t.ent.kind === "polyline" && t.ent.points.length === 3, "a 3DFACE with its last corner repeated is a triangle");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "MTEXT") (10 0.0 0.0) (40 . 10.0) (1 . "end") (3 . "start ") (71 . 5))'));
  ok(r.ent.kind === "text" && r.ent.text === "start end", "MTEXT chunks in group 3 then group 1 are joined");
  ok(r.ent.kind === "text" && r.ent.hAlign === 2 && r.ent.vAlign === 3, "MTEXT attachment 5 is middle centre");
  const m = dxfToNew(k.it, readOne('((0 . "MTEXT") (10 0.0 0.0) (40 . 10.0) (1 . "A\\\\PB") (71 . 9))'));
  ok(m.ent.kind === "text" && m.ent.text === "A\nB" && m.ent.hAlign === 3 && m.ent.vAlign === 5, "MTEXT attachment 9 is bottom right, and \\P is a newline");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "TEXT") (10 0.0 0.0) (11 50.0 0.0) (40 . 5.0) (1 . "Hi") (72 . 1) (73 . 2))'));
  ok(r.ent.kind === "text" && r.ent.at[0] === 50 && r.ent.hAlign === 2 && r.ent.vAlign === 3, "a TEXT with justification takes its point from group 11");
  const plain = dxfToNew(k.it, readOne('((0 . "TEXT") (10 0.0 0.0) (11 50.0 0.0) (40 . 5.0) (1 . "Hi"))'));
  ok(plain.ent.kind === "text" && plain.ent.at[0] === 0, "a plain TEXT keeps group 10");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "SPLINE") (10 0.0 0.0) (10 10.0 0.0) (10 20.0 5.0))'));
  ok(r.ent.kind === "polyline" && r.ent.points.length === 3, "a SPLINE with control points is a polyline through them (partly)");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "LINE") (62 . 256) (370 . 25) (10 0 0 0) (11 5 5 0))'));
  same(r.look.pen as string, "bylayer", "colour 256 is ByLayer");
  same(r.look.weight as number, 0.25, "370 is in hundredths of a millimetre");
  const d = dxfToNew(k.it, readOne('((0 . "POINT") (10 1 2))'));
  ok(d.ent.kind === "point" && d.ent.at[2] === 0, "a point with two numbers has z 0");
  same(lookOf([]).pen as string, "bylayer", "no colour group is ByLayer");
  const k2 = dxfToNew(k.it, readOne('((0 . "LINE") (420 . 1193046) (10 0 0 0) (11 5 5 0))'));
  same(k2.look.pen as string, "#123456", "420 is a true colour");
}
{
  const k = kit();
  const r = dxfToNew(k.it, readOne('((0 . "LINE") (6 . "DASHED") (48 . 2.0) (39 . 5.0) (10 0 0 0) (11 5 5 0))'));
  ok(r.ent.kind === "line", "linetype, its scale and thickness are ignored without an error");
  const ex = dxfToNew(k.it, readOne('((0 . "LINE") (10 0 0 0) (11 5 5 0) (210 0.0 0.0 1.0))'));
  ok(ex.ent.kind === "line", "the usual extrusion direction is allowed");
  let msg = "";
  try {
    dxfToNew(k.it, readOne('((0 . "LINE") (10 0 0 0) (11 5 5 0) (210 0.0 0.0 -1.0))'));
  } catch (e) {
    msg = e instanceof Error ? e.message : "";
  }
  same(msg, "entmake: extrusion directions aren't supported yet", "other extrusion directions are refused");
  msg = "";
  try {
    dxfToNew(k.it, readOne('((0 . "HATCH") (10 0 0 0))'));
  } catch (e) {
    msg = e instanceof Error ? e.message : "";
  }
  same(msg, "entmake: HATCH isn't supported yet", "HATCH is refused by name");
  msg = "";
  try {
    dxfToNew(k.it, readOne('((0 . "INSERT") (2 . "NOPE") (10 0 0 0))'));
  } catch (e) {
    msg = e instanceof Error ? e.message : "";
  }
  same(msg, "entmake: no block named NOPE", "an INSERT of a block the drawing lacks is refused");
}
{
  const k = kit();
  const e = vertexDxf;
  ok(typeof e === "function", "vertexDxf is exported");
  const found = lookupEnt(k.it, "nothing-here");
  ok(found === null, "an id the drawing lacks has no entity");
  const id = k.doc.add({ kind: "line", a: [0, 0, 0], b: [10, 0, 0] });
  ok(lookupEnt(k.it, id) !== null, "a drawn line is found");
}

done("dxf");
