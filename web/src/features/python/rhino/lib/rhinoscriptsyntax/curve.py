"""rhinoscriptsyntax curves: drawing, reading, measuring and editing lines, polylines, arcs, circles and ellipses.

Rodeo has no NURBS curve. A line, a polyline, an arc, a circle and an ellipse are what the drawing holds;
a curve through points or with control points is drawn as a Rodeo polyline with curve vertices (flat), or
sampled into a 3D polyline (off the XY plane). The sampled cases say "partly" in their docstrings.

Parameters follow Rhino: a line runs 0 to 1, a polyline 0 to its segment count, an arc or an ellipse
0 to its sweep in radians. Rodeo's curves are single curves, so a segment_index is accepted and ignored
(except by CurveLength, which keeps its per-segment reading for polylines).
"""

import json as _json
import math as _math

import vs as _vs

from . import _core as _c

try:  # another team writes Rhino.Geometry; until it has Point3d a point is a plain tuple
    from Rhino.Geometry import Point3d as _Point3d
except ImportError:
    _Point3d = None

__all__ = [
    "AddArc", "AddArc3Pt", "AddArcPtTanPt", "AddCircle", "AddCircle3Pt", "AddCurve", "AddEllipse", "AddEllipse3Pt",
    "AddInterpCurve", "AddLine", "AddNurbsCurve", "AddPolyline", "AddRectangle", "AddSpiral",
    "ArcAngle", "ArcCenterPoint", "ArcMidPoint", "ArcRadius",
    "ChangeCurveDegree", "CircleCenterPoint", "CircleCircumference", "CircleRadius", "CloseCurve",
    "ConvertCurveToPolyline", "CurveAreaCentroid", "CurveArea", "CurveArcLengthPoint", "CurveClosestPoint",
    "CurveCurveIntersection", "CurveCurvature", "CurveDegree", "CurveDim", "CurveDirectionsMatch", "CurveDomain",
    "CurveEditPoints", "CurveEndPoint", "CurveLength", "CurveMidPoint", "CurveNormal", "CurveNormalizedParameter",
    "CurveParameter", "CurvePlane", "CurvePointCount", "CurvePoints", "CurveSeam", "CurveStartPoint", "CurveTangent",
    "DivideCurve", "DivideCurveEquidistant", "DivideCurveLength", "EllipseCenterPoint", "EllipseQuadPoints",
    "EvaluateCurve", "ExplodeCurves", "ExtendCurveLength", "InsertCurveKnot", "IsArc", "IsCircle", "IsCurve",
    "IsCurveClosable", "IsCurveClosed", "IsCurveInPlane", "IsCurveLinear", "IsCurvePeriodic", "IsCurvePlanar",
    "IsEllipse", "IsLine", "IsPointOnCurve", "IsPolyCurve", "IsPolyline", "JoinCurves", "LineFitFromPoints",
    "MakeCurveNonPeriodic", "OffsetCurve", "PointInPlanarClosedCurve", "PolylineVertices", "ReverseCurve",
    "SimplifyCurve", "SplitCurve", "TrimCurve",
]

_TAU = 2.0 * _math.pi
_NEAR = 1e-9
_CURVED = ("bezier", "cubic", "arc", "through")


# ---- small vector helpers (drawing units, 3-tuples) ----------------------------------------------

def _out(p):
    """A point out of this module: a Point3d when Rhino.Geometry has one, else a 3-tuple of floats."""
    x, y, z = float(p[0]), float(p[1]), float(p[2])
    return _Point3d(x, y, z) if _Point3d is not None else (x, y, z)


def _outs(pts):
    return [_out(p) for p in pts]


def _p3(p, what="a point"):
    q = _c.pt(p)
    if q is None:
        raise ValueError("%s needs a point, not %r" % (what, p))
    return q


