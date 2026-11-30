# rhinoscriptsyntax functions

Every function of Rhino's `rhinoscriptsyntax` module, by its module file. Function names from McNeel's rhinoscriptsyntax (github.com/mcneel/rhinoscriptsyntax, MIT), by module file.

Rodeo has **636 of 920**. This page is written by `web/scripts/plugin-ledger.ts` from the code: don't edit it by hand.

| Family | Calls | In Rodeo |
|---|---|---|
| application | 61 | 56 |
| block | 25 | 23 |
| curve | 119 | 80 |
| dimension | 39 | 7 |
| document | 30 | 13 |
| geometry | 35 | 25 |
| grips | 15 | 0 |
| group | 17 | 17 |
| hatch | 16 | 0 |
| layer | 34 | 34 |
| light | 24 | 0 |
| line | 10 | 10 |
| linetype | 4 | 3 |
| material | 16 | 0 |
| mesh | 45 | 39 |
| object | 60 | 48 |
| plane | 18 | 17 |
| pointvector | 33 | 30 |
| selection | 25 | 25 |
| surface | 100 | 67 |
| toolbar | 15 | 4 |
| transformation | 25 | 23 |
| userdata | 12 | 12 |
| userinterface | 38 | 29 |
| utility | 48 | 43 |
| view | 56 | 31 |
| **All** | **920** | **636** |

### application (56 of 61)

- [x] `AddAlias`
- [x] `AddSearchPath`
- [x] `AliasCount`
- [x] `AliasMacro`
- [x] `AliasNames`
- [ ] `AppearanceColor`
- [x] `AutosaveFile`
- [x] `AutosaveInterval`
- [x] `BuildDate`
- [x] `ClearCommandHistory`
- [x] `Command`
- [x] `CommandHistory`
- [x] `DefaultRenderer`
- [x] `DeleteAlias`
- [x] `DeleteSearchPath`
- [x] `DisplayOleAlerts`
- [ ] `EdgeAnalysisColor`
- [ ] `EdgeAnalysisMode`
- [x] `EnableAutosave`
- [x] `EnablePlugIn`
- [x] `ExeFolder`
- [x] `ExePlatform`
- [x] `ExeServiceRelease`
- [x] `ExeVersion`
- [x] `Exit`
- [ ] `FindFile`
- [ ] `GetPlugInObject`
- [x] `InCommand`
- [x] `InstallFolder`
- [x] `IsAlias`
- [x] `IsCommand`
- [x] `IsPlugIn`
- [x] `IsRunningOnWindows`
- [x] `LastCommandName`
- [x] `LastCommandResult`
- [x] `LocaleID`
- [x] `Ortho`
- [x] `Osnap`
- [x] `OsnapDialog`
- [x] `OsnapMode`
- [x] `Planar`
- [x] `PlugInId`
- [x] `PlugIns`
- [x] `ProjectOsnaps`
- [x] `Prompt`
- [x] `ScreenSize`
- [x] `SdkVersion`
- [x] `SearchPathCount`
- [x] `SearchPathList`
- [x] `SendKeystrokes`
- [x] `Snap`
- [x] `StatusBarDistance`
- [x] `StatusBarMessage`
- [x] `StatusBarPoint`
- [x] `StatusBarProgressMeterHide`
- [x] `StatusBarProgressMeterShow`
- [x] `StatusBarProgressMeterUpdate`
- [x] `TemplateFile`
- [x] `TemplateFolder`
- [x] `WindowHandle`
- [x] `WorkingFolder`

### block (23 of 25)

- [x] `AddBlock`
- [ ] `BlockContainerCount`
- [ ] `BlockContainers`
- [x] `BlockCount`
- [x] `BlockDescription`
- [x] `BlockInstanceCount`
- [x] `BlockInstanceInsertPoint`
- [x] `BlockInstanceName`
- [x] `BlockInstanceXform`
- [x] `BlockInstances`
- [x] `BlockNames`
- [x] `BlockObjectCount`
- [x] `BlockObjects`
- [x] `BlockPath`
- [x] `BlockStatus`
- [x] `DeleteBlock`
- [x] `ExplodeBlockInstance`
- [x] `InsertBlock`
- [x] `InsertBlock2`
- [x] `IsBlock`
- [x] `IsBlockEmbedded`
- [x] `IsBlockInUse`
- [x] `IsBlockInstance`
- [x] `IsBlockReference`
- [x] `RenameBlock`

### curve (80 of 119)

