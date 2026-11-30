// Checks of the extra commands (commands/extra.ts). Each case is a short AutoLISP program run in a fresh
// drawing; what it must leave is read back through kit.doc (object kinds, end points, layers, colours,
// counts) or is the text the command printed or the error it raised. Run from web/:
//   npx tsx src/features/cadplugins/lisp/builtins/commands/extra.check.ts

import type { Ent } from "../../../guestDoc.ts";
import { Ename } from "../../types.ts";
import { done, kit, ok, same } from "../../checkKit.ts";

const near = (got: number | undefined, want: number, what: string): void => ok(got !== undefined && Math.abs(got - want) < 1e-6, `${what}: got ${got}, want ${want}`);
const kinds = (ents: readonly Ent[], kind: string): Ent[] => ents.filter((e) => e.kind === kind);
const lines = (k: ReturnType<typeof kit>): Ent[] => kinds(k.doc.all(), "line");
/** The line's ends sorted by x, so a result does not depend on the order the pieces were drawn in. */
const span = (e: Ent): string => {
  const pts = [e.a ?? [0, 0, 0], e.b ?? [0, 0, 0]].sort((p, q) => (p[0] ?? 0) - (q[0] ?? 0));
  return pts.map((p) => `${(p[0] ?? 0).toFixed(3)},${(p[1] ?? 0).toFixed(3)}`).join("-");
};
const spans = (k: ReturnType<typeof kit>): string[] => lines(k).map(span).sort();
/** A line drawn in the program's drawing, its name kept for later use. */
const draw = async (k: ReturnType<typeof kit>, from: string, to: string, name: string): Promise<void> => {
  await k.run(`(command "line" "${from}" "${to}" "")`);
  await k.run(`(setq ${name} (entlast))`);
};
const cutter = (name: string): string => `(ssadd ${name} (ssadd))`;

// ---- BREAK ----------------------------------------------------------------------------------------------

{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "break" e1 "3,0" "7,0")');
  same(lines(k).length, 2, "BREAK: a line broken between two points makes two lines");
  same(spans(k).join(" "), "0.000,0.000-3.000,0.000 7.000,0.000-10.000,0.000", "BREAK: the two pieces end at the break points");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "break" e1 "f" "3,0" "7,0")');
  same(spans(k).join(" "), "0.000,0.000-3.000,0.000 7.000,0.000-10.000,0.000", "BREAK: F then the two points gives the same break");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "break" e1 "5,0" "")');
  same(spans(k).join(" "), "0.000,0.000-5.000,0.000 5.000,0.000-10.000,0.000", "BREAK: Enter for the second point splits at the first");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "break" e1 "0,0" "4,0")');
  same(spans(k).join(" "), "4.000,0.000-10.000,0.000", "BREAK: from the end removes the piece at that end");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "break" e1 "2,0" "12,0")');
  same(spans(k).join(" "), "0.000,0.000-2.000,0.000", "BREAK: a second point past the end is held to the line");
}
{
  const k = kit();
  await k.run('(command "circle" "0,0" "5")');
  await k.run("(setq c1 (entlast))");
  await k.run('(command "break" c1 "5,0" "0,5")');
  const a = kinds(k.doc.all(), "arc");
  same(kinds(k.doc.all(), "circle").length, 0, "BREAK: a circle broken becomes an arc (no circle left)");
  same(a.length, 1, "BREAK: one arc is left");
  near(a[0]?.start, 90, "BREAK: the arc starts at the second point");
  near(a[0]?.sweep, 270, "BREAK: and goes round to the first");
}
{
  const k = kit();
  await k.run('(command "circle" "0,0" "5")');
  await k.run("(setq c1 (entlast))");
  await k.run('(command "break" c1 "5,0" "0,5")');
  await k.run("(setq a1 (entlast))");
  await k.run('(command "break" a1 "-5,0" "0,-5")');
  const a = kinds(k.doc.all(), "arc");
  same(a.length, 2, "BREAK: an arc broken in two makes two arcs");
  const starts = a.map((x) => Math.round(x.start ?? -1)).sort((p, q) => p - q);
  same(starts.join(","), "90,270", "BREAK: the two arcs start at 90 and 270");
}
{
  const k = kit();
  await k.run('(command "pline" "0,0" "5,0" "5,5" "")');
  const r = await k.run('(command "break" (entlast) "1,0" "2,0")');
  ok(r.includes("isn't supported yet"), "BREAK: a polyline says it is not supported yet");
}

