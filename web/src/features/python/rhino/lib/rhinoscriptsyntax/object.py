"""rhinoscriptsyntax objects: copy, move, rotate, scale, mirror and transform objects, and read or set what they are.

A flat object (in the world XY plane) moves, turns, scales and mirrors in plan through its own calls and keeps its id.
Anything else (a move in z, a turn about another axis, a 3D polyline, a point, a mesh or surface this run made) is
made again at its new place: the id changes, and the new object is on the old one's layer. Text and rounded
rectangles can't be lifted out of the plane yet (NotImplementedError). Rodeo has no per-object hide or lock, so
those calls are left out, and IsObjectLocked is always False.
"""

import math as _math

import vs as _vs

from . import _core as _c
from .curve import _out, _p3

__all__ = [
    "CopyObject", "CopyObjects", "DeleteObject", "DeleteObjects", "FlashObject", "IsLayoutObject", "IsObject",
    "IsObjectInBox", "IsObjectInGroup", "IsObjectLocked", "IsObjectNormal", "IsObjectReference",
    "IsObjectSelectable", "IsObjectSelected", "IsObjectSolid", "IsObjectValid", "IsVisibleInView",
    "MatchObjectAttributes", "MirrorObject", "MirrorObjects", "MoveObject", "MoveObjects", "ObjectColor",
    "ObjectColorSource", "ObjectDescription", "ObjectGroups", "ObjectLayer", "ObjectLayout", "ObjectLinetype",
    "ObjectLinetypeSource", "ObjectMaterialIndex", "ObjectMaterialSource", "ObjectName", "ObjectPrintColor",
    "ObjectPrintColorSource", "ObjectPrintWidth", "ObjectPrintWidthSource", "ObjectType", "RotateObject",
    "RotateObjects", "ScaleObject", "ScaleObjects", "SelectObject", "SelectObjects", "TransformObject",
    "TransformObjects", "UnselectObject", "UnselectObjects",
]

_SOURCE_LAYER = 0
_SOURCE_OBJECT = 1


def _ids(x):
    """One id or a list of ids, as a list of strings."""
    if isinstance(x, str):
        return [str(x)]
    return [str(i) for i in x]


def _objs(ids, what):
    """The objects of the ids, each checked to be in the drawing."""
    return [_c.need(i, what) for i in ids]


def _is_3d(o):
    """A point or a polygon the drawing holds in 3D."""
    return o["type"] in (9, 25) or bool((o.get("shape") or {}).get("pts3"))


def _rec_of(object_id):
    """The record of a mesh or surface this run made (surface.py), or None."""
    from . import surface as _surf
    return _surf._rec(str(object_id))


def _rect_matrix(m4, what):
    """A 4x4 matrix in drawing units as the plan affine (a, b, c, d, e, f) in millimetres, when it keeps every point flat.

    Raises NotImplementedError when the matrix turns the plane or lifts it: the caller then moves the points.
    """
    if (abs(m4[2][0]) > 1e-12 or abs(m4[2][1]) > 1e-12 or abs(m4[0][2]) > 1e-12 or abs(m4[1][2]) > 1e-12
            or abs(m4[2][2] - 1.0) > 1e-12 or abs(m4[2][3]) > 1e-12):
        raise NotImplementedError("%s: a matrix that turns or lifts the plane" % what)
    return [m4[0][0], m4[1][0], m4[0][1], m4[1][1], _c.mm(m4[0][3]), _c.mm(m4[1][3])]


def _geom(o, what):
    """(kind, points, closed) of a flat or 3D object, in drawing units. kind is 'point' or 'poly'.

    Raises NotImplementedError for a kind of object that has no points Rodeo can move (text, a rounded rectangle).
    """
    g = o.get("shape") or {}
    k = g.get("kind")
    if o["type"] == 9 or k == "locus":
        p = _c.points_of(o)
        if not p:
            raise NotImplementedError("%s: this point can't be moved here yet" % what)
        return "point", [p[0]], False
    if k == "arc":
        arc = _c.arc_of(o)
        if arc is None:
            raise NotImplementedError("%s: an oval can't be moved in z or turned about another axis yet" % what)
        centre, radius, start, sweep = arc
        return "poly", _c.arc_points(centre, radius, start, sweep), abs(sweep) >= 360
    if k in ("line", "polygon", "polyline", "poly3d", "rect"):
        pts = _c.points_of(o)
        if len(pts) < 2:
            raise NotImplementedError("%s: this object has no points to move" % what)
        return "poly", pts, bool(g.get("closed")) or k == "rect"
    raise NotImplementedError("%s: a %s can't be moved in z or turned about another axis yet" % (what, k or "3D object"))


