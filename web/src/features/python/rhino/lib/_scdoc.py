"""scriptcontext.doc: the drawing as RhinoCommon's RhinoDoc shows it to a script, over the rhinoscriptsyntax functions.

A script reaches it as sc.doc (see scriptcontext.py). Each Add* returns the new object's id (a System.Guid), or
Guid.Empty when the function gives None, as RhinoCommon does. Find gives an object reference or None. Only the
members a script usually reaches for are here: a member left out raises AttributeError naming it, which is honest.
Objects, layers and views are read and changed through the rhinoscriptsyntax functions, so the two always agree.
"""

import vs as _vs
from System import Guid

import rhinoscriptsyntax as _rs


def _guid(x):
    """A new object's id as a Guid, or Guid.Empty when there is none."""
    return Guid(str(x)) if x else Guid.Empty


def _unit_system():
    """The drawing's unit system as Rhino's UnitSystem number, from the millimetres one drawing unit is."""
    from Rhino import UnitSystem
    mm_per = _vs._S.U
    table = {1.0: UnitSystem.Millimeters, 10.0: UnitSystem.Centimeters, 1000.0: UnitSystem.Meters,
             25.4: UnitSystem.Inches, 304.8: UnitSystem.Feet, 1e6: UnitSystem.Kilometers}
    return _Unit(table.get(mm_per, UnitSystem.Millimeters))


class _Unit(int):
    """A UnitSystem number that prints as its name, as Rhino's enum does ("Millimeters"), and still equals the number."""

    def __str__(self):
        from Rhino import UnitSystem
        for name, value in vars(UnitSystem).items():
            if not name.startswith("_") and value == int(self):
                return name
        return str(int(self))

    __repr__ = __str__


class RhinoObject(object):
    """A reference to an object of the drawing: Id, Name and ObjectType (the Rhino type bit)."""

    def __init__(self, object_id):
        self.Id = Guid(str(object_id))

    @property
    def Name(self):
        return _rs.ObjectName(self.Id) or ""

    @property
    def ObjectType(self):
        return _rs.ObjectType(self.Id)

    def __repr__(self):
        return "RhinoObject(%s)" % self.Id


class _Objects(object):
    """doc.Objects: the drawing's objects, added, found, selected and deleted through the rs functions."""

    def __iter__(self):
        return iter(self.GetObjectList())

    def __len__(self):
        return self.Count

    @property
    def Count(self):
        """How many top-level objects the drawing has (members of a group or block count with their parent)."""
        return len([o for o in _vs._S.objs.values() if o.get("parent") is None])

    def GetObjectList(self, settings=None):
        """Every top-level object as a RhinoObject. Filtering by settings isn't in Rodeo yet: asking for it raises NotImplementedError."""
        if settings is not None:
            raise NotImplementedError("doc.Objects.GetObjectList: filtering by ObjectEnumeratorSettings isn't in Rodeo yet")
        return [RhinoObject(o["id"]) for o in _vs._S.objs.values() if o.get("parent") is None]

    def GetSelectedObjects(self, include_lights=False, include_grips=False):
        """The selected objects as RhinoObject references. Lights and grips aren't in Rodeo, so those flags change nothing."""
        return [RhinoObject(i) for i in _rs.SelectedObjects() or []]

    def Find(self, object_id):
        """The object with this id as a RhinoObject, or None."""
        return RhinoObject(object_id) if _rs.IsObject(object_id) else None

    def FindId(self, object_id):
        """The same as Find."""
        return self.Find(object_id)

    def FindByLayer(self, layer):
        """The objects on a layer (a layer name), as RhinoObject references."""
        return [RhinoObject(i) for i in _rs.ObjectsByLayer(layer) or []]

    def Delete(self, object_id, quiet=False):
        """Deletes an object by its id. True when it was deleted, False when there is no object with that id."""
        if not _rs.IsObject(object_id):
            return False
        _rs.DeleteObject(object_id)
        return True

    def Select(self, object_id, select=True, include_lights=False, include_grips=False):
        """Selects (or, with select False, unselects) one object or a list of them. Returns how many were changed."""
        ids = list(object_id) if isinstance(object_id, (list, tuple)) else [object_id]
        ids = [i for i in ids if _rs.IsObject(i)]
        if select:
            _rs.SelectObjects(ids)
        else:
            _rs.UnselectObjects(ids)
        return len(ids)

    def UnselectAll(self):
        """Unselects every object. Returns how many were selected before."""
        n = len(_rs.SelectedObjects() or [])
        _rs.UnselectAllObjects()
        return n

    def AddLine(self, start, end):
        return _guid(_rs.AddLine(start, end))

    def AddPoint(self, point):
        return _guid(_rs.AddPoint(point))

    def AddCurve(self, points, degree=None):
        """A smooth curve through the points, of degree 3 (or the most the points allow). Returns its id."""
        pts = list(points)
        if degree is None:
            degree = min(3, len(pts) - 1)
        return _guid(_rs.AddCurve(pts, degree))

    def AddPolyline(self, points):
        return _guid(_rs.AddPolyline(points))

    def AddCircle(self, plane_or_center, radius):
        return _guid(_rs.AddCircle(plane_or_center, radius))

    def AddArc(self, plane_or_center, radius, angle_degrees):
        return _guid(_rs.AddArc(plane_or_center, radius, angle_degrees))

    def AddText(self, text, point, height):
        return _guid(_rs.AddText(text, point, height))

    def AddTextDot(self, text, point):
        return _guid(_rs.AddTextDot(text, point))

    def AddMesh(self, vertices, face_vertices):
        return _guid(_rs.AddMesh(vertices, face_vertices))

    def Transform(self, object_id, matrix, delete_original=False):
        """Transforms an object by a 4 by 4 matrix (rows as lists). Returns the id of the result, or Guid.Empty."""
        if not _rs.IsObject(object_id):
            return Guid.Empty
        # a copy is made (and the original kept) unless delete_original, which moves the object itself
        new = _rs.TransformObject(object_id, matrix, copy=not delete_original)
        return _guid(new) if new is not None else Guid.Empty


