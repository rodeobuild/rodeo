"""rhinoscriptsyntax application: running Rhino's command line, and the application's settings and lists.

Command(commandString) runs one command line the way Rhino's command line does, for the commands listed in
its COMMANDS table below. Anything else prints "Unknown command: Name" and returns False, as Rhino does, so the
script goes on. A command that would wait for the user (a pick, a prompt) raises NotImplementedError: a script
run in Rodeo can't wait for a pick, so the points have to be in the string.

Values that Rhino keeps (snap, ortho, aliases, search paths) are kept for the run only.
"""

import math as _math

import vs as _vs

from . import _core as _c

__all__ = [
    "AddAlias", "AddSearchPath", "AliasCount", "AliasMacro", "AliasNames", "AutosaveFile", "AutosaveInterval",
    "BuildDate", "ClearCommandHistory", "Command", "CommandHistory", "DefaultRenderer", "DeleteAlias",
    "DeleteSearchPath", "DisplayOleAlerts", "EnableAutosave", "EnablePlugIn", "ExeFolder", "ExePlatform",
    "ExeServiceRelease", "ExeVersion", "Exit", "InCommand", "InstallFolder", "IsAlias", "IsCommand",
    "IsPlugIn", "IsRunningOnWindows", "LastCommandName", "LastCommandResult", "LocaleID", "Ortho", "Osnap",
    "OsnapDialog", "OsnapMode", "Planar", "PlugInId", "PlugIns", "ProjectOsnaps", "Prompt", "ScreenSize",
    "SdkVersion", "SearchPathCount", "SearchPathList", "SendKeystrokes", "Snap", "StatusBarDistance",
    "StatusBarMessage", "StatusBarPoint", "StatusBarProgressMeterHide", "StatusBarProgressMeterShow",
    "StatusBarProgressMeterUpdate", "TemplateFile", "TemplateFolder", "WindowHandle", "WorkingFolder",
]


def _store(name, default):
    s = _vs._S
    if not hasattr(s, "rhino_app"):
        s.rhino_app = {}
    return s.rhino_app.setdefault(name, default)


def _set(name, value):
    _store(name, None)
    _vs._S.rhino_app[name] = value


# ---- the command line ----------------------------------------------------------------------------------

class _Words(object):
    """The tokens of a command string, read in order, with the points they make."""

    def __init__(self, text):
        self.tokens = _split(text)
        self.i = 0
        self.last = None

    def more(self):
        return self.i < len(self.tokens)

    def peek(self):
        return self.tokens[self.i] if self.more() else None

    def take(self):
        tok = self.tokens[self.i]
        self.i += 1
        return tok

    def point(self):
        """The next token as a point, or None (the token is left as it is) when it isn't one."""
        tok = self.peek()
        if tok is None:
            return None
        p = _parse_point(tok, self.last)
        if p is not None:
            self.i += 1
            self.last = p
        return p

    def number(self):
        tok = self.peek()
        if tok is None:
            return None
        try:
            v = float(tok)
        except ValueError:
            return None
        self.i += 1
        return v

    def points(self):
        """Every point up to Enter or the end of the string."""
        out = []
        while True:
            tok = self.peek()
            if tok is None or _bare(tok) == "enter":
                if tok is not None:
                    self.i += 1
                break
            p = self.point()
            if p is None:
                break
            out.append(p)
        return out


def _split(text):
    """The string's words, with quoted text kept whole (its quotes taken off)."""
    out = []
    cur = ""
    quoted = False
    has = False
    for ch in str(text):
        if ch == '"':
            quoted = not quoted
            has = True
            continue
        if ch.isspace() and not quoted:
            if has:
                out.append(cur)
            cur, has = "", False
            continue
        cur += ch
        has = True
    if has:
        out.append(cur)
    return out


def _bare(tok):
    """A command word in lower case with Rhino's prefix marks (_, -, !, ') taken off."""
    return tok.lstrip("_-!'").lower()


def _parse_point(tok, last):
    """A point from a token: x,y[,z], wx,y,z (world), or @dx,dy[,dz] from the last point. None when it isn't one."""
    t = tok.strip()
    if t[:1] in ("w", "W"):
        t = t[1:]
    relative = t.startswith("@")
    if relative:
        t = t[1:]
        if last is None:
            return None
    parts = t.split(",")
    if len(parts) not in (2, 3):
        return None
    try:
        vals = [float(v) for v in parts]
    except ValueError:
        return None
    if len(vals) == 2:
        vals.append(0.0)
    if relative:
        return (last[0] + vals[0], last[1] + vals[1], last[2] + vals[2])
    return (vals[0], vals[1], vals[2])


