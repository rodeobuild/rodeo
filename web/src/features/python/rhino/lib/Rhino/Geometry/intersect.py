"""Intersect.Intersection: the pure intersection tests between lines, planes, circles and spheres, as RhinoCommon names them.

Each returns what RhinoCommon's out parameters carried, as a tuple: (True/False, ...). Parameters on a Line run
0 at From and 1 at To (outside that, past the ends). Nothing here needs the drawing.
"""

import math as _math

from ._base import ZERO_TOL, cross, dot, norm
from .curves import Line
from .points import Point3d
from .shapes import Sphere


def _t(p):
    return (float(p.X), float(p.Y), float(p.Z))


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _quadratic_roots(a, b, c):
    """The real roots of a t^2 + b t + c = 0 in order, as a list (zero, one or two numbers)."""
    if abs(a) <= ZERO_TOL * ZERO_TOL:
        return [] if abs(b) <= ZERO_TOL else [-c / b]
    disc = b * b - 4.0 * a * c
    if disc < -ZERO_TOL:
        return []
    if abs(disc) <= ZERO_TOL:
        return [-b / (2.0 * a)]
    r = _math.sqrt(disc)
    return sorted([(-b - r) / (2.0 * a), (-b + r) / (2.0 * a)])


class Intersect(object):
    """The Intersect class of Rhino.Geometry, holding the Intersection functions."""

    class Intersection(object):
        """Static intersection tests. Parallel inputs give False (or a count of 0)."""

        @staticmethod
        def LineLine(line_a, line_b, tolerance=ZERO_TOL, finite_segments=False):
            """(True, a, b) when the two lines come within tolerance of each other, with the parameters of the closest points.

            With finite_segments, both parameters must also lie in 0 to 1. Parallel lines give (False, 0.0, 0.0).
            """
            p1, p2 = _t(line_a.From), _t(line_b.From)
            d1, d2 = _sub(_t(line_a.To), p1), _sub(_t(line_b.To), p2)
            r = _sub(p1, p2)
            a, e = dot(d1, d1), dot(d2, d2)
            f, c, b = dot(d2, r), dot(d1, r), dot(d1, d2)
            denom = a * e - b * b
            if abs(denom) <= ZERO_TOL * max(a * e, 1.0):
                return False, 0.0, 0.0
            s = (b * f - c * e) / denom
            t = (b * s + f) / e
            if finite_segments and not (0.0 <= s <= 1.0 and 0.0 <= t <= 1.0):
                return False, s, t
            cp = [p1[i] + s * d1[i] for i in range(3)]
            cq = [p2[i] + t * d2[i] for i in range(3)]
            if _math.dist(cp, cq) > tolerance:
                return False, s, t
            return True, s, t

        @staticmethod
        def LinePlane(line, plane):
            """(True, t) when the line meets the plane at Line.PointAt(t). (False, 0.0) when it is parallel to the plane."""
            n = _t(plane.ZAxis)
            d = _sub(_t(line.To), _t(line.From))
            denom = dot(n, d)
            if abs(denom) <= ZERO_TOL:
                return False, 0.0
            return True, dot(n, _sub(_t(plane.Origin), _t(line.From))) / denom

        @staticmethod
        def PlanePlane(plane_a, plane_b):
            """(True, line) where the two planes cross: the line runs from a point on both planes along the crossing direction."""
            n1, n2 = _t(plane_a.ZAxis), _t(plane_b.ZAxis)
            direction = cross(n1, n2)
            if norm(direction) <= ZERO_TOL:
                return False, None
            h1 = dot(n1, _t(plane_a.Origin))
            h2 = dot(n2, _t(plane_b.Origin))
            n11, n22, n12 = dot(n1, n1), dot(n2, n2), dot(n1, n2)
            det = n11 * n22 - n12 * n12
            c1 = (h1 * n22 - h2 * n12) / det
            c2 = (h2 * n11 - h1 * n12) / det
            p = [c1 * n1[i] + c2 * n2[i] for i in range(3)]
            u = [v / norm(direction) for v in direction]
            return True, Line(Point3d(*p), Point3d(p[0] + u[0], p[1] + u[1], p[2] + u[2]))

        @staticmethod
        def PlanePlanePlane(plane_a, plane_b, plane_c):
            """(True, point) where three planes meet at one point, or (False, None) when they do not meet at a single point."""
            rows = [_t(p.ZAxis) for p in (plane_a, plane_b, plane_c)]
            rhs = [dot(_t(p.ZAxis), _t(p.Origin)) for p in (plane_a, plane_b, plane_c)]
            det = _det3(rows)
            if abs(det) <= ZERO_TOL:
                return False, None
            out = []
            for col in range(3):
                m = [list(r) for r in rows]
                for i in range(3):
                    m[i][col] = rhs[i]
                out.append(_det3(m) / det)
            return True, Point3d(out[0], out[1], out[2])

        @staticmethod
        def LineCircle(line, circle):
            """(count, t1, t2): the number of points where the line meets the circle, with their line parameters (ascending)."""
            return _line_round(line, _t(circle.Plane.Origin), circle.Radius, _t(circle.Plane.ZAxis))

        @staticmethod
        def LineSphere(line, sphere_or_centre, radius=None):
            """(count, t1, t2): the number of points where the line meets the sphere, with their line parameters (ascending).

            Takes a Sphere, or a centre and a radius.
            """
            if isinstance(sphere_or_centre, Sphere):
                centre, r = _t(sphere_or_centre.Center), sphere_or_centre.Radius
            else:
                centre, r = _t(sphere_or_centre), float(radius)
            return _line_round(line, centre, r, None)


def _line_round(line, centre, radius, circle_normal):
    """The line's meetings with a sphere (circle_normal None) or with a circle lying in the plane through centre."""
    p0 = _t(line.From)
    d = _sub(_t(line.To), p0)
    if circle_normal is not None:
        n = circle_normal
        denom = dot(n, d)
        if abs(denom) > ZERO_TOL:
            t = dot(n, _sub(centre, p0)) / denom
            x = [p0[i] + t * d[i] for i in range(3)]
            on_sphere = abs(_math.dist(x, centre) - radius) <= 1e-9 * max(1.0, radius)
            return (1, t, 0.0) if on_sphere else (0, 0.0, 0.0)
        if abs(dot(n, _sub(p0, centre))) > ZERO_TOL:
            return 0, 0.0, 0.0
    w = _sub(p0, centre)
    roots = _quadratic_roots(dot(d, d), 2.0 * dot(d, w), dot(w, w) - radius * radius)
    count = len(roots)
    if count == 0:
        return 0, 0.0, 0.0
    if count == 1:
        return 1, roots[0], 0.0
    return 2, roots[0], roots[1]


def _det3(m):
    return (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))

