"""Points, vectors, planes and point grids. Values are Rhino.Geometry Point3d, Vector3d and Plane.

Vector, point and plane inputs are converted by the hint of each input (a point from "1,2,3" text, a vector from a
point, and so on: see convert.py).
"""

import math as _math

from Rhino.Geometry import Plane, Point3d, Vector3d

from . import P, component, Unsupported
from .maths import _ret

ORIGIN = Point3d(0.0, 0.0, 0.0)


def _unit(v):
    n = v.Length
    if n == 0:
        return Vector3d(0.0, 0.0, 0.0)
    return Vector3d(v.X / n, v.Y / n, v.Z / n)


def _cross(a, b):
    return Vector3d(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X)


def _dot(a, b):
    return a.X * b.X + a.Y * b.Y + a.Z * b.Z


def _point_at(plane, u, v):
    o, x, y = plane.Origin, plane.XAxis, plane.YAxis
    return Point3d(o.X + u * x.X + v * y.X, o.Y + u * x.Y + v * y.Y, o.Z + u * x.Z + v * y.Z)


def as_plane(v):
    """A plane from a plane, or from a point (the point with the world X and Y axes)."""
    if isinstance(v, Plane):
        return v
    if isinstance(v, Point3d):
        return Plane(v, Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))
    raise TypeError("a plane input was %s" % type(v).__name__)


def grid_points(ctx, kind, args):
    """The points of a grid in a plane. kind "square": args (plane, size, extent X, extent Y) with one size for both
    directions; "rectangular": args (plane, size X, size Y, extent X, extent Y). An extent is a number of cells, so
    the grid has (extent + 1) points along each direction: the cell corners. (The reading of Extent is not verified.)
    """
    if kind == "square":
        plane, sx, ex, ey = args
        sy = sx
    else:
        plane, sx, sy, ex, ey = args
    nx, ny = max(int(ex), 0), max(int(ey), 0)
    return [_point_at(plane, i * sx, j * sy) for j in range(ny + 1) for i in range(nx + 1)]


# ---- points --------------------------------------------------------------------------------------

@component("Construct Point", inputs=[P("X coordinate", "item", hint="number"), P("Y coordinate", "item", hint="number"),
                                      P("Z coordinate", "item", hint="number", default=0.0, optional=True)],
           outputs=["Point"])
def construct_point(x, y, z):
    return Point3d(x, y, z or 0.0)


@component("Deconstruct", inputs=[P("Point", "item", hint="point")], outputs=["X component", "Y component", "Z component"])
def deconstruct_point(p):
    return p.X, p.Y, p.Z


@component("Numbers to Points", inputs=[P("Numbers", "list", hint="number"), P("Mask", "item", hint="integer", default=0, optional=True)],
           outputs=["Points"])
def numbers_to_points(numbers, mask):
    """Every three numbers make a point (x, y, z). The mask is not read yet: a count that doesn't divide by three
    leaves its last numbers out. (Grasshopper's mask rule is not reproduced.)"""
    return [Point3d(numbers[i], numbers[i + 1], numbers[i + 2]) for i in range(0, len(numbers) - 2, 3)]


@component("Points to Numbers", inputs=[P("Points", "list", hint="point"), P("Mask", "item", hint="integer", default=0, optional=True)],
           outputs=["Numbers"])
def points_to_numbers(points, mask):
    out = []
    for p in points:
        out.extend([p.X, p.Y, p.Z])
    return out


@component("Distance", inputs=[P("Point A", "item", hint="point"), P("Point B", "item", hint="point")], outputs=["Distance"])
def distance(a, b):
    return a.DistanceTo(b)


@component("Closest Point", inputs=[P("Point", "item", hint="point"), P("Cloud", "list", hint="point")],
           outputs=["Closest Point", "CP Index", "Distance"])
def closest_point(p, cloud):
    best = min(range(len(cloud)), key=lambda i: p.DistanceTo(cloud[i]))
    return cloud[best], best, p.DistanceTo(cloud[best])


@component("Closest Points", inputs=[P("Point", "item", hint="point"), P("Cloud", "list", hint="point"),
                                     P("Count", "item", hint="integer", default=1)],
           outputs=["Closest Point", "CP Index", "Distance"])
def closest_points(p, cloud, count):
    order = sorted(range(len(cloud)), key=lambda i: p.DistanceTo(cloud[i]))[: max(count, 0)]
    return [cloud[i] for i in order], order, [p.DistanceTo(cloud[i]) for i in order]


