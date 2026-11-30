"""Rhino.Input: the pick and option classes (Custom) and the one-call pick functions (RhinoGet).

The picks go to the editor's prompt bar through rhinoscriptsyntax.userinterface. A Custom.GetPoint or
GetObject is built by the script and asked with Get(); its DynamicDraw handlers are accepted and never
called (Rodeo draws the rubber band from a base point, and nothing more).
"""

import enum as _enum


class GetResult(_enum.IntEnum):
    """What a Get() returned. Rodeo's numbers; scripts compare the names."""

    Nothing = 0
    Cancel = 1
    Point = 2
    Number = 3
    Option = 4
    Object = 5
    String = 6
    Undo = 7
    Timeout = 8


from . import Custom, RhinoGet  # noqa: E402 (they use GetResult)

__all__ = ["Custom", "GetResult", "RhinoGet"]
