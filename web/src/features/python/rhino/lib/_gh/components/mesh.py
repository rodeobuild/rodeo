"""Mesh components: building and taking apart meshes, their edges, faces, colours and normals, joins and welds, the
2D Delaunay triangulation and convex hull in a plane, and populate (seeded random points on a rectangle or a mesh).

A mesh is a GhMesh value (_gh/geom.py). A Mesh Face is a MeshFace here: its vertex indices, three or four of them.
Random points (Populate 2D and Populate Geometry) use Python's random module with the seed, so they are not
Grasshopper's own sequence; that is said in a warning.
"""

import math as _math
import random as _random

from Rhino.Geometry import Line, Plane, Point3d, Vector3d

from rhinoscriptsyntax import _solids as S

from ..geom import GhMesh, GhPolyline, GhRectangle, curve_point_at, shape_of
from . import P, Unsupported, component
from .surface import _gm, _mesh_edge_lines, _verts_faces, box as _box_component
from .vector import as_plane

WELD_TOL = 1e-9


class MeshFace(object):
    """A mesh face: the indices of its three or four vertices."""

    __slots__ = ("indices",)

    def __init__(self, indices):
        idx = tuple(int(i) for i in indices)
        if len(idx) not in (3, 4):
            raise ValueError("a mesh face has 3 or 4 corners, not %d" % len(idx))
        self.indices = idx

    def __repr__(self):
        return "MeshFace%r" % (self.indices,)


class MeshSettings(object):
    """A meshing setting. Settings are accepted and ignored: the meshes made here have their own fixed density."""

    def __init__(self, kind):
        self.kind = kind

    def __repr__(self):
        return "MeshSettings(%s)" % self.kind


def _face_list(value):
    """A list of faces as index tuples: MeshFace values, or plain lists of indices."""
    out = []
    for f in value:
        out.append(f.indices if isinstance(f, MeshFace) else tuple(int(i) for i in f))
    return out


def _tuples(m):
    return [(p.X, p.Y, p.Z) for p in m.vertices]


def _unit(v):
    n = _math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2)
    return (0.0, 0.0, 0.0) if n < 1e-12 else (v[0] / n, v[1] / n, v[2] / n)


def _vertex_normals(verts, faces):
    """Each vertex's normal: the average of the unit normals of the faces that use it (then unitized)."""
    acc = [[0.0, 0.0, 0.0] for _ in verts]
    for f in faces:
        n = S.face_normal(verts, f)
        if n is None:
            continue
        for i in f:
            acc[i][0] += n[0]
            acc[i][1] += n[1]
            acc[i][2] += n[2]
    return [_unit(a) for a in acc]


# ---- construction and parts -------------------------------------------------------------------------------------

@component("Construct Mesh", ctx=True, inputs=[P("Vertices", "list", hint="point"),
                                               P("Faces", "list"),
                                               P("Colours", "list", optional=True)],
           outputs=["Mesh"])
def construct_mesh(ctx, vertices, faces, colours):
    """A mesh from points and Mesh Face values. Colours, when given, are one per vertex: a missing one leaves that
    vertex without a colour, and extra colours are ignored (with a warning)."""
    verts = [(p.X, p.Y, p.Z) for p in vertices]
    fs = _face_list(faces)
    cols = None
    if colours:
        cols = list(colours)[: len(verts)]
        if len(colours) > len(verts):
            ctx.warn("Construct Mesh: extra colours are ignored")
        cols = cols + [None] * (len(verts) - len(cols))
    m = GhMesh(vertices=[Point3d(*v) for v in verts], faces=fs, colours=cols)
    return m


@component("Mesh Quad", inputs=[P("A", "item", hint="integer"), P("B", "item", hint="integer"),
                                P("C", "item", hint="integer"), P("D", "item", hint="integer")],
           outputs=["Face"])
def mesh_quad(a, b, c, d):
    return MeshFace((a, b, c, d))


@component("Mesh Triangle", inputs=[P("A", "item", hint="integer"), P("B", "item", hint="integer"),
                                    P("C", "item", hint="integer")],
           outputs=["Face"])
def mesh_triangle(a, b, c):
    return MeshFace((a, b, c))


