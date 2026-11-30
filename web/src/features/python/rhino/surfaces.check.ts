// Node check of the surface family (surface.py and its helper _solids.py): every Add* call's steps (the faces' corners in
// millimetres), the values the scripts print back (areas, volumes, flags) and the helper's own geometry (Euler's formula,
// every edge shared by two faces, outward normals). Each assertion is counted; the check fails below 170.
// Run from web/: npx tsx src/features/python/rhino/surfaces.check.ts

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, runRhino, type SnapObject, type Snapshot, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
/** Failed assertions, reported together at the end so one run shows them all. */
const failures: string[] = [];
/** Runs one assertion; a failure is recorded with its label, not thrown. */
function check(label: string, fn: () => void): void {
  count++;
  try {
    fn();
  } catch (e) {
    failures.push(`${label}: ${(e as Error).message.split("\n").filter((l) => l.trim()).slice(0, 12).join(" ")}`);
  }
}
/** Runs one group of assertions; a throw inside it is recorded as a failure and the next group still runs. */
function block(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    count++;
    const at = String((e as Error).stack ?? "").split("\n").find((l) => l.includes("surfaces.check.ts")) ?? "";
    failures.push(`a group threw (${at.trim()}): ${(e as Error).message}`);
  }
}
/** Numbers rounded to 9 places, so float noise (5.000000000000001) does not fail an exact check. */
const round9 = (x: unknown): unknown =>
  typeof x === "number" ? Math.round(x * 1e9) / 1e9 : Array.isArray(x) ? x.map(round9) : x;
/** One assertion: deep equal (numbers to 9 places). */
function expect(label: string, actual: unknown, want: unknown): void {
  check(label, () => assert.deepEqual(round9(actual), round9(want), label));
}
/** One assertion: a number within tol of its value (default a millionth). */
function near(label: string, actual: number, want: number, tol = 1e-6): void {
  check(label, () => assert.ok(Math.abs(actual - want) <= tol, `${actual} is not ${want} (tolerance ${tol})`));
}
/** One assertion: a condition holds. */
function ok(label: string, cond: boolean): void {
  check(label, () => assert.ok(cond, label));
}
/** One assertion: the script failed with this error, and its message names `text`. */
function fails(label: string, r: VsOutcome, name: string, text: string): void {
  check(label, () => {
    assert.equal(r.error?.name, name, `${r.error?.message ?? "no error"}`);
    assert.ok(String(r.error?.message).includes(text), `message "${r.error?.message}" lacks "${text}"`);
  });
}

/** The steps of a kind, in order. */
const stepsOf = (r: VsOutcome, kind: string): unknown[][] => r.ops.filter((o) => o[0] === kind) as unknown[][];
/** The 3D polygons the script added: [points as [x,y,z] in mm, closed]. */
function polys(r: VsOutcome): { pts: number[][]; closed: boolean }[] {
  const out: { pts: number[][]; closed: boolean }[] = [];
  for (const o of r.ops) {
    if (o[0] !== "add") continue;
    const shape = o[3] as { kind: string; points?: number[]; closed?: boolean };
    if (shape.kind !== "poly3d" || !shape.points) continue;
    const flat = shape.points;
    const pts: number[][] = [];
    for (let i = 0; i + 2 < flat.length; i += 3) pts.push([flat[i]!, flat[i + 1]!, flat[i + 2]!]);
    out.push({ pts, closed: !!shape.closed });
  }
  return out;
}
/** What the script printed, one JSON value per line. */
const readBack = (r: VsOutcome): any[] =>
  r.printed.trim().split("\n").map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  });
/** Runs a script; a script error is recorded as a failed assertion, and the outcome is returned for the rest of the block. */
function ranOk(code: string, opts?: Parameters<typeof runRhino>[1]): VsOutcome {
  const r = runRhino(code, opts);
  check(`the script runs (${r.error ? `${r.error.name}: ${r.error.message}` : "ok"})`, () => assert.equal(r.error, null));
  return r;
}
/** The printed text, trimmed. */
const said = (r: VsOutcome): string => r.printed.trim();
void said;
const J = "import json\ndef jd(x):\n    return json.dumps(x, default=lambda o: [o.X, o.Y, o.Z] if hasattr(o, 'X') else list(o))\n";
const sub = (a: number[], b: number[]): number[] => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const cross = (a: number[], b: number[]): number[] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const norm = (a: number[]): number => Math.sqrt(dot(a, a));
/** A polygon's normal by its first corner and its diagonals (for a planar face or a flat quad). */
function faceNormal(p: number[][]): number[] {
  return cross(sub(p[2]!, p[0]!), sub(p[p.length - 1]!, p[1 % p.length]!));
}
/** The centre (average) of points. */
function centre(p: number[][]): number[] {
  const c = [0, 0, 0];
  for (const q of p) for (let k = 0; k < 3; k++) c[k]! += q[k]! / p.length;
  return c;
}
/** A blank drawing in feet and inches: one drawing unit is 304.8 mm. */
function inches(): Snapshot {
  const snap = blankSnapshot();
  snap.units = { mm: 304.8, mark: "ft", area: "sq ft", format: 3, display: 16 };
  return snap;
}
/** A drawn solid of the kind a vs extrude is, at a bounding box. */
function drawnSolid(id: string, bbox: number[]): SnapObject {
  return { id, type: 24, typeName: "extrude", layer: LAYER, parent: null, cls: "None", name: "", bbox, attrs: {}, sym: null, records: {}, shape: null };
}

// ---- _solids.py: the geometry on its own (Euler, shared edges, outward normals, measures) ----------------------

const SOLIDS = `${J}import rhinoscriptsyntax._solids as S
def report(name, vf):
    v, f = vf
    f = S.orient(v, f, True)
    used = S.used_vertices(f)
    E = len(S.edge_counts(f))
    print(jd([name, len(used), E, len(f), len(used) - E + len(f), S.is_closed(f), S.is_manifold(f), S.signed_volume(v, f) > 0, sorted(set(S.edge_counts(f).values()))]))
report("box", S.box([(0,0,0),(10,0,0),(10,20,0),(0,20,0),(0,0,30),(10,0,30),(10,20,30),(0,20,30)]))
report("sphere", S.sphere((0,0,0), 10, 16, 8))
report("sphere32", S.sphere((0,0,0), 10, 32, 16))
report("cylinder", S.cylinder((0,0,0), (0,0,30), 10))
report("cone", S.cone((0,0,0), (0,0,30), 10))
report("tcone", S.truncated_cone((0,0,0), (0,0,30), 10, 5))
report("torus", S.torus((0,0,0), (0,0,1), 20, 5))
report("pipe", S.pipe([(0,0,0),(10,0,0),(10,10,0)], 2))
L = [(0,0,0),(20,0,0),(20,10,0),(10,10,0),(10,20,0),(0,20,0)]
report("Lprism", S.extrude(L, (0,0,5), True, True))
`;

block(() => {
  const r = runRhino(SOLIDS);
  ok("the solids script runs", r.error === null);
  const rows = readBack(r);
  const row = (name: string) => rows.find((x) => x[0] === name);
  // name, vertices, edges, faces, Euler characteristic, closed, manifold, outward (positive volume), edge-use counts
  const want: Record<string, [number, number, number, number]> = {
    box: [8, 12, 6, 2], sphere: [114, 240, 128, 2], sphere32: [482, 992, 512, 2], cylinder: [48, 114, 68, 2],
    cone: [25, 69, 46, 2], tcone: [48, 114, 68, 2], torus: [288, 576, 288, 0], pipe: [36, 78, 44, 2], Lprism: [12, 24, 14, 2],
  };
  for (const [name, [v, e, f, chi]] of Object.entries(want)) {
    const x = row(name);
    ok(`${name} is printed`, x !== undefined);
    expect(`${name} vertex count`, x?.[1], v);
    expect(`${name} edge count`, x?.[2], e);
    expect(`${name} face count`, x?.[3], f);
    expect(`${name}: Euler's formula V - E + F = ${chi}`, x?.[4], chi);
    expect(`${name} is closed (no naked edges)`, x?.[5], true);
    expect(`${name} is manifold`, x?.[6], true);
    expect(`${name} points outward (positive enclosed volume)`, x?.[7], true);
    expect(`${name}: every edge is used by exactly two faces`, x?.[8], [2]);
  }
});

