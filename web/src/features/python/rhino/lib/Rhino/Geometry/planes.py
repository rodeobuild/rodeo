"""Plane: a point and two axes at right angles (X and Y) with a normal (Z, also Normal). A plane goes to infinity both ways."""

import math as _math

from ._base import UNSET, ZERO_TOL, Const, cross, dot, is_valid_double, norm
from .points import Point2d, Point3d
from .vectors import Vector3d, _unit_tuple


class PlaneFitResult(object):
    """What Plane.FitPlaneToPoints reports: Success (0) or Failure (1)."""

    Success = 0
    Failure = 1


def _vec(t):
    return Vector3d(t[0], t[1], t[2])


def _tup(v):
    """A point or vector (or a sequence of 3 numbers) as a tuple of floats."""
    if hasattr(v, "X"):
        return (float(v.X), float(v.Y), float(v.Z))
    return (float(v[0]), float(v[1]), float(v[2]))


class Plane(object):
    """A plane: Origin, and the axes XAxis, YAxis and ZAxis (ZAxis is also Normal). X, Y and Z are kept at right angles."""

    def __init__(self, *args):
        if not args:
            self.Origin = Point3d(0.0, 0.0, 0.0)
            self.XAxis = Vector3d(1.0, 0.0, 0.0)
            self.YAxis = Vector3d(0.0, 1.0, 0.0)
            self.ZAxis = Vector3d(0.0, 0.0, 1.0)
        elif len(args) == 1 and isinstance(args[0], Plane):
            p = args[0]
            self.Origin, self.XAxis, self.YAxis, self.ZAxis = Point3d(p.Origin), Vector3d(p.XAxis), Vector3d(p.YAxis), Vector3d(p.ZAxis)
        elif len(args) == 2:
            self._from_normal(args[0], args[1])
        elif len(args) == 3 and any(isinstance(a, Vector3d) for a in args[1:]):
            self._from_axes(args[0], args[1], args[2])
        elif len(args) == 3:
            self._from_points(args[0], args[1], args[2])
        elif len(args) == 4:
            a, b, c, d = (float(v) for v in args)
            length = _math.sqrt(a * a + b * b + c * c)
            if length <= ZERO_TOL:
                self._set_unset()
                return
            n = (a / length, b / length, c / length)
            o = (-d / length * n[0], -d / length * n[1], -d / length * n[2])
            self._from_normal(Point3d(*o), Vector3d(*n))
        else:
            raise TypeError("Plane takes (), (origin, normal), (origin, xaxis, yaxis), (p1, p2, p3) or (a, b, c, d)")

    def _set_unset(self):
        self.Origin = Point3d(UNSET, UNSET, UNSET)
        self.XAxis = Vector3d(UNSET, UNSET, UNSET)
        self.YAxis = Vector3d(UNSET, UNSET, UNSET)
        self.ZAxis = Vector3d(UNSET, UNSET, UNSET)

    def _frame(self, origin, x, y):
        """Sets the frame from an origin and two axes: X is taken as it is (unitized), Y made at right angles to it."""
        ux = _unit_tuple(_vec(x))
        if ux is None:
            self._set_unset()
            return
        yy = _tup(_vec(y))
        d = dot(yy, ux)
        yy = (yy[0] - d * ux[0], yy[1] - d * ux[1], yy[2] - d * ux[2])
        uy = _unit_tuple(_vec(yy))
        if uy is None:
            self._set_unset()
            return
        uz = cross(ux, uy)
        self.Origin = Point3d(*origin)
        self.XAxis = _vec(ux)
        self.YAxis = _vec(uy)
        self.ZAxis = _vec(uz)

    def _from_normal(self, origin, normal):
        n = _unit_tuple(_vec(_tup(normal)))
        if n is None:
            self._set_unset()
            self.Origin = Point3d(*_tup(origin))
            return
        # the X axis is taken from the world Y axis (or Z when the normal is along Y), so that a normal of Z gives WorldXY
        ref = (0.0, 1.0, 0.0)
        if abs(dot(n, ref)) > 1.0 - 1e-12:
            ref = (0.0, 0.0, 1.0)
        x = cross(ref, n)
        self._frame(_tup(origin), _vec(x), _vec(cross(n, x)))

    def _from_axes(self, origin, xaxis, yaxis):
        self._frame(_tup(origin), xaxis, yaxis)

    def _from_points(self, p1, p2, p3):
        a, b, c = _tup(p1), _tup(p2), _tup(p3)
        x = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
        y = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
        if norm(cross(x, y)) <= ZERO_TOL:
            self._set_unset()
            self.Origin = Point3d(*a)
            return
        self._frame(a, _vec(x), _vec(y))

    # ---- the named planes --------------------------------------------------------------------

    @staticmethod
    def _named(origin, x, y):
        p = Plane()
        p.Origin = Point3d(*origin)
        p.XAxis = Vector3d(*x)
        p.YAxis = Vector3d(*y)
        p.ZAxis = Vector3d(*cross(x, y))
        return p

    WorldXY = Const(lambda: Plane._named((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)))
    WorldYZ = Const(lambda: Plane._named((0.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)))
    WorldZX = Const(lambda: Plane._named((0.0, 0.0, 0.0), (0.0, 0.0, 1.0), (1.0, 0.0, 0.0)))
    Unset = Const(lambda: _unset_plane())

    # ---- members -----------------------------------------------------------------------------

    @property
    def Normal(self):
        return self.ZAxis

    @property
    def IsValid(self):
        o = _tup(self.Origin)
        x, y, z = _tup(self.XAxis), _tup(self.YAxis), _tup(self.ZAxis)
        if not all(is_valid_double(v) for v in o + x + y + z):
            return False
        if abs(norm(x) - 1.0) > 1e-9 or abs(norm(y) - 1.0) > 1e-9 or abs(norm(z) - 1.0) > 1e-9:
            return False
        return abs(dot(x, y)) <= 1e-9 and abs(dot(x, z)) <= 1e-9 and abs(dot(y, z)) <= 1e-9

    def PointAt(self, u, v, w=0.0):
        """The point at (u, v, w) in the plane's own axes."""
        o, x, y, z = _tup(self.Origin), _tup(self.XAxis), _tup(self.YAxis), _tup(self.ZAxis)
        return Point3d(o[0] + u * x[0] + v * y[0] + w * z[0],
                       o[1] + u * x[1] + v * y[1] + w * z[1],
                       o[2] + u * x[2] + v * y[2] + w * z[2])

    def ClosestPoint(self, point):
        """The point on the plane nearest to point."""
        o, n = _tup(self.Origin), _tup(self.ZAxis)
        p = _tup(point)
        d = dot((p[0] - o[0], p[1] - o[1], p[2] - o[2]), n)
        return Point3d(p[0] - d * n[0], p[1] - d * n[1], p[2] - d * n[2])

    def ClosestParameter(self, point):
        """(True, u, v): the in-plane coordinates of the point's nearest point on the plane."""
        o, x, y = _tup(self.Origin), _tup(self.XAxis), _tup(self.YAxis)
        d = (_tup(point)[0] - o[0], _tup(point)[1] - o[1], _tup(point)[2] - o[2])
        return True, dot(d, x), dot(d, y)

    def DistanceTo(self, point):
        """The distance from the point to the plane (never negative)."""
        o, n = _tup(self.Origin), _tup(self.ZAxis)
        p = _tup(point)
        return abs(dot((p[0] - o[0], p[1] - o[1], p[2] - o[2]), n))

    def Rotate(self, angle_radians, axis, centre=None):
        """Turns the plane about an axis through centre (the plane's own origin when not given), in place."""
        from .transform import Transform

        if axis.Length <= 1e-12:
            return False
        c = Point3d(self.Origin) if centre is None else centre
        xf = Transform.Rotation(angle_radians, axis, c)
        self.Transform(xf)
        return True

    def Translate(self, vector):
        """Moves the origin by a vector, in place."""
        self.Origin = Point3d(self.Origin.X + vector.X, self.Origin.Y + vector.Y, self.Origin.Z + vector.Z)
        return True

    def Transform(self, xform):
        """Moves the plane by a transformation, in place. The axes are transformed as vectors and unitized."""
        self.Origin = Point3d(*xform._point(*_tup(self.Origin)))
        x = xform._vector(*_tup(self.XAxis))
        y = xform._vector(*_tup(self.YAxis))
        z = xform._vector(*_tup(self.ZAxis))
        self.XAxis, self.YAxis, self.ZAxis = _vec(x), _vec(y), _vec(z)
        return True

    def Flip(self):
        """Reverses the normal in place by swapping the X and Y axes."""
        self.XAxis, self.YAxis = self.YAxis, self.XAxis
        self.ZAxis = Vector3d(-self.ZAxis.X, -self.ZAxis.Y, -self.ZAxis.Z)
        return True

    def GetPlaneEquation(self):
        """(A, B, C, D) for the plane's equation Ax + By + Cz + D = 0, with (A, B, C) the normal."""
        n = _tup(self.ZAxis)
        o = _tup(self.Origin)
        return n[0], n[1], n[2], -dot(n, o)

    def RemapToPlaneSpace(self, point):
        """(True, Point2d): the point's (u, v) on the plane (its nearest point on the plane, in the plane's axes)."""
        ok, u, v = self.ClosestParameter(point)
        return ok, Point2d(u, v)

    @staticmethod
    def FitPlaneToPoints(points):
        """(result, plane): a plane through the average point of the points, with its normal along the least spread.

        Failure (and an unset plane) for fewer than three points, or points that do not spread over a plane.
        """
        pts = [_tup(p) for p in points]
        if len(pts) < 3:
            return PlaneFitResult.Failure, Plane.Unset
        n = float(len(pts))
        c = [sum(p[i] for p in pts) / n for i in range(3)]
        cov = [[0.0] * 3 for _ in range(3)]
        for p in pts:
            d = [p[i] - c[i] for i in range(3)]
            for i in range(3):
                for j in range(3):
                    cov[i][j] += d[i] * d[j] / n
        vals, vecs = _jacobi3(cov)
        order = sorted(range(3), key=lambda i: vals[i], reverse=True)
        big, mid, small = vals[order[0]], vals[order[1]], vals[order[2]]
        if big <= ZERO_TOL or mid <= 1e-12 * big:
            return PlaneFitResult.Failure, Plane.Unset
        x = [vecs[k][order[0]] for k in range(3)]
        normal = [vecs[k][order[2]] for k in range(3)]
        p = Plane()
        p._frame(tuple(c), _vec(x), _vec(cross(normal, x)))
        if not p.IsValid:
            return PlaneFitResult.Failure, Plane.Unset
        return PlaneFitResult.Success, p

    def ToString(self):
        return repr(self)

    def __repr__(self):
        return "Origin=%r X=%r Y=%r Z=%r" % (self.Origin, self.XAxis, self.YAxis, self.ZAxis)

    def __eq__(self, other):
        return isinstance(other, Plane) and (self.Origin, self.XAxis, self.YAxis, self.ZAxis) == (
            other.Origin, other.XAxis, other.YAxis, other.ZAxis)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash(repr(self))


