"""Surface and brep components. A surface, a solid or a brep is a GhMesh value (see _gh/geom.py): its vertices are
Point3d values, its faces index lists (triangles or quads), and it may carry two optional attributes that the
builders here set:

  parts  a list of face-index lists: the faces grouped the way Grasshopper's brep faces are (Deconstruct Brep
         returns one mesh per group). Set for the solids and surfaces built here; absent otherwise.
  grid   (nu, nv, order): the vertices form a u by v grid (order[i * nv + j] is the vertex at grid node i, j).
         Evaluate Surface and Divide Surface use it; a surface without it is not evaluated.

Surfaces are polygon meshes, not NURBS: a curve is sampled (the sample count is in each component's docstring)
and every result is an approximation of Grasshopper's own.
"""

import math as _math

from Rhino.Geometry import Arc, Circle, Ellipse, Interval, Line, Plane, Point3d, Polyline, Vector3d

from rhinoscriptsyntax import _solids as S

from ..geom import GhMesh, GhPolyline, GhRectangle, curve_closed
from . import P, Unsupported, component
from .transform import _sample_curve
from .vector import as_plane

CURVE_SAMPLES = 64    # points taken from a circle, arc or ellipse
LOFT_SAMPLES = 32     # points on each curve of a loft or a ruled surface
COONS_SAMPLES = 16    # points along each edge of an edge surface (the patch is COONS_SAMPLES by COONS_SAMPLES)


# ---- values -----------------------------------------------------------------------------------------------------

def _gm(verts, faces, parts=None, grid=None):
    """A GhMesh from (x, y, z) tuples and index faces."""
    m = GhMesh([Point3d(v[0], v[1], v[2]) for v in verts], [tuple(f) for f in faces])
    if parts is not None:
        m.parts = [list(p) for p in parts]
    if grid is not None:
        m.grid = grid
    return m


def _t(p):
    return (p.X, p.Y, p.Z)


def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _curve_pts(c, n=CURVE_SAMPLES):
    """Corner points of a curve as Point3d: a line's ends, a polyline's or rectangle's corners, or a sample of a circle,
    arc or ellipse. A closed curve does not repeat its first point."""
    if isinstance(c, Line):
        return [c.From, c.To]
    if isinstance(c, GhRectangle):
        return c.corners()
    if isinstance(c, (GhPolyline, Polyline)):
        pts = list(c.points if isinstance(c, GhPolyline) else c)
    elif isinstance(c, (Circle, Ellipse, Arc)):
        pts = _sample_curve(c, n)
    else:
        raise TypeError("a %s is not a curve here" % type(c).__name__)
    if len(pts) > 1 and (curve_closed(c) if not isinstance(c, (GhPolyline, Polyline)) else pts[0].DistanceTo(pts[-1]) < 1e-9):
        pts = pts[:-1]
    return pts


def _is_closed(c):
    return bool(curve_closed(c))


def _is_mesh(v):
    return hasattr(v, "vertices") and hasattr(v, "faces")


def _verts_faces(m):
    return [_t(p) for p in m.vertices], [list(f) for f in m.faces]


def _resample_tuples(pts, n, closed):
    """n points spaced evenly by arc length along the points (tuples)."""
    return S.resample([_t(p) if isinstance(p, Point3d) else p for p in pts], n, closed)


def _ring(c, n):
    """A curve as n tuples spaced evenly by arc length."""
    return _resample_tuples(_curve_pts(c), n, _is_closed(c))


# ---- extrusions -------------------------------------------------------------------------------------------------

def _extrude_curve(c, vec):
    """A curve pushed along vec: an open curve gives its sides (a ruled surface); a closed planar curve gives a
    closed solid with its two caps."""
    pts = [_t(p) for p in _curve_pts(c)]
    closed = _is_closed(c)
    top = [_add(p, vec) for p in pts]
    if not closed:
        verts, faces = S.rings_mesh([pts, top], False)
        return _gm(verts, faces, parts=[list(range(len(faces)))])
    n = len(pts)
    verts, faces = S.rings_mesh([pts, top], True, cap_first=True, cap_last=True)
    tris = S.triangulate(pts)
    side = len(faces) - 2 * len(tris)
    parts = [list(range(side)), list(range(side, side + len(tris))), list(range(side + len(tris), len(faces)))]
    verts, faces = verts, S.orient(verts, faces, True)
    return _gm(verts, faces, parts=parts)


def _extrude_mesh(verts, faces, vec):
    """A mesh face set pushed along vec: the faces at the base, the same faces at the top (reversed), and a quad
    along each boundary edge. The result is a closed solid when the base is a surface with one boundary loop."""
    n = len(verts)
    top_verts = [_add(v, vec) for v in verts]
    all_verts = list(verts) + top_verts
    counts = S.edge_counts(faces)
    base_faces = [list(f) for f in faces]
    top_faces = [[i + n for i in reversed(f)] for f in faces]
    sides = []
    for f in faces:
        m = len(f)
        for k in range(m):
            a, b = f[k], f[(k + 1) % m]
            key = (a, b) if a < b else (b, a)
            if counts.get(key, 0) == 1:
                sides.append([a, b, b + n, a + n])
    all_faces = base_faces + top_faces + sides
    parts = [list(range(len(base_faces))),
             list(range(len(base_faces), len(base_faces) + len(top_faces)))]
    base_len = len(base_faces) + len(top_faces)
    parts += [[base_len + k] for k in range(len(sides))]
    return all_verts, S.orient(all_verts, all_faces, True), parts


