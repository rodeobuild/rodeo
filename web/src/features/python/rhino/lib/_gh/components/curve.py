"""Curve components: lines, polylines, circles, arcs, ellipses, rectangles, polygons, curves through points, curve
measures and division, frames, joins, offsets, extensions, intersections and point-in-curve tests.

Every component here takes its curves as they are (no hint), so a Line, Circle, Arc, Ellipse, a polyline (a
GhPolyline) and a rectangle all pass. Curve results are Rhino.Geometry objects, or GhPolyline for a polyline (see
geom.py). Parameters are in the curve's own domain (geom.curve_domain) unless a name says "fraction" or "length".

Where a Grasshopper behaviour is not read from a source the evaluator has, the component says so with ctx.warn, and
the comments below say what was assumed.
"""

import math as _math

from Rhino.Geometry import Arc, Circle, Ellipse, Interval, Line, Plane, Point2d, Point3d, Polyline, Vector3d

from . import P, component, Unsupported
from .vector import as_plane
from ..geom import (CLOSE_TOL, TAU, GhPolyline, GhRectangle, as_polyline, curve_closed, curve_closest_point,
                    curve_domain, curve_length, curve_length_between, curve_param_at, curve_param_at_length,
                    curve_planar, curve_point_at, curve_point_at_param, curve_points, curve_tangent_at_param,
                    shape_of)


# ---- small helpers -------------------------------------------------------------------------------

def _xyz(p):
    return (float(p.X), float(p.Y), float(p.Z))


def _v3(t):
    return Vector3d(t[0], t[1], t[2])


def _p3(t):
    return Point3d(t[0], t[1], t[2])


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
    return (0.0, 0.0, 0.0) if n == 0.0 else (a[0] / n, a[1] / n, a[2] / n)


def _dist(a, b):
    return _len(_sub(a, b))


def _clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def _plane(v):
    """A plane from a plane or a point (the world XY plane at the point); the world XY plane when there is none."""
    if v is None:
        return Plane()
    return Plane(as_plane(v))


def _axes(plane):
    return _xyz(plane.Origin), _xyz(plane.XAxis), _xyz(plane.YAxis)


def _local(plane, p):
    """(x, y, z): the point's coordinates in the plane's own axes."""
    o, x, y = _axes(plane)
    q = _sub(_xyz(p), o)
    z = _unit(_cross(x, y))
    return _dot(q, x), _dot(q, y), _dot(q, z)


def _on(plane, x, y):
    o, ax, ay = _axes(plane)
    return _p3(_add(o, _add(_mul(ax, x), _mul(ay, y))))


def _no_pts(ctx, what):
    ctx.warn(what)
    return None


def _pl(points):
    return GhPolyline(points)


def _chain_points(c):
    """The points of a line or polyline as tuples; anything else is None."""
    kind, o = shape_of(c)
    if kind == "line":
        return [_xyz(o.From), _xyz(o.To)]
    if kind == "poly":
        return [_xyz(p) for p in o]
    return None


# ---- lines and polylines -------------------------------------------------------------------------

@component("Line", inputs=[P("A", "item", hint="point"), P("B", "item", hint="point")], outputs=["Line"], ctx=True)
def line(ctx, a, b):
    return Line(a, b)


@component("Line SDL", inputs=[P("Start", "item", hint="point"), P("Direction", "item", hint="vector"),
                               P("Length", "item", hint="number")], outputs=["Line"], ctx=True)
def line_sdl(ctx, start, direction, length):
    n = _unit(_xyz(direction))
    if _len(n) == 0.0:
        return _no_pts(ctx, "Line SDL: the direction has no length")
    e = _add(_xyz(start), _mul(n, float(length)))
    return Line(start, _p3(e))


@component("PolyLine", inputs=[P("Vertices", "list", hint="point"),
                               P("Closed", "item", hint="boolean", default=False, optional=True)],
           outputs=["PolyLine"], names=("PolyLine", "Polyline"), ctx=True)
def polyline(ctx, points, closed):
    pts = list(points)
    if len(pts) < 2:
        return _no_pts(ctx, "PolyLine: at least two points are needed")
    if closed and _dist(_xyz(pts[0]), _xyz(pts[-1])) > CLOSE_TOL:
        pts.append(pts[0])
    return _pl(pts)


# ---- circles, arcs, ellipses -------------------------------------------------------------------

@component("Circle", inputs=[P("Plane", "item"), P("Radius", "item", hint="number")], outputs=["Circle"],
           names=("Circle",), ctx=True)
def circle(ctx, plane, radius):
    if radius <= 0:
        return _no_pts(ctx, "Circle: the radius must be above zero")
    return Circle(_plane(plane), float(radius))


@component("Circle CNR", inputs=[P("Center", "item", hint="point"), P("Normal", "item", hint="vector"),
                                 P("Radius", "item", hint="number")], outputs=["Circle"], ctx=True)
def circle_cnr(ctx, centre, normal, radius):
    if radius <= 0 or _len(_unit(_xyz(normal))) == 0.0:
        return _no_pts(ctx, "Circle CNR: the radius and the normal must be above zero")
    return Circle(Plane(centre, _v3(_unit(_xyz(normal)))), float(radius))


@component("Circle 3Pt", inputs=[P("A", "item", hint="point"), P("B", "item", hint="point"), P("C", "item", hint="point")],
           outputs=["Circle", "Center", "Radius"], ctx=True)
def circle_3pt(ctx, a, b, c):
    circ = Circle(a, b, c)
    if not circ.IsValid:
        return _no_pts(ctx, "Circle 3Pt: the three points lie on one line")
    return circ, Point3d(circ.Center), circ.Radius


@component("Arc", inputs=[P("Plane", "item"), P("Radius", "item", hint="number"),
                          P("Angle", "item", hint="interval")], outputs=["Arc", "Length"], ctx=True)
def arc(ctx, plane, radius, angle):
    """The angle domain runs from its start to its end, in radians, from the plane's X axis."""
    if radius <= 0 or angle.T0 == angle.T1:
        return None, None
    a = Arc(_plane(plane), float(radius), 0.0)
    a.StartAngle = float(angle.T0)
    a.EndAngle = float(angle.T1)
    return a, abs(float(radius) * (angle.T1 - angle.T0))


@component("Arc 3Pt", inputs=[P("A", "item", hint="point"), P("B", "item", hint="point"), P("C", "item", hint="point")],
           outputs=["Arc", "Center", "Radius"], ctx=True)
def arc_3pt(ctx, a, b, c):
    ar = Arc(a, b, c)
    if not ar.IsValid:
        return None, None, None
    return ar, Point3d(ar.Center), ar.Radius


@component("Arc SED", inputs=[P("Start", "item", hint="point"), P("End", "item", hint="point"),
                              P("Direction", "item", hint="vector")],
           outputs=["Arc", "Center", "Radius"], ctx=True)
def arc_sed(ctx, start, end, direction):
    """The arc from start to end that leaves start along the direction (the tangent at the start)."""
    if _len(_unit(_xyz(direction))) == 0.0:
        return None, None, None
    ar = Arc(start, direction, end)
    if not ar.IsValid:
        return None, None, None
    return ar, Point3d(ar.Center), ar.Radius


@component("Ellipse", inputs=[P("Plane", "item"), P("Radius 1", "item", hint="number"), P("Radius 2", "item", hint="number")],
           outputs=["Ellipse", "Focus 1", "Focus 2"], ctx=True)