class _Layer(object):
    """A layer as doc.Layers shows it: the index and the name."""

    def __init__(self, index, name):
        self.Index = index
        self.Name = name


class _Layers(object):
    """doc.Layers: the drawing's layers (Rodeo's classes), by index in the order of rs.LayerNames()."""

    def __iter__(self):
        return iter([_Layer(i, n) for i, n in enumerate(_rs.LayerNames())])

    def __len__(self):
        return self.Count

    @property
    def Count(self):
        return _rs.LayerCount()

    @property
    def CurrentLayerIndex(self):
        """The index of the current layer."""
        return self.Find(_rs.CurrentLayer())

    @CurrentLayerIndex.setter
    def CurrentLayerIndex(self, index):
        names = _rs.LayerNames()
        if 0 <= int(index) < len(names):
            _rs.CurrentLayer(names[int(index)])

    def Add(self, name, color=None):
        """Adds a layer (with a System.Drawing.Color when given). Returns its index, or -1 when a layer of that name is there."""
        made = _rs.AddLayer(name, color)
        return -1 if made is None else self.Find(made)

    def Find(self, name, ignore_deleted=False):
        """The index of the layer with this name (its full name, Parent::Child, for a nested one), or -1."""
        names = _rs.LayerNames()
        return names.index(str(name)) if str(name) in names else -1

    def FindByFullPath(self, name, ignore_deleted=False):
        return self.Find(name, ignore_deleted)

    def FindIndex(self, index):
        """The layer at this index, as a _Layer, or None."""
        names = _rs.LayerNames()
        i = int(index)
        return _Layer(i, names[i]) if 0 <= i < len(names) else None


class _Views(object):
    """doc.Views: Rodeo redraws the drawing when the script ends, so Redraw changes nothing while the script runs."""

    _enabled = True

    def Redraw(self):
        """Asks for a redraw. Rodeo draws the finished drawing after the script, so this does nothing else."""
        _rs.Redraw()
        return None

    @property
    def RedrawEnabled(self):
        return self._enabled

    @RedrawEnabled.setter
    def RedrawEnabled(self, value):
        self._enabled = bool(value)
        _rs.EnableRedraw(bool(value))


class RhinoDoc(object):
    """The drawing: the tolerances and units, the name and path, and the objects, layers and views above."""

    def __init__(self):
        self.Objects = _Objects()
        self.Layers = _Layers()
        self.Views = _Views()

    @property
    def ModelAbsoluteTolerance(self):
        """The absolute tolerance in drawing units (0.01 mm, as Rhino's default)."""
        import rhinoscriptsyntax._core as _c
        return _c.un(0.01)

    @property
    def ModelAngleToleranceRadians(self):
        import math
        return math.radians(_rs.UnitAngleTolerance())

    @property
    def ModelAngleToleranceDegrees(self):
        return _rs.UnitAngleTolerance()

    @property
    def ModelDistanceDisplayPrecision(self):
        """The number of decimal places shown for distances (Rodeo shows 2)."""
        return 2

    @property
    def ModelUnitSystem(self):
        """The drawing's unit system as a Rhino UnitSystem number."""
        return _unit_system()

    @property
    def Name(self):
        """The drawing's name (its file name), or None when it has none."""
        return _rs.DocumentName() or None

    @property
    def Path(self):
        """The drawing's path, or None when it has none."""
        return _rs.DocumentPath() or None

    @property
    def Modified(self):
        return bool(_rs.DocumentModified())

    @property
    def UndoRecordingEnabled(self):
        """Rodeo's undo is the editor's own: scripts can't turn it off, so this is always True."""
        return True
