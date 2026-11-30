// Node check of the mesh family (mesh.py): AddMesh and its failures, the readers of a mesh this run made (vertices, faces,
// normals, counts, flags), the closed and open box, measures, closest points, joins and splits, offsets, quads, normals,
// planar meshes, the editor's measures of a drawn solid, and the honest failures (booleans on meshes, colours, textures).
// Each assertion is counted; the check fails below 110. Run from web/: npx tsx src/features/python/rhino/meshes.check.ts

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
    const at = String((e as Error).stack ?? "").split("\n").find((l) => l.includes("meshes.check.ts")) ?? "";
    failures.push(`a group threw (${at.trim()}): ${(e as Error).message}`);
  }
}
/** Numbers rounded to 9 places, so float noise does not fail an exact check. */
const round9 = (x: unknown): unknown =>
  typeof x === "number" ? Math.round(x * 1e9) / 1e9 : Array.isArray(x) ? x.map(round9) : x;
/** One assertion: deep equal (numbers to 9 places). */
function expect(label: string, actual: unknown, want: unknown): void {
  check(label, () => assert.deepEqual(round9(actual), round9(want), label));
}
/** One assertion: a number within tol of its value. */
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
/** Runs a script; a script error is recorded as a failed assertion, and the outcome is returned for the rest of the block. */
function ranOk(code: string, opts?: Parameters<typeof runRhino>[1]): VsOutcome {
  const r = runRhino(code, opts);
  check(`the script runs (${r.error ? `${r.error.name}: ${r.error.message}` : "ok"})`, () => assert.equal(r.error, null));
  return r;
}

const J = "import json\ndef jd(x):\n    return json.dumps(x, default=lambda o: [o.X, o.Y, o.Z] if hasattr(o, 'X') else list(o))\n";
/** Each printed line parsed (null for a line that is not JSON). */
const readBack = (r: VsOutcome): any[] =>
  r.printed.trim().split("\n").map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  });
/** The 3D polygons the script added: points in mm and whether closed. */
function polys(r: VsOutcome): { pts: number[][]; closed: boolean }[] {
  const out: { pts: number[][]; closed: boolean }[] = [];
  for (const o of r.ops) {
    if (o[0] !== "add") continue;
    const shape = o[3] as { kind: string; points?: number[]; closed?: boolean };
    if (shape.kind !== "poly3d" || !shape.points) continue;
    const flat = shape.points;
    const pts: number[][] = [];
    for (let i = 0; i < flat.length; i += 3) pts.push([flat[i]!, flat[i + 1]!, flat[i + 2]!]);
    out.push({ pts, closed: !!shape.closed });
  }
  return out;
}
/** A drawn solid of the editor (type 24), with its bounding box; the editor's measures come from the host. */
function drawnSolid(id: string, bbox: number[]): SnapObject {
  return { id, type: 24, typeName: "extrude", layer: LAYER, parent: null, cls: "None", name: "", bbox, attrs: {}, sym: null, records: {}, shape: null };
}

// (helpers kept for cases to come)
void [near, ok, polys];

// the Python that defines the closed box, as the faces of its eight corners (outward, so every normal points away)
const BOX_V = "[(0,0,0),(10,0,0),(10,20,0),(0,20,0),(0,0,30),(10,0,30),(10,20,30),(0,20,30)]";
const BOX_F = "[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]";
// the same box without its top face
const OPEN_F = "[[0,3,2,1],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]";
// a point as a tuple, whether the editor gave a Point3d or a tuple
const XYZ = "def xyz(p):\n    return (p.X, p.Y, p.Z) if hasattr(p, 'X') else tuple(p)\n";

