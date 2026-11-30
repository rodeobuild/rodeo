"""rhinoscriptsyntax selection: finding objects by layer, colour, name, type, group or place, and selecting them.

Lights, grips and reference objects aren't in Rodeo: asking for them raises NotImplementedError. Hidden and
locked objects don't exist in Rodeo, so those lists are always empty. The user's picks (GetObject and the
like) are the user interface's, not this module's.
"""

import vs as _vs

from . import _core as _c


class filter(object):
    """The object-type filter bits a pick takes (rs.filter.curve, rs.GetObject(..., rs.filter.light)): Rhino's object type numbers."""

    allobjects = 0
    point = 1
    pointcloud = 2
    curve = 4
    surface = 8
    polysurface = 16
    mesh = 32
    light = 256
    annotation = 512
    instance = 4096
    textdot = 8192
    grip = 16384
    detail = 32768
    hatch = 65536
    morph = 131072
    subd = 262144
    cage = 134217728
    phantom = 268435456
    clippingplane = 536870912
    extrusion = 1073741824

__all__ = [
    "AllObjects", "FirstObject", "HiddenObjects", "InvertSelectedObjects", "LastCreatedObjects", "LastObject",
    "LockedObjects", "NextObject", "NormalObjects", "ObjectsByColor", "ObjectsByGroup", "ObjectsByLayer",
    "ObjectsByName", "ObjectsByType", "SelectedObjects", "UnselectAllObjects", "VisibleObjects", "WindowPick", "filter",
]


def _no_extras(**asked):
    for name, on in asked.items():
        if on:
            raise NotImplementedError("%s: %s isn't in Rodeo yet" % ("selection", name))


def _ids(objs):
    return [_c.guid(o["id"]) for o in objs]


def _select(objs, select):
    if select:
        for o in objs:
            o["sel"] = True
        _vs._S.sel_changed = True


def _all():
    return list(_vs._all_objects())


def AllObjects(select=False, include_lights=False, include_grips=False, include_references=False):
    """The ids of every object in the drawing, on every layer; with select, they are selected too.

    Lights, grips and reference objects aren't in Rodeo yet: asking for them raises NotImplementedError.
    """
    _no_extras(include_lights=include_lights, include_grips=include_grips, include_references=include_references)
    objs = _all()
    _select(objs, select)
    return _ids(objs)


def FirstObject(select=False, include_lights=False, include_grips=False):
    """The first object in the drawing's order, or None when the drawing is empty."""
    _no_extras(include_lights=include_lights, include_grips=include_grips)
    objs = _all()
    if not objs:
        return None
    _select(objs[:1], select)
    return _c.guid(objs[0]["id"])


def LastObject(select=False, include_lights=False, include_grips=False):
    """The last object in the drawing's order, or None when the drawing is empty."""
    _no_extras(include_lights=include_lights, include_grips=include_grips)
    objs = _all()
    if not objs:
        return None
    _select(objs[-1:], select)
    return _c.guid(objs[-1]["id"])


def NextObject(object_id, select=False, include_lights=False, include_grips=False):
    """The object after object_id in the drawing's order, or None at the end."""
    _no_extras(include_lights=include_lights, include_grips=include_grips)
    objs = _all()
    ids = [o["id"] for o in objs]
    i = str(object_id)
    if i not in ids:
        return None
    k = ids.index(i) + 1
    if k >= len(objs):
        return None
    _select(objs[k:k + 1], select)
    return _c.guid(objs[k]["id"])


def NormalObjects(include_lights=False, include_grips=False):
    """The ids of the ordinary objects: all of them, since Rodeo has no lights, grips or references."""
    _no_extras(include_lights=include_lights, include_grips=include_grips)
    return _ids(_all())


def ObjectsByColor(color, select=False, include_lights=False):
    """The objects whose colour is this System.Drawing.Color, as ids."""
    _no_extras(include_lights=include_lights)
    from .object import _colour
    want = (int(color.R), int(color.G), int(color.B))
    objs = [o for o in _all() if tuple(int(v) for v in _rgb8(o)) == want]
    _select(objs, select)
    return _ids(objs)


def _rgb8(o):
    from .object import _colour
    c = _colour(o)
    return (c.R, c.G, c.B)


