"""rhinoscriptsyntax pointvector: 3D points and vectors, their arithmetic, comparisons and transformations.

Pure maths: every function works on the Rhino.Geometry value types and returns them as Rhino does. Left out, because
they need the drawing's objects: PointClosestObject, ProjectPointToMesh, ProjectPointToSurface and PullPoints.
"""

import math as _math

from Rhino.Geometry import BoundingBox, Plane, Point3d, Vector3d

from . import _core as _c
from .utility import _pt, _vec, _xform

__all__ = [
    "IsVectorParallelTo", "IsVectorPerpendicularTo", "IsVectorTiny", "IsVectorZero", "PointAdd",
    "PointArrayBoundingBox", "PointArrayClosestPoint", "PointArrayTransform", "PointCompare",
    "PointClosestObject", "PointDivide", "PointScale", "PointSubtract", "PointTransform", "PointsAreCoplanar", "VectorAdd",
    "VectorAngle", "VectorCompare", "VectorCreate", "VectorCrossProduct", "VectorDivide",
    "VectorDotProduct", "VectorLength", "VectorMultiply", "VectorReverse", "VectorRotate", "VectorScale",
    "VectorSubtract", "VectorTransform", "VectorUnitize",
]

_ZERO = 1e-12


def _need_pt(p, name):
    pt = _pt(p)
    if pt is None:
        raise ValueError("%s: %r isn't a point" % (name, p))
    return pt


def _need_vec(v, name):
    vec = _vec(v)
    if vec is None:
        raise ValueError("%s: %r isn't a vector" % (name, v))
    return vec


def IsVectorParallelTo(vector1, vector2):
    """1 when the vectors point the same way, -1 when opposite, 0 when they are not parallel."""
    return _need_vec(vector1, "IsVectorParallelTo").IsParallelTo(_need_vec(vector2, "IsVectorParallelTo"))


def IsVectorPerpendicularTo(vector1, vector2):
    """True when the vectors are at a right angle to each other."""
    return _need_vec(vector1, "IsVectorPerpendicularTo").IsPerpendicularTo(_need_vec(vector2, "IsVectorPerpendicularTo"))


def IsVectorTiny(vector):
    """True when every component of the vector is within 1e-12 of 0."""
    return _need_vec(vector, "IsVectorTiny").IsTiny(_ZERO)


def IsVectorZero(vector):
    """True when the vector is zero, or tiny (every component within 1e-12 of 0)."""
    return _need_vec(vector, "IsVectorZero").IsTiny(_ZERO)


def PointClosestObject(point, object_ids):
    """The object of object_ids nearest the point, with the point on it: [object id, point], or None.

    Points and curves are measured (a surface or mesh in the list is skipped, as Rodeo has no closest point on
    them yet). A tie keeps the first object in the list.
    """
    from . import curve as _cu
    p = _c.pt(point)
    if p is None:
        raise ValueError("PointClosestObject needs a point")
    best = None
    for i in object_ids:
        o = _c.obj(i)
        if o is None:
            continue
        g = o.get("shape") or {}
        if g.get("kind") == "locus":
            pts = _c.points_of(o)
            q = pts[0] if pts else (_c.un(g["at"]["x"]), _c.un(g["at"]["y"]), 0.0)
        else:
            t = _cu.CurveClosestPoint(i, p)
            if t is None:
                continue
            q = _c.pt(_cu.EvaluateCurve(i, t))
        d = _math.dist(p, q)
        if best is None or d < best[0]:
            best = (d, i, q)
    if best is None:
        return None
    return [_c.guid(best[1]), _cu._out(best[2])]


def PointAdd(point1, point2):
    """point1 moved by point2 taken as a vector: a point."""
    a = _need_pt(point1, "PointAdd")
    b = _need_pt(point2, "PointAdd")
    return Point3d(a.X + b.X, a.Y + b.Y, a.Z + b.Z)


def PointArrayBoundingBox(points, view_or_plane=None, in_world_coords=True):
    """The eight corners of a box round the points: world-aligned, or aligned to a plane given as a Plane.

    With a plane, the box is measured in the plane's axes; in_world_coords False gives the corners in the plane's
    own coordinates instead of the world's. A view name is not supported here (it needs the view), and gives an error.
    """
    pts = [_need_pt(p, "PointArrayBoundingBox") for p in points]
    if view_or_plane is None:
        return BoundingBox(pts).GetCorners()
    if isinstance(view_or_plane, str):
        raise NotImplementedError("rs.PointArrayBoundingBox: a view name needs the view; give a Plane instead")
    plane = view_or_plane if isinstance(view_or_plane, Plane) else None
    if plane is None:
        raise ValueError("PointArrayBoundingBox: the plane is not a plane")
    from Rhino.Geometry import Transform

    to_plane = Transform.ChangeBasis(Plane.WorldXY, plane)
    local = BoundingBox([Point3d(*to_plane._point(p.X, p.Y, p.Z)) for p in pts])
    corners = local.GetCorners()
    if in_world_coords:
        back = Transform.ChangeBasis(plane, Plane.WorldXY)
        return [Point3d(*back._point(c.X, c.Y, c.Z)) for c in corners]
    return corners


def PointArrayClosestPoint(points, test_point):
    """The index (in the list) of the point nearest to test_point; the first one when two are equally near."""
    test = _need_pt(test_point, "PointArrayClosestPoint")
    best, best_i = None, None
    for i, p in enumerate(points):
        d = _need_pt(p, "PointArrayClosestPoint").DistanceTo(test)
        if best is None or d < best:
            best, best_i = d, i
    return best_i


