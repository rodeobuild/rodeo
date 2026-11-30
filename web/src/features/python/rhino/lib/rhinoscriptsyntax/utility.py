"""rhinoscriptsyntax utility: converting input to Rhino's value types, angles, colours, number lists and small helpers.

The coerce functions take what a script can write (a Point3d, a list of three numbers, a string "x,y,z") and give
the Rhino.Geometry object, or None when the input isn't one (ValueError with raise_on_error). Left out, because they
need a drawing object's own record: coercerhinoobject, coercegeometry, coercecurve, coercesurface, coercebrep and
coercemesh. The clipboard is kept in memory.
"""

import colorsys as _colorsys
import math as _math

from Rhino.Geometry import BoundingBox, Interval, Line, Plane, Point2d, Point3d, Transform, Vector3d
from System.Drawing import Color

from . import _core as _c

__all__ = [
    "Angle", "Angle2", "ClipboardText", "ColorAdjustLuma", "ColorBlueValue", "ColorGreenValue",
    "ColorHLSToRGB", "ColorRedValue", "ColorRGBToHLS", "ContextIsGrasshopper", "ContextIsRhino",
    "CreateColor", "CreateInterval", "CreatePlane", "CreatePoint", "CreateVector", "CreateXform", "coercerhinoobject",
    "CullDuplicateNumbers", "CullDuplicatePoints", "Distance", "GetSettings", "Polar", "SimplifyArray",
    "Sleep", "SortPointList", "SortPoints", "Str2Pt", "clamp", "coerce2dpoint", "coerce2dpointlist",
    "coerce3dpoint", "coerce3dpointlist", "coerce3dvector", "coerceboundingbox", "coercecolor",
    "coerceguid", "coerceguidlist", "coerceline", "coerceplane", "coercexform", "frange", "fxrange",
]

_ZERO = 1e-12
_clipboard = [""]


# ---- the converters every family uses -------------------------------------------------------------

def _pt(v):
    """A point (Point3d) from the input, or None."""
    t = _c.pt(v)
    return None if t is None else Point3d(t[0], t[1], t[2])


def _vec(v):
    """A vector (Vector3d) from the input, or None."""
    t = _c.pt(v)
    return None if t is None else Vector3d(t[0], t[1], t[2])


def _plane(v):
    """A Plane from a Plane object, or three points (origin, a point on the X axis, a point in the XY plane), or None."""
    if isinstance(v, Plane):
        return v
    try:
        items = list(v)
    except TypeError:
        return None
    if len(items) != 3:
        return None
    pts = [_pt(i) for i in items]
    if any(p is None for p in pts):
        return None
    if pts[0].DistanceTo(pts[1]) <= _ZERO:
        return None
    return Plane(pts[0], pts[1], pts[2])


def _xform(v):
    """A Transform from a Transform object, or a 4 by 4 nested list of numbers, or None."""
    if isinstance(v, Transform):
        return v
    try:
        rows = [list(r) for r in v]
    except TypeError:
        return None
    if len(rows) != 4 or any(len(r) != 4 for r in rows):
        return None
    try:
        t = Transform()
        for r in range(4):
            for c in range(4):
                t[r, c] = float(rows[r][c])
    except (TypeError, ValueError):
        return None
    return t


def _line(v):
    """A Line from a Line object, two points, or six numbers, or None."""
    if isinstance(v, Line):
        return v
    try:
        items = list(v)
    except TypeError:
        return None
    if len(items) == 2:
        a, b = _pt(items[0]), _pt(items[1])
        if a is None or b is None:
            return None
        return Line(a, b)
    if len(items) == 6:
        try:
            return Line(*[float(i) for i in items])
        except (TypeError, ValueError):
            return None
    return None


