"""rhinoscriptsyntax meshes: a mesh is a face list of points (its vertices and the faces made of them).

A mesh this run made (AddMesh, AddPlanarMesh, JoinMeshes, a surface drawn as a mesh) keeps its faces and vertices on the
run's record (see surface.py). The readers here work on any object of that record, meshes and the surfaces that stand
for Breps alike. An object already in the drawing has no record, so the readers give None, except the area and volume
the editor measures (MeshArea, MeshVolume).
"""

from . import _core as _c
from . import _solids as _s
from . import surface as _surf

__all__ = [
    "AddMesh", "AddPlanarMesh", "DisjointMeshCount", "DuplicateMeshBorder", "IsMesh", "IsMeshClosed",
    "IsMeshManifold", "IsPointOnMesh", "JoinMeshes", "MeshArea", "MeshAreaCentroid", "MeshBooleanDifference",
    "MeshBooleanIntersection", "MeshBooleanSplit", "MeshBooleanUnion", "MeshClosestPoint", "MeshFaceCenters",
    "MeshFaceCount", "MeshFaceNormals", "MeshFaces", "MeshFaceVertices", "MeshHasFaceNormals",
    "MeshHasTextureCoordinates", "MeshHasVertexColors", "MeshHasVertexNormals", "MeshNakedEdgePoints",
    "MeshOffset", "MeshQuadCount", "MeshQuadsToTriangles", "MeshToNurb", "MeshTriangleCount", "MeshVertexColors",
    "MeshVertexCount", "MeshVertexNormals", "MeshVertices", "MeshVolume", "MeshVolumeCentroid", "SplitDisjointMesh",
    "UnifyMeshNormals",
]


def _need_rec(object_id, what):
    rec = _surf._known(object_id, what)
    if rec is None:
        return None
    return rec


def _tri_faces(rec):
    """The faces as triangles (a quad split along its first diagonal)."""
    out = []
    for f in rec["faces"]:
        if len(f) == 3:
            out.append(list(f))
        else:
            out.append([f[0], f[1], f[2]])
            out.append([f[0], f[2], f[3]])
    return out


def _pt_list(rec, idx):
    return [_s.point_out(rec["verts"][i]) for i in idx]


def AddMesh(vertices, face_vertices, vertex_normals=None, texture_coordinates=None, vertex_colors=None):
    """Adds a mesh from its vertices and faces (each face 3 or 4 vertex indexes) and returns its id.

    A quad whose last two indexes are the same is a triangle. Vertex normals are kept; texture coordinates and
    vertex colours aren't in Rodeo yet.
    """
    if texture_coordinates is not None:
        raise NotImplementedError("AddMesh: texture coordinates aren't in Rodeo yet")
    if vertex_colors is not None:
        raise NotImplementedError("AddMesh: vertex colours aren't in Rodeo yet")
    verts = [_c.pt(v) for v in vertices]
    if not verts or None in verts:
        raise ValueError("AddMesh needs points for its vertices")
    faces = []
    for f in face_vertices:
        idx = [int(i) for i in f]
        if len(idx) == 4 and idx[2] == idx[3]:
            idx = idx[:3]
        if len(idx) not in (3, 4):
            raise ValueError("AddMesh: each face needs 3 or 4 vertex indexes")
        if any(i < 0 or i >= len(verts) for i in idx):
            raise ValueError("AddMesh: a face uses a vertex that isn't in the list")
        faces.append(idx)
    if not faces:
        raise ValueError("AddMesh needs faces")
    extra = {}
    if vertex_normals is not None:
        normals = [_c.pt(n) for n in vertex_normals]
        if len(normals) != len(verts) or None in normals:
            raise ValueError("AddMesh needs one normal for each vertex")
        extra["normals"] = [_s.unit(n) for n in normals]
    return _surf._make("mesh", verts, faces, None, orient_faces=False, **extra)