def _rebuilt(o, fn, what, copy):
    """Makes the object again with fn applied to each of its points (drawing units). Returns the new id.

    The old object is deleted unless copy. The new one is on the old one's layer. A mesh or surface this run
    made is remade in its record (surface.py): only its faces, normals and planar flag are kept.
    """
    rec = _rec_of(o["id"])
    if rec is not None:
        from . import surface as _surf
        verts = [tuple(fn(v)) for v in rec["verts"]]
        extra = {k: v for k, v in rec.items() if k in ("normals", "planar")}
        extra["orient_faces"] = False
        if copy:
            new = _surf._make(rec["kind"], verts, rec["faces"], rec.get("brep"), **extra)
        else:
            new = _surf._remake(o["id"], verts, rec["faces"], rec["kind"], rec.get("brep"), **extra)
    else:
        kind, pts, closed = _geom(o, what)
        moved = [fn(p) for p in pts]
        if kind == "point":
            new = _c.add_point(moved[0])
        else:
            new = _c.add_polyline(moved, closed)
        if not copy:
            _c.delete([str(o["id"])])
    new_o = _c.obj(new)
    if new_o is not None and o.get("cls") not in (None, "None"):
        _c.set_layer(new_o, o["cls"])
    return new


def _each(ids, what, copy, plan, fn, move=None):
    """Applies a change to each object and returns the ids (the copies' when copy).

    plan is the change as a plan affine in millimetres, used for flat objects (it keeps them flat and their
    own calls move them); fn maps a point in drawing units and is used for everything else (3D polygons,
    points, meshes, and a flat object the change lifts out of the plane). plan None means fn for all.
    """
    objs = [_c.need(i, what) for i in ids]
    flat = plan is not None and all(_rec_of(o["id"]) is None and not _is_3d(o) for o in objs)
    if copy and flat and plan[:4] == [1.0, 0.0, 0.0, 1.0]:
        # one duplicate step for the whole list, as vs.DuplicateObjs makes it
        return [_c.guid(t) for t in _vs._duplicate([o["id"] for o in objs], plan[4], plan[5])]
    out = []
    for o in objs:
        if move is not None and not copy and _rec_of(o["id"]) is None and _is_3d(o) and str(o["id"]).startswith("new:"):
            # a 3D polygon this run drew moves in place: its id stays (vs.Move3DObj records the move)
            _vs.Move3DObj(_c.handle(o), move[0], move[1], move[2])
            out.append(_c.guid(o["id"]))
        elif plan is not None and _rec_of(o["id"]) is None and not _is_3d(o):
            if copy and plan[:4] == [1.0, 0.0, 0.0, 1.0]:
                tmp = _vs._duplicate([o["id"]], plan[4], plan[5])[0]
            elif copy:
                tmp = _vs._duplicate([o["id"]], 0.0, 0.0)[0]
                _vs._xform([tmp], plan)
            else:
                _vs._xform([o["id"]], plan)
                tmp = o["id"]
            out.append(_c.guid(tmp))
        else:
            out.append(_c.guid(_rebuilt(o, fn, what, copy)))
    return out


def _rotation_fn(c, axis, deg):
    """Turns a point about the line through c with unit direction axis, by deg (right hand rule)."""
    t = _math.radians(deg)
    cs, sn = _math.cos(t), _math.sin(t)
    kx, ky, kz = axis
    cc = 1.0 - cs

    def f(p):
        x, y, z = p[0] - c[0], p[1] - c[1], p[2] - c[2]
        dot = kx * x + ky * y + kz * z
        cx, cy, cz = ky * z - kz * y, kz * x - kx * z, kx * y - ky * x
        return (c[0] + x * cs + cx * sn + kx * dot * cc,
                c[1] + y * cs + cy * sn + ky * dot * cc,
                c[2] + z * cs + cz * sn + kz * dot * cc)
    return f


