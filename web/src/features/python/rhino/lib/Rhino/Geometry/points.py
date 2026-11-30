"""Point2d, Point3d, Point3f and Point4d: locations. Subtracting two points gives a Vector3d, adding one to a point gives a point."""

import math as _math

from ._base import UNSET, Coords, Const, is_valid_double
from .vectors import Vector2d, Vector3d


class Point2d(Coords):
    """A 2D point with X and Y."""

    _names = ("X", "Y")
    _defaults = (0.0, 0.0)

    Origin = Const(lambda: Point2d(0.0, 0.0))
    Unset = Const(lambda: Point2d(UNSET, UNSET))

    @property
    def IsValid(self):
        return is_valid_double(self.X) and is_valid_double(self.Y)

    def DistanceTo(self, other):
        return _math.hypot(self.X - other.X, self.Y - other.Y)

    def DistanceToSquared(self, other):
        dx, dy = self.X - other.X, self.Y - other.Y
        return dx * dx + dy * dy

    def EpsilonEquals(self, other, epsilon):
        """True when each coordinate is within epsilon of the other point's."""
        return abs(self.X - other.X) <= epsilon and abs(self.Y - other.Y) <= epsilon

    def __add__(self, other):
        if isinstance(other, Vector2d):
            return Point2d(self.X + other.X, self.Y + other.Y)
        return NotImplemented

    def __sub__(self, other):
        if isinstance(other, Point2d):
            return Vector2d(self.X - other.X, self.Y - other.Y)
        if isinstance(other, Vector2d):
            return Point2d(self.X - other.X, self.Y - other.Y)
        return NotImplemented

    def __mul__(self, other):
        if isinstance(other, (int, float)):
            return Point2d(self.X * other, self.Y * other)
        return NotImplemented

    __rmul__ = __mul__


class Point3d(Coords):
    """A 3D point with X, Y and Z. The points of RhinoCommon, with its operators and its static helpers."""

    Origin = Const(lambda: Point3d(0.0, 0.0, 0.0))
    Unset = Const(lambda: Point3d(UNSET, UNSET, UNSET))

    @property
    def IsValid(self):
        return is_valid_double(self.X) and is_valid_double(self.Y) and is_valid_double(self.Z)

    @property
    def MaximumCoordinate(self):
        """The largest of X, Y and Z."""
        return max(self.X, self.Y, self.Z)

    @property
    def MinimumCoordinate(self):
        """The smallest of X, Y and Z."""
        return min(self.X, self.Y, self.Z)

    def DistanceTo(self, other):
        return _math.dist(self._vals(), other._vals())

    def DistanceToSquared(self, other):
        dx, dy, dz = self.X - other.X, self.Y - other.Y, self.Z - other.Z
        return dx * dx + dy * dy + dz * dz

    def EpsilonEquals(self, other, epsilon):
        """True when each coordinate is within epsilon of the other point's (exact equality is ==)."""
        return all(abs(a - b) <= epsilon for a, b in zip(self._vals(), other._vals()))

    def Transform(self, xform):
        """Moves the point by a transformation, in place."""
        self.X, self.Y, self.Z = xform._point(self.X, self.Y, self.Z)

    def __add__(self, other):
        if isinstance(other, Vector3d):
            return Point3d(self.X + other.X, self.Y + other.Y, self.Z + other.Z)
        return NotImplemented

    __radd__ = __add__

    def __sub__(self, other):
        if isinstance(other, Point3d):
            return Vector3d(self.X - other.X, self.Y - other.Y, self.Z - other.Z)
        if isinstance(other, Vector3d):
            return Point3d(self.X - other.X, self.Y - other.Y, self.Z - other.Z)
        return NotImplemented

    def __mul__(self, other):
        if isinstance(other, (int, float)):
            return Point3d(self.X * other, self.Y * other, self.Z * other)
        return NotImplemented

    __rmul__ = __mul__

    def __truediv__(self, other):
        if not isinstance(other, (int, float)):
            return NotImplemented
        return Point3d(self.X / other, self.Y / other, self.Z / other)

    @staticmethod
    def Add(a, b):
        """Add(point, vector) is a point; Add(point, point) is not defined and fails."""
        return a + b

    @staticmethod
    def Subtract(a, b):
        """Subtract(point, point) is the vector from b to a; Subtract(point, vector) is a point."""
        return a - b

    @staticmethod
    def Multiply(a, b):
        return a * b

    @staticmethod
    def Divide(a, b):
        return a / b

    @staticmethod
    def Interpolate(a, b, t):
        """The point a moved the fraction t of the way to b (t = 0 is a, t = 1 is b)."""
        return Point3d(a.X + (b.X - a.X) * t, a.Y + (b.Y - a.Y) * t, a.Z + (b.Z - a.Z) * t)

    @staticmethod
    def CullDuplicates(points, tolerance):
        """The points with any that lie within tolerance of an earlier point taken out. The first of each group stays."""
        kept = []
        for p in points:
            q = Point3d(p)
            if all(q.DistanceTo(k) > tolerance for k in kept):
                kept.append(q)
        return kept

    @staticmethod
    def SortAndCullPointList(points, tolerance):
        """The points sorted by X, then Y, then Z, with near duplicates taken out (see CullDuplicates)."""
        ordered = sorted((Point3d(p) for p in points), key=lambda p: (p.X, p.Y, p.Z))
        kept = []
        for p in ordered:
            if not kept or kept[-1].DistanceTo(p) > tolerance:
                kept.append(p)
        return kept


class Point3f(Point3d):
    """A 3D point of single precision in RhinoCommon. Here the same as Point3d."""


class Point4d(Coords):
    """A point with X, Y, Z and W (a homogeneous point). Only the basics are here."""

    _names = ("X", "Y", "Z", "W")
    _defaults = (0.0, 0.0, 0.0, 0.0)

    Origin = Const(lambda: Point4d(0.0, 0.0, 0.0, 0.0))
    Unset = Const(lambda: Point4d(UNSET, UNSET, UNSET, UNSET))

    @property
    def IsValid(self):
        return all(is_valid_double(v) for v in self._vals())
