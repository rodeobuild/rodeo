"""rhinoscriptsyntax toolbars. Rodeo has no toolbars a script can see or change, so these answer "none": every toolbar
question is False, 0, an empty list or None, and changing one does nothing.
"""

__all__ = [
    "IsToolbar", "IsToolbarCollapsed", "IsToolbarVisible", "ToolbarCollapse", "ToolbarCount", "ToolbarFileNames",
    "ToolbarNames", "ToolbarShow",
]


def IsToolbar(toolbar_name, name_is_path=False):
    """Always False: Rodeo has no toolbars."""
    return False


def IsToolbarCollapsed(toolbar_name, toolbar_group=0):
    """Always False: Rodeo has no toolbars."""
    return False


def IsToolbarVisible(toolbar_name, toolbar_group=0):
    """Always False: Rodeo has no toolbars."""
    return False


def ToolbarCollapse(toolbar_name, toolbar_group=0):
    """Does nothing: Rodeo has no toolbars. Returns False."""
    return False


def ToolbarCount(toolbar_group=0):
    """Always 0: Rodeo has no toolbars."""
    return 0


def ToolbarFileNames():
    """Always an empty list: Rodeo has no toolbar files."""
    return []


def ToolbarNames(toolbar_group=0):
    """Always an empty list: Rodeo has no toolbars."""
    return []


def ToolbarShow(toolbar_name, toolbar_group=0, show=True):
    """Does nothing: Rodeo has no toolbars. Returns False."""
    return False
