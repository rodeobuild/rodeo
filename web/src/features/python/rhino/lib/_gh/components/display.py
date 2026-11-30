"""Preview and display components: what a definition shows. They return nothing (Show returns its geometry
too). Each one records what to draw in PREVIEW; bake.py empties it with begin() before a solve and draws it
after. The records:

  {"kind": "geometry", "value": v, "colour": Colour or None}       Custom Preview, Show
  {"kind": "points", "points": [Point3d], "colours": [Colour], "size": n}   Point List, Cloud Display, Dot Display
  {"kind": "vector", "anchor": Point3d, "vector": Vector3d, "colour": Colour or None}   Vector Display (Ex)
  {"kind": "text", "point": Point3d, "text": str, "colour": Colour or None, "height": n or None}   Text Tag (3D)

Colours are the evaluator's Colour (convert.Colour, ARGB parts 0 to 255): the same value a Colour Swatch gives,
so the colour components wire into these.

Built here: the colour components (Colour RGB, Colour ARGB, Colour HSL, Split ARGB, Split AHSV, Gradient, Create
Material) and the displays above. Left out: Symbol Display and Legend (they draw symbols and a legend block, not
built), Blend Colours (no corpus definition uses it and its ports are not known here).
"""

import colorsys as _colorsys

from . import P, component
from ..convert import Colour

PREVIEW = []

# the components that record their own drawing: bake.py does not draw their outputs a second time
RECORDS = ("Custom Preview", "Show", "Point List", "Cloud Display", "Dot Display", "Vector Display",
           "Vector Display Ex", "Text Tag", "Text Tag 3D")


def begin():
    """Empties the preview record. bake.py calls it before each solve."""
    del PREVIEW[:]


def _channel(v):
    return max(0, min(255, int(round(float(v)))))


def _unit(v):
    return max(0.0, min(1.0, float(v)))


def _argb(a, r, g, b):
    return Colour(_channel(a), _channel(r), _channel(g), _channel(b))


def _record(**fields):
    PREVIEW.append(fields)


# ---- previews ----------------------------------------------------------------------------------------------

@component("Custom Preview", inputs=[P("Geometry", "item"), P("Shader", "item", optional=True)], outputs=[],
           names=("Custom Preview",), ctx=True)
def custom_preview(ctx, geometry, shader):
    if geometry is None:
        return None
    colour = shader if isinstance(shader, Colour) else None
    _record(kind="geometry", value=geometry, colour=colour)
    return None


@component("Show", inputs=[P("Geometry", "item")], outputs=["Geometry"], names=("Show",), ctx=True)
def show(ctx, geometry):
    if geometry is not None:
        _record(kind="geometry", value=geometry, colour=None)
    return geometry


@component("Point List", inputs=[P("Points", "list", hint="point"), P("Size", "item", hint="number", optional=True)],
           outputs=[], names=("Point List",), ctx=True)
def point_list(ctx, points, size):
    if points:
        _record(kind="points", points=list(points), colours=[], size=size)
    return None


@component("Cloud Display", inputs=[P("Points", "list", hint="point"), P("Colours", "list", hint="colour", optional=True),
                                     P("Size", "item", hint="number", optional=True)],
           outputs=[], names=("Cloud Display",), ctx=True)
def cloud_display(ctx, points, colours, size):
    if points:
        _record(kind="points", points=list(points), colours=list(colours or []), size=size)
    return None


@component("Dot Display", inputs=[P("Point", "item", hint="point"), P("Colour", "item", hint="colour", optional=True),
                                   P("Size", "item", hint="number", optional=True)],
           outputs=[], names=("Dot Display",), ctx=True)
def dot_display(ctx, point, colour, size):
    if point is not None:
        _record(kind="points", points=[point], colours=[colour] if colour is not None else [], size=size)
    return None


@component("Vector Display", inputs=[P("Anchor", "item", hint="point"), P("Vector", "item", hint="vector")],
           outputs=[], names=("Vector Display",), ctx=True)
def vector_display(ctx, anchor, vector):
    if anchor is not None and vector is not None:
        _record(kind="vector", anchor=anchor, vector=vector, colour=None)
    return None


@component("Vector Display Ex", inputs=[P("Position", "item", hint="point"), P("Vector", "item", hint="vector"),
                                        P("Colour", "item", hint="colour", optional=True),
                                        P("Width", "item", hint="number", optional=True)],
           outputs=[], names=("Vector Display Ex",), ctx=True)
def vector_display_ex(ctx, position, vector, colour, width):
    if position is not None and vector is not None:
        _record(kind="vector", anchor=position, vector=vector, colour=colour)
    return None