@component("Deconstruct Mesh", inputs=[P("Mesh", "item")], outputs=["Vertices", "Faces", "Colours", "Normals"])
def deconstruct_mesh(m):
    """The vertices, the faces (as Mesh Face values), the vertex colours (None where there are none) and the vertex
    normals (the average of the faces' unit normals at each vertex)."""
    verts = _tuples(m)
    faces = [MeshFace(f) for f in m.faces]
    cols = None if m.colours is None else list(m.colours)
    normals = [Vector3d(*n) for n in _vertex_normals(verts, [list(f) for f in m.faces])]
    return [Point3d(*v) for v in verts], faces, cols, normals


@component("Deconstruct Face", inputs=[P("Face", "item")], outputs=["A", "B", "C", "D"])
def deconstruct_face(f):
    """The corners of a face as vertex indices. A triangle's D is its C."""
    idx = f.indices
    if len(idx) == 3:
        return idx[0], idx[1], idx[2], idx[2]
    return idx[0], idx[1], idx[2], idx[3]


# ---- primitives --------------------------------------------------------------------------------------------------

@component("Mesh Box", inputs=[P("Base", "item", hint="plane", optional=True),
                               P("X size", "item", hint="number", default=1.0),
                               P("Y size", "item", hint="number", default=1.0),
                               P("Z size", "item", hint="number", default=1.0)],
           outputs=["Mesh"])
def mesh_box(base, sx, sy, sz):
    return _box_component(base, sx, sy, sz)


@component("Mesh Sphere", inputs=[P("Base", "item", hint="plane"), P("Radius", "item", hint="number"),
                                  P("U", "item", hint="integer", default=16, optional=True),
                                  P("V", "item", hint="integer", default=8, optional=True)],
           outputs=["Mesh"])
def mesh_sphere(base, radius, u, v):
    """A sphere with u segments round and v bands from pole to pole (defaults 16 and 8)."""
    centre = as_plane(base).Origin
    verts, faces = S.sphere((centre.X, centre.Y, centre.Z), float(radius), max(int(u), 3), max(int(v), 2))
    return _gm(verts, faces, parts=[list(range(len(faces)))])


@component("Mesh Plane", ctx=True, inputs=[P("Base", "item", hint="plane"), P("Width", "item", hint="number"),
                                           P("Height", "item", hint="number")],
           outputs=["Mesh", "Area"])
def mesh_plane(ctx, base, w, h):
    """One quad on the base plane, w along its X axis and h along its Y axis (the plane's origin is a corner). The
    subdivision of Grasshopper's Mesh Plane is not built: the result is one quad."""
    pl = as_plane(base)
    o, x, y = pl.Origin, pl.XAxis, pl.YAxis
    W, H = float(w), float(h)
    pts = [(o.X, o.Y, o.Z), (o.X + x.X * W, o.Y + x.Y * W, o.Z + x.Z * W),
           (o.X + x.X * W + y.X * H, o.Y + x.Y * W + y.Y * H, o.Z + x.Z * W + y.Z * H),
           (o.X + y.X * H, o.Y + y.Y * H, o.Z + y.Z * H)]
    ctx.warn("Mesh Plane: one quad; the subdivision is not built")
    return _gm(pts, [(0, 1, 2, 3)], grid=(2, 2, [0, 3, 1, 2])), abs(W * H)


@component("Mesh Surface", inputs=[P("Surface", "item")], outputs=["Mesh"])
def mesh_surface(s):
    """A surface is already a mesh here: it is passed on as it is."""
    return s


@component("Mesh Brep", inputs=[P("Brep", "item"), P("Settings", "item", optional=True)], outputs=["Mesh"])
def mesh_brep(b, settings):
    """A brep is already a mesh here: it is passed on as it is (the settings are ignored)."""
    return b


@component("Simple Mesh", inputs=[P("Brep", "item")], outputs=["Mesh"])
def simple_mesh(b):
    return b


@component("Settings (Custom)", inputs=(), outputs=["Settings"])
def settings_custom():
    """Accepted and ignored: a meshing setting has no effect on the meshes made here."""
    return MeshSettings("custom")


@component("Settings (Quality)", inputs=(), outputs=["Settings"])
def settings_quality():
    """Accepted and ignored (see Settings (Custom))."""
    return MeshSettings("quality")