def _color(v):
    """A System.Drawing.Color from a Color, or a sequence of 3 (r, g, b) or 4 (a, r, g, b) numbers, or None."""
    if isinstance(v, Color):
        return v
    try:
        items = [int(i) for i in v]
    except (TypeError, ValueError):
        return None
    try:
        if len(items) == 3:
            return Color.FromArgb(*items)
        if len(items) == 4:
            return Color.FromArgb(*items)
    except ValueError:
        return None
    return None


def _need(v, name, kind):
    if v is None:
        raise ValueError("%s needs %s" % (name, kind))
    return v


# ---- coerce functions -----------------------------------------------------------------------------

def coerce3dpoint(point, raise_on_error=False):
    """The point as a Rhino.Geometry.Point3d, or None when it isn't one (ValueError with raise_on_error)."""
    p = _pt(point)
    if p is None and raise_on_error:
        raise ValueError("coerce3dpoint: %r isn't a point" % (point,))
    return p


def coerce2dpoint(point, raise_on_error=False):
    """The point as a Rhino.Geometry.Point2d (its Z, if given, is dropped), or None (ValueError with raise_on_error)."""
    p = _pt(point)
    if p is None:
        if raise_on_error:
            raise ValueError("coerce2dpoint: %r isn't a point" % (point,))
        return None
    return Point2d(p.X, p.Y)


def coerce3dvector(vector, raise_on_error=False):
    """The vector as a Rhino.Geometry.Vector3d, or None (ValueError with raise_on_error)."""
    v = _vec(vector)
    if v is None and raise_on_error:
        raise ValueError("coerce3dvector: %r isn't a vector" % (vector,))
    return v


def coerce3dpointlist(points, raise_on_error=False):
    """A list of Point3d from a list of points, or None when one isn't a point (ValueError with raise_on_error)."""
    try:
        items = [_pt(p) for p in points]
    except TypeError:
        items = [None]
    if any(p is None for p in items):
        if raise_on_error:
            raise ValueError("coerce3dpointlist: not a list of points")
        return None
    return items


def coerce2dpointlist(points):
    """A list of Point2d from a list of points, or None."""
    pts = coerce3dpointlist(points)
    if pts is None:
        return None
    return [Point2d(p.X, p.Y) for p in pts]


def coerceguid(id, raise_exception=False):
    """The id as a System.Guid when an object of the drawing has it, else None (ValueError with raise_exception).

    Rhino checks only the form of an id. Rodeo also checks that the object is there.
    """
    if _c.obj(id) is not None:
        return _c.guid(id)
    if raise_exception:
        raise ValueError("coerceguid: no object with that id")
    return None


def coercerhinoobject(object_id, raise_if_bad_input=False, raise_if_missing=False):
    """The RhinoObject reference of an object in the drawing (its Id, Name and ObjectType), or None.

    A RhinoObject is given back as it is. raise_if_bad_input and raise_if_missing make a bad id or a missing object a ValueError.
    """
    import _scdoc
    from .object import IsObject
    if isinstance(object_id, _scdoc.RhinoObject):
        return object_id
    gid = coerceguid(object_id, raise_if_bad_input)
    if gid is None or not IsObject(gid):
        if raise_if_missing or (raise_if_bad_input and gid is None):
            raise ValueError("coercerhinoobject: no object with that id")
        return None
    return _scdoc.RhinoObject(gid)


def coerceguidlist(ids):
    """A list of System.Guid, one for each id, or None when one of them has no object in the drawing."""
    out = []
    for i in ids:
        g = coerceguid(i)
        if g is None:
            return None
        out.append(g)
    return out


def coerceplane(plane, raise_on_bad_input=False):
    """The plane as a Rhino.Geometry.Plane, or None (ValueError with raise_on_bad_input)."""
    p = _plane(plane)
    if p is None and raise_on_bad_input:
        raise ValueError("coerceplane: %r isn't a plane" % (plane,))
    return p