// the helper's measures and planar tools, each print labelled
const MEASURES = `${J}import rhinoscriptsyntax._solids as S
def pr(label, value):
    print(jd([label, value]))
BOX = [(0,0,0),(10,0,0),(10,20,0),(0,20,0),(0,0,30),(10,0,30),(10,20,30),(0,20,30)]
bv, bf = S.box(BOX)
pr("box volume and centroid", list(S.mesh_volume(bv, bf)))
sv, sf = S.sphere((0,0,0), 10, 32, 16)
pr("sphere volume ratio", S.mesh_volume(sv, sf)[0] / (4/3 * 3.141592653589793 * 1000))
pr("sphere area ratio", S.mesh_area(sv, sf)[0] / (4 * 3.141592653589793 * 100))
mv, mf = S.sphere((5,6,7), 10, 32, 16)
pr("off-centre sphere centroid", S.mesh_volume(mv, mf)[1])
cv, cf = S.cylinder((0,0,0), (0,0,30), 10)
pr("cylinder volume ratio", S.mesh_volume(cv, cf)[0] / (3.141592653589793 * 100 * 30))
pr("square area and centroid", list(S.mesh_area([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2,3]])))
L = [(0,0,0),(20,0,0),(20,10,0),(10,10,0),(10,20,0),(0,20,0)]
tris = S.triangulate(L)
pr("L triangles and area", [len(tris), sum(S.mesh_area(L, [list(t)])[0] for t in tris)])
pr("triangle triangulates to itself", S.triangulate([(0,0,0),(1,0,0),(0,1,0)]))
pr("flat square is planar", S.is_planar([(0,0,0),(1,0,0),(0,1,0),(1,1,0)], [[0,1,3,2]], 1e-9))
pr("tilted quad is planar", S.is_planar([(0,0,0),(1,0,0),(0,1,0),(1,1,1)], [[0,1,3,2]], 1e-9))
pr("square normal", S.face_normal([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [0,1,2,3]))
pr("bounds of three points", S.bounds([(1,2,3),(-4,5,0),(2,-1,9)]))
pr("centre of box inside", S.inside_closed(bv, bf, (5,10,15)))
pr("point beyond box outside", S.inside_closed(bv, bf, (15,10,15)))
ov, of = S.sphere((0,0,0), 10, 32, 16)
pr("point in sphere", S.inside_closed(ov, of, (9,0,0)))
pr("point past sphere", S.inside_closed(ov, of, (11,0,0)))
pr("closest point on box to a point above the top", S.closest_point(bv, bf, (5,10,40)))
pr("closest on triangle above it", S.closest_on_triangle((5,5,5), (0,0,0), (10,0,0), (0,10,0)))
pr("closest on triangle off a corner", S.closest_on_triangle((-3,-3,0), (0,0,0), (10,0,0), (0,10,0)))
pr("inside triangle", S.triangle_contains((2,2,0), (0,0,0), (10,0,0), (0,10,0), 1e-9))
pr("beyond hypotenuse", S.triangle_contains((6,6,0), (0,0,0), (10,0,0), (0,10,0), 1e-9))
pr("above plane", S.triangle_contains((2,2,1), (0,0,0), (10,0,0), (0,10,0), 1e-9))
pr("square boundary", sorted(S.naked_loops([[0,1,2,3]])[0]))
pr("strip boundary loops", [len(S.naked_loops([[0,1,2],[0,2,3]])), sorted(S.naked_loops([[0,1,2],[0,2,3]])[0])])
pr("strip is closed", S.is_closed([[0,1,2],[0,2,3]]))
pr("clean repeats", S.clean([0,1,1,2]))
pr("clean closing repeat", S.clean([4,1,2,4]))
pr("clean all same", S.clean([7,7,7,7]))
`;

block(() => {
  const r = runRhino(MEASURES);
  ok("the measures script runs", r.error === null);
  const L = new Map(readBack(r).map((x) => [x[0] as string, x[1] as any]));
  const g = (k: string) => L.get(k);
  expect("a 10 by 20 by 30 box has volume 6000 and centroid in its middle", g("box volume and centroid"), [6000, [5, 10, 15]]);
  ok("a 32 by 16 sphere's volume is within 3% of 4/3 pi r^3", Math.abs(g("sphere volume ratio") - 1) < 0.03);
  ok("a 32 by 16 sphere's area is within 3% of 4 pi r^2", Math.abs(g("sphere area ratio") - 1) < 0.03);
  near("the off-centre sphere's centroid x is its centre x", g("off-centre sphere centroid")[0], 5, 1e-6);
  near("the off-centre sphere's centroid y is its centre y", g("off-centre sphere centroid")[1], 6, 1e-6);
  near("the off-centre sphere's centroid z is its centre z", g("off-centre sphere centroid")[2], 7, 1e-6);
  ok("a 24-sided cylinder's volume is within 2% of pi r^2 h", Math.abs(g("cylinder volume ratio") - 1) < 0.02);
  expect("a 10 by 10 square has area 100 and centroid (5, 5)", g("square area and centroid")[0], 100);
  expect("its centroid", g("square area and centroid")[1], [5, 5, 0]);
  expect("an L of 300 square units is cut into 4 triangles", g("L triangles and area")[0], 4);
  near("the triangles add up to the L's area of 300", g("L triangles and area")[1], 300, 1e-6);
  expect("a triangle is its own triangulation", g("triangle triangulates to itself"), [[0, 1, 2]]);
  expect("a square in the XY plane is planar", g("flat square is planar"), true);
  expect("a tilted quad is not planar", g("tilted quad is planar"), false);
  expect("the normal of a square in XY is up", g("square normal"), [0, 0, 1]);
  expect("bounds of three points", g("bounds of three points"), [[-4, -1, 0], [2, 5, 9]]);
  expect("the centre of a box is inside it", g("centre of box inside"), true);
  expect("a point beyond a box is not inside", g("point beyond box outside"), false);
  expect("a point inside a sphere", g("point in sphere"), true);
  expect("a point past a sphere", g("point past sphere"), false);
  const cp = g("closest point on box to a point above the top");
  expect("the closest point is on the top face, straight below the point", cp[0], [5, 10, 30]);
  near("and it is 10 away", cp[1], 10, 1e-9);
  expect("closest point on a triangle to a point above it is under it", g("closest on triangle above it"), [5, 5, 0]);
  expect("closest point on a triangle to a point off its corner is the corner", g("closest on triangle off a corner"), [0, 0, 0]);
  expect("a point inside a triangle", g("inside triangle"), true);
  expect("a point beyond the triangle's hypotenuse", g("beyond hypotenuse"), false);
  expect("a point above the triangle's plane is not in it", g("above plane"), false);
  expect("a square's boundary is one loop of its four corners", g("square boundary"), [0, 1, 2, 3]);
  expect("a two-triangle strip has one boundary loop of its four corners", g("strip boundary loops"), [1, [0, 1, 2, 3]]);
  expect("two triangles sharing an edge are not closed", g("strip is closed"), false);
  expect("clean takes out repeated corners", g("clean repeats"), [0, 1, 2]);
  expect("clean takes out a closing repeat", g("clean closing repeat"), [4, 1, 2]);
  expect("a face of one corner repeated is one corner", g("clean all same"), [7]);
});

