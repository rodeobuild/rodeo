// Node check of the pure-maths functions in rhinoscriptsyntax: pointvector, plane, line, transformation and the
// maths and colour helpers of utility. Each case is one line of Python that prints one value; the expected text was
// worked out by hand from the definitions. All cases run in one harness call.
// Run from web/: npx tsx src/features/python/rhino/math.check.ts

import assert from "node:assert/strict";
import { ranRhino } from "./rhinoCheck.ts";

const PRELUDE = `import rhinoscriptsyntax as rs
from System.Drawing import Color
from Rhino.Geometry import Plane, Point3d, Vector3d, Transform
def f(v):
    if isinstance(v, bool):
        return "True" if v else "False"
    if v is None:
        return "None"
    if isinstance(v, Plane):
        return "O " + f(v.Origin) + " X " + f(v.XAxis) + " Y " + f(v.YAxis) + " Z " + f(v.ZAxis)
    if isinstance(v, (int, float)):
        r = round(float(v), 9)
        if r == 0:
            return "0"
        if r == int(r):
            return str(int(r))
        return repr(r)
    if isinstance(v, str):
        return v
    if isinstance(v, (list, tuple)):
        return "[" + ", ".join(f(x) for x in v) + "]"
    if hasattr(v, "__iter__"):
        return ",".join(f(x) for x in v)
    return str(v)
def show(v):
    print(f(v))
`;

type Case = [label: string, code: string, want: string];

