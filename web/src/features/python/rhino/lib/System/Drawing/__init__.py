"""System.Drawing: Color (with its named colours), and the plain value types Point, PointF, Size and Rectangle."""

# The named colours of .NET's Color (the CSS colour names), as name and 6-digit hex. Transparent is added below.
_NAMED = """
AliceBlue F0F8FF AntiqueWhite FAEBD7 Aqua 00FFFF Aquamarine 7FFFD4 Azure F0FFFF Beige F5F5DC Bisque FFE4C4
Black 000000 BlanchedAlmond FFEBCD Blue 0000FF BlueViolet 8A2BE2 Brown A52A2A BurlyWood DEB887 CadetBlue 5F9EA0
Chartreuse 7FFF00 Chocolate D2691E Coral FF7F50 CornflowerBlue 6495ED Cornsilk FFF8DC Crimson DC143C Cyan 00FFFF
DarkBlue 00008B DarkCyan 008B8B DarkGoldenrod B8860B DarkGray A9A9A9 DarkGreen 006400 DarkKhaki BDB76B
DarkMagenta 8B008B DarkOliveGreen 556B2F DarkOrange FF8C00 DarkOrchid 9932CC DarkRed 8B0000 DarkSalmon E9967A
DarkSeaGreen 8FBC8F DarkSlateBlue 483D8B DarkSlateGray 2F4F4F DarkTurquoise 00CED1 DarkViolet 9400D3
DeepPink FF1493 DeepSkyBlue 00BFFF DimGray 696969 DodgerBlue 1E90FF Firebrick B22222 FloralWhite FFFAF0
ForestGreen 228B22 Fuchsia FF00FF Gainsboro DCDCDC GhostWhite F8F8FF Gold FFD700 Goldenrod DAA520 Gray 808080
Green 008000 GreenYellow ADFF2F Honeydew F0FFF0 HotPink FF69B4 IndianRed CD5C5C Indigo 4B0082 Ivory FFFFF0
Khaki F0E68C Lavender E6E6FA LavenderBlush FFF0F5 LawnGreen 7CFC00 LemonChiffon FFFACD LightBlue ADD8E6
LightCoral F08080 LightCyan E0FFFF LightGoldenrodYellow FAFAD2 LightGray D3D3D3 LightGreen 90EE90 LightPink FFB6C1
LightSalmon FFA07A LightSeaGreen 20B2AA LightSkyBlue 87CEFA LightSlateGray 778899 LightSteelBlue B0C4DE
LightYellow FFFFE0 Lime 00FF00 LimeGreen 32CD32 Linen FAF0E6 Magenta FF00FF Maroon 800000 MediumAquamarine 66CDAA
MediumBlue 0000CD MediumOrchid BA55D3 MediumPurple 9370DB MediumSeaGreen 3CB371 MediumSlateBlue 7B68EE
MediumSpringGreen 00FA9A MediumTurquoise 48D1CC MediumVioletRed C71585 MidnightBlue 191970 MintCream F5FFFA
MistyRose FFE4E1 Moccasin FFE4B5 NavajoWhite FFDEAD Navy 000080 OldLace FDF5E6 Olive 808000 OliveDrab 6B8E23
Orange FFA500 OrangeRed FF4500 Orchid DA70D6 PaleGoldenrod EEE8AA PaleGreen 98FB98 PaleTurquoise AFEEEE
PaleVioletRed DB7093 PapayaWhip FFEFD5 PeachPuff FFDAB9 Peru CD853F Pink FFC0CB Plum DDA0DD PowderBlue B0E0E6
Purple 800080 Red FF0000 RosyBrown BC8F8F RoyalBlue 4169E1 SaddleBrown 8B4513 Salmon FA8072 SandyBrown F4A460
SeaGreen 2E8B57 SeaShell FFF5EE Sienna A0522D Silver C0C0C0 SkyBlue 87CEEB SlateBlue 6A5ACD SlateGray 708090
Snow FFFAFA SpringGreen 00FF7F SteelBlue 4682B4 Tan D2B48C Teal 008080 Thistle D8BFD8 Tomato FF6347
Turquoise 40E0D0 Violet EE82EE Wheat F5DEB3 White FFFFFF WhiteSmoke F5F5F5 Yellow FFFF00 YellowGreen 9ACD32
""".split()

_BY_LOWER = {}
for _i in range(0, len(_NAMED), 2):
    _BY_LOWER[_NAMED[_i].lower()] = (_NAMED[_i], int(_NAMED[_i + 1], 16))


def _signed32(v):
    return v - (1 << 32) if v >= (1 << 31) else v


