"""Solves a definition and draws its results into the drawing, through the Rhino library (rhinoscriptsyntax).

    import _gh.bake as b
    report = b.run(definition, overrides=None, mode="outputs")     # or mode="report": solve only, draw nothing

What is drawn, in one run:
  - every Custom Preview's geometry (and Show's), in the colour its shader gives, and the displays (points, vectors
    with anchors, text tags) as display.py records them;
  - the geometry outputs of each object whose preview is on and whose outputs feed NOTHING else (the ends of the
    graph), in the default grey.
Each value is drawn as its Rhino object: points, lines, circles, arcs, ellipses, polylines (closed when they close),
planes (a small cross at the origin, 10 mm long), boxes and bounding boxes (as quad meshes), meshes (one mesh object
each, with its colour when it has one), and text tags.
Everything drawn in the run goes into the layer "Grasshopper" (the class "Grasshopper") and into ONE group named
after the definition. Ids the caller passes in overrides["__replace"] are deleted first, so a re-run replaces the
previous drawing, all inside this one script run (one undo step).

The report (returned, JSON-able):
  {"report": the solve report (_gh/core.py), "drawn": {"count", "byKind", "notDrawn"}, "ids": [drawn ids],
   "unknown": {typeName: count}, "layer": "Grasshopper", "group": name}
notDrawn counts the values there was nothing to draw for (numbers, text, colours, vectors without an anchor, and
geometry the evaluator does not read). uncoloured counts the drawn objects whose colour could not be set: the vs
module keeps no attributes for a mesh, so a mesh's colour is not applied yet.
"""

import json as _json

from Rhino.Geometry import Box, BoundingBox, Circle, Arc, Ellipse, Line, Plane, Point3d, Polyline, Vector3d
from System.Drawing import Color as _Color

import rhinoscriptsyntax as _rs
from rhinoscriptsyntax import _core as _c

from . import core as _core
from .components import display as _display
from .convert import Colour, Opaque

LAYER = "Grasshopper"
DEFAULT_COLOUR = Colour(255, 80, 80, 80)  # the colour of the geometry at the ends of the graph
PLANE_CROSS_MM = 10.0            # the arms of a plane's cross
TEXT_HEIGHT_MM = 2.5             # a text tag's height when the component gives none
# the components that record their own drawing: their outputs are not drawn again as graph ends
_RECORDS = set(_display.RECORDS)

# Custom Preview and Text Tag are drawn by display.py, not shown as plain displays by the core
_core.SINK_NAMES = _core.SINK_NAMES - {"Custom Preview", "Text Tag"}

# a box's faces as quads over GetCorners' order (the bottom face first, then the top)
_BOX_FACES = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]


def _colour_of(c):
    if c is None:
        return None
    return _Color.FromArgb(int(c.A), int(c.R), int(c.G), int(c.B))


# the ids whose colour could not be set (a mesh: the vs module keeps no attributes for it); reset per run
UNCOLOURED = []


def _paint(oid, colour):
    if oid is None or colour is None:
        return
    try:
        _rs.ObjectColor(oid, _colour_of(colour))
    except TypeError:
        UNCOLOURED.append(str(oid))


def _xyz(p):
    return (p.X, p.Y, p.Z)


def _add_polyline(points, closed):
    pts = [_xyz(p) for p in points]
    if closed and len(pts) >= 3 and pts[-1] != pts[0]:
        pts.append(pts[0])      # AddPolyline closes a polyline whose last point repeats its first
    return _rs.AddPolyline(pts)


def _arc_plane(arc):
    """The arc's plane turned so that its x axis is the arc's start direction."""
    p = Plane(arc.Plane)
    if arc.StartAngle:
        p.Rotate(arc.StartAngle, arc.Plane.ZAxis)
    return p


def _draw_mesh(vertices, faces, colour):
    verts = [_xyz(p) for p in vertices]
    fs = [tuple(int(i) for i in f) for f in faces]
    oid = _rs.AddMesh(verts, fs)
    _paint(oid, colour)
    return oid