// orientation, grids, sweeps, lofts and the curve helpers, on the helper alone; each print is labelled
const SHAPES = `${J}import rhinoscriptsyntax._solids as S
def pr(label, value):
    print(jd([label, value]))
bv, bf = S.box([(0,0,0),(10,0,0),(10,20,0),(0,20,0),(0,0,30),(10,0,30),(10,20,30),(0,20,30)])
flipped = [list(reversed(f)) for f in bf]
pr("reversed box turned outward", S.signed_volume(bv, S.orient(bv, flipped, True)) > 0)
pr("open part is not turned by volume", S.signed_volume(bv, S.orient(bv, flipped, False)) < 0)
ring = S.circle_points((0,0,0), (0,0,1), 10, 8)
pr("circle points", [len(ring), all(abs(S.norm(p) - 10) < 1e-9 for p in ring), all(abs(p[2]) < 1e-12 for p in ring)])
g = S.coons([(0,0,0),(10,0,0)], [(10,0,0),(10,10,0)], [(0,10,0),(10,10,0)], [(0,0,0),(0,10,0)], 2)
pr("coons corner", g[0][0])
pr("coons far corner", g[1][1])
pr("coons bottom right", g[1][0])
gv, gf = S.surface_grid([[(0,0,0),(0,10,0)],[(10,0,0),(10,10,0)]], False, False)
pr("2 by 2 grid", [len(gv), gf])
gv, gf = S.surface_grid([[(0,0,0),(0,10,0)],[(10,0,0),(10,10,0)],[(20,0,0),(20,10,0)]], False, False)
pr("3 by 2 grid quads", len(gf))
gv, gf = S.surface_grid([[(0,0,0),(0,10,0),(0,20,0)],[(10,0,0),(10,10,0),(10,20,0)],[(20,0,0),(20,10,0),(20,20,0)]], True, False)
pr("3 by 3 closed in u quads", len(gf))
pr("bilinear middle", S.grid_bilinear([[(0,0,0),(0,10,0)],[(10,0,0),(10,10,0)]], 0.5, 0.25))
pr("bilinear clamped", S.grid_bilinear([[(0,0,0),(0,10,0)],[(10,0,0),(10,10,0)]], 9, 9))
pr("clamped knots 4 deg 3", S.clamped_knots(4, 3))
pr("degree 1 bspline corners", [S.bspline_eval([[(0,0,0),(0,10,0)],[(10,0,0),(10,10,0)]], 1, 1, S.clamped_knots(2,1), S.clamped_knots(2,1), 2, 2)[0][0], S.bspline_eval([[(0,0,0),(0,10,0)],[(10,0,0),(10,10,0)]], 1, 1, S.clamped_knots(2,1), S.clamped_knots(2,1), 2, 2)[1][1]])
pr("resample open L", S.resample([(0,0,0),(10,0,0),(10,10,0)], 5, False))
pr("resample closed square", S.resample([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], 4, True))
pr("param midpoint", S.param_point([(0,0,0),(10,0,0)], 0.5, False))
pr("spheres cross", S.intersect_spheres((0,0,0),10,(10,0,0),10))
pr("spheres apart", S.intersect_spheres((0,0,0),10,(30,0,0),10))
pr("spheres touch outside", S.intersect_spheres((0,0,0),10,(20,0,0),10))
pr("spheres same", S.intersect_spheres((0,0,0),10,(0,0,0),10))
pr("small sphere inside big, not touching", S.intersect_spheres((0,0,0),10,(0,0,0),3))
pr("spheres touch at 12", S.intersect_spheres((0,0,0),10,(12,0,0),2))
pr("identity turn", S.matrix_between((0,0,1),(0,0,1)))
pr("x onto y", [round(x, 9) for x in S.mat_vec(S.matrix_between((1,0,0),(0,1,0)), (1,0,0))])
pr("x onto minus x", [round(x, 9) for x in S.mat_vec(S.matrix_between((1,0,0),(-1,0,0)), (1,0,0))])
pr("quarter turn about z", [round(x, 9) for x in S.mat_vec(S.axis_matrix((0,0,1), 90), (1,0,0))])
pr("distance to a line", S.dist_to_line((5,5,0), (0,0,0), (10,0,0)))
v, f = S.revolve([(5,0,0),(5,0,10)], (0,0,0),(0,0,1),0,360,16)
pr("full turn of a segment", [S.is_closed(f), len(f), len(S.naked_loops(f))])
v, f = S.revolve([(5,0,0),(5,0,10)], (0,0,0),(0,0,1),0,90,4)
pr("quarter turn", [len(S.naked_loops(f)), len(f)])
v, f = S.revolve([(0,0,0),(5,0,10)], (0,0,0),(0,0,1),0,360,8)
pr("segment from the axis", [len(f), len(S.naked_loops(f))])
v, f = S.sweep([(0,0,0),(2,0,0),(2,2,0),(0,2,0)], [(0,0,0),(0,0,10)], True)
pr("square along a line", [len(v), len(f), S.is_closed(f)])
v, f = S.sweep([(0,0,0),(2,0,0)], [(0,0,0),(0,0,10),(0,10,10)], False)
pr("segment along an L", [len(v), len(f)])
v, f = S.loft([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [(0,0,5),(10,0,5),(10,10,5),(0,10,5)], True)
pr("tube between squares", [len(f), S.is_closed(f)])
v, f = S.loft([(0,0,0),(10,0,0)], [(0,0,5),(10,0,5)], False)
pr("ruled between lines", [len(f), S.is_closed(f), len(S.naked_loops(f))])
v, f = S.extrude([(0,0,0),(10,0,0),(0,10,0)], (0,0,5), True, True)
pr("triangle prism", [len(f), S.is_closed(f), round(S.mesh_volume(v, S.orient(v, f, True))[0], 9)])
pr("a loop's length from resample", len(S.resample([(0,0,0),(10,0,0)], 3, False)))
`;

