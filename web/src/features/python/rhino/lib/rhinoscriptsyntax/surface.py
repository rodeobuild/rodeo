"""rhinoscriptsyntax surfaces. Rodeo has no NURBS surfaces: a surface, polysurface or solid a script makes is drawn as a
Rodeo MESH (the vs module's own route for 3D faces: one closed 3D polygon per face, grouped, then converted), and
the script keeps a record of what it was made from (its kind, vertices and faces) on the vs state for this run.

What the readers can say: for objects this run made, from that record. For objects already in the drawing, only the
area and volume (from the editor's solid measure) and nothing else; a reader that can't answer returns None.

The geometry is in _solids.py. Points in and out are in drawing units; the planes given back are (origin, x, y, z)
tuples until Rhino.Geometry.Plane exists in Rodeo.
"""

import itertools as _it

import vs as _vs

from . import _core as _c
from . import _solids as _s

__all__ = [
    "AddBox", "AddCone", "AddCylinder", "AddEdgeSrf", "AddLoftSrf", "AddNurbsSurface", "AddPipe",
    "AddPlanarSrf", "AddPlaneSurface", "AddRevSrf", "AddSphere", "AddSrfControlPtGrid", "AddSrfPt",
    "AddSrfPtGrid", "AddSweep1", "AddTorus", "BooleanDifference", "BooleanIntersection", "BooleanUnion",
    "BrepClosestPoint", "CapPlanarHoles", "ChangeSurfaceDegree", "DuplicateEdgeCurves",
    "DuplicateSurfaceBorder", "EvaluateSurface", "ExtractIsoCurve", "ExtrudeCurve", "ExtrudeCurvePoint",
    "ExtrudeCurveStraight", "ExtrudeSurface", "FlipSurface", "IntersectSpheres", "IsBrep", "IsCone",
    "IsCylinder", "IsPlaneSurface", "IsPointInSurface", "IsPointOnSurface", "IsPolysurface",
    "IsPolysurfaceClosed", "IsSphere", "IsSurface", "IsSurfaceClosed", "IsSurfacePlanar", "IsTorus",
    "JoinSurfaces", "OffsetSurface", "RebuildSurface", "ReverseSurface", "ShrinkTrimmedSurface",
    "SurfaceArea", "SurfaceAreaCentroid", "SurfaceClosestPoint", "SurfaceCone", "SurfaceCylinder",
    "SurfaceDegree", "SurfaceDomain", "SurfaceEditPoints", "SurfaceFrame", "SurfaceIsocurveDensity",
    "SurfaceNormal", "SurfacePointCount", "SurfacePoints", "SurfaceSphere", "SurfaceTorus", "SurfaceVolume",
    "SurfaceVolumeCentroid",
]

_SOLID_TYPES = (24, 34, 38, 84)  # vs types of extrudes, sweeps, multiple extrudes and solids (the editor's solid operands)
_SAMPLE = 10  # samples a NURBS-like surface is drawn with, each way
_CURVE_SAMPLES = 96  # points a circle or arc is sampled with for an outline


# ---- the record of what a run made -------------------------------------------------------------

def _store():
    """The run's records: object id -> dict. Kept on the vs state (a per-run attribute of our own)."""
    st = _vs._S
    d = getattr(st, "rhino_surfaces", None)
    if d is None:
        d = {}
        setattr(st, "rhino_surfaces", d)
    return d


def _rec(object_id):
    """The record of an object this run made, or None (an object already in the drawing has none)."""
    return _store().get(str(object_id))


def _known(object_id, what):
    """The record of the object (checked to exist), or None for an object already in the drawing."""
    _c.need(object_id, what)
    return _rec(object_id)


def _tol(verts):
    """A tolerance for checking a shape in its own units: a millionth of its size, at least a millionth."""
    if not verts:
        return 1e-6
    lo, hi = _s.bounds(verts)
    return 1e-6 * max(1.0, _s.dist(lo, hi))


def _make(kind, verts, faces, brep, orient_faces=True, **extra):
    """Draws a mesh of these faces (drawing units) as one object, and keeps its record. Returns the Guid."""
    verts = [tuple(float(c) for c in v) for v in verts]
    faces = [[int(i) for i in f] for f in faces if len(f) >= 3]
    if not faces:
        raise ValueError("%s: no faces to draw" % kind)
    if orient_faces:
        faces = _s.orient(verts, faces, _s.is_closed(faces))
    polys = [[[_c.mm(verts[i][0]), _c.mm(verts[i][1]), _c.mm(verts[i][2])] for i in f] for f in faces]
    tmp = _vs._t3_polys_mesh(polys, _vs._S.active_class, None)
    rec = {"kind": kind, "verts": verts, "faces": faces, "brep": brep, "closed": _s.is_closed(faces)}
    extra.pop("closed", None)  # closed is worked out from the faces, never given
    rec.update(extra)
    _store()[str(tmp)] = rec
    return _c.guid(tmp)


def _remake(object_id, verts, faces, kind, brep, **extra):
    """Replaces an object this run made with a new one, and returns the new Guid (the id changes)."""
    old = str(object_id)
    _c.delete([old])
    _store().pop(old, None)
    return _make(kind, verts, faces, brep, **extra)


def _plane(p):
    """(origin, x, y, z) of a plane: a point (the world XY plane there), a Plane (Origin, XAxis, YAxis), or origin, x and y."""
    q = _c.pt(p)
    if q is not None:
        return q, (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)
    if hasattr(p, "Origin"):
        o, x, y = _c.pt(p.Origin), _c.pt(p.XAxis), _c.pt(p.YAxis)
    else:
        try:
            o, x, y = [_c.pt(v) for v in p]
        except (TypeError, ValueError):
            raise ValueError("needs a plane: a Plane, a point, or an origin with two axes")
    if o is None or x is None or y is None:
        raise ValueError("needs a plane: a Plane, a point, or an origin with two axes")
    x = _s.unit(x)
    y = _s.unit(y)
    return o, x, y, _s.unit(_s.cross(x, y))


def _plane_out(o, x, y, z):
    """A plane as the (origin, x, y, z) tuple the library gives back (origin as a point)."""
    return (_s.point_out(o), tuple(x), tuple(y), tuple(z))


def _is_point(p):
    return _c.pt(p) is not None


