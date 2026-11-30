// Node check of the Grasshopper drawing (lib/_gh/bake.py and lib/_gh/components/display.py): definitions built here in
// the JSON shape the reader writes are solved and drawn through the Rhino library in ONE Python run. The check reads the
// steps each run recorded (kinds, coordinates in millimetres, colour, the class "Grasshopper", the one group) and the
// report it returned, and it checks the colour and gradient components directly. Test-only components (Test Point,
// Test Circles...) are registered in the driver, so the check does not depend on other families.
// The check fails below 90 assertions. Run from web/: npx tsx src/features/python/rhino/gh_bake.check.ts

import assert from "node:assert/strict";
import { ranRhino } from "./rhinoCheck.ts";

let count = 0;
const failures: string[] = [];
/** One assertion: equal by deep comparison (numbers within 1e-6). Failures are collected and reported together. */
function same(label: string, actual: unknown, want: unknown): void {
  count++;
  const close = (a: any, b: any): boolean => {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i]));
    if (a && b && typeof a === "object" && typeof b === "object") {
      const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
      return ka.length === kb.length && ka.every((k, i) => k === kb[i] && close(a[k], b[k]));
    }
    return a === b;
  };
  if (!close(actual, want)) failures.push(`${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(want)}`);
}

// ---- definitions, in the JSON shape the reader writes (definition.ts) -----------------------------------------
const NO_MODS = { flatten: false, graft: false, reverse: false, simplify: false, expression: null };
type V = { path: number[]; type: string; value: unknown };
const num = (v: number): V => ({ path: [0], type: "number", value: v });
/** An input port: sources are output-port ids ("<object>:o<i>") or object ids; values are persistent data. */
function port(id: string, nick: string, o: { access?: string; sources?: string[]; values?: V[] } = {}) {
  return { id, name: nick, nickname: nick, access: o.access ?? "item", sources: o.sources ?? [], values: o.values ?? [], modifiers: { ...NO_MODS } };
}
/** A component: its inputs, and its outputs with ids "<id>:o<i>". */
function comp(id: string, typeName: string, inputs: ReturnType<typeof port>[], outs: string[] = ["R"], preview = true) {
  return { id, typeId: "", typeName, nickname: typeName, kind: "component", at: null, enabled: true, preview, inputs, outputs: outs.map((n, i) => port(`${id}:o${i}`, n)) };
}
function slider(id: string, value: number) {
  return { id, typeId: "", typeName: "Number Slider", nickname: "S", kind: "slider", at: null, enabled: true, preview: true, inputs: [], outputs: [], slider: { min: 0, max: 100, value, digits: 0, integer: true } };
}
function colour(id: string, A: number, R: number, G: number, B: number) {
  return { id, typeId: "", typeName: "Colour Swatch", nickname: "K", kind: "colour", at: null, enabled: true, preview: true, inputs: [], outputs: [], colour: { A, R, G, B } };
}
function panel(id: string, t: string) {
  return { id, typeId: "", typeName: "Panel", nickname: "P", kind: "panel", at: null, enabled: true, preview: true, inputs: [], outputs: [], text: t };
}
/** The definition. Its wires are the sources of every input port, as the reader writes them. */
function defn(name: string, objects: any[]) {
  const wires = objects.flatMap((o) => (o.inputs ?? []).flatMap((p: any) => p.sources.map((s: string) => ({ from: s, to: p.id }))));
  return { name, pluginVersion: null, objects, wires, groups: [], libraries: [] };
}

// the definitions the cases use
const ptAt = (id: string, x: number, y: number) => comp(id, "Test Point", [port(`${id}:i0`, "X", { values: [num(x)] }), port(`${id}:i1`, "Y", { values: [num(y)] })], ["Point"]);

