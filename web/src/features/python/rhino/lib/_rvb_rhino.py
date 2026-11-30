"""The Rhino object a translated RhinoScript calls: Rhino.Name(args) is rhinoscriptsyntax's Name.

RhinoScript and rhinoscriptsyntax share the names and mostly the arguments. The differences handled
here: points and vectors come back as plain lists of three numbers (scripts index them as pt(0)),
and colours are whole numbers in RhinoScript's BGR form (red in the low byte) where rhinoscriptsyntax
uses (r, g, b). A name that rhinoscriptsyntax doesn't have raises an error saying so.
"""

import inspect as _inspect
import math as _math
import time as _time

import rhinoscriptsyntax as _rs
from _rvb import _text as _vb_text
from _rvb import vb_missing as _MISSING

# the functions whose argument at this position is a colour: an integer here becomes (r, g, b)
_COLOR_ARG = {"objectcolor": 1, "layercolor": 1, "colorredvalue": 0, "colorgreenvalue": 0, "colorbluevalue": 0}
# the functions that hand a colour back: a (r, g, b) result becomes the integer
_COLOR_RESULT = ("objectcolor", "layercolor")

_VALUES = {"pi": _math.pi, "piover2": _math.pi / 2}


def _rs_name(low):
    """rhinoscriptsyntax's own spelling of a lower-case name, or None when it has no such function."""
    table = _rs_table()
    return table.get(low)


_TABLE = {}


def _rs_table():
    if not _TABLE:
        for n in dir(_rs):
            if not n.startswith("_") and callable(getattr(_rs, n)):
                _TABLE[n.lower()] = n
    return _TABLE


def _fill(fn, args):
    """An omitted argument (,,) takes the default that rhinoscriptsyntax's function gives it."""
    if not any(a is _MISSING for a in args):
        return args
    params = list(_inspect.signature(fn).parameters.values())
    out = []
    for i, a in enumerate(args):
        if a is _MISSING:
            d = params[i].default if i < len(params) else _inspect.Parameter.empty
            out.append(None if d is _inspect.Parameter.empty else d)
        else:
            out.append(a)
    return out


def _in(low, args):
    """The arguments as rhinoscriptsyntax takes them: a colour given as an integer becomes (r, g, b)."""
    i = _COLOR_ARG.get(low)
    if i is None or i >= len(args):
        return args
    v = args[i]
    if isinstance(v, int) and not isinstance(v, bool):
        args = list(args)
        args[i] = (v & 255, (v >> 8) & 255, (v >> 16) & 255)
    return args


def _out(low, v):
    """A result as RhinoScript gives it: points and vectors as lists, tuples as lists, colours as integers."""
    if low in _COLOR_RESULT and isinstance(v, (tuple, list)) and len(v) == 3:
        return int(v[0]) + 256 * int(v[1]) + 65536 * int(v[2])
    return _plain(v)


def _plain(v):
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    if isinstance(v, (tuple, list)):
        return [_plain(x) for x in v]
    if hasattr(v, "X") and hasattr(v, "Y"):
        return [float(v.X), float(v.Y), float(getattr(v, "Z", 0.0))]
    return v


class _Method(object):
    """One Rhino.<name>: calls rhinoscriptsyntax's function of that name."""

    def __init__(self, raw):
        self.raw = raw

    def __call__(self, *args):
        low = self.raw.lower()
        real = _rs_name(low)
        if real is None:
            raise NotImplementedError("Rhino.%s isn't available in Rodeo yet" % self.raw)
        fn = getattr(_rs, real)
        return _out(low, fn(*_in(low, _fill(fn, args))))


def _print(*args):
    """Rhino.Print: the text of its argument, as VBScript would write it (8 not 8.0, True not true)."""
    print(_vb_text(args[0]) if args else "")


def _to_radians(d):
    return _math.radians(d)


def _to_degrees(r):
    return _math.degrees(r)


def _asin(x):
    return _math.asin(x)


def _acos(x):
    return _math.acos(x)


def _atan2(y, x):
    return _math.atan2(y, x)


def _sleep(ms):
    # rhinoscriptsyntax has Sleep: use it when it exists, else wait here
    if "sleep" in _rs_table():
        return _rs.Sleep(ms)
    _time.sleep(float(ms) / 1000.0)


_SPECIAL = {"print": _print, "toradians": _to_radians, "todegrees": _to_degrees, "sleep": _sleep,
            "asin": _asin, "acos": _acos, "atan2": _atan2}


class _Rhino(object):
    """The object named Rhino in a translated script. Attributes are looked up at the time of use."""

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        low = name.lower()
        if low in _VALUES:
            return _VALUES[low]
        if low in _SPECIAL:
            return _SPECIAL[low]
        return _Method(name)


Rhino = _Rhino()