// ---- TRIM ------------------------------------------------------------------------------------------------

{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await draw(k, "4,-5", "4,5", "e2");
  await k.run(`(command "trim" ${cutter("e2")} "" (list e1 '(7 0 0)) "")`);
  same(spans(k).includes("0.000,0.000-4.000,0.000"), true, "TRIM: the side with the pick goes back to the edge");
  same(lines(k).length, 2, "TRIM: the edge line and the trimmed line remain");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await draw(k, "4,-5", "4,5", "e2");
  await k.run(`(command "trim" ${cutter("e2")} "" (list e1 '(1 0 0)) "")`);
  same(spans(k).includes("4.000,0.000-10.000,0.000"), true, "TRIM: the other side goes when picked there");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await draw(k, "4,-5", "4,-1", "e2");
  await k.run(`(command "trim" ${cutter("e2")} "" (list e1 '(7 0 0)) "")`);
  same(spans(k).includes("0.000,0.000-10.000,0.000"), true, "TRIM: an edge that does not reach the line changes nothing");
}
{
  const k = kit();
  await k.run('(command "circle" "5,0" "2")');
  await k.run("(setq c1 (entlast))");
  await draw(k, "0,0", "10,0", "e1");
  await k.run(`(command "trim" ${cutter("c1")} "" (list e1 '(5 0 0)) "")`);
  same(spans(k).join(" "), "0.000,0.000-3.000,0.000 7.000,0.000-10.000,0.000", "TRIM: a circle as the edge removes the middle between its crossings");
}
{
  const k = kit();
  await k.run('(command "circle" "5,0" "2")');
  await k.run("(setq c1 (entlast))");
  await draw(k, "0,0", "10,0", "e1");
  await k.run(`(command "trim" ${cutter("c1")} "" (list e1 '(1 0 0)) "")`);
  same(spans(k).join(" "), "3.000,0.000-10.000,0.000", "TRIM: the end piece past the first crossing goes");
}
{
  // a polyline's segments are cutting edges
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "pline" "4,-5" "4,5" "")');
  await k.run("(setq pl (entlast))");
  await k.run(`(command "trim" (ssadd pl (ssadd)) "" (list e1 '(7 0 0)) "")`);
  same(spans(k).includes("0.000,0.000-4.000,0.000"), true, "TRIM: a polyline's segment is a cutting edge");
}
{
  // a polyline as the object to trim is not supported yet
  const k = kit();
  await k.run('(command "pline" "0,0" "5,0" "5,5" "")');
  await k.run("(setq pl (entlast))");
  await draw(k, "4,-5", "4,5", "e2");
  const r = await k.run(`(command "trim" (ssadd e2 (ssadd)) "" (list pl '(1 0 0)) "")`);
  ok(r.includes("isn't supported yet"), "TRIM: a polyline as the object to trim says it is not supported yet");
}

// ---- EXTEND ---------------------------------------------------------------------------------------------------

