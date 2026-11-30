"""Helpers for the rhinoscriptsyntax family files. This is the reference the other teams read.

Rhino scripts count in the drawing's units. The vs module keeps the drawing in millimetres (vs._S,
see vsModule.ts), so each helper converts at its edge: mm() takes a length in drawing units to
millimetres and un() takes millimetres back. An object's id is a string in the state ("layer-1", or
"new:3" for one the script made). Here it is a System.Guid, a str subclass, so the two compare equal.

Adders take points in drawing units and return the new object's Guid. A point with z 0 is drawn flat
through the vs module's own adders. A point with z not 0 is drawn in 3D, the way vs.Poly3D and
vs.Locus3D draw it. Nothing here changes the drawing itself: each call records a step, and runner.ts
applies the steps when the script ends.
"""

import math as _math

import vs as _vs
from System import Guid


def state():
    """The vs module's live state for this run (vs._S)."""
    return _vs._S


def mm(v):
    """A length in drawing units as millimetres."""
    return _vs._mm(v)


def un(v):
    """A length in millimetres as drawing units."""
    return _vs._un(v)


def guid(object_id):
    """An id as a System.Guid."""
    return Guid(str(object_id))


def obj(object_id):
    """The state's record of the object with this id (a dict), or None when there is none."""
    if object_id is None:
        return None
    return _vs._S.objs.get(str(object_id))


def need(object_id, what):
    """obj(object_id), or ValueError naming `what` when there is no such object."""
    o = obj(object_id)
    if o is None:
        raise ValueError("%s: no object with that id" % what)
    return o


def handle(o):
    """The vs Handle of an object record, for the vs calls that take one."""
    return _vs.Handle(o["id"])


def pt(p):
    """A point as an (x, y, z) tuple of floats, z 0 when not given; None when p isn't a point.

    Takes a list or tuple of 2 or 3 numbers, an object with X and Y (and Z) attributes, or a string
    "x,y,z" (or "x,y").
    """
    if p is None:
        return None
    try:
        if isinstance(p, str):
            vals = [v.strip() for v in p.split(",")]
        elif hasattr(p, "X") and hasattr(p, "Y"):
            vals = [p.X, p.Y, getattr(p, "Z", 0.0)]
        else:
            vals = list(p)
        if len(vals) not in (2, 3):
            return None
        xyz = [float(v) for v in vals]
    except (TypeError, ValueError):
        return None
    if len(xyz) == 2:
        xyz.append(0.0)
    return (xyz[0], xyz[1], xyz[2])


def points_of(o):
    """An object's points as (x, y, z) in drawing units.

    Uses the copy's 3D points (pts3) where it has them, else its 2D points at z 0. Empty for an object
    with no points, such as an arc or a text. Use arc_of for an arc.
    """
    g = o.get("shape") or {}
    if g.get("pts3"):
        src = [(p[0], p[1], p[2]) for p in g["pts3"]]
    else:
        src = [(p[0], p[1], 0.0) for p in g.get("pts") or []]
    return [(un(x), un(y), un(z)) for x, y, z in src]


def arc_of(o):
    """A circle or round arc as (centre, radius, start_deg, sweep_deg): centre and radius in drawing units.

    None for anything else, and for an oval (its two radii differ).
    """
    g = o.get("shape") or {}
    if g.get("kind") != "arc" or abs(g["rx"] - g["ry"]) > 1e-9:
        return None
    c = g["center"]
    return ((un(c[0]), un(c[1]), 0.0), un(g["rx"]), g["start"], g["sweep"])


def arc_points(center, radius, start_deg, sweep_deg, n=48):
    """n points round an arc in drawing units, at the centre's height.

    A full turn (sweep of 360 or more) spreads the n points round the ring without repeating the
    first. Any other arc runs from its start point to its end point.
    """
    cx, cy, cz = center
    steps = n if abs(sweep_deg) >= 360 else n - 1
    out = []
    for i in range(n):
        a = _math.radians(start_deg + sweep_deg * i / steps)
        out.append((cx + radius * _math.cos(a), cy + radius * _math.sin(a), cz))
    return out


