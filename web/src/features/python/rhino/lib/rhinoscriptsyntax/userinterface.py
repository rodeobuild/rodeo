"""rhinoscriptsyntax user interface: the questions a script asks the person, and the picks in the drawing.

The message boxes, the prompts and the list dialogs are the editor's own dialogs: the native ones (the
vs host kinds AlrtDialog, YNDialog, StrDialog, IntDialog, RealDialog) and vs layout dialogs built here
(CreateLayout and its controls, run with RunLayoutDialog). The picks in the drawing (points, objects,
curves) go to the editor's prompt bar through the host kinds RhinoGetPoint, RhinoGetObject,
RhinoGetObjects, RhinoGetString and RhinoGetColor (web/src/features/python/rhino/asks.ts).

Every function returns None when the person cancels, as Rhino's do. Points are returned as a
Rhino.Geometry.Point3d when that class exists, and as an (x, y, z) tuple otherwise.

Not in Rodeo yet, so they are not defined here (a script that calls them gets AttributeError): GetBox,
GetCursorPos, GetEdgeCurves, GetLinetype (Rodeo has no linetype list), GetMeshFaces, GetMeshVertices,
GetPointOnMesh, GetPointOnSurface, GetPolyline, HtmlBox.
"""

import json as _json
import math as _math
import os as _os

import vs as _vs

from . import _core as _c

__all__ = [
    "BrowseForFolder", "CheckListBox", "ComboListBox", "EditBox", "GetAngle", "GetBoolean", "GetColor",
    "GetCurveObject", "GetDistance", "GetInteger", "GetLayer", "GetLayers", "GetLine", "GetObject",
    "GetObjectEx", "GetObjects", "GetObjectsEx", "GetPoint", "GetPointCoordinates", "GetPointOnCurve",
    "GetPoints", "GetReal", "GetRectangle", "GetString", "GetSurfaceObject", "ListBox", "MessageBox",
    "MultiListBox", "OpenFileName", "OpenFileNames", "PopupMenu", "PropertyListBox", "RealBox",
    "SaveFileName", "StringBox", "TextOut",
]

_OK = 1
_CANCEL = 2
# the lowest bits of a MessageBox's buttons: the result each button gives (Rhino's numbers)
_BUTTON_SETS = {
    1: [("OK", 1), ("Cancel", 2)],
    2: [("Abort", 3), ("Retry", 4), ("Ignore", 5)],
    3: [("Yes", 6), ("No", 7), ("Cancel", 2)],
    5: [("Retry", 4), ("Cancel", 2)],
}
# Rhino's ObjectType bits for each object type name (the same table as asksTypes.ts)
_BITS = {
    "line": 4, "arc": 4, "polyline": 4, "polygon": 4, "rectangle": 4, "rounded-rectangle": 4,
    "locus": 1, "3d-locus": 1, "text": 512, "symbol": 4096, "mesh": 32, "light": 256,
    "extrude": 16, "multiple-extrude": 16, "solid": 16, "generic-solid": 16, "sweep": 16,
    "wall": 16, "slab": 16,
}
# the type names by Vectorworks' object type number, for a record that carries no name
_TYPE_NAMES = {
    2: "line", 3: "rectangle", 5: "polygon", 6: "arc", 9: "3d-locus", 10: "text", 13: "rounded-rectangle",
    15: "symbol", 17: "locus", 21: "polyline", 24: "extrude", 25: "3d-polygon", 34: "sweep",
    38: "multiple-extrude", 40: "mesh", 68: "wall", 71: "slab", 81: "light", 84: "solid", 113: "generic-solid",
}


# ---- helpers -----------------------------------------------------------------------------------------

def _ask(kind, payload):
    """The editor's answer to one of the pick questions, decoded from JSON (None when cancelled)."""
    return _json.loads(_vs._host(kind, _json.dumps(payload)))


def _point(p):
    """An (x, y, z) in drawing units as a Point3d when Rhino.Geometry has one, else a tuple."""
    try:
        from Rhino.Geometry import Point3d
    except ImportError:
        return (float(p[0]), float(p[1]), float(p[2]))
    return Point3d(float(p[0]), float(p[1]), float(p[2]))


def _unit_pt(p):
    """A point the editor gave in millimetres, as (x, y, z) in drawing units."""
    z = p[2] if len(p) > 2 else 0.0
    return (_c.un(p[0]), _c.un(p[1]), _c.un(z))


