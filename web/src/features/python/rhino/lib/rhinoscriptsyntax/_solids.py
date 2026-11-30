"""Geometry for the surface and mesh families: faces, solids and their measures. Pure Python, no drawing.

Everything here works in plain numbers in the drawing's units. A mesh is (verts, faces): verts is a list
of (x, y, z) tuples, faces a list of vertex-index lists (3 for a triangle, 4 for a quad). A closed solid's
faces point outward. A surface that isn't closed keeps the orientation it was built with, made consistent
across its faces. The surface and mesh modules turn these into drawn meshes (see surface.py).
"""

import math as _math

try:
    from Rhino.Geometry import Point3d as _Point3d
except ImportError:
    _Point3d = None

EPS = 1e-9


def point_out(p):
    """A point as Rhino.Geometry.Point3d when that class exists, else an (x, y, z) tuple of floats."""
    q = (float(p[0]), float(p[1]), float(p[2]))
    if _Point3d is not None:
        return _Point3d(q[0], q[1], q[2])
    return q


# ---- vectors ----------------------------------------------------------------------------------

def add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def mul(a, k):
    return (a[0] * k, a[1] * k, a[2] * k)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def norm(a):
    return _math.sqrt(dot(a, a))


def dist(a, b):
    return norm(sub(a, b))


def unit(a):
    n = norm(a)
    if n < EPS:
        raise ValueError("a zero vector has no direction")
    return mul(a, 1.0 / n)


def perp_frame(n):
    """Two unit vectors (e1, e2) across the unit direction of n, with cross(e1, e2) along n."""
    n = unit(n)
    a = (1.0, 0.0, 0.0) if abs(n[0]) < 0.9 else (0.0, 1.0, 0.0)
    e1 = unit(cross(n, a))
    e2 = cross(n, e1)
    return e1, e2