def _draw_one(v, colour):
    """Draws one value. Returns (kind, [ids]), or (None, reason) when there is nothing to draw."""
    if isinstance(v, Polyline):
        if len(v) < 2:
            return None, "a polyline with fewer than two points"
        oid = _add_polyline(list(v), bool(v.IsClosed))
        _paint(oid, colour)
        return "polyline", [oid]
    if isinstance(v, Line):
        oid = _rs.AddLine(_xyz(v.From), _xyz(v.To))
        _paint(oid, colour)
        return "line", [oid]
    if isinstance(v, Circle):
        oid = _rs.AddCircle(Plane(v.Plane), v.Radius)
        _paint(oid, colour)
        return "circle", [oid]
    if isinstance(v, Arc):
        sweep = (v.EndAngle - v.StartAngle) * 180.0 / 3.141592653589793
        oid = _rs.AddArc(_arc_plane(v), v.Radius, sweep)
        _paint(oid, colour)
        return "arc", [oid]
    if isinstance(v, Ellipse):
        oid = _rs.AddEllipse(Plane(v.Plane), v.Radius1, v.Radius2)
        _paint(oid, colour)
        return "ellipse", [oid]
    if isinstance(v, Point3d):
        oid = _rs.AddPoint(_xyz(v))
        _paint(oid, colour)
        return "point", [oid]
    if isinstance(v, Plane):
        o = v.Origin
        arm = _c.un(PLANE_CROSS_MM)
        ids = []
        for axis in (v.XAxis, v.YAxis):
            end = (o.X + axis.X * arm, o.Y + axis.Y * arm, o.Z + axis.Z * arm)
            ids.append(_rs.AddLine(_xyz(o), end))
        for oid in ids:
            _paint(oid, colour)
        return "plane", ids
    if isinstance(v, (Box, BoundingBox)):
        corners = v.GetCorners()
        oid = _draw_mesh(corners, _BOX_FACES, colour)
        return "box", [oid]
    if isinstance(v, Vector3d):
        return None, "a vector without an anchor"
    if isinstance(v, Opaque):
        return None, "geometry the evaluator does not read"
    if hasattr(v, "vertices") and hasattr(v, "faces"):
        # a GhMesh (lib/_gh/geom.py): one mesh object, with its colour when it has one
        mesh_colour = getattr(v, "colours", None)
        if isinstance(mesh_colour, Colour):
            colour = mesh_colour
        elif isinstance(mesh_colour, (list, tuple)) and mesh_colour and isinstance(mesh_colour[0], Colour):
            colour = mesh_colour[0]
        if not v.vertices or not v.faces:
            return None, "an empty mesh"
        return "mesh", [_draw_mesh(v.vertices, v.faces, colour)]
    return None, "not geometry"


def _draw_value(v, colour):
    """Draws a value; a list (not a polyline) is drawn item by item. Returns a list of results, one per drawn
    object: (kind, [ids]), or (None, reason) for a value with nothing to draw."""
    if isinstance(v, (list, tuple)) and not isinstance(v, Polyline):
        out = []
        for x in v:
            out.extend(_draw_value(x, colour))
        return out or [(None, "an empty list")]
    return [_draw_one(v, colour)]


def _tally(results, counts, notdrawn, ids):
    for kind, got in results:
        if kind is None:
            notdrawn[got] = notdrawn.get(got, 0) + 1
        else:
            counts[kind] = counts.get(kind, 0) + len(got)
            ids.extend(str(i) for i in got if i is not None)


def _draw_record(rec, counts, notdrawn, ids):
    """Draws one display record from display.py."""
    kind = rec.get("kind")
    if kind == "geometry":
        _tally(_draw_value(rec["value"], rec.get("colour")), counts, notdrawn, ids)
    elif kind == "points":
        pts = rec.get("points") or []
        cols = rec.get("colours") or []
        for i, p in enumerate(pts):
            c = cols[min(i, len(cols) - 1)] if cols else None
            _tally(_draw_value(p, c), counts, notdrawn, ids)
    elif kind == "vector":
        a, vec = rec["anchor"], rec["vector"]
        end = (a.X + vec.X, a.Y + vec.Y, a.Z + vec.Z)
        oid = _rs.AddLine(_xyz(a), end)
        _paint(oid, rec.get("colour"))
        _tally([("vector", [oid])], counts, notdrawn, ids)
    elif kind == "text":
        height = rec.get("height") or _c.un(TEXT_HEIGHT_MM)
        oid = _rs.AddText(rec["text"], _xyz(rec["point"]), height)
        _paint(oid, rec.get("colour"))
        _tally([("text", [oid])], counts, notdrawn, ids)


def _ends(d, solver):
    """(object, output port id) pairs whose geometry feeds nothing: the ends of the graph, with preview on."""
    fed = {str(w.get("from")) for w in d.get("wires") or []}
    for o in d.get("objects") or []:
        for port in o.get("inputs") or []:
            fed.update(str(s) for s in port.get("sources") or [])
    for o in d.get("objects") or []:
        nid = str(o.get("id"))
        if not o.get("preview") or o.get("kind") not in ("component", "param", "relay"):
            continue
        if o.get("typeName") in _RECORDS or solver.status.get(nid) != "ok":
            continue
        if o.get("kind") in ("param", "relay"):
            # a parameter or a relay is its own one output: the solver keeps its value under the object's id
            if nid not in fed and not any(str(p.get("id")) in fed for p in o.get("outputs") or []):
                yield o, nid
            continue
        for port in o.get("outputs") or []:
            pid = str(port.get("id"))
            if pid not in fed:
                yield o, pid