def _rhino_bits(o):
    """The Rhino ObjectType bits of a record of the drawing (see asksTypes.ts)."""
    name = o.get("typeName") or _TYPE_NAMES.get(o.get("type"), "")
    if name == "3d-polygon":
        return 8 if (o.get("shape") or {}).get("closed") else 4
    return _BITS.get(name, 0)


def _accepts(o, filter_bits, allowed):
    """True when a record passes a filter (0 passes all) and the allowed ids (None allows all)."""
    if allowed is not None and o["id"] not in allowed:
        return False
    return filter_bits == 0 or (_rhino_bits(o) & filter_bits) != 0


def _allowed(objects):
    """The objects argument as a set of ids, or None for no limit."""
    if objects is None:
        return None
    return set(str(i) for i in objects)


def _preselected(filter_bits, allowed):
    """The records that are selected now and pass the filter, in drawing order."""
    return [o for o in _vs._all_objects() if o.get("sel") and _accepts(o, filter_bits, allowed)]


def _select(ids, select):
    """Selects the objects with these ids when select is true (the drawing's selection is kept as a step)."""
    if not select:
        return
    for i in ids:
        o = _c.obj(i)
        if o is not None:
            o["sel"] = True
    _vs._S.sel_changed = True


def _pick_point(prompt, base=None, options=None):
    """Asks for a point in the drawing.

    Returns ("point", (x, y, z)) in drawing units, ("option", name), ("text", text), ("enter", None),
    or None when cancelled. base is a point in drawing units (a rubber band is drawn from it).
    """
    payload = {
        "prompt": str(prompt or "Pick point"),
        "base": None if base is None else [_c.mm(v) for v in base],
        "options": [str(o) for o in (options or [])],
    }
    got = _ask("RhinoGetPoint", payload)
    if got is None:
        return None
    if "point" in got:
        return ("point", _unit_pt(got["point"]))
    if "option" in got:
        return ("option", got["option"])
    if "text" in got:
        return ("text", got["text"])
    return ("enter", None)


def _pick_object(message, filter_bits, preselect, allowed, select):
    """One object: (id, preselected, point) with the point in drawing units (None when preselected), or None."""
    if preselect:
        pre = _preselected(filter_bits, allowed)
        if pre:
            _select([pre[0]["id"]], select)
            return (pre[0]["id"], True, None)
    got = _ask("RhinoGetObject", {"prompt": str(message or "Select object"), "filter": int(filter_bits or 0),
                                  "allowed": None if allowed is None else sorted(allowed)})
    if got is None:
        return None
    _select([got["id"]], select)
    return (got["id"], False, _unit_pt(got["point"]))


def _need_none(value, name, what):
    """Raises NotImplementedError when an argument this file doesn't do is given."""
    if value:
        raise NotImplementedError("%s: %s isn't in Rodeo yet" % (what, name))


def _layout_stack(d, ids):
    """Puts the items one under the other in this order, the first at the top of the dialog."""
    _vs.SetFirstLayoutItem(d, ids[0])
    for above, below in zip(ids, ids[1:]):
        _vs.SetBelowItem(d, above, below)


def _run(d):
    """Runs a layout dialog: the item that closed it (1 for OK, 2 for Cancel)."""
    return _vs.RunLayoutDialog(d)


def _selected_indices(d, item):
    """Every chosen index of a list box, in order."""
    out = []
    at = 0
    while True:
        i = _vs.GetSelectedChoiceIndex(d, item, at)
        if i < 0:
            return out
        out.append(i)
        at = i + 1


def _list_dialog(title, message, texts, default_index, multi=False):
    """A list box dialog; the chosen indices, or None when cancelled. Used by the list functions."""
    d = _vs.CreateLayout(title or "Select", False, "OK", "Cancel")
    ids = []
    if message:
        _vs.CreateStaticText(d, 11, str(message))
        ids.append(11)
    if multi:
        _vs.CreateListBoxN(d, 10, 30, min(max(len(texts), 1), 12), True)
    else:
        _vs.CreateListBox(d, 10, 30, min(max(len(texts), 1), 12))
    for t in texts:
        _vs.AddChoice(d, 10, str(t))
    for i in ([] if default_index is None else default_index):
        _vs.SelectChoice(d, 10, i)
    ids.append(10)
    _layout_stack(d, ids)
    if _run(d) != _OK:
        return None
    return _selected_indices(d, 10)


