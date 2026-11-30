"""Transform, array and box components: Move, Rotate, Scale, Mirror, Orient, Project, the arrays, Transform and
Compound, Group and Ungroup, the Box family, and Area and Volume.

Each transform component outputs the moved geometry and the transform that moved it, as Grasshopper does. Geometry
is copied, never moved in place: the input value is left as it was. _xform_any is the one dispatcher: it takes a
point, vector, plane, line, circle, arc, ellipse, polyline, box, bounding box, a list, or any object with a
Transform method (a GhMesh) and returns the moved copy.

Known limits, also in the warnings the components give: an arc or an ellipse under a non-uniform scale keeps its
plane's stretch only along the plane's own axes (radii are scaled by how far each axis moved); Project turns circles,
arcs and ellipses into a sampled polyline.
"""

import copy as _copy
import math as _math

from Rhino.Geometry import Arc, BoundingBox, Box, Circle, Ellipse, Interval, Line, Plane, Point3d, Polyline, Transform, Vector3d

from ..geom import GhPolyline, GhRectangle, curve_closed
from . import P, component
from .vector import as_plane

from rhinoscriptsyntax import _solids as _S

SAMPLES = 64  # the points taken from a circle, arc or ellipse when a sampled form is needed

WORLD_XY_ORIGIN = Point3d(0.0, 0.0, 0.0)


def _world_xy():
    return Plane(WORLD_XY_ORIGIN, Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))


def _plane_or_world(p):
    return _world_xy() if p is None else as_plane(p)


def _stretch(xform, v):
    """How long the transformed vector v is, for a vector of length one (how far the transform stretches it)."""
    w = xform * Vector3d(v.X, v.Y, v.Z)
    return _math.sqrt(w.X * w.X + w.Y * w.Y + w.Z * w.Z)


def _is_mesh(v):
    return hasattr(v, "vertices") and hasattr(v, "faces")


# ---- the dispatcher ----------------------------------------------------------------------------------------------

def _xform_box(b, xform):
    """A box moved by xform: its plane moves, and its intervals grow by how far the transform stretches its axes.
    Right for rigid moves and uniform scales. A box that is sheared or scaled unevenly is not a box in general."""
    pl = Plane(b.Plane)
    pl.Transform(xform)
    sx = _stretch(xform, b.Plane.XAxis)
    sy = _stretch(xform, b.Plane.YAxis)
    sz = _stretch(xform, b.Plane.ZAxis)
    return Box(pl, Interval(b.X.T0 * sx, b.X.T1 * sx), Interval(b.Y.T0 * sy, b.Y.T1 * sy),
               Interval(b.Z.T0 * sz, b.Z.T1 * sz))


def _xform_any(value, xform):
    """The value moved by xform (a copy). None stays None; a list is moved item by item."""
    if value is None:
        return None
    if isinstance(value, Box):
        return _xform_box(value, xform)
    if isinstance(value, Arc):
        c = _copy.deepcopy(value)
        sx = _stretch(xform, value.Plane.XAxis)
        c.Plane.Transform(xform)
        c.Radius = value.Radius * sx
        return c
    if isinstance(value, Ellipse):
        c = _copy.deepcopy(value)
        c.Plane.Transform(xform)
        c.Radius1 = value.Radius1 * _stretch(xform, value.Plane.XAxis)
        c.Radius2 = value.Radius2 * _stretch(xform, value.Plane.YAxis)
        return c
    if isinstance(value, GhPolyline):
        return GhPolyline([xform * p for p in value.points])
    if isinstance(value, Polyline):
        return Polyline([xform * p for p in value])
    if isinstance(value, GhRectangle):
        pl = Plane(value.plane)
        pl.Transform(xform)
        sx = _stretch(xform, value.plane.XAxis)
        sy = _stretch(xform, value.plane.YAxis)
        return GhRectangle(pl, Interval(value.x.T0 * sx, value.x.T1 * sx), Interval(value.y.T0 * sy, value.y.T1 * sy))
    if isinstance(value, (list, tuple)):
        return [_xform_any(v, xform) for v in value]
    if isinstance(value, (Point3d, Vector3d, Plane, Line, Circle, BoundingBox)):
        c = _copy.deepcopy(value)
        c.Transform(xform)
        return c
    if hasattr(value, "Transform"):
        moved = value.Transform(xform)
        if moved is None or isinstance(moved, bool):
            raise TypeError("%s.Transform did not return a moved copy" % type(value).__name__)
        return moved
    raise TypeError("cannot transform a %s" % type(value).__name__)