const circlesRed = (preview = true) => [
  slider("s", 3),
  comp("tc", "Test Circles", [port("tc:i0", "Count", { sources: ["s"] })], ["Circles"]),
  colour("k", 255, 255, 0, 0),
  comp("cp", "Custom Preview", [port("cp:i0", "G", { sources: ["tc:o0"] }), port("cp:i1", "S", { sources: ["k"] })], [], preview),
];
const lineOf = (lineId = "ln") => [
  ptAt("p1", 0, 0),
  ptAt("p2", 30, 40),
  comp(lineId, "Test Line", [port(`${lineId}:i0`, "A", { sources: ["p1:o0"] }), port(`${lineId}:i1`, "B", { sources: ["p2:o0"] })], ["Line"]),
];

// ---- the cases: each is one definition (or a replay of one), solved and drawn in the driver ---------------------
type Case = { label: string; def: unknown; overrides?: Record<string, unknown>; mode?: string; replaceFrom?: number };
const cases: Case[] = [];
const add = (c: Case) => { cases.push(c); return cases.length - 1; };

const C_ROW = add({ label: "rows of circles previewed in red", def: defn("rows", circlesRed()) });
const C_OVR = add({ label: "a slider override changes the drawing", def: defn("rows", circlesRed()), overrides: { s: 5 } });
const C_REPLACE = add({ label: "a re-run deletes its previous drawing", def: defn("rows", circlesRed()), overrides: { s: 2 }, replaceFrom: C_ROW });
const C_REPORT = add({ label: "report mode draws nothing", def: defn("rows", circlesRed()), mode: "report" });
const C_OFF = add({ label: "a preview switched off draws nothing", def: defn("rows", circlesRed(false)) });
const C_LINE = add({ label: "a line from two points, no preview component", def: defn("line", lineOf()) });
const C_LINE_OFF = add({ label: "a graph end with preview off is not drawn", def: defn("line", [...lineOf().slice(0, 2), comp("ln", "Test Line", [port("ln:i0", "A", { sources: ["p1:o0"] }), port("ln:i1", "B", { sources: ["p2:o0"] })], ["Line"], false)]) });
const C_BOX = add({ label: "a box as a mesh at the end", def: defn("box", [comp("bx", "Test Box", [], ["Box"])]) });
const C_TEXT = add({ label: "a text tag with a panel's text", def: defn("tag", [ptAt("p2", 30, 40), panel("pn", "Hello"),
  comp("tt", "Text Tag", [port("tt:i0", "L", { sources: ["p2:o0"] }), port("tt:i1", "T", { sources: ["pn"] })], [])]) });
const C_UNKNOWN = add({ label: "an unknown component: the rest still draws", def: defn("mixed", [...lineOf(), comp("mx", "Mystery Widget", [port("mx:i0", "In", { sources: ["p1:o0"] })], ["Out"])]) });
const C_PLANE = add({ label: "a plane as a cross at the end", def: defn("plane", [comp("pl", "Test Plane", [], ["Plane"])]) });
const C_POLY = add({ label: "a closed polyline at the end", def: defn("poly", [comp("pg", "Test Poly", [], ["Poly"])]) });
const C_VEC = add({ label: "a vector display with an anchor", def: defn("vec", [ptAt("p2", 30, 40),
  comp("tv", "Test Vector", [], ["Vector"]),
  comp("vd", "Vector Display", [port("vd:i0", "A", { sources: ["p2:o0"] }), port("vd:i1", "V", { sources: ["tv:o0"] })], [])]) });
const C_CLOUD = add({ label: "a cloud display of three points", def: defn("cloud", [
  comp("tp", "Test Points", [port("tp:i0", "Count", { values: [num(3)] })], ["Points"]),
  comp("cd", "Cloud Display", [port("cd:i0", "Points", { sources: ["tp:o0"] })], [])]) });
