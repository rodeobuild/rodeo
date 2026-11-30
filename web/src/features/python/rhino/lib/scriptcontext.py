"""scriptcontext: the script's context in Rhino. sticky keeps values from one run to the next in this browser.

sticky is a dict that stays for the visit, as Rhino's does for the session. doc is the drawing, as
RhinoCommon's RhinoDoc shows it (_scdoc.py): its objects, layers, views, tolerances and units.
"""

import _scdoc

sticky = {}

doc = _scdoc.RhinoDoc()
# the script's id in the context: a placeholder
id = 0


def escape_test(throw_exception=True, reset=False):
    """Whether Esc was pressed. Rodeo has no Esc to test for, so this is always False."""
    return False


def errorhandler(*args):
    """Rhino's error handler: a placeholder that does nothing yet (Rodeo reports errors itself)."""
    return None
