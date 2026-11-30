"""rhinoscriptsyntax line: distances, closest points, intersections and planes for lines.

A line is a Rhino.Geometry.Line, two points, or six numbers. Functions that take a line plus "a point or a line"
accept either. Lines are infinite where the function says so (the closest point, the plane and the intersections
with planes and spheres); the distance functions use the finite segments.
"""

import math as _math

from Rhino.Geometry import Intersect, Line, Plane, Point3d, Vector3d

from .utility import _line, _plane, _pt, _vec, _xform

__all__ = [
    "LineClosestPoint", "LineCylinderIntersection", "LineIsFartherThan", "LineLineIntersection",
    "LineMaxDistanceTo", "LineMinDistanceTo", "LinePlane", "LinePlaneIntersection",
    "LineSphereIntersection", "LineTransform",
]

_ZERO = 1e-12


def _need_line(v, name):
    ln = _line(v)
    if ln is None:
        raise ValueError("%s: %r isn't a line" % (name, v))
    return ln


def _need_pt(v, name):
    pt = _pt(v)
    if pt is None:
        raise ValueError("%s: %r isn't a point" % (name, v))
    return pt


def _line_or_point(v, name):
    """(True, Line) when v is a line, (False, Point3d) when it is a point; ValueError otherwise."""
    ln = _line(v)
    if ln is not None:
        return True, ln
    return False, _need_pt(v, name)


def _need_vec(v, name):
    vec = _vec(v)
    if vec is None:
        raise ValueError("%s: %r isn't a vector" % (name, v))
    return vec


def LineClosestPoint(line, testpoint):
    """The point on the infinite line nearest to the test point."""
    return _need_line(line, "LineClosestPoint").ClosestPoint(_need_pt(testpoint, "LineClosestPoint"))


def LineCylinderIntersection(line, cylinder_plane, cylinder_height, cylinder_radius):
    """The points (0, 1 or 2) where the line meets the side of a cylinder.

    The cylinder stands on cylinder_plane's origin along its Z axis, cylinder_height high. Only the curved side
    counts here, not the two flat ends.
    """
    ln = _need_line(line, "LineCylinderIntersection")
    pl = _plane(cylinder_plane)
    if pl is None:
        raise ValueError("LineCylinderIntersection: the cylinder's plane isn't a plane")
    h, r = float(cylinder_height), float(cylinder_radius)
    axis = pl.ZAxis
    p0 = ln.From
    d = ln.Direction
    w = p0 - pl.Origin
    w_perp = w - axis * (w * axis)
    d_perp = d - axis * (d * axis)
    a = d_perp * d_perp
    if a <= _ZERO:
        return []
    b = 2.0 * (w_perp * d_perp)
    c = w_perp * w_perp - r * r
    disc = b * b - 4 * a * c
    if disc < 0:
        return []
    roots = [(-b - _math.sqrt(disc)) / (2 * a), (-b + _math.sqrt(disc)) / (2 * a)]
    if disc <= _ZERO:
        roots = roots[:1]
    out = []
    for t in roots:
        p = ln.PointAt(t)
        along = (p - pl.Origin) * axis
        if -_ZERO <= along <= h + _ZERO:
            out.append(p)
    return out


def LineIsFartherThan(line, distance, point_or_line):
    """True when the shortest distance from the line's segment to the point (or to the other segment) is more than distance."""
    ln = _need_line(line, "LineIsFartherThan")
    is_line, other = _line_or_point(point_or_line, "LineIsFartherThan")
    if is_line:
        gap = ln.MinimumDistanceTo(other)
    else:
        gap = ln.DistanceTo(other, True)
    return gap > float(distance)


def LineLineIntersection(lineA, lineB):
    """(point on lineA, point on lineB): the closest pair of points of the two infinite lines (they need not meet).

    None when the lines are parallel.
    """
    a = _need_line(lineA, "LineLineIntersection")
    b = _need_line(lineB, "LineLineIntersection")
    ok, s, t = Intersect.Intersection.LineLine(a, b, float("inf"))
    if not ok:
        return None
    return a.PointAt(s), b.PointAt(t)


def LineMaxDistanceTo(line, point_or_line):
    """The longest distance from the segment to the point (or to the other segment).

    The farthest point of a segment from another is one of its ends, so the two ends are tested.
    """
    ln = _need_line(line, "LineMaxDistanceTo")
    is_line, other = _line_or_point(point_or_line, "LineMaxDistanceTo")
    if is_line:
        return max(other.DistanceTo(ln.From, True), other.DistanceTo(ln.To, True))
    return max(other.DistanceTo(ln.From), other.DistanceTo(ln.To))


def LineMinDistanceTo(line, point_or_line):
    """The shortest distance from the segment to the point (or to the other segment)."""
    ln = _need_line(line, "LineMinDistanceTo")
    is_line, other = _line_or_point(point_or_line, "LineMinDistanceTo")
    if is_line:
        return ln.MinimumDistanceTo(other)
    return ln.DistanceTo(other, True)


def LinePlane(line):
    """A plane that contains the line, with its origin at the line's start.

    A plane parallel to the world XY, YZ or ZX plane when the line allows one; otherwise a plane whose normal is at
    right angles to the line. None for a line with no length.
    """
    ln = _need_line(line, "LinePlane")
    d = ln.Direction
    if d.Length <= _ZERO:
        return None
    origin = Point3d(ln.From)
    if d.Z == 0.0:
        normal = Vector3d.ZAxis
    elif d.X == 0.0:
        normal = Vector3d.XAxis
    elif d.Y == 0.0:
        normal = Vector3d.YAxis
    else:
        normal = Vector3d.CrossProduct(d, Vector3d.ZAxis)
    return Plane(origin, normal)


def LinePlaneIntersection(line, plane):
    """The point where the infinite line meets the plane, or None when it is parallel to it."""
    ln = _need_line(line, "LinePlaneIntersection")
    pl = _plane(plane)
    if pl is None:
        raise ValueError("LinePlaneIntersection: %r isn't a plane" % (plane,))
    ok, t = Intersect.Intersection.LinePlane(ln, pl)
    if not ok:
        return None
    return ln.PointAt(t)


def LineSphereIntersection(line, sphere_center, sphere_radius):
    """The points (0, 1 or 2) where the infinite line meets the sphere, as a list (empty when it misses)."""
    ln = _need_line(line, "LineSphereIntersection")
    count, t1, t2 = Intersect.Intersection.LineSphere(ln, _need_pt(sphere_center, "LineSphereIntersection"), float(sphere_radius))
    if count == 0:
        return []
    if count == 1:
        return [ln.PointAt(t1)]
    return [ln.PointAt(t1), ln.PointAt(t2)]


def LineTransform(line, xform):
    """A copy of the line moved by the transformation."""
    src = _need_line(line, "LineTransform")
    ln = Line(src.From, src.To)
    x = _xform(xform)
    if x is None:
        raise ValueError("LineTransform: %r isn't a transformation" % (xform,))
    ln.Transform(x)
    return ln
