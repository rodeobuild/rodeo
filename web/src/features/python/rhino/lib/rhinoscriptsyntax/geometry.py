"""rhinoscriptsyntax geometry: points, point clouds, text, text dots and bounding boxes.

Rodeo has no point cloud or text dot object. A point cloud is a group of point objects; a text dot is a
text object (the run remembers which ones it made as dots, so IsTextDot is true for those only).
"""

import math as _math

import vs as _vs

from . import _core as _c
from .curve import _frame, _frame_out, _is_world, _out, _outs, _p3

__all__ = [
    "AddPoint", "AddPointCloud", "AddPoints", "AddText", "AddTextDot", "BoundingBox", "CompareGeometry",
    "IsClippingPlane", "IsPoint", "IsPointCloud", "IsText", "IsTextDot", "PointCloudCount", "PointCloudPoints",
    "PointCoordinates", "TextDotHeight", "TextDotPoint", "TextDotText", "TextObjectFont", "TextObjectHeight",
    "TextObjectPlane", "TextObjectPoint", "TextObjectStyle", "TextObjectText",
]


def _mem(name):
    """A set the run keeps on the vs state for its own objects (text dots, point clouds): created on first use."""
    s = _vs._S
    if not hasattr(s, name):
        setattr(s, name, set())
    return getattr(s, name)


def _point_xyz(o):
    """A point object's (x, y, z) in drawing units: a 3D locus's own coordinates, else its flat point."""
    if o["type"] == 9:
        x, y, z = _vs.GetLocus3D(_c.handle(o))
        return (float(x), float(y), float(z))
    p = _c.points_of(o)
    return p[0] if p else None


def _is_point_obj(o):
    return o is not None and (o.get("shape") or {}).get("kind") == "locus" or (o is not None and o["type"] == 9)


def _is_text_obj(o):
    return o is not None and (o.get("shape") or {}).get("kind") == "text"


def _text_or_none(object_id, what):
    o = _c.obj(object_id)
    return o if _is_text_obj(o) else None


def _shift(o, dx, dy):
    """Moves a flat object by a translation in drawing units (a drawing step)."""
    _vs._xform([o["id"]], [1.0, 0.0, 0.0, 1.0, _c.mm(dx), _c.mm(dy)])


# ---- points -----------------------------------------------------------------------------------------

def AddPoint(point, y=None, z=None):
    """Adds a point and returns its id. Takes a point, or x, y and z as three numbers.

    A point at z 0 is a locus. A point off the plane is a 3D locus.
    """
    if y is not None:
        point = (point, y, 0.0 if z is None else z)
    p = _c.pt(point)
    if p is None:
        raise ValueError("AddPoint needs a point")
    return _c.add_point(p)


def AddPoints(points):
    """Adds a point for each of the points and returns their ids."""
    out = []
    for p in points:
        q = _c.pt(p)
        if q is None:
            raise ValueError("AddPoints needs points, not %r" % (p,))
        out.append(_c.add_point(q))
    return out


def AddPointCloud(points, colors=None):
    """Adds a point cloud (a group of points) and returns its id. Colours of the points aren't in Rodeo yet."""
    if colors is not None:
        raise NotImplementedError("AddPointCloud: point colours aren't in Rodeo yet")
    pts = [_c.pt(p) for p in points]
    if not pts or None in pts:
        raise ValueError("AddPointCloud needs at least one point")
    ids = [_c.add_point(p) for p in pts]
    group = _vs._group([str(i) for i in ids])
    _mem("rhino_clouds").add(group)
    return _c.guid(group)


def IsPoint(object_id):
    """True for a point object (a flat or a 3D point)."""
    return _is_point_obj(_c.obj(object_id))


def IsPointCloud(object_id):
    """True for a point cloud made by AddPointCloud in this run."""
    return str(object_id) in _mem("rhino_clouds")


def PointCloudCount(object_id):
    """The number of points in a point cloud, or None."""
    if not IsPointCloud(object_id):
        return None
    return len(_vs._S.kids.get(str(object_id), []))


def PointCloudPoints(object_id):
    """The points of a point cloud as (x, y, z), or None."""
    if not IsPointCloud(object_id):
        return None
    return _outs([_point_xyz(_vs._S.objs[i]) for i in _vs._S.kids.get(str(object_id), [])])