class Color(object):
    """A colour with alpha (A), red (R), green (G) and blue (B), each 0 to 255. Name is the colour's name, or its hex
    ARGB for a colour made from numbers. Color.Empty is the empty colour (IsEmpty is True for it)."""

    __slots__ = ("A", "R", "G", "B", "_name", "_empty")

    def __init__(self, a, r, g, b, name=None, empty=False):
        for v in (a, r, g, b):
            if not 0 <= v <= 255:
                raise ValueError("a colour channel is 0 to 255, not %r" % (v,))
        self.A, self.R, self.G, self.B = a, r, g, b
        self._name = name
        self._empty = empty

    @staticmethod
    def FromArgb(*args):
        """FromArgb(r, g, b) with alpha 255, or FromArgb(a, r, g, b) as a packed number or four channels."""
        if len(args) == 1:
            v = int(args[0]) & 0xFFFFFFFF
            return Color((v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255)
        if len(args) == 2:
            return Color((int(args[0]) >> 24) & 255, (int(args[0]) >> 16) & 255, (int(args[0]) >> 8) & 255,
                         int(args[0]) & 255)
        if len(args) == 3:
            return Color(255, *[int(v) for v in args])
        if len(args) == 4:
            return Color(*[int(v) for v in args])
        raise TypeError("FromArgb takes r, g, b or a, r, g, b")

    @staticmethod
    def FromName(name):
        """The named colour (case does not matter). An unknown name gives a colour with that name and no alpha."""
        hit = _BY_LOWER.get(str(name).lower())
        if hit is None:
            if str(name).lower() == "transparent":
                return Color(0, 255, 255, 255, "Transparent")
            return Color(0, 0, 0, 0, str(name))
        v = hit[1]
        return Color(255, (v >> 16) & 255, (v >> 8) & 255, v & 255, hit[0])

    @staticmethod
    def FromKnownColor(name):
        """As FromName, but an unknown name is an error (ValueError)."""
        key = str(name).lower()
        if key != "transparent" and key not in _BY_LOWER:
            raise ValueError("%r is not a known colour" % (name,))
        return Color.FromName(name)

    @property
    def IsEmpty(self):
        return self._empty

    @property
    def Name(self):
        if self._name is not None:
            return self._name
        return "%02x%02x%02x%02x" % (self.A, self.R, self.G, self.B)

    def ToArgb(self):
        """The colour packed as one signed 32-bit number, alpha in the top byte."""
        return _signed32((self.A << 24) | (self.R << 16) | (self.G << 8) | self.B)

    def __eq__(self, other):
        return isinstance(other, Color) and (self.A, self.R, self.G, self.B) == (other.A, other.R, other.G, other.B)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((self.A, self.R, self.G, self.B))

    def __repr__(self):
        if self._empty:
            return "Color [Empty]"
        return "Color [%s]" % (self.Name if self._name is not None else "A=%d, R=%d, G=%d, B=%d" % (self.A, self.R, self.G, self.B))


Color.Empty = Color(0, 0, 0, 0, empty=True)
Color.Transparent = Color.FromName("Transparent")
for _nm, _v in _BY_LOWER.values():
    setattr(Color, _nm, Color.FromName(_nm))


class Point(object):
    """A point of whole numbers (X, Y). IsEmpty is True at (0, 0)."""

    def __init__(self, x=0, y=0):
        self.X, self.Y = int(x), int(y)

    @property
    def IsEmpty(self):
        return self.X == 0 and self.Y == 0

    def __eq__(self, other):
        return type(other) is type(self) and (self.X, self.Y) == (other.X, other.Y)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((type(self).__name__, self.X, self.Y))

    def __repr__(self):
        return "{X=%s,Y=%s}" % (self.X, self.Y)


class PointF(Point):
    """A point of real numbers (X, Y)."""

    def __init__(self, x=0.0, y=0.0):
        self.X, self.Y = float(x), float(y)


class Size(object):
    """A width and a height (Width, Height)."""

    def __init__(self, width=0, height=0):
        self.Width, self.Height = int(width), int(height)

    @property
    def IsEmpty(self):
        return self.Width == 0 and self.Height == 0

    def __eq__(self, other):
        return isinstance(other, Size) and (self.Width, self.Height) == (other.Width, other.Height)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((self.Width, self.Height))

    def __repr__(self):
        return "{Width=%s, Height=%s}" % (self.Width, self.Height)


class Rectangle(object):
    """A rectangle from X, Y with a Width and a Height. Right and Bottom are the edges just outside it."""

    def __init__(self, x=0, y=0, width=0, height=0):
        self.X, self.Y, self.Width, self.Height = int(x), int(y), int(width), int(height)

    @property
    def Left(self):
        return self.X

    @property
    def Top(self):
        return self.Y

    @property
    def Right(self):
        return self.X + self.Width

    @property
    def Bottom(self):
        return self.Y + self.Height

    @property
    def IsEmpty(self):
        return self.Width <= 0 or self.Height <= 0

    def Contains(self, x, y=None):
        """True when the point is inside: at or past the left and top edges, before the right and bottom ones."""
        if y is None:
            x, y = x.X, x.Y
        return self.X <= x < self.Right and self.Y <= y < self.Bottom

    def __eq__(self, other):
        return isinstance(other, Rectangle) and (self.X, self.Y, self.Width, self.Height) == (other.X, other.Y, other.Width, other.Height)

    def __ne__(self, other):
        return not self.__eq__(other)

    def __hash__(self):
        return hash((self.X, self.Y, self.Width, self.Height))

    def __repr__(self):
        return "{X=%s,Y=%s,Width=%s,Height=%s}" % (self.X, self.Y, self.Width, self.Height)