def PointArrayTransform(points, xform):
    """A new list of the points, each moved by the transformation."""
    x = _xform(xform)
    if x is None:
        raise ValueError("PointArrayTransform: %r isn't a transformation" % (xform,))
    return [Point3d(*x._point(*_need_pt(p, "PointArrayTransform")._vals())) for p in points]


def PointCompare(point1, point2, tolerance=None):
    """True when the two points are the same, each coordinate within tolerance (Rhino's zero tolerance when not given)."""
    a, b = _need_pt(point1, "PointCompare"), _need_pt(point2, "PointCompare")
    tol = _ZERO if tolerance is None else tolerance
    return a.EpsilonEquals(b, tol)


def PointDivide(point, divide):
    """The point with each coordinate divided by the number."""
    return _need_pt(point, "PointDivide") / float(divide)


def PointScale(point, scale):
    """The point with each coordinate multiplied by the number."""
    return _need_pt(point, "PointScale") * float(scale)


def PointSubtract(point1, point2):
    """The point (point1 - point2) as a point: the vector from point2 to point1, read as a point from the origin."""
    v = _need_pt(point1, "PointSubtract") - _need_pt(point2, "PointSubtract")
    return Point3d(v.X, v.Y, v.Z)


def PointTransform(point, xform):
    """The point moved by the transformation (a new point)."""
    x = _xform(xform)
    if x is None:
        raise ValueError("PointTransform: %r isn't a transformation" % (xform,))
    return Point3d(*x._point(*_need_pt(point, "PointTransform")._vals()))


def PointsAreCoplanar(points, tolerance=1e-12):
    """True when all the points lie in one plane, within tolerance of it. Fewer than four points always do."""
    pts = [_need_pt(p, "PointsAreCoplanar") for p in points]
    if len(pts) < 4:
        return True
    a = pts[0]
    normal = None
    for p in pts[1:]:
        for q in pts[1:]:
            if normal is None:
                n = Vector3d.CrossProduct(p - a, q - a)
                if n.Length > _ZERO:
                    normal = n / n.Length
    if normal is None:
        return True
    return all(abs(normal * (p - a)) <= tolerance for p in pts)


def VectorAdd(vector1, vector2):
    """The sum of two vectors."""
    return _need_vec(vector1, "VectorAdd") + _need_vec(vector2, "VectorAdd")


def VectorAngle(vector1, vector2):
    """The angle between two vectors, in degrees (0 to 180)."""
    return _math.degrees(Vector3d.VectorAngle(_need_vec(vector1, "VectorAngle"), _need_vec(vector2, "VectorAngle")))


def VectorCompare(vector1, vector2):
    """-1, 0 or 1: 0 when the vectors are equal (within Rhino's zero tolerance); otherwise compared component by component."""
    a, b = _need_vec(vector1, "VectorCompare"), _need_vec(vector2, "VectorCompare")
    if a.EpsilonEquals(b, _ZERO):
        return 0
    return -1 if a._vals() < b._vals() else 1


def VectorCreate(to_point, from_point):
    """The vector from from_point to to_point."""
    return _need_pt(to_point, "VectorCreate") - _need_pt(from_point, "VectorCreate")


def VectorCrossProduct(vector1, vector2):
    """The cross product of two vectors: at right angles to both."""
    return Vector3d.CrossProduct(_need_vec(vector1, "VectorCrossProduct"), _need_vec(vector2, "VectorCrossProduct"))


def VectorDivide(vector, divide):
    """The vector with each component divided by the number."""
    return _need_vec(vector, "VectorDivide") / float(divide)


def VectorDotProduct(vector1, vector2):
    """The dot product of two vectors, a number."""
    return _need_vec(vector1, "VectorDotProduct") * _need_vec(vector2, "VectorDotProduct")


def VectorLength(vector):
    """The length of the vector."""
    return _need_vec(vector, "VectorLength").Length


def VectorMultiply(vector1, vector2):
    """The inner (dot) product of two vectors, as Rhino's VectorMultiply gives it: a number."""
    return _need_vec(vector1, "VectorMultiply") * _need_vec(vector2, "VectorMultiply")


def VectorReverse(vector):
    """The vector pointing the other way."""
    return -_need_vec(vector, "VectorReverse")


def VectorRotate(vector, angle_degrees, axis):
    """The vector turned by the angle (degrees) about the axis (through the origin, right hand rule). None for a zero axis."""
    v = Vector3d(_need_vec(vector, "VectorRotate"))
    ax = _need_vec(axis, "VectorRotate")
    if not v.Rotate(_math.radians(angle_degrees), ax):
        return None
    return v


def VectorScale(vector, scale):
    """The vector with each component multiplied by the number."""
    return _need_vec(vector, "VectorScale") * float(scale)


def VectorSubtract(vector1, vector2):
    """The difference of two vectors."""
    return _need_vec(vector1, "VectorSubtract") - _need_vec(vector2, "VectorSubtract")


def VectorTransform(vector, xform):
    """The vector moved by the transformation (translation does not change a vector)."""
    x = _xform(xform)
    if x is None:
        raise ValueError("VectorTransform: %r isn't a transformation" % (xform,))
    v = _need_vec(vector, "VectorTransform")
    return Vector3d(*x._vector(v.X, v.Y, v.Z))


def VectorUnitize(vector):
    """The vector scaled to length 1. None for a zero vector, which can't be unitized."""
    v = Vector3d(_need_vec(vector, "VectorUnitize"))
    if not v.Unitize():
        return None
    return v
