"""Interval: the range between two numbers (T0 may be bigger than T1, which is a reversed interval)."""

from ._base import UNSET, Const, fmt, is_valid_double


class Interval(object):
    """A range from T0 to T1. Min and Max are the ends in order; Length is T1 - T0 (negative when reversed)."""

    def __init__(self, *args):
        if not args:
            self.T0, self.T1 = 0.0, 0.0
        elif len(args) == 1:
            other = args[0]
            self.T0, self.T1 = float(other.T0), float(other.T1)
        elif len(args) == 2:
            self.T0, self.T1 = float(args[0]), float(args[1])
        else:
            raise TypeError("Interval takes (t0, t1) or an interval")

    Unset = Const(lambda: Interval(UNSET, UNSET))

    @property
    def Min(self):
        return min(self.T0, self.T1)

    @property
    def Max(self):
        return max(self.T0, self.T1)

    @property
    def Mid(self):
        return (self.T0 + self.T1) / 2.0

    @property
    def Length(self):
        return self.T1 - self.T0

    @property
    def IsIncreasing(self):
        return self.T1 > self.T0

    @property
    def IsDecreasing(self):
        return self.T1 < self.T0

    @property
    def IsValid(self):
        return is_valid_double(self.T0) and is_valid_double(self.T1)

    def ParameterAt(self, t):
        """The value at t, where t = 0 is T0 and t = 1 is T1 (t outside 0 to 1 goes past the ends)."""
        return self.T0 + t * (self.T1 - self.T0)

    def NormalizedParameterAt(self, value):
        """The t at which ParameterAt gives this value: (value - T0) / (T1 - T0)."""
        return (value - self.T0) / (self.T1 - self.T0)

    def IncludesParameter(self, t, strict=False):
        """True when t is inside the interval (strictly inside, not on an end, when strict is True)."""
        if strict:
            return self.Min < t < self.Max
        return self.Min <= t <= self.Max

    def Reverse(self):
        """Swaps T0 and T1 in place, so the interval runs the other way."""
        self.T0, self.T1 = self.T1, self.T0

    def Swap(self):
        """Puts the smaller end first in place: afterwards T0 is the Min and T1 the Max."""
        self.T0, self.T1 = self.Min, self.Max

    @staticmethod
    def FromUnion(a, b):
        """The smallest interval that holds both intervals."""
        return Interval(min(a.Min, b.Min), max(a.Max, b.Max))

    @staticmethod
    def FromIntersection(a, b):
        """(True, the overlap) when the two intervals overlap, else (False, an empty interval at 0)."""
        lo, hi = max(a.Min, b.Min), min(a.Max, b.Max)
        if lo <= hi:
            return True, Interval(lo, hi)
        return False, Interval(0.0, 0.0)

    def __eq__(self, other):
        return isinstance(other, Interval) and (self.T0, self.T1) == (other.T0, other.T1)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((self.T0, self.T1))

    def __iter__(self):
        return iter((self.T0, self.T1))

    def __getitem__(self, i):
        return (self.T0, self.T1)[i]

    def __repr__(self):
        return "%s,%s" % (fmt(self.T0), fmt(self.T1))

    def ToString(self):
        return repr(self)