@component("Extrude", ctx=True, inputs=[P("Base", "item"), P("Direction", "item", hint="vector")],
           outputs=["Extrusion"])
def extrude(ctx, base, vec):
    """A curve pushed along the vector: open curves give their sides, closed planar curves give a solid with caps.
    A surface or a mesh gives the solid made from its faces: the faces at both ends and a side along each boundary
    edge (a surface with a hole gives a side around the hole too)."""
    if _is_mesh(base):
        verts, faces = _verts_faces(base)
        av, af, parts = _extrude_mesh(verts, faces, _t(vec))
        return _gm(av, af, parts=parts)
    return _extrude_curve(base, _t(vec))


@component("Extrude Point", inputs=[P("Base", "item"), P("Point", "item", hint="point")], outputs=["Extrusion"])
def extrude_point(base, apex):
    """Every edge of the base joins the apex in a triangle. A closed base is also capped by its own faces."""
    pts = [_t(p) for p in _curve_pts(base)]
    apex_t = _t(apex)
    verts = list(pts) + [apex_t]
    a = len(pts)
    faces = []
    m = len(pts)
    closed = _is_closed(base)
    for k in range(m if closed else m - 1):
        faces.append([k, (k + 1) % m, a])
    parts = [list(range(len(faces)))]
    if closed:
        tris = S.triangulate(pts)
        faces.extend([list(reversed(t)) for t in tris])
        parts.append(list(range(len(faces) - len(tris), len(faces))))
    return _gm(verts, S.orient(verts, faces, closed), parts=parts)


# ---- boundaries, lofts and patches ----------------------------------------------------------------------------

@component("Boundary Surfaces", ctx=True, inputs=[P("Edges", "list")], outputs=["Surfaces"])
def boundary_surfaces(ctx, edges):
    """One planar face for each closed planar curve, triangulated. A curve that lies inside another one is meant to
    make a hole, but holes are not built: the inner curve is given a full face of its own, with a warning."""
    rings = []
    for c in edges:
        if not _is_closed(c):
            ctx.warn("Boundary Surfaces: an open curve has no face and is left out")
            continue
        pts = [_t(p) for p in _curve_pts(c)]
        rings.append((c, pts))
    if len(rings) > 1:
        ctx.warn("Boundary Surfaces: holes are not built; a curve inside another one gets a full face of its own")
    verts, faces, parts = [], [], []
    for _c, pts in rings:
        if len(pts) < 3:
            continue
        base = len(verts)
        verts.extend(pts)
        tris = S.triangulate(pts)
        start = len(faces)
        faces.extend([[base + a, base + b, base + c2] for (a, b, c2) in tris])
        parts.append(list(range(start, len(faces))))
    if not faces:
        return None
    return _gm(verts, faces, parts=parts)


def _loft_rings(curves, n):
    rings = [_ring(c, n) for c in curves]
    closed = [_is_closed(c) for c in curves]
    if any(closed) and not all(closed):
        raise ValueError("a loft needs all curves closed or all open")
    return rings, all(closed) and len(curves) > 0


@component("Loft", ctx=True, inputs=[P("Curves", "list"), P("Options", "item", optional=True)], outputs=["Loft"])
def loft(ctx, curves, options):
    """A straight loft: the curves in order, each sampled to LOFT_SAMPLES points by arc length, joined ring to ring.
    The options are ignored (a ruled loft, with no caps and no fitting). Closed curves give closed rings."""
    if len(curves) < 2:
        return None
    if options is not None:
        ctx.warn("Loft: the options are ignored; the loft is straight between the curves in order")
    rings, closed = _loft_rings(curves, LOFT_SAMPLES)
    verts, faces = S.rings_mesh(rings, closed)
    return _gm(verts, faces)


@component("Ruled Surface", inputs=[P("Curve A", "item"), P("Curve B", "item")], outputs=["Surface"])
def ruled_surface(a, b):
    """The ruled surface between two curves, both sampled to LOFT_SAMPLES points by arc length."""
    ra = _ring(a, LOFT_SAMPLES)
    rb = _ring(b, LOFT_SAMPLES)
    verts, faces = S.loft(ra, rb)
    return _gm(verts, faces, grid=(2, LOFT_SAMPLES, list(range(2 * LOFT_SAMPLES))))


@component("Edge Surface", ctx=True,
           inputs=[P("Edge A", "item"), P("Edge B", "item"), P("Edge C", "item", optional=True),
                   P("Edge D", "item", optional=True)],
           outputs=["Surface"])
