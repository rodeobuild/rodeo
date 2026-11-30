"""Transform: a 4 by 4 matrix that moves points and vectors (rotations, moves, scales, mirrors, projections, shears).

M[row, col] is row-major as RhinoCommon has it. A point (x, y, z) is taken as the column (x, y, z, 1): a translation
lives in the last column. Matrix product a * b applies b first, then a.
"""

import math as _math

from ._base import SQRT_EPSILON, UNSET, ZERO_TOL, Const, clamp, cross, dot, fmt, is_valid_double, norm
from .points import Point3d
from .vectors import Vector3d


def _xyz(v):
    """A 3-number value (Point3d, Vector3d, a plane's axis, or a sequence of 3 numbers) as a tuple of floats."""
    if hasattr(v, "X") and hasattr(v, "Y"):
        return (float(v.X), float(v.Y), float(getattr(v, "Z", 0.0)))
    vals = list(v)
    if len(vals) != 3:
        raise TypeError("expected three numbers, got %d" % len(vals))
    return (float(vals[0]), float(vals[1]), float(vals[2]))


def _identity():
    return [[1.0 if r == c else 0.0 for c in range(4)] for r in range(4)]


def _frame(plane):
    """The 4 by 4 matrix of a plane: its X, Y and Z axes are the first three columns, its origin the fourth."""
    x, y, z = _xyz(plane.XAxis), _xyz(plane.YAxis), _xyz(plane.ZAxis)
    o = _xyz(plane.Origin)
    return [[x[0], y[0], z[0], o[0]], [x[1], y[1], z[1], o[1]], [x[2], y[2], z[2], o[2]], [0.0, 0.0, 0.0, 1.0]]


def _mul(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)] for r in range(4)]


def _rigid_inverse(m):
    """The inverse of a matrix whose upper 3 by 3 part is a rotation (a frame's matrix, not a scale)."""
    r = [[m[c][r] for c in range(3)] for r in range(3)]
    o = [m[0][3], m[1][3], m[2][3]]
    t = [-sum(r[i][k] * o[k] for k in range(3)) for i in range(3)]
    return [[r[0][0], r[0][1], r[0][2], t[0]], [r[1][0], r[1][1], r[1][2], t[1]],
            [r[2][0], r[2][1], r[2][2], t[2]], [0.0, 0.0, 0.0, 1.0]]


def _inverse(m):
    """The inverse of a 4 by 4 matrix by Gauss-Jordan elimination with partial pivoting, or None when singular."""
    a = [list(map(float, row)) + [1.0 if r == c else 0.0 for c in range(4)] for r, row in enumerate(m)]
    for col in range(4):
        piv = max(range(col, 4), key=lambda r: abs(a[r][col]))
        if abs(a[piv][col]) <= 1e-300:
            return None
        a[col], a[piv] = a[piv], a[col]
        p = a[col][col]
        a[col] = [v / p for v in a[col]]
        for r in range(4):
            if r != col and a[r][col] != 0.0:
                f = a[r][col]
                a[r] = [a[r][k] - f * a[col][k] for k in range(8)]
    return [row[4:] for row in a]


def _det(m):
    """The determinant of a 4 by 4 matrix by elimination."""
    a = [list(map(float, row)) for row in m]
    det = 1.0
    for col in range(4):
        piv = max(range(col, 4), key=lambda r: abs(a[r][col]))
        if a[piv][col] == 0.0:
            return 0.0
        if piv != col:
            a[col], a[piv] = a[piv], a[col]
            det = -det
        det *= a[col][col]
        for r in range(col + 1, 4):
            f = a[r][col] / a[col][col]
            a[r] = [a[r][k] - f * a[col][k] for k in range(4)]
    return det


def _rotation_matrix(angle, axis, centre):
    """A rotation by angle (radians) about an axis through centre, as a 4 by 4 matrix."""
    n = norm(axis)
    if n <= ZERO_TOL:
        raise ValueError("the rotation axis is zero")
    a = (axis[0] / n, axis[1] / n, axis[2] / n)
    return _rotation_sc(_math.sin(angle), _math.cos(angle), a, centre)


def _rotation_sc(s, c, a, centre):
    """A rotation from its sine and cosine about the unit axis a through centre."""
    r = [
        [c + (1 - c) * a[0] * a[0], (1 - c) * a[0] * a[1] - s * a[2], (1 - c) * a[0] * a[2] + s * a[1]],
        [(1 - c) * a[1] * a[0] + s * a[2], c + (1 - c) * a[1] * a[1], (1 - c) * a[1] * a[2] - s * a[0]],
        [(1 - c) * a[2] * a[0] - s * a[1], (1 - c) * a[2] * a[1] + s * a[0], c + (1 - c) * a[2] * a[2]],
    ]
    t = [centre[i] - sum(r[i][k] * centre[k] for k in range(3)) for i in range(3)]
    return [[r[0][0], r[0][1], r[0][2], t[0]], [r[1][0], r[1][1], r[1][2], t[1]],
            [r[2][0], r[2][1], r[2][2], t[2]], [0.0, 0.0, 0.0, 1.0]]