def _outline(object_id, what):
    """A curve's outline in drawing units: (points, closed). Lines and polylines as they are; circles and arcs sampled."""
    o = _c.need(object_id, what)
    g = o.get("shape") or {}
    k = g.get("kind")
    if k in ("line", "polygon", "polyline", "rect", "roundrect"):
        pts = _c.points_of(o)
        closed = bool(g.get("closed")) or k in ("rect", "roundrect")
        if closed:
            pts = _s.without_repeat(pts)
        return pts, closed
    arc = _c.arc_of(o)
    if arc is not None:
        c, r, start, sweep = arc
        full = abs(sweep) >= 360 - 1e-9
        return _c.arc_points(c, r, start, sweep, n=_CURVE_SAMPLES), full
    raise ValueError("%s needs a curve: a line, polyline, circle or arc" % what)


def _chain(curves):
    """The curves put in a loop (each one's end meets the next one's start), oriented; None when they don't join."""
    n = len(curves)
    for perm in _it.permutations(range(n)):
        if perm[0] != 0:
            continue
        for flips in _it.product((False, True), repeat=n):
            seq = [list(reversed(curves[i])) if f else list(curves[i]) for i, f in zip(perm, flips)]
            if all(_s.dist(seq[k][-1], seq[(k + 1) % n][0]) < 1e-6 for k in range(n)):
                return seq
    return None


def _host_solid(object_id):
    """[volume mm3, area mm2] of a solid or mesh already in the drawing, from the editor; None when it has none."""
    return _vs._json.loads(_vs._host("Solid3D", str(object_id)))


def _solid_ids(ids, what):
    """The vs handles of drawn solids (extrudes, sweeps, multiple extrudes, solids), or None when any id isn't one."""
    out = []
    for i in ids:
        if _rec(i) is not None:
            return None
        o = _c.need(i, what)
        if o.get("type") not in _SOLID_TYPES:
            return None
        out.append(_vs._h(str(i)))
    return out


def _tri_collapse(grid):
    """A grid whose last v row is one point (a three-curve patch): the faces with that row joined at one vertex."""
    nu = len(grid)
    nv = len(grid[0])
    verts = []
    index = {}
    for i in range(nu):
        for j in range(nv - 1):
            index[(i, j)] = len(verts)
            verts.append(grid[i][j])
    apex = len(verts)
    verts.append(grid[0][nv - 1])
    for i in range(nu):
        index[(i, nv - 1)] = apex
    faces = []
    for i in range(nu - 1):
        for j in range(nv - 1):
            f = _s.clean([index[(i, j)], index[(i + 1, j)], index[(i + 1, j + 1)], index[(i, j + 1)]])
            if len(f) >= 3:
                faces.append(f)
    return verts, faces


def _grid_points(rec):
    """The sampled grid of a record that has one, else None."""
    return rec.get("grid") if rec else None


def _planar_frame(rec):
    """(origin, x, y, normal) of a planar record, or None: the frame of its first face."""
    if rec is None or not rec.get("planar"):
        return None
    verts = rec["verts"]
    f = rec["faces"][0]
    o = verts[f[0]]
    n = _s.face_normal(verts, f)
    if n is None:
        return None
    x = _s.unit(_s.sub(verts[f[1]], o))
    y = _s.cross(n, x)
    return o, x, y, n


def _closest_triangle(rec, p):
    """(point, normal) of the closest point on a record's faces to p, the normal of the face it lies on."""
    best = None
    bd = None
    bn = None
    verts = rec["verts"]
    for f in rec["faces"]:
        for k in range(1, len(f) - 1):
            a, b, c = verts[f[0]], verts[f[k]], verts[f[k + 1]]
            q = _s.closest_on_triangle(p, a, b, c)
            d = _s.dist(p, q)
            if bd is None or d < bd:
                best, bd = q, d
                nn = _s.cross(_s.sub(b, a), _s.sub(c, a))
                bn = _s.unit(nn) if _s.norm(nn) > 1e-12 else None
    return best, bn, bd


def _grid_eval(rec, u, v):
    grid = _grid_points(rec)
    if grid is None:
        return None
    return _s.grid_bilinear(grid, u, v)


def _apex_base(base, axis_or_height):
    """The base point and the axis vector (its length the height) from a cylinder or cone call's base and height."""
    if _is_point(base):
        b = _c.pt(base)
        h = _c.pt(axis_or_height)
        if h is None:
            raise ValueError("a point base needs a height point")
        return b, _s.sub(h, b), None
    o, x, y, z = _plane(base)
    return o, _s.mul(z, float(axis_or_height)), z


# ---- making surfaces ---------------------------------------------------------------------------

def AddBox(corners):
    """Adds a box with 8 corners (the bottom four counter-clockwise, then the top four) and returns its id."""
    pts = [_c.pt(p) for p in corners]
    if len(pts) != 8 or None in pts:
        raise ValueError("AddBox needs 8 corner points")
    verts, faces = _s.box(pts)
    return _make("box", verts, faces, "polysurface")


def AddCone(base, height, radius, cap=True):
    """Adds a cone from a base to its tip and returns its id. base is a point (height is a point the tip is at) or a plane (height is a number along its z axis)."""
    r = float(radius)
    if r <= 0:
        raise ValueError("AddCone needs a radius above 0")
    o, axis, _z = _apex_base(base, height)
    verts, faces = _s.cone(o, axis, r, bool(cap))
    return _make("cone", verts, faces, "polysurface", base=o, axis=axis, radius=r, cap=bool(cap))


def AddCylinder(base, height, radius, cap=True):
    """Adds a cylinder and returns its id. base and height as in AddCone."""
    r = float(radius)
    if r <= 0:
        raise ValueError("AddCylinder needs a radius above 0")
    o, axis, _z = _apex_base(base, height)
    verts, faces = _s.cylinder(o, axis, r, bool(cap))
    return _make("cylinder", verts, faces, "polysurface", base=o, axis=axis, radius=r, cap=bool(cap))


def AddEdgeSrf(curve_ids):
    """Adds a surface from 2, 3 or 4 edge curves that join end to end (2 gives a ruled surface, 3 and 4 a patch sampled 10 by 10)."""
    ids = list(curve_ids)
    if len(ids) not in (2, 3, 4):
        raise ValueError("AddEdgeSrf needs 2, 3 or 4 curves")
    curves = [_outline(i, "AddEdgeSrf")[0] for i in ids]
    if len(ids) == 2:
        a, b = curves
        n = max(len(a), len(b), 2)
        ra = _s.resample(a, n, False)
        rb = _s.resample(b, n, False)
        if _s.dist(ra[0], rb[-1]) < _s.dist(ra[0], rb[0]):
            rb = list(reversed(rb))
        verts, faces = _s.loft(ra, rb, False)
        return _make("loft", verts, faces, "surface")
    seq = _chain(curves)
    if seq is None:
        raise ValueError("AddEdgeSrf: the curves don't join end to end in a loop")
    if len(ids) == 3:
        c0, c1, c2 = seq
        grid = _s.coons(c0, c1, [seq[2][-1], seq[2][-1]], list(reversed(c2)), _SAMPLE)
        verts, faces = _tri_collapse(grid)
        return _make("patch", verts, faces, "surface")
    c0, c1, c2, c3 = seq
    grid = _s.coons(c0, c1, list(reversed(c2)), list(reversed(c3)), _SAMPLE)
    verts, faces = _s.surface_grid(grid, False, False)
    return _make("grid", verts, faces, "surface", grid=grid, degree=(3, 3))