def _add3(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _sub3(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _mul3(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def _dot3(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross3(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _len3(a):
    return _math.sqrt(_dot3(a, a))


def _unit3(a, what="a zero vector"):
    n = _len3(a)
    if n < 1e-12:
        raise ValueError("%s has no direction" % what)
    return (a[0] / n, a[1] / n, a[2] / n)


def _dist(a, b):
    return _len3(_sub3(a, b))


def _tol():
    """The document's absolute tolerance: 0.01 mm, in drawing units."""
    return _c.un(0.01)


def _ccw(u, v, n):
    """The angle in radians from u to v, turning about the unit normal n, in [0, 2 pi)."""
    return _math.atan2(_dot3(_cross3(u, v), n), _dot3(u, v)) % _TAU


def _world(p):
    return (p[0], p[1], p[2])


# ---- planes -----------------------------------------------------------------------------------------

_WORLD = ((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))


def _frame(plane):
    """(origin, x axis, y axis, z axis), unit and in drawing units, of a plane.

    Takes a Plane object (Origin, XAxis, YAxis), a point (the world XY plane there), None (the world XY
    plane at the origin), or a list of origin, x point and y point.
    """
    if plane is None:
        return _WORLD
    if _is_plane(plane):
        o = _p3(plane.Origin, "a plane's origin")
        x = _unit3(_p3(plane.XAxis, "a plane's x axis"), "a plane's x axis")
        y = _p3(plane.YAxis, "a plane's y axis")
    else:
        # a point (Point3d has an Origin attribute too, so it is tested after the plane's axes)
        p = _c.pt(plane)
        if p is not None:
            return (p, (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))
        try:
            seq = list(plane)
        except TypeError:
            raise ValueError("a plane is a Rhino Plane, an origin point, or a list of origin, x point and y point, got %r" % (plane,))
        if len(seq) != 3:
            raise ValueError("a plane is an origin with an x and a y axis")
        o, x, y = _p3(seq[0], "a plane's origin"), _unit3(_p3(seq[1], "a plane's x axis")), _p3(seq[2], "a plane's y axis")
    z = _unit3(_cross3(x, y), "a plane's axes")
    y = _cross3(z, x)
    return (o, x, y, z)


def _is_plane(x):
    """True for a plane: an object with an origin and both x and y axes (a Point3d has an origin too, but no axes)."""
    return hasattr(x, "XAxis") and hasattr(x, "YAxis") and hasattr(x, "Origin")


def _is_world(f):
    """True when the frame is the world XY plane, so the drawing can use its own circle and arc calls."""
    x, y = f[1], f[2]
    return abs(x[0] - 1) < _NEAR and abs(x[1]) < _NEAR and abs(y[0]) < _NEAR and abs(y[1] - 1) < _NEAR


def _frame_out(f):
    """A plane out of this module: a Plane when Rhino.Geometry has one (not yet), else (origin, x axis, y axis)."""
    return (_out(f[0]), _out(f[1]), _out(f[2]))


# ---- sampling and emitting ------------------------------------------------------------------------

def _steps(sweep_deg):
    """How many steps an arc of this sweep is cut into: about 48 for a full turn."""
    return max(8, int(_math.ceil(abs(sweep_deg) / 7.5)))


def _ring_pts(f, rx, ry, a0, sweep):
    """Points round an ellipse (or circle) in frame f, from angle a0 through sweep (degrees), drawing units."""
    origin, x, y = f[0], f[1], f[2]
    n = _steps(sweep)
    full = abs(sweep) >= 360
    count = n if full else n + 1
    out = []
    for i in range(count):
        t = _math.radians(a0 + sweep * i / n)
        p = _add3(origin, _add3(_mul3(x, rx * _math.cos(t)), _mul3(y, ry * _math.sin(t))))
        out.append(p)
    return out


def _emit_ring(f, rx, ry, a0, sweep):
    """An arc, circle or ellipse in frame f: the drawing's own arc when the frame is the world XY plane at z 0.

    Anything else is a polyline of sampled points (2D when they are all at z 0, else 3D).
    """
    if _is_world(f) and abs(f[0][2]) < _NEAR:
        return _c.guid(_vs._add_arc(_c.mm(f[0][0]), _c.mm(f[0][1]), _c.mm(rx), _c.mm(ry), float(a0), float(sweep)))
    return _c.add_polyline(_ring_pts(f, rx, ry, a0, sweep), abs(sweep) >= 360)


def _arc_from(c, n, u, r, sweep_deg):
    """A circular arc of radius r round the centre c, about the unit normal n, from the direction u, sweep degrees."""
    if abs(n[0]) < _NEAR and abs(n[1]) < _NEAR and n[2] > 0 and abs(c[2]) < _NEAR:
        a0 = _math.degrees(_math.atan2(u[1], u[0]))
        return _emit_ring(((c[0], c[1], c[2]), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)), r, r, a0, sweep_deg)
    x = _unit3(u)
    y = _cross3(n, x)
    return _emit_ring((c, x, y, n), r, r, 0.0, sweep_deg)


def _circumcircle(a, b, c):
    """(centre, radius, unit normal) of the circle through three points."""
    u = _sub3(b, a)
    v = _sub3(c, a)
    n = _cross3(u, v)
    nn = _dot3(n, n)
    if nn < 1e-18:
        raise ValueError("the three points are on one line")
    uu, vv = _dot3(u, u), _dot3(v, v)
    d = _mul3(_add3(_mul3(_cross3(n, u), vv), _mul3(_cross3(v, n), uu)), 1.0 / (2.0 * nn))
    centre = _add3(a, d)
    return centre, _len3(d), _unit3(n)


def _add_verts(verts, closed):
    """A Rodeo polyline with its vertex kinds. verts are [x, y, kind, radius] in drawing units."""
    if all(v[2] == "corner" for v in verts):
        return _c.guid(_vs._add_poly([(_c.mm(v[0]), _c.mm(v[1])) for v in verts], bool(closed)))
    mmv = [[_c.mm(v[0]), _c.mm(v[1]), v[2], _c.mm(v[3])] for v in verts]
    shape = {
        "kind": "polyline", "points": [{"x": v[0], "y": v[1]} for v in mmv], "closed": bool(closed),
        "vertices": [v[2] for v in mmv], "radii": [v[3] for v in mmv],
    }
    copy = {"kind": "polyline", "pts": [[v[0], v[1]] for v in mmv], "verts": mmv, "closed": bool(closed)}
    return _c.guid(_vs._add(shape, copy))


def _catmull(points, closed, per_span=16):
    """Points on a Catmull-Rom spline through points, per_span samples in each span (a 3D sampled curve)."""
    n = len(points)
    out = []
    spans = n if closed else n - 1
    for i in range(spans):
        p0 = points[(i - 1) % n] if closed else points[max(i - 1, 0)]
        p1 = points[i % n]
        p2 = points[(i + 1) % n]
        p3 = points[(i + 2) % n] if closed else points[min(i + 2, n - 1)]
        for k in range(per_span):
            t = k / per_span
            t2, t3 = t * t, t * t * t
            p = []
            for j in range(3):
                p.append(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3))
            out.append(tuple(p))
    if not closed:
        out.append(tuple(points[-1]))
    return out


def _bspline(points, degree, knots=None, per_span=16):
    """Points on a B-spline of the degree through control points, per_span samples in each knot span.

    Without knots the knot vector is clamped and uniform, so the curve starts and ends at its end points.
    """
    n_pts = len(points)
    p = degree
    if knots is None:
        inner = [j / float(n_pts - p) for j in range(1, n_pts - p)]
        knots = [0.0] * (p + 1) + inner + [1.0] * (p + 1)
    if len(knots) != n_pts + p + 1:
        raise ValueError("the knot vector needs %d values for %d points of degree %d" % (n_pts + p + 1, n_pts, p))
    lo, hi = knots[p], knots[n_pts]

    def basis(i, k, t):
        if k == 0:
            return 1.0 if knots[i] <= t < knots[i + 1] else 0.0
        left = 0.0
        d1 = knots[i + k] - knots[i]
        if d1 > 0:
            left = (t - knots[i]) / d1 * basis(i, k - 1, t)
        right = 0.0
        d2 = knots[i + k + 1] - knots[i + 1]
        if d2 > 0:
            right = (knots[i + k + 1] - t) / d2 * basis(i + 1, k - 1, t)
        return left + right

    out = []
    for s in range(p, n_pts):
        a, b = knots[s], knots[s + 1]
        if b <= a:
            continue
        for k in range(per_span):
            t = a + (b - a) * k / per_span
            out.append(_bspline_at(points, p, knots, t, basis))
    # the curve ends at its last point (the knot span loop stops just short of the end)
    if hi > lo:
        out.append(tuple(points[-1]))
    return out


def _bspline_at(points, p, knots, t, basis):
    acc = [0.0, 0.0, 0.0]
    for i, q in enumerate(points):
        w = basis(i, p, t)
        if w:
            for j in range(3):
                acc[j] += w * q[j]
    return tuple(acc)


# ---- reading a curve ----------------------------------------------------------------------------------

def _poly_pts(o):
    """A polyline's or polygon's points in drawing units: 3D for a 3D polygon the drawing holds, else its own points."""
    if o["type"] == 25 and not str(o["id"]).startswith("new:"):
        raw = _json.loads(_vs._host("Points3D", o["id"]))
        if raw is None:
            return []
        pts = _vs._t3_world({"pts": raw}, _vs._t3_m(o["id"]))
        return [(_c.un(p[0]), _c.un(p[1]), _c.un(p[2])) for p in pts]
    return _c.points_of(o)


def _model(o):
    """A curve's geometry in drawing units, or None for anything that isn't a curve.

    {"kind": "line" | "poly" | "arc", "pts": ..., "closed": ...} for a line or a polyline (pts are its points, its
    curved vertices sampled), and {"kind": "arc", "c", "rx", "ry", "a0", "sweep", "closed"} for an arc, circle or
    ellipse. The arc's frame is the world XY plane at its centre.
    """
    if o is None:
        return None
    g = o.get("shape") or {}
    k = g.get("kind")
    if k == "line":
        a, b = _c.points_of(o)[:2]
        return {"kind": "line", "pts": [a, b], "closed": False}
    if k in ("polygon", "polyline", "rect", "roundrect"):
        pts = _poly_pts(o)
        closed = bool(g.get("closed")) or k in ("rect", "roundrect")
        verts = g.get("verts")
        if verts and any(v[2] in _CURVED for v in verts):
            pts = _sample_verts(verts, closed)
        return {"kind": "poly", "pts": pts, "closed": closed}
    if k == "arc":
        c = g["center"]
        sweep = float(g["sweep"])
        return {
            "kind": "arc", "c": (_c.un(c[0]), _c.un(c[1]), 0.0), "rx": _c.un(g["rx"]), "ry": _c.un(g["ry"]),
            "a0": float(g["start"]), "sweep": sweep, "closed": abs(sweep) >= 360,
        }
    return None


def _sample_verts(verts, closed):
    """A polyline with curved vertices, sampled: corners are points, curve vertices run through Catmull-Rom."""
    pts = [(_c.un(v[0]), _c.un(v[1]), 0.0) for v in verts]
    if all(v[2] not in _CURVED for v in verts):
        return pts
    return _catmull(pts, closed)


def _is_circle(m):
    return m is not None and m["kind"] == "arc" and abs(m["rx"] - m["ry"]) < _NEAR and m["closed"]


def _segs(m):
    """A line or polyline's segments as (a, b) pairs, closing segment included when closed."""
    pts = m["pts"]
    n = len(pts)
    count = n if m["closed"] else n - 1
    return [(pts[i], pts[(i + 1) % n]) for i in range(count)]


def _seg_domain(m):
    """The domain of a model as (lo, hi)."""
    if m["kind"] == "line":
        return 0.0, 1.0
    if m["kind"] == "poly":
        return 0.0, float(len(_segs(m)))
    return 0.0, _math.radians(abs(m["sweep"]))


def _eval(m, t):
    """The point at parameter t of a model, in drawing units."""
    if m["kind"] == "line":
        a, b = m["pts"]
        return _add3(a, _mul3(_sub3(b, a), t))
    if m["kind"] == "poly":
        segs = _segs(m)
        i = min(max(int(_math.floor(t)), 0), len(segs) - 1)
        a, b = segs[i]
        return _add3(a, _mul3(_sub3(b, a), t - i))
    sgn = 1.0 if m["sweep"] >= 0 else -1.0
    th = _math.radians(m["a0"]) + sgn * t
    return (m["c"][0] + m["rx"] * _math.cos(th), m["c"][1] + m["ry"] * _math.sin(th), m["c"][2])


def _tangent(m, t):
    """The unit tangent at parameter t of a model."""
    if m["kind"] == "line":
        a, b = m["pts"]
        return _unit3(_sub3(b, a))
    if m["kind"] == "poly":
        segs = _segs(m)
        i = min(max(int(_math.floor(t)), 0), len(segs) - 1)
        a, b = segs[i]
        return _unit3(_sub3(b, a))
    sgn = 1.0 if m["sweep"] >= 0 else -1.0
    th = _math.radians(m["a0"]) + sgn * t
    return _unit3((-m["rx"] * _math.sin(th) * sgn, m["ry"] * _math.cos(th) * sgn, 0.0))


def _nearest_param(m, p):
    """The parameter of the point on a model nearest to p."""
    if m["kind"] == "line":
        a, b = m["pts"]
        d = _sub3(b, a)
        dd = _dot3(d, d)
        if dd < 1e-18:
            return 0.0
        return min(max(_dot3(_sub3(p, a), d) / dd, 0.0), 1.0)
    if m["kind"] == "poly":
        best, bt = None, 0.0
        for i, (a, b) in enumerate(_segs(m)):
            d = _sub3(b, a)
            dd = _dot3(d, d)
            s = 0.0 if dd < 1e-18 else min(max(_dot3(_sub3(p, a), d) / dd, 0.0), 1.0)
            q = _add3(a, _mul3(d, s))
            dist = _dist(q, p)
            if best is None or dist < best:
                best, bt = dist, i + s
        return bt
    lo, hi = _seg_domain(m)
    sgn = 1.0 if m["sweep"] >= 0 else -1.0
    if _is_circle(m) or abs(m["rx"] - m["ry"]) < _NEAR:
        th = _math.atan2(p[1] - m["c"][1], p[0] - m["c"][0])
        rel = ((th - _math.radians(m["a0"])) * sgn) % _TAU
        if not m["closed"] and rel > hi:
            end_a = _eval(m, hi)
            start_a = _eval(m, lo)
            return hi if _dist(end_a, p) < _dist(start_a, p) else lo
        return min(rel, hi) if not m["closed"] else rel
    steps = 2000
    best, bt = None, lo
    for k in range(steps + 1):
        t = lo + (hi - lo) * k / steps
        dd = _dist(_eval(m, t), p)
        if best is None or dd < best:
            best, bt = dd, t
    return bt


def _length(m):
    """A model's length in drawing units."""
    if m["kind"] == "line":
        return _dist(m["pts"][0], m["pts"][1])
    if m["kind"] == "poly":
        return sum(_dist(a, b) for a, b in _segs(m))
    sweep = _math.radians(abs(m["sweep"]))
    if abs(m["rx"] - m["ry"]) < _NEAR:
        return m["rx"] * sweep
    # an ellipse arc by Simpson's rule on its speed
    steps = 2000
    total = 0.0
    for k in range(steps + 1):
        w = 1 if k in (0, steps) else (4 if k % 2 else 2)
        total += w * _speed(m, sweep * k / steps)
    return total * sweep / steps / 3.0


def _speed(m, t):
    """The speed of an arc or ellipse at parameter t (drawing units per radian)."""
    sgn = 1.0 if m["sweep"] >= 0 else -1.0
    th = _math.radians(m["a0"]) + sgn * t
    return _math.sqrt((m["rx"] * _math.sin(th)) ** 2 + (m["ry"] * _math.cos(th)) ** 2)


def _arc_point(m, s):
    """The point a length s (drawing units) along a model from its start."""
    total = _length(m)
    if m["kind"] == "line":
        a, b = m["pts"]
        return _add3(a, _mul3(_sub3(b, a), s / total if total else 0.0))
    if m["kind"] == "poly":
        left = s
        for a, b in _segs(m):
            d = _dist(a, b)
            if left <= d or (a, b) == _segs(m)[-1]:
                return _add3(a, _mul3(_sub3(b, a), (left / d) if d else 0.0))
            left -= d
    if abs(m["rx"] - m["ry"]) < _NEAR:
        return _eval(m, s / m["rx"])
    lo, hi = _seg_domain(m)
    steps = 2000
    acc = 0.0
    prev = _eval(m, lo)
    for k in range(1, steps + 1):
        t = lo + (hi - lo) * k / steps
        q = _eval(m, t)
        seg = _dist(prev, q)
        if acc + seg >= s:
            return _eval(m, t - (hi - lo) / steps * ((acc + seg - s) / seg if seg else 0.0))
        acc += seg
        prev = q
    return _eval(m, hi)


def _get(curve_id):
    """The model of a curve object by id, or None."""
    return _model(_c.obj(curve_id))


# ---- drawing curves -----------------------------------------------------------------------------------

def AddLine(start, end):
    """Adds a straight line from start to end and returns its id.

    start and end are points, (x, y) or (x, y, z), in drawing units.
    """
    a, b = _c.pt(start), _c.pt(end)
    if a is None or b is None:
        raise ValueError("AddLine needs two points")
    return _c.add_line(a, b)


def AddPolyline(points, replace_id=None):
    """Adds a polyline through points and returns its id.

    A polyline whose last point is its first point is closed (the repeated point is dropped, as Rhino
    does), otherwise it is open. replace_id: the id of a polyline to replace. Rodeo can't keep an id,
    so the old polyline is deleted and the new one, with a new id, is returned. The new one goes on the
    current layer and class, not on the old one's.
    """
    pts = [_c.pt(p) for p in points]
    if len(pts) < 2 or None in pts:
        raise ValueError("AddPolyline needs at least two points")
    closed = len(pts) >= 4 and _same_point(pts[0], pts[-1])
    if closed:
        pts = pts[:-1]
    if replace_id is not None:
        _c.need(replace_id, "AddPolyline")
        _c.delete([str(replace_id)])
    return _c.add_polyline(pts, closed)


def _same_point(a, b):
    """True when two points (drawing units) are within the document's tolerance of each other."""
    tol = _tol()
    return all(abs(a[k] - b[k]) <= tol for k in range(3))


def AddCircle(plane_or_center, radius):
    """Adds a circle and returns its id. Takes a centre point (the world XY plane there) or a plane.

    A circle off the XY plane is drawn as a 48-sided 3D polyline.
    """
    r = float(radius)
    if r <= 0:
        raise ValueError("AddCircle needs a radius above 0")
    if _is_plane(plane_or_center):
        return _emit_ring(_frame(plane_or_center), r, r, 0.0, 360.0)
    c = _c.pt(plane_or_center)
    if c is None:
        raise ValueError("AddCircle needs a centre point or a plane")
    return _c.add_circle(c, r)


def AddCircle3Pt(first, second, third):
    """Adds a circle through three points and returns its id.

    A circle in the world XY plane is a circle; one in another plane is a 3D polyline (partly: it has no
    plane of its own). Three points on one line raise ValueError.
    """
    a, b, c = _p3(first), _p3(second), _p3(third)
    centre, r, n = _circumcircle(a, b, c)
    return _arc_from(centre, n, _sub3(a, centre), r, 360.0)


def AddArc(plane, radius, angle_degrees):
    """Adds an arc and returns its id. The plane's origin is the centre and its x axis the 0 angle.

    An arc in the world XY plane is the drawing's own arc; in another plane it is a 3D polyline (partly).
    """
    r = float(radius)
    if r <= 0:
        raise ValueError("AddArc needs a radius above 0")
    sweep = float(angle_degrees)
    if sweep == 0:
        raise ValueError("AddArc needs an angle other than 0")
    return _emit_ring(_frame(plane), r, r, 0.0, sweep)


def AddArc3Pt(start, end, point_on_arc):
    """Adds an arc from start to end through point_on_arc and returns its id.

    The arc runs from start, through the point, to end. Its plane is the one the three points make.
    """
    s, e, m = _p3(start, "AddArc3Pt"), _p3(end, "AddArc3Pt"), _p3(point_on_arc, "AddArc3Pt")
    c, r, n = _circumcircle(s, m, e)
    u = _sub3(s, c)
    v = _sub3(m, c)
    w = _sub3(e, c)
    ang_m = _ccw(u, v, n)
    ang_e = _ccw(u, w, n)
    if ang_m <= ang_e:
        return _arc_from(c, n, u, r, _math.degrees(ang_e))
    return _arc_from(c, _mul3(n, -1.0), u, r, _math.degrees(_TAU - ang_e))


def AddArcPtTanPt(start, direction, end):
    """Adds an arc that leaves start in the direction given and ends at end, and returns its id.

    The arc is tangent to the direction at start. Parallel start and end (or a direction pointing at
    the end) raise ValueError: no such arc exists.
    """
    s = _p3(start, "AddArcPtTanPt")
    d = _unit3(_p3(direction, "AddArcPtTanPt"), "AddArcPtTanPt's direction")
    e = _p3(end, "AddArcPtTanPt")
    w = _sub3(e, s)
    w_perp = _sub3(w, _mul3(d, _dot3(w, d)))
    if _len3(w_perp) < 1e-12:
        raise ValueError("AddArcPtTanPt: the end point is on the direction's line, so no arc fits")
    m = _unit3(w_perp)
    t = _dot3(w, w) / (2.0 * _len3(w_perp))
    centre = _add3(s, _mul3(m, t))
    n = _unit3(_cross3(d, m))
    u = _sub3(s, centre)
    sweep = _ccw(u, _sub3(e, centre), n)
    return _arc_from(centre, n, u, abs(t), _math.degrees(sweep))


def AddEllipse(plane, radiusX, radiusY):
    """Adds an ellipse with its x radius along the plane's x axis, and returns its id.

    In the world XY plane an axis-aligned ellipse is the drawing's own arc; another plane gives a polyline.
    """
    rx, ry = float(radiusX), float(radiusY)
    if rx <= 0 or ry <= 0:
        raise ValueError("AddEllipse needs two radii above 0")
    return _emit_ring(_frame(plane), rx, ry, 0.0, 360.0)


def AddEllipse3Pt(center, second, third):
    """Adds an ellipse: its centre, the end of one axis (second) and the end of the other (third).

    Only the axis in the second point's direction is kept with the third point's distance from it; an
    ellipse rotated in the plane is drawn as a polyline (partly).
    """
    c = _p3(center, "AddEllipse3Pt")
    a = _sub3(_p3(second, "AddEllipse3Pt"), c)
    b = _sub3(_p3(third, "AddEllipse3Pt"), c)
    rx = _len3(a)
    if rx < 1e-12:
        raise ValueError("AddEllipse3Pt: the second point is the centre")
    x = _unit3(a)
    b_perp = _sub3(b, _mul3(x, _dot3(b, x)))
    ry = _len3(b_perp)
    if ry < 1e-12:
        raise ValueError("AddEllipse3Pt: the third point is on the first axis")
    z = _unit3(_cross3(x, b_perp))
    y = _cross3(z, x)
    return _emit_ring((c, x, y, z), rx, ry, 0.0, 360.0)


def AddRectangle(plane, width, height):
    """Adds a rectangle on the plane, its origin the first corner and its width and height along the x and y axes.

    Returns the id of a closed 4-point polyline.
    """
    w, h = float(width), float(height)
    if w <= 0 or h <= 0:
        raise ValueError("AddRectangle needs a width and a height above 0")
    o, x, y, _z = _frame(plane)
    pts = [o, _add3(o, _mul3(x, w)), _add3(_add3(o, _mul3(x, w)), _mul3(y, h)), _add3(o, _mul3(y, h))]
    return _c.add_polyline(pts, True)


def AddCurve(points, degree=3):
    """Adds a curve with the points as control points, of the degree given, and returns its id.

    Partly: in the world XY plane the points become Rodeo's bezier vertices, which draw a curve close to
    but not the same as a B-spline of the same degree. Off the plane the B-spline is sampled into a 3D
    polyline (16 samples a span). Degree 1 is a polyline of the points.
    """
    pts = [_p3(p, "AddCurve") for p in points]
    p = int(degree)
    if len(pts) < 2 or not 1 <= p <= len(pts) - 1:
        raise ValueError("AddCurve needs at least two points and a degree from 1 to one less than the points")
    if p == 1:
        return _c.add_polyline(pts, False)
    if all(q[2] == 0 for q in pts):
        return _add_verts([[q[0], q[1], "bezier", 0.0] for q in pts], False)
    return _c.add_polyline(_bspline(pts, p), False)


def AddNurbsCurve(points, knots, degree, weights=None):
    """Adds a B-spline curve with explicit knots and returns its id.

    Partly: the curve is sampled into a polyline (16 samples a span), so its shape is right but it is not a
    NURBS object. The knots are the full vector (points plus degree plus one values). Weights other than
    None raise NotImplementedError: Rodeo has no rational curves.
    """
    if weights is not None:
        raise NotImplementedError("AddNurbsCurve: weights (rational curves) aren't in Rodeo yet")
    pts = [_p3(p, "AddNurbsCurve") for p in points]
    p = int(degree)
    if len(pts) < 2 or not 1 <= p <= len(pts) - 1:
        raise ValueError("AddNurbsCurve needs at least two points and a degree from 1 to one less than the points")
    kv = [float(k) for k in knots]
    return _c.add_polyline(_bspline(pts, p, kv), False)


def AddInterpCurve(points, degree=3, knotstyle=0, start_tangent=None, end_tangent=None):
    """Adds a curve through the points and returns its id.

    In the world XY plane it is a polyline of curve vertices, so the drawing draws it smooth through every
    point. Off the plane it is a 3D polyline, a Catmull-Rom spline sampled 16 points a span (partly).
    Only knotstyle 0 (uniform) is in Rodeo; degree 1 is a plain polyline. Tangents aren't in Rodeo yet.
    """
    pts = [_p3(p, "AddInterpCurve") for p in points]
    if len(pts) < 2:
        raise ValueError("AddInterpCurve needs at least two points")
    if start_tangent is not None or end_tangent is not None:
        raise NotImplementedError("AddInterpCurve: start and end tangents aren't in Rodeo yet")
    if int(knotstyle) != 0:
        raise NotImplementedError("AddInterpCurve: only knotstyle 0 (uniform) is in Rodeo yet")
    if int(degree) == 1:
        return _c.add_polyline(pts, False)
    if all(q[2] == 0 for q in pts):
        return _add_verts([[q[0], q[1], "cubic", 0.0] for q in pts], False)
    return _c.add_polyline(_catmull(pts, False), False)


def AddSpiral(point0, point1, pitch, turns, radius0, radius1=None):
    """Adds a spiral in the world XY plane (point0 its centre, point1 its start) and returns its id.

    Sampled (partly): a 3D polyline of 16 points a turn, the height rising by pitch each turn. The radius
    runs from radius0 to radius1 (radius0 when left out).
    """
    c = _p3(point0, "AddSpiral")
    p1 = _p3(point1, "AddSpiral")
    r0 = float(radius0)
    r1 = float(radius0 if radius1 is None else radius1)
    n_turns = float(turns)
    if n_turns <= 0 or r0 <= 0:
        raise ValueError("AddSpiral needs turns and radius0 above 0")
    a0 = _math.atan2(p1[1] - c[1], p1[0] - c[0])
    total = n_turns * _TAU
    count = max(2, int(_math.ceil(n_turns * 16)))
    pts = []
    for i in range(count + 1):
        f = i / count
        r = r0 + (r1 - r0) * f
        th = a0 + total * f
        pts.append((c[0] + r * _math.cos(th), c[1] + r * _math.sin(th), c[2] + float(pitch) * n_turns * f))
    return _c.add_polyline(pts, False)


# ---- lengths and the parts of an arc, circle or ellipse --------------------------------------------

def CurveLength(curve_id, segment_index=-1, sub_domain=None):
    """The length of a curve in drawing units.

    Every curve kind: a line, a polyline, a curved polyline (by its sampled points), an arc, a circle and an
    ellipse (by numeric integration). segment_index -1 is the whole curve; for a polyline a segment's index
    counts from 0, and a closed polyline's last segment joins its end back to its start. sub_domain isn't
    in Rodeo yet.
    """
    o = _c.obj(curve_id)
    m = _model(o)
    if m is None:
        raise ValueError("CurveLength: no curve with that id")
    if sub_domain is not None:
        raise NotImplementedError("CurveLength: sub_domain isn't in Rodeo yet")
    if segment_index == -1:
        return _length(m)
    if m["kind"] != "poly":
        raise ValueError("CurveLength: segment_index applies to a polyline")
    segs = _segs(m)
    if not 0 <= segment_index < len(segs):
        raise IndexError("CurveLength: no segment %d" % segment_index)
    a, b = segs[segment_index]
    return _dist(a, b)


def CircleCenterPoint(curve_id, segment_index=-1, return_plane=False):
    """The centre of a circle, or None when the curve isn't a circle. With return_plane, (centre, plane)."""
    m = _get(curve_id)
    if not _is_circle(m):
        return None
    centre = _out(m["c"])
    if return_plane:
        return centre, _frame_out((m["c"], (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)))
    return centre


def CircleRadius(curve_id, segment_index=-1):
    """The radius of a circle in drawing units, or None when the curve isn't a circle."""
    m = _get(curve_id)
    if not _is_circle(m):
        return None
    return m["rx"]


def CircleCircumference(curve_id, segment_index=-1):
    """The circumference of a circle in drawing units, or None when the curve isn't a circle."""
    m = _get(curve_id)
    if not _is_circle(m):
        return None
    return _TAU * m["rx"]


def _arc_only(curve_id, what):
    m = _get(curve_id)
    if m is None or m["kind"] != "arc" or m["closed"]:
        return None
    return m


def ArcCenterPoint(curve_id, segment_index=-1):
    """The centre of an arc (not a full circle), or None."""
    m = _arc_only(curve_id, "ArcCenterPoint")
    return None if m is None else _out(m["c"])


def ArcRadius(curve_id, segment_index=-1):
    """The radius of an arc in drawing units, or None."""
    m = _arc_only(curve_id, "ArcRadius")
    if m is None or abs(m["rx"] - m["ry"]) > _NEAR:
        return None
    return m["rx"]


def ArcAngle(curve_id, segment_index=-1):
    """The angle of an arc in degrees, or None."""
    m = _arc_only(curve_id, "ArcAngle")
    return None if m is None else abs(m["sweep"])


def ArcMidPoint(curve_id, segment_index=-1):
    """The point halfway along an arc, or None."""
    m = _arc_only(curve_id, "ArcMidPoint")
    return None if m is None else _out(_eval(m, _math.radians(abs(m["sweep"])) / 2.0))


def EllipseCenterPoint(curve_id):
    """The centre of an ellipse (a closed arc, circles included), or None."""
    m = _get(curve_id)
    if m is None or m["kind"] != "arc" or not m["closed"]:
        return None
    return _out(m["c"])


def EllipseQuadPoints(curve_id):
    """The four points at the ends of an ellipse's two axes: at 0, 90, 180 and 270 degrees, or None."""
    m = _get(curve_id)
    if m is None or m["kind"] != "arc" or not m["closed"]:
        return None
    c = m["c"]
    return _outs([(c[0] + m["rx"], c[1], c[2]), (c[0], c[1] + m["ry"], c[2]), (c[0] - m["rx"], c[1], c[2]), (c[0], c[1] - m["ry"], c[2])])


# ---- what a curve is -------------------------------------------------------------------------------------

def IsCurve(object_id):
    """True when the object is a curve: a line, polyline, arc, circle, rectangle or polygon."""
    o = _c.obj(object_id)
    if o is None:
        return False
    return (o.get("shape") or {}).get("kind") in ("line", "polygon", "polyline", "arc", "rect", "roundrect")


def IsLine(object_id, segment_index=-1):
    """True for a straight line (not a polyline)."""
    o = _c.obj(object_id)
    return o is not None and (o.get("shape") or {}).get("kind") == "line"


def IsPolyline(object_id, segment_index=-1):
    """True for a polyline, a polygon, a rectangle (all of them polyline curves in Rhino)."""
    o = _c.obj(object_id)
    return o is not None and (o.get("shape") or {}).get("kind") in ("polygon", "polyline", "rect", "roundrect")


def IsCircle(curve_id, tolerance=None):
    """True for a full circle."""
    return _is_circle(_get(curve_id))


def IsArc(curve_id, segment_index=-1):
    """True for an arc that is round and not a full turn."""
    m = _get(curve_id)
    return m is not None and m["kind"] == "arc" and not m["closed"] and abs(m["rx"] - m["ry"]) < _NEAR


def IsEllipse(object_id, segment_index=-1):
    """True for an ellipse or an elliptical arc (an arc whose two radii differ)."""
    m = _get(object_id)
    return m is not None and m["kind"] == "arc" and abs(m["rx"] - m["ry"]) > _NEAR


def IsPolyCurve(object_id, segment_index=-1):
    """Always False: Rodeo has no polycurve. A joined curve is a polyline (see JoinCurves)."""
    return False


def IsCurveClosed(object_id):
    """True for a closed curve: a closed polyline, a rectangle, a circle or an ellipse."""
    m = _get(object_id)
    return m is not None and m["closed"]


def IsCurveClosable(curve_id, tolerance=None):
    """True when an open curve's start and end are within the tolerance, so it can be closed."""
    m = _get(curve_id)
    if m is None or m["closed"]:
        return False
    tol = _tol() if tolerance is None else float(tolerance)
    if m["kind"] == "arc":
        return False
    pts = m["pts"]
    return _dist(pts[0], pts[-1]) <= tol


def IsCurvePlanar(curve_id, segment_index=-1):
    """True when the curve lies in one plane (every curve in the world XY plane is)."""
    m = _get(curve_id)
    if m is None:
        return False
    if m["kind"] == "arc":
        return True
    pts = m["pts"]
    if all(abs(p[2]) < _NEAR for p in pts):
        return True
    n = _normal_of(pts)
    if n is None:
        return len(pts) <= 2
    return all(abs(_dot3(_sub3(p, pts[0]), n)) <= _tol() for p in pts)


def IsCurveLinear(object_id, segment_index=-1):
    """True for a straight line (or a polyline whose points all lie on one line)."""
    m = _get(object_id)
    if m is None or m["kind"] == "arc":
        return False
    pts = m["pts"]
    d = _unit3(_sub3(pts[-1], pts[0]), "the curve") if _dist(pts[0], pts[-1]) > 1e-12 else None
    if d is None:
        return False
    return all(_len3(_cross3(_sub3(p, pts[0]), d)) <= _tol() for p in pts)


def IsCurveInPlane(object_id, plane=None):
    """True when the curve lies in the plane (the world XY plane when left out)."""
    m = _get(object_id)
    if m is None:
        return False
    o, x, y, z = _frame(plane)
    if m["kind"] == "arc":
        pts = [m["c"]]
    else:
        pts = m["pts"]
    return all(abs(_dot3(_sub3(p, o), z)) <= _tol() for p in pts)


def IsCurvePeriodic(curve_id, segment_index=-1):
    """True for a circle or an ellipse (smooth round curves), False for a polyline, closed or not."""
    m = _get(curve_id)
    return m is not None and m["kind"] == "arc" and m["closed"]


def IsPointOnCurve(object_id, point, segment_index=-1):
    """True when the point is on the curve, within the tolerance."""
    m = _get(object_id)
    if m is None:
        return False
    p = _p3(point, "IsPointOnCurve")
    return _dist(_eval(m, _nearest_param(m, p)), p) <= _tol()


def PointInPlanarClosedCurve(point, curve, plane=None, tolerance=None):
    """0 when the point is outside the closed planar curve, 1 inside, 2 on it. None when the curve isn't closed."""
    m = _get(curve)
    if m is None or not m["closed"]:
        return None
    p = _p3(point, "PointInPlanarClosedCurve")
    tol = _tol() if tolerance is None else float(tolerance)
    if m["kind"] == "arc":
        c = m["c"]
        dx, dy = p[0] - c[0], p[1] - c[1]
        q = (dx / m["rx"]) ** 2 + (dy / m["ry"]) ** 2
        rd = _dist(_eval(m, _nearest_param(m, p)), p)
        if rd <= tol:
            return 2
        return 1 if q < 1 else 0
    pts = m["pts"]
    if _dist(_eval(m, _nearest_param(m, p)), p) <= tol:
        return 2
    inside = False
    n = len(pts)
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        if (a[1] > p[1]) != (b[1] > p[1]):
            xcross = a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
            if xcross > p[0]:
                inside = not inside
    return 1 if inside else 0


def _normal_of(pts):
    """The unit normal of a planar polygon's points (Newell's method), or None when it has no area."""
    nx = ny = nz = 0.0
    n = len(pts)
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        nx += (a[1] - b[1]) * (a[2] + b[2])
        ny += (a[2] - b[2]) * (a[0] + b[0])
        nz += (a[0] - b[0]) * (a[1] + b[1])
    v = (nx, ny, nz)
    return _unit3(v) if _len3(v) > 1e-12 else None


def CurveNormal(curve_id, segment_index=-1):
    """The unit normal of the plane a planar curve lies in, or None when the curve has no plane."""
    m = _get(curve_id)
    if m is None:
        return None
    if m["kind"] == "arc" or all(abs(p[2]) < _NEAR for p in m["pts"]):
        return (0.0, 0.0, 1.0)
    return _normal_of(m["pts"])


def CurvePlane(curve_id, segment_index=-1):
    """The plane a curve lies in: its origin at the start, its x axis along the first part. None when not planar."""
    m = _get(curve_id)
    if m is None:
        return None
    if m["kind"] == "arc":
        return _frame_out((m["c"], (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)))
    pts = m["pts"]
    n = _normal_of(pts) if not all(abs(p[2]) < _NEAR for p in pts) else (0.0, 0.0, 1.0)
    if n is None:
        return None
    x = _unit3(_sub3(pts[1], pts[0]), "the curve's first part")
    y = _cross3(n, x)
    return _frame_out((pts[0], x, y, n))


def CurveDirectionsMatch(curve_id_0, curve_id_1):
    """True when two curves run the same way: each one's start is nearer the other's start than its end."""
    a, b = _get(curve_id_0), _get(curve_id_1)
    if a is None or b is None:
        return None
    s0, e0 = _eval(a, 0.0), _eval(a, _seg_domain(a)[1])
    s1, e1 = _eval(b, 0.0), _eval(b, _seg_domain(b)[1])
    return _dist(s0, s1) + _dist(e0, e1) <= _dist(s0, e1) + _dist(e0, s1)


# ---- reading points and parameters ------------------------------------------------------------------

def CurveStartPoint(curve_id, segment_index=-1, point=None):
    """The start point of a curve, or None. Moving the start point (with point) isn't in Rodeo yet."""
    if point is not None:
        raise NotImplementedError("CurveStartPoint: moving a curve's start point isn't in Rodeo yet")
    m = _get(curve_id)
    return None if m is None else _out(_eval(m, 0.0))


def CurveEndPoint(curve_id, segment_index=-1):
    """The end point of a curve, or None."""
    m = _get(curve_id)
    return None if m is None else _out(_eval(m, _seg_domain(m)[1]))


def CurveMidPoint(curve_id, segment_index=-1):
    """The point at the middle of the curve's domain, or None."""
    m = _get(curve_id)
    if m is None:
        return None
    lo, hi = _seg_domain(m)
    return _out(_eval(m, (lo + hi) / 2.0))


def CurvePoints(curve_id, segment_index=-1):
    """The control points of a curve: a line's two end points or a polyline's vertices.

    An arc, a circle or an ellipse has no control points in Rodeo, so asking for one raises NotImplementedError.
    """
    m = _get(curve_id)
    if m is None:
        return None
    if m["kind"] == "arc":
        raise NotImplementedError("CurvePoints: arcs, circles and ellipses have no control points in Rodeo")
    return _outs(m["pts"])


def PolylineVertices(curve_id, segment_index=-1):
    """The vertices of a polyline (a rectangle's four corners too), or None for other curves."""
    o = _c.obj(curve_id)
    if o is None or (o.get("shape") or {}).get("kind") not in ("polygon", "polyline", "rect", "roundrect"):
        return None
    m = _model(o)
    return _outs(m["pts"])


def CurveEditPoints(curve_id, return_parameters=False, segment_index=-1):
    """The edit points of a curve: a line's ends or a polyline's vertices. Parameters instead when return_parameters.

    Arcs and the like have no edit points in Rodeo, so they raise NotImplementedError.
    """
    m = _get(curve_id)
    if m is None:
        return None
    if m["kind"] == "arc":
        raise NotImplementedError("CurveEditPoints: arcs, circles and ellipses have no edit points in Rodeo")
    pts = m["pts"]
    if return_parameters:
        return [float(i) for i in range(len(pts))] if m["kind"] == "poly" else [0.0, 1.0]
    return _outs(pts)


def CurveDomain(curve_id, segment_index=-1):
    """The domain of a curve as [minimum, maximum]: 0 to 1 for a line, 0 to the segment count for a polyline,
    and 0 to the sweep in radians for an arc, a circle or an ellipse. None when there is no curve."""
    m = _get(curve_id)
    if m is None:
        return None
    lo, hi = _seg_domain(m)
    return [lo, hi]


def CurveParameter(curve_id, parameter=None, point=None):
    """The curve parameter of a point on the curve (the nearest one to it), see CurveClosestPoint."""
    return CurveClosestPoint(curve_id, point if point is not None else parameter)


def CurveNormalizedParameter(curve_id, parameter):
    """The parameter as a fraction of the domain: 0 at the start, 1 at the end. None when there is no curve."""
    m = _get(curve_id)
    if m is None:
        return None
    lo, hi = _seg_domain(m)
    return 0.0 if hi == lo else (float(parameter) - lo) / (hi - lo)


def EvaluateCurve(curve_id, t, segment_index=-1):
    """The point on the curve at parameter t, or None."""
    m = _get(curve_id)
    if m is None:
        return None
    return _out(_eval(m, float(t)))


def CurveClosestPoint(curve_id, test_point, segment_index=-1):
    """The parameter of the point on the curve nearest to test_point, or None."""
    m = _get(curve_id)
    if m is None:
        return None
    return _nearest_param(m, _p3(test_point, "CurveClosestPoint"))


def CurveTangent(curve_id, parameter, segment_index=-1):
    """The unit tangent of the curve at a parameter, or None."""
    m = _get(curve_id)
    if m is None:
        return None
    return _out(_tangent(m, float(parameter)))


def CurveCurvature(curve_id, parameter):
    """The curvature vector at a parameter: towards the centre, with length 1 over the radius.

    Lines give the zero vector; an arc or a circle its curvature; anything else (polylines, ellipses) None.
    """
    m = _get(curve_id)
    if m is None:
        return None
    if m["kind"] == "line":
        return _out((0.0, 0.0, 0.0))
    if m["kind"] == "arc" and abs(m["rx"] - m["ry"]) < _NEAR:
        p = _eval(m, float(parameter))
        r = m["rx"]
        v = _sub3(m["c"], p)
        return _out(_mul3(v, 1.0 / (r * r)))
    return None


def CurveArcLengthPoint(curve_id, length, from_start=True):
    """The point a given arc length along the curve (from its start, or its end when from_start is False)."""
    m = _get(curve_id)
    if m is None:
        return None
    total = _length(m)
    s = float(length) if from_start else total - float(length)
    s = min(max(s, 0.0), total)
    return _out(_arc_point(m, s))


def CurveSeam(curve_id, parameter):
    """Moves the seam (start) of a closed curve to parameter. Not in Rodeo yet: returns False."""
    m = _get(curve_id)
    return bool(m is not None and m["closed"] and False)


def CurveDegree(curve_id, segment_index=-1):
    """The degree of a curve: 1 for a line or a polyline, 2 for an arc, a circle or an ellipse."""
    m = _get(curve_id)
    if m is None:
        return None
    return 1 if m["kind"] in ("line", "poly") else 2


def CurveDim(curve_id, segment_index=-1):
    """The dimension of a curve: 3, since Rodeo's curves are held in 3D space."""
    return 3 if _get(curve_id) is not None else None


def CurvePointCount(curve_id, segment_index=-1):
    """The number of control points: 2 for a line, the vertex count for a polyline.

    An arc, circle or ellipse has none in Rodeo, so asking raises NotImplementedError.
    """
    m = _get(curve_id)
    if m is None:
        return None
    if m["kind"] == "arc":
        raise NotImplementedError("CurvePointCount: arcs, circles and ellipses have no control points in Rodeo")
    return len(m["pts"])


def CurveAreaCentroid(curve_id):
    """The centroid of a closed planar curve and the error bound of it: (point, vector). None for an open curve.

    The vector is zero: Rodeo's areas are exact for the polyline (or the sampled outline of a round curve).
    """
    m = _get(curve_id)
    if m is None or not m["closed"]:
        return None
    pts = _outline(m)
    n = _normal_of(pts)
    if n is None:
        return None
    p0 = pts[0]
    total = 0.0
    acc = (0.0, 0.0, 0.0)
    for i in range(1, len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        ai = _dot3(_cross3(_sub3(a, p0), _sub3(b, p0)), n) / 2.0
        total += ai
        acc = _add3(acc, _mul3(_add3(_add3(p0, a), b), ai / 3.0))
    if abs(total) < 1e-18:
        return None
    return _out(_mul3(acc, 1.0 / total)), _out((0.0, 0.0, 0.0))


def _outline(m):
    """The points of a closed model's outline: its own points, or 96 samples round a circle or ellipse."""
    if m["kind"] in ("line", "poly"):
        return list(m["pts"])
    return [_eval(m, _TAU * k / 96.0) for k in range(96)]


def CurveArea(curve_id):
    """The area of a closed planar curve in drawing units squared, with its error bound: [area, error].

    The area is exact for a polygon and a circle or ellipse; for a curved polyline it is the area of its
    sampled outline. None for an open curve.
    """
    m = _get(curve_id)
    if m is None or not m["closed"]:
        return None
    if m["kind"] == "arc":
        return [_math.pi * m["rx"] * m["ry"], 0.0]
    pts = _outline(m)
    n = _normal_of(pts)
    if n is None:
        return [0.0, 0.0]
    nx = ny = nz = 0.0
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        c = _cross3(a, b)
        nx += c[0]
        ny += c[1]
        nz += c[2]
    return [abs(_dot3((nx, ny, nz), n)) / 2.0, 0.0]


def CurveCurveIntersection(curveA, curveB=None, tolerance=-1):
    """Where two curves cross, as a list of events (1, pointA, pointA, pointB, pointB, paramA, paramA, paramB, paramB).

    Lines, polylines, arcs and circles are handled (a circle or an arc in the world XY plane). Partly: overlaps
    (curves lying on each other) are not reported, and a self-intersection test (curveB left out) raises
    NotImplementedError. Returns None when they don't meet, as Rhino does.
    """
    if curveB is None:
        raise NotImplementedError("CurveCurveIntersection: a self-intersection test isn't in Rodeo yet")
    a, b = _get(curveA), _get(curveB)
    if a is None or b is None:
        return None
    tol = _tol() if tolerance is None or float(tolerance) <= 0 else float(tolerance)
    hits = []
    for pa, ta in _pieces(a):
        for pb, tb in _pieces(b):
            for q, s, t in _pair_hits(pa, pb):
                ptA = _eval(a, ta(s))
                ptB = _eval(b, tb(t))
                if _dist(ptA, ptB) <= max(tol, 1e-9) * 10:
                    hits.append((1, _out(ptA), _out(ptA), _out(ptB), _out(ptB), ta(s), ta(s), tb(t), tb(t)))
    found = _dedupe(hits)
    return found if found else None


def _pieces(m):
    """(piece, to_param) pairs: a model's straight pieces and the parameter of each piece's local value."""
    if m["kind"] == "line":
        return [(("seg", m["pts"][0], m["pts"][1]), lambda s: s)]
    if m["kind"] == "poly":
        out = []
        for i, (a, b) in enumerate(_segs(m)):
            out.append((("seg", a, b), (lambda i: (lambda s: i + s))(i)))
        return out
    return [(("arc", m), lambda t: t)]


def _pair_hits(pa, pb):
    """(point, local s, local t) where two pieces meet in plan, as (x, y) and parameters in their own frames."""
    if pa[0] == "seg" and pb[0] == "seg":
        return _seg_seg(pa[1], pa[2], pb[1], pb[2])
    if pa[0] == "seg" and pb[0] == "arc":
        return [(q, s, t) for q, s, t in _seg_arc(pa[1], pa[2], pb[1])]
    if pa[0] == "arc" and pb[0] == "seg":
        return [(q, t, s) for q, s, t in _seg_arc(pb[1], pb[2], pa[1])]
    return _arc_arc(pa[1], pb[1])


def _seg_seg(a, b, c, d):
    r = (b[0] - a[0], b[1] - a[1])
    u = (d[0] - c[0], d[1] - c[1])
    den = r[0] * u[1] - r[1] * u[0]
    if abs(den) < 1e-12:
        return []
    qp = (c[0] - a[0], c[1] - a[1])
    s = (qp[0] * u[1] - qp[1] * u[0]) / den
    t = (qp[0] * r[1] - qp[1] * r[0]) / den
    if -1e-9 <= s <= 1 + 1e-9 and -1e-9 <= t <= 1 + 1e-9:
        return [(None, min(max(s, 0.0), 1.0), min(max(t, 0.0), 1.0))]
    return []


def _seg_arc(a, b, arc):
    """Where a segment meets an arc: (None, s along the segment, angle parameter of the arc)."""
    c = arc["c"]
    d = _sub3(b, a)
    f = _sub3(a, c)
    if abs(arc["rx"] - arc["ry"]) > _NEAR:
        return []
    r = arc["rx"]
    qa = _dot3(d, d)
    if qa < 1e-18:
        return []
    qb = 2.0 * _dot3(d, f)
    qc = _dot3(f, f) - r * r
    disc = qb * qb - 4 * qa * qc
    if disc < 0:
        return []
    out = []
    for sign in (-1.0, 1.0):
        s = (-qb + sign * _math.sqrt(disc)) / (2 * qa)
        if -1e-9 <= s <= 1 + 1e-9:
            q = _add3(a, _mul3(d, s))
            t = _arc_param(arc, q)
            if t is not None:
                out.append((None, min(max(s, 0.0), 1.0), t))
    return out


def _arc_param(arc, q):
    """The arc's own parameter (radians from its start, along its sweep) of a point on its circle, or None off the arc."""
    th = _math.atan2(q[1] - arc["c"][1], q[0] - arc["c"][0])
    sgn = 1.0 if arc["sweep"] >= 0 else -1.0
    rel = ((th - _math.radians(arc["a0"])) * sgn) % _TAU
    span = _math.radians(abs(arc["sweep"]))
    if rel <= span + 1e-9 or abs(arc["sweep"]) >= 360:
        return rel
    return None


def _arc_arc(x, y):
    """Where two circles (or arcs) meet: (None, param on x, param on y) for each point."""
    if abs(x["rx"] - x["ry"]) > _NEAR or abs(y["rx"] - y["ry"]) > _NEAR:
        return []
    c1, c2 = x["c"], y["c"]
    r1, r2 = x["rx"], y["rx"]
    dx, dy = c2[0] - c1[0], c2[1] - c1[1]
    d = _math.hypot(dx, dy)
    if d < 1e-12 or d > r1 + r2 + 1e-9 or d < abs(r1 - r2) - 1e-9:
        return []
    a = (r1 * r1 - r2 * r2 + d * d) / (2 * d)
    h2 = r1 * r1 - a * a
    h = _math.sqrt(max(h2, 0.0))
    mx, my = c1[0] + a * dx / d, c1[1] + a * dy / d
    pts = [(mx + h * dy / d, my - h * dx / d), (mx - h * dy / d, my + h * dx / d)]
    out = []
    for px, py in pts:
        q = (px, py, c1[2])
        s = _arc_param(x, q)
        t = _arc_param(y, q)
        if s is not None and t is not None:
            out.append((None, s, t))
    return out


def _dedupe(hits):
    seen = []
    out = []
    for h in hits:
        key = (round(h[1][0], 6), round(h[1][1], 6))
        if key in seen:
            continue
        seen.append(key)
        out.append(h)
    return out


# ---- changing curves --------------------------------------------------------------------------------

def _put(o, m_points, closed, verts=None):
    """Puts a new polyline in place of a flat one (the drawing's own step), with its curve vertices if any."""
    if verts is None:
        verts = [[p[0], p[1], "corner", 0.0] for p in m_points]
    return _vs._put_poly(o, o.get("shape") or {}, [[_c.mm(v[0]), _c.mm(v[1]), v[2], _c.mm(v[3])] for v in verts], bool(closed), "curve")


def CloseCurve(curve_id, tolerance=-1.0):
    """Closes an open polyline in place (its last point joins its first) and returns the same id.

    Returns None for a curve that is already closed, and for a line or an arc (a closed line or arc is not
    in Rodeo yet).
    """
    o = _c.obj(curve_id)
    m = _model(o)
    if m is None or m["closed"] or m["kind"] != "poly":
        return None
    _vs.SetPolyClosed(_c.handle(o), True)
    return _c.guid(o["id"])


def ReverseCurve(curve_id):
    """Reverses a line or a flat polyline in place. Returns True, or False for other curves (not in Rodeo yet)."""
    o = _c.obj(curve_id)
    m = _model(o)
    if m is None or m["kind"] not in ("line", "poly") or any(abs(p[2]) > _NEAR for p in m["pts"]):
        return False
    if m["kind"] == "line":
        a, b = m["pts"]
        _vs._S.ops.append(["geom", o["id"], {"kind": "line", "a": {"x": _c.mm(b[0]), "y": _c.mm(b[1])}, "b": {"x": _c.mm(a[0]), "y": _c.mm(a[1])}}])
        o["shape"]["pts"] = [[_c.mm(b[0]), _c.mm(b[1])], [_c.mm(a[0]), _c.mm(a[1])]]
        return True
    verts = (o.get("shape") or {}).get("verts")
    if verts:
        # the snapshot's vertices are in millimetres, as _put_poly takes them
        _vs._put_poly(o, o["shape"], list(reversed(verts)), m["closed"], "ReverseCurve")
        return True
    _put(o, list(reversed(m["pts"])), m["closed"])
    return True


def JoinCurves(object_ids, delete_input=False, tolerance=None):
    """Joins lines and polylines whose ends meet into polylines; returns the ids of the new ones.

    Pieces that form a loop come out closed. A single curve with nothing to join is left as it is and
    is not in the list. Arcs and the like raise NotImplementedError (not in Rodeo yet). delete_input removes
    the pieces that were joined.
    """
    tol = _tol() if tolerance is None else float(tolerance)
    pieces = []
    for oid in object_ids:
        o = _c.need(oid, "JoinCurves")
        m = _model(o)
        if m is None:
            continue
        if m["kind"] == "arc":
            raise NotImplementedError("JoinCurves: arcs and circles aren't in Rodeo yet")
        if m["closed"]:
            continue
        pieces.append((str(oid), list(m["pts"])))
    used = set()
    out = []
    joined_ids = []
    for pid, pts in pieces:
        if pid in used:
            continue
        chain = list(pts)
        used.add(pid)
        group = [pid]
        grew = True
        while grew:
            grew = False
            for qid, qpts in pieces:
                if qid in used:
                    continue
                if _dist(chain[-1], qpts[0]) <= tol:
                    chain.extend(qpts[1:])
                elif _dist(chain[-1], qpts[-1]) <= tol:
                    chain.extend(list(reversed(qpts))[1:])
                elif _dist(chain[0], qpts[-1]) <= tol:
                    chain = list(qpts[:-1]) + chain
                elif _dist(chain[0], qpts[0]) <= tol:
                    chain = list(reversed(qpts))[:-1] + chain
                else:
                    continue
                used.add(qid)
                group.append(qid)
                grew = True
        if len(group) < 2:
            continue
        closed = _dist(chain[0], chain[-1]) <= tol and len(chain) > 2
        if closed:
            chain = chain[:-1]
        out.append(_c.add_polyline(chain, closed))
        joined_ids.extend(group)
    if delete_input and joined_ids:
        _c.delete(joined_ids)
    return out


def ExplodeCurves(curve_ids, delete_input=False):
    """Splits polylines into their line segments and returns the ids of the new lines.

    Other curves are left as they are and are not in the list. delete_input removes the polylines split.
    """
    out = []
    done = []
    for oid in curve_ids:
        o = _c.need(oid, "ExplodeCurves")
        m = _model(o)
        if m is None or m["kind"] != "poly":
            continue
        for a, b in _segs(m):
            out.append(_c.add_line(a, b))
        done.append(str(oid))
    if delete_input and done:
        _c.delete(done)
    return out


def OffsetCurve(object_id, direction, distance, normal=None, style=1):
    """Offsets a line, a circle, an arc or a flat polyline by distance, towards the side direction is on.

    Returns a list with the new curve's id. A circle or arc offset inward by more than its radius raises
    ValueError. Partly: only the sharp corner style (1) is in Rodeo; a polyline's corners are mitred.
    """
    if int(style) != 1:
        raise NotImplementedError("OffsetCurve: only the sharp corner style (1) is in Rodeo yet")
    m = _get(object_id)
    if m is None:
        return None
    d = float(distance)
    p = _p3(direction, "OffsetCurve")
    nrm = (0.0, 0.0, 1.0) if normal is None else _unit3(_p3(normal))
    if m["kind"] == "arc":
        c = m["c"]
        inside = _dist(p, c) < m["rx"]
        r = m["rx"] - d if inside else m["rx"] + d
        if r <= 0:
            raise ValueError("OffsetCurve: the offset is bigger than the circle's radius")
        return [_c.add_arc(c, r, m["a0"], m["sweep"])]
    pts = m["pts"]
    if m["kind"] == "line":
        a, b = pts
        t = _unit3(_sub3(b, a))
        perp = _unit3(_cross3(nrm, t))
        side = 1.0 if _dot3(_sub3(p, a), perp) >= 0 else -1.0
        off = _mul3(perp, side * d)
        return [_c.add_line(_add3(a, off), _add3(b, off))]
    segs = _segs(m)
    lines = []
    for a, b in segs:
        t = _unit3(_sub3(b, a))
        perp = _unit3(_cross3(nrm, t))
        side = 1.0 if _dot3(_sub3(p, a), perp) >= 0 else -1.0
        off = _mul3(perp, side * d)
        lines.append((_add3(a, off), _add3(b, off), t))
    n = len(lines)
    out = []
    for i in range(n):
        if not m["closed"] and i == 0:
            out.append(lines[0][0])
            continue
        prev = lines[i - 1]
        cur = lines[i]
        hit = _line_meet(prev[0], prev[2], cur[0], cur[2])
        out.append(hit if hit is not None else cur[0])
    if not m["closed"]:
        out.append(lines[-1][1])
    else:
        out = out[:]
    return [_c.add_polyline(out, m["closed"])]


def _line_meet(p, u, q, v):
    """Where two lines (point p direction u, point q direction v) meet in plan, or None when parallel."""
    den = u[0] * v[1] - u[1] * v[0]
    if abs(den) < 1e-12:
        return None
    w = (q[0] - p[0], q[1] - p[1], 0.0)
    s = (w[0] * v[1] - w[1] * v[0]) / den
    return _add3(p, _mul3(u, s))


def DivideCurve(curve_id, segments, create_points=False, return_points=True):
    """Divides a curve into equal parts of its domain: segments + 1 points, or their parameters with return_points False.

    Equal in parameter (Rodeo's parameters: for a polyline, its segments), not in length. With create_points
    a point object is made at each one.
    """
    m = _get(curve_id)
    if m is None:
        return None
    n = int(segments)
    if n < 1:
        raise ValueError("DivideCurve needs at least one segment")
    lo, hi = _seg_domain(m)
    params = [lo + (hi - lo) * k / n for k in range(n + 1)]
    pts = [_eval(m, t) for t in params]
    if create_points:
        for p in pts:
            _c.add_point(p)
    return _outs(pts) if return_points else params


def DivideCurveLength(curve_id, length, create_points=False, return_points=True):
    """Divides a curve into parts of a given arc length, from the start. The points run from the start in steps of length."""
    m = _get(curve_id)
    if m is None:
        return None
    step = float(length)
    if step <= 0:
        raise ValueError("DivideCurveLength needs a length above 0")
    if not return_points:
        raise NotImplementedError("DivideCurveLength: parameters aren't in Rodeo yet (return_points True)")
    total = _length(m)
    pts = []
    s = 0.0
    while s <= total + 1e-9:
        pts.append(_arc_point(m, s))
        s += step
    if create_points:
        for p in pts:
            _c.add_point(p)
    return _outs(pts)


def DivideCurveEquidistant(curve_id, distance, create_points=False, return_points=True):
    """Divides a curve into equal arc-length parts no longer than distance: the count rounds up, so each part is equal.

    Returns the points. Parameters (return_points False) aren't in Rodeo yet and raise NotImplementedError.
    """
    if not return_points:
        raise NotImplementedError("DivideCurveEquidistant: parameters aren't in Rodeo yet (return_points True)")
    m = _get(curve_id)
    if m is None:
        return None
    step = float(distance)
    if step <= 0:
        raise ValueError("DivideCurveEquidistant needs a distance above 0")
    total = _length(m)
    n = max(1, int(_math.ceil(total / step - 1e-9)))
    pts = [_arc_point(m, total * k / n) for k in range(n + 1)]
    if create_points:
        for p in pts:
            _c.add_point(p)
    return _outs(pts)


def SplitCurve(curve_id, parameter, delete_input=True):
    """Splits a curve at one or more parameters (interior to its domain) and returns the ids of the pieces.

    Lines, polylines and arcs (not circles). delete_input (the default) removes the curve split.
    """
    o = _c.need(curve_id, "SplitCurve")
    m = _model(o)
    if m is None or m["closed"] and m["kind"] == "arc":
        raise NotImplementedError("SplitCurve: circles and ellipses aren't in Rodeo yet")
    lo, hi = _seg_domain(m)
    cuts = sorted(float(t) for t in (parameter if isinstance(parameter, (list, tuple)) else [parameter]))
    cuts = [t for t in cuts if lo < t < hi]
    if not cuts:
        return None
    bounds = [lo] + cuts + [hi]
    out = []
    for a, b in zip(bounds, bounds[1:]):
        out.append(_piece(m, a, b))
    if delete_input:
        _c.delete([str(curve_id)])
    return out


def _piece(m, t0, t1):
    """A new curve for the part of a model between two parameters; returns its id."""
    if m["kind"] == "arc":
        sgn = 1.0 if m["sweep"] >= 0 else -1.0
        a0 = m["a0"] + sgn * _math.degrees(t0)
        span = sgn * _math.degrees(t1 - t0)
        return _c.add_arc(m["c"], m["rx"], a0, span)
    if m["kind"] == "line":
        return _c.add_line(_eval(m, t0), _eval(m, t1))
    pts = [_eval(m, t0)]
    for i in range(len(_segs(m)) + 1):
        if t0 < i < t1:
            pts.append(_eval(m, float(i)))
    pts.append(_eval(m, t1))
    return _c.add_polyline(pts, False)


def TrimCurve(curve_id, interval, delete_input=True):
    """Keeps the part of a curve between the two parameters of interval and returns its id (the input removed by default)."""
    o = _c.need(curve_id, "TrimCurve")
    m = _model(o)
    if m is None:
        return None
    t0, t1 = float(interval[0]), float(interval[1])
    if t1 < t0:
        raise NotImplementedError("TrimCurve: a decreasing interval (across a closed curve's seam) isn't in Rodeo yet")
    new = _piece(m, t0, t1)
    if delete_input:
        _c.delete([str(curve_id)])
    return new


def ExtendCurveLength(curve_id, extension_type, side, length):
    """Extends a line or a flat polyline's end (or ends) along its direction by length; returns the same id.

    side: 0 the start, 1 the end, 2 both. extension_type 0 (a line) only: arcs and smooth extensions aren't
    in Rodeo yet.
    """
    if int(extension_type) != 0:
        raise NotImplementedError("ExtendCurveLength: only a line extension (type 0) is in Rodeo yet")
    o = _c.obj(curve_id)
    m = _model(o)
    if m is None or m["closed"] or m["kind"] not in ("line", "poly"):
        return None
    d = float(length)
    pts = [list(p) for p in m["pts"]]
    if int(side) in (0, 2):
        t = _unit3(_sub3(pts[0], pts[1]))
        pts[0] = _add3(pts[0], _mul3(t, d))
    if int(side) in (1, 2):
        t = _unit3(_sub3(pts[-1], pts[-2]))
        pts[-1] = _add3(pts[-1], _mul3(t, d))
    if m["kind"] == "line":
        a, b = pts
        _vs._S.ops.append(["geom", o["id"], {"kind": "line", "a": {"x": _c.mm(a[0]), "y": _c.mm(a[1])}, "b": {"x": _c.mm(b[0]), "y": _c.mm(b[1])}}])
        o["shape"]["pts"] = [[_c.mm(a[0]), _c.mm(a[1])], [_c.mm(b[0]), _c.mm(b[1])]]
        return _c.guid(o["id"])
    _put(o, pts, False)
    return _c.guid(o["id"])


def SimplifyCurve(curve_id, flags=0):
    """Rodeo's curves are already simple: nothing is changed, and True is returned."""
    return True


def ConvertCurveToPolyline(curve_id, angle_tolerance=5.0, tolerance=0.01, delete_input=False, min_edge_length=0, max_edge_length=0):
    """A polyline copy of a curve, its arcs cut into segments of at most angle_tolerance degrees. Returns the new id.

    delete_input removes the curve converted. Lines and polylines are copied as they are.
    """
    o = _c.need(curve_id, "ConvertCurveToPolyline")
    m = _model(o)
    if m is None:
        return None
    if m["kind"] == "arc":
        sweep = abs(m["sweep"])
        n = max(4, int(_math.ceil(sweep / float(angle_tolerance or 5.0))))
        pts = [_eval(m, _math.radians(sweep) * k / n) for k in range(n + 1)]
        closed = m["closed"]
        if closed:
            pts = pts[:-1]
        new = _c.add_polyline(pts, closed)
    else:
        new = _c.add_polyline(m["pts"], m["closed"])
    if delete_input:
        _c.delete([str(curve_id)])
    return new


def LineFitFromPoints(points):
    """The line of least squares through points, as its two end points (start, end). None for fewer than two points.

    Rhino.Geometry.Line isn't in the Rhino library yet, so this returns the two points, not a line object.
    """
    pts = [_p3(p, "LineFitFromPoints") for p in points]
    if len(pts) < 2:
        raise ValueError("LineFitFromPoints needs at least two points")
    cx = sum(p[0] for p in pts) / len(pts)
    cy = sum(p[1] for p in pts) / len(pts)
    cz = sum(p[2] for p in pts) / len(pts)
    c = (cx, cy, cz)
    cov = [[0.0] * 3 for _ in range(3)]
    for p in pts:
        d = _sub3(p, c)
        for i in range(3):
            for j in range(3):
                cov[i][j] += d[i] * d[j]
    v = (1.0, 0.7, 0.3)
    for _ in range(100):
        w = (
            cov[0][0] * v[0] + cov[0][1] * v[1] + cov[0][2] * v[2],
            cov[1][0] * v[0] + cov[1][1] * v[1] + cov[1][2] * v[2],
            cov[2][0] * v[0] + cov[2][1] * v[1] + cov[2][2] * v[2],
        )
        if _len3(w) < 1e-18:
            break
        v = _unit3(w)
    ts = [_dot3(_sub3(p, c), v) for p in pts]
    return _out(_add3(c, _mul3(v, min(ts)))), _out(_add3(c, _mul3(v, max(ts))))


def MakeCurveNonPeriodic(curve_id, delete_input=False):
    """Returns the id of the curve as it is: Rodeo's curves are not periodic except circles and ellipses.

    A circle or an ellipse raises NotImplementedError (it would need a seam).
    """
    m = _get(curve_id)
    if m is None:
        return None
    if m["kind"] == "arc" and m["closed"]:
        raise NotImplementedError("MakeCurveNonPeriodic: circles and ellipses aren't in Rodeo yet")
    return _c.guid(str(curve_id))


def InsertCurveKnot(curve_id, parameter, symmetrical=False):
    """Inserts a vertex at a parameter of a flat polyline (the shape doesn't change). Returns True, or False."""
    o = _c.obj(curve_id)
    m = _model(o)
    if m is None or m["kind"] != "poly" or any(abs(p[2]) > _NEAR for p in m["pts"]):
        return False
    t = float(parameter)
    lo, hi = _seg_domain(m)
    if not lo < t < hi:
        return False
    i = int(_math.floor(t))
    local = t - i
    segs = _segs(m)
    a, b = segs[i]
    p = _add3(a, _mul3(_sub3(b, a), local))
    pts = list(m["pts"])
    pts.insert(i + 1, p)
    _put(o, pts, m["closed"])
    return True


def ChangeCurveDegree(object_id, degree):
    """Rodeo's curves keep their own degree, so this changes nothing and returns False."""
    return False