def _replace(ids):
    """Deletes the objects of a previous run (the ids still in the drawing). Returns how many."""
    gone = [str(i) for i in ids or [] if _c.obj(str(i)) is not None]
    if gone:
        _rs.DeleteObjects(gone)
    return len(gone)


def _replace_named(name):
    """Deletes the drawing of a run made in an earlier script run, found by the name that run gave it (ids of
    objects a script makes last only for its own run). Only an object on the Grasshopper class is taken, so an
    object of the user's that happens to have the name is left. Returns 1 when one was deleted."""
    if not name:
        return 0
    vs = _c._vs
    for o in list(vs._S.objs.values()):
        if o.get("name") != str(name):
            continue
        kids = vs._S.kids.get(o["id"]) or []
        classes = [vs._S.objs[k].get("cls") for k in kids if k in vs._S.objs] or [o.get("cls")]
        if any(c != LAYER for c in classes):
            return 0
        vs.DelObject(vs.Handle(o["id"]))
        return 1
    return 0


def _name_drawing(ids, name):
    """Names what a run drew (its group, or its one object) so the next script run can find and replace it.
    A drawing's names are one list: when the name is taken, "name 2", "name 3"... Returns the name given, or None."""
    vs = _c._vs
    first = vs._S.objs.get(str(ids[0]))
    if first is None:
        return None
    top = first.get("parent") or (first["id"] if len(ids) == 1 else None)
    if top is None or top not in vs._S.objs:
        return None
    taken = set(o.get("name") for o in vs._S.objs.values() if o["id"] != top)
    given, k = name, 1
    while given in taken:
        k += 1
        given = "%s %d" % (name, k)
    vs.SetName(vs.Handle(top), given)
    return given


def _honour_previews(d):
    """A copy of the definition in which a display with its preview off (and no outputs) is disabled, so it records
    nothing. Its object's status is then "disabled". A Show with its preview off still draws (the record is made
    inside the component, which does not know its object)."""
    objs = []
    for o in d.get("objects") or []:
        if o.get("typeName") in _RECORDS and not o.get("preview") and not o.get("outputs"):
            o = dict(o, enabled=False)
        objs.append(o)
    return dict(d, objects=objs)


def run(definition, overrides=None, mode="outputs"):
    """Solves the definition (a dict, or its JSON text) and, unless mode is "report", draws its results.
    Returns the JSON-able report described in the module docstring."""
    d = _honour_previews(_json.loads(definition) if isinstance(definition, str) else definition)
    ov = dict(overrides or {})
    replace = ov.pop("__replace", None) or []
    replace_name = ov.pop("__replace_name", None)
    name = str(d.get("name") or "") or "Grasshopper"

    _display.begin()
    solver = _core._Solver(d, ov, True, False)
    report = solver.run()
    drawn = {"count": 0, "byKind": {}, "notDrawn": {}, "replaced": 0, "uncoloured": 0}
    ids = []
    kept = None
    del UNCOLOURED[:]
    if mode != "report":
        drawn["replaced"] = _replace(replace) + _replace_named(replace_name)
        _rs.AddLayer(LAYER)
        counts, notdrawn = {}, {}
        for rec in list(_display.PREVIEW):
            _draw_record(rec, counts, notdrawn, ids)
        for o, pid in _ends(d, solver):
            tree = solver.outs.get(str(o.get("id")), {}).get(pid)
            for _path, items in (tree or []):
                for it in items:
                    _tally(_draw_value(it, DEFAULT_COLOUR), counts, notdrawn, ids)
        for oid in ids:
            _rs.ObjectLayer(oid, LAYER)
        if ids:
            _rs.AddGroup(name)
            _rs.AddObjectsToGroup(ids, name)
            kept = _name_drawing(ids, name)
        drawn.update({"count": len(ids), "byKind": dict(sorted(counts.items())),
                      "notDrawn": dict(sorted(notdrawn.items())), "uncoloured": len(UNCOLOURED)})
    return {"report": report, "drawn": drawn, "ids": ids, "unknown": report.get("unknown", {}),
            "layer": LAYER, "group": name, "name": kept}