def AddLoftSrf(object_ids, start=None, end=None, loft_type=0, simplify_method=0, value=0):
    """Adds a loft through the curves in the order given, and returns a list of its id.

    Partly: the loft is always straight (ruled) between neighbouring curves, each sampled to the same number of points.
    Start and end points and simplifying are not in Rodeo yet.
    """
    if start is not None or end is not None:
        raise NotImplementedError("AddLoftSrf: start and end points aren't in Rodeo yet, the loft is always straight")
    if simplify_method:
        raise NotImplementedError("AddLoftSrf: simplifying the curves isn't in Rodeo yet")
    ids = list(object_ids)
    if len(ids) < 2:
        raise ValueError("AddLoftSrf needs two or more curves")
    outs = [_outline(i, "AddLoftSrf") for i in ids]
    n = max(max(len(p) for p, _c2 in outs), 2)
    samples = [_s.resample(p, n, c2) for p, c2 in outs]
    closed_curves = all(c2 for _p, c2 in outs)
    pairs = [(samples[k], samples[k + 1]) for k in range(len(samples) - 1)]
    verts = []
    faces = []
    for a, b in pairs:
        v, f = _s.loft(a, b, closed_curves)
        off = len(verts)
        verts.extend(v)
        faces.extend([[i + off for i in face] for face in f])
    return [_make("loft", verts, faces, "surface")]


def AddNurbsSurface(point_count, points, knots_u, knots_v, degree, weights=None):
    """Adds a NURBS surface from a grid of control points (u-major) and knots, and returns its id.

    Partly: the surface is drawn as a sampled mesh. Weights aren't in Rodeo yet.
    """
    if weights:
        raise NotImplementedError("AddNurbsSurface: weights aren't in Rodeo yet")
    nu, nv = int(point_count[0]), int(point_count[1])
    du, dv = int(degree[0]), int(degree[1])
    pts = [_c.pt(p) for p in points]
    if len(pts) != nu * nv or None in pts:
        raise ValueError("AddNurbsSurface needs point_count[0] * point_count[1] points")
    if len(knots_u) != nu + du - 1 or len(knots_v) != nv + dv - 1:
        raise ValueError("AddNurbsSurface: the knot lists don't match the points and degree")
    ctrl = [[pts[i * nv + j] for j in range(nv)] for i in range(nu)]
    ku = [knots_u[0]] + list(knots_u) + [knots_u[-1]]
    kv = [knots_v[0]] + list(knots_v) + [knots_v[-1]]
    grid = _s.bspline_eval(ctrl, du, dv, ku, kv, _SAMPLE, _SAMPLE)
    verts, faces = _s.surface_grid(grid, False, False)
    return _make("grid", verts, faces, "surface", grid=grid, ctrl=pts, ctrl_count=(nu, nv), degree=(du, dv))


def AddPipe(curve_id, parameters, radii, blend_type=0, cap=0, fit=False):
    """Adds a round pipe along a curve and returns a list of its id. The radius is constant only.

    Radii that differ along the curve, and round caps, aren't in Rodeo yet. Parameters and fit are not used.
    """
    pts, closed = _outline(curve_id, "AddPipe")
    if closed:
        raise NotImplementedError("AddPipe: a closed rail isn't in Rodeo yet")
    rs = [float(r) for r in radii]
    if not rs:
        raise ValueError("AddPipe needs a radius")
    if any(abs(r - rs[0]) > 1e-12 for r in rs):
        raise NotImplementedError("AddPipe: radii that change along the curve aren't in Rodeo yet")
    if cap == 2:
        raise NotImplementedError("AddPipe: round caps aren't in Rodeo yet")
    if rs[0] <= 0:
        raise ValueError("AddPipe needs a radius above 0")
    verts, faces = _s.pipe(pts, rs[0], cap=(cap == 1), n=16)
    return [_make("pipe", verts, faces, "surface", radius=rs[0])]


def AddPlanarSrf(object_ids):
    """Adds a flat face inside each closed planar curve and returns their ids (a list). A curve inside another (a hole) isn't in Rodeo yet."""
    loops = []
    for i in object_ids:
        pts, closed = _outline(i, "AddPlanarSrf")
        if not closed or len(pts) < 3:
            continue
        if not _s.is_planar(pts, [list(range(len(pts)))], _tol(pts)):
            continue
        loops.append((str(i), pts))
    if not loops:
        return None
    for name, pts in loops:
        for other, outer in loops:
            if other == name:
                continue
            inside = any(_s.triangle_contains(pts[0], outer[t[0]], outer[t[1]], outer[t[2]], _tol(outer))
                         for t in _s.triangulate(outer))
            if inside:
                raise NotImplementedError("AddPlanarSrf: a curve inside another (a hole) isn't in Rodeo yet")
    out = []
    for _name, pts in loops:
        verts, faces = _s.planar_face(pts)
        out.append(_make("planar", verts, faces, "surface", planar=True))
    return out


def AddPlaneSurface(plane, u_dir, v_dir):
    """Adds a flat rectangle in a plane, from its origin u_dir along the plane's x axis and v_dir along its y axis, and returns its id."""
    o, x, y, _z = _plane(plane)
    u = float(u_dir)
    v = float(v_dir)
    if u == 0 or v == 0:
        raise ValueError("AddPlaneSurface needs a size above 0 each way")
    X = _s.mul(x, u)
    Y = _s.mul(y, v)
    verts = [o, _s.add(o, X), _s.add(_s.add(o, X), Y), _s.add(o, Y)]
    return _make("plane", verts, [[0, 1, 2, 3]], "surface", planar=True)


