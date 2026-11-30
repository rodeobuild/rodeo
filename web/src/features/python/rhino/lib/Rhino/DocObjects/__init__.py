"""Rhino.DocObjects: the object types, as the bits Rhino's filters take. Object types not listed are not in Rodeo."""

import enum as _enum


class ObjectType(_enum.IntFlag):
    """Rhino's object-type bits. AnyObject is 0: a filter of 0 takes every object."""

    AnyObject = 0
    Point = 1
    PointSet = 2
    Curve = 4
    Surface = 8
    Brep = 16
    PolysrfFilter = 16
    Mesh = 32
    Light = 256
    Annotation = 512
    InstanceReference = 4096
    TextDot = 8192
    Grip = 16384
    Detail = 32768
    Hatch = 65536
    SubD = 262144
    Extrusion = 1073741824


class ObjRef(object):
    """A reference to a picked object: its id (ObjectId) and the point it was picked at (SelectionPoint())."""

    def __init__(self, object_id, point=None):
        self.ObjectId = object_id
        self._point = point

    def SelectionPoint(self):
        """The point the object was picked at, or None when it was picked by a list."""
        return self._point

    def Geometry(self):
        """The object's geometry: Rodeo's Rhino.Geometry classes are not written for it yet."""
        raise NotImplementedError("ObjRef.Geometry: the Rhino.Geometry classes don't read the drawing yet")

    def Curve(self):
        """The object's curve, as Geometry()."""
        raise NotImplementedError("ObjRef.Curve: the Rhino.Geometry classes don't read the drawing yet")