// ---- AddMesh: the vertices, faces and counts round-trip --------------------------------------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0),(5,5,5)], [[0,1,2,3],[0,1,4]])
print(jd([rs.IsMesh(m), rs.MeshVertexCount(m), rs.MeshFaceCount(m), rs.MeshTriangleCount(m), rs.MeshQuadCount(m)]))
print(jd(rs.MeshVertices(m)))
print(jd(rs.MeshFaceVertices(m)))
print(jd(rs.MeshFaces(m)))
print(jd(rs.MeshFaces(m, False)))
print(jd(rs.IsMeshClosed(m)))
print(jd(rs.IsMeshManifold(m)))
print(jd(rs.DisjointMeshCount(m)))
print(jd(rs.MeshNakedEdgePoints(m)))
`);
  const v = readBack(r);
  expect("it is a mesh: 5 vertices, 2 faces (1 triangle, 1 quad)", v[0], [true, 5, 2, 1, 1]);
  expect("its vertices are the points given", v[1], [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [5, 5, 5]]);
  expect("its faces by vertex index (a triangle repeats its last index)", v[2], [[0, 1, 2, 3], [0, 1, 4, 4]]);
  expect("MeshFaces gives each face as 4 points", v[3], [
    [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]],
    [[0, 0, 0], [10, 0, 0], [5, 5, 5], [5, 5, 5]],
  ]);
  expect("MeshFaces with False splits the quad into triangles (3 faces)", v[4].length, 3);
  expect("an open mesh is not closed", v[5], false);
  expect("and it is manifold", v[6], true);
  expect("it is one piece", v[7], 1);
  expect("every vertex is on a free edge here", v[8], [true, true, true, true, true]);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2,3]])
print(jd(rs.MeshFaceNormals(m)))
print(jd(rs.MeshFaceCenters(m)))
print(jd(rs.MeshArea([m])))
print(jd(rs.MeshAreaCentroid(m)))
print(jd(rs.MeshVolume([m])))
print(jd(rs.MeshVolumeCentroid(m)))
print(jd(rs.MeshHasFaceNormals(m)))
print(jd(rs.MeshHasVertexNormals(m)))
print(jd(rs.MeshVertexNormals(m)))
print(jd(rs.MeshHasVertexColors(m)))
print(jd(rs.MeshHasTextureCoordinates(m)))
print(jd(rs.MeshVertexColors(m)))
print(jd(rs.MeshToNurb(m)))
`);
  const v = readBack(r);
  expect("the face normal of a flat square is up", v[0], [[0, 0, 1]]);
  expect("the face centre is the middle of the square", v[1], [[5, 5, 0]]);
  expect("MeshArea gives (count, area, error): 1, 100, 0", v[2], [1, 100, 0]);
  expect("the area centroid is the middle", v[3], [5, 5, 0]);
  expect("an open flat mesh has no volume (None)", v[4], null);
  expect("and no volume centroid (None)", v[5], null);
  expect("Rodeo always has face normals", v[6], true);
  expect("no vertex normals were given", v[7], false);
  expect("so the vertex normals list is empty", v[8], []);
  expect("no vertex colours (False)", v[9], false);
  expect("no texture coordinates (False)", v[10], false);
  expect("vertex colours read as None", v[11], null);
  expect("MeshToNurb is False (no NURBS from a mesh)", v[12], false);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]], vertex_normals=[(0,0,2),(0,0,1),(0,0,1)])
print(jd([rs.MeshHasVertexNormals(m), rs.MeshVertexNormals(m)]))
t = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2,2]])
print(jd([rs.MeshTriangleCount(t), rs.MeshQuadCount(t), rs.MeshFaceCount(t)]))
`);
  const v = readBack(r);
  expect("a mesh given vertex normals has them", v[0][0], true);
  expect("they are unit length, one for each vertex", v[0][1], [[0, 0, 1], [0, 0, 1], [0, 0, 1]]);
  expect("a quad whose last two indexes match is a triangle", v[1], [1, 0, 1]);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
t = rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]])
print(jd(rs.MeshQuadsToTriangles(t)))
`);
  expect("a mesh of triangles only: MeshQuadsToTriangles is False", readBack(r)[0], false);
});

// ---- AddMesh: its failures ----------------------------------------------------------------------------------