def AddPlanarMesh(object_id, delete_input=False):
    """Adds a mesh of triangles that fills a closed planar curve, and returns its id; the curve is deleted when delete_input."""
    pts, closed = _surf._outline(object_id, "AddPlanarMesh")
    if not closed or len(pts) < 3:
        return None
    if not _s.is_planar(pts, [list(range(len(pts)))], _surf._tol(pts)):
        return None
    verts, faces = _s.planar_face(pts)
    out = _surf._make("mesh", verts, faces, None, planar=True)
    if delete_input:
        _c.delete([str(object_id)])
    return out


def MeshVertices(object_id):
    """The vertices of a mesh this run made, as points; None for an object already in the drawing."""
    rec = _need_rec(object_id, "MeshVertices")
    return None if rec is None else _pt_list(rec, range(len(rec["verts"])))


def MeshFaces(object_id, face_type=True):
    """The faces of a mesh as lists of four points: triangles repeat their third point. face_type True keeps quads and triangles; False splits the quads into triangles."""
    rec = _need_rec(object_id, "MeshFaces")
    if rec is None:
        return None
    faces = rec["faces"] if face_type else _tri_faces(rec)
    out = []
    for f in faces:
        idx = list(f) if len(f) == 4 else [f[0], f[1], f[2], f[2]]
        out.append(_pt_list(rec, idx))
    return out


def MeshFaceVertices(object_id):
    """The vertex indexes of each face as four numbers (a triangle repeats its third index)."""
    rec = _need_rec(object_id, "MeshFaceVertices")
    if rec is None:
        return None
    return [tuple(f) if len(f) == 4 else (f[0], f[1], f[2], f[2]) for f in rec["faces"]]


def MeshVertexCount(object_id):
    """The number of vertices of a mesh this run made."""
    rec = _need_rec(object_id, "MeshVertexCount")
    return None if rec is None else len(rec["verts"])


def MeshFaceCount(object_id):
    """The number of faces of a mesh this run made."""
    rec = _need_rec(object_id, "MeshFaceCount")
    return None if rec is None else len(rec["faces"])


def MeshTriangleCount(object_id):
    """The number of triangular faces of a mesh this run made."""
    rec = _need_rec(object_id, "MeshTriangleCount")
    return None if rec is None else sum(1 for f in rec["faces"] if len(f) == 3)


def MeshQuadCount(object_id):
    """The number of quad faces of a mesh this run made."""
    rec = _need_rec(object_id, "MeshQuadCount")
    return None if rec is None else sum(1 for f in rec["faces"] if len(f) == 4)


def MeshFaceNormals(mesh_id):
    """The unit normal of each face (the zero vector for a face with no area)."""
    rec = _need_rec(mesh_id, "MeshFaceNormals")
    if rec is None:
        return None
    out = []
    for f in rec["faces"]:
        n = _s.face_normal(rec["verts"], f)
        out.append(tuple(n) if n is not None else (0.0, 0.0, 0.0))
    return out


def MeshVertexNormals(mesh_id):
    """The unit normal of each vertex, as given to AddMesh; an empty list when none were given."""
    rec = _need_rec(mesh_id, "MeshVertexNormals")
    if rec is None:
        return None
    return [tuple(n) for n in rec.get("normals", [])]


def MeshFaceCenters(mesh_id):
    """The centre of each face (the average of its corners), as points."""
    rec = _need_rec(mesh_id, "MeshFaceCenters")
    if rec is None:
        return None
    out = []
    for f in rec["faces"]:
        c = (0.0, 0.0, 0.0)
        for i in f:
            c = _s.add(c, rec["verts"][i])
        out.append(_s.point_out(_s.mul(c, 1.0 / len(f))))
    return out