- [x] `AddArc`
- [x] `AddArc3Pt`
- [x] `AddArcPtTanPt`
- [ ] `AddBlendCurve`
- [x] `AddCircle`
- [x] `AddCircle3Pt`
- [x] `AddCurve`
- [x] `AddEllipse`
- [x] `AddEllipse3Pt`
- [ ] `AddFilletCurve`
- [ ] `AddInterpCrvOnSrf`
- [ ] `AddInterpCrvOnSrfUV`
- [x] `AddInterpCurve`
- [x] `AddLine`
- [x] `AddNurbsCurve`
- [x] `AddPolyline`
- [x] `AddRectangle`
- [x] `AddSpiral`
- [ ] `AddSubCrv`
- [ ] `AddTweenCurves`
- [x] `ArcAngle`
- [x] `ArcCenterPoint`
- [x] `ArcMidPoint`
- [x] `ArcRadius`
- [x] `ChangeCurveDegree`
- [x] `CircleCenterPoint`
- [x] `CircleCircumference`
- [x] `CircleRadius`
- [x] `CloseCurve`
- [ ] `ClosedCurveOrientation`
- [x] `ConvertCurveToPolyline`
- [x] `CurveArcLengthPoint`
- [x] `CurveArea`
- [x] `CurveAreaCentroid`
- [ ] `CurveArrows`
- [ ] `CurveBooleanDifference`
- [ ] `CurveBooleanIntersection`
- [ ] `CurveBooleanUnion`
- [ ] `CurveBrepIntersect`
- [ ] `CurveClosestObject`
- [x] `CurveClosestPoint`
- [ ] `CurveContourPoints`
- [x] `CurveCurvature`
- [x] `CurveCurveIntersection`
- [x] `CurveDegree`
- [ ] `CurveDeviation`
- [x] `CurveDim`
- [x] `CurveDirectionsMatch`
- [ ] `CurveDiscontinuity`
- [x] `CurveDomain`
- [x] `CurveEditPoints`
- [x] `CurveEndPoint`
- [ ] `CurveFilletPoints`
- [ ] `CurveFrame`
- [ ] `CurveKnotCount`
- [ ] `CurveKnots`
- [x] `CurveLength`
- [x] `CurveMidPoint`
- [x] `CurveNormal`
- [x] `CurveNormalizedParameter`
- [x] `CurveParameter`
- [ ] `CurvePerpFrame`
- [x] `CurvePlane`
- [x] `CurvePointCount`
- [x] `CurvePoints`
- [ ] `CurveRadius`
- [x] `CurveSeam`
- [x] `CurveStartPoint`
- [ ] `CurveSurfaceIntersection`
- [x] `CurveTangent`
- [ ] `CurveWeights`
- [x] `DivideCurve`
- [x] `DivideCurveEquidistant`
- [x] `DivideCurveLength`
- [x] `EllipseCenterPoint`
- [x] `EllipseQuadPoints`
- [x] `EvaluateCurve`
- [x] `ExplodeCurves`
- [ ] `ExtendCurve`
- [x] `ExtendCurveLength`
- [ ] `ExtendCurvePoint`
- [ ] `FairCurve`
- [ ] `FitCurve`
- [x] `InsertCurveKnot`
- [x] `IsArc`
- [x] `IsCircle`
- [x] `IsCurve`
- [x] `IsCurveClosable`
- [x] `IsCurveClosed`
- [x] `IsCurveInPlane`
- [x] `IsCurveLinear`
- [x] `IsCurvePeriodic`
- [x] `IsCurvePlanar`
- [ ] `IsCurveRational`
- [x] `IsEllipse`
- [x] `IsLine`
- [x] `IsPointOnCurve`
- [x] `IsPolyCurve`
- [x] `IsPolyline`
- [x] `JoinCurves`
- [x] `LineFitFromPoints`
- [x] `MakeCurveNonPeriodic`
- [ ] `MeanCurve`
- [ ] `MeshPolyline`
- [x] `OffsetCurve`
- [ ] `OffsetCurveOnSurface`
- [ ] `PlanarClosedCurveContainment`
- [ ] `PlanarCurveCollision`
- [x] `PointInPlanarClosedCurve`
- [ ] `PolyCurveCount`
- [x] `PolylineVertices`
- [ ] `ProjectCurveToMesh`
- [ ] `ProjectCurveToSurface`
- [ ] `RebuildCurve`
- [ ] `RemoveCurveKnot`
- [x] `ReverseCurve`
- [x] `SimplifyCurve`
- [x] `SplitCurve`
- [x] `TrimCurve`

### dimension (7 of 39)