fails("AddMesh: texture coordinates aren't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1,2]], None, [(0,0),(1,0),(0,1)])\n`), "NotImplementedError", "texture");
fails("AddMesh: vertex colours aren't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1,2]], None, None, [(1,0,0),(0,1,0),(0,0,1)])\n`), "NotImplementedError", "colours");
fails("AddMesh: a face index past the vertex list", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1,7]])\n`), "ValueError", "isn't in the list");
fails("AddMesh: a face of two indexes", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1]])\n`), "ValueError", "3 or 4");
fails("AddMesh: a normal for each vertex", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1,2]], vertex_normals=[(0,0,1)])\n`), "ValueError", "one normal");
fails("AddMesh needs faces", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [])\n`), "ValueError", "needs faces");
fails("AddMesh needs points", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.AddMesh([], [[0,1,2]])\n`), "ValueError", "points");

// ---- a closed box, and the same box open at the top ----------------------------------------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
${XYZ}m = rs.AddMesh(${BOX_V}, ${BOX_F})
print(jd([rs.IsMeshClosed(m), rs.IsMeshManifold(m), rs.MeshQuadCount(m), rs.MeshTriangleCount(m), rs.DisjointMeshCount(m)]))
print(jd(rs.MeshVolume([m])))
print(jd(rs.MeshArea([m])))
print(jd(rs.MeshVolumeCentroid(m)))
print(jd(rs.MeshClosestPoint(m, (5,10,40))))
print(jd(rs.MeshClosestPoint(m, (5,10,40), 5)))
print(jd(rs.IsPointOnMesh(m, (5,10,30))))
print(jd(rs.IsPointOnMesh(m, (5,10,31))))
print(jd(rs.IsPointOnMesh(m, (5,10,15))))
print(jd(rs.MeshNakedEdgePoints(m)))
n = rs.MeshFaceNormals(m)
c = rs.MeshFaceCenters(m)
print(jd(all(sum(a * (b - k) for a, b, k in zip(xyz(nn), xyz(cc), (5, 10, 15))) > 0 for nn, cc in zip(n, c))))
print(jd([len(rs.MeshVertices(m)), len(rs.MeshFaces(m))]))
`);
  const v = readBack(r);
  expect("the box is closed, manifold, 6 quads, no triangles, one piece", v[0], [true, true, 6, 0, 1]);
  expect("its volume is 10 x 20 x 30 = 6000, from one closed mesh (count 1)", v[1], [1, 6000, 0]);
  expect("its area is 2 x (200 + 300 + 600) = 2200, from count 1", v[2], [1, 2200, 0]);
  expect("its volume centroid is the middle of the box", v[3], [5, 10, 15]);
  expect("the closest point to (5, 10, 40) is on the top face", v[4], [5, 10, 30]);
  expect("beyond maximum_distance 5 there is no point (None)", v[5], null);
  expect("a point on the top face is on the mesh", v[6], true);
  expect("a point 1 above the top is not on the mesh", v[7], false);
  expect("the middle of the box is not on the mesh", v[8], false);
  expect("no naked edges on the closed box", v[9], [false, false, false, false, false, false, false, false]);
  expect("every face normal points away from the middle", v[10], true);
  expect("8 vertices and 6 faces", v[11], [8, 6]);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh(${BOX_V}, ${OPEN_F})
print(jd([rs.IsMeshClosed(m), rs.IsMeshManifold(m)]))
print(jd(rs.MeshVolume([m])))
print(jd(rs.MeshArea([m])))
print(jd(rs.MeshVolumeCentroid(m)))
print(jd(rs.MeshNakedEdgePoints(m)))
print(jd(len(rs.DuplicateMeshBorder(m))))
print(jd(rs.DisjointMeshCount(m)))
`);
  const v = readBack(r);
  expect("the box without its top is open and still manifold", v[0], [false, true]);
  expect("an open mesh has no volume (None: no count)", v[1], null);
  expect("its area is 2000 (the top of 200 is gone)", v[2], [1, 2000, 0]);
  expect("and no volume centroid", v[3], null);
  expect("the four top corners are naked", v[4], [false, false, false, false, true, true, true, true]);
  expect("its open edge is one border polyline", v[5], 1);
  expect("it is one piece", v[6], 1);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh([(0,0,0),(10,0,0),(5,10,0),(5,-10,0),(5,0,5)], [[0,1,2],[0,1,3],[0,1,4]])
print(jd([rs.IsMeshManifold(m), rs.IsMeshClosed(m)]))
`);
  expect("three faces sharing one edge are not manifold", readBack(r)[0], [false, false]);
});