def AddRevSrf(curve_id, axis, start_angle=0.0, end_angle=360.0):
    """Adds a surface by turning a curve about an axis (two points) from start_angle to end_angle degrees, and returns its id."""
    pts, closed = _outline(curve_id, "AddRevSrf")
    p0 = _c.pt(axis[0])
    p1 = _c.pt(axis[1])
    if p0 is None or p1 is None or _s.dist(p0, p1) < 1e-12:
        raise ValueError("AddRevSrf needs an axis of two different points")
    a0 = float(start_angle)
    a1 = float(end_angle)
    sweep = a1 - a0
    if abs(sweep) < 1e-9:
        raise ValueError("AddRevSrf needs an angle range above 0")
    steps = max(1, int(round(abs(sweep) / 10.0)))
    verts, faces = _s.revolve(pts, p0, p1, a0, a1, steps, closed_profile=closed)
    return _make("revolve", verts, faces, "surface")


def AddSphere(center_or_plane, radius):
    """Adds a sphere, from its centre (a point, or a plane's origin), and returns its id."""
    o = _plane(center_or_plane)[0]
    r = float(radius)
    if r <= 0:
        raise ValueError("AddSphere needs a radius above 0")
    verts, faces = _s.sphere(o, r, 32, 16)
    return _make("sphere", verts, faces, "surface", centre=o, radius=r)


def AddSrfControlPtGrid(count, points, degree=(3, 3)):
    """Adds a surface shaped by a grid of control points (u-major) with a clamped uniform B-spline, and returns its id.

    Drawn as a sampled mesh. The control points are kept for SurfacePoints.
    """
    nu, nv = int(count[0]), int(count[1])
    du, dv = int(degree[0]), int(degree[1])
    pts = [_c.pt(p) for p in points]
    if len(pts) != nu * nv or None in pts:
        raise ValueError("AddSrfControlPtGrid needs count[0] * count[1] points")
    ctrl = [[pts[i * nv + j] for j in range(nv)] for i in range(nu)]
    grid = _s.bspline_eval(ctrl, du, dv, _s.clamped_knots(nu, du), _s.clamped_knots(nv, dv), _SAMPLE, _SAMPLE)
    verts, faces = _s.surface_grid(grid, False, False)
    return _make("grid", verts, faces, "surface", grid=grid, ctrl=pts, ctrl_count=(nu, nv), degree=(du, dv))


def AddSrfPt(points):
    """Adds a surface from 3 or 4 corner points (one triangle or one quad) and returns its id."""
    pts = [_c.pt(p) for p in points]
    if len(pts) not in (3, 4) or None in pts:
        raise ValueError("AddSrfPt needs 3 or 4 points")
    verts, faces = _s.surface_from_corners(pts)
    return _make("srfpt", verts, faces, "surface", planar=_s.is_planar(verts, faces, _tol(verts)))


def AddSrfPtGrid(count, points, degree=(3, 3), closed=(False, False)):
    """Adds a surface through a grid of points (u-major) and returns its id.

    Partly: between the points the surface is straight (bilinear). The degree is kept but not used.
    """
    nu, nv = int(count[0]), int(count[1])
    pts = [_c.pt(p) for p in points]
    if len(pts) != nu * nv or None in pts:
        raise ValueError("AddSrfPtGrid needs count[0] * count[1] points")
    grid = [[pts[i * nv + j] for j in range(nv)] for i in range(nu)]
    verts, faces = _s.surface_grid(grid, bool(closed[0]), bool(closed[1]))
    return _make("grid", verts, faces, "surface", grid=grid, ctrl=pts, ctrl_count=(nu, nv), degree=(int(degree[0]), int(degree[1])))


def AddSweep1(rail, shapes, closed=False):
    """Adds a surface by sweeping one shape along a rail curve and returns a list of its id.

    Partly: one shape only, and the profile is turned at each point of the rail by the rotation from its first
    direction to the local one. A closed surface along the rail isn't in Rodeo yet.
    """
    if closed:
        raise NotImplementedError("AddSweep1: closing the surface along the rail isn't in Rodeo yet")
    shapes = list(shapes)
    if len(shapes) != 1:
        raise NotImplementedError("AddSweep1: one shape along the rail is in Rodeo, not %d" % len(shapes))
    rail_pts, rail_closed = _outline(rail, "AddSweep1")
    if rail_closed:
        raise NotImplementedError("AddSweep1: a closed rail isn't in Rodeo yet")
    prof, prof_closed = _outline(shapes[0], "AddSweep1")
    verts, faces = _s.sweep(prof, rail_pts, prof_closed)
    return [_make("sweep", verts, faces, "surface")]


def AddTorus(base, major_radius, minor_radius, direction=None):
    """Adds a torus about an axis through base (a point, or a plane's origin with its z axis), and returns its id.

    direction is a point on the axis when base is a point; the world z axis is the default.
    """
    R = float(major_radius)
    r = float(minor_radius)
    if R <= 0 or r <= 0 or r >= R:
        raise ValueError("AddTorus needs a major radius above a minor radius, both above 0")
    if _is_point(base):
        c = _c.pt(base)
        axis = (0.0, 0.0, 1.0)
        if direction is not None:
            d = _c.pt(direction)
            if d is None or _s.dist(c, d) < 1e-12:
                raise ValueError("AddTorus needs a direction point apart from the base")
            axis = _s.sub(d, c)
    else:
        c, _x, _y, axis = _plane(base)
    verts, faces = _s.torus(c, axis, R, r, 32, 16)
    return _make("torus", verts, faces, "surface", centre=c, axis=_s.unit(axis), major=R, minor=r)


def ExtrudeCurve(curve_id, path_id):
    """Adds a surface by sweeping a curve along a path curve and returns its id. The curve is carried along the path as in AddSweep1."""
    prof, prof_closed = _outline(curve_id, "ExtrudeCurve")
    path, path_closed = _outline(path_id, "ExtrudeCurve")
    if path_closed:
        raise NotImplementedError("ExtrudeCurve: a closed path isn't in Rodeo yet")
    verts, faces = _s.sweep(prof, path, prof_closed)
    return _make("sweep", verts, faces, "surface")


def ExtrudeCurvePoint(curve_id, point):
    """Adds a cone-like surface from a curve to a point and returns its id. A closed curve's base is left open (CapPlanarHoles closes it)."""
    pts, closed = _outline(curve_id, "ExtrudeCurvePoint")
    apex = _c.pt(point)
    if apex is None:
        raise ValueError("ExtrudeCurvePoint needs a point")
    n = len(pts)
    verts = list(pts) + [apex]
    top = n
    faces = []
    segs = n if closed else n - 1
    for k in range(segs):
        faces.append([k, (k + 1) % n, top])
    return _make("cone", verts, faces, "surface")