def _mirror_fn(s, e):
    """Reflects a point (drawing units) across the vertical plane through the plan line from s to e."""
    dx, dy = e[0] - s[0], e[1] - s[1]
    n = _math.hypot(dx, dy)
    if n < 1e-12:
        raise ValueError("MirrorObject: the mirror line's start and end are the same point")
    ux, uy = dx / n, dy / n

    def f(p):
        vx, vy = p[0] - s[0], p[1] - s[1]
        d = vx * ux + vy * uy
        return (s[0] + 2 * d * ux - vx, s[1] + 2 * d * uy - vy, p[2])
    return f


def _apply4(m):
    """Applies a 4 by 4 affine matrix (rows) to a point."""
    def f(p):
        return tuple(m[r][0] * p[0] + m[r][1] * p[1] + m[r][2] * p[2] + m[r][3] for r in range(3))
    return f


# ---- copy, move, turn, scale -----------------------------------------------------------------------

def _move_fn(t):
    dx, dy, dz = t
    return lambda p: (p[0] + dx, p[1] + dy, p[2] + dz)


def _moved_plan(t):
    """The plan affine of a move in plan, or None when the move lifts the object (dz not 0)."""
    if abs(t[2]) > 1e-12:
        return None
    return [1.0, 0.0, 0.0, 1.0, _c.mm(t[0]), _c.mm(t[1])]


def CopyObject(object_id, translation=None):
    """Copies one object, moved by a translation (x, y) or (x, y, z) in drawing units (none: in place). Returns the copy's id."""
    return CopyObjects([object_id], translation)[0]


def CopyObjects(object_ids, translation=None):
    """Copies objects, each moved by a translation (none: in place). Returns the copies' ids."""
    ids = _ids(object_ids)
    _objs(ids, "CopyObjects")
    t = (0.0, 0.0, 0.0) if translation is None else _p3(translation, "CopyObjects")
    return _each(ids, "CopyObjects", True, _moved_plan(t), _move_fn(t))


def DeleteObject(object_id):
    """Deletes one object. ValueError when there is no object with that id."""
    _c.need(object_id, "DeleteObject")
    _c.delete([str(object_id)])


def DeleteObjects(object_ids):
    """Deletes one or more objects. ValueError, and nothing deleted, when any id is missing."""
    ids = _ids(object_ids)
    for i in ids:
        _c.need(i, "DeleteObjects")
    _c.delete(ids)


def MoveObject(object_id, translation):
    """Moves one object by a vector (x, y) or (x, y, z) in drawing units; returns its id.

    A flat object moved in plan keeps its id. A move in z, or a 3D object, is made again at its new place:
    the id changes (the new one is returned) and the new one is on the old one's layer.
    """
    return MoveObjects([object_id], translation)[0]


def MoveObjects(object_ids, translation):
    """Moves objects by a vector in drawing units. Returns the ids of the moved objects (new ids for those lifted in z)."""
    ids = _ids(object_ids)
    _objs(ids, "MoveObjects")
    t = _c.pt(translation)
    if t is None:
        raise ValueError("MoveObjects needs a translation vector")
    return _each(ids, "MoveObjects", False, _moved_plan(t), _move_fn(t), move=t)


def RotateObject(object_id, center_point, rotation_angle, axis=None, copy=False):
    """Turns one object about the axis through center_point (the vertical axis when axis is None) by rotation_angle degrees.

    Returns the id (the copy's when copy is True).
    """
    return RotateObjects([object_id], center_point, rotation_angle, axis, copy)[0]


def RotateObjects(object_ids, center_point, rotation_angle, axis=None, copy=False):
    """Turns objects about an axis through center_point (the vertical axis by default). Returns the ids (copies when copy is True)."""
    ids = _ids(object_ids)
    _objs(ids, "RotateObjects")
    c = _p3(center_point, "RotateObjects")
    a = (0.0, 0.0, 1.0) if axis is None else _p3(axis, "RotateObjects")
    n = _math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
    if n < 1e-12:
        raise ValueError("RotateObjects: the axis has no direction")
    a = (a[0] / n, a[1] / n, a[2] / n)
    flat_axis = abs(a[0]) < 1e-12 and abs(a[1]) < 1e-12
    plan = _vs._rotation(_c.mm(c[0]), _c.mm(c[1]), float(rotation_angle)) if flat_axis else None
    return _each(ids, "RotateObjects", copy, plan, _rotation_fn(c, a, float(rotation_angle)))


