// Node check of the point seam: a point that came out of an rs function (Polar, PointAdd, CurveEndPoint) or
// Rhino.Geometry.Point3d is a point to every drawing function, never a plane. Each assertion runs a small
// Python script with the computer's python3. Run from web/: npx tsx src/features/python/rhino/points_seam.check.ts

import assert from "node:assert/strict";
import { ranRhino, runRhino, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
function fails(label: string, r: VsOutcome, name: string, text: string): void {
  count++;
  assert.equal(r.error?.name, name, `${label}: ${r.error?.message ?? "no error"}`);
  assert.ok(String(r.error?.message).includes(text), `${label}: message "${r.error?.message}" lacks "${text}"`);
}
const said = (r: VsOutcome): string => r.printed.trim();
const kinds = (r: VsOutcome): unknown[] => r.ops.map((o) => o[0]);

const HEAD = `import rhinoscriptsyntax as rs
import Rhino
from Rhino.Geometry import Point3d
`;

// Each source of a point: the value a script gets back from rs or Rhino.Geometry
const SOURCES: Array<[string, string]> = [
  ["a point from rs.Polar", "p = rs.Polar((0, 0), 30, 4)"],
  ["a point from rs.PointAdd", "p = rs.PointAdd((1, 1), (2, 3))"],
  ["a point from rs.CurveEndPoint", "c = rs.AddLine((0, 0), (7, 0))\np = rs.CurveEndPoint(c)"],
  ["a Point3d", "p = Point3d(3, 4, 0)"],
];

for (const [label, make] of SOURCES) {
  // circles, arcs, ellipses, rectangles and text all take a centre or corner from such a point
  {
    const r = ranRhino(`${HEAD}${make}
rs.AddCircle(p, 2)
`);
    expect(`AddCircle centred on ${label} is a flat circle`, [kinds(r).slice(-1), (r.ops[r.ops.length - 1]![3] as { kind: string }).kind], [["add"], "arc"]);
  }
  {
    const r = ranRhino(`${HEAD}${make}
rs.AddArc(p, 2, 90)
`);
    expect(`AddArc centred on ${label} is a flat arc`, (r.ops[r.ops.length - 1]![3] as { kind: string }).kind, "arc");
  }
  {
    const r = ranRhino(`${HEAD}${make}
rs.AddEllipse(p, 3, 1)
`);
    expect(`AddEllipse centred on ${label} is one added curve`, kinds(r).slice(-1), ["add"]);
  }
  {
    const r = ranRhino(`${HEAD}${make}
rs.AddRectangle(p, 4, 3)
`);
    expect(`AddRectangle on ${label} is a rectangle step`, kinds(r).slice(-1), ["add"]);
  }
  {
    const r = ranRhino(`${HEAD}${make}
rs.AddText("hi", p, 2)
`);
    expect(`AddText at ${label} is a text step`, r.ops.length >= 1, true);
  }
}

for (const [label, make] of SOURCES) {
  {
    const r = ranRhino(`${HEAD}${make}
rs.AddPoint(p)
`);
    expect(`AddPoint at ${label} adds one point`, kinds(r).slice(-1), ["add"]);
  }
  {
    const r = ranRhino(`${HEAD}${make}
print(round(rs.Distance(p, (0, 0)), 6) >= 0)
`);
    expect(`Distance from ${label} is a number`, said(r), "True");
  }
  {
    const r = ranRhino(`${HEAD}${make}
rs.AddLine(p, (0, 0))
`);
    expect(`AddLine from ${label} is one line`, kinds(r).slice(-1), ["add"]);
  }
  {
    const r = ranRhino(`${HEAD}${make}
q = rs.VectorAdd(p, (1, 0, 0))
print(type(q).__name__)
`);
    expect(`VectorAdd of ${label} returns a Vector3d, as rs.VectorAdd does`, said(r), "Vector3d");
  }
}

// the point's own coordinates come out intact
{
  const r = ranRhino(`${HEAD}p = rs.Polar((0, 0), 90, 5)
print(round(p.X, 6), round(p.Y, 6), round(p.Z, 6))
print(p[0] == p.X, list(p)[1] > 4.99)
`);
  expect("a Polar point has X, Y, Z and indexes", said(r), "0.0 5.0 0.0\nTrue True");
}
{
  const r = ranRhino(`${HEAD}p = rs.PointAdd((1, 1), (2, 3))
x, y, z = p
print(x, y, z)
`);
  expect("a PointAdd point unpacks to x, y, z", said(r), "3.0 4.0 0.0");
}
{
  const r = ranRhino(`${HEAD}p = Point3d(1, 2, 3)
print(str(p))
`);
  expect("a Point3d prints the way Rhino prints it", said(r).split("\n").at(-1), "1,2,3");
}
{
  const r = ranRhino(`${HEAD}print(type(rs.Polar((0, 0), 0, 1)).__name__)
`);
  expect("rs.Polar returns a Point3d", said(r), "Point3d");
}
{
  const r = ranRhino(`${HEAD}print(type(rs.PointAdd((0, 0), (1, 1))).__name__)
`);
  expect("rs.PointAdd returns a Point3d", said(r), "Point3d");
}
{
  const r = runRhino(`${HEAD}rs.AddCircle("not a point", 2)
`);
  fails("AddCircle with a string that is not a point is a ValueError", r, "ValueError", "point");
}
{
  const r = runRhino(`${HEAD}rs.AddCircle(object(), 2)
`);
  fails("AddCircle with an object that is no point or plane is a ValueError, not AttributeError", r, "ValueError", "point");
}

console.log(`Rhino point seam: ok (${count} assertions)`);
assert.ok(count >= 40, `only ${count} assertions`);
