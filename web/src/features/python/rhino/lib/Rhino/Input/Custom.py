"""Rhino.Input.Custom: the builder classes a script sets up and then asks with Get().

GetPoint, GetObject, GetString, GetOption, GetNumber, GetInteger and the option classes (OptionToggle,
OptionInteger, OptionDouble). Each asks the person through rhinoscriptsyntax.userinterface, so the
question and its answer are the same as the rs function's. DynamicDraw handlers are accepted (with +=)
and never called. Not written yet: PickContext, GetLine, GetPolyline, GetMultipleObjects-style options
on GetObject (only the filter, preselect and the picks are used).
"""

import rhinoscriptsyntax.userinterface as _ui

from Rhino.Commands import Result as _Result
from Rhino.DocObjects import ObjRef as _ObjRef
from Rhino.Input import GetResult as _G


class _Event(object):
    """An event a script adds handlers to with +=. The handlers are kept and never called."""

    def __init__(self):
        self.handlers = []

    def __iadd__(self, handler):
        self.handlers.append(handler)
        return self

    def __isub__(self, handler):
        if handler in self.handlers:
            self.handlers.remove(handler)
        return self


class CommandLineOption(object):
    """The option picked: its name and its index in the options added."""

    def __init__(self, name, index):
        self.EnglishName = name
        self.LocalizedName = name
        self.CurrentListOptionIndex = index


class OptionToggle(object):
    """An on/off option: CurrentValue is the state; picking the option flips it."""

    def __init__(self, initialValue, offValue, onValue):
        self.CurrentValue = bool(initialValue)
        self.OffValue = str(offValue)
        self.OnValue = str(onValue)


class OptionInteger(object):
    """A whole-number option: CurrentValue, asked for when the option is picked."""

    def __init__(self, initialValue, lowerLimit=None, upperLimit=None):
        self.CurrentValue = int(initialValue)
        self.LowerLimit = lowerLimit
        self.UpperLimit = upperLimit


class OptionDouble(object):
    """A number option: CurrentValue, asked for when the option is picked."""

    def __init__(self, initialValue, lowerLimit=None, upperLimit=None):
        self.CurrentValue = float(initialValue)
        self.LowerLimit = lowerLimit
        self.UpperLimit = upperLimit


class _Builder(object):
    """The part every builder shares: prompt, accept-nothing, the result of the last Get()."""

    def __init__(self):
        self._prompt = "Pick"
        self._accept_nothing = False
        self._result = None

    def SetCommandPrompt(self, prompt):
        self._prompt = str(prompt)

    def AcceptNothing(self, accept):
        self._accept_nothing = bool(accept)

    def CommandResult(self):
        """Success when the last Get() gave a value, Cancel after a cancel, else Nothing."""
        if self._result == _G.Cancel:
            return _Result.Cancel
        if self._result in (None, _G.Nothing):
            return _Result.Nothing
        return _Result.Success

    def Dispose(self):
        pass


class GetPoint(_Builder):
    """A point to pick. SetBasePoint gives a base for the rubber band and for a constraint; AddOption adds words."""

    def __init__(self):
        _Builder.__init__(self)
        self._base = None
        self._options = []
        self._point = None
        self._option = None
        self.DynamicDraw = _Event()

    def SetBasePoint(self, point, dynamic=False):
        from rhinoscriptsyntax import _core as _c
        self._base = _c.pt(point)

    def DrawLineFromPoint(self, point, show=False):
        self.SetBasePoint(point)

    def EnableDrawLineFromPoint(self, enable):
        """The rubber band is always drawn from the base point when one is set: nothing to switch."""
        return None

    def AddOption(self, name):
        self._options.append(str(name))

    def Get(self):
        """Asks for the point. Returns a GetResult: Point, Option, Nothing or Cancel."""
        while True:
            got = _ui._pick_point(self._prompt, self._base, self._options)
            if got is None:
                self._result = _G.Cancel
                return _G.Cancel
            kind, value = got
            if kind == "point":
                self._point, self._option = value, None
                self._result = _G.Point
                return _G.Point
            if kind == "option":
                self._option, self._point = value, None
                self._result = _G.Option
                return _G.Option
            if kind == "enter" and not self._accept_nothing:
                continue
            self._result = _G.Nothing
            return _G.Nothing

    def Point(self):
        """The point picked (Point3d when Rhino.Geometry has one)."""
        return _ui._point(self._point) if self._point is not None else None

    def Option(self):
        """The option picked, as CommandLineOption, or None."""
        if self._option is None:
            return None
        return CommandLineOption(self._option, self._options.index(self._option))


