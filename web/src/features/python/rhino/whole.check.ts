// Whole-library smoke check: ten complete Rhino scripts, written for this check in the styles real scripts use
// (Python 3, Python 2 syntax, RhinoCommon directly, existing objects, blocks, user input, RhinoScript). Each runs
// through the same library as a user's script and asserts the steps it recorded (kinds, counts, coordinates in mm,
// classes) and what it printed. Run from web/: npx tsx src/features/python/rhino/whole.check.ts

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, ranRhino, runRhino, type SnapObject, type Snapshot, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
const said = (r: VsOutcome): string => r.printed.trim();
const kinds = (r: VsOutcome): string[] => r.ops.map((o) => String(o[0]));
const countOf = (r: VsOutcome, kind: string): number => r.ops.filter((o) => o[0] === kind).length;
/** The shape of each added object, in order: an add step is [add, id, layer, shape, class, attributes]. */
const adds = (r: VsOutcome): any[] => r.ops.filter((o) => o[0] === "add").map((o) => o[3]);
/** The class of each added object, in order. */
const addClasses = (r: VsOutcome): string[] => r.ops.filter((o) => o[0] === "add").map((o) => o[4] as string);
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/** The drawing the reading and interaction scripts see: two lines, a polyline, a circle and a text. */
function existing(): Snapshot {
  const snap = blankSnapshot();
  const base = (id: string, typeName: string, type: number, shape: Record<string, unknown>, bbox: number[]): SnapObject => ({
    id, type, typeName, layer: LAYER, parent: null, cls: "None", name: "", bbox, attrs: {}, sym: null, records: {}, shape: shape as any,
  });
  snap.objects.push(
    base("obj-line", "line", 2, { kind: "line", pts: [[0, 0], [30, 40]], closed: false }, [0, 0, 30, 40]),
    base("obj-circle", "arc", 6, { kind: "arc", center: [10, 10], rx: 5, ry: 5, start: 0, sweep: 360 }, [5, 5, 15, 15]),
    base("obj-poly", "polygon", 5, { kind: "polygon", pts: [[0, 0], [10, 0], [10, 10]], closed: false }, [0, 0, 10, 10]),
    base("obj-text", "text", 10, { kind: "text", at: [50, 50], text: "hello", height: 2.5 }, [50, 50, 60, 53]),
  );
  return snap;
}

const P = `import rhinoscriptsyntax as rs
import math
`;

// 1. A parametric staircase: a line and a polyline a step, each step on its own coloured layer.
{
  const r = ranRhino(`${P}
for i in range(5):
    name = "Step%d" % i
    rs.AddLayer(name, (255, i * 50, 0))
    rs.CurrentLayer(name)
    rs.AddLine((i * 100, i * 50), (i * 100 + 100, i * 50))
    rs.AddPolyline([(i * 100, 0), (i * 100 + 100, 0), (i * 100 + 100, i * 50 + 50)])
print(rs.LayerCount(), rs.CurrentLayer(), len(rs.LayerNames()))
`);
  expect("staircase: five new layers were made", countOf(r, "newclass"), 5);
  expect("staircase: five colours were set on them", countOf(r, "classattrs"), 5);
  expect("staircase: ten objects were added (a line and a polyline a step)", countOf(r, "add"), 10);
  expect("staircase: the layers are named Step0 to Step4 in order", r.ops.filter((o) => o[0] === "newclass").map((o) => o[1]), ["Step0", "Step1", "Step2", "Step3", "Step4"]);
  expect("staircase: the script printed the layer count, the current layer and the names", said(r), "7 Step4 7");
  for (let i = 0; i < 5; i++) {
    const line = adds(r)[2 * i];
    const poly = adds(r)[2 * i + 1];
    expect(`staircase step ${i}: the line starts at (${100 * i}, ${50 * i}) mm`, line.a, { x: 100 * i, y: 50 * i });
    expect(`staircase step ${i}: the line ends at (${100 * i + 100}, ${50 * i}) mm`, line.b, { x: 100 * i + 100, y: 50 * i });
    expect(`staircase step ${i}: the polyline's last point is (${100 * i + 100}, ${50 * i + 50})`, poly.points[2], { x: 100 * i + 100, y: 50 * i + 50 });
    expect(`staircase step ${i}: the line is on Step${i}`, addClasses(r)[2 * i], `Step${i}`);
    expect(`staircase step ${i}: the polyline is on Step${i}`, addClasses(r)[2 * i + 1], `Step${i}`);
  }
}