{
  const k = kit();
  await draw(k, "0,0", "4,0", "e1");
  await draw(k, "10,-5", "10,5", "e2");
  await k.run(`(command "extend" ${cutter("e2")} "" (list e1 '(3.9 0 0)) "")`);
  same(spans(k).includes("0.000,0.000-10.000,0.000"), true, "EXTEND: the end nearer the pick runs to the edge");
}
{
  const k = kit();
  await draw(k, "0,0", "4,0", "e1");
  await draw(k, "-3,-5", "-3,5", "e2");
  await k.run(`(command "extend" ${cutter("e2")} "" (list e1 '(0.1 0 0)) "")`);
  same(spans(k).includes("-3.000,0.000-4.000,0.000"), true, "EXTEND: the start runs back to the edge when picked there");
}
{
  const k = kit();
  await draw(k, "0,0", "4,0", "e1");
  await draw(k, "10,-5", "10,-1", "e2");
  await k.run(`(command "extend" ${cutter("e2")} "" (list e1 '(3.9 0 0)) "")`);
  same(spans(k).includes("0.000,0.000-4.000,0.000"), true, "EXTEND: no edge past the end leaves it as it is");
}

// ---- LENGTHEN -------------------------------------------------------------------------------------------------

{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"lengthen\" \"de\" 5 (list e1 '(10 0 0)) \"\")");
  near(lines(k)[0]?.b?.[0], 15, "LENGTHEN DE: the end nearer the pick moves out by the delta");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"lengthen\" \"p\" 200 (list e1 '(10 0 0)) \"\")");
  near(lines(k)[0]?.b?.[0], 20, "LENGTHEN P: a percentage of the length");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"lengthen\" \"t\" 4 (list e1 '(10 0 0)) \"\")");
  near(lines(k)[0]?.b?.[0], 4, "LENGTHEN T: the total length, from the picked end");
  near(lines(k)[0]?.a?.[0], 0, "LENGTHEN T: the other end stays");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"lengthen\" \"de\" -5 (list e1 '(10 0 0)) \"\")");
  near(lines(k)[0]?.b?.[0], 5, "LENGTHEN DE with a negative delta shortens it");
}
{
  const k = kit();
  const r = await k.run('(command "lengthen" "dy")');
  ok(r.includes("isn't supported yet"), "LENGTHEN DYnamic says it is not supported yet");
}
{
  const k = kit();
  await k.run('(command "circle" "0,0" "5")');
  await k.run("(setq c1 (entlast))");
  await k.run('(command "break" c1 "5,0" "0,5")');
  const a0 = kinds(k.doc.all(), "arc")[0];
  near(a0?.sweep, 270, "LENGTHEN: arc starts with a sweep of 270");
  await k.run("(setq a1 (entlast))");
  await k.run("(command \"lengthen\" \"de\" 5 (list a1 '(5 0.1 0)) \"\")");
  const a1 = kinds(k.doc.all(), "arc")[0];
  near(a1?.sweep, 270 + (5 / 5) / (Math.PI / 180), "LENGTHEN: an arc's end moves by the delta along the arc");
}

// ---- STRETCH --------------------------------------------------------------------------------------------------

{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await draw(k, "20,0", "30,0", "e2");
  await k.run(`(command "stretch" "c" '(-1 -1 0) '(5 1 0) "" '(0 0 0) '(0 5 0))`);
  same(spans(k).includes("0.000,0.000-10.000,0.000"), false, "STRETCH: the line crossing the window moved its end");
  ok(spans(k).some((s) => s.startsWith("0.000,5.000")), "STRETCH: the end inside the window went up by the displacement");
  same(spans(k).includes("20.000,0.000-30.000,0.000"), true, "STRETCH: a line outside the window stays");
}
{
  const k = kit();
  await draw(k, "0,0", "2,0", "e1");
  await k.run(`(command "stretch" "c" '(-1 -1 0) '(5 1 0) "" '(0 0 0) '(0 5 0))`);
  same(spans(k).includes("0.000,5.000-2.000,5.000"), true, "STRETCH: a line wholly inside the window moves whole");
}
{
  const k = kit();
  await draw(k, "20,0", "30,0", "e2");
  await k.run(`(command "stretch" "c" '(-1 -1 0) '(5 1 0) "" '(0 0 0) '(0 5 0))`);
  same(spans(k).includes("20.000,0.000-30.000,0.000"), true, "STRETCH: nothing in the window, nothing moves");
}
{
  const k = kit();
  await draw(k, "20,0", "30,0", "e2");
  await k.run("(command \"stretch\" e2 \"\" '(0 0 0) '(3 0 0))");
  same(spans(k).includes("23.000,0.000-33.000,0.000"), true, "STRETCH: a picked object moves whole by the displacement");
}