def ExtrudeCurveStraight(curve_id, start_point, end_point):
    """Adds a surface by pushing a curve from start_point to end_point (the vector between them) and returns its id.

    A closed curve becomes a solid with its two ends capped.
    """
    pts, closed = _outline(curve_id, "ExtrudeCurveStraight")
    a = _c.pt(start_point)
    b = _c.pt(end_point)
    if a is None or b is None:
        raise ValueError("ExtrudeCurveStraight needs two points")
    vec = _s.sub(b, a)
    if _s.norm(vec) < 1e-12:
        raise ValueError("ExtrudeCurveStraight needs two points apart")
    verts, faces = _s.extrude(pts, vec, closed, True)
    brep = "polysurface" if closed else "surface"
    return _make("extrude", verts, faces, brep)


def ExtrudeSurface(surface, curve, cap=True):
    """Adds a surface by pushing a surface along a path, and returns its id.

    Partly: the path must be a straight line (two points). The surface's edges make the sides.
    """
    rec = _known(surface, "ExtrudeSurface")
    if rec is None:
        raise NotImplementedError("ExtrudeSurface: only a surface this run made is in Rodeo for now")
    path, path_closed = _outline(curve, "ExtrudeSurface")
    if len(path) != 2 or path_closed:
        raise NotImplementedError("ExtrudeSurface: only a straight path is in Rodeo yet")
    vec = _s.sub(path[1], path[0])
    verts = list(rec["verts"])
    n = len(verts)
    verts = verts + [_s.add(v, vec) for v in rec["verts"]]
    faces = []
    if cap:
        faces.extend([list(f) for f in rec["faces"]])
        faces.extend([[i + n for i in f] for f in rec["faces"]])
    for loop in _s.naked_loops(rec["faces"]):
        m = len(loop)
        for k in range(m):
            a = loop[k]
            b = loop[(k + 1) % m]
            faces.append([a, b, b + n, a + n])
    if not faces:
        raise ValueError("ExtrudeSurface: nothing to draw")
    faces = _s.orient(verts, faces, _s.is_closed(faces))
    return _make("extrude", verts, faces, "polysurface" if cap else "surface")


def OffsetSurface(surface_id, distance, tolerance=None, both_sides=False, create_solid=False):
    """Adds a copy of a planar surface moved along its normal by distance, and returns its id. None for anything else."""
    if both_sides or create_solid:
        raise NotImplementedError("OffsetSurface: both sides and making a solid aren't in Rodeo yet")
    rec = _known(surface_id, "OffsetSurface")
    if rec is None or not rec.get("planar"):
        return None
    frame = _planar_frame(rec)
    if frame is None:
        return None
    n = frame[3]
    d = float(distance)
    verts = [_s.add(v, _s.mul(n, d)) for v in rec["verts"]]
    return _make(rec["kind"], verts, rec["faces"], rec["brep"], planar=True)


def CapPlanarHoles(surface_id):
    """Closes the open loops of a surface made in this run when each loop is planar; True when it did.

    Rodeo can't change a drawn object, so the surface is drawn again with its caps: it gets a NEW id, and the old one
    is deleted.
    """
    rec = _known(surface_id, "CapPlanarHoles")
    if rec is None:
        return False
    loops = _s.naked_loops(rec["faces"])
    if not loops:
        return False
    caps = []
    verts = rec["verts"]
    for loop in loops:
        pts = [verts[i] for i in loop]
        if not _s.is_planar(pts, [list(range(len(pts)))], _tol(pts)):
            return False
        try:
            tris = _s.triangulate(pts)
        except ValueError:
            return False
        for t in tris:
            caps.append([loop[t[0]], loop[t[2]], loop[t[1]]])
    faces = _s.orient(verts, [list(f) for f in rec["faces"]] + caps, _s.is_closed(rec["faces"] + caps))
    _remake(surface_id, verts, faces, rec["kind"], rec["brep"])
    return True


def BooleanUnion(input, delete_input=True):
    """Unions drawn solids (extrudes, sweeps, multiple extrudes, solids) and returns a list of the new id.

    None for surfaces or meshes this run made: the editor's solid joins take only drawn solids. Keeping the inputs
    isn't in Rodeo yet.
    """
    ids = [str(i) for i in input]
    if len(ids) < 2:
        raise ValueError("BooleanUnion needs two or more solids")
    if not delete_input:
        raise NotImplementedError("BooleanUnion: keeping the inputs isn't in Rodeo yet")
    handles = _solid_ids(ids, "BooleanUnion")
    if handles is None:
        return None
    acc = handles[0]
    for h in handles[1:]:
        acc = _vs.AddSolid(acc, h)[1]
    return [_c.guid(acc._id)]


def BooleanDifference(input0, input1, delete_input=True):
    """Takes solid input1 out of solid input0 and returns a list of the new id. None for what the editor can't join (see BooleanUnion)."""
    if not delete_input:
        raise NotImplementedError("BooleanDifference: keeping the inputs isn't in Rodeo yet")
    handles = _solid_ids([str(input0), str(input1)], "BooleanDifference")
    if handles is None:
        return None
    return [_c.guid(_vs.SubtractSolid(handles[0], handles[1])[1]._id)]


def BooleanIntersection(input0, input1, delete_input=True):
    """The shared part of two solids, as a list of the new id. None for what the editor can't join (see BooleanUnion)."""
    if not delete_input:
        raise NotImplementedError("BooleanIntersection: keeping the inputs isn't in Rodeo yet")
    handles = _solid_ids([str(input0), str(input1)], "BooleanIntersection")
    if handles is None:
        return None
    return [_c.guid(_vs.IntersectSolid(handles[0], handles[1])[1]._id)]


def JoinSurfaces(object_ids, delete_input=False, return_all=False):
    """Joins surfaces this run made into one mesh and returns its id (a list when return_all)."""
    ids = [str(i) for i in object_ids]
    recs = [_known(i, "JoinSurfaces") for i in ids]
    if any(r is None for r in recs):
        raise NotImplementedError("JoinSurfaces: only surfaces this run made are in Rodeo for now")
    verts = []
    faces = []
    for r in recs:
        off = len(verts)
        verts.extend(r["verts"])
        faces.extend([[i + off for i in f] for f in r["faces"]])
    out = _make("mesh", verts, faces, None)
    if delete_input:
        _c.delete(ids)
        for i in ids:
            _store().pop(i, None)
    return [out] if return_all else out


