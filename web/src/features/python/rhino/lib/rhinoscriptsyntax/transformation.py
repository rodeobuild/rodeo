"""rhinoscriptsyntax transformation: 4 by 4 transformation matrices (Rhino.Geometry.Transform) and how they are built and tested.

Left out, because they need the view: XformScreenToWorld and XformWorldToScreen.
"""

import math as _math

from Rhino.Geometry import Plane, Point3d, Transform, Vector3d

from .utility import _plane, _pt, _vec, _xform

__all__ = [
    "IsXformIdentity", "IsXformSimilarity", "IsXformZero", "XformChangeBasis", "XformChangeBasis2",
    "XformCompare", "XformCPlaneToWorld", "XformDeterminant", "XformDiagonal", "XformIdentity",
    "XformInverse", "XformMirror", "XformMultiply", "XformPlanarProjection", "XformRotation1",
    "XformRotation2", "XformRotation3", "XformRotation4", "XformScale", "XformShear", "XformTranslation",
    "XformWorldToCPlane", "XformZero",
]


def _need_xform(x, name):
    t = _xform(x)
    if t is None:
        raise ValueError("%s: %r isn't a transformation" % (name, x))
    return t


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


def _need_plane(p, name):
    pl = _plane(p)
    if pl is None:
        raise ValueError("%s: %r isn't a plane" % (name, p))
    return pl


def _entries(x):
    return [x[r, c] for r in range(4) for c in range(4)]


def _axes_matrix(xs, ys, zs):
    """The 4 by 4 matrix whose columns are the three axes (and no translation)."""
    t = Transform()
    for r in range(3):
        t[r, 0], t[r, 1], t[r, 2] = xs[r], ys[r], zs[r]
    t[3, 3] = 1.0
    return t


def _axes(v):
    return [v.X, v.Y, v.Z]


def IsXformIdentity(xform):
    """True when the matrix is the identity."""
    return _need_xform(xform, "IsXformIdentity").IsIdentity


def IsXformSimilarity(xform):
    """True when the matrix is a similarity that keeps orientation: a rotation with an even scale, a move and no flip.

    Its upper 3 by 3 part has rows of one equal length that are at right angles to each other, with a positive
    determinant.
    """
    x = _need_xform(xform, "IsXformSimilarity")
    rows = [[x[r, c] for c in range(3)] for r in range(3)]
    if x[3, 0] != 0 or x[3, 1] != 0 or x[3, 2] != 0 or x[3, 3] != 1:
        return False
    lengths = [_math.sqrt(sum(v * v for v in row)) for row in rows]
    if lengths[0] <= 1e-12 or any(abs(l - lengths[0]) > 1e-9 * lengths[0] for l in lengths):
        return False
    for i in range(3):
        for j in range(i + 1, 3):
            if abs(sum(rows[i][k] * rows[j][k] for k in range(3))) > 1e-9 * lengths[0] ** 2:
                return False
    return x.Determinant > 0


def IsXformZero(xform):
    """True when every entry of the matrix is 0."""
    return all(v == 0.0 for v in _entries(_need_xform(xform, "IsXformZero")))


def XformChangeBasis(initial_plane, final_plane):
    """The transformation from coordinates in the initial plane to coordinates in the final plane."""
    return Transform.ChangeBasis(_need_plane(initial_plane, "XformChangeBasis"), _need_plane(final_plane, "XformChangeBasis"))


def XformChangeBasis2(x0, y0, z0, x1, y1, z1):
    """The transformation from the basis (x0, y0, z0) to the basis (x1, y1, z1), both taken from the origin.

    None when the final basis is flat (it can't be inverted).
    """
    a = _axes_matrix(_axes(_need_vec(x0, "XformChangeBasis2")), _axes(_need_vec(y0, "XformChangeBasis2")),
                     _axes(_need_vec(z0, "XformChangeBasis2")))
    b = _axes_matrix(_axes(_need_vec(x1, "XformChangeBasis2")), _axes(_need_vec(y1, "XformChangeBasis2")),
                     _axes(_need_vec(z1, "XformChangeBasis2")))
    ok, binv = b.TryGetInverse()
    if not ok:
        return None
    return binv * a


def XformCompare(xform1, xform2):
    """-1, 0 or 1: 0 when the matrices are equal; otherwise by the first entry (row by row) where they differ."""
    a = _entries(_need_xform(xform1, "XformCompare"))
    b = _entries(_need_xform(xform2, "XformCompare"))
    if a == b:
        return 0
    for x, y in zip(a, b):
        if x != y:
            return -1 if x < y else 1
    return 0


