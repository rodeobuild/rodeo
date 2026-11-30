"""Line, Circle, Arc, Ellipse and Polyline: the plain curves that need no kernel. Nurbs curves are not here."""

import math as _math

from ._base import ZERO_TOL, angle_between, clamp, cross, dot, is_valid_double, norm
from .boxes import BoundingBox
from .planes import Plane
from .points import Point3d
from .vectors import Vector3d


def _t(p):
    return (float(p.X), float(p.Y), float(p.Z))


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _scale(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def _circumcentre(p1, p2, p3):
    """The centre of the circle through three points (tuples), or None when they lie on a line."""
    a = _sub(p2, p1)
    b = _sub(p3, p1)
    nrm = cross(a, b)
    nn = dot(nrm, nrm)
    if nn <= ZERO_TOL * ZERO_TOL:
        return None
    d, e, f = dot(a, a), dot(a, b), dot(b, b)
    det = d * f - e * e
    alpha = f * (d - e) / (2.0 * det)
    beta = d * (f - e) / (2.0 * det)
    return _add(p1, _add(_scale(a, alpha), _scale(b, beta)))


class Line(object):
    """A straight line from From to To. PointAt(t) is From at t = 0 and To at t = 1; outside 0 to 1 runs on past the ends."""

    def __init__(self, *args):
        if not args:
            self.From = Point3d(0.0, 0.0, 0.0)
            self.To = Point3d(0.0, 0.0, 0.0)
        elif len(args) == 2:
            self.From, self.To = Point3d(args[0]), Point3d(args[1])
        elif len(args) == 6:
            self.From = Point3d(args[0], args[1], args[2])
            self.To = Point3d(args[3], args[4], args[5])
        else:
            raise TypeError("Line takes (from, to) or six numbers")

    @property
    def Length(self):
        return self.From.DistanceTo(self.To)

    @property
    def Direction(self):
        return Vector3d(self.To.X - self.From.X, self.To.Y - self.From.Y, self.To.Z - self.From.Z)

    @property
    def UnitTangent(self):
        d = self.Direction
        n = d.Length
        if n <= ZERO_TOL:
            return Vector3d(0.0, 0.0, 0.0)
        return d / n

    @property
    def IsValid(self):
        return self.From.IsValid and self.To.IsValid and self.Length > ZERO_TOL

    @property
    def BoundingBox(self):
        return BoundingBox([self.From, self.To])

    def PointAt(self, t):
        f, d = _t(self.From), _t(self.Direction)
        return Point3d(f[0] + t * d[0], f[1] + t * d[1], f[2] + t * d[2])

    def ClosestParameter(self, point):
        """The parameter of the point's nearest point on the infinite line (0 at From, 1 at To)."""
        f, d = _t(self.From), _t(self.Direction)
        dd = dot(d, d)
        if dd <= ZERO_TOL * ZERO_TOL:
            return 0.0
        return dot(_sub(_t(point), f), d) / dd

    def ClosestPoint(self, point, limit_to_finite_segment=False):
        """The point of the line nearest to point. With limit_to_finite_segment, the nearest point of the segment From to To."""
        t = self.ClosestParameter(point)
        if limit_to_finite_segment:
            t = clamp(t, 0.0, 1.0)
        return self.PointAt(t)

    def DistanceTo(self, point, limit_to_finite_segment=False):
        return point.DistanceTo(self.ClosestPoint(point, limit_to_finite_segment))

    def MinimumDistanceTo(self, other):
        """The shortest distance between this segment and another segment (both finite)."""
        return _segment_distance(_t(self.From), _t(self.To), _t(other.From), _t(other.To))

    def Transform(self, xform):
        self.From = Point3d(*xform._point(*_t(self.From)))
        self.To = Point3d(*xform._point(*_t(self.To)))

    def Flip(self):
        """Swaps From and To in place."""
        self.From, self.To = self.To, self.From
        return True

    def Extend(self, t0, t1):
        """Moves the ends in place: From goes to parameter -t0 and To to parameter 1 + t1 (in the line's own units)."""
        self.From, self.To = self.PointAt(-t0), self.PointAt(1.0 + t1)

    def __eq__(self, other):
        return isinstance(other, Line) and (self.From, self.To) == (other.From, other.To)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((self.From, self.To))

    def __repr__(self):
        return "%r;%r" % (self.From, self.To)

    def ToString(self):
        return repr(self)


def _segment_distance(p1, q1, p2, q2):
    """The distance between the finite segments p1-q1 and p2-q2 (tuples), by the closest pair of points."""
    d1, d2, r = _sub(q1, p1), _sub(q2, p2), _sub(p1, p2)
    a, e, f = dot(d1, d1), dot(d2, d2), dot(d2, r)
    c, b = dot(d1, r), dot(d1, d2)
    denom = a * e - b * b
    if a <= ZERO_TOL and e <= ZERO_TOL:
        s = t = 0.0
    elif a <= ZERO_TOL:
        s, t = 0.0, clamp(f / e, 0.0, 1.0)
    else:
        if e <= ZERO_TOL:
            t, s = 0.0, clamp(-c / a, 0.0, 1.0)
        else:
            s = clamp((b * f - c * e) / denom, 0.0, 1.0) if denom > ZERO_TOL else 0.0
            t = (b * s + f) / e
            if t < 0.0:
                t, s = 0.0, clamp(-c / a, 0.0, 1.0)
            elif t > 1.0:
                t, s = 1.0, clamp((b - c) / a, 0.0, 1.0)
    cp = _add(p1, _scale(d1, s))
    cq = _add(p2, _scale(d2, t))
    return _math.dist(cp, cq)


class Circle(object):
    """A circle: a Plane (its origin is the centre, its X and Y axes lie in the circle), and a Radius."""

    def __init__(self, *args):
        if not args:
            self.Plane = Plane()
            self.Radius = 0.0
        elif len(args) == 1 and isinstance(args[0], Circle):
            self.Plane = Plane(args[0].Plane)
            self.Radius = args[0].Radius
        elif len(args) == 2 and isinstance(args[0], Plane):
            self.Plane = Plane(args[0])
            self.Radius = float(args[1])
        elif len(args) == 2:
            self.Plane = Plane(Point3d(args[0]), Vector3d(1.0, 0.0, 0.0), Vector3d(0.0, 1.0, 0.0))
            self.Radius = float(args[1])
        elif len(args) == 3:
            self._through(_t(args[0]), _t(args[1]), _t(args[2]))
        else:
            raise TypeError("Circle takes (plane, radius), (centre, radius) or three points")

    def _through(self, p1, p2, p3):
        c = _circumcentre(p1, p2, p3)
        if c is None:
            self.Plane = Plane.Unset
            self.Radius = 0.0
            return
        n = cross(_sub(p2, p1), _sub(p3, p1))
        nn = norm(n)
        x = _sub(p1, c)
        r = norm(x)
        self.Plane = Plane(Point3d(*c), Vector3d(*x), Vector3d(*cross((n[0] / nn, n[1] / nn, n[2] / nn), x)))
        self.Radius = r

    @property
    def Center(self):
        return Point3d(self.Plane.Origin)

    @property
    def Normal(self):
        return Vector3d(self.Plane.ZAxis)

    @property
    def Diameter(self):
        return 2.0 * self.Radius

    @property
    def Circumference(self):
        return 2.0 * _math.pi * self.Radius

    @property
    def IsValid(self):
        return is_valid_double(self.Radius) and self.Radius > 0.0 and self.Plane.IsValid

    def PointAt(self, t):
        """The point at angle t (radians) from the plane's X axis, anticlockwise about the normal."""
        return self.Plane.PointAt(self.Radius * _math.cos(t), self.Radius * _math.sin(t), 0.0)

    def ClosestPoint(self, point):
        """The point on the circle nearest to point (the X axis point when the point is at the centre)."""
        c = _t(self.Center)
        flat = self.Plane.ClosestPoint(point)
        v = _sub(_t(flat), c)
        n = norm(v)
        if n <= ZERO_TOL:
            return self.PointAt(0.0)
        return Point3d(*_add(c, _scale(v, self.Radius / n)))

    def Transform(self, xform):
        """Moves the circle in place. The radius is scaled by how much the transformation stretches the plane's X axis."""
        self.Plane.Transform(xform)
        stretch = norm(xform._vector(*_t(Vector3d(1.0, 0.0, 0.0))))
        self.Radius = self.Radius * stretch
        return True

    def __repr__(self):
        return "Circle(%r, %s)" % (self.Plane, self.Radius)

    def ToString(self):
        return repr(self)


class Arc(object):
    """A round arc on a Plane, from StartAngle to EndAngle (radians, measured from the plane's X axis, anticlockwise)."""

    def __init__(self, *args):
        if not args:
            self.Plane = Plane()
            self.Radius = 0.0
            self.StartAngle = 0.0
            self.EndAngle = 0.0
        elif len(args) == 2 and isinstance(args[0], Circle):
            c = args[0]
            self._set(Plane(c.Plane), c.Radius, 0.0, float(args[1]))
        elif len(args) == 3 and isinstance(args[0], Plane):
            self._set(Plane(args[0]), float(args[1]), 0.0, float(args[2]))
        elif len(args) == 3 and isinstance(args[1], Vector3d):
            self._from_tangent(_t(args[0]), _t(args[1]), _t(args[2]))
        elif len(args) == 3:
            self._through(_t(args[0]), _t(args[1]), _t(args[2]))
        else:
            raise TypeError("Arc takes (circle, angle), (plane, radius, angle), (start, tangent, end) or three points")

    def _set(self, plane, radius, start, end):
        self.Plane = plane
        self.Radius = radius
        self.StartAngle = start
        self.EndAngle = end

    def _through(self, p1, p2, p3):
        """The arc from p1 through p2 to p3. Its plane's normal is taken so the arc runs anticlockwise from p1."""
        c = Circle(Point3d(*p1), Point3d(*p2), Point3d(*p3))
        if not c.IsValid:
            self._set(Plane.Unset, 0.0, 0.0, 0.0)
            return
        end = _math.atan2(dot(_sub(p3, _t(c.Center)), _t(c.Plane.YAxis)), dot(_sub(p3, _t(c.Center)), _t(c.Plane.XAxis)))
        self._set(Plane(c.Plane), c.Radius, 0.0, _positive(end))

    def _from_tangent(self, s, t, e):
        """The arc that starts at s moving along t and ends at e."""
        tn = norm(t)
        t = _scale(t, 1.0 / tn)
        d = _sub(e, s)
        along = dot(d, t)
        u = _sub(d, _scale(t, along))
        h = norm(u)
        if h <= ZERO_TOL:
            self._set(Plane.Unset, 0.0, 0.0, 0.0)
            return
        u = _scale(u, 1.0 / h)
        lam = dot(d, d) / (2.0 * h)
        centre = _add(s, _scale(u, lam))
        x = _sub(s, centre)
        r = norm(x)
        xu = _scale(x, 1.0 / r)
        yy = t
        self._set(Plane(Point3d(*centre), Vector3d(*xu), Vector3d(*yy)), r, 0.0,
                  _positive(_math.atan2(dot(_sub(e, centre), yy), dot(_sub(e, centre), xu))))

    @property
    def Center(self):
        return Point3d(self.Plane.Origin)

    @property
    def Angle(self):
        return self.EndAngle - self.StartAngle

    @property
    def Length(self):
        return self.Radius * abs(self.Angle)

    @property
    def IsValid(self):
        return is_valid_double(self.Radius) and self.Radius > 0.0 and abs(self.Angle) > ZERO_TOL and self.Plane.IsValid

    def PointAt(self, t):
        """The point at angle t (radians, measured from the plane's X axis) on the circle the arc is part of."""
        return self.Plane.PointAt(self.Radius * _math.cos(t), self.Radius * _math.sin(t), 0.0)

    @property
    def StartPoint(self):
        return self.PointAt(self.StartAngle)

    @property
    def EndPoint(self):
        return self.PointAt(self.EndAngle)

    @property
    def MidPoint(self):
        return self.PointAt((self.StartAngle + self.EndAngle) / 2.0)

    def __repr__(self):
        return "Arc(%r, %s, %s..%s)" % (self.Plane, self.Radius, self.StartAngle, self.EndAngle)

    def ToString(self):
        return repr(self)


def _positive(a):
    """An angle taken into the range (0, 2 pi]."""
    a = _math.fmod(a, 2 * _math.pi)
    if a < 0:
        a += 2 * _math.pi
    if a <= ZERO_TOL:
        a = 2 * _math.pi
    return a


class Ellipse(object):
    """An ellipse on a Plane: its X axis is Radius1 long and its Y axis Radius2 long."""

    def __init__(self, plane, radius1, radius2):
        self.Plane = Plane(plane)
        self.Radius1 = float(radius1)
        self.Radius2 = float(radius2)

    @property
    def Center(self):
        return Point3d(self.Plane.Origin)

    @property
    def IsValid(self):
        return self.Radius1 > 0.0 and self.Radius2 > 0.0 and self.Plane.IsValid

    def PointAt(self, t):
        return self.Plane.PointAt(self.Radius1 * _math.cos(t), self.Radius2 * _math.sin(t), 0.0)

    def __repr__(self):
        return "Ellipse(%r, %s, %s)" % (self.Plane, self.Radius1, self.Radius2)


class Polyline(list):
    """A list of points joined by straight segments. Parameter t runs from 0 at the first point to Count - 1 at the last."""

    def __init__(self, points=()):
        list.__init__(self, (Point3d(p) for p in points))

    @property
    def Count(self):
        return len(self)

    @property
    def Length(self):
        return sum(self[i].DistanceTo(self[i + 1]) for i in range(len(self) - 1))

    @property
    def IsClosed(self):
        return len(self) >= 2 and self[0].DistanceTo(self[-1]) <= ZERO_TOL

    @property
    def IsValid(self):
        return len(self) >= 2 and all(p.IsValid for p in self)

    @property
    def SegmentCount(self):
        return max(len(self) - 1, 0)

    @property
    def CenterPoint(self):
        """The average of the points (the centre of their mass, not of the length)."""
        n = float(len(self))
        return Point3d(sum(p.X for p in self) / n, sum(p.Y for p in self) / n, sum(p.Z for p in self) / n)

    @property
    def BoundingBox(self):
        return BoundingBox(list(self))

    def Add(self, x, y=None, z=0.0):
        """Adds a point at the end: Add(x, y, z), Add(x, y) or Add(point)."""
        if y is None:
            self.append(Point3d(x))
        else:
            self.append(Point3d(x, y, z))

    def SegmentAt(self, index):
        """The segment from point index to the next one, or None when there is no such segment."""
        if index < 0 or index >= self.SegmentCount:
            return None
        return Line(self[index], self[index + 1])

    def GetSegments(self):
        return [Line(self[i], self[i + 1]) for i in range(self.SegmentCount)]

    def PointAt(self, t):
        if len(self) == 0:
            return Point3d(0.0, 0.0, 0.0)
        if len(self) == 1 or t <= 0:
            return Point3d(self[0])
        if t >= len(self) - 1:
            return Point3d(self[-1])
        i = int(_math.floor(t))
        return Line(self[i], self[i + 1]).PointAt(t - i)

    def ClosestParameter(self, point):
        """The parameter of the point's nearest point on the polyline."""
        best, best_t = None, 0.0
        for i in range(self.SegmentCount):
            seg = Line(self[i], self[i + 1])
            p = seg.ClosestPoint(point, True)
            d = p.DistanceTo(point)
            if best is None or d < best:
                best = d
                best_t = i + seg.ClosestParameter(p)
        return best_t

    def ClosestPoint(self, point):
        return self.PointAt(self.ClosestParameter(point))

    def Trim(self, start, end):
        """Keeps only the part from parameter start to parameter end, in place."""
        pts = [self.PointAt(start)]
        for k in range(int(_math.floor(start)) + 1, int(_math.ceil(end))):
            if start < k < end:
                pts.append(Point3d(self[k]))
        pts.append(self.PointAt(end))
        list.__init__(self, pts)

    def Reverse(self):
        list.reverse(self)

    def Transform(self, xform):
        for p in self:
            p.Transform(xform)

    def ReduceSegments(self, tolerance):
        """Takes out points that lie within tolerance of the line through their neighbours. True when any went."""
        changed = False
        i = 1
        while i < len(self) - 1:
            a, b, c = self[i - 1], self[i], self[i + 1]
            if Line(a, c).DistanceTo(b) <= tolerance:
                del self[i]
                changed = True
            else:
                i += 1
        return changed

    def DeleteShortSegments(self, tolerance):
        """Takes out points that make a segment shorter than tolerance (the first and last points stay). True when any went."""
        changed = False
        i = 1
        while i < len(self) - 1:
            if self[i - 1].DistanceTo(self[i]) < tolerance:
                del self[i]
                changed = True
            else:
                i += 1
        if len(self) > 2 and self[-2].DistanceTo(self[-1]) < tolerance:
            del self[-2]
            changed = True
        return changed

    def MergeColinearSegments(self, angle_tolerance):
        """Takes out points where the two segments meet almost straight on (within angle_tolerance). True when any went."""
        changed = False
        i = 1
        while i < len(self) - 1:
            u = _sub(_t(self[i]), _t(self[i - 1]))
            v = _sub(_t(self[i + 1]), _t(self[i]))
            if norm(u) > ZERO_TOL and norm(v) > ZERO_TOL and angle_between(u, v) <= angle_tolerance:
                del self[i]
                changed = True
            else:
                i += 1
        return changed