@component("Text Tag", inputs=[P("Location", "item", hint="point"), P("Text", "item", hint="text"),
                               P("Colour", "item", hint="colour", optional=True)],
           outputs=[], names=("Text Tag",), ctx=True)
def text_tag(ctx, location, text, colour):
    if location is not None and text is not None:
        _record(kind="text", point=location, text=str(text), colour=colour, height=None)
    return None


@component("Text Tag 3D", inputs=[P("Location", "item", hint="point"), P("Text", "item", hint="text"),
                                  P("Size", "item", hint="number", optional=True),
                                  P("Colour", "item", hint="colour", optional=True),
                                  P("Justification", "item", optional=True)],
           outputs=[], names=("Text Tag 3D",), ctx=True)
def text_tag_3d(ctx, location, text, size, colour, justification):
    if location is not None and text is not None:
        _record(kind="text", point=location, text=str(text), colour=colour,
                height=float(size) if size is not None else None)
    return None


# ---- colours -----------------------------------------------------------------------------------------------

@component("Colour RGB", inputs=[P("A", "item", hint="number", default=255.0),
                                 P("R", "item", hint="number", default=0.0),
                                 P("G", "item", hint="number", default=0.0),
                                 P("B", "item", hint="number", default=0.0)],
           outputs=["Colour"], names=("Colour RGB", "Colour RGB (f)"))
def colour_rgb(a, r, g, b):
    return _argb(a, r, g, b)


@component("Colour ARGB", inputs=[P("A", "item", hint="number", default=255.0),
                                  P("R", "item", hint="number", default=0.0),
                                  P("G", "item", hint="number", default=0.0),
                                  P("B", "item", hint="number", default=0.0)],
           outputs=["Colour"], names=("Colour ARGB",))
def colour_argb(a, r, g, b):
    return _argb(a, r, g, b)


@component("Colour HSL", inputs=[P("A", "item", hint="number", default=255.0),
                                 P("H", "item", hint="number", default=0.0),
                                 P("S", "item", hint="number", default=0.0),
                                 P("L", "item", hint="number", default=0.0)],
           outputs=["Colour"], names=("Colour HSL",))
def colour_hsl(a, h, s, l):
    """Hue, saturation and lightness are 0 to 1 (Grasshopper's HSL), alpha 0 to 255."""
    r, g, b = _colorsys.hls_to_rgb(_unit(h), _unit(l), _unit(s))
    return _argb(a, round(r * 255), round(g * 255), round(b * 255))


@component("Split ARGB", inputs=[P("Colour", "item", hint="colour")], outputs=["A", "R", "G", "B"],
           names=("Split ARGB",))
def split_argb(c):
    return (c.A, c.R, c.G, c.B)


@component("Split AHSV", inputs=[P("Colour", "item", hint="colour")], outputs=["A", "H", "S", "V"],
           names=("Split AHSV",))
def split_ahsv(c):
    h, s, v = _colorsys.rgb_to_hsv(c.R / 255.0, c.G / 255.0, c.B / 255.0)
    return (c.A, h, s, v)


@component("Gradient", inputs=[P("Lower limit", "item", hint="number", default=0.0),
                               P("Upper limit", "item", hint="number", default=1.0),
                               P("Parameter", "item", hint="number")],
           outputs=["Colour"], names=("Gradient",), ctx=True)
def gradient(ctx, lower, upper, t):
    """A grey from black (at the lower limit) to white (at the upper limit). The file's own colour stops are not
    read by the reader, so a Gradient keeps this default and says so."""
    ctx.warn("Gradient: the colour stops in the file are not read; black to white is used")
    span = upper - lower
    f = 0.0 if span == 0 else (t - lower) / span
    v = _channel(255.0 * _unit(f))
    return Colour(255, v, v, v)


@component("Create Material", inputs=[P("Kd", "item", hint="colour", optional=True),
                                      P("Ks", "item", optional=True), P("Ke", "item", optional=True),
                                      P("T", "item", hint="number", optional=True),
                                      P("S", "item", hint="number", optional=True)],
           outputs=["M"], names=("Create Material",), ctx=True)
def create_material(ctx, kd, ks, ke, t, s):
    """A material, here its diffuse colour (Kd). Shine, emission and transparency are not kept by Rodeo."""
    if any(x not in (None, 0, 0.0) for x in (ks, ke, t, s)):
        ctx.warn("Create Material: only the diffuse colour is kept; shine, emission and transparency are not drawn")
    if kd is None:
        return Colour(255, 150, 150, 150)
    return kd