def edge_surface(ctx, a, b, c, d):
    """Two edges give the ruled surface between them. Four edges, given in order round the boundary, give a Coons
    patch sampled COONS_SAMPLES by COONS_SAMPLES. Three edges are not built."""
    if c is None and d is None:
        ra = _ring(a, LOFT_SAMPLES)
        rb = _ring(b, LOFT_SAMPLES)
        verts, faces = S.loft(ra, rb)
        return _gm(verts, faces, grid=(2, LOFT_SAMPLES, list(range(2 * LOFT_SAMPLES))))
    if c is None or d is None:
        raise Unsupported("Edge Surface: three edges are not built")
    n = COONS_SAMPLES
    bottom = _orient_to(_curve_pts(a), None)
    right = _orient_to(_curve_pts(b), bottom[-1])
    top = _orient_to(_curve_pts(c), right[-1], end=True)
    left = _orient_to(_curve_pts(d), bottom[0])
    grid = S.coons([_t(p) for p in _resample_pts(bottom, n)], [_t(p) for p in _resample_pts(right, n)],
                   [_t(p) for p in _resample_pts(top, n)], [_t(p) for p in _resample_pts(left, n)], n)
    verts, faces = S.surface_grid(grid, False, False)
    ctx.warn("Edge Surface: a Coons patch sampled %d by %d, not a NURBS patch" % (n, n))
    return _gm(verts, faces, grid=(n, n, list(range(n * n))))


def _resample_pts(pts, n):
    """n Point3d spaced evenly along the points (open)."""
    return [Point3d(*p) for p in S.resample([_t(p) for p in pts], n, False)]


def _orient_to(pts, near, end=False):
    """The points, turned if need be so that the start (or, with end, the end) is the one nearest near. With no near
    point the points are as they are."""
    if near is None:
        return list(pts)
    if end:
        keep = pts[-1].DistanceTo(near) <= pts[0].DistanceTo(near)
    else:
        keep = pts[0].DistanceTo(near) <= pts[-1].DistanceTo(near)
    return list(pts) if keep else list(reversed(pts))


@component("Surface From Points", ctx=True, inputs=[P("Points", "list", hint="point"),
                                                    P("U count", "item", hint="integer"),
                                                    P("Interpolate", "item", hint="boolean", optional=True)],
           outputs=["Surface"])
def surface_from_points(ctx, points, u_count, interpolate):
    """A grid of quads through the points, read row by row (U count points to a row). The points are used as the
    grid itself: no surface is fitted through them (Grasshopper's fitted surface is not built)."""
    nu = int(u_count)
    if nu < 2 or len(points) < 4 or len(points) % nu != 0 or len(points) // nu < 2:
        raise Unsupported("Surface From Points: needs U count of at least 2 and a whole number of rows of at least 2")
    rows = len(points) // nu
    grid = [[_t(points[i * nu + j]) for j in range(nu)] for i in range(rows)]
    verts, faces = S.surface_grid(grid, False, False)
    ctx.warn("Surface From Points: the points are used as the grid itself, not fitted")
    return _gm(verts, faces, grid=(rows, nu, list(range(rows * nu))))


@component("4Point Surface", inputs=[P("A", "item", hint="point"), P("B", "item", hint="point"),
                                     P("C", "item", hint="point"), P("D", "item", hint="point")],
           outputs=["Surface"])
def four_point_surface(a, b, c, d):
    pts = [_t(a), _t(b), _t(c), _t(d)]
    verts, faces = S.surface_from_corners(pts)
    return _gm(verts, faces, grid=(2, 2, [0, 3, 1, 2]))


@component("Plane Surface", inputs=[P("Plane", "item", hint="plane"), P("X", "item", hint="interval"),
                                    P("Y", "item", hint="interval")],
           outputs=["Surface"])
def plane_surface(plane, x, y):
    """A rectangle on the plane, spanning the X interval along the plane's X axis and the Y interval along its Y axis
    (a number N means the interval 0 to N)."""
    pl = as_plane(plane)
    ix = x if isinstance(x, Interval) else Interval(0.0, float(x))
    iy = y if isinstance(y, Interval) else Interval(0.0, float(y))
    o, xa, ya = _t(pl.Origin), _t(pl.XAxis), _t(pl.YAxis)

    def at(u, v):
        return tuple(o[k] + xa[k] * u + ya[k] * v for k in range(3))
    # the grid order: (0,0), (1,0), (1,1), (0,1) as the vertices; the grid index is i (along X) times 2 plus j (along Y)
    pts = [at(ix.T0, iy.T0), at(ix.T1, iy.T0), at(ix.T1, iy.T1), at(ix.T0, iy.T1)]
    return _gm(pts, [(0, 1, 2, 3)], grid=(2, 2, [0, 3, 1, 2]))


@component("Pipe", ctx=True, inputs=[P("Curve", "item"), P("Radius", "item", hint="number"),
                                     P("Caps", "item", hint="integer", default=0, optional=True)],
           outputs=["Pipe"])
