// Checks the selection-set family (ssget and its modes and filters, and the ss functions). Run from web/:
//   npx tsx src/features/cadplugins/lisp/builtins/selection.check.ts
// Every drawing object is named (A, B, …) so the expected sets read as the objects they are. Bounds used
// by the window and point tests are the drawing's own boxes: A (0,0)-(10,0), B (20,0)-(30,0), C circle at
// (5,20) r3, R arc at (50,50) r5 (box 45-55), T text at (100,100), N point (200,200), Q 3D polyline of three
// points near the origin, L 3D polyline of two points at x 300, P 2D polyline (0,40)-(10,50), I a block
// instance at (60,60).

import { done, kit, ok, same } from "../checkKit.ts";
import { Ename, PickSet, type Val } from "../types.ts";

const k = kit({ answers: [] });
const d = k.doc;

const A = d.add({ kind: "line", a: [0, 0, 0], b: [10, 0, 0] }, { layer: "WALL", pen: "#ff0000" });
const B = d.add({ kind: "line", a: [20, 0, 0], b: [30, 0, 0] }, { layer: "WALL", pen: "bylayer" });
const C = d.add({ kind: "circle", center: [5, 20, 0], radius: 3 }, { layer: "DOOR", pen: "#00ff00" });
const R = d.add({ kind: "arc", center: [50, 50, 0], radius: 5, start: 0, sweep: 90 }, { layer: "DOOR", pen: "#0000ff" });
const T = d.add({ kind: "text", at: [100, 100, 0], text: "HELLO", height: 2.5 }, { layer: "NOTE" });
const N = d.add({ kind: "point", at: [200, 200, 0] }, { layer: "NOTE" });
const tmp = d.add({ kind: "circle", center: [0, 0, 0], radius: 1 }, { layer: "DOOR" });
const sym = d.makeBlock([tmp], "BLK1", [0, 0, 0]);
d.erase([sym]); // makeBlock leaves an instance at the origin; the checks want only the one at (60,60)
const I = d.add({ kind: "insert", block: "BLK1", at: [60, 60, 0] }, { layer: "DOOR" });
const Q = d.add({ kind: "polyline", points: [[0, 0, 5], [10, 0, 5], [10, 10, 5]], closed: false }, { layer: "DOOR" });
const L = d.add({ kind: "polyline", points: [[300, 0, 5], [310, 0, 5]], closed: false }, { layer: "DOOR" });
const P = d.add({ kind: "polyline", points: [[0, 40, 0], [10, 40, 0], [10, 50, 0]], closed: false }, { layer: "WALL", pen: "#ffff00" });

const NAME = new Map<string, string>([
  [A, "A"],
  [B, "B"],
  [C, "C"],
  [R, "R"],
  [T, "T"],
  [N, "N"],
  [Q, "Q"],
  [L, "L"],
  [P, "P"],
  [I, "I"],
]);
const nameOf = (id: string): string => NAME.get(id) ?? `?${id}`;
const ns = (...names: string[]): string => [...names].sort().join(",");

/** Runs a form; a selection set is written as the sorted names of its objects, nil as "nil". */
async function names(code: string): Promise<string> {
  try {
    const v = await k.it.evalText(code);
    if (v === null) return "nil";
    if (v instanceof PickSet) return v.ids.map(nameOf).sort().join(",");
    return String(v);
  } catch (e) {
    return `ERROR: ${(e as Error).message}`;
  }
}

/** Runs a form that gives an entity name, and gives the object's name. */
async function enameName(code: string): Promise<string> {
  try {
    const v: Val = await k.it.evalText(code);
    if (v === null) return "nil";
    return v instanceof Ename ? nameOf(v.id) : `not an ename: ${String(v)}`;
  } catch (e) {
    return `ERROR: ${(e as Error).message}`;
  }
}

/** Makes a LISP variable name for an object (the entity name). */
function bind(name: string, id: string): void {
  k.it.table.set(name.toUpperCase(), new Ename(id));
}
bind("EA", A);
bind("EB", B);
bind("EC", C);