def RebuildSurface(object_id, degree=(3, 3), pointcount=(10, 10)):
    """Returns False: Rodeo keeps surfaces as meshes, so a surface isn't rebuilt."""
    _c.need(object_id, "RebuildSurface")
    return False


def ChangeSurfaceDegree(object_id, degree):
    """Returns False: Rodeo keeps surfaces as meshes, so a surface's degree isn't changed."""
    _c.need(object_id, "ChangeSurfaceDegree")
    return False


def ShrinkTrimmedSurface(object_id, create_copy=False):
    """Returns True: Rodeo's surfaces are never trimmed, so there is nothing to shrink."""
    _c.need(object_id, "ShrinkTrimmedSurface")
    return True


# ---- what a surface is ------------------------------------------------------------------------

def IsBrep(object_id):
    """True for a surface or polysurface this run made (a Rodeo mesh standing for a Brep)."""
    rec = _known(object_id, "IsBrep")
    if rec is None:
        return None
    return rec.get("brep") in ("surface", "polysurface")


def IsSurface(object_id):
    """True for a single surface this run made; None for an object already in the drawing."""
    rec = _known(object_id, "IsSurface")
    if rec is None:
        return None
    return rec.get("brep") == "surface"


def IsPolysurface(object_id):
    """True for a polysurface (a closed or joined set of faces, such as a box) this run made; None for an object already in the drawing."""
    rec = _known(object_id, "IsPolysurface")
    if rec is None:
        return None
    return rec.get("brep") == "polysurface"


def IsPolysurfaceClosed(object_id):
    """True for a polysurface this run made with no open edges; None for an object already in the drawing."""
    rec = _known(object_id, "IsPolysurfaceClosed")
    if rec is None:
        return None
    return rec.get("brep") == "polysurface" and rec["closed"]


def IsPlaneSurface(object_id):
    """True for a flat rectangle made by AddPlaneSurface; None for an object already in the drawing."""
    rec = _known(object_id, "IsPlaneSurface")
    if rec is None:
        return None
    return rec["kind"] == "plane"


def IsSphere(object_id):
    """True for a sphere this run made; None for an object already in the drawing."""
    rec = _known(object_id, "IsSphere")
    if rec is None:
        return None
    return rec["kind"] == "sphere"


def IsCylinder(object_id):
    """True for a cylinder this run made; None for an object already in the drawing."""
    rec = _known(object_id, "IsCylinder")
    if rec is None:
        return None
    return rec["kind"] == "cylinder"


def IsCone(object_id):
    """True for a cone this run made; None for an object already in the drawing."""
    rec = _known(object_id, "IsCone")
    if rec is None:
        return None
    return rec["kind"] == "cone"


def IsTorus(surface_id):
    """True for a torus this run made; None for an object already in the drawing."""
    rec = _known(surface_id, "IsTorus")
    if rec is None:
        return None
    return rec["kind"] == "torus"


def IsSurfaceClosed(surface_id, direction):
    """True when a surface this run made has no open edges. direction is not used: a surface counts as closed in both."""
    rec = _known(surface_id, "IsSurfaceClosed")
    if rec is None:
        return None
    if direction not in (0, 1):
        raise ValueError("IsSurfaceClosed: direction is 0 (U) or 1 (V)")
    return rec["closed"]


def IsSurfacePlanar(surface_id, tolerance=None):
    """True when all the points of a surface this run made lie in one plane (to within tolerance)."""
    rec = _known(surface_id, "IsSurfacePlanar")
    if rec is None:
        return None
    tol = float(tolerance) if tolerance is not None else _tol(rec["verts"])
    return _s.is_planar(rec["verts"], rec["faces"], tol)


def IsPointOnSurface(object_id, point):
    """True when a point lies on a flat surface this run made. Curved surfaces aren't in Rodeo yet."""
    rec = _known(object_id, "IsPointOnSurface")
    if rec is None:
        return None
    p = _c.pt(point)
    if p is None:
        raise ValueError("IsPointOnSurface needs a point")
    if not rec.get("planar") and not _s.is_planar(rec["verts"], rec["faces"], _tol(rec["verts"])):
        raise NotImplementedError("IsPointOnSurface: only flat surfaces are in Rodeo yet")
    tol = _tol(rec["verts"])
    for f in rec["faces"]:
        for k in range(1, len(f) - 1):
            if _s.triangle_contains(p, rec["verts"][f[0]], rec["verts"][f[k]], rec["verts"][f[k + 1]], tol):
                return True
    return False


def IsPointInSurface(object_id, point, strictly_in=False, tolerance=None):
    """True when a point is inside a closed surface or polysurface this run made (by counting the crossings of a ray)."""
    rec = _known(object_id, "IsPointInSurface")
    if rec is None:
        return None
    p = _c.pt(point)
    if p is None:
        raise ValueError("IsPointInSurface needs a point")
    if not rec["closed"]:
        return False
    if not _s.inside_closed(rec["verts"], rec["faces"], p):
        return False
    if strictly_in:
        tol = float(tolerance) if tolerance is not None else _tol(rec["verts"])
        _q, bd = _s.closest_point(rec["verts"], rec["faces"], p)
        return bd is not None and bd > tol
    return True


# ---- measures ----------------------------------------------------------------------------------

def SurfaceArea(object_id):
    """(area, error) of a surface or polysurface, in square drawing units; the error is 0.

    For an object already in the drawing, the editor's measure of a solid or mesh; None when it has none.
    """
    rec = _known(object_id, "SurfaceArea")
    if rec is None:
        got = _host_solid(object_id)
        if got is None:
            return None
        return (_c.un(_c.un(got[1])), 0.0)
    area, _cen = _s.mesh_area(rec["verts"], rec["faces"])
    return (area, 0.0)


def SurfaceAreaCentroid(object_id):
    """(centroid point, (error x, error y, error z)) of a surface's area this run made; the error is 0. None for an object already in the drawing."""
    rec = _known(object_id, "SurfaceAreaCentroid")
    if rec is None:
        return None
    area, cen = _s.mesh_area(rec["verts"], rec["faces"])
    if cen is None:
        return None
    return (_s.point_out(cen), (0.0, 0.0, 0.0))


def SurfaceVolume(object_id):
    """(volume, error) of a closed surface or polysurface, in cubic drawing units; None when it isn't closed."""
    rec = _known(object_id, "SurfaceVolume")
    if rec is None:
        got = _host_solid(object_id)
        if got is None:
            return None
        return (_c.un(_c.un(_c.un(got[0]))), 0.0)
    if not rec["closed"]:
        return None
    vol, _cen = _s.mesh_volume(rec["verts"], rec["faces"])
    return (vol, 0.0)