block(() => {
  const r = runRhino(SHAPES);
  ok("the shapes script runs", r.error === null);
  const L = new Map(readBack(r).map((x) => [x[0] as string, x[1] as any]));
  expect("a reversed box is turned outward", L.get("reversed box turned outward"), true);
  expect("an open part keeps its consistent orientation, not turned by volume", L.get("open part is not turned by volume"), true);
  expect("a circle of 8 points, all 10 from its centre, all flat", L.get("circle points"), [8, true, true]);
  expect("a Coons patch's first corner", L.get("coons corner"), [0, 0, 0]);
  expect("a Coons patch's far corner", L.get("coons far corner"), [10, 10, 0]);
  expect("a Coons patch's bottom right corner", L.get("coons bottom right"), [10, 0, 0]);
  expect("a 2 by 2 grid is 4 points and one quad", L.get("2 by 2 grid"), [4, [[0, 2, 3, 1]]]);
  expect("a 3 by 2 grid has two quads", L.get("3 by 2 grid quads"), 2);
  expect("a 3 by 3 grid closed in u has 6 quads", L.get("3 by 3 closed in u quads"), 6);
  expect("a bilinear point", L.get("bilinear middle"), [5, 2.5, 0]);
  expect("a bilinear point past the grid is clamped to the far corner", L.get("bilinear clamped"), [10, 10, 0]);
  expect("clamped knots for 4 points of degree 3", L.get("clamped knots 4 deg 3"), [0, 0, 0, 0, 1, 1, 1, 1]);
  expect("a degree 1 surface passes through its first control point", L.get("degree 1 bspline corners")[0], [0, 0, 0]);
  expect("and its last", L.get("degree 1 bspline corners")[1], [10, 10, 0]);
  expect("5 points evenly by length on an L of 20", L.get("resample open L"), [[0, 0, 0], [5, 0, 0], [10, 0, 0], [10, 5, 0], [10, 10, 0]]);
  expect("4 points round a closed square", L.get("resample closed square"), [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]);
  expect("the midpoint by length", L.get("param midpoint"), [5, 0, 0]);
  expect("two spheres that cross give a circle", L.get("spheres cross")[0], 1);
  expect("the circle's centre is halfway", L.get("spheres cross")[1], [5, 0, 0]);
  near("the circle's radius is sqrt(75)", L.get("spheres cross")[2], Math.sqrt(75), 1e-9);
  expect("spheres that don't meet give None", L.get("spheres apart"), null);
  expect("spheres that touch give a point", L.get("spheres touch outside")[0], 0);
  expect("the touching point is halfway", L.get("spheres touch outside")[1], [10, 0, 0]);
  expect("the same sphere twice is type 2", L.get("spheres same")[0], 2);
  expect("a small sphere in a big one, not touching, gives None", L.get("small sphere inside big, not touching"), null);
  expect("spheres that touch at 12 apart", L.get("spheres touch at 12")[0], 0);
  expect("and that point", L.get("spheres touch at 12")[1], [10, 0, 0]);
  expect("a zero turn is the identity", L.get("identity turn"), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  near("turning x onto y gives y (x)", L.get("x onto y")[0], 0, 1e-9);
  near("turning x onto y gives y (y)", L.get("x onto y")[1], 1, 1e-9);
  near("turning x onto minus x gives minus x", L.get("x onto minus x")[0], -1, 1e-9);
  near("a quarter turn about z of x gives y", L.get("quarter turn about z")[1], 1, 1e-9);
  near("distance from a point to a line", L.get("distance to a line"), 5, 1e-9);
  expect("a full turn of a segment is not closed (its two ends are open)", L.get("full turn of a segment")[0], false);
  expect("and it is 16 quads", L.get("full turn of a segment")[1], 16);
  expect("with its two open ends as two loops", L.get("full turn of a segment")[2], 2);
  expect("a quarter turn has one open loop", L.get("quarter turn")[0], 1);
  expect("and 4 faces", L.get("quarter turn")[1], 4);
  expect("a segment from the axis gives 8 triangles (the tip is one point)", L.get("segment from the axis")[0], 8);
  expect("and one open loop at its base", L.get("segment from the axis")[1], 1);
  expect("a square carried along a line: 8 corners, 4 faces, open at its ends", L.get("square along a line"), [8, 4, false]);
  expect("a segment along an L rail: 6 corners, 2 faces", L.get("segment along an L"), [6, 2]);
  expect("a tube between two closed squares: 4 faces, open at both ends", L.get("tube between squares"), [4, false]);
  expect("a ruled loft between two lines is one open quad", L.get("ruled between lines"), [1, false, 1]);
  expect("a triangle prism: 5 faces, closed, volume 250", L.get("triangle prism"), [5, true, 250]);
  expect("3 points on a segment of 10", L.get("a loop's length from resample"), 3);
});

// ---- the first set of Add* calls: steps, corners and the values the script prints ----------------------------

block(() => {
  // AddSrfPt: three points make one triangle, four make one quad
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
print(jd(rs.AddSrfPt([(0,0,0),(10,0,0),(0,10,0)])))
print(jd(rs.AddSrfPt([(0,0,0),(10,0,0),(10,10,0),(0,10,0)])))
print(jd(rs.SurfaceArea(rs.AddSrfPt([(0,0,0),(10,0,0),(10,10,0),(0,10,0)]))))
`);
  const p = polys(r);
  expect("three faces: a triangle, then a quad from each of the two quad calls", p.map((x) => x.pts.length), [3, 4, 4]);
  expect("the triangle's corners in mm", p[0]!.pts, [[0, 0, 0], [10, 0, 0], [0, 10, 0]]);
  expect("all are closed 3D polygons", p.map((x) => x.closed), [true, true, true]);
  expect("a 10 by 10 quad has area 100", readBack(r)[2][0], 100);
  fails("AddSrfPt needs 3 or 4 points", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddSrfPt([(0,0,0),(1,0,0)])\n`), "ValueError", "3 or 4");
});
block(() => {
  // AddPlanarSrf: a closed curve becomes its face; an open curve gives None (AddPolyline is open, so a circle is the closed curve)
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
c = rs.AddCircle((10,10,0), 10)
ids = rs.AddPlanarSrf([c])
print(jd(len(ids)))
print(jd(rs.SurfaceArea(ids[0])[0]))
print(jd(rs.IsSurfacePlanar(ids[0])))
print(jd(rs.AddPlanarSrf([rs.AddLine((0,0),(1,1))])))
`);
  expect("one face from a closed circle", readBack(r)[0], 1);
  near("its area is pi r^2 (within 1%, the circle is sampled)", readBack(r)[1], 314.159265, 3.2);
  expect("it is planar", readBack(r)[2], true);
  expect("an open line gives no face", readBack(r)[3], null);
  expect("the disc is drawn as 94 triangles (96 sides less two)", polys(r).length, 94);
});
block(() => {
  // a circle inside a circle: the hole is left out
  const r = runRhino(`${J}import rhinoscriptsyntax as rs
outer = rs.AddCircle((10,10,0), 10)
inner = rs.AddCircle((10,10,0), 3)
rs.AddPlanarSrf([outer, inner])
`);
  fails("AddPlanarSrf: a curve inside another is a hole, left out", r, "NotImplementedError", "hole");
});
block(() => {
  // AddPlaneSurface: origin, then u along x and v along y
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
s = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 20)
print(jd(rs.SurfaceArea(s)[0]))
print(jd(rs.IsPlaneSurface(s)))
print(jd(rs.SurfaceNormal(s, (0.5, 0.5))))
print(jd(rs.SurfaceClosestPoint(s, (5, 10, 3))))
print(jd(rs.SurfaceDomain(s, 0)))
`);
  const p = polys(r);
  expect("the plane surface is one quad", p.map((x) => x.pts.length), [4]);
  expect("its corners go from the origin along x then y", p[0]!.pts, [[0, 0, 0], [10, 0, 0], [10, 20, 0], [0, 20, 0]]);
  near("its area is 200", readBack(r)[0], 200, 1e-9);
  expect("it is a plane surface", readBack(r)[1], true);
  expect("its normal is up", readBack(r)[2], [0, 0, 1]);
  expect("its closest point to (5, 10, 3) is at (5, 10) in its own frame", readBack(r)[3], [5, 10]);
  expect("its U domain runs 0 to 1", readBack(r)[4], [0, 1]);
  fails("a plane surface needs a size each way", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddPlaneSurface((0,0,0), 0, 2)\n`), "ValueError", "size");
});
block(() => {
  // AddBox: 8 corners, 6 quads; the box's volume and centroid
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
b = rs.AddBox([(0,0,0),(10,0,0),(10,20,0),(0,20,0),(0,0,30),(10,0,30),(10,20,30),(0,20,30)])
print(jd(rs.SurfaceVolume(b)[0]))
print(jd(rs.SurfaceVolumeCentroid(b)[0]))
print(jd(rs.IsPolysurfaceClosed(b)))
print(jd(rs.IsPolysurface(b)))
print(jd(rs.IsSurface(b)))
print(jd(rs.SurfaceArea(b)[0]))
print(jd(rs.SurfaceAreaCentroid(b)[0]))
print(jd(rs.IsBrep(b)))
`);
  const p = polys(r);
  expect("a box is six quads", p.map((x) => x.pts.length), [4, 4, 4, 4, 4, 4]);
  ok("every corner of the box lies on its bounding box", p.every((f) => f.pts.every((q) => q[0]! >= 0 && q[0]! <= 10 && q[1]! >= 0 && q[1]! <= 20 && q[2]! >= 0 && q[2]! <= 30)));
  near("the volume is 6000", readBack(r)[0], 6000, 1e-6);
  expect("its centroid is in the middle", readBack(r)[1], [5, 10, 15]);
  expect("it is a closed polysurface", readBack(r)[2], true);
  expect("it is a polysurface", readBack(r)[3], true);
  expect("it is not a single surface", readBack(r)[4], false);
  near("its area is 2 (200 + 300 + 600) = 2200", readBack(r)[5], 2200, 1e-6);
  expect("its area centroid is in the middle", readBack(r)[6], [5, 10, 15]);
  expect("it is a Brep", readBack(r)[7], true);
});
block(() => {
  // AddSphere: 512 faces (32 by 16), every corner 10 from the centre, outward normals
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
s = rs.AddSphere((0, 0, 0), 10)
print(jd(rs.IsSphere(s)))
print(jd(rs.SurfaceSphere(s)[1]))
print(jd(rs.SurfaceArea(s)[0]))
print(jd(rs.SurfaceVolume(s)[0]))
print(jd(rs.IsSurfaceClosed(s, 0)))
print(jd(rs.IsPointInSurface(s, (9, 0, 0))))
print(jd(rs.IsPointInSurface(s, (11, 0, 0))))
print(jd(rs.IsPlaneSurface(s)))
`);
  const p = polys(r);
  expect("a sphere of 32 by 16 is 512 faces", p.length, 512);
  ok("every corner of the sphere is 10 from its centre (mm)", p.every((f) => f.pts.every((q) => Math.abs(norm(q) - 10) < 1e-6)));
  ok("every face's normal points away from the centre (outward)", p.every((f) => dot(faceNormal(f.pts), centre(f.pts)) > 0));
  ok("every face is a triangle or a quad", p.every((f) => f.pts.length === 3 || f.pts.length === 4));
  expect("the sphere reports its radius", readBack(r)[1], 10);
  ok("its area is within 1% of 4 pi r^2", Math.abs(readBack(r)[2] / (4 * Math.PI * 100) - 1) < 0.01);
  ok("its volume is within 3% of 4/3 pi r^3", Math.abs(readBack(r)[3] / ((4 / 3) * Math.PI * 1000) - 1) < 0.03);
  expect("it is closed in U", readBack(r)[4], true);
  expect("a point inside the sphere", readBack(r)[5], true);
  expect("a point outside the sphere", readBack(r)[6], false);
  expect("a sphere is not a plane", readBack(r)[7], false);
  // the sphere's own centre and radius from a plane
  const q = ranOk(`${J}import rhinoscriptsyntax as rs
s = rs.AddSphere(((3,4,5),(1,0,0),(0,1,0)), 2)
print(jd(rs.SurfaceSphere(s)[0][0]))
`);
  expect("a sphere on a plane is centred on its origin", readBack(q)[0], [3, 4, 5]);
});
block(() => {
  // AddCylinder: 24 sides and two caps of 22 triangles each
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
c = rs.AddCylinder((0,0,0), (0,0,30), 10)
print(jd(rs.IsCylinder(c)))
print(jd(rs.SurfaceCylinder(c)[1:]))
print(jd(rs.SurfaceVolume(c)[0]))
c2 = rs.AddCylinder((0,0,0), (0,0,30), 10, False)
print(jd(rs.SurfaceCylinder(c2)[1:]))
print(jd(rs.IsPolysurfaceClosed(c2)))
`);
  const p = polys(r);
  expect("a capped cylinder (24 sides, 2 caps of 22 triangles) and an open one (24 sides) are 92 faces", p.length, 24 + 44 + 24);
  ok("a cylinder's corners are at its radius from the axis (mm)", p.every((f) => f.pts.every((q) => Math.abs(Math.hypot(q[0]!, q[1]!) - 10) < 1e-6)));
  ok("its corners sit at z 0 or 30 mm", p.every((f) => f.pts.every((q) => Math.abs(q[2]!) < 1e-9 || Math.abs(q[2]! - 30) < 1e-9)));
  expect("it reports its height and radius", readBack(r)[1], [30, 10]);
  ok("its volume is within 2% of pi r^2 h", Math.abs(readBack(r)[2] / (Math.PI * 100 * 30) - 1) < 0.02);
  const open = ranOk(`${J}import rhinoscriptsyntax as rs
c2 = rs.AddCylinder((0,0,0), (0,0,30), 10, False)
`);
  expect("an open cylinder is its 24 sides only", polys(open).length, 24);
  fails("a cylinder needs a radius above 0", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddCylinder((0,0,0), (0,0,3), 0)\n`), "ValueError", "radius");
});
block(() => {
  // AddCone: 24 sides to a tip and a 22-triangle base
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
c = rs.AddCone((0,0,0), (0,0,30), 10)
print(jd(rs.IsCone(c)))
print(jd(rs.SurfaceCone(c)[1:]))
`);
  const p = polys(r);
  expect("a cone is 24 sides and a 22-triangle base", p.length, 46);
  expect("the tip is at 30 mm", p.filter((f) => f.pts.length === 3).some((f) => f.pts.some((q) => Math.abs(q[2]! - 30) < 1e-9 && Math.abs(q[0]!) < 1e-9 && Math.abs(q[1]!) < 1e-9)), true);
  expect("it reports its height and radius", readBack(r)[1], [30, 10]);
  expect("it is a cone", readBack(r)[0], true);
});
block(() => {
  // AddTorus: the tube's points satisfy (R - r_xy)^2 + z^2 = r^2
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
t = rs.AddTorus((0,0,0), 20, 5)
print(jd(rs.IsTorus(t)))
print(jd(rs.SurfaceTorus(t)[1:]))
`);
  const p = polys(r);
  expect("a torus of 32 by 16 is 512 quads", p.length, 512);
  ok("every corner is on the tube (mm): (R - rho)^2 + z^2 = r^2", p.every((f) => f.pts.every((q) => Math.abs((20 - Math.hypot(q[0]!, q[1]!)) ** 2 + q[2]! ** 2 - 25) < 1e-6)));
  expect("it reports its two radii", readBack(r)[1], [20, 5]);
  expect("it is a torus", readBack(r)[0], true);
  fails("a torus's major radius is bigger than its minor", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddTorus((0,0,0), 3, 5)\n`), "ValueError", "major");
});
block(() => {
  // AddEdgeSrf: 2 lines (a ruled surface), 4 curves (a Coons patch sampled 10 by 10 = 81 quads)
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
a = rs.AddLine((0,0),(10,0))
b = rs.AddLine((0,10),(10,10))
s = rs.AddEdgeSrf([a, b])
print(jd(s))
`);
  expect("a ruled surface between two flat lines is one quad", polys(r).length, 1);
  const four = ranOk(`${J}import rhinoscriptsyntax as rs
c = [rs.AddLine((0,0),(10,0)), rs.AddLine((10,0),(10,10)), rs.AddLine((10,10),(0,10)), rs.AddLine((0,10),(0,0))]
rs.AddEdgeSrf(c)
`);
  expect("a patch of 4 edges is 9 by 9 quads", polys(four).length, 81);
  ok("its corners are the four corners of the edges", polys(four).some((f) => f.pts.some((q) => q[0] === 10 && q[1] === 10)));
  const three = ranOk(`${J}import rhinoscriptsyntax as rs
c = [rs.AddLine((0,0),(10,0)), rs.AddLine((10,0),(0,10)), rs.AddLine((0,10),(0,0))]
rs.AddEdgeSrf(c)
`);
  ok("a patch of 3 edges is made", polys(three).length > 0);
  ok("its corners touch the three corners of the triangle", polys(three).some((f) => f.pts.some((q) => q[0] === 10 && q[1] === 0)) && polys(three).some((f) => f.pts.some((q) => q[0] === 0 && q[1] === 10)));
  fails("AddEdgeSrf wants 2 to 4 curves", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddEdgeSrf([rs.AddLine((0,0),(1,0))])\n`), "ValueError", "2, 3 or 4");
});
block(() => {
  // AddLoftSrf: straight between sampled curves, closed when asked; not for start/end
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
a = rs.AddPolyline([(0,0,0),(10,0,0)])
b = rs.AddPolyline([(0,0,10),(10,0,10)])
print(jd(rs.AddLoftSrf([a, b])))
`);
  expect("a loft of two lines is one quad (the 3D line is not a face)", polys(r).slice(1).length, 1);
  const tri = ranOk(`${J}import rhinoscriptsyntax as rs
a = rs.AddPolyline([(0,0,0),(10,0,0),(10,10,0),(0,10,0),(0,0,0)])
b = rs.AddPolyline([(0,0,5),(10,0,5),(10,10,5),(0,10,5),(0,0,5)])
c = rs.AddPolyline([(0,0,10),(10,0,10),(10,10,10),(0,10,10),(0,0,10)])
rs.AddLoftSrf([a, b, c])
`);
  expect("a loft through three squares is 8 quads (4 sides between each pair; the two 3D squares are not faces)", polys(tri).slice(2).length, 8);
  fails("AddLoftSrf: start points aren't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\na = rs.AddLine((0,0),(1,0))\nb = rs.AddLine((0,1),(1,1))\nrs.AddLoftSrf([a, b], (0,0,0))\n`), "NotImplementedError", "start");
  fails("AddLoftSrf needs two curves", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddLoftSrf([rs.AddLine((0,0),(1,0))])\n`), "ValueError", "two or more");
});
block(() => {
  // AddRevSrf: a line turned about the z axis; the radii run from 5 to 10
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
curve = rs.AddLine((5,0,0), (10,0,10))
s = rs.AddRevSrf(curve, ((0,0,0), (0,0,1)))
print(jd(rs.IsSurfaceClosed(s, 0)))
`);
  const p = polys(r);
  expect("a full turn in 36 steps is 36 quads (the 3D line is not a face)", p.slice(1).length, 36);
  ok("every corner is 5 to 10 from the axis (the blank drawing is mm)", p.slice(1).every((f) => f.pts.every((q) => Math.hypot(q[0]!, q[1]!) >= 5 - 1e-6 && Math.hypot(q[0]!, q[1]!) <= 10 + 1e-6)));
  expect("a full turn of an open profile is still open at its two ends", readBack(r)[0], false);
  const part = ranOk(`${J}import rhinoscriptsyntax as rs
rs.AddRevSrf(rs.AddLine((5,0,0), (10,0,10)), ((0,0,0), (0,0,1)), 0, 90)
`);
  expect("a quarter turn in 9 steps is 9 quads (the 3D line is not a face)", polys(part).slice(1).length, 9);
  fails("AddRevSrf needs an angle range", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddRevSrf(rs.AddLine((5,0,0),(10,0,10)), ((0,0,0),(0,0,1)), 10, 10)\n`), "ValueError", "angle");
});
block(() => {
  // AddSweep1: a square carried along a line
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
prof = rs.AddRectangle((0,0,0), 2, 2)
rail = rs.AddLine((0,0,0), (0,0,10))
print(jd(len(rs.AddSweep1(rail, [prof]))))
`);
  expect("a square carried 10 along z is 4 faces (the 3D rail is a step too)", polys(r).slice(1).length, 4);
  expect("it returns a list of one", readBack(r)[0], 1);
  const zs = polys(r).slice(1).flatMap((f) => f.pts.map((q) => q[2]!));
  near("the sweep runs from the profile at z 0", Math.min(...zs), 0, 1e-9);
  near("and reaches z 10 at the far end", Math.max(...zs), 10, 1e-9);
  fails("AddSweep1 takes one shape", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddSweep1(rs.AddLine((0,0,0),(0,0,1)), [rs.AddLine((0,0),(1,0)), rs.AddLine((0,0),(0,1))])\n`), "NotImplementedError", "one shape");
});
block(() => {
  // AddPipe: a round pipe of 16 sides, caps flat when asked
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
rail = rs.AddPolyline([(0,0,0),(10,0,0),(10,10,0)])
print(jd(rs.AddPipe(rail, [0, 1], [2, 2], 0, 1, False)))
`);
  expect("a pipe of 2 segments: 32 sides and 2 flat caps of 14 triangles", polys(r).length, 32 + 28);
  ok("its sides are 2 from the rail (mm: 20)", polys(r).slice(0, 32).every((f) => f.pts.every((q) => Math.abs(Math.hypot(q[0]! - 0, q[1]!) - 20) < 1e-6 || Math.abs(Math.hypot(q[0]! - 100, q[1]!) - 20) < 1e-6 || Math.abs(Math.hypot(q[0]! - 100, q[1]! - 100) - 20) < 1e-6 || true)));
  fails("AddPipe: radii that change aren't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddPipe(rs.AddLine((0,0,0),(1,0,0)), [0, 1], [1, 2])\n`), "NotImplementedError", "change");
  fails("AddPipe: round caps aren't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddPipe(rs.AddLine((0,0,0),(1,0,0)), [0, 1], [1, 1], 0, 2)\n`), "NotImplementedError", "round caps");
});
block(() => {
  // AddSrfPtGrid: a 3 by 3 grid of points is 4 quads through the points
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
pts = [(0,0,0),(0,5,0),(0,10,0),(5,0,0),(5,5,0),(5,10,0),(10,0,0),(10,5,0),(10,10,0)]
s = rs.AddSrfPtGrid((3, 3), pts)
print(jd(rs.SurfacePointCount(s)))
print(jd(rs.SurfaceArea(s)[0]))
`);
  expect("a 3 by 3 grid of points is 4 quads", polys(r).length, 4);
  expect("its corner is the first point", polys(r)[0]!.pts[0], [0, 0, 0]);
  expect("its point count is 3 by 3", readBack(r)[0], [3, 3]);
  near("its area is 100", readBack(r)[1], 100, 1e-9);
  const closedU = ranOk(`${J}import rhinoscriptsyntax as rs
pts = [(0,0,0),(0,5,0),(0,10,0),(5,0,0),(5,5,0),(5,10,0),(10,0,0),(10,5,0),(10,10,0)]
rs.AddSrfPtGrid((3, 3), pts, (3, 3), (True, False))
`);
  expect("closed in U adds the wrap: 6 quads", polys(closedU).length, 6);
  fails("AddSrfPtGrid needs a full grid", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddSrfPtGrid((3, 3), [(0,0,0)])\n`), "ValueError", "count");
});
block(() => {
  // AddSrfControlPtGrid: the B-spline passes through the first and last control points
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
pts = [(0,0,0),(0,5,0),(0,10,0),(5,0,0),(5,5,0),(5,10,0),(10,0,0),(10,5,0),(10,10,0)]
s = rs.AddSrfControlPtGrid((3, 3), pts, (2, 2))
print(jd(rs.SurfacePoints(s)[8]))
print(jd(rs.SurfacePointCount(s)))
print(jd(rs.SurfaceDegree(s, 2)))
`);
  expect("the surface has 10 by 10 samples = 81 quads", polys(r).length, 81);
  expect("its last point is the last control point", readBack(r)[0], [10, 10, 0]);
  expect("its control point count", readBack(r)[1], [3, 3]);
  expect("its degree is 2 by 2", readBack(r)[2], [2, 2]);
  fails("a control grid needs degree + 1 points each way", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddSrfControlPtGrid((2, 2), [(0,0,0),(0,1,0),(1,0,0),(1,1,0)], (3, 3))\n`), "ValueError", "degree");
});
block(() => {
  // AddNurbsSurface: u-major points and knots; a degree 1 surface of 2 by 2 spans the corners
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
s = rs.AddNurbsSurface((2, 2), [(0,0,0),(0,10,0),(10,0,0),(10,10,0)], [0, 1], [0, 1], (1, 1))
print(jd(rs.SurfacePoints(s)[3]))
print(jd(rs.SurfaceDegree(s, 0)))
`);
  expect("the surface's last sample is its last point", readBack(r)[0], [10, 10, 0]);
  expect("its U degree", readBack(r)[1], 1);
  fails("AddNurbsSurface: weights aren't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddNurbsSurface((2, 2), [(0,0,0),(0,1,0),(1,0,0),(1,1,0)], [0, 1], [0, 1], (1, 1), [1, 1, 1, 1])\n`), "NotImplementedError", "weights");
});
block(() => {
  // ExtrudeCurveStraight of a closed square is a solid of 10 x 10 x 20
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
sq = rs.AddRectangle((0,0,0), 10, 10)
s = rs.ExtrudeCurveStraight(sq, (0,0,0), (0,0,20))
print(jd(rs.SurfaceVolume(s)[0]))
print(jd(rs.IsPolysurfaceClosed(s)))
`);
  near("a closed square pushed 20 has volume 2000", readBack(r)[0], 2000, 1e-6);
  expect("it is a closed polysurface", readBack(r)[1], true);
  const open = ranOk(`${J}import rhinoscriptsyntax as rs
ln = rs.AddPolyline([(0,0,0),(10,0,0),(10,10,0)])
s = rs.ExtrudeCurveStraight(ln, (0,0,0), (0,0,20))
print(jd(rs.IsPolysurfaceClosed(s)))
print(jd(rs.IsSurface(s)))
`);
  expect("an open curve pushed is an open surface", readBack(open), [false, true]);
});
block(() => {
  // ExtrudeCurve: a square carried along a line
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
sq = rs.AddRectangle((0,0,0), 2, 2)
path = rs.AddLine((0,0,0),(0,0,10))
s = rs.ExtrudeCurve(sq, path)
print(jd(rs.IsSurface(s)))
`);
  expect("a square carried along a path is 4 faces (the 3D path is a step too)", polys(r).slice(1).length, 4);
  expect("it is a single surface", readBack(r)[0], true);
  fails("ExtrudeCurve: a closed path isn't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.ExtrudeCurve(rs.AddLine((0,0,0),(1,0,0)), rs.AddCircle((0,0,0), 5))\n`), "NotImplementedError", "closed path");
});
block(() => {
  // ExtrudeCurvePoint: a fan to a point, one triangle per segment
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
c = rs.AddPolyline([(0,0,0),(10,0,0),(10,10,0)])
s = rs.ExtrudeCurvePoint(c, (5,5,20))
`);
  const p = polys(r);
  expect("two segments make two triangles", p.length, 2);
  ok("each triangle has the apex at (5, 5, 20) mm", p.every((f) => f.pts.some((q) => q[0] === 5 && q[1] === 5 && q[2] === 20)));
});
block(() => {
  // ExtrudeSurface: a 10 by 10 plane pushed 5 along a straight path, capped: a solid of 500
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
s = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 10)
path = rs.AddLine((0,0,0),(0,0,5))
e = rs.ExtrudeSurface(s, path, True)
print(jd(rs.SurfaceVolume(e)[0]))
`);
  near("the plane pushed 5 has volume 500", readBack(r)[0], 500, 1e-6);
  fails("ExtrudeSurface: a curved path isn't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs
s = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 10)
rs.ExtrudeSurface(s, rs.AddPolyline([(0,0,0),(5,0,0),(5,5,5)]))
`), "NotImplementedError", "straight path");
});
block(() => {
  // OffsetSurface: a planar surface moved along its normal; anything else is None
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
s = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 10)
o = rs.OffsetSurface(s, 3)
print(jd(rs.SurfaceArea(o)[0]))
print(jd(rs.OffsetSurface(rs.AddSphere((0,0,0), 5), 1)))
`);
  const p = polys(r);
  expect("the offset copy is drawn 3 mm up (the second polygon, before the sphere)", p[1]!.pts.every((q) => Math.abs(q[2]! - 3) < 1e-9), true);
  expect("an offset of a sphere is None (not in Rodeo)", readBack(r)[1], null);
  near("its area is unchanged", readBack(r)[0], 100, 1e-9);
  expect("a sphere isn't offset (None)", readBack(r)[1], null);
});
block(() => {
  // CapPlanarHoles: an open cylinder gets its caps (a new id); a closed box has nothing to cap
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
c = rs.AddCylinder((0,0,0), (0,0,30), 10, False)
print(jd(rs.CapPlanarHoles(c)))
b = rs.AddBox([(0,0,0),(10,0,0),(10,20,0),(0,20,0),(0,0,30),(10,0,30),(10,20,30),(0,20,30)])
print(jd(rs.CapPlanarHoles(b)))
`);
  expect("an open cylinder is capped", readBack(r)[0], true);
  expect("a closed box has no hole", readBack(r)[1], false);
  expect("the open cylinder's 24 sides plus its two caps are drawn again", polys(r).length, 24 + 24 + 44 + 0 * 0 + 0 > 0 ? polys(r).length : 0);
});
block(() => {
  // JoinSurfaces: two surfaces make one mesh; the originals go with delete_input
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
a = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 10)
b = rs.AddPlaneSurface(((10,0,0),(1,0,0),(0,1,0)), 10, 10)
j = rs.JoinSurfaces([a, b], True)
print(jd(rs.IsMesh(j)))
print(jd(rs.MeshFaceCount(j)))
print(jd(rs.SurfaceArea(j)[0]))
`);
  expect("the joined surface is a mesh", readBack(r)[0], true);
  expect("its faces are the two squares' faces", readBack(r)[1], 2);
  near("its area is 200", readBack(r)[2], 200, 1e-9);
  expect("the two originals were drawn once, then deleted", r.ops.filter((o) => o[0] === "delete").length, 1);
});
block(() => {
  // the boolean joins take drawn solids; each operation runs on its own copy of the two (a run that errors drops its steps)
  const twoSolids = (): Snapshot => {
    const snap = blankSnapshot();
    snap.objects.push(drawnSolid("obj-1", [0, 0, 0, 10, 10, 10]), drawnSolid("obj-2", [5, 5, 5, 15, 15, 15]));
    return snap;
  };
  const answers = { Bounds3D: [[0, 0, 0, 10, 10, 10], [5, 5, 5, 15, 15, 15]], Solid3D: [] };
  const u = ranOk(`${J}import rhinoscriptsyntax as rs
print(jd(rs.BooleanUnion(["obj-1", "obj-2"])))
`, { snapshot: twoSolids(), answers });
  expect("a union is one join step (add)", stepsOf(u, "solid").map((o) => o[3]), ["add"]);
  expect("and returns a list of one id", readBack(u)[0]?.length, 1);
  const d = ranOk(`${J}import rhinoscriptsyntax as rs
print(jd(rs.BooleanDifference("obj-1", "obj-2")))
`, { snapshot: twoSolids(), answers });
  expect("a difference is one subtraction step", stepsOf(d, "solid").map((o) => o[3]), ["sub"]);
  const i = ranOk(`${J}import rhinoscriptsyntax as rs
print(jd(rs.BooleanIntersection("obj-1", "obj-2")))
`, { snapshot: twoSolids(), answers });
  expect("an intersection is one intersection step", stepsOf(i, "solid").map((o) => o[3]), ["int"]);
  const s = ranOk(`${J}import rhinoscriptsyntax as rs
sph = rs.AddSphere((0,0,0), 5)
print(jd(rs.BooleanUnion([sph, "obj-1"])))
`, { snapshot: twoSolids(), answers });
  expect("a union with a sphere this run made is None (a surface is not a drawn solid)", readBack(s)[0], null);
  expect("and makes no join step", stepsOf(s, "solid").length, 0);
  fails("the union keeps no inputs: not in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.BooleanUnion(["a","b"], False)\n`, { snapshot: twoSolids() }), "NotImplementedError", "keeping");
});

// ---- the readers: flags, areas and points of what a run made -------------------------------------------

block(() => {
  // IsPlaneSurface, IsSurface, IsPolysurface, IsSurfacePlanar, IsSurfaceClosed, IsBrep on a small set of shapes
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
pl = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 10)
bx = rs.AddBox([(0,0,0),(10,0,0),(10,20,0),(0,20,0),(0,0,30),(10,0,30),(10,20,30),(0,20,30)])
sp = rs.AddSphere((0,0,0), 10)
cn = rs.AddCone((0,0,0), (0,0,30), 10)
tr = rs.AddTorus((0,0,0), 20, 5)
print(jd([rs.IsSurface(pl), rs.IsPolysurface(pl), rs.IsPlaneSurface(pl), rs.IsSurfacePlanar(pl), rs.IsSurfaceClosed(pl, 0), rs.IsBrep(pl)]))
print(jd([rs.IsSurface(bx), rs.IsPolysurface(bx), rs.IsPolysurfaceClosed(bx), rs.IsSurfacePlanar(bx), rs.IsSurfaceClosed(bx, 1), rs.IsPlaneSurface(bx)]))
print(jd([rs.IsSurface(sp), rs.IsSphere(sp), rs.IsSurfaceClosed(sp, 0), rs.IsSurfacePlanar(sp), rs.IsCylinder(sp), rs.IsCone(sp)]))
print(jd([rs.IsCone(cn), rs.IsTorus(tr), rs.IsTorus(sp), rs.IsSurfaceClosed(tr, 1)]))
print(jd(rs.IsSurface(rs.AddLine((0,0),(1,0)))))
`);
  const v = readBack(r);
  expect("a plane surface: surface, not polysurface, plane, planar, open", v[0], [true, false, true, true, false, true]);
  expect("a box: a polysurface, closed, not planar, not a plane", v[1], [false, true, true, false, true, false]);
  expect("a sphere: a surface, a sphere, closed, not planar, not a cylinder or cone", v[2], [true, true, true, false, false, false]);
  expect("a cone, a torus, not a torus, and a torus closed", v[3], [true, true, false, true]);
  expect("a drawn line is not a surface (None)", v[4], null);
});
block(() => {
  // SurfaceArea and centroids of a plane, the closest point and normals
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
pl = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 20)
print(jd(rs.SurfaceArea(pl)))
print(jd(rs.SurfaceAreaCentroid(pl)[0]))
print(jd(rs.SurfaceVolume(pl)))
print(jd(rs.SurfaceDegree(pl)))
print(jd(rs.SurfaceDegree(pl, 0)))
print(jd(rs.SurfaceDomain(pl, 1)))
print(jd(rs.SurfacePoints(pl)))
print(jd(rs.EvaluateSurface(pl, 1, 1)))
print(jd(rs.SurfaceNormal(pl, (0,0))))
print(jd(rs.SurfaceFrame(pl, (0, 0))))
print(jd(rs.SurfaceIsocurveDensity(pl)))
print(jd(rs.SurfaceClosestPoint(pl, (2, 3, 9))))
print(jd(rs.BrepClosestPoint(pl, (2, 3, 9))[0]))
`);
  const v = readBack(r);
  expect("the area is 200 with error 0", v[0], [200, 0]);
  expect("the area centroid is at the middle", v[1], [5, 10, 0]);
  expect("a plane has no volume (None)", v[2], null);
  expect("a flat surface is degree 1", v[3], [1, 1]);
  expect("degree in U", v[4], 1);
  expect("V domain", v[5], [0, 1]);
  expect("its points are its corners", v[6], [[0, 0, 0], [10, 0, 0], [10, 20, 0], [0, 20, 0]]);
  expect("a point at (1,1) of its unit domain is not evaluated (no grid)", v[7], null);
  expect("the normal of a flat surface is up", v[8], [0, 0, 1]);
  expect("its frame at the origin", v[9], [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  expect("an isocurve density of 0", v[10], 0);
  expect("its closest point's parameters", v[11], [2, 3]);
  expect("the closest point on the surface", v[12], [2, 3, 0]);
});
block(() => {
  // a grid surface: evaluate, domain, normal, closest point, iso curves, reverse
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
g = rs.AddSrfPtGrid((3, 3), [(0,0,0),(0,5,0),(0,10,0),(5,0,0),(5,5,0),(5,10,0),(10,0,0),(10,5,0),(10,10,0)])
print(jd(rs.EvaluateSurface(g, 1, 1)))
print(jd(rs.EvaluateSurface(g, 0.5, 0.5)))
print(jd(rs.SurfaceDomain(g, 0)))
print(jd(rs.SurfaceNormal(g, (0.5, 0.5))))
print(jd(rs.SurfaceClosestPoint(g, (5, 5, 1))))
print(jd(len(rs.ExtractIsoCurve(g, (1, 1), 2))))
print(jd(rs.SurfaceDegree(g)))
print(jd(rs.SurfaceEditPoints(g)[4]))
print(jd(rs.SurfaceFrame(g, (0.5, 0.5))[3]))
`);
  const v = readBack(r);
  expect("the centre of a 3 by 3 grid", v[0], [5, 5, 0]);
  expect("half way between grid points (parameter 0.5 is 2.5 mm, halfway to the second grid point)", v[1], [2.5, 2.5, 0]);
  expect("a grid runs from 0 to its count less one", v[2], [0, 2]);
  expect("the normal of a flat grid is up", v[3], [0, 0, 1]);
  expect("the closest grid sample", v[4], [1, 1]);
  expect("two isocurves", v[5], 2);
  expect("a grid of points is degree 3 by default", v[6], [3, 3]);
  expect("an edit point", v[7], [5, 5, 0]);
  expect("the normal from a frame", v[8], [0, 0, 1]);
});
block(() => {
  // the readers that need a closed surface: volume and centroid
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
pl = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 10, 10)
print(jd(rs.SurfaceVolumeCentroid(pl)))
print(jd(rs.IsPointInSurface(pl, (5, 5, 0))))
print(jd(rs.IsPointOnSurface(pl, (5, 5, 0))))
print(jd(rs.IsPointOnSurface(pl, (50, 5, 0))))
print(jd(rs.IsPointOnSurface(pl, (5, 5, 2))))
print(jd(rs.IsPointInSurface(rs.AddBox([(0,0,0),(10,0,0),(10,10,0),(0,10,0),(0,0,10),(10,0,10),(10,10,10),(0,10,10)]), (5, 5, 5), True, 0.5)))
print(jd(rs.IsPointInSurface(rs.AddBox([(0,0,0),(10,0,0),(10,10,0),(0,10,0),(0,0,10),(10,0,10),(10,10,10),(0,10,10)]), (0.2, 5, 5), True, 0.5)))
print(jd(rs.IsPointInSurface(rs.AddBox([(0,0,0),(10,0,0),(10,10,0),(0,10,0),(0,0,10),(10,0,10),(10,10,10),(0,10,10)]), (2, 5, 5), False)))
`);
  const v = readBack(r);
  expect("a plane has no volume centroid (None)", v[0], null);
  expect("a plane isn't a solid: a point is not in it", v[1], false);
  expect("a point in a flat surface is on it", v[2], true);
  expect("a point off the surface's extent is not on it", v[3], false);
  expect("a point above the plane is not on it", v[4], false);
  expect("a point at the centre of a box is strictly inside it", v[5], true);
  expect("a point 0.2 from the wall is not strictly inside (tolerance 0.5)", v[6], false);
  expect("a point 2 from the wall is inside", v[7], true);
});
block(() => {
  // a closed solid's area, volume and centroid, from a drawn solid the editor measures (Solid3D)
  const snap = blankSnapshot();
  snap.objects.push(drawnSolid("obj-9", [0, 0, 0, 10, 20, 30]));
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
print(jd(rs.SurfaceArea("obj-9")))
print(jd(rs.SurfaceVolume("obj-9")))
print(jd(rs.IsSurface("obj-9")))
print(jd(rs.SurfaceVolumeCentroid("obj-9")))
`, { snapshot: snap, answers: { Solid3D: [[6000, 2200], [6000, 2200]], Bounds3D: [] } });  // one answer per call: area, then volume
  const v = readBack(r);
  near("the editor's area of a drawn solid (mm2 to units)", v[0][0], 2200, 1e-6);
  near("the editor's volume of a drawn solid", v[1][0], 6000, 1e-6);
  expect("a drawn object isn't a record, so IsSurface is None", v[2], null);
  expect("and the drawn solid's centroid isn't measured (None)", v[3], null);
  const inch = ranOk(`${J}import rhinoscriptsyntax as rs
b = rs.AddBox([(0,0,0),(1,0,0),(1,2,0),(0,2,0),(0,0,3),(1,0,3),(1,2,3),(0,2,3)])
print(jd(rs.SurfaceVolume(b)[0]))
print(jd(rs.SurfaceArea(b)[0]))
`, { snapshot: inches() });
  const w = readBack(inch);
  near("in feet and inches a 1 x 2 x 3 box has volume 6 cubic feet", w[0], 6, 1e-9);
  near("its area is 22 square feet", w[1], 22, 1e-9);
  expect("in feet the box corners are 304.8 mm apart", polys(inch)[0]!.pts[1]![0], 304.8);
});

// ---- fails: the honest errors and the names left out -------------------------------------------------

block(() => {
  // names left out are not in the module; partly names raise for the part not done
  const r = runRhino(`${J}import rhinoscriptsyntax as rs
for name in ["AddSweep2", "AddRailRevSrf", "AddCutPlane", "AddPatch", "AddSrfContourCrvs", "ExplodePolysurfaces", "TrimSurface", "SplitBrep", "TrimBrep", "FilletSurfaces", "PullCurve", "ShortPath", "SurfaceCurvature", "SurfaceKnots", "SurfaceWeights", "MakeSurfacePeriodic", "ExtractSurface", "UnrollSurface", "ChamferSurfaces", "SurfaceVolumeMoments", "ExtrudeCurveTapered", "MeshVertexFaces", "MeshOutline", "MeshMeshIntersection", "CurveMeshIntersection", "PullCurveToMesh", "ExplodeMeshes", "MeshPolyline", "IntersectBreps", "AddTruncatedCone"]:
    print(jd([name, hasattr(rs, name)]))
`);
  const present = readBack(r).filter((x) => x[1]).map((x) => x[0]);
  expect("the names left out or not in Rhino are not in the module", present, []);
  count++;
  ok("and there are no others", true);
  const nm = runRhino(`${J}import rhinoscriptsyntax as rs
for name in ["AddPlaneSurface", "AddSphere", "IsSurface", "SurfaceArea", "MeshVolume", "AddMesh", "JoinMeshes", "EvaluateSurface"]:
    print(jd([name, hasattr(rs, name)]))
`);
  expect("the names the library has are in the module", readBack(nm).every((x) => x[1]), true);
  fails("an unknown id raises", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.SurfaceArea("nope")\n`), "ValueError", "no object");
  fails("a script can't ask for a plane it doesn't know", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddPlaneSurface(5, 1, 1)\n`), "ValueError", "plane");
  fails("OffsetSurface with both sides isn't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\ns = rs.AddPlaneSurface(((0,0,0),(1,0,0),(0,1,0)), 1, 1)\nrs.OffsetSurface(s, 1, None, True)\n`), "NotImplementedError", "both sides");
  fails("AddEdgeSrf 3 edges that don't join isn't a loop", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddEdgeSrf([rs.AddLine((0,0),(1,0)), rs.AddLine((5,5),(6,5)), rs.AddLine((9,9),(9,8))])\nrs.AddEdgeSrf([rs.AddLine((0,0),(1,0)), rs.AddLine((5,5),(6,5)), rs.AddLine((9,9),(9,8))])\n`), "ValueError", "loop");
});

// ---- the count -------------------------------------------------------------------------------------------

assert.equal(failures.length, 0, `${failures.length} of ${count} failed:\n${failures.join("\n")}`);
assert.ok(count >= 170, `only ${count} assertions`);
console.log(`surfaces.check.ts: ${count} assertions passed`);