def ObjectsByGroup(group_name, select=False):
    """The objects in a named group (Rhino's groups, kept for this run)."""
    from .group import _table
    members = _table().get(str(group_name))
    if members is None:
        return None
    objs = [_vs._S.objs[i] for i in members if i in _vs._S.objs]
    _select(objs, select)
    return _ids(objs)


def ObjectsByLayer(layer_name, select=False):
    """The objects on a layer (a Rodeo class of this name), as ids. Empty when none are on it."""
    name = str(layer_name)
    objs = [o for o in _all() if o.get("cls") == name]
    _select(objs, select)
    return _ids(objs)


def ObjectsByName(name, select=False, include_lights=False, include_references=False):
    """The objects with this name (the name is compared whole, as Rhino's wildcard is not in Rodeo yet)."""
    _no_extras(include_lights=include_lights, include_references=include_references)
    want = str(name)
    objs = [o for o in _all() if (o.get("name") or "") == want]
    _select(objs, select)
    return _ids(objs)


def ObjectsByType(geometry_type, select=False, state=0):
    """The objects whose type bits (see ObjectType) include geometry_type, as ids."""
    from .object import ObjectType
    bits = int(geometry_type)
    objs = [o for o in _all() if ObjectType(o["id"]) & bits]
    _select(objs, select)
    return _ids(objs)


def SelectedObjects(include_lights=False, include_grips=False):
    """The ids of the selected objects."""
    _no_extras(include_lights=include_lights, include_grips=include_grips)
    return _ids([o for o in _all() if o.get("sel")])


def UnselectAllObjects():
    """Unselects every object; returns how many were selected before."""
    n = 0
    for o in _all():
        if o.get("sel"):
            n += 1
            o["sel"] = False
    _vs._S.sel_changed = True
    return n


def InvertSelectedObjects(include_lights=False, include_grips=False, include_references=False):
    """Selects what is not selected and unselects what is; returns how many are now selected."""
    _no_extras(include_lights=include_lights, include_grips=include_grips, include_references=include_references)
    n = 0
    for o in _all():
        o["sel"] = not o.get("sel")
        n += 1 if o["sel"] else 0
    _vs._S.sel_changed = True
    return n


def LastCreatedObjects(select=False):
    """The object the script made last, as a one-item list (or an empty list when it made none)."""
    last = _vs._S.last_new
    if last is None or last not in _vs._S.objs:
        return []
    o = _vs._S.objs[last]
    _select([o], select)
    return [_c.guid(last)]


def HiddenObjects(include_lights=False, include_grips=False, include_references=False):
    """Always empty: Rodeo has no per-object hide."""
    return []


def LockedObjects(include_lights=False, include_grips=False, include_references=False):
    """Always empty: Rodeo has no per-object lock."""
    return []


def VisibleObjects(view=None, select=False, include_lights=False, include_grips=False):
    """The objects whose layer and class are shown, as ids. Only the plan view is in Rodeo: another view raises NotImplementedError."""
    _no_extras(include_lights=include_lights, include_grips=include_grips)
    if view is not None and str(view) not in ("Top", "top"):
        raise NotImplementedError("VisibleObjects: only the plan view is in Rodeo yet")
    objs = [o for o in _all() if _vs._visible(o)]
    _select(objs, select)
    return _ids(objs)


def WindowPick(corner1, corner2, view=None, select=False, in_window=True):
    """The objects inside a plan window between two corners (in_window True: wholly inside; False: touching it).

    Plan only: a view other than Top raises NotImplementedError. The objects' plan boxes are tested.
    """
    if view is not None and str(view) not in ("Top", "top"):
        raise NotImplementedError("WindowPick: only the plan view is in Rodeo yet")
    a, b = _c.pt(corner1), _c.pt(corner2)
    if a is None or b is None:
        raise ValueError("WindowPick needs two corner points")
    x0, x1 = min(a[0], b[0]), max(a[0], b[0])
    y0, y1 = min(a[1], b[1]), max(a[1], b[1])
    hits = []
    for o in _all():
        box = _vs._box(o)
        if not box:
            continue
        ox0, oy0, ox1, oy1 = _c.un(box[0]), _c.un(box[1]), _c.un(box[2]), _c.un(box[3])
        if in_window:
            ok = x0 <= ox0 and ox1 <= x1 and y0 <= oy0 and oy1 <= y1
        else:
            ok = not (ox1 < x0 or x1 < ox0 or oy1 < y0 or y1 < oy0)
        if ok:
            hits.append(o)
    _select(hits, select)
    return _ids(hits)