def pipe(ctx, c, radius, caps):
    """A round tube along the curve, of the radius, with 12 sides. Caps: any value but 0 gives flat ends (round ends
    are not built). A closed curve is not joined into a ring: its tube has two ends, with its own mitres."""
    if _is_closed(c):
        ctx.warn("Pipe: a closed curve is not joined; the tube has two ends")
    if int(caps or 0) != 0:
        ctx.warn("Pipe: round caps are built as flat caps")
    rail = [_t(p) for p in _curve_pts(c)]
    verts, faces = S.pipe(rail, float(radius), cap=(int(caps or 0) != 0), n=12)
    return _gm(verts, faces, parts=[list(range(len(faces)))])


@component("Revolution", ctx=True, inputs=[P("Profile", "item"), P("Axis", "item", hint="line"),
                                           P("Domain", "item", hint="interval", optional=True)],
           outputs=["Surface"])
def revolution(ctx, profile, axis, domain):
    """The profile turned about the axis line, through the domain (radians; the default is a full turn), in 36 steps
    for a full turn. A profile that is closed gives a closed ring of faces."""
    a0 = 0.0 if domain is None else float(domain.T0)
    a1 = 2.0 * _math.pi if domain is None else float(domain.T1)
    pts = [_t(p) for p in _curve_pts(profile)]
    closed = _is_closed(profile)
    steps = 36
    verts, faces = S.revolve(pts, _t(axis.From), _t(axis.To), a0 * 180.0 / _math.pi, a1 * 180.0 / _math.pi,
                             steps, closed_profile=closed)
    return _gm(verts, faces)


# ---- primitives ---------------------------------------------------------------------------------------------------

def _frame_origin(base):
    return as_plane(base).Origin


@component("Sphere", inputs=[P("Base", "item", hint="plane"), P("Radius", "item", hint="number")],
           outputs=["Sphere"])
def sphere(base, radius):
    """A sphere of the radius on the base's origin: 32 segments round by 16 bands from pole to pole (its volume is
    within about 1.5 per cent of a true sphere's)."""
    verts, faces = S.sphere(_t(_frame_origin(base)), float(radius), 32, 16)
    return _gm(verts, faces, parts=[list(range(len(faces)))])


@component("Cylinder", inputs=[P("Base", "item", hint="plane"), P("Radius", "item", hint="number"),
                               P("Length", "item", hint="number")],
           outputs=["Cylinder"])
def cylinder(base, radius, length):
    """A closed cylinder on the base's origin, along the base's Z axis, with 24 sides and two caps."""
    pl = as_plane(base)
    axis = (pl.ZAxis.X * float(length), pl.ZAxis.Y * float(length), pl.ZAxis.Z * float(length))
    verts, faces = S.cylinder(_t(pl.Origin), axis, float(radius), True, 24)
    return _gm(verts, faces, parts=_solid_parts(verts, faces))


@component("Cone", ctx=True, inputs=[P("Base", "item", hint="plane"), P("Radius", "item", hint="number"),
                                     P("Height", "item", hint="number")],
           outputs=["Cone", "Tip"])
def cone(ctx, base, radius, height):
    """A cone on the base's origin, its tip the height along the base's Z axis, with 24 sides and a base cap."""
    pl = as_plane(base)
    axis = (pl.ZAxis.X * float(height), pl.ZAxis.Y * float(height), pl.ZAxis.Z * float(height))
    verts, faces = S.cone(_t(pl.Origin), axis, float(radius), True, 24)
    tip = Point3d(*_add(_t(pl.Origin), axis))
    return _gm(verts, faces, parts=_solid_parts(verts, faces, apex=True)), tip


def _solid_parts(verts, faces, apex=False):
    """The groups of a solid built by the solids module: the side faces (the quads of a cylinder, or with apex the
    triangles that meet the tip, the last vertex) and the caps (the rest). Caps are split by which end they are at,
    the lower one first (by world Z)."""
    tip = len(verts) - 1
    side = [i for i, f in enumerate(faces) if len(f) == 4 or (apex and len(f) == 3 and tip in f)]
    rest = [i for i in range(len(faces)) if i not in set(side)]
    if not rest:
        return [side]
    zs = [verts[f[0]][2] for f in (faces[i] for i in rest)]
    lo = min(zs)
    lows = [i for i in rest if verts[faces[i][0]][2] <= lo + 1e-9]
    highs = [i for i in rest if i not in set(lows)]
    return [side] + ([lows] if lows else []) + ([highs] if highs else [])


@component("Box", inputs=[P("Base", "item", hint="plane", optional=True), P("X size", "item", hint="number", default=1.0),
                          P("Y size", "item", hint="number", default=1.0), P("Z size", "item", hint="number", default=1.0)],
           outputs=["Box"])