@component("Settings (Speed)", inputs=(), outputs=["Settings"])
def settings_speed():
    """Accepted and ignored (see Settings (Custom))."""
    return MeshSettings("speed")


# ---- edges, faces and joins -----------------------------------------------------------------------------------------

@component("Mesh Edges", inputs=[P("Mesh", "item")], outputs=["Naked", "Interior", "Non-manifold"])
def mesh_edges(m):
    """The mesh's naked (one face), interior (two faces) and non-manifold (more than two) edges, as lines."""
    return _mesh_edge_lines(m, "naked"), _mesh_edge_lines(m, "interior"), _mesh_edge_lines(m, "nonmanifold")


@component("Face Normals", inputs=[P("Mesh", "item")], outputs=["Centres", "Normals"])
def face_normals(m):
    """The centre of each face (the average of its corners) and its unit normal (Newell's rule)."""
    verts = _tuples(m)
    centres, normals = [], []
    for f in m.faces:
        cs = [verts[i] for i in f]
        c = tuple(sum(p[k] for p in cs) / len(cs) for k in range(3))
        n = S.face_normal(verts, f)
        centres.append(Point3d(*c))
        normals.append(Vector3d(*(n if n is not None else (0.0, 0.0, 0.0))))
    return centres, normals


@component("Face Boundaries", inputs=[P("Mesh", "item")], outputs=["Boundaries"])
def face_boundaries(m):
    """Each face as a closed polyline of its corners."""
    verts = _tuples(m)
    out = []
    for f in m.faces:
        pts = [Point3d(*verts[i]) for i in f]
        out.append(GhPolyline(pts + [pts[0]]))
    return out


@component("Mesh Join", inputs=[P("Meshes", "list")], outputs=["Mesh"])
def mesh_join(meshes):
    """The meshes as one: their vertices and faces, with no welding (use Weld for that)."""
    verts, faces = [], []
    for m in meshes:
        v, f = _verts_faces(m)
        base = len(verts)
        verts.extend(v)
        faces.extend([[base + i for i in fc] for fc in f])
    if not faces:
        return None
    return _gm(verts, faces)