def MeshArea(object_ids):
    """(count, area, error) of the meshes given: how many were measured, their total area in square drawing units, and the error (0).

    An object already in the drawing is measured by the editor. None when none could be measured.
    """
    count = 0
    total = 0.0
    for i in object_ids:
        rec = _surf._known(i, "MeshArea")
        if rec is not None:
            total += _s.mesh_area(rec["verts"], rec["faces"])[0]
            count += 1
            continue
        got = _surf._host_solid(i)
        if got is not None:
            total += _c.un(_c.un(got[1]))
            count += 1
    if count == 0:
        return None
    return (count, total, 0.0)


def MeshAreaCentroid(object_id):
    """The area centroid of a mesh this run made, as a point. None for an object already in the drawing or a mesh with no area."""
    rec = _need_rec(object_id, "MeshAreaCentroid")
    if rec is None:
        return None
    _a, cen = _s.mesh_area(rec["verts"], rec["faces"])
    return None if cen is None else _s.point_out(cen)


def MeshVolume(object_ids):
    """(count, volume, error) of the closed meshes given: how many were measured, their total volume in cubic drawing units, and the error (0).

    An open mesh is left out of the count. An object already in the drawing is measured by the editor.
    """
    count = 0
    total = 0.0
    for i in object_ids:
        rec = _surf._known(i, "MeshVolume")
        if rec is not None:
            if rec["closed"]:
                total += _s.mesh_volume(rec["verts"], rec["faces"])[0]
                count += 1
            continue
        got = _surf._host_solid(i)
        if got is not None:
            total += _c.un(_c.un(_c.un(got[0])))
            count += 1
    if count == 0:
        return None
    return (count, total, 0.0)


def MeshVolumeCentroid(object_id):
    """The volume centroid of a closed mesh this run made, as a point; None otherwise."""
    rec = _need_rec(object_id, "MeshVolumeCentroid")
    if rec is None or not rec["closed"]:
        return None
    _v, cen = _s.mesh_volume(rec["verts"], rec["faces"])
    return None if cen is None else _s.point_out(cen)


def MeshHasFaceNormals(object_id):
    """True: Rodeo works out each face's normal from its corners, so a mesh this run made always has them."""
    rec = _need_rec(object_id, "MeshHasFaceNormals")
    return None if rec is None else True


def MeshHasVertexNormals(object_id):
    """True when the mesh was given vertex normals (AddMesh)."""
    rec = _need_rec(object_id, "MeshHasVertexNormals")
    return None if rec is None else bool(rec.get("normals"))


def MeshHasVertexColors(object_id):
    """False: Rodeo keeps no vertex colours yet."""
    rec = _need_rec(object_id, "MeshHasVertexColors")
    return None if rec is None else False


def MeshHasTextureCoordinates(object_id):
    """False: Rodeo keeps no texture coordinates yet."""
    rec = _need_rec(object_id, "MeshHasTextureCoordinates")
    return None if rec is None else False


def MeshVertexColors(mesh_id, colors=0):
    """The vertex colours of a mesh (None: Rodeo keeps none). Setting them isn't in Rodeo yet."""
    rec = _need_rec(mesh_id, "MeshVertexColors")
    if rec is None:
        return None
    if colors is None or colors == 0:
        return None
    raise NotImplementedError("MeshVertexColors: setting vertex colours isn't in Rodeo yet")


def MeshNakedEdgePoints(object_id):
    """One True or False for each vertex: True when the vertex is on an edge that only one face uses."""
    rec = _need_rec(object_id, "MeshNakedEdgePoints")
    if rec is None:
        return None
    naked = set()
    for loop in _s.naked_loops(rec["faces"]):
        naked.update(loop)
    return [i in naked for i in range(len(rec["verts"]))]


def IsMesh(object_id):
    """True for a mesh made as a mesh (AddMesh, AddPlanarMesh, JoinMeshes); a surface or solid this run made is not one."""
    rec = _need_rec(object_id, "IsMesh")
    return None if rec is None else rec["kind"] == "mesh"


