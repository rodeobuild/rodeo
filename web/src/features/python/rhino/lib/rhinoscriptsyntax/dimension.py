"""rhinoscriptsyntax dimension styles. Rodeo's dimensions are drawn with its own tool, and placing a dimension from a
script isn't in the library yet. What's here is the dimension style list: one current style, and styles a script adds
(kept for the run). Linear and aligned dimensions raise NotImplementedError.
"""

import vs as _vs

__all__ = ["AddDimStyle", "CurrentDimStyle", "IsDimension", "IsDimStyle", "DimStyleNames"]

_DEFAULT = "Standard"


def _styles():
    s = _vs._S
    if not hasattr(s, "rhino_dim_styles"):
        s.rhino_dim_styles = {"current": _DEFAULT, "names": [_DEFAULT]}
    return s.rhino_dim_styles


def DimStyleNames(sort=False):
    """The names of the dimension styles, the default one first."""
    names = list(_styles()["names"])
    return sorted(names) if sort else names


def IsDimStyle(name):
    """True when a dimension style of this name exists."""
    return str(name) in _styles()["names"]


def CurrentDimStyle(name=None):
    """The current dimension style's name. With name given, makes that style current (it must exist) and returns the name."""
    table = _styles()
    if name is None:
        return table["current"]
    if not IsDimStyle(name):
        raise ValueError("CurrentDimStyle: no dimension style named %s" % name)
    table["current"] = str(name)
    return table["current"]


def AddDimStyle(name):
    """Adds a dimension style (kept for the run). True when it was added, False when the name is taken."""
    table = _styles()
    if IsDimStyle(name):
        return False
    table["names"].append(str(name))
    return True


def IsDimension(object_id):
    """True for a dimension object. Rodeo's dimensions aren't read here yet, so this is always False."""
    return False


def _no_placing(what):
    raise NotImplementedError("%s: placing a dimension from a script isn't in Rodeo yet" % what)


def AddLinearDimension(*args, **kwargs):
    """Not in Rodeo yet: raises NotImplementedError."""
    _no_placing("AddLinearDimension")


def AddAlignedDimension(*args, **kwargs):
    """Not in Rodeo yet: raises NotImplementedError."""
    _no_placing("AddAlignedDimension")