// ---- joins, splits and pieces ----------------------------------------------------------------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m1 = rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]])
m2 = rs.AddMesh([(20,0,0),(30,0,0),(20,10,0)], [[0,1,2]])
j = rs.JoinMeshes([m1, m2])
print(jd([rs.MeshVertexCount(j), rs.MeshFaceCount(j), rs.DisjointMeshCount(j)]))
print(jd(rs.MeshArea([j])))
parts = rs.SplitDisjointMesh(j)
print(jd(len(parts)))
print(jd([rs.MeshVertexCount(parts[0]), rs.MeshVertexCount(parts[1]), rs.MeshFaceCount(parts[0]), rs.MeshFaceCount(parts[1])]))
one = rs.SplitDisjointMesh(rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]]))
print(jd(len(one)))
`);
  const v = readBack(r);
  expect("two triangles joined: 6 vertices, 2 faces, 2 pieces", v[0], [6, 2, 2]);
  expect("the joined mesh is one object with area 100", v[1], [1, 100, 0]);
  expect("splitting gives two pieces", v[2], 2);
  expect("each piece has 3 vertices and 1 face", v[3], [3, 3, 1, 1]);
  expect("a single mesh splits into one piece", v[4], 1);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m1 = rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]])
m2 = rs.AddMesh([(10,0,0),(20,0,0),(10,10,0)], [[0,1,2]])
j = rs.JoinMeshes([m1, m2], False)
print(jd([rs.MeshVertexCount(j), rs.DisjointMeshCount(j)]))
`);
  expect("two triangles with their own vertices are two pieces, even where they touch (no shared vertex)", readBack(r)[0], [6, 2]);
});

fails("JoinMeshes needs two meshes", runRhino(`${J}import rhinoscriptsyntax as rs\nm = rs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1,2]])\nrs.JoinMeshes([m])\n`), "ValueError", "two or more");
fails("JoinMeshes with an unknown id", runRhino(`${J}import rhinoscriptsyntax as rs\nm = rs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1,2]])\nrs.JoinMeshes([m, "obj-404"])\n`), "ValueError", "no object");

// ---- offsets, quads and normals ----------------------------------------------------------------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2,3]])
o = rs.MeshOffset(m, 2)
print(jd(rs.MeshVertices(o)))
print(jd(rs.MeshFaceCount(o)))
`);
  const v = readBack(r);
  expect("an offset moves each vertex 2 against its normal (down, for an upward face)", v[0], [[0, 0, -2], [10, 0, -2], [10, 10, -2], [0, 10, -2]]);
  expect("the offset mesh keeps its faces", v[1], 1);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
from rhinoscriptsyntax import surface as _sf
m = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2,3]])
print(jd(rs.MeshQuadsToTriangles(m)))
new = list(_sf._store().keys())[-1]
print(jd([rs.MeshQuadCount(new), rs.MeshTriangleCount(new), rs.MeshFaceCount(new), rs.MeshArea([new])[1]]))
`);
  const v = readBack(r);
  expect("a mesh with quads is drawn again as triangles (True)", v[0], true);
  expect("the new mesh has 2 triangles, no quads, the same area", v[1], [0, 2, 2, 100]);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
