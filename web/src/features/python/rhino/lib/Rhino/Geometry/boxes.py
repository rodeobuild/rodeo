"""BoundingBox (an axis-aligned box in the world) and Box (a box on a plane, given by three intervals)."""

from ._base import UNSET, Const, fmt, is_valid_double
from .intervals import Interval
from .planes import Plane
from .points import Point3d
from .vectors import Vector3d


def _pts(points):
    return [(float(p.X), float(p.Y), float(p.Z)) for p in points]


class BoundingBox(object):
    """An axis-aligned box from Min to Max. A default box is unset (not valid) until it has points in it."""

    def __init__(self, *args):
        if not args:
            self.Min = Point3d(UNSET, UNSET, UNSET)
            self.Max = Point3d(UNSET, UNSET, UNSET)
        elif len(args) == 2 and not isinstance(args[0], (list, tuple)) and hasattr(args[0], "X"):
            self.Min, self.Max = Point3d(args[0]), Point3d(args[1])
        elif len(args) == 1:
            pts = _pts(args[0])
            if not pts:
                self.Min = Point3d(UNSET, UNSET, UNSET)
                self.Max = Point3d(UNSET, UNSET, UNSET)
            else:
                self.Min = Point3d(min(p[0] for p in pts), min(p[1] for p in pts), min(p[2] for p in pts))
                self.Max = Point3d(max(p[0] for p in pts), max(p[1] for p in pts), max(p[2] for p in pts))
        else:
            raise TypeError("BoundingBox takes (), (min, max) or (points)")

    Unset = Const(lambda: BoundingBox())

    @property
    def Center(self):
        return Point3d((self.Min.X + self.Max.X) / 2.0, (self.Min.Y + self.Max.Y) / 2.0, (self.Min.Z + self.Max.Z) / 2.0)

    @property
    def Diagonal(self):
        return Vector3d(self.Max.X - self.Min.X, self.Max.Y - self.Min.Y, self.Max.Z - self.Min.Z)

    @property
    def IsValid(self):
        mn, mx = (self.Min.X, self.Min.Y, self.Min.Z), (self.Max.X, self.Max.Y, self.Max.Z)
        if not all(is_valid_double(v) for v in mn + mx):
            return False
        return all(a <= b for a, b in zip(mn, mx))

    def GetCorners(self):
        """The eight corners, in RhinoCommon's order: the bottom face (min Z) first, anticlockwise, then the top face."""
        x0, y0, z0 = self.Min.X, self.Min.Y, self.Min.Z
        x1, y1, z1 = self.Max.X, self.Max.Y, self.Max.Z
        return [Point3d(x0, y0, z0), Point3d(x1, y0, z0), Point3d(x1, y1, z0), Point3d(x0, y1, z0),
                Point3d(x0, y0, z1), Point3d(x1, y0, z1), Point3d(x1, y1, z1), Point3d(x0, y1, z1)]

    def Corner(self, min_x, min_y, min_z):
        """The corner picked by three flags: True takes the Min side of that axis, False the Max side."""
        return Point3d(self.Min.X if min_x else self.Max.X,
                       self.Min.Y if min_y else self.Max.Y,
                       self.Min.Z if min_z else self.Max.Z)

    def Contains(self, point, strict=False):
        """True when the point is inside the box (strictly inside, not on a face, when strict is True)."""
        p = (point.X, point.Y, point.Z)
        lo = (self.Min.X, self.Min.Y, self.Min.Z)
        hi = (self.Max.X, self.Max.Y, self.Max.Z)
        if strict:
            return all(a < v < b for a, v, b in zip(lo, p, hi))
        return all(a <= v <= b for a, v, b in zip(lo, p, hi))

    def Union(self, other):
        """Grows this box in place to hold a point or another box. An unset box takes the other's extent."""
        if isinstance(other, BoundingBox):
            if not other.IsValid:
                return
            if not self.IsValid:
                self.Min, self.Max = Point3d(other.Min), Point3d(other.Max)
                return
            pts = [(other.Min.X, other.Min.Y, other.Min.Z), (other.Max.X, other.Max.Y, other.Max.Z)]
        else:
            pts = [(other.X, other.Y, other.Z)]
            if not self.IsValid:
                self.Min, self.Max = Point3d(*pts[0]), Point3d(*pts[0])
                return
        lo = [self.Min.X, self.Min.Y, self.Min.Z]
        hi = [self.Max.X, self.Max.Y, self.Max.Z]
        for p in pts:
            for i in range(3):
                lo[i] = min(lo[i], p[i])
                hi[i] = max(hi[i], p[i])
        self.Min, self.Max = Point3d(*lo), Point3d(*hi)

    @staticmethod
    def Intersection(a, b):
        """The box where two boxes overlap. An unset box when they do not overlap."""
        lo = [max(a.Min.X, b.Min.X), max(a.Min.Y, b.Min.Y), max(a.Min.Z, b.Min.Z)]
        hi = [min(a.Max.X, b.Max.X), min(a.Max.Y, b.Max.Y), min(a.Max.Z, b.Max.Z)]
        if any(l > h for l, h in zip(lo, hi)):
            return BoundingBox()
        return BoundingBox(Point3d(*lo), Point3d(*hi))

    def Inflate(self, amount):
        """Grows the box by amount on every side, in place."""
        self.Min = Point3d(self.Min.X - amount, self.Min.Y - amount, self.Min.Z - amount)
        self.Max = Point3d(self.Max.X + amount, self.Max.Y + amount, self.Max.Z + amount)

    def Transform(self, xform):
        """Moves the box by a transformation, in place: the box round the eight moved corners."""
        pts = [xform._point(p.X, p.Y, p.Z) for p in self.GetCorners()]
        self.Min = Point3d(min(p[0] for p in pts), min(p[1] for p in pts), min(p[2] for p in pts))
        self.Max = Point3d(max(p[0] for p in pts), max(p[1] for p in pts), max(p[2] for p in pts))

    def __eq__(self, other):
        return isinstance(other, BoundingBox) and (self.Min, self.Max) == (other.Min, other.Max)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((self.Min, self.Max))

    def __repr__(self):
        return "Min=%r Max=%r" % (self.Min, self.Max)

    def ToString(self):
        return repr(self)


