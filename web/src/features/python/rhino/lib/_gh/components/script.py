"""GhPython Script (and Python Script from the Python Interpreter add-on): the component's own Python, run with the
file's inputs and outputs by nickname.

Each call runs the script afresh in its own namespace, as Grasshopper does. Its inputs are variables named by
nickname: item access gives the item, list access a Python list, tree access a DataTree (with Branch(i), Paths,
BranchCount, AllData() as Grasshopper's DataTree has them). The outputs are the variables named by the output
nicknames after the run (None when unset). Python 2 code is converted the way Rhino scripts are
(_rhino_run.prepare). ghenv.Component.Message is settable; AddRuntimeMessage(level, text) makes a warning.

An error in the script is the component's error, with the script's line number. C# and VB script components are
not run: the core reports them as unknown components.

run_scripts=False (the census) never reaches here: the core marks the object skipped.
"""

import traceback as _tb

from ..tree import DataTree, GH_Path
from . import component

_CODE_FILE = "<gh script>"
_CACHE = {}


class ScriptError(Exception):
    pass


class _Message(object):
    def __init__(self, ctx):
        self._ctx = ctx
        self.Message = ""

    def AddRuntimeMessage(self, level, text):
        self._ctx.warn(text)


class _GhEnv(object):
    def __init__(self, ctx):
        self.Component = _Message(ctx)


def _compile(code):
    if code in _CACHE:
        return _CACHE[code]
    import _rhino_run  # the Python 2 conversion Rhino scripts use
    prepared = _rhino_run.prepare(code, _CODE_FILE)
    compiled = compile(prepared, _CODE_FILE, "exec")
    if len(_CACHE) > 64:
        _CACHE.clear()
    _CACHE[code] = compiled
    return compiled


def _script_line(err):
    for frame in _tb.extract_tb(err.__traceback__):
        if frame.filename == _CODE_FILE and frame.lineno is not None:
            return frame.lineno
    return None


@component("GhPython Script", dynamic=True, names=("GhPython Script", "Python Script"), outputs=[])
def run_script(ctx, *args):
    code = (ctx.script or {}).get("code") or ""
    compiled = _compile(code)
    ns = {"__name__": "__main__", "ghenv": _GhEnv(ctx), "DataTree": DataTree, "GH_Path": GH_Path}
    for name, value in zip(ctx.inputs, args):
        ns[name] = value
    try:
        exec(compiled, ns)
    except SystemExit:
        raise ScriptError("the script called exit()")
    except Exception as e:
        line = _script_line(e)
        where = " on line %d" % line if line else ""
        raise ScriptError("script error%s: %s: %s" % (where, type(e).__name__, e))
    values = [ns.get(name) for name in ctx.outputs]
    if not values:
        return None
    return values[0] if len(values) == 1 else tuple(values)
