"""rhinoscriptsyntax layers: a Rhino layer is a Rodeo class, so these work on the drawing's classes.

Nested layers are "Parent::Child" names (the class name), since a Rodeo class has no parent. A layer's id is a
GUID made from its name, so it is the same in every run. Locking a layer and print colours apart from the
colour aren't in Rodeo yet: asking for them raises NotImplementedError. A new layer takes its colour and print width like any other.
"""

import uuid as _uuid

import vs as _vs

from . import _core as _c

__all__ = [
    "AddLayer", "CurrentLayer", "DeleteLayer", "ExpandLayer", "IsLayer", "IsLayerChangeable", "IsLayerChildOf",
    "IsLayerCurrent", "IsLayerEmpty", "IsLayerExpanded", "IsLayerLocked", "IsLayerOn", "IsLayerParentOf",
    "IsLayerReference", "IsLayerSelectable", "IsLayerVisible", "LayerChildCount", "LayerChildren", "LayerColor",
    "LayerCount", "LayerId", "LayerIds", "LayerLinetype", "LayerLocked", "LayerMaterialIndex", "LayerName",
    "LayerNames", "LayerOrder", "LayerPrintColor", "LayerPrintWidth", "LayerVisible", "ParentLayer", "PurgeLayer",
    "RenameLayer",
]

_LAYER_NS = _uuid.UUID("6f1c2a2e-0b7a-4c3e-9d21-5a7e0f3b8c11")
_SEP = "::"


def _names():
    return list(_vs._S.class_names)


def _name_of(layer):
    """The layer's name: a name, or a layer id (GUID) of a layer in the drawing. None when there is none."""
    text = str(layer)
    if text in _vs._S.classes:
        return text
    for n in _names():
        if str(_layer_guid(n)) == text:
            return n
    return None


def _need(layer, what):
    name = _name_of(layer)
    if name is None:
        raise ValueError("%s: no layer named or with the id %s" % (what, layer))
    return name


def _layer_guid(name):
    return _c.guid(str(_uuid.uuid5(_LAYER_NS, name)))


def _rec(name):
    return _vs._S.classes[name]


def _cl_vis(name):
    return _rec(name).get("vis", "visible")


def _rgb(color):
    """A colour as (red, green, blue), each 0 to 255: a System.Drawing.Color, or a tuple or list of three numbers.

    Raises ValueError naming what was expected for anything else.
    """
    if hasattr(color, "R") and hasattr(color, "G") and hasattr(color, "B"):
        return int(color.R), int(color.G), int(color.B)
    try:
        r, g, b = [int(v) for v in color]
    except (TypeError, ValueError):
        raise ValueError("a colour is a System.Drawing.Color or three numbers (red, green, blue), got %r" % (color,))
    return r, g, b


def _set_colour(name, color):
    """Sets a layer's pen colour (the class's penFore) through vs.SetClPenFore, for new and drawn layers alike."""
    r, g, b = _rgb(color)
    _vs.SetClPenFore(name, r * 257, g * 257, b * 257)


def _set_width(name, width):
    """Sets a layer's print width (mils from millimetres) through vs.SetClLW."""
    _vs.SetClLW(name, int(round(float(width) * 1000.0 / 25.4)))


def _children(name):
    prefix = name + _SEP
    return [n for n in _names() if n.startswith(prefix) and _SEP not in n[len(prefix):]]


def _colour_of(name):
    from System.Drawing import Color
    r, g, b = _vs.GetClPenFore(name)
    return Color.FromArgb(int(round(r / 257.0)), int(round(g / 257.0)), int(round(b / 257.0)))