- [x] `AddAlignedDimension`
- [x] `AddDimStyle`
- [ ] `AddLeader`
- [x] `AddLinearDimension`
- [x] `CurrentDimStyle`
- [ ] `DeleteDimStyle`
- [ ] `DimStyleAnglePrecision`
- [ ] `DimStyleArrowSize`
- [ ] `DimStyleCount`
- [ ] `DimStyleExtension`
- [ ] `DimStyleFont`
- [ ] `DimStyleLeaderArrowSize`
- [ ] `DimStyleLengthFactor`
- [ ] `DimStyleLinearPrecision`
- [x] `DimStyleNames`
- [ ] `DimStyleNumberFormat`
- [ ] `DimStyleOffset`
- [ ] `DimStylePrefix`
- [ ] `DimStyleScale`
- [ ] `DimStyleSuffix`
- [ ] `DimStyleTextAlignment`
- [ ] `DimStyleTextGap`
- [ ] `DimStyleTextHeight`
- [ ] `DimensionStyle`
- [ ] `DimensionText`
- [ ] `DimensionUserText`
- [ ] `DimensionValue`
- [ ] `IsAlignedDimension`
- [ ] `IsAngularDimension`
- [ ] `IsDiameterDimension`
- [x] `IsDimStyle`
- [ ] `IsDimStyleReference`
- [x] `IsDimension`
- [ ] `IsLeader`
- [ ] `IsLinearDimension`
- [ ] `IsOrdinateDimension`
- [ ] `IsRadialDimension`
- [ ] `LeaderText`
- [ ] `RenameDimStyle`

### document (13 of 30)

- [ ] `CreatePreviewImage`
- [x] `DocumentModified`
- [x] `DocumentName`
- [x] `DocumentPath`
- [x] `EnableRedraw`
- [ ] `ExtractPreviewImage`
- [x] `IsDocumentModified`
- [x] `Notes`
- [ ] `ReadFileVersion`
- [x] `Redraw`
- [ ] `RenderAntialias`
- [ ] `RenderColor`
- [ ] `RenderMeshDensity`
- [ ] `RenderMeshMaxAngle`
- [ ] `RenderMeshMaxAspectRatio`
- [ ] `RenderMeshMaxDistEdgeToSrf`
- [ ] `RenderMeshMaxEdgeLength`
- [ ] `RenderMeshMinEdgeLength`
- [ ] `RenderMeshMinInitialGridQuads`
- [ ] `RenderMeshQuality`
- [ ] `RenderMeshSettings`
- [ ] `RenderResolution`
- [ ] `RenderSettings`
- [x] `UnitAbsoluteTolerance`
- [x] `UnitAngleTolerance`
- [ ] `UnitDistanceDisplayPrecision`
- [x] `UnitRelativeTolerance`
- [x] `UnitScale`
- [x] `UnitSystem`
- [x] `UnitSystemName`

### geometry (25 of 35)

- [ ] `AddClippingPlane`
- [ ] `AddPictureFrame`
- [x] `AddPoint`
- [x] `AddPointCloud`
- [x] `AddPoints`
- [x] `AddText`
- [x] `AddTextDot`
- [ ] `Area`
- [x] `BoundingBox`
- [x] `CompareGeometry`
- [ ] `ExplodeText`
- [x] `IsClippingPlane`
- [x] `IsPoint`
- [x] `IsPointCloud`
- [x] `IsText`
- [x] `IsTextDot`
- [ ] `PointCloudClosestPoints`
- [x] `PointCloudCount`
- [ ] `PointCloudHasHiddenPoints`
- [ ] `PointCloudHasPointColors`
- [ ] `PointCloudHidePoints`
- [ ] `PointCloudKNeighbors`
- [ ] `PointCloudPointColors`
- [x] `PointCloudPoints`
- [x] `PointCoordinates`
- [x] `TextDotFont`
- [x] `TextDotHeight`
- [x] `TextDotPoint`
- [x] `TextDotText`
- [x] `TextObjectFont`
- [x] `TextObjectHeight`
- [x] `TextObjectPlane`
- [x] `TextObjectPoint`
- [x] `TextObjectStyle`
- [x] `TextObjectText`

### grips (0 of 15)

- [ ] `EnableObjectGrips`
- [ ] `GetObjectGrip`
- [ ] `GetObjectGrips`
- [ ] `NextObjectGrip`
- [ ] `ObjectGripCount`
- [ ] `ObjectGripLocation`
- [ ] `ObjectGripLocations`
- [ ] `ObjectGripsOn`
- [ ] `ObjectGripsSelected`
- [ ] `PrevObjectGrip`
- [ ] `SelectObjectGrip`
- [ ] `SelectObjectGrips`
- [ ] `SelectedObjectGrips`
- [ ] `UnselectObjectGrip`
- [ ] `UnselectObjectGrips`