def _number_text(message, minimum, maximum):
    """The prompt with its range, when Rhino gives one."""
    text = str(message)
    if minimum is not None and maximum is not None:
        return "%s (%s to %s)" % (text, minimum, maximum)
    if minimum is not None:
        return "%s (at least %s)" % (text, minimum)
    if maximum is not None:
        return "%s (at most %s)" % (text, maximum)
    return text


def _number(kind, message, number, minimum, maximum, conv):
    """A number the person types, asked again while it is outside the range (as Rhino's command line does)."""
    text = _number_text(message, minimum, maximum)
    default = "0" if number is None else str(number)
    while True:
        got = _json.loads(_vs._host(kind, text, default))
        if got is None:
            return None
        v = conv(got)
        if (minimum is not None and v < minimum) or (maximum is not None and v > maximum):
            continue
        return v


def _with_title(title, message):
    """The native dialogs show no title: a title goes above the message, as MessageBox does."""
    return "%s\n\n%s" % (title, message) if title else str(message)


# ---- message boxes and text ------------------------------------------------------------------------

def MessageBox(message, buttons=0, title=""):
    """Shows a message box and waits for a button. Returns the button's number, or None.

    buttons is Rhino's: 0 OK; 1 OK and Cancel; 2 Abort, Retry and Ignore; 3 Yes, No and Cancel; 4 Yes
    and No; 5 Retry and Cancel. The result is 1 OK, 2 Cancel, 3 Abort, 4 Retry, 5 Ignore, 6 Yes or 7 No.
    The icon bits (16, 32, 48, 64) are not drawn. The default button and the modal bits are not used by
    Rodeo: the first button is the default. A message box with only OK returns 1 once it is closed.
    """
    kind = int(buttons or 0) & 0x0F
    text = _with_title(title, message)
    if kind == 0:
        _vs.AlrtDialog(text)
        return 1
    if kind == 4:
        return 6 if _vs.YNDialog(text) else 7
    labels = _BUTTON_SETS.get(kind)
    if labels is None:
        raise ValueError("MessageBox: buttons %r isn't a button set (0 to 5)" % (buttons,))
    d = _vs.CreateLayout(title or "Message", False, labels[0][0], "Cancel" if any(c == 2 for _, c in labels) else "")
    _vs.CreateStaticText(d, 11, str(message))
    codes = {_OK: labels[0][1]}
    extra = []
    for label, code in labels[1:]:
        if code == 2:
            codes[_CANCEL] = 2
            continue
        item = 10 + len(extra)
        _vs.CreatePushButton(d, item, label)
        codes[item] = code
        extra.append(item)
    # the message on top, the extra buttons under it in order (OK and Cancel sit in the button row)
    _vs.SetFirstLayoutItem(d, 11)
    if extra:
        _vs.SetBelowItem(d, 11, extra[0])
    for a, b in zip(extra, extra[1:]):
        _vs.SetBelowItem(d, a, b)
    chosen = []

    def handler(item, data):
        if item in codes:
            chosen.append(codes[item])
            return item if item in (_OK, _CANCEL) else _OK
        return item

    _vs.RunLayoutDialog(d, handler)
    return chosen[0] if chosen else None


def TextOut(message=None, title=None):
    """Shows a text in a box with a read-only text area and an OK button. Returns None."""
    d = _vs.CreateLayout(title or "Text", False, "OK", "")
    _vs.CreateEditTextBox(d, 10, "" if message is None else str(message), 60, 20)
    _vs.SetTextEditable(d, 10, False)
    _vs.SetFirstLayoutItem(d, 10)
    _run(d)
    return None


def EditBox(default_string=None, message=None, title=None):
    """A box with a multi-line text area that the person types in. The text (lines end in CR LF), or None."""
    d = _vs.CreateLayout(title or "Edit text", False, "OK", "Cancel")
    ids = []
    if message:
        _vs.CreateStaticText(d, 11, str(message))
        ids.append(11)
    _vs.CreateEditTextBox(d, 10, "" if default_string is None else str(default_string), 50, 8)
    ids.append(10)
    _layout_stack(d, ids)
    if _run(d) != _OK:
        return None
    return _vs.GetItemText(d, 10)


def GetString(message=None, defaultString=None, strings=None):
    """Asks for a line of text, or one of the strings given (as option words). Returns the text, or None.

    Enter with no text gives the default string (or "" when there is none).
    """
    got = _ask("RhinoGetString", {
        "prompt": str(message or "Enter text"),
        "default": None if defaultString is None else str(defaultString),
        "options": [str(s) for s in strings] if strings else [],
    })
    if got is None:
        return None
    if "option" in got:
        return got["option"]
    return got.get("text", "")


