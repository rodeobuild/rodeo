"""rhinoscript: the older name for the scripting functions, for scripts that import rhinoscript.userinterface and the like.

Each family module here is the same module as rhinoscriptsyntax's.
"""

import importlib as _importlib
import sys as _sys

_FAMILIES = (
    "application", "block", "curve", "dimension", "document", "geometry", "grips", "group", "hatch", "layer",
    "light", "line", "linetype", "material", "mesh", "object", "plane", "pointvector", "selection", "surface",
    "toolbar", "transformation", "userdata", "userinterface", "utility", "view",
)

for _name in _FAMILIES:
    _mod = _importlib.import_module("rhinoscriptsyntax." + _name)
    _sys.modules[__name__ + "." + _name] = _mod
    globals()[_name] = _mod