def box(base, sx, sy, sz):
    """A box on the base plane, from its origin along the plane's X, Y and Z axes, by the sizes (world XY when no
    base is given)."""
    pl = as_plane(base) if base is not None else Plane(Point3d(0.0, 0.0, 0.0), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))
    o, x, y, z = _t(pl.Origin), _t(pl.XAxis), _t(pl.YAxis), _t(pl.ZAxis)

    def at(a, b, c):
        return (o[0] + x[0] * a + y[0] * b + z[0] * c, o[1] + x[1] * a + y[1] * b + z[1] * c,
                o[2] + x[2] * a + y[2] * b + z[2] * c)
    corners = [at(0, 0, 0), at(sx, 0, 0), at(sx, sy, 0), at(0, sy, 0),
               at(0, 0, sz), at(sx, 0, sz), at(sx, sy, sz), at(0, sy, sz)]
    verts, faces = S.box(corners)
    return _gm(verts, faces, parts=[[i] for i in range(len(faces))])


# ---- caps, joins and brep parts -----------------------------------------------------------------------------------

@component("Cap Holes", ctx=True, inputs=[P("Brep", "item")], outputs=["Brep"])
def cap_holes(ctx, m):
    """Closes each open boundary loop of the mesh that is planar with a triangle fan of its own. Loops that are not
    planar are left open, with a warning."""
    verts, faces = _verts_faces(m)
    loops = S.naked_loops(faces)
    new_faces = [list(f) for f in faces]
    for loop in loops:
        pts = [verts[i] for i in loop]
        if len(pts) < 3:
            continue
        if not S.is_planar(pts, [list(range(len(pts)))], 1e-6):
            ctx.warn("Cap Holes: a boundary loop is not planar and is left open")
            continue
        rev = list(reversed(loop))
        rpts = [verts[i] for i in rev]
        for t in S.triangulate(rpts):
            new_faces.append([rev[t[0]], rev[t[1]], rev[t[2]]])
    if len(new_faces) == len(faces) and loops:
        return m
    return _gm(verts, new_faces)


@component("Brep Join", ctx=True, inputs=[P("Breps", "list")], outputs=["Brep", "Closed"])
def brep_join(ctx, meshes):
    """The meshes as one: their vertices and faces, with no welding of shared edges (use Weld for that). The second
    output is whether the joined faces enclose a volume (every edge used by two faces)."""
    verts, faces, parts = [], [], []
    for m in meshes:
        if not _is_mesh(m):
            raise TypeError("Brep Join needs meshes, not a %s" % type(m).__name__)
        v, f = _verts_faces(m)
        base = len(verts)
        verts.extend(v)
        start = len(faces)
        faces.extend([[base + i for i in fc] for fc in f])
        parts.append(list(range(start, len(faces))))
    if not faces:
        return None, False
    return _gm(verts, faces, parts=parts), S.is_closed(faces)


def _face_groups(m):
    """The parts of a mesh: the groups it was built with, else every face on its own."""
    parts = getattr(m, "parts", None)
    if parts:
        return parts
    return [[i] for i in range(len(m.faces))]


@component("Deconstruct Brep", ctx=True, inputs=[P("Brep", "item")], outputs=["Faces", "Edges", "Vertices"])
def deconstruct_brep(ctx, m):
    """Faces: one mesh for each face group of the solid (its parts, when it has them; else one mesh of all its faces).
    Edges: the boundary polylines of each face group. Vertices: the points of the mesh."""
    verts, faces = _verts_faces(m)
    groups = _face_groups(m)
    if not getattr(m, "parts", None):
        ctx.warn("Deconstruct Brep: no face groups are known for this mesh; each triangle is a face")
    out_faces, out_edges = [], []
    for g in groups:
        sub = [faces[i] for i in g]
        used = sorted(set(k for f in sub for k in f))
        remap = {k: n for n, k in enumerate(used)}
        out_faces.append(_gm([verts[k] for k in used], [[remap[k] for k in f] for f in sub]))
        for loop in S.naked_loops(sub):
            pts = [Point3d(*verts[k]) for k in loop]
            if len(pts) >= 2:
                out_edges.append(GhPolyline(pts + [pts[0]]))
    out_vertices = [Point3d(*v) for v in verts]
    return out_faces, out_edges, out_vertices


def _mesh_edge_lines(m, kind):
    """The mesh's edges of a kind as Line values: naked (one face), interior (two faces) or non-manifold (more)."""
    verts, faces = _verts_faces(m)
    counts = S.edge_counts(faces)
    lines = []
    for (a, b), c in sorted(counts.items()):
        if (kind == "naked" and c == 1) or (kind == "interior" and c == 2) or (kind == "nonmanifold" and c > 2):
            lines.append(Line(Point3d(*verts[a]), Point3d(*verts[b])))
    return lines


@component("Brep Edges", inputs=[P("Brep", "item")], outputs=["Naked", "Interior", "Non-manifold"])
def brep_edges(m):
    return _mesh_edge_lines(m, "naked"), _mesh_edge_lines(m, "interior"), _mesh_edge_lines(m, "nonmanifold")


@component("Brep Wireframe", ctx=True, inputs=[P("Brep", "item"), P("Density", "item", hint="integer", optional=True)],
           outputs=["Wireframe"])