def IsMeshClosed(object_id):
    """True when a mesh this run made has no open edges."""
    rec = _need_rec(object_id, "IsMeshClosed")
    return None if rec is None else rec["closed"]


def IsMeshManifold(object_id):
    """True when every edge of a mesh this run made is shared by one or two faces."""
    rec = _need_rec(object_id, "IsMeshManifold")
    return None if rec is None else _s.is_manifold(rec["faces"])


def IsPointOnMesh(object_id, point):
    """True when a point lies on a mesh this run made (within a tolerance of its faces)."""
    rec = _need_rec(object_id, "IsPointOnMesh")
    if rec is None:
        return None
    p = _c.pt(point)
    if p is None:
        raise ValueError("IsPointOnMesh needs a point")
    _q, d = _s.closest_point(rec["verts"], rec["faces"], p)
    return d is not None and d <= _surf._tol(rec["verts"])


def MeshClosestPoint(object_id, point, maximum_distance=None):
    """The point on a mesh this run made nearest to a point (None when it is further than maximum_distance)."""
    rec = _need_rec(object_id, "MeshClosestPoint")
    if rec is None:
        return None
    p = _c.pt(point)
    if p is None:
        raise ValueError("MeshClosestPoint needs a point")
    q, d = _s.closest_point(rec["verts"], rec["faces"], p)
    if maximum_distance is not None and d > float(maximum_distance):
        return None
    return _s.point_out(q)


def MeshBooleanUnion(mesh_ids, delete_input=True):
    """None: the editor's solid joins take extrudes, sweeps, multiple extrudes and solids, not meshes."""
    for i in mesh_ids:
        _c.need(i, "MeshBooleanUnion")
    return None


def MeshBooleanDifference(input0, input1, delete_input=True, tolerance=None):
    """None: the editor's solid joins take extrudes, sweeps, multiple extrudes and solids, not meshes."""
    _c.need(input0, "MeshBooleanDifference")
    _c.need(input1, "MeshBooleanDifference")
    return None


def MeshBooleanIntersection(input0, input1, delete_input=True):
    """None: the editor's solid joins take extrudes, sweeps, multiple extrudes and solids, not meshes."""
    _c.need(input0, "MeshBooleanIntersection")
    _c.need(input1, "MeshBooleanIntersection")
    return None


def MeshBooleanSplit(input0, input1, delete_input=True):
    """None: the editor's solid joins take extrudes, sweeps, multiple extrudes and solids, not meshes."""
    _c.need(input0, "MeshBooleanSplit")
    _c.need(input1, "MeshBooleanSplit")
    return None


def JoinMeshes(object_ids, delete_input=False):
    """Joins meshes this run made into one mesh and returns its id; the originals are deleted when delete_input."""
    ids = [str(i) for i in object_ids]
    recs = [_surf._known(i, "JoinMeshes") for i in ids]
    if len(ids) < 2:
        raise ValueError("JoinMeshes needs two or more meshes")
    if any(r is None for r in recs):
        raise NotImplementedError("JoinMeshes: only meshes this run made are in Rodeo for now")
    verts = []
    faces = []
    for r in recs:
        off = len(verts)
        verts.extend(r["verts"])
        faces.extend([[i + off for i in f] for f in r["faces"]])
    out = _surf._make("mesh", verts, faces, None, orient_faces=False)
    if delete_input:
        _c.delete(ids)
        for i in ids:
            _surf._store().pop(i, None)
    return out


def _components(rec):
    """The faces of a mesh grouped into connected pieces (faces that share a vertex are in one piece): lists of face indexes."""
    parent = list(range(len(rec["faces"])))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    owner = {}
    for fi, f in enumerate(rec["faces"]):
        for v in f:
            if v in owner:
                ra, rb = find(fi), find(owner[v])
                if ra != rb:
                    parent[ra] = rb
            else:
                owner[v] = fi
    groups = {}
    for fi in range(len(rec["faces"])):
        groups.setdefault(find(fi), []).append(fi)
    return [groups[k] for k in sorted(groups)]