def StringBox(message=None, default_value=None, title=None):
    """A box that asks for a line of text. The text, or None."""
    text = _with_title(title, message or "")
    got = _json.loads(_vs._host("StrDialog", text, "" if default_value is None else str(default_value)))
    return got


def RealBox(message="", default_number=None, title="", minimum=None, maximum=None):
    """A box that asks for a number. The number (a float), or None."""
    return _number("RealDialog", _with_title(title, message), default_number, minimum, maximum, float)


def GetInteger(message=None, number=None, minimum=None, maximum=None):
    """Asks for a whole number. The number, or None. A number outside minimum or maximum is asked for again."""
    return _number("IntDialog", message or "Integer", number, minimum, maximum, int)


def GetReal(message="Number", number=None, minimum=None, maximum=None):
    """Asks for a number. The number (a float), or None. A number outside minimum or maximum is asked for again."""
    return _number("RealDialog", message or "Number", number, minimum, maximum, float)


# ---- booleans, lists and property boxes -------------------------------------------------------------

def GetBoolean(message, items, defaults):
    """Asks for one or more true or false values, each as a check box. Returns a list of bools, or None.

    items are (name, falseText, trueText) tuples. The check box shows the trueText; the name is written above
    it. defaults is a list of bools (or a single bool when there is one item).
    """
    if not isinstance(defaults, (list, tuple)):
        defaults = [defaults]
    if len(items) == 3 and len(defaults) == 1 and all(isinstance(s, str) for s in items):
        items = [items]
    if len(items) < 1 or len(items) != len(defaults):
        raise ValueError("GetBoolean: there must be one default for each of the %d items" % len(items))
    d = _vs.CreateLayout(str(message), False, "OK", "Cancel")
    ids = []
    for i, (name, _off, on) in enumerate(items):
        _vs.CreateStaticText(d, 10 + 2 * i, str(name))
        _vs.CreateCheckBox(d, 11 + 2 * i, str(on))
        _vs.SetBooleanItem(d, 11 + 2 * i, bool(defaults[i]))
        _vs.SetRightItem(d, 10 + 2 * i, 11 + 2 * i)
        ids.append(10 + 2 * i)
    _layout_stack(d, ids)
    if _run(d) != _OK:
        return None
    return [bool(_vs.GetBooleanItem(d, 11 + 2 * i)) for i in range(len(items))]


def ListBox(items, message=None, title=None, default=None):
    """A list of items to choose one from. The chosen item, or None when cancelled."""
    texts = [str(t) for t in items]
    default_index = [texts.index(str(default))] if default is not None and str(default) in texts else None
    got = _list_dialog(title, message, texts, default_index)
    if not got:
        return None
    return texts[got[0]]


def MultiListBox(items, message=None, title=None, defaults=None):
    """A list where several items may be chosen. The chosen items as a list, or None when cancelled."""
    texts = [str(t) for t in items]
    if defaults is None:
        chosen_by_default = []
    elif isinstance(defaults, str):
        chosen_by_default = [texts.index(defaults)] if defaults in texts else []
    else:
        chosen_by_default = [texts.index(str(d)) for d in defaults if str(d) in texts]
    got = _list_dialog(title, message, texts, chosen_by_default, multi=True)
    if got is None:
        return None
    return [texts[i] for i in got]


def ComboListBox(items, message=None, title=None):
    """A drop-down list to choose one item from. The first item is chosen at the start. The item, or None."""
    d = _vs.CreateLayout(title or "Select", False, "OK", "Cancel")
    ids = []
    if message:
        _vs.CreateStaticText(d, 11, str(message))
        ids.append(11)
    _vs.CreatePullDownMenu(d, 10, 30)
    for t in items:
        _vs.AddChoice(d, 10, str(t))
    ids.append(10)
    _layout_stack(d, ids)
    if _run(d) != _OK:
        return None
    i = _vs.GetSelectedChoiceIndex(d, 10, 0)
    return str(items[i]) if 0 <= i < len(items) else None