def ScaleObject(object_id, origin, scale, copy=False):
    """Scales one object about origin by scale [x, y, z]. Returns its id, or the copy's."""
    return ScaleObjects([object_id], origin, scale, copy)[0]


def ScaleObjects(object_ids, origin, scale, copy=False):
    """Scales objects about origin by scale [x, y, z] (z 1 for a flat object; any z for a 3D one). Returns the ids (copies when copy)."""
    ids = _ids(object_ids)
    _objs(ids, "ScaleObjects")
    o = _p3(origin, "ScaleObjects")
    sx, sy, sz = [float(v) for v in scale] if len(scale) == 3 else [float(scale[0]), float(scale[1]), 1.0]
    ox, oy = _c.mm(o[0]), _c.mm(o[1])
    plan = [sx, 0.0, 0.0, sy, ox - sx * ox, oy - sy * oy] if abs(sz - 1.0) < 1e-12 else None

    def fn(p):
        return (o[0] + (p[0] - o[0]) * sx, o[1] + (p[1] - o[1]) * sy, o[2] + (p[2] - o[2]) * sz)
    return _each(ids, "ScaleObjects", copy, plan, fn)


def _mirror_matrix(start, end):
    """The plan mirror across the line through start and end, as an affine in millimetres."""
    s = _p3(start, "MirrorObject")
    e = _p3(end, "MirrorObject")
    dx, dy = e[0] - s[0], e[1] - s[1]
    n = _math.hypot(dx, dy)
    if n < 1e-12:
        raise ValueError("MirrorObject: the mirror line's start and end are the same point")
    ux, uy = dx / n, dy / n
    r00, r01 = 2 * ux * ux - 1, 2 * ux * uy
    r10, r11 = 2 * ux * uy, 2 * uy * uy - 1
    sx, sy = _c.mm(s[0]), _c.mm(s[1])
    e_ = sx - (r00 * sx + r01 * sy)
    f_ = sy - (r10 * sx + r11 * sy)
    return [r00, r10, r01, r11, e_, f_]


def MirrorObject(object_id, start_point, end_point, copy=False):
    """Mirrors one object across the line from start_point to end_point (in plan). Returns its id, or the copy's."""
    return MirrorObjects([object_id], start_point, end_point, copy)[0]


def MirrorObjects(object_ids, start_point, end_point, copy=False):
    """Mirrors objects across the plan line. Returns the ids (copies when copy is True)."""
    ids = _ids(object_ids)
    _objs(ids, "MirrorObjects")
    s = _p3(start_point, "MirrorObject")
    e = _p3(end_point, "MirrorObject")
    return _each(ids, "MirrorObjects", copy, _mirror_matrix(s, e), _mirror_fn(s, e))


def TransformObject(object_id, matrix, copy=False):
    """Transforms one object by a 4x4 matrix (rows as lists). Returns its id, or the copy's."""
    return TransformObjects([object_id], matrix, copy)[0]


def TransformObjects(object_ids, matrix, copy=False):
    """Transforms objects by a 4x4 matrix. A matrix that keeps the plane is a plan change; any other moves the points."""
    ids = _ids(object_ids)
    _objs(ids, "TransformObjects")
    m4 = [[float(v) for v in row] for row in matrix]
    try:
        plan = _rect_matrix(m4, "TransformObjects")
    except NotImplementedError:
        plan = None
    return _each(ids, "TransformObjects", copy, plan, _apply4(m4))


def FlashObject(object_ids, style=True):
    """Does nothing in Rodeo: there's no flashing on screen to drive."""
    return None


# ---- selection ------------------------------------------------------------------------------------

def SelectObject(object_id, redraw=True):
    """Selects one object. Returns nothing."""
    o = _c.need(object_id, "SelectObject")
    o["sel"] = True
    _vs._S.sel_changed = True