def axis_matrix(axis, deg):
    """The 3x3 rotation (rows) by deg about an axis, by the right-hand rule."""
    k = unit(axis)
    t = _math.radians(deg)
    c, s = _math.cos(t), _math.sin(t)
    x, y, z = k
    return [[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
            [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
            [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]]


def mat_vec(m, v):
    return (m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
            m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
            m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2])


def matrix_between(a, b):
    """The rotation that takes the unit direction a to the unit direction b (the smallest one)."""
    a, b = unit(a), unit(b)
    c = cross(a, b)
    s = norm(c)
    d = dot(a, b)
    if s < 1e-12:
        if d > 0:
            return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
        e1, _e2 = perp_frame(a)
        return axis_matrix(e1, 180.0)
    return axis_matrix(c, _math.degrees(_math.atan2(s, d)))


def dist_to_line(p, a, b):
    d = unit(sub(b, a))
    v = sub(p, a)
    return norm(sub(v, mul(d, dot(v, d))))


# ---- mesh bookkeeping -------------------------------------------------------------------------

def clean(face):
    """A face without repeated corners in a row (a quad that closes on a pole is a triangle)."""
    out = []
    for i in face:
        if not out or out[-1] != i:
            out.append(i)
    while len(out) > 1 and out[0] == out[-1]:
        out.pop()
    return out


def edge_counts(faces):
    """How many faces use each edge: {(low, high): count}."""
    cnt = {}
    for f in faces:
        n = len(f)
        for k in range(n):
            a, b = f[k], f[(k + 1) % n]
            key = (a, b) if a < b else (b, a)
            cnt[key] = cnt.get(key, 0) + 1
    return cnt


def used_vertices(faces):
    return sorted(set(i for f in faces for i in f))


def is_closed(faces):
    """Every edge is shared by exactly two faces."""
    cnt = edge_counts(faces)
    return len(cnt) > 0 and all(c == 2 for c in cnt.values())


def is_manifold(faces):
    """Every edge is shared by one or two faces (a naked edge or a seam, never three)."""
    return all(c <= 2 for c in edge_counts(faces).values())


def naked_loops(faces):
    """The boundary of a surface as loops of vertex indexes: the edges that belong to one face only, chained."""
    nxt = {}
    cnt = {}
    for f in faces:
        n = len(f)
        for k in range(n):
            a, b = f[k], f[(k + 1) % n]
            key = (a, b) if a < b else (b, a)
            cnt[key] = cnt.get(key, 0) + 1
    # directed naked edges, taken from the face that owns them
    for f in faces:
        n = len(f)
        for k in range(n):
            a, b = f[k], f[(k + 1) % n]
            key = (a, b) if a < b else (b, a)
            if cnt[key] == 1:
                nxt.setdefault(a, []).append(b)
    loops = []
    used = set()
    for start in sorted(nxt):
        for b0 in nxt[start]:
            if (start, b0) in used:
                continue
            loop = [start]
            used.add((start, b0))
            cur = b0
            guard = 0
            while cur != start and guard < 100000:
                loop.append(cur)
                cands = [c for c in nxt.get(cur, []) if (cur, c) not in used]
                if not cands:
                    break
                used.add((cur, cands[0]))
                cur = cands[0]
                guard += 1
            loops.append(loop)
    return loops


def signed_volume(verts, faces):
    """The volume enclosed by the faces, signed: positive when they point outward."""
    v = 0.0
    for f in faces:
        p0 = verts[f[0]]
        for k in range(1, len(f) - 1):
            v += dot(p0, cross(verts[f[k]], verts[f[k + 1]]))
    return v / 6.0


def orient(verts, faces, closed):
    """The faces with one consistent orientation: neighbours traverse their shared edge in opposite ways.

    For a closed mesh the whole is turned, if need be, to point outward (positive signed volume).
    """
    faces = [list(f) for f in faces]
    edges = {}
    for fi, f in enumerate(faces):
        n = len(f)
        for k in range(n):
            a, b = f[k], f[(k + 1) % n]
            key = (a, b) if a < b else (b, a)
            edges.setdefault(key, []).append(fi)
    done = [False] * len(faces)
    for start in range(len(faces)):
        if done[start]:
            continue
        done[start] = True
        queue = [start]
        while queue:
            fi = queue.pop()
            f = faces[fi]
            n = len(f)
            for k in range(n):
                a, b = f[k], f[(k + 1) % n]
                key = (a, b) if a < b else (b, a)
                for gi in edges[key]:
                    if gi == fi or done[gi]:
                        continue
                    g = faces[gi]
                    m = len(g)
                    same = any(g[j] == a and g[(j + 1) % m] == b for j in range(m))
                    if same:
                        g.reverse()
                    done[gi] = True
                    queue.append(gi)
    if closed and signed_volume(verts, faces) < 0:
        faces = [list(reversed(f)) for f in faces]
    return faces


def tri_fan(face):
    """A face as triangles (fan from its first corner)."""
    return [(face[0], face[k], face[k + 1]) for k in range(1, len(face) - 1)]


def triangles(faces):
    out = []
    for f in faces:
        out.extend(tri_fan(f))
    return out


# ---- measures ---------------------------------------------------------------------------------

def mesh_volume(verts, faces):
    """(volume, centroid) of a closed mesh: the volume is positive; the centroid is None when it has no volume."""
    v = 0.0
    c = (0.0, 0.0, 0.0)
    for a, b, d in triangles(faces):
        pa, pb, pc = verts[a], verts[b], verts[d]
        vt = dot(pa, cross(pb, pc)) / 6.0
        v += vt
        c = add(c, mul(add(add(pa, pb), pc), vt / 4.0))
    if abs(v) < EPS:
        return 0.0, None
    return abs(v), mul(c, 1.0 / v)


def mesh_area(verts, faces):
    """(area, centroid of area) of a mesh, from its triangles; the centroid is None for no area."""
    a_tot = 0.0
    c = (0.0, 0.0, 0.0)
    for a, b, d in triangles(faces):
        pa, pb, pc = verts[a], verts[b], verts[d]
        area = norm(cross(sub(pb, pa), sub(pc, pa))) / 2.0
        a_tot += area
        c = add(c, mul(add(add(pa, pb), pc), area / 3.0))
    if a_tot < EPS:
        return 0.0, None
    return a_tot, mul(c, 1.0 / a_tot)


def face_normal(verts, face):
    """The unit normal of a face by Newell's rule (the direction its corners turn about)."""
    n = (0.0, 0.0, 0.0)
    m = len(face)
    for k in range(m):
        p = verts[face[k]]
        q = verts[face[(k + 1) % m]]
        n = (n[0] + (p[1] - q[1]) * (p[2] + q[2]),
             n[1] + (p[2] - q[2]) * (p[0] + q[0]),
             n[2] + (p[0] - q[0]) * (p[1] + q[1]))
    if norm(n) < EPS:
        return None
    return unit(n)


def bounds(verts):
    """(min corner, max corner) of the points."""
    lo = [min(p[k] for p in verts) for k in range(3)]
    hi = [max(p[k] for p in verts) for k in range(3)]
    return tuple(lo), tuple(hi)


def is_planar(verts, faces, tol):
    """True when every vertex is within tol of one plane (through the first non-collinear three)."""
    pts = [verts[i] for i in used_vertices(faces)]
    if len(pts) < 3:
        return True
    n = None
    for i in range(1, len(pts)):
        for j in range(i + 1, len(pts)):
            c = cross(sub(pts[i], pts[0]), sub(pts[j], pts[0]))
            if norm(c) > 1e-9 * max(1.0, norm(sub(pts[i], pts[0])) * norm(sub(pts[j], pts[0]))):
                n = unit(c)
                break
        if n is not None:
            break
    if n is None:
        return True
    return all(abs(dot(sub(p, pts[0]), n)) <= tol for p in pts)


def closest_on_triangle(p, a, b, c):
    """The point of triangle abc nearest to p (Ericson's method)."""
    ab = sub(b, a)
    ac = sub(c, a)
    ap = sub(p, a)
    d1 = dot(ab, ap)
    d2 = dot(ac, ap)
    if d1 <= 0 and d2 <= 0:
        return a
    bp = sub(p, b)
    d3 = dot(ab, bp)
    d4 = dot(ac, bp)
    if d3 >= 0 and d4 <= d3:
        return b
    vc = d1 * d4 - d3 * d2
    if vc <= 0 and d1 >= 0 and d3 <= 0:
        return add(a, mul(ab, d1 / (d1 - d3)))
    cp = sub(p, c)
    d5 = dot(ab, cp)
    d6 = dot(ac, cp)
    if d6 >= 0 and d5 <= d6:
        return c
    vb = d5 * d2 - d1 * d6
    if vb <= 0 and d2 >= 0 and d6 <= 0:
        return add(a, mul(ac, d2 / (d2 - d6)))
    va = d3 * d6 - d5 * d4
    if va <= 0 and (d4 - d3) >= 0 and (d5 - d6) >= 0:
        return add(b, mul(sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))))
    denom = 1.0 / (va + vb + vc)
    return add(a, add(mul(ab, vb * denom), mul(ac, vc * denom)))


