"""Rhino.Geometry: the value types and the pure maths of RhinoCommon (points, vectors, planes, transforms, lines,
circles, arcs, boxes, intervals and the intersection tests). Kernel classes (NURBS curves, breps, meshes) are not here.
"""

from ._base import Coords, Const, fmt
from .boxes import Box, BoundingBox
from .curves import Arc, Circle, Ellipse, Line, Polyline
from .intersect import Intersect
from .intervals import Interval
from .planes import Plane, PlaneFitResult
from .points import Point2d, Point3d, Point3f, Point4d
from .shapes import Cone, Cylinder, Quaternion, Sphere, Torus
from .transform import Transform
from .vectors import Vector2d, Vector3d, Vector3f

__all__ = [
    "Arc", "BoundingBox", "Box", "Circle", "Cone", "Cylinder", "Ellipse", "Interval", "Intersect", "Line",
    "Plane", "PlaneFitResult", "Point2d", "Point3d", "Point3f", "Point4d", "Polyline", "Quaternion", "Sphere",
    "Torus", "Transform", "Vector2d", "Vector3d", "Vector3f",
]