from rhinoscriptsyntax import surface as _sf
m = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2],[3,2,0]])
print(jd(rs.UnifyMeshNormals(m)))
new = list(_sf._store().keys())[-1]
print(jd(rs.MeshFaceNormals(new)))
good = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2],[0,2,3]])
print(jd(rs.UnifyMeshNormals(good)))
`);
  const v = readBack(r);
  expect("one face turned to agree with its neighbour", v[0], 1);
  expect("both faces now point up", v[1], [[0, 0, 1], [0, 0, 1]]);
  expect("a mesh whose faces already agree turns none", v[2], 0);
});

fails("UnifyMeshNormals: an unknown id", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.UnifyMeshNormals("obj-404")\n`), "ValueError", "no object");

// ---- planar meshes -----------------------------------------------------------------------------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
sq = rs.AddRectangle((0,0,0), 10, 10)
m = rs.AddPlanarMesh(sq)
print(jd([rs.IsMesh(m), rs.MeshFaceCount(m), rs.MeshTriangleCount(m), rs.MeshArea([m])[1], rs.IsMeshClosed(m)]))
c = rs.AddCircle((0,0,0), 10)
print(jd(rs.MeshFaceCount(rs.AddPlanarMesh(c))))
print(jd(rs.AddPlanarMesh(rs.AddLine((0,0,0),(1,1,0)))))
`);
  const v = readBack(r);
  expect("a closed rectangle becomes a mesh of 2 triangles with its area", v[0], [true, 2, 2, 100, false]);
  expect("a circle becomes 94 triangles (96 sides less two)", v[1], 94);
  expect("an open line gives no mesh (None)", v[2], null);
});

fails("JoinMeshes checks that each id is a mesh it can join", runRhino(`${J}import rhinoscriptsyntax as rs\nouter = rs.AddCircle((0,0,0), 10)\ninner = rs.AddCircle((0,0,0), 3)\nrs.AddPlanarMesh(outer)\nrs.AddPlanarMesh(inner)\nrs.JoinMeshes([rs.AddPlanarMesh(outer), "obj-404"])\n`), "ValueError", "no object");

// ---- measures across several meshes, and the editor's measures of a drawn solid ----------------------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m1 = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2,3]])
m2 = rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]])
print(jd(rs.MeshArea([m1, m2])))
print(jd(rs.MeshVolume([m1, m2])))
`);
  const v = readBack(r);
  expect("MeshArea adds the meshes: count 2, area 150", v[0], [2, 150, 0]);
  expect("MeshVolume is None when no mesh is closed", v[1], null);
});

block(() => {
  const snap: Snapshot = blankSnapshot();
  snap.objects.push(drawnSolid("obj-9", [0, 0, 0, 10, 10, 10]));
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
print(jd(rs.MeshArea(["obj-9"])))
print(jd(rs.MeshVolume(["obj-9"])))
print(jd(rs.MeshAreaCentroid("obj-9")))
print(jd(rs.MeshVertices("obj-9")))
print(jd(rs.IsMesh("obj-9")))
`, { snapshot: snap, answers: { Solid3D: [[6000, 2200], [6000, 2200]], Bounds3D: [] } });
  const v = readBack(r);
  expect("MeshArea of a drawn solid is the editor's area (2200)", v[0], [1, 2200, 0]);
  expect("MeshVolume of a drawn solid is the editor's volume (6000)", v[1], [1, 6000, 0]);
  expect("a drawn object has no area centroid of ours (None)", v[2], null);
  expect("and no vertices (None)", v[3], null);
  expect("and is not a mesh this run made (None)", v[4], null);
});

// ---- the honest failures and what is left out -------------------------------------------------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m1 = rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]])
m2 = rs.AddMesh([(20,0,0),(30,0,0),(20,10,0)], [[0,1,2]])
print(jd([rs.MeshBooleanUnion([m1, m2]), rs.MeshBooleanDifference(m1, m2), rs.MeshBooleanIntersection(m1, m2), rs.MeshBooleanSplit(m1, m2)]))
print(jd([rs.MeshVertexCount(m1), rs.MeshVertexCount(m2)]))
`);
  const v = readBack(r);
  expect("the mesh booleans give None (the editor's joins take solids, not meshes)", v[0], [null, null, null, null]);
  expect("and the meshes are still there", v[1], [3, 3]);
});