def brep_wireframe(ctx, m, density):
    """The edges of the mesh as lines. The density (isocurves) is not built: the result is the edges only."""
    ctx.warn("Brep Wireframe: isocurves are not built; the mesh's edges are given")
    return _mesh_edge_lines(m, "naked") + _mesh_edge_lines(m, "interior") + _mesh_edge_lines(m, "nonmanifold")


# ---- evaluation on a grid ------------------------------------------------------------------------------------------

def _grid_eval(m, u, v):
    """(point, du, dv) of a grid surface at (u, v), each in 0 to 1: a bilinear patch through the grid's four nodes.
    None when the mesh has no grid."""
    g = getattr(m, "grid", None)
    if g is None:
        return None
    nu, nv, order = g
    verts = [_t(p) for p in m.vertices]

    def node(i, j):
        return verts[order[i * nv + j]]

    fu = u * (nu - 1)
    fv = v * (nv - 1)
    i = min(int(_math.floor(fu)), nu - 2)
    j = min(int(_math.floor(fv)), nv - 2)
    s = fu - i
    t = fv - j
    a, b, c, d = node(i, j), node(i + 1, j), node(i, j + 1), node(i + 1, j + 1)

    def mix(p, q, r, w):
        return tuple(p[k] * (1 - s) * (1 - t) + q[k] * s * (1 - t) + r[k] * (1 - s) * t + w[k] * s * t for k in range(3))
    point = mix(a, b, c, d)
    # derivatives in u and v (per unit of the 0 to 1 parameter)
    du = tuple(((b[k] - a[k]) * (1 - t) + (d[k] - c[k]) * t) * (nu - 1) for k in range(3))
    dv = tuple(((c[k] - a[k]) * (1 - s) + (d[k] - b[k]) * s) * (nv - 1) for k in range(3))
    return point, du, dv


def _cross3(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _unit3(a):
    n = _math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2)
    return (0.0, 0.0, 0.0) if n < 1e-12 else (a[0] / n, a[1] / n, a[2] / n)


def _grid_frame(p, du, dv):
    n = _unit3(_cross3(du, dv))
    return Plane(Point3d(*p), Vector3d(*_unit3(du)), Vector3d(*_unit3(dv))), n


@component("Evaluate Surface", ctx=True, inputs=[P("Surface", "item"), P("UV", "item", hint="point")],
           outputs=["Point", "Normal", "Frame"])
def evaluate_surface(ctx, m, uv):
    """The point, the unit normal and the frame at (U, V) on a grid surface, U and V each 0 to 1 (the uv point's X and
    Y). With five outputs (the file asks for the U and V derivatives too) the derivatives are given as well."""
    ev = _grid_eval(m, float(uv.X), float(uv.Y))
    if ev is None:
        ctx.warn("Evaluate Surface: the surface has no grid to evaluate; only grid surfaces are evaluated")
        return None
    p, du, dv = ev
    frame, n = _grid_frame(p, du, dv)
    if len(ctx.outputs) == 5:
        return Point3d(*p), Vector3d(*n), Vector3d(*du), Vector3d(*dv), frame
    return Point3d(*p), Vector3d(*n), frame


@component("Divide Surface", ctx=True, inputs=[P("Surface", "item"), P("U count", "item", hint="integer"),
                                               P("V count", "item", hint="integer")],
           outputs=["Points", "Normals", "Parameters"])
def divide_surface(ctx, m, nu, nv):
    """(U + 1) by (V + 1) points on a grid surface, evenly in its 0 to 1 parameters, with the unit normal at each and
    the parameter as a point (u, v, 0). Only grid surfaces are divided."""
    if getattr(m, "grid", None) is None:
        ctx.warn("Divide Surface: the surface has no grid to divide; only grid surfaces are divided")
        return None, None, None
    a, b = max(int(nu), 1), max(int(nv), 1)
    pts, normals, params = [], [], []
    for i in range(a + 1):
        for j in range(b + 1):
            u, v = i / float(a), j / float(b)
            p, du, dv = _grid_eval(m, u, v)
            pts.append(Point3d(*p))
            normals.append(Vector3d(*_unit3(_cross3(du, dv))))
            params.append(Point3d(u, v, 0.0))
    return pts, normals, params


@component("Surface Closest Point", ctx=True, inputs=[P("Point", "item", hint="point"), P("Surface", "item")],
           outputs=["Point", "UV", "Distance"])
def surface_closest_point(ctx, p, m):
    """The nearest point on the mesh, and for a grid surface its (u, v) to 1/64 of the parameter (the nearest of a
    65 by 65 sample grid: a grid surface gives a uv, any other mesh gives None for it)."""
    verts, faces = _verts_faces(m)
    near, dist = S.closest_point(verts, faces, _t(p))
    if getattr(m, "grid", None) is None:
        ctx.warn("Surface Closest Point: no uv is given for a mesh that is not a grid surface")
        return Point3d(*near), None, dist
    best = None
    for i in range(65):
        for j in range(65):
            u, v = i / 64.0, j / 64.0
            q, _du, _dv = _grid_eval(m, u, v)
            d = _math.sqrt(sum((q[k] - near[k]) ** 2 for k in range(3)))
            if best is None or d < best[0]:
                best = (d, u, v)
    return Point3d(*near), Point3d(best[1], best[2], 0.0), dist