def _poly3d(points, closed):
    """A 3D polygon through points (drawing units), open or closed, as vs.Poly3D draws it."""
    s = _vs._S
    was = s.closed
    s.closed = closed
    try:
        tmp = _vs._add_poly3d([(mm(p[0]), mm(p[1]), mm(p[2])) for p in points])
    finally:
        s.closed = was
    return guid(tmp)


def add_line(a, b):
    """A line from a to b (points in drawing units): flat when both are at z 0, else a 3D polygon."""
    if a[2] == 0 and b[2] == 0:
        return guid(_vs._add_line((mm(a[0]), mm(a[1])), (mm(b[0]), mm(b[1]))))
    return _poly3d([a, b], False)


def add_polyline(points, closed=False):
    """A polyline through points (drawing units): flat when every point is at z 0, else 3D."""
    pts = list(points)
    if all(p[2] == 0 for p in pts):
        return guid(_vs._add_poly([(mm(p[0]), mm(p[1])) for p in pts], bool(closed)))
    return _poly3d(pts, bool(closed))


def add_point(p):
    """A point (drawing units): a locus at z 0, else a 3D locus made as vs.Locus3D makes it."""
    if p[2] == 0:
        x, y = mm(p[0]), mm(p[1])
        return guid(_vs._add({"kind": "locus", "at": {"x": x, "y": y}}, {"kind": "locus", "pts": [[x, y]]}))
    # vs.Locus3D takes the point in drawing units and makes "new:<seq>", the id it takes
    _vs.Locus3D(p[0], p[1], p[2])
    return guid("new:%d" % _vs._S.seq)


def add_circle(center, radius):
    """A circle (centre and radius in drawing units): flat at z 0, else a 48-sided 3D polygon."""
    if center[2] == 0:
        r = mm(radius)
        return guid(_vs._add_arc(mm(center[0]), mm(center[1]), r, r, 0.0, 360.0))
    return add_polyline(arc_points(center, radius, 0.0, 360.0), True)


def add_arc(center, radius, start_deg, sweep_deg):
    """An arc in drawing units and degrees: flat at z 0, else a 3D polyline of 48 points."""
    if center[2] == 0:
        r = mm(radius)
        return guid(_vs._add_arc(mm(center[0]), mm(center[1]), r, r, float(start_deg), float(sweep_deg)))
    return add_polyline(arc_points(center, radius, start_deg, sweep_deg), abs(sweep_deg) >= 360)


def add_text(text, p, height):
    """A line of text at point p (drawing units). Its height is in drawing units, as Rodeo draws text at the layer's scale.

    The text tool's size, pen and position are put back after the text is drawn.
    """
    s = _vs._S
    scale = s.layer_by_id[s.active_layer]["scale"] or 1
    saved = (s.pen, s.text_pts)
    try:
        s.pen = (mm(p[0]), mm(p[1]))
        s.text_pts = (mm(height) / scale) * 72 / 25.4
        _vs.CreateText(str(text))
        tmp = s.last_new
    finally:
        s.pen, s.text_pts = saved
    return guid(tmp)


def delete(ids):
    """Deletes the objects with these ids, recorded as one step (as vs.DelObject does)."""
    ids = [str(i) for i in ids]
    _vs._S.ops.append(["delete", ids])
    _vs._remove(ids)


def layer_of(o):
    """The name of an object's layer. In Rodeo a layer is a class, so this is the object's class."""
    return o.get("cls")


def set_layer(o, name):
    """Puts an object on the layer named. The class is made when the drawing hasn't one yet."""
    name = str(name)
    _vs._ensure_class(name)
    _vs.SetClass(handle(o), name)