def _selected():
    return [o for o in _vs._all_objects() if o.get("sel")]


def _sel_ids(objs):
    return [o["id"] for o in objs]


def _unknown(name):
    print("Unknown command: %s" % name)
    return False


def _cmd_line(w):
    pts = w.points()
    if len(pts) < 2:
        raise NotImplementedError("rs.Command: Line needs its points in the string (the user would be asked for them)")
    for a, b in zip(pts, pts[1:]):
        _c.add_line(a, b)
    return True


def _cmd_polyline(w):
    pts = w.points()
    if len(pts) < 2:
        raise NotImplementedError("rs.Command: Polyline needs its points in the string (the user would be asked for them)")
    _c.add_polyline(pts, False)
    return True


def _cmd_circle(w):
    tok = w.peek()
    if tok is not None and _bare(tok) in ("3point", "3pt", "3p"):
        w.take()
        pts = w.points()
        if len(pts) != 3:
            raise NotImplementedError("rs.Command: Circle 3Point needs three points in the string")
        from .curve import AddCircle3Pt
        AddCircle3Pt(pts[0], pts[1], pts[2])
        return True
    centre = w.point()
    if centre is None:
        raise NotImplementedError("rs.Command: Circle needs its centre in the string (the user would be asked for it)")
    r = w.number()
    if r is None:
        edge = w.point()
        if edge is None:
            raise NotImplementedError("rs.Command: Circle needs a radius or an edge point in the string")
        r = _math.dist(centre, edge)
    if r <= 0:
        return False
    _c.add_circle(centre, r)
    return True


def _cmd_rectangle(w):
    a = w.point()
    b = w.point()
    if a is None or b is None:
        raise NotImplementedError("rs.Command: Rectangle needs two corners in the string (the user would be asked for them)")
    x0, x1 = min(a[0], b[0]), max(a[0], b[0])
    y0, y1 = min(a[1], b[1]), max(a[1], b[1])
    _c.add_polyline([(x0, y0, 0.0), (x1, y0, 0.0), (x1, y1, 0.0), (x0, y1, 0.0)], True)
    return True


def _cmd_point(w):
    pts = w.points()
    if not pts:
        raise NotImplementedError("rs.Command: Point needs its points in the string (the user would be asked for them)")
    for p in pts:
        _c.add_point(p)
    return True


def _cmd_selall(w):
    for o in _vs._all_objects():
        o["sel"] = True
    _vs._S.sel_changed = True
    return True


def _cmd_selnone(w):
    for o in _vs._all_objects():
        o["sel"] = False
    _vs._S.sel_changed = True
    return True


def _cmd_sellast(w):
    last = _vs._S.last_new
    if last is None or last not in _vs._S.objs:
        return False
    _vs._S.objs[last]["sel"] = True
    _vs._S.sel_changed = True
    return True


def _cmd_selcrv(w):
    from .curve import IsCurve
    for o in _vs._all_objects():
        if IsCurve(o["id"]):
            o["sel"] = True
    _vs._S.sel_changed = True
    return True


def _cmd_selpt(w):
    from .geometry import IsPoint
    for o in _vs._all_objects():
        if IsPoint(o["id"]):
            o["sel"] = True
    _vs._S.sel_changed = True
    return True


def _cmd_selid(w):
    ids = []
    while w.more():
        tok = w.take()
        if _bare(tok) == "enter":
            break
        ids.append(tok)
    for i in ids:
        o = _c.obj(i)
        if o is not None:
            o["sel"] = True
    _vs._S.sel_changed = True
    return True


def _cmd_delete(w):
    ids = _sel_ids(_selected())
    if ids:
        _c.delete(ids)
    return True


def _two_points(w, name):
    a = w.point()
    b = w.point()
    if a is None or b is None:
        raise NotImplementedError("rs.Command: %s needs two points in the string (the user would be asked for them)" % name)
    return a, b


def _cmd_move(w, copy=False):
    a, b = _two_points(w, "Copy" if copy else "Move")
    ids = _sel_ids(_selected())
    if not ids:
        return False
    from .object import CopyObjects, MoveObjects
    t = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
    if copy:
        CopyObjects(ids, t)
    else:
        MoveObjects(ids, t)
    return True


def _cmd_copy(w):
    return _cmd_move(w, copy=True)


def _cmd_rotate(w):
    centre = w.point()
    angle = w.number()
    if centre is None or angle is None:
        raise NotImplementedError("rs.Command: Rotate needs a centre and an angle in the string")
    ids = _sel_ids(_selected())
    if not ids:
        return False
    from .object import RotateObjects
    RotateObjects(ids, centre, angle)
    return True