def CheckListBox(items, message=None, title=None):
    """Items each with a check box. Returns (text, checked) pairs with the new check states, or None."""
    d = _vs.CreateLayout(title or "Select", False, "OK", "Cancel")
    ids = []
    if message:
        _vs.CreateStaticText(d, 10, str(message))
        ids.append(10)
    for i, (text, checked) in enumerate(items):
        _vs.CreateCheckBox(d, 20 + i, str(text))
        _vs.SetBooleanItem(d, 20 + i, bool(checked))
        ids.append(20 + i)
    if not ids:
        raise ValueError("CheckListBox: there are no items")
    _layout_stack(d, ids)
    if _run(d) != _OK:
        return None
    return [(str(text), bool(_vs.GetBooleanItem(d, 20 + i))) for i, (text, _old) in enumerate(items)]


def PropertyListBox(items, values, message=None, title=None):
    """Each item with an editable value beside it. The new values as strings, or None when cancelled."""
    if len(items) != len(values):
        raise ValueError("PropertyListBox: there must be one value for each item")
    d = _vs.CreateLayout(title or "Properties", False, "OK", "Cancel")
    ids = []
    if message:
        _vs.CreateStaticText(d, 10, str(message))
        ids.append(10)
    for i, (name, value) in enumerate(zip(items, values)):
        _vs.CreateStaticText(d, 20 + 2 * i, str(name))
        _vs.CreateEditText(d, 21 + 2 * i, str(value), 24)
        _vs.SetRightItem(d, 20 + 2 * i, 21 + 2 * i)
        ids.append(20 + 2 * i)
    if not ids:
        raise ValueError("PropertyListBox: there are no items")
    _layout_stack(d, ids)
    if _run(d) != _OK:
        return None
    return [_vs.GetItemText(d, 21 + 2 * i) for i in range(len(items))]


def PopupMenu(items, modes=None, point=None, view=None):
    """A menu of items to choose from. Returns the index of the item chosen in items, or -1 when none is.

    None or "" in items is a separator. A mode 1 or 3 (disabled) item can't be chosen; a checked item (2 or
    3) is shown with a tick. point and view are not used: the menu opens in the editor's dialog.
    """
    modes = list(modes) if modes is not None else [0] * len(items)
    shown = []
    index = []
    for i, text in enumerate(items):
        if not text or modes[i] in (1, 3):
            continue
        shown.append(("✓ " if modes[i] in (2, 3) else "") + str(text))
        index.append(i)
    if not shown:
        return -1
    got = _list_dialog("Menu", None, shown, None)
    if not got:
        return -1
    return index[got[0]]


def BrowseForFolder(folder=None, message=None, title=None):
    """Asks for a folder. Rodeo has no folder picker: this returns "/" (the root of the editor's files)."""
    return "/"


# ---- files -----------------------------------------------------------------------------------------

def _mask_of(filter):
    """A Rhino file filter ("Name|*.ext|...||") as the editor's picker mask ("ext;ext"), "" for all files."""
    if not filter:
        return ""
    parts = str(filter).split("|")
    exts = []
    for p in parts[1::2]:
        for e in p.split(";"):
            e = e.strip().lstrip("*").lstrip(".")
            if e and e != "*":
                exts.append(e)
    return ";".join(exts)


def OpenFileName(title=None, filter=None, folder=None, filename=None, extension=None):
    """Asks for a file to open. The file is copied into the run's files folder: returns its path, or None.

    The folder argument is not used: the editor's picker starts where the browser does.
    """
    return _vs._pick_file(title or "Choose a file", _mask_of(filter))


def OpenFileNames(title=None, filter=None, folder=None, filename=None, extension=None):
    """Asks for several files. Not in Rodeo yet: the editor's file picker chooses one file (use OpenFileName)."""
    raise NotImplementedError("OpenFileNames: the editor's file picker chooses one file at a time (use OpenFileName)")


def SaveFileName(title=None, filter=None, folder=None, filename=None, extension=None):
    """Asks for a name for a file to save. Returns the path in the run's out folder, or None.

    The name is typed in a box. The file itself is written by the script; the files the run leaves in
    its out folder are handed over when the run ends.
    """
    name = str(filename or "untitled")
    ext = str(extension or "").lstrip(".")
    if ext and not name.lower().endswith("." + ext.lower()):
        name = name + "." + ext
    got = _json.loads(_vs._host("StrDialog", "%s\n\nFile name" % (title or "Save as"), name))
    if got is None:
        return None
    clean = _os.path.basename(str(got).strip())
    if not clean:
        return None
    out = _vs._files_home() + "/out"
    _os.makedirs(out, exist_ok=True)
    return out + "/" + clean


# ---- colour ------------------------------------------------------------------------------------------