# ---- points of a value (for bounding boxes) ------------------------------------------------------------------------

def _sample_curve(c, n=SAMPLES):
    """Points on a circle, arc or ellipse, n of them (the last one is the first point again for a full circle)."""
    if isinstance(c, Circle):
        pl, r0, r1, a0, a1 = c.Plane, c.Radius, c.Radius, 0.0, 2.0 * _math.pi
    elif isinstance(c, Arc):
        pl, r0, r1, a0, a1 = c.Plane, c.Radius, c.Radius, c.StartAngle, c.EndAngle
    else:
        pl, r0, r1, a0, a1 = c.Plane, c.Radius1, c.Radius2, 0.0, 2.0 * _math.pi
    out = []
    for k in range(n):
        t = a0 + (a1 - a0) * k / float(n - 1)
        out.append(pl.PointAt(r0 * _math.cos(t), r1 * _math.sin(t)))
    return out


def _points_of(v):
    """The points that bound a value: the points themselves, a line's ends, a polyline's corners, a curve's
    samples, a box's corners, a mesh's vertices. Raises TypeError for a value with no points."""
    if v is None:
        return []
    if isinstance(v, (list, tuple)):
        out = []
        for item in v:
            out.extend(_points_of(item))
        return out
    if isinstance(v, GhPolyline):
        return list(v.points)
    if isinstance(v, GhRectangle):
        return v.corners()
    if isinstance(v, Point3d):
        return [v]
    if isinstance(v, Vector3d):
        return [Point3d(v.X, v.Y, v.Z)]
    if isinstance(v, Plane):
        return [v.Origin]
    if isinstance(v, Line):
        return [v.From, v.To]
    if isinstance(v, Polyline):
        return list(v)
    if isinstance(v, (Circle, Arc, Ellipse)):
        return _sample_curve(v)
    if isinstance(v, BoundingBox):
        return v.GetCorners()
    if isinstance(v, Box):
        return _box_corners(v)
    if _is_mesh(v):
        return list(v.vertices)
    raise TypeError("a %s has no points" % type(v).__name__)


def _box_corners(b):
    """The eight corners of a box on its plane (the plane's own axes scaled by the intervals), in the order of
    Rhino's GetCorners: the bottom face (Z low) with (X, Y) low, low-high, high-high, high-low, then the top face."""
    o, x, y, z = b.Plane.Origin, b.Plane.XAxis, b.Plane.YAxis, b.Plane.ZAxis
    uv = ((b.X.T0, b.Y.T0), (b.X.T1, b.Y.T0), (b.X.T1, b.Y.T1), (b.X.T0, b.Y.T1))
    out = []
    for w in (b.Z.T0, b.Z.T1):
        for u, v in uv:
            out.append(Point3d(o.X + u * x.X + v * y.X + w * z.X,
                               o.Y + u * x.Y + v * y.Y + w * z.Y,
                               o.Z + u * x.Z + v * y.Z + w * z.Z))
    return out


def _box_on_plane(plane, points):
    """The box on plane that holds the points: the plane's own axes give the intervals (Rhino's Bounding Box on a
    plane). None when there are no points."""
    if not points:
        return None
    o, x, y, z = plane.Origin, plane.XAxis, plane.YAxis, plane.ZAxis
    us, vs, ws = [], [], []
    for p in points:
        d = (p.X - o.X, p.Y - o.Y, p.Z - o.Z)
        us.append(d[0] * x.X + d[1] * x.Y + d[2] * x.Z)
        vs.append(d[0] * y.X + d[1] * y.Y + d[2] * y.Z)
        ws.append(d[0] * z.X + d[1] * z.Y + d[2] * z.Z)
    return Box(plane, Interval(min(us), max(us)), Interval(min(vs), max(vs)), Interval(min(ws), max(ws)))


def _mesh_tuples(m):
    verts = [(p.X, p.Y, p.Z) for p in m.vertices]
    return verts, [list(f) for f in m.faces]