fails("a mesh boolean checks its ids", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.MeshBooleanUnion(["obj-404", "obj-405"])\n`), "ValueError", "no object");

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh([(0,0,0),(10,0,0),(0,10,0)], [[0,1,2]])
print(jd(rs.MeshVertexColors(m)))
`);
  expect("MeshVertexColors reads None (no colours kept)", readBack(r)[0], null);
});

fails("MeshVertexColors: setting colours isn't in Rodeo", runRhino(`${J}import rhinoscriptsyntax as rs\nm = rs.AddMesh([(0,0,0),(1,0,0),(0,1,0)], [[0,1,2]])\nrs.MeshVertexColors(m, [1])\n`), "NotImplementedError", "colours");

fails("MeshVertices of an unknown id", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.MeshVertices("obj-404")\n`), "ValueError", "no object");
fails("MeshFaces of an unknown id", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.MeshFaces("obj-404")\n`), "ValueError", "no object");
fails("MeshClosestPoint of an unknown id", runRhino(`${J}import rhinoscriptsyntax as rs\nrs.MeshClosestPoint("obj-404", (0,0,0))\n`), "ValueError", "no object");

// ---- the box's faces and corners, read one by one; a flat square's closest points ----------------------------

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
m = rs.AddMesh(${BOX_V}, ${BOX_F})
print(jd(rs.MeshFaceVertices(m)))
print(jd(rs.MeshFaceNormals(m)))
print(jd(rs.MeshFaceCenters(m)))
print(jd(rs.MeshFaceCount(rs.AddMesh(${BOX_V}, ${OPEN_F}))))
print(jd(len(rs.SplitDisjointMesh(m))))
print(jd(rs.MeshTriangleCount(m)))
`);
  const v = readBack(r);
  expect("the box's faces by corner index, each as 4 numbers", v[0], [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]);
  expect("the outward normals of the six faces are the axes", v[1], [[0, 0, -1], [0, 0, 1], [0, -1, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]]);
  expect("the face centres are the middles of the faces", v[2], [[5, 10, 0], [5, 10, 30], [5, 0, 15], [10, 10, 15], [5, 20, 15], [0, 10, 15]]);
  expect("the box without its top has 5 faces", v[3], 5);
  expect("a closed box splits into one piece", v[4], 1);
  expect("and has no triangles", v[5], 0);
});

block(() => {
  const r = ranOk(`${J}import rhinoscriptsyntax as rs
sq = rs.AddMesh([(0,0,0),(10,0,0),(10,10,0),(0,10,0)], [[0,1,2,3]])
print(jd(rs.MeshClosestPoint(sq, (5,5,7))))
print(jd(rs.MeshClosestPoint(sq, (5,5,7), 10)))
print(jd(rs.MeshClosestPoint(sq, (5,5,7), 5)))
print(jd([rs.IsPointOnMesh(sq, (5,5,0)), rs.IsPointOnMesh(sq, (5,5,1))]))
print(jd(rs.MeshVolume([sq])))
`);
  const v = readBack(r);
  expect("the closest point on a flat square to a point above it is under it", v[0], [5, 5, 0]);
  expect("within 10 of it, the same point", v[1], [5, 5, 0]);
  expect("7 away, beyond a maximum of 5, gives None", v[2], null);
  expect("a point on the square is on the mesh, one above it is not", v[3], [true, false]);
  expect("a flat square has no volume (None)", v[4], null);
});

// ---- the count ---------------------------------------------------------------------------------------------------

assert.equal(failures.length, 0, `${failures.length} of ${count} failed:\n${failures.join("\n")}`);
assert.ok(count >= 110, `only ${count} assertions`);
console.log(`meshes.check.ts: ${count} assertions passed`);