def _cmd_scale(w):
    origin = w.point()
    factor = w.number()
    if origin is None or factor is None:
        raise NotImplementedError("rs.Command: Scale needs an origin and a factor in the string")
    ids = _sel_ids(_selected())
    if not ids:
        return False
    from .object import ScaleObjects
    ScaleObjects(ids, origin, [factor, factor, 1.0])
    return True


def _cmd_mirror(w):
    a, b = _two_points(w, "Mirror")
    ids = _sel_ids(_selected())
    if not ids:
        return False
    from .object import MirrorObjects
    MirrorObjects(ids, a, b)
    return True


def _cmd_join(w):
    from .curve import JoinCurves
    ids = _sel_ids(_selected())
    if not ids:
        return False
    JoinCurves(ids, True)
    return True


def _cmd_explode(w):
    from .curve import ExplodeCurves
    ids = _sel_ids(_selected())
    if not ids:
        return False
    ExplodeCurves(ids, True)
    return True


def _cmd_group(w):
    if not _selected():
        return False
    _vs.Group()
    return True


def _cmd_ungroup(w):
    if not _selected():
        return False
    _vs.Ungroup()
    return True


def _cmd_zoom(w):
    return True


def _cmd_layer(w):
    from .layer import AddLayer, CurrentLayer, DeleteLayer, RenameLayer
    if not w.more():
        raise NotImplementedError("rs.Command: -Layer needs an option (New, Current, Delete, Rename) in the string")
    option = _bare(w.take())
    if option == "new":
        name = w.take() if w.more() else None
        return AddLayer(name) is not None
    if option == "current":
        if not w.more():
            return False
        CurrentLayer(w.take())
        return True
    if option == "delete":
        return bool(w.more() and DeleteLayer(w.take()))
    if option == "rename":
        old = w.take() if w.more() else None
        new = w.take() if w.more() else None
        if old is None or new is None:
            return False
        RenameLayer(old, new)
        return True
    raise NotImplementedError("rs.Command: -Layer %s isn't in Rodeo yet" % option)


def _cmd_text(w):
    p = w.point()
    if p is None:
        raise NotImplementedError("rs.Command: Text needs its point in the string (the user would be asked for it)")
    if not w.more():
        raise NotImplementedError("rs.Command: Text needs its words in the string (the user would be asked for them)")
    _c.add_text(" ".join(w.tokens[w.i:]), p, 1.0)
    w.i = len(w.tokens)
    return True


def _cmd_noecho(w):
    return True


def _cmd_enter(w):
    return True


def _cmd_unsupported(name):
    def run(w):
        raise NotImplementedError("rs.Command: %s isn't in Rodeo yet" % name)
    return run


def _cmd_pause(w):
    raise NotImplementedError("rs.Command: Pause waits for the user, which a script run in Rodeo can't do")


def _cmd_invert(w):
    from .selection import InvertSelectedObjects
    InvertSelectedObjects()
    return True


COMMANDS = {
    "line": _cmd_line, "polyline": _cmd_polyline, "circle": _cmd_circle, "rectangle": _cmd_rectangle,
    "point": _cmd_point, "selall": _cmd_selall, "selnone": _cmd_selnone, "sellast": _cmd_sellast,
    "selcrv": _cmd_selcrv, "selpt": _cmd_selpt, "selid": _cmd_selid, "delete": _cmd_delete,
    "move": _cmd_move, "copy": _cmd_copy, "rotate": _cmd_rotate, "scale": _cmd_scale, "mirror": _cmd_mirror,
    "join": _cmd_join, "explode": _cmd_explode, "group": _cmd_group, "ungroup": _cmd_ungroup,
    "zoom": _cmd_zoom, "layer": _cmd_layer, "text": _cmd_text, "noecho": _cmd_noecho, "enter": _cmd_enter,
    "hide": _cmd_unsupported("Hide"), "show": _cmd_unsupported("Show"),
    "undo": _cmd_unsupported("Undo"), "redo": _cmd_unsupported("Redo"),
    "pause": _cmd_pause, "invert": _cmd_invert,
}


def _run(text):
    w = _Words(text)
    if not w.more():
        return False
    name = _bare(w.take())
    run = COMMANDS.get(name)
    if run is None:
        return _unknown(name.title())
    return bool(run(w))