def coercexform(xform, raise_on_bad_input=False):
    """The transformation as a Rhino.Geometry.Transform, or None (ValueError with raise_on_bad_input)."""
    t = _xform(xform)
    if t is None and raise_on_bad_input:
        raise ValueError("coercexform: %r isn't a transformation" % (xform,))
    return t


def coercecolor(c, raise_if_bad_input=False):
    """The colour as a System.Drawing.Color, or None (ValueError with raise_if_bad_input)."""
    col = _color(c)
    if col is None and raise_if_bad_input:
        raise ValueError("coercecolor: %r isn't a colour" % (c,))
    return col


def coerceline(line, raise_if_bad_input=False):
    """The line as a Rhino.Geometry.Line, or None (ValueError with raise_if_bad_input)."""
    ln = _line(line)
    if ln is None and raise_if_bad_input:
        raise ValueError("coerceline: %r isn't a line" % (line,))
    return ln


def coerceboundingbox(bbox, raise_on_bad_input=False):
    """The box as a Rhino.Geometry.BoundingBox: a box, two corner points, or a list of points to enclose."""
    if isinstance(bbox, BoundingBox):
        return bbox
    try:
        items = list(bbox)
    except TypeError:
        items = None
    if items is not None:
        pts = coerce3dpointlist(items)
        if pts:
            return BoundingBox(pts)
    if raise_on_bad_input:
        raise ValueError("coerceboundingbox: %r isn't a bounding box" % (bbox,))
    return None


# ---- the functions ----------------------------------------------------------------------------------

def Angle(point1, point2, plane=True):
    """The direction from point1 to point2: (angle in the XY plane, elevation, dx, dy, dz), angles in degrees.

    With plane=True the world axes are used. Give a plane to measure in its axes instead.
    """
    a, b = _pt(point1), _pt(point2)
    if a is None or b is None:
        return None
    v = Vector3d(b.X - a.X, b.Y - a.Y, b.Z - a.Z)
    if plane is True:
        x, y, z = v.X, v.Y, v.Z
    else:
        pl = _plane(plane)
        if pl is None:
            return None
        va = Vector3d(a.X - pl.Origin.X, a.Y - pl.Origin.Y, a.Z - pl.Origin.Z)
        vb = Vector3d(b.X - pl.Origin.X, b.Y - pl.Origin.Y, b.Z - pl.Origin.Z)
        x = Vector3d.Multiply(vb, pl.XAxis) - Vector3d.Multiply(va, pl.XAxis)
        y = Vector3d.Multiply(vb, pl.YAxis) - Vector3d.Multiply(va, pl.YAxis)
        z = Vector3d.Multiply(vb, pl.ZAxis) - Vector3d.Multiply(va, pl.ZAxis)
    h = _math.sqrt(x * x + y * y)
    return _math.degrees(_math.atan2(y, x)), _math.degrees(_math.atan2(z, h)), x, y, z


def Angle2(line1, line2):
    """(angle, reflex angle) in degrees between the directions of two lines, the angle from 0 to 180.

    The reflex angle is 360 minus the angle. None when a line can't be read or has no length.
    """
    l1, l2 = _line(line1), _line(line2)
    if l1 is None or l2 is None:
        return None
    u, v = l1.Direction, l2.Direction
    if u.Length <= _ZERO or v.Length <= _ZERO:
        return None
    c = max(-1.0, min(1.0, Vector3d.Multiply(u, v) / (u.Length * v.Length)))
    ang = _math.degrees(_math.acos(c))
    return ang, 360.0 - ang


def ClipboardText(text=None):
    """The text kept in memory when no text is given; otherwise sets it (no clipboard here) and returns None."""
    if text is None:
        return _clipboard[0]
    _clipboard[0] = str(text)
    return None


