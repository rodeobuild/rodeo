"""Rhino.UI.Dialogs: the dialogs Rhino's RhinoCommon shows, with its names and argument orders.

Each one is the matching rhinoscriptsyntax dialog: a None result from it is a cancel, and the results
are shaped as RhinoCommon's are (a tuple where it has an out argument).
"""

import rhinoscriptsyntax.userinterface as _ui

from System.Drawing import Color as _Color


def ShowMessage(message, title, buttons=0, icon=0):
    """The button pressed, as a ShowMessageResult (or None when cancelled). The icon is not drawn."""
    from . import ShowMessageResult
    code = _ui.MessageBox(message, int(buttons), title or "")
    return ShowMessageResult.Nothing if code is None else ShowMessageResult(code)


def ShowMessageBox(message, title, buttons=0, icon=0):
    """The same dialog as ShowMessage, returning the button's number (1 OK ... 7 No, or None)."""
    return _ui.MessageBox(message, int(buttons), title or "")


def ShowEditBox(title, message, default_text, multiline=True):
    """(True, text) when OK is pressed, else (False, None)."""
    text = _ui.EditBox(default_text, message, title)
    return (False, None) if text is None else (True, text)


def ShowListBox(title, message, items, default=None):
    """The item chosen, or None."""
    return _ui.ListBox(items, message, title, default)


def ShowComboListBox(title, message, items):
    """The item chosen from a drop-down list, or None."""
    return _ui.ComboListBox(items, message, title)


def ShowCheckListBox(title, message, items, checkstates):
    """The new check states as a list of bools, or None when cancelled."""
    result = _ui.CheckListBox([(i, bool(c)) for i, c in zip(items, checkstates)], message, title)
    return None if result is None else [c for _, c in result]


def ShowNumberBox(title, message, default_number, minimum=None, maximum=None):
    """(True, number) when OK is pressed, else (False, 0.0)."""
    value = _ui.RealBox(message or "", default_number, title or "", minimum, maximum)
    return (False, 0.0) if value is None else (True, value)


def ShowColorDialog(color=None):
    """(True, Color) when a colour is chosen, else (False, None). The colour has R, G and B."""
    start = (0, 0, 0) if color is None else (color.R, color.G, color.B)
    got = _ui.GetColor(list(start))
    if got is None:
        return (False, None)
    return (True, _Color.FromArgb(got[0], got[1], got[2]))


def ShowPropertyListBox(title, message, items, values):
    """The new values as strings, or None when cancelled."""
    return _ui.PropertyListBox(items, values, message, title)


def ShowMultiListBox(title, message, items, defaults=None):
    """The chosen items as a list, or None."""
    return _ui.MultiListBox(items, message, title, defaults)


def ShowTextDialog(message, title=None):
    """Shows a read-only text. Returns None."""
    return _ui.TextOut(message, title)


def ShowLineTypes(title, message, doc=None):
    """Rodeo has no linetype list yet."""
    raise NotImplementedError("Rhino.UI.Dialogs.ShowLineTypes: Rodeo has no linetype list yet")