def Command(commandString, echo=True):
    """Runs a command line such as "_Line 0,0,0 10,0,0" and returns True when it ran, False when it didn't.

    The prefixes _ - ! ' are taken off a command's name. Points are x,y or x,y,z, wX,Y,Z (world) or @dx,dy
    from the last point. _Enter ends a list of points. An unknown command prints "Unknown command: Name" and
    returns False. A command that waits for the user raises NotImplementedError.
    """
    text = str(commandString)
    s = _vs._S
    if not hasattr(s, "rhino_cmd"):
        s.rhino_cmd = {"history": [], "name": None, "result": None}
    state = s.rhino_cmd
    words = _split(text)
    name = words[0].lstrip("_-!'") if words else ""
    try:
        result = _run(text)
    except NotImplementedError:
        raise
    except Exception as err:
        state["history"].append(text)
        state["name"] = name
        state["result"] = False
        print("Command failed: %s" % err)
        return False
    state["history"].append(text)
    state["name"] = name
    state["result"] = result
    return result


def CommandHistory():
    """The command lines run in this run, oldest first."""
    s = _vs._S
    return list(getattr(s, "rhino_cmd", {"history": []})["history"])


def ClearCommandHistory():
    """Clears the command history of this run."""
    s = _vs._S
    if hasattr(s, "rhino_cmd"):
        s.rhino_cmd["history"] = []
    return None


def IsCommand(command_name):
    """True when the command is one this module can run."""
    return _bare(str(command_name)) in COMMANDS


def InCommand(ignore_runners=True):
    """Always False: a script doesn't run inside a command in Rodeo."""
    return False


def LastCommandName():
    """The name of the last command run, or None."""
    s = _vs._S
    return getattr(s, "rhino_cmd", {}).get("name")


def LastCommandResult():
    """The result (True or False) of the last command run, or None."""
    s = _vs._S
    return getattr(s, "rhino_cmd", {}).get("result")


def Exit():
    """Does nothing in Rodeo: a script can't close the editor."""
    return None


# ---- messages and the status bar ------------------------------------------------------------------------

def Prompt(message=None):
    """Prints the message (as Rhino shows it on the command line)."""
    if message is not None:
        print(str(message))
    return None


def StatusBarMessage(message=None):
    """Prints the message (Rodeo has no status bar here). Returns the message it printed, or None."""
    if message is None:
        return None
    print(str(message))
    return str(message)


def StatusBarDistance(distance=0):
    """Rodeo has no status bar distance: returns 0."""
    return 0


def StatusBarPoint(point=None):
    """Rodeo has no status bar point: returns None."""
    return None


def StatusBarProgressMeterShow(label, lower, upper, embed_label=True, show_percent=True):
    """Does nothing: Rodeo has no progress meter here. Returns True."""
    return True


def StatusBarProgressMeterUpdate(position, absolute=True):
    """Does nothing: returns True."""
    return True


def StatusBarProgressMeterHide():
    """Does nothing: returns True."""
    return True


def SendKeystrokes(keys=None, add_return=True):
    """Does nothing: Rodeo can't send keystrokes to its own command line."""
    return None


# ---- the application's values ---------------------------------------------------------------------------

def BuildDate():
    """The build date of Rodeo's Rhino library (a fixed date here)."""
    return "2026-11-29"


def ExeVersion():
    """Rhino's major version this library imitates: 8."""
    return 8


def ExeServiceRelease():
    """Rhino's service release: 0."""
    return 0


def SdkVersion():
    """The SDK version: 8.0."""
    return 8


def ExePlatform():
    """Rhino's platform: 64 bit."""
    return 64


def ExeFolder():
    """The folder of the application: "/" (Rodeo has no install folder)."""
    return "/"


def InstallFolder():
    """The install folder: "/"."""
    return "/"


def LocaleID():
    """The locale ID: 1033 (English, United States)."""
    return 1033


def IsRunningOnWindows():
    """False: Rodeo runs in a browser."""
    return False


def WindowHandle():
    """The window handle: 0 (there is no window handle in a browser)."""
    return 0


def ScreenSize():
    """The screen size as (width, height) in pixels, or None (not known to the library)."""
    return None


def EnableAutosave(enable=True):
    """Stored for the run: True when autosave is on (Rodeo saves its own way)."""
    _set("autosave", bool(enable))
    return bool(enable)


def AutosaveInterval(minutes=None):
    """The autosave interval in minutes (stored for the run; default 10)."""
    if minutes is None:
        return _store("autosave_minutes", 10)
    _set("autosave_minutes", int(minutes))
    return None


def AutosaveFile(filename=None):
    """The autosave file name: none in Rodeo (its own autosave is used), so None."""
    return None


def DisplayOleAlerts(enable):
    """Stored for the run: returns the value set."""
    return bool(enable)


