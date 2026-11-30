"""Eto.Drawing: Size, Point, Padding, Color, Colors, Font and the system colours and font.

Colours are floats from 0 to 1, as Eto takes them. Sizes and points are numbers in pixels.
"""


class Size(object):
    """A width and a height."""

    def __init__(self, width, height=None):
        if height is None and isinstance(width, Size):
            width, height = width.Width, width.Height
        self.Width = width
        self.Height = height if height is not None else width

    def __eq__(self, other):
        return isinstance(other, Size) and (self.Width, self.Height) == (other.Width, other.Height)

    def __repr__(self):
        return "Size(%s, %s)" % (self.Width, self.Height)


class Point(object):
    """An x and a y."""

    def __init__(self, x, y=None):
        if y is None and isinstance(x, Point):
            x, y = x.X, x.Y
        self.X = x
        self.Y = y if y is not None else x

    def __eq__(self, other):
        return isinstance(other, Point) and (self.X, self.Y) == (other.X, other.Y)

    def __repr__(self):
        return "Point(%s, %s)" % (self.X, self.Y)


class Padding(object):
    """The space round a control: Padding(all), Padding(horizontal, vertical) or Padding(left, top, right, bottom)."""

    def __init__(self, *args):
        if len(args) == 1:
            left = top = right = bottom = args[0]
        elif len(args) == 2:
            left = right = args[0]
            top = bottom = args[1]
        elif len(args) == 4:
            left, top, right, bottom = args
        elif not args:
            left = top = right = bottom = 0
        else:
            raise TypeError("Padding takes 1, 2 or 4 numbers")
        self.Left, self.Top, self.Right, self.Bottom = left, top, right, bottom

    @property
    def Horizontal(self):
        return self.Left + self.Right

    @property
    def Vertical(self):
        return self.Top + self.Bottom


class Color(object):
    """A colour: red, green, blue and alpha, each a float from 0 to 1."""

    def __init__(self, red, green=None, blue=None, alpha=1.0):
        if green is None and isinstance(red, str):
            hexed = red.lstrip("#")
            red, green, blue = (int(hexed[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
        elif green is None:
            red, green, blue = red, red, red
        self.R, self.G, self.B, self.A = float(red), float(green), float(blue), float(alpha)

    @property
    def Red(self):
        return self.R

    @property
    def Green(self):
        return self.G

    @property
    def Blue(self):
        return self.B

    @property
    def Alpha(self):
        return self.A

    def ToHex(self):
        return "#%02x%02x%02x" % tuple(int(round(v * 255)) for v in (self.R, self.G, self.B))

    def __eq__(self, other):
        return isinstance(other, Color) and (self.R, self.G, self.B, self.A) == (other.R, other.G, other.B, other.A)

    def __repr__(self):
        return "Color(%s, %s, %s, %s)" % (self.R, self.G, self.B, self.A)


class Colors(object):
    """The named colours Rhino scripts use."""

    Black = Color(0, 0, 0)
    White = Color(1, 1, 1)
    Red = Color(1, 0, 0)
    Green = Color(0, 1, 0)
    Blue = Color(0, 0, 1)
    Yellow = Color(1, 1, 0)
    Gray = Color(0.5, 0.5, 0.5)
    LightGray = Color(0.75, 0.75, 0.75)
    DarkGray = Color(0.25, 0.25, 0.25)
    Orange = Color(1, 0.647, 0)
    Transparent = Color(0, 0, 0, 0)


class Font(object):
    """A font family, size in points, and style: the sizes are kept; Rodeo draws controls in the editor's font."""

    def __init__(self, family=None, size=None, style=None):
        self.Family = family
        self.Size = size
        self.Style = style


class SystemFont(object):
    """The system's default font: a small body size, as the editor's controls use."""

    def __new__(cls, *args, **kwargs):
        return Font("system", 10.0, None)


class SystemColors(object):
    """The system colours: the editor's control colours are its own, these are the usual defaults."""

    ControlBackground = Color(0.96, 0.96, 0.96)
    ControlText = Color(0, 0, 0)
    ControlBorder = Color(0.7, 0.7, 0.7)
    ContrastBackground = Color(1, 1, 1)
    DisabledText = Color(0.5, 0.5, 0.5)

    @staticmethod
    def Highlight():
        return Color(0.2, 0.45, 0.95)


__all__ = ["Color", "Colors", "Font", "Padding", "Point", "Size", "SystemColors", "SystemFont"]