def XformCPlaneToWorld(point, plane):
    """The point given in the plane's coordinates (u, v, w), as a world point."""
    return _need_plane(plane, "XformCPlaneToWorld").PointAt(*_need_pt(point, "XformCPlaneToWorld")._vals())


def XformDeterminant(xform):
    """The determinant of the matrix."""
    return _need_xform(xform, "XformDeterminant").Determinant


def XformDiagonal(diagonal_value):
    """The matrix with this value down the first three places of the diagonal (and 1 in the corner)."""
    return Transform(float(diagonal_value))


def XformIdentity():
    """The identity matrix."""
    return Transform.Identity


def XformInverse(xform):
    """The inverse of the matrix, or None when the matrix is singular."""
    ok, inv = _need_xform(xform, "XformInverse").TryGetInverse()
    return inv if ok else None


def XformMirror(mirror_plane_point, mirror_plane_normal):
    """The mirror in the plane through the point, with this normal."""
    return Transform.Mirror(_need_pt(mirror_plane_point, "XformMirror"), _need_vec(mirror_plane_normal, "XformMirror"))


def XformMultiply(xform1, xform2):
    """The product xform1 * xform2: xform2 is applied first, then xform1."""
    return _need_xform(xform1, "XformMultiply") * _need_xform(xform2, "XformMultiply")


def XformPlanarProjection(plane):
    """The transformation that projects points straight onto the plane."""
    return Transform.PlanarProjection(_need_plane(plane, "XformPlanarProjection"))


def XformRotation1(initial_plane, final_plane):
    """The rotation that turns the initial plane's axes onto the final plane's axes.

    It is a rotation about the world origin, so the planes' origins are not moved. None for a flat plane.
    """
    a = _need_plane(initial_plane, "XformRotation1")
    b = _need_plane(final_plane, "XformRotation1")
    return _rotation_between(_axes(a.XAxis), _axes(a.YAxis), _axes(a.ZAxis), _axes(b.XAxis), _axes(b.YAxis), _axes(b.ZAxis))


def XformRotation2(angle_degrees, rotation_axis, center_point):
    """The rotation by the angle (degrees) about the axis through the centre point (right hand rule)."""
    return Transform.Rotation(_math.radians(angle_degrees), _need_vec(rotation_axis, "XformRotation2"),
                              _need_pt(center_point, "XformRotation2"))


def XformRotation3(start_direction, end_direction, center_point):
    """The smallest rotation that turns the start direction onto the end direction, about the centre point."""
    return Transform.Rotation(_need_vec(start_direction, "XformRotation3"), _need_vec(end_direction, "XformRotation3"),
                              _need_pt(center_point, "XformRotation3"))


def XformRotation4(x0, y0, z0, x1, y1, z1):
    """The rotation that turns the orthonormal frame (x0, y0, z0) onto the frame (x1, y1, z1), about the world origin."""
    return _rotation_between(_axes(_need_vec(x0, "XformRotation4")), _axes(_need_vec(y0, "XformRotation4")),
                             _axes(_need_vec(z0, "XformRotation4")), _axes(_need_vec(x1, "XformRotation4")),
                             _axes(_need_vec(y1, "XformRotation4")), _axes(_need_vec(z1, "XformRotation4")))


def _rotation_between(x0, y0, z0, x1, y1, z1):
    """The rotation R with R x0 = x1, R y0 = y1, R z0 = z1: R = B * A^-1, where A and B hold the two frames."""
    a = _axes_matrix(x0, y0, z0)
    b = _axes_matrix(x1, y1, z1)
    ok, ainv = a.TryGetInverse()
    if not ok:
        return None
    return b * ainv


def XformScale(scale, point=None):
    """A uniform scale by the factor, about the point (the origin when not given)."""
    centre = Point3d.Origin if point is None else _need_pt(point, "XformScale")
    return Transform.Scale(centre, float(scale))


def XformShear(plane, x, y, z):
    """The shear in the plane's coordinates: its X, Y and Z axes go to the vectors x, y and z (given in the plane's coordinates)."""
    return Transform.Shear(_need_plane(plane, "XformShear"), _need_vec(x, "XformShear"), _need_vec(y, "XformShear"),
                           _need_vec(z, "XformShear"))


def XformTranslation(vector):
    """The move by the vector."""
    return Transform.Translation(_need_vec(vector, "XformTranslation"))


def XformWorldToCPlane(point, plane):
    """The world point written in the plane's coordinates (u, v, w)."""
    pl = _need_plane(plane, "XformWorldToCPlane")
    d = _need_pt(point, "XformWorldToCPlane") - pl.Origin
    return Point3d(d * pl.XAxis, d * pl.YAxis, d * pl.ZAxis)


def XformZero():
    """The zero matrix (every entry 0)."""
    return Transform()