def SelectObjects(object_ids):
    """Selects objects; returns how many were selected."""
    ids = _ids(object_ids)
    objs = _objs(ids, "SelectObjects")
    for o in objs:
        o["sel"] = True
    _vs._S.sel_changed = True
    return len(objs)


def UnselectObject(object_id):
    """Unselects one object. Returns nothing."""
    o = _c.need(object_id, "UnselectObject")
    o["sel"] = False
    _vs._S.sel_changed = True


def UnselectObjects(object_ids):
    """Unselects objects; returns how many were unselected."""
    objs = _objs(_ids(object_ids), "UnselectObjects")
    for o in objs:
        o["sel"] = False
    _vs._S.sel_changed = True
    return len(objs)


def IsObjectSelected(object_id):
    """True when the object is selected."""
    o = _c.obj(object_id)
    return o is not None and bool(o.get("sel"))


def IsObjectSelectable(object_id):
    """True when the object is in the drawing (Rodeo has no locked layers or classes to stop selecting it)."""
    return _c.obj(object_id) is not None


def IsObjectLocked(object_id):
    """Always False: Rodeo has no per-object lock."""
    return False


def IsObject(object_id):
    """True when there is an object with this id in the drawing."""
    return _c.obj(object_id) is not None


def IsObjectValid(object_id):
    """True when the object is in the drawing."""
    return _c.obj(object_id) is not None


def IsObjectNormal(object_id):
    """True for an ordinary object in the drawing (not a reference, which Rodeo doesn't have)."""
    return _c.obj(object_id) is not None


def IsObjectReference(object_id):
    """Always False: Rodeo has no reference objects."""
    return False


def IsObjectSolid(object_id):
    """Rodeo's solids aren't read here yet, so this raises NotImplementedError."""
    _c.need(object_id, "IsObjectSolid")
    raise NotImplementedError("IsObjectSolid: Rodeo's solids aren't read by the Rhino library yet")


def IsLayoutObject(object_id):
    """Always False: Rodeo has no layouts (sheets are its own drawing pages)."""
    return False


def IsVisibleInView(object_id, view=None):
    """True when the object's layer and class are shown (the plan view is the only view)."""
    o = _c.obj(object_id)
    return o is not None and bool(_vs._visible(o))


def IsObjectInBox(object_id, box, test_mode=True):
    """True when the object is inside the box (every corner in it, with test_mode True) or touches it (test_mode False).

    The box is a list of eight corner points; its plan extent is what is tested.
    """
    o = _c.need(object_id, "IsObjectInBox")
    corners = [_c.pt(p) for p in box]
    if None in corners or not corners:
        raise ValueError("IsObjectInBox needs a box of corner points")
    bx0 = min(p[0] for p in corners)
    bx1 = max(p[0] for p in corners)
    by0 = min(p[1] for p in corners)
    by1 = max(p[1] for p in corners)
    b = _vs._box(o)
    if not b:
        return False
    ox0, oy0, ox1, oy1 = _c.un(b[0]), _c.un(b[1]), _c.un(b[2]), _c.un(b[3])
    if test_mode:
        return bx0 <= ox0 and ox1 <= bx1 and by0 <= oy0 and oy1 <= by1
    return not (ox1 < bx0 or bx1 < ox0 or oy1 < by0 or by1 < oy0)


def IsObjectInGroup(object_id, group_name=None):
    """True when the object is in the named group (or in any group, when group_name is left out)."""
    from .group import _table
    table = _table()
    i = str(object_id)
    if group_name is None:
        return any(i in members for members in table.values())
    return i in table.get(str(group_name), [])


def ObjectGroups(object_id):
    """The names of the groups the object is in (Rhino's named groups, kept for this run), as a tuple."""
    from .group import _table
    i = str(object_id)
    return tuple(name for name, members in _table().items() if i in members)


def MatchObjectAttributes(target_ids, source_id=None):
    """Gives the target objects the source's layer, colour and line weight. Returns how many were changed."""
    targets = _objs(_ids(target_ids), "MatchObjectAttributes")
    src = _c.need(source_id, "MatchObjectAttributes") if source_id is not None else None
    if src is None:
        return 0
    attrs = src.get("attrs") or {}
    for o in targets:
        h = _c.handle(o)
        if str(o["id"]) == str(src["id"]):
            continue
        _vs.SetClass(h, src["cls"])
        keep = dict((k, attrs[k]) for k in ("penFore", "lineWeight") if k in attrs)
        if o.get("attrs") is not None and keep:
            _vs._set_attrs(h, keep)
    return len(targets)