# ---- transforms: move, rotate, scale, mirror, orient, project ----------------------------------------------------

@component("Move", inputs=[P("Geometry", "item"), P("Translation", "item", hint="vector")],
           outputs=["Geometry", "Transform"])
def move(g, t):
    x = Transform.Translation(t)
    return _xform_any(g, x), x


@component("Rotate", names=("Rotate (transform)",), type_ids=("b7798b74-037e-4f0c-8ac7-dc1043d093e0",),
           inputs=[P("Geometry", "item"), P("Angle", "item", hint="number"),
                   P("Plane", "item", hint="plane", optional=True)],
           outputs=["Geometry", "Transform"])
def rotate(g, angle, plane):
    """Turns the geometry about the plane's Z axis, through the plane's origin. Angle in radians. (The vector
    Rotate is a different component; it is registered by its own name.)"""
    pl = _plane_or_world(plane)
    x = Transform.Rotation(float(angle), pl.ZAxis, pl.Origin)
    return _xform_any(g, x), x


@component("Rotate Axis", inputs=[P("Geometry", "item"), P("Angle", "item", hint="number"),
                                  P("Axis", "item", hint="line")],
           outputs=["Geometry", "Transform"])
def rotate_axis(g, angle, axis):
    """Turns the geometry about a line, from its start towards its end. Angle in radians."""
    direction = Vector3d(axis.To.X - axis.From.X, axis.To.Y - axis.From.Y, axis.To.Z - axis.From.Z)
    x = Transform.Rotation(float(angle), direction, axis.From)
    return _xform_any(g, x), x


@component("Rotate 3D", inputs=[P("Geometry", "item"), P("Angle", "item", hint="number"),
                                P("Centre", "item", hint="point"), P("Axis", "item", hint="vector")],
           outputs=["Geometry", "Transform"])
def rotate_3d(g, angle, centre, axis):
    x = Transform.Rotation(float(angle), axis, centre)
    return _xform_any(g, x), x


@component("Rotate Direction", inputs=[P("Geometry", "item"), P("Centre", "item", hint="point"),
                                       P("From", "item", hint="vector"), P("To", "item", hint="vector")],
           outputs=["Geometry", "Transform"])
def rotate_direction(g, centre, start, end):
    """Turns the geometry by the smallest turn that takes the From direction onto the To direction, about the centre."""
    x = Transform.Rotation(start, end, centre)
    return _xform_any(g, x), x


@component("Scale", inputs=[P("Geometry", "item"), P("Centre", "item", hint="point"),
                            P("Factor", "item", hint="number")],
           outputs=["Geometry", "Transform"])
def scale(g, centre, factor):
    x = Transform.Scale(centre, float(factor))
    return _xform_any(g, x), x


@component("Scale NU", inputs=[P("Geometry", "item"), P("Plane", "item", hint="plane"),
                               P("X", "item", hint="number"), P("Y", "item", hint="number"),
                               P("Z", "item", hint="number")],
           outputs=["Geometry", "Transform"])
def scale_nu(g, plane, sx, sy, sz):
    """Scales along the plane's own axes, by a factor for each axis."""
    x = Transform.Scale(as_plane(plane), float(sx), float(sy), float(sz))
    return _xform_any(g, x), x


@component("Mirror", inputs=[P("Geometry", "item"), P("Plane", "item", hint="plane")],
           outputs=["Geometry", "Transform"])
def mirror(g, plane):
    """Mirrors through the plane: its Z axis is the mirror's normal."""
    x = Transform.Mirror(as_plane(plane))
    return _xform_any(g, x), x


@component("Orient", inputs=[P("Geometry", "item"), P("Source plane", "item", hint="plane"),
                             P("Target plane", "item", hint="plane")],
           outputs=["Geometry", "Transform"])
def orient(g, source, target):
    """Moves the geometry from the source plane to the target plane (the plane-to-plane transform)."""
    x = Transform.PlaneToPlane(as_plane(source), as_plane(target))
    return _xform_any(g, x), x


@component("Project", ctx=True, inputs=[P("Geometry", "item"), P("Plane", "item", hint="plane")],
           outputs=["Geometry", "Transform"])