// ---- set-up ----------------------------------------------------------------------------------------
same(d.all("*").length, 10, "ten objects are drawn (the block's origin instance is erased)");
same(d.get(I)?.kind, "insert", "the insert is an insert");
ok(d.get(Q)?.kind === "poly3d" && d.get(L)?.kind === "poly3d", "the two 3D polylines are 3D polylines");

// ---- X, A, L, I, P, single point, and the no-argument pick -----------------------------------------
same(await names('(ssget "X")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "X takes every object");
same(await names('(ssget "_X")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "_X is the same");
same(await names('(ssget "A")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "A is the same as X here");
same(await names('(ssget "_A")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "_A is the same");
const last = d.all().at(-1);
same(await names('(ssget "L")'), nameOf(last?.id ?? ""), "L is the last object of the drawing");
same(await names('(ssget "_L")'), nameOf(last?.id ?? ""), "_L is the same");
same(await names('(ssget "I")'), "nil", "I with nothing selected is nil");
d.select([A, B]);
same(await names('(ssget "I")'), ns("A", "B"), "I is the implied selection");
same(await names('(ssget "_I")'), ns("A", "B"), "_I is the same");
d.select([]);
same(await names('(ssget "X")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "the previous X before P");
same(await names('(ssget "W" (list -100 -100) (list -90 -90))'), "nil", "a window with nothing in it is nil");
same(await names('(ssget "P")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "P gives the set the last ssget made");
same(await names('(ssget "_P")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "_P is the same");
same(await names('(ssget "W" (list -100 -100) (list -90 -90))'), "nil", "a nil result is made");
same(await names('(ssget "P")'), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "a nil ssget leaves P as it was");

// ---- windows and crossings --------------------------------------------------------------------------
same(await names('(ssget "W" (list -1 -1) (list 12 12))'), ns("A", "Q"), "W: bounds wholly inside the window");
same(await names('(ssget "W" (list -1 -1) (list 35 1))'), ns("A", "B"), "W takes both lines in a strip");
same(await names('(ssget "W" (list 1 -1) (list 35 1))'), ns("B"), "W leaves out a line that pokes out");
same(await names('(ssget "_W" (list -1 -1) (list 12 12))'), ns("A", "Q"), "_W is the same");
same(await names('(ssget "C" (list 1 -1) (list 5 1))'), ns("A", "Q"), "C: bounds that touch the window");
same(await names('(ssget "_C" (list 1 -1) (list 5 1))'), ns("A", "Q"), "_C is the same");
same(await names('(ssget "C" (list -100 -100) (list -90 -90))'), "nil", "C with nothing touching is nil");
same(await names('(ssget "W" (list -1 -1) (list 12 12) (quote ((0 . "LINE"))))'), ns("A"), "W with a filter: only the line");

// ---- polygons (by bounds) ----------------------------------------------------------------------------
same(await names('(ssget "WP" (quote ((-1 -1) (9 -1) (9 60) (-1 60))))'), ns("C"), "WP: boxes wholly inside a polygon");
same(await names('(ssget "WP" (quote ((-1 -1) (40 -1) (40 60) (-1 60))))'), ns("A", "B", "C", "P", "Q"), "WP takes the lines, circle and polylines inside");
same(await names('(ssget "_WP" (quote ((-1 -1) (40 -1) (40 60) (-1 60))))'), ns("A", "B", "C", "P", "Q"), "_WP is the same");
same(await names('(ssget "CP" (quote ((-1 -1) (9 -1) (9 60) (-1 60))))'), ns("A", "C", "P", "Q"), "CP: boxes that touch a polygon");
same(await names('(ssget "_CP" (quote ((-1 -1) (9 -1) (9 60) (-1 60))))'), ns("A", "C", "P", "Q"), "_CP is the same");
same(await names('(ssget "CP" (quote ((500 500) (510 500) (510 510))))'), "nil", "CP with nothing touching is nil");
same(await names('(ssget "WP" (quote ((-1 -1) (40 -1) (40 60) (-1 60))) (quote ((0 . "LINE"))))'), ns("A", "B"), "WP with a filter");

// ---- fences (by bounds) -----------------------------------------------------------------------------
same(await names('(ssget "F" (quote ((5 -5) (5 5))))'), ns("A", "Q"), "F: a fence crossing two boxes");
same(await names('(ssget "_F" (quote ((-5 22) (40 22))))'), ns("C"), "F across the circle's box");
same(await names('(ssget "F" (quote ((500 500) (510 500))))'), "nil", "a fence across nothing is nil");

// ---- single point (topmost object whose box holds it) ----------------------------------------------
same(await names("(ssget '(25 0 0))"), ns("B"), "a point holds one line: that line");
same(await names("(ssget '(1000 1000 0))"), "nil", "a point on nothing is nil");
const holding = d.all("*").filter((e) => e.bounds !== null && 5 >= e.bounds[0] && 5 <= e.bounds[2] && 0 >= e.bounds[1] && 0 <= e.bounds[3]);
same(await names("(ssget '(5 0 0))"), nameOf(holding.at(-1)?.id ?? ""), "a point on two boxes picks the topmost");
same(await names("(ssget '(5 0 0) '((8 . \"WALL\")))"), ns("A"), "the filter applies before the pick");
same(await names("(ssget '(5 0 0) '((8 . \"DOOR\")))"), ns("Q"), "the filter picks the DOOR object under the point");
same(await names("(ssget '(25 0 0) '((8 . \"DOOR\")))"), "nil", "a filter the point's object fails gives nil");

// ---- the no-argument pick and ":S" modifiers --------------------------------------------------------
k.ui.push([A, B]);
same(await names("(ssget)"), ns("A", "B"), "ssget with no arguments asks and takes the picks");
k.ui.push("");
same(await names("(ssget)"), "nil", "Enter with nothing picked is nil");
k.ui.push([A, B]);
same(await names('(ssget ":S")'), ns("A"), ":S picks one object");
k.ui.push([A, B]);
same(await names('(ssget "_:S:E")'), ns("A"), "_:S:E picks one");
k.ui.push([A, B]);
same(await names('(ssget "_+.:E:S")'), ns("A"), "_+.:E:S picks one");
k.ui.push([A, C]);
same(await names('(ssget "" (quote ((8 . "WALL"))))'), ns("A"), "a pick is filtered by the filter list");
k.ui.push(null);
same(await names("(ssget)"), "ERROR: Function cancelled", "Esc in the pick cancels");

// ---- filters: type names ---------------------------------------------------------------------------
same(await names('(ssget "X" (quote ((0 . "LINE,CIRCLE"))))'), ns("A", "B", "C", "L"), "0 with a comma list: LINE and CIRCLE");
same(await names('(ssget "X" (quote ((0 . "LWPOLYLINE"))))'), ns("P"), "a 2D polyline is LWPOLYLINE");
same(await names('(ssget "X" (quote ((0 . "POLYLINE"))))'), ns("Q"), "a 3D polyline of three points is POLYLINE");
same(await names('(ssget "X" (quote ((0 . "ARC"))))'), ns("R"), "an arc is ARC");
same(await names('(ssget "X" (quote ((0 . "TEXT"))))'), ns("T"), "text is TEXT");
same(await names('(ssget "X" (quote ((0 . "POINT"))))'), ns("N"), "a point is POINT");
same(await names('(ssget "X" (quote ((0 . "INSERT"))))'), ns("I"), "an insert is INSERT");
same(await names('(ssget "X" (quote ((0 . "L*"))))'), ns("A", "B", "L", "P"), "a wildcard L* takes LINE and LWPOLYLINE");
same(await names('(ssget "X" (quote ((0 . "?INE"))))'), ns("A", "B", "L"), "a ? matches one character");
same(await names('(ssget "X" (quote ((0 . "[CA]IRCLE,ARC"))))'), ns("C", "R"), "a bracket class and a comma list");
same(await names('(ssget "X" (quote ((0 . "~LINE"))))'), ns("C", "I", "N", "P", "Q", "R", "T"), "a leading ~ leaves out the pattern");
same(await names('(ssget "X" (quote ((0 . "CIRCLE"))))'), ns("C"), "the type name is a whole-word match");
same(await names('(ssget "X" (quote ((0 . "LIN"))))'), "nil", "a partial type name does not match");

// ---- filters: layers, colours, text, blocks, numbers, points ------------------------------------------
same(await names('(ssget "X" (quote ((8 . "WALL*"))))'), ns("A", "B", "P"), "layer with a wildcard");
same(await names('(ssget "X" (quote ((8 . "wall"))))'), ns("A", "B", "P"), "layer names ignore case");
same(await names('(ssget "X" (quote ((8 . "NOTE,DOOR"))))'), ns("C", "I", "L", "N", "Q", "R", "T"), "layer comma list");
same(await names('(ssget "X" (quote ((62 . 1))))'), ns("A"), "colour 1 is red");
same(await names('(ssget "X" (quote ((62 . 3))))'), ns("C"), "colour 3 is green");
same(await names('(ssget "X" (quote ((62 . 5))))'), ns("R"), "colour 5 is blue");
same(await names('(ssget "X" (quote ((62 . 2))))'), ns("P"), "colour 2 is yellow");
same(await names('(ssget "X" (quote ((62 . 256))))'), ns("B"), "256 is ByLayer");
same(await names('(ssget "X" (quote ((62 . 7))))'), ns("I", "L", "N", "Q", "T"), "black draws as 7");
same(await names('(ssget "X" (quote ((1 . "HELLO"))))'), ns("T"), "text string");
same(await names('(ssget "X" (quote ((1 . "HEL*"))))'), ns("T"), "text string with a wildcard");
same(await names('(ssget "X" (quote ((2 . "BLK1"))))'), ns("I"), "block name");
same(await names('(ssget "X" (quote ((40 . 3.0))))'), ns("C"), "a circle's radius");
same(await names('(ssget "X" (quote ((40 . 2.5))))'), ns("T"), "a text's height");
same(await names('(ssget "X" (quote ((40 . 5))))'), ns("R"), "an integer 5 equals the real 5.0");
same(await names('(ssget "X" (quote ((10 0.0 0.0 0.0))))'), ns("A", "Q"), "first point (0,0,0): a line's start, and a 3D polyline's header point (AutoCAD writes 0,0,0 there)");
same(await names('(ssget "X" (quote ((10 200.0 200.0 0.0))))'), ns("N"), "first point of a point");
same(await names('(ssget "X" (quote ((-4 . ">") (40 . 4.0))))'), ns("R"), "relational > on a radius");
same(await names('(ssget "X" (quote ((-4 . "<=") (40 . 3.0))))'), ns("C", "P", "T"), "relational <= on group 40: a polyline has 40 0 for each vertex, so P passes too");
same(await names('(ssget "X" (quote ((-4 . "=") (8 . "NOTE"))))'), ns("N", "T"), "relational = on text: the layer");
same(await names('(ssget "X" (quote ((-4 . "/=") (8 . "NOTE"))))'), ns("A", "B", "C", "I", "L", "P", "Q", "R"), "relational /= leaves out the layer");
same(await names('(ssget "X" (quote ((-4 . ">,>,*") (10 . (5.0 5.0 0.0)))))'), ns("I", "N", "R", "T"), "a point test by coordinate: x > 5 and y > 5");
same(await names('(ssget "X" (quote ((-4 . "&") (62 . 1))))'), ns("A", "C", "I", "L", "N", "Q", "R", "T"), "& keeps colours with the bit set");
same(await names('(ssget "X" (quote ((-4 . "&=") (62 . 2))))'), ns("C", "I", "L", "N", "P", "Q", "T"), "&= keeps colours whose bits are all set");
same(await names('(ssget "X" (quote ((8 . "WALL") (0 . "LINE"))))'), ns("A", "B"), "two tests both hold");
same(await names('(ssget "X" (quote ((8 . "NOTHERE"))))'), "nil", "a test that holds for nothing is nil");

// ---- filters: logical groups ------------------------------------------------------------------------
same(await names('(ssget "X" (quote ((-4 . "<OR") (0 . "LINE") (0 . "CIRCLE") (-4 . "OR>"))))'), ns("A", "B", "C", "L"), "<OR takes any of its tests");
same(await names('(ssget "X" (quote ((-4 . "<AND") (8 . "WALL") (0 . "LINE") (-4 . "AND>"))))'), ns("A", "B"), "<AND takes all of its tests");
same(await names('(ssget "X" (quote ((-4 . "<NOT") (0 . "LINE") (-4 . "NOT>"))))'), ns("C", "I", "N", "P", "Q", "R", "T"), "<NOT leaves out what its tests hold for");
same(await names('(ssget "X" (quote ((-4 . "<XOR") (8 . "WALL") (0 . "LINE") (-4 . "XOR>"))))'), ns("L", "P"), "<XOR takes exactly one of its tests");
same(await names('(ssget "X" (quote ((-4 . "<OR") (-4 . "<AND") (8 . "WALL") (0 . "LINE") (-4 . "AND>") (0 . "POINT") (-4 . "OR>"))))'), ns("A", "B", "N"), "groups nest");
same(await names('(ssget "W" (list -1 -1) (list 35 1) (quote ((0 . "LINE"))))'), ns("A", "B"), "a window with a type filter");
same(await names('(ssget "W" (list -1 -1) (list 35 1) (quote ((0 . "CIRCLE"))))'), "nil", "a window with a filter nothing passes is nil");

// ---- errors -----------------------------------------------------------------------------------------
same(await names('(ssget "Y")'), 'ERROR: ssget: invalid selection mode "Y"', "an unknown mode word is refused");
same(await names('(ssget "W" (quote (0 0)))'), "ERROR: too few arguments", "a window needs two points");
same(await names('(ssget "X" (quote ((0 . "LINE"))) (quote ((0 . "CIRCLE"))))'), "ERROR: too many arguments", "one filter at most");
same(await names('(ssget "X" (quote ((-4 . "<OR") (0 . "LINE"))))'), "ERROR: ssget: bad filter list: no OR>", "an unclosed group is refused");
same(await names('(ssget "F" (quote ((0 0))))'), "ERROR: ssget: bad point list", "a fence needs two points");
same(await names('(ssget "WP" (quote ((0 0) (1 1))))'), "ERROR: ssget: bad point list", "a polygon needs three points");
same(await names('(ssget "X" (quote ((-4 . "~~") (62 . 1))))'), 'ERROR: ssget: bad filter test "~~"', "an unknown relational test is refused");

// ---- the selection-set functions ----------------------------------------------------------------------
same(await names("(setq S (ssadd))"), "", "ssadd with no arguments makes an empty set");
same(await k.run("(sslength S)"), "0", "an empty set has length 0");
same(await names("(ssadd EA S)"), ns("A"), "ssadd with an entity adds it in place and returns the set");
same(await names("(ssadd EB S)"), ns("A", "B"), "a second entity is added");
same(await k.run("(sslength S)"), "2", "the set has two members");
same(await names("(ssadd EA S)"), ns("A", "B"), "an entity already in the set is not added twice");
same(await k.run("(sslength S)"), "2", "and the length stays two");
same(await enameName("(ssname S 0)"), "A", "ssname 0 is the first member");
same(await enameName("(ssname S 1.9)"), "B", "a real index is taken whole");
same(await enameName("(ssname S 2)"), "nil", "ssname past the end is nil");
same(await enameName("(ssname S -1)"), "nil", "ssname of a negative index is nil");
same(await enameName("(ssmemb EB S)"), "B", "ssmemb gives the entity when it is a member");
same(await enameName("(ssmemb EC S)"), "nil", "ssmemb gives nil for an entity not in the set");
same(await names("(ssdel EA S)"), ns("B"), "ssdel takes the entity out and returns the set");
same(await k.run("(sslength S)"), "1", "one member left");
same(await names("(ssdel EA S)"), "nil", "ssdel of an entity not in the set is nil");
same(await names("(ssadd EA)"), ns("A"), "ssadd of one entity makes a new set");
same(await k.run("(length (ssnamex S))"), "1", "ssnamex lists each member");
same(await k.run("(car (car (ssnamex S)))"), "0", "each ssnamex entry starts with 0");
same(await names("(sssetfirst nil S)"), ns("B"), "sssetfirst gives back the set");
same(JSON.stringify(d.selection()), JSON.stringify([B]), "sssetfirst makes the drawing's selection");
same(await names("(cadr (ssgetfirst))"), ns("B"), "ssgetfirst gives the selection as its second item");
same(await k.run("(car (ssgetfirst))"), "nil", "its first item is nil");
same(await names("(sssetfirst nil nil)"), "nil", "sssetfirst with nil clears the selection");
same(JSON.stringify(d.selection()), "[]", "and the drawing's selection is empty");
same(await k.run("(ssgetfirst)"), "(nil nil)", "ssgetfirst with nothing selected is (nil nil)");
same(await names("(ssget \"X\")"), ns("A", "B", "C", "R", "T", "N", "Q", "L", "P", "I"), "a set from ssget has the members ssget found");
same(await k.run("(sslength (ssget \"X\"))"), "10", "and its length is the count");
same(await k.run("(sslength nil)"), "ERROR: bad argument type: pickset: nil", "sslength of nil is refused");
same(await k.run("(ssadd 5)"), "ERROR: bad argument type: enamep: 5", "ssadd of a number is refused");
same(await k.run("(ssmemb EA 5)"), "ERROR: bad argument type: pickset: 5", "ssmemb of a non-set is refused");
same(await k.run("(ssname S)"), "ERROR: too few arguments", "ssname needs an index");
same(await k.run("(ssname S \"1\")"), 'ERROR: bad argument type: numberp: "1"', "ssname's index must be a number");

// ---- block instances, objects inside groups, and arcs by their drawn sweep -------------------------
// (added last, so the counts above stay as they are)
same(JSON.stringify(d.get(I)?.bounds), "[59,59,61,61]", "a block instance has a box: its definition's, placed");
same(await names("(ssget \"W\" (list 55 55) (list 65 65))"), ns("I"), "a window picks a block instance wholly inside it");
same(await names("(ssget '(60 60 0))"), ns("I"), "a point picks a block instance it is inside");

const G1 = d.add({ kind: "line", a: [400, 0, 0], b: [410, 0, 0] }, { layer: "WALL" });
const G2 = d.add({ kind: "line", a: [420, 0, 0], b: [430, 0, 0] }, { layer: "WALL" });
const grp = d.group([G1, G2]);
NAME.set(G1, "G1");
NAME.set(G2, "G2");
NAME.set(grp, "GRP");
same(d.get(G1)?.parent, grp, "the two lines are in a group");
same(await names('(ssget "X" (quote ((0 . "LINE"))))'), ns("A", "B", "G1", "G2", "L"), "X reaches objects inside a group");
same(await names("(ssget \"W\" (list 395 -5) (list 435 5))"), ns("G1", "G2"), "a window reaches objects inside a group");
same(await names("(ssget \"I\")"), "nil", "nothing implied yet");
bind("EG1", G1);
same(await names("(ssadd EG1)"), ns("G1"), "an object inside a group can be added to a set");

const S = d.add({ kind: "arc", center: [200, 300, 0], radius: 10, start: 180, sweep: 90 }, { layer: "DOOR" });
NAME.set(S, "S");
same(JSON.stringify(d.get(S)?.bounds), "[190,290,200,300]", "an arc's box is its drawn sweep (here the lower-left quarter), not the whole circle");
same(await names("(ssget \"C\" (list 205 305) (list 209 309))"), "nil", "a crossing window inside the circle's box but off the drawn arc does not pick the arc");
same(await names("(ssget \"C\" (list 195 295) (list 199 299))"), ns("S"), "a crossing window on the drawn arc picks it");
same(await names("(ssget \"W\" (list 189 289) (list 211 311))"), ns("S"), "a window round the arc's drawn box picks it");
same(await names("(ssget \"W\" (list 201 301) (list 215 315))"), "nil", "a window that only touches the circle's box corner does not pick it");

done("selection");