### group (17 of 17)

- [x] `AddGroup`
- [x] `AddObjectToGroup`
- [x] `AddObjectsToGroup`
- [x] `DeleteGroup`
- [x] `GroupCount`
- [x] `GroupNames`
- [x] `HideGroup`
- [x] `IsGroup`
- [x] `IsGroupEmpty`
- [x] `LockGroup`
- [x] `ObjectTopGroup`
- [x] `RemoveObjectFromAllGroups`
- [x] `RemoveObjectFromGroup`
- [x] `RemoveObjectsFromGroup`
- [x] `RenameGroup`
- [x] `ShowGroup`
- [x] `UnlockGroup`

### hatch (0 of 16)

- [ ] `AddHatch`
- [ ] `AddHatchPatterns`
- [ ] `AddHatches`
- [ ] `CurrentHatchPattern`
- [ ] `ExplodeHatch`
- [ ] `HatchPattern`
- [ ] `HatchPatternCount`
- [ ] `HatchPatternDescription`
- [ ] `HatchPatternFillType`
- [ ] `HatchPatternNames`
- [ ] `HatchRotation`
- [ ] `HatchScale`
- [ ] `IsHatch`
- [ ] `IsHatchPattern`
- [ ] `IsHatchPatternCurrent`
- [ ] `IsHatchPatternReference`

### layer (34 of 34)

- [x] `AddLayer`
- [x] `CurrentLayer`
- [x] `DeleteLayer`
- [x] `ExpandLayer`
- [x] `IsLayer`
- [x] `IsLayerChangeable`
- [x] `IsLayerChildOf`
- [x] `IsLayerCurrent`
- [x] `IsLayerEmpty`
- [x] `IsLayerExpanded`
- [x] `IsLayerLocked`
- [x] `IsLayerOn`
- [x] `IsLayerParentOf`
- [x] `IsLayerReference`
- [x] `IsLayerSelectable`
- [x] `IsLayerVisible`
- [x] `LayerChildCount`
- [x] `LayerChildren`
- [x] `LayerColor`
- [x] `LayerCount`
- [x] `LayerId`
- [x] `LayerIds`
- [x] `LayerLinetype`
- [x] `LayerLocked`
- [x] `LayerMaterialIndex`
- [x] `LayerName`
- [x] `LayerNames`
- [x] `LayerOrder`
- [x] `LayerPrintColor`
- [x] `LayerPrintWidth`
- [x] `LayerVisible`
- [x] `ParentLayer`
- [x] `PurgeLayer`
- [x] `RenameLayer`

### light (0 of 24)

- [ ] `AddDirectionalLight`
- [ ] `AddLinearLight`
- [ ] `AddPointLight`
- [ ] `AddRectangularLight`
- [ ] `AddSpotLight`
- [ ] `EnableLight`
- [ ] `IsDirectionalLight`
- [ ] `IsLight`
- [ ] `IsLightEnabled`
- [ ] `IsLightReference`
- [ ] `IsLinearLight`
- [ ] `IsPointLight`
- [ ] `IsRectangularLight`
- [ ] `IsSpotLight`
- [ ] `LightColor`
- [ ] `LightCount`
- [ ] `LightDirection`
- [ ] `LightLocation`
- [ ] `LightName`
- [ ] `LightObjects`
- [ ] `RectangularLightPlane`
- [ ] `SpotLightHardness`
- [ ] `SpotLightRadius`
- [ ] `SpotLightShadowIntensity`

### line (10 of 10)

- [x] `LineClosestPoint`
- [x] `LineCylinderIntersection`
- [x] `LineIsFartherThan`
- [x] `LineLineIntersection`
- [x] `LineMaxDistanceTo`
- [x] `LineMinDistanceTo`
- [x] `LinePlane`
- [x] `LinePlaneIntersection`
- [x] `LineSphereIntersection`
- [x] `LineTransform`

### linetype (3 of 4)

- [x] `IsLinetype`
- [ ] `IsLinetypeReference`
- [x] `LinetypeCount`
- [x] `LinetypeNames`

### material (0 of 16)

- [ ] `AddMaterialToLayer`
- [ ] `AddMaterialToObject`
- [ ] `CopyMaterial`
- [ ] `IsMaterialDefault`
- [ ] `IsMaterialReference`
- [ ] `MatchMaterial`
- [ ] `MaterialBump`
- [ ] `MaterialColor`
- [ ] `MaterialEnvironmentMap`
- [ ] `MaterialName`
- [ ] `MaterialReflectiveColor`
- [ ] `MaterialShine`
- [ ] `MaterialTexture`
- [ ] `MaterialTransparency`
- [ ] `MaterialTransparencyMap`
- [ ] `ResetMaterial`