def project(ctx, g, plane):
    """Projects the geometry at right angles onto the plane. A circle, arc or ellipse becomes a polyline of
    samples (its projection is an ellipse, and an ellipse is not built here)."""
    x = Transform.PlanarProjection(as_plane(plane))
    if isinstance(g, (Circle, Arc, Ellipse)):
        ctx.warn("Project: a circle, arc or ellipse is projected as a polyline of %d points" % SAMPLES)
        return GhPolyline([x * p for p in _sample_curve(g)]), x
    return _xform_any(g, x), x


# ---- arrays -----------------------------------------------------------------------------------------------------

def _array(g, xforms):
    return [_xform_any(g, x) for x in xforms], list(xforms)


@component("Linear Array", inputs=[P("Geometry", "item"), P("Direction", "item", hint="vector"),
                                   P("Count", "item", hint="integer")],
           outputs=["Geometry", "Transform"])
def linear_array(g, direction, count):
    """Count items (the original is the first); item i is moved by i times the direction vector.
    The count including the original is an assumption (not checked against Grasshopper)."""
    n = max(int(count), 0)
    return _array(g, [Transform.Translation(Vector3d(direction.X * i, direction.Y * i, direction.Z * i))
                      for i in range(n)])


@component("Rectangular Array", inputs=[P("Geometry", "item"), P("Cell", "item", hint="plane"),
                                        P("X Count", "item", hint="integer"), P("Y Count", "item", hint="integer")],
           outputs=["Geometry", "Transform"])
def rectangular_array(g, cell, nx, ny):
    """nx by ny items on the cell plane: the cell's X axis is the step along X, its Y axis the step along Y (the
    axes' lengths are the spacing). Rows go along X inside each step of Y. The spacing rule is not checked."""
    pl = as_plane(cell)
    xs = []
    for j in range(max(int(ny), 0)):
        for i in range(max(int(nx), 0)):
            d = Vector3d(pl.XAxis.X * i + pl.YAxis.X * j, pl.XAxis.Y * i + pl.YAxis.Y * j,
                         pl.XAxis.Z * i + pl.YAxis.Z * j)
            xs.append(Transform.Translation(d))
    return _array(g, xs)


@component("Polar Array", inputs=[P("Geometry", "item"), P("Plane", "item", hint="plane"),
                                  P("Count", "item", hint="integer"), P("Angle", "item", hint="number")],
           outputs=["Geometry", "Transform"])
def polar_array(g, plane, count, angle):
    """Count items turned about the plane's Z axis through the plane's origin. The total Angle (radians) is shared
    out so that item i turns by i * Angle / Count: a full turn gives evenly spaced items with none on the first.
    (Grasshopper's own spacing is not checked.)"""
    pl = as_plane(plane)
    n = max(int(count), 0)
    total = float(angle)
    return _array(g, [Transform.Rotation(total * i / float(n), pl.ZAxis, pl.Origin) for i in range(n)] if n else [])


# ---- the transform value -----------------------------------------------------------------------------------------

@component("Transform", inputs=[P("Geometry", "item"), P("Transform", "item", hint="generic")],
           outputs=["Geometry"])
def transform_geometry(g, x):
    return _xform_any(g, x)


@component("Compound", inputs=[P("Transforms", "list", hint="generic")], outputs=["Transform"])
def compound(ts):
    """One transform that does the list in order: the first is applied first. (The order is an assumption about
    Grasshopper's Compound: one transform applied to a point gives the same as applying the list in turn.)"""
    total = Transform(1.0)
    for t in ts:
        total = t * total
    return total


@component("Inverse Transform", inputs=[P("Transform", "item", hint="generic")], outputs=["Transform"])
def inverse_transform(x):
    ok, inv = x.TryGetInverse()
    return inv if ok else None


# ---- groups -------------------------------------------------------------------------------------------------------

@component("Group", ctx=True, inputs=[P("Objects", "list")], outputs=["Group"])
def group(ctx, objects):
    """Rodeo has no group value: the members are passed on as they are (a list). Rhino's own groups are not made."""
    ctx.warn("Group: Rodeo has no group values; the members are passed on as a list")
    return list(objects)


