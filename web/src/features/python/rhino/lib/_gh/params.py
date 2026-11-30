"""Parameters and the special objects of a definition: what each one gives as data.

- value_of(entry): one persistent value from a file ({"type", "value"}) as a Python value (see FILE_TYPES).
- hint_of_param(type_name): the conversion hint of a floating parameter, from its type name (Point -> point).
- literal(text): a Value List entry's expression, a number or quoted text (Value Lists hold these).
- Sliders, toggles, buttons, colour swatches, value lists, panels and relays are read in core.py from their
  definition fields; this file holds the value-level helpers they share.
"""

from Rhino.Geometry import Interval, Line, Plane, Point3d, Vector3d

from .convert import Colour, Opaque

# the type name of each floating parameter, to the conversion it applies to what it holds
PARAM_HINTS = {
    "Point": "point", "Curve": "curve", "Number": "number", "Integer": "integer", "Boolean": "boolean",
    "Text": "text", "Vector": "vector", "Plane": "plane", "Line": "line", "Colour": "colour", "Color": "colour",
    "Interval": "interval", "Domain": "interval", "Geometry": "generic", "Mesh": "generic", "Surface": "generic",
    "Brep": "generic", "Data": "generic", "Guid": "generic",
}

# the value types a file's persistent data names (after the reader's labels): everything else is Opaque
FILE_TYPES = ("number", "integer", "boolean", "text", "point", "vector", "plane", "line", "interval", "colour", "geometry")


def hint_of_param(type_name):
    return PARAM_HINTS.get(type_name, "generic")


def value_of(entry):
    """One persistent value as a Python value. entry is {"type": ..., "value": ...} as gh-json writes it."""
    t = entry.get("type")
    v = entry.get("value")
    if t == "number":
        return float(v)
    if t == "integer":
        return int(v)
    if t == "boolean":
        return bool(v)
    if t == "text":
        return "" if v is None else str(v)
    if t == "point" and isinstance(v, dict):
        return Point3d(v.get("X", 0.0), v.get("Y", 0.0), v.get("Z", 0.0))
    if t == "vector" and isinstance(v, dict):
        return Vector3d(v.get("X", 0.0), v.get("Y", 0.0), v.get("Z", 0.0))
    if t == "plane" and isinstance(v, dict):
        o = Point3d(v.get("Ox", 0.0), v.get("Oy", 0.0), v.get("Oz", 0.0))
        x = Vector3d(v.get("Xx", 1.0), v.get("Xy", 0.0), v.get("Xz", 0.0))
        y = Vector3d(v.get("Yx", 0.0), v.get("Yy", 1.0), v.get("Yz", 0.0))
        return Plane(o, x, y)
    if t == "line" and isinstance(v, dict):
        return Line(Point3d(v.get("Ax", 0.0), v.get("Ay", 0.0), v.get("Az", 0.0)),
                    Point3d(v.get("Bx", 0.0), v.get("By", 0.0), v.get("Bz", 0.0)))
    if t == "interval" and isinstance(v, dict):
        return Interval(float(v.get("A", 0.0)), float(v.get("B", 1.0)))
    if t == "colour" and isinstance(v, dict):
        return Colour(v.get("A", 255), v.get("R", 0), v.get("G", 0), v.get("B", 0))
    if t == "path":
        return str(v)
    if t == "geometry":
        size = v.get("bytes") if isinstance(v, dict) else None
        return Opaque("Geometry", size)
    # a GH type the evaluator has no reader for (guids, paths, internal types): kept, not read
    return Opaque(str(t or "unknown"))


def literal(text):
    """A Value List entry's expression: a number ("2", "-0.5") or a quoted text ("\"Slider\""). Anything else is text."""
    s = (text or "").strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        return s[1:-1]
    try:
        return float(s)
    except ValueError:
        return s


def panel_items(text):
    """A Panel's text as items: one item per line, trailing empty lines dropped (GH's multi-line Panel)."""
    lines = (text or "").splitlines()
    while lines and lines[-1].strip() == "":
        lines.pop()
    return lines