def ellipse(ctx, plane, r1, r2):
    if r1 <= 0 or r2 <= 0:
        return None, None, None
    pl = _plane(plane)
    c = _math.sqrt(abs(r1 * r1 - r2 * r2))
    _, x, y = _axes(pl)
    along = _v3(x) if r1 >= r2 else _v3(y)
    o = _xyz(pl.Origin)
    d = _xyz(along)
    f1 = _p3(_add(o, _mul(d, c)))
    f2 = _p3(_add(o, _mul(d, -c)))
    return Ellipse(pl, float(r1), float(r2)), f1, f2


# ---- rectangles, polygons ------------------------------------------------------------------------

@component("Rectangle", inputs=[P("Plane", "item"), P("X Size", "item", hint="number"), P("Y Size", "item", hint="number"),
                                P("Radius", "item", hint="number", default=0.0, optional=True)],
           outputs=["Rectangle", "Length"], ctx=True)
def rectangle(ctx, plane, sx, sy, radius):
    """The rectangle's corner is the plane's origin, and its sides run along the plane's X and Y axes (an assumption:
    the corner rule is taken from the Grasshopper reference, not from a source the evaluator reads)."""
    if sx == 0 or sy == 0:
        return None, None
    if radius and radius > 0:
        ctx.warn("Rectangle: rounded corners are not built; the corners are square")
    pl = _plane(plane)
    rect = GhRectangle(pl, Interval(0.0, float(sx)), Interval(0.0, float(sy)))
    return rect.to_polyline(), 2.0 * (abs(float(sx)) + abs(float(sy)))


@component("Rectangle 2Pt", inputs=[P("Plane", "item"), P("A", "item", hint="point"), P("B", "item", hint="point"),
                                    P("Radius", "item", hint="number", default=0.0, optional=True)],
           outputs=["Rectangle", "Length"], ctx=True)
def rectangle_2pt(ctx, plane, a, b, radius):
    if radius and radius > 0:
        ctx.warn("Rectangle 2Pt: rounded corners are not built; the corners are square")
    pl = _plane(plane)
    ax, ay, _ = _local(pl, a)
    bx, by, _ = _local(pl, b)
    if ax == bx or ay == by:
        return None, None
    rect = GhRectangle(pl, Interval(min(ax, bx), max(ax, bx)), Interval(min(ay, by), max(ay, by)))
    return rect.to_polyline(), 2.0 * (abs(bx - ax) + abs(by - ay))


@component("Rectangle 3Pt", inputs=[P("A", "item", hint="point"), P("B", "item", hint="point"), P("C", "item", hint="point")],
           outputs=["Rectangle", "Length"], ctx=True)
def rectangle_3pt(ctx, a, b, c):
    """A and B are the first side. C gives the height: its distance from the line AB, on its side. The corners are
    A, B, B + h and A + h, where h is C's offset from the line AB (an assumption about the third point's role)."""
    ab = _sub(_xyz(b), _xyz(a))
    L = _len(ab)
    if L == 0.0:
        return None, None
    xdir = _unit(ab)
    v = _sub(_xyz(c), _xyz(a))
    h = _sub(v, _mul(xdir, _dot(v, xdir)))
    H = _len(h)
    if H == 0.0:
        return None, None
    A_, B_ = _xyz(a), _xyz(b)
    pts = [A_, B_, _add(B_, h), _add(A_, h), A_]
    return _pl([_p3(p) for p in pts]), 2.0 * (L + H)


@component("Polygon", inputs=[P("Plane", "item"), P("Radius", "item", hint="number"), P("Segments", "item", hint="integer"),
                              P("Fillet Radius", "item", hint="number", default=0.0, optional=True)],
           outputs=["Polygon", "Length"], ctx=True)
def polygon(ctx, plane, radius, segments, fillet):
    """Regular polygon inscribed in a circle of the radius, first corner on the plane's X axis."""
    n = int(segments)
    if n < 3 or radius <= 0:
        return None, None
    if fillet and fillet > 0:
        ctx.warn("Polygon: the fillet radius is not built; the corners are sharp")
    pl = _plane(plane)
    pts = []
    for k in range(n):
        a = TAU * k / n
        pts.append(_on(pl, radius * _math.cos(a), radius * _math.sin(a)))
    pts.append(pts[0])
    return _pl(pts), n * 2.0 * radius * _math.sin(_math.pi / n)


# ---- curves through points -----------------------------------------------------------------------