@component("Ungroup", ctx=True, inputs=[P("Group", "item")], outputs=["Objects"])
def ungroup(ctx, g):
    """Rodeo has no group value: the input is its own members and is passed on as it is."""
    ctx.warn("Ungroup: Rodeo has no group values; the input is passed on as its own members")
    return g


# ---- bounding boxes and boxes -------------------------------------------------------------------------------------

@component("Bounding Box", inputs=[P("Content", "list"), P("Plane", "item", hint="plane", optional=True)],
           outputs=["Box"])
def bounding_box(content, plane):
    """The box, on the plane (world XY when none), that holds every point of the content: the box's intervals are
    the extents along the plane's axes. None when there is nothing with points. The union flag is not read: the
    result is always one box."""
    pts = _points_of(content)
    return _box_on_plane(_plane_or_world(plane), pts)


@component("Box 2Pt", inputs=[P("Point A", "item", hint="point"), P("Point B", "item", hint="point"),
                              P("Plane", "item", hint="plane", optional=True)],
           outputs=["Box"])
def box_2pt(a, b, plane):
    """The box with two opposite corners a and b, on the plane (world XY when none)."""
    return _box_on_plane(_plane_or_world(plane), [a, b])


@component("Center Box", inputs=[P("Base", "item", hint="plane"), P("X size", "item", hint="number"),
                                 P("Y size", "item", hint="number"), P("Z size", "item", hint="number")],
           outputs=["Box"])
def center_box(base, sx, sy, sz):
    """A box centred on the base plane's origin, sx by sy by sz long along the plane's axes."""
    hx, hy, hz = abs(float(sx)) / 2.0, abs(float(sy)) / 2.0, abs(float(sz)) / 2.0
    return Box(as_plane(base), Interval(-hx, hx), Interval(-hy, hy), Interval(-hz, hz))


@component("Domain Box", inputs=[P("Base", "item", hint="plane"), P("X", "item", hint="interval"),
                                 P("Y", "item", hint="interval"), P("Z", "item", hint="interval")],
           outputs=["Box"])
def domain_box(base, x, y, z):
    return Box(as_plane(base), x, y, z)


@component("Box Corners", inputs=[P("Box", "item")],
           outputs=["A", "B", "C", "D", "E", "F", "G", "H"])
def box_corners(b):
    """The eight corners: the bottom face (the plane's Z interval low) anticlockwise, then the top face."""
    return tuple(_box_corners(b))


@component("Box Properties", inputs=[P("Box", "item")],
           outputs=["Centre", "Diagonal", "Area", "Volume", "Diagonal length"])
def box_properties(b):
    """The centre, the diagonal (a line from the first corner to the last), the surface area, the volume and the
    diagonal's length. The output names' order follows the file, which is taken as the reference."""
    pts = _box_corners(b)
    cx = sum(p.X for p in pts) / 8.0
    cy = sum(p.Y for p in pts) / 8.0
    cz = sum(p.Z for p in pts) / 8.0
    dx = (b.X.T1 - b.X.T0)
    dy = (b.Y.T1 - b.Y.T0)
    dz = (b.Z.T1 - b.Z.T0)
    area = 2.0 * (abs(dx * dy) + abs(dy * dz) + abs(dz * dx))
    diag = Line(pts[0], pts[6])
    return Point3d(cx, cy, cz), diag, area, abs(dx * dy * dz), diag.Length


@component("Deconstruct Box", inputs=[P("Box", "item")], outputs=["Base", "X", "Y", "Z"])
def deconstruct_box(b):
    return Plane(b.Plane), Interval(b.X), Interval(b.Y), Interval(b.Z)


# ---- area and volume ------------------------------------------------------------------------------------------------

