"""rhinoscriptsyntax document: the drawing's units and tolerances, its modified flag, its notes and redraw.

Units come from the drawing: the millimetres in one drawing unit say which unit system it is (Millimeters, Centimeters,
Meters, Inches, Feet). Changing the unit system isn't in Rodeo yet (use the editor's own units). Tolerances and
notes are kept for the run only. The document's data is in userdata (the same functions).
"""

import vs as _vs

__all__ = [
    "DocumentModified", "DocumentName", "DocumentPath", "EnableRedraw", "IsDocumentModified", "Notes", "Redraw",
    "UnitAbsoluteTolerance", "UnitAngleTolerance", "UnitRelativeTolerance", "UnitScale", "UnitSystem",
    "UnitSystemName",
]

# Rhino's unit system numbers for the ones Rodeo's drawing units can be: keyed by millimetres per unit
_SYSTEMS = {
    4: ("Millimeters", ("millimeter", "millimeters", "mm")),
    5: ("Centimeters", ("centimeter", "centimeters", "cm")),
    6: ("Meters", ("meter", "meters", "m")),
    10: ("Inches", ("inch", "inches", "in")),
    11: ("Feet", ("foot", "feet", "ft")),
}
_MM_PER = {4: 1.0, 5: 10.0, 6: 1000.0, 10: 25.4, 11: 304.8}


def _state():
    return _vs._S


def _system():
    """Rhino's unit system number for the drawing's units (4 millimetres when none of the known ones fits)."""
    u = float(_state().U)
    for code, mm in _MM_PER.items():
        if abs(u - mm) < 1e-9:
            return code
    return 4


def _store(name, default):
    s = _state()
    if not hasattr(s, "rhino_doc"):
        s.rhino_doc = {}
    return s.rhino_doc.setdefault(name, default)


def _put(name, value):
    _store(name, None)
    _state().rhino_doc[name] = value


def UnitSystem(unit_system=None, scale=False, in_model_units=True):
    """The drawing's unit system (Rhino's number: 4 millimeters, 5 centimeters, 6 meters, 10 inches, 11 feet).

    Setting the unit system isn't in Rodeo yet: it raises NotImplementedError (use the editor's units).
    """
    if unit_system is not None:
        raise NotImplementedError("UnitSystem: changing the unit system isn't in Rodeo yet (use the editor's units)")
    return _system()


def UnitSystemName(capitalize=False, singular=True, abbreviate=False, model_units=True):
    """The name of the drawing's unit system, as Rhino words it (for example "millimeters" or "mm")."""
    code = _system()
    name, forms = _SYSTEMS.get(code, _SYSTEMS[4])[0], _SYSTEMS.get(code, _SYSTEMS[4])[1]
    if abbreviate:
        word = forms[2]
    else:
        word = forms[0] if singular else forms[1]
    if capitalize:
        word = word[:1].upper() + word[1:]
    return word


def UnitScale(to_system, from_system=None):
    """How many of the to_system units go in one of from_system (the drawing's unit system when left out)."""
    src = _system() if from_system is None else int(from_system)
    dst = int(to_system)
    if src not in _MM_PER or dst not in _MM_PER:
        raise NotImplementedError("UnitScale: only millimeters, centimeters, meters, inches and feet are in Rodeo yet")
    return _MM_PER[src] / _MM_PER[dst]


def UnitAbsoluteTolerance(tolerance=None, in_model_units=True):
    """The absolute tolerance in drawing units: 0.01 for a millimetre drawing, 0.001 otherwise (or as set, for this run)."""
    if tolerance is not None:
        _put("abs_tol", float(tolerance))
        return None
    default = 0.01 if abs(float(_state().U) - 1.0) < 1e-9 else 0.001
    return _store("abs_tol", default)


def UnitAngleTolerance(angle_tolerance_degrees=None, in_model_units=True):
    """The angle tolerance in degrees (1 by default, or as set for this run)."""
    if angle_tolerance_degrees is not None:
        _put("angle_tol", float(angle_tolerance_degrees))
        return None
    return _store("angle_tol", 1.0)


def UnitRelativeTolerance(relative_tolerance=None, in_model_units=True):
    """The relative tolerance (0 by default, or as set for this run)."""
    if relative_tolerance is not None:
        _put("rel_tol", float(relative_tolerance))
        return None
    return _store("rel_tol", 0.0)


def DocumentModified(modified=None):
    """Sets, or with modified left out, gives the modified flag. Rodeo's own save state isn't read here: False by default."""
    if modified is None:
        return bool(_store("modified", False))
    _put("modified", bool(modified))
    return None


def IsDocumentModified():
    """True when the document has been marked modified (for this run)."""
    return bool(_store("modified", False))


def DocumentName():
    """The drawing's name: "" (Rodeo doesn't pass the file name to the script)."""
    return ""


def DocumentPath():
    """The drawing's path: "" (Rodeo doesn't pass the file path to the script)."""
    return ""


def Notes(newnotes=None):
    """The document's notes: the text, or with newnotes given, sets it and returns the new text (kept for this run)."""
    if newnotes is not None:
        _put("notes", str(newnotes))
        return str(newnotes)
    return _store("notes", "")


def EnableRedraw(enable=True):
    """Turns redrawing on or off, returning the previous setting. Rodeo redraws after the script, so nothing else changes."""
    previous = bool(_store("redraw", True))
    _put("redraw", bool(enable))
    return previous


def Redraw():
    """Redraws the views. Rodeo redraws after the script ends, so this does nothing."""
    return None