def DisjointMeshCount(object_id):
    """The number of separate pieces a mesh this run made has (SplitDisjointMesh gives one mesh for each)."""
    rec = _need_rec(object_id, "DisjointMeshCount")
    return None if rec is None else len(_components(rec))


def SplitDisjointMesh(object_id, delete_input=False):
    """Splits a mesh this run made into its separate pieces, each drawn as a mesh; returns their ids. The original is deleted when delete_input."""
    rec = _need_rec(object_id, "SplitDisjointMesh")
    if rec is None:
        raise NotImplementedError("SplitDisjointMesh: only a mesh this run made is in Rodeo for now")
    out = []
    for group in _components(rec):
        used = sorted(set(v for fi in group for v in rec["faces"][fi]))
        where = {v: k for k, v in enumerate(used)}
        verts = [rec["verts"][v] for v in used]
        faces = [[where[v] for v in rec["faces"][fi]] for fi in group]
        out.append(_surf._make("mesh", verts, faces, None, orient_faces=False))
    if delete_input:
        _c.delete([str(object_id)])
        _surf._store().pop(str(object_id), None)
    return out


def _vertex_normals(rec):
    acc = [(0.0, 0.0, 0.0) for _ in rec["verts"]]
    for f in rec["faces"]:
        n = _s.face_normal(rec["verts"], f)
        if n is None:
            continue
        for i in f:
            acc[i] = _s.add(acc[i], n)
    out = []
    for a in acc:
        out.append(_s.unit(a) if _s.norm(a) > 1e-12 else (0.0, 0.0, 0.0))
    return out


def MeshOffset(mesh_id, distance):
    """A new mesh with each vertex moved distance against its vertex normal (the normal worked out from the faces)."""
    rec = _need_rec(mesh_id, "MeshOffset")
    if rec is None:
        return None
    d = float(distance)
    normals = _vertex_normals(rec)
    verts = [_s.add(v, _s.mul(n, -d)) for v, n in zip(rec["verts"], normals)]
    return _surf._make("mesh", verts, rec["faces"], None, orient_faces=False)


def MeshQuadsToTriangles(object_id):
    """Splits the quads of a mesh this run made into triangles. The mesh is drawn again (a new id) when it had quads; returns True when it did."""
    rec = _need_rec(object_id, "MeshQuadsToTriangles")
    if rec is None:
        return None
    if not any(len(f) == 4 for f in rec["faces"]):
        return False
    _surf._remake(object_id, rec["verts"], _tri_faces(rec), "mesh", None, orient_faces=False)
    return True


def UnifyMeshNormals(object_id):
    """Turns faces of a mesh this run made so that neighbours agree. The mesh is drawn again (a new id) when any face turned; returns how many turned."""
    rec = _need_rec(object_id, "UnifyMeshNormals")
    if rec is None:
        return None
    fixed = _s.orient(rec["verts"], rec["faces"], rec["closed"])
    changed = sum(1 for a, b in zip(rec["faces"], fixed) if list(a) != list(b))
    if changed:
        _surf._remake(object_id, rec["verts"], fixed, "mesh", None, orient_faces=False)
    return changed


def MeshToNurb(object_id, trimmed_triangles=True, delete_input=False):
    """False: Rodeo keeps meshes as meshes, so there is no NURBS surface to make from one."""
    _c.need(object_id, "MeshToNurb")
    return False


def DuplicateMeshBorder(mesh_id):
    """The open edges of a mesh this run made, drawn as closed polylines (a list of their ids)."""
    rec = _need_rec(mesh_id, "DuplicateMeshBorder")
    if rec is None:
        return None
    return [_c.add_polyline([rec["verts"][i] for i in loop], True) for loop in _s.naked_loops(rec["faces"])]