class GetObject(_Builder):
    """Objects to pick. GeometryFilter takes Rhino's object-type bits; Get() asks for one, GetMultiple() for several."""

    def __init__(self):
        _Builder.__init__(self)
        self._filter = 0
        self._preselect = False
        self._select = False
        self._objects = []
        self.DynamicDraw = _Event()

    @property
    def GeometryFilter(self):
        return self._filter

    @GeometryFilter.setter
    def GeometryFilter(self, value):
        self._filter = int(value)

    def EnablePreSelect(self, enable, ignoreIfNone=True):
        self._preselect = bool(enable)

    def EnablePostSelect(self, enable):
        self._select = bool(enable)

    def Get(self):
        """Asks for one object. Returns Object, Nothing or Cancel."""
        got = _ui._pick_object(self._prompt, self._filter, self._preselect, None, False)
        if got is None:
            self._result = _G.Cancel
            return _G.Cancel
        oid, _pre, point = got
        self._objects = [(oid, point)]
        self._result = _G.Object
        return _G.Object

    def GetMultiple(self, minimumNumber=1, maximumNumber=0):
        """Asks for several objects, ended with Enter. Returns Object, Nothing or Cancel."""
        ids = _ui.GetObjects(self._prompt, self._filter, True, self._preselect, False, None, minimumNumber, maximumNumber)
        if ids is None:
            self._result = _G.Cancel
            return _G.Cancel
        self._objects = [(i, None) for i in ids]
        self._result = _G.Object if ids else _G.Nothing
        return self._result

    @property
    def ObjectCount(self):
        return len(self._objects)

    def Object(self, index):
        """The reference to the object at index."""
        oid, point = self._objects[index]
        return _ObjRef(oid, _ui._point(point) if point is not None else None)


class GetString(_Builder):
    """Text to type, with optional words (AddOption). Get() asks; String() gives the text."""

    def __init__(self):
        _Builder.__init__(self)
        self._default = None
        self._options = []
        self._text = None
        self._option = None

    @property
    def DefaultString(self):
        return self._default

    @DefaultString.setter
    def DefaultString(self, value):
        self._default = None if value is None else str(value)

    def AddOption(self, name):
        self._options.append(str(name))

    def Get(self):
        """Asks for the text. Returns String, Option, Nothing or Cancel."""
        got = _ui._ask("RhinoGetString", {"prompt": self._prompt, "default": self._default,
                                          "options": list(self._options)})
        if got is None:
            self._result = _G.Cancel
            return _G.Cancel
        if "option" in got:
            self._option, self._text = got["option"], None
            self._result = _G.Option
            return _G.Option
        text = got.get("text", "")
        if text == "" and not self._accept_nothing:
            self._result = _G.Nothing
            return _G.Nothing
        self._text, self._option = text, None
        self._result = _G.String
        return _G.String

    def String(self):
        return self._text

    def Option(self):
        if self._option is None:
            return None
        return CommandLineOption(self._option, self._options.index(self._option))


class GetOption(_Builder):
    """A set of words to pick from. Options added with AddOptionToggle, AddOptionInteger or AddOptionDouble
    change their value when picked (a number is asked for); Get() returns Option for them."""

    def __init__(self):
        _Builder.__init__(self)
        self._names = []
        self._values = {}
        self._option = None

    def AddOption(self, name):
        self._names.append(str(name))

    def AddOptionToggle(self, name, toggle):
        self._names.append(str(name))
        self._values[str(name)] = toggle

    def AddOptionInteger(self, name, integer):
        self._names.append(str(name))
        self._values[str(name)] = integer

    def AddOptionDouble(self, name, double):
        self._names.append(str(name))
        self._values[str(name)] = double

    def Get(self):
        """Asks for one of the words. Returns Option, Nothing or Cancel."""
        got = _ui._ask("RhinoGetString", {"prompt": self._prompt, "default": None, "options": list(self._names)})
        if got is None:
            self._result = _G.Cancel
            return _G.Cancel
        if "option" not in got:
            self._result = _G.Nothing
            return _G.Nothing
        name = got["option"]
        self._option = name
        value = self._values.get(name)
        if isinstance(value, OptionToggle):
            value.CurrentValue = not value.CurrentValue
        elif isinstance(value, OptionInteger):
            v = _ui.GetInteger(name, value.CurrentValue, value.LowerLimit, value.UpperLimit)
            if v is not None:
                value.CurrentValue = v
        elif isinstance(value, OptionDouble):
            v = _ui.GetReal(name, value.CurrentValue, value.LowerLimit, value.UpperLimit)
            if v is not None:
                value.CurrentValue = v
        self._result = _G.Option
        return _G.Option

    def Option(self):
        if self._option is None:
            return None
        return CommandLineOption(self._option, self._names.index(self._option))


class GetNumber(_Builder):
    """A number to type. SetDefaultNumber, SetLowerLimit and SetUpperLimit set it up; Get() asks; Number() gives it."""

    def __init__(self):
        _Builder.__init__(self)
        self._default = None
        self._lower = None
        self._upper = None
        self._value = None

    def SetDefaultNumber(self, value):
        self._default = float(value)

    def SetLowerLimit(self, value, strictlyLessThan=False):
        self._lower = float(value)

    def SetUpperLimit(self, value, strictlyGreaterThan=False):
        self._upper = float(value)

    def Get(self):
        v = _ui.GetReal(self._prompt, self._default, self._lower, self._upper)
        if v is None:
            self._result = _G.Cancel
            return _G.Cancel
        self._value = v
        self._result = _G.Number
        return _G.Number

    def Number(self):
        return self._value


class GetInteger(GetNumber):
    """A whole number to type. Get() asks; Number() gives it."""

    def SetDefaultInteger(self, value):
        self._default = int(value)

    def SetLowerLimit(self, value, strictlyLessThan=False):
        self._lower = int(value)

    def SetUpperLimit(self, value, strictlyGreaterThan=False):
        self._upper = int(value)

    def Get(self):
        v = _ui.GetInteger(self._prompt, self._default, self._lower, self._upper)
        if v is None:
            self._result = _G.Cancel
            return _G.Cancel
        self._value = v
        self._result = _G.Number
        return _G.Number

    def Integer(self):
        return self._value