def _unset_plane():
    p = Plane.__new__(Plane)
    p._set_unset()
    return p


def _jacobi3(a):
    """The eigenvalues and eigenvectors (as the columns of a matrix) of a symmetric 3 by 3 matrix, by Jacobi rotations."""
    m = [list(map(float, row)) for row in a]
    v = [[1.0 if r == c else 0.0 for c in range(3)] for r in range(3)]
    for _ in range(60):
        off = m[0][1] ** 2 + m[0][2] ** 2 + m[1][2] ** 2
        if off <= 1e-300:
            break
        for p, q in ((0, 1), (0, 2), (1, 2)):
            if m[p][q] == 0.0:
                continue
            theta = (m[q][q] - m[p][p]) / (2.0 * m[p][q])
            t = (1.0 if theta >= 0 else -1.0) / (abs(theta) + _math.sqrt(theta * theta + 1.0))
            c = 1.0 / _math.sqrt(t * t + 1.0)
            s = t * c
            for k in range(3):
                mkp, mkq = m[k][p], m[k][q]
                m[k][p], m[k][q] = c * mkp - s * mkq, s * mkp + c * mkq
            for k in range(3):
                mpk, mqk = m[p][k], m[q][k]
                m[p][k], m[q][k] = c * mpk - s * mqk, s * mpk + c * mqk
            for k in range(3):
                vkp, vkq = v[k][p], v[k][q]
                v[k][p], v[k][q] = c * vkp - s * vkq, s * vkp + c * vkq
    return [m[i][i] for i in range(3)], v