# ---- what an object is -------------------------------------------------------------------------------

_TYPE_BITS = {
    "line": 4, "polygon": 4, "rect": 4, "roundrect": 4, "arc": 4, "polyline": 4, "poly3d": 4,
    "locus": 1, "text": 512, "text3d": 512,
}


def ObjectType(object_id):
    """The Rhino object type as its bit: 1 point, 4 curve, 512 annotation (text), 4096 block instance, 8192 text dot.

    Surfaces and meshes aren't in Rodeo yet, so they are not in this list. A group is 0.
    """
    o = _c.need(object_id, "ObjectType")
    rec = _rec_of(o["id"])
    if rec is not None:
        # a mesh or surface this run made: 32 mesh, 16 polysurface (a solid or several surfaces), 8 surface
        if rec["kind"] == "mesh":
            return 32
        return 16 if rec.get("brep") == "polysurface" else 8
    if o["type"] == 15:
        return 4096
    if o["type"] == 11:
        return 0
    kind = (o.get("shape") or {}).get("kind")
    if str(o["id"]) in _vs._S.__dict__.get("rhino_dots", set()):
        return 8192
    if o["type"] == 9:
        return 1
    return _TYPE_BITS.get(kind, 0)


def ObjectDescription(object_id):
    """A short word for what the object is: line, polyline, circle, arc, ellipse, point, text, block instance, group."""
    o = _c.obj(object_id)
    if o is None:
        return None
    kind = (o.get("shape") or {}).get("kind")
    if o["type"] == 15:
        return "block instance"
    if o["type"] == 11:
        return "group"
    if o["type"] == 9 or kind == "locus":
        return "point"
    if kind == "text":
        return "text dot" if str(o["id"]) in _vs._S.__dict__.get("rhino_dots", set()) else "text"
    if kind == "line":
        return "line"
    if kind == "arc":
        if abs(o["shape"]["rx"] - o["shape"]["ry"]) > 1e-9:
            return "ellipse"
        return "circle" if abs(o["shape"]["sweep"]) >= 360 else "arc"
    if kind in ("polygon", "polyline", "rect", "roundrect", "poly3d"):
        return "polyline"
    return "object"


def ObjectLayer(object_id, layer=None):
    """Gets the name of an object's layer, or with layer given, puts the object on that layer.

    Takes one id or a list of ids, as Rhino does. In Rodeo a layer is a class: a layer name not in
    the drawing makes the class. Setting returns nothing.
    """
    objs = _objs(_ids(object_id), "ObjectLayer")
    if layer is None:
        return _c.layer_of(objs[0]) if objs else None
    for o in objs:
        _c.set_layer(o, layer)
    return None


def ObjectLayout(object_id, layout=None, return_name=True):
    """Always None: Rodeo has no layouts, so every object is in model space. Setting a layout isn't in Rodeo yet."""
    _c.need(object_id, "ObjectLayout")
    if layout is not None:
        raise NotImplementedError("ObjectLayout: layouts aren't in Rodeo yet")
    return None


def ObjectName(object_id, name=None):
    """Gets an object's name, or with name given, sets it. Setting returns nothing."""
    objs = _objs(_ids(object_id), "ObjectName")
    if name is None:
        return (objs[0].get("name") or "") if objs else None
    for o in objs:
        _vs.SetName(_c.handle(o), str(name))
    return None


def _colour(o):
    """The object's pen colour as a System.Drawing.Color."""
    from System.Drawing import Color
    r, g, b = _vs.GetPenFore(_c.handle(o))
    return Color.FromArgb(int(round(r / 257.0)), int(round(g / 257.0)), int(round(b / 257.0)))


def ObjectColor(object_ids, color=None):
    """The colour of an object (a System.Drawing.Color), or with color given, sets the pen colour of the objects.

    With one id, returns that object's colour; with a list, returns the first object's colour. Setting returns nothing.
    """
    ids = _ids(object_ids)
    objs = _objs(ids, "ObjectColor")
    if color is None:
        return _colour(objs[0]) if objs else None
    r, g, b = int(color.R) * 257, int(color.G) * 257, int(color.B) * 257
    for o in objs:
        h = _c.handle(o)
        _vs.SetPenFore(h, r, g, b)
        _vs._by_class(h, "penColor", False)
    return None