def _catmull_rom(pts, periodic, steps=16):
    """Samples of the uniform Catmull-Rom curve through the points (it passes through each of them)."""
    n = len(pts)
    segs = n if periodic else n - 1
    out = []
    for i in range(segs):
        if periodic:
            p0, p1, p2, p3 = pts[(i - 1) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
        else:
            p0 = pts[i - 1] if i > 0 else pts[i]
            p1, p2 = pts[i], pts[i + 1]
            p3 = pts[i + 2] if i + 2 < n else pts[i + 1]
        for k in range(steps):
            t = k / float(steps)
            t2, t3 = t * t, t * t * t
            comp = []
            for c in range(3):
                comp.append(0.5 * ((2 * p1[c]) + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2
                                   + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3))
            out.append(tuple(comp))
    if not periodic:
        out.append(pts[-1])
    return out


def _bspline_basis(i, p, t, knots):
    """Cox-de Boor basis function N_{i,p} at t."""
    if p == 0:
        return 1.0 if knots[i] <= t < knots[i + 1] else 0.0
    left = right = 0.0
    d1 = knots[i + p] - knots[i]
    d2 = knots[i + p + 1] - knots[i + 1]
    if d1 > 0:
        left = (t - knots[i]) / d1 * _bspline_basis(i, p - 1, t, knots)
    if d2 > 0:
        right = (knots[i + p + 1] - t) / d2 * _bspline_basis(i + 1, p - 1, t, knots)
    return left + right


def _nurbs_samples(pts, degree, periodic, per_span=16):
    """Samples of a uniform B-spline with the control points. Open: clamped (it starts and ends at the first and last
    points). Periodic: unclamped, the control points wrap round. Evaluated by the Cox-de Boor recursion."""
    n = len(pts)
    p = min(max(int(degree), 1), n - 1)
    if periodic:
        ctrl = list(pts) + list(pts[:p])
        m = len(ctrl)
        knots = [float(j) for j in range(m + p + 1)]
        lo, hi = float(p), float(m)
        spans = n
    else:
        ctrl = list(pts)
        m = n
        knots = []
        for j in range(n + p + 1):
            if j <= p:
                knots.append(0.0)
            elif j >= n:
                knots.append(1.0)
            else:
                knots.append((j - p) / float(n - p))
        lo, hi = 0.0, 1.0
        spans = n - p
    total = max(spans * per_span, 2)
    out = []
    for k in range(total + 1):
        t = lo + (hi - lo) * k / float(total)
        if not periodic and k == total:
            t = hi - 1e-12
        if periodic and k == total:
            break
        acc = [0.0, 0.0, 0.0]
        for i in range(m):
            b = _bspline_basis(i, p, t, knots)
            if b != 0.0:
                for c in range(3):
                    acc[c] += b * ctrl[i][c]
        out.append(tuple(acc))
    if not periodic:
        out[-1] = tuple(pts[-1])
        out[0] = tuple(pts[0])
    else:
        out.append(out[0])
    return out


@component("Interpolate", inputs=[P("Vertices", "list", hint="point"), P("Degree", "item", hint="integer", default=3, optional=True),
                                   P("Periodic", "item", hint="boolean", default=False, optional=True),
                                   P("Knot Style", "item", hint="integer", default=0, optional=True)],
           outputs=["Curve", "Length", "Domain"], ctx=True)
def interpolate(ctx, points, degree, periodic, knot_style):
    pts = [_xyz(p) for p in points]
    if len(pts) < 2:
        return None, None, None
    ctx.warn("Interpolate: the curve is a sampled Catmull-Rom polyline through the points, not a NURBS curve")
    poly = _pl([_p3(p) for p in _catmull_rom(pts, bool(periodic) and len(pts) > 2)])
    return poly, curve_length(poly), curve_domain(poly)


@component("Nurbs Curve", inputs=[P("Vertices", "list", hint="point"), P("Degree", "item", hint="integer", default=3, optional=True),
                                   P("Periodic", "item", hint="boolean", default=False, optional=True)],
           outputs=["Curve", "Length", "Domain"], ctx=True)
def nurbs_curve(ctx, points, degree, periodic):
    pts = [_xyz(p) for p in points]
    if len(pts) < 2:
        return None, None, None
    d = int(degree or 3)
    if d < 1:
        ctx.warn("Nurbs Curve: degree %d is taken as 1" % d)
    ctx.warn("Nurbs Curve: a uniform B-spline sampled as a polyline (not a NURBS curve with weights or knots)")
    poly = _pl([_p3(p) for p in _nurbs_samples(pts, d, bool(periodic))])
    return poly, curve_length(poly), curve_domain(poly)


@component("Curve", inputs=[P("Vertices", "list", hint="point"), P("Degree", "item", hint="integer", default=3, optional=True),
                            P("Periodic", "item", hint="boolean", default=False, optional=True)],
           outputs=["Curve"], ctx=True)
def curve_from_points(ctx, points, degree, periodic):
    """The Curve component (not the floating parameter, which the evaluator holds as data): the same B-spline as
    Nurbs Curve, sampled."""
    pts = [_xyz(p) for p in points]
    if len(pts) < 2:
        return None
    ctx.warn("Curve: a uniform B-spline sampled as a polyline (not a NURBS curve with weights or knots)")
    return _pl([_p3(p) for p in _nurbs_samples(pts, int(degree or 3), bool(periodic))])


# ---- points on a curve, measures and division ---------------------------------------------------

@component("End Points", inputs=[P("Curve", "item")], outputs=["Start", "End"], ctx=True)
def end_points(ctx, c):
    d = curve_domain(c)
    return curve_point_at_param(c, d.T0), curve_point_at_param(c, d.T1)


@component("Evaluate Curve", inputs=[P("Curve", "item"), P("Parameter", "item", hint="number")],
           outputs=["Point", "Tangent", "Acceleration"], ctx=True)
def evaluate_curve(ctx, c, t):
    """The parameter is in the curve's own domain (geom.curve_domain): a line is 0..1, a circle 0..2*pi, a polyline
    0..(points - 1). Out-of-domain values are clamped. The acceleration is not built and is left empty."""
    ctx.warn("Evaluate Curve: the acceleration output is not built")
    return curve_point_at_param(c, t), curve_tangent_at_param(c, t), None


@component("Evaluate Length", inputs=[P("Curve", "item"), P("Length", "item", hint="number"),
                                      P("Normalized", "item", hint="boolean", default=False, optional=True)],
           outputs=["Point", "Tangent", "Parameter"], ctx=True)
def evaluate_length(ctx, c, length, normalized):
    if normalized:
        u = curve_param_at(c, length)
    else:
        u = curve_param_at_length(c, length)
    return curve_point_at_param(c, u), curve_tangent_at_param(c, u), u


@component("Curve Middle", inputs=[P("Curve", "item")], outputs=["Middle"], ctx=True)
def curve_middle(ctx, c):
    return curve_point_at(c, 0.5)


def _kink_params(c):
    """The parameters of a polyline's corners (its interior points; the start of a closed one)."""
    kind, o = shape_of(c)
    if kind != "poly" or len(o) < 3:
        return []
    if curve_closed(c):
        return [0.0] + [float(i) for i in range(1, len(o) - 1)]
    return [float(i) for i in range(1, len(o) - 1)]


def _divided(c, us):
    return ([curve_point_at_param(c, u) for u in us],
            [curve_tangent_at_param(c, u) for u in us],
            list(us))


@component("Divide Curve", inputs=[P("Curve", "item"), P("Count", "item", hint="integer"),
                                   P("Kinks", "item", hint="boolean", default=False, optional=True)],
           outputs=["Points", "Tangents", "Parameters"], ctx=True)
def divide_curve(ctx, c, count, kinks):
    """Count segments: Count + 1 points, both ends included (a closed curve's last point equals its first). With
    Kinks, a polyline's corners are added to the division's parameters."""
    n = int(count)
    if n < 1:
        ctx.warn("Divide Curve: the count must be at least 1")
        return [], [], []
    us = [curve_param_at(c, k / float(n)) for k in range(n + 1)]
    if kinks:
        us = sorted(set(round(u, 12) for u in us + _kink_params(c)))
    return _divided(c, us)


@component("Divide Length", inputs=[P("Curve", "item"), P("Length", "item", hint="number")],
           outputs=["Points", "Tangents", "Parameters"], ctx=True)
def divide_length(ctx, c, length):
    """Points every `length` along the curve from its start (the end is included when the length divides it exactly)."""
    total = curve_length(c)
    if length <= 0:
        ctx.warn("Divide Length: the length must be above zero")
        return [], [], []
    n = int(_math.floor(total / float(length) + 1e-9))
    if n > MAX_DIVISIONS:
        raise Unsupported("Divide Length: %d points is more than this evaluator divides (%d)" % (n + 1, MAX_DIVISIONS))
    us = [curve_param_at_length(c, k * float(length)) for k in range(n + 1)]
    return _divided(c, us)


MAX_DIVISIONS = 2000   # the most points a division makes here; more is refused (Unsupported) rather than slow


def _chord_lengths(c, d):
    """The lengths from the start at which the curve is a chord distance d from the previous one (found by stepping
    along the curve and bisecting the first crossing)."""
    total = curve_length(c)
    ss = [0.0]
    cur = 0.0
    steps = 200
    for _ in range(MAX_DIVISIONS):
        p0 = curve_point_at_param(c, curve_param_at_length(c, cur))
        found = None
        prev = cur
        for k in range(1, steps + 1):
            s = cur + (total - cur) * k / steps
            if _dist(_xyz(p0), _xyz(curve_point_at_param(c, curve_param_at_length(c, s)))) >= d:
                found = (prev, s)
                break
            prev = s
        if found is None:
            break
        lo, hi = found
        for _ in range(80):
            mid = (lo + hi) / 2.0
            if _dist(_xyz(p0), _xyz(curve_point_at_param(c, curve_param_at_length(c, mid)))) < d:
                lo = mid
            else:
                hi = mid
        cur = (lo + hi) / 2.0
        ss.append(cur)
        if cur >= total - 1e-9:
            break
    return ss


@component("Divide Distance", inputs=[P("Curve", "item"), P("Distance", "item", hint="number")],
           outputs=["Points", "Tangents", "Parameters"], ctx=True)
def divide_distance(ctx, c, distance):
    """Points a straight-line distance apart along the curve: each point is the first place along the curve, after the
    last one, that is the distance away from it (found to 1e-9 of the length)."""
    if distance <= 0:
        ctx.warn("Divide Distance: the distance must be above zero")
        return [], [], []
    ss = _chord_lengths(c, float(distance))
    return _divided(c, [curve_param_at_length(c, s) for s in ss])


def _frame_planes(c, n, mode, angle=0.0):
    """The planes at n + 1 points along the curve, and their parameters. mode "rmf": the X axis is carried along by
    projection (a rotation-minimising frame up to the sampling); "horizontal": the Z axis is the world Z;
    angle turns the X axis about the tangent."""
    if n < 1:
        return [], []
    us = [curve_param_at(c, k / float(n)) for k in range(n + 1)]
    planes = []
    prev_x = None
    for u in us:
        t = _unit(_xyz(curve_tangent_at_param(c, u)))
        if mode == "horizontal":
            h = (t[0], t[1], 0.0)
            x = _unit(h) if _len(h) > 0.0 else (1.0, 0.0, 0.0)
            y = _cross((0.0, 0.0, 1.0), x)
        else:
            if prev_x is None:
                v = (1.0, 0.0, 0.0) if abs(_dot(t, (1.0, 0.0, 0.0))) < 0.9 else (0.0, 1.0, 0.0)
                x = _unit(_sub(v, _mul(t, _dot(v, t))))
            else:
                x = _unit(_sub(prev_x, _mul(t, _dot(prev_x, t))))
            prev_x = x
            if angle:
                y0 = _cross(t, x)
                x = _add(_mul(x, _math.cos(angle)), _mul(y0, _math.sin(angle)))
            y = _cross(t, x)
        o = _xyz(curve_point_at_param(c, u))
        planes.append(Plane(_p3(o), _v3(x), _v3(y)))
    return planes, us


@component("Curve Frames", inputs=[P("Curve", "item"), P("Count", "item", hint="integer")],
           outputs=["Frames", "Parameters"], ctx=True)
def curve_frames(ctx, c, count):
    planes, us = _frame_planes(c, int(count), "rmf")
    return planes, us


@component("Horizontal Frames", inputs=[P("Curve", "item"), P("Count", "item", hint="integer")],
           outputs=["Frames", "Parameters"], ctx=True)
def horizontal_frames(ctx, c, count):
    planes, us = _frame_planes(c, int(count), "horizontal")
    return planes, us


@component("Perp Frames", inputs=[P("Curve", "item"), P("Count", "item", hint="integer"),
                                  P("Angle", "item", hint="number", default=0.0, optional=True)],
           outputs=["Frames", "Parameters"], ctx=True)
def perp_frames(ctx, c, count, angle):
    """Curve frames turned by the angle (radians) about the tangent. The angle's meaning in Grasshopper is taken
    as this turn; the rest of the frame is the curve frame."""
    planes, us = _frame_planes(c, int(count), "rmf", float(angle or 0.0))
    return planes, us


# ---- measures ----------------------------------------------------------------------------------------

@component("Length", inputs=[P("Curve", "item")], outputs=["Length"], ctx=True)
def length_of(ctx, c):
    return curve_length(c)


@component("Length(Line)", inputs=[P("Line", "item", hint="generic"), P("Length", "item", hint="number"),
                                   P("Strength", "item", hint="boolean", default=False, optional=True)],
           outputs=["Line"], ctx=True)
def length_of_line(ctx, ln, length, strength):
    """The line from the same start in the same direction, set to the length. Strength is not read: when it is true
    the warning says so and the line is still set to the length."""
    if not isinstance(ln, Line):
        raise TypeError("Length(Line): the input is not a line")
    if strength:
        ctx.warn("Length(Line): Strength is not read; the line is set to the length")
    d = _unit(_sub(_xyz(ln.To), _xyz(ln.From)))
    if _len(d) == 0.0:
        return None
    return Line(ln.From, _p3(_add(_xyz(ln.From), _mul(d, float(length)))))


@component("Length Domain", inputs=[P("Curve", "item"), P("Domain", "item", hint="interval")], outputs=["Length"], ctx=True)
def length_domain(ctx, c, dom):
    return curve_length_between(c, dom.T0, dom.T1)


@component("Length Parameter", inputs=[P("Curve", "item"), P("Parameter", "item", hint="number")],
           outputs=["Length-", "Length+"], ctx=True)
def length_parameter(ctx, c, u):
    """The length from the start to the parameter, and from the parameter to the end."""
    total = curve_length(c)
    before = curve_length_between(c, curve_domain(c).T0, u)
    return before, total - before


@component("Curve Domain", inputs=[P("Curve", "item"), P("Domain", "item", hint="interval", default=None, optional=True)],
           outputs=["Curve", "Domain"], ctx=True)
def curve_domain_component(ctx, c, dom):
    """The curve's domain. Setting a new domain (a second input) is not built."""
    if dom is not None:
        raise Unsupported("Curve Domain: setting a new domain is not built")
    return c, curve_domain(c)


@component("Closed", inputs=[P("Curve", "item")], outputs=["Closed", "Points"], ctx=True)
def closed(ctx, c):
    """Whether the curve closes on itself. The second output is not built and is left empty."""
    ctx.warn("Closed: the second output is not built")
    return curve_closed(c), None


@component("Planar", inputs=[P("Curve", "item")], outputs=["Planar", "Plane", "Deviation"], ctx=True)
def planar(ctx, c):
    ok, plane, dev = curve_planar(c)
    return ok, plane, dev


@component("Explode", inputs=[P("Curve", "item"), P("Recursive", "item", hint="boolean", default=False, optional=True)],
           outputs=["Segments", "Vertices"], ctx=True)
def explode(ctx, c, recursive):
    """A polyline gives its segments as lines and its points as vertices. A line gives itself and its two ends; a circle,
    arc or ellipse gives itself and its start (a closed curve has one vertex)."""
    kind, o = shape_of(c)
    if kind == "line":
        return [o], [Point3d(o.From), Point3d(o.To)]
    if kind == "poly":
        segs = [Line(o[i], o[i + 1]) for i in range(len(o) - 1)]
        return segs, [Point3d(p) for p in o]
    start = curve_point_at_param(c, curve_domain(c).T0)
    if curve_closed(c):
        return [c], [start]
    return [c], [start, curve_point_at_param(c, curve_domain(c).T1)]


def _join_pieces(curves, preserve):
    """The joined curves: lines and polylines whose ends meet (within CLOSE_TOL) become one polyline per chain; a
    chain of two points is a line. Anything else is passed on unchanged."""
    pieces, others = [], []
    for c in curves:
        pts = _chain_points(c)
        if pts is None or len(pts) < 2:
            others.append(c)
        else:
            pieces.append(pts)
    used = [False] * len(pieces)
    results = []

    def meets(a, b):
        return _dist(a, b) <= CLOSE_TOL

    for i in range(len(pieces)):
        if used[i]:
            continue
        used[i] = True
        chain = list(pieces[i])
        grew = True
        while grew:
            grew = False
            for j in range(len(pieces)):
                if used[j]:
                    continue
                pj = pieces[j]
                if meets(chain[-1], pj[0]):
                    chain += pj[1:]
                elif not preserve and meets(chain[-1], pj[-1]):
                    chain += list(reversed(pj))[1:]
                elif meets(chain[0], pj[-1]):
                    chain = pj[:-1] + chain
                elif not preserve and meets(chain[0], pj[0]):
                    chain = list(reversed(pj))[:-1] + chain
                else:
                    continue
                used[j] = True
                grew = True
                break
        if len(chain) == 2:
            results.append(Line(_p3(chain[0]), _p3(chain[1])))
        else:
            results.append(_pl([_p3(p) for p in chain]))
    return results + others


@component("Join Curves", inputs=[P("Curves", "list"), P("Preserve", "item", hint="boolean", default=True, optional=True)],
           outputs=["Curves"], ctx=True)
def join_curves(ctx, curves, preserve):
    """Lines and polylines whose ends meet are joined. Circles, arcs and ellipses are passed on unjoined."""
    return _join_pieces(list(curves), bool(preserve) if preserve is not None else True)


@component("Flip Curve", inputs=[P("Curve", "item"), P("Guide", "item", default=None, optional=True)],
           outputs=["Curve", "Flipped"], ctx=True)
def flip_curve(ctx, c, guide):
    """The curve with its direction reversed. A guide is not read."""
    if guide is not None:
        ctx.warn("Flip Curve: the guide is not read; the curve is reversed")
    kind, o = shape_of(c)
    if kind == "line":
        out = Line(o.To, o.From)
    elif kind == "poly":
        out = _pl(list(reversed([_p3(_xyz(p)) for p in o])))
    elif kind == "circle":
        out = Circle(Plane(o.Plane.Origin, o.Plane.XAxis, _v3(_mul(_xyz(o.Plane.YAxis), -1.0))), o.Radius)
    elif kind == "ellipse":
        out = Ellipse(Plane(o.Plane.Origin, o.Plane.XAxis, _v3(_mul(_xyz(o.Plane.YAxis), -1.0))), o.Radius1, o.Radius2)
    else:
        out = Arc(Plane(o.Plane.Origin, o.Plane.XAxis, _v3(_mul(_xyz(o.Plane.YAxis), -1.0))), o.Radius, 0.0)
        out.StartAngle = -o.EndAngle
        out.EndAngle = -o.StartAngle
    return out, True


# ---- offsets -------------------------------------------------------------------------------------

def _offset_poly_2d(pts, d, closed_):
    """The offset of a 2D polyline by d to its left (a positive d moves a counter-clockwise closed curve inward),
    with sharp (mitred) corners. pts has no repeated closing point."""
    n = len(pts)
    m = n if closed_ else n - 1
    segs = []   # (offset point on the segment's start, unit direction) for each segment
    for i in range(m):
        a, b = pts[i], pts[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = _math.hypot(dx, dy)
        if L == 0.0:
            raise ValueError("a zero-length segment cannot be offset")
        ux, uy = dx / L, dy / L
        segs.append(((a[0] - d * uy, a[1] + d * ux), (ux, uy)))

    def meet(s1, s2, fallback):
        """Where the offset lines of two segments cross (the fallback when they are parallel)."""
        (p1, d1), (p2, d2) = s1, s2
        den = d1[0] * d2[1] - d1[1] * d2[0]
        if abs(den) < 1e-12:
            return fallback
        t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den
        return (p1[0] + t * d1[0], p1[1] + t * d1[1])

    out = []
    if closed_:
        for k in range(n):
            out.append(meet(segs[(k - 1) % m], segs[k], segs[k][0]))
        out.append(out[0])
        return out
    # open: the first point is the first segment's offset start, the last is the last segment's offset end
    out.append(segs[0][0])
    for k in range(1, m):
        out.append(meet(segs[k - 1], segs[k], segs[k][0]))
    (lx, ly), (ux, uy) = segs[-1]
    L_last = _math.hypot(pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1])
    out.append((lx + ux * L_last, ly + uy * L_last))
    return out


def _offset_one(c, d, plane):
    kind, o = shape_of(c)
    if kind == "line":
        ax, ay, _ = _local(plane, o.From)
        bx, by, _ = _local(plane, o.To)
        L = _math.hypot(bx - ax, by - ay)
        if L == 0.0:
            return None
        nx, ny = -(by - ay) / L * d, (bx - ax) / L * d
        a = _on(plane, ax + nx, ay + ny)
        b = _on(plane, bx + nx, by + ny)
        return Line(a, b)
    if kind in ("circle", "arc"):
        s = _dot(_xyz(o.Plane.ZAxis), _xyz(plane.ZAxis))
        r = o.Radius - d if s >= 0 else o.Radius + d
        if r <= 0:
            return None
        if kind == "circle":
            return Circle(Plane(o.Plane.Origin, o.Plane.XAxis, o.Plane.YAxis), r)
        out = Arc(Plane(o.Plane.Origin, o.Plane.XAxis, o.Plane.YAxis), r, 0.0)
        out.StartAngle = o.StartAngle
        out.EndAngle = o.EndAngle
        return out
    if kind == "ellipse":
        raise Unsupported("offsetting an ellipse is not built")
    closed_ = curve_closed(c)
    pts = [_local(plane, p)[:2] for p in o]
    if closed_ and len(pts) > 1 and abs(pts[0][0] - pts[-1][0]) < CLOSE_TOL and abs(pts[0][1] - pts[-1][1]) < CLOSE_TOL:
        pts = pts[:-1]
    if len(pts) < 2:
        return None
    loc = _offset_poly_2d(pts, d, closed_)
    return _pl([_on(plane, x, y) for x, y in loc])


@component("Offset Curve", inputs=[P("Curve", "item"), P("Distance", "item", hint="number"), P("Plane", "item"),
                                   P("Corners", "item", hint="integer", default=1, optional=True)],
           outputs=["Curves"], names=("Offset Curve", "Offset"), ctx=True)
def offset_curve(ctx, c, d, plane, corners):
    """The offset curve in the plane: a positive distance is to the left of the curve's direction, seen from the
    plane's normal. Corners are always sharp (mitred); the corner setting is not read."""
    ctx.warn("Offset Curve: corners are always sharp")
    res = _offset_one(c, float(d), _plane(plane))
    return [res] if res is not None else []


@component("Offset Loose", inputs=[P("Curve", "item"), P("Distance", "item", hint="number"), P("Plane", "item")],
           outputs=["Curve"], ctx=True)
def offset_loose(ctx, c, d, plane):
    """As Offset Curve, for one curve (the loose form does not trim the result: this evaluator never trims)."""
    return _offset_one(c, float(d), _plane(plane))


@component("Extend Curve", inputs=[P("Curve", "item"), P("Type", "item", hint="integer", default=0, optional=True),
                                   P("Start Length", "item", hint="number", default=0.0, optional=True),
                                   P("End Length", "item", hint="number", default=0.0, optional=True)],
           outputs=["Curve"], ctx=True)
def extend_curve(ctx, c, kind_type, l0, l1):
    """A line or a polyline with its ends extended straight along the end segments. Other extension types are taken as
    straight; a closed curve or an arc cannot be extended here."""
    if kind_type:
        ctx.warn("Extend Curve: every extension is straight along the end (arc and smooth extensions are not built)")
    kind, o = shape_of(c)
    if kind == "line":
        a, b = _xyz(o.From), _xyz(o.To)
        d = _unit(_sub(b, a))
        if _len(d) == 0.0:
            return None
        return Line(_p3(_sub(a, _mul(d, float(l0 or 0.0)))), _p3(_add(b, _mul(d, float(l1 or 0.0)))))
    if kind == "poly":
        if curve_closed(c) or len(o) < 2:
            raise Unsupported("Extend Curve: a closed polyline cannot be extended")
        pts = [_xyz(p) for p in o]
        d0 = _unit(_sub(pts[0], pts[1]))
        d1 = _unit(_sub(pts[-1], pts[-2]))
        if l0:
            pts.insert(0, _add(pts[0], _mul(d0, float(l0))))
        if l1:
            pts.append(_add(pts[-1], _mul(d1, float(l1))))
        return _pl([_p3(p) for p in pts])
    raise Unsupported("Extend Curve: a circle, arc or ellipse is not extended here")


def _piece(c, u0, u1):
    """The part of the curve between two parameters of its domain, as a curve of the same kind where there is one."""
    kind, o = shape_of(c)
    if kind == "line":
        return Line(curve_point_at_param(c, u0), curve_point_at_param(c, u1))
    if kind == "poly":
        pts = [curve_point_at_param(c, u0)]
        for i in range(len(o)):
            if u0 < i < u1:
                pts.append(Point3d(o[i]))
        pts.append(curve_point_at_param(c, u1))
        return _pl(pts)
    if kind in ("circle", "arc"):
        base = 0.0 if kind == "circle" else o.StartAngle
        a = Arc(Plane(o.Plane), o.Radius, 0.0)
        a.StartAngle = base + u0
        a.EndAngle = base + u1
        return a
    return _pl([curve_point_at_param(c, u0 + (u1 - u0) * k / 64.0) for k in range(65)])


@component("Shatter", inputs=[P("Curve", "item"), P("Parameters", "list", hint="number")], outputs=["Segments"], ctx=True)
def shatter(ctx, c, params):
    """The curve cut at the parameters (those outside its domain are ignored)."""
    d = curve_domain(c)
    cuts = sorted(set(float(u) for u in params if d.T0 < float(u) < d.T1))
    bounds = [d.T0] + cuts + [d.T1]
    out = []
    for a, b in zip(bounds, bounds[1:]):
        if b > a:
            out.append(_piece(c, a, b))
    return out


@component("Sub Curve", inputs=[P("Curve", "item"), P("Domain", "item", hint="interval")], outputs=["Curve"], ctx=True)
def sub_curve(ctx, c, dom):
    d = curve_domain(c)
    a, b = _clamp(dom.T0, d.T0, d.T1), _clamp(dom.T1, d.T0, d.T1)
    if b <= a:
        return None
    return _piece(c, a, b)


@component("Control Points", inputs=[P("Curve", "item")], outputs=["Points", "Weights", "Knots"], ctx=True)
def control_points(ctx, c):
    """A line's two ends and a polyline's points, with weights of 1. A circle, arc or ellipse has no control points
    here (its NURBS form is not built). Knots are not built and are left empty."""
    kind, o = shape_of(c)
    if kind == "line":
        pts = [Point3d(o.From), Point3d(o.To)]
    elif kind == "poly":
        pts = [Point3d(p) for p in o]
    else:
        raise Unsupported("Control Points: the control points of a circle, arc or ellipse are not built")
    ctx.warn("Control Points: knots are not built")
    return pts, [1.0] * len(pts), None


@component("Discontinuity", inputs=[P("Curve", "item"), P("Level", "item", hint="integer", default=1, optional=True)],
           outputs=["Points", "Parameters"], ctx=True)
def discontinuity(ctx, c, level):
    """The corners of a polyline (every level is taken as a corner: a polyline has no smooth corners). A line, circle,
    arc or ellipse has none."""
    us = _kink_params(c)
    return [curve_point_at_param(c, u) for u in us], us


@component("Curve Closest Point", inputs=[P("Point", "item", hint="point"), P("Curve", "item")],
           outputs=["Point", "Parameter", "Distance"], ctx=True)
def curve_closest(ctx, p, c):
    near, u, dist = curve_closest_point(c, p)
    return near, u, dist


# ---- intersections -------------------------------------------------------------------------------

def _seg_closest(p1, q1, p2, q2):
    """(s, t, dist, c1, c2): the parameters (0..1) of the closest points of two segments, and those points."""
    d1, d2 = _sub(q1, p1), _sub(q2, p2)
    r = _sub(p1, p2)
    a, e = _dot(d1, d1), _dot(d2, d2)
    f = _dot(d2, r)
    eps = 1e-18
    if a <= eps and e <= eps:
        s = t = 0.0
    elif a <= eps:
        s, t = 0.0, _clamp(f / e, 0.0, 1.0)
    else:
        c = _dot(d1, r)
        if e <= eps:
            t, s = 0.0, _clamp(-c / a, 0.0, 1.0)
        else:
            b = _dot(d1, d2)
            denom = a * e - b * b
            s = _clamp((b * f - c * e) / denom, 0.0, 1.0) if denom > eps else 0.0
            t = (b * s + f) / e
            if t < 0.0:
                t, s = 0.0, _clamp(-c / a, 0.0, 1.0)
            elif t > 1.0:
                t, s = 1.0, _clamp((b - c) / a, 0.0, 1.0)
    c1 = _add(p1, _mul(d1, s))
    c2 = _add(p2, _mul(d2, t))
    return s, t, _dist(c1, c2), c1, c2


def _segments(c):
    """(p, q, base) for each segment of a line or polyline; the parameter of a point is base + its fraction."""
    kind, o = shape_of(c)
    if kind == "line":
        return [(_xyz(o.From), _xyz(o.To), 0.0)]
    return [(_xyz(o[i]), _xyz(o[i + 1]), float(i)) for i in range(len(o) - 1)]


def _circle_u(circ_kind, o, pt):
    """The parameter of a point on a circle or arc (in its own plane), or None when it is off the arc."""
    _, x, y = _axes(o.Plane)
    q = _sub(_xyz(pt), _xyz(o.Plane.Origin))
    ang = _math.atan2(_dot(q, y), _dot(q, x)) % TAU
    if circ_kind == "circle":
        return ang
    rel = (ang - o.StartAngle) % TAU
    sweep = abs(o.EndAngle - o.StartAngle)
    return rel if rel <= sweep + 1e-9 else None


def _intersections(a, b):
    """[(point, parameter on a, parameter on b)] for two curves. Lines, polylines, circles and arcs are read; an
    ellipse is not."""
    ka, oa = shape_of(a)
    kb, ob = shape_of(b)
    if ka == "ellipse" or kb == "ellipse":
        raise Unsupported("intersections with an ellipse are not built")
    out = []

    def add(pt, ua, ub):
        for p, _, _ in out:
            if _dist(p, pt) <= CLOSE_TOL:
                return
        out.append((pt, ua, ub))

    lin_a = ka in ("line", "poly")
    lin_b = kb in ("line", "poly")
    if lin_a and lin_b:
        for p1, q1, b1 in _segments(a):
            for p2, q2, b2 in _segments(b):
                s, t, dd, c1, c2 = _seg_closest(p1, q1, p2, q2)
                if dd <= CLOSE_TOL:
                    add(c1, b1 + s, b2 + t)
        return out
    if lin_a and not lin_b:
        return [(p, v, u) for p, u, v in _intersections(b, a)]
    if lin_b and not lin_a:
        # a circle or arc against segments
        o_c = oa
        _, x, y = _axes(o_c.Plane)
        n = _unit(_cross(x, y))
        org = _xyz(o_c.Plane.Origin)
        for p, q, base in _segments(b):
            fp, fq = _dot(_sub(p, org), n), _dot(_sub(q, org), n)
            if abs(fp - fq) < 1e-15:
                continue
            t = fp / (fp - fq)
            if t < -1e-12 or t > 1 + 1e-12:
                continue
            x_pt = _add(p, _mul(_sub(q, p), t))
            if abs(_dist(x_pt, org) - o_c.Radius) > 1e-6 * max(1.0, o_c.Radius):
                continue
            u = _circle_u(ka, o_c, _p3(x_pt))
            if u is None:
                continue
            add(_p3(x_pt), u, base + t)
        return out
    # circle or arc against circle or arc: they must lie in one plane
    pa, pb = oa.Plane, ob.Plane
    _, xa, ya = _axes(pa)
    na = _unit(_cross(xa, ya))
    oa_, ob_ = _xyz(pa.Origin), _xyz(pb.Origin)
    _, xb, yb = _axes(pb)
    nb = _unit(_cross(xb, yb))
    if abs(abs(_dot(na, nb)) - 1.0) > 1e-9 or abs(_dot(_sub(ob_, oa_), na)) > 1e-6:
        return out
    r1, r2 = oa.Radius, ob.Radius
    dvec = _sub(ob_, oa_)
    d = _len(dvec)
    if d == 0.0 or d > r1 + r2 + 1e-9 or d < abs(r1 - r2) - 1e-9:
        return out
    aa = (r1 * r1 - r2 * r2 + d * d) / (2.0 * d)
    h = _math.sqrt(max(r1 * r1 - aa * aa, 0.0))
    dirn = _unit(dvec)
    perp = _unit(_cross(na, dirn))
    base = _add(oa_, _mul(dirn, aa))
    for sgn in (1.0, -1.0):
        pt = _add(base, _mul(perp, sgn * h))
        ua = _circle_u(ka, oa, _p3(pt))
        ub = _circle_u(kb, ob, _p3(pt))
        if ua is not None and ub is not None:
            add(_p3(pt), ua, ub)
    return out


@component("Curve | Curve", inputs=[P("A", "item"), P("B", "item")], outputs=["Points", "ParametersA", "ParametersB"], ctx=True)
def curve_curve(ctx, a, b):
    hits = _intersections(a, b)
    return [_p3(p) for p, _, _ in hits], [u for _, u, _ in hits], [v for _, _, v in hits]


@component("Curve | Line", inputs=[P("Curve", "item"), P("Line", "item", hint="generic")],
           outputs=["Points", "Parameters", "Count"], ctx=True)
def curve_line(ctx, c, ln):
    """The curve's parameters at the points where it meets the line's segment. Count is the number of points."""
    hits = _intersections(c, ln)
    return [_p3(p) for p, _, _ in hits], [u for _, u, _ in hits], len(hits)


@component("Line | Line", inputs=[P("A", "item", hint="generic"), P("B", "item", hint="generic")],
           outputs=["tA", "tB", "pA", "pB"], ctx=True)
def line_line(ctx, a, b):
    """The closest points of the two lines (as infinite lines): their parameters (0 at From, 1 at To) and points."""
    d1 = _sub(_xyz(a.To), _xyz(a.From))
    d2 = _sub(_xyz(b.To), _xyz(b.From))
    r = _sub(_xyz(a.From), _xyz(b.From))
    A_, E = _dot(d1, d1), _dot(d2, d2)
    F = _dot(d2, r)
    C = _dot(d1, r)
    B = _dot(d1, d2)
    denom = A_ * E - B * B
    if abs(denom) < 1e-18 or A_ == 0.0 or E == 0.0:
        s = 0.0
        t = F / E if E else 0.0
    else:
        s = (B * F - C * E) / denom
        t = (B * s + F) / E
    pa = _add(_xyz(a.From), _mul(d1, s))
    pb = _add(_xyz(b.From), _mul(d2, t))
    return s, t, _p3(pa), _p3(pb)


@component("Line | Plane", inputs=[P("Line", "item", hint="generic"), P("Plane", "item")],
           outputs=["Point", "Parameter", "uv"], ctx=True)
def line_plane(ctx, ln, plane):
    """The point where the line's segment meets the plane (none when it is parallel or misses the segment)."""
    pl = _plane(plane)
    d = _sub(_xyz(ln.To), _xyz(ln.From))
    n = _unit(_cross(_xyz(pl.XAxis), _xyz(pl.YAxis)))
    den = _dot(d, n)
    if abs(den) < 1e-12:
        return None, None, None
    t = _dot(_sub(_xyz(pl.Origin), _xyz(ln.From)), n) / den
    if t < -1e-12 or t > 1 + 1e-12:
        return None, None, None
    pt = _add(_xyz(ln.From), _mul(d, t))
    x, y, _ = _local(pl, _p3(pt))
    return _p3(pt), t, Point2d(x, y)


def _plane_hits(c, pl):
    """(point, parameter, (u, v)) where the curve crosses the plane: segments by sign change, circles and arcs by the
    cosine solution."""
    n = _unit(_cross(_xyz(pl.XAxis), _xyz(pl.YAxis)))
    org = _xyz(pl.Origin)
    kind, o = shape_of(c)
    out = []

    def add(pt, u):
        for p, _, _ in out:
            if _dist(_xyz(p), _xyz(pt)) <= CLOSE_TOL:
                return
        x, y, _ = _local(pl, pt)
        out.append((pt, u, Point2d(x, y)))

    if kind in ("line", "poly"):
        for p, q, base in _segments(c):
            fp, fq = _dot(_sub(p, org), n), _dot(_sub(q, org), n)
            if fp * fq > 0 or (fp == 0 and fq == 0):
                continue
            t = 0.0 if fp == fq else fp / (fp - fq)
            add(_p3(_add(p, _mul(_sub(q, p), t))), base + t)
        return out
    if kind == "ellipse":
        raise Unsupported("a plane cut of an ellipse is not built")
    _, x, y = _axes(o.Plane)
    centre = _xyz(o.Plane.Origin)
    A_ = o.Radius * _dot(x, n)
    B_ = o.Radius * _dot(y, n)
    C0 = _dot(_sub(centre, org), n)
    R = _math.hypot(A_, B_)
    if R < 1e-12:
        return out
    cval = -C0 / R
    if abs(cval) > 1.0:
        return out
    phi = _math.atan2(B_, A_)
    acos = _math.acos(cval)
    for sgn in (1.0, -1.0):
        ang = (phi + sgn * acos) % TAU
        if kind == "circle":
            u = ang
        else:
            rel = (ang - o.StartAngle) % TAU
            if rel > abs(o.EndAngle - o.StartAngle) + 1e-9:
                continue
            u = rel
        add(curve_point_at_param(c, u), u)
    return out


@component("Curve | Plane", inputs=[P("Curve", "item"), P("Plane", "item")],
           outputs=["Points", "Parameters", "uv"], ctx=True)
def curve_plane(ctx, c, plane):
    hits = _plane_hits(c, _plane(plane))
    return [p for p, _, _ in hits], [u for _, u, _ in hits], [uv for _, _, uv in hits]


@component("Multiple Curves", inputs=[P("Curves", "list")],
           outputs=["Points", "iA", "iB", "tA", "tB"], ctx=True)
def multiple_curves(ctx, curves):
    """Every pair of curves, each pair's intersections (curve | curve). iA and iB are the indexes of the two curves."""
    pts, ia, ib, ta, tb = [], [], [], [], []
    cs = list(curves)
    for i in range(len(cs)):
        for j in range(i + 1, len(cs)):
            for p, u, v in _intersections(cs[i], cs[j]):
                pts.append(_p3(p))
                ia.append(i)
                ib.append(j)
                ta.append(u)
                tb.append(v)
    return pts, ia, ib, ta, tb


# ---- conversions and simplification -------------------------------------------------------------

@component("Curve To Polyline", inputs=[P("Curve", "item"), P("Distance Tolerance", "item", hint="number"),
                                        P("Angle Tolerance", "item", hint="number", default=0.0, optional=True),
                                        P("Min Edge", "item", hint="number", default=0.0, optional=True),
                                        P("Max Edge", "item", hint="number", default=0.0, optional=True)],
           outputs=["Polyline", "Segments"], ctx=True)
def curve_to_polyline(ctx, c, td, ta, emin, emax):
    """Circles, arcs and ellipses become chords whose sagitta (distance from the chord to the arc) is at most the
    distance tolerance. The angle and edge limits are not read."""
    if ta or emin or emax:
        ctx.warn("Curve To Polyline: the angle and edge limits are not read; the distance tolerance sets the chords")
    kind, o = shape_of(c)
    if kind == "line":
        return _pl([_p3(_xyz(o.From)), _p3(_xyz(o.To))]), 1
    if kind == "poly":
        return _pl([Point3d(p) for p in o]), max(len(o) - 1, 0)
    n = 64
    if kind in ("circle", "arc") and td and td > 0:
        r = abs(o.Radius)
        sweep = TAU if kind == "circle" else abs(o.EndAngle - o.StartAngle)
        if r > td:
            theta = 2.0 * _math.acos(1.0 - float(td) / r)
            n = max(4, int(_math.ceil(sweep / theta)))
    poly = as_polyline(c, n)
    return _pl([Point3d(p) for p in poly]), n


@component("Simplify Curve", inputs=[P("Curve", "item"), P("Distance", "item", hint="number", default=0.0, optional=True),
                                     P("Angle", "item", hint="number", default=0.0, optional=True)],
           outputs=["Curve", "Simplified"], ctx=True)
def simplify_curve(ctx, c, dist, ang):
    """A polyline without the points that lie within the distance of the line through their neighbours, or that
    turn by less than the angle. Other curves pass unchanged."""
    kind, o = shape_of(c)
    if kind != "poly" or len(o) < 3:
        return c, False
    pl = Polyline(o)
    changed = False
    if dist and dist > 0:
        changed = pl.ReduceSegments(float(dist)) or changed
    if ang and ang > 0:
        changed = pl.MergeColinearSegments(float(ang)) or changed
    return _pl(list(pl)), changed


def _rdp(pts, eps):
    n = len(pts)
    if n < 3:
        return list(range(n))
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        i, j = stack.pop()
        a, b = pts[i], pts[j]
        dmax, idx = -1.0, None
        for k in range(i + 1, j):
            d2 = _sub(b, a)
            L2 = _dot(d2, d2)
            t = 0.0 if L2 == 0.0 else _clamp(_dot(_sub(pts[k], a), d2) / L2, 0.0, 1.0)
            dd = _dist(_add(a, _mul(d2, t)), pts[k])
            if dd > dmax:
                dmax, idx = dd, k
        if idx is not None and dmax > eps:
            keep[idx] = True
            stack.append((i, idx))
            stack.append((idx, j))
    return [k for k in range(n) if keep[k]]


@component("Reduce", inputs=[P("Polyline", "item"), P("Tolerance", "item", hint="number")],
           outputs=["Polyline", "Removed"], ctx=True)
def reduce_polyline(ctx, c, tol):
    """Ramer-Douglas-Peucker: keeps the points that are more than the tolerance from the simplified line.
    Removed is the number of points taken out."""
    pts = _chain_points(c)
    if pts is None:
        raise TypeError("Reduce: the input is not a polyline or a line")
    keep = _rdp(pts, float(tol))
    return _pl([_p3(pts[k]) for k in keep]), len(pts) - len(keep)


@component("Rebuild Curve", inputs=[P("Curve", "item"), P("Degree", "item", hint="integer", default=3, optional=True),
                                    P("Count", "item", hint="integer"), P("Type", "item", hint="integer", default=0, optional=True)],
           outputs=["Curve"], ctx=True)
def rebuild_curve(ctx, c, degree, count, kind_type):
    """The curve resampled to Count points evenly spaced by length, as a polyline. The degree and type are not read."""
    n = int(count)
    if n < 2:
        return None
    ctx.warn("Rebuild Curve: the result is a polyline through evenly spaced points (degree and type are not read)")
    return _pl([_p3(p) for p in curve_points(c, n)])


@component("Fit Curve", inputs=[P("Curve", "item"), P("Degree", "item", hint="integer", default=3, optional=True),
                                P("Tolerance", "item", hint="number", default=0.0, optional=True)],
           outputs=["Curve"], ctx=True)
def fit_curve(ctx, c, degree, tol):
    """The curve as a 64-segment polyline through points on it. The degree and tolerance are not read."""
    ctx.warn("Fit Curve: the result is a 64-segment polyline through points on the curve")
    return as_polyline(c, 64)


@component("Tween Curve", inputs=[P("A", "item"), P("B", "item"), P("Factor", "item", hint="number")],
           outputs=["Tween"], ctx=True)
def tween_curve(ctx, a, b, factor):
    """Points at the same fractions of each curve's length, blended by the factor (0 is A, 1 is B); a 64-segment polyline."""
    ctx.warn("Tween Curve: blended by length fraction; the result is a 64-segment polyline")
    pa = curve_points(a, 65)
    pb = curve_points(b, 65)
    f = float(factor)
    return _pl([_p3(_add(_xyz(p), _mul(_sub(_xyz(q), _xyz(p)), f))) for p, q in zip(pa, pb)])


# ---- point in curve -----------------------------------------------------------------------------

def _inside(c, pt):
    """2 when the point is inside a closed planar curve, 0 otherwise (the point is taken as on the curve's plane)."""
    kind, o = shape_of(c)
    if not curve_closed(c):
        return 0
    if kind == "circle":
        x, y, _ = _local(o.Plane, pt)
        return 2 if x * x + y * y < o.Radius * o.Radius else 0
    if kind == "ellipse":
        x, y, _ = _local(o.Plane, pt)
        return 2 if (x / o.Radius1) ** 2 + (y / o.Radius2) ** 2 < 1.0 else 0
    if kind != "poly":
        return 0
    ok, plane, _ = curve_planar(c)
    if not ok:
        return 0
    px, py, _ = _local(plane, pt)
    pts = [_local(plane, p)[:2] for p in o]
    if len(pts) > 1 and abs(pts[0][0] - pts[-1][0]) < CLOSE_TOL and abs(pts[0][1] - pts[-1][1]) < CLOSE_TOL:
        pts = pts[:-1]
    crossings = False
    k = len(pts)
    for i in range(k):
        (x1, y1), (x2, y2) = pts[i], pts[(i + 1) % k]
        if (y1 > py) != (y2 > py):
            xc = x1 + (py - y1) * (x2 - x1) / (y2 - y1)
            if px < xc:
                crossings = not crossings
    return 2 if crossings else 0


def _point_result(c, p):
    near, _, dist = curve_closest_point(c, p)
    if dist <= CLOSE_TOL:
        return 1, near
    if not curve_closed(c):
        return 0, near
    ok, plane, dev = curve_planar(c)
    if not ok or abs(_dot(_sub(_xyz(p), _xyz(plane.Origin)), _unit(_cross(_xyz(plane.XAxis), _xyz(plane.YAxis))))) > 1e-6:
        return 0, near
    return _inside(c, p), near


@component("Point In Curve", inputs=[P("Point", "item", hint="point"), P("Curve", "item")],
           outputs=["Result", "Point"], ctx=True)
def point_in_curve(ctx, p, c):
    """2 when the point is inside the closed planar curve, 1 when it is on the curve, 0 when outside. Point is the
    curve's closest point to the point."""
    return _point_result(c, p)


@component("Point in Curves", inputs=[P("Point", "item", hint="point"), P("Curves", "list")],
           outputs=["Result", "Index", "Point"], ctx=True)
def point_in_curves(ctx, p, curves):
    """The highest result over the curves (2 inside one, else 1 on one, else 0). Index is the first curve with that
    result, or the nearest curve when every result is 0. Point is that curve's closest point."""
    cs = list(curves)
    if not cs:
        return 0, None, None
    results = [_point_result(c, p) for c in cs]
    best = max(r for r, _ in results)
    if best > 0:
        i = next(k for k, (r, _) in enumerate(results) if r == best)
    else:
        i = min(range(len(cs)), key=lambda k: _dist(_xyz(results[k][1]), _xyz(p)))
    return results[i][0], i, results[i][1]