### mesh (39 of 45)

- [x] `AddMesh`
- [x] `AddPlanarMesh`
- [ ] `CurveMeshIntersection`
- [x] `DisjointMeshCount`
- [x] `DuplicateMeshBorder`
- [ ] `ExplodeMeshes`
- [x] `IsMesh`
- [x] `IsMeshClosed`
- [x] `IsMeshManifold`
- [x] `IsPointOnMesh`
- [x] `JoinMeshes`
- [x] `MeshArea`
- [x] `MeshAreaCentroid`
- [x] `MeshBooleanDifference`
- [x] `MeshBooleanIntersection`
- [x] `MeshBooleanSplit`
- [x] `MeshBooleanUnion`
- [x] `MeshClosestPoint`
- [x] `MeshFaceCenters`
- [x] `MeshFaceCount`
- [x] `MeshFaceNormals`
- [x] `MeshFaceVertices`
- [x] `MeshFaces`
- [x] `MeshHasFaceNormals`
- [x] `MeshHasTextureCoordinates`
- [x] `MeshHasVertexColors`
- [x] `MeshHasVertexNormals`
- [ ] `MeshMeshIntersection`
- [x] `MeshNakedEdgePoints`
- [x] `MeshOffset`
- [ ] `MeshOutline`
- [x] `MeshQuadCount`
- [x] `MeshQuadsToTriangles`
- [x] `MeshToNurb`
- [x] `MeshTriangleCount`
- [x] `MeshVertexColors`
- [x] `MeshVertexCount`
- [ ] `MeshVertexFaces`
- [x] `MeshVertexNormals`
- [x] `MeshVertices`
- [x] `MeshVolume`
- [x] `MeshVolumeCentroid`
- [ ] `PullCurveToMesh`
- [x] `SplitDisjointMesh`
- [x] `UnifyMeshNormals`

### object (48 of 60)

- [x] `CopyObject`
- [x] `CopyObjects`
- [x] `DeleteObject`
- [x] `DeleteObjects`
- [x] `FlashObject`
- [ ] `HideObject`
- [ ] `HideObjects`
- [x] `IsLayoutObject`
- [x] `IsObject`
- [ ] `IsObjectHidden`
- [x] `IsObjectInBox`
- [x] `IsObjectInGroup`
- [x] `IsObjectLocked`
- [x] `IsObjectNormal`
- [x] `IsObjectReference`
- [x] `IsObjectSelectable`
- [x] `IsObjectSelected`
- [x] `IsObjectSolid`
- [x] `IsObjectValid`
- [x] `IsVisibleInView`
- [ ] `LockObject`
- [ ] `LockObjects`
- [x] `MatchObjectAttributes`
- [x] `MirrorObject`
- [x] `MirrorObjects`
- [x] `MoveObject`
- [x] `MoveObjects`
- [x] `ObjectColor`
- [x] `ObjectColorSource`
- [x] `ObjectDescription`
- [x] `ObjectGroups`
- [x] `ObjectLayer`
- [x] `ObjectLayout`
- [x] `ObjectLinetype`
- [x] `ObjectLinetypeSource`
- [x] `ObjectMaterialIndex`
- [x] `ObjectMaterialSource`
- [x] `ObjectName`
- [x] `ObjectPrintColor`
- [x] `ObjectPrintColorSource`
- [x] `ObjectPrintWidth`
- [x] `ObjectPrintWidthSource`
- [x] `ObjectType`
- [ ] `OrientObject`
- [x] `RotateObject`
- [x] `RotateObjects`
- [x] `ScaleObject`
- [x] `ScaleObjects`
- [x] `SelectObject`
- [x] `SelectObjects`
- [ ] `ShearObject`
- [ ] `ShearObjects`
- [ ] `ShowObject`
- [ ] `ShowObjects`
- [x] `TransformObject`
- [x] `TransformObjects`
- [ ] `UnlockObject`
- [ ] `UnlockObjects`
- [x] `UnselectObject`
- [x] `UnselectObjects`

### plane (17 of 18)