def PointCoordinates(object_id, point=None):
    """A point's coordinates as (x, y, z). With point given, moves the point there (flat points only, in plan)."""
    o = _c.need(object_id, "PointCoordinates")
    if not _is_point_obj(o):
        return None
    here = _point_xyz(o)
    if point is None:
        return _out(here)
    p = _p3(point, "PointCoordinates")
    if o["type"] == 9 or abs(p[2]) > 1e-12 or abs(here[2]) > 1e-12:
        raise NotImplementedError("PointCoordinates: moving a point off the plane isn't in Rodeo yet")
    _shift(o, p[0] - here[0], p[1] - here[1])
    return _out(p)


# ---- text ---------------------------------------------------------------------------------------------

def AddText(text, point_or_plane, height=1.0, font=None, font_style=0, justification=None):
    """Adds a line of text at a point, with its height in drawing units, and returns its id.

    A plane is taken when it is the world XY plane (its origin is the text's point); another plane raises
    NotImplementedError. A font, a font style or a justification isn't in Rodeo yet: asking for one raises it too.
    """
    if hasattr(point_or_plane, "Origin"):
        frame = _frame(point_or_plane)
        if not _is_world(frame):
            raise NotImplementedError("AddText: text on a plane other than the world XY plane isn't in Rodeo yet")
        p = frame[0]
    else:
        p = _c.pt(point_or_plane)
        if p is None:
            raise ValueError("AddText needs a point")
    if font is not None:
        raise NotImplementedError("AddText: font isn't in Rodeo yet")
    if font_style != 0:
        raise NotImplementedError("AddText: font_style isn't in Rodeo yet")
    if justification is not None:
        raise NotImplementedError("AddText: justification isn't in Rodeo yet")
    h = float(height)
    if h <= 0:
        raise ValueError("AddText needs a height above 0")
    return _c.add_text(str(text), p, h)


def AddTextDot(text, point):
    """Adds a text dot: here a text object with the dot's text at the point, and returns its id.

    Partly: Rhino's dot marker isn't drawn, only the text. IsTextDot is true for it in this run.
    """
    p = _p3(point, "AddTextDot")
    tid = _c.add_text(str(text), p, 1.0)
    _mem("rhino_dots").add(str(tid))
    return tid


def IsText(object_id):
    """True for a text object."""
    return _is_text_obj(_c.obj(object_id))


def IsTextDot(object_id):
    """True for a text dot made by AddTextDot in this run."""
    return str(object_id) in _mem("rhino_dots")


def IsClippingPlane(object_id):
    """Always False: Rodeo has no clipping planes."""
    return False


def TextObjectText(object_id, text=None):
    """The text of a text object. With text given, sets it (nothing returned)."""
    o = _text_or_none(object_id, "TextObjectText")
    if o is None:
        return None
    if text is None:
        return o["shape"].get("text", "")
    _vs.SetText(_c.handle(o), str(text))
    return None


def TextObjectHeight(object_id, height=None):
    """The height of a text object in drawing units. Changing it isn't in Rodeo yet."""
    o = _text_or_none(object_id, "TextObjectHeight")
    if o is None:
        return None
    if height is not None:
        raise NotImplementedError("TextObjectHeight: setting a text's height isn't in Rodeo yet")
    return _c.un(float(o["shape"].get("size") or 0.0))


def TextObjectPoint(object_id, point=None):
    """The insertion point of a text object, or with point given, moves the text there (in plan)."""
    o = _text_or_none(object_id, "TextObjectPoint")
    if o is None:
        return None
    at = o["shape"].get("at") or [0.0, 0.0]
    here = (_c.un(at[0]), _c.un(at[1]), 0.0)
    if point is None:
        return _out(here)
    p = _p3(point, "TextObjectPoint")
    if abs(p[2]) > 1e-12:
        raise NotImplementedError("TextObjectPoint: moving text off the plane isn't in Rodeo yet")
    _shift(o, p[0] - here[0], p[1] - here[1])
    return _out(p)


def TextObjectPlane(object_id, plane=None):
    """The plane a text object lies in: the world XY plane at its point. Setting a plane isn't in Rodeo yet."""
    o = _text_or_none(object_id, "TextObjectPlane")
    if o is None:
        return None
    if plane is not None:
        raise NotImplementedError("TextObjectPlane: setting a text's plane isn't in Rodeo yet")
    at = o["shape"].get("at") or [0.0, 0.0]
    return _frame_out(((_c.un(at[0]), _c.un(at[1]), 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)))


