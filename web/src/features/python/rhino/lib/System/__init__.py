"""The part of .NET's System namespace that Rhino scripts use: Guid, the value types, Math and the static helpers.

Drawing, Collections and IO are sub-packages. System.Windows.Forms is not here.
"""

import datetime as _dt
import math as _math
import uuid as _uuid


class Guid(str):
    """An id as text. Guid.Empty is the all-zero one, and Guid.NewGuid() makes a new random one."""

    @staticmethod
    def NewGuid():
        return Guid(str(_uuid.uuid4()))

    def ToString(self):
        return str(self)


Guid.Empty = Guid("00000000-0000-0000-0000-000000000000")


class Math(object):
    """System.Math: the constants and functions, with doubles in and out."""

    PI = _math.pi
    E = _math.e

    @staticmethod
    def Abs(v):
        return abs(float(v))

    @staticmethod
    def Sqrt(v):
        return _math.sqrt(v)

    @staticmethod
    def Sin(v):
        return _math.sin(v)

    @staticmethod
    def Cos(v):
        return _math.cos(v)

    @staticmethod
    def Tan(v):
        return _math.tan(v)

    @staticmethod
    def Atan2(y, x):
        return _math.atan2(y, x)

    @staticmethod
    def Round(v, digits=None):
        """Rounds half to even, as .NET's Math.Round does by default."""
        if digits is None:
            return float(round(v))
        return float(round(v, int(digits)))

    @staticmethod
    def Floor(v):
        return float(_math.floor(v))

    @staticmethod
    def Ceiling(v):
        return float(_math.ceil(v))

    @staticmethod
    def Max(a, b):
        return max(a, b)

    @staticmethod
    def Min(a, b):
        return min(a, b)

    @staticmethod
    def Pow(a, b):
        return float(a) ** float(b)


class Double(float):
    """System.Double: the limits, NaN and parsing. Plain floats are doubles."""

    MaxValue = 1.7976931348623157e308
    MinValue = -1.7976931348623157e308
    NaN = float("nan")
    PositiveInfinity = float("inf")
    NegativeInfinity = float("-inf")
    Epsilon = 5e-324

    @staticmethod
    def IsNaN(v):
        return _math.isnan(v)

    @staticmethod
    def IsInfinity(v):
        return _math.isinf(v)

    @staticmethod
    def IsPositiveInfinity(v):
        return _math.isinf(v) and v > 0

    @staticmethod
    def IsNegativeInfinity(v):
        return _math.isinf(v) and v < 0

    @staticmethod
    def Parse(text):
        """The number in the text; ValueError when the text isn't one (.NET's FormatException)."""
        return float(str(text).strip())

    @staticmethod
    def TryParse(text):
        """(True, value) when the text is a number, else (False, 0.0)."""
        try:
            return True, float(str(text).strip())
        except (TypeError, ValueError):
            return False, 0.0


class Int32(int):
    """System.Int32: the limits and parsing."""

    MaxValue = 2147483647
    MinValue = -2147483648

    @staticmethod
    def Parse(text):
        return int(str(text).strip())

    @staticmethod
    def TryParse(text):
        try:
            return True, int(str(text).strip())
        except (TypeError, ValueError):
            return False, 0


class String(object):
    """System.String: the static helpers. Strings are Python str."""

    @staticmethod
    def IsNullOrEmpty(text):
        return text is None or len(str(text)) == 0

    @staticmethod
    def Format(template, *items):
        """.NET's String.Format with {0}, {1} ... placeholders."""
        return str(template).format(*items)

    @staticmethod
    def Join(separator, items):
        return str(separator).join(str(i) for i in items)


class _TypedArray(object):
    """System.Array[T]: called with a sequence, gives a list of its items."""

    def __call__(self, items=()):
        return list(items)


class Array(object):
    """System.Array: CreateInstance makes a list of None, and Array[T](items) a list of the items."""

    @staticmethod
    def CreateInstance(item_type, length):
        return [None] * int(length)

    def __class_getitem__(cls, item):
        return _TypedArray()


class _ClassProperty(object):
    def __init__(self, fn):
        self._fn = fn

    def __get__(self, obj, cls=None):
        return self._fn(cls)


class DateTime(_dt.datetime):
    """System.DateTime, as a Python datetime. Now is the current local time."""

    Now = _ClassProperty(lambda cls: cls.now())
    UtcNow = _ClassProperty(lambda cls: cls.utcnow())
    Today = _ClassProperty(lambda cls: cls.now().replace(hour=0, minute=0, second=0, microsecond=0))


class Environment(object):
    """System.Environment: the line ending of the platform the script runs on (\\n here)."""

    NewLine = "\n"


from . import Collections, Drawing, IO  # noqa: E402
