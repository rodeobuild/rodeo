"""The Rhino namespace: Rhino.Geometry is the part a script reaches for first. RhinoMath and UnitSystem sit beside it."""

from . import Geometry
from ._rhinomath import RhinoMath, UnitSystem

# The other namespaces a script reaches through `import Rhino` (Rhino.Input.Custom.GetPoint,
# Rhino.UI.Dialogs, Rhino.DocObjects.ObjectType, Rhino.Commands.Result): each is a package of its
# own beside this file, brought in here so the dotted names work without their own import.
import importlib as _importlib

for _name in ("Commands", "DocObjects", "Input", "UI", "Display", "Collections", "FileIO", "ApplicationSettings"):
    try:
        globals()[_name] = _importlib.import_module("Rhino." + _name)
    except ImportError:
        pass
del _name
