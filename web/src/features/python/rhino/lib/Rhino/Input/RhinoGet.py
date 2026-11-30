"""Rhino.Input.RhinoGet: the one-call picks. Each returns (Result, value); the value is None unless Success.

IronPython shows a .NET out argument as a value in the returned tuple, which is what these give.
"""

import rhinoscriptsyntax.userinterface as _ui

from Rhino.Commands import Result as _Result
from Rhino.DocObjects import ObjRef as _ObjRef


def _got(value):
    """(Success, value), or (Cancel, None) when the pick gave nothing."""
    if value is None:
        return (_Result.Cancel, None)
    return (_Result.Success, value)


def GetString(prompt, acceptNothing=False, *outs):
    """(Result, text). acceptNothing lets an empty line be Success with ""."""
    text = _ui.GetString(prompt)
    if text is None:
        return (_Result.Cancel, None)
    if text == "" and not acceptNothing:
        return (_Result.Nothing, None)
    return (_Result.Success, text)


def GetNumber(prompt, acceptNothing=False, defaultNumber=None, *outs):
    """(Result, number as a float)."""
    return _got(_ui.GetReal(prompt, defaultNumber))


def GetInteger(prompt, acceptNothing=False, defaultInteger=None, *outs):
    """(Result, whole number)."""
    return _got(_ui.GetInteger(prompt, defaultInteger))


def GetBool(prompt, acceptNothing=False, defaultValue=False, falseText="No", trueText="Yes", *outs):
    """(Result, bool) from a one-item check box."""
    got = _ui.GetBoolean(prompt, (prompt, falseText, trueText), [bool(defaultValue)])
    return _got(None if got is None else got[0])


def GetPoint(prompt, acceptNothing=False, *outs):
    """(Result, point)."""
    return _got(_ui.GetPoint(prompt))


def GetLine(prompt=None, acceptNothing=False, *outs):
    """(Result, (start, end)): two picked points."""
    return _got(_ui.GetLine(0, None, prompt))


def GetRectangle(mode=0, *outs):
    """(Result, four corners)."""
    return _got(_ui.GetRectangle(mode))


def GetOneObject(prompt, acceptNothing=False, filter=0, *outs):
    """(Result, ObjRef) for one object."""
    got = _ui.GetObjectEx(prompt, int(filter), False, False)
    if got is None:
        return (_Result.Cancel, None)
    return (_Result.Success, _ObjRef(got[0], got[3]))


def GetMultipleObjects(prompt, acceptNothing=False, filter=0, *outs):
    """(Result, [ObjRef, ...]) for one or more objects."""
    ids = _ui.GetObjects(prompt, int(filter), True, False, False)
    if not ids:
        return (_Result.Cancel, None)
    return (_Result.Success, [_ObjRef(i, None) for i in ids])