// ---- ALIGN ----------------------------------------------------------------------------------------------------

{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"align\" e1 \"\" '(0 0 0) '(5 5 0) '(10 0 0) '(5 15 0) \"\" \"n\")");
  same(spans(k).join(" "), "5.000,5.000-5.000,15.000", "ALIGN: the object moves and turns so its two points meet the destinations");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"align\" e1 \"\" '(0 0 0) '(5 5 0) '(10 0 0) '(5 25 0) \"\" \"y\")");
  same(spans(k).join(" "), "5.000,5.000-5.000,25.000", "ALIGN with scale: the length follows the destination distance");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  const r = await k.run("(command \"align\" e1 \"\" '(0 0 0) '(5 5 0) '(10 0 0) '(5 15 0) '(0 1 0) \"\")");
  ok(r.includes("isn't supported yet"), "ALIGN: a third pair says the 3D form is not supported");
}

// ---- DIVIDE and MEASURE ----------------------------------------------------------------------------------------

const pointsOf = (k: ReturnType<typeof kit>): Ent[] => kinds(k.doc.all(), "point");
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"divide\" e1 5)");
  const ps = pointsOf(k).map((p) => p.at?.[0] ?? -1).sort((a, b) => a - b);
  same(ps.length, 4, "DIVIDE: five segments make four points");
  near(ps[0], 2, "DIVIDE: first point at 2");
  near(ps[3], 8, "DIVIDE: last point at 8");
}
{
  const k = kit();
  await k.run('(command "circle" "0,0" "5")');
  await k.run("(setq c1 (entlast))");
  await k.run("(command \"divide\" c1 4)");
  const ps = pointsOf(k);
  same(ps.length, 4, "DIVIDE: a circle divided in four makes four points");
  ok(ps.some((p) => Math.abs((p.at?.[0] ?? 9) - 5) < 1e-6 && Math.abs((p.at?.[1] ?? 9)) < 1e-6), "DIVIDE: one point is at the circle's start (5,0)");
  ok(ps.some((p) => Math.abs((p.at?.[0] ?? 9)) < 1e-6 && Math.abs((p.at?.[1] ?? 0) - 5) < 1e-6), "DIVIDE: one point is a quarter round (0,5)");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"divide\" e1 1)");
  same(pointsOf(k).length, 0, "DIVIDE: one segment makes no points");
}
{
  const k = kit();
  await k.run('(command "pline" "0,0" "10,0" "10,10" "")');
  await k.run("(command \"divide\" (entlast) 4)");
  const ps = pointsOf(k).map((p) => `${(p.at?.[0] ?? 0).toFixed(1)},${(p.at?.[1] ?? 0).toFixed(1)}`).sort();
  same(ps.join(" "), "10.0,0.0 10.0,5.0 5.0,0.0", "DIVIDE: a polyline is divided by its length (20 into four)");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"measure\" e1 3)");
  const ps = pointsOf(k).map((p) => p.at?.[0] ?? -1).sort((a, b) => a - b);
  same(ps.length, 3, "MEASURE: every 3 along 10 gives 3 points (3, 6, 9)");
  near(ps[2], 9, "MEASURE: the last at 9");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"measure\" e1 5)");
  same(pointsOf(k).length, 1, "MEASURE: a length that divides the line exactly puts no point at the end");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run("(command \"measure\" e1 4)");
  same(pointsOf(k).length, 2, "MEASURE: every 4 along 10 gives 2 points (4, 8)");
}

// ---- 3DMESH, DOUGHNUT, TRACE --------------------------------------------------------------------------------