def closest_point(verts, faces, p):
    """(point, distance) of the mesh's surface nearest p."""
    best = None
    bd = None
    for a, b, c in triangles(faces):
        q = closest_on_triangle(p, verts[a], verts[b], verts[c])
        d = dist(p, q)
        if bd is None or d < bd:
            best, bd = q, d
    return best, bd


def ray_hits(o, d, a, b, c):
    """True when the ray from o along unit d crosses triangle abc ahead of o (Moller-Trumbore)."""
    e1 = sub(b, a)
    e2 = sub(c, a)
    h = cross(d, e2)
    det = dot(e1, h)
    if abs(det) < 1e-14:
        return False
    f = 1.0 / det
    s = sub(o, a)
    u = f * dot(s, h)
    if u < 0 or u > 1:
        return False
    q = cross(s, e1)
    v = f * dot(d, q)
    if v < 0 or u + v > 1:
        return False
    return f * dot(e2, q) > 1e-12


def inside_closed(verts, faces, p):
    """True when p is inside a closed mesh: a ray from p crosses its faces an odd number of times."""
    d = unit((0.3711, 0.5573, 0.7417))
    n = 0
    for a, b, c in triangles(faces):
        if ray_hits(p, d, verts[a], verts[b], verts[c]):
            n += 1
    return n % 2 == 1


def triangle_contains(p, a, b, c, tol):
    """True when p lies in triangle abc (in its plane, to within tol)."""
    n = cross(sub(b, a), sub(c, a))
    nn = norm(n)
    if nn < EPS:
        return False
    n = mul(n, 1.0 / nn)
    if abs(dot(sub(p, a), n)) > tol:
        return False
    s1 = dot(cross(sub(b, a), sub(p, a)), n)
    s2 = dot(cross(sub(c, b), sub(p, b)), n)
    s3 = dot(cross(sub(a, c), sub(p, c)), n)
    return s1 >= -tol and s2 >= -tol and s3 >= -tol