def AddLayer(name=None, color=None, visible=True, locked=False, parent=None):
    """Adds a layer and returns its name; None when a layer of that name is already there.

    With no name, the next free "Layer nn" is used. A parent layer makes the name "Parent::name". A colour is
    the layer's pen colour: a System.Drawing.Color or (red, green, blue). A hidden layer is hidden at once. A locked layer isn't in Rodeo yet: asking for one raises NotImplementedError.
    """
    if locked:
        raise NotImplementedError("AddLayer: locked isn't in Rodeo yet")
    if name is None:
        k = 1
        while "Layer %02d" % k in _vs._S.classes:
            k += 1
        name = "Layer %02d" % k
    name = str(name)
    if parent is not None:
        parent_name = _need(parent, "AddLayer")
        name = parent_name + _SEP + name
    if name in _vs._S.classes:
        return None
    _vs._ensure_class(name)
    if color is not None:
        _set_colour(name, color)
    if not visible:
        _vs.HideClass(name)
    return name


def CurrentLayer(layer=None):
    """Gets the name of the current layer, or with layer given, makes it current and returns its name.

    Rodeo makes the class when the drawing hasn't one of that name.
    """
    if layer is not None:
        _vs.NameClass(str(layer))
    return _vs._S.active_class


def DeleteLayer(layer):
    """Deletes a layer and the objects on it, as Rhino does; returns True, or False when there's no such layer.

    The "None" class can't be deleted. Objects on the layer's children stay (they are other layers).
    """
    name = _name_of(layer)
    if name is None or name == "None":
        return False
    for o in list(_vs._S.objs.values()):
        if o.get("cls") == name and o["id"] in _vs._S.objs and o["parent"] is None:
            _c.delete([o["id"]])
    _vs.DelClass(name)
    return True


def ExpandLayer(layer, expand):
    """Does nothing in Rodeo (a layer has no tree to open): returns True when the layer exists."""
    return _name_of(layer) is not None


def IsLayer(layer):
    """True when the drawing has a layer of this name (or with this id)."""
    return _name_of(layer) is not None


def IsLayerChangeable(layer):
    """True when the layer exists and can be changed (Rodeo has no locked layers)."""
    return _name_of(layer) is not None


def IsLayerChildOf(layer, test):
    """True when the layer is a child of test (its name is test::something)."""
    child, parent = _name_of(layer), _name_of(test)
    return child is not None and parent is not None and child.startswith(parent + _SEP)


def IsLayerCurrent(layer):
    """True when the layer is the current one."""
    return _name_of(layer) == _vs._S.active_class


def IsLayerEmpty(layer):
    """True when no object is on the layer."""
    name = _name_of(layer)
    if name is None:
        return None
    return not any(o.get("cls") == name for o in _vs._all_objects())


def IsLayerExpanded(layer):
    """Always True: a layer has no tree to open in Rodeo."""
    return _name_of(layer) is not None


def IsLayerLocked(layer):
    """Always False: Rodeo has no locked layers."""
    return False


def IsLayerOn(layer):
    """True when the layer is on (not hidden)."""
    name = _name_of(layer)
    return name is not None and _cl_vis(name) != "hidden"


def IsLayerParentOf(layer, test):
    """True when the layer is the parent of test (test's name is layer::something)."""
    return IsLayerChildOf(test, layer)


def IsLayerReference(layer):
    """Always False: Rodeo has no reference layers."""
    return False


def IsLayerSelectable(layer):
    """True when the layer exists (Rodeo doesn't lock layers against selection)."""
    return _name_of(layer) is not None


def IsLayerVisible(layer):
    """True when the layer is shown (not hidden, and not grayed)."""
    name = _name_of(layer)
    return name is not None and _cl_vis(name) == "visible"


def LayerChildCount(layer):
    """How many child layers the layer has."""
    name = _name_of(layer)
    return None if name is None else len(_children(name))


def LayerChildren(layer):
    """The ids of the layer's child layers."""
    name = _name_of(layer)
    return None if name is None else [_layer_guid(n) for n in _children(name)]


def LayerColor(layer, color=None):
    """The layer's colour as a System.Drawing.Color, or with color given, sets it."""
    name = _need(layer, "LayerColor")
    if color is None:
        return _colour_of(name)
    _set_colour(name, color)
    return None


def LayerCount():
    """How many layers the drawing has (its classes, including the None class)."""
    return len(_names())


def LayerIds():
    """The ids of every layer."""
    return [_layer_guid(n) for n in _names()]