{
  const k = kit();
  await k.run('(command "3dmesh" 3 2 "0,0,0" "0,1,0" "1,0,0" "1,1,0" "2,0,0" "2,1,0")');
  same(k.doc.all().length, 1, "3DMESH: a 3 by 2 mesh is one object");
  const r = await k.run('(command "3dmesh" 1 2)');
  ok(r.includes("2 or more"), "3DMESH: a size under 2 is refused");
}
{
  const k = kit();
  await k.run('(command "doughnut" 1 2 "5,5" "")');
  same(k.doc.all().length, 1, "DOUGHNUT: one centre makes one doughnut object");
  await k.run('(command "doughnut" 1 2 "9,9" "")');
  same(k.doc.all().length, 2, "DOUGHNUT: a second centre makes a second object");
}
{
  const k = kit();
  await k.run('(command "trace" 2 "0,0" "10,0" "10,5" "")');
  same(k.doc.all().length, 2, "TRACE: two segments make two bands");
}

// ---- text --------------------------------------------------------------------------------------------------

{
  const k = kit();
  const id = k.doc.add({ kind: "text", at: [0, 0, 0], text: "old", height: 2 }, {});
  await k.run(`(command "ddedit" (cons (entlast) '(0 0 0)) "new text")`);
  same(k.doc.get(id)?.text, "new text", "DDEDIT: the text is replaced by the one given");
}
{
  const k = kit();
  await draw(k, "0,0", "1,0", "e1");
  const r = await k.run('(command "ddedit" e1 "x")');
  ok(r.includes("no text"), "DDEDIT: a line has no text to edit");
}
{
  const k = kit();
  k.doc.add({ kind: "text", at: [0, 0, 0], text: "t", height: 2 }, {});
  await k.run('(command "scaletext" (entlast) "" 3)');
  const t = kinds(k.doc.all(), "text");
  same(t.length, 1, "SCALETEXT: the text is still one object");
  near(t[0]?.height, 6, "SCALETEXT: its height is multiplied by the factor");
}
{
  const k = kit();
  k.doc.add({ kind: "text", at: [0, 0, 0], text: "t", height: 2 }, {});
  await k.run('(command "scaletext" (entlast) \'(10 0 0) 2)');
  near(kinds(k.doc.all(), "text")[0]?.at?.[0], -10, "SCALETEXT: the text moves away from the base point by the factor");
}
{
  const k = kit();
  k.doc.add({ kind: "text", at: [0, 0, 0], text: "t", height: 2 }, {});
  await k.run('(command "justifytext" (entlast) "Center")');
  same(kinds(k.doc.all(), "text")[0]?.hAlign, 2, "JUSTIFYTEXT: centre horizontally");
  same(kinds(k.doc.all(), "text")[0]?.vAlign, 4, "JUSTIFYTEXT: on the baseline");
}

// ---- layers ---------------------------------------------------------------------------------------------------