const CASES: Case[] = [
  // ---- pointvector: vectors ----------------------------------------------------------------
  ["IsVectorParallelTo same way", "show(rs.IsVectorParallelTo((1,0,0),(2,0,0)))", "1"],
  ["IsVectorParallelTo opposite", "show(rs.IsVectorParallelTo((1,0,0),(-3,0,0)))", "-1"],
  ["IsVectorParallelTo not parallel", "show(rs.IsVectorParallelTo((1,0,0),(0,1,0)))", "0"],
  ["IsVectorPerpendicularTo axes", "show(rs.IsVectorPerpendicularTo((1,0,0),(0,0,1)))", "True"],
  ["IsVectorPerpendicularTo not", "show(rs.IsVectorPerpendicularTo((1,1,0),(1,0,0)))", "False"],
  ["IsVectorTiny of 1e-13", "show(rs.IsVectorTiny((1e-13,0,0)))", "True"],
  ["IsVectorTiny of 1e-3", "show(rs.IsVectorTiny((0.001,0,0)))", "False"],
  ["IsVectorZero of zero", "show(rs.IsVectorZero((0,0,0)))", "True"],
  ["IsVectorZero of a unit vector", "show(rs.IsVectorZero((0,0,1)))", "False"],
  ["VectorAdd", "show(rs.VectorAdd((1,2,3),(4,5,6)))", "5,7,9"],
  ["VectorSubtract", "show(rs.VectorSubtract((4,4,4),(1,2,3)))", "3,2,1"],
  ["VectorAngle right angle", "show(rs.VectorAngle((1,0,0),(0,1,0)))", "90"],
  ["VectorAngle opposite", "show(rs.VectorAngle((1,0,0),(-1,0,0)))", "180"],
  ["VectorAngle 45 degrees", "show(rs.VectorAngle((1,0,0),(1,1,0)))", "45"],
  ["VectorCompare equal", "show(rs.VectorCompare((1,2,3),(1,2,3)))", "0"],
  ["VectorCompare first component smaller", "show(rs.VectorCompare((0,5,5),(1,0,0)))", "-1"],
  ["VectorCompare first component larger", "show(rs.VectorCompare((2,0,0),(1,9,9)))", "1"],
  ["VectorCompare same first, second decides", "show(rs.VectorCompare((1,2,0),(1,3,0)))", "-1"],
  ["VectorCreate is to minus from", "show(rs.VectorCreate((4,6,8),(1,2,3)))", "3,4,5"],
  ["VectorCrossProduct of X and Y", "show(rs.VectorCrossProduct((1,0,0),(0,1,0)))", "0,0,1"],
  ["VectorCrossProduct of Y and X", "show(rs.VectorCrossProduct((0,1,0),(1,0,0)))", "0,0,-1"],
  ["VectorDivide", "show(rs.VectorDivide((2,4,6),2))", "1,2,3"],
  ["VectorDotProduct", "show(rs.VectorDotProduct((1,2,3),(4,5,6)))", "32"],
  ["VectorDotProduct of perpendicular", "show(rs.VectorDotProduct((1,0,0),(0,7,0)))", "0"],
  ["VectorLength of 3-4-0", "show(rs.VectorLength((3,4,0)))", "5"],
  ["VectorMultiply is the dot product", "show(rs.VectorMultiply((1,2,3),(4,5,6)))", "32"],
  ["VectorReverse", "show(rs.VectorReverse((1,-2,3)))", "-1,2,-3"],
  ["VectorRotate a quarter turn about Z", "show(rs.VectorRotate((1,0,0),90,(0,0,1)))", "0,1,0"],
  ["VectorRotate a half turn about Z", "show(rs.VectorRotate((1,0,0),180,(0,0,1)))", "-1,0,0"],
  ["VectorRotate about a zero axis", "show(rs.VectorRotate((1,0,0),90,(0,0,0)))", "None"],
  ["VectorScale", "show(rs.VectorScale((1,2,3),3))", "3,6,9"],
  ["VectorTransform ignores translation", "show(rs.VectorTransform((1,0,0), rs.XformTranslation((5,5,5))))", "1,0,0"],
  ["VectorTransform with a scale", "show(rs.VectorTransform((1,0,0), rs.XformScale(2)))", "2,0,0"],
  ["VectorUnitize 3-4-0", "show(rs.VectorUnitize((3,4,0)))", "0.6,0.8,0"],
  ["VectorUnitize of zero", "show(rs.VectorUnitize((0,0,0)))", "None"],
  ["VectorAdd of tuples gives a vector", "show(type(rs.VectorAdd((1,0,0),(0,1,0))).__name__)", "Vector3d"],
  // ---- pointvector: points ------------------------------------------------------------------
  ["PointAdd", "show(rs.PointAdd((1,2,3),(1,1,1)))", "2,3,4"],
  ["PointSubtract gives the difference", "show(rs.PointSubtract((4,6,8),(1,2,3)))", "3,4,5"],
  ["PointDivide", "show(rs.PointDivide((2,4,6),2))", "1,2,3"],
  ["PointScale", "show(rs.PointScale((1,2,3),2))", "2,4,6"],
  ["PointCompare equal within the default tolerance", "show(rs.PointCompare((1,2,3),(1,2,3.0000000000001)))", "True"],
  ["PointCompare beyond the default tolerance", "show(rs.PointCompare((1,2,3),(1,2,3.000001)))", "False"],
  ["PointCompare with a loose tolerance", "show(rs.PointCompare((1,2,3),(1,2,3.000001),1e-5))", "True"],
  ["PointTransform by a quarter turn", "show(rs.PointTransform((1,0,0), rs.XformRotation2(90,(0,0,1),(0,0,0))))", "0,1,0"],
  ["PointTransform by a translation", "show(rs.PointTransform((1,0,0), rs.XformTranslation((0,1,0))))", "1,1,0"],
  ["PointArrayTransform", "show(rs.PointArrayTransform([(1,0,0),(0,1,0)], rs.XformTranslation((0,0,5))))", "[1,0,5, 0,1,5]"],
  ["PointArrayClosestPoint picks the nearest index", "show(rs.PointArrayClosestPoint([(0,0,0),(5,0,0),(1,0,0)], (0.9,0,0)))", "2"],
  ["PointArrayClosestPoint keeps the first of equal distances", "show(rs.PointArrayClosestPoint([(1,0,0),(-1,0,0)], (0,0,0)))", "0"],
  ["PointArrayBoundingBox of two points", "show(rs.PointArrayBoundingBox([(0,0,0),(1,2,3)]))", "[0,0,0, 1,0,0, 1,2,0, 0,2,0, 0,0,3, 1,0,3, 1,2,3, 0,2,3]"],
  ["PointArrayBoundingBox in a plane", "show(rs.PointArrayBoundingBox([(0,0,0),(2,0,0),(0,1,0)], Plane.WorldXY, True))", "[0,0,0, 2,0,0, 2,1,0, 0,1,0, 0,0,0, 2,0,0, 2,1,0, 0,1,0]"],
  ["PointsAreCoplanar of a square", "show(rs.PointsAreCoplanar([(0,0,1),(1,0,1),(0,1,1),(1,1,1)]))", "True"],
  ["PointsAreCoplanar with one lifted", "show(rs.PointsAreCoplanar([(0,0,1),(1,0,1),(0,1,1),(1,1,2)]))", "False"],
  ["PointsAreCoplanar of three points", "show(rs.PointsAreCoplanar([(0,0,0),(1,0,5),(0,1,9)]))", "True"],
  ["PointsAreCoplanar of four collinear points", "show(rs.PointsAreCoplanar([(0,0,0),(1,0,0),(2,0,0),(3,0,0)]))", "True"],
  // ---- plane --------------------------------------------------------------------------------
  ["WorldXYPlane", "show(rs.WorldXYPlane())", "O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["WorldYZPlane", "show(rs.WorldYZPlane())", "O 0,0,0 X 0,1,0 Y 0,0,1 Z 1,0,0"],
  ["WorldZXPlane", "show(rs.WorldZXPlane())", "O 0,0,0 X 0,0,1 Y 1,0,0 Z 0,1,0"],
  ["DistanceToPlane above the XY plane", "show(rs.DistanceToPlane(Plane.WorldXY,(3,4,5)))", "5"],
  ["DistanceToPlane below is still positive", "show(rs.DistanceToPlane(Plane.WorldXY,(3,4,-5)))", "5"],
  ["EvaluatePlane at 1,2", "show(rs.EvaluatePlane(Plane.WorldXY,[1,2]))", "1,2,0"],
  ["EvaluatePlane on a moved plane", "show(rs.EvaluatePlane(rs.MovePlane(Plane.WorldXY,(10,0,0)),[1,2]))", "11,2,0"],
  ["IntersectPlanes of the world planes", "show(rs.IntersectPlanes(Plane.WorldXY,Plane.WorldYZ,Plane.WorldZX))", "0,0,0"],
  ["IntersectPlanes of three offset planes", "show(rs.IntersectPlanes(rs.MovePlane(Plane.WorldYZ,(1,0,0)),rs.MovePlane(Plane.WorldZX,(0,2,0)),rs.MovePlane(Plane.WorldXY,(0,0,3))))", "1,2,3"],
  ["IntersectPlanes of two parallel planes is None", "show(rs.IntersectPlanes(Plane.WorldXY,rs.MovePlane(Plane.WorldXY,(0,0,1)),Plane.WorldYZ))", "None"],
  ["MovePlane keeps the axes", "show(rs.MovePlane(Plane.WorldXY,(1,2,3)))", "O 1,2,3 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["PlaneClosestPoint", "show(rs.PlaneClosestPoint(Plane.WorldXY,(3,4,5)))", "3,4,0"],
  ["PlaneClosestPoint as parameters", "show(rs.PlaneClosestPoint(Plane.WorldXY,(3,4,5),False))", "[3, 4]"],
  ["PlaneEquation of a plane at z = 3", "show(rs.PlaneEquation(Plane(Point3d(1,2,3),Vector3d(0,0,1))))", "[0, 0, 1, -3]"],
  ["PlaneEquation of WorldXY", "show(rs.PlaneEquation(Plane.WorldXY))", "[0, 0, 1, 0]"],
  ["PlaneFitFromPoints of a flat set", "show(rs.PlaneFitFromPoints([(0,0,1),(1,0,1),(0,1,1),(1,1,1)]).Origin)", "0.5,0.5,1"],
  ["PlaneFitFromPoints of a line is None", "show(rs.PlaneFitFromPoints([(0,0,0),(1,0,0),(2,0,0)]))", "None"],
  ["PlaneFromFrame", "show(rs.PlaneFromFrame((0,0,0),(1,0,0),(0,1,0)))", "O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["PlaneFromFrame with a zero axis is None", "show(rs.PlaneFromFrame((0,0,0),(0,0,0),(0,1,0)))", "None"],
  ["PlaneFromNormal up", "show(rs.PlaneFromNormal((0,0,0),(0,0,1)))", "O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["PlaneFromNormal with a zero normal is None", "show(rs.PlaneFromNormal((0,0,0),(0,0,0)))", "None"],
  ["PlaneFromNormal with an X direction square to the normal", "show(rs.PlaneFromNormal((0,0,0),(0,0,1),(1,1,0)).XAxis)", "0.707106781,0.707106781,0"],
  ["PlaneFromNormal with an X direction parallel to the normal is None", "show(rs.PlaneFromNormal((0,0,0),(0,0,1),(0,0,5)))", "None"],
  ["PlaneFromPoints", "show(rs.PlaneFromPoints((0,0,0),(2,0,0),(0,3,0)))", "O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["PlaneFromPoints of collinear points is None", "show(rs.PlaneFromPoints((0,0,0),(1,0,0),(2,0,0)))", "None"],
  ["PlanePlaneIntersection of XY and YZ", "show(rs.PlanePlaneIntersection(Plane.WorldXY,Plane.WorldYZ))", "[0,0,0, 0,1,0]"],
  ["PlanePlaneIntersection of parallel planes is None", "show(rs.PlanePlaneIntersection(Plane.WorldXY,rs.MovePlane(Plane.WorldXY,(0,0,1))))", "None"],
  ["PlaneSphereIntersection cutting a circle", "show(rs.PlaneSphereIntersection(Plane.WorldXY,Plane(Point3d(0,0,0),Vector3d(0,0,1)),1))", "[1, O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1, 1]"],
  ["PlaneSphereIntersection tangent", "show(rs.PlaneSphereIntersection(Plane.WorldXY,Plane(Point3d(0,0,3),Vector3d(0,0,1)),3))", "[0, 0,0,0, 0]"],
  ["PlaneSphereIntersection missing", "show(rs.PlaneSphereIntersection(Plane.WorldXY,Plane(Point3d(0,0,5),Vector3d(0,0,1)),1))", "None"],
  ["PlaneTransform by a translation", "show(rs.PlaneTransform(Plane.WorldXY, rs.XformTranslation((1,2,3))))", "O 1,2,3 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["PlaneTransform with a non-transform is None", "show(rs.PlaneTransform(Plane.WorldXY, 'no'))", "None"],
  ["RotatePlane a quarter turn about its origin", "show(rs.RotatePlane(Plane.WorldXY,90,(0,0,1)))", "O 0,0,0 X 0,1,0 Y -1,0,0 Z 0,0,1"],
  ["RotatePlane about a zero axis is None", "show(rs.RotatePlane(Plane.WorldXY,90,(0,0,0)))", "None"],
  // ---- line ---------------------------------------------------------------------------------
  ["LineClosestPoint on the infinite line", "show(rs.LineClosestPoint(((0,0,0),(2,0,0)),(5,1,0)))", "5,0,0"],
  ["LineClosestPoint with six numbers", "show(rs.LineClosestPoint((0,0,0,2,0,0),(-3,4,0)))", "-3,0,0"],
  ["LineCylinderIntersection two points", "show(rs.LineCylinderIntersection(((-5,0,0.5),(5,0,0.5)),Plane.WorldXY,1,2))", "[-2,0,0.5, 2,0,0.5]"],
  ["LineCylinderIntersection above the height", "show(rs.LineCylinderIntersection(((-5,0,0.5),(5,0,0.5)),Plane.WorldXY,0.2,2))", "[]"],
  ["LineCylinderIntersection missing the side", "show(rs.LineCylinderIntersection(((-5,5,0.5),(5,5,0.5)),Plane.WorldXY,1,2))", "[]"],
  ["LineCylinderIntersection parallel to the axis", "show(rs.LineCylinderIntersection(((1,0,-1),(1,0,5)),Plane.WorldXY,1,2))", "[]"],
  ["LineIsFartherThan a point 3 away", "show(rs.LineIsFartherThan(((0,0,0),(2,0,0)),0.5,(0,3,0)))", "True"],
  ["LineIsFartherThan a point 3 away with a bigger limit", "show(rs.LineIsFartherThan(((0,0,0),(2,0,0)),5,(0,3,0)))", "False"],
  ["LineIsFartherThan a line 2 away", "show(rs.LineIsFartherThan(((0,0,0),(2,0,0)),1,((0,2,0),(2,2,0))))", "True"],
  ["LineLineIntersection of crossing lines", "show(rs.LineLineIntersection(((0,0,0),(2,2,0)),((0,2,0),(2,0,0))))", "[1,1,0, 1,1,0]"],
  ["LineLineIntersection of parallel lines is None", "show(rs.LineLineIntersection(((0,0,0),(1,0,0)),((0,1,0),(1,1,0))))", "None"],
  ["LineLineIntersection of skew lines gives the closest pair", "show(rs.LineLineIntersection(((0,0,0),(1,0,0)),((0,1,1),(0,2,1))))", "[0,0,0, 0,0,1]"],
  ["LineMinDistanceTo a point above a segment", "show(rs.LineMinDistanceTo(((0,0,0),(2,0,0)),(1,3,0)))", "3"],
  ["LineMinDistanceTo a point past the end", "show(rs.LineMinDistanceTo(((0,0,0),(2,0,0)),(5,1,0)))", "3.16227766"],
  ["LineMinDistanceTo a parallel segment", "show(rs.LineMinDistanceTo(((0,0,0),(2,0,0)),((0,2,0),(2,2,0))))", "2"],
  ["LineMaxDistanceTo a point", "show(rs.LineMaxDistanceTo(((0,0,0),(2,0,0)),(1,3,0)))", "3.16227766"],
  ["LineMaxDistanceTo a parallel segment", "show(rs.LineMaxDistanceTo(((0,0,0),(2,0,0)),((0,2,0),(2,2,0))))", "2"],
  ["LinePlane of a line along X", "show(rs.LinePlane(((0,0,0),(1,0,0))))", "O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["LinePlane of a vertical line has the X axis as its normal", "show(rs.LinePlane(((0,0,0),(0,0,1))).ZAxis)", "1,0,0"],
  ["LinePlane of a line along Y and Z (normal is at right angles to it)", "show(rs.LinePlane(((0,0,0),(0,1,1))).ZAxis)", "1,0,0"],
  ["LinePlane of a zero-length line is None", "show(rs.LinePlane(((1,1,1),(1,1,1))))", "None"],
  ["LinePlaneIntersection crossing the plane", "show(rs.LinePlaneIntersection(((0,0,-1),(0,0,1)),Plane.WorldXY))", "0,0,0"],
  ["LinePlaneIntersection of a parallel line is None", "show(rs.LinePlaneIntersection(((0,0,1),(1,0,1)),Plane.WorldXY))", "None"],
  ["LinePlaneIntersection past the segment still meets the infinite line", "show(rs.LinePlaneIntersection(((0,0,2),(0,0,3)),Plane.WorldXY))", "0,0,0"],
  ["LineSphereIntersection two points", "show(rs.LineSphereIntersection(((-5,0,0),(5,0,0)),(0,0,0),2))", "[-2,0,0, 2,0,0]"],
  ["LineSphereIntersection a miss", "show(rs.LineSphereIntersection(((-5,5,0),(5,5,0)),(0,0,0),2))", "[]"],
  ["LineSphereIntersection a tangent", "show(rs.LineSphereIntersection(((-5,2,0),(5,2,0)),(0,0,0),2))", "[0,2,0]"],
  ["LineTransform moves the start", "show(rs.LineTransform(((0,0,0),(2,0,0)),rs.XformTranslation((0,0,5))).From)", "0,0,5"],
  ["LineTransform moves the end", "show(rs.LineTransform(((0,0,0),(2,0,0)),rs.XformTranslation((0,0,5))).To)", "2,0,5"],
  // ---- transformation -----------------------------------------------------------------------
  ["IsXformIdentity of the identity", "show(rs.IsXformIdentity(rs.XformIdentity()))", "True"],
  ["IsXformIdentity of a translation", "show(rs.IsXformIdentity(rs.XformTranslation((1,0,0))))", "False"],
  ["IsXformSimilarity of a rotation", "show(rs.IsXformSimilarity(rs.XformRotation2(90,(0,0,1),(0,0,0))))", "True"],
  ["IsXformSimilarity of a uniform scale", "show(rs.IsXformSimilarity(rs.XformScale(2)))", "True"],
  ["IsXformSimilarity of a mirror is False", "show(rs.IsXformSimilarity(rs.XformMirror((0,0,0),(1,0,0))))", "False"],
  ["IsXformSimilarity of a non-uniform shear is False", "show(rs.IsXformSimilarity(rs.XformShear(Plane.WorldXY,(1,0,0),(1,1,0),(0,0,1))))", "False"],
  ["IsXformZero of the zero matrix", "show(rs.IsXformZero(rs.XformZero()))", "True"],
  ["IsXformZero of the identity", "show(rs.IsXformZero(rs.XformIdentity()))", "False"],
  ["XformChangeBasis moves the world origin into the plane", "show(rs.PointTransform((0,0,0), rs.XformChangeBasis(Plane.WorldXY, rs.MovePlane(Plane.WorldXY,(1,0,0)))))", "-1,0,0"],
  ["XformChangeBasis2 of equal bases is the identity", "show(rs.IsXformIdentity(rs.XformChangeBasis2((1,0,0),(0,1,0),(0,0,1),(1,0,0),(0,1,0),(0,0,1))))", "True"],
  ["XformChangeBasis2 of a flat final basis is None", "show(rs.XformChangeBasis2((1,0,0),(0,1,0),(0,0,1),(1,0,0),(0,1,0),(2,0,0)))", "None"],
  ["XformCompare of equal matrices", "show(rs.XformCompare(rs.XformIdentity(),rs.XformIdentity()))", "0"],
  ["XformCompare identity below a translation", "show(rs.XformCompare(rs.XformIdentity(),rs.XformTranslation((1,0,0))))", "-1"],
  ["XformCompare translation above identity", "show(rs.XformCompare(rs.XformTranslation((1,0,0)),rs.XformIdentity()))", "1"],
  ["XformCPlaneToWorld", "show(rs.XformCPlaneToWorld((1,2,0), rs.MovePlane(Plane.WorldXY,(10,0,0))))", "11,2,0"],
  ["XformDeterminant of a scale", "show(rs.XformDeterminant(rs.XformScale(2)))", "8"],
  ["XformDeterminant of a mirror", "show(rs.XformDeterminant(rs.XformMirror((0,0,0),(1,0,0))))", "-1"],
  ["XformDiagonal scales each axis", "show(rs.PointTransform((1,1,1), rs.XformDiagonal(2)))", "2,2,2"],
  ["XformIdentity leaves a point alone", "show(rs.PointTransform((4,5,6), rs.XformIdentity()))", "4,5,6"],
  ["XformInverse of a translation", "show(rs.PointTransform((0,0,0), rs.XformInverse(rs.XformTranslation((1,2,3)))))", "-1,-2,-3"],
  ["XformInverse of the zero matrix is None", "show(rs.XformInverse(rs.XformZero()))", "None"],
  ["XformMirror in the YZ plane", "show(rs.PointTransform((2,3,4), rs.XformMirror((0,0,0),(1,0,0))))", "-2,3,4"],
  ["XformMirror in an offset plane", "show(rs.PointTransform((0,5,0), rs.XformMirror((1,0,0),(1,0,0))))", "2,5,0"],
  ["XformMultiply applies the second first", "show(rs.PointTransform((0,0,0), rs.XformMultiply(rs.XformTranslation((1,0,0)),rs.XformTranslation((0,2,0)))))", "1,2,0"],
  ["XformPlanarProjection onto a raised plane", "show(rs.PointTransform((3,4,5), rs.XformPlanarProjection(Plane(Point3d(0,0,2),Vector3d(0,0,1)))))", "3,4,2"],
  ["XformRotation1 turns the X axis onto the Y axis", "show(rs.PointTransform((1,0,0), rs.XformRotation1(Plane.WorldXY, Plane.WorldYZ)))", "0,1,0"],
  ["XformRotation1 leaves the origin in place", "show(rs.PointTransform((0,0,0), rs.XformRotation1(Plane.WorldXY, Plane.WorldYZ)))", "0,0,0"],
  ["XformRotation2 about a centre", "show(rs.PointTransform((2,0,0), rs.XformRotation2(90,(0,0,1),(1,0,0))))", "1,1,0"],
  ["XformRotation2 a half turn", "show(rs.PointTransform((1,0,0), rs.XformRotation2(180,(0,0,1),(0,0,0))))", "-1,0,0"],
  ["XformRotation3 smallest turn from X to Z", "show(rs.PointTransform((1,0,0), rs.XformRotation3((1,0,0),(0,0,1),(0,0,0))))", "0,0,1"],
  ["XformRotation4 between the same frames", "show(rs.IsXformIdentity(rs.XformRotation4((1,0,0),(0,1,0),(0,0,1),(1,0,0),(0,1,0),(0,0,1))))", "True"],
  ["XformRotation4 turns X onto Y", "show(rs.PointTransform((1,0,0), rs.XformRotation4((1,0,0),(0,1,0),(0,0,1),(0,1,0),(0,0,1),(1,0,0))))", "0,1,0"],
  ["XformScale about the origin", "show(rs.PointTransform((1,2,3), rs.XformScale(2)))", "2,4,6"],
  ["XformScale about a point", "show(rs.PointTransform((2,0,0), rs.XformScale(2,(1,0,0))))", "3,0,0"],
  ["XformShear of Y", "show(rs.PointTransform((0,1,0), rs.XformShear(Plane.WorldXY,(1,0,0),(1,1,0),(0,0,1))))", "1,1,0"],
  ["XformTranslation", "show(rs.PointTransform((0,0,0), rs.XformTranslation((1,2,3))))", "1,2,3"],
  ["XformWorldToCPlane in a moved plane", "show(rs.XformWorldToCPlane((3,4,5), rs.MovePlane(Plane.WorldXY,(1,1,1))))", "2,3,4"],
  ["XformZero is zero", "show(rs.IsXformZero(rs.XformZero()))", "True"],
  // ---- utility: coercion --------------------------------------------------------------------
  ["coerce3dpoint of a tuple", "show(rs.coerce3dpoint((1,2,3)))", "1,2,3"],
  ["coerce3dpoint of a point is the point", "show(rs.coerce3dpoint(Point3d(1,2,3)))", "1,2,3"],
  ["coerce3dpoint of text is None", "show(rs.coerce3dpoint('x'))", "None"],
  ["coerce2dpoint of a pair", "show(rs.coerce2dpoint((1,2)))", "1,2"],
  ["coerce3dvector of a tuple", "show(rs.coerce3dvector((1,2,3)))", "1,2,3"],
  ["coerce3dpointlist of two tuples", "show(rs.coerce3dpointlist([(0,0,0),(1,0,0)]))", "[0,0,0, 1,0,0]"],
  ["coerceplane of the world XY plane", "show(rs.coerceplane(Plane.WorldXY))", "O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["coercexform of the identity", "show(rs.IsXformIdentity(rs.coercexform(rs.XformIdentity())))", "True"],
  ["coercecolor of red", "c = rs.coercecolor(Color.Red); show([c.R, c.G, c.B])", "[255, 0, 0]"],
  ["coerceline of a pair of points", "l = rs.coerceline(((0,0,0),(1,0,0))); show([l.From, l.To])", "[0,0,0, 1,0,0]"],
  // ---- utility: angles, distances, points ---------------------------------------------------
  ["Angle of a 45 degree direction in XY", "show(rs.Angle((0,0,0),(1,1,0)))", "[45, 0, 1, 1, 0]"],
  ["Angle of a straight up direction", "show(rs.Angle((0,0,0),(0,0,5)))", "[0, 90, 0, 0, 5]"],
  ["Angle2 of two perpendicular lines", "show(rs.Angle2(((0,0,0),(1,0,0)),((0,0,0),(0,1,0))))", "[90, 270]"],
  ["Angle2 of a zero-length line is None", "show(rs.Angle2(((0,0,0),(0,0,0)),((0,0,0),(0,1,0))))", "None"],
  ["Distance of 3-4-0", "show(rs.Distance((0,0,0),(3,4,0)))", "5"],
  ["Polar a quarter turn up", "show(rs.Polar((1,1,0),90,2))", "1,3,0"],
  ["Polar along X", "show(rs.Polar((0,0,0),0,4))", "4,0,0"],
  ["SimplifyArray flattens the points", "show(rs.SimplifyArray([(1,2,3),(4,5,6)]))", "[1, 2, 3, 4, 5, 6]"],
  ["CullDuplicateNumbers keeps the first of each near pair", "show(rs.CullDuplicateNumbers([1,2,2.0000001,3],1e-6))", "[1, 2, 3]"],
  ["CullDuplicateNumbers keeps order", "show(rs.CullDuplicateNumbers([3,1,3,2],0.5))", "[3, 1, 2]"],
  ["CullDuplicatePoints", "show(rs.CullDuplicatePoints([(0,0,0),(0,0,0.0001),(1,0,0)],0.001))", "[0,0,0, 1,0,0]"],
  ["SortPointList chains to the nearest", "show(rs.SortPointList([(0,0,0),(5,0,0),(1,0,0),(2,0,0)]))", "[0,0,0, 1,0,0, 2,0,0, 5,0,0]"],
  ["SortPointList of an empty list", "show(rs.SortPointList([]))", "[]"],
  ["SortPoints by X", "show(rs.SortPoints([(2,0,0),(1,5,0),(1,0,0)]))", "[1,0,0, 1,5,0, 2,0,0]"],
  ["SortPoints by X descending", "show(rs.SortPoints([(2,0,0),(1,5,0),(1,0,0)],False))", "[2,0,0, 1,5,0, 1,0,0]"],
  ["SortPoints by Y", "show(rs.SortPoints([(2,0,0),(1,5,0),(1,0,0)],True,1))", "[1,0,0, 2,0,0, 1,5,0]"],
  ["Str2Pt of text", "show(rs.Str2Pt('1,2,3'))", "1,2,3"],
  ["Str2Pt of bad text is None", "show(rs.Str2Pt('abc'))", "None"],
  ["Sleep does nothing", "show(rs.Sleep(10))", "None"],
  ["GetSettings gives None", "show(rs.GetSettings('x.ini'))", "None"],
  ["ContextIsRhino", "show(rs.ContextIsRhino())", "True"],
  ["ContextIsGrasshopper", "show(rs.ContextIsGrasshopper())", "False"],
  ["ClipboardText keeps what was set", "rs.ClipboardText('hello'); show(rs.ClipboardText())", "hello"],
  // ---- utility: numbers and colours ---------------------------------------------------------
  ["clamp above the range", "show(rs.clamp(0,3,5))", "3"],
  ["clamp below the range", "show(rs.clamp(0,3,-1))", "0"],
  ["clamp inside the range", "show(rs.clamp(0,3,2))", "2"],
  ["frange leaves out the stop", "show(rs.frange(0,1,0.25))", "[0, 0.25, 0.5, 0.75]"],
  ["fxrange counts up", "show(list(rs.fxrange(0,3,1)))", "[0, 1, 2]"],
  ["CreateInterval from two numbers", "show(rs.CreateInterval(0,10).Length)", "10"],
  ["CreateInterval from one positive number runs from 0", "show(rs.CreateInterval(5).Length)", "5"],
  ["CreateInterval from one negative number runs to 0", "show(rs.CreateInterval(-3).Length)", "3"],
  ["CreatePoint from three numbers", "show(rs.CreatePoint(1,2,3))", "1,2,3"],
  ["CreatePoint from a tuple", "show(rs.CreatePoint((1,2,3)))", "1,2,3"],
  ["CreateVector from three numbers", "show(rs.CreateVector(1,2,3))", "1,2,3"],
  ["CreatePlane from an origin and two axes", "show(rs.CreatePlane((1,2,3),(1,0,0),(0,1,0)))", "O 1,2,3 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["CreatePlane from a plane is a copy", "show(rs.CreatePlane(Plane.WorldXY))", "O 0,0,0 X 1,0,0 Y 0,1,0 Z 0,0,1"],
  ["CreateColor from red, green, blue", "c = rs.CreateColor(10,20,30); show([c.A, c.R, c.G, c.B])", "[255, 10, 20, 30]"],
  ["CreateColor from a colour", "show(rs.CreateColor(Color.Red).R)", "255"],
  ["CreateXform of the identity", "show(rs.IsXformIdentity(rs.CreateXform(rs.XformIdentity())))", "True"],
  ["ColorRedValue", "show(rs.ColorRedValue(Color.FromArgb(10,20,30)))", "10"],
  ["ColorGreenValue", "show(rs.ColorGreenValue(Color.FromArgb(10,20,30)))", "20"],
  ["ColorBlueValue", "show(rs.ColorBlueValue(Color.FromArgb(10,20,30)))", "30"],
  ["ColorRGBToHLS of white has full lightness", "show(rs.ColorRGBToHLS(Color.White))", "[0, 240, 0]"],
  ["ColorRGBToHLS of black has no lightness", "show(rs.ColorRGBToHLS(Color.Black))", "[0, 0, 0]"],
  ["ColorHLSToRGB of a grey (160,120,0)", "c = rs.ColorHLSToRGB((160,120,0)); show([c.R, c.G, c.B])", "[128, 128, 128]"],
  ["ColorHLSToRGB of full lightness is white", "c = rs.ColorHLSToRGB((0,240,0)); show([c.R, c.G, c.B])", "[255, 255, 255]"],
  ["ColorAdjustLuma set to 0 is black", "c = rs.ColorAdjustLuma(Color.Red,0); show([c.R, c.G, c.B])", "[0, 0, 0]"],
  ["ColorAdjustLuma set to 1000 is white", "c = rs.ColorAdjustLuma(Color.Red,1000); show([c.R, c.G, c.B])", "[255, 255, 255]"],
  ["ColorAdjustLuma scaled up by 250", "c = rs.ColorAdjustLuma(Color.Red,250,True); show([c.R, c.G, c.B])", "[255, 128, 128]"],
];

const script = PRELUDE + CASES.map((c) => c[1]).join("\n") + "\n";
const outcome = ranRhino(script);
const lines = outcome.printed.trimEnd().split("\n");
let count = 0;
count++;
assert.equal(lines.length, CASES.length, `one printed line for each of the ${CASES.length} cases`);
CASES.forEach(([label, , want], i) => {
  count++;
  assert.equal(lines[i], want, label);
});
assert.ok(count >= 180, `only ${count} assertions; the brief asks for at least 180`);
console.log(`math.check: ${count} assertions passed`);