def LayerId(layer):
    """The id of a layer, or None when there's no such layer."""
    name = _name_of(layer)
    return None if name is None else _layer_guid(name)


def LayerName(layer_id, fullpath=True):
    """The name of a layer from its id (or the name itself), with the parents' names when fullpath, else the last part."""
    name = _name_of(layer_id)
    if name is None:
        return None
    return name if fullpath else name.split(_SEP)[-1]


def LayerNames(sort=False):
    """The names of every layer, sorted when sort is True."""
    names = _names()
    return sorted(names) if sort else names


def LayerLinetype(layer, linetype=None):
    """The layer's line type name: "Continuous" (the only one Rodeo has). Setting "Continuous" changes nothing; any other raises NotImplementedError."""
    _need(layer, "LayerLinetype")
    if linetype is not None:
        if str(linetype) != "Continuous":
            raise NotImplementedError("LayerLinetype: setting a line type other than Continuous isn't in Rodeo yet")
        return None
    return "Continuous"


def LayerLocked(layer, locked=None):
    """Whether the layer is locked: always False. Locking isn't in Rodeo yet, so True raises NotImplementedError."""
    _need(layer, "LayerLocked")
    if locked:
        raise NotImplementedError("LayerLocked: locking a layer isn't in Rodeo yet")
    return False


def LayerMaterialIndex(layer, index=None):
    """The layer's material index: -1 (none). Setting one isn't in Rodeo yet."""
    _need(layer, "LayerMaterialIndex")
    if index is not None and int(index) != -1:
        raise NotImplementedError("LayerMaterialIndex: materials aren't in Rodeo yet")
    return -1


def LayerOrder(layer):
    """The layer's position in the drawing's list of layers (from 0)."""
    name = _name_of(layer)
    return None if name is None else _names().index(name)


def LayerPrintColor(layer, color=None):
    """The layer's print colour: the same as its colour. Setting a print colour apart isn't in Rodeo yet."""
    name = _need(layer, "LayerPrintColor")
    if color is not None:
        raise NotImplementedError("LayerPrintColor: a print colour apart from the colour isn't in Rodeo yet")
    return _colour_of(name)


def LayerPrintWidth(layer, width=None):
    """The layer's print width in millimetres (its line weight), or with width given, sets it."""
    name = _need(layer, "LayerPrintWidth")
    if width is None:
        return float(_vs.GetClLW(name)) * 25.4 / 1000.0
    _set_width(name, width)
    return None


def LayerVisible(layer, visible=None, forcevisible_or_donotpersist=False):
    """Whether the layer is visible. With visible given, shows or hides it (the class's visibility). Returns the new state.

    forcevisible_or_donotpersist is accepted for Rhino's sake and changes nothing in Rodeo.
    """
    name = _need(layer, "LayerVisible")
    if visible is None:
        return _cl_vis(name) == "visible"
    if visible:
        _vs.ShowClass(name)
    else:
        _vs.HideClass(name)
    return bool(visible)


def ParentLayer(layer, parent=None):
    """The parent layer's name ("" for a top-level layer). With parent given, moves the layer under it (renames it)."""
    name = _need(layer, "ParentLayer")
    if parent is None:
        return name.rsplit(_SEP, 1)[0] if _SEP in name else ""
    parent_name = _need(parent, "ParentLayer")
    if parent_name == name or name.startswith(parent_name + _SEP):
        return None
    base = name.split(_SEP)[-1]
    _vs.RenameClass(name, parent_name + _SEP + base)
    return True


def PurgeLayer(layer):
    """Deletes a layer that no object is on, and returns True; False when objects are on it or it's the None class."""
    name = _name_of(layer)
    if name is None or name == "None":
        return False
    if any(o.get("cls") == name for o in _vs._all_objects()):
        return False
    _vs.DelClass(name)
    return True


def RenameLayer(oldname, newname):
    """Renames a layer and returns True. A name already in use raises ValueError."""
    name = _need(oldname, "RenameLayer")
    _vs.RenameClass(name, str(newname))
    return True