/** Two lines on two classes, A and B, for the layer commands. */
async function twoLayers(): Promise<ReturnType<typeof kit>> {
  const k = kit();
  k.doc.ensureLayer("A");
  k.doc.ensureLayer("B");
  const a = k.doc.add({ kind: "line", a: [0, 0, 0], b: [1, 0, 0] }, { layer: "A" });
  const b = k.doc.add({ kind: "line", a: [0, 5, 0], b: [1, 5, 0] }, { layer: "B" });
  k.it.set("E1", new Ename(a));
  k.it.set("E2", new Ename(b));
  return k;
}
{
  const k = await twoLayers();
  await k.run("(command \"laymcur\" e1)");
  same(k.doc.currentLayer(), "A", "LAYMCUR: the object's layer becomes current");
}
{
  const k = await twoLayers();
  await k.run('(command "layiso" e1 "")');
  same(k.doc.layer("B")?.visible, false, "LAYISO: the other layer is hidden");
  same(k.doc.layer("A")?.visible, true, "LAYISO: the picked layer stays shown");
  await k.run('(command "layuniso")');
  same(k.doc.layer("B")?.visible, true, "LAYUNISO: the hidden layer shows again");
}
{
  const k = await twoLayers();
  await k.run('(command "layoff" e1 "")');
  same(k.doc.layer("A")?.visible, false, "LAYOFF: the object's layer is hidden");
  same(k.doc.layer("B")?.visible, true, "LAYOFF: another layer stays shown");
  await k.run('(command "layon" "")');
  same(k.doc.layer("A")?.visible, true, "LAYON with nothing picked turns every layer on");
}
{
  const k = await twoLayers();
  await k.run('(command "layfrz" e2 "")');
  same(k.doc.layer("B")?.visible, false, "LAYFRZ: the layer of the object is hidden (frozen)");
  await k.run('(command "laythw" e2 "")');
  same(k.doc.layer("B")?.visible, true, "LAYTHW with an object shows its layer again");
}
{
  const k = await twoLayers();
  await k.run('(command "laylck" e1 "")');
  await k.run('(command "layulk" e1 "")');
  same(k.doc.layer("A")?.visible, true, "LAYLCK and LAYULK take their picks and change no visibility");
}

// ---- properties -------------------------------------------------------------------------------------------------

{
  const k = await twoLayers();
  const [src, dst] = k.doc.all();
  k.doc.setLook([src?.id ?? ""], { pen: "#ff0000" });
  await k.run('(command "matchprop" e1 e2 "")');
  const after = k.doc.get(dst?.id ?? "");
  same(after?.layer, "A", "MATCHPROP: the destination takes the source's layer");
  same(after?.pen, "#ff0000", "MATCHPROP: and its colour");
}
{
  const k = await twoLayers();
  await k.run('(command "properties" e1 "")');
  same(k.doc.all().length, 2, "PROPERTIES takes the objects and changes nothing");
}
{
  const k = await twoLayers();
  const a = k.doc.all()[0];
  k.doc.setLook([a?.id ?? ""], { pen: "#ff0000" });
  await k.run('(command "setbylayer" e1 "")');
  same(k.doc.get(a?.id ?? "")?.penByLayer, true, "SETBYLAYER: the colour goes back to the layer's");
}

// ---- clipboard ----------------------------------------------------------------------------------------------------

{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "copyclip" e1 "")');
  await k.run('(command "pasteclip" "20,20")');
  same(lines(k).length, 2, "COPYCLIP and PASTECLIP: a copy is pasted");
  same(spans(k).includes("20.000,20.000-30.000,20.000"), true, "PASTECLIP: the copy lands at the insertion point, base at the origin");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "copybase" "5,0" e1 "")');
  await k.run('(command "pasteclip" "20,0")');
  same(spans(k).includes("15.000,0.000-25.000,0.000"), true, "COPYBASE: the base point is where the paste is measured from");
}
{
  const k = kit();
  await draw(k, "0,0", "10,0", "e1");
  await k.run('(command "cutclip" e1 "")');
  same(lines(k).length, 0, "CUTCLIP removes the object");
  await k.run('(command "pasteclip" "0,10")');
  same(spans(k).includes("0.000,10.000-10.000,10.000"), true, "CUTCLIP: and the cut object pastes back");
}
{
  const k = kit();
  await k.run('(command "pasteclip" "0,0")');
  same(lines(k).length, 0, "PASTECLIP with nothing copied pastes nothing");
}

// ---- settings and sysvars ----------------------------------------------------------------------------------------

