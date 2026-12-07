# SPLINE oracle for dxfSpline.check.ts: ezdxf's reading of every SPLINE in a folder of DXF files, as JSON, so the
# check can measure Rodeo's sampled points against the true curves. Run it by hand, with a Python that has ezdxf in it
# (the samples' venv), then point the check at the JSON:
#   python -I dxfSpline.oracle.py <dxf folder> <out.json>
#   SPLINE_ORACLE=<out.json> npx tsx src/import/dxfSpline.check.ts
#
# For each SPLINE in a file's model space (unique by handle; blocks are left out, since an INSERT moves them), the
# curve is ezdxf's construction tool for it: the B-spline its control points, weights and knots give (or, for a fit-point
# spline, ezdxf's fit_points_to_cad_cv, AutoCAD's cubic through the fit points), flattened to a dense polyline. The
# flattening distance is 1e-7 of the control points' box diagonal, so the polyline is the curve to far below the
# check's tolerance. Heights are dropped: the curve is written in plan (x, y), as Rodeo draws a SPLINE.
#
# fit_cases: the fit-point splines the check builds as DXF text (the same numbers, written here). For a degree-3 open
# fit spline the reference is ezdxf's fit_points_to_cad_cv. ezdxf's fit interpolation is always cubic and has no
# closed form, so the other cases (degree 2, closed) have no reference: their cubic is written for comparison only.
import json
import math
import sys
from pathlib import Path

import ezdxf
from ezdxf.math import fit_points_to_cad_cv

SEG = 1e-7  # flattening distance, as a fraction of the box diagonal


def diagonal(points):
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return math.hypot(max(xs) - min(xs), max(ys) - min(ys))


def flatten(bspline, points):
    d = diagonal(points) * SEG
    if d <= 0:
        return [[float(points[0][0]), float(points[0][1])]]
    return [[float(v[0]), float(v[1])] for v in bspline.flattening(d, segments=16)]


def spline_record(e):
    d = e.dxf
    ctrl = [(float(v[0]), float(v[1])) for v in e.control_points]
    fit = [(float(v[0]), float(v[1])) for v in e.fit_points]
    rec = {
        "handle": d.handle,
        "degree": int(d.degree),
        "closed": bool(d.flags & 1),  # the 70 flags as ezdxf reads them (see dxfSpline.check.ts for the file-level bit)
        "rational": bool(d.flags & 4),
        "control": len(ctrl),
        "knots": len(e.knots),
        "fit": len(fit),
        "spans": len(set(e.knots[int(d.degree):len(ctrl) + 1])) - 1 if len(e.knots) else 0,
        # the diagonal of the control points' box (the fit points', when there are no control points): the tolerance is set by it
        "box": diagonal(ctrl if ctrl else fit),
        "source": "control" if len(ctrl) else "fit",
    }
    try:
        bs = e.construction_tool()
        pts = ctrl if ctrl else fit
        rec["curve"] = flatten(bs, pts)
        rec["error"] = None
    except Exception as err:  # a spline ezdxf cannot build is recorded, not fatal
        rec["curve"] = None
        rec["error"] = f"{type(err).__name__}: {err}"
    return rec


def fit_cases():
    # (name, degree, closed, points, tangents or None)
    wave = [(0.0, 0.0), (10.0, 4.0), (20.0, 0.0), (30.0, -6.0), (40.0, 2.0)]
    ring = [(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0), (0.0, 0.0)]
    bend = [(0.0, 0.0), (1.0, 0.01), (2.0, 0.0), (3.0, 8.0), (4.0, 0.0), (5.0, 0.01), (6.0, 0.0)]
    return [
        ("fit.deg3.open.tangents", 3, False, wave, [(1.0, 0.5), (1.0, -0.2)]),
        ("fit.deg3.open.no-tangents", 3, False, wave, None),
        ("fit.deg3.open.sharp-bend", 3, False, bend, None),
        ("fit.deg2.open", 2, False, wave, None),
        ("fit.deg3.closed", 3, True, ring, None),
        ("fit.deg2.closed", 2, True, ring, None),
    ]


def cases_record():
    out = []
    for name, degree, closed, points, tangents in fit_cases():
        cubic = fit_points_to_cad_cv(
            [(x, y, 0.0) for x, y in points],
            tangents=[(tx, ty, 0.0) for tx, ty in tangents] if tangents else None,
        )
        rec = {
            "name": name,
            "degree": degree,
            "closed": closed,
            "points": [list(p) for p in points],
            "tangents": [list(t) for t in tangents] if tangents else None,
            "cubic_curve": flatten(cubic, points),
            "cubic_box": diagonal([(float(v[0]), float(v[1])) for v in cubic.control_points]),
            # the degree-3 open case is AutoCAD's own rule (ezdxf's fit_points_to_cad_cv), the others have no reference
            "reference": "fit_points_to_cad_cv" if (degree == 3 and not closed) else None,
        }
        out.append(rec)
    return out


def main():
    root = Path(sys.argv[1]).resolve()
    out_path = Path(sys.argv[2])
    files = {}
    for path in sorted(root.rglob("*.dxf")):
        rel = path.relative_to(root).as_posix()
        try:
            doc = ezdxf.readfile(str(path))
        except Exception as err:
            files[rel] = {"error": f"{type(err).__name__}: {err}", "splines": []}
            continue
        seen = set()
        splines = []
        for e in doc.modelspace():
            if e.dxftype() != "SPLINE" or e.dxf.handle in seen:
                continue
            seen.add(e.dxf.handle)
            splines.append(spline_record(e))
        if splines:
            files[rel] = {"error": None, "splines": splines}
    doc = {
        "ezdxf": ezdxf.__version__,
        "root": str(root),
        "files": files,
        "fit_cases": cases_record(),
    }
    out_path.write_text(json.dumps(doc))
    total = sum(len(f["splines"]) for f in files.values())
    print(f"{total} SPLINE curves in {len(files)} files, {len(doc['fit_cases'])} fit cases -> {out_path}")


if __name__ == "__main__":
    main()