def SurfaceVolumeCentroid(object_id):
    """(centroid point, (error x, error y, error z)) of a closed surface's volume this run made; None otherwise."""
    rec = _known(object_id, "SurfaceVolumeCentroid")
    if rec is None or not rec["closed"]:
        return None
    vol, cen = _s.mesh_volume(rec["verts"], rec["faces"])
    if cen is None:
        return None
    return (_s.point_out(cen), (0.0, 0.0, 0.0))


def SurfaceDomain(surface_id, direction):
    """The (start, end) domain of a surface in direction 0 (U) or 1 (V). A grid surface runs from 0 to its count less one; others from 0 to 1."""
    if direction not in (0, 1):
        raise ValueError("SurfaceDomain: direction is 0 (U) or 1 (V)")
    rec = _known(surface_id, "SurfaceDomain")
    if rec is None:
        return None
    grid = _grid_points(rec)
    if grid is not None:
        n = len(grid) if direction == 0 else len(grid[0])
        return [0.0, float(n - 1)]
    return [0.0, 1.0]


def SurfaceDegree(surface_id, direction=2):
    """The degree of a surface in direction 0 (U), 1 (V), or both as a pair (2). A mesh counts as degree 1."""
    rec = _known(surface_id, "SurfaceDegree")
    if rec is None:
        return None
    du, dv = rec.get("degree", (1, 1))
    if direction == 0:
        return du
    if direction == 1:
        return dv
    if direction == 2:
        return (du, dv)
    raise ValueError("SurfaceDegree: direction is 0, 1 or 2")


def SurfacePoints(surface_id, return_all=True):
    """The control points of a surface (its grid's points, or its corners for a flat or solid one)."""
    rec = _known(surface_id, "SurfacePoints")
    if rec is None:
        return None
    pts = rec.get("ctrl") or rec["verts"]
    return [_s.point_out(p) for p in pts]


def SurfacePointCount(surface_id):
    """(count u, count v) of a grid surface's control points; None for another kind."""
    rec = _known(surface_id, "SurfacePointCount")
    if rec is None or "ctrl_count" not in rec:
        return None
    return rec["ctrl_count"]


def SurfaceEditPoints(surface_id, return_parameters=False, return_all=True):
    """The edit points of a surface, as points. Parameter values aren't in Rodeo yet."""
    if return_parameters:
        raise NotImplementedError("SurfaceEditPoints: the parameters of the edit points aren't in Rodeo yet")
    return SurfacePoints(surface_id, return_all)


def SurfaceIsocurveDensity(surface_id, density=None):
    """The isocurve density, which is 0 for a surface in Rodeo (its boundary and knot wires only)."""
    rec = _known(surface_id, "SurfaceIsocurveDensity")
    if rec is None:
        return None
    if density is not None:
        raise NotImplementedError("SurfaceIsocurveDensity: setting the density isn't in Rodeo yet")
    return 0


def EvaluateSurface(surface_id, u, v):
    """The point at parameters u and v of a grid surface this run made, by blending its grid (0 to count less one). None otherwise."""
    rec = _known(surface_id, "EvaluateSurface")
    if rec is None:
        return None
    p = _grid_eval(rec, float(u), float(v))
    if p is None:
        return None
    return _s.point_out(p)


def SurfaceClosestPoint(surface_id, test_point):
    """The (u, v) of the point on a flat or grid surface this run made nearest to a point; None otherwise.

    For a flat surface the parameters are its plane's distances; for a grid, the nearest grid sample (not exact).
    """
    rec = _known(surface_id, "SurfaceClosestPoint")
    if rec is None:
        return None
    p = _c.pt(test_point)
    if p is None:
        raise ValueError("SurfaceClosestPoint needs a point")
    frame = _planar_frame(rec)
    if frame is not None:
        o, x, y, _n = frame
        d = _s.sub(p, o)
        return [_s.dot(d, x), _s.dot(d, y)]
    grid = _grid_points(rec)
    if grid is not None:
        best = None
        bd = None
        for i, row in enumerate(grid):
            for j, q in enumerate(row):
                dd = _s.dist(p, q)
                if bd is None or dd < bd:
                    best, bd = (float(i), float(j)), dd
        return [best[0], best[1]]
    return None


def SurfaceNormal(surface_id, uv_parameter):
    """The unit normal of a flat or grid surface at (u, v). None otherwise."""
    rec = _known(surface_id, "SurfaceNormal")
    if rec is None:
        return None
    u, v = float(uv_parameter[0]), float(uv_parameter[1])
    frame = _planar_frame(rec)
    if frame is not None:
        return tuple(frame[3])
    if _grid_points(rec) is None:
        return None
    h = 1e-3
    du = _s.sub(_grid_eval(rec, u + h, v), _grid_eval(rec, u - h, v))
    dv = _s.sub(_grid_eval(rec, u, v + h), _grid_eval(rec, u, v - h))
    n = _s.cross(du, dv)
    if _s.norm(n) < 1e-12:
        return None
    return _s.unit(n)


def SurfaceFrame(surface_id, uv_parameter):
    """(origin, x, y, normal) at (u, v) of a flat or grid surface this run made: a plane as a tuple. None otherwise."""
    rec = _known(surface_id, "SurfaceFrame")
    if rec is None:
        return None
    u, v = float(uv_parameter[0]), float(uv_parameter[1])
    frame = _planar_frame(rec)
    if frame is not None:
        o, x, y, n = frame
        return _plane_out(_s.add(o, _s.add(_s.mul(x, u), _s.mul(y, v))), x, y, n)
    if _grid_points(rec) is None:
        return None
    h = 1e-3
    p = _grid_eval(rec, u, v)
    du = _s.unit(_s.sub(_grid_eval(rec, u + h, v), _grid_eval(rec, u - h, v)))
    dv = _s.unit(_s.sub(_grid_eval(rec, u, v + h), _grid_eval(rec, u, v - h)))
    return _plane_out(p, du, dv, _s.unit(_s.cross(du, dv)))


def SurfaceSphere(surface_id):
    """(plane, radius) of a sphere this run made; None otherwise."""
    rec = _known(surface_id, "SurfaceSphere")
    if rec is None or rec["kind"] != "sphere":
        return None
    return (_plane_out(rec["centre"], (1, 0, 0), (0, 1, 0), (0, 0, 1)), rec["radius"])


