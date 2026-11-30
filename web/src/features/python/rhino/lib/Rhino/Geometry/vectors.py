"""Vector2d, Vector3d and Vector3f: directions with a length. Vector3f is Vector3d here (Python floats, not single precision)."""

import math as _math

from ._base import ANGLE_TOL, UNSET, ZERO_TOL, Coords, Const, angle_between, cross, dot, is_valid_double, norm


class Vector2d(Coords):
    """A 2D vector with X and Y."""

    _names = ("X", "Y")
    _defaults = (0.0, 0.0)

    XAxis = Const(lambda: Vector2d(1.0, 0.0))
    YAxis = Const(lambda: Vector2d(0.0, 1.0))
    Zero = Const(lambda: Vector2d(0.0, 0.0))
    Unset = Const(lambda: Vector2d(UNSET, UNSET))

    @property
    def Length(self):
        return _math.hypot(self.X, self.Y)

    @property
    def SquareLength(self):
        return self.X * self.X + self.Y * self.Y

    @property
    def IsZero(self):
        return self.X == 0.0 and self.Y == 0.0

    @property
    def IsValid(self):
        return is_valid_double(self.X) and is_valid_double(self.Y)

    def Unitize(self):
        """Scales to length 1 in place. False (and no change) for a zero or invalid vector."""
        n = self.Length
        if n <= ZERO_TOL or not self.IsValid:
            return False
        self.X, self.Y = self.X / n, self.Y / n
        return True

    def Reverse(self):
        self.X, self.Y = -self.X, -self.Y

    def Rotate(self, angle_radians):
        """Turns the vector anticlockwise by the angle, in place."""
        c, s = _math.cos(angle_radians), _math.sin(angle_radians)
        self.X, self.Y = c * self.X - s * self.Y, s * self.X + c * self.Y
        return True

    def __add__(self, other):
        if not isinstance(other, Vector2d):
            return NotImplemented
        return Vector2d(self.X + other.X, self.Y + other.Y)

    def __sub__(self, other):
        if not isinstance(other, Vector2d):
            return NotImplemented
        return Vector2d(self.X - other.X, self.Y - other.Y)

    def __neg__(self):
        return Vector2d(-self.X, -self.Y)

    def __mul__(self, other):
        if isinstance(other, Vector2d):
            return self.X * other.X + self.Y * other.Y
        if isinstance(other, (int, float)):
            return Vector2d(self.X * other, self.Y * other)
        return NotImplemented

    __rmul__ = __mul__

    def __truediv__(self, other):
        if not isinstance(other, (int, float)):
            return NotImplemented
        return Vector2d(self.X / other, self.Y / other)

    @staticmethod
    def Add(a, b):
        return a + b

    @staticmethod
    def Subtract(a, b):
        return a - b

    @staticmethod
    def Multiply(a, b):
        return a * b

    @staticmethod
    def Divide(a, b):
        return a / b