def TextObjectFont(object_id, font=None):
    """The font name of a text object. Setting it isn't in Rodeo yet."""
    o = _text_or_none(object_id, "TextObjectFont")
    if o is None:
        return None
    if font is not None:
        raise NotImplementedError("TextObjectFont: setting a font isn't in Rodeo yet")
    return o["shape"].get("font") or "Arial"


def TextObjectStyle(object_id, style=None):
    """The style of a text object (0 for plain). Setting it isn't in Rodeo yet."""
    o = _text_or_none(object_id, "TextObjectStyle")
    if o is None:
        return None
    if style is not None:
        raise NotImplementedError("TextObjectStyle: setting a text style isn't in Rodeo yet")
    return 0


def TextDotText(object_id, text=None):
    """The text of a text dot (see TextObjectText)."""
    if not IsTextDot(object_id):
        return None
    return TextObjectText(object_id, text)


def TextDotPoint(object_id, point=None):
    """The point of a text dot (see TextObjectPoint)."""
    if not IsTextDot(object_id):
        return None
    return TextObjectPoint(object_id, point)


def TextDotHeight(object_id, height=None):
    """The height of a text dot in drawing units (see TextObjectHeight)."""
    if not IsTextDot(object_id):
        return None
    return TextObjectHeight(object_id, height)


def TextDotFont(object_id, fontface=None):
    """The font of a text dot. Setting it isn't in Rodeo yet."""
    if not IsTextDot(object_id):
        return None
    return TextObjectFont(object_id, fontface)


# ---- comparing and measuring --------------------------------------------------------------------------

def BoundingBox(objects, view_or_plane=None, in_world_coords=True):
    """The eight corners of the box round the objects, in drawing units: the four at the bottom, then the four at the top.

    Only the world plan is in Rodeo: a view name or plane other than the world XY plane raises NotImplementedError.
    Flat objects are boxed in plan (their z is 0); a 3D polygon uses its points. None for no objects.
    """
    if view_or_plane is not None:
        if hasattr(view_or_plane, "Origin"):
            if not _is_world(_frame(view_or_plane)):
                raise NotImplementedError("BoundingBox: a plane other than the world XY plane isn't in Rodeo yet")
        elif str(view_or_plane) not in ("Top", "top", "World"):
            raise NotImplementedError("BoundingBox: only the plan view is in Rodeo yet")
    xs, ys, zs = [], [], []
    for oid in objects:
        o = _c.obj(oid)
        if o is None:
            continue
        g = o.get("shape") or {}
        if o["type"] == 9 or (o["type"] == 25 and (g.get("pts3") or str(o["id"]).startswith("new:"))):
            box = _vs._t3_host_box(str(o["id"]), o)
            xs += [_c.un(box[0]), _c.un(box[3])]
            ys += [_c.un(box[1]), _c.un(box[4])]
            zs += [_c.un(box[2]), _c.un(box[5])]
            continue
        b = _vs._box(o)
        if not b:
            continue
        xs += [_c.un(b[0]), _c.un(b[2])]
        ys += [_c.un(b[1]), _c.un(b[3])]
        zs += [0.0, 0.0]
    if not xs:
        return None
    x0, x1, y0, y1, z0, z1 = min(xs), max(xs), min(ys), max(ys), min(zs), max(zs)
    corners = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    return _outs(corners)


def CompareGeometry(first, second):
    """True when two objects have the same geometry: the same kind, and the same points to the tolerance, in plan."""
    a, b = _c.obj(first), _c.obj(second)
    if a is None or b is None:
        return False
    ga, gb = a.get("shape") or {}, b.get("shape") or {}
    if ga.get("kind") != gb.get("kind"):
        return False
    tol = _c.un(0.01)
    if ga.get("kind") in ("line", "polygon", "polyline", "rect", "roundrect", "locus"):
        pa, pb = _c.points_of(a), _c.points_of(b)
        if len(pa) != len(pb):
            return False
        return all(_math.dist(p, q) <= tol for p, q in zip(pa, pb))
    if ga.get("kind") == "arc":
        return (
            all(abs(x - y) <= tol for x, y in zip(ga["center"], gb["center"]))
            and abs(ga["rx"] - gb["rx"]) <= tol and abs(ga["ry"] - gb["ry"]) <= tol
            and abs(ga["start"] - gb["start"]) < 1e-9 and abs(ga["sweep"] - gb["sweep"]) < 1e-9
        )
    if ga.get("kind") == "text":
        return ga.get("text") == gb.get("text") and [x for x in ga.get("at") or []] == [x for x in gb.get("at") or []]
    return False