- [x] `DistanceToPlane`
- [x] `EvaluatePlane`
- [x] `IntersectPlanes`
- [x] `MovePlane`
- [x] `PlaneClosestPoint`
- [ ] `PlaneCurveIntersection`
- [x] `PlaneEquation`
- [x] `PlaneFitFromPoints`
- [x] `PlaneFromFrame`
- [x] `PlaneFromNormal`
- [x] `PlaneFromPoints`
- [x] `PlanePlaneIntersection`
- [x] `PlaneSphereIntersection`
- [x] `PlaneTransform`
- [x] `RotatePlane`
- [x] `WorldXYPlane`
- [x] `WorldYZPlane`
- [x] `WorldZXPlane`

### pointvector (30 of 33)

- [x] `IsVectorParallelTo`
- [x] `IsVectorPerpendicularTo`
- [x] `IsVectorTiny`
- [x] `IsVectorZero`
- [x] `PointAdd`
- [x] `PointArrayBoundingBox`
- [x] `PointArrayClosestPoint`
- [x] `PointArrayTransform`
- [x] `PointClosestObject`
- [x] `PointCompare`
- [x] `PointDivide`
- [x] `PointScale`
- [x] `PointSubtract`
- [x] `PointTransform`
- [x] `PointsAreCoplanar`
- [ ] `ProjectPointToMesh`
- [ ] `ProjectPointToSurface`
- [ ] `PullPoints`
- [x] `VectorAdd`
- [x] `VectorAngle`
- [x] `VectorCompare`
- [x] `VectorCreate`
- [x] `VectorCrossProduct`
- [x] `VectorDivide`
- [x] `VectorDotProduct`
- [x] `VectorLength`
- [x] `VectorMultiply`
- [x] `VectorReverse`
- [x] `VectorRotate`
- [x] `VectorScale`
- [x] `VectorSubtract`
- [x] `VectorTransform`
- [x] `VectorUnitize`

### selection (25 of 25)

- [x] `AllObjects`
- [x] `FirstObject`
- [x] `GetCurveObject`
- [x] `GetObject`
- [x] `GetObjectEx`
- [x] `GetObjects`
- [x] `GetObjectsEx`
- [x] `GetPointCoordinates`
- [x] `GetSurfaceObject`
- [x] `HiddenObjects`
- [x] `InvertSelectedObjects`
- [x] `LastCreatedObjects`
- [x] `LastObject`
- [x] `LockedObjects`
- [x] `NextObject`
- [x] `NormalObjects`
- [x] `ObjectsByColor`
- [x] `ObjectsByGroup`
- [x] `ObjectsByLayer`
- [x] `ObjectsByName`
- [x] `ObjectsByType`
- [x] `SelectedObjects`
- [x] `UnselectAllObjects`
- [x] `VisibleObjects`
- [x] `WindowPick`

### surface (67 of 100)

- [x] `AddBox`
- [x] `AddCone`
- [ ] `AddCutPlane`
- [x] `AddCylinder`
- [x] `AddEdgeSrf`
- [x] `AddLoftSrf`
- [ ] `AddNetworkSrf`
- [x] `AddNurbsSurface`
- [ ] `AddPatch`
- [x] `AddPipe`
- [x] `AddPlanarSrf`
- [x] `AddPlaneSurface`
- [ ] `AddRailRevSrf`
- [x] `AddRevSrf`
- [x] `AddSphere`
- [ ] `AddSrfContourCrvs`
- [x] `AddSrfControlPtGrid`
- [x] `AddSrfPt`
- [x] `AddSrfPtGrid`
- [x] `AddSweep1`
- [ ] `AddSweep2`
- [x] `AddTorus`
- [x] `BooleanDifference`
- [x] `BooleanIntersection`
- [x] `BooleanUnion`
- [x] `BrepClosestPoint`
- [x] `CapPlanarHoles`
- [x] `ChangeSurfaceDegree`
- [x] `DuplicateEdgeCurves`
- [x] `DuplicateSurfaceBorder`
- [x] `EvaluateSurface`
- [ ] `ExplodePolysurfaces`
- [ ] `ExtendSurface`
- [x] `ExtractIsoCurve`
- [ ] `ExtractSurface`
- [x] `ExtrudeCurve`
- [x] `ExtrudeCurvePoint`
- [x] `ExtrudeCurveStraight`
- [x] `ExtrudeSurface`
- [ ] `FilletSurfaces`
- [x] `FlipSurface`
- [ ] `IntersectBreps`
- [x] `IntersectSpheres`
- [x] `IsBrep`
- [x] `IsCone`
- [x] `IsCylinder`
- [x] `IsPlaneSurface`
- [x] `IsPointInSurface`
- [x] `IsPointOnSurface`
- [x] `IsPolysurface`
- [x] `IsPolysurfaceClosed`
- [x] `IsSphere`
- [x] `IsSurface`
- [x] `IsSurfaceClosed`
- [ ] `IsSurfacePeriodic`
- [x] `IsSurfacePlanar`
- [ ] `IsSurfaceRational`
- [ ] `IsSurfaceSingular`
- [ ] `IsSurfaceTrimmed`
- [x] `IsTorus`
- [x] `JoinSurfaces`
- [ ] `MakeSurfacePeriodic`
- [x] `OffsetSurface`
- [ ] `PullCurve`
- [x] `RebuildSurface`
- [ ] `RemoveSurfaceKnot`
- [x] `ReverseSurface`
- [ ] `ShootRay`
- [ ] `ShortPath`
- [x] `ShrinkTrimmedSurface`
- [ ] `SplitBrep`
- [x] `SurfaceArea`
- [x] `SurfaceAreaCentroid`
- [ ] `SurfaceAreaMoments`
- [x] `SurfaceClosestPoint`
- [x] `SurfaceCone`
- [ ] `SurfaceCurvature`
- [x] `SurfaceCylinder`
- [x] `SurfaceDegree`
- [x] `SurfaceDomain`
- [x] `SurfaceEditPoints`
- [ ] `SurfaceEvaluate`
- [x] `SurfaceFrame`
- [x] `SurfaceIsocurveDensity`
- [ ] `SurfaceKnotCount`
- [ ] `SurfaceKnots`
- [x] `SurfaceNormal`
- [ ] `SurfaceNormalizedParameter`
- [ ] `SurfaceParameter`
- [x] `SurfacePointCount`
- [x] `SurfacePoints`
- [x] `SurfaceSphere`
- [x] `SurfaceTorus`
- [x] `SurfaceVolume`
- [x] `SurfaceVolumeCentroid`
- [ ] `SurfaceVolumeMoments`
- [ ] `SurfaceWeights`
- [ ] `TrimBrep`
- [ ] `TrimSurface`
- [ ] `UnrollSurface`

