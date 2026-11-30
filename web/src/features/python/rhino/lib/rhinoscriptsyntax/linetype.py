"""rhinoscriptsyntax linetypes. Rodeo has one linetype here: "Continuous". Other linetypes (dashed, dotted and the rest)
aren't in Rodeo yet, so asking for one of them is False and adding one raises NotImplementedError.
"""

__all__ = ["IsLinetype", "LinetypeCount", "LinetypeNames"]

_CONTINUOUS = "Continuous"


def LinetypeNames(sort=False):
    """The linetype names: ["Continuous"]."""
    return [_CONTINUOUS]


def LinetypeCount():
    """How many linetypes there are: 1 (Continuous)."""
    return 1


def IsLinetype(linetype):
    """True for "Continuous" only."""
    return str(linetype) == _CONTINUOUS
