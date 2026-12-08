# Rhino and Grasshopper plug-ins in Rodeo

Rodeo runs Rhino's Python scripts, RhinoScript files (translated from VBScript to Python) and Grasshopper definitions, which are solved and shown in a panel. Only the calls and components ticked below are in. Compiled .NET cannot run: `.rhp` plug-ins, `.gha` add-ons and C# script components are refused.

## What people ship

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Python scripts | `.py` | Python 3 | Runs: only the Rhino calls ticked on this page |
| Python 2 scripts | `.py` | Python 2 (IronPython) | Runs: converted to Python 3 as it loads; some forms are not |
| RhinoScript | `.rvb` | VBScript with a `Rhino` object | Runs: only the statements and calls ticked below |
| Grasshopper definitions | `.gh`, `.ghx` | Grasshopper's own format (`.ghx` is XML) | Runs: in a panel, only the components ticked below |
| GHPython script components | inside definitions | Python | Runs: no `ghpythonlib` module |
| User objects and clusters | `.ghuser`, `.ghcluster` | Grasshopper's own format | Planned |
| Packages and installers | `.rhi`, `.yak` | Zip archives | Runs: `.yak` Python parts; `.rhi` not tested |
| Toolbars | `.rui` | XML | Planned: the commands they name |
| Macros and aliases | text | Rhino command strings | Planned |
| Compiled plug-ins | `.rhp` | .NET or C++ | Can't run: compiled .NET or C++ |
| Grasshopper add-ons | `.gha` | .NET | Can't run: compiled .NET |
| C# script components | inside definitions | C# | Can't run: compiled .NET |

## The ledger

### Loading and packaging

- [x] **Keep values between runs**: `scriptcontext.sticky`, `sc.sticky`. A dictionary that stays between script runs in one Rhino session (in 225 of 904 public scripts).
- [x] **Plug-in command method**: `RunCommand`. The method that runs a plug-in's command when the user starts it. How Rhino calls it is not checked (in 132 of 2,568 public .py files checked).
- [ ] **Run a script string**: `Rhino.RhinoApp.RunScript`. Runs a Rhino script from inside Python (in 19 of 904 public scripts).
- [ ] **First line `#! python3`**: `#! python3`. A first line that says the file is Python 3. How Rhino reads it is not checked against its docs (in 17 of 2,568 public .py files checked).
- [ ] **Package header**: `#r:`. A header line that names a package the script needs, as Rhino's docs show with a numpy example (in 7 of 2,568 public .py files checked).
- [x] **Plug-in command name**: `__commandname__`. Sets the name of a Python plug-in command. How Rhino uses the name is not checked against its docs (in 4 of 2,568 public .py files checked).
- [ ] **Run a Python file**: `RunPythonScript`. Runs a `.py` file from Rhino's command line.
- [ ] **Import a plug-in's own files**: `import`. Imports another `.py` file from the same plug-in. How Rhino finds that file is not checked.
- [ ] **Package manifest**: `manifest.yml`. The manifest of a Yak package. Its required fields are `name`, `version`, `authors` and `description`.
- [ ] **Yak package**: `.yak`. A zip package with a manifest. Its Python parts can run; its compiled parts cannot.
- [ ] **Installer**: `.rhi`. Opens an installer and reads the Python parts inside. Most payloads are `.rhp` files, which cannot run.

### The language

- [x] **Point 3D**: `Rhino.Geometry.Point3d`. A 3D point. Scripts build them and pass them to picking and drawing calls (in 139 of 904 public scripts).
- [ ] **Curve**: `Rhino.Geometry.Curve`. The base class of curves: lines, arcs, polylines and NURBS curves (in 101 of 904 public scripts).
- [x] **Zero tolerance**: `Rhino.RhinoMath.ZeroTolerance`. The tolerance Rhino uses as zero when it compares numbers (in 91 of 904 public scripts).
- [x] **Vector 3D**: `Rhino.Geometry.Vector3d`. A direction and a length in 3D space (in 86 of 904 public scripts).
- [ ] **Brep**: `Rhino.Geometry.Brep`. A solid or surface made of faces, edges and vertices (in 83 of 904 public scripts).
- [x] **Plane**: `Rhino.Geometry.Plane`. An origin with two axes, used as a work plane (in 80 of 904 public scripts).
- [x] **Line**: `Rhino.Geometry.Line`. A straight segment between two points (in 78 of 904 public scripts).
- [x] **Object ids as .NET GUIDs**: `System.Guid`. Rhino object ids are GUIDs, so scripts import `System.Guid`. Rodeo has a stand-in for it (in 66 of 2,568 public .py files checked).
- [x] **Colours as .NET colours**: `System.Drawing.Color`. Scripts build colours with `System.Drawing.Color`. Rodeo has a stand-in for it (in 58 of 2,568 public .py files checked).
- [x] **Transform**: `Rhino.Geometry.Transform`. A move, rotation, scale or mirror, applied to geometry (in 54 of 904 public scripts).
- [x] **Interval**: `Rhino.Geometry.Interval`. A range from a start number to an end number (in 45 of 904 public scripts).
- [ ] **Generic lists from .NET**: `System.Collections.Generic.List`. A typed .NET list that some scripts pass to Rhino calls. Rodeo has a stand-in for it (in 42 of 2,568 public .py files checked). *Partly:* the stand-in exists, but no check passes one to a Rhino call.
- [x] **Coercerhinoobject**: `rs.coercerhinoobject`. Turns an id into a Rhino object. A flag decides whether a bad input gives `None` or an error (in 37 of 904 public scripts).
- [x] **Millimeters**: `Rhino.UnitSystem.Millimeters`. The millimetre unit value, for setting or reading a document's units (in 31 of 904 public scripts).
- [ ] **Coercecurve**: `rs.coercecurve`. Turns an id or a curve value into a curve (in 27 of 904 public scripts).
- [ ] **Surface**: `Rhino.Geometry.Surface`. The base class of surfaces (in 23 of 904 public scripts).
- [x] **Bounding box**: `Rhino.Geometry.BoundingBox`. The smallest box around a shape (in 22 of 904 public scripts).
- [ ] **Mesh**: `Rhino.Geometry.Mesh`. A shape made of triangles or quads (in 20 of 904 public scripts).
- [ ] **Coercebrep**: `rs.coercebrep`. Turns an id or a Brep value into a Brep (in 19 of 904 public scripts).
- [x] **World xy plane**: `rs.WorldXYPlane`. Returns the world XY plane (in 19 of 904 public scripts).
- [x] **Distance**: `rs.Distance`. Returns the distance between two points (in 17 of 904 public scripts).
- [ ] **Coercegeometry**: `rs.coercegeometry`. Turns an id into a geometry object of any kind (in 13 of 904 public scripts).
- [x] **Coerceguid**: `rs.coerceguid`. Turns text or a GUID value into an object id (in 11 of 904 public scripts).
- [x] **Vector unitize**: `rs.VectorUnitize`. Scales a vector to length 1, keeping its direction (in 10 of 904 public scripts).
- [ ] **Model absolute tolerance**: `Rhino.RhinoDoc.ActiveDoc.ModelAbsoluteTolerance`. The active document's model tolerance (in 10 of 904 public scripts). *Partly:* `ModelAbsoluteTolerance` is on the document `sc.doc`, but `RhinoDoc.ActiveDoc` is not in Rodeo.
- [ ] **Load a .NET assembly**: `clr.AddReference`. Loads a .NET DLL by name. Rodeo cannot load compiled .NET (see Never), so this row stays open (in 9 of 2,568 public .py files checked).
- [x] **Move plane**: `rs.MovePlane`. Moves a plane by a transform, such as a new origin (in 8 of 904 public scripts).
- [x] **Vector subtract**: `rs.VectorSubtract`. Subtracts one vector from another (in 8 of 904 public scripts).
- [x] **Vector rotate**: `rs.VectorRotate`. Rotates a vector about an axis (in 8 of 904 public scripts).
- [x] **Plane from normal**: `rs.PlaneFromNormal`. Makes a plane from an origin and a normal direction (in 7 of 904 public scripts).
- [x] **Vector add**: `rs.VectorAdd`. Adds two vectors (in 7 of 904 public scripts).
- [ ] **Coercesurface**: `rs.coercesurface`. Turns an id into a surface (in 6 of 904 public scripts).
- [x] **Polar**: `rs.Polar`. Returns the point reached from a start point by an angle and a distance (in 5 of 904 public scripts).
- [x] **Angle 2**: `rs.Angle2`. Returns the angle between two lines or vectors (in 5 of 904 public scripts).
- [x] **Vector create**: `rs.VectorCreate`. Makes a vector from a start point and an end point (in 5 of 904 public scripts).
- [x] **Coerce 3Dpoint**: `rs.coerce3dpoint`. Turns a sequence of three numbers into a 3D point (in 4 of 904 public scripts).
- [x] **Cull duplicate points**: `rs.CullDuplicatePoints`. Removes points that sit on top of each other from a list (in 4 of 904 public scripts).
- [x] **Vector dot product**: `rs.VectorDotProduct`. Returns the dot product of two vectors (in 3 of 904 public scripts).
- [ ] **Unit absolute tolerance**: `rs.UnitAbsoluteTolerance`. Reads or sets the document's absolute tolerance, in drawing units (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Unit angle tolerance**: `rs.UnitAngleTolerance`. Reads or sets the angle tolerance (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Python 3 syntax and standard library**: `print()`, `range`, `str`. Python 3 as Pyodide runs it. Rhino 8's own Python 3 is CPython 3.9.10 per Rhino's Python 3 page, so newer features may behave differently. 656 of the 904 public scripts parse as Python 3.
- [ ] **Python 2 scripts**: `print` statement, `xrange`, `basestring`, `except X, e`. Python 2 code that Python 3 rejects. 248 of the 904 public scripts fail a Python 3 parse. *Partly:* Rodeo converts the Python 2 forms its converter knows; other forms are not converted.
- [ ] **Enum members named None**: `MeshType.NONE`. Rhino's Python 3 enums write a member called None in capitals.
- [ ] **Lists from .NET methods**: `list()`. Some .NET methods return an iterator; wrap it in `list()` to index it or take its length.
- [ ] **The rest of plane** (15 functions): `DistanceToPlane`, `PlaneClosestPoint`, `PlaneFromFrame`, `RotatePlane`, `WorldYZPlane`. Planes: making them and moving them. *Partly:* the named calls are in the library; the math check runs only `DistanceToPlane` and `PlaneFromFrame`.
- [ ] **The rest of pointvector** (27 functions): `PointAdd`, `PointClosestObject`, `ProjectPointToSurface`, `VectorCrossProduct`, `VectorLength`. Points and vectors as values: adding, scaling and comparing. *Partly:* the named calls are in the library; no check runs `ProjectPointToSurface` or `VectorCrossProduct`, and `PointArrayBoundingBox` is a stub.
- [x] **The rest of utility** (37 functions): `Angle`, `ContextIsGrasshopper`, `CreatePoint`, `coercecolor`, `frange`. Converting values, and small maths helpers.