def GetColor(color=None):
    """Asks for a colour in the editor's colour dialog. Returns (red, green, blue) as 0 to 255 ints, or None."""
    start = [0, 0, 0] if color is None else [int(v) for v in list(color)[:3]]
    got = _json.loads(_vs._host("RhinoGetColor", _json.dumps(start)))
    if got is None:
        return None
    return (int(got[0]), int(got[1]), int(got[2]))


# ---- points ------------------------------------------------------------------------------------------

def GetPoint(message=None, base_point=None, distance=None, in_plane=False):
    """Asks for a point. Returns the point, or None when none is picked.

    With distance, the point is moved along its line from base_point to that distance (base_point is then
    needed). in_plane puts the point on the drawing's construction plane, which in Rodeo is the XY plane.
    """
    base = _c.pt(base_point) if base_point is not None else None
    if distance is not None and base is None:
        raise ValueError("GetPoint: distance needs base_point")
    got = _pick_point(message or "Pick point", base)
    if got is None or got[0] != "point":
        return None
    p = got[1]
    if distance is not None:
        v = (p[0] - base[0], p[1] - base[1], p[2] - base[2])
        n = _math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
        if n > 0:
            k = float(distance) / n
            p = (base[0] + v[0] * k, base[1] + v[1] * k, base[2] + v[2] * k)
    if in_plane:
        p = (p[0], p[1], 0.0)
    return _point(p)


def GetPoints(draw_lines=False, in_plane=False, message1=None, message2=None, max_points=None, base_point=None):
    """Asks for several points, ended with Enter. Returns the list of points, or None when none is picked.

    draw_lines draws a rubber band from each point to the next. max_points ends the picks when reached.
    """
    pts = []
    last = _c.pt(base_point) if base_point is not None else None
    while max_points is None or len(pts) < int(max_points):
        prompt = (message1 if not pts else message2) or ("Pick first point" if not pts else "Pick next point")
        got = _pick_point(prompt, last if (draw_lines or not pts) else None)
        if got is None:
            return None
        if got[0] == "enter":
            break
        if got[0] != "point":
            continue
        p = got[1]
        if in_plane:
            p = (p[0], p[1], 0.0)
        pts.append(p)
        last = p
    if not pts:
        return None
    return [_point(p) for p in pts]


def GetPointCoordinates(message="Select points", preselect=False):
    """Asks for point objects. Returns the coordinates of each point picked, or the selected ones when preselect."""
    filter_bits = 1
    if preselect:
        pre = _preselected(filter_bits, None)
        if pre:
            return [_point(_c.points_of(o)[0]) for o in pre if _c.points_of(o)]
    got = _ask("RhinoGetObjects", {"prompt": str(message or "Select points"), "filter": filter_bits,
                                   "allowed": None, "minimum": 1, "maximum": 0})
    if got is None:
        return None
    return [_point(_c.points_of(_c.need(i, "GetPointCoordinates"))[0]) for i in got]


def GetLine(mode=0, point=None, message1=None, message2=None, message3=None):
    """Asks for the two ends of a line. Returns (start, end) as points, or None. Only the two-point modes (0, 1)."""
    if mode not in (0, 1):
        raise NotImplementedError("GetLine: only the two-point modes (0 and 1) are in Rodeo yet")
    start = _c.pt(point) if point is not None else None
    if start is not None:
        got = _pick_point(message1 or "Pick end point", start)
        if got is None or got[0] != "point":
            return None
        return (_point(start), _point(got[1]))
    got = _json.loads(_vs._host("GetLine", str(message1 or "Pick start point")))
    if got is None:
        return None
    a, b = got
    return (_point(_unit_pt(a)), _point(_unit_pt(b)))


def GetRectangle(mode=0, base_point=None, prompt1=None, prompt2=None, prompt3=None):
    """Asks for a rectangle by two opposite corners. Returns its four corners as points, or None.

    Only the corner mode (0 or 1) is in Rodeo: the three-point and centre modes raise NotImplementedError.
    base_point, when given, is the first corner.
    """
    if mode not in (0, 1):
        raise NotImplementedError("GetRectangle: only the corner mode (0 and 1) is in Rodeo yet")
    base = _c.pt(base_point) if base_point is not None else None
    if base is not None:
        got = _pick_point(prompt1 or "Pick opposite corner", base)
        if got is None or got[0] != "point":
            return None
        a, b = base, got[1]
    else:
        got = _json.loads(_vs._host("GetRect", str(prompt1 or "Pick first corner")))
        if got is None:
            return None
        a, b = _unit_pt(got[0]), _unit_pt(got[1])
    corners = [(a[0], a[1], 0.0), (b[0], a[1], 0.0), (b[0], b[1], 0.0), (a[0], b[1], 0.0)]
    return tuple(_point(p) for p in corners)


