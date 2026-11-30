"""Shared geometry for the Grasshopper component families: curve helpers and the mesh value.

Curve values a component can take or return:
  Rhino.Geometry Line, Circle, Arc, Ellipse   (returned as they are)
  GhPolyline                                  (a Polyline wrapped: a Polyline is a list in Rhino.Geometry, and a
                                               list returned from a component is read as several items, so a
                                               polyline result is wrapped; .points is the Polyline)
  GhRectangle                                 (a plane with an X and a Y interval, from the plane's origin)
A Polyline passed IN (a plain list of points) is accepted too, as a polyline.

Parameters. curve_domain(c) is the curve's own domain: a Line 0..1, a Circle or Ellipse 0..2*pi (radians), an Arc
0..sweep (radians from its start), a polyline 0..(points - 1) (a point's index, its parameter is the index).
curve_point_at_param(c, u), curve_tangent_at_param(c, u) and curve_closest_point(c, p) use THAT parameter.
The helpers named *_at(c, t) take t in 0..1 of the curve's LENGTH (an arc-length fraction). They are exact for every
kind except an Ellipse, whose length is a sum over 2048 chords.

Mesh: GhMesh (vertices, faces, colours). Area and Volume are exact for triangles and planar quads (a quad is cut into
two triangles, so a non-planar quad is approximated). Volume is the absolute value of the divergence sum, which is the
volume of a closed mesh whichever way its faces point; for an open mesh the number is not a volume.

Assumptions a component relies on (stated where used): Rectangle corners are the plane origin and origin + (X, Y);
an arc's domain runs from its start; a polyline's closed test is "first point equals last point" within CLOSE_TOL.
"""

import math as _math
from bisect import bisect_right as _bisect

from Rhino.Geometry import Arc, BoundingBox, Circle, Ellipse, Interval, Line, Plane, Point3d, Polyline, Vector3d

TAU = 2.0 * _math.pi
ELLIPSE_STEPS = 2048      # chords used for an ellipse's length and its closest point's start
CLOSE_TOL = 1e-6          # two points this close are the same point (closed test, joins, intersections)


class GhPolyline(object):
    """A polyline curve as a value. points is a Rhino.Geometry Polyline (copies of the points)."""

    __slots__ = ("points",)

    def __init__(self, points):
        self.points = Polyline(points)

    def __repr__(self):
        return "Polyline(%d points)" % len(self.points)


class GhRectangle(object):
    """A rectangle on a plane. Its corners are the plane's origin plus (x, y) for the corners of the intervals x and y."""

    def __init__(self, plane, x, y):
        self.plane = Plane(plane)
        self.x = Interval(x)
        self.y = Interval(y)

    def corners(self):
        """The four corners in order round the rectangle (from the first corner of the intervals)."""
        return [_on(self.plane, self.x.T0, self.y.T0), _on(self.plane, self.x.T1, self.y.T0),
                _on(self.plane, self.x.T1, self.y.T1), _on(self.plane, self.x.T0, self.y.T1)]

    def to_polyline(self):
        """The closed polyline of the rectangle (its first point repeated at the end)."""
        c = self.corners()
        return GhPolyline(c + [c[0]])

    def __repr__(self):
        return "Rectangle(%s, %s, %s)" % (self.plane, self.x, self.y)


# ---- small vector maths (tuples of floats) ---------------------------------------------------------

