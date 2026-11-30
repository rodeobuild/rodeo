"""Values and conversions: what an item is, how a value is converted to the type an input wants, and how it is
written as text (a Panel's text) and as JSON (the solve report).

Conversions (convert(value, hint)); a hint is one of the names in HINTS. Grasshopper's rules for the common pairs:

  from \\ to   number            integer              boolean             text                point                 vector
  text       "1.5" -> 1.5      "3" -> 3             "true"/"false"      -                   "1,2,3" -> (1,2,3)    "1,2,3" -> vector
  number     -                 truncated (2.7 -> 2) nonzero -> True     "2" / "0.5"         no                    no
  integer    -> number         -                    nonzero -> True     "3"                 no                    no
  boolean    True -> 1.0       1 / 0                -                   "True" / "False"   no                    no
  point      no                no                   no                  "(x,y,z)"           -                     same numbers
  vector     no                no                   no                  "(x,y,z)"           same numbers          -

  Other pairs: a Line is a curve (passes for curve); Plane, Line, Interval, Colour, Geometry only convert to their own
  type (or generic). A value that doesn't convert raises ConversionError, and the component records the warning
  "Data conversion failed from X to Y" for that item; the rest of the run goes on.

Geometry the file holds but the evaluator doesn't build (meshes, breps, curves in the file) is an Opaque value.
"""

import math as _math

from Rhino.Geometry import Interval, Line, Plane, Point3d, Vector3d


class ConversionError(Exception):
    pass


class Colour(object):
    """An ARGB colour as Grasshopper stores it (each part 0 to 255)."""

    __slots__ = ("A", "R", "G", "B")

    def __init__(self, a=255, r=0, g=0, b=0):
        self.A, self.R, self.G, self.B = int(a), int(r), int(g), int(b)

    def __eq__(self, other):
        return isinstance(other, Colour) and (self.A, self.R, self.G, self.B) == (other.A, other.R, other.G, other.B)

    def __hash__(self):
        return hash((self.A, self.R, self.G, self.B))

    def __repr__(self):
        return "#%02X%02X%02X%02X" % (self.A, self.R, self.G, self.B)


class Opaque(object):
    """A value the evaluator carries but does not read: geometry from the file, or an internal type."""

    __slots__ = ("label", "size")

    def __init__(self, label, size=None):
        self.label = label
        self.size = size

    def __eq__(self, other):
        return isinstance(other, Opaque) and self.label == other.label and self.size == other.size

    def __hash__(self):
        return hash((self.label, self.size))

    def __repr__(self):
        return "<%s>" % self.label


# the hints an input can declare; None or "generic" passes anything through
HINTS = ("number", "integer", "boolean", "text", "point", "vector", "plane", "line", "curve", "colour", "interval", "generic")


def type_name(v):
    """The name Grasshopper gives a value's type, as it appears in a conversion warning."""
    if isinstance(v, bool):
        return "Boolean"
    if isinstance(v, int):
        return "Integer"
    if isinstance(v, float):
        return "Number"
    if isinstance(v, str):
        return "Text"
    if isinstance(v, Point3d):
        return "Point"
    if isinstance(v, Vector3d):
        return "Vector"
    if isinstance(v, Plane):
        return "Plane"
    if isinstance(v, Line):
        return "Line"
    if isinstance(v, Interval):
        return "Interval"
    if isinstance(v, Colour):
        return "Colour"
    if isinstance(v, Opaque):
        return v.label
    if v is None:
        return "Null"
    return type(v).__name__


def _parse_xyz(text):
    parts = [p for p in text.strip().strip("(){}[]").replace(";", ",").replace(" ", ",").split(",") if p != ""]
    if len(parts) not in (2, 3):
        raise ConversionError("not x,y,z")
    try:
        nums = [float(p) for p in parts]
    except ValueError:
        raise ConversionError("not x,y,z")
    while len(nums) < 3:
        nums.append(0.0)
    return nums


def _number_of_text(text):
    try:
        return float(text.strip())
    except ValueError:
        raise ConversionError("Data conversion failed from Text to Number")


def _fail(v, hint):
    raise ConversionError("Data conversion failed from %s to %s" % (type_name(v), hint))


def is_item(v):
    """True when v is ONE item, not a list of items. Only a plain list or tuple is a list of items. Everything
    else is one item: a subclass of list (Rhino's Polyline is a list, and it is one curve), a Point3d or Vector3d
    (iterable, but one point), a Plane, a Line, an Interval, and the geometry wrappers of lib/_gh/geom.py."""
    return type(v) not in (list, tuple)