const C_MESH = add({ label: "a mesh with its colour", def: defn("mesh", [comp("fm", "Test Mesh", [], ["Mesh"])]) });
const C_SHOW = add({ label: "Show draws its geometry once", def: defn("show", [ptAt("p2", 30, 40),
  comp("sh", "Show", [port("sh:i0", "G", { sources: ["p2:o0"] })], ["G"])]) });
const C_NUMBER = add({ label: "a number at the end is not drawn", def: defn("num", [comp("nu", "Test Number", [], ["N"])]) });
const C_VECNO = add({ label: "a vector with no anchor at the end is not drawn", def: defn("vec0", [comp("tv", "Test Vector", [], ["Vector"])]) });
const C_NOCOL = add({ label: "a preview with no colour keeps the layer's colour", def: defn("nocol", [
  slider("s", 1), comp("tc", "Test Circles", [port("tc:i0", "Count", { sources: ["s"] })], ["Circles"]),
  comp("cp", "Custom Preview", [port("cp:i0", "G", { sources: ["tc:o0"] })], [])]) });

// ---- the driver: test-only components, the cases, and the colour and gradient components called directly ------
const DRIVER = `
import json, vs
from Rhino.Geometry import Box, Circle, Interval, Line, Plane, Point3d, Polyline, Vector3d
from _gh.components import component, P, Ctx
from _gh.components import display as D
from _gh.convert import Colour
import _gh.bake as b

@component("Test Points", inputs=[P("Count", "item", hint="integer")], outputs=["Points"], names=("Test Points",))
def _test_points(n):
    return [Point3d(i * 10.0, 5.0, 0.0) for i in range(int(n))]

@component("Test Circles", inputs=[P("Count", "item", hint="integer")], outputs=["Circles"], names=("Test Circles",))
def _test_circles(n):
    return [Circle(Plane(Point3d(i * 20.0, 0.0, 0.0), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0)), 5.0) for i in range(int(n))]

@component("Test Point", inputs=[P("X", "item", hint="number"), P("Y", "item", hint="number")], outputs=["Point"], names=("Test Point",))
def _test_point(x, y):
    return Point3d(x, y, 0.0)

@component("Test Line", inputs=[P("A", "item", hint="point"), P("B", "item", hint="point")], outputs=["Line"], names=("Test Line",))
def _test_line(a, b_):
    return Line(a, b_)

@component("Test Box", inputs=[], outputs=["Box"], names=("Test Box",))
def _test_box():
    return Box(Plane(Point3d(0.0, 0.0, 0.0), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0)), Interval(0.0, 10.0), Interval(0.0, 5.0), Interval(0.0, 2.0))

@component("Test Plane", inputs=[], outputs=["Plane"], names=("Test Plane",))
def _test_plane():
    return Plane(Point3d(1.0, 2.0, 0.0), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))

@component("Test Poly", inputs=[], outputs=["Poly"], names=("Test Poly",))
def _test_poly():
    # in a tree: the core spreads a plain Python list (a Polyline is one) into its points, so the test keeps it whole
    from _gh.tree import DataTree
    return DataTree.from_item(Polyline([Point3d(0.0, 0.0, 0.0), Point3d(5.0, 0.0, 0.0), Point3d(5.0, 5.0, 0.0), Point3d(0.0, 0.0, 0.0)]))

@component("Test Vector", inputs=[], outputs=["Vector"], names=("Test Vector",))
def _test_vector():
    return Vector3d(3.0, 4.0, 0.0)

@component("Test Number", inputs=[], outputs=["N"], names=("Test Number",))
def _test_number():
    return 3.0

class FakeMesh(object):
    """A GhMesh-shaped value (vertices, faces, colours) until lib/_gh/geom.py's GhMesh is used."""
    def __init__(self):
        self.vertices = [Point3d(0.0, 0.0, 0.0), Point3d(4.0, 0.0, 0.0), Point3d(4.0, 3.0, 0.0), Point3d(0.0, 3.0, 0.0)]
        self.faces = [(0, 1, 2, 3)]
        self.colours = [Colour(255, 0, 0, 255)]

@component("Test Mesh", inputs=[], outputs=["Mesh"], names=("Test Mesh",))
def _test_mesh():
    return FakeMesh()

CASES = json.loads(__CASES__)
out = []
for c in CASES:
    try:
        before = len(vs._S.ops)
        ov = dict(c.get("overrides") or {})
        if c.get("replaceFrom") is not None:
            ov["__replace"] = out[c["replaceFrom"]]["result"]["ids"]
        r = b.run(c["def"], overrides=ov, mode=c.get("mode") or "outputs")
        out.append({"result": r, "ops": vs._S.ops[before:]})
    except Exception as e:
        out.append({"exception": type(e).__name__ + ": " + str(e)})

def ch(col):
    return [col.A, col.R, col.G, col.B]

class _C(object):
    pass

def ctx(name):
    return Ctx(name, name, [], [])

unit = {}
unit["rgb"] = ch(D.colour_rgb(255, 10, 20, 30))
unit["rgb_clamp"] = ch(D.colour_rgb(255, 300, -5, 20))
unit["rgb_default_alpha"] = ch(D.colour_rgb(255.0, 0, 0, 0))
unit["argb"] = ch(D.colour_argb(128, 1, 2, 3))
unit["hsl_red"] = ch(D.colour_hsl(255, 0.0, 1.0, 0.5))
unit["hsl_green"] = ch(D.colour_hsl(255, 1.0 / 3.0, 1.0, 0.5))
unit["hsl_blue"] = ch(D.colour_hsl(255, 2.0 / 3.0, 1.0, 0.5))
unit["hsl_white"] = ch(D.colour_hsl(255, 0.0, 0.0, 1.0))
unit["hsl_black"] = ch(D.colour_hsl(255, 0.0, 0.0, 0.0))
unit["hsl_alpha"] = ch(D.colour_hsl(100, 0.0, 1.0, 0.5))
unit["split_argb"] = list(D.split_argb(Colour(1, 2, 3, 4)))
unit["split_ahsv_red"] = [round(x, 6) for x in D.split_ahsv(Colour(255, 255, 0, 0))]
unit["split_ahsv_grey"] = [round(x, 6) for x in D.split_ahsv(Colour(255, 128, 128, 128))]
g1 = ctx("Gradient"); unit["grad_mid"] = ch(D.gradient(g1, 0.0, 10.0, 5.0))
g2 = ctx("Gradient"); unit["grad_low"] = ch(D.gradient(g2, 0.0, 10.0, -3.0))
g3 = ctx("Gradient"); unit["grad_high"] = ch(D.gradient(g3, 0.0, 10.0, 30.0))
g4 = ctx("Gradient"); unit["grad_flat"] = ch(D.gradient(g4, 2.0, 2.0, 5.0))
unit["grad_warnings"] = g1.warnings
unit["material_default"] = ch(D.create_material(ctx("Create Material"), None, None, None, None, None))
m2 = ctx("Create Material"); unit["material_kd"] = ch(D.create_material(m2, Colour(255, 1, 2, 3), None, None, None, None))
m3 = ctx("Create Material"); unit["material_shine"] = ch(D.create_material(m3, Colour(255, 1, 2, 3), 0.5, None, None, None))
unit["material_warn_shine"] = len(m3.warnings)
unit["material_warn_kd"] = len(m2.warnings)
unit["show_returns"] = D.show(ctx("Show"), "geom")
D.begin()
D.show(ctx("Show"), "geom")
unit["show_records"] = len(D.PREVIEW)
D.begin()
unit["begin_clears"] = len(D.PREVIEW)
print(json.dumps({"cases": out, "unit": unit}))
`;

