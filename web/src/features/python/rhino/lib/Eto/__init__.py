"""Eto: the cross-platform UI library Rhino scripts build their dialogs with.

Rodeo has no Eto. Eto.Forms shows a script's dialog as one of the editor's own dialogs (the vs layout
dialogs): the controls are mapped when ShowModal is called, and their events and values are kept in step
with it. Eto.Drawing gives the sizes, points, padding, colours and fonts the dialogs take.
"""

from . import Drawing, Forms

__all__ = ["Drawing", "Forms"]
