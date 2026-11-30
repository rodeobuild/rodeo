"""Shared pieces of Rhino.Geometry: tolerances, validity, text form, the coordinate base class and small linear algebra.

Values are Python floats. RhinoCommon's tolerances and its unset marker are kept as they are, so a script that
compares with them gets the same answer.
"""

import math as _math

ZERO_TOL = 1e-12
SQRT_EPSILON = 1.4901161193847656e-08
DEFAULT_ANGLE_TOL = 0.017453292519943295
ANGLE_TOL = DEFAULT_ANGLE_TOL
UNSET = -1.23432101234321e308


class Const(object):
    """A class attribute that makes a fresh value each time it is read (Point3d.Origin is a new point every time)."""

    def __init__(self, factory):
        self._factory = factory

    def __get__(self, obj, cls=None):
        return self._factory()


def is_valid_double(v):
    """True for a finite number that isn't the unset marker."""
    try:
        v = float(v)
    except (TypeError, ValueError):
        return False
    return not (_math.isnan(v) or _math.isinf(v) or v == UNSET)


def fmt(v):
    """A number as Rhino writes it in text: 2 for 2.0, 0.5 for 0.5."""
    v = float(v)
    if _math.isnan(v):
        return "NaN"
    if _math.isinf(v):
        return "Infinity" if v > 0 else "-Infinity"
    if v == int(v) and abs(v) < 1e15:
        return str(int(v))
    return repr(v)


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def norm(a):
    return _math.sqrt(dot(a, a))


def unit_or_none(a):
    """The unit vector in direction a as a tuple, or None when a is (near) zero."""
    n = norm(a)
    if n <= ZERO_TOL:
        return None
    return (a[0] / n, a[1] / n, a[2] / n)


def angle_between(a, b):
    """The angle in radians between two non-zero 3-tuples, from 0 to pi."""
    na, nb = norm(a), norm(b)
    return _math.acos(clamp(dot(a, b) / (na * nb), -1.0, 1.0))


class Coords(object):
    """The shared behaviour of points and vectors: their components by name, indexing, unpacking, equality and text.

    A subclass sets _names (the component names in order) and _defaults (what a missing one is).
    Equality is exact, as RhinoCommon's operator == is; EpsilonEquals is the tolerance test.
    """

    _names = ("X", "Y", "Z")
    _defaults = (0.0, 0.0, 0.0)

    def __init__(self, *args):
        n = len(self._names)
        if not args:
            vals = list(self._defaults)
        elif len(args) == 1:
            src = args[0]
            if hasattr(src, "X") and hasattr(src, "Y"):
                vals = [getattr(src, nm, d) for nm, d in zip(self._names, self._defaults)]
            else:
                try:
                    vals = list(src)
                except TypeError:
                    raise TypeError("%s takes numbers, not %r" % (type(self).__name__, src))
                if len(vals) != n:
                    raise TypeError("%s takes %d numbers, not %d" % (type(self).__name__, n, len(vals)))
        elif len(args) == n:
            vals = list(args)
        else:
            raise TypeError("%s takes %d numbers, not %d" % (type(self).__name__, n, len(args)))
        for nm, v in zip(self._names, vals):
            setattr(self, nm, float(v))

    def _vals(self):
        return tuple(getattr(self, nm) for nm in self._names)

    def __iter__(self):
        return iter(self._vals())

    def __getitem__(self, i):
        return self._vals()[i]

    def __setitem__(self, i, v):
        nm = self._names[i]
        setattr(self, nm, float(v))

    def __eq__(self, other):
        return type(other) is type(self) and other._vals() == self._vals()

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((type(self).__name__,) + self._vals())

    def __repr__(self):
        return ",".join(fmt(v) for v in self._vals())

    def ToString(self):
        return repr(self)

    def __str__(self):
        return repr(self)