@component("Dimensions", ctx=True, inputs=[P("Surface", "item")], outputs=["U", "V"])
def dimensions(ctx, m):
    """The lengths of a grid surface along its two parameters: the lengths of its first grid row and column."""
    if getattr(m, "grid", None) is None:
        ctx.warn("Dimensions: only grid surfaces have U and V dimensions here")
        return None, None
    nu, nv, _order = m.grid
    lu = sum(_dist(_grid_eval(m, i / float(nu - 1), 0.0)[0], _grid_eval(m, (i + 1) / float(nu - 1), 0.0)[0])
             for i in range(nu - 1))
    lv = sum(_dist(_grid_eval(m, 0.0, j / float(nv - 1))[0], _grid_eval(m, 0.0, (j + 1) / float(nv - 1))[0])
             for j in range(nv - 1))
    return lu, lv


def _dist(a, b):
    return _math.sqrt(sum((a[k] - b[k]) ** 2 for k in range(3)))


@component("Is Planar", inputs=[P("Surface", "item"), P("Tolerance", "item", hint="number", optional=True)],
           outputs=["Planar", "Plane"])
def is_planar(m, tol):
    """Whether every vertex is within the tolerance (default 0.001) of one plane, and that plane (through the
    centre of the vertices, with the Newell normal)."""
    verts, faces = _verts_faces(m)
    t = 0.001 if tol is None else float(tol)
    ok = S.is_planar(verts, faces, t)
    cx = sum(v[0] for v in verts) / len(verts)
    cy = sum(v[1] for v in verts) / len(verts)
    cz = sum(v[2] for v in verts) / len(verts)
    n = None
    for f in faces:
        nf = S.face_normal(verts, f)
        if nf is not None:
            n = nf
            break
    plane = None
    if n is not None:
        plane = Plane(Point3d(cx, cy, cz), Vector3d(*n))
    return ok, plane


@component("Offset Surface", inputs=[P("Surface", "item"), P("Distance", "item", hint="number"),
                                     P("Solid", "item", hint="boolean", optional=True)],
           outputs=["Surface"])
def offset_surface(m, distance, solid):
    """A planar surface moved along its normal by the distance. With Solid set it is also closed into a solid
    (the same faces at both ends and sides along the edges). Non-planar surfaces are not offset."""
    verts, faces = _verts_faces(m)
    if not S.is_planar(verts, faces, 1e-6):
        raise Unsupported("Offset Surface: only planar surfaces are offset")
    n = None
    for f in faces:
        n = S.face_normal(verts, f)
        if n is not None:
            break
    if n is None:
        raise Unsupported("Offset Surface: the surface has no area")
    vec = (n[0] * float(distance), n[1] * float(distance), n[2] * float(distance))
    if solid:
        av, af, parts = _extrude_mesh(verts, faces, vec)
        return _gm(av, af, parts=parts)
    return _gm([_add(v, vec) for v in verts], faces)


@component("Flip", ctx=True, inputs=[P("Surface", "item"), P("Flip", "item", hint="boolean", default=True, optional=True)],
           outputs=["Surface", "Reversed"])
def flip(ctx, m, flag):
    """The mesh with every face turned round (its normals reversed). The flag (default True) says whether to flip; the
    second output says whether the faces were turned."""
    if flag is not None and not flag:
        return m, False
    verts, faces = _verts_faces(m)
    turned = [list(reversed(f)) for f in faces]
    return _gm(verts, turned, parts=getattr(m, "parts", None), grid=getattr(m, "grid", None)), True


# ---- Brep | plane, Brep | line, Mesh | ray, Mesh | curve and point-in-brep ----------------------------------------

def _seg_triangle(p0, p1, a, b, c):
    """The point where the segment p0 to p1 meets triangle abc, as (point, t along the segment) or None (Moller)."""
    e1 = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
    e2 = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
    d = (p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])
    h = _cross3(d, e2)
    det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2]
    if abs(det) < 1e-12:
        return None
    f = 1.0 / det
    s = (p0[0] - a[0], p0[1] - a[1], p0[2] - a[2])
    u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2])
    if u < -1e-9 or u > 1 + 1e-9:
        return None
    q = _cross3(s, e1)
    v = f * (d[0] * q[0] + d[1] * q[1] + d[2] * q[2])
    if v < -1e-9 or u + v > 1 + 1e-9:
        return None
    t = f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2])
    if t < -1e-9 or t > 1 + 1e-9:
        return None
    return (p0[0] + d[0] * t, p0[1] + d[1] * t, p0[2] + d[2] * t), t


def _hits_on_segment(verts, faces, p0, p1):
    """(point, face index, t) for every face the segment crosses, sorted by t."""
    out = []
    for fi, f in enumerate(faces):
        for k in range(1, len(f) - 1):
            hit = _seg_triangle(p0, p1, verts[f[0]], verts[f[k]], verts[f[k + 1]])
            if hit is not None:
                out.append((hit[0], fi, hit[1]))
    out.sort(key=lambda h: h[2])
    return out