def ColorAdjustLuma(rgb, luma, scale=False):
    """The colour with its lightness changed: luma/1000 is set as the lightness, or added to it when scale is True."""
    col = _need(_color(rgb), "ColorAdjustLuma", "a colour")
    h, l, s = _colorsys.rgb_to_hls(col.R / 255.0, col.G / 255.0, col.B / 255.0)
    new_l = (l + luma / 1000.0) if scale else luma / 1000.0
    new_l = min(1.0, max(0.0, new_l))
    r, g, b = _colorsys.hls_to_rgb(h, new_l, s)
    return Color.FromArgb(col.A, int(round(r * 255)), int(round(g * 255)), int(round(b * 255)))


def ColorBlueValue(rgb):
    """The blue value (0 to 255) of a colour, or None."""
    col = _color(rgb)
    return None if col is None else col.B


def ColorGreenValue(rgb):
    """The green value (0 to 255) of a colour, or None."""
    col = _color(rgb)
    return None if col is None else col.G


def ColorRedValue(rgb):
    """The red value (0 to 255) of a colour, or None."""
    col = _color(rgb)
    return None if col is None else col.R


def ColorHLSToRGB(hls):
    """A colour from (hue, lightness, saturation), each from 0 to 240 (Windows' scale: 160, 120, 0 is grey)."""
    h, l, s = (float(v) / 240.0 for v in hls)
    r, g, b = _colorsys.hls_to_rgb(h, l, s)
    return Color.FromArgb(255, int(round(r * 255)), int(round(g * 255)), int(round(b * 255)))


def ColorRGBToHLS(rgb):
    """(hue, lightness, saturation) of a colour, each from 0 to 240."""
    col = _need(_color(rgb), "ColorRGBToHLS", "a colour")
    h, l, s = _colorsys.rgb_to_hls(col.R / 255.0, col.G / 255.0, col.B / 255.0)
    return h * 240.0, l * 240.0, s * 240.0


def ContextIsGrasshopper():
    """False: this is Rodeo, not a Grasshopper component."""
    return False


def ContextIsRhino():
    """True: the script runs in Rhino's context."""
    return True


def CreateColor(color, g=None, b=None, a=None):
    """A System.Drawing.Color from a colour, or from red, green, blue (and alpha, first when there are four)."""
    if g is not None and b is not None:
        return Color.FromArgb(255 if a is None else int(a), int(color), int(g), int(b))
    return _need(_color(color), "CreateColor", "a colour or red, green, blue")


def CreateInterval(interval, y=None):
    """An Interval from two numbers, from a number (0 to it, as Rhino does), or from an indexable pair."""
    if y is not None:
        return Interval(float(interval), float(y))
    if isinstance(interval, (int, float)):
        return Interval(interval if interval < 0 else 0, interval if interval > 0 else 0)
    try:
        return Interval(interval[0], interval[1])
    except (TypeError, IndexError, ValueError):
        raise ValueError("unable to convert %s into an Interval: it cannot be indexed." % (interval,))


def CreatePlane(plane_or_origin, x_axis=None, y_axis=None, ignored=None):
    """A Plane from a plane (a copy), from an origin with two axes, or from three points. None when that isn't possible."""
    if x_axis is not None and y_axis is not None:
        o, x, y = _pt(plane_or_origin), _vec(x_axis), _vec(y_axis)
        if o is None or x is None or y is None:
            return None
        return Plane(o, x, y)
    return _plane(plane_or_origin)


def CreatePoint(point, y=None, z=None):
    """A Point3d from a point, a list of two or three numbers, or three numbers."""
    if y is not None:
        return Point3d(float(point), float(y), 0.0 if z is None else float(z))
    p = _pt(point)
    if p is None:
        raise ValueError("CreatePoint: %r isn't a point" % (point,))
    return p


def CreateVector(vector, y=None, z=None):
    """A Vector3d from a vector, a list of two or three numbers, or three numbers."""
    if y is not None:
        return Vector3d(float(vector), float(y), 0.0 if z is None else float(z))
    v = _vec(vector)
    if v is None:
        raise ValueError("CreateVector: %r isn't a vector" % (vector,))
    return v


