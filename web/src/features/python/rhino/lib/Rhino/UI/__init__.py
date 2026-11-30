"""Rhino.UI: the message and list dialogs (Dialogs) and the result enumerations they return."""

import enum as _enum

from . import Dialogs


class ShowMessageButton(_enum.IntEnum):
    """The buttons of Dialogs.ShowMessage: OK, OKCancel, AbortRetryIgnore, YesNoCancel, YesNo, RetryCancel."""

    OK = 0
    OKCancel = 1
    AbortRetryIgnore = 2
    YesNoCancel = 3
    YesNo = 4
    RetryCancel = 5


class ShowMessageIcon(_enum.IntEnum):
    """The icons of Dialogs.ShowMessage. Rodeo doesn't draw them: they are accepted and ignored."""

    None_ = 0
    Error = 1
    Question = 2
    Warning = 3
    Information = 4


class ShowMessageResult(_enum.IntEnum):
    """What Dialogs.ShowMessage returned: the button pressed."""

    OK = 1
    Cancel = 2
    Abort = 3
    Retry = 4
    Ignore = 5
    Yes = 6
    No = 7
    Nothing = 0


class RhinoEtoApp(object):
    """The application's Eto side. MainWindow is the window scripts use as the parent of their dialogs; Rodeo has none."""

    MainWindow = None


__all__ = ["Dialogs", "RhinoEtoApp", "ShowMessageButton", "ShowMessageIcon", "ShowMessageResult"]