def GetAngle(point=None, reference_point=None, default_angle_degrees=0, message=None):
    """Asks for an angle, given by a point from the base point. Returns degrees from 0 to 360, or None.

    Without reference_point the angle is measured from the X axis; with it, from the line to the reference
    point. Enter takes default_angle_degrees.
    """
    base = _c.pt(point) if point is not None else None
    if base is None:
        first = _pick_point("Base point")
        if first is None or first[0] != "point":
            return None
        base = first[1]
    got = _pick_point(message or "Pick angle point", base)
    if got is None:
        return None
    if got[0] == "enter":
        return float(default_angle_degrees or 0)
    if got[0] != "point":
        return None
    p = got[1]
    angle = _math.degrees(_math.atan2(p[1] - base[1], p[0] - base[0]))
    if reference_point is not None:
        r = _c.pt(reference_point)
        angle -= _math.degrees(_math.atan2(r[1] - base[1], r[0] - base[0]))
    return angle % 360.0


def GetDistance(first_pt=None, distance=None, first_pt_msg="First distance point", second_pt_msg="Second distance point"):
    """Asks for two points and returns the distance between them, or None.

    With distance, Enter at the second point gives that distance; first_pt is then needed.
    """
    if distance is not None and first_pt is None:
        raise ValueError("GetDistance: first_pt is needed when distance is given")
    if distance is not None and not isinstance(distance, (int, float)):
        return None
    if first_pt is not None:
        first = (0.0, 0.0, 0.0) if first_pt == 0 else _c.pt(first_pt)
        if first is None:
            return None
    else:
        got = _pick_point(first_pt_msg)
        if got is None or got[0] != "point":
            return None
        first = got[1]
    prompt = second_pt_msg if distance is None else "%s<%s>" % (second_pt_msg, distance)
    got = _pick_point(prompt, first)
    if got is None:
        return None
    if got[0] == "enter":
        return None if distance is None else float(distance)
    if got[0] != "point":
        return None
    return _math.dist(first, got[1])


def GetPointOnCurve(curve_id, message=None):
    """Asks for a point on a curve: the point picked, moved to the closest point of the curve.

    Lines, polylines, arcs and circles are moved to the closest point. Other curves give the point picked.
    """
    o = _c.need(curve_id, "GetPointOnCurve")
    got = _pick_point(message or "Pick point on curve")
    if got is None or got[0] != "point":
        return None
    closest = _closest(o, got[1])
    return _point(closest[1] if closest is not None else got[1])


# ---- objects -----------------------------------------------------------------------------------------

def GetObject(message=None, filter=0, preselect=False, select=False, custom_filter=None, subobjects=False):
    """Asks for one object. Returns its id, or None.

    filter is Rhino's object-type bits (0 takes all). With preselect, a selected object that passes the
    filter is taken at once. With select, the object is selected.
    """
    _need_none(custom_filter, "custom_filter", "GetObject")
    _need_none(subobjects, "subobjects", "GetObject")
    got = _pick_object(message, filter, preselect, None, select)
    if got is None:
        return None
    return _c.guid(got[0])


def GetObjectEx(message=None, filter=0, preselect=False, select=False, objects=None):
    """Asks for one object. Returns (id, preselected, method, point, view), or None.

    method is 0 for a preselected object and 1 for a click. view is "Top": Rodeo draws in plan.
    """
    got = _pick_object(message, filter, preselect, _allowed(objects), select)
    if got is None:
        return None
    oid, pre, p = got
    return (_c.guid(oid), pre, 0 if pre else 1, _point(p) if p is not None else None, "Top")


def GetObjects(message=None, filter=0, group=True, preselect=False, select=False, objects=None,
               minimum_count=1, maximum_count=0, custom_filter=None):
    """Asks for several objects, ended with Enter. Returns their ids, or None.

    With preselect and a selection that passes the filter, that selection is returned at once. group is
    accepted but Rodeo picks each object of a group one at a time. maximum_count (0 for none) limits the
    count: more picks than that keep the first ones.
    """
    _need_none(custom_filter, "custom_filter", "GetObjects")
    filter_bits = int(filter or 0)
    allowed = _allowed(objects)
    if preselect:
        pre = _preselected(filter_bits, allowed)
        if pre:
            ids = [o["id"] for o in pre]
            _select(ids, select)
            return [_c.guid(i) for i in ids]
    got = _ask("RhinoGetObjects", {"prompt": str(message or "Select objects"), "filter": filter_bits,
                                   "allowed": None if allowed is None else sorted(allowed),
                                   "minimum": int(minimum_count or 0), "maximum": int(maximum_count or 0)})
    if got is None:
        return None
    if maximum_count and len(got) > int(maximum_count):
        got = got[: int(maximum_count)]
    _select(got, select)
    return [_c.guid(i) for i in got]


