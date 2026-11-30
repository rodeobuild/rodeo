"""RhinoMath (angles, tolerances, unit scales) and UnitSystem (the unit numbers Rhino uses)."""

import math as _math

from .Geometry._base import DEFAULT_ANGLE_TOL, SQRT_EPSILON, UNSET, ZERO_TOL, is_valid_double


class UnitSystem(object):
    """The unit numbers of Rhino's UnitSystem. None is 0 (a Python keyword, so it is read as getattr(UnitSystem, 'None'))."""

    Microns = 1
    Millimeters = 2
    Centimeters = 3
    Meters = 4
    Kilometers = 5
    Microinches = 6
    Mils = 7
    Inches = 8
    Feet = 9
    Miles = 10


setattr(UnitSystem, "None", 0)

# how many millimetres one unit of each system is
_MM_PER_UNIT = {
    1: 0.001,
    2: 1.0,
    3: 10.0,
    4: 1000.0,
    5: 1000000.0,
    6: 0.0000254,
    7: 0.0254,
    8: 25.4,
    9: 304.8,
    10: 1609344.0,
}


class RhinoMath(object):
    """Rhino's numeric helpers and constants."""

    ZeroTolerance = ZERO_TOL
    SqrtEpsilon = SQRT_EPSILON
    DefaultAngleTolerance = DEFAULT_ANGLE_TOL
    UnsetValue = UNSET

    @staticmethod
    def ToRadians(degrees):
        return _math.radians(degrees)

    @staticmethod
    def ToDegrees(radians):
        return _math.degrees(radians)

    @staticmethod
    def EpsilonEquals(a, b, epsilon):
        """True when a and b are within epsilon of each other."""
        return abs(a - b) <= epsilon

    @staticmethod
    def Clamp(value, minimum, maximum):
        if value < minimum:
            return minimum
        if value > maximum:
            return maximum
        return value

    @staticmethod
    def IsValidDouble(value):
        return is_valid_double(value)

    @staticmethod
    def UnitScale(from_system, to_system):
        """The factor that turns a length in from_system into one in to_system. 1.0 when either is None (unitless)."""
        if from_system == 0 or to_system == 0:
            return 1.0
        if from_system not in _MM_PER_UNIT or to_system not in _MM_PER_UNIT:
            raise ValueError("RhinoMath.UnitScale: unit system %r is not one this build knows" % (to_system,))
        return _MM_PER_UNIT[from_system] / _MM_PER_UNIT[to_system]