{
  const k = kit();
  await k.run('(command "osmode" 5)');
  same(await k.run("(getvar \"osmode\")"), "5", "OSMODE: the command sets the variable");
}
{
  const k = kit();
  await k.run('(command "blipmode" "off")');
  same(await k.run('(getvar "blipmode")'), "0", "BLIPMODE off sets the variable to 0");
  await k.run('(command "fill" "on")');
  same(await k.run('(getvar "fillmode")'), "1", "FILL on sets FILLMODE to 1");
  await k.run('(command "qtext" "on")');
  same(await k.run('(getvar "qtextmode")'), "1", "QTEXT on sets QTEXTMODE to 1");
}
{
  const k = kit();
  await k.run('(command "tilemode" 0)');
  same(await k.run('(getvar "tilemode")'), "0", "TILEMODE takes a number");
}
{
  const k = kit();
  await k.run('(command "plan" "w")');
  same(k.doc.all().length, 0, "PLAN takes its option and draws nothing");
  same(await k.run('(command "view" "s" "v1" "")'), "nil", "VIEW saves a named view in memory without error");
}

// ---- file, document and display commands that do nothing here ---------------------------------------------------------

for (const cmd of ["plot", "new", "quit", "export", "audit", "xref", "image", "dxfout", "publish", "menuload"]) {
  const k = kit();
  await k.run(`(command "${cmd}" "")`);
  ok(k.printed().includes("File menu"), `${cmd}: says Rodeo's own File menu does this`);
}
{
  const k = kit();
  await k.run('(command "hide")');
  ok(k.printed().includes("Rodeo draws"), "HIDE: says Rodeo draws every change as it is made");
}
{
  const k = kit();
  await k.run('(command "time")');
  ok(k.printed().length > 0, "TIME prints a line");
}
{
  const k = kit();
  same(await k.run('(command "layout" "set" "Layout1")'), "nil", "LAYOUT Set takes its name and does nothing");
  const r = await k.run('(command "layout" "new")');
  ok(r.includes("isn't supported yet"), "LAYOUT New says it is not supported yet");
}

// ---- a command stops only on its own answers --------------------------------------------------------------------

{
  // a document command with no Enter gives way to the next command name, which then runs
  const k = kit();
  await k.run('(command "plot" "y" "line" "0,0" "1,0" "")');
  same(lines(k).length, 1, "a no-op command is ended by the next command name, which is then run");
}
{
  // the unsupported ones are left out: the interpreter names them
  const k = kit();
  const r = await k.run('(command "boundary" "")');
  ok(r.includes("Unknown command"), "BOUNDARY is left out and the engine says so");
}

// ---- more of the same kinds: unsupported objects, polyline vertices, measuring round a circle -----------------

{
  const k = kit();
  await k.run('(command "pline" "0,0" "5,0" "5,5" "")');
  await k.run("(setq pl (entlast))");
  const r = await k.run("(command \"lengthen\" \"de\" 1 (list pl '(0 0 0)) \"\")");
  ok(r.includes("isn't supported yet"), "LENGTHEN: a polyline says it is not supported yet");
}
{
  const k = kit();
  await k.run('(command "pline" "0,0" "5,0" "5,5" "")');
  await k.run("(setq pl (entlast))");
  await draw(k, "9,-5", "9,5", "e2");
  const r = await k.run(`(command "extend" (ssadd e2 (ssadd)) "" (list pl '(5 0 0)) "")`);
  ok(r.includes("isn't supported yet"), "EXTEND: a polyline as the object to extend says it is not supported yet");
}
{
  // a polyline's vertex inside the window moves; the others stay where they are
  const k = kit();
  await k.run('(command "pline" "0,0" "10,0" "10,10" "")');
  await k.run('(command "stretch" "c" \'(-1 -1 0) \'(1 1 0) "" \'(0 0 0) \'(0 5 0))');
  const pl = kinds(k.doc.all(), "polyline")[0];
  near(pl?.points?.[0]?.[1], 5, "STRETCH: a polyline vertex inside the window moves by the displacement");
  near(pl?.points?.[1]?.[1], 0, "STRETCH: a vertex outside the window stays");
}
{
  const k = kit();
  await k.run('(command "circle" "0,0" "5")');
  await k.run("(setq c1 (entlast))");
  await k.run('(command "measure" c1 10)');
  same(pointsOf(k).length, 3, "MEASURE: a circle of circumference 31.4 cut every 10 makes three points");
}

done("extra");