const outcome = ranRhino(DRIVER.replace("__CASES__", JSON.stringify(JSON.stringify(cases.map((c) => ({ def: c.def, overrides: c.overrides, mode: c.mode, replaceFrom: c.replaceFrom }))))));
const got = JSON.parse(outcome.printed.trim());
const results: any[] = got.cases;
assert.equal(results.length, cases.length, "one result per case");

// ---- helpers for the recorded steps -----------------------------------------------------------------------------
const addsOf = (ops: any[][], kind: string) => ops.filter((o) => o[0] === "add" && o[3]?.kind === kind);
const attrsOf = (ops: any[][], id: string) => ops.filter((o) => o[0] === "attrs" && o[1].includes(id));
const classIds = (ops: any[][], name: string) => ops.filter((o) => o[0] === "class" && o[2] === name).flatMap((o) => o[1]);
const objOf = (r: any, id: string) => r.report.objects.find((o: any) => o.id === id);

results.forEach((res, i) => {
  const c = cases[i];
  const label = `[${i}] ${c.label}`;
  if (res.exception) assert.fail(`${label} raised: ${res.exception}`);
  const r = res.result;
  const ops: any[][] = res.ops;

  if (i === C_ROW) {
    same(`${label}: the custom preview ran`, objOf(r, "cp").status, "ok");
    same(`${label}: three circles drawn`, r.drawn.byKind, { circle: 3 });
    const arcs = addsOf(ops, "arc");
    same(`${label}: circle centres in mm, one per item`, arcs.map((o) => [o[3].center.x, o[3].center.y]), [[0, 0], [20, 0], [40, 0]]);
    same(`${label}: circle radius in mm`, arcs.map((o) => o[3].radius), [5, 5, 5]);
    same(`${label}: each circle is red (palette 1)`, arcs.map((o) => attrsOf(ops, o[1])[0][2].penFore), [1, 1, 1]);
    same(`${label}: the drawn ids are the arcs'`, r.ids, arcs.map((o) => o[1]));
    same(`${label}: all in layer Grasshopper`, [...classIds(ops, "Grasshopper")].sort(), [...r.ids].sort());
    same(`${label}: one group named after the definition`, ops.filter((o) => o[0] === "group").map((o) => o[2]), [r.ids]);
    same(`${label}: layer and group in the report`, [r.layer, r.group], ["Grasshopper", "rows"]);
    same(`${label}: no unknown components`, r.unknown, {});
    same(`${label}: the slider ran`, objOf(r, "s").status, "ok");
    same(`${label}: the report counts the objects`, r.report.counts.ok, 4);
  } else if (i === C_OVR) {
    const arcs = addsOf(ops, "arc");
    same(`${label}: the slider at 5 draws five circles`, r.drawn.byKind, { circle: 5 });
    same(`${label}: the centres follow the override`, arcs.map((o) => o[3].center.x), [0, 20, 40, 60, 80]);
  } else if (i === C_REPLACE) {
    same(`${label}: the previous three objects are deleted first`, r.drawn.replaced, 3);
    same(`${label}: a delete op names them`, ops.filter((o) => o[0] === "delete").map((o) => o[1].length), [3]);
    same(`${label}: the new drawing has two circles`, r.drawn.byKind, { circle: 2 });
    same(`${label}: the delete comes before the new circles`, ops.findIndex((o) => o[0] === "delete") < ops.findIndex((o) => o[0] === "add"), true);
  } else if (i === C_REPORT) {
    same(`${label}: nothing drawn`, r.drawn.count, 0);
    same(`${label}: no new objects`, ops.filter((o) => o[0] === "add").length, 0);
    same(`${label}: the report still solves the custom preview`, objOf(r, "cp").status, "ok");
    same(`${label}: no ids`, r.ids, []);
  } else if (i === C_OFF) {
    same(`${label}: the preview is off so nothing is drawn`, r.drawn.count, 0);
    same(`${label}: no add steps`, ops.filter((o) => o[0] === "add").length, 0);
    same(`${label}: the circles still solve`, objOf(r, "tc").status, "ok");
  } else if (i === C_LINE) {
    const lines = addsOf(ops, "line");
    same(`${label}: the end line is drawn`, r.drawn.byKind, { line: 1 });
    same(`${label}: from (0,0) to (30,40) in mm`, [lines[0][3].a, lines[0][3].b], [{ x: 0, y: 0 }, { x: 30, y: 40 }]);
    same(`${label}: the points feed the line, so they are not drawn again`, r.drawn.count, 1);
    same(`${label}: the graph end has the default grey`, attrsOf(ops, r.ids[0]).length > 0, true);
  } else if (i === C_LINE_OFF) {
    same(`${label}: nothing drawn`, r.drawn.count, 0);
    same(`${label}: the end with preview off is not reported as a drawing`, Object.keys(r.drawn.byKind).length, 0);
  } else if (i === C_BOX) {
    same(`${label}: a box is one mesh`, r.drawn.byKind, { box: 1 });
    same(`${label}: the mesh is a tomesh step`, ops.filter((o) => o[0] === "tomesh").length, 1);
    same(`${label}: the mesh is in the layer`, classIds(ops, "Grasshopper"), r.ids);
  } else if (i === C_TEXT) {
    const t = addsOf(ops, "text");
    same(`${label}: one text object`, r.drawn.byKind, { text: 1 });
    same(`${label}: at the point (30,40)`, [t[0][3].at.x, t[0][3].at.y], [30, 40]);
    same(`${label}: the text is the panel's`, t[0][3].text, "Hello");
    same(`${label}: the height is 2.5 mm by default`, t[0][3].height, 2.5);
    same(`${label}: the point feeds the tag, so it is not drawn`, r.drawn.count, 1);
  } else if (i === C_UNKNOWN) {
    same(`${label}: the unknown component is named`, r.unknown, { "Mystery Widget": 1 });
    same(`${label}: its status is unknown`, objOf(r, "mx").status, "unknown component");
    same(`${label}: the line still draws`, r.drawn.byKind, { line: 1 });
    same(`${label}: the line's own object is ok`, objOf(r, "ln").status, "ok");
  } else if (i === C_PLANE) {
    same(`${label}: a plane is two arms`, r.drawn.byKind, { plane: 2 });
    const lines = addsOf(ops, "line");
    same(`${label}: the arms start at the origin (1,2) and run along X and Y`, lines.map((o) => [o[3].a, o[3].b]), [
      [{ x: 1, y: 2 }, { x: 1 + 10, y: 2 }], [{ x: 1, y: 2 }, { x: 1, y: 2 + 10 }]]);
  } else if (i === C_POLY) {
    const polys = addsOf(ops, "polygon");
    same(`${label}: drawn as one polygon`, r.drawn.byKind, { polyline: 1 });
    same(`${label}: closed, with the repeated end point dropped`, [polys[0][3].closed, polys[0][3].points.length], [true, 3]);
  } else if (i === C_VEC) {
    same(`${label}: the vector is one line`, r.drawn.byKind, { vector: 1 });
    const lines = addsOf(ops, "line");
    same(`${label}: from the anchor (30,40) along (3,4)`, [lines[0][3].a, lines[0][3].b], [{ x: 30, y: 40 }, { x: 33, y: 44 }]);
  } else if (i === C_CLOUD) {
    same(`${label}: three points drawn`, r.drawn.byKind, { point: 3 });
    same(`${label}: at the three positions`, addsOf(ops, "locus").map((o) => [o[3].at.x, o[3].at.y]), [[0, 5], [10, 5], [20, 5]]);
  } else if (i === C_MESH) {
    same(`${label}: one mesh`, r.drawn.byKind, { mesh: 1 });
    same(`${label}: a tomesh step`, ops.filter((o) => o[0] === "tomesh").length, 1);
    same(`${label}: its colour cannot be set on a mesh yet (counted, not crashed)`, r.drawn.uncoloured, 1);
    same(`${label}: no attribute step for the mesh`, attrsOf(ops, r.ids[0]).length, 0);
  } else if (i === C_SHOW) {
    same(`${label}: Show draws its point once`, r.drawn.byKind, { point: 1 });
    same(`${label}: the point is at (30,40)`, addsOf(ops, "locus").map((o) => [o[3].at.x, o[3].at.y]), [[30, 40]]);
  } else if (i === C_NUMBER) {
    same(`${label}: nothing drawn`, r.drawn.count, 0);
    same(`${label}: the reason is named`, r.drawn.notDrawn, { "not geometry": 1 });
  } else if (i === C_VECNO) {
    same(`${label}: nothing drawn`, r.drawn.count, 0);
    same(`${label}: the reason is named`, r.drawn.notDrawn, { "a vector without an anchor": 1 });
  } else if (i === C_NOCOL) {
    same(`${label}: the circle is drawn`, r.drawn.byKind, { circle: 1 });
    same(`${label}: no colour step for it`, attrsOf(ops, r.ids[0]).length, 0);
  } else {
    assert.fail(`${label}: no assertions for this case`);
  }
  // every run: the ids drawn are objects of the run
  same(`${label}: count matches the ids`, r.drawn.count, r.ids.length);
});