@component("Sort Points", inputs=[P("Points", "list", hint="point")], outputs=["Points", "Indices"])
def sort_points(points):
    """Sorted by X, then Y, then Z (the order rule as documented for this evaluator; not verified)."""
    order = sorted(range(len(points)), key=lambda i: (points[i].X, points[i].Y, points[i].Z))
    return [points[i] for i in order], order


@component("Rectangular", inputs=[P("Plane", "item", hint="plane"), P("Size X", "item", hint="number"),
                                  P("Size Y", "item", hint="number"), P("Extent X", "item", hint="integer"),
                                  P("Extent Y", "item", hint="integer")], outputs=["Cells", "Points"], ctx=True)
def rectangular_grid(ctx, plane, sx, sy, ex, ey):
    ctx.warn("Rectangular grid cells are not built yet (curves are not evaluated): only the points are given")
    return None, grid_points(ctx, "rectangular", (plane, sx, sy, ex, ey))


# ---- vectors -------------------------------------------------------------------------------------

@component("Unit X", inputs=[P("Factor", "item", hint="number", default=1.0, optional=True)], outputs=["Unit vector"])
def unit_x(f):
    return Vector3d(f, 0.0, 0.0)


@component("Unit Y", inputs=[P("Factor", "item", hint="number", default=1.0, optional=True)], outputs=["Unit vector"])
def unit_y(f):
    return Vector3d(0.0, f, 0.0)


@component("Unit Z", inputs=[P("Factor", "item", hint="number", default=1.0, optional=True)], outputs=["Unit vector"])
def unit_z(f):
    return Vector3d(0.0, 0.0, f)


@component("Vector XYZ", inputs=[P("X component", "item", hint="number"), P("Y component", "item", hint="number"),
                                 P("Z component", "item", hint="number")], outputs=["Vector", "Length"])
def vector_xyz(x, y, z):
    v = Vector3d(x, y, z)
    return v, v.Length


@component("Deconstruct Vector", inputs=[P("Vector", "item", hint="vector")],
           outputs=["X component", "Y component", "Z component"])
def deconstruct_vector(v):
    return v.X, v.Y, v.Z


@component("Vector 2Pt", inputs=[P("Point A", "item", hint="point"), P("Point B", "item", hint="point"),
                                 P("Unitize", "item", hint="boolean", default=False, optional=True)],
           outputs=["Vector", "Length"])
def vector_2pt(a, b, unitize):
    v = Vector3d(b.X - a.X, b.Y - a.Y, b.Z - a.Z)
    length = v.Length
    if unitize:
        v = _unit(v)
    return v, length


@component("Amplitude", inputs=[P("Vector", "item", hint="vector"), P("Amplitude", "item", hint="number")], outputs=["Vector"])
def amplitude(v, amp):
    u = _unit(v)
    return Vector3d(u.X * amp, u.Y * amp, u.Z * amp)


@component("Unit Vector", inputs=[P("Vector", "item", hint="vector")], outputs=["Vector"])
def unit_vector(v):
    return _unit(v)


@component("Vector Length", inputs=[P("Vector", "item", hint="vector")], outputs=["Length"])
def vector_length(v):
    return v.Length


@component("Reverse", inputs=[P("Vector", "item", hint="vector")], outputs=["Vector"])
def reverse_vector(v):
    return Vector3d(-v.X, -v.Y, -v.Z)


@component("Cross Product", inputs=[P("Vector A", "item", hint="vector"), P("Vector B", "item", hint="vector"),
                                    P("Unitize", "item", hint="boolean", default=False, optional=True)],
           outputs=["Vector", "Length"])
def cross_product(a, b, unitize):
    if unitize:
        a, b = _unit(a), _unit(b)
    c = _cross(a, b)
    return c, c.Length


@component("Dot Product", inputs=[P("Vector A", "item", hint="vector"), P("Vector B", "item", hint="vector"),
                                  P("Unitize", "item", hint="boolean", default=False, optional=True)],
           outputs=["Dot product"])
def dot_product(a, b, unitize):
    if unitize:
        a, b = _unit(a), _unit(b)
    return _dot(a, b)


@component("Angle", dynamic=True, outputs=["Angle", "Reflex"])
def angle(ctx, *args):
    """The angle between two vectors (radians, 0 to pi), and the reflex angle measured around the plane's normal.
    The four-input version (lines and a rest angle) is not built."""
    if len(args) != 3:
        raise Unsupported("Angle between two lines (the four-input form) is not built yet")
    a, b, plane = args
    na, nb = a.Length, b.Length
    if na == 0 or nb == 0:
        raise ValueError("Angle: a zero vector has no angle")
    c = max(-1.0, min(1.0, _dot(a, b) / (na * nb)))
    ang = _math.acos(c)
    turn = _dot(_cross(a, b), plane.ZAxis)
    reflex = ang if turn >= 0 else 2.0 * _math.pi - ang
    return _ret(ctx, ang, reflex)


