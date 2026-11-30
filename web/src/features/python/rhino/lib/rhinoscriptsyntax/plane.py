"""rhinoscriptsyntax plane: construction planes, their points and intersections, and the world planes.

Planes are Rhino.Geometry.Plane objects. A plane is given as a Plane, or as three points (origin, a point on the X
axis, a point in the XY plane). Left out, because they need a curve or the drawing: PlaneCurveIntersection.
LinePlane is in the line module, as in Rhino.
"""

import math as _math

from Rhino.Geometry import Intersect, Plane, Point3d, Vector3d

from .utility import _plane, _pt, _vec, _xform

__all__ = [
    "DistanceToPlane", "EvaluatePlane", "IntersectPlanes", "MovePlane", "PlaneClosestPoint",
    "PlaneEquation", "PlaneFitFromPoints", "PlaneFromFrame", "PlaneFromNormal", "PlaneFromPoints",
    "PlanePlaneIntersection", "PlaneSphereIntersection", "PlaneTransform", "RotatePlane",
    "WorldXYPlane", "WorldYZPlane", "WorldZXPlane",
]

_ZERO = 1e-12


def _need_plane(p, name):
    pl = _plane(p)
    if pl is None:
        raise ValueError("%s: %r isn't a plane" % (name, p))
    return pl


def _need_pt(p, name):
    pt = _pt(p)
    if pt is None:
        raise ValueError("%s: %r isn't a point" % (name, p))
    return pt


def DistanceToPlane(plane, point):
    """The distance from the point to the plane."""
    return _need_plane(plane, "DistanceToPlane").DistanceTo(_need_pt(point, "DistanceToPlane"))


def EvaluatePlane(plane, parameter):
    """The point on the plane at the parameter [u, v]: origin + u * XAxis + v * YAxis."""
    u, v = parameter[0], parameter[1]
    return _need_plane(plane, "EvaluatePlane").PointAt(float(u), float(v))


def IntersectPlanes(plane1, plane2, plane3):
    """The point where three planes meet, or None when they don't meet at a single point."""
    ok, pt = Intersect.Intersection.PlanePlanePlane(
        _need_plane(plane1, "IntersectPlanes"), _need_plane(plane2, "IntersectPlanes"), _need_plane(plane3, "IntersectPlanes"))
    return pt if ok else None


def MovePlane(plane, origin):
    """A copy of the plane with its origin moved to origin (the axes stay as they are)."""
    pl = Plane(_need_plane(plane, "MovePlane"))
    pl.Origin = Point3d(*_need_pt(origin, "MovePlane"))
    return pl


def PlaneClosestPoint(plane, point, return_point=True):
    """The point on the plane nearest to the test point. With return_point False, the [u, v] of that point instead."""
    pl = _need_plane(plane, "PlaneClosestPoint")
    p = _need_pt(point, "PlaneClosestPoint")
    if return_point:
        return pl.ClosestPoint(p)
    ok, u, v = pl.ClosestParameter(p)
    return [u, v]


def PlaneEquation(plane):
    """(A, B, C, D) of the plane's equation Ax + By + Cz + D = 0."""
    return _need_plane(plane, "PlaneEquation").GetPlaneEquation()


def PlaneFitFromPoints(points):
    """The plane fitted through the points (least squares), or None when they don't spread over a plane."""
    from Rhino.Geometry import PlaneFitResult

    pts = [_need_pt(p, "PlaneFitFromPoints") for p in points]
    result, plane = Plane.FitPlaneToPoints(pts)
    if result != PlaneFitResult.Success:
        return None
    return plane


def PlaneFromFrame(origin, x_axis, y_axis):
    """The plane with this origin and these two axes (Y is made square to X). None when an axis is zero."""
    o = _need_pt(origin, "PlaneFromFrame")
    x, y = _need_vec_(x_axis, "PlaneFromFrame"), _need_vec_(y_axis, "PlaneFromFrame")
    pl = Plane(o, x, y)
    return pl if pl.IsValid else None


def PlaneFromNormal(origin, normal, xaxis=None):
    """The plane with this origin and normal. With xaxis, its X axis is that direction (made square to the normal)."""
    o = _need_pt(origin, "PlaneFromNormal")
    n = _need_vec_(normal, "PlaneFromNormal")
    if xaxis is None:
        pl = Plane(o, n)
    else:
        x = _need_vec_(xaxis, "PlaneFromNormal")
        unit_n = n / n.Length if n.Length > _ZERO else None
        if unit_n is None:
            return None
        d = x * unit_n
        x = x - unit_n * d
        if x.Length <= _ZERO:
            return None
        pl = Plane(o, x, Vector3d.CrossProduct(unit_n, x))
    return pl if pl.IsValid else None


def PlaneFromPoints(origin, x, y):
    """The plane through three points: origin, a point along the X axis, and a point in the XY plane. None when they are in a line."""
    pl = Plane(_need_pt(origin, "PlaneFromPoints"), _need_pt(x, "PlaneFromPoints"), _need_pt(y, "PlaneFromPoints"))
    return pl if pl.IsValid else None


def PlanePlaneIntersection(plane1, plane2):
    """The two end points (point, point) of the line where two planes cross, or None when they are parallel."""
    ok, line = Intersect.Intersection.PlanePlane(_need_plane(plane1, "PlanePlaneIntersection"), _need_plane(plane2, "PlanePlaneIntersection"))
    if not ok:
        return None
    return line.From, line.To


def PlaneSphereIntersection(plane, sphere_plane, sphere_radius):
    """[0, point, 0] when the plane touches the sphere at one point, [1, circle_plane, radius] when it cuts a circle,
    or None when it misses the sphere.

    sphere_plane's origin is the sphere's centre. For a circle, the plane's origin is the circle's centre.
    """
    pl = _need_plane(plane, "PlaneSphereIntersection")
    sp = _need_plane(sphere_plane, "PlaneSphereIntersection")
    r = float(sphere_radius)
    centre = sp.Origin
    h = pl.DistanceTo(centre)
    if h > r + _ZERO:
        return None
    foot = pl.ClosestPoint(centre)
    if abs(h - r) <= _ZERO:
        return [0, foot, 0.0]
    circle_radius = _math.sqrt(r * r - h * h)
    return [1, Plane(foot, pl.XAxis, pl.YAxis), circle_radius]


def PlaneTransform(plane, xform):
    """The plane moved by the transformation, or None when the transformation isn't one."""
    x = _xform(xform)
    if x is None:
        return None
    pl = Plane(_need_plane(plane, "PlaneTransform"))
    pl.Transform(x)
    return pl


def RotatePlane(plane, angle_degrees, axis):
    """The plane turned by the angle (degrees) about its own origin and the axis. None for a zero axis."""
    pl = Plane(_need_plane(plane, "RotatePlane"))
    if not pl.Rotate(_math.radians(angle_degrees), _need_vec_(axis, "RotatePlane")):
        return None
    return pl


def WorldXYPlane():
    """Rhino's world XY plane."""
    return Plane.WorldXY


def WorldYZPlane():
    """Rhino's world YZ plane."""
    return Plane.WorldYZ


def WorldZXPlane():
    """Rhino's world ZX plane."""
    return Plane.WorldZX


def _need_vec_(v, name):
    vec = _vec(v)
    if vec is None:
        raise ValueError("%s: %r isn't a vector" % (name, v))
    return vec

