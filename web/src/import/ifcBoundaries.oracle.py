# Space boundary oracle for ifc.check.ts: ifcopenshell's own reading of every IfcRelSpaceBoundary in one file, printed as
# JSON, so the check can compare Rodeo's per-boundary areas with it. Run by the check as
#   python -I ifcBoundaries.oracle.py <file.ifc>
# (the check sets IFC_PYTHON to a Python with ifcopenshell in it). Each surface's area is in square metres: a plane bounded
# by polylines by its exact polygon areas; an IfcSurfaceOfLinearExtrusion over a polyline profile as its length times its
# depth; any other surface tessellated by ifcopenshell's geometry kernel, as the sum of its triangles' areas. A surface the
# oracle can't measure gives null and the reason. Entity ids are the file's #numbers.
#
# An arc profile (an IfcTrimmedCurve on an IfcCircle, the Clinic's eight) is read here by hand, not by Rodeo's closed form and
# not by the kernel (which gives no faces for an open profile): the arc's placement matrix and its radius and trims are read
# from the file, the trims in the file's own plane-angle unit, and the arc's length is the sum of the chords of 50 000 steps
# along it. Only the sense-agreeing trims are read (no Clinic arc is reversed); a trim by point is refused.
import json
import math
import sys

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.placement
import ifcopenshell.util.unit


def triangle_area(t):
    v = t.verts
    pts = [(v[i], v[i + 1], v[i + 2]) for i in range(0, len(v), 3)]
    total = 0.0
    fs = t.faces
    for i in range(0, len(fs), 3):
        a, b, c = pts[fs[i]], pts[fs[i + 1]], pts[fs[i + 2]]
        u = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
        w = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
        x = u[1] * w[2] - u[2] * w[1]
        y = u[2] * w[0] - u[0] * w[2]
        z = u[0] * w[1] - u[1] * w[0]
        total += (x * x + y * y + z * z) ** 0.5 / 2
    return total


def polyline_points(curve):
    # the points of an IfcPolyline, or of an IfcCompositeCurve whose segments are all polylines (their points in order,
    # a segment's start shared with the one before it dropped); None for any other curve
    if curve is None:
        return None
    if curve.is_a("IfcPolyline"):
        return [(list(p.Coordinates) + [0.0, 0.0, 0.0])[:3] for p in curve.Points]
    if curve.is_a("IfcCompositeCurve"):
        out = []
        for seg in curve.Segments:
            pts = polyline_points(seg.ParentCurve)
            if pts is None:
                return None
            out.extend(pts if not out else pts[1:])
        return out
    return None


def polyline_bounded(surface):
    # true when the plane's outer boundary and every inner one are polylines (or composites of them)
    curves = [surface.OuterBoundary] + list(surface.InnerBoundaries)
    return all(polyline_points(c) is not None for c in curves)


def loop_area(curve, scale):
    # the area of a closed polygon's points by Newell's vector area, in square metres
    pts = polyline_points(curve)
    n = [0.0, 0.0, 0.0]
    for a, b in zip(pts, pts[1:] + pts[:1]):
        n[0] += a[1] * b[2] - a[2] * b[1]
        n[1] += a[2] * b[0] - a[0] * b[2]
        n[2] += a[0] * b[1] - a[1] * b[0]
    return math.hypot(*n) / 2 * scale * scale


def plane_angle_factor(model):
    # radians per plane-angle unit, from the file's unit assignment: the DEGREE conversion here (or a radian SI unit)
    for unit in model.by_type("IfcUnitAssignment")[0].Units:
        if unit.is_a("IfcConversionBasedUnit") and unit.UnitType == "PLANEANGLEUNIT":
            base = unit.ConversionFactor.UnitComponent
            if base.Name != "RADIAN":
                raise ValueError(f"plane angle unit over {base.Name}")
            return float(unit.ConversionFactor.ValueComponent.wrappedValue)
        if unit.is_a("IfcSIUnit") and unit.UnitType == "PLANEANGLEUNIT" and unit.Name == "RADIAN":
            return 1.0
    return 1.0


def trim_value(trims):
    # one trim as a number in the plane-angle unit; a trim by point (an entity, not a number) is refused
    value = getattr(trims[0], "wrappedValue", None) if trims else None
    if value is None:
        raise ValueError("trim by point")
    return float(value)