def _xyz(p):
    return (float(p.X), float(p.Y), float(p.Z))


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _mul(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _len(a):
    return _math.sqrt(_dot(a, a))


def _unit(a):
    n = _len(a)
    if n == 0.0:
        return (0.0, 0.0, 0.0)
    return (a[0] / n, a[1] / n, a[2] / n)


def _dist(a, b):
    return _len(_sub(a, b))


def _pt(t):
    return Point3d(t[0], t[1], t[2])


def _vec(t):
    return Vector3d(t[0], t[1], t[2])


def _clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def _on(plane, a, b):
    """The point at (a, b) in the plane's own X and Y axes."""
    o, x, y = _xyz(plane.Origin), _xyz(plane.XAxis), _xyz(plane.YAxis)
    return _pt(_add(o, _add(_mul(x, a), _mul(y, b))))


def _axes(plane):
    return _xyz(plane.Origin), _xyz(plane.XAxis), _xyz(plane.YAxis)


def plane_from_normal(origin, normal):
    """A plane at origin whose Z axis is normal (its X and Y are chosen by the Rhino Plane constructor)."""
    return Plane(Point3d(origin), Vector3d(normal))


# ---- the shapes ------------------------------------------------------------------------------------

def shape_of(c):
    """(kind, object): kind is "line", "circle", "arc", "ellipse" or "poly". A GhRectangle is a "poly" (its closed
    polyline), a GhPolyline or a Polyline is "poly" with the Polyline as the object. Anything else raises TypeError."""
    if isinstance(c, GhRectangle):
        return "poly", c.to_polyline().points
    if isinstance(c, GhPolyline):
        return "poly", c.points
    if isinstance(c, Polyline):
        return "poly", c
    if isinstance(c, Line):
        return "line", c
    if isinstance(c, Circle):
        return "circle", c
    if isinstance(c, Arc):
        return "arc", c
    if isinstance(c, Ellipse):
        return "ellipse", c
    raise TypeError("not a curve: %s" % type(c).__name__)


def _sweep(arc):
    d = arc.EndAngle - arc.StartAngle
    while d < 0.0:
        d += TAU
    return d


def _ellipse_pt(e, u):
    o, x, y = _axes(e.Plane)
    a, b = e.Radius1, e.Radius2
    return _pt(_add(o, _add(_mul(x, a * _math.cos(u)), _mul(y, b * _math.sin(u)))))


def _circle_pt(plane, r, a):
    o, x, y = _axes(plane)
    return _pt(_add(o, _add(_mul(x, r * _math.cos(a)), _mul(y, r * _math.sin(a)))))


def curve_domain(c):
    """The curve's own parameter domain, as an Interval (see the module docstring)."""
    kind, o = shape_of(c)
    if kind == "line":
        return Interval(0.0, 1.0)
    if kind in ("circle", "ellipse"):
        return Interval(0.0, TAU)
    if kind == "arc":
        return Interval(0.0, _sweep(o))
    return Interval(0.0, float(max(len(o) - 1, 0)))


def curve_point_at_param(c, u):
    """The point at parameter u of the curve's own domain (clamped to the domain, except that a circle is periodic)."""
    kind, o = shape_of(c)
    if kind == "line":
        t = _clamp(float(u), 0.0, 1.0)
        return _pt(_add(_xyz(o.From), _mul(_sub(_xyz(o.To), _xyz(o.From)), t)))
    if kind == "circle":
        return _circle_pt(o.Plane, o.Radius, float(u))
    if kind == "arc":
        t = _clamp(float(u), 0.0, _sweep(o))
        return _circle_pt(o.Plane, o.Radius, o.StartAngle + t)
    if kind == "ellipse":
        return _ellipse_pt(o, float(u))
    n = len(o)
    if n == 0:
        raise ValueError("an empty polyline has no point")
    if n == 1:
        return Point3d(o[0])
    t = _clamp(float(u), 0.0, float(n - 1))
    i = min(int(_math.floor(t)), n - 2)
    f = t - i
    return _pt(_add(_xyz(o[i]), _mul(_sub(_xyz(o[i + 1]), _xyz(o[i])), f)))


def curve_tangent_at_param(c, u):
    """The unit tangent (a Vector3d) at parameter u, in the direction of increasing parameter. A polyline at a corner
    takes the segment that starts there. A zero-length piece gives the zero vector."""
    kind, o = shape_of(c)
    if kind == "line":
        return _vec(_unit(_sub(_xyz(o.To), _xyz(o.From))))
    if kind == "circle":
        a = float(u)
        _, x, y = _axes(o.Plane)
        return _vec(_unit(_add(_mul(x, -_math.sin(a)), _mul(y, _math.cos(a)))))
    if kind == "arc":
        a = o.StartAngle + _clamp(float(u), 0.0, _sweep(o))
        _, x, y = _axes(o.Plane)
        return _vec(_unit(_add(_mul(x, -_math.sin(a)), _mul(y, _math.cos(a)))))
    if kind == "ellipse":
        _, x, y = _axes(o.Plane)
        a = float(u)
        return _vec(_unit(_add(_mul(x, -o.Radius1 * _math.sin(a)), _mul(y, o.Radius2 * _math.cos(a)))))
    n = len(o)
    if n < 2:
        return Vector3d(0.0, 0.0, 0.0)
    t = _clamp(float(u), 0.0, float(n - 1))
    i = min(int(_math.floor(t)), n - 2)
    return _vec(_unit(_sub(_xyz(o[i + 1]), _xyz(o[i]))))


def _nodes(c):
    """(parameter, length from the start) at each node of the curve, in parameter order. Between two nodes both
    grow linearly, which is why interpolating between them is exact except for an ellipse (sampled)."""
    kind, o = shape_of(c)
    if kind == "line":
        return [(0.0, 0.0), (1.0, _dist(_xyz(o.From), _xyz(o.To)))]
    if kind == "circle":
        return [(0.0, 0.0), (TAU, TAU * abs(o.Radius))]
    if kind == "arc":
        sw = _sweep(o)
        return [(0.0, 0.0), (sw, abs(o.Radius) * sw)]
    if kind == "ellipse":
        out = [(0.0, 0.0)]
        s = 0.0
        prev = _ellipse_pt(o, 0.0)
        for k in range(1, ELLIPSE_STEPS + 1):
            u = TAU * k / ELLIPSE_STEPS
            p = _ellipse_pt(o, u)
            s += _dist(_xyz(prev), _xyz(p))
            out.append((u, s))
            prev = p
        return out
    out = [(0.0, 0.0)]
    s = 0.0
    for i in range(1, len(o)):
        s += _dist(_xyz(o[i - 1]), _xyz(o[i]))
        out.append((float(i), s))
    return out


def curve_length(c):
    """The length of the curve (a polyline's segments added, an ellipse by 2048 chords)."""
    return _nodes(c)[-1][1]


def _s_of_u(nodes, u):
    """The length from the start at parameter u (u clamped to the nodes' range)."""
    us = [p for p, _ in nodes]
    u = _clamp(u, us[0], us[-1])
    i = _clamp(_bisect(us, u) - 1, 0, len(nodes) - 2)
    (u0, s0), (u1, s1) = nodes[i], nodes[i + 1]
    if u1 == u0:
        return s0
    return s0 + (u - u0) / (u1 - u0) * (s1 - s0)


def curve_param_at_length(c, s):
    """The parameter at length s from the start (s clamped to 0..length)."""
    nodes = _nodes(c)
    if len(nodes) < 2:
        return nodes[0][0]
    ss = [q for _, q in nodes]
    s = _clamp(float(s), ss[0], ss[-1])
    i = _clamp(_bisect(ss, s) - 1, 0, len(nodes) - 2)
    (u0, s0), (u1, s1) = nodes[i], nodes[i + 1]
    if s1 == s0:
        return u0
    return u0 + (s - s0) / (s1 - s0) * (u1 - u0)


def curve_length_between(c, u0, u1):
    """The length of the curve between two parameters (the order of the two does not matter)."""
    nodes = _nodes(c)
    a, b = _s_of_u(nodes, float(u0)), _s_of_u(nodes, float(u1))
    return abs(b - a)


def curve_param_at(c, t):
    """The parameter at the fraction t (0..1) of the curve's length."""
    return curve_param_at_length(c, _clamp(float(t), 0.0, 1.0) * curve_length(c))


def curve_point_at(c, t):
    """The point at the fraction t (0..1) of the curve's length."""
    return curve_point_at_param(c, curve_param_at(c, t))


def curve_tangent_at(c, t):
    """The unit tangent at the fraction t (0..1) of the curve's length."""
    return curve_tangent_at_param(c, curve_param_at(c, t))


def curve_points(c, count):
    """`count` points evenly spaced by length, both ends included (count 1 gives the start point; count below 1
    gives an empty list). A closed curve's last point equals its first."""
    if count < 1:
        return []
    if count == 1:
        return [curve_point_at(c, 0.0)]
    return [curve_point_at(c, k / float(count - 1)) for k in range(count)]


def curve_closed(c):
    """True when the curve closes on itself: a circle or ellipse always; an arc only when it sweeps the whole turn; a
    polyline (or rectangle) when its last point is its first."""
    kind, o = shape_of(c)
    if kind in ("circle", "ellipse"):
        return True
    if kind == "line":
        return False
    if kind == "arc":
        return _sweep(o) >= TAU - CLOSE_TOL
    if len(o) < 2:
        return False
    return _dist(_xyz(o[0]), _xyz(o[-1])) <= CLOSE_TOL


def curve_closest_point(c, p):
    """(point, parameter, distance): the point of the curve nearest to p, its parameter in the curve's own domain, and
    the distance. A point at the centre of a circle takes the parameter 0."""
    kind, o = shape_of(c)
    q = _xyz(p)
    if kind == "line":
        a, b = _xyz(o.From), _xyz(o.To)
        d = _sub(b, a)
        d2 = _dot(d, d)
        t = 0.0 if d2 == 0.0 else _clamp(_dot(_sub(q, a), d) / d2, 0.0, 1.0)
        near = _add(a, _mul(d, t))
        return _pt(near), t, _dist(near, q)
    if kind == "circle" or kind == "arc":
        o_, x, y = _axes(o.Plane)
        rel = _sub(q, o_)
        ang = _math.atan2(_dot(rel, y), _dot(rel, x)) % TAU
        if kind == "circle":
            u = ang
        else:
            sw = _sweep(o)
            r = (ang - o.StartAngle) % TAU
            if r <= sw:
                u = r
            else:
                e0, e1 = curve_point_at_param(c, 0.0), curve_point_at_param(c, sw)
                u = 0.0 if _dist(_xyz(e0), q) <= _dist(_xyz(e1), q) else sw
        near = curve_point_at_param(c, u)
        return near, u, _dist(_xyz(near), q)
    if kind == "ellipse":
        nodes = _nodes(c)
        best = min(range(len(nodes)), key=lambda k: _dist(_xyz(_ellipse_pt(o, nodes[k][0])), q))
        lo = nodes[max(best - 1, 0)][0]
        hi = nodes[min(best + 1, len(nodes) - 1)][0]
        f = lambda u: _dist(_xyz(_ellipse_pt(o, u)), q)  # noqa: E731
        for _ in range(100):
            m1 = lo + (hi - lo) / 3.0
            m2 = hi - (hi - lo) / 3.0
            if f(m1) < f(m2):
                hi = m2
            else:
                lo = m1
        u = (lo + hi) / 2.0
        near = _ellipse_pt(o, u)
        return near, u, _dist(_xyz(near), q)
    n = len(o)
    if n == 0:
        raise ValueError("an empty polyline has no closest point")
    if n == 1:
        return Point3d(o[0]), 0.0, _dist(_xyz(o[0]), q)
    best = None
    for i in range(n - 1):
        a, b = _xyz(o[i]), _xyz(o[i + 1])
        d = _sub(b, a)
        d2 = _dot(d, d)
        t = 0.0 if d2 == 0.0 else _clamp(_dot(_sub(q, a), d) / d2, 0.0, 1.0)
        near = _add(a, _mul(d, t))
        dd = _dist(near, q)
        if best is None or dd < best[2]:
            best = (near, float(i) + t, dd)
    return _pt(best[0]), best[1], best[2]


def as_polyline(c, segments=64):
    """The curve as a Rhino Polyline. A Line gives its two ends; a Circle, Arc or Ellipse gives `segments` chords
    (segments + 1 points, the last equal to the first on a full turn); a polyline or a rectangle is its own points."""
    kind, o = shape_of(c)
    if kind == "line":
        return Polyline([o.From, o.To])
    if kind == "poly":
        return Polyline(o)
    n = max(int(segments), 1)
    d = curve_domain(c)
    pts = [curve_point_at_param(c, d.T0 + (d.T1 - d.T0) * k / n) for k in range(n + 1)]
    return Polyline(pts)


def curve_planar(c):
    """(planar, plane, deviation): whether the curve lies in one plane, the plane (a Plane), and the largest distance
    of a point from it. A line is planar in a plane that contains it and the world Z axis where it can be
    (else world Y)."""
    kind, o = shape_of(c)
    if kind in ("circle", "arc", "ellipse"):
        return True, Plane(o.Plane), 0.0
    if kind == "line":
        a, b = _xyz(o.From), _xyz(o.To)
        x = _unit(_sub(b, a))
        z = (0.0, 0.0, 1.0) if abs(_dot(x, (0.0, 0.0, 1.0))) < 0.999 else (0.0, 1.0, 0.0)
        y = _unit(_cross(z, x))
        return True, Plane(Point3d(a[0], a[1], a[2]), _vec(x), _vec(y)), 0.0
    if len(o) == 0:
        return False, None, 0.0
    pts = [_xyz(p) for p in o]
    origin = pts[0]
    newell = (0.0, 0.0, 0.0)
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        newell = _add(newell, _cross(a, b))
    normal = _unit(newell)
    if _len(newell) == 0.0:
        normal = (0.0, 0.0, 1.0)
    dev = max(abs(_dot(_sub(p, origin), normal)) for p in pts)
    span = max([_dist(origin, p) for p in pts] + [1.0])
    xdir = (0.0, 0.0, 0.0)
    for p in pts[1:]:
        if _len(_sub(p, origin)) > 0.0:
            xdir = _unit(_sub(p, origin))
            break
    if _len(xdir) == 0.0:
        xdir = (1.0, 0.0, 0.0)
    ydir = _unit(_cross(normal, xdir))
    plane = Plane(Point3d(origin[0], origin[1], origin[2]), _vec(xdir), _vec(ydir))
    return dev <= 1e-6 * span, plane, dev


# ---- meshes ----------------------------------------------------------------------------------------

class GhMesh(object):
    """A mesh: vertices (Point3d list), faces (tuples of 3 or 4 vertex indexes) and optional colours (one per vertex,
    None where a vertex has none). Values are copied in; the mesh is not changed by its methods."""

    def __init__(self, vertices=(), faces=(), colours=None):
        self.vertices = [Point3d(v) for v in vertices]
        self.faces = []
        for f in faces:
            f = tuple(int(i) for i in f)
            if len(f) not in (3, 4):
                raise ValueError("a mesh face has 3 or 4 vertices, not %d" % len(f))
            for i in f:
                if not (0 <= i < len(self.vertices)):
                    raise ValueError("a mesh face uses vertex %d, but there are %d" % (i, len(self.vertices)))
            self.faces.append(f)
        if colours is not None:
            colours = list(colours)
            if len(colours) != len(self.vertices):
                raise ValueError("a mesh has %d vertices and %d colours" % (len(self.vertices), len(colours)))
        self.colours = colours

    def __repr__(self):
        return "Mesh(%d vertices, %d faces)" % (len(self.vertices), len(self.faces))

    def Transform(self, xform):
        """A new mesh with every vertex moved by the transformation."""
        verts = []
        for v in self.vertices:
            q = Point3d(v)
            q.Transform(xform)
            verts.append(q)
        return GhMesh(verts, self.faces, None if self.colours is None else list(self.colours))

    def BoundingBox(self):
        """The axis-aligned box round the vertices (an unset box when there are none)."""
        return BoundingBox(list(self.vertices)) if self.vertices else BoundingBox()

    def _triangles(self):
        for f in self.faces:
            v = [_xyz(self.vertices[i]) for i in f]
            yield v[0], v[1], v[2]
            if len(f) == 4:
                yield v[0], v[2], v[3]

    def Area(self):
        """The total area of the faces."""
        return sum(_len(_cross(_sub(b, a), _sub(c, a))) / 2.0 for a, b, c in self._triangles())

    def Volume(self):
        """The volume of the mesh: the absolute divergence sum over its triangles (exact for a closed mesh, whichever
        way its faces point). For an open mesh the number is not a volume."""
        return abs(sum(_dot(a, _cross(b, c)) for a, b, c in self._triangles()) / 6.0)

    def IsClosed(self):
        """True when there is at least one face and every edge is shared by exactly two faces."""
        if not self.faces:
            return False
        count = {}
        for f in self.faces:
            n = len(f)
            for k in range(n):
                e = tuple(sorted((f[k], f[(k + 1) % n])))
                count[e] = count.get(e, 0) + 1
        return all(c == 2 for c in count.values())