@component("Disjoint Mesh", inputs=[P("Mesh", "item")], outputs=["Mesh"])
def disjoint_mesh(m):
    """The mesh split into its separate pieces (faces that share a vertex are one piece), one mesh each."""
    verts, faces = _verts_faces(m)
    parent = list(range(len(verts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for f in faces:
        for i in f[1:]:
            ra, rb = find(f[0]), find(i)
            if ra != rb:
                parent[rb] = ra
    groups = {}
    for fi, f in enumerate(faces):
        groups.setdefault(find(f[0]), []).append(fi)
    out = []
    for key in sorted(groups):
        sub = [faces[i] for i in groups[key]]
        used = sorted(set(i for f in sub for i in f))
        remap = {old: new for new, old in enumerate(used)}
        out.append(_gm([verts[i] for i in used], [[remap[i] for i in f] for f in sub]))
    return out


@component("Mesh Area", inputs=[P("Mesh", "item")], outputs=["Area", "Centroid"])
def mesh_area(m):
    verts, faces = _verts_faces(m)
    a, c = S.mesh_area(verts, faces)
    return a, (None if c is None else Point3d(*c))


@component("Mesh Colours", inputs=[P("Mesh", "item"), P("Colours", "list")], outputs=["Mesh"])
def mesh_colours(m, colours):
    """The mesh with a colour for each vertex, in order. Fewer colours than vertices repeat the last one; extra ones
    are ignored."""
    cols = list(colours)
    n = len(m.vertices)
    if not cols:
        return GhMesh(m.vertices, m.faces, None)
    out = [cols[min(i, len(cols) - 1)] for i in range(n)]
    return GhMesh(m.vertices, m.faces, out)


@component("Triangulate", inputs=[P("Mesh", "item")], outputs=["Mesh", "Count"])
def triangulate(m):
    """Each quad cut into two triangles along its first diagonal. The count is the number of triangles."""
    tris = []
    for f in m.faces:
        tris.extend(S.tri_fan(f))
    return GhMesh(m.vertices, [tuple(t) for t in tris]), len(tris)


@component("Weld", inputs=[P("Mesh", "item"), P("Tolerance", "item", hint="number", optional=True)],
           outputs=["Mesh"])
def weld(m, tol):
    """The mesh with vertices at the same place (within the tolerance, default 1e-9) merged into one, and the faces
    that become degenerate (fewer than three corners) left out."""
    t = WELD_TOL if tol is None else max(float(tol), 0.0)
    verts = _tuples(m)
    keep = []
    remap = []
    for p in verts:
        found = None
        for k, q in enumerate(keep):
            if abs(p[0] - q[0]) <= t and abs(p[1] - q[1]) <= t and abs(p[2] - q[2]) <= t:
                found = k
                break
        if found is None:
            keep.append(p)
            found = len(keep) - 1
        remap.append(found)
    faces = []
    for f in m.faces:
        g = []
        for i in f:
            if not g or g[-1] != remap[i]:
                g.append(remap[i])
        while len(g) > 1 and g[0] == g[-1]:
            g.pop()
        if len(set(g)) >= 3 and len(g) in (3, 4):
            faces.append(tuple(g))
    return GhMesh([Point3d(*p) for p in keep], faces)


@component("Smooth Mesh", ctx=True, inputs=[P("Mesh", "item"), P("Strength", "item", hint="number"),
                                            P("Preserve", "item", hint="boolean", optional=True),
                                            P("Iterations", "item", hint="integer"),
                                            P("Locked", "list", optional=True)],
           outputs=["Mesh"])
def smooth_mesh(ctx, m, strength, preserve, iterations, locked):
    """Laplacian smoothing: each vertex moves towards the average of its neighbours by the strength (0 to 1), for the
    number of iterations. The preserve flag and the locked points are not used (a warning says so)."""
    if preserve is not None or locked:
        ctx.warn("Smooth Mesh: the preserve flag and locked points are not used")
    verts = [list(v) for v in _tuples(m)]
    nbrs = [set() for _ in verts]
    for f in m.faces:
        for k in range(len(f)):
            a, b = f[k], f[(k + 1) % len(f)]
            nbrs[a].add(b)
            nbrs[b].add(a)
    s = float(strength)
    for _ in range(max(int(iterations), 0)):
        new = []
        for i, v in enumerate(verts):
            if not nbrs[i]:
                new.append(v)
                continue
            avg = [sum(verts[j][k] for j in nbrs[i]) / float(len(nbrs[i])) for k in range(3)]
            new.append([v[k] + s * (avg[k] - v[k]) for k in range(3)])
        verts = new
    return GhMesh([Point3d(*v) for v in verts], m.faces, None if m.colours is None else list(m.colours))


@component("Mesh Closest Point", inputs=[P("Point", "item", hint="point"), P("Mesh", "item")],
           outputs=["Point", "Face", "Distance"])
def mesh_closest_point(p, m):
    """The nearest point of the mesh's faces to the point, the index of that face and the distance."""
    verts, faces = _verts_faces(m)
    best = None
    for fi, f in enumerate(faces):
        for k in range(1, len(f) - 1):
            q = S.closest_on_triangle((p.X, p.Y, p.Z), verts[f[0]], verts[f[k]], verts[f[k + 1]])
            d = _math.sqrt(sum((q[i] - (p.X, p.Y, p.Z)[i]) ** 2 for i in range(3)))
            if best is None or d < best[0]:
                best = (d, q, fi)
    if best is None:
        return None, None, None
    return Point3d(*best[1]), best[2], best[0]


# ---- 2D triangulation, hull and random points -------------------------------------------------------------------------

def _plane_coords(plane, pts):
    """(u, v) of each point in the plane's X and Y axes."""
    o, x, y = plane.Origin, plane.XAxis, plane.YAxis
    out = []
    for p in pts:
        d = (p.X - o.X, p.Y - o.Y, p.Z - o.Z)
        out.append((d[0] * x.X + d[1] * x.Y + d[2] * x.Z, d[0] * y.X + d[1] * y.Y + d[2] * y.Z))
    return out


def _delaunay(uv):
    """Triangles (index triples into uv) of the Delaunay triangulation of 2D points, by Bowyer-Watson. Duplicate
    points are used once; points on a common circle may give either of their two triangulations."""
    seen = {}
    idx = []
    for i, p in enumerate(uv):
        key = (round(p[0], 9), round(p[1], 9))
        if key in seen:
            continue
        seen[key] = i
        idx.append(i)
    if len(idx) < 3:
        return []
    pts = [uv[i] for i in idx]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    cx, cy = (min(xs) + max(xs)) / 2.0, (min(ys) + max(ys)) / 2.0
    d = max(max(xs) - min(xs), max(ys) - min(ys), 1.0) * 20.0
    n = len(pts)
    pts = pts + [(cx - d, cy - d), (cx + d, cy - d), (cx, cy + d)]
    tris = [(n, n + 1, n + 2)]

    def circum(t):
        (ax, ay), (bx, by), (qx, qy) = pts[t[0]], pts[t[1]], pts[t[2]]
        dd = 2.0 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by))
        if abs(dd) < 1e-18:
            return None
        ux = ((ax * ax + ay * ay) * (by - qy) + (bx * bx + by * by) * (qy - ay) + (qx * qx + qy * qy) * (ay - by)) / dd
        uy = ((ax * ax + ay * ay) * (qx - bx) + (bx * bx + by * by) * (ax - qx) + (qx * qx + qy * qy) * (bx - ax)) / dd
        return ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2

    for i in range(n):
        px, py = pts[i]
        bad = []
        for t in tris:
            c = circum(t)
            if c is None:
                bad.append(t)
                continue
            if (px - c[0]) ** 2 + (py - c[1]) ** 2 < c[2] - 1e-12:
                bad.append(t)
        edges = {}
        for t in bad:
            for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                key = (a, b) if a < b else (b, a)
                edges[key] = edges.get(key, 0) + 1
        boundary = [k for k, c in edges.items() if c == 1]
        tris = [t for t in tris if t not in bad]
        for a, b in boundary:
            tris.append((a, b, i))
    out = []
    for t in tris:
        if max(t) >= n:
            continue
        out.append((idx[t[0]], idx[t[1]], idx[t[2]]))
    return out


@component("Delaunay Mesh", ctx=True, inputs=[P("Points", "list", hint="point"), P("Plane", "item", hint="plane", optional=True)],
           outputs=["Mesh"])
def delaunay_mesh(ctx, points, plane):
    """The Delaunay triangulation of the points in the plane (world XY when none), as a mesh of their own points.
    The triangles are made in 2D (Bowyer-Watson), so points should be in or near the plane."""
    pl = _plane_or_world(plane)
    uv = _plane_coords(pl, points)
    tris = _delaunay(uv)
    if not tris:
        return None
    verts = [(p.X, p.Y, p.Z) for p in points]
    return _gm(verts, tris)


@component("Delaunay Edges", ctx=True, inputs=[P("Points", "list", hint="point"), P("Plane", "item", hint="plane", optional=True)],
           outputs=["Cells", "Edges"])
def delaunay_edges(ctx, points, plane):
    """The triangles of the Delaunay triangulation as closed polylines (Cells), and each distinct edge as a line."""
    pl = _plane_or_world(plane)
    uv = _plane_coords(pl, points)
    tris = _delaunay(uv)
    cells, seen, edges = [], set(), []
    for t in tris:
        pts = [points[i] for i in t]
        cells.append(GhPolyline([Point3d(p.X, p.Y, p.Z) for p in pts] + [Point3d(pts[0].X, pts[0].Y, pts[0].Z)]))
        for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            key = (a, b) if a < b else (b, a)
            if key not in seen:
                seen.add(key)
                edges.append(Line(points[key[0]], points[key[1]]))
    return cells, edges


def _plane_or_world(p):
    if p is None:
        return Plane(Point3d(0.0, 0.0, 0.0), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))
    return as_plane(p)