def SurfaceCylinder(surface_id):
    """(plane, height, radius) of a cylinder this run made; None otherwise."""
    rec = _known(surface_id, "SurfaceCylinder")
    if rec is None or rec["kind"] != "cylinder":
        return None
    axis = rec["axis"]
    x, y = _s.perp_frame(axis)
    return (_plane_out(rec["base"], x, y, _s.unit(axis)), _s.norm(axis), rec["radius"])


def SurfaceCone(surface_id):
    """(plane, height, radius) of a cone this run made; None otherwise."""
    rec = _known(surface_id, "SurfaceCone")
    if rec is None or rec["kind"] != "cone":
        return None
    axis = rec["axis"]
    x, y = _s.perp_frame(axis)
    return (_plane_out(rec["base"], x, y, _s.unit(axis)), _s.norm(axis), rec["radius"])


def SurfaceTorus(surface_id):
    """(plane, major radius, minor radius) of a torus this run made; None otherwise."""
    rec = _known(surface_id, "SurfaceTorus")
    if rec is None or rec["kind"] != "torus":
        return None
    x, y = _s.perp_frame(rec["axis"])
    return (_plane_out(rec["centre"], x, y, rec["axis"]), rec["major"], rec["minor"])


def BrepClosestPoint(object_id, point):
    """(closest point, None, None, normal) on a surface this run made. Rodeo keeps no (u, v) for a mesh, so those are None.

    None for an object already in the drawing.
    """
    rec = _known(object_id, "BrepClosestPoint")
    if rec is None:
        return None
    p = _c.pt(point)
    if p is None:
        raise ValueError("BrepClosestPoint needs a point")
    q, n, _d = _closest_triangle(rec, p)
    return (_s.point_out(q), None, None, tuple(n) if n is not None else None)


# ---- drawing lines from surfaces ----------------------------------------------------------------

def DuplicateEdgeCurves(object_id, select=False):
    """The boundary of a surface this run made, drawn as closed polylines (a list of their ids). select is not used.

    None for an object already in the drawing.
    """
    rec = _known(object_id, "DuplicateEdgeCurves")
    if rec is None:
        return None
    out = []
    for loop in _s.naked_loops(rec["faces"]):
        out.append(_c.add_polyline([rec["verts"][i] for i in loop], True))
    return out


def DuplicateSurfaceBorder(surface_id, type=0):
    """The border of a surface this run made as curves: type 0 all, 1 the outer border, 2 the inner borders (holes). None otherwise."""
    rec = _known(surface_id, "DuplicateSurfaceBorder")
    if rec is None:
        return None
    if type not in (0, 1, 2):
        raise ValueError("DuplicateSurfaceBorder: type is 0 (both), 1 (exterior) or 2 (interior)")
    loops = _s.naked_loops(rec["faces"])
    if type in (1, 2) and loops:
        areas = [_s.mesh_area(rec["verts"], [loop])[0] for loop in loops]
        outer = areas.index(max(areas))
        if type == 1:
            loops = [loops[outer]]
        else:
            loops = [lp for k, lp in enumerate(loops) if k != outer]
    return [_c.add_polyline([rec["verts"][i] for i in loop], True) for loop in loops]


def ExtractIsoCurve(surface_id, parameter, direction):
    """Polylines through a grid surface this run made at the u (0), v (1) or both (2) parameters. None otherwise."""
    rec = _known(surface_id, "ExtractIsoCurve")
    if rec is None or _grid_points(rec) is None:
        return None
    grid = _grid_points(rec)
    u, v = float(parameter[0]), float(parameter[1])
    nu, nv = len(grid), len(grid[0])
    out = []
    if direction in (0, 2):
        pts = [_s.grid_bilinear(grid, u, j * (nv - 1) / float(_SAMPLE * 2 - 2)) for j in range(_SAMPLE * 2 - 1)]
        out.append(_c.add_polyline(pts, False))
    if direction in (1, 2):
        pts = [_s.grid_bilinear(grid, i * (nu - 1) / float(_SAMPLE * 2 - 2), v) for i in range(_SAMPLE * 2 - 1)]
        out.append(_c.add_polyline(pts, False))
    if direction not in (0, 1, 2):
        raise ValueError("ExtractIsoCurve: direction is 0 (U), 1 (V) or 2 (both)")
    return out


def IntersectSpheres(sphere_plane0, sphere_radius0, sphere_plane1, sphere_radius1):
    """Where two spheres meet: [0, point] when they touch, [1, circle centre, circle radius] for a circle, [2, centre, None] when they are the same, else None.

    A circle is given by its centre point, not a plane (Rodeo has no plane object yet).
    """
    o0 = _plane(sphere_plane0)[0]
    o1 = _plane(sphere_plane1)[0]
    res = _s.intersect_spheres(o0, float(sphere_radius0), o1, float(sphere_radius1))
    if res is None:
        return None
    res = list(res)
    res[1] = _s.point_out(res[1])
    if len(res) == 2:
        res.append(None)
    return res


def ReverseSurface(surface_id, direction):
    """Reverses a grid surface this run made: bit 1 reverses U, bit 2 reverses V, bit 4 swaps U and V. Returns True when it did."""
    rec = _known(surface_id, "ReverseSurface")
    if rec is None:
        raise NotImplementedError("ReverseSurface: only a surface this run made is in Rodeo for now")
    grid = _grid_points(rec)
    if grid is None:
        raise NotImplementedError("ReverseSurface: only grid surfaces are in Rodeo yet")
    d = int(direction)
    if d & 1:
        grid = list(reversed(grid))
    if d & 2:
        grid = [list(reversed(row)) for row in grid]
    if d & 4:
        grid = [list(row) for row in zip(*grid)]
    verts, faces = _s.surface_grid(grid, rec.get("closed_u", False), rec.get("closed_v", False))
    _remake(surface_id, verts, faces, "grid", rec["brep"], grid=grid, ctrl=rec.get("ctrl"), ctrl_count=rec.get("ctrl_count"), degree=rec.get("degree", (1, 1)))
    return True


def FlipSurface(surface_id, flip=None):
    """The normal of a flat surface this run made (a vector). With flip given, the faces are turned to match and the surface is drawn again (a new id).

    Returns the normal before the change. None for another kind of surface.
    """
    rec = _known(surface_id, "FlipSurface")
    if rec is None:
        return None
    frame = _planar_frame(rec)
    if frame is None:
        return None
    n = tuple(frame[3])
    if flip is None or bool(flip) == bool(rec.get("flipped", False)):
        return n
    faces = [list(reversed(f)) for f in rec["faces"]]
    _remake(surface_id, rec["verts"], faces, rec["kind"], rec["brep"], planar=True, flipped=bool(flip))
    return n