@component("Rotate", dynamic=True, outputs=["Vector"])
def rotate_vector(ctx, *args):
    """A vector turned about an axis by an angle in radians. The geometry form (Geometry, Angle, Plane) is not built."""
    from ..convert import convert
    if len(args) != 3 or "G" in ctx.inputs or "Geometry" in ctx.inputs:
        raise Unsupported("Rotate of geometry is not built yet (only vectors are rotated)")
    v = convert(args[0], "vector")
    axis = convert(args[1], "vector")
    ang = convert(args[2], "number")
    k = _unit(axis)
    c, s = _math.cos(ang), _math.sin(ang)
    dot = k.X * v.X + k.Y * v.Y + k.Z * v.Z
    cross = (k.Y * v.Z - k.Z * v.Y, k.Z * v.X - k.X * v.Z, k.X * v.Y - k.Y * v.X)
    # Rodrigues' formula: v cos + (k x v) sin + k (k . v)(1 - cos)
    return _ret(ctx, Vector3d(v.X * c + cross[0] * s + k.X * dot * (1 - c),
                              v.Y * c + cross[1] * s + k.Y * dot * (1 - c),
                              v.Z * c + cross[2] * s + k.Z * dot * (1 - c)))


# ---- planes --------------------------------------------------------------------------------------

@component("XY Plane", inputs=[P("Origin", "item", hint="point", default=ORIGIN, optional=True)], outputs=["Plane"])
def xy_plane(o):
    return Plane(o, Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))


@component("XZ Plane", inputs=[P("Origin", "item", hint="point", default=ORIGIN, optional=True)], outputs=["Plane"])
def xz_plane(o):
    return Plane(o, Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 0.0, 1.0))


@component("YZ Plane", inputs=[P("Origin", "item", hint="point", default=ORIGIN, optional=True)], outputs=["Plane"])
def yz_plane(o):
    return Plane(o, Vector3d(0.0, 1.0, 0.0), Vector3d(0.0, 0.0, 1.0))


@component("Construct Plane", inputs=[P("Origin", "item", hint="point"), P("X-Axis", "item", hint="vector"),
                                      P("Y-Axis", "item", hint="vector")], outputs=["Plane"])
def construct_plane(o, x, y):
    return Plane(o, x, y)


@component("Deconstruct Plane", inputs=[P("Plane", "item", hint="plane")], outputs=["Origin", "X-Axis", "Y-Axis", "Z-Axis"])
def deconstruct_plane(p):
    return Point3d(p.Origin), Vector3d(p.XAxis), Vector3d(p.YAxis), Vector3d(p.ZAxis)


@component("Plane Normal", inputs=[P("Origin", "item", hint="point"), P("Z-Axis", "item", hint="vector")], outputs=["Plane"])
def plane_normal(o, z):
    return Plane(o, z)


@component("Plane Origin", inputs=[P("Base", "item", hint="plane"), P("Origin", "item", hint="point")], outputs=["Plane"])
def plane_origin(base, o):
    p = Plane(base)
    p.Origin = Point3d(o)
    return p


@component("Flip Plane", dynamic=True, outputs=["Plane"])
def flip_plane(ctx, *args):
    """The four-input form: Reverse X, Reverse Y and Swap axes turn the plane's axes (the axis rule as documented;
    not verified). The five-input form (with a guide plane) is not built."""
    if len(args) != 4:
        raise Unsupported("Flip Plane with a guide plane (the five-input form) is not built yet")
    p, rx, ry, swap = args
    x, y = Vector3d(p.XAxis), Vector3d(p.YAxis)
    if rx:
        x = Vector3d(-x.X, -x.Y, -x.Z)
    if ry:
        y = Vector3d(-y.X, -y.Y, -y.Z)
    if swap:
        x, y = y, x
    return Plane(p.Origin, x, y)


# ---- grids ---------------------------------------------------------------------------------------

@component("Hexagonal", dynamic=True, outputs=["Cells", "Points"])
def hexagonal_grid(ctx, *args):
    """Hexagonal grids are not built: the cell layout is not reproduced yet."""
    raise Unsupported("Hexagonal grids are not built yet")