### Reading the drawing

- [x] **Object type**: `Rhino.DocObjects.ObjectType`. The kinds of object, such as curve, surface, Brep or mesh, used to pick and filter (in 131 of 904 public scripts).
- [ ] **Object enumerator settings**: `Rhino.DocObjects.ObjectEnumeratorSettings`. Settings that say which objects a listing includes (in 60 of 904 public scripts).
- [ ] **Object filter bits**: `rs.filter`. Filter bits that name kinds of object. Combine them with a bitwise OR (in 44 of 904 public scripts).
- [x] **Select objects**: `rs.SelectObjects`. Selects objects by id (in 25 of 904 public scripts).
- [x] **Intersection**: `Rhino.Geometry.Intersect.Intersection`. Finds where curves, surfaces or Breps cross (in 23 of 904 public scripts).
- [x] **Object layer**: `rs.ObjectLayer`. Reads or sets the layer an object is on (in 20 of 904 public scripts).
- [x] **Rhino object**: `Rhino.DocObjects.RhinoObject`. One object in the drawing, with its geometry and attributes (in 17 of 904 public scripts).
- [ ] **Compute**: `Rhino.Geometry.AreaMassProperties.Compute`. Computes the area and centroid of a shape (in 15 of 904 public scripts).
- [x] **Select object**: `rs.SelectObject`. Selects one object by id (in 10 of 904 public scripts).
- [x] **Unselect all objects**: `rs.UnselectAllObjects`. Clears the selection (in 9 of 904 public scripts).
- [ ] **Bounding box**: `rs.BoundingBox`. Returns the box around an object (in 9 of 904 public scripts).
- [x] **Curve closest point**: `rs.CurveClosestPoint`. Returns the point on a curve nearest to a given point (in 9 of 904 public scripts).
- [ ] **Curve points**: `rs.CurvePoints`. Returns the control points of a curve (in 9 of 904 public scripts).
- [x] **Surface closest point**: `rs.SurfaceClosestPoint`. Returns the point on a surface nearest to a given point (in 9 of 904 public scripts).
- [ ] **All objects**: `rs.AllObjects`. Returns the ids of every object in the drawing (in 7 of 904 public scripts).
- [x] **Evaluate surface**: `rs.EvaluateSurface`. Returns the point on a surface at a pair of parameters (in 7 of 904 public scripts).
- [x] **Surface normal**: `rs.SurfaceNormal`. Returns the normal direction at a point on a surface (in 7 of 904 public scripts).
- [x] **Object name**: `rs.ObjectName`. Reads or sets an object's name (in 6 of 904 public scripts).
- [ ] **Curve length**: `rs.CurveLength`. Returns the length of a curve (in 6 of 904 public scripts).
- [x] **Evaluate curve**: `rs.EvaluateCurve`. Returns the point on a curve at a parameter (in 6 of 904 public scripts).
- [x] **Last created objects**: `rs.LastCreatedObjects`. Returns the ids of the objects made by the last command (in 5 of 904 public scripts).
- [x] **Object type**: `rs.ObjectType`. Returns the kind of an object, such as a curve or a surface, as a number (in 5 of 904 public scripts).
- [x] **Curve degree**: `rs.CurveDegree`. Returns the degree of a curve (in 5 of 904 public scripts).
- [x] **Curve tangent**: `rs.CurveTangent`. Returns the direction of a curve at a parameter (in 5 of 904 public scripts).
- [x] **Is curve closed**: `rs.IsCurveClosed`. Tells whether a curve is closed (in 5 of 904 public scripts).
- [x] **Is curve planar**: `rs.IsCurvePlanar`. Tells whether a curve lies in one plane (in 5 of 904 public scripts).
- [x] **Is curve periodic**: `rs.IsCurvePeriodic`. Tells whether a curve is periodic (in 5 of 904 public scripts).
- [x] **Divide curve**: `rs.DivideCurve`. Returns points that split a curve into equal parts (in 5 of 904 public scripts).
- [x] **Selected objects**: `rs.SelectedObjects`. Returns the ids of the objects now selected (in 4 of 904 public scripts).
- [x] **Objects by layer**: `rs.ObjectsByLayer`. Returns the ids of the objects on a named layer (in 4 of 904 public scripts).
- [x] **Normal objects**: `rs.NormalObjects`. Returns a list of object ids. Which objects count as normal is not checked (in 4 of 904 public scripts).
- [x] **Is curve**: `rs.IsCurve`. Tells whether an id is a curve (in 4 of 904 public scripts).
- [ ] **Curve plane**: `rs.CurvePlane`. Returns the plane of a planar curve (in 4 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Divide curve length**: `rs.DivideCurveLength`. Returns points spaced at a set length along a curve (in 4 of 904 public scripts).
- [x] **Is brep**: `rs.IsBrep`. Tells whether an id is a Brep (in 4 of 904 public scripts).
- [x] **Mesh closest point**: `rs.MeshClosestPoint`. Returns the point on a mesh nearest to a given point (in 4 of 904 public scripts).
- [x] **Unselect object**: `rs.UnselectObject`. Clears one object from the selection (in 3 of 904 public scripts).
- [ ] **Curve start point**: `rs.CurveStartPoint`. Returns the start point of a curve (in 3 of 904 public scripts).
- [x] **Curve end point**: `rs.CurveEndPoint`. Returns the end point of a curve (in 3 of 904 public scripts).
- [ ] **Is poly curve**: `rs.IsPolyCurve`. Tells whether an id is a polycurve (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Curve discontinuity**: `rs.CurveDiscontinuity`. Finds the places where a curve is not smooth (in 3 of 904 public scripts).
- [x] **Surface domain**: `rs.SurfaceDomain`. Returns the parameter range of a surface in one direction (in 3 of 904 public scripts).
- [x] **Is text**: `rs.IsText`. Tells whether an object is text (in 3 of 904 public scripts).
- [ ] **The rest of mesh** (44 functions): `AddMesh`, `MeshFaceNormals`, `MeshFaceVertices`, `MeshVertices`, `DisjointMeshCount`. Meshes: vertices, faces and checks. *Partly:* `AddMesh`, `MeshVertexColors`, `JoinMeshes` and `SplitDisjointMesh` are stubs; the other calls are in the library.
- [ ] **The rest of selection** (15 functions): `FirstObject`, `GetObjectEx`, `GetPointCoordinates`, `HiddenObjects`, `GetObjectsEx`. Picking and listing objects by type, layer or state. *Partly:* the named calls are in the library, but no check runs `FirstObject`, `GetObjectEx`, `GetPointCoordinates` or `HiddenObjects`; `VisibleObjects` and `WindowPick` are stubs.

### Drawing and changing objects

- [ ] **Object attributes**: `Rhino.DocObjects.ObjectAttributes`. Holds an object's colour, layer and other properties (in 37 of 904 public scripts).
- [x] **Add point**: `rs.AddPoint`. Adds a point object (in 26 of 904 public scripts).
- [x] **Delete object**: `rs.DeleteObject`. Deletes one object (in 20 of 904 public scripts).
- [x] **Translation**: `Rhino.Geometry.Transform.Translation`. A move transform (in 19 of 904 public scripts).
- [x] **Add line**: `rs.AddLine`. Adds a line between two points (in 18 of 904 public scripts).
- [x] **Delete objects**: `rs.DeleteObjects`. Deletes several objects (in 18 of 904 public scripts).
- [x] **Add circle**: `rs.AddCircle`. Adds a circle from a centre and a radius, or from a plane (in 14 of 904 public scripts).
- [x] **Object color**: `rs.ObjectColor`. Reads or sets an object's colour (in 12 of 904 public scripts).
- [ ] **Join curves**: `Rhino.Geometry.Curve.JoinCurves`. Joins a list of curves in code (in 12 of 904 public scripts).
- [x] **Add polyline**: `rs.AddPolyline`. Adds a polyline through a list of points (in 11 of 904 public scripts).
- [x] **Rotation**: `Rhino.Geometry.Transform.Rotation`. A rotation transform about an axis (in 11 of 904 public scripts).
- [x] **Add text dot**: `rs.AddTextDot`. Adds a text dot at a point (in 10 of 904 public scripts).
- [ ] **Transform objects**: `rs.TransformObjects`. Applies a transform to several objects (in 10 of 904 public scripts).
- [ ] **Create from brep**: `Rhino.Geometry.Mesh.CreateFromBrep`. Makes a mesh from a Brep (in 9 of 904 public scripts).
- [x] **Plane to plane**: `Rhino.Geometry.Transform.PlaneToPlane`. A transform that maps one plane onto another (in 9 of 904 public scripts).
- [ ] **Add points**: `rs.AddPoints`. Adds several points at once (in 8 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Create planar breps**: `Rhino.Geometry.Brep.CreatePlanarBreps`. Makes flat Breps from closed curves (in 8 of 904 public scripts).
- [x] **Add plane surface**: `rs.AddPlaneSurface`. Adds a flat surface on a plane (in 7 of 904 public scripts).
- [x] **Xform change basis**: `rs.XformChangeBasis`. Builds a transform that changes between two planes (in 7 of 904 public scripts).
- [ ] **Join breps**: `Rhino.Geometry.Brep.JoinBreps`. Joins Breps into one (in 7 of 904 public scripts).
- [x] **Scale**: `Rhino.Geometry.Transform.Scale`. A scale transform (in 7 of 904 public scripts).
- [ ] **Add point cloud**: `rs.AddPointCloud`. Adds a point cloud from a list of points (in 6 of 904 public scripts).
- [x] **Explode curves**: `rs.ExplodeCurves`. Splits a polycurve into its pieces (in 6 of 904 public scripts).
- [ ] **Create extrusion**: `Rhino.Geometry.Surface.CreateExtrusion`. Makes an extrusion surface from a curve and a vector (in 6 of 904 public scripts).
- [x] **Change basis**: `Rhino.Geometry.Transform.ChangeBasis`. A transform that changes between two coordinate frames (in 6 of 904 public scripts).
- [ ] **Add planar srf**: `rs.AddPlanarSrf`. Adds a flat surface from closed curves (in 5 of 904 public scripts).
- [ ] **Add loft srf**: `rs.AddLoftSrf`. Adds a surface through a list of curves (in 5 of 904 public scripts).
- [ ] **Extrude surface**: `rs.ExtrudeSurface`. Extrudes a surface along a curve or a direction (in 5 of 904 public scripts).
- [ ] **Boolean difference**: `rs.BooleanDifference`. Subtracts one set of solids from another (in 5 of 904 public scripts).
- [x] **Transform object**: `rs.TransformObject`. Applies a transform to one object (in 5 of 904 public scripts).
- [x] **Copy object**: `rs.CopyObject`. Copies an object, optionally moved by a vector (in 5 of 904 public scripts).
- [x] **Rotate object**: `rs.RotateObject`. Rotates an object about an axis (in 5 of 904 public scripts).
- [ ] **Hide object**: `rs.HideObject`. Hides one object (in 5 of 904 public scripts).
- [ ] **Create control point curve**: `Rhino.Geometry.Curve.CreateControlPointCurve`. Makes a curve from control points (in 5 of 904 public scripts).
- [ ] **Create interpolated curve**: `Rhino.Geometry.Curve.CreateInterpolatedCurve`. Makes a curve through a list of points (in 5 of 904 public scripts).
- [ ] **Project to brep**: `Rhino.Geometry.Curve.ProjectToBrep`. Projects a curve onto a Brep (in 5 of 904 public scripts).
- [ ] **Split**: `Rhino.Geometry.Brep.Split`. Splits a Brep with a shape (in 5 of 904 public scripts).
- [x] **Add curve**: `rs.AddCurve`. Adds a curve through control points (in 4 of 904 public scripts).
- [x] **Extrude curve straight**: `rs.ExtrudeCurveStraight`. Extrudes a curve along a straight line (in 4 of 904 public scripts).
- [x] **Add sphere**: `rs.AddSphere`. Adds a sphere from a centre and a radius (in 4 of 904 public scripts).
- [ ] **Add leader**: `rs.AddLeader`. Adds a leader with text (in 4 of 904 public scripts).
- [x] **Move object**: `rs.MoveObject`. Moves one object by a vector (in 4 of 904 public scripts).
- [ ] **Hide objects**: `rs.HideObjects`. Hides several objects (in 4 of 904 public scripts).
- [x] **Object color source**: `rs.ObjectColorSource`. Reads or sets whether an object takes its colour from its layer or from itself (in 4 of 904 public scripts).
- [ ] **Match object attributes**: `rs.MatchObjectAttributes`. Copies colour, layer and other attributes from one object to others (in 4 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Add pipe**: `rs.AddPipe`. Adds a pipe surface around a curve (in 3 of 904 public scripts).
- [ ] **Boolean intersection**: `rs.BooleanIntersection`. Keeps only the part shared by solids (in 3 of 904 public scripts).
- [ ] **Join curves**: `rs.JoinCurves`. Joins curves end to end into fewer curves (in 3 of 904 public scripts).
- [ ] **Lock object**: `rs.LockObject`. Locks an object so it cannot be picked or changed (in 3 of 904 public scripts).
- [ ] **The rest of curve** (96 functions): `CurveBrepIntersect`, `CurveDeviation`, `CurveParameter`, `AddArc3Pt`, `AddInterpCrvOnSrf`. Making, reading and testing curves. *Partly:* sixteen functions in this family are stubs, including `CurveLength`, `CurvePoints` and `AddNurbsCurve`.
- [ ] **The rest of dimension** (38 functions): `AddDimStyle`, `CurrentDimStyle`, `IsDimension`, `AddAlignedDimension`, `AddLinearDimension`. Dimensions and leaders, which are annotation. *Partly:* `AddLinearDimension` and `AddAlignedDimension` are stubs.
- [ ] **The rest of geometry** (29 functions): `AddText`, `PointCloudPoints`, `PointCoordinates`, `TextDotPoint`, `TextObjectText`. Points, text and point clouds, and reading simple geometry. *Partly:* `AddText` and `PointCoordinates` are stubs.
- [ ] **The rest of hatch** (16 functions): `AddHatch`, `AddHatches`, `CurrentHatchPattern`, `HatchPatternDescription`, `HatchPatternNames`. Hatch patterns and hatch objects.
- [ ] **The rest of light** (24 functions): `AddDirectionalLight`, `AddLinearLight`, `AddPointLight`, `AddRectangularLight`, `AddSpotLight`. Light objects in the drawing.
- [ ] **The rest of line** (10 functions): `LineClosestPoint`, `LineCylinderIntersection`, `LineIsFartherThan`, `LineLineIntersection`, `LineMaxDistanceTo`. Straight line objects. *Partly:* the math check runs `LineIsFartherThan`, `LineLineIntersection` and `LineMaxDistanceTo`; `LineClosestPoint` and `LineCylinderIntersection` have no check.
- [ ] **The rest of object** (40 functions): `ShowObject`, `LockObjects`, `MirrorObject`, `MoveObjects`, `OrientObject`. Objects: names, layers, colours, selection state and moves. *Partly:* `ShowObject`, `LockObjects` and `OrientObject` are not in the library.
- [ ] **The rest of surface** (86 functions): `SurfaceCurvature`, `AddSrfPt`, `AddSweep2`, `BooleanUnion`, `DuplicateSurfaceBorder`. Surfaces and solids: making them and reading them. *Partly:* `BooleanUnion` is a stub; `SurfaceCurvature` and `AddSweep2` are not in the library.
- [ ] **The rest of transformation** (24 functions): `XformTranslation`, `XformIdentity`, `XformInverse`, `XformMultiply`, `XformRotation2`. Transforms: making them and applying them. *Partly:* the named calls are in the library; the math check runs `XformIdentity`.

### Layers, blocks, materials and other tables

- [ ] **Add layer**: `rs.AddLayer`. Makes a new layer (in 19 of 904 public scripts).
- [x] **Is layer**: `rs.IsLayer`. Tells whether a name is a layer (in 15 of 904 public scripts).
- [x] **Layer color**: `rs.LayerColor`. Reads or sets a layer's colour (in 10 of 904 public scripts).
- [x] **Current layer**: `rs.CurrentLayer`. Reads or sets the current layer (in 10 of 904 public scripts).
- [x] **Add group**: `rs.AddGroup`. Makes a new, empty group (in 10 of 904 public scripts).
- [x] **Block instance name**: `rs.BlockInstanceName`. Returns the name of the block definition an instance uses (in 9 of 904 public scripts).
- [x] **Add objects to group**: `rs.AddObjectsToGroup`. Puts several objects into a group (in 8 of 904 public scripts).
- [ ] **Add block**: `rs.AddBlock`. Makes a block definition from objects (in 8 of 904 public scripts).
- [x] **Layer names**: `rs.LayerNames`. Returns the names of the layers (in 6 of 904 public scripts).
- [ ] **Block objects**: `rs.BlockObjects`. Returns the objects inside a block definition (in 6 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [x] **Block names**: `rs.BlockNames`. Returns the names of the block definitions (in 6 of 904 public scripts).
- [x] **Layer visible**: `rs.LayerVisible`. Reads or sets whether a layer is shown (in 5 of 904 public scripts).
- [x] **Delete layer**: `rs.DeleteLayer`. Deletes a layer (in 5 of 904 public scripts).
- [ ] **Block instance xform**: `rs.BlockInstanceXform`. Returns the transform of a block instance (in 5 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Insert block**: `rs.InsertBlock`. Places a block instance in the drawing (in 5 of 904 public scripts).
- [x] **Is layer reference**: `rs.IsLayerReference`. Tells whether a layer comes from a reference file (in 4 of 904 public scripts).
- [ ] **Layer locked**: `rs.LayerLocked`. Reads or sets whether a layer is locked (in 4 of 904 public scripts).
- [x] **Layer children**: `rs.LayerChildren`. Returns the sub-layers of a layer (in 4 of 904 public scripts).
- [x] **Layer child count**: `rs.LayerChildCount`. Returns how many sub-layers a layer has (in 4 of 904 public scripts).
- [ ] **Delete block**: `rs.DeleteBlock`. Deletes a block definition (in 4 of 904 public scripts).
- [ ] **Layer material index**: `rs.LayerMaterialIndex`. Reads or sets the material a layer uses (in 3 of 904 public scripts).
- [ ] **Add object to group**: `rs.AddObjectToGroup`. Puts one object into a group (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Block description**: `rs.BlockDescription`. Returns the description text of a block (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Is block embedded**: `rs.IsBlockEmbedded`. Tells whether a block is stored in this drawing (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Is block reference**: `rs.IsBlockReference`. Tells whether a block is a reference to another file (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Insert block 2**: `rs.InsertBlock2`. Places a block instance, with more options than `InsertBlock` (in 3 of 904 public scripts).
- [ ] **Object material index**: `rs.ObjectMaterialIndex`. Reads or sets the material index of an object (in 3 of 904 public scripts).
- [ ] **The rest of block** (14 functions): `BlockInstances`, `IsBlockInUse`, `RenameBlock`, `BlockContainers`, `BlockInstanceCount`. Block definitions and their instances. *Partly:* six block calls are stubs, including `RenameBlock` and `DeleteBlock`.
- [ ] **The rest of group** (14 functions): `GroupNames`, `DeleteGroup`, `GroupCount`, `HideGroup`, `IsGroup`. Groups of objects. *Partly:* `HideGroup`, `ShowGroup`, `LockGroup` and `UnlockGroup` are stubs.
- [ ] **The rest of layer** (22 functions): `IsLayerLocked`, `IsLayerOn`, `IsLayerVisible`, `LayerCount`, `LayerId`. Layers: names, colours, visibility and parents. *Partly:* `LayerLocked`, `LayerLinetype`, `LayerMaterialIndex` and `LayerPrintColor` are stubs.
- [ ] **The rest of linetype** (4 functions): `IsLinetype`, `IsLinetypeReference`, `LinetypeCount`, `LinetypeNames`. Linetypes, which are dash patterns. *Partly:* `IsLinetypeReference` is not in the library; no check runs the others.
- [ ] **The rest of material** (16 functions): `AddMaterialToLayer`, `AddMaterialToObject`, `MaterialColor`, `CopyMaterial`, `IsMaterialDefault`. Materials and their colours.

### Asking the user

- [ ] **Get result**: `Rhino.Input.GetResult`. Tells what the user did at a prompt: a point, an object, an option or a cancel (in 167 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Set command prompt**: `Rhino.RhinoApp.SetCommandPrompt`. Sets the text shown at the command line while the script waits (in 76 of 904 public scripts).
- [x] **Get object**: `rs.GetObject`. Asks the user to pick one object and returns its id (in 64 of 904 public scripts).
- [x] **Get objects**: `rs.GetObjects`. Asks the user to pick several objects (in 52 of 904 public scripts).
- [x] **Get object**: `Rhino.Input.Custom.GetObject`. Picks objects with options and filters (in 51 of 904 public scripts).
- [ ] **Get one object**: `Rhino.Input.RhinoGet.GetOneObject`. The older picker that returns one object (in 47 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [x] **Get point**: `Rhino.Input.Custom.GetPoint`. Picks a point with options, and a live preview when `DynamicDraw` is set (in 42 of 904 public scripts).
- [x] **Get string**: `rs.GetString`. Asks for a line of text (in 37 of 904 public scripts).
- [x] **Get point**: `rs.GetPoint`. Asks the user to click a point, with an optional line from a base point (in 31 of 904 public scripts).
- [x] **Get integer**: `rs.GetInteger`. Asks for a whole number, with optional limits (in 22 of 904 public scripts).
- [x] **Get real**: `rs.GetReal`. Asks for a decimal number (in 21 of 904 public scripts).
- [x] **Get points**: `rs.GetPoints`. Asks for several points, with optional lines between them (in 11 of 904 public scripts).
- [x] **Get boolean**: `rs.GetBoolean`. Asks for a set of yes or no choices (in 11 of 904 public scripts).
- [ ] **Geometry attribute filter**: `Rhino.Input.Custom.GeometryAttributeFilter`. Limits what a picker accepts by geometry type or attribute (in 11 of 904 public scripts).
- [x] **Message box**: `rs.MessageBox`. Shows a message with buttons and returns the button the user pressed (in 9 of 904 public scripts).
- [ ] **Get point**: `Rhino.Input.RhinoGet.GetPoint`. Asks for a point, with the older picker (in 8 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [x] **Get multiple objects**: `Rhino.Input.RhinoGet.GetMultipleObjects`. The older picker that returns several objects (in 7 of 904 public scripts).
- [ ] **Get point on surface**: `rs.GetPointOnSurface`. Asks the user to click a point on a surface (in 6 of 904 public scripts).
- [x] **Get surface object**: `rs.GetSurfaceObject`. Asks the user to pick a surface and a point on it (in 6 of 904 public scripts).
- [x] **List box**: `rs.ListBox`. Shows a list to choose one item from (in 6 of 904 public scripts).
- [ ] **Get string**: `Rhino.Input.Custom.GetString`. Asks for text, with options (in 6 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Get number**: `Rhino.Input.RhinoGet.GetNumber`. Asks for a number, with the older picker (in 6 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Get rectangle**: `Rhino.Input.RhinoGet.GetRectangle`. Asks for a rectangle, with the older picker (in 6 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Set command prompt message**: `Rhino.RhinoApp.SetCommandPromptMessage`. Sets a message shown at the command line (in 6 of 904 public scripts).
- [ ] **Get rectangle**: `rs.GetRectangle`. Asks for a rectangle by its corners (in 5 of 904 public scripts).
- [x] **String box**: `rs.StringBox`. Shows a box for typing a line of text (in 5 of 904 public scripts).
- [x] **Get curve object**: `rs.GetCurveObject`. Asks the user to pick a curve and a point on it (in 4 of 904 public scripts).
- [x] **Get layer**: `rs.GetLayer`. Asks the user to pick a layer (in 4 of 904 public scripts).
- [x] **Get layers**: `rs.GetLayers`. Asks the user to pick several layers (in 4 of 904 public scripts).
- [x] **Multi list box**: `rs.MultiListBox`. Shows a list to choose several items from (in 4 of 904 public scripts).
- [ ] **Get line**: `rs.GetLine`. Asks for a line from two points (in 3 of 904 public scripts).
- [x] **Get color**: `rs.GetColor`. Asks for a colour, from the colour dialog (in 3 of 904 public scripts).
- [ ] **The rest of userinterface** (19 functions): `GetBox`, `GetPointOnMesh`, `BrowseForFolder`, `GetDistance`, `GetPointOnCurve`. Prompts for values, points and objects, and lists to choose from. *Partly:* `GetBox` is not in the library, and `GetLine`, `GetRectangle` and `OpenFileNames` are stubs.

### Dialogs and windows a plug-in builds

- [ ] **Main window**: `Rhino.UI.RhinoEtoApp.MainWindow`. The Rhino main window, used as the parent of a plug-in's own dialog (in 14 of 904 public scripts).
- [x] **Label**: `Eto.Forms.Label`. A line of static text (in 13 of 904 public scripts).
- [x] **Dialog**: `Eto.Forms.Dialog`. A window for a plug-in. `ShowModal` waits until it closes; `Show` returns at once and leaves it open (in 12 of 904 public scripts).
- [x] **Button**: `Eto.Forms.Button`. A push button. Its `Click` event runs the script (in 12 of 904 public scripts).
- [x] **Dynamic layout**: `Eto.Forms.DynamicLayout`. A layout that stacks rows of controls and resizes them (in 11 of 904 public scripts).
- [x] **Open file name**: `rs.OpenFileName`. Shows the Open file dialog and returns the chosen path (in 8 of 904 public scripts).
- [ ] **Open file dialog**: `Rhino.UI.OpenFileDialog`. Rhino's file-open dialog class (in 5 of 904 public scripts).
- [x] **Check box**: `Eto.Forms.CheckBox`. A tick box for a yes or no value (in 5 of 904 public scripts).
- [x] **Save file name**: `rs.SaveFileName`. Shows the Save file dialog and returns the chosen path (in 4 of 904 public scripts).
- [ ] **Dialogs**: `Rhino.UI.Dialogs`. Rhino's dialog helpers: colour, layer, text and file dialogs (in 3 of 904 public scripts). *Partly:* the helpers are in the library, but a check runs only `ShowEditBox`.
- [x] **Show edit box**: `Rhino.UI.Dialogs.ShowEditBox`. Shows a single text box with a title (in 3 of 904 public scripts).
- [x] **Table layout**: `Eto.Forms.TableLayout`. A grid layout made of rows and cells (in 3 of 904 public scripts).
- [x] **Table row**: `Eto.Forms.TableRow`. One row of a table layout (in 3 of 904 public scripts).
- [x] **Table cell**: `Eto.Forms.TableCell`. One cell of a table layout (in 3 of 904 public scripts).
- [x] **Numeric stepper**: `Eto.Forms.NumericStepper`. A box for a number with up and down arrows (in 2 of 904 public scripts).
- [x] **Dialog result**: `Eto.Forms.DialogResult`. The result a dialog returns when it closes (in 2 of 904 public scripts).
- [ ] **Grid item**: `Eto.Forms.GridItem`. One item shown in a grid (in 1 of 904 public scripts).
- [x] **Grid column**: `Eto.Forms.GridColumn`. One column of a grid (in 1 of 904 public scripts).
- [x] **Panel**: `Eto.Forms.Panel`. A container for one control (in 1 of 904 public scripts).
- [ ] **Text box cell**: `Eto.Forms.TextBoxCell`. A text cell in a grid (in 1 of 904 public scripts).
- [ ] **Message box**: `Eto.Forms.MessageBox`. A message window from Eto.
- [ ] **Menu bar**: `Eto.Forms.MenuBar`. The menu bar of a window.
- [ ] **Button menu item**: `Eto.Forms.ButtonMenuItem`. A menu item that can hold a submenu.
- [ ] **Command**: `Eto.Forms.Command`. A command that a menu item or button can run.
- [ ] **Menu item collection**: `Eto.Forms.MenuItemCollection`. The list of items in a menu.
- [ ] **Save file dialog**: `Eto.Forms.SaveFileDialog`. A file-save dialog from Eto.
- [ ] **Open file dialog**: `Eto.Forms.OpenFileDialog`. A file-open dialog from Eto.
- [ ] **Control events**: `Button.Click`. Control events such as `Click` are .NET events that the script subscribes to.

### Menus, toolbars and commands

- [ ] **Command results**: `Rhino.Commands.Result.Success`, `Failure`, `Cancel`, `Nothing`. The four values a command can return: `Success`, `Failure`, `Cancel` and `Nothing` (in 171 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Plug-in command class**: `Rhino.Commands.Command`. A plug-in command is a class derived from `Rhino.Commands.Command`. The namespace is what is counted here (in 92 of 904 public scripts).
- [ ] **Point pick with options**: `Rhino.Input.Custom.GetPoint`. Adds `[Option]` items to the command line during a point pick (in 42 of 904 public scripts).
- [ ] **Command**: `rs.Command`. Runs a Rhino command from a string, such as `_Line`, and says whether it worked (in 15 of 904 public scripts). *Partly:* only the commands Rodeo knows run; a command that waits for the user raises NotImplementedError.
- [ ] **Option**: `Rhino.Input.GetResult.Option`. Tells which command-line option the user picked (in 15 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [x] **Get option**: `Rhino.Input.Custom.GetOption`. Shows a list of `[Option]` items on the command line while a command waits (in 9 of 904 public scripts).
- [x] **Option toggle**: `Rhino.Input.Custom.OptionToggle`. A command-line option that is on or off (in 6 of 904 public scripts).
- [x] **Option integer**: `Rhino.Input.Custom.OptionInteger`. A command-line option that takes a whole number (in 6 of 904 public scripts).
- [ ] **Option double**: `Rhino.Input.Custom.OptionDouble`. A command-line option that takes a decimal number (in 5 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Find by name**: `Rhino.RhinoApp.ToolbarFiles.FindByName`. Finds a toolbar file by its name (in 1 of 904 public scripts).
- [ ] **Toolbar file**: `.rui`. Rhino's toolbar and menu file. The commands it names must exist for its buttons to work (in 1 of 904 public scripts).
- [ ] **Macro tokens**: `rs.Command` with `_`, `-`, `_Pause`, `!`. The prefix `_` forces the English name, `-` asks for the command-line version, `_Pause` waits for a click, and `!` cancels a command already running. *Partly:* Rodeo strips the `_`, `-`, `!` and `'` prefixes; `_Pause` is a stub.
- [ ] **Add a command alias**: `rs.AddAlias`. Adds a short name that runs a longer command string. *Partly:* in the library, but no check runs it yet.
- [x] **Context menu**: `rs.PopupMenu`. A menu shown at a point, with items the script supplies.
- [ ] **The rest of application** (57 functions): `LocaleID`, `ExeVersion`, `OsnapMode`, `Prompt`, `AliasNames`. Commands, aliases, search paths and Rhino's version and state. *Partly:* most are in the library; `Command` runs only the commands Rodeo knows.
- [ ] **The rest of toolbar** (15 functions): `IsToolbarCollection`, `ToolbarCollectionNames`, `CloseToolbarCollection`, `HideToolbar`, `IsToolbar`. Toolbars and their buttons. *Partly:* `IsToolbar` is in the library; `IsToolbarCollection`, `ToolbarCollectionNames` and `HideToolbar` are not.

### Tools and drawing on the view

- [x] **Live preview while picking**: `DynamicDraw`, `Rhino.Input.Custom.GetPoint`. Draws a live preview while the user moves the mouse, through the `DynamicDraw` event of the point picker (in 42 of 904 public scripts).
- [ ] **Enable redraw**: `rs.EnableRedraw`. Turns screen redraw off while a script changes many objects, and on again (in 36 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Display conduit**: `Rhino.Display.DisplayConduit`. Draws temporary geometry over the view without adding it to the drawing (in 34 of 904 public scripts).
- [x] **Redraw the views**: `sc.doc.Views.Redraw`. The views of the active document. Their `Redraw` method repaints the screen (in 16 of 904 public scripts).
- [ ] **View c plane**: `rs.ViewCPlane`. Reads or sets the construction plane of a view (in 16 of 904 public scripts).
- [x] **Redraw**: `rs.Redraw`. Redraws the views now (in 7 of 904 public scripts).
- [ ] **Current view**: `rs.CurrentView`. Returns the name of the current view (in 4 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Zoom extents**: `rs.ZoomExtents`. Zooms a view to fit the objects (in 4 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Project osnaps**: `rs.ProjectOsnaps`. Reads or sets the osnap projection setting (in 3 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **The rest of grips** (15 functions): `ObjectGripLocation`, `EnableObjectGrips`, `ObjectGripCount`, `ObjectGripsOn`, `ObjectGripsSelected`. Object grips, the handles shown on a selected object.
- [ ] **The rest of view** (53 functions): `ShowGrid`, `ViewCameraTarget`, `ViewNames`, `ViewProjection`, `ZoomSelected`. Views: names, construction planes, projection and zoom. *Partly:* `ViewCPlane`, `ViewProjection` and `RenameView` are stubs.

### Events

- [ ] **Document closing**: `RhinoDoc.CloseDocument`. Runs when a document closes (seen 7 times in McNeel's developer samples).
- [ ] **Object added**: `RhinoDoc.AddRhinoObject`. Runs when an object is added to the drawing (seen 5 times in McNeel's developer samples).
- [ ] **Object replaced**: `RhinoDoc.ReplaceRhinoObject`. Runs when an object is replaced (seen 3 times in McNeel's developer samples).
- [ ] **Idle**: `RhinoApp.Idle`. Runs when Rhino has nothing else to do (seen 3 times in McNeel's developer samples).
- [ ] **Rhino started**: `RhinoApp.Initialized`. Runs once Rhino has started (seen 3 times in McNeel's developer samples).
- [ ] **Escape pressed**: `RhinoApp.EscapeKeyPressed`. Runs when the Escape key is pressed (seen 3 times in McNeel's developer samples).
- [ ] **Object deleted**: `RhinoDoc.DeleteRhinoObject`. Runs when an object is deleted (seen 2 times in McNeel's developer samples).
- [ ] **Object restored**: `RhinoDoc.UndeleteRhinoObject`. Runs when a deleted object comes back (seen 2 times in McNeel's developer samples).
- [ ] **New document**: `RhinoDoc.NewDocument`. Runs when a new document opens (seen 2 times in McNeel's developer samples).
- [ ] **Document opened**: `RhinoDoc.EndOpenDocument`. Runs when a document has finished opening (seen 2 times in McNeel's developer samples).
- [ ] **Before transform**: `RhinoDoc.BeforeTransformObjects`. Runs before objects are transformed (seen 2 times in McNeel's developer samples).
- [ ] **Renderer changed**: `RhinoApp.RendererChanged`. Runs when the renderer changes (seen 2 times in McNeel's developer samples).
- [ ] **Object purged**: `RhinoDoc.PurgeRhinoObject`. Runs when an object is purged (seen 1 times in McNeel's developer samples).
- [ ] **Selection changed**: `RhinoDoc.SelectObjects`. Runs when objects are selected (seen 1 times in McNeel's developer samples).
- [ ] **Attributes changed**: `RhinoDoc.ModifyObjectAttributes`. Runs when an object's attributes change (seen 1 times in McNeel's developer samples).
- [ ] **Table events**: `LayerTableEvent`, `MaterialTableEvent`, `LightTableEvent`, `InstanceDefinitionTableEvent`. Runs when a layer, material, light or block table changes. Each has one sample.
- [ ] **Command start and end**: command events. Events for a command starting and ending. None was found in the sources read; check Rhino's reference before building.

### Files, settings and the system

- [x] **Active document**: `scriptcontext.doc`, `sc.doc`. The active document. Most calls read it through `scriptcontext.doc` (in 423 of 904 public scripts).
- [x] **Escape test**: `sc.escape_test`. Checks whether the user pressed Escape during a long loop (in 86 of 904 public scripts).
- [ ] **Exe version**: `Rhino.RhinoApp.ExeVersion`. Returns Rhino's version number (in 68 of 904 public scripts). *Partly:* in the library, but no check runs it yet.
- [ ] **Get plug in object**: `rs.GetPlugInObject`. Looks up a plug-in object by its name (in 6 of 904 public scripts).
- [ ] **The rest of document** (26 functions): `UnitSystem`, `UnitSystemName`, `DocumentModified`, `IsDocumentModified`, `RenderMeshDensity`. The open document: its name, path, units, tolerances and saved state. *Partly:* `UnitSystem` and `UnitScale` are stubs; `RenderMeshDensity` is not in the library.
- [ ] **The rest of userdata** (12 functions): `DeleteDocumentData`, `GetDocumentData`, `GetDocumentUserText`, `GetUserText`, `SetDocumentData`. User text stored on the document or on an object. *Partly:* `SetUserText` is a stub.

### RhinoScript (.rvb)

- [ ] **Option Explicit**: `Option Explicit`. Makes an undeclared variable an error, so typos are caught (in 286 of 292 public RhinoScript files). *Partly:* the line is accepted and ignored; Rodeo does not catch undeclared variables.
- [x] **Procedures**: `Sub`, `Function`. Named blocks of code. Most scripts use `Sub`; `Function` returns a value (in 277 of 292 public RhinoScript files).
- [x] **Call a procedure**: `Call`. Runs a `Sub` by name (in 188 of 292 public RhinoScript files).
- [x] **Null test**: `IsNull`. Tells whether a value is Null (in 186 of 292 public RhinoScript files).
- [x] **For Each loops**: `For Each`. Runs a block once for each item in a collection (in 124 of 292 public RhinoScript files).
- [x] **Array tests**: `IsArray`. Tells whether a value is an array (in 115 of 292 public RhinoScript files).
- [x] **Print**: `Rhino.Print`. Writes text out for the user (in 109 of 292 public RhinoScript files).
- [ ] **Enable redraw**: `Rhino.EnableRedraw`. Turns screen redraw off or on (in 95 of 292 public RhinoScript files).
- [x] **Get object**: `Rhino.GetObject`. Asks the user to pick one object (in 69 of 292 public RhinoScript files).
- [x] **Get objects**: `Rhino.GetObjects`. Asks the user to pick several objects (in 62 of 292 public RhinoScript files).
- [x] **Resize arrays**: `ReDim`. Changes the size of an array, optionally keeping its items (in 53 of 292 public RhinoScript files).
- [x] **Command**: `Rhino.Command`. Runs a Rhino command string (in 53 of 292 public RhinoScript files).
- [x] **Ignore errors**: `On Error Resume Next`, `Err`. Carries on after an error, and lets the script read the error in `Err` (in 42 of 292 public RhinoScript files).
- [x] **Get real**: `Rhino.GetReal`. Asks for a decimal number (in 29 of 292 public RhinoScript files).
- [x] **Select object**: `Rhino.SelectObject`. Selects one object (in 27 of 292 public RhinoScript files).
- [ ] **Pt 2 str**: `Rhino.Pt2Str`. Turns a point into text (in 24 of 292 public RhinoScript files).
- [x] **Get integer**: `Rhino.GetInteger`. Asks for a whole number (in 23 of 292 public RhinoScript files).
- [x] **Point add**: `Rhino.PointAdd`. Adds a vector to a point (in 22 of 292 public RhinoScript files).
- [x] **Save file name**: `Rhino.SaveFileName`. Shows a Save dialog and returns the path (in 20 of 292 public RhinoScript files).
- [x] **Select objects**: `Rhino.SelectObjects`. Selects several objects (in 19 of 292 public RhinoScript files).
- [x] **Add point**: `Rhino.AddPoint`. Adds a point object (in 19 of 292 public RhinoScript files).
- [x] **Open file name**: `Rhino.OpenFileName`. Shows an Open dialog and returns the path (in 17 of 292 public RhinoScript files).
- [x] **Get point**: `Rhino.GetPoint`. Asks the user to click a point (in 16 of 292 public RhinoScript files).
- [ ] **Add alias**: `Rhino.AddAlias`. Adds a command alias (in 16 of 292 public RhinoScript files).
- [x] **Delete objects**: `Rhino.DeleteObjects`. Deletes several objects (in 15 of 292 public RhinoScript files).
- [x] **Objects by type**: `Rhino.ObjectsByType`. Returns the objects of one kind (in 15 of 292 public RhinoScript files).
- [x] **Delete object**: `Rhino.DeleteObject`. Deletes one object (in 15 of 292 public RhinoScript files).
- [ ] **Last loaded script file**: `Rhino.LastLoadedScriptFile`. Returns the file name of the last script loaded (in 15 of 292 public RhinoScript files).
- [x] **Do loops**: `Do While`, `Do Until`, `Loop`. Repeats a block while or until a test holds (in 14 of 292 public RhinoScript files).
- [x] **Pass by reference**: `ByRef`. Lets a procedure change the caller's variable (in 14 of 292 public RhinoScript files).
- [x] **Line break constant**: `VbCrLf`. The text for a new line, used when building messages (in 14 of 292 public RhinoScript files).
- [x] **Add line**: `Rhino.AddLine`. Adds a line object (in 14 of 292 public RhinoScript files).
- [x] **Object name**: `Rhino.ObjectName`. Reads or sets an object's name (in 14 of 292 public RhinoScript files).
- [x] **Is curve closed**: `Rhino.IsCurveClosed`. Tells whether a curve is closed (in 14 of 292 public RhinoScript files).
- [x] **Browse for folder**: `Rhino.BrowseForFolder`. Shows a folder picker and returns the path (in 13 of 292 public RhinoScript files).
- [x] **Layer names**: `Rhino.LayerNames`. Returns the names of the layers (in 13 of 292 public RhinoScript files).
- [x] **Distance**: `Rhino.Distance`. Returns the distance between two points (in 12 of 292 public RhinoScript files).
- [x] **List box**: `Rhino.ListBox`. Shows a list to choose one item from (in 12 of 292 public RhinoScript files).
- [x] **Unselect all objects**: `Rhino.UnselectAllObjects`. Clears the selection (in 12 of 292 public RhinoScript files).
- [ ] **Document name**: `Rhino.DocumentName`. Returns the name of the open document (in 12 of 292 public RhinoScript files).
- [ ] **Document path**: `Rhino.DocumentPath`. Returns the folder of the open document (in 12 of 292 public RhinoScript files).
- [ ] **Exe version**: `Rhino.ExeVersion`. Returns Rhino's version number (in 12 of 292 public RhinoScript files).
- [x] **Bounding box**: `Rhino.BoundingBox`. Returns the box around an object (in 12 of 292 public RhinoScript files).
- [ ] **Current view**: `Rhino.CurrentView`. Returns the name of the current view (in 11 of 292 public RhinoScript files).
- [ ] **View c plane**: `Rhino.ViewCPlane`. Reads or sets a view's construction plane (in 11 of 292 public RhinoScript files).
- [x] **Pi**: `Rhino.PI`. Returns the number pi (in 11 of 292 public RhinoScript files).
- [x] **Last created objects**: `Rhino.LastCreatedObjects`. Returns the objects made by the last command (in 11 of 292 public RhinoScript files).
- [x] **Object layer**: `Rhino.ObjectLayer`. Reads or sets an object's layer (in 11 of 292 public RhinoScript files).
- [x] **Curve start point**: `Rhino.CurveStartPoint`. Returns the start point of a curve (in 11 of 292 public RhinoScript files).
- [x] **Selected objects**: `Rhino.SelectedObjects`. Returns the ids of the selected objects (in 11 of 292 public RhinoScript files).
- [ ] **Add startup script**: `Rhino.AddStartupScript`. Adds a script that runs when Rhino starts (in 11 of 292 public RhinoScript files).
- [x] **Dictionary**: `CreateObject("Scripting.Dictionary")`. A key and value store. Rodeo has a built-in stand-in for this COM object, since COM objects cannot run here (in 8 of 292 public RhinoScript files).
- [x] **Select Case**: `Select Case`. Chooses one block from several by value (in 5 of 292 public RhinoScript files).
- [x] **The Rhino object**: `Rhino`. The object every RhinoScript calls its `Rhino.*` methods on.

### Grasshopper

- [x] **Read a `.ghx` definition**: `.ghx`. The XML form of a definition. All 400 public files parse as XML (in 400 of 400 public definitions).
- [x] **Number Slider**: `Number Slider`. A slider that gives one number (in 339 of 400 public definitions).
- [x] **Panel**: `Panel`. Shows the values passed into it, and holds typed text (in 266 of 400 public definitions).
- [x] **Group**: `Group`. Puts components in a box on the canvas. Only affects layout (in 250 of 400 public definitions).
- [ ] **Scribble**: `Scribble`. A note on the canvas. It does not change data (in 197 of 400 public definitions).
- [ ] **GHPython script components**: `GhPython Script`. A Python script component inside a definition. The `ghpythonlib.components` module it can import is not checked (in 174 of 400 public definitions). *Partly:* the script runs, but Rodeo has no `ghpythonlib` module, so a script that imports it fails.
- [x] **Custom Preview**: `Custom Preview`. Draws geometry in the preview. It does not change data (in 173 of 400 public definitions).
- [x] **Boolean Toggle**: `Boolean Toggle`. A switch that gives true or false (in 157 of 400 public definitions).
- [x] **GhPython Script**: `GhPython Script`. Runs a Python script over its inputs and gives its outputs (in 151 of 400 public definitions).
- [ ] **Button**: `Button`. A button that sends a value when clicked (in 151 of 400 public definitions).
- [x] **Point**: `Point`. A point parameter: holds or passes points (in 144 of 400 public definitions).
- [x] **Move**: `Move`. Moves geometry by a vector (in 124 of 400 public definitions).
- [x] **List Item**: `List Item`. Picks one item from a list by its index (in 123 of 400 public definitions).
- [x] **Colour Swatch**: `Colour Swatch`. Shows a colour as a swatch (in 119 of 400 public definitions).
- [x] **Merge**: `Merge`. Joins several inputs into one set of data (in 117 of 400 public definitions).
- [x] **Unit Z**: `Unit Z`. Makes a vector along the Z axis with the given length (in 117 of 400 public definitions).
- [x] **Curve**: `Curve`. A curve parameter: holds or passes curves (in 116 of 400 public definitions).
- [ ] **Sketch**: `Sketch`. Behaviour not checked against Grasshopper's docs (in 103 of 400 public definitions).
- [x] **Remap Numbers**: `Remap Numbers`. Maps numbers from one range onto another (in 96 of 400 public definitions).
- [x] **Multiplication**: `Multiplication`. Multiplies numbers (in 92 of 400 public definitions).
- [x] **Construct Point**: `Construct Point`. Makes a point from X, Y and Z values (in 92 of 400 public definitions).
- [x] **List Length**: `List Length`. Counts the items in a list (in 86 of 400 public definitions).
- [x] **Graft Tree**: `Graft Tree`. Puts each item in its own branch of a data tree (in 82 of 400 public definitions).
- [x] **Bounds**: `Bounds`. Gives the lowest and highest values of a set of numbers (in 82 of 400 public definitions).
- [x] **Construct Domain**: `Construct Domain`. Makes a number range from two numbers (in 80 of 400 public definitions).
- [x] **Area**: `Area`. Gives the area and centroid of a shape (in 75 of 400 public definitions).
- [x] **Rotate**: `Rotate`. Rotates geometry by an angle about an axis (in 73 of 400 public definitions).
- [x] **Loft**: `Loft`. Makes a loft surface through curves (in 73 of 400 public definitions).
- [x] **Mesh**: `Mesh`. A mesh parameter: holds or passes meshes (in 72 of 400 public definitions).
- [x] **Division**: `Division`. Divides one number by another (in 72 of 400 public definitions).
- [x] **Negative**: `Negative`. Gives the negative of a number (in 72 of 400 public definitions).
- [x] **Geometry**: `Geometry`. A geometry parameter: holds or passes any geometry (in 69 of 400 public definitions).
- [ ] **Gradient**: `Gradient`. Behaviour not checked against Grasshopper's docs (in 69 of 400 public definitions). *Partly:* every Gradient runs from black to white, as the file's own colour stops are not read.
- [x] **Series**: `Series`. Makes a list of numbers from a start, a step and a count (in 66 of 400 public definitions).
- [x] **Divide Curve**: `Divide Curve`. Splits a curve into points at equal lengths or counts (in 62 of 400 public definitions).
- [ ] **Python Script**: `Python Script`. A Python script component. Which add-on ships it was not checked (in 59 of 400 public definitions).
- [x] **Flatten Tree**: `Flatten Tree`. Turns a data tree into one list (in 59 of 400 public definitions).
- [x] **Number**: `Number`. A number parameter: holds or passes numbers (in 59 of 400 public definitions).
- [x] **Range**: `Range`. Makes a list of numbers from a domain and a count (in 59 of 400 public definitions).
- [x] **Radians**: `Radians`. Converts angles from degrees to radians (in 59 of 400 public definitions).
- [x] **XY Plane**: `XY Plane`. Makes a plane on the XY axes at a point (in 57 of 400 public definitions).
- [x] **Addition**: `Addition`. Adds numbers (in 56 of 400 public definitions).
- [x] **Value List**: `Value List`. A list of fixed choices the user picks from (in 55 of 400 public definitions).
- [x] **Boundary Surfaces**: `Boundary Surfaces`. Makes surfaces that close a set of edge curves (in 54 of 400 public definitions).
- [x] **Line**: `Line`. Makes a line between two points (in 52 of 400 public definitions).
- [x] **Circle**: `Circle`. Makes a circle from a plane and a radius (in 52 of 400 public definitions).
- [ ] **Open Repo in Browser**: `Open Repo in Browser`. Named as opening a repository page in a browser. Which add-on ships it was not checked (in 52 of 400 public definitions).
- [x] **Data**: `Data`. A data parameter: holds or passes any values (in 51 of 400 public definitions).
- [x] **Scale**: `Scale`. Scales geometry about a point (in 51 of 400 public definitions).
- [x] **Explode**: `Explode`. Splits a curve or Brep into its parts (in 50 of 400 public definitions).
- [ ] **Amplitude**: `Amplitude`. Behaviour not checked against Grasshopper's docs (in 50 of 400 public definitions). *Partly:* the component runs; its result is not checked against Grasshopper's docs.
- [x] **End Points**: `End Points`. Gives the start and end points of a curve (in 48 of 400 public definitions).
- [x] **Unit X**: `Unit X`. Makes a vector along the X axis with the given length (in 47 of 400 public definitions).
- [x] **Extrude**: `Extrude`. Extrudes a curve or surface along a vector or to a point (in 47 of 400 public definitions).
- [ ] **C# Script**: `C# Script`. Compiled .NET script component. It cannot run in Rodeo (in 46 of 400 public definitions).
- [x] **PolyLine**: `PolyLine`. Makes a polyline through points (in 45 of 400 public definitions).
- [ ] **Plane**: `Plane`. Makes a plane. Its inputs were not checked against the docs (in 43 of 400 public definitions).
- [ ] **Surface**: `Surface`. A surface parameter: holds or passes surfaces (in 43 of 400 public definitions).
- [ ] **Stream Filter**: `Stream Filter`. Behaviour not checked against Grasshopper's docs (in 43 of 400 public definitions). *Partly:* the component runs; its result is not checked against Grasshopper's docs.
- [x] **Dispatch**: `Dispatch`. Sends items to one of two lists by a pattern of true and false (in 42 of 400 public definitions).
- [x] **Join Curves**: `Join Curves`. Joins curves end to end (in 42 of 400 public definitions).
- [x] **Deconstruct**: `Deconstruct`. Splits an object into its parts, such as a plane into its origin and axes (in 40 of 400 public definitions).
- [ ] **Clusters**: `Cluster`. A definition saved as one component, with its own inner canvas (in 18 of 400 public definitions).
- [ ] **Read a `.gh` definition**: `.gh`. The binary form of a definition. *Partly:* the reader is checked on files the check builds itself, not on Grasshopper's own files.
- [ ] **Show a definition**: the canvas. Draws the components and wires of a definition so a person can read it.
- [ ] **Data trees and matching**: `Graft Tree`, `Flatten Tree`, `Shift Paths`. Data trees and how lists are matched between inputs. The matching rules were not checked against Grasshopper's docs. *Partly:* the three components run; the matching rules are not checked against Grasshopper's docs.
- [ ] **Bake to the drawing**: `Bake`. Writes a definition's geometry into the open drawing as objects. Not checked against Grasshopper's docs. *Partly:* the geometry is written as objects; the result is not checked against Grasshopper's docs.
- [ ] **User objects**: `.ghuser`. A definition saved as a component for reuse. Its format is the same as `.gh` and `.ghx`.

### Never

- `.rhp` plug-ins: compiled .NET or C++ code that Rhino loads into its own process.
- `.gha` Grasshopper add-ons, and C# or VB.NET script components: compiled .NET.
- `clr.AddReference` and other .NET DLLs: Rodeo loads no assemblies, so `clr.AddReference` does nothing. COM objects: `CreateObject` only makes the `Scripting.Dictionary` and `Scripting.FileSystemObject` stand-ins.
- Rhino.Inside: it needs a running Rhino process.
- Rhino Compute and Hops: the server side needs Rhino on a server.
- `System.Windows.Forms`: a Windows-only .NET library.
- The `rhino3dm` Python package: its published builds are native CPython extensions, with no WebAssembly build, so Pyodide cannot load it.

## Calls

Rodeo has 636 of the 920 `rhinoscriptsyntax` functions. The list by module is in [calls/rhino.md](calls/rhino.md), written from the code by `web/scripts/plugin-ledger.ts`. For `Rhino.` namespaces the count is classes Rodeo has by name, not every member of them.

| Family | Calls in Rhino | In Rodeo |
|---|---|---|
| `rhinoscriptsyntax.application` | 61 functions | 56 |
| `rhinoscriptsyntax.block` | 25 functions | 23 |
| `rhinoscriptsyntax.curve` | 119 functions | 80 |
| `rhinoscriptsyntax.dimension` | 39 functions | 7 |
| `rhinoscriptsyntax.document` | 30 functions | 13 |
| `rhinoscriptsyntax.geometry` | 35 functions | 25 |
| `rhinoscriptsyntax.grips` | 15 functions | 0 |
| `rhinoscriptsyntax.group` | 17 functions | 17 |
| `rhinoscriptsyntax.hatch` | 16 functions | 0 |
| `rhinoscriptsyntax.layer` | 34 functions | 34 |
| `rhinoscriptsyntax.light` | 24 functions | 0 |
| `rhinoscriptsyntax.line` | 10 functions | 10 |
| `rhinoscriptsyntax.linetype` | 4 functions | 3 |
| `rhinoscriptsyntax.material` | 16 functions | 0 |
| `rhinoscriptsyntax.mesh` | 45 functions | 39 |
| `rhinoscriptsyntax.object` | 60 functions | 48 |
| `rhinoscriptsyntax.plane` | 18 functions | 17 |
| `rhinoscriptsyntax.pointvector` | 33 functions | 30 |
| `rhinoscriptsyntax.selection` | 25 functions | 25 |
| `rhinoscriptsyntax.surface` | 100 functions | 67 |
| `rhinoscriptsyntax.toolbar` | 15 functions | 4 |
| `rhinoscriptsyntax.transformation` | 25 functions | 23 |
| `rhinoscriptsyntax.userdata` | 12 functions | 12 |
| `rhinoscriptsyntax.userinterface` | 38 functions | 29 |
| `rhinoscriptsyntax.utility` | 48 functions | 43 |
| `rhinoscriptsyntax.view` | 56 functions | 31 |
| `Rhino.Collections` | 7 classes | 0 |
| `Rhino.Display` | 10 classes | 0 |
| `Rhino.DocObjects` | 29 classes | 2 |
| `Rhino.DocObjects.Custom` | 6 classes | 0 |
| `Rhino.FileIO` | 142 classes | 0 |
| `Rhino.Geometry` | 113 classes | 26 |
| `Rhino.Geometry.Collections` | 25 classes | 0 |
| `Rhino.Geometry.Intersect` | 2 classes | 0 |
| `Rhino.Geometry.MeshRefinements` | 1 class | 0 |
| `Rhino.Input` | 2 classes | 2 |
| `Rhino.NodeInCode` | 3 classes | 0 |
| `Rhino.Notifications` | 2 classes | 0 |
| `Rhino.Render` | 37 classes | 0 |
| `Rhino.Render.DataSources` | 7 classes | 0 |
| `Rhino.Render.PostEffects` | 3 classes | 0 |
| `Rhino.Runtime` | 13 classes | 0 |
| `Rhino.Runtime.InProcess` | 1 class | 0 |
| `Rhino.Runtime.InteropWrappers` | 35 classes | 0 |
| `Rhino.Runtime.Notifications` | 4 classes | 0 |
| `Rhino.Runtime.RhinoAccounts` | 13 classes | 0 |
| `Rhino.UI` | 5 classes | 4 |
| `Rhino.UI.Controls` | 8 classes | 0 |
| `Rhino.UI.Controls.ThumbnailUI` | 3 classes | 0 |
| `Rhino.UI.Controls.Thumbnaillist` | 1 class | 0 |
| `Rhino.*` method names in `.rvb` files | 412 method names | 0 |
| `Eto.Forms` and `Eto.Drawing` controls | 21 controls | 0 |

## Tested against

Checks in the repository run small scripts and definitions written for them (`web/src/features/python/rhino/*.check.ts` and `web/packages/grasshopper/src/*.check.ts`, about 4,400 assertions).

Public scripts and definitions are also measured (they are not in this repository). On 30 November 2026:

| What | Measure | Count |
|---|---|---|
| Python scripts | Read and compile, after the Python 2 conversion | 754 of 803 |
| Python scripts | Every `rhinoscriptsyntax` call the script makes is in Rodeo | 77 |
| Python scripts | Every `rhinoscriptsyntax` call and every `Rhino.`, `scriptcontext.`, `System.` and `Eto.` name is in Rodeo | 39 |
| RhinoScript files | Translate to Python and compile | 286 of 292 |
| Grasshopper definitions | Read | 924 of 925 |
| Grasshopper definitions | Have no component Rodeo lacks | 172 |
| Grasshopper component instances | Give a result (script components not run) | 6,438 of 25,264 (25.5%) |

The Python counts are from reading the scripts, not running them: most public scripts reach into RhinoCommon (`Rhino.Geometry`, `Rhino.RhinoDoc`) for things Rodeo has no object for yet, and one missing name counts the whole script out. A Grasshopper component that gives no result is most often downstream of one Rodeo lacks, of a script component, or of geometry picked in a Rhino drawing. Nothing here compares a result with Rhino's.

## Sharing

- [x] **Install from a file or by dropping it on the window**
- [x] **Listed in Plug-ins › Plug-ins from Other Programs…, turned on and off, removed**
- [ ] **A plug-in library to browse and install from inside Rodeo** *Partly:* Plug-ins › Plug-in Library… lists open-source plug-ins and installs them from their GitHub repositories; anyone can install from a repository with Install from GitHub…; there is no way yet to submit, rate or update plug-ins.