def DefaultRenderer(renderer=None):
    """The default renderer's name: "Rhino Render" (stored for the run when set)."""
    if renderer is None:
        return _store("renderer", "Rhino Render")
    _set("renderer", str(renderer))
    return str(renderer)


def Snap(enable=None):
    """Object snap on or off, stored for the run."""
    if enable is None:
        return bool(_store("snap", False))
    _set("snap", bool(enable))
    return bool(enable)


def Osnap(enable=None):
    """Osnap on or off, stored for the run."""
    if enable is None:
        return bool(_store("osnap", True))
    _set("osnap", bool(enable))
    return bool(enable)


def OsnapDialog(visible=None):
    """Whether the osnap dialog is shown, stored for the run (Rodeo has no dialog here)."""
    if visible is None:
        return bool(_store("osnap_dialog", False))
    _set("osnap_dialog", bool(visible))
    return bool(visible)


def OsnapMode(mode=None):
    """The osnap mode, stored for the run (default 0)."""
    if mode is None:
        return int(_store("osnap_mode", 0))
    _set("osnap_mode", int(mode))
    return int(mode)


def ProjectOsnaps(enable=None):
    """Projected osnaps on or off, stored for the run."""
    if enable is None:
        return bool(_store("project_osnaps", False))
    _set("project_osnaps", bool(enable))
    return bool(enable)


def Ortho(enable=None):
    """Ortho on or off, stored for the run."""
    if enable is None:
        return bool(_store("ortho", False))
    _set("ortho", bool(enable))
    return bool(enable)


def Planar(enable=None):
    """Planar mode on or off, stored for the run."""
    if enable is None:
        return bool(_store("planar", False))
    _set("planar", bool(enable))
    return bool(enable)


def TemplateFile(filename=None):
    """The template file name (stored for the run), "" by default."""
    if filename is None:
        return _store("template_file", "")
    _set("template_file", str(filename))
    return str(filename)


def TemplateFolder(folder=None):
    """The template folder (stored for the run), "/" by default."""
    if folder is None:
        return _store("template_folder", "/")
    _set("template_folder", str(folder))
    return str(folder)


def WorkingFolder(folder=None):
    """The working folder (stored for the run), "/" by default."""
    if folder is None:
        return _store("working_folder", "/")
    _set("working_folder", str(folder))
    return str(folder)


# ---- aliases, search paths and plug-ins (kept for the run) --------------------------------------------

def _aliases():
    return _store("aliases", {})


def _paths():
    return _store("search_paths", [])


def AddAlias(alias, macro):
    """Adds a command alias for this run. True when it was added, False when the name is taken."""
    table = _aliases()
    name = str(alias)
    if name in table:
        return False
    table[name] = str(macro)
    return True


def AliasCount():
    """How many aliases there are (this run)."""
    return len(_aliases())


def AliasMacro(alias, macro=None):
    """The macro an alias runs, or with macro given, sets it."""
    table = _aliases()
    name = str(alias)
    if name not in table:
        return None
    if macro is None:
        return table[name]
    table[name] = str(macro)
    return table[name]


def AliasNames():
    """The alias names, or None when there are none."""
    names = list(_aliases().keys())
    return names if names else None


def DeleteAlias(alias):
    """Deletes an alias; True when it was there."""
    return _aliases().pop(str(alias), None) is not None


def IsAlias(alias):
    """True when an alias of this name exists."""
    return str(alias) in _aliases()


def AddSearchPath(folder, index=-1):
    """Adds a folder to the search paths (for this run); True when it was added."""
    paths = _paths()
    f = str(folder)
    if f in paths:
        return False
    if index is None or int(index) < 0:
        paths.append(f)
    else:
        paths.insert(int(index), f)
    return True


def DeleteSearchPath(folder):
    """Removes a folder from the search paths; True when it was there."""
    paths = _paths()
    f = str(folder)
    if f in paths:
        paths.remove(f)
        return True
    return False


def SearchPathCount():
    """How many search paths there are (this run)."""
    return len(_paths())


def SearchPathList():
    """The search paths, or None when there are none."""
    paths = list(_paths())
    return paths if paths else None


def EnablePlugIn(plugin, enable=None):
    """Rodeo has no plug-ins to switch: returns False (none is loaded)."""
    return False


def IsPlugIn(plugin):
    """Rodeo has no plug-ins: False."""
    return False


def PlugIns(types=0, status=0):
    """Rodeo has no plug-ins: an empty list."""
    return []


def PlugInId(plugin):
    """Rodeo has no plug-ins: None."""
    return None