# ---- polylines --------------------------------------------------------------------------------

def without_repeat(pts):
    """A closed outline's points with the closing repeat of the first point removed."""
    pts = list(pts)
    if len(pts) > 1 and dist(pts[0], pts[-1]) < 1e-9:
        pts.pop()
    return pts


def param_point(pts, s, closed):
    """The point a fraction s (0 to 1) of the way along an arc-length walk of a polyline."""
    segs = []
    n = len(pts)
    last = n if closed else n - 1
    for i in range(last):
        a, b = pts[i], pts[(i + 1) % n]
        segs.append((a, b, dist(a, b)))
    total = sum(L for _a, _b, L in segs)
    if total < EPS:
        return pts[0]
    target = min(max(s, 0.0), 1.0) * total
    acc = 0.0
    for a, b, L in segs:
        if L > 0 and acc + L >= target - 1e-12:
            t = (target - acc) / L
            return add(a, mul(sub(b, a), t))
        acc += L
    return pts[-1] if not closed else pts[0]


def resample(pts, count, closed):
    """count points spaced evenly by arc length along a polyline (a closed one goes round once)."""
    if count < 2:
        raise ValueError("resampling needs at least two points")
    if closed:
        return [param_point(pts, k / float(count), True) for k in range(count)]
    return [param_point(pts, k / float(count - 1), False) for k in range(count)]


# ---- shapes -----------------------------------------------------------------------------------