def ObjectColorSource(object_ids, source=None):
    """Where an object's colour comes from: 0 its layer (the class), 1 the object. Setting returns nothing."""
    ids = _ids(object_ids)
    objs = _objs(ids, "ObjectColorSource")
    if source is None:
        return _SOURCE_LAYER if "penColor" in (objs[0].get("byClass") or []) else _SOURCE_OBJECT
    for o in objs:
        _vs._by_class(_c.handle(o), "penColor", int(source) == _SOURCE_LAYER)
    return None


def ObjectPrintColor(object_ids, color=None):
    """The print colour of an object: the same as its colour in Rodeo (no separate print colour). Setting isn't in Rodeo yet."""
    if color is not None:
        raise NotImplementedError("ObjectPrintColor: a print colour apart from the colour isn't in Rodeo yet")
    objs = _objs(_ids(object_ids), "ObjectPrintColor")
    return _colour(objs[0]) if objs else None


def ObjectPrintColorSource(object_ids, source=None):
    """Where the print colour comes from: as ObjectColorSource (Rodeo prints the colour it shows)."""
    return ObjectColorSource(object_ids, source)


def ObjectPrintWidth(object_ids, width=None):
    """An object's print width in millimetres (its line weight), or with width given, sets it."""
    ids = _ids(object_ids)
    objs = _objs(ids, "ObjectPrintWidth")
    if width is None:
        return float(_vs.GetLW(_c.handle(objs[0]))) * 25.4 / 1000.0 if objs else None
    mils = int(round(float(width) * 1000.0 / 25.4))
    for o in objs:
        _vs.SetLW(_c.handle(o), mils)
        _vs._by_class(_c.handle(o), "lineWeight", False)
    return None


def ObjectPrintWidthSource(object_ids, source=None):
    """Where the print width comes from: 0 its layer (the class), 1 the object."""
    ids = _ids(object_ids)
    objs = _objs(ids, "ObjectPrintWidthSource")
    if source is None:
        return _SOURCE_LAYER if "lineWeight" in (objs[0].get("byClass") or []) else _SOURCE_OBJECT
    for o in objs:
        _vs._by_class(_c.handle(o), "lineWeight", int(source) == _SOURCE_LAYER)
    return None


def ObjectLinetype(object_ids, linetype=None):
    """An object's line type name: "Continuous" (the only one Rodeo has). Setting "Continuous" changes nothing; any other raises NotImplementedError."""
    _objs(_ids(object_ids), "ObjectLinetype")
    if linetype is not None:
        if str(linetype) != "Continuous":
            raise NotImplementedError("ObjectLinetype: setting a line type other than Continuous isn't in Rodeo yet")
        return None
    return "Continuous"


def ObjectLinetypeSource(object_ids, source=None):
    """Where the line type comes from: 0 its layer (the class), 1 the object."""
    ids = _ids(object_ids)
    objs = _objs(ids, "ObjectLinetypeSource")
    if source is None:
        return _SOURCE_LAYER if "lineStyle" in (objs[0].get("byClass") or []) else _SOURCE_OBJECT
    for o in objs:
        _vs._by_class(_c.handle(o), "lineStyle", int(source) == _SOURCE_LAYER)
    return None


def ObjectMaterialIndex(object_id, material_index=None):
    """The material index of an object: -1 (none), as Rodeo has no materials here. Setting isn't in Rodeo yet."""
    _c.need(object_id, "ObjectMaterialIndex")
    if material_index is not None and int(material_index) != -1:
        raise NotImplementedError("ObjectMaterialIndex: materials aren't in Rodeo yet")
    return -1


def ObjectMaterialSource(object_ids, source=None):
    """Where the material comes from: 0 (the layer). Setting isn't in Rodeo yet."""
    _objs(_ids(object_ids), "ObjectMaterialSource")
    if source is not None:
        raise NotImplementedError("ObjectMaterialSource: materials aren't in Rodeo yet")
    return 0