@component("Convex Hull", ctx=True, inputs=[P("Points", "list", hint="point"), P("Plane", "item", hint="plane", optional=True)],
           outputs=["Hull", "Hull points", "Indices"])
def convex_hull(ctx, points, plane):
    """The convex hull of the points in the plane (Andrew's monotone chain on the plane's coordinates): the hull as a
    closed polyline, its points, and the indices of those points in the input list (counter-clockwise)."""
    pl = _plane_or_world(plane)
    uv = _plane_coords(pl, points)
    order = sorted(range(len(uv)), key=lambda i: (uv[i][0], uv[i][1]))

    def cross(o, a, b):
        return (uv[a][0] - uv[o][0]) * (uv[b][1] - uv[o][1]) - (uv[a][1] - uv[o][1]) * (uv[b][0] - uv[o][0])
    lower, upper = [], []
    for i in order:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], i) <= 0:
            lower.pop()
        lower.append(i)
    for i in reversed(order):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], i) <= 0:
            upper.pop()
        upper.append(i)
    hull = lower[:-1] + upper[:-1]
    if len(hull) < 3:
        ctx.warn("Convex Hull: fewer than three points are not in a hull")
        return None, None, None
    pts = [Point3d(points[i].X, points[i].Y, points[i].Z) for i in hull]
    return GhPolyline(pts + [pts[0]]), pts, hull