@component("Brep | Plane", ctx=True, inputs=[P("Brep", "item"), P("Plane", "item", hint="plane")],
           outputs=["Curves", "Points"])
def brep_plane(ctx, m, plane):
    """The section of the mesh by the plane: the segments where its triangles cross the plane (not joined into
    curves) and their ends as points."""
    pl = as_plane(plane)
    o, n = _t(pl.Origin), _unit3(_t(pl.ZAxis))
    verts, faces = _verts_faces(m)
    segs = []
    for f in faces:
        for k in range(1, len(f) - 1):
            tri = [verts[f[0]], verts[f[k]], verts[f[k + 1]]]
            dist = [(p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] + (p[2] - o[2]) * n[2] for p in tri]
            cut = []
            for i in range(3):
                j = (i + 1) % 3
                if (dist[i] > 0) != (dist[j] > 0):
                    w = dist[i] / (dist[i] - dist[j])
                    cut.append(tuple(tri[i][q] + (tri[j][q] - tri[i][q]) * w for q in range(3)))
            if len(cut) == 2:
                segs.append((cut[0], cut[1]))
    ctx.warn("Brep | Plane: the section is given as segments, not joined into curves")
    pts = []
    for a, b in segs:
        pts.append(Point3d(*a))
        pts.append(Point3d(*b))
    return [Line(Point3d(*a), Point3d(*b)) for a, b in segs], pts


@component("Brep | Line", ctx=True, inputs=[P("Brep", "item"), P("Line", "item", hint="line")],
           outputs=["Curves", "Points"])
def brep_line(ctx, m, line):
    """The points where the line segment crosses the mesh. The curve output is not built (always empty)."""
    verts, faces = _verts_faces(m)
    hits = _hits_on_segment(verts, faces, _t(line.From), _t(line.To))
    ctx.warn("Brep | Line: the curve output is not built")
    return [], [Point3d(*h[0]) for h in hits]


@component("Mesh | Ray", inputs=[P("Mesh", "item"), P("Ray start", "item", hint="point"),
                                 P("Direction", "item", hint="vector")],
           outputs=["Points", "Faces"])
def mesh_ray(m, start, direction):
    """The points where a ray from the start, along the direction, crosses the mesh (ahead of the start only), and the
    index of each face hit."""
    verts, faces = _verts_faces(m)
    far = _add(_t(start), (direction.X * 1e9, direction.Y * 1e9, direction.Z * 1e9))
    hits = _hits_on_segment(verts, faces, _t(start), far)
    return [Point3d(*h[0]) for h in hits], [h[1] for h in hits]


@component("Mesh | Curve", ctx=True, inputs=[P("Mesh", "item"), P("Curve", "item")], outputs=["Points", "Faces"])
def mesh_curve(ctx, m, c):
    """The points where the curve crosses the mesh and the face each is on. A curve is taken as its straight segments
    between sample points (a line is one segment)."""
    verts, faces = _verts_faces(m)
    pts = _curve_pts(c)
    if not isinstance(c, Line):
        ctx.warn("Mesh | Curve: the curve is taken as straight segments between its sample points")
    out_pts, out_faces = [], []
    n = len(pts)
    segs = range(n - 1) if not _is_closed(c) else range(n)
    for k in segs:
        a, b = _t(pts[k]), _t(pts[(k + 1) % n])
        for hit in _hits_on_segment(verts, faces, a, b):
            out_pts.append(Point3d(*hit[0]))
            out_faces.append(hit[1])
    return out_pts, out_faces


@component("Point In Brep", ctx=True, inputs=[P("Brep", "item"), P("Point", "item", hint="point"),
                                              P("Strict", "item", hint="boolean", optional=True)],
           outputs=["Inside"])
def point_in_brep(ctx, m, p, strict):
    """Whether the point is inside the mesh: a ray from the point crosses its faces an odd number of times. Only
    closed meshes are tested; an open one gives False with a warning."""
    verts, faces = _verts_faces(m)
    if not S.is_closed(faces):
        ctx.warn("Point In Brep: the mesh is not closed; the point is tested as if it were")
    return S.inside_closed(verts, faces, _t(p))


# ---- Brep boolean operations: not built ----------------------------------------------------------------------------

@component("Solid Union", inputs=[P("Brep A", "list"), P("Brep B", "list")], outputs=["Result"])
def solid_union(a, b):
    raise Unsupported("Solid Union: Rodeo's solid boolean tools are not reachable from the evaluator yet")


@component("Solid Difference", inputs=[P("Brep A", "list"), P("Brep B", "list")], outputs=["Result"])
def solid_difference(a, b):
    raise Unsupported("Solid Difference: Rodeo's solid boolean tools are not reachable from the evaluator yet")


@component("Solid Intersection", inputs=[P("Brep A", "list"), P("Brep B", "list")], outputs=["Result"])
def solid_intersection(a, b):
    raise Unsupported("Solid Intersection: Rodeo's solid boolean tools are not reachable from the evaluator yet")