def GetObjectsEx(message=None, filter=0, group=True, preselect=False, select=False, objects=None):
    """Asks for several objects. Returns a list of (id, preselected, method, point, view), or None."""
    ids = GetObjects(message, filter, group, preselect, select, objects)
    if ids is None:
        return None
    out = []
    for i in ids:
        out.append((i, False, 1, None, "Top"))
    return out


def GetCurveObject(message=None, preselect=False, select=False):
    """Asks for one curve. Returns (id, preselected, method, point, parameter, view), or None.

    The parameter is the closest point's position on the curve: for a line or polyline, the segment index
    plus the fraction along it (a line is 0 to 1); for an arc or circle, the angle in radians from its start.
    """
    got = _pick_object(message or "Select curve", 4, preselect, None, select)
    if got is None:
        return None
    oid, pre, p = got
    o = _c.need(oid, "GetCurveObject")
    closest = _closest(o, p) if p is not None else None
    param = closest[0] if closest is not None else None
    return (_c.guid(oid), pre, 0 if pre else 1, _point(p) if p is not None else None, param, "Top")


def GetSurfaceObject(message="Select surface", preselect=False, select=False):
    """Asks for one surface (an extrusion or solid). Returns (id, preselected, method, point, None, view), or None.

    The fifth item (the surface's u, v parameters) is None: Rodeo has no surface parameters yet.
    """
    got = _pick_object(message or "Select surface", 8 | 16, preselect, None, select)
    if got is None:
        return None
    oid, pre, p = got
    return (_c.guid(oid), pre, 0 if pre else 1, _point(p) if p is not None else None, None, "Top")


def _closest(o, p):
    """(parameter, closest point) of a record's line, polyline, arc or circle near p, else None."""
    arc = _c.arc_of(o)
    if arc is not None:
        (cx, cy, _cz), r, start, sweep = arc
        a = _math.atan2(p[1] - cy, p[0] - cx) - _math.radians(start)
        a %= 2 * _math.pi
        if abs(sweep) < 360:
            a = min(a, _math.radians(abs(sweep)))
        t = a + _math.radians(start)
        return (a, (cx + r * _math.cos(t), cy + r * _math.sin(t), p[2]))
    pts = _c.points_of(o)
    if len(pts) < 2:
        return None
    segs = list(zip(pts, pts[1:]))
    if (o.get("shape") or {}).get("closed") and pts[0] != pts[-1]:
        segs.append((pts[-1], pts[0]))
    best = None
    for i, (a, b) in enumerate(segs):
        d = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
        n2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
        t = 0.0
        if n2 > 0:
            t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / n2
            t = max(0.0, min(1.0, t))
        q = (a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t)
        dist = _math.dist(q, p)
        if best is None or dist < best[0]:
            best = (dist, i + t, q)
    if best is None:
        return None
    return (best[1], best[2])


# ---- layers ------------------------------------------------------------------------------------------

def GetLayer(title="Select Layer", layer=None, show_new_button=False, show_set_current=False):
    """Asks for one layer (a class in Rodeo). Returns its name, or None."""
    _need_none(show_new_button, "the New button", "GetLayer")
    _need_none(show_set_current, "the Set Current button", "GetLayer")
    names = list(_vs._S.class_names)
    default = names.index(str(layer)) if layer is not None and str(layer) in names else (
        names.index(_vs._S.active_class) if _vs._S.active_class in names else None)
    got = _list_dialog(title, None, names, None if default is None else [default])
    if not got:
        return None
    return names[got[0]]


def GetLayers(title="Select Layers", show_new_button=False):
    """Asks for several layers (classes in Rodeo). Returns their names, or None."""
    _need_none(show_new_button, "the New button", "GetLayers")
    names = list(_vs._S.class_names)
    got = _list_dialog(title, None, names, None, multi=True)
    if got is None:
        return None
    return [names[i] for i in got]