def CreateXform(xform):
    """A copy of a transformation as a Rhino.Geometry.Transform, from a Transform or a 4 by 4 list."""
    t = _xform(xform)
    if t is None:
        raise ValueError("CreateXform: %r isn't a transformation" % (xform,))
    return t


def CullDuplicateNumbers(numbers, tolerance=None):
    """The numbers with near duplicates taken out, in their order (the first of each group stays)."""
    tol = _ZERO if tolerance is None else tolerance
    kept = []
    for n in numbers:
        if all(abs(n - k) > tol for k in kept):
            kept.append(n)
    return kept


def CullDuplicatePoints(points, tolerance=-1):
    """The points with near duplicates taken out. A tolerance below 0 means Rhino's zero tolerance."""
    tol = _ZERO if tolerance < 0 else tolerance
    pts = coerce3dpointlist(points)
    if pts is None:
        return None
    return Point3d.CullDuplicates(pts, tol)


def Distance(point1, point2):
    """The distance between two 3D points, in drawing units."""
    a, b = _pt(point1), _pt(point2)
    if a is None or b is None:
        raise ValueError("Distance needs two points")
    return a.DistanceTo(b)


def GetSettings(filename, section=None, entry=None):
    """Not done: this reads no settings file, so it gives None."""
    return None


def Polar(point, angle_degrees, distance, plane=None):
    """The point at a distance from point, at an angle in the plane's XY (the world XY plane when plane is None)."""
    p = _pt(point)
    if p is None:
        return None
    pl = Plane.WorldXY if plane is None else _plane(plane)
    if pl is None:
        return None
    a = _math.radians(angle_degrees)
    return p + (pl.XAxis * (distance * _math.cos(a)) + pl.YAxis * (distance * _math.sin(a)))


def SimplifyArray(points):
    """The coordinates of the points in one flat list: x, y, z for each point in turn."""
    pts = coerce3dpointlist(points)
    if pts is None:
        return None
    out = []
    for p in pts:
        out.extend([p.X, p.Y, p.Z])
    return out


def Sleep(milliseconds):
    """Does not wait: scripts run to the end without pausing. Returns None."""
    return None


def SortPointList(points, tolerance=None):
    """The points in a chain: each next point is the nearest one left, starting from the first point."""
    pts = coerce3dpointlist(points)
    if pts is None:
        return None
    if not pts:
        return []
    left = list(pts)
    out = [left.pop(0)]
    while left:
        last = out[-1]
        i = min(range(len(left)), key=lambda k: last.DistanceTo(left[k]))
        out.append(left.pop(i))
    return out


def SortPoints(points, ascending=True, order=0):
    """The points sorted by their components, the component named by order (0 X, 1 Y, 2 Z) first, then the others."""
    pts = coerce3dpointlist(points)
    if pts is None:
        return None
    o = int(order) % 3
    keys = [(p[o], p[(o + 1) % 3], p[(o + 2) % 3]) for p in pts]
    idx = sorted(range(len(pts)), key=lambda i: keys[i], reverse=not ascending)
    return [pts[i] for i in idx]


def Str2Pt(point):
    """A Point3d from text "x,y,z" (or "x,y"), or None when the text isn't one."""
    return _pt(str(point))


def clamp(lowvalue, highvalue, value):
    """value limited to the range from lowvalue to highvalue."""
    return max(lowvalue, min(highvalue, value))


def frange(start, stop, step):
    """The numbers from start toward stop in steps of step, as a list. stop itself is not included."""
    return list(fxrange(start, stop, step))


def fxrange(start, stop, step):
    """The same numbers as frange, one at a time."""
    if step == 0:
        raise ValueError("fxrange needs a step that is not 0")
    x = float(start)
    while (step > 0 and x < stop) or (step < 0 and x > stop):
        yield x
        x += step