def _from_matrix(m):
    t = Transform()
    t._m = [list(map(float, row)) for row in m]
    return t


class Transform(object):
    """A 4 by 4 transformation. Transform() is all zeros; Transform(d) has d on the diagonal (and 1 in the corner)."""

    def __init__(self, diagonal=None):
        if diagonal is None:
            self._m = [[0.0] * 4 for _ in range(4)]
        elif isinstance(diagonal, Transform):
            self._m = [list(row) for row in diagonal._m]
        else:
            d = float(diagonal)
            self._m = [[d if (r == c and r < 3) else (1.0 if (r == 3 and c == 3) else 0.0) for c in range(4)] for r in range(4)]

    Identity = Const(lambda: _from_matrix(_identity()))
    ZeroTransformation = Const(lambda: Transform())
    Unset = Const(lambda: _from_matrix([[UNSET] * 4 for _ in range(4)]))

    # ---- the entries -------------------------------------------------------------------------

    def __getitem__(self, key):
        r, c = key
        return self._m[r][c]

    def __setitem__(self, key, value):
        r, c = key
        self._m[r][c] = float(value)

    def _entry(name_r, name_c):
        def get(self):
            return self._m[name_r][name_c]

        def set_(self, v):
            self._m[name_r][name_c] = float(v)

        return property(get, set_)

    M00 = _entry(0, 0)
    M01 = _entry(0, 1)
    M02 = _entry(0, 2)
    M03 = _entry(0, 3)
    M10 = _entry(1, 0)
    M11 = _entry(1, 1)
    M12 = _entry(1, 2)
    M13 = _entry(1, 3)
    M20 = _entry(2, 0)
    M21 = _entry(2, 1)
    M22 = _entry(2, 2)
    M23 = _entry(2, 3)
    M30 = _entry(3, 0)
    M31 = _entry(3, 1)
    M32 = _entry(3, 2)
    M33 = _entry(3, 3)
    del _entry

    @property
    def Determinant(self):
        return _det(self._m)

    @property
    def IsIdentity(self):
        ident = _identity()
        return all(abs(self._m[r][c] - ident[r][c]) <= ZERO_TOL for r in range(4) for c in range(4))

    @property
    def IsValid(self):
        return all(is_valid_double(self._m[r][c]) for r in range(4) for c in range(4))

    def EpsilonEquals(self, other, epsilon):
        return all(abs(self._m[r][c] - other._m[r][c]) <= epsilon for r in range(4) for c in range(4))

    def __eq__(self, other):
        return isinstance(other, Transform) and self._m == other._m

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash(tuple(tuple(r) for r in self._m))

    def __repr__(self):
        return "\n".join(",".join(fmt(v) for v in row) for row in self._m)

    def ToString(self):
        return repr(self)

    def Transpose(self):
        """A new transform, the transpose of this one (this one is not changed)."""
        return _from_matrix([[self._m[c][r] for c in range(4)] for r in range(4)])

    def TryGetInverse(self):
        """(True, inverse) when the matrix can be inverted, else (False, None)."""
        inv = _inverse(self._m)
        if inv is None:
            return False, None
        return True, _from_matrix(inv)

    # ---- applying to points and vectors --------------------------------------------------------

    def _point(self, x, y, z):
        m = self._m
        px = m[0][0] * x + m[0][1] * y + m[0][2] * z + m[0][3]
        py = m[1][0] * x + m[1][1] * y + m[1][2] * z + m[1][3]
        pz = m[2][0] * x + m[2][1] * y + m[2][2] * z + m[2][3]
        w = m[3][0] * x + m[3][1] * y + m[3][2] * z + m[3][3]
        if w != 1.0 and w != 0.0:
            return px / w, py / w, pz / w
        return px, py, pz

    def _vector(self, x, y, z):
        m = self._m
        return (m[0][0] * x + m[0][1] * y + m[0][2] * z,
                m[1][0] * x + m[1][1] * y + m[1][2] * z,
                m[2][0] * x + m[2][1] * y + m[2][2] * z)

    def __mul__(self, other):
        if isinstance(other, Transform):
            return _from_matrix(_mul(self._m, other._m))
        if isinstance(other, Point3d):
            return Point3d(*self._point(other.X, other.Y, other.Z))
        if isinstance(other, Vector3d):
            return Vector3d(*self._vector(other.X, other.Y, other.Z))
        return NotImplemented

    # ---- constructors -----------------------------------------------------------------------

    @staticmethod
    def Translation(*args):
        """Translation(vector) or Translation(dx, dy, dz)."""
        if len(args) == 1:
            dx, dy, dz = _xyz(args[0])
        elif len(args) == 3:
            dx, dy, dz = float(args[0]), float(args[1]), float(args[2])
        else:
            raise TypeError("Translation takes a vector or dx, dy, dz")
        t = _identity()
        t[0][3], t[1][3], t[2][3] = dx, dy, dz
        return _from_matrix(t)

    @staticmethod
    def Rotation(*args):
        """Rotation(angle, axis, centre), Rotation(sin, cos, axis, centre), Rotation(angle, centre) about the world Z axis,
        or Rotation(start, end, centre): the smallest turn that takes the start direction to the end direction.
        """
        if len(args) == 4:
            s, c = float(args[0]), float(args[1])
            n = norm(_xyz(args[2]))
            if n <= ZERO_TOL:
                raise ValueError("the rotation axis is zero")
            a = tuple(v / n for v in _xyz(args[2]))
            return _from_matrix(_rotation_sc(s, c, a, _xyz(args[3])))
        if len(args) == 3 and isinstance(args[0], (int, float)):
            return _from_matrix(_rotation_matrix(float(args[0]), _xyz(args[1]), _xyz(args[2])))
        if len(args) == 3:
            return _from_matrix(_turn(_xyz(args[0]), _xyz(args[1]), _xyz(args[2])))
        if len(args) == 2:
            return _from_matrix(_rotation_matrix(float(args[0]), (0.0, 0.0, 1.0), _xyz(args[1])))
        raise TypeError("Rotation takes (angle, axis, centre), (sin, cos, axis, centre), (angle, centre) or (start, end, centre)")

    @staticmethod
    def Scale(*args):
        """Scale(centre, factor): a uniform scale about a point. Scale(plane, x, y, z): a scale along a plane's axes."""
        if len(args) == 2:
            c = _xyz(args[0])
            f = float(args[1])
            m = _identity()
            for i in range(3):
                m[i][i] = f
                m[i][3] = c[i] * (1.0 - f)
            return _from_matrix(m)
        if len(args) == 4:
            plane, x, y, z = args
            f = _frame(plane)
            s = _identity()
            s[0][0], s[1][1], s[2][2] = float(x), float(y), float(z)
            return _from_matrix(_mul(_mul(f, s), _rigid_inverse(f)))
        raise TypeError("Scale takes (centre, factor) or (plane, x, y, z)")

    @staticmethod
    def Mirror(*args):
        """Mirror(point, normal): mirror in the plane through point with this normal. Mirror(plane): in that plane."""
        if len(args) == 1:
            plane = args[0]
            point, normal = _xyz(plane.Origin), _xyz(plane.ZAxis)
        elif len(args) == 2:
            point, normal = _xyz(args[0]), _xyz(args[1])
        else:
            raise TypeError("Mirror takes (point, normal) or (plane)")
        n = norm(normal)
        if n <= ZERO_TOL:
            raise ValueError("the mirror normal is zero")
        u = [v / n for v in normal]
        od = dot(point, u)
        m = _identity()
        for r in range(3):
            for c in range(3):
                m[r][c] = (1.0 if r == c else 0.0) - 2.0 * u[r] * u[c]
            m[r][3] = 2.0 * od * u[r]
        return _from_matrix(m)

    @staticmethod
    def PlaneToPlane(a, b):
        """The transform that moves plane a onto plane b: a point at a's origin, in a's coordinates, lands at the same place in b."""
        return _from_matrix(_mul(_frame(b), _rigid_inverse(_frame(a))))

    @staticmethod
    def ChangeBasis(a, b):
        """The transform from coordinates in plane a to coordinates in plane b."""
        return _from_matrix(_mul(_rigid_inverse(_frame(b)), _frame(a)))

    @staticmethod
    def PlanarProjection(plane):
        """The transform that projects points at right angles onto the plane."""
        n = _xyz(plane.ZAxis)
        o = _xyz(plane.Origin)
        od = dot(o, n)
        m = _identity()
        for r in range(3):
            for c in range(3):
                m[r][c] = (1.0 if r == c else 0.0) - n[r] * n[c]
            m[r][3] = od * n[r]
        return _from_matrix(m)

    @staticmethod
    def Shear(plane, x, y, z):
        """The shear in a plane's coordinates: the plane's X, Y and Z axes go to x, y and z (given in plane coordinates)."""
        s = _identity()
        for r in range(3):
            s[r][0], s[r][1], s[r][2] = _xyz(x)[r], _xyz(y)[r], _xyz(z)[r]
        f = _frame(plane)
        return _from_matrix(_mul(_mul(f, s), _rigid_inverse(f)))

    @staticmethod
    def Multiply(a, b):
        return a * b


def _turn(start, end, centre):
    """The smallest rotation about centre that takes the direction start to the direction end."""
    us = _unit_or(start)
    ue = _unit_or(end)
    if us is None or ue is None:
        raise ValueError("a rotation needs two directions that are not zero")
    c = cross(us, ue)
    n = norm(c)
    if n <= SQRT_EPSILON:
        if dot(us, ue) > 0:
            return _identity()
        # opposite directions: turn half a circle about any axis at right angles to start
        helper = (1.0, 0.0, 0.0) if abs(us[0]) < 0.9 else (0.0, 1.0, 0.0)
        axis = cross(us, helper)
        return _rotation_matrix(_math.pi, axis, centre)
    ang = _math.acos(clamp(dot(us, ue), -1.0, 1.0))
    return _rotation_matrix(ang, c, centre)


def _unit_or(v):
    n = norm(v)
    if n <= ZERO_TOL:
        return None
    return (v[0] / n, v[1] / n, v[2] / n)