class Vector3d(Coords):
    """A 3D vector with X, Y and Z. Length, unitizing and the angle and product operations are as RhinoCommon has them."""

    XAxis = Const(lambda: Vector3d(1.0, 0.0, 0.0))
    YAxis = Const(lambda: Vector3d(0.0, 1.0, 0.0))
    ZAxis = Const(lambda: Vector3d(0.0, 0.0, 1.0))
    Zero = Const(lambda: Vector3d(0.0, 0.0, 0.0))
    Unset = Const(lambda: Vector3d(UNSET, UNSET, UNSET))

    @property
    def Length(self):
        return _math.sqrt(self.SquareLength)

    @property
    def SquareLength(self):
        return self.X * self.X + self.Y * self.Y + self.Z * self.Z

    @property
    def IsZero(self):
        """True when all three components are exactly 0."""
        return self.X == 0.0 and self.Y == 0.0 and self.Z == 0.0

    def IsTiny(self, tolerance=ZERO_TOL):
        """True when every component is within tolerance of 0."""
        return abs(self.X) <= tolerance and abs(self.Y) <= tolerance and abs(self.Z) <= tolerance

    @property
    def IsValid(self):
        return is_valid_double(self.X) and is_valid_double(self.Y) and is_valid_double(self.Z)

    @property
    def IsUnitVector(self):
        return abs(self.Length - 1.0) <= 1e-12

    def Unitize(self):
        """Scales to length 1 in place. False, and no change, for a zero or invalid vector."""
        n = self.Length
        if n <= ZERO_TOL or not self.IsValid:
            return False
        self.X, self.Y, self.Z = self.X / n, self.Y / n, self.Z / n
        return True

    def Reverse(self):
        """Turns the vector round in place."""
        self.X, self.Y, self.Z = -self.X, -self.Y, -self.Z

    def Rotate(self, angle_radians, axis):
        """Turns the vector about an axis through the origin, in place (right hand rule). False when the axis is zero."""
        a = _unit_tuple(axis)
        if a is None:
            return False
        v = self._vals()
        c, s = _math.cos(angle_radians), _math.sin(angle_radians)
        k = dot(a, v)
        kx = cross(a, v)
        out = [v[i] * c + kx[i] * s + a[i] * k * (1.0 - c) for i in range(3)]
        self.X, self.Y, self.Z = out[0], out[1], out[2]
        return True

    def EpsilonEquals(self, other, epsilon):
        """True when each component is within epsilon of the other vector's (exact equality is ==)."""
        return all(abs(a - b) <= epsilon for a, b in zip(self._vals(), other._vals()))

    def IsParallelTo(self, other, angle_tolerance=ANGLE_TOL):
        """1 when the two point the same way, -1 when they point opposite ways, 0 when they are not parallel (or one is zero)."""
        if self.Length <= ZERO_TOL or other.Length <= ZERO_TOL:
            return 0
        ang = angle_between(self._vals(), other._vals())
        if ang <= angle_tolerance:
            return 1
        if _math.pi - ang <= angle_tolerance:
            return -1
        return 0

    def IsPerpendicularTo(self, other, angle_tolerance=ANGLE_TOL):
        """True when the angle between the two is a right angle, within the angle tolerance."""
        if self.Length <= ZERO_TOL or other.Length <= ZERO_TOL:
            return False
        ang = angle_between(self._vals(), other._vals())
        return abs(ang - _math.pi / 2) <= angle_tolerance

    def PerpendicularTo(self, other):
        """The unit vector at a right angle to both this vector and other (the cross product, unitized).

        A zero vector when the two are parallel.
        """
        c = cross(self._vals(), other._vals())
        n = norm(c)
        if n <= ZERO_TOL:
            return Vector3d(0.0, 0.0, 0.0)
        return Vector3d(c[0] / n, c[1] / n, c[2] / n)

    def Transform(self, xform):
        """Applies a transformation to the vector in place (translation does not move a vector)."""
        x, y, z = xform._vector(self.X, self.Y, self.Z)
        self.X, self.Y, self.Z = x, y, z

    def __add__(self, other):
        from .points import Point3d

        if isinstance(other, Vector3d):
            return Vector3d(self.X + other.X, self.Y + other.Y, self.Z + other.Z)
        if isinstance(other, Point3d):
            return Point3d(self.X + other.X, self.Y + other.Y, self.Z + other.Z)
        return NotImplemented

    __radd__ = __add__

    def __sub__(self, other):
        if not isinstance(other, Vector3d):
            return NotImplemented
        return Vector3d(self.X - other.X, self.Y - other.Y, self.Z - other.Z)

    def __neg__(self):
        return Vector3d(-self.X, -self.Y, -self.Z)

    def __mul__(self, other):
        """A number scales the vector. Two vectors give their dot product, as Rhino's * does."""
        if isinstance(other, Vector3d):
            return dot(self._vals(), other._vals())
        if isinstance(other, (int, float)):
            return Vector3d(self.X * other, self.Y * other, self.Z * other)
        return NotImplemented

    def __rmul__(self, other):
        if isinstance(other, (int, float)):
            return Vector3d(self.X * other, self.Y * other, self.Z * other)
        return NotImplemented

    def __truediv__(self, other):
        if not isinstance(other, (int, float)):
            return NotImplemented
        return Vector3d(self.X / other, self.Y / other, self.Z / other)

    @staticmethod
    def Add(a, b):
        return a + b

    @staticmethod
    def Subtract(a, b):
        return a - b

    @staticmethod
    def Multiply(a, b):
        """Multiply(vector, number) and Multiply(number, vector) scale; Multiply(vector, vector) is the dot product."""
        return a * b

    @staticmethod
    def Divide(a, b):
        return a / b

    @staticmethod
    def CrossProduct(a, b):
        c = cross(a._vals(), b._vals())
        return Vector3d(c[0], c[1], c[2])

    @staticmethod
    def VectorAngle(a, b, plane=None):
        """The angle in radians between two vectors, 0 to pi. With a plane, the angle turned about the plane's normal, 0 to 2 pi."""
        va, vb = a._vals(), b._vals()
        if plane is None:
            return angle_between(va, vb)
        n = plane.ZAxis._vals()
        pa = _strip(va, n)
        pb = _strip(vb, n)
        ang = _math.atan2(dot(cross(pa, pb), n), dot(pa, pb))
        if ang < 0:
            ang += 2 * _math.pi
        return ang


class Vector3f(Vector3d):
    """A 3D vector of single precision in RhinoCommon. Here the same as Vector3d."""


def _unit_tuple(v):
    """The unit vector of v as a tuple, or None when v is zero."""
    t = v._vals()
    n = norm(t)
    if n <= ZERO_TOL:
        return None
    return (t[0] / n, t[1] / n, t[2] / n)


def _strip(v, n):
    """v with its component along the unit normal n taken away, as a tuple."""
    d = dot(v, n)
    return (v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2])