class Box(object):
    """A box on a plane: the plane's X, Y and Z intervals say how far it goes along each axis."""

    def __init__(self, *args):
        if not args:
            self.Plane = Plane.Unset
            self.X = Interval.Unset
            self.Y = Interval.Unset
            self.Z = Interval.Unset
        elif len(args) == 4:
            plane, x, y, z = args
            self.Plane = Plane(plane)
            self.X, self.Y, self.Z = Interval(x), Interval(y), Interval(z)
        else:
            raise TypeError("Box takes () or (plane, x, y, z)")

    @property
    def Center(self):
        return self.Plane.PointAt(self.X.Mid, self.Y.Mid, self.Z.Mid)

    @property
    def Volume(self):
        return abs(self.X.Length * self.Y.Length * self.Z.Length)

    @property
    def Area(self):
        a, b, c = abs(self.X.Length), abs(self.Y.Length), abs(self.Z.Length)
        return 2.0 * (a * b + b * c + c * a)

    @property
    def IsValid(self):
        return self.Plane.IsValid and self.X.IsValid and self.Y.IsValid and self.Z.IsValid

    def GetCorners(self):
        """The eight corners in the same order as BoundingBox.GetCorners, measured on the box's plane."""
        xs = (self.X.Min, self.X.Max)
        ys = (self.Y.Min, self.Y.Max)
        zs = (self.Z.Min, self.Z.Max)
        order = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]
        return [self.Plane.PointAt(xs[i], ys[j], zs[k]) for i, j, k in order]

    def __repr__(self):
        return "Box(%r; %r, %r, %r)" % (self.Plane, self.X, self.Y, self.Z)

    def ToString(self):
        return repr(self)