// ---- the colour and gradient components, called directly -------------------------------------------------------
const U = got.unit;
same("colour RGB keeps the channels", U.rgb, [255, 10, 20, 30]);
same("colour RGB clamps channels to 0..255", U.rgb_clamp, [255, 255, 0, 20]);
same("colour RGB with alpha 255 given as a number", U.rgb_default_alpha, [255, 0, 0, 0]);
same("colour ARGB takes alpha first", U.argb, [128, 1, 2, 3]);
same("colour HSL hue 0 at full saturation and half lightness is red", U.hsl_red, [255, 255, 0, 0]);
same("colour HSL hue 1/3 is green", U.hsl_green, [255, 0, 255, 0]);
same("colour HSL hue 2/3 is blue", U.hsl_blue, [255, 0, 0, 255]);
same("colour HSL lightness 1 is white", U.hsl_white, [255, 255, 255, 255]);
same("colour HSL lightness 0 is black", U.hsl_black, [255, 0, 0, 0]);
same("colour HSL keeps the alpha given", U.hsl_alpha, [100, 255, 0, 0]);
same("split ARGB gives A R G B", U.split_argb, [1, 2, 3, 4]);
same("split AHSV of red is hue 0, saturation 1, value 1", U.split_ahsv_red, [255, 0, 1, 1]);
same("split AHSV of grey has no saturation", U.split_ahsv_grey, [255, 0, 0, 0.501961]);
same("gradient at the middle of 0..10 is mid grey", U.grad_mid, [255, 128, 128, 128]);
same("gradient below its lower limit clamps to black", U.grad_low, [255, 0, 0, 0]);
same("gradient above its upper limit clamps to white", U.grad_high, [255, 255, 255, 255]);
same("gradient with equal limits is black", U.grad_flat, [255, 0, 0, 0]);
same("gradient warns that the stops are not read", U.grad_warnings.length, 1);
same("create material with no diffuse gives the default grey", U.material_default, [255, 150, 150, 150]);
same("create material keeps the diffuse colour", U.material_kd, [255, 1, 2, 3]);
same("create material warns about shine and transparency", U.material_warn_shine, 1);
same("create material with only a diffuse colour does not warn", U.material_warn_kd, 0);
same("show passes its geometry on", U.show_returns, "geom");
same("show records its geometry", U.show_records, 1);
same("begin empties the preview record", U.begin_clears, 0);

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 90, `only ${count} assertions`);
console.log(`Grasshopper drawing: ok (${count} assertions, ${cases.length} cases)`);