def arc_length(model, curve, steps=50000):
    # the length of an arc profile's IfcTrimmedCurve on an IfcCircle, in the file's length unit: the chords of its points
    basis = curve.BasisCurve
    if basis is None or not basis.is_a("IfcCircle"):
        raise ValueError(f"trimmed {basis.is_a() if basis is not None else 'none'}")
    if not curve.SenseAgreement:
        raise ValueError("a reversed trim")
    factor = plane_angle_factor(model)
    t1 = trim_value(curve.Trim1) * factor
    t2 = trim_value(curve.Trim2) * factor
    span = (t2 - t1) % (2 * math.pi) or 2 * math.pi
    m = ifcopenshell.util.placement.get_axis2placement(basis.Position)
    radius = float(basis.Radius)

    def at(angle):
        v = (radius * math.cos(angle), radius * math.sin(angle), 0.0)
        return [sum(float(m[i][j]) * v[j] for j in range(3)) for i in range(3)]

    total = 0.0
    prev = at(t1)
    for k in range(1, steps + 1):
        cur = at(t1 + span * k / steps)
        total += math.dist(prev, cur)
        prev = cur
    return total


def extrusion_area(model, surface, scale):
    # the profile's curve must be a polyline of points or an arc (see arc_length); any other curve is refused, so no area is guessed
    profile = surface.SweptCurve
    if profile is None or not profile.is_a("IfcArbitraryOpenProfileDef"):
        raise ValueError(f"profile of a {profile.is_a() if profile is not None else 'none'}")
    curve = profile.Curve
    if curve is not None and curve.is_a("IfcTrimmedCurve"):
        return arc_length(model, curve) * surface.Depth * scale * scale
    if curve is None or not curve.is_a("IfcPolyline"):
        raise ValueError(f"profile curve of a {curve.is_a() if curve is not None else 'none'}")
    pts = [(list(p.Coordinates) + [0.0, 0.0, 0.0])[:3] for p in curve.Points]
    length = 0.0
    for a, b in zip(pts, pts[1:]):
        length += math.dist(a, b)
    return length * surface.Depth * scale * scale


def main(path):
    model = ifcopenshell.open(path)
    scale = ifcopenshell.util.unit.calculate_unit_scale(model)
    settings = ifcopenshell.geom.settings()
    rows = []
    for rel in model.by_type("IfcRelSpaceBoundary"):
        level = 2 if rel.is_a("IfcRelSpaceBoundary2ndLevel") else (1 if rel.is_a("IfcRelSpaceBoundary1stLevel") else 0)
        cg = rel.ConnectionGeometry
        surface = cg.SurfaceOnRelatingElement if cg is not None else None
        area = None
        reason = None
        if surface is None:
            reason = "no surface"
        elif surface.is_a("IfcSurfaceOfLinearExtrusion"):
            # the kernel can't mesh an extrusion surface of a profile, so its area is the profile polyline's length times
            # the depth, both in metres: the lengths are read from the points, not from Rodeo's curve reader
            try:
                area = extrusion_area(model, surface, scale)
            except ValueError as err:
                reason = f"IfcSurfaceOfLinearExtrusion: {err}"
        elif surface.is_a("IfcCurveBoundedPlane") and polyline_bounded(surface):
            # a plane bounded by polylines is measured exactly (the polygons' vector areas), since the kernel's tessellation
            # of a near-degenerate outline is off by its own tolerance (AC20-FZK-Haus: 3.4e-5 m² on a 10 m² face)
            outer = loop_area(surface.OuterBoundary, scale)
            for inner in surface.InnerBoundaries:
                outer -= loop_area(inner, scale)
            area = outer
        else:
            try:
                area = triangle_area(ifcopenshell.geom.create_shape(settings, surface))
            except Exception as err:  # the kernel's refusal is data for the check, not a crash
                reason = f"{surface.is_a()}: {str(err)[:120]}"
        rows.append({
            "rel": rel.id(),
            "class": rel.is_a(),
            "level": level,
            "space": rel.RelatingSpace.id() if rel.RelatingSpace is not None else None,
            "element": rel.RelatedBuildingElement.id() if rel.RelatedBuildingElement is not None else None,
            "physical": str(rel.PhysicalOrVirtualBoundary),
            "internal": str(rel.InternalOrExternalBoundary),
            "parent": rel.ParentBoundary.id() if level and getattr(rel, "ParentBoundary", None) is not None else None,
            "corresponding": rel.CorrespondingBoundary.id() if level == 2 and getattr(rel, "CorrespondingBoundary", None) is not None else None,
            "area_m2": area,
            "reason": reason,
        })
    json.dump({"schema": model.schema, "boundaries": rows}, sys.stdout)


if __name__ == "__main__":
    main(sys.argv[1])