// 2. Points on a circle with text labels.
{
  const r = ranRhino(`${P}
centre = (0, 0, 0)
n = 8
for k in range(n):
    a = 2 * math.pi * k / n
    p = rs.Polar(centre, math.degrees(a), 20)
    rs.AddPoint(p)
    rs.AddText("P%d" % k, p, 2.5)
`);
  expect("labels: eight points and eight texts were added", countOf(r, "add"), 16);
  for (let k = 0; k < 8; k++) {
    const pt = adds(r)[2 * k];
    const tx = adds(r)[2 * k + 1];
    const a = (2 * Math.PI * k) / 8;
    expect(`labels ${k}: a point at (${round3(20 * Math.cos(a))}, ${round3(20 * Math.sin(a))})`, [round3(pt.at.x), round3(pt.at.y)], [round3(20 * Math.cos(a)), round3(20 * Math.sin(a))]);
    expect(`labels ${k}: the point is a point (locus)`, pt.kind, "locus");
    expect(`labels ${k}: the label reads P${k}`, [tx.kind, tx.text], ["text", `P${k}`]);
  }
}

// 3. A grid of boxes with varying heights, grouped and named.
{
  const r = ranRhino(`${P}
ids = []
for gx in range(3):
    for gy in range(3):
        h = 2 + gx + gy
        x, y = gx * 10, gy * 10
        corners = [(x, y, 0), (x + 5, y, 0), (x + 5, y + 5, 0), (x, y + 5, 0),
                   (x, y, h), (x + 5, y, h), (x + 5, y + 5, h), (x, y + 5, h)]
        b = rs.AddBox(corners)
        rs.ObjectName(b, "Box%d%d" % (gx, gy))
        ids.append(b)
rs.AddGroup("Boxes")
rs.AddObjectsToGroup(ids, "Boxes")
for b in ids:
    print(rs.ObjectName(b), rs.ObjectType(b))
print(len(ids), rs.IsGroup("Boxes"), rs.GroupCount(), rs.IsGroupEmpty("Boxes"))
`);
  expect("boxes: each box is six face polygons (54 add steps for nine boxes)", countOf(r, "add"), 54);
  const lines = said(r).split("\n");
  for (let gx = 0; gx < 3; gx++) {
    for (let gy = 0; gy < 3; gy++) {
      expect(`boxes: box ${gx}${gy} is named and is a polysurface (16)`, lines[gx * 3 + gy], `Box${gx}${gy} 16`);
    }
  }
  expect("boxes: nine boxes, a group that holds them", lines[9], "9 True 1 False");
}

// 4. A lofted roof between two polylines.
{
  const r = ranRhino(`${P}
low = rs.AddPolyline([(0, 0, 3), (20, 0, 3), (20, 10, 3), (0, 10, 3), (0, 0, 3)])
high = rs.AddPolyline([(0, 0, 3), (20, 0, 3), (20, 10, 3), (0, 10, 3), (0, 0, 3)])
hi0 = high
high = rs.MoveObject(high, (0, 0, 4))
roof = rs.AddLoftSrf([low, high])[0]
print(rs.IsSurface(roof), rs.ObjectType(roof))
print(rs.IsObject(hi0), rs.ObjectType(low))
`);
  expect("roof: the loft is a surface (bit 8)", said(r).split("\n")[0], "True 8");
  expect("roof: a 3D polyline moved in z keeps its id, and is still a curve", said(r).split("\n")[1], "True 4");
  const moves = r.ops.filter((o) => o[0] === "move3d");
  expect("roof: the move in z is one move3d step of 4 mm up, on the polyline", [moves.length, moves[0]?.[1], moves[0]?.[4]], [1, [(moves[0]?.[1] as unknown[] | undefined)?.[0]], 4]);
}

// 5. A Python 2 script: print statements, xrange, except with a comma, vectors and planes.
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print "start"
total = 0
for i in xrange(4):
    total += i
v = rs.VectorUnitize((3, 4, 0))
print "len", round(rs.VectorLength(v), 6), total
pl = rs.PlaneFromNormal((0, 0, 0), (0, 0, 1))
print "plane", len(pl) if isinstance(pl, (list, tuple)) else type(pl).__name__
try:
    rs.AddCircle("bad", 2)
except Exception, e:
    print "caught", type(e).__name__
`);
  expect("py2: the print statements and xrange ran", said(r).split("\n").slice(0, 2), ["start", "len 1.0 6"]);
  expect("py2: the plane came back and the error was caught", said(r).split("\n").slice(2), ["plane Plane", "caught ValueError"]);
  expect("py2: nothing was drawn", kinds(r), []);
}

// 6. A script using Rhino.Geometry directly and scriptcontext.doc.
{
  const r = ranRhino(`import Rhino
import scriptcontext as sc
from Rhino.Geometry import Point3d, Vector3d, Transform, Line, Plane
ln = Line(Point3d(0, 0, 0), Point3d(10, 0, 0))
sc.doc.Objects.AddLine(ln.From, ln.To)
T = Transform.Rotation(3.141592653589793 / 2, Vector3d(0, 0, 1), Point3d(0, 0, 0))
p = Point3d(10, 0, 0)
p.Transform(T)
print(round(p.X, 6), round(p.Y, 6), Plane.WorldXY.ZAxis.Z)
`);
  expect("geometry: a line from RhinoCommon's Line is added in mm, from its start", adds(r)[0].a, { x: 0, y: 0 });
  expect("geometry: and to its end", adds(r)[0].b, { x: 10, y: 0 });
  expect("geometry: (10, 0) turned 90 degrees about z is (0, 10), and the world plane's normal is up", said(r), "0.0 10.0 1.0");
}

// 7. Reading existing objects from the drawing.
{
  const r = ranRhino(`${P}