### toolbar (4 of 15)

- [ ] `CloseToolbarCollection`
- [ ] `HideToolbar`
- [x] `IsToolbar`
- [ ] `IsToolbarCollection`
- [ ] `IsToolbarDocked`
- [x] `IsToolbarVisible`
- [ ] `OpenToolbarCollection`
- [ ] `SaveToolbarCollection`
- [ ] `SaveToolbarCollectionAs`
- [ ] `ShowToolbar`
- [ ] `ToolbarCollectionCount`
- [ ] `ToolbarCollectionNames`
- [ ] `ToolbarCollectionPath`
- [x] `ToolbarCount`
- [x] `ToolbarNames`

### transformation (23 of 25)

- [x] `IsXformIdentity`
- [x] `IsXformSimilarity`
- [x] `IsXformZero`
- [x] `XformCPlaneToWorld`
- [x] `XformChangeBasis`
- [x] `XformChangeBasis2`
- [x] `XformCompare`
- [x] `XformDeterminant`
- [x] `XformDiagonal`
- [x] `XformIdentity`
- [x] `XformInverse`
- [x] `XformMirror`
- [x] `XformMultiply`
- [x] `XformPlanarProjection`
- [x] `XformRotation1`
- [x] `XformRotation2`
- [x] `XformRotation3`
- [x] `XformRotation4`
- [x] `XformScale`
- [ ] `XformScreenToWorld`
- [x] `XformShear`
- [x] `XformTranslation`
- [x] `XformWorldToCPlane`
- [ ] `XformWorldToScreen`
- [x] `XformZero`

### userdata (12 of 12)

- [x] `DeleteDocumentData`
- [x] `DocumentDataCount`
- [x] `DocumentUserTextCount`
- [x] `GetDocumentData`
- [x] `GetDocumentUserText`
- [x] `GetUserText`
- [x] `IsDocumentData`
- [x] `IsDocumentUserText`
- [x] `IsUserText`
- [x] `SetDocumentData`
- [x] `SetDocumentUserText`
- [x] `SetUserText`

### userinterface (29 of 38)

