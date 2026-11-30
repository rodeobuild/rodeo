"""Sphere, Cylinder, Cone, Torus and Quaternion: the value types only (fields and constructors, plus what they need to be valid)."""

import math as _math

from ._base import UNSET, ZERO_TOL, Const, fmt, is_valid_double
from .curves import Circle
from .planes import Plane
from .points import Point3d
from .vectors import Vector3d


class Sphere(object):
    """A sphere from a centre and a radius. Plane is the equatorial plane (its origin is the centre)."""

    def __init__(self, *args):
        if not args:
            self.Plane = Plane(Point3d(0.0, 0.0, 0.0), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))
            self.Radius = 0.0
        elif len(args) == 2 and isinstance(args[0], Plane):
            self.Plane = Plane(args[0])
            self.Radius = float(args[1])
        elif len(args) == 2:
            self.Plane = Plane(Point3d(args[0]), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))
            self.Radius = float(args[1])
        else:
            raise TypeError("Sphere takes (centre, radius) or (plane, radius)")

    @property
    def Center(self):
        return Point3d(self.Plane.Origin)

    @property
    def IsValid(self):
        return is_valid_double(self.Radius) and self.Radius > 0.0


class Cylinder(object):
    """A cylinder: the circle at its base, and its height along the circle's normal."""

    def __init__(self, circle, height):
        self.Circle = Circle(circle)
        self.Height = float(height)

    @property
    def BasePlane(self):
        return Plane(self.Circle.Plane)

    @property
    def Axis(self):
        return Vector3d(self.Circle.Plane.ZAxis)

    @property
    def IsValid(self):
        return self.Circle.IsValid and is_valid_double(self.Height) and self.Height > 0.0


class Cone(object):
    """A cone on a plane: the base is at the plane's origin, the apex Height along the plane's Z axis, with base Radius."""

    def __init__(self, plane, height, radius):
        self.Plane = Plane(plane)
        self.Height = float(height)
        self.Radius = float(radius)

    @property
    def Axis(self):
        return Vector3d(self.Plane.ZAxis)

    @property
    def IsValid(self):
        return self.Plane.IsValid and self.Height > 0.0 and self.Radius > 0.0


class Torus(object):
    """A torus: a circle of MajorRadius (the circle's radius) swept round, with a tube of MinorRadius."""

    def __init__(self, circle, minor_radius):
        self.Plane = Plane(circle.Plane)
        self.MajorRadius = float(circle.Radius)
        self.MinorRadius = float(minor_radius)

    @property
    def Center(self):
        return Point3d(self.Plane.Origin)

    @property
    def IsValid(self):
        return self.MajorRadius > 0.0 and self.MinorRadius > 0.0 and self.MinorRadius < self.MajorRadius


class Quaternion(object):
    """A quaternion (A + Bi + Cj + Dk). Quaternion() is the identity (1, 0, 0, 0)."""

    def __init__(self, *args):
        if not args:
            self.A, self.B, self.C, self.D = 1.0, 0.0, 0.0, 0.0
        elif len(args) == 1:
            q = args[0]
            self.A, self.B, self.C, self.D = float(q.A), float(q.B), float(q.C), float(q.D)
        elif len(args) == 4:
            self.A, self.B, self.C, self.D = (float(v) for v in args)
        else:
            raise TypeError("Quaternion takes (), (quaternion) or (a, b, c, d)")

    Identity = Const(lambda: Quaternion(1.0, 0.0, 0.0, 0.0))
    Zero = Const(lambda: Quaternion(0.0, 0.0, 0.0, 0.0))
    Unset = Const(lambda: Quaternion(UNSET, UNSET, UNSET, UNSET))

    @property
    def SquareLength(self):
        return self.A * self.A + self.B * self.B + self.C * self.C + self.D * self.D

    @property
    def Length(self):
        return _math.sqrt(self.SquareLength)

    @property
    def IsIdentity(self):
        return abs(self.A - 1.0) <= ZERO_TOL and abs(self.B) <= ZERO_TOL and abs(self.C) <= ZERO_TOL and abs(self.D) <= ZERO_TOL

    @property
    def IsValid(self):
        return all(is_valid_double(v) for v in (self.A, self.B, self.C, self.D))

    def Conjugate(self):
        return Quaternion(self.A, -self.B, -self.C, -self.D)

    def Unitize(self):
        n = self.Length
        if n <= ZERO_TOL or not self.IsValid:
            return False
        self.A, self.B, self.C, self.D = self.A / n, self.B / n, self.C / n, self.D / n
        return True

    def __add__(self, other):
        return Quaternion(self.A + other.A, self.B + other.B, self.C + other.C, self.D + other.D)

    def __sub__(self, other):
        return Quaternion(self.A - other.A, self.B - other.B, self.C - other.C, self.D - other.D)

    def __mul__(self, other):
        """A number scales; a quaternion multiplies by the Hamilton product."""
        if isinstance(other, Quaternion):
            a1, b1, c1, d1 = self.A, self.B, self.C, self.D
            a2, b2, c2, d2 = other.A, other.B, other.C, other.D
            return Quaternion(a1 * a2 - b1 * b2 - c1 * c2 - d1 * d2,
                              a1 * b2 + b1 * a2 + c1 * d2 - d1 * c2,
                              a1 * c2 - b1 * d2 + c1 * a2 + d1 * b2,
                              a1 * d2 + b1 * c2 - c1 * b2 + d1 * a2)
        if isinstance(other, (int, float)):
            return Quaternion(self.A * other, self.B * other, self.C * other, self.D * other)
        return NotImplemented

    def __eq__(self, other):
        return isinstance(other, Quaternion) and (self.A, self.B, self.C, self.D) == (other.A, other.B, other.C, other.D)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((self.A, self.B, self.C, self.D))

    def __repr__(self):
        return ",".join(fmt(v) for v in (self.A, self.B, self.C, self.D))

    def ToString(self):
        return repr(self)