def _planar_ring_area(pts):
    """(area, centroid) of a closed planar ring of points, by its own plane frame (the shoelace formula). None when
    the ring has no area."""
    n = (0.0, 0.0, 0.0)
    m = len(pts)
    for k in range(m):
        p, q = pts[k], pts[(k + 1) % m]
        n = (n[0] + (p.Y - q.Y) * (p.Z + q.Z), n[1] + (p.Z - q.Z) * (p.X + q.X), n[2] + (p.X - q.X) * (p.Y + q.Y))
    length = _math.sqrt(n[0] ** 2 + n[1] ** 2 + n[2] ** 2)
    if length < 1e-12:
        return 0.0, None
    nrm = (n[0] / length, n[1] / length, n[2] / length)
    if _S is not None:
        e1, e2 = _S.perp_frame(nrm)
        xy = [((p.X * e1[0] + p.Y * e1[1] + p.Z * e1[2]), (p.X * e2[0] + p.Y * e2[1] + p.Z * e2[2])) for p in pts]
    else:  # pragma: no cover
        raise RuntimeError("the solids module is missing")
    a2 = 0.0
    cu = cv = 0.0
    for k in range(m):
        (u0, v0), (u1, v1) = xy[k], xy[(k + 1) % m]
        cross = u0 * v1 - u1 * v0
        a2 += cross
        cu += (u0 + u1) * cross
        cv += (v0 + v1) * cross
    area = abs(a2) / 2.0
    if area < 1e-12:
        return 0.0, None
    cu /= 3.0 * a2
    cv /= 3.0 * a2
    # u and v are the projections on e1 and e2 (absolute), so the centre is cu e1 + cv e2 plus the offset along the normal
    w = pts[0].X * nrm[0] + pts[0].Y * nrm[1] + pts[0].Z * nrm[2]
    centre = Point3d(cu * e1[0] + cv * e2[0] + w * nrm[0], cu * e1[1] + cv * e2[1] + w * nrm[1],
                     cu * e1[2] + cv * e2[2] + w * nrm[2])
    return area, centre


@component("Area", ctx=True, names=("Area",),
           type_ids=("2e205f24-9279-47b2-b414-d06dcd0b21a7", "86b28a7e-94d9-4791-8306-e13e10d5f8d5"),
           inputs=[P("Geometry", "item")], outputs=["Area", "Centroid"])
def area(ctx, g):
    """The area and centroid of a closed planar polyline, of a circle, of an ellipse, or of a mesh (its faces).
    Other values give None. A polyline that is open or not planar gives None."""
    if isinstance(g, Circle):
        return _math.pi * g.Radius * g.Radius, Point3d(g.Plane.Origin)
    if isinstance(g, Ellipse):
        return _math.pi * g.Radius1 * g.Radius2, Point3d(g.Plane.Origin)
    if isinstance(g, (GhPolyline, GhRectangle, Polyline)):
        if not curve_closed(g):
            return None, None
        pts = g.corners() if isinstance(g, GhRectangle) else list(g.points if isinstance(g, GhPolyline) else g)
        if len(pts) > 1 and pts[0].DistanceTo(pts[-1]) < 1e-9:
            pts = pts[:-1]
        if len(pts) < 3:
            return None, None
        return _planar_ring_area(pts)
    if _is_mesh(g):
        if _S is None:  # pragma: no cover
            raise RuntimeError("the solids module is missing")
        verts, faces = _mesh_tuples(g)
        a, c = _S.mesh_area(verts, faces)
        return a, (None if c is None else Point3d(*c))
    ctx.warn("Area: a %s has no area here" % type(g).__name__)
    return None, None


@component("Volume", ctx=True, names=("Volume",),
           type_ids=("224f7648-5956-4b26-80d9-8d771f3dfd5d", "26efde70-0c5c-4181-af3e-1a767d64b449"),
           inputs=[P("Geometry", "item")], outputs=["Volume", "Centroid"])
def volume(ctx, g):
    """The volume and centroid of a closed mesh (its faces must enclose it: an open mesh gives its signed-volume
    magnitude, which is not meaningful) or of a box."""
    if isinstance(g, Box):
        return abs((g.X.T1 - g.X.T0) * (g.Y.T1 - g.Y.T0) * (g.Z.T1 - g.Z.T0)), Point3d(g.Plane.Origin)
    if _is_mesh(g):
        if _S is None:  # pragma: no cover
            raise RuntimeError("the solids module is missing")
        verts, faces = _mesh_tuples(g)
        v, c = _S.mesh_volume(verts, faces)
        if not g.IsClosed():
            ctx.warn("Volume: the mesh is not closed; the volume is taken from its faces as they are")
        return v, (None if c is None else Point3d(*c))
    ctx.warn("Volume: a %s has no volume here" % type(g).__name__)
    return None, None