for name in ["obj-line", "obj-circle", "obj-poly"]:
    print(name, round(rs.CurveLength(name), 3), rs.ObjectLayer(name))
c = rs.CircleCenterPoint("obj-circle")
print(round(c[0], 3), round(c[1], 3), round(rs.CircleRadius("obj-circle"), 3))
print(repr(rs.ObjectName("obj-text")), rs.IsText("obj-text"))
print(rs.IsLine("obj-line"), rs.IsCircle("obj-circle"), rs.IsPolyline("obj-poly"), rs.IsCurve("obj-text"))
print(rs.ObjectType("obj-line"), rs.ObjectType("obj-circle"), rs.ObjectType("obj-poly"), rs.ObjectType("obj-text"))
`, { snapshot: existing() });
  const out = said(r).split("\n");
  expect("reading: a line's length", out[0], "obj-line 50.0 None");
  expect("reading: a circle's length", out[1], "obj-circle 31.416 None");
  expect("reading: a polyline's length", out[2], "obj-poly 20.0 None");
  expect("reading: the circle's centre and radius", out[3], "10.0 10.0 5.0");
  expect("reading: a text has no name and is a text", out[4], "'' True");
  expect("reading: the kinds of curve", out[5], "True True True False");
  expect("reading: the object types (curves 4, a text 512)", out[6], "4 4 4 512");
}

// 8. A block definition and three inserts.
{
  const r = ranRhino(`${P}
a = rs.AddLine((0, 0), (10, 0))
b = rs.AddCircle((5, 5), 3)
rs.AddBlock([a, b], (0, 0, 0), "Chair")
for x in (0, 40, 80):
    rs.InsertBlock("Chair", (x, 0, 0))
inst = rs.BlockInstances("Chair")
print(len(inst), rs.IsBlock("Chair"), rs.BlockNames())
for i in inst:
    print(rs.BlockInstanceName(i))
`);
  const lines = said(r).split("\n");
  expect("blocks: three inserts of Chair, and Chair is a block", lines[0], "3 True ['Chair']");
  expect("blocks: each instance is named Chair", lines.slice(1), ["Chair", "Chair", "Chair"]);
}

// 9. A user-interaction script with scripted answers.
{
  const r = runRhino(`${P}
p = rs.GetPoint("Pick a point")
objs = rs.GetObjects("Pick things", 0)
d = rs.GetReal("Size", 2.5, 0, 10)
choice = rs.ListBox(["apple", "banana", "cherry"], "Pick", "Fruit")
answer = rs.MessageBox("Keep going?", 4 + 32, "Ask")
print(p[0], p[1], len(objs), d, choice, answer)
`, {
    snapshot: existing(),
    answers: {
      RhinoGetPoint: [{ point: [1, 2, 0] }],
      RhinoGetObjects: [["obj-line", "obj-poly"]],
      RealDialog: [2.25],
      Dialog: [{ item: 1, values: { "10": { sel: [2] } } }],
      YNDialog: [true],
    },
  });
  assert.equal(r.error, null, `the interaction script runs: ${r.error?.message}`);
  const out = said(r).split(" ");
  expect("interaction: the picked point's x", out[0], "1.0");
  expect("interaction: the picked point's y", out[1], "2.0");
  expect("interaction: two objects were picked", out[2], "2");
  expect("interaction: the number is 2.25", out[3], "2.25");
  expect("interaction: the list choice is cherry", out[4], "cherry");
  expect("interaction: Yes gives 6", out[5], "6");
  expect("interaction: the questions were asked in order (the list box closes with DialogClose)", r.asked.map((a) => a[0]), ["RhinoGetPoint", "RhinoGetObjects", "RealDialog", "Dialog", "DialogClose", "YNDialog"]);
}

// 10. A RhinoScript (.rvb) doing a loop of circles.
{
  const vb = `Dim i
For i = 1 To 4
  Rhino.AddCircle Array(i * 10, 0, 0), 2
Next
`;
  const r = runRhino(`import _rvb
src, where = _rvb.translate(${JSON.stringify(vb)})
exec(compile(src, "script.rvb", "exec"), _rvb.runtime())
`);
  assert.equal(r.error, null, `the RhinoScript runs: ${r.error?.message}`);
  expect("rvb: four circles from the loop", countOf(r, "add"), 4);
  for (let i = 0; i < 4; i++) {
    expect(`rvb: circle ${i + 1} is centred at ${(i + 1) * 10} mm`, adds(r)[i].center, { x: (i + 1) * 10, y: 0 });
  }
  expect("rvb: each circle has radius 2 mm", adds(r).map((s) => s.radius), [2, 2, 2, 2]);
}

assert.ok(count >= 80, `only ${count} assertions`);
console.log(`Rhino whole-library smoke: ok (${count} assertions)`);