- [x] `BrowseForFolder`
- [x] `CheckListBox`
- [x] `ComboListBox`
- [x] `EditBox`
- [x] `GetAngle`
- [x] `GetBoolean`
- [ ] `GetBox`
- [x] `GetColor`
- [ ] `GetCursorPos`
- [x] `GetDistance`
- [ ] `GetEdgeCurves`
- [x] `GetInteger`
- [x] `GetLayer`
- [x] `GetLayers`
- [x] `GetLine`
- [ ] `GetLinetype`
- [ ] `GetMeshFaces`
- [ ] `GetMeshVertices`
- [x] `GetPoint`
- [x] `GetPointOnCurve`
- [ ] `GetPointOnMesh`
- [ ] `GetPointOnSurface`
- [x] `GetPoints`
- [ ] `GetPolyline`
- [x] `GetReal`
- [x] `GetRectangle`
- [x] `GetString`
- [x] `ListBox`
- [x] `MessageBox`
- [x] `MultiListBox`
- [x] `OpenFileName`
- [x] `OpenFileNames`
- [x] `PopupMenu`
- [x] `PropertyListBox`
- [x] `RealBox`
- [x] `SaveFileName`
- [x] `StringBox`
- [x] `TextOut`

### utility (43 of 48)

- [x] `Angle`
- [x] `Angle2`
- [x] `ClipboardText`
- [x] `ColorAdjustLuma`
- [x] `ColorBlueValue`
- [x] `ColorGreenValue`
- [x] `ColorHLSToRGB`
- [x] `ColorRGBToHLS`
- [x] `ColorRedValue`
- [x] `ContextIsGrasshopper`
- [x] `ContextIsRhino`
- [x] `CreateColor`
- [x] `CreateInterval`
- [x] `CreatePlane`
- [x] `CreatePoint`
- [x] `CreateVector`
- [x] `CreateXform`
- [x] `CullDuplicateNumbers`
- [x] `CullDuplicatePoints`
- [x] `Distance`
- [x] `GetSettings`
- [x] `Polar`
- [x] `SimplifyArray`
- [x] `Sleep`
- [x] `SortPointList`
- [x] `SortPoints`
- [x] `Str2Pt`
- [x] `clamp`
- [x] `coerce2dpoint`
- [x] `coerce2dpointlist`
- [x] `coerce3dpoint`
- [x] `coerce3dpointlist`
- [x] `coerce3dvector`
- [x] `coerceboundingbox`
- [ ] `coercebrep`
- [x] `coercecolor`
- [ ] `coercecurve`
- [ ] `coercegeometry`
- [x] `coerceguid`
- [x] `coerceguidlist`
- [x] `coerceline`
- [ ] `coercemesh`
- [x] `coerceplane`
- [x] `coercerhinoobject`
- [ ] `coercesurface`
- [x] `coercexform`
- [x] `frange`
- [x] `fxrange`

### view (31 of 56)

- [ ] `AddDetail`
- [ ] `AddLayout`
- [ ] `AddNamedCPlane`
- [x] `AddNamedView`
- [ ] `CurrentDetail`
- [x] `CurrentView`
- [ ] `DeleteNamedCPlane`
- [x] `DeleteNamedView`
- [ ] `DetailLock`
- [ ] `DetailScale`
- [ ] `IsDetail`
- [ ] `IsLayout`
- [x] `IsView`
- [x] `IsViewCurrent`
- [x] `IsViewMaximized`
- [x] `IsViewPerspective`
- [x] `IsViewTitleVisible`
- [x] `IsWallpaper`
- [x] `MaximizeRestoreView`
- [ ] `NamedCPlane`
- [ ] `NamedCPlanes`
- [x] `NamedViews`
- [x] `RenameView`
- [ ] `RestoreNamedCPlane`
- [x] `RestoreNamedView`
- [ ] `RotateCamera`
- [ ] `RotateView`
- [x] `ShowGrid`
- [x] `ShowGridAxes`
- [x] `ShowViewTitle`
- [x] `ShowWorldAxes`
- [ ] `TiltView`
- [x] `ViewCPlane`
- [x] `ViewCamera`
- [ ] `ViewCameraLens`
- [ ] `ViewCameraPlane`
- [x] `ViewCameraTarget`
- [ ] `ViewCameraUp`
- [x] `ViewDisplayMode`
- [x] `ViewDisplayModeId`
- [x] `ViewDisplayModeName`
- [x] `ViewDisplayModes`
- [x] `ViewNames`
- [ ] `ViewNearCorners`
- [x] `ViewProjection`
- [ ] `ViewRadius`
- [ ] `ViewSize`
- [ ] `ViewSpeedTest`
- [x] `ViewTarget`
- [x] `ViewTitle`
- [ ] `Wallpaper`
- [ ] `WallpaperGrayScale`
- [ ] `WallpaperHidden`
- [x] `ZoomBoundingBox`
- [x] `ZoomExtents`
- [x] `ZoomSelected`

### Also in Rodeo, not in the reference list

- `IsToolbarCollapsed`
- `ToolbarCollapse`
- `ToolbarFileNames`
- `ToolbarShow`