def _random_on_rectangle(rect, count, rng):
    pl = rect.plane
    x0, x1 = rect.x.T0, rect.x.T1
    y0, y1 = rect.y.T0, rect.y.T1
    out = []
    for _ in range(count):
        u = x0 + (x1 - x0) * rng.random()
        v = y0 + (y1 - y0) * rng.random()
        out.append(pl.PointAt(u, v))
    return out


@component("Populate 2D", ctx=True, inputs=[P("Rectangle", "item"), P("Count", "item", hint="integer"),
                                            P("Seed", "item", hint="integer", default=0, optional=True),
                                            P("Obstacles", "list", optional=True)],
           outputs=["Points"])
def populate_2d(ctx, rect, count, seed, obstacles=None):
    """Count random points inside the rectangle (a GhRectangle). The random sequence is Python's, seeded by Seed: it is
    not Grasshopper's. Obstacles are not used (a warning says so)."""
    if not isinstance(rect, GhRectangle):
        raise Unsupported("Populate 2D: the region must be a rectangle here")
    ctx.warn("Populate 2D: the random points are not Grasshopper's sequence")
    if obstacles:
        ctx.warn("Populate 2D: the obstacles are not used")
    rng = _random.Random(int(seed or 0))
    return _random_on_rectangle(rect, max(int(count), 0), rng)


@component("Populate Geometry", ctx=True, inputs=[P("Geometry", "item"), P("Count", "item", hint="integer"),
                                                  P("Seed", "item", hint="integer", default=0, optional=True),
                                                  P("Obstacles", "list", optional=True)],
           outputs=["Points"])
def populate_geometry(ctx, g, count, seed, obstacles=None):
    """Count random points on a mesh (chosen by face area, then a uniform point on the face) or along a curve (a
    uniform point by length). The random sequence is Python's, seeded by Seed, so it is not Grasshopper's."""
    ctx.warn("Populate Geometry: the random points are not Grasshopper's sequence")
    if obstacles:
        ctx.warn("Populate Geometry: the obstacles are not used")
    rng = _random.Random(int(seed or 0))
    n = max(int(count), 0)
    if isinstance(g, GhMesh):
        verts = _tuples(g)
        tris = []
        for f in g.faces:
            for k in range(1, len(f) - 1):
                tris.append((f[0], f[k], f[k + 1]))
        areas = []
        for a, b, c in tris:
            pa, pb, pc = verts[a], verts[b], verts[c]
            e1 = (pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2])
            e2 = (pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2])
            cr = (e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0])
            areas.append(_math.sqrt(cr[0] ** 2 + cr[1] ** 2 + cr[2] ** 2) / 2.0)
        total = sum(areas)
        if total <= 0 or not tris:
            return []
        cum = []
        acc = 0.0
        for a in areas:
            acc += a / total
            cum.append(acc)
        out = []
        for _ in range(n):
            r = rng.random()
            k = next((i for i, c in enumerate(cum) if c >= r), len(cum) - 1)
            a, b, c = tris[k]
            s, t = rng.random(), rng.random()
            if s + t > 1.0:
                s, t = 1.0 - s, 1.0 - t
            pa, pb, pc = verts[a], verts[b], verts[c]
            out.append(Point3d(*(pa[i] + s * (pb[i] - pa[i]) + t * (pc[i] - pa[i]) for i in range(3))))
        return out
    try:
        shape_of(g)
    except TypeError:
        raise Unsupported("Populate Geometry: %s is not a mesh or a curve" % type(g).__name__)
    return [curve_point_at(g, rng.random()) for _ in range(n)]