def convert(v, hint):
    """v converted to the hint's type. Raises ConversionError when the pair isn't in the table."""
    if hint in (None, "generic") or v is None:
        return v
    if hint == "number":
        if isinstance(v, bool):
            return 1.0 if v else 0.0
        if isinstance(v, (int, float)):
            return float(v)
        if isinstance(v, str):
            return _number_of_text(v)
        _fail(v, "Number")
    if hint == "integer":
        if isinstance(v, bool):
            return 1 if v else 0
        if isinstance(v, (int, float)):
            if isinstance(v, float) and (_math.isnan(v) or _math.isinf(v)):
                _fail(v, "Integer")
            return int(v)
        if isinstance(v, str):
            try:
                return int(_number_of_text(v))
            except ValueError:
                _fail(v, "Integer")
        _fail(v, "Integer")
    if hint == "boolean":
        if isinstance(v, bool):
            return v
        if isinstance(v, (int, float)):
            return v != 0
        if isinstance(v, str):
            t = v.strip().lower()
            if t in ("true", "1"):
                return True
            if t in ("false", "0"):
                return False
        _fail(v, "Boolean")
    if hint == "text":
        if isinstance(v, str):
            return v
        return text_of(v)
    if hint == "point":
        if isinstance(v, Point3d):
            return Point3d(v)
        if isinstance(v, Vector3d):
            return Point3d(v.X, v.Y, v.Z)
        if isinstance(v, str):
            try:
                return Point3d(*_parse_xyz(v))
            except ConversionError:
                _fail(v, "Point")
        _fail(v, "Point")
    if hint == "vector":
        if isinstance(v, Vector3d):
            return Vector3d(v)
        if isinstance(v, Point3d):
            return Vector3d(v.X, v.Y, v.Z)
        if isinstance(v, str):
            try:
                return Vector3d(*_parse_xyz(v))
            except ConversionError:
                _fail(v, "Vector")
        _fail(v, "Vector")
    if hint == "plane":
        if isinstance(v, Plane):
            return Plane(v)
        _fail(v, "Plane")
    if hint == "line":
        if isinstance(v, Line):
            return Line(v.From, v.To)
        _fail(v, "Line")
    if hint == "curve":
        if isinstance(v, (Line, Opaque)):
            return v
        _fail(v, "Curve")
    if hint == "colour":
        if isinstance(v, Colour):
            return v
        _fail(v, "Colour")
    if hint == "interval":
        if isinstance(v, Interval):
            return Interval(v)
        _fail(v, "Interval")
    raise ValueError("unknown hint %r" % (hint,))


def _fmt_number(x):
    if _math.isnan(x):
        return "NaN"
    if _math.isinf(x):
        return "Infinity" if x > 0 else "-Infinity"
    return "%.15g" % x


def text_of(v):
    """The text a value shows as (a Panel, a report's first items)."""
    if v is None:
        return ""
    if isinstance(v, bool):
        return "True" if v else "False"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        return _fmt_number(v)
    if isinstance(v, str):
        return v
    if isinstance(v, Point3d):
        return "(%s,%s,%s)" % (_fmt_number(v.X), _fmt_number(v.Y), _fmt_number(v.Z))
    if isinstance(v, Vector3d):
        return "<%s,%s,%s>" % (_fmt_number(v.X), _fmt_number(v.Y), _fmt_number(v.Z))
    if isinstance(v, Plane):
        o, x, y = v.Origin, v.XAxis, v.YAxis
        return "Plane(O=%s, X=%s, Y=%s)" % (text_of(o), text_of(x), text_of(y))
    if isinstance(v, Line):
        return "Line(%s,%s)" % (text_of(v.From), text_of(v.To))
    if isinstance(v, Interval):
        return "[%s,%s]" % (_fmt_number(v.T0), _fmt_number(v.T1))
    if isinstance(v, Colour):
        return repr(v)
    if isinstance(v, Opaque):
        return "<%s>" % v.label
    return str(v)


def to_json(v):
    """A JSON-able form of a value. Geometry is written by its kind and numbers, so a check can compare them."""
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, float):
        return None if _math.isnan(v) or _math.isinf(v) else v
    if isinstance(v, Point3d):
        return {"point": [v.X, v.Y, v.Z]}
    if isinstance(v, Vector3d):
        return {"vector": [v.X, v.Y, v.Z]}
    if isinstance(v, Plane):
        return {"plane": [list(v.Origin), list(v.XAxis), list(v.YAxis), list(v.ZAxis)]}
    if isinstance(v, Line):
        return {"line": [list(v.From), list(v.To)]}
    if isinstance(v, Interval):
        return {"interval": [v.T0, v.T1]}
    if isinstance(v, Colour):
        return {"colour": [v.A, v.R, v.G, v.B]}
    if isinstance(v, Opaque):
        return {"geometry": v.label}
    return {"text": text_of(v)}


def from_json(v):
    """A value from a JSON form (an override given to solve): numbers, text, booleans, and {"point": [...]} forms.
    A list is a list of items, which solve places in one branch; see core.override_tree."""
    if isinstance(v, dict):
        if "point" in v:
            return Point3d(*v["point"])
        if "vector" in v:
            return Vector3d(*v["vector"])
        if "interval" in v:
            return Interval(*v["interval"])
        if "colour" in v:
            return Colour(*v["colour"])
        if "X" in v and "Y" in v and "Z" in v:
            return Point3d(v["X"], v["Y"], v["Z"])
        raise ValueError("unknown override value %r" % (v,))
    return v