def triangulate(pts):
    """Triangles (index triples) of a simple planar polygon, by ear clipping. Ears keep the polygon's turn."""
    n = len(pts)
    if n < 3:
        raise ValueError("a face needs three corners")
    nrm = (0.0, 0.0, 0.0)
    for k in range(n):
        p, q = pts[k], pts[(k + 1) % n]
        nrm = (nrm[0] + (p[1] - q[1]) * (p[2] + q[2]),
               nrm[1] + (p[2] - q[2]) * (p[0] + q[0]),
               nrm[2] + (p[0] - q[0]) * (p[1] + q[1]))
    if norm(nrm) < EPS:
        raise ValueError("the outline doesn't lie in a plane")
    e1, e2 = perp_frame(nrm)
    xy = [(dot(p, e1), dot(p, e2)) for p in pts]

    def area2(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    def inside(p, a, b, c):
        s1 = area2(a, b, p)
        s2 = area2(b, c, p)
        s3 = area2(c, a, p)
        return s1 >= -EPS and s2 >= -EPS and s3 >= -EPS

    idx = list(range(n))
    out = []
    guard = 0
    while len(idx) > 3:
        guard += 1
        if guard > 4 * n * n + 10:
            raise ValueError("the outline crosses itself")
        m = len(idx)
        found = False
        for i in range(m):
            ia, ib, ic = idx[i - 1], idx[i], idx[(i + 1) % m]
            a, b, c = xy[ia], xy[ib], xy[ic]
            if area2(a, b, c) <= EPS:
                continue
            ok = True
            for j in idx:
                if j in (ia, ib, ic):
                    continue
                if inside(xy[j], a, b, c):
                    ok = False
                    break
            if ok:
                out.append((ia, ib, ic))
                del idx[i]
                found = True
                break
        if not found:
            raise ValueError("the outline crosses itself or is not simple")
    out.append(tuple(idx))
    return out


def rings_mesh(rings, closed_ring, cap_first=False, cap_last=False):
    """A tube through rings of points, one ring after another: verts and quad faces between neighbours.

    Each ring is a list of points; closed_ring joins a ring's last point to its first.
    """
    verts = []
    base = []
    for r in rings:
        base.append(len(verts))
        verts.extend(r)
    faces = []
    m = len(rings)
    k = len(rings[0])
    for i in range(m - 1):
        for j in range(k if closed_ring else k - 1):
            j2 = (j + 1) % k
            faces.append([base[i] + j, base[i + 1] + j, base[i + 1] + j2, base[i] + j2])
    if closed_ring and cap_first:
        for t in triangulate(rings[0]):
            faces.append([base[0] + t[0], base[0] + t[2], base[0] + t[1]])
    if closed_ring and cap_last:
        for t in triangulate(rings[-1]):
            faces.append([base[-1] + t[0], base[-1] + t[1], base[-1] + t[2]])
    return verts, faces


def loft(a, b, closed=False):
    """A ruled surface between two polylines of equal count (a's point i joins b's point i). closed joins the ends."""
    if len(a) != len(b):
        raise ValueError("a loft needs polylines of the same count")
    return rings_mesh([list(a), list(b)], closed)


def extrude(poly, vec, closed, cap):
    """The polyline pushed along vec: a tube (an open outline) or a solid with caps (a closed one, when cap)."""
    bottom = list(poly)
    top = [add(p, vec) for p in bottom]
    verts, faces = rings_mesh([bottom, top], closed, cap_first=cap and closed, cap_last=cap and closed)
    return verts, faces


def sweep(profile, rail, closed_profile):
    """A profile carried along a rail of stations, turned at each station by the rotation that takes the first tangent onto the local one.

    The profile keeps its offsets from the rail's first station. Rings are then joined as a tube.
    """
    if len(rail) < 2:
        raise ValueError("a rail needs two points")
    p0 = rail[0]
    t0 = unit(sub(rail[1], rail[0]))
    local = [sub(p, p0) for p in profile]
    rings = []
    for i, s in enumerate(rail):
        if i == 0:
            t = t0
        elif i == len(rail) - 1:
            t = unit(sub(rail[i], rail[i - 1]))
        else:
            t = unit(add(unit(sub(rail[i], rail[i - 1])), unit(sub(rail[i + 1], rail[i]))))
        m = matrix_between(t0, t)
        rings.append([add(s, mat_vec(m, q)) for q in local])
    return rings_mesh(rings, closed_profile)


def revolve(profile, p0, p1, a0, a1, steps, closed_profile=False):
    """A profile turned about the axis from p0 to p1, from angle a0 to a1 degrees in `steps` steps.

    A full turn joins its last step to its first. Points of the profile on the axis stay one vertex.
    """
    axis = unit(sub(p1, p0))
    span = a1 - a0
    full = abs(abs(span) - 360.0) < 1e-9
    nring = steps if full else steps + 1
    K = len(profile)
    verts = []
    idx = []
    for k, q in enumerate(profile):
        row = []
        on_axis = dist_to_line(q, p0, p1) < 1e-9
        for j in range(nring):
            if on_axis and j > 0:
                row.append(row[0])
                continue
            ang = a0 + span * j / float(steps)
            rel = sub(q, p0)
            m = axis_matrix(axis, ang)
            verts.append(add(p0, mat_vec(m, rel)))
            row.append(len(verts) - 1)
        idx.append(row)
    faces = []
    kmax = K if closed_profile else K - 1
    for k in range(kmax):
        k2 = (k + 1) % K
        for j in range(nring - 1 if not full else nring):
            j2 = (j + 1) % nring
            if not full and j2 == 0:
                continue
            faces.append(clean([idx[k][j], idx[k2][j], idx[k2][j2], idx[k][j2]]))
    faces = [f for f in faces if len(f) >= 3]
    return verts, faces


def surface_grid(grid, closed_u, closed_v):
    """Quad faces of a grid of points: grid[i][j] is u index i, v index j. Flattened row by row (u then v)."""
    nu = len(grid)
    nv = len(grid[0])
    verts = []
    for i in range(nu):
        for j in range(nv):
            verts.append(grid[i][j])

    def at(i, j):
        return i * nv + j

    faces = []
    iu = nu if closed_u else nu - 1
    iv = nv if closed_v else nv - 1
    for i in range(iu):
        for j in range(iv):
            faces.append(clean([at(i, j), at((i + 1) % nu, j), at((i + 1) % nu, (j + 1) % nv), at(i, (j + 1) % nv)]))
    return verts, faces


def box(corners):
    """A box from 8 corners: the 4 bottom corners counter-clockwise, then the 4 top corners above them."""
    c = list(corners)
    faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
    return c, orient(c, faces, True)


def sphere(centre, radius, nu=16, nv=8):
    """A sphere as nu segments round and nv bands from pole to pole (pole vertices are shared)."""
    prof = []
    for k in range(nv + 1):
        th = _math.pi * k / nv
        prof.append((radius * _math.sin(th), radius * _math.cos(th)))
    e1 = (1.0, 0.0, 0.0)
    pts = [add(centre, add(mul(e1, a), (0.0, 0.0, b))) for a, b in prof]
    verts, faces = revolve(pts, centre, add(centre, (0.0, 0.0, 1.0)), 0.0, 360.0, nu)
    return verts, orient(verts, faces, True)


def torus(centre, axis, major, minor, nmajor=24, nminor=12):
    """A torus about axis through centre: the circle of radius minor turned about the axis at distance major."""
    e1, _e2 = perp_frame(axis)
    n = unit(axis)
    prof = []
    for k in range(nminor):
        ph = 2 * _math.pi * k / nminor
        prof.append(add(centre, add(mul(e1, major + minor * _math.cos(ph)), mul(n, minor * _math.sin(ph)))))
    verts, faces = revolve(prof, centre, add(centre, n), 0.0, 360.0, nmajor, closed_profile=True)
    return verts, orient(verts, faces, True)


def circle_points(centre, normal, radius, n):
    """n points round a circle, counter-clockwise seen from the normal's tip."""
    e1, e2 = perp_frame(normal)
    return [add(centre, add(mul(e1, radius * _math.cos(2 * _math.pi * k / n)), mul(e2, radius * _math.sin(2 * _math.pi * k / n))))
            for k in range(n)]


def cylinder(base, axis_vec, radius, cap=True, n=24):
    """A cylinder from a base point along axis_vec (its length is the height), of a radius, with caps when asked."""
    ring = circle_points(base, axis_vec, radius, n)
    verts, faces = extrude(ring, axis_vec, True, cap)
    return verts, orient(verts, faces, True)


def cone(base, axis_vec, radius, cap=True, n=24):
    """A cone from a base point to its tip (base + axis_vec), with the base as a cap when asked."""
    ring = circle_points(base, axis_vec, radius, n)
    tip = add(base, axis_vec)
    verts = list(ring) + [tip]
    apex = n
    faces = [[j, (j + 1) % n, apex] for j in range(n)]
    if cap:
        for t in triangulate(ring):
            faces.append(list(t))
    return verts, orient(verts, faces, True)


def truncated_cone(base, axis_vec, r_base, r_top, cap=True, n=24):
    """A truncated cone: a ring of radius r_base at base and one of r_top at base + axis_vec."""
    a = circle_points(base, axis_vec, r_base, n)
    b = circle_points(add(base, axis_vec), axis_vec, r_top, n)
    verts, faces = rings_mesh([a, b], True, cap_first=cap, cap_last=cap)
    return verts, orient(verts, faces, True)


def pipe(rail, radius, cap=True, n=12):
    """A round pipe along a polyline (open or closed); mitred frames at the corners. Caps flat at the ends when asked."""
    rings = []
    m = len(rail)
    for i in range(m):
        if i == 0:
            t = unit(sub(rail[1], rail[0]))
        elif i == m - 1:
            t = unit(sub(rail[m - 1], rail[m - 2]))
        else:
            t = unit(add(unit(sub(rail[i], rail[i - 1])), unit(sub(rail[i + 1], rail[i]))))
        rings.append(circle_points(rail[i], t, radius, n))
    verts, faces = rings_mesh(rings, True, cap_first=cap, cap_last=cap)
    return verts, orient(verts, faces, True)


def planar_face(pts):
    """A closed planar outline as a face mesh: ear-clipped triangles (concave outlines too)."""
    pts = without_repeat(pts)
    tris = triangulate(pts)
    return list(pts), [list(t) for t in tris]


def surface_from_corners(pts):
    """A surface from 3 corners (one triangle) or 4 (one quad)."""
    if len(pts) not in (3, 4):
        raise ValueError("a surface needs 3 or 4 corner points")
    return list(pts), [list(range(len(pts)))]


def coons(bottom, right, top, left, n):
    """A Coons patch sampled n by n from four boundary polylines.

    bottom runs u from 0 to 1 (its ends are the corners at v 0); right runs v from 0 to 1 (at u 1); top and left
    are given in the same senses as bottom and right, so top runs u from 0 to 1 and left runs v from 0 to 1.
    Returns grid[i][j] (i along u, j along v).
    """
    A = bottom[0]
    B = bottom[-1]
    C = top[-1]
    D = top[0]
    grid = []
    for i in range(n):
        u = i / float(n - 1)
        bu = param_point(bottom, u, False)
        tu = param_point(top, u, False)
        row = []
        for j in range(n):
            v = j / float(n - 1)
            lv = param_point(left, v, False)
            rv = param_point(right, v, False)
            p = add(mul(bu, 1 - v), mul(tu, v))
            p = add(p, mul(lv, 1 - u))
            p = add(p, mul(rv, u))
            corners = add(add(mul(A, (1 - u) * (1 - v)), mul(B, u * (1 - v))),
                          add(mul(D, (1 - u) * v), mul(C, u * v)))
            row.append(sub(p, corners))
        grid.append(row)
    return grid


def bspline_eval(ctrl, deg_u, deg_v, knots_u, knots_v, nu, nv):
    """Samples of a tensor-product B-spline: ctrl[i][j] control points, clamped knot vectors (full length)."""
    nU = len(ctrl)
    nV = len(ctrl[0])

    def basis(i, p, t, U):
        if p == 0:
            if U[i] <= t < U[i + 1]:
                return 1.0
            if t == U[-1] and U[i] < U[i + 1] and U[i + 1] == U[-1]:
                return 1.0
            return 0.0
        left = 0.0
        right = 0.0
        d1 = U[i + p] - U[i]
        if d1 > 0:
            left = (t - U[i]) / d1 * basis(i, p - 1, t, U)
        d2 = U[i + p + 1] - U[i + 1]
        if d2 > 0:
            right = (U[i + p + 1] - t) / d2 * basis(i + 1, p - 1, t, U)
        return left + right

    grid = []
    for a in range(nu):
        su = a / float(nu - 1)
        tu = knots_u[deg_u] + (knots_u[nU] - knots_u[deg_u]) * su
        row = []
        for b in range(nv):
            sv = b / float(nv - 1)
            tv = knots_v[deg_v] + (knots_v[nV] - knots_v[deg_v]) * sv
            p = (0.0, 0.0, 0.0)
            for i in range(nU):
                bu = basis(i, deg_u, tu, knots_u)
                if bu == 0:
                    continue
                for j in range(nV):
                    bv = basis(j, deg_v, tv, knots_v)
                    if bv == 0:
                        continue
                    p = add(p, mul(ctrl[i][j], bu * bv))
            row.append(p)
        grid.append(row)
    return grid


def clamped_knots(n, deg):
    """A clamped uniform knot vector for n control points of degree deg (n + deg + 1 values)."""
    if n < deg + 1:
        raise ValueError("a surface needs at least degree + 1 control points")
    inner = n - deg - 1
    return [0.0] * (deg + 1) + [(k + 1) / float(inner + 1) for k in range(inner)] + [1.0] * (deg + 1)


def grid_bilinear(grid, u, v):
    """A point by bilinear blending of a grid of points, at u and v in index units (0 to count - 1)."""
    nu = len(grid)
    nv = len(grid[0])
    u = min(max(u, 0.0), nu - 1)
    v = min(max(v, 0.0), nv - 1)
    i0 = min(int(_math.floor(u)), nu - 2) if nu > 1 else 0
    j0 = min(int(_math.floor(v)), nv - 2) if nv > 1 else 0
    fu = u - i0
    fv = v - j0
    i1 = min(i0 + 1, nu - 1)
    j1 = min(j0 + 1, nv - 1)
    p00, p10 = grid[i0][j0], grid[i1][j0]
    p01, p11 = grid[i0][j1], grid[i1][j1]
    a = add(mul(p00, 1 - fu), mul(p10, fu))
    b = add(mul(p01, 1 - fu), mul(p11, fu))
    return add(mul(a, 1 - fv), mul(b, fv))


def intersect_spheres(c0, r0, c1, r1):
    """Two spheres' meeting: [0, point] when they touch, [1, circle centre, circle radius] for a circle, [2, centre, None] when identical, else None."""
    d = dist(c0, c1)
    if d < EPS:
        if abs(r0 - r1) < EPS:
            return [2, c0, r0]
        return None
    if d > r0 + r1 + 1e-9 or d < abs(r0 - r1) - 1e-9:
        return None
    a = (r0 * r0 - r1 * r1 + d * d) / (2 * d)
    if abs(d - (r0 + r1)) < 1e-9 or abs(d - abs(r0 - r1)) < 1e-9:
        return [0, add(c0, mul(unit(sub(c1, c0)), a))]
    rc = _math.sqrt(max(0.0, r0 * r0 - a * a))
    centre = add(c0, mul(unit(sub(c1, c0)), a))
    return [1, centre, rc]
