// Composition root: owns the session lifecycle (open, change, save, export),
// builds the tools, renderer and panels, and wires global listeners.

import { openingAt3d } from "./openingIn3d.ts";
import { PLAN_VIEW, blobSource, bytesSource, type ByteSource, openVwxStream, savedYear, setTurnSteps, withHeldImages, type ChangeEvent, type EditSession, type LayerView, type Mesh3D, type PlacedCloud, type VwxDocument, type Vec3 } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { inShell, inWebKitShell, type ShellFile } from "../platform/shell.ts";
import { warmExportDxf } from "@rodeo.build/dxf/write";
import type { FbxVersion } from "@rodeo.build/fbx/write";
import { LIGHT_NOT_PLACED, LIGHT_TOO_OLD } from "@rodeo.build/dxf/dxfLights";
import { CLOUDS_LEFT_OUT } from "@rodeo.build/dxf/leftOut";
import type { ColladaVersion } from "@rodeo.build/collada";
import type { PlyVersion } from "@rodeo.build/ply";
import type { RhinoVersion } from "@rodeo.build/rhino/write";
import { exportForAnyYear, noteSummary } from "@rodeo.build/vwx/oldYearExport";
import { fileYear } from "@rodeo.build/vwx/yearExport";
import { askVersion, askVwxYear, fileVersion, keepFileVersion, lastVersion } from "./exportVersion.ts";
import { withWasm } from "./formatWasm.ts";
import { paperScale, warmExportPdf, warmLayersPage, type PdfOptions } from "@rodeo.build/pdf/write";
import { exportSvgParts, warmExportSvg } from "@rodeo.build/svg/write";
import type { IfcVersion } from "@rodeo.build/ifc/write";
import { writeIfcFile } from "./ifcWrite.ts";
import { isIfcJsonHead } from "@rodeo.build/ifc/read";
import { exportGlb } from "@rodeo.build/gltf";
import { MODEL_FORMAT_NAMES, type ModelFormat } from "./modelFormats.ts";
import { partsBlob } from "@rodeo.build/codecs";
import { attempt, dropUnpickableFromSelection, reconcile, setActiveLayer, setSelection, setZoom3d, zoomStep, zoomToSelection } from "./commands.ts";
import { flatOf, modelOf } from "@rodeo.build/vwx/scene3d";
import { write3dmFile } from "./rhinoWrite.ts";
import { writeModelFile } from "./modelWrite.ts";
import { Palettes } from "./dock.ts";
import { byId, h, nextPaint, nextTask } from "./dom.ts";
import { chooseSaveTarget, download, downloadBlob, type HandedFile, type HandedHow, installFileDrop, pickFile, type PickedFile, saveCancelled, writeHandle } from "./fileio.ts";
import { askFormatFor, askSaveFormat } from "./saveFormatDialog.ts";
import { inflater, restInflaters } from "./inflate.ts";
import { documentBlob, documentBytes, holdFrom, holdOptions, saveSnapshot, tellActiveLayer, vectorworksBytes, writeToFile } from "./writeOut.ts";
import { keepSource, restoreSources, sourcesOf, unchangedSource, watchEdits, type DrawingSource } from "./drawingSources.ts";
import { readRodeoFile, rodeoBlob, writeRodeoToFile } from "./rodeoOut.ts";
import { takeSettings } from "./fileSettings.ts";
import { isRodeoName, looksLikeRodeo } from "@rodeo.build/vwx/rodeoFile";
import { looksLikeMcd, mcdSession } from "@rodeo.build/vwx/mcd";
import { FORMATS, formatOfName, zipOneOpenable } from "../convert/formats.ts";
import { toolPrefs } from "./toolPrefs.ts";
import { floating3d, mountFloatingPanes, redrawFloating, type PlanAt } from "./floatingPanes.ts";
import { createSymbolDialog, duplicateArrayDialog } from "./arrayDialog.ts";
import { installAutosave, recoverDrawings } from "./autosave.ts";
import { installShellWindow, leaveHeld, quitShell } from "./shellWindow.ts";
import { type RecentEntry, loadRecent, openRecentEntry, recentRows, rememberRecent } from "./recent.ts";
import { baseOf, defaultSaveFormat, type FileOut, nameIn, saveFormatOf, saveFormatsFrom, type SaveFormat, TEMPLATE_FORMAT } from "./saveFormats.ts";
import { isUntitledAs, isVectorworksName, keptAs, namedAs, type NamedFile } from "./fileNaming.ts";
import { note, reportFailure } from "./reports.ts";
import { isOutOfMemoryError } from "./rejection.ts";
import { askPdfOptions, printPdf } from "./exportDialog.ts";
import { dropDrawingReads, noteFormatOpened, warmDrawingReads, warmFormat, warmFormatOf, warmRecentFormats } from "./formatWarm.ts";
import { holdsPictures, warmPictures } from "./picturesWarm.ts";
import { importDgnFile, importDroppedDwg, importDroppedDxf, importDwgFile, importDxfFile, type ImportOptions, openDwgBytes, wasTaken } from "./dxfImport.ts";
import { installCrosshair } from "./crosshair.ts";
import { drawRulers, installRulers } from "./rulers.ts";
import { drawOriginMarker } from "./origin.ts";
import { installAppearance } from "./appearance.ts";
import { glide, glide3d, stopGlide } from "./glide.ts";
import { still } from "./motion.ts";
import { ownLayout } from "./ownLayout.ts";
import { mountToolColumn } from "./toolColumn.ts";
import { syncPlanRotation } from "./planRotation.ts";
import { AUTOSAVE_MAX_BYTES, keep3d, last3d, onPrefs, prefs, TURN_STEPS } from "./prefs.ts";
import { type CarriedDrawing, keepAsRecoveryCopy, reloadCarrying, reloadingWithDrawings, takeCarried } from "./carry.ts";
import { backupKeys, deleteBackupIfUnchanged, withRecovery } from "./recovery.ts";
import { COPY_AFTER_MS, fileBehind, fileToWakeFrom, giveBackMemory, inSight, keepOpenNote, NOTE_EVERY_MS, type NotedDrawing, SLEEP_AFTER_MS, SLEEP_FROM, takeOpenNote, whenOutOfSight } from "./asleep.ts";
import { pageStopped, stoppedLine } from "./pageStopped.ts";
import { freezing, showLoading, slowLoading } from "./loading.ts";
import { exportImageFile } from "./pngExport.ts";
import { publishDialog } from "./publish.ts";
import { importImageFiles, importImages, isImageName } from "./imageImport.ts";
import { headOf, looksLikeVectorworks, notOpenable, pictureKindOf, isPsdHead, tooSmallRefusal, undecodablePicture } from "./fileKinds.ts";
import { bytesRefusal, extensionName, factsLine, headerFactsOf, headerRefusal, isUnreadableFileError, misnamedToast, readableFile, renamedWith, u32beAt, unreadableMessage } from "./openFailures.ts";
import { pasteAsBitmap } from "./images.ts";
import { PALETTE_ICON } from "./icons.ts";
import { exportMap } from "./mapOrigin.ts";
import { exportAdvice, importMesh, importMeshFile, importMvrFile, jsonModelFormat, meshFormat, xmlModelFormat } from "./meshImport.ts";
import { revitModelDrawing, revitSummary, showRevitFile } from "./revitFile.ts";
import type { RevitDrawing } from "./revitImport.ts";
import { isRevitModelName, isRevitName } from "@rodeo.build/rvt/rvt";
import { cameInEmpty, extensionOf, openedEmptyMessage, reportSize } from "./readerFailure.ts";
import { chiefPlanRefusal } from "@rodeo.build/plan";
import type { ArchicadDrawing } from "./archicadImport.ts";
import { savedViews } from "./panels/views.ts";
import { addArchicadCameras, archicadModelDrawing, archicadSummary, isArchicadName } from "./plnImport.ts";
import { importWorksheet, isWorksheetFile } from "./worksheetImport.ts";
import { isPatternFile } from "./patternFile.ts";
import { importResourcesFrom } from "./resourceImport.ts";
import { importShapefileFiles, importShapefiles, isGeoName } from "./shapefileImport.ts";
import { unzip } from "@rodeo.build/codecs";
import { canCut2DSection, cut2DSection, cut3DSection } from "./cutSection.ts";
import { SectionTool } from "./tools/section.ts";
import { HatchTool } from "./tools/hatch.ts";
import { saveViewDialog } from "./saveView.ts";
import { PlaceAtTool } from "./tools/placeAt.ts";
import { AddDimensionsTool } from "./tools/addDimensions.ts";
import { RotatePlanTool } from "./tools/rotatePlan.ts";
import { DividingTool } from "./tools/dividing.ts";
import { AlignLeadersTool } from "./tools/alignLeaders.ts";
import { Rotate3DCentreTool } from "./tools/rotate3dCentre.ts";
import { RoofFaceAxisTool } from "./tools/roofFaceAxis.ts";
import { RenderBitmapTool } from "./tools/renderBitmap.ts";
import { roofFaceDialog } from "./roofFace.ts";
import { startDividingLines } from "./dividingLines.ts";
import { startAlignLeaders } from "./leaderLines.ts";
import { rotate3DDialog } from "./rotate3d.ts";
import { chooseHatch } from "./hatchCommand.ts";
import { coincidentAt, installCoincidentKey } from "./coincident.ts";
import { exportStlDialog } from "./stlExport.ts";
import { exportKmlDialog } from "./kmlExport.ts";
import { exportUsdDialog } from "./usdExport.ts";
import { importPdf, importPdfFile } from "./pdfImport.ts";
import { importMetafile, importMetafileFile, isMetafile } from "./emfImport.ts";
import { openContextMenu, type Row } from "./menu.ts";
import { confirmDialog, mountMenuBar, showDialog } from "./menubar.ts";
import { changedSince, type FileStamp, stampOf } from "./fileStamp.ts";
import { graphicsLost } from "./graphicsLoss.ts";
import { drawingRows, mountDocTabs, type DocTab, type DocTabActions } from "./docTabs.ts";
import { mountMenuStrip } from "./menuStrip.ts";
import { installLooks, onLookChange } from "./looks/looks.ts";
// Rodeo's own layout: the flush frame and the two bars round the drawing, the panels' insides, and what floats over the drawing
import "./frame.css";
import "./framePanels.css";
import "./frameOverlays.css";
import "./frameChrome.css";
import "./frameDialogs.css";
import "./motion.css";
import "./cloudDriver.ts";
// Rodeo's corner in every look: the layout switcher at the end of a look's menu or title bar, and in the top bar
import "./looks/rodeoBar.ts";
import { installLookSuggestions } from "./looks/suggest.ts";
import { lookCanvas, onLookCanvas } from "./looks/canvasLook.ts";
import { installDraw3d } from "./draw3d.ts";
import { mountPanels } from "./panels/navigation.ts";
import { resourceViewRows, symbolNameOf } from "./panels/resources.ts";
import { attributeUtilityRows } from "./attributeCommands.ts";
import { snappingPalette } from "./panels/snapping.ts";
import { workingPlanesPalette } from "./workingPlanes.ts";
import { visualizationPalette } from "./panels/visualization.ts";
import { Renderer } from "./renderer.ts";
import { Scene } from "./scene.ts";
import { composesByPage, pageFactor } from "./pageCompose.ts";
import { type Opening, openingsOf } from "./openGroups.ts";
import { asHandle, fileFor, readByShell, shellFileOf, ShellHandle } from "./shellFiles.ts";
import { contourCurves } from "./siteModel.ts";
import { installShortcuts } from "./shortcuts.ts";
import { installSmartOptions, openSmartOptions } from "./smartOptions.ts";
import { Snapper } from "./snap.ts";
import { installSelectOnClick } from "./selectOnClick.ts";
import { setViz, store, type ToolId } from "./state.ts";
import { mountDesignBar, mountSymbolBar, registerSymbolEditor } from "./symbolEdit.ts";
import { beginCropEdit, finishCrop, viewportDrawing } from "./viewportCrop.ts";
import { firstShownLayer, viewedVisibility, designRegion } from "./viewportDesign.ts";
import { mountGroupBar } from "./exitGroup.ts";
import { mountStatusBar } from "./statusbar.ts";
import { mountViewControl } from "./viewControl.ts";
import { start3dMouse } from "./spaceMouse.ts";
import { installTheme } from "./theme.ts";
import { errorMessage, notice, toast } from "./toast.ts";
import { basicPalette, mountTopBar, setToolHelp, toolDisplayRows, toolSetsPalette } from "./toolbar.ts";
import { toolSetsDialog } from "./toolSetsDialog.ts";
import { PanTool, ToolController, type ToolEnv, type ToolOverlay } from "./tools.ts";
import { SelectTool, forceSelect, forceSelectTarget, selectForMenu } from "./tools/select.ts";
import { exploded, explodedMeshes, onExplode } from "./explode.ts";
import { hiddenObjects, onHiddenChange, withoutHidden } from "./hiddenObjects.ts";
import { drawingFile } from "./drawingWrite.ts";
import type { DrawingAnswer } from "./drawingRun.ts";
import { isLockedObject } from "./lockedObjects.ts";
import type { ScreenBox } from "./view3dBox.ts";
import { mountUnhideButton } from "./objectVisibility.ts";
import { decodeWaitingXt, stopDecodingXt } from "./parasolidDecode.ts";
import { CircleTool, LineTool, RectTool, RoundRectTool } from "./tools/draw.ts";
import { ParkingAlongPathTool, ParkingAreaTool, RailingTool, StakeTool } from "./tools/paths.ts";
import { FenceTool } from "./tools/fence.ts";
import { CurbTool } from "./tools/curb.ts";
import { ExistingTreeTool } from "./tools/existingTree.ts";
import { ParkingSpacesTool } from "./tools/parkingSpaces.ts";
import { HedgerowTool } from "./tools/hedgerow.ts";
import { GradeTool } from "./tools/grade.ts";
import { VisualZoneTool } from "./tools/visualZone.ts";
import { SiteContourTool } from "./tools/siteContour.ts";
import { MassingModelTool } from "./tools/massingModel.ts";
import { SiteLabelTool } from "./tools/siteLabels.ts";
import { SiteSculptTool } from "./tools/siteSculpt.ts";
import { SiteModifierTool } from "./tools/siteModifier.ts";
import { PipingRunTool } from "./tools/piping.ts";
import { HvacStraightDuctTool, HvacElbowTool, HvacFlexDuctTool, HvacVerticalDuctTool, HvacTransitionTool, HvacSplitterTool, HvacDamperTool, HvacDiffuserTool, HvacOutletTool } from "./tools/hvac.ts";
import { GisStakeTool, GraticuleTool, GreatCircleTool, SurveyPointTool } from "./tools/gis.ts";
import { AdjacencyMatrixTool, AdjacencyScoreTool, SpaceLinkTool, StackingDiagramTool } from "./tools/adjacency.ts";
import { SpaceTool } from "./tools/space.ts";
import { onColouringChange, spaceColours } from "./space/colour.ts";
import "./space/driver.ts";
import "./space/follow.ts";
import "./textFollow.ts";
import { QuarterArcTool } from "./tools/quarterArc.ts";
import { RoadCurvedTool, RoadPolyTool, RoadStraightTool, RoadTeeTool } from "./tools/roads.ts";
import { RopeStanchionTool, StageDeckTool, StagePlugTool, StageRampTool, StageStepsTool } from "./tools/stage.ts";
import { BlendedScreenTool, LedScreenTool, SoftGoodsTool, SpeakerArrayTool, SpeakerTool, TelevisionTool, VideoScreenTool } from "./tools/screens.ts";
import { RackRulerTool } from "./tools/rackRuler.ts";
import { TriangleTool } from "./tools/triangle.ts";
import { PolygonTool, PolylineTool } from "./tools/poly.ts";
import { TextEditor, TextTool } from "./tools/text.ts";
import { ArcTool } from "./tools/arc.ts";
import { EyedropperTool } from "./tools/eyedropper.ts";
import { PaintTool } from "./raster/paint/tool.ts";
import { PixelSelectTool } from "./raster/select/tool.ts";
import { PixelCropTool } from "./raster/cropTool.ts";
import { ArtboardTool } from "./raster/artboardTool.ts";
import { PerspectiveCropTool } from "./raster/perspectiveCrop.ts";
import { SliceTool } from "./raster/sliceTool.ts";
import { FrameTool } from "./raster/frameTool.ts";
import { ColorSamplerTool } from "./raster/measure/sampler.ts";
import { NoteTool } from "./raster/measure/note.ts";
import { CountTool } from "./raster/measure/count.ts";
import { MaterialTool } from "./raster/materialTool.ts";
import { ContentMoveTool } from "./raster/contentMove.ts";
import { TypeMaskTool } from "./raster/typeMask.ts";
import { VerticalTypeTool } from "./tools/verticalType.ts";
import { CustomShapeTool } from "./tools/customShape.ts";
import { AttributeMappingTool } from "./tools/attrmap.ts";
import { FilletTool } from "./tools/fillet.ts";
import { MeasureTool } from "./tools/measure.ts";
import { CommDeviceTool, IncandescentFixtureTool, ReceptacleTool, SwitchTool } from "./tools/mep.ts";
import { ControllerTool, DesignZoneTool, DripOutletTool, HydrozoneTool, IrrigationPipeTool, OutletTool, PointOfConnectionTool, SystemComponentTool, ValveTool } from "./tools/irrigation.ts";
import { CablePathTool, CableTool } from "./tools/cables.ts";
import { HopOverTool } from "./tools/hopOver.ts";
import { CountertopTool, FocusPointTool } from "./tools/fixtures.ts";
import { AlignDistributeTool } from "./tools/alignDistribute.ts";
import { BasePlateTool, BridleTool, CurvedTrussTool, HoistOriginTool, HoistTool, LightingPipeTool, MotherGridTool, PipeLadderTool, RiggingLoadTool, RiggingPointTool, StraightTrussTool, TrussJunctionTool, TrussTowerTool } from "./tools/rigging.ts";
import { DimensionTapeTool } from "./tools/dimTape.ts";
import { HoleNoteTool } from "./tools/holeNote.ts";
import { ProtractorTool } from "./tools/protractor.ts";
import { VisibilityTool } from "./tools/visibility.ts";
import { SelectSimilarTool } from "./tools/similar.ts";
import { OffsetTool } from "./tools/offset.ts";
import { SymbolTool } from "./tools/symbol.ts";
import { LightTool } from "./tools/light.ts";
import { CameraTool } from "./tools/camera.ts";
import { FlyoverTool, navigationFor, onShow3d, TranslateViewTool, WalkthroughTool } from "./tools/navigate3d.ts";
import { HeliodonTool } from "./tools/heliodon.ts";
import { WallTool } from "./tools/wall.ts";
import { SlabTool } from "./tools/slab.ts";
import { WallJoinTool } from "./tools/walljoin.ts";
import { PluginInsertTool } from "./tools/pluginInsert.ts";
import { WallInsertTool } from "./tools/wallInsert.ts";
import { LocusTool } from "./tools/locus.ts";
import { ChamferTool } from "./tools/chamfer.ts";
import { ClipTool } from "./tools/clip.ts";
import { FixedPointResizeTool, ShearTool } from "./tools/fixedPoint.ts";
import { ReshapeTool } from "./tools/reshape.ts";
import { ConnectTool } from "./tools/connect.ts";
import { DoubleLinePolygonTool, DoubleLineTool } from "./tools/doubleline.ts";
import { FreehandTool } from "./tools/freehand.ts";
import { MoveByPointsTool } from "./tools/moveby.ts";
import { OvalTool } from "./tools/oval.ts";
import { RegularPolygonTool } from "./tools/regpoly.ts";
import { SpiralTool } from "./tools/spiral.ts";
import { ZoomTool } from "./tools/zoom.ts";
import { ConeTool, ExtrudedPolygonTool, ExtrudedRectTool, HemisphereTool, SphereTool } from "./tools/solids.ts";
import { CylinderTool } from "./tools/cylinder.ts";
import { TorusTool } from "./tools/torus.ts";
import { ArcLengthTool, DimensionTool } from "./tools/dimension.ts";
import { CalloutTool } from "./tools/callout.ts";
import { LeaderLineSimpleTool, LeaderLineTool } from "./tools/leader.ts";
import { SectionLineTool } from "./tools/sectionLine.ts";
import { HyperlinkTool } from "./tools/hyperlink.ts";
import { PhotoGridTool, PhotometerTool } from "./tools/photometer.ts";
import { VideoCameraTool } from "./tools/videoCamera.ts";
import { ChainExtrudeTool } from "./tools/chainExtrude.ts";
import { EquipmentKeyTool } from "./tools/equipmentKey.ts";
import { FocusAlongPathTool } from "./tools/focusAlongPath.ts";
import { DeformTool, mountDeformBar } from "./tools/deform.ts";
import { ExtractTool, mountExtractBar } from "./tools/extract.ts";
import { mountProjectBar, ProjectTool } from "./tools/project.ts";
import { AnalysisTool, mountAnalysisBar } from "./tools/analysis.ts";
import { LoftSurfaceTool, mountLoftBar } from "./tools/loftSurface.ts";
import { AlignPlaneTool, mountAlignPlaneBar } from "./tools/alignPlane.ts";
import { mountPushPullBar, OffsetEdgeTool, PushPullTool } from "./tools/pushPull.ts";
import { Locus3DTool, mountLocus3d } from "./tools/locus3d.ts";
import { mountPoly3dBar, Poly3DTool } from "./tools/poly3d.ts";
import { ChamferEdgeTool, FilletEdgeTool, mountSolidEditBar, ShellSolidTool, TaperFaceTool } from "./tools/solidEdit.ts";
import { RevisionCloudTool } from "./tools/cloud.ts";
import { WeldingSymbolTool } from "./tools/welding.ts";
import {
  BenchmarkTool,
  CenterMarkTool,
  DataTagTool,
  DetailCalloutTool,
  DrawingLabelTool,
  FeatureControlFrameTool,
  InteriorElevationTool,
  LegendTool,
  NorthArrowTool,
  ScaleBarTool,
  SectionMarkerTool,
  SlopeDimensionTool,
  SymmetryLabelTool,
} from "./tools/markers.ts";
import { FramingMemberTool } from "./tools/framing.ts";
import { StructuralMemberTool } from "./tools/members.ts";
import { LinearMaterialTool } from "./tools/linearMaterial.ts";
import { AnchorTool, BoltTool, BreakLineTool, InsulationTool, LumberTool, NailTool, PlantTool, RepetitiveUnitTool, ScrewTool, SteelSectionTool, Steel3DTool, StippleTool, WeldTool } from "./tools/detailing.ts";
import { BulbFlatTool, ShaftBreak2Tool, ShaftBreakTool } from "./tools/structural.ts";
import { GridLineTool, ReferenceMarkerTool } from "./tools/references.ts";
import { GeneralNotesTool, RedlineTool } from "./tools/notes.ts";
import { TitleBlockBorderTool } from "./tools/sheetBorder.ts";
import { returnFromTitleBlockLayout } from "./titleBlockLayoutEdit.ts";
import { LightingDeviceTool } from "./tools/lightingDevice.ts";
import { GangingTool } from "./tools/ganging.ts";
import { LightingAccessoryTool } from "./tools/lightingAccessory.ts";
import { StageOriginTool } from "../features/theatre/stageTool.ts";
import { DistributorTool, ElectricalComponentTool } from "./tools/power.ts";
import { ElevatorTool, EscalatorTool, RampTool, SimpleStairTool } from "./tools/circulation.ts";
import { CotterPin3DTool, WingNutDin3DTool, WingNutA3DTool, WingNutB3DTool, WingNutC3DTool, WingNutD3DTool, RetainingRingAsme3DTool, RetainingRingDin3DTool, RetainingWasherDin3DTool, EyeBolt3DTool, SwingBolt3DTool, SwingEyeBolt3DTool, TBolt3DTool, UBolt3DTool, JBolt3DTool, ThumbScrew3DTool, CarriageBolt3DTool, LagScrew3DTool, WoodScrew3DTool, SheetMetalScrew3DTool, BoltAndNutInchTool, BoltAndNutMmTool, AcornNut3DTool, AcornNutTool, ClevisPinInch3DTool, ClevisPinMetric3DTool, ClevisPinDin3DTool, DowelPin3DTool, ParallelPin3DTool, TaperPinInch3DTool, TaperPinDin3DTool, LargeRivet3DTool, SmallRivet3DTool, RivetDin3DTool, TubularRivet3DTool, HexCapNut3DTool, KnurledNutDin3DTool, KnurledNutInch3DTool, CarriageBoltTool, ClevisPinDinTool, ClevisPinInchTool, ClevisPinMetricTool, CotterPinTool, DowelPinTool, EyeBoltTool, FastenerTool, HexCapNutTool, JBoltTool, KnurledNutDinTool, KnurledNutInchTool, LagScrewTool, LargeRivetTool, ParallelPinTool, RetainingRingAsmeTool, RetainingRingDinTool, RetainingWasherDinTool, RivetDinTool, SheetMetalScrewTool, SmallRivetTool, SwingBoltTool, SwingEyeBoltTool, TaperPinDinTool, TaperPinInchTool, TBoltTool, ThumbScrewTool, TubularRivetTool, UBoltTool, WingNutATool, WingNutBTool, WingNutCTool, WingNutDTool, WingNutDinTool, WoodScrewTool } from "./tools/fasteners.ts";
import { DrilledHole3DTool, TappedMm3DTool, TappedIn3DTool, SpurGear3DTool, GearRack3DTool, Sprocket3DTool, LinearChain3DTool, CircularChain3DTool, OffsetLink3DTool, Pulley3DTool, BevelGear3DTool, Worm3DTool, WormGear3DTool, Key3DTool, WoodruffKey3DTool, Shaft3DTool, BallBearing3DTool, RollerBearing3DTool, NeedleBearing3DTool, TaperedBearing3DTool, ThrustBearing3DTool, LockNut3DTool, PillowBlock3DTool, FlangedBearing23DTool, FlangedBearing43DTool, CompressionSpring13DTool, CompressionSpring23DTool, ConicalSpring3DTool, DieSpring3DTool, ExtensionSpring3DTool, TorsionSpring3DTool, BellevilleSpring3DTool, BallBearingTool, DrilledHoleTool, CircularChainTool, GearRackTool, HolePatternTool, LinearChainTool, KeywayTool, NeedleBearingTool, RollerBearingTool, TaperedBearingTool, ThrustBearingTool, LockNutTool, OffsetLinkTool, BevelGearTool, WormTool, WormGearTool, ShaftTool, PillowBlockTool, FlangedBearing2Tool, FlangedBearing4Tool, PulleyTool, KeyTool, WoodruffKeyTool, CompressionSpring1Tool, CompressionSpring2Tool, ConicalSpringTool, DieSpringTool, ExtensionSpringFrontTool, ExtensionSpringEndTool, TorsionSpringFrontTool, TorsionSpringEndTool, BellevilleSpringTool, ScrewThreadTool, SlotTool, SprocketTool, SpurGearTool, TappedHoleTool } from "./tools/machine.ts";
import {
  BathShowerTool,
  CabinetTool,
  CompartmentSinkTool,
  CustomCabinetTool,
  CeilingGridTool,
  ClothesRodTool,
  DeskTool,
  FireplaceTool,
  GrabBarTool,
  SeatingSectionTool,
  ShelvingTool,
  TableChairsTool,
  ToiletStallTool,
} from "./tools/planning.ts";
import { ColumnTool, HardscapeTool, LandscapeAreaTool, ParkingTool, PilasterTool, PropertyLineTool, StairTool } from "./tools/site.ts";
import { SplitTool } from "./tools/split.ts";
import { TrimTool } from "./tools/trim.ts";
import { MirrorTool } from "./tools/mirror.ts";
import { RotateTool } from "./tools/rotate.ts";
import { View } from "./view.ts";
import { installViewHistory } from "./viewHistory.ts";
import {
  canClosePane,
  closePane,
  livePane,
  livePlanPane,
  mountPanes,
  multiPane,
  onPanes,
  onPanesReset,
  paneCount,
  paneKind,
  paneMenuOf,
  pictureOf,
  relabelPanes,
  setLivePane,
  setLivePlanPane,
  setPaneKind,
  setPaneLayout,
  startView,
  type PaneKind,
} from "./viewPanes.ts";
import { mountModeBar, mountViewBar, STANDARD_VIEWS } from "./viewbar.ts";
import type { CameraState, PaneLook, PlanPose, RenderMode, View3D, ViewPreset } from "./view3d.ts";
import { mountWelcome, recentSource } from "./welcome.ts";
import {
  appStarted,
  closeQuestion,
  documentChanged,
  documentSource,
  drawingClosed,
  onDrawingClosed,
  editMade,
  extensionPalettes,
  extensionTabMarks,
  fileIn,
  filesTaken,
  leaveRefusal,
  mountExtensionChrome,
  registerOverlay,
  reopenerOf,
  setTabsRedraw,
  view3dCreated,
  type DocumentSource,
  type DrawingRef,
} from "./ext.ts";
import { readOnlySession } from "./readOnlySession.ts";

/** A MiniCAD 7 file's bytes, or null for any other file: the head is read first, so a large file of another kind is not read whole. */
async function minicadBytes(data: Uint8Array | Blob): Promise<Uint8Array | null> {
  const head = data instanceof Uint8Array ? data.subarray(0, 8) : new Uint8Array(await data.slice(0, 8).arrayBuffer());
  if (!looksLikeMcd(head)) return null;
  return data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
}

/** The Vectorworks year the drawing's own layout is in, from its file header (fileYear), or null when it can't be told. */
function drawingYear(doc: VwxDocument): number | null {
  return fileYear(doc.header);
}

/**
 * quiet time after an edit before the 3D model is rebuilt: as long as the last rebuild took, so a small model follows the edit
 * and a big one takes half the time at most. Each edit starts it again, and the least is longer than a held arrow key's repeats
 * are apart (about 35 ms), so a model isn't rebuilt at each step of one
 */
const REBUILD_3D_LEAST_MS = 50;
const REBUILD_3D_MOST_MS = 400;
/**
 * an edit after a pause this long is one of its own, not a step in a run: the model follows it at once when the last rebuild
 * took no longer than REBUILD_3D_CHEAP_MS, and the edits after it wait as above
 */
const REBUILD_3D_PAUSE_MS = 100;
const REBUILD_3D_CHEAP_MS = 25;
/** how long the panes' pictures wait for a pause in changes before they are drawn again */
const PICTURE_DELAY_MS = 120;
/** How many times larger than the active layer everything drawn must be for a drawing to open on the active layer alone (fitOpening). */
const OPENING_FAR = 50;
/** How much paper (mm) the window shows across when nothing is drawn, at the active layer's scale. */
const EMPTY_PAGE_MM = 210;
/** How many times larger a few stray objects must make everything drawn for a drawing to open without them (fitOpening, scene.mainBounds)… */
const OPENING_STRAY = 4;
/** …and the most of the drawn objects they may be */
const OPENING_STRAY_SHARE = 0.01;
/** what a plan pane's picture draws besides the drawing: no tool's marks */
const PICTURE_OVERLAY: ToolOverlay = { moveDelta: () => null, fillPreview: () => null, drawOverlay: () => {} };

/** A drawing's name without its file's extension ("house" for "house.3dm"), for messages and the names of files made from it. */
function baseName(fileName: string): string {
  return baseOf(fileName);
}

/** What came of opening a drawing: open, cancelled (or refused, or open already), or the error the user was told. */
type Opened = "open" | "cancelled" | { readonly error: string };

/** Tells the features of a file the user gave, once it has opened or could not (ext.ts fileIn). */
function tellFileIn(file: Blob | Uint8Array, name: string, opened: Opened): void {
  if (opened === "open") fileIn(file, name);
  else if (opened !== "cancelled") fileIn(file, name, opened.error);
}

/** The file as it can be read now, or null after a plain "changed or moved" refusal is shown. */
async function readableOrToast(file: File, name: string, handle: FileSystemFileHandle | null): Promise<File | null> {
  const ok = await readableFile(file, handle);
  if (ok) return ok instanceof File ? ok : new File([ok], name, { type: ok.type });
  const why = unreadableMessage(name);
  toast(why, "info");
  tellFileIn(file, name, { error: why });
  return null;
}

/** The first bytes a name-and-bytes check looks at (a format's signature is in them, and a sniffer reads what it needs). */
const SNIFF_BYTES = 256 * 1024;

/** Whether Open has a route for the file by its name alone (a drawing, model, building, worksheet, picture or map name, or one it has advice for). */
function openTakesName(name: string): boolean {
  return formatOfName(name) !== null || importsIntoDrawing(name) || isImageName(name) || isRevitName(name) || isArchicadName(name) || exportAdvice(name) !== null || /\.(zip|bcf|bcfzip)$/i.test(name);
}

/** Whether a file is always a drawing of its own, never brought into the one open. */
function opensAlone(name: string): boolean {
  return isArchicadName(name) || isRevitModelName(name) || isRodeoName(name) || /\.(vwx|sta|mcd|psd|psb)$/i.test(name);
}

/**
 * A file whose name is no guide to what it is (a .vwx or .sta that isn't a Vectorworks drawing, no extension, or one
 * Open has no route for), judged by its bytes. When they are a format Rodeo reads: renamed for it, to be opened as it.
 * A .vwx, .sta or bare name whose bytes are zeros, a ZIP or a web page is refused in a sentence saying so. Null when
 * the file goes on as it is: its name stands, its bytes have a route of their own, or nothing certain can be said.
 */
async function misnamedGate(file: Blob, name: string): Promise<{ readonly rename: string; readonly file: File; readonly label: string } | { readonly refuse: string } | null> {
  const drawing = /\.(vwx|sta)$/i.test(name);
  if (!drawing && openTakesName(name)) return null;
  const sample = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  if (looksLikeVectorworks(sample) || looksLikeMcd(sample) || looksLikeRodeo(sample) || pictureKindOf(sample) || isPsdHead(sample)) return null;
  const { sniff } = await import("../convert/read.ts");
  const id = sniff(sample);
  const row = id ? FORMATS.find((f) => f.id === id) : undefined;
  if (row && row.readExtensions.length > 0) {
    const newName = renamedWith(name, row.readExtensions[0]);
    return { rename: newName, file: new File([file], newName, { type: file.type }), label: row.name };
  }
  if (!drawing && extensionName(name)) return null;
  const why = bytesRefusal(sample, name);
  if (why) return { refuse: why };
  return drawing ? { refuse: `${name} doesn't start the way a Vectorworks drawing does.` } : null;
}

/** The sentence for a reader error about a Vectorworks header (the reader's own message is kept in the report), or null. */
async function headerSentence(message: string, data: Uint8Array | Blob, name: string, size: number): Promise<string | null> {
  let declared: number | null = null;
  if (data instanceof Uint8Array) declared = u32beAt(data, 0x54);
  else declared = u32beAt(new Uint8Array(await data.slice(0x54, 0x58).arrayBuffer()), 0);
  return headerRefusal(message, name, size, declared);
}

/**
 * Refuses a file too small to be read (empty, or a drawing shorter than its header) before any reader
 * runs: an info line in place of the reader's error, and no error report. True when it refused.
 */
function refuseTooSmall(file: Blob, name: string): boolean {
  const why = tooSmallRefusal(name, file.size);
  if (!why) return false;
  toast(why, "info");
  tellFileIn(file, name, { error: why });
  return true;
}

/** A file that comes into the drawing open (a drop or File > Import), so it needs a drawing open first. */
/** Whether a drawing holds any object on any layer: what an import into a blank drawing brought in. */
function holdsObjects(doc: VwxDocument): boolean {
  return doc.layers().some((l) => doc.objects(l.id).length > 0);
}

/** A My Virtual Rig file (.mvr): a lighting scene; one opened as a drawing of its own has the drawing made once it is read. */
function isRigName(name: string): boolean {
  return /\.mvr$/i.test(name);
}

function importsIntoDrawing(name: string): boolean {
  return /\.(dxf|pdf|shp|xml|json|jsonl|mvr)$/i.test(name) || isMetafile(name) || meshFormat(name) !== null || isWorksheetFile(name) || isGeoName(name);
}

/** A file's first 4 KB as text, to tell an XML file's kind by its root element. */
async function textHead(file: Blob): Promise<string> {
  return new TextDecoder().decode(new Uint8Array(await file.slice(0, 4096).arrayBuffer()));
}

/** What a dropped .zip holds that Rodeo imports: an OBJ or 3DS model with its libraries and pictures, or a shapefile. */
async function zipHolds(file: Blob): Promise<"obj" | "3ds" | "shp" | "ifc" | null> {
  try {
    const names = [...unzip(new Uint8Array(await file.arrayBuffer())).keys()];
    return names.some((n) => /\.obj$/i.test(n)) ? "obj" : names.some((n) => /\.3ds$/i.test(n)) ? "3ds" : names.some((n) => /\.shp$/i.test(n)) ? "shp" : names.filter((n) => /\.ifc$/i.test(n)).length === 1 ? "ifc" : null;
  } catch {
    return null;
  }
}

/** Whether a .kmz holds a 3D model (a SketchUp or Google Earth one, read as Collada) rather than only placemarks. */
async function kmzHoldsModel(file: Blob & { name: string }): Promise<boolean> {
  if (!/\.kmz$/i.test(file.name)) return false;
  try {
    return [...unzip(new Uint8Array(await file.arrayBuffer())).keys()].some((n) => /\.dae$/i.test(n));
  } catch {
    return false;
  }
}

/** the regions that measure in feet and inches */
const IMPERIAL_REGIONS = new Set(["US", "LR", "MM"]);

/** Whether this browser's language names a region that measures in feet and inches (en-US does). */
function imperialRegion(): boolean {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    return region !== undefined && IMPERIAL_REGIONS.has(region);
  } catch {
    // an unparsable language tag: millimetres
    return false;
  }
}

/** Vectorworks' render mode numbers (a design layer's saved view) for the 3D view's modes, and back */
const CODE_OF_MODE: Record<RenderMode, number> = { wireframe: 0, hidden: 6, dashed: 7, sketch: 6, shaded: 11, textured: 11, realistic: 11, pathtraced: 11, ai: 11 };
const MODE_OF_CODE = new Map<number, RenderMode>([
  [0, "wireframe"],
  [6, "hidden"],
  [7, "dashed"],
  [11, "shaded"],
]);

/**
 * A drawing open in a tab, and what the window showed of it when another tab came to the front:
 * it comes back as it was left. The front drawing's live state is in the store (sync() copies it
 * here).
 */
interface OpenDrawing {
  session: EditSession;
  name: string;
  handle: FileSystemFileHandle | null;
  /** where it came from and Save writes back to, besides a file handle (a drive or the cloud) */
  source: DocumentSource | null;
  fileSize: number;
  /** the file's size and time when it was opened or last written here: Save asks before writing over a change */
  seen: FileStamp | null;
  untitled: boolean;
  overwriteConfirmed: boolean;
  layerId: string | null;
  /** null until it has been in front: the class active then carries over */
  classIndex: number | null;
  selection: ReadonlySet<string>;
  /** null until it has been in front: it opens fitted */
  view: { cx: number; cy: number; scale: number } | null;
  /** what features (an agent's run) hold on to it by */
  readonly ref: DrawingRef;
  /** draws it while it is behind (an agent looking at it), made when first asked for */
  behindScene: Scene | null;
  /** its drawing let go to save memory: `session` is an empty one, and picking the tab opens this file again (asleep.ts) */
  asleep: { readonly file: ShellFile; readonly layer: string | null } | null;
  /** stops hearing of its edits made while it is behind */
  unlisten: () => void;
}

/** Tools a command takes up for its clicks: each hands back to the tool used before the command. */
const CLICK_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(["hatch", "dividing", "alignleaders", "rotate3dcentre", "roofaxis"]);

/** Where a drawing opening in 3D is seen from (toward the viewer): the front right, about 9° above the ground, under the 35° lens's top edge. */
const START_3D_TOWARD: [number, number, number] = [1, -1, 0.22];

/** The name of the layer active in `d`. */
const layerNamed = (d: OpenDrawing): string | null => d.session.doc.layers().find((l) => l.id === d.layerId)?.name ?? null;

/** What a sleeping drawing's tab holds in place of its drawing: one empty drawing, shared by all. */
let empty: Promise<EditSession> | null = null;
const emptySession = (): Promise<EditSession> => (empty ??= openVwxStream(bytesSource(blankDrawing("mm")), "", inflater()));

export class App {
  readonly view = new View();
  readonly scene = new Scene();
  readonly snap = new Snapper(this.scene);
  private readonly canvas = byId<HTMLCanvasElement>("canvas");
  private readonly text: TextEditor;
  private readonly controller: ToolController;
  /** the tool Cut 2D and 3D Section hand back to, and which of them the clicks are for */
  private sectionFrom: ToolId = "select";
  /** the tool to go back to once Modify > Hatch… or Create Dividing Lines… has its clicks */
  private clicksFrom: ToolId = "select";
  private sectionKind: "2d" | "3d" = "2d";
  private readonly renderer: Renderer;
  private detachSession: (() => void) | null = null;
  /** cancels the drawing being opened, while one is (see openReading) */
  private cancelOpening: (() => void) | null = null;
  /** the files being opened from the menus, a list or a sleeping tab, for files handed over meanwhile to wait for */
  private readonly underWay = new Set<Promise<unknown>>();
  /** called when the opening under way is cancelled (untilOver) */
  private readonly onCancel = new Set<() => void>();
  /** the last of the files handed over (handedOver), or null when none has been */
  private handed: Promise<void> | null = null;
  /** created the first time the 3D view is shown (three.js loads then) */
  private view3d: View3D | null = null;
  /** the 2D drawing's object menu (menubar.ts), kept for a right-click in the 3D view */
  private drawingMenu: ((x: number, y: number, under: string | null) => void) | null = null;
  /** where each view pane's 3D view was left, by pane, while another has the live view */
  private readonly paneCams = new Map<number, CameraState>();
  /** the last arrangement's change, put in place */
  private panesApplied: Promise<void> = Promise.resolve();
  /** each 3D view pane's render mode and projection, by pane, the live one's being the view's own */
  private readonly paneLooks = new Map<number, PaneLook>();
  private picturesTimer = 0;
  /** the next frame of the Path Traced panes' refining */
  private refineFrame = 0;
  /** the 3D view's lookVersion the panes' pictures were drawn at */
  private picturedAt = -1;
  /** where each plan pane's view was left, by pane, while another has the live plan */
  private readonly planViews = new Map<number, { cx: number; cy: number; scale: number }>();
  /** what draws each plan pane's picture, by pane */
  private readonly planPictures = new Map<number, { view: View; renderer: Renderer }>();
  private planPicturesTimer = 0;
  /** how the 3D view draws the model; it outlives the view, which is built on first use */
  private renderMode3d: RenderMode = "shaded";
  /** the 3D view's model no longer matches the document */
  private stale3d = true;
  /** the 3D camera from before Edit Symbol, back in place when the symbol is left */
  private camBeforeSymbol: CameraState | null = null;
  /** the last 3D build ran out of memory: edits don't try it again, only asking for 3D or opening another drawing does */
  private memory3dFull = false;
  /** the model was built while the 3D view was hidden (for a floating pane): its first showing frames it */
  private unframed3d = false;
  /** whether the 3D view has shown the open drawing, so saving keeps the view it was left in */
  private shown3d = false;
  /** set while saving writes the active layer's view, which needs no new 3D model */
  private savingView = false;
  private rebuild3dTimer = 0;
  /** what the last 3D rebuild took (ms) */
  private rebuild3dMs = 0;
  /** when the last edit was made (ms) */
  private editedAt = 0;
  /** the open drawing came from a template and has not been saved: Save As offers its untitled name */
  private untitled = false;
  /** numbers the untitled drawings of this window, as Vectorworks does */
  private untitledCount = 0;
  /** the open drawings, in tab order */
  private readonly drawings: OpenDrawing[] = [];
  private autosave: ReturnType<typeof installAutosave> | null = null;
  /** settles once the drawings a reload carried across have opened again (recovery copies are offered after) */
  private carriedBack: Promise<void> = Promise.resolve();
  /** the tab the drawing now opening goes back in (wake) */
  private waking: OpenDrawing | null = null;
  /** the drawing the window shows, one of `drawings`; null while the start page is in front */
  private shown: OpenDrawing | null = null;
  /** the drawing the Start tab was picked over, and its 3D camera if it showed in 3D: Back and Esc return to it as it was */
  private behindStart: { d: OpenDrawing; cam: CameraState | null } | null = null;
  /** shows or hides the start page's Back button as drawings open and close behind it (welcome.ts) */
  private syncStart: () => void = () => {};
  /** draws the tab strip again */
  private redrawTabs: () => void = () => {};
  private tabsQueued = false;

  constructor() {
    // the 3D view as it was last left, when Preferences > 3D remembers it
    const last = last3d();
    if (last && RENDER_MODES.includes(last.mode as RenderMode)) this.renderMode3d = last.mode as RenderMode;
    if (last && last.projection !== store.viz3d.projection) setViz({ projection: last.projection });
    applyTurnSteps();
    // a .vwx opens in Vectorworks on the layer the person was on here
    tellActiveLayer((s) => (s === store.session ? store.activeLayerId : null));
    this.text = new TextEditor(byId("text-host"), this.view);
    // a tool drawing in the 3D view measures by the plan view standing in for it there (draw3d.ts)
    const app = this;
    const env: ToolEnv = {
      get view(): View {
        return app.controller?.standInView ?? app.view;
      },
      scene: this.scene,
      snap: this.snap,
      text: this.text,
      requestDraw: () => this.requestDraw(),
    };
    this.controller = new ToolController(env, this.canvas, [
      new SelectTool(env),
      new PanTool(env),
      new LineTool(env),
      new RectTool(env),
      new CircleTool(env),
      new PolygonTool(env),
      new TriangleTool(env),
      new PolylineTool(env),
      new TextTool(env),
      new ArcTool(env),
      new QuarterArcTool(env),
      new RotateTool(env),
      new MirrorTool(env),
      new SymbolTool(env),
      new LocusTool(env),
      new LightTool(env),
      new CameraTool(env),
      new FlyoverTool(env),
      new TranslateViewTool(env),
      new WalkthroughTool(env),
      new HeliodonTool(env),
      new WallTool(env),
      new WallJoinTool(env),
      new SlabTool(env),
      new PluginInsertTool(env),
      new WallInsertTool(env, "door", "Door"),
      new WallInsertTool(env, "window", "Window"),
      new EyedropperTool(env),
      new PaintTool(env),
      new PixelSelectTool(env),
      new PixelCropTool(env),
      new ArtboardTool(env),
      new PerspectiveCropTool(env),
      new SliceTool(env),
      new FrameTool(env),
      new ColorSamplerTool(env),
      new NoteTool(env),
      new CountTool(env),
      new MaterialTool(env),
      new ContentMoveTool(env),
      new TypeMaskTool(env),
      new VerticalTypeTool(env),
      new CustomShapeTool(env),
      new AttributeMappingTool(env),
      new MeasureTool(env),
      new DimensionTapeTool(env),
      new ProtractorTool(env),
      new SectionTool(env, (line) => {
        // back to the tool before, then the cut
        this.controller.setTool(this.sectionFrom);
        if (line && this.sectionKind === "3d") cut3DSection(line.a, line.b, line.keepLeft);
        else if (line) cut2DSection(line.a, line.b, line.keepLeft, this.scene, this.view);
      }),
      new HatchTool(env, () => this.controller.setTool(this.clicksFrom)),
      new DividingTool(env, () => this.controller.setTool(this.clicksFrom)),
      new AlignLeadersTool(env, () => this.controller.setTool(this.clicksFrom)),
      new Rotate3DCentreTool(env, () => this.controller.setTool(this.clicksFrom)),
      new RoofFaceAxisTool(env, () => this.controller.setTool(this.clicksFrom)),
      new RenderBitmapTool(env),
      new PlaceAtTool(env),
      new AddDimensionsTool(env),
      new RotatePlanTool(env),
      new VisibilityTool(env),
      new SelectSimilarTool(env),
      new OffsetTool(env),
      new FilletTool(env),
      new TrimTool(env),
      new SplitTool(env),
      new ConnectTool(env),
      new DimensionTool(env),
      new ArcLengthTool(env),
      new CalloutTool(env),
      new LeaderLineSimpleTool(env),
      new LeaderLineTool(env),
      new HyperlinkTool(env),
      new RevisionCloudTool(env),
      new BreakLineTool(env),
      new InsulationTool(env),
      new RepetitiveUnitTool(env),
      new SteelSectionTool(env),
      new Steel3DTool(env),
      new LumberTool(env),
      new LinearMaterialTool(env),
      new FramingMemberTool(env),
      new StructuralMemberTool(env),
      new BulbFlatTool(env),
      new ShaftBreakTool(env),
      new ShaftBreak2Tool(env),
      new BoltTool(env),
      new ScrewTool(env),
      new NailTool(env),
      new AnchorTool(env),
      new CarriageBoltTool(env),
      new LagScrewTool(env),
      new CotterPin3DTool(env),
      new WingNutDin3DTool(env),
      new WingNutA3DTool(env),
      new WingNutB3DTool(env),
      new WingNutC3DTool(env),
      new WingNutD3DTool(env),
      new RetainingRingAsme3DTool(env),
      new RetainingRingDin3DTool(env),
      new RetainingWasherDin3DTool(env),
      new EyeBolt3DTool(env),
      new SwingBolt3DTool(env),
      new SwingEyeBolt3DTool(env),
      new TBolt3DTool(env),
      new UBolt3DTool(env),
      new JBolt3DTool(env),
      new ThumbScrew3DTool(env),
      new CarriageBolt3DTool(env),
      new LagScrew3DTool(env),
      new WoodScrew3DTool(env),
      new SheetMetalScrew3DTool(env),
      new DrilledHole3DTool(env),
      new TappedMm3DTool(env),
      new TappedIn3DTool(env),
      new BoltAndNutInchTool(env),
      new BoltAndNutMmTool(env),
      new WoodScrewTool(env),
      new SheetMetalScrewTool(env),
      new WeldTool(env),
      new DrilledHoleTool(env),
      new TappedHoleTool(env, "tappedmm"),
      new TappedHoleTool(env, "tappedin"),
      new SlotTool(env),
      new HolePatternTool(env),
      new ScrewThreadTool(env),
      new KeywayTool(env),
      new SpurGearTool(env),
      new SpurGear3DTool(env),
      new GearRack3DTool(env),
      new Sprocket3DTool(env),
      new LinearChain3DTool(env),
      new CircularChain3DTool(env),
      new OffsetLink3DTool(env),
      new Pulley3DTool(env),
      new BevelGear3DTool(env),
      new Worm3DTool(env),
      new WormGear3DTool(env),
      new Key3DTool(env),
      new WoodruffKey3DTool(env),
      new Shaft3DTool(env),
      new BallBearing3DTool(env),
      new RollerBearing3DTool(env),
      new NeedleBearing3DTool(env),
      new TaperedBearing3DTool(env),
      new ThrustBearing3DTool(env),
      new LockNut3DTool(env),
      new PillowBlock3DTool(env),
      new FlangedBearing23DTool(env),
      new FlangedBearing43DTool(env),
      new CompressionSpring13DTool(env),
      new CompressionSpring23DTool(env),
      new ConicalSpring3DTool(env),
      new DieSpring3DTool(env),
      new ExtensionSpring3DTool(env),
      new TorsionSpring3DTool(env),
      new BellevilleSpring3DTool(env),
      new GearRackTool(env),
      new SprocketTool(env),
      new LinearChainTool(env),
      new CircularChainTool(env),
      new OffsetLinkTool(env),
      new BallBearingTool(env),
      new RollerBearingTool(env),
      new NeedleBearingTool(env),
      new TaperedBearingTool(env),
      new ThrustBearingTool(env),
      new LockNutTool(env),
      new PillowBlockTool(env),
      new FlangedBearing2Tool(env),
      new FlangedBearing4Tool(env),
      new PulleyTool(env),
      new BevelGearTool(env),
      new WormTool(env),
      new WormGearTool(env),
      new ShaftTool(env),
      new ClevisPinInch3DTool(env),
      new ClevisPinMetric3DTool(env),
      new ClevisPinDin3DTool(env),
      new DowelPin3DTool(env),
      new ParallelPin3DTool(env),
      new TaperPinInch3DTool(env),
      new TaperPinDin3DTool(env),
      new LargeRivet3DTool(env),
      new SmallRivet3DTool(env),
      new RivetDin3DTool(env),
      new TubularRivet3DTool(env),
      new AcornNut3DTool(env),
      new HexCapNut3DTool(env),
      new KnurledNutDin3DTool(env),
      new KnurledNutInch3DTool(env),
      new ClevisPinInchTool(env),
      new ClevisPinMetricTool(env),
      new ClevisPinDinTool(env),
      new CotterPinTool(env),
      new DowelPinTool(env),
      new ParallelPinTool(env),
      new TaperPinInchTool(env),
      new TaperPinDinTool(env),
      new LargeRivetTool(env),
      new SmallRivetTool(env),
      new RivetDinTool(env),
      new TubularRivetTool(env),
      new AcornNutTool(env),
      new HexCapNutTool(env),
      new KnurledNutDinTool(env),
      new KnurledNutInchTool(env),
      new WingNutDinTool(env),
      new WingNutATool(env),
      new WingNutBTool(env),
      new WingNutCTool(env),
      new WingNutDTool(env),
      new RetainingRingAsmeTool(env),
      new RetainingRingDinTool(env),
      new RetainingWasherDinTool(env),
      new FastenerTool(env),
      new EyeBoltTool(env),
      new JBoltTool(env),
      new SwingBoltTool(env),
      new SwingEyeBoltTool(env),
      new TBoltTool(env),
      new ThumbScrewTool(env),
      new UBoltTool(env),
      new KeyTool(env),
      new WoodruffKeyTool(env),
      new CompressionSpring1Tool(env),
      new CompressionSpring2Tool(env),
      new ConicalSpringTool(env),
      new DieSpringTool(env),
      new ExtensionSpringFrontTool(env),
      new ExtensionSpringEndTool(env),
      new TorsionSpringFrontTool(env),
      new TorsionSpringEndTool(env),
      new BellevilleSpringTool(env),
      new TableChairsTool(env),
      new DeskTool(env),
      new ShelvingTool(env),
      new ClothesRodTool(env),
      new BathShowerTool(env),
      new GrabBarTool(env),
      new FireplaceTool(env),
      new ToiletStallTool(env),
      new CabinetTool(env),
      new CustomCabinetTool(env),
      new CompartmentSinkTool(env),
      new RailingTool(env),
      new CeilingGridTool(env),
      new SeatingSectionTool(env),
      new SpaceTool(env),
      new SpaceLinkTool(env),
      new AdjacencyMatrixTool(env),
      new AdjacencyScoreTool(env),
      new StackingDiagramTool(env),
      new HardscapeTool(env),
      new LandscapeAreaTool(env),
      new HedgerowTool(env),
      new SiteModifierTool(env),
      new GradeTool(env),
      new VisualZoneTool(env),
      new SiteSculptTool(env),
      new SiteContourTool(env),
      new SiteLabelTool(env),
      new MassingModelTool(env),
      new PipingRunTool(env),
      new HvacStraightDuctTool(env),
      new HvacElbowTool(env),
      new HvacFlexDuctTool(env),
      new HvacVerticalDuctTool(env),
      new HvacTransitionTool(env),
      new HvacSplitterTool(env),
      new HvacDamperTool(env),
      new HvacDiffuserTool(env),
      new HvacOutletTool(env),
      new GraticuleTool(env),
      new GreatCircleTool(env),
      new SurveyPointTool(env),
      new GisStakeTool(env),
      new ExistingTreeTool(env),
      new ParkingSpacesTool(env),
      new PropertyLineTool(env),
      new ParkingTool(env),
      new StakeTool(env),
      new FenceTool(env),
      new CurbTool(env),
      new RoadStraightTool(env),
      new RoadCurvedTool(env),
      new RoadTeeTool(env),
      new RoadPolyTool(env),
      new ParkingAreaTool(env),
      new ParkingAlongPathTool(env),
      new StageDeckTool(env),
      new StagePlugTool(env),
      new StageStepsTool(env),
      new StageRampTool(env),
      new RopeStanchionTool(env),
      new SoftGoodsTool(env),
      new TelevisionTool(env),
      new VideoScreenTool(env),
      new BlendedScreenTool(env),
      new LedScreenTool(env),
      new SpeakerTool(env),
      new SpeakerArrayTool(env),
      new RackRulerTool(env),
      new ReceptacleTool(env),
      new SwitchTool(env),
      new CommDeviceTool(env),
      new IncandescentFixtureTool(env),
      new StraightTrussTool(env),
      new CurvedTrussTool(env),
      new TrussJunctionTool(env),
      new BasePlateTool(env),
      new TrussTowerTool(env),
      new LightingPipeTool(env),
      new PipeLadderTool(env),
      new RiggingPointTool(env),
      new HoistTool(env),
      new HoistOriginTool(env),
      new BridleTool(env),
      new MotherGridTool(env),
      new RiggingLoadTool(env),
      new LightingDeviceTool(env),
        new PhotometerTool(env),
        new VideoCameraTool(env),
        new PhotoGridTool(env),
        new EquipmentKeyTool(env),
        new FocusAlongPathTool(env),
        new ChamferEdgeTool(env),
        new FilletEdgeTool(env),
        new ShellSolidTool(env),
        new TaperFaceTool(env),
        new PushPullTool(env),
        new OffsetEdgeTool(env),
        new DeformTool(env),
        new ExtractTool(env),
        new ProjectTool(env),
        new AnalysisTool(env),
        new LoftSurfaceTool(env),
        new AlignPlaneTool(env),
        new Poly3DTool(env),
        new Locus3DTool(env),
      new GangingTool(env),
      new LightingAccessoryTool(env),
      new StageOriginTool(env),
      new DistributorTool(env),
      new ElectricalComponentTool(env),
      new CablePathTool(env),
      new CableTool(env),
      new HopOverTool(env),
      new FocusPointTool(env),
      new AlignDistributeTool(env),
      new CountertopTool(env),
      new OutletTool(env),
      new IrrigationPipeTool(env),
      new ValveTool(env),
      new PointOfConnectionTool(env),
      new ControllerTool(env),
      new SystemComponentTool(env),
      new DripOutletTool(env),
      new DesignZoneTool(env),
      new HydrozoneTool(env),
      new ColumnTool(env),
      new PilasterTool(env),
      new ChainExtrudeTool(env),
      new StairTool(env),
      new SimpleStairTool(env),
      new RampTool(env),
      new ElevatorTool(env),
      new EscalatorTool(env),
      new PlantTool(env),
      new SectionMarkerTool(env),
      new SectionLineTool(env),
      new InteriorElevationTool(env),
      new DetailCalloutTool(env),
      new DrawingLabelTool(env),
      new ReferenceMarkerTool(env),
      new GridLineTool(env),
      new TitleBlockBorderTool(env),
      new RedlineTool(env),
      new GeneralNotesTool(env),
      new BenchmarkTool(env),
      new NorthArrowTool(env),
      new ScaleBarTool(env),
      new DataTagTool(env),
      new LegendTool(env),
      new SymmetryLabelTool(env),
      new CenterMarkTool(env),
      new SlopeDimensionTool(env),
      new FeatureControlFrameTool(env),
      new HoleNoteTool(env),
      new WeldingSymbolTool(env, "weldfilletaws"),
      new WeldingSymbolTool(env, "weldfilletiso"),
      new WeldingSymbolTool(env, "weldflangeaws"),
      new WeldingSymbolTool(env, "weldflangeiso"),
      new WeldingSymbolTool(env, "weldgrooveaws"),
      new WeldingSymbolTool(env, "weldgrooveiso"),
      new WeldingSymbolTool(env, "weldmiscaws"),
      new WeldingSymbolTool(env, "weldmisciso"),
      new WeldingSymbolTool(env, "weldslotplugaws"),
      new WeldingSymbolTool(env, "weldslotplugiso"),
      new StippleTool(env),
      new ChamferTool(env),
      new DoubleLineTool(env),
      new DoubleLinePolygonTool(env),
      new RegularPolygonTool(env),
      new FreehandTool(env),
      new OvalTool(env),
      new RoundRectTool(env),
      new SpiralTool(env),
      new MoveByPointsTool(env),
      new ClipTool(env),
      new ShearTool(env),
      new FixedPointResizeTool(env),
      new ReshapeTool(env),
      new ZoomTool(env),
      new ExtrudedRectTool(env),
      new ExtrudedPolygonTool(env),
      new SphereTool(env),
      new HemisphereTool(env),
      new ConeTool(env),
      new CylinderTool(env),
      new TorusTool(env),
    ]);
    this.renderer = new Renderer(this.canvas, this.view, this.scene, this.controller);
    // the 2D tools draw in the 3D view too, on the active layer's plane
    installDraw3d({ controller: this.controller, plan: this.view, scene: this.scene, view3d: () => this.view3d });
    installViewHistory(this.view);
    installSmartOptions(this.canvas, (id) => this.controller.setTool(id));
    setToolHelp((id) => this.controller.helpOf(id));
    this.controller.onMiddleClick = (x, y) => openSmartOptions(x, y);
  }

  start(): void {
    const setTool = (id: ToolId): void => this.controller.setTool(id);
    installTheme();
    mountTopBar(
      {
        save: () => void this.save(),
        exportPdf: () => void this.exportPdf(),
        exportImage: () => void exportImageFile(this.scene, this.view),
        exportSvg: () => void this.exportSvg(),
        exportDxf: () => void this.exportDxf(),
        print: () => void this.print(),
      },
      setTool,
    );
    const panels = mountPanels(this.scene, this.view, setTool);
    // one sidebar, as Vectorworks packs its palettes: Object Info with Attributes as a tab above
    // Navigation with Resources (and Agents) as tabs, on the right; the tools are in the top bar, and
    // the closed palettes wait in the docks' rails, the left dock down to its rail so the drawing has
    // the rest of the window (Window > Workspaces > Two Sidebars puts Navigation back on the left)
    const palettes = new Palettes(byId("workspace"), [
      { id: "basic", title: "Tools", menuTitle: "Basic", side: "left", icon: PALETTE_ICON.tools, hidden: true, body: basicPalette(setTool), menu: toolDisplayRows },
      {
        id: "toolsets",
        title: "Tool Sets",
        side: "left",
        icon: PALETTE_ICON.toolSets,
        hidden: true,
        body: toolSetsPalette(setTool),
        menu: () => [...toolDisplayRows(), "-", { label: "Edit Tool Sets…", run: () => void toolSetsDialog() }],
      },
      { id: "objectInfo", title: "Object Info", side: "right", icon: PALETTE_ICON.objectInfo, fill: true, weight: 420, body: panels.objectInfo, tabbed: "oip" },
      { id: "attributes", title: "Attributes", side: "right", icon: PALETTE_ICON.attributes, tabOf: "objectInfo", body: panels.attributes, menu: attributeUtilityRows },
      { id: "navigation", title: "Navigation", side: "right", icon: PALETTE_ICON.navigation, fill: true, weight: 230, body: panels.navigation, tabbed: "navigation" },
      {
        id: "resources",
        title: "Resources",
        menuTitle: "Resource Manager",
        side: "right",
        icon: PALETTE_ICON.resources,
        tabOf: "navigation",
        fill: true,
        body: panels.resources,
        menu: resourceViewRows,
      },
      { id: "snapping", title: "Snapping", side: "right", icon: PALETTE_ICON.snapping, hidden: true, body: snappingPalette() },
      {
        id: "visualization",
        title: "Visualization",
        side: "right",
        icon: PALETTE_ICON.visualization,
        hidden: true,
        body: visualizationPalette(),
        tabbed: "visualization",
      },
      { id: "workingPlanes", title: "Working Planes", side: "right", icon: PALETTE_ICON.workingPlanes, hidden: true, body: workingPlanesPalette() },
      ...extensionPalettes(),
    ]);
    // the drawing and the top bar's ends follow the docks' widths (a folded dock's strip is too narrow for an end)
    const topbar = byId("topbar");
    const syncDocks = (): void => {
      const { left, right, top, bottom } = palettes.insets();
      document.documentElement.style.setProperty("--dock-left", `${left}px`);
      document.documentElement.style.setProperty("--dock-right", `${right}px`);
      // a Work Like layout leaves a gap between a top docking bar and the drawing; Rodeo's own is flush
      const gap = document.documentElement.dataset.look ? 8 : 0;
      document.documentElement.style.setProperty("--dock-top", top > 0 ? `${top + gap}px` : "0px");
      document.documentElement.style.setProperty("--dock-bottom", `${bottom}px`);
      topbar.classList.toggle("left-dock", left > 0 && !palettes.isNarrow("left"));
      topbar.classList.toggle("right-dock", right > 0 && !palettes.isNarrow("right"));
    };
    palettes.onChange(syncDocks);
    syncDocks();
    // the View bar ends the strip over the drawing in Rodeo's own layout: the tabs stop where it starts (frame.css)
    const viewbar = byId("viewbar");
    new ResizeObserver(() => byId("stage").style.setProperty("--viewbar-w", `${Math.ceil(viewbar.getBoundingClientRect().width)}px`)).observe(viewbar);
    byId("btn-snapping").addEventListener("click", (e) => {
      (e.currentTarget as HTMLElement).blur();
      palettes.toggle("snapping");
    });
    // the Start tab and the open drawings' tabs, over the drawing
    const tabActions: DocTabActions = {
      tabs: () => this.tabs(),
      select: (i) => {
        const d = this.drawings[i];
        if (d) this.switchDrawing(d);
      },
      close: (i) => void this.closeDrawing(this.drawings[i] ?? null),
      startFront: () => this.shown === null,
      showStart: () => this.showStart(),
      newDrawing: () => void this.newDrawing(true),
      newFromTemplate: () => void this.newFromTemplate(),
      open: () => void this.openPicker(),
      recentRows: () => recentRows((entry) => void this.openRecent(entry)),
    };
    const drawTabs = mountDocTabs(byId("stage"), tabActions);
    this.redrawTabs = () => {
      drawTabs();
      this.syncStart();
    };
    setTabsRedraw(() => this.redrawTabs());
    const menuBar = mountMenuBar(byId<HTMLButtonElement>("btn-menu"), {
      scene: this.scene,
      view: this.view,
      palettes,
      actions: {
        newDrawing: () => void this.newDrawing(true),
        newFromTemplate: () => void this.newFromTemplate(),
        open: () => void this.openPicker(),
        close: () => void this.closeDrawing(),
        closeAll: () => void this.closeAll(),
        quit: () => void this.quit(),
        drawingRows: () => drawingRows(tabActions),
        save: () => void this.save(),
        saveAs: () => void this.saveAs(),
        saveCopyAs: () => void this.saveCopyAs(),
        saveAsTemplate: () => void this.saveCopyAs(true),
        saveAll: () => void this.saveAll(),
        anyUnsaved: () => this.anyUnsaved(),
        exportDxf: () => void this.exportDxf(),
        exportVwx: () => void this.exportVwx(),
        exportOriginals: () => void this.exportOriginals(),
        exportSvg: () => void this.exportSvg(),
        exportEps: () => void this.exportEps(),
        exportEmf: () => void this.exportEmf(),
        exportPdf: () => void this.exportPdf(),
        exportImage: () => void exportImageFile(this.scene, this.view),
        exportModel: (format) => void this.exportModel(format),
        exportStl: () => void exportStlDialog(this.layers3d()),
        exportUsd: () => void exportUsdDialog(this.layers3d()),
        exportKml: () => void exportKmlDialog(this.layers3d()),
        publish: () => {
          if (store.session) void publishDialog(withoutHidden(store.session.doc), store.fileName, baseName(store.fileName), store.activeLayerId, panels.savedViews.pages());
        },
        importDxf: () => void importDxfFile(this.scene, this.view, this.keepImported()),
        importDwg: () => void importDwgFile(this.scene, this.view, this.keepImported()),
        importDgn: () => void importDgnFile(this.scene, this.view, this.keepImported()),
        importSvg: () => void importDgnFile(this.scene, this.view, this.keepImported(), "SVG"),
        importHpgl: () => void importDgnFile(this.scene, this.view, this.keepImported(), "HPGL"),
        importDwf: () => void importDgnFile(this.scene, this.view, this.keepImported(), "DWF"),
        importImage: () => importImageFiles(this.view),
        importPdf: () => importPdfFile(this.scene, this.view, this.keepImported()),
        importMetafile: () => importMetafileFile(this.scene, this.view, this.keepImported()),
        importMesh: (format) => importMeshFile(format, this.scene, this.view, this.keepImported()),
        importShapefile: () => importShapefileFiles(this.scene, this.view),
        cutSection: (kind) => this.startSection(kind),
        hatch: () => void this.startHatch(),
        dividingLines: () => this.startDividing(),
        alignLeaders: () => void this.startLeaders(),
        rotate3D: () => this.startRotate3D(),
        roofFace: () => void this.startRoofFace(),
        pasteAsBitmap: () => void pasteAsBitmap(this.view),
        print: () => void this.print(),
        fit: () => this.fit(true),
        fitObjects: () => this.fitObjects(),
        toggle3d: () => this.toggle3d(),
        standardView: (preset) => void this.standardView(preset),
        topPlan: () => this.topPlan(),
        renderMode: () => this.renderMode3d,
        setRenderMode: (mode) => this.chooseRenderMode(mode),
        duplicateArray: () => void duplicateArrayDialog(this.scene),
        createSymbol: () => void createSymbolDialog(this.scene),
        saveView: () => void saveViewDialog(panels.savedViews),
        activateObjectInfo: () => {
          palettes.show("objectInfo");
          // once it shows, its first field takes the keyboard
          requestAnimationFrame(() => panels.objectInfo.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)")?.focus());
        },
        openRecent: (entry) => void this.openRecent(entry),
        recoverDrawings: () => recoverDrawings(),
        revert: () => void this.revert(),
        fileInfo: () => void import("./fileInfo.ts").then((m) => m.fileInfoDialog(this.untitled)),
      },
    });
    mountViewBar({
      view: this.view,
      scene: this.scene,
      controller: this.controller,
      savedViews: panels.savedViews,
      fit: () => this.fit(true),
      fitObjects: () => this.fitObjects(),
      toggle3d: () => this.toggle3d(),
      planAlone: () => this.planAlone(),
      view3dAlone: () => void this.view3dAlone(true),
      standardView: (preset) => void this.standardView(preset),
      topPlan: () => this.topPlan(),
      renderMode: () => this.renderMode3d,
      setRenderMode: (mode) => this.chooseRenderMode(mode),
    });
    mountToolColumn(setTool);
    mountModeBar(this.controller);
    mountStatusBar();
    // the Onscreen View Control: a cube in the drawing's corner, turned as the view is
    mountViewControl(byId("stage"), {
      view3d: () => this.view3d,
      standardView: (preset) => this.standardView(preset),
      lookAlong: (toward) => this.enter3d(() => this.view3d?.lookAlong(toward)),
      topPlan: () => this.topPlan(),
      show3d: async () => {
        if (!store.view3d) await this.enter3d();
      },
      zoom: (factor) => zoomStep(this.view, factor),
    });
    setZoom3d((factor) => this.view3d?.zoomBy(factor));
    start3dMouse();
    // the bars over the drawing: shown, moved and rolled up as the palettes' layout keeps them
    palettes.addBar("viewbar", byId("viewbar"));
    palettes.addBar("modebar", byId("modebar"));
    palettes.addBar("snapbar", byId("snapbar"));
    // the top bar's groups, shown and hidden by a right-click on it or Window > Top Bar
    palettes.addTopGroup("view", byId("tb-view"));
    palettes.addTopGroup("tools", byId("tb-tools"));
    palettes.addTopGroup("undo", byId("tb-undo"));
    palettes.addTopGroup("zoom", byId("vb-zoom"));
    // the menu bar's row of titles over the top bar, shown and hidden as its groups are
    const strip = byId("menu-strip");
    mountMenuStrip(strip, () => menuBar.menus());
    palettes.addTopGroup("menus", strip);
    // View › Work Like: Rodeo laid out as the application last chosen (looks/looks.ts)
    installLooks({ palettes, setTool, setToolMode: (mode) => this.controller.setMode(mode), toolModes: () => this.controller.modes().map((m) => m.active), modeGroups: () => this.controller.modes(), menus: () => menuBar.menus() });
    // offered once, to someone opening another application's file who has never picked a look (looks/suggest.ts)
    installLookSuggestions();
    for (const bar of [topbar, strip]) {
      bar.addEventListener("contextmenu", (e) => {
        if ((e.target as Element).closest("input, select, textarea")) return;
        e.preventDefault();
        const rows = palettes.topRows();
        if (rows.length) openContextMenu(rows, e.clientX, e.clientY);
      });
    }
    // the pills over the drawing are for the 2D drawing of an open document
    const stage = byId("stage");
    store.on("viz3d", () => {
      this.view3d?.setViz(store.viz3d);
      this.view3d?.setDashes(this.dashes3d());
      keep3d({ mode: this.renderMode3d, projection: store.viz3d.projection });
    });
    // hiding or showing objects builds the 3D again without them, or with them
    onHiddenChange(() => {
      this.stale3d = true;
      if (this.seen3d) this.update3d();
    });
    onColouringChange(() => {
      this.stale3d = true;
      if (this.seen3d) this.update3d();
    });
    // View > Exploded View moves the parts in the 3D view alone
    onExplode(() => {
      this.stale3d = true;
      if (this.seen3d) this.update3d();
    });
    mountUnhideButton(byId("canvas-wrap"));
    // a new 3D conversion resolution builds the 3D again
    onPrefs(() => {
      if (!applyTurnSteps()) return;
      this.stale3d = true;
      if (this.seen3d) this.update3d();
    });
    // with no drawing in front (the start page is) the tools wait, dimmed, as the buttons beside them do
    const toolRow = document.querySelector<HTMLElement>(".tb-tools-wrap");
    store.on(["session", "view3d"], () => {
      stage.classList.toggle("no-doc", !store.session);
      stage.classList.toggle("is-3d", store.view3d);
      if (toolRow) toolRow.inert = !store.session;
    });
    if (toolRow) toolRow.inert = !store.session;
    // the plan is not drawn under a 3D view shown alone, and is drawn as it now is when it shows again
    this.renderer.covered = () => store.view3d && !multiPane() && !!this.view3d?.visible;
    store.on("view3d", () => this.requestDraw());
    // View › Work Like › SketchUp: the drawing open goes to the 3D view as the look comes on
    let starts3d = lookCanvas()?.start3d === true;
    onLookCanvas(() => {
      const now = lookCanvas()?.start3d === true;
      if (now && !starts3d) void this.openIn3d();
      starts3d = now;
    });
    // Flyover, Translate View and Walkthrough set what a left drag does in the 3D view, showing it first
    let standing: number | null = null;
    const steer = async (picked: boolean): Promise<void> => {
      const n = navigationFor(store.tool);
      stage.classList.toggle("steering", n !== null);
      if (n && store.session && !store.view3d) await this.focus3d();
      const v = this.view3d;
      if (!v) return;
      v.setNavigation(n?.nav ?? "orbit", n?.sensitivity, n?.viewing);
      if (n?.objectCentre) v.orbitAboutObjects(this.withParts(store.selection));
      if (n?.viewerHeight == null) {
        standing = null;
        return;
      }
      // the viewer stands up when the tool is picked or its height changes, not as its modes change
      if (!picked && standing === n.viewerHeight) return;
      standing = n.viewerHeight;
      if (store.viz3d.projection !== "perspective") setViz({ projection: "perspective" });
      const layer = store.session?.doc.layers().find((l) => l.id === store.activeLayerId);
      v.standAt(layer?.elevation ?? 0, n.viewerHeight);
    };
    store.on("tool", () => void steer(true));
    store.on("modes", () => void steer(false));
    onShow3d(() => void steer(true));
    this.syncStart = mountWelcome(byId("welcome"), {
      openPicker: () => void this.openPicker(),
      newDrawing: () => void this.newDrawing(true),
      newFromTemplate: () => void this.newFromTemplate(),
      openBytes: (bytes, name) => void this.openDocument(bytes, name, null),
      openRecent: (entry) => void this.openRecent(entry),
      show: () => this.showStart(),
      back: () => this.leaveStart(),
      behind: () => this.drawings.length > 0,
    });
    mountExtensionChrome(
      { head: byId("welcome-head-slot"), open: byId("welcome-open-slot"), main: byId("welcome-main-slot"), side: byId("welcome-side-slot"), foot: byId("welcome-foot-slot") },
      recentSource,
      topbar.querySelector<HTMLElement>(".tb-left")!,
      topbar.querySelector<HTMLElement>(".tb-right")!,
    );
    // in a Work Like layout an open dock is never narrower than the top bar's end over it, so their
    // edges line up: the end is measured with only its buttons to go by whenever one of them changes
    // size. Rodeo's own top bar is one strip with no edges to line up, so its docks narrow freely.
    const fitEnds = (): void => {
      const own = !document.documentElement.dataset.look;
      for (const side of ["left", "right"] as const) {
        const end = topbar.querySelector<HTMLElement>(`.tb-${side}`)!;
        const kept = end.style.width;
        end.style.width = "0px";
        const px = end.getBoundingClientRect().width;
        end.style.width = kept;
        palettes.setFloor(side, own ? 0 : px);
        // a dock that was drawn that wide stays so, until the user narrows it
        if (own) palettes.keepDrawnWidth(side, px);
      }
    };
    const endSizes = new ResizeObserver(fitEnds);
    for (const el of topbar.querySelectorAll(".tb-side > :not(.spacer)")) endSizes.observe(el);
    onLookChange(() => {
      fitEnds();
      syncDocks();
      palettes.placeBars();
    });
    installSelectOnClick();
    installShortcuts({
      controller: this.controller,
      view: this.view,
      actions: {
        fit: () => this.fit(true),
        toggle3d: () => this.toggle3d(),
      },
      menuShortcut: (e) => menuBar.shortcut(e),
      menuHasShortcut: (e) => menuBar.hasShortcut(e),
    });
    // a right-click on the drawing selects what is under it, as a click does, and opens its menu
    this.canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (!store.session) return;
      const rect = this.canvas.getBoundingClientRect();
      const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const under = selectForMenu(this.scene, this.view, at);
      const hidden = under === null ? forceSelectTarget(this.scene, this.view, at) : null;
      const behind = hidden === null ? null : { id: hidden, select: () => forceSelect(this.scene, hidden) };
      const coincident = under === null ? [] : coincidentAt(this.scene, this.view, at);
      // a right-click within a few pixels of a vertex is on it
      const pick = { at: this.view.toWorld(at.x, at.y), tol: 6 / this.view.scale };
      menuBar.drawing(e.clientX, e.clientY, under, behind, coincident, pick);
    });
    // the same menu for a right-click in the 3D view (menu3d), which has no point of the 2D drawing to offer its rows
    this.drawingMenu = (x, y, under) => menuBar.drawing(x, y, under, null, [], undefined);
    installCoincidentKey(this.canvas, this.scene, this.view);
    installFileDrop((files, how) => this.handedOver(files, how));
    void loadRecent();
    let carriedBack = (): void => {};
    this.carriedBack = new Promise<void>((resolve) => (carriedBack = resolve));
    this.autosave = installAutosave(
      { openDocument: async (data, name) => (await this.openDocument(data, name, null)) === "open" ? store.session : null },
      this.carriedBack,
    );
    // a lost graphics card: copy the drawings at once and say so (graphicsLoss.ts). Capturing, as three.js's own listener is on the canvas.
    document.addEventListener("webglcontextlost", (e) => graphicsLost(e.target as Element | null, this.autosave, (message) => toast(message, "info")), true);
    // the desktop window's title and unsaved mark, and its close (a no-op in a browser)
    installShellWindow({
      title: () => (store.session ? store.fileName : null),
      sessions: () => this.drawings.map((d) => d.session),
      discard: async (session) => {
        await this.autosave?.forget(session);
      },
    });
    window.addEventListener("beforeunload", (e) => {
      // a reload for a new version carries the drawings across, changes and all (carry.ts)
      if (reloadingWithDrawings()) return;
      if (store.session?.dirty || this.drawings.some((d) => d.session.dirty)) {
        e.preventDefault();
        e.returnValue = "";
      }
    });

    // display modes and the active class decide which objects can be snapped to
    store.on(["display", "class"], () => this.snap.invalidate());
    // Show or Gray leaves other layers out of picking: what was selected on them leaves the selection too. Only as the
    // option changes: hiding, locking and saved views raise "display" as well, and a 3D selection can span layers
    let layerMode = store.layerMode;
    store.on("display", () => {
      if (store.layerMode === layerMode) return;
      layerMode = store.layerMode;
      dropUnpickableFromSelection(this.scene);
    });
    store.on(["session", "file", "selection", "layer", "class", "tool", "snap", "view", "display", "attrs"], () =>
      this.requestDraw(),
    );
    store.on(["layer", "display"], () => {
      this.view3d?.setVisibleLayers(this.layers3d(), this.scene.grayedLayers(store.activeLayerId));
      // the parts part by what is on show
      if (!exploded()) return;
      this.stale3d = true;
      if (this.seen3d) this.update3d();
    });
    // a rotated plan shows on design layers; a sheet layer or a symbol being edited shows unrotated
    store.on("layer", () => {
      if (!syncPlanRotation(this.view)) return;
      store.emit("view");
      this.requestDraw();
    });
    // a drawing laid out by page (pageCompose.ts) keeps the page in view when another design layer becomes
    // the reference: every layer is drawn at activeScale / layerScale, so the page point at the centre moves
    // by the ratio of the new scale to the old and the view's pixels per unit by its inverse, which keeps the
    // paper zoom
    let pageRef: { doc: unknown; layer: string | null; scale: number | null } | null = null;
    store.on("layer", () => {
      const doc = store.session?.doc ?? null;
      const id = store.activeLayerId;
      const active = id ? this.scene.layer(id) : undefined;
      const scale = active?.kind === "design" ? active.scale : null;
      const prev = pageRef;
      pageRef = { doc, layer: id, scale };
      if (!prev || prev.doc !== doc || prev.layer === id || prev.scale === null || scale === null || !composesByPage(doc)) return;
      const r = pageFactor(scale, prev.scale);
      if (r === 1) return;
      stopGlide();
      this.view.setCenterAndScale(this.view.cx * r, this.view.cy * r, this.view.scale / r);
      store.emit("view");
      this.requestDraw();
    });
    new ResizeObserver(() => this.renderer.resize()).observe(byId("canvas-wrap"));
    // View > Multiple View Panes: the plan and 3D views in two, three or four panes
    mountPanes(byId("canvas-wrap"), {
      resized: () => this.renderer.resize(),
      activate: (i) => (paneKind(i) === "plan" ? this.activatePlanPane(i) : this.activatePane(i)),
      placed: () => {
        this.queuePictures(true);
        this.queuePlanPictures();
      },
      view: (i) => this.paneView(i),
      menu: (i) => this.paneMenu(i),
    });
    onPanes(() => (this.panesApplied = this.applyPanes()));
    // Reset Multiple View Panes: the live 3D view back to its pane's standard view too, once it's shown
    onPanesReset(() => void this.panesApplied.then(() => livePane() >= 0 && this.view3d?.setView(startView(livePane()))));
    // View > Multiple View Panes > Create Floating View Pane: more views of the drawing, floating over it
    mountFloatingPanes(stage, {
      scene: this.scene,
      view: this.view,
      showing3d: () => store.view3d,
      look: () => this.look(),
      model3d: () => this.model3d(),
      takePlan: (at) => void this.takeFloatingPlan(at),
      take3d: (state) => void this.takeFloating3d(state),
    });
    stage.classList.toggle("two-panes", multiPane());
    // the plan panes' pictures follow the drawing, not the live plan's zoom
    store.on(["session", "file", "selection", "layer", "class", "display", "attrs"], () => this.queuePlanPictures());
    // with several panes, a press in the inactive live plan or live 3D pane makes it active first, then does what a press there does
    const activate =
      (to3d: boolean) =>
      (): void => {
        if (!multiPane() || store.view3d === to3d || (to3d ? livePane() : livePlanPane()) < 0) return;
        store.view3d = to3d;
        store.emit("view3d");
        this.requestDraw();
      };
    this.canvas.addEventListener("pointerdown", activate(false), true);
    byId("view3d-host").addEventListener("pointerdown", activate(true), true);
    registerSymbolEditor({ enter: (index) => this.enterSymbol(index), annotate: (id) => this.enterAnnotations(id), crop: (id) => this.enterCrop(id), design: (id) => this.enterDesign(id), returnToViewport: () => this.returnFromDesign(), exit: () => this.exitSymbol() });
    mountSymbolBar(byId("canvas-wrap"));
    mountDesignBar(byId("canvas-wrap"));
    mountGroupBar(byId("canvas-wrap"));
    mountSolidEditBar(byId("canvas-wrap"));
    mountLoftBar(byId("canvas-wrap"));
    mountAlignPlaneBar(byId("canvas-wrap"));
    mountPushPullBar(byId("canvas-wrap"));
    mountDeformBar(byId("canvas-wrap"));
    mountExtractBar(byId("canvas-wrap"));
    mountProjectBar(byId("canvas-wrap"));
    mountAnalysisBar(byId("canvas-wrap"));
    mountPoly3dBar(byId("canvas-wrap"));
    mountLocus3d();
    installCrosshair(this.canvas, byId("canvas-wrap"));
    installRulers(byId("stage"), () => this.requestDraw());
    registerOverlay(drawRulers);
    registerOverlay(drawOriginMarker);
    installAppearance();
    store.emit("session", "file");
    appStarted({
      scene: this.scene,
      view: this.view,
      palettes,
      controller: this.controller,
      snap: this.snap,
      canvas: this.canvas,
      requestDraw: () => this.requestDraw(),
      openDocument: async (bytes, name, options) => {
        // a symbol being edited, or a viewport's design layer, is left by the open: its view means nothing after it
        const layerId = options?.keepPlace && !store.symbolEdit && !store.viewportDesign ? store.activeLayerId : null;
        const { cx, cy, scale } = this.view;
        const camera = store.view3d ? this.view3d?.cameraState() : undefined;
        const opened = await this.openDocument(bytes, name, null, options?.replace ?? false, options?.source ?? null);
        // the newer copy may no longer have the layer: it opens fitted, as any drawing
        if (opened !== "open" || !layerId || !this.scene.layer(layerId)) return;
        this.putBack(layerId, { cx, cy, scale });
        if (camera) this.view3d?.setCameraState(camera);
      },
      openFile: (file) => this.openFile(file, Promise.resolve(null)),
      openAnyFile: (file, name, opts) => this.openAnyFile(file, name, opts),
      documentBytes: async () => (store.session ? documentBytes(store.session) : null),
      fit: (animate) => this.fit(animate),
      show3d: async () => {
        // with several panes, the live 3D view's pane made the active one (the active pane turned into one when none is)
        await this.focus3d();
        // the model waits for a pause in the edits (onDocChange): a look or render asked for now has the edits made so far
        clearTimeout(this.rebuild3dTimer);
        this.update3d();
        return this.view3d;
      },
      view3d: () => this.view3d,
      shownModel: () => (store.session ? { meshes: this.shownMeshes(store.session), layers: this.layers3d() } : null),
      show3dAlone: async () => {
        await this.view3dAlone();
        clearTimeout(this.rebuild3dTimer);
        this.update3d();
        return this.view3d;
      },
      show2d: () => this.topPlan(),
      renderMode: () => this.renderMode3d,
      setRenderMode: (mode) => this.setRenderMode(mode),
      setTool,
      setToolFrom: (id, obj) => this.controller.setToolFrom(id, obj),
      save: () => this.save(),
      writeDrawingAs: (format, out, ask, version) => this.writeDrawingAs(format, out, ask, version),
      keepDrawingIn: (name, source, saved) => this.keepDrawingIn(name, source, saved),
      frontDrawing: () => this.shown?.ref ?? null,
      drawings: () => this.drawings.filter((d) => !d.asleep).map((d) => d.ref),
      reload: () => this.reloadKeeping(),
    });
    // a reload for a new version (carry.ts), or a page the system ended, left its drawings to open again here
    void this.comeBack()
      .catch((err: unknown) => toast(`Could not open the drawings again: ${errorMessage(err)}`))
      .finally(carriedBack);
  }

  /** Modify > Edit Symbol: draws definition `index` alone, as the active layer, fitted in the window. */
  private enterSymbol(index: number): void {
    const s = store.session;
    if (!s) return;
    // from one symbol to another, Exit Symbol still goes back to where the first was opened
    // annotations being edited are left first: a symbol opens over the drawing, not over them
    if (store.symbolEdit?.viewport) this.exitSymbol();
    const from = store.symbolEdit?.from ?? { layerId: store.activeLayerId, cx: this.view.cx, cy: this.view.cy, scale: this.view.scale };
    const id = s.doc.openSymbol(index);
    if (!id) {
      toast("That symbol definition is no longer in the drawing.", "info");
      return;
    }
    const layer = from.layerId ? this.scene.layer(from.layerId) : undefined;
    // the 3D camera the drawing had before the first symbol opened, back in place when the symbol is left
    if (!store.symbolEdit) this.camBeforeSymbol = this.live3d && this.view3d ? this.view3d.cameraState() : null;
    store.symbolEdit = {
      index,
      from,
      // drawn at the scale of the layer it was opened from, as line weights and text sizes depend on it
      layer: { id, name: symbolNameOf(s.doc, index), title: "", kind: "design", scale: layer?.kind === "design" ? layer.scale : 1, visibility: "visible", objectCount: 0 },
    };
    this.switchedSymbol(id);
    // the 3D view shows the symbol alone, fitted; the plan is fitted too, for when the view is switched to 2D
    this.refresh3dModel();
    this.fit();
    if (store.view3d) this.fitPlan();
  }

  /** The 3D model is built again at its next showing, or now when the 3D view is in use. */
  private refresh3dModel(): void {
    this.stale3d = true;
    if (this.seen3d) this.update3d();
  }

  /**
   * Edit Annotations: a sheet viewport's annotations as the active layer, at the viewport's scale,
   * over what the viewport shows, the picture staying where it was on screen.
   */
  private enterAnnotations(viewportId: string): void {
    const s = store.session;
    const vp = s?.doc.viewport(viewportId);
    const sheet = s && vp ? s.doc.object(viewportId)?.layerId : undefined;
    if (!s || !vp || !sheet || store.symbolEdit) return;
    const id = s.doc.openAnnotations(viewportId);
    if (!id) {
      toast("That viewport has no annotations to open.", "info");
      return;
    }
    const k = vp.scale;
    const from = { layerId: sheet, cx: this.view.cx, cy: this.view.cy, scale: this.view.scale };
    const name = vp.name.trim() || "Viewport";
    store.symbolEdit = {
      index: -1,
      viewport: viewportId,
      from,
      // annotations are at the viewport's scale, as a design layer at it is
      layer: { id, name, title: "", kind: "design", scale: k, visibility: "visible", objectCount: 0 },
    };
    this.switchedSymbol(id);
    this.view.cx = from.cx * k;
    this.view.cy = from.cy * k;
    this.view.scale = from.scale / k;
    store.emit("view");
  }

  /**
   * Edit Crop: a sheet viewport's crop as the active layer, at the viewport's scale, over all the viewport can show
   * (faint outside the crop), the picture staying where it was on screen. The crop is selected, its grips ready to
   * drag; a viewport cropped to its box has that box to reshape (beginCropEdit).
   */
  private enterCrop(viewportId: string): void {
    const s = store.session;
    const vp = s?.doc.viewport(viewportId);
    const sheet = s && vp ? s.doc.object(viewportId)?.layerId : undefined;
    if (!s || !vp || !sheet || store.symbolEdit) return;
    const begin = attempt("Edit Crop", (e) => beginCropEdit(e, viewportId))?.value;
    if (!begin) return;
    const id = s.doc.openCrop(viewportId);
    if (!id) {
      toast("That viewport has no crop object to open.", "info");
      return;
    }
    const k = vp.scale;
    const from = { layerId: sheet, cx: this.view.cx, cy: this.view.cy, scale: this.view.scale };
    const name = vp.name.trim() || "Viewport";
    store.symbolEdit = {
      index: -1,
      viewport: viewportId,
      part: "crop",
      from,
      begin,
      layer: { id, name, title: "", kind: "design", scale: k, visibility: "visible", objectCount: 0 },
    };
    this.switchedSymbol(id);
    this.controller.setTool("select");
    // a control left in focus would take Delete and the arrow keys from the crop
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setSelection(s.doc.objects(id).filter((o) => o.parentId === null).map((o) => o.id));
    this.view.cx = from.cx * k;
    this.view.cy = from.cy * k;
    this.view.scale = from.scale / k;
    store.emit("view");
  }

  /**
   * Edit Design Layer: the design layer a sheet viewport shows becomes the active layer, with the viewport's layer and
   * class visibilities while it is edited, zoomed to the part the viewport shows. Changes nothing in the drawing.
   */
  private enterDesign(viewportId: string): void {
    const s = store.session;
    const info = s?.doc.viewport(viewportId);
    const sheet = s && info ? s.doc.object(viewportId)?.layerId : undefined;
    if (!s || !info || !sheet || store.symbolEdit || store.viewportDesign) return;
    const first = firstShownLayer(info);
    if (!first) {
      toast("This viewport shows no design layer.", "info");
      return;
    }
    const from = { layerId: sheet, cx: this.view.cx, cy: this.view.cy, scale: this.view.scale, selection: [...store.selection] };
    store.viewportDesign = { viewport: viewportId, from, ...viewedVisibility(info) };
    setActiveLayer(first.id);
    setSelection([]);
    const m = this.scene.viewports(sheet).find((v) => v.id === viewportId)?.m;
    if (m) this.view.fit(designRegion(m, info.box));
    store.emit("view");
    store.emit("layer");
    this.requestDraw();
  }

  /** Return to Viewport: back to the sheet, the view and the selection the viewport's design layer was opened from. */
  private returnFromDesign(): void {
    const d = store.viewportDesign;
    if (!d) return;
    store.viewportDesign = null;
    if (d.from.layerId) setActiveLayer(d.from.layerId);
    this.view.cx = d.from.cx;
    this.view.cy = d.from.cy;
    this.view.scale = d.from.scale;
    const doc = store.session?.doc;
    setSelection(d.from.selection.filter((id) => doc?.object(id) !== null));
    store.emit("view");
    store.emit("layer");
    this.requestDraw();
  }

  /** Exit Symbol (or Exit Viewport Annotation, or Exit Crop): back to the layer and view the symbol was opened from. */
  private exitSymbol(): void {
    const e = store.symbolEdit;
    if (!e) return;
    const cam = this.camBeforeSymbol;
    this.camBeforeSymbol = null;
    // a crop being left becomes the viewport's crop while its crop object is still the layer
    if (e.part === "crop" && e.viewport && store.session) {
      const { session } = store;
      const [vp, sheet] = [e.viewport, e.from.layerId];
      const left = attempt("Edit Crop", (s) => finishCrop(s, vp, e.begin, () => (sheet ? viewportDrawing(session.doc, sheet, vp) : null)));
      if (left?.value) toast(left.value, "info");
    }
    store.session?.doc.openSymbol(null);
    store.session?.doc.openAnnotations(null);
    store.symbolEdit = null;
    // a title block layout being left: the title blocks drawn from it are drawn again (titleBlockLayoutEdit.ts)
    if (e.index >= 0 && !e.viewport) returnFromTitleBlockLayout(e.index);
    this.switchedSymbol(e.from.layerId);
    this.view.cx = e.from.cx;
    this.view.cy = e.from.cy;
    this.view.scale = e.from.scale;
    store.emit("view");
    // the viewport stays picked after its crop is edited, to see the crop and drag it further
    if (e.part === "crop" && e.viewport && store.session?.doc.object(e.viewport)) setSelection([e.viewport]);
    // viewport annotations leave the 3D view as they were
    if (e.viewport) return;
    // the whole drawing comes back in 3D, from the camera it had before Edit Symbol
    this.refresh3dModel();
    if (this.live3d && this.view3d) {
      if (cam) this.view3d.setCameraState(cam);
      else this.view3d.fit();
    }
  }

  /** After opening or leaving a symbol: redraw everything, with `layerId` active and nothing selected. */
  private switchedSymbol(layerId: string | null): void {
    this.scene.invalidate({ kind: "all", ids: [] });
    this.snap.invalidate();
    this.controller.cancel();
    store.activeLayerId = layerId;
    store.editGroupId = null;
    store.selection = new Set<string>();
    reconcile();
    store.emit("session", "layer", "selection");
  }

  requestDraw(): void {
    this.text.reposition();
    this.renderer.requestDraw();
  }

  /** View > Fit to Objects: the selection fitted in the window (the 3D view keeping its direction), or with nothing selected the visible drawing. */
  fitObjects(): void {
    const v = this.view3d;
    if (store.selection.size === 0) this.fit(true);
    else if (store.view3d && v) {
      const ids = this.withParts(store.selection);
      void glide3d(v, () => v.fitObjects(ids, this.flatPointsOf(store.selection, v.idsWithFaces())));
    } else zoomToSelection(this.scene, this.view);
  }

  /**
   * The points that hold the 2D objects among `ids`, which lie on their layers' planes: a line's or a shape's own, and the
   * plan box's corners of anything else with no face in 3D (`faced` has the ids that do): a text, a group, a symbol.
   */
  private flatPointsOf(ids: ReadonlySet<string>, faced: ReadonlySet<string>): Vec3[] {
    const s = store.session;
    const out: Vec3[] = [];
    if (!s) return out;
    const boxed = new Map<string, Set<string>>();
    for (const id of ids) {
      if (faced.has(id)) continue;
      const curve = s.curvePoints(id);
      if (curve) for (const p of curve.points) out.push([p[0]!, p[1]!, p[2]!]);
      else {
        const layer = s.doc.object(id)?.layerId;
        if (layer) (boxed.get(layer) ?? boxed.set(layer, new Set()).get(layer)!).add(id);
      }
    }
    for (const l of s.doc.layers()) {
      const own = boxed.get(l.id);
      if (!own) continue;
      const z = l.elevation ?? 0;
      for (const { id, bbox } of this.scene.topLevelEntries(l.id, store.editGroupId)) if (bbox && own.has(id)) out.push([bbox.x0, bbox.y0, z], [bbox.x1, bbox.y1, z]);
    }
    return out;
  }

  /** Objects `ids` and every object inside them, as the 3D view names the parts it draws. */
  /** Line Render Options' dash style for Dashed Hidden Line, in mm at the active design layer's scale; null for the view's own dashes. */
  private dashes3d(): readonly number[] | null {
    const style = store.viz3d.lineRender.dashStyle;
    const layer = store.session?.doc.layers().find((l) => l.id === store.activeLayerId);
    return style < 0 ? this.scene.dashPattern(style, layer?.kind === "design" ? layer.scale : 1) : null;
  }

  private withParts(ids: ReadonlySet<string>): Set<string> {
    return new Set([...ids, ...this.scene.expand(ids).map((e) => e.obj.id)]);
  }

  /** Fits the visible drawing in the window, moving there as Preferences say when `animate`; keeps the scale when nothing is drawn. */
  fit(animate = false): void {
    const v = this.view3d;
    if (store.view3d && v) {
      if (animate) void glide3d(v, () => v.fit());
      else v.fit();
      return;
    }
    this.fitPlan(animate);
  }

  /**
   * The view a drawing first shows: everything drawn, as Fit gives, unless that is far larger than
   * what the active layer draws. Something then lies far off on another layer (stray geometry, as
   * drawings that came from other programs often keep, or a layer at another scale), and fitting it
   * all would show the drawing as a dot: the active layer alone is fitted. So are a few objects far off on any layer
   * (scene.mainBounds): the drawing opens without them. Fit still fits it all.
   */
  private fitOpening(): void {
    const all = store.view3d && this.view3d ? null : this.scene.drawnBounds(store.activeLayerId);
    const own = all && store.activeLayerId ? this.scene.layerBounds(store.activeLayerId) : null;
    const side = (b: { x0: number; y0: number; x1: number; y1: number }): number => Math.max(b.x1 - b.x0, b.y1 - b.y0);
    if (all && own && side(own) > 0 && side(all) > OPENING_FAR * side(own)) {
      stopGlide();
      // a drawing laid out by page opens on its page: the layers near the active one, not the stray geometry far off
      const page = composesByPage(store.session?.doc) && store.activeLayerId ? this.scene.nearBounds(store.activeLayerId, OPENING_FAR * side(own)) : null;
      this.view.fit(page ?? own);
      store.emit("view");
      this.requestDraw();
      return;
    }
    // a few objects far off (no more than one in a hundred) that make the drawing several times larger: it opens without them
    const main = all && !composesByPage(store.session?.doc) ? this.scene.mainBounds(store.activeLayerId) : null;
    if (all && main && main.left > 0 && main.left <= OPENING_STRAY_SHARE * main.total && side(all) > OPENING_STRAY * side(main.box)) {
      stopGlide();
      this.view.fit(main.box);
      store.emit("view");
      this.requestDraw();
    } else this.fit();
  }

  /** The plan fitted to what the active layer draws; also run behind the 3D view, so 2D shows the same thing when switched to. */
  private fitPlan(animate = false): void {
    const b = this.scene.drawnBounds(store.activeLayerId);
    const change = (): void => {
      if (b) {
        this.view.fit(b);
      } else if (ownLayout()) {
        // nothing drawn: about what a sheet of paper shows at the layer's scale (21 m at 1:100), so a first wall fits in the window
        const half = (EMPTY_PAGE_MM / 2) * (store.session?.doc.layers().find((l) => l.id === store.activeLayerId)?.scale || 1);
        this.view.fit({ x0: -half, y0: -half * 0.7, x1: half, y1: half * 0.7 });
      } else {
        this.view.cx = 0;
        this.view.cy = 0;
      }
    };
    if (animate) glide(this.view, change);
    else {
      stopGlide();
      change();
      store.emit("view");
    }
    this.requestDraw();
  }

  private async openPicker(): Promise<void> {
    let picked: PickedFile | null = null;
    // the readers of the formats the user opens warmed while the picker is open (formatWarm.ts), and the worksheet
    // reader's always: CSV and spreadsheets are small, so its module's one-time compile (about 1.4 ms) would be most of a
    // cold first read (worksheetRoute.check.ts); warmFormat keeps one promise per format, so this runs once a page
    warmRecentFormats();
    void warmFormat("worksheet");
    try {
      picked = await pickFile(false, true);
      if (picked) await this.openPicked(picked);
    } catch (err) {
      toast(`Could not open ${picked?.name ?? "the file"}: ${errorMessage(err)}`);
    }
  }

  /**
   * A file picked with File > Open or the start screen's Open: it opens as a drawing of its own, named
   * after the file (openNamed). Open never imports into the drawing already open. Anything Rodeo can't
   * read is refused by name.
   */
  private async openPicked(picked: PickedFile): Promise<void> {
    await this.during(this.openNamed(picked.file, picked.name, picked.handle, null, []));
  }

  /**
   * Opens any file Rodeo reads as a drawing of its own, named after it, as File > Open does, with
   * nothing imported into the drawing already open. `handle` or `source` is the file behind it: kept as
   * the drawing's save target only when Rodeo writes the file's format. Resolves true when a drawing opened.
   */
  async openAnyFile(file: Blob, name: string, opts: { handle?: FileSystemFileHandle | null; source?: DocumentSource | null } = {}): Promise<boolean> {
    return this.during(this.openNamed(file, name, opts.handle ?? null, opts.source ?? null, []));
  }

  /**
   * A file opened as a drawing of its own (openPicked, openAnyFile, a drop with no drawing open, Open
   * Recent). A Vectorworks drawing (by its header, or a .vwx or .sta name) opens as it always has. A DWG,
   * Photoshop, picture, Revit or Archicad file makes its own drawing. Any other file comes into a new
   * drawing named after it, which the import goes into. The handle or source is read as a Vectorworks
   * file only when it is one; otherwise it becomes the drawing's save target once the drawing is made,
   * and only when Rodeo writes the file's format (keptAs). `inPlace` puts the drawing in the front tab
   * (Revert). Resolves true when a drawing opened.
   */
  private async openNamed(file: Blob, name: string, handle: FileSystemFileHandle | null, source: DocumentSource | null, siblings: readonly File[], inPlace = false): Promise<boolean> {
    const raw = file instanceof File ? file : new File([file], name, { type: file.type });
    if (refuseTooSmall(raw, name)) return false;
    const f = await readableOrToast(raw, name, handle);
    if (!f) return false;
    // the file's format is known from its name, before any of its bytes are read: its reader warms now (formatWarm.ts),
    // so the read below runs warm if the warm-up has finished, and the cold route if not
    warmFormatOf(name);
    noteFormatOpened(name);
    const head = await headOf(f);
    const gate = await misnamedGate(f, name);
    if (gate && "refuse" in gate) {
      toast(gate.refuse);
      tellFileIn(f, name, { error: gate.refuse });
      return false;
    }
    if (gate && "rename" in gate) {
      toast(misnamedToast(gate.label, name), "info");
      return this.openNamed(gate.file, gate.rename, null, null, siblings, inPlace);
    }
    if (looksLikeVectorworks(head) || looksLikeMcd(head) || (/\.(vwx|sta)$/i.test(name) && !pictureKindOf(head))) {
      const opened = await this.openDocument(f, name, handle, inPlace, source);
      tellFileIn(f, name, opened);
      return opened === "open";
    }
    if (looksLikeRodeo(head) || isRodeoName(name)) {
      const opened = await this.openRodeo(f, name, handle, inPlace, source);
      tellFileIn(f, name, opened);
      return opened === "open";
    }
    const named = keptAs({ name, handle, source });
    // the file is already open in a tab: that tab comes to the front
    if (!inPlace) {
      const open = (named.handle && (await this.tabOfHandle(named.handle))) || this.tabMadeFrom(file);
      if (open) {
        this.switchDrawing(open);
        toast(`${name} is open already.`, "info");
        return false;
      }
    }
    const before = store.session;
    // whether the file is kept with the drawing as its source: a file of another format that the drawing is made from
    // (not a picture, Photoshop file or spreadsheet, which are part of the drawing)
    let kept = false;
    try {
      if (/\.(dwg|dgn|svgz?|plt|hpgl|hpg|hgl|dwfx?)$/i.test(name)) {
        kept = true;
        await this.openDwg(f, name, { siblings }, named);
      } else if (isPsdHead(head) || pictureKindOf(head) || !importsIntoDrawing(name) || isRigName(name)) {
        kept = !(isPsdHead(head) || pictureKindOf(head) || isWorksheetFile(name));
        await this.openFile(f, Promise.resolve(null), siblings, true);
      } else {
        kept = !isWorksheetFile(name);
        // the blank drawing named after the file, which the import goes into. The file becomes its save
        // target only once something came in: a failed import must not leave an empty drawing that Save
        // would write over the file.
        await this.newDrawing(false, namedAs(name), inPlace);
        const made = store.session;
        if (!made || made === before) return false;
        await this.openFile(f, Promise.resolve(null), siblings);
        if ((named.handle || named.source) && store.session === made && holdsObjects(made.doc)) this.nameFront(named);
      }
    } catch (err) {
      toast(`Could not read ${name}: ${errorMessage(err)}`);
      return false;
    }
    const made = store.session !== null && store.session !== before;
    if (made && store.session) {
      // the drawing is the file as it was read, as a .vwx is when it opens: nothing to save yet
      store.session.markSaved();
      // a file of another format that brought objects in is kept with the drawing (drawingSources.ts), unless a Rhino
      // file kept it already (meshImport's keepRhinoSource); the drawing's first edit marks it edited
      if (kept && holdsObjects(store.session.doc)) {
        const session = store.session;
        if (!sourcesOf(session).some((k) => k.role === "opened" && k.name === name)) keepSource(session, { name, format: formatOfName(name) ?? "", role: "opened", blob: f });
        watchEdits(session);
      }
      store.emit("session", "file");
      // only a file that became the drawing's save target (the import brought something in) is a recent one
      if (store.handle && named.handle && store.handle === named.handle) void rememberRecent(named.handle);
    }
    return made;
  }

  /**
   * File > New and the hub's New drawing: a blank drawing (blank.ts), in feet and inches where this
   * browser's region measures in them and millimetres elsewhere, opens as "Untitled n" as a
   * template does. Asked for by the person (`asked`: not a drawing made to import a file into), it
   * comes with a white canvas in a look whose new documents have one (Photoshop: raster/newDocument.ts).
   * `named` makes it a drawing of a file instead (openNamed), and `inPlace` puts it in the front tab.
   */
  private async newDrawing(asked = false, named: NamedFile | null = null, inPlace = false): Promise<void> {
    try {
      const blank = blankDrawing(imperialRegion() ? "ftin" : "mm");
      const canvas = asked ? lookCanvas()?.newCanvas : undefined;
      const data = canvas ? await import("./raster/newDocument.ts").then((m) => m.withNewCanvas(blank, canvas)) : blank;
      await this.openUntitled(data, undefined, named, inPlace);
      // a new drawing starts in plan, not in the 3D view the last one was left in (unless the look shows only 3D)
      if (store.view3d && !multiPane() && !lookCanvas()?.start3d) this.topPlan();
    } catch (err) {
      toast(`Could not start a drawing: ${errorMessage(err)}`);
    }
  }

  /**
   * A .dwg opened with File > Open, or dropped with no drawing open: its objects in a new drawing named
   * after it. `named` null makes it an untitled drawing instead (New from Template).
   */
  private async openDwg(file: Blob, name: string, options: ImportOptions = {}, named: NamedFile | null = namedAs(name)): Promise<void> {
    await openDwgBytes(new Uint8Array(await file.arrayBuffer()), name, () => this.newDrawing(false, named), this.scene, this.view, options);
  }

  /**
   * Opens `data` as the next "Untitled n", with no file behind it: Save asks where it goes. `from`
   * names the template it came from, for the loading card and a failure. `named` opens it as a drawing
   * of that file instead (named after it, its file kept as keptAs keeps it), and `inPlace` puts it in the front tab.
   */
  private async openUntitled(data: Uint8Array | Blob, from?: string, named: NamedFile | null = null, inPlace = false): Promise<Opened> {
    const before = store.session;
    const name = named?.name ?? `Untitled ${this.untitledCount + 1}.rodeo`;
    const opened = await this.openReading(from ?? name, async () => ({ data, name, handle: null }), inPlace);
    if (store.session === before) return opened;
    if (named) this.nameFront(named);
    else {
      this.untitledCount++;
      this.untitled = true;
    }
    return opened;
  }

  /**
   * The drawing in front is kept in `source` as `name`, without being reopened (ext.ts keepDrawingIn). It is
   * marked saved only when `saved` says nothing was edited while the file was written.
   */
  private keepDrawingIn(name: string, source: DocumentSource, saved: boolean): void {
    const session = store.session;
    if (!session) return;
    this.nameFront({ name, handle: null, source });
    if (saved) session.markSaved();
    store.emit("session", "file");
  }

  /**
   * Gives the drawing in front the name of the file it was opened from. Its handle or cloud source is its
   * save target (Save writes back to it); with neither, Save asks where it goes.
   */
  private nameFront(file: NamedFile): void {
    const d = this.shown;
    if (!d) return;
    const untitled = isUntitledAs(file);
    d.name = file.name;
    store.fileName = file.name;
    d.handle = file.handle;
    store.handle = file.handle;
    d.untitled = untitled;
    this.untitled = untitled;
    if (d.source !== file.source) {
      d.source = file.source;
      document.body.classList.toggle("read-only", !!d.source?.readOnly);
      documentChanged(d.session, d.source);
    }
    store.emit("session", "file");
    this.redrawTabs();
  }

  /**
   * A Revit project opens as a new drawing of its model (revitFile.ts), named for the project, with
   * no file behind it: Save asks where it goes. The loading card says each step of the import, and
   * its X stops it. Once open, a note says what came in and what was drawn as boxes or left out.
   */
  private async openRevitModel(bytes: Uint8Array, fileName: string): Promise<void> {
    const before = store.session;
    let made: RevitDrawing | null = null;
    // the drawing made again with more elements in full, from the worker once this one is open
    let tab: OpenDrawing | null = null;
    let detail: { drawing: RevitDrawing; count: number } | null = null;
    // stops the read: the loading card's X, or the drawing's tab closing while the slower pass still runs
    const stop = new AbortController();
    const opened = await this.openReading(fileName, async (say, signal) => {
      signal.addEventListener("abort", () => stop.abort());
      const drawing = await revitModelDrawing(bytes, fileName, (step) => say(`${step}…`), stop.signal, (d, count) => {
        if (tab) void this.detailRevit(tab, d, count);
        else detail = { drawing: d, count };
        tab = null;
      });
      made = drawing;
      return { data: drawing.bytes, name: fileName, handle: null };
    }, false, null, bytes.length);
    // a model with nothing of the building in it is no success: it is said plainly, its card asks for the file, and the
    // report carries what the reader says of its own read
    const drawn = made as RevitDrawing | null;
    const empty = opened === "open" && drawn !== null && cameInEmpty(drawn.written);
    tellFileIn(bytes, fileName, empty ? { error: openedEmptyMessage(fileName) } : opened);
    if (drawn && opened === "open") note(`Revit read: ${Object.entries(drawn.reader).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    if (empty && drawn) reportFailure("open", new Error(openedEmptyMessage("A Revit file")), { mb: reportSize(bytes.length), kind: extensionOf(fileName), ...drawn.reader });
    if (store.session === before || !drawn) return;
    this.untitled = true;
    if (empty) toast(openedEmptyMessage(fileName));
    else toast(revitSummary(drawn), "info");
    made = null;
    const early = detail as { drawing: RevitDrawing; count: number } | null;
    detail = null;
    if (!this.shown) return stop.abort();
    if (early) return void this.detailRevit(this.shown, early.drawing, early.count);
    tab = this.shown;
    const { ref } = tab;
    const forget = onDrawingClosed((d) => {
      if (d !== ref) return;
      stop.abort();
      tab = null;
      forget();
    });
  }

  /**
   * A Revit model's drawing `d`, open as it came in, takes the place of `drawing`, the same made again
   * with `count` more elements drawn in full instead of as boxes, while it is still untouched (nothing
   * done, so nothing to undo, and not saved). Its tab, layer and view stay as they were.
   */
  private async detailRevit(d: OpenDrawing, drawing: RevitDrawing, count: number): Promise<void> {
    const untouched = (): boolean => this.drawings.includes(d) && !d.asleep && !d.handle && !d.session.canUndo() && !d.session.canRedo();
    const missed = (): void => {
      if (this.drawings.includes(d)) toast(`${count.toLocaleString()} more ${count === 1 ? "element" : "elements"} of ${baseName(d.name)} can now be drawn in full. Open the Revit file again.`, "info");
    };
    if (!untouched()) return missed();
    let session: EditSession;
    try {
      session = await openVwxStream(bytesSource(drawing.bytes), d.name, inflater());
    } catch {
      return;
    }
    if (!untouched() || (d === this.shown && leaveRefusal())) return missed();
    const front = d === this.shown;
    if (front) this.stash();
    const camera = front && this.view3d?.visible ? this.view3d.cameraState() : null;
    const next: OpenDrawing = {
      ...d,
      session,
      fileSize: drawing.bytes.length,
      layerId: d.layerId && session.doc.layers().some((l) => l.id === d.layerId) ? d.layerId : null,
      selection: new Set<string>(),
      ref: this.drawingRef(() => next),
      behindScene: null,
      unlisten: session.onChange((e) => this.changedBehind(next, e)),
    };
    this.drawings[this.drawings.indexOf(d)] = next;
    d.unlisten();
    drawingClosed(d.ref, next.ref);
    if (front) {
      this.present(next);
      if (camera) this.view3d?.setCameraState(camera);
    }
    toast(`${count.toLocaleString()} more ${count === 1 ? "element" : "elements"} of ${baseName(d.name)} now drawn in full.`, "info");
  }

  /** Opens the Archicad project `file` (named `fileName`) as a new drawing of its model, made off the page; says what came in. */
  private async openArchicadModel(file: Blob, fileName: string): Promise<void> {
    const before = store.session;
    let made: ArchicadDrawing | null = null;
    const opened = await this.openReading(fileName, async (say, signal) => {
      const drawing = await archicadModelDrawing(file, fileName, (step) => say(`${step}…`), signal);
      made = drawing;
      return { data: drawing.bytes, name: fileName, handle: null };
    });
    const drawn = made as ArchicadDrawing | null;
    // as openRevitModel: a project with nothing drawn in it but its layouts' title blocks is no success (one of 2D drawings alone is)
    const empty = opened === "open" && drawn?.reader !== undefined;
    tellFileIn(file, fileName, empty ? { error: openedEmptyMessage(fileName) } : opened);
    if (empty) reportFailure("open", new Error(openedEmptyMessage("An Archicad file")), { mb: reportSize(file.size), kind: extensionOf(fileName), ...drawn.reader });
    if (store.session === before || !drawn) return;
    this.untitled = true;
    addArchicadCameras(drawn.cameras, savedViews());
    if (empty) toast(openedEmptyMessage(fileName));
    else toast(archicadSummary(drawn), "info");
  }

  /**
   * File > New from Template…: a template (.sta, or any drawing) opens as "Untitled n", with no
   * file behind it, so the template stays as it was and Save asks where the new drawing goes.
   */
  private async newFromTemplate(): Promise<void> {
    let picked: PickedFile | null = null;
    try {
      picked = await pickFile(true);
      if (picked) await this.openTemplate(picked);
    } catch (err) {
      toast(`Could not open ${picked?.name ?? "the template"}: ${errorMessage(err)}`);
    }
  }

  /**
   * A file picked for New from Template. A Vectorworks drawing (by its header) opens as "Untitled n".
   * Any other file is opened the way File > Open takes it, as a new drawing: a DWG opens as one, and
   * a picture, Revit or Archicad file makes its own. A DXF, PDF, 3D model or worksheet imports into a
   * blank drawing made first, since an import needs one open. A file Rodeo can't read is refused by
   * name, with no drawing made.
   */
  private async openTemplate(picked: PickedFile): Promise<void> {
    const { name } = picked;
    const raw = picked.file instanceof File ? picked.file : new File([picked.file], name);
    if (refuseTooSmall(raw, name)) return;
    const file = await readableOrToast(raw, name, picked.handle);
    if (!file) return;
    const gate = await misnamedGate(file, name);
    if (gate && "refuse" in gate) {
      toast(gate.refuse);
      tellFileIn(file, name, { error: gate.refuse });
      return;
    }
    if (gate && "rename" in gate) {
      toast(misnamedToast(gate.label, name), "info");
      await this.openTemplate({ name: gate.rename, file: gate.file, handle: null });
      return;
    }
    const head = await headOf(file);
    if (looksLikeVectorworks(head)) {
      tellFileIn(file, name, await this.openUntitled(file, name));
      return;
    }
    // a .vwx or .sta without the Vectorworks header is not a drawing, so it gets the plain refusal
    if (/\.(vwx|sta)$/i.test(name) && !pictureKindOf(head)) {
      const why = notOpenable(name);
      toast(why);
      tellFileIn(file, name, { error: why });
      return;
    }
    // a DWG or DGN dropped with a drawing open would be imported into it; a template is a drawing of its own
    if (/\.(dwg|dgn|svgz?|plt|hpgl|hpg|hgl|dwfx?)$/i.test(name)) {
      await this.openDwg(file, name, {}, null);
      return;
    }
    // (a rig makes its own drawing, once read: openFile)
    if (importsIntoDrawing(name) && !isRigName(name)) await this.newDrawing();
    await this.openFile(file, Promise.resolve(null), [], true);
  }

  /** A file dropped on the window: a .dxf, .dwg, .pdf, .emf or 3D model (.obj, .glb, .gltf, .3ds, .stl, .ifc, .usd, .3dm, .stp, .step, .stpz, .igs, .iges, .sldprt, .ipt, .fcstd, .f3d, .prt, .par, .psm, .catpart, .ics, .ad_prt, .ad_smp, .eprt, .pvz, .x_t, .x_b, .shapr, .plasticity, .fbx, .dae, .kmz, .blend, .ply, .3mf, .gdtf, .mvr, .skp, .ndw) is imported into the open drawing (a DWG or model into a new one when none is open), a .csv, .tsv, .dif, .slk or .xlsx as a worksheet, a Revit project opens as a drawing of its model (a family's or template's details are shown), anything else is opened (with its handle, when the browser gave one). */
  private async openFile(file: File, handle: Promise<FileSystemFileHandle | null>, all: readonly File[] = [], own = false): Promise<void> {
    if (refuseTooSmall(file, file.name)) return;
    const h = await handle;
    const ready = await readableOrToast(file, file.name, h);
    if (!ready) return;
    file = ready;
    const gate = await misnamedGate(file, file.name);
    if (gate && "refuse" in gate) {
      toast(gate.refuse);
      tellFileIn(file, file.name, { error: gate.refuse });
      return;
    }
    if (gate && "rename" in gate) {
      toast(misnamedToast(gate.label, file.name), "info");
      await this.openFile(gate.file, Promise.resolve(null), all, own);
      return;
    }
    // a .rodeo file opens as a drawing of its own, with the files it kept (openRodeo); a Vectorworks file named .rodeo opens as what it is
    const first = await headOf(file);
    if (looksLikeRodeo(first) || (isRodeoName(file.name) && !looksLikeVectorworks(first))) {
      tellFileIn(file, file.name, await this.openRodeo(file, file.name, await handle, false, null));
      return;
    }
    // a Photoshop document, by its signature: a new drawing of its layers (features/photoshop)
    if (isPsdHead(await headOf(file))) {
      await this.openPsd(file, file.name);
      return;
    }
    // a picture is known by its bytes, whatever its name says
    if (pictureKindOf(await headOf(file))) {
      await this.openPicture(file, file.name);
      return;
    }
    // the other files dropped with it may be the external references it needs
    const siblings = all.filter((f) => f !== file);
    if (/\.dxf$/i.test(file.name)) {
      await importDroppedDxf(file, this.scene, this.view, { siblings });
      return;
    }
    // a MicroStation DGN comes in as a DWG does
    if (/\.(dwg|dgn|svgz?|plt|hpgl|hpg|hgl|dwfx?)$/i.test(file.name)) {
      if (store.session) await importDroppedDwg(file, this.scene, this.view, { siblings });
      else {
        try {
          await this.openDwg(file, file.name, { siblings });
        } catch (err) {
          toast(`Could not read ${file.name}: ${errorMessage(err)}`);
        }
      }
      return;
    }
    if (/\.pdf$/i.test(file.name)) {
      await importPdf(file, this.scene, this.view);
      return;
    }
    // a BCF file's issues: saved views and a worksheet in the open drawing (bcfImport.ts)
    if (/\.(bcf|bcfzip)$/i.test(file.name)) {
      if (!store.session) await this.newDrawing(false, namedAs(file.name));
      await (await import("./bcfImport.ts")).importBcf(file);
      return;
    }
    if (isMetafile(file.name)) {
      await importMetafile(file, this.scene, this.view);
      return;
    }
    // GIS data: a shapefile (with its .dbf, .prj… dropped beside it), GeoJSON, KML, and a KMZ with no 3D model
    // in it (one with a model is a Collada one), through the shapefile import
    const zipped = /\.zip$/i.test(file.name) ? await zipHolds(file) : null;
    if (/\.shp$/i.test(file.name) || zipped === "shp" || (isGeoName(file.name) && !(await kmzHoldsModel(file)))) {
      if (!store.session) await this.newDrawing(false, namedAs(file.name));
      await importShapefiles(/\.shp$/i.test(file.name) ? all.length ? all : [file] : [file], this.scene, this.view);
      return;
    }
    // a LandXML or CityGML model is most often a plain .xml, known by its root element, and a CityJSON one a plain .json, by its "type"; an IFC-JSON .json, by its IFC entities
    const jsonHead = /\.jsonl?$/i.test(file.name) ? await textHead(file) : "";
    const xml = /\.xml$/i.test(file.name) ? xmlModelFormat(await textHead(file)) : /\.jsonl?$/i.test(file.name) ? jsonModelFormat(jsonHead) ?? (isIfcJsonHead(jsonHead) ? "ifc" : null) : null;
    // a My Virtual Rig scene (a lighting rig) comes into the open drawing, or into a new one named after it when none is
    // open or it is opened as its own (`own`); that one is made once the rig has been read, so a file that can't be read
    // leaves no empty drawing behind (meshImport.ts importMvrFile)
    if (isRigName(file.name)) {
      await importMvrFile(file, this.scene, this.view, own || !store.session ? () => this.newDrawing(false, namedAs(file.name)) : undefined);
      return;
    }
    if (meshFormat(file.name) || zipped === "obj" || zipped === "3ds" || zipped === "ifc" || xml) {
      // a model dropped with no drawing open comes into a new, untitled one; an OBJ brings the .mtl and pictures dropped with it
      if (!store.session) await this.newDrawing(false, namedAs(file.name));
      await importMesh(file, this.scene, this.view, undefined, { siblings, format: zipped === "obj" || zipped === "3ds" || zipped === "ifc" ? zipped : (xml ?? undefined) });
      return;
    }
    // a plain .zip holding one file Rodeo opens is opened as that file, under its own name (its folders and __MACOSX left out)
    if (/\.zip$/i.test(file.name) && !zipped) {
      let one: ReturnType<typeof zipOneOpenable>;
      try {
        one = zipOneOpenable(file.name, new Uint8Array(await file.arrayBuffer()));
      } catch (err) {
        toast((err as Error).message, "info");
        return;
      }
      if (one) {
        // with what the zip holds beside it: a .gltf's buffers and pictures
        const beside = one.beside.map((f) => new File([new Uint8Array(f.data())], f.name));
        await this.openFile(new File([new Uint8Array(one.bytes)], one.name), Promise.resolve(null), [...beside, ...all], own);
        return;
      }
    }
    if (isRevitName(file.name)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isRevitModelName(file.name)) await this.openRevitModel(bytes, file.name);
        else await showRevitFile(bytes, file.name, this.view);
      } catch (err) {
        toast(`Could not read ${file.name}: ${errorMessage(err)}`);
      }
      return;
    }
    if (isArchicadName(file.name)) {
      await this.openArchicadModel(file, file.name);
      return;
    }
    const advice = exportAdvice(file.name);
    if (advice) {
      toast(`${advice}.`, "info");
      return;
    }
    if (isWorksheetFile(file.name)) {
      await importWorksheet(file);
      return;
    }
    // a hatch pattern or line type file: its hatches and line types are ticked in the Import Resources list
    if (isPatternFile(file.name)) {
      if (!store.session) await this.newDrawing();
      await importResourcesFrom(file, file.name);
      return;
    }
    try {
      await this.openVwxOrRefuse(file, file.name, await handle);
    } catch (err) {
      toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    }
  }

  /** `opening`, noted while it goes on, for files handed over meanwhile to wait for. */
  private async during<T>(opening: Promise<T>): Promise<T> {
    this.underWay.add(opening);
    try {
      return await opening;
    } finally {
      this.underWay.delete(opening);
    }
  }

  /** Resolves when `work` is over, or is a reading that was cancelled (which may go on a while, unheard). */
  private untilOver(work: Promise<unknown>): Promise<void> {
    return new Promise((resolve) => {
      const over = (): void => {
        this.onCancel.delete(over);
        resolve();
      };
      this.onCancel.add(over);
      work.then(over, over);
    });
  }

  /**
   * Files dropped on the window, or opened from outside it (the Finder, Open With). Opened, each is a drawing of its
   * own, as with File > Open. Dropped on an open drawing, each comes into that drawing, but for those that are always
   * a drawing of their own (a project, a Vectorworks or Rodeo file). They open one at a time, after any handed over
   * before and whatever is opening now: opening a drawing cancels the one that is.
   */
  private handedOver(files: readonly HandedFile[], how: HandedHow): void {
    const into = how === "dropped" ? store.session : null;
    // plug-ins for other CAD programs go to their installer (features/cadplugins), a picture dropped on a frame into it:
    // asked at once, while the drop says where it was
    const atHand = files.flatMap((f) => f.file ?? []);
    if (atHand.length && filesTaken(atHand)) return;
    this.handed = (this.handed ?? this.carriedBack)
      .then(async () => {
        while (this.underWay.size) await this.untilOver(Promise.all(this.underWay));
        await this.openHanded(files, into);
      })
      .catch((err: unknown) => toast(`Could not open ${files[0].name}: ${errorMessage(err)}`));
  }

  /** Opens files handed over together, or brings them into `into`, the drawing they were dropped on; a file that belongs to another goes with it (openGroups.ts). */
  private async openHanded(files: readonly HandedFile[], into: EditSession | null): Promise<void> {
    type Loaded = Awaited<ReturnType<HandedFile["load"]>>;
    const loading = new Map<HandedFile, Promise<Loaded | null>>();
    const load = (f: HandedFile): Promise<Loaded | null> => {
      const again = loading.get(f);
      if (again) return again;
      const got = f.load().catch((err: unknown) => {
        toast(`Could not open ${f.name}: ${errorMessage(err)}`);
        return null;
      });
      loading.set(f, got);
      return got;
    };
    const filesOf = async (list: readonly HandedFile[]): Promise<File[]> => (await Promise.all(list.map(load))).flatMap((l) => l?.file ?? []);
    // the app's plug-ins, whose files aren't at hand: none is named as a drawing is, so nothing big is read to ask
    if (!files.some((f) => f.file || openTakesName(f.name)) && filesTaken(await filesOf(files))) return;

    const openings = openingsOf(files, meshFormat);
    const alone = openings.filter((o) => into && opensAlone(o.file.name));
    const pictures = openings.filter((o) => into && isImageName(o.file.name));
    const one = async ({ file, beside }: Opening<HandedFile>): Promise<void> => {
      const got = await load(file);
      // (let go of unless another takes it too: three big models aren't held at once)
      if (!openings.some((o) => o.beside.includes(file))) loading.delete(file);
      if (!got || (wasTaken(got.file) && (into || !/\.(dwg|dxf)$/i.test(file.name)))) return;
      const all = [got.file, ...(await filesOf(beside))];
      if (into && this.inFront(into)) await this.openDropped(got.file, Promise.resolve(got.handle), all);
      else await this.openNamed(got.file, file.name, got.handle, null, all);
    };
    const inTurn = async (o: Opening<HandedFile>): Promise<void> => this.untilOver(one(o).catch((err: unknown) => toast(`Could not open ${o.file.name}: ${errorMessage(err)}`)));
    for (const o of openings) if (!alone.includes(o) && !pictures.includes(o)) await inTurn(o);
    // pictures come in together, as Import Image File(s) brings them
    if (pictures.length && into && this.inFront(into)) await importImages((await filesOf(pictures.map((o) => o.file))).filter((f) => !wasTaken(f)), this.view);
    else for (const o of pictures) await inTurn(o);
    for (const o of alone) await inTurn(o);
  }

  /** Whether the drawing `session` is in front, brought there when another is; false when it was closed or can't be. */
  private inFront(session: EditSession): boolean {
    this.sync();
    const d = this.drawings.find((o) => o.session === session);
    if (d && store.session !== session) this.switchDrawing(d);
    return store.session === session;
  }

  /**
   * A file dropped on an open drawing (openFile). One that comes in as objects (a DXF, DWG, PDF, metafile or 3D model,
   * not a picture or spreadsheet) is kept with the drawing as an imported source, once it has come in. An Archicad or
   * Revit project is a drawing of its own whatever is open, so it opens as one (openNamed) and is kept as the file it
   * came from: the apps let it sleep on that file, and bring it back from it (asleep.ts).
   */
  private async openDropped(file: File, handle: Promise<FileSystemFileHandle | null>, all: readonly File[]): Promise<void> {
    if (isArchicadName(file.name) || isRevitModelName(file.name)) {
      await this.openNamed(file, file.name, await handle, null, all);
      return;
    }
    const keep = this.keepImported();
    warmFormatOf(file.name);
    noteFormatOpened(file.name);
    await this.openFile(file, handle, all);
    if (/\.(dwg|dgn|svgz?|plt|hpgl|hpg|hgl|dwfx?)$/i.test(file.name) || (importsIntoDrawing(file.name) && !isWorksheetFile(file.name))) keep(file);
  }

  /**
   * What a File › Import command is given to call with the file it read in: the file is kept with the drawing that
   * was in front when the command started, as an imported source, once something came in (the drawing recorded a
   * step since), as a dropped file is (openDropped).
   */
  private keepImported(): (file: File) => void {
    const session = store.session;
    const mark = session?.recordedSteps ?? 0;
    return (file) => {
      if (!session || store.session !== session || session.recordedSteps <= mark) return;
      if (sourcesOf(session).some((k) => k.blob === file)) return;
      keepSource(session, { name: file.name, format: formatOfName(file.name) ?? "", role: "imported", blob: file });
      watchEdits(session);
    };
  }

  /**
   * A file with no reader of its own: a Vectorworks drawing (by its header, or a .vwx or .sta name) is
   * opened; anything else is refused in a line that names what Rodeo opens, not the header error.
   */
  private async openVwxOrRefuse(file: Blob, name: string, handle: FileSystemFileHandle | null): Promise<void> {
    const head = await headOf(file);
    // a MiniCAD 7 drawing (.mcd, 1997) opens as a drawing of its own (openReading reads it with packages/vwx/src/mcd.ts)
    if (looksLikeMcd(head)) {
      tellFileIn(file, name, await this.openDocument(file, name, handle));
      return;
    }
    if (!looksLikeVectorworks(head) && !/\.(vwx|sta)$/i.test(name)) {
      // a Chief Architect plan is refused by the version its first bytes name (@rodeo.build/plan)
      const why = chiefPlanRefusal(name, head) ?? notOpenable(name);
      toast(why);
      tellFileIn(file, name, { error: why });
      return;
    }
    tellFileIn(file, name, await this.openDocument(file, name, handle));
  }

  /**
   * A picture (JPEG, PNG, GIF, WebP, BMP, TIFF, HEIC) opened with File > Open or dropped: a new drawing
   * with the picture placed in it, as Import Image File(s) places it (imageImport.ts). A picture the
   * browser can't decode is said so before a drawing is made.
   */
  /**
   * A Photoshop document (PSD or PSB) opened or dropped: a new drawing with its layers placed in it
   * as image objects (features/photoshop/open.ts). One that can't be read is said so, and the new
   * drawing goes again.
   */
  private async openPsd(file: Blob, name: string): Promise<void> {
    const before = store.session;
    await this.newDrawing(false, namedAs(name));
    if (store.session === before) return;
    try {
      const { importPsd } = await import("../features/photoshop/open.ts");
      await importPsd(file instanceof File ? file : new File([file], name), this.view);
      this.fit();
      tellFileIn(file, name, "open");
    } catch (err) {
      const why = `Could not read ${name} as a Photoshop document: ${errorMessage(err)}`;
      toast(why);
      tellFileIn(file, name, { error: why });
    }
  }

  private async openPicture(file: Blob, name: string): Promise<void> {
    // a picture under a name the desktop app keeps on disk (shellFiles.ts): the browser decodes only bytes of its own
    if (readByShell(file)) file = new File([await file.arrayBuffer()], name, { type: file.type });
    const kind = pictureKindOf(await headOf(file));
    try {
      (await createImageBitmap(file)).close();
    } catch (err) {
      const why = undecodablePicture(kind) ?? `Could not read ${name} as a picture: ${errorMessage(err)}`;
      toast(why);
      tellFileIn(file, name, { error: why });
      return;
    }
    const before = store.session;
    await this.newDrawing(false, namedAs(name));
    if (store.session === before) return;
    await importImages([file instanceof File ? file : new File([file], name, { type: file.type })], this.view);
    // a picture opened on its own fills the window, as an image editor opens it
    this.fit();
    tellFileIn(file, name, "open");
  }

  /**
   * Opens a drawing in a tab of its own, or in place of the front one when `inPlace` (Revert,
   * which has asked about the changes, or the same drawing moved, as Save to Cloud does).
   */
  async openDocument(
    data: Uint8Array | Blob,
    name: string,
    handle: FileSystemFileHandle | null,
    inPlace = false,
    source: DocumentSource | null = null,
  ): Promise<Opened> {
    // a .rodeo file handed over as bytes (a drive, a share, an agent) opens as one, whatever its name says
    const head = data instanceof Uint8Array ? data.subarray(0, 128) : new Uint8Array(await data.slice(0, 128).arrayBuffer());
    if (looksLikeRodeo(head)) {
      const file = data instanceof File ? data : new File([data as BlobPart], name);
      return this.openRodeo(file, name, handle, inPlace, source);
    }
    return this.openReading(name, async () => ({ data, name, handle }), inPlace, source);
  }

  /**
   * A .rodeo file opened as a drawing of its own (openNamed, openFile): its model is read from a slice of the file, its
   * kept files come back as they were saved (edited flags and extras too), and Save writes the drawing back to it. A
   * file a newer Rodeo wrote is refused with the reader's reason.
   */
  private async openRodeo(file: File, name: string, handle: FileSystemFileHandle | null, inPlace: boolean, source: DocumentSource | null): Promise<Opened> {
    return this.openReading(
      name,
      async () => {
        const rodeo = await readRodeoFile(file, handle);
        return { data: rodeo.model, name, handle, refresh: rodeo.refresh, sources: rodeo.sources, settings: rodeo.settings };
      },
      inPlace,
      source,
    );
  }

  /**
   * File > Open Recent and the hub's Recent list: the overlay shows from the click, while the file is read.
   * A drawing of another format opens as File > Open opens it (openNamed), never as a Vectorworks file.
   */
  private async openRecent(entry: RecentEntry): Promise<void> {
    if (!isVectorworksName(entry.name)) {
      const read = await openRecentEntry(entry);
      if (read) await this.during(this.openNamed(read.file, read.name, read.handle, null, []));
      return;
    }
    let file: Blob | null = null;
    const opened = await this.during(this.openReading(entry.name, async () => {
      const read = await openRecentEntry(entry);
      file = read?.file ?? null;
      return read && { data: read.file, name: read.name, handle: read.handle };
    }));
    if (file) tellFileIn(file, entry.name, opened);
  }

  /**
   * Opens a drawing behind the loading overlay: `read` gives its bytes or file, name and handle, or
   * null when it cannot be read (having said why). The file is read a slice at a time and decoded
   * in workers (inflate.ts), the bar showing how far it has got. The overlay's X cancels the open,
   * and so does starting another: the read stops at its next slice, but the parse after it cannot
   * stop midway, so a drawing cancelled then is parsed on and dropped. It opens in a tab of its
   * own, except that one from the same source as an open tab (a cloud file opened again, a live
   * drawing reloaded) takes that tab's place, asking first about its unsaved changes, and a file
   * open already brings its tab to the front. `read` can say what it is doing on the overlay
   * (`say`), and hears of a cancel through `signal`. Resolves with what came of it.
   */
  private async openReading(
    label: string,
    read: (
      say: (text: string) => void,
      signal: AbortSignal,
    ) => Promise<{
      data: Uint8Array | Blob;
      name: string;
      handle: FileSystemFileHandle | null;
      /** a .rodeo's model read again from the file as it is now (the file its held parts are in) */
      refresh?: () => Promise<ByteSource | null>;
      /** the files a .rodeo file kept with the drawing */
      sources?: readonly DrawingSource[];
      /** what a .rodeo file has besides its records: saved views and the like (fileSettings.ts) */
      settings?: Record<string, unknown> | null;
    } | null>,
    inPlace = false,
    source: DocumentSource | null = null,
    // the file's size when the read can't give it up front (a Revit model's bytes are at hand): a failed read reports it
    knownSize = 0,
  ): Promise<Opened> {
    // the front drawing stays open behind the new one: it must be one that can be left now
    const why = inPlace ? null : leaveRefusal();
    if (why) {
      toast(why, "info");
      return "cancelled";
    }
    this.sync();
    const replacing = inPlace ? this.shown : this.tabOfSource(source);
    if (
      !inPlace &&
      replacing?.session.dirty &&
      !(await confirmDialog("Unsaved changes", `Discard unsaved changes to ${baseName(replacing.name)}?`, "Discard"))
    ) {
      return "cancelled";
    }
    this.cancelOpening?.();
    let cancelled = false;
    const reading = new AbortController();
    const cancel = (): void => {
      if (cancelled) return;
      cancelled = true;
      reading.abort();
      done();
      this.underWay.clear();
      for (const heard of [...this.onCancel]) heard();
    };
    const done = showLoading(`Opening ${label}…`, cancel);
    this.cancelOpening = cancel;
    let name = label;
    let size = knownSize;
    let source0: Uint8Array | Blob | null = null;
    try {
      const file = await read((text) => done.label(text), reading.signal);
      source0 = file ? file.data : null;
      if (!file || cancelled) return "cancelled";
      name = file.name;
      size = file.data instanceof Uint8Array ? file.data.length : file.data.size;
      const tooSmall = tooSmallRefusal(name, size);
      if (tooSmall) {
        toast(tooSmall, "info");
        return { error: tooSmall };
      }
      const open = inPlace || replacing || !file.handle ? null : await this.tabOfHandle(file.handle);
      if (cancelled) return "cancelled";
      if (open) {
        done();
        this.switchDrawing(open);
        toast(`${baseName(file.name)} is open already.`, "info");
        return "cancelled";
      }
      await nextPaint();
      if (cancelled) return "cancelled";
      // a MiniCAD 7 drawing is read whole by its own reader (packages/vwx/src/mcd.ts); it keeps no file handle, as a converted one
      const parse = async (data: Uint8Array | Blob): Promise<EditSession> => {
        const src = data instanceof Uint8Array ? bytesSource(data) : blobSource(data);
        const mcd = await minicadBytes(data);
        return mcd
          ? mcdSession(mcd, file.name).session
          : await openVwxStream(src, file.name, {
              ...inflater(),
              ...(file.refresh ? holdFrom(data, file.refresh) : holdOptions(data, file.handle)),
              onProgress: (f) => done.progress(f),
              signal: reading.signal,
            });
      };
      const mcd = await minicadBytes(file.data);
      let session: EditSession;
      try {
        session = await parse(file.data);
      } catch (err) {
        // the browser lost the file under the read (it moved, changed, or a cloud drive let go): one more try, from a fresh copy
        if (cancelled || file.data instanceof Uint8Array || !isUnreadableFileError(err)) throw err;
        const again = await readableFile(file.data, file.handle, 300);
        if (!again) throw err;
        session = await parse(again);
      }
      // a click on the X during the parse runs now
      await nextTask();
      if (cancelled) return "cancelled";
      done();
      // a file in a layout from before Vectorworks 2021 opens converted to the current format: it keeps
      // no file handle, so saving asks where to write and the original stays as Vectorworks wrote it.
      // The reader says so, not the saved-with version: a file a newer Vectorworks exported for an
      // older one names no version in its header ("VectorWorks 191" where a saved file has two).
      const converted = session.doc.info.converted;
      const year = savedYear(session.doc.info.savedWith);
      const named = year !== null && year < 2018;
      // before the drawing shows: its panels look for their settings as it does
      if (file.settings) takeSettings(file.name, file.settings);
      this.attach(session, file.name, converted || mcd ? null : file.handle, size, source, replacing);
      const opened = this.drawingOf(session);
      if (opened && file.handle && !converted && !mcd && file.data instanceof File) opened.seen = stampOf(file.data);
      // a .rodeo file's kept files come back with it, and the drawing's first edit marks them edited
      if (file.sources) {
        restoreSources(session, file.sources);
        watchEdits(session);
      }
      if (file.handle) void rememberRecent(file.handle);
      if (mcd) toast(`${baseName(file.name)} is a MiniCAD 7 drawing. Text sizes and fonts aren't read yet. Saving keeps the original.`, "info");
      else if (converted === "2010" || converted === "2008") toast(`${baseName(file.name)} is from Vectorworks ${year ?? converted}: 2D came in. 3D objects aren't read yet. Saving keeps the original.`, "info");
      else if (converted === "2013" && named) toast(`${baseName(file.name)} is from Vectorworks ${year}: 2D came in. 3D objects and images aren't read yet. Saving keeps the original.`, "info");
      else if (converted === "2016" && named) toast(`${baseName(file.name)} is from Vectorworks ${year}: 2D, extrudes and sweeps came in. Other 3D objects and images aren't read yet. Saving keeps the original.`, "info");
      // the 2017 format, also when a newer Vectorworks exported for it (its header then names no year)
      else if (converted === "2017") toast(`${baseName(file.name)} is a Vectorworks ${named ? year : 2017} file: 2D and 3D came in. Images and worksheets aren't read yet. Saving keeps the original.`, "info");
      // Vectorworks 2018 and 2019's own format, also when a newer Vectorworks exported for 2018 (no year in its header)
      else if (converted === "2019") toast(`${baseName(file.name)} is a Vectorworks ${year ?? 2018} file: 2D, 3D, object data and styles came in. Saving keeps the original.`, "info");
      else if (converted === "2013" || converted === "2016") toast(`${baseName(file.name)} is in an older Vectorworks format: 2D came in. Most 3D objects and images aren't read yet. Saving keeps the original.`, "info");
      return "open";
    } catch (err) {
      if (cancelled) return "cancelled";
      // a file the browser can no longer read is the person's to open again: a plain sentence, and no report
      if (isUnreadableFileError(err)) {
        const why = unreadableMessage(name);
        toast(why, "info");
        return { error: why };
      }
      // the file the user chose: a template or a Revit model is read under another name
      const internal = errorMessage(err);
      const plain = source0 ? await headerSentence(internal, source0, name, size) : null;
      // in the trail too, which goes with a "didn't open" report the person sends
      const facts = source0 ? await headerFactsOf(source0) : {};
      if (facts.bytes !== undefined) note(`the file's header: ${factsLine(facts)}`);
      if (plain) {
        // the sentence for the person; the reader's own words stay in the report's details
        toast(plain);
        const refusal = Object.assign(new Error(plain), { details: { said: internal } });
        reportFailure("open", refusal, { mb: reportSize(size), kind: extensionOf(label), source: source?.kind ?? "file", ...facts });
        return { error: plain };
      }
      toast(`Could not open ${label}: ${internal}`);
      reportFailure("open", err, { mb: reportSize(size), kind: extensionOf(label), source: source?.kind ?? "file", ...facts });
      return { error: internal };
    } finally {
      done();
      if (this.cancelOpening === cancel) this.cancelOpening = null;
    }
  }

  /** File > Revert: reopens the drawing from its file, dropping the changes made since it was saved. */
  private async revert(): Promise<void> {
    const handle = store.handle;
    if (!handle || !store.session?.dirty) return;
    const ok = await confirmDialog("Revert", `Revert to the saved ${store.fileName}? Changes since then are lost.`, "Revert");
    if (!ok) return;
    try {
      const file = await handle.getFile();
      // a drawing of another format is read as that format, in its place (openNamed), never as a Vectorworks file
      if (isVectorworksName(file.name)) await this.openDocument(file, file.name, handle, true);
      else await this.openNamed(file, file.name, handle, null, [], true);
    } catch (err) {
      toast(`Could not revert: ${errorMessage(err)}`);
    }
  }

  /**
   * Rodeo was updated: reloads the page, every open drawing coming back in its tab as it was left
   * (carry.ts). A drawing whose changes can't be carried (too big to copy, or not yet where its
   * feature keeps them) is named first, and left out only if the user says so.
   */
  private async reloadKeeping(): Promise<void> {
    // a report's file still on its way goes with the page, so the reload waits for it
    const why = leaveRefusal() ?? leaveHeld();
    if (why) {
      toast(why, "info");
      return;
    }
    this.sync();
    // work going on in a drawing (an agent's run) stops with the page
    for (const d of this.drawings) {
      const busy = closeQuestion(d.ref);
      if (busy && !(await confirmDialog("Reload", `${busy} Reload all the same?`, "Reload"))) return;
    }
    let done = showLoading("Getting ready to reload…");
    try {
      const carried: CarriedDrawing[] = [];
      const left: OpenDrawing[] = [];
      let front = -1;
      for (const d of this.drawings) {
        const c = await this.carryOf(d);
        if (!c) {
          left.push(d);
          continue;
        }
        if (d === this.shown) front = carried.length;
        carried.push(c);
      }
      if (left.length > 0) {
        done();
        const names = left.map((d) => baseName(d.name)).join(", ");
        const one = left.length === 1;
        const anyway = await confirmDialog(
          "Unsaved changes",
          `${names} ${one ? "has" : "have"} changes a reload would lose. Save ${one ? "it" : "them"} first.`,
          "Reload Anyway",
        );
        if (!anyway) return;
        done = showLoading("Reloading…");
      }
      const camera3d = store.view3d && this.view3d && front >= 0 ? this.view3d.cameraState() : null;
      await reloadCarrying({ savedAt: Date.now(), drawings: carried, front, camera3d });
      // the overlay stays up while the page goes
    } catch (err) {
      done();
      toast(`Could not reload: ${errorMessage(err)}`);
    }
  }

  /** How `d` opens again after the reload, or null when it can't come back as it is. */
  private async carryOf(d: OpenDrawing): Promise<CarriedDrawing | null> {
    const dirty = d.session.dirty;
    const base = {
      name: d.name,
      dirty,
      untitled: d.untitled,
      backupKey: this.autosave?.keyOf(d.session) ?? undefined,
      layerId: d.layerId,
      view: d.view,
    };
    const src = d.source;
    const reopener = src?.id !== undefined ? reopenerOf(src.kind) : null;
    // a feature's drawing (a cloud drawing) opens again by its id, when the feature holds its changes
    if (src?.id !== undefined && reopener) return reopener.holds(d.ref) ? { ...base, reopen: { kind: src.kind, id: src.id } } : null;
    // a file with nothing unsaved is read again
    if (!src && d.handle && !dirty) return { ...base, handle: d.handle };
    // otherwise only this page has the drawing as it is: it goes along, unless it is too big to copy
    if (d.session.doc.holdsParts() || d.fileSize > AUTOSAVE_MAX_BYTES) return null;
    const bytes = await documentBytes(d.session);
    if (bytes.length > AUTOSAVE_MAX_BYTES) return null;
    if (src?.readOnly) return { ...base, bytes, viewOnly: { label: src.label } };
    if (src) return { ...base, bytes, unlinked: src.label ?? src.kind };
    return { ...base, bytes, handle: d.handle ?? undefined };
  }

  /** Opens again the drawings the last page of this tab carried across its reload, in their tabs, as they were left. */
  private async reopenCarried(): Promise<void> {
    const taken = await takeCarried();
    if (!taken) return;
    const { carried, done } = taken;
    const back: (OpenDrawing | null)[] = [];
    const asking: CarriedDrawing[] = [];
    const unlinked: string[] = [];
    const failed: string[] = [];
    for (const c of carried.drawings) {
      let d: OpenDrawing | "ask" | null = null;
      try {
        d = await this.reopenOne(c);
      } catch {
        d = null;
      }
      if (d === "ask") asking.push(c);
      else if (!d) {
        failed.push(baseName(c.name));
        // its unsaved changes are kept as a recovery copy, offered next
        if (c.dirty) await keepAsRecoveryCopy(c, carried.savedAt).catch(() => undefined);
      } else if (c.unlinked) unlinked.push(`${baseName(c.name)} (${c.unlinked})`);
      back.push(d === "ask" ? null : d);
    }
    await done();
    const front = back[carried.front];
    if (front && front !== this.shown) this.switchDrawing(front);
    if (front && carried.camera3d) {
      await this.focus3d();
      this.view3d?.setCameraState(carried.camera3d);
    }
    if (failed.length) toast(`Could not open ${failed.join(", ")} again.`);
    if (unlinked.length) toast(`${unlinked.join(", ")} came back as a copy: save it to keep it.`, "info");
    // a file the browser wants asked about again: a click lets it be read
    for (const c of asking) {
      const removeNotice = notice(baseName(c.name), [
        {
          label: "Open Again",
          primary: true,
          run: () => {
            removeNotice();
            if (c.handle) void this.openRecent({ name: c.name, handle: c.handle, openedAt: Date.now() });
          },
        },
      ]);
    }
  }

  /**
   * At start, the drawings the page before this one had open: carried across a reload, or left by a page the
   * system ended (an app's, out of memory). Then keeps the note of what is open, for the next page.
   */
  private async comeBack(): Promise<void> {
    const stopped = await pageStopped();
    try {
      if (stopped) await this.reopenStopped(stopped.working);
      else await this.reopenCarried();
    } finally {
      this.watchMemory();
    }
  }

  /**
   * The system ended the page: every drawing it had open goes back in its tab. Those that are their files
   * stay asleep until picked, so that coming back takes no memory; those with unsaved changes open from their
   * recovery copies, and the one that was in front opens too, once the window can be seen. When a long job was
   * running (a file opening), it is not tried again, and the kept copies are offered as after a crash.
   */
  private async reopenStopped(working: string | null): Promise<void> {
    const note = takeOpenNote();
    notice(stoppedLine(working), []);
    if (!note) return;
    const copies = new Set((await backupKeys().catch(() => [])).map(String));
    const lost: string[] = [];
    const later: { i: number; c: NotedDrawing }[] = [];
    const place = new Map<OpenDrawing, number>();
    let front: OpenDrawing | null = null;
    for (const [i, c] of note.drawings.entries()) {
      const copied = c.dirty && c.backupKey !== null && copies.has(c.backupKey);
      if (copied || (!c.file && c.reopen)) {
        if (!working) later.push({ i, c });
      } else if (c.file) {
        const d = await this.addAsleep(c, c.file);
        place.set(d, i);
        if (i === note.front) front = d;
        if (c.dirty) lost.push(baseName(c.name));
      } else if (c.dirty || !c.untitled) lost.push(baseName(c.name));
    }
    this.redrawTabs();
    if (lost.length) toast(`Changes to ${lost.join(", ")} were not kept.`);
    if (working) return;
    await inSight();
    for (const { i, c } of later) {
      const d = await this.reopenKept(c).catch(() => null);
      if (!d) toast(`Could not open ${baseName(c.name)} again.`);
      else {
        place.set(d, i);
        if (i === note.front) front = d;
      }
    }
    // the tabs in the order they had
    this.drawings.sort((a, b) => (place.get(a) ?? Infinity) - (place.get(b) ?? Infinity) || 0);
    this.redrawTabs();
    if (!front) return;
    if (front.asleep) await this.wake(front);
    else if (front !== this.shown) this.switchDrawing(front);
    if (note.camera3d && this.shown) {
      await this.focus3d();
      this.view3d?.setCameraState(note.camera3d);
    }
  }

  /** Opens a drawing the last page had open from its recovery copy, or by its feature. */
  private async reopenKept(c: NotedDrawing): Promise<OpenDrawing | null> {
    const base = { name: c.name, dirty: c.dirty, untitled: c.untitled, layerId: c.layerId, view: c.view, backupKey: c.backupKey ?? undefined };
    let d: OpenDrawing | "ask" | null = null;
    if (c.backupKey && c.dirty) {
      await withRecovery(c.backupKey, async (b) => {
        d = await this.reopenOne({ ...base, bytes: "file" in b ? b.file : b.bytes, handle: c.file && c.saves ? asHandle(new ShellHandle(c.file)) : undefined });
      });
    } else if (c.reopen) d = await this.reopenOne({ ...base, reopen: c.reopen });
    return d === "ask" ? null : d;
  }

  /** In an app: keeps the note of what is open, copies unsaved changes and lets big drawings sleep while the window is out of sight (asleep.ts). */
  private watchMemory(): void {
    if (!inShell()) return;
    window.setInterval(() => this.noteOpen(), NOTE_EVERY_MS);
    whenOutOfSight([
      { after: COPY_AFTER_MS, run: () => void this.autosave?.copyPending() },
      ...(inWebKitShell() ? [{ after: SLEEP_AFTER_MS, run: () => void this.sleepBehind() }] : []),
    ]);
  }

  /** Brings the note of the open drawings up to date. */
  private noteOpen(): void {
    this.sync();
    const drawings = this.drawings.map((d): NotedDrawing => {
      const file = d.asleep?.file ?? fileBehind(d.session, d.handle);
      const src = d.source;
      return {
        name: d.name,
        file: src ? null : file,
        saves: d.handle !== null,
        reopen: src?.id !== undefined && reopenerOf(src.kind) ? { kind: src.kind, id: src.id } : undefined,
        dirty: d.session.dirty,
        untitled: d.untitled,
        backupKey: this.autosave?.keyOf(d.session) ?? null,
        layerId: d.layerId,
        layer: d.asleep ? d.asleep.layer : layerNamed(d),
        view: d.view,
      };
    });
    const shown = this.shown ?? this.behindStart?.d ?? null;
    keepOpenNote({
      drawings,
      front: shown ? this.drawings.indexOf(shown) : -1,
      camera3d: this.shown && store.view3d && this.view3d ? this.view3d.cameraState() : null,
    });
  }

  /** Lets go of each big drawing behind the front one that its file holds just as it is, and of what else the page no longer uses. */
  private async sleepBehind(): Promise<void> {
    const gone: WeakRef<object>[] = [];
    for (const d of [...this.drawings]) {
      if (document.visibilityState !== "hidden") return;
      const file = this.fileToSleepOn(d);
      if (!file) continue;
      const empty = await emptySession();
      // (an agent may have begun on it while the empty one was made)
      if (this.fileToSleepOn(d) !== file) continue;
      const { session } = d;
      gone.push(new WeakRef(session));
      d.unlisten();
      d.unlisten = () => undefined;
      stopDecodingXt(session.doc);
      dropDrawingReads(session.doc);
      void this.autosave?.forget(session);
      d.asleep = { file, layer: layerNamed(d) };
      d.session = empty;
      d.behindScene = null;
      d.selection = new Set<string>();
    }
    this.redrawTabs();
    restInflaters();
    const asked = await giveBackMemory(gone);
    // (in the trail of a report: how many slept, and whether WebKit let them go)
    if (gone.length > 0) note(`out of sight: ${gone.length} asleep, ${gone.filter((g) => !g.deref()).length} let go, ${asked / 2 ** 30} GB asked for`);
  }

  /** The file `d` can sleep on, or null when it stays awake: in front, small, edited, at work, or not a file's own. */
  private fileToSleepOn(d: OpenDrawing): ShellFile | null {
    if (d === this.shown || d === this.behindStart?.d || d.asleep || d.source || !this.drawings.includes(d) || closeQuestion(d.ref)) return null;
    const file = fileToWakeFrom(d.session, d.handle);
    return file && file.size >= SLEEP_FROM ? file : null;
  }

  /** A tab for a drawing the last page had open, asleep until it is picked. */
  private async addAsleep(c: NotedDrawing, file: ShellFile): Promise<OpenDrawing> {
    const d = this.newTab({
      session: await emptySession(),
      name: c.name,
      handle: c.saves ? asHandle(new ShellHandle(file)) : null,
      source: null,
      fileSize: file.size,
      untitled: c.untitled,
      layerId: c.layerId,
      view: c.view,
      asleep: { file, layer: c.layer },
    });
    this.drawings.push(d);
    return d;
  }

  /** Opens a sleeping drawing again from its file, in its own tab, in front, at the layer and view it was left at. */
  private async wake(d: OpenDrawing): Promise<void> {
    if (!d.asleep || this.waking) return;
    const { layerId, view, classIndex, asleep } = d;
    try {
      const handle = new ShellHandle(asleep.file);
      // (its size and time now: the file may have been written since)
      await handle.getFile();
      const file = await fileFor(handle.ref);
      this.waking = d;
      if (!(await this.during(this.openNamed(file, file.name, d.handle ?? asHandle(handle), null, [])))) return;
    } catch (err) {
      toast(`Could not open ${baseName(d.name)} again: ${errorMessage(err)}`);
      return;
    } finally {
      this.waking = null;
    }
    if (classIndex !== null) store.activeClassIndex = classIndex;
    const layers = store.session?.doc.layers() ?? [];
    this.putBack((layers.find((l) => l.id === layerId) ?? layers.find((l) => l.name === asleep.layer))?.id ?? null, view);
  }

  /** Opens one carried drawing again and puts it back as it was: the drawing, "ask" when its file needs the user's OK first, or null. */
  private async reopenOne(c: CarriedDrawing): Promise<OpenDrawing | "ask" | null> {
    if (c.reopen) {
      const reopener = reopenerOf(c.reopen.kind);
      if (!reopener || !(await reopener.reopen(c.reopen.id))) return null;
      // the feature holds its changes: a recovery copy of them is not wanted
      const key = c.backupKey;
      if (key) await withRecovery(key, (b) => deleteBackupIfUnchanged(key, b)).catch(() => undefined);
    } else if (c.bytes) {
      const source: DocumentSource | null = c.viewOnly ? { kind: "carried", label: c.viewOnly.label, readOnly: true } : null;
      // the bytes are a Vectorworks drawing whatever the name; a handle of another format is put on after the open, never read
      const vw = isVectorworksName(c.name);
      if ((await this.openDocument(c.bytes, c.name, vw ? (c.handle ?? null) : null, false, source)) !== "open" || !store.session) return null;
      if (!vw && c.handle) this.nameFront({ name: c.name, handle: c.handle, source: null });
      // a .rodeo drawing carried with changes takes its kept files back from its file, as last saved: without them,
      // saving it over that file would leave them out
      if (c.handle && isRodeoName(c.name) && store.session) {
        const session = store.session;
        try {
          const saved = await readRodeoFile(await c.handle.getFile(), c.handle);
          restoreSources(session, c.dirty ? saved.sources.map((s) => ({ ...s, edited: true })) : saved.sources);
          watchEdits(session);
        } catch (err) {
          toast(`${baseName(c.name)}'s original files couldn't be read back: ${errorMessage(err)}`);
        }
      }
      if (c.dirty) {
        const session = store.session;
        session.markUnsaved();
        // it goes on keeping its copy where it was, brought up to date now
        if (c.backupKey) this.autosave?.adopt(session, c.backupKey);
        // (a kept copy's file is what the drawing was read from: it is up to date)
        if (c.bytes instanceof Uint8Array) void this.autosave?.copy(session);
      }
    } else if (c.handle) {
      const h = c.handle as FileSystemFileHandle & { queryPermission?(o: { mode: "read" }): Promise<PermissionState> };
      if (((await h.queryPermission?.({ mode: "read" })) ?? "granted") !== "granted") return "ask";
      const file = await c.handle.getFile();
      if (!(await this.openNamed(file, file.name, c.handle, null, []))) return null;
    } else return null;
    const d = this.shown;
    if (!d) return null;
    this.untitled = c.untitled;
    this.putBack(c.layerId, c.view);
    return d;
  }

  /** Makes a layer active again and sets the plan view, in a drawing opened again. */
  private putBack(layerId: string | null, view: CarriedDrawing["view"]): void {
    if (layerId && layerId !== store.activeLayerId && this.scene.layer(layerId)) setActiveLayer(layerId);
    if (!view) return;
    stopGlide();
    this.view.setCenterAndScale(view.cx, view.cy, view.scale);
    store.emit("view");
    this.requestDraw();
  }

  /**
   * View > Standard Views: the 3D view (built when needed) seen from a standard direction; with
   * several panes, the live 3D view's, its pane made the active one (the active pane turned into a
   * 3D view when no pane is one).
   */
  private async standardView(preset: ViewPreset): Promise<void> {
    if (multiPane() && store.session && livePane() < 0) return this.turnActivePane("3d", preset);
    // the view swings round to it rather than jumping, as Preferences say view changes move
    await this.enter3d(() => this.view3d?.setView(preset));
  }

  /** Model > Cut 2D Section and Cut 3D Section: on the 2D drawing, the section tool takes the line and side clicked, then hands back. */
  private startSection(kind: "2d" | "3d"): void {
    if (!canCut2DSection()) {
      toast(`Cut ${kind === "3d" ? "3D" : "2D"} Section needs 3D objects, symbols or plug-in objects. Select them first.`, "info");
      return;
    }
    this.sectionKind = kind;
    if (store.view3d) this.topPlan();
    if (this.controller.activeId !== "section2d") this.sectionFrom = this.controller.activeId;
    this.controller.setTool("section2d");
  }

  /** Modify > Hatch…: once a hatch is chosen, the Hatch tool takes its origin and turn on the 2D drawing, then hands back. */
  private async startHatch(): Promise<void> {
    if (!(await chooseHatch())) return;
    if (store.view3d) this.topPlan();
    if (!CLICK_TOOLS.has(this.controller.activeId)) this.clicksFrom = this.controller.activeId;
    this.controller.setTool("hatch");
  }

  /** Modify > Drafting Aids > Create Dividing Lines…: the Dividing Lines tool takes its two clicks on the 2D drawing, then hands back. */
  private startDividing(): void {
    if (!startDividingLines()) return;
    if (store.view3d) this.topPlan();
    if (!CLICK_TOOLS.has(this.controller.activeId)) this.clicksFrom = this.controller.activeId;
    this.controller.setTool("dividing");
  }

  /** Modify > Align > Align/Distribute Leader Lines…: once the dialog is set, the Leader Lines tool takes the reference line's two clicks on the 2D drawing, then hands back. */
  private async startLeaders(): Promise<void> {
    if (!(await startAlignLeaders())) return;
    if (store.view3d) this.topPlan();
    if (!CLICK_TOOLS.has(this.controller.activeId)) this.clicksFrom = this.controller.activeId;
    this.controller.setTool("alignleaders");
  }

  /** Modify > Rotate 3D…: for Next Mouse Click, the center is clicked on the 2D drawing, then the tool hands back. */
  private startRotate3D(): void {
    void rotate3DDialog(this.scene, () => {
      if (store.view3d) this.topPlan();
      if (!CLICK_TOOLS.has(this.controller.activeId)) this.clicksFrom = this.controller.activeId;
      this.controller.setTool("rotate3dcentre");
    });
  }

  /** AEC > Roof Face…: once the dialog is set, the Roof Face tool takes the axis' clicks on the 2D drawing, then hands back. */
  private async startRoofFace(): Promise<void> {
    if (!(await roofFaceDialog())) return;
    if (store.view3d) this.topPlan();
    if (!CLICK_TOOLS.has(this.controller.activeId)) this.clicksFrom = this.controller.activeId;
    this.controller.setTool("roofaxis");
  }

  /**
   * View > Standard Views > Top/Plan: back to the 2D drawing; with several panes, the live plan's
   * pane made the active one (the active pane turned into a plan when no pane is one).
   */
  private topPlan(): void {
    if (multiPane() && store.session) {
      if (livePlanPane() < 0) void this.turnActivePane("plan");
      else this.setActive3d(false);
      this.requestDraw();
      return;
    }
    if (!store.view3d) return;
    const seconds = this.standSeconds();
    if (seconds > 0) this.view3d?.settle(this.planPose(), seconds * 1.2);
    else this.view3d?.hide();
    store.view3d = false;
    store.emit("view3d");
    this.requestDraw();
  }

  /**
   * The view a drawing's active design layer was saved in, if a 3D one: the 3D view takes its
   * direction, eye or centre, projection and render mode. Returns whether it did.
   */
  private lookAsLayer(): boolean {
    const layer = store.session?.doc.layers().find((l) => l.id === store.activeLayerId);
    const v = layer?.kind === "design" ? layer.view : undefined;
    if (!this.view3d || !v || (v.projection !== "perspective" && v.projection !== "orthogonal")) return false;
    const projection = v.projection === "perspective" ? "perspective" : "orthogonal";
    // the view takes it at once, through the viz3d topic
    if (store.viz3d.projection !== projection) setViz({ projection });
    const mode = MODE_OF_CODE.get(v.renderMode);
    if (mode && !(mode === "shaded" && this.renderMode3d === "textured")) this.setRenderMode(mode);
    this.view3d.lookAs({ toward: v.toward, at: v.at, perspective: projection === "perspective" });
    return true;
  }

  /**
   * Saves the view with the active design layer, as Vectorworks does, so it opens there: the 3D
   * view's while it shows, else Top/Plan once the 3D view has shown this drawing (a layer's saved
   * 3D view stays as it was while it hasn't).
   */
  private storeLayerView(): void {
    const s = store.session;
    const layer = s?.doc.layers().find((l) => l.id === store.activeLayerId);
    if (!s || !layer?.view || layer.kind !== "design" || !this.view3d || !this.shown3d) return;
    let view: LayerView = PLAN_VIEW;
    if (store.view3d) {
      const v = this.view3d.currentView();
      view = { projection: v.perspective ? "perspective" : "orthogonal", renderMode: CODE_OF_MODE[this.renderMode3d], right: v.right, up: v.up, toward: v.toward, at: v.at };
    } else if (layer.view.projection === "plan") {
      return;
    }
    this.savingView = true;
    try {
      attempt("Save the layer's view", (session) => session.setLayerView(layer.id, view));
    } finally {
      this.savingView = false;
    }
  }

  /** View > Rendering: how the 3D view draws the model, kept for when it is built. */
  private setRenderMode(mode: RenderMode): void {
    this.renderMode3d = mode;
    this.view3d?.setMode(mode);
    keep3d({ mode, projection: store.viz3d.projection });
    store.emit("view3d");
  }

  /**
   * View > 3D View and the 3 key: shows or hides the 3D view of the visible design layers; with
   * several panes, makes the live plan's pane or the live 3D view's the active one, as Top/Plan and
   * the standard views do.
   */
  toggle3d(): void {
    if (store.view3d) this.topPlan();
    else void this.enter3d();
  }

  /** What the plan shows, as the 3D view starts from and ends on it. */
  private planPose(): PlanPose {
    const v = this.view;
    const { left, right } = this.view3d?.clearSides ?? { left: 0, right: 0 };
    const at = v.toWorld((v.width + left - right) / 2, v.height / 2);
    return { x: at.x, y: at.y, height: v.height / v.scale, rotation: v.rotation };
  }

  /** How long the plan takes to stand up into the 3D view and lie down again, seconds; 0: at once. */
  private standSeconds(): number {
    const p = prefs();
    return still() || !p.animateViews ? 0 : p.viewSeconds;
  }

  /**
   * The 3D view, shown for someone to look at: the plan stands up into it when it had the page, else
   * the view swings to where `change` puts it.
   */
  private async enter3d(change?: () => void): Promise<void> {
    const plan = ownLayout() && !store.view3d && !multiPane();
    await this.focus3d();
    const v = this.view3d;
    if (!store.view3d || !v) return;
    if (!plan) {
      if (change) void glide3d(v, change);
      return;
    }
    change?.();
    const seconds = this.standSeconds();
    if (seconds > 0) void v.rise(this.planPose(), seconds * 1.6);
  }

  /**
   * Shows the 3D view: alone, or with several panes the live 3D view's pane made the active one (the
   * active pane turned into a 3D view when no pane is one).
   */
  private async focus3d(): Promise<void> {
    if (!store.session) return;
    if (!multiPane()) {
      if (!store.view3d) await this.show3d();
    } else if (livePane() < 0) {
      await this.turnActivePane("3d");
    } else if (this.view3d?.visible) {
      this.setActive3d(true);
      this.requestDraw();
    } else {
      await this.show3d();
    }
  }

  /** The 3D view alone in perspective, as a look with only a 3D view (SketchUp's) shows a drawing; nothing with several panes or the 3D view showing. */
  private async openIn3d(): Promise<void> {
    if (!store.session || multiPane() || store.view3d) return;
    if (store.viz3d.projection !== "perspective") setViz({ projection: "perspective" });
    const layer = store.session.doc.layers().find((l) => l.id === store.activeLayerId);
    // as lookAsLayer takes it: a design layer's view saved in 3D
    const saved = layer?.kind === "design" && (layer.view?.projection === "perspective" || layer.view?.projection === "orthogonal");
    await this.show3d();
    // from the front right, a little above the ground, so the horizon and the sky show as SketchUp opens
    // (a layer's saved 3D view is kept)
    if (store.view3d && !saved) this.view3d?.frameFrom(START_3D_TOWARD);
  }

  /** The top bar's 2D: the plan alone, in one pane (from several, the live plan, at its zoom and place). */
  private planAlone(): void {
    if (!multiPane()) {
      this.topPlan();
      return;
    }
    this.setActive3d(false);
    setPaneLayout("single");
    this.requestDraw();
  }

  /** The top bar's 3D: the 3D view alone, in one pane (from several, the live 3D view, its camera kept); the plan stands up into it when someone is watching (`stand`). */
  private async view3dAlone(stand = false): Promise<void> {
    if (multiPane() && livePane() >= 0 && this.view3d?.visible) {
      this.setActive3d(true);
      setPaneLayout("single");
      return;
    }
    if (multiPane()) setPaneLayout("single");
    await (stand ? this.enter3d() : this.focus3d());
  }

  /** View > Rendering and the render mode pop-up: with several panes, the live 3D view's pane made the active one first. */
  private chooseRenderMode(mode: RenderMode): void {
    if (multiPane() && livePane() >= 0 && this.view3d?.visible) {
      this.setActive3d(true);
      this.requestDraw();
    }
    this.setRenderMode(mode);
  }

  private async show3d(): Promise<void> {
    if (!store.session) return;
    this.memory3dFull = false;
    const done = freezing("Building the 3D model…");
    try {
      await nextPaint();
      const v = await this.create3d();
      // a model built for a floating pane while the view was hidden is framed too
      const reframe = this.stale3d || this.unframed3d;
      this.unframed3d = false;
      this.update3d();
      v.show();
      // a drawing's first 3D view is the one its active layer was saved in, if any
      const fresh = !this.shown3d;
      this.shown3d = true;
      if (!(fresh && this.lookAsLayer()) && reframe) v.setView("iso");
      store.view3d = true;
    } catch (err) {
      this.view3d?.hide();
      store.view3d = false;
      toast(`The 3D view could not start: ${errorMessage(err)}`);
    } finally {
      done();
    }
    store.emit("view3d");
  }

  /** The 3D view, made (not shown) the first time it is wanted. Throws when WebGL is unavailable. */
  private async create3d(): Promise<View3D> {
    if (!this.view3d) {
      const { View3D } = await import("./view3d.ts");
      this.view3d = new View3D(byId("view3d-host"));
      this.view3d.openingOf = openingAt3d;
      this.view3d.setInsets(this.view.insets);
      this.view3d.setMode(this.renderMode3d);
      this.view3d.setViz(store.viz3d);
      this.view3d.setDashes(this.dashes3d());
      this.view3d.onPick = (id, additive) => this.pick3d(id, additive);
      this.view3d.onBox = (box, crossing, additive) => this.box3d(box, crossing, additive);
      this.view3d.onMenu = (x, y) => this.menu3d(x, y);
      // the selection drawn over the model, the objects inside the selected groups with them
      const select = (): void => this.view3d?.setSelected(this.withParts(store.selection));
      store.on("selection", select);
      select();
      this.view3d.afterRender.add(() => this.queuePictures());
      view3dCreated(this.view3d);
    }
    return this.view3d;
  }

  /** For a floating 3D pane: the 3D view with the drawing's current model, built if need be without being shown; null without WebGL. */
  private async model3d(): Promise<View3D | null> {
    if (!store.session) return null;
    const done = this.stale3d ? freezing("Building the 3D model…") : () => {};
    try {
      await nextPaint();
      const v = await this.create3d();
      v.prepare();
      this.update3d();
      return v;
    } catch (err) {
      toast(`The 3D view could not start: ${errorMessage(err)}`);
      return null;
    } finally {
      done();
    }
  }

  /** A floating plan pane's view in the live plan: the plan is made the active view first (with several panes, the live plan's pane, or the active pane turned into one). */
  private async takeFloatingPlan(at: PlanAt): Promise<void> {
    if (store.view3d) {
      if (!multiPane()) this.toggle3d();
      else if (livePlanPane() >= 0) this.setActive3d(false);
      else await this.turnActivePane("plan");
    }
    stopGlide();
    this.view.setCenterAndScale(at.cx, at.cy, at.scale);
    store.emit("view");
    this.requestDraw();
  }

  /** A floating 3D pane's view in the live 3D view: shown first (with several panes, the live 3D view's pane made active, or the active pane turned into one). */
  private async takeFloating3d(state: CameraState): Promise<void> {
    if (!store.view3d) {
      if (!multiPane()) await this.show3d();
      else if (livePane() >= 0 && this.view3d?.visible) this.setActive3d(true);
      else await this.turnActivePane("3d");
    }
    if (store.view3d) this.view3d?.setCameraState(state);
  }

  /** True while the 3D view is drawn: shown alone, or in its pane beside the plan. */
  private get live3d(): boolean {
    return store.view3d || (multiPane() && !!this.view3d?.visible);
  }

  /** True while the 3D model is seen: in the live 3D view, or in a floating pane. */
  private get seen3d(): boolean {
    return this.live3d || floating3d();
  }

  /**
   * View > Multiple View Panes: several panes show the 3D view beside the plan (built now if it isn't yet)
   * when any of them is a 3D one, the active pane staying active, the other panes starting from
   * their standard views; one pane hides the 3D view unless it is the active one.
   */
  private async applyPanes(): Promise<void> {
    byId("stage").classList.toggle("two-panes", multiPane());
    this.paneCams.clear();
    this.planViews.clear();
    // the new 3D panes start in the render mode and projection shown, each changing on its own after
    this.paneLooks.clear();
    for (let i = 0; i < paneCount(); i++) if (paneKind(i) === "3d") this.paneLooks.set(i, this.look());
    if (!store.session) return;
    if (multiPane()) {
      if (livePane() < 0) {
        // every pane a plan: no 3D view
        this.view3d?.hide();
        this.setActive3d(false);
      } else if (this.view3d?.visible) {
        this.update3d();
      } else {
        const plan = !store.view3d;
        await this.show3d();
        // no WebGL: back to one pane (show3d has said why)
        if (!this.view3d?.visible) {
          setPaneLayout("single");
          return;
        }
        if (plan) this.setActive3d(false);
      }
      // every pane a 3D view: one of them is active
      if (livePlanPane() < 0) this.setActive3d(true);
      this.queuePictures(true);
      this.queuePlanPictures();
    } else {
      // one pane: no pictures, and no renderer for Path Traced ones
      this.refinePictures([]);
      this.view3d?.releasePanes();
      if (!store.view3d && this.view3d?.visible) this.view3d.hide();
    }
    this.requestDraw();
  }

  /** Makes the live 3D view's pane the active one, or the live plan's. */
  private setActive3d(on: boolean): void {
    if (store.view3d === on) return;
    store.view3d = on;
    store.emit("view3d");
  }

  /** The render mode and projection the 3D view shows now. */
  private look(): PaneLook {
    return { mode: this.renderMode3d, projection: store.viz3d.projection };
  }

  /**
   * A click in a 3D pane showing a picture: the live 3D view moves there, the pane it leaves
   * keeping its view and look as a picture; the pane becomes the active one.
   */
  private activatePane(i: number): void {
    if (!this.view3d?.visible || !pictureOf(i)) return;
    this.leave3d();
    setLivePane(i);
    this.take3d(i);
    store.view3d = true;
    store.emit("view3d");
  }

  /** Keeps the live 3D view's camera and look for the pane it is leaving. */
  private leave3d(): void {
    const v = this.view3d;
    const j = livePane();
    if (!v?.visible || j < 0) return;
    this.paneCams.set(j, v.cameraState());
    this.paneLooks.set(j, this.look());
  }

  /** The live 3D view, now in pane `i`, looks from where that pane's view was left (its standard view the first time), in its render mode and projection. */
  private take3d(i: number): void {
    const v = this.view3d;
    if (!v?.visible || i < 0) return;
    const host = byId("view3d-host");
    const cam = this.paneCams.get(i) ?? v.presetState(startView(i), host.clientWidth, host.clientHeight);
    const look = this.paneLooks.get(i) ?? this.look();
    // the View bar and the Visualization palette show the pane's own; the view takes them at once
    if (look.projection !== store.viz3d.projection) setViz({ projection: look.projection });
    if (look.mode !== this.renderMode3d) this.setRenderMode(look.mode);
    v.setCameraState(cam);
  }

  /**
   * A click in a plan pane showing a picture: the live plan moves there, at the zoom and place that
   * pane's view was left, the pane it leaves keeping its view as a picture; the pane becomes the
   * active one.
   */
  private activatePlanPane(i: number): void {
    if (!pictureOf(i)) return;
    this.leavePlan();
    setLivePlanPane(i);
    this.takePlan(i);
    store.view3d = false;
    store.emit("view3d", "view");
    this.requestDraw();
  }

  /** Keeps the live plan's zoom and place for the pane it is leaving. */
  private leavePlan(): void {
    const j = livePlanPane();
    if (j >= 0) this.planViews.set(j, { cx: this.view.cx, cy: this.view.cy, scale: this.view.scale });
  }

  /** The live plan, now in pane `i`, at the zoom and place that pane's view was left (as it is, the first time). */
  private takePlan(i: number): void {
    const at = this.planViews.get(i);
    if (at) this.view.setCenterAndScale(at.cx, at.cy, at.scale);
  }

  /**
   * With several panes, the active pane becomes a plan, starting as the live plan is, or a 3D view
   * seen from `preset` (isometric when none), and takes the live view of its kind; the live view of
   * the other kind it held moves to another pane of that kind, when there is one. Top/Plan, 3D View
   * and the standard views do this when no pane shows their kind; a pane's chip, whenever asked.
   */
  private async turnActivePane(kind: PaneKind, preset?: ViewPreset): Promise<void> {
    const i = store.view3d ? livePane() : livePlanPane();
    if (i < 0) return;
    if (paneKind(i) === kind) {
      if (kind === "3d" && preset) this.view3d?.setView(preset);
      return;
    }
    if (kind === "plan") {
      this.leavePlan();
      this.paneCams.delete(i);
      this.paneLooks.delete(i);
      setPaneKind(i, "plan");
      if (livePane() >= 0) this.take3d(livePane());
      else this.view3d?.hide();
      store.view3d = false;
    } else {
      if (!this.view3d?.visible) {
        await this.show3d();
        if (!this.view3d?.visible) return;
      }
      this.leave3d();
      setPaneKind(i, "3d");
      this.paneLooks.set(i, this.look());
      this.takePlan(livePlanPane());
      this.view3d.setView(preset ?? "iso");
      store.view3d = true;
    }
    store.emit("view3d", "view");
    this.requestDraw();
    this.queuePictures(true);
    this.queuePlanPictures();
  }

  /** Makes pane `i` the active one: the live view of its kind moves there first when it shows a picture. */
  private focusPane(i: number): void {
    if (pictureOf(i)) {
      if (paneKind(i) === "plan") this.activatePlanPane(i);
      else this.activatePane(i);
    } else {
      this.setActive3d(i === livePane());
    }
    this.requestDraw();
  }

  /** A pane's chip menu: pane `i` made active, then showing the plan or the 3D view (seen from `preset`, when given). */
  private async showInPane(i: number, kind: PaneKind, preset?: ViewPreset): Promise<void> {
    this.focusPane(i);
    await this.turnActivePane(kind, preset);
  }

  /** The standard view 3D pane `i` looks from, by name, for its chip; null for a plan or a view turned from them. */
  private paneView(i: number): string | null {
    const v = this.view3d;
    if (paneKind(i) !== "3d" || !v) return null;
    const state = i === livePane() ? v.cameraState() : this.paneCams.get(i);
    const preset = state ? v.standardViewOf(state) : startView(i);
    return STANDARD_VIEWS.find(([p]) => p === preset)?.[1] ?? null;
  }

  /** The menu of pane `i`'s chip: what it shows, the standard views (a 3D pane's), and closing it. */
  private paneMenu(i: number): Row[] {
    const rows: Row[] = [
      { label: "Show Plan Here", checked: () => paneKind(i) === "plan", run: () => void this.showInPane(i, "plan") },
      { label: "Show 3D Here", checked: () => paneKind(i) === "3d", run: () => void this.showInPane(i, "3d") },
    ];
    if (paneKind(i) === "3d") {
      rows.push("-", ...STANDARD_VIEWS.map(([preset, label]): Row => ({ label, i18n: `View › ${label}`, run: () => void this.showInPane(i, "3d", preset) })));
    }
    rows.push("-", { label: "Close Pane", enabled: () => canClosePane(i), run: () => closePane(i) });
    // a look may build its own menu round these rows (the Rhino look's viewport title menu)
    return paneMenuOf(i, rows);
  }

  /**
   * Names the panes' chips again, then draws the pictures of the 3D panes without the live view
   * again, soon, when what they show has changed (or `force`). Called after every frame of the
   * live 3D view, so its pane's chip follows it.
   */
  private queuePictures(force = false): void {
    relabelPanes();
    const v = this.view3d;
    if (!multiPane() || !v?.visible || (!force && v.lookVersion === this.picturedAt)) return;
    clearTimeout(this.picturesTimer);
    this.picturesTimer = window.setTimeout(() => this.drawPictures(), PICTURE_DELAY_MS);
  }

  private drawPictures(): void {
    const v = this.view3d;
    if (!multiPane() || !v?.visible) return;
    this.picturedAt = v.lookVersion;
    const refining: number[] = [];
    let traced = false;
    for (let i = 0; i < paneCount(); i++) {
      const canvas = pictureOf(i);
      if (!canvas || paneKind(i) !== "3d") continue;
      const look = this.paneLooks.get(i) ?? this.look();
      if (look.mode === "pathtraced") traced = true;
      if (this.picturePane(v, i, canvas, look)) refining.push(i);
    }
    // the Path Traced panes' own renderer goes once none is left
    if (!traced) v.releasePanes();
    this.refinePictures(refining);
  }

  /** Draws pane `i`'s picture; true while it is still refining (Path Traced). */
  private picturePane(v: View3D, i: number, canvas: HTMLCanvasElement, look: PaneLook): boolean {
    // a pane not yet used frames the visible model afresh in its standard view
    return v.picture(this.paneCams.get(i) ?? v.presetState(startView(i), canvas.clientWidth, canvas.clientHeight), canvas, look);
  }

  /** The Path Traced panes still refining take a sample more each frame, until they have their samples. */
  private refinePictures(panes: readonly number[]): void {
    cancelAnimationFrame(this.refineFrame);
    if (panes.length === 0) return;
    this.refineFrame = requestAnimationFrame(() => {
      const v = this.view3d;
      if (!multiPane() || !v?.visible) return;
      this.refinePictures(
        panes.filter((i) => {
          const canvas = pictureOf(i);
          return canvas !== null && paneKind(i) === "3d" && this.picturePane(v, i, canvas, this.paneLooks.get(i) ?? this.look());
        }),
      );
    });
  }

  /** Draws the pictures of the plan panes without the live plan again, soon. */
  private queuePlanPictures(): void {
    if (!multiPane()) return;
    clearTimeout(this.planPicturesTimer);
    this.planPicturesTimer = window.setTimeout(() => this.drawPlanPictures(), PICTURE_DELAY_MS);
  }

  private drawPlanPictures(): void {
    if (!multiPane()) return;
    for (let i = 0; i < paneCount(); i++) {
      const canvas = pictureOf(i);
      if (!canvas || paneKind(i) !== "plan" || !canvas.clientWidth || !canvas.clientHeight) continue;
      let pic = this.planPictures.get(i);
      if (!pic) {
        const view = new View();
        pic = { view, renderer: new Renderer(canvas, view, this.scene, PICTURE_OVERLAY) };
        this.planPictures.set(i, pic);
      }
      // a pane not yet used shows the plan as the live plan does now
      let at = this.planViews.get(i);
      if (!at) {
        at = { cx: this.view.cx, cy: this.view.cy, scale: this.view.scale };
        this.planViews.set(i, at);
      }
      pic.view.setCenterAndScale(at.cx, at.cy, at.scale);
      pic.renderer.renderNow(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1);
    }
  }

  /** Draws the 3D view again as Parasolid faces arrive from the worker (parasolidDecode.ts). */
  private readonly redraw3dFaces = (): void => {
    this.stale3d = true;
    if (this.seen3d) this.update3d();
  };

  /** Gives the 3D view the current document's model when it is out of date. */
  private update3d(): void {
    const session = store.session;
    if (!this.view3d || !session || !this.stale3d || this.memory3dFull) return;
    const began = performance.now();
    const meshes = explodedMeshes(this.shownMeshes(session), this.layers3d());
    try {
      this.view3d.setModel(meshes, session.doc.resources(), this.shownClouds(session));
    } catch (err) {
      if (!isOutOfMemoryError(err)) throw err;
      // the browser ran out of memory building it: 2D keeps working and the 3D view stays empty
      this.memory3dFull = true;
      const faces = meshes.reduce((n, m) => n + Math.floor(m.triangles.length / 9), 0);
      reportFailure("3d-memory", err, { faces });
      toast("This drawing's 3D is too big for this device. 2D still works.", "info");
      return;
    }
    this.view3d.setLights(session.doc.lights3d());
    // the dash style's dashes, as this drawing has them
    this.view3d.setDashes(this.dashes3d());
    this.view3d.setVisibleLayers(this.layers3d(), this.scene.grayedLayers(store.activeLayerId));
    this.stale3d = false;
    if (!this.view3d.visible) this.unframed3d = true;
    if (floating3d()) redrawFloating("3d");
    // the solids this build left with their edges' faces go to the worker for their Parasolid ones
    decodeWaitingXt(this.redraw3dFaces);
    this.rebuild3dMs = performance.now() - began;
  }

  /**
   * The meshes the 3D view draws of `session`'s model, on every layer (setVisibleLayers picks the
   * layers): without hidden objects (View > Hide Selected Objects) or objects in a hidden class (or in
   * an object whose class is: a symbol, a group), as the plan leaves them out, and rooms coloured by a
   * field (AEC > Space Planning > Colour Spaces) in that colour. Untouched objects keep their meshes
   * from one call to the next (model3d's kept parts).
   */
  private shownMeshes(session: EditSession): Mesh3D[] {
    const hidden = hiddenObjects();
    const model = session.doc.model3d();
    const classHidden = (index: number): boolean => this.scene.ownClassVisibility(index) === "hidden";
    const topHidden = new Map<string, boolean>();
    const inHiddenClass = (m: Mesh3D): boolean => {
      if (classHidden(m.classIndex)) return true;
      let top = topHidden.get(m.objectId);
      if (top === undefined) topHidden.set(m.objectId, (top = classHidden(session.doc.object(m.objectId)?.classIndex ?? -1)));
      return top;
    };
    const anyHidden = session.doc.classes().some((c) => c.visibility === "hidden");
    const shown = hidden.size || anyHidden ? model.filter((m) => !hidden.has(m.objectId) && !(anyHidden && inHiddenClass(m))) : model;
    const roomColours = spaceColours(session.doc);
    return roomColours.size ? shown.map((m) => (roomColours.has(m.objectId) ? { ...m, color: roomColours.get(m.objectId)! } : m)) : shown;
  }

  /** The point-cloud objects the 3D view shows: those not hidden, nor in a hidden class, nor in a group that is. */
  private shownClouds(session: EditSession): PlacedCloud[] {
    const all = session.doc.pointClouds();
    if (!all.length) return all;
    const hidden = hiddenObjects();
    const classHidden = (index: number): boolean => this.scene.ownClassVisibility(index) === "hidden";
    const topClass = (id: string): number => session.doc.object(id)?.classIndex ?? -1;
    return all.filter((c) => !hidden.has(c.objectId) && !hidden.has(c.cloudId) && !classHidden(c.classIndex) && (c.objectId === c.cloudId || !classHidden(topClass(c.objectId))));
  }

  /** Design layers the 3D view shows. */
  private layers3d(): Set<string> {
    return this.scene.modelLayers(store.activeLayerId);
  }

  /**
   * A box drawn over the 3D view selects what 2D's Rectangle would: the objects wholly inside it, or the ones it touches
   * when it was drawn leftwards, on the layers the 2D select picks from and not locked or kept out by their class. The
   * storeys and stage of a model are on layers of their own, so it takes from all of them; the active layer changes only
   * when nothing caught is on it. Shift adds to what is selected.
   */
  private box3d(box: ScreenBox, crossing: boolean, additive: boolean): void {
    const doc = store.session?.doc;
    const active = store.activeLayerId;
    if (!this.view3d || !doc || !active || store.editGroupId !== null) return;
    const pickable = new Set(this.scene.pickableLayers(active));
    const hits = this.view3d.idsInBox(box, crossing).filter((id) => {
      const o = doc.object(id);
      return !!o && pickable.has(o.layerId) && this.scene.isClassPickable(o.classIndex) && !isLockedObject(doc, o);
    });
    if (hits.length === 0) {
      if (!additive) setSelection([]);
      return;
    }
    if (additive && store.selection.size > 0) {
      setSelection([...store.selection, ...hits]);
      return;
    }
    const layer = this.scene.pickableLayers(active).find((l) => hits.some((id) => doc.object(id)?.layerId === l)) ?? active;
    // the layer changes first: choosing a layer prunes the selection to it, so the hits are set after
    if (layer !== store.activeLayerId) setActiveLayer(layer);
    setSelection(hits);
  }

  /**
   * A right-click in the 3D view, as in 2D: the object under the pointer is selected unless it already is (so the menu
   * acts on the selection), and the object menu opens. Rows that need a point of the 2D drawing are left out.
   */
  private menu3d(clientX: number, clientY: number): void {
    const doc = store.session?.doc;
    if (!this.view3d || !doc || !this.drawingMenu) return;
    const found = this.view3d.objectAt(clientX, clientY);
    const obj = found ? doc.object(found) : undefined;
    const target = obj && !isLockedObject(doc, obj) ? obj : null;
    if (target && !store.selection.has(target.id)) {
      if (target.layerId !== store.activeLayerId) setActiveLayer(target.layerId);
      setSelection([target.id]);
    }
    this.drawingMenu(clientX, clientY, target?.id ?? null);
  }

  /** A click in the 3D view selects the object, making its layer active; Shift adds it to the selection. */
  private pick3d(id: string | null, additive: boolean): void {
    const doc = store.session?.doc;
    // a locked object can't be picked in 3D either (View > Lock Selection): a click on it picks nothing
    const found = id && doc ? doc.object(id) : null;
    const obj = found && !isLockedObject(doc, found) ? found : null;
    if (!obj) {
      if (!additive) setSelection([]);
      return;
    }
    // choosing a layer lets go of what's selected on the others, so a Shift-click that adds leaves it
    if (obj.layerId !== store.activeLayerId && !(additive && store.selection.size > 0)) setActiveLayer(obj.layerId);
    const next = new Set(additive ? store.selection : []);
    if (additive && next.has(obj.id)) next.delete(obj.id);
    else next.add(obj.id);
    setSelection(next);
  }

  /**
   * What a tab holds. Made here and not where its drawing is opened: its `ref` lives as long as the tab, and
   * with it everything the function that made it holds, which must not be the session, or a drawing put to
   * sleep keeps its memory.
   */
  private newTab(of: Pick<OpenDrawing, "session" | "name" | "handle" | "source" | "fileSize"> & Partial<OpenDrawing>): OpenDrawing {
    const d: OpenDrawing = {
      seen: null,
      untitled: false,
      overwriteConfirmed: false,
      layerId: null,
      classIndex: null,
      selection: new Set<string>(),
      view: null,
      behindScene: null,
      asleep: null,
      unlisten: () => undefined,
      ...of,
      ref: this.drawingRef(() => d),
    };
    return d;
  }

  /** A drawing just read and parsed: it goes in a tab of its own, or in place of `replacing` (when that is still open), and comes to the front fitted in the window. */
  private attach(
    session: EditSession,
    name: string,
    handle: FileSystemFileHandle | null,
    fileSize: number,
    source: DocumentSource | null,
    replacing: OpenDrawing | null,
  ): void {
    if (source?.readOnly) session = readOnlySession(session, () => toast("This drawing is view only"));
    const before = { shown: this.shown, drawings: [...this.drawings] };
    this.stash();
    const d = this.newTab({ session, name, handle, source, fileSize });
    d.unlisten = session.onChange((e) => this.changedBehind(d, e));
    // a drawing woken goes back in its own tab
    if (!replacing && this.waking) {
      replacing = this.waking;
      this.waking = null;
    }
    const at = replacing ? this.drawings.indexOf(replacing) : -1;
    if (at >= 0) {
      this.autosave?.forget(this.drawings[at].session);
      this.drawings[at] = d;
    }
    else this.drawings.push(d);
    this.autosave?.track(session, () => ({
      name: store.session === session ? store.fileName : d.name,
      size: store.session === session ? store.fileSize : d.fileSize,
    }));
    try {
      this.present(d);
    } catch (err) {
      // a drawing that can't be shown is not left attached: the window goes back as it was, and the error goes up
      this.undoAttach(d, session, replacing, at, before);
      throw err;
    }
    // the drawing it replaced stops listening only now that the new one is in front
    if (at >= 0 && replacing) {
      replacing.unlisten();
      drawingClosed(replacing.ref, d.ref);
    }
  }

  /**
   * Takes back an attach whose present threw: the drawing it replaced comes back in its tab, the
   * one that was in front before comes back to the front, and the new drawing is gone.
   */
  private undoAttach(
    d: OpenDrawing,
    session: EditSession,
    replacing: OpenDrawing | null,
    at: number,
    before: { shown: OpenDrawing | null; drawings: OpenDrawing[] },
  ): void {
    this.detachSession?.();
    this.detachSession = null;
    this.autosave?.forget(session);
    d.unlisten();
    this.drawings.splice(0, this.drawings.length, ...before.drawings);
    if (replacing && at >= 0 && !replacing.asleep) {
      // its listener was never removed; only its autosave was set aside
      this.autosave?.track(replacing.session, () => ({
        name: store.session === replacing.session ? store.fileName : replacing.name,
        size: store.session === replacing.session ? store.fileSize : replacing.fileSize,
      }));
    }
    if (before.shown && this.drawings.includes(before.shown)) {
      try {
        this.present(before.shown);
        return;
      } catch {
        // shown again below as an empty window
      }
    }
    this.clearWindow();
  }

  /**
   * An open drawing as features hold on to it (an agent's run): the window's layer, selection and
   * view while it is in front, what its tab keeps while it is behind.
   */
  private drawingRef(of: () => OpenDrawing): DrawingRef {
    const front = (): boolean => this.shown === of();
    const plan = (): View => {
      const d = of();
      const v = new View();
      v.setSize(this.view.width, this.view.height);
      if (d.view) v.setCenterAndScale(d.view.cx, d.view.cy, d.view.scale);
      return v;
    };
    return {
      get session() {
        return of().session;
      },
      get source() {
        return of().source;
      },
      name: () => (front() ? store.fileName : of().name),
      isOpen: () => this.drawings.includes(of()),
      isShown: front,
      show: () => this.switchDrawing(of()),
      activeLayerId: () => (front() ? store.activeLayerId : of().layerId),
      setActiveLayer: (id) => {
        if (front()) setActiveLayer(id);
        else if (of().layerId !== id) {
          of().layerId = id;
          of().selection = new Set<string>();
        }
      },
      activeClassIndex: () => (front() ? store.activeClassIndex : of().classIndex),
      selection: () => (front() ? store.selection : of().selection),
      setSelection: (ids) => {
        if (front()) setSelection(ids);
        else of().selection = new Set(ids);
      },
      editGroupId: () => (front() ? store.editGroupId : null),
      visibleRect: () => (front() ? this.view : plan()).visibleRect(),
      zoomTo: (box) => {
        if (front()) {
          // the plan moves there as Preferences say view changes move
          return new Promise<void>((resolve) => {
            glide(this.view, () => this.view.fit(box), resolve);
            this.requestDraw();
          });
        }
        const v = plan();
        v.fit(box);
        of().view = { cx: v.cx, cy: v.cy, scale: v.scale };
        return Promise.resolve();
      },
      scene: () => {
        const d = of();
        if (front()) return this.scene;
        if (!d.behindScene) {
          d.behindScene = new Scene();
          d.behindScene.setDocument(d.session.doc);
        }
        return d.behindScene;
      },
    };
  }

  /**
   * An edit to a drawing behind the one in front (an agent at work in it): its scene forgets what
   * changed, its tab's unsaved mark follows, and what keeps up with edits (edit followers) does.
   */
  private changedBehind(d: OpenDrawing, e: ChangeEvent): void {
    if (d === this.shown || !this.drawings.includes(d)) return;
    d.behindScene?.invalidate(e);
    editMade(d.session, e, () => this.drawings.includes(d) && d !== this.shown);
    if (this.tabsQueued) return;
    this.tabsQueued = true;
    requestAnimationFrame(() => {
      this.tabsQueued = false;
      this.redrawTabs();
    });
  }

  /** Shows `d` in the window: its active layer, class, selection and view as it was left, or fitted when it is new. */
  private present(d: OpenDrawing): void {
    this.shown = d;
    this.behindStart = null;
    d.behindScene = null;
    document.body.classList.toggle("read-only", !!d.source?.readOnly);
    this.detachSession?.();
    this.detachSession = d.session.onChange((e) => this.onDocChange(e));
    store.session = d.session;
    store.fileName = d.name;
    store.handle = d.handle;
    store.fileSize = d.fileSize;
    store.overwriteConfirmed = d.overwriteConfirmed;
    this.untitled = d.untitled;
    store.activeLayerId = d.layerId;
    if (d.classIndex !== null) store.activeClassIndex = d.classIndex;
    store.symbolEdit = null;
    store.editGroupId = null;
    store.editVertex = null;
    store.preselect = null;
    store.selection = d.selection;
    this.scene.setDocument(d.session.doc);
    this.snap.invalidate();
    this.controller.cancel();
    reconcile();
    this.stale3d = true;
    this.memory3dFull = false;
    this.shown3d = this.live3d;
    if (this.live3d) {
      this.update3d();
      if (!this.lookAsLayer()) this.view3d?.setView("iso");
    } else if (!this.seen3d) {
      // built anew when 3D is next shown: until then the drawing before keeps none of it
      this.view3d?.letGo();
    }
    syncPlanRotation(this.view);
    if (d.view) {
      stopGlide();
      this.view.setCenterAndScale(d.view.cx, d.view.cy, d.view.scale);
      store.emit("view");
      this.requestDraw();
    } else {
      this.fitOpening();
    }
    // a look with only a 3D view (SketchUp's) shows a drawing there the first time it comes to the front
    if (!d.view && lookCanvas()?.start3d) void this.openIn3d();
    // several panes: the first drawing opened shows its 3D views beside the plan
    this.paneCams.clear();
    this.planViews.clear();
    if (multiPane() && !this.view3d?.visible) void this.applyPanes();
    store.emit("session", "file", "layer", "class", "selection");
    documentChanged(d.session, d.source);
    // vwx.wasm readied for this drawing's reads in idle moments once it is drawn, and again once its edits stop
    warmDrawingReads(d.session, () => this.shown === d);
    // a drawing with a picture in it starts raster's warm-up (picturesWarm.ts: once per page)
    if (holdsPictures(d.session.doc)) warmPictures();
  }

  /** Copies what the window shows of the front drawing (its name, file, layer, class, selection and view) into its tab. */
  private sync(): void {
    const d = this.shown;
    if (!d) return;
    d.name = store.fileName;
    d.handle = store.handle;
    d.fileSize = store.fileSize;
    d.overwriteConfirmed = store.overwriteConfirmed;
    d.untitled = this.untitled;
    // a symbol being edited stands in for the layer it was opened from
    const from = store.symbolEdit?.from;
    d.layerId = from ? from.layerId : store.activeLayerId;
    d.classIndex = store.activeClassIndex;
    d.selection = from ? new Set<string>() : store.selection;
    d.view = from ? { cx: from.cx, cy: from.cy, scale: from.scale } : { cx: this.view.cx, cy: this.view.cy, scale: this.view.scale };
  }

  /** Before another drawing comes to the front: the tool's work in progress ends in this one, a symbol being edited is left, and its tab keeps the rest. */
  private stash(): void {
    if (!this.shown) return;
    this.controller.cancel();
    if (store.symbolEdit) this.exitSymbol();
    this.sync();
  }

  /** A tab clicked, or Window > Drawings: brings `d` to the front as it was left, unless the front one can't be left now. */
  private switchDrawing(d: OpenDrawing): void {
    if (d === this.shown || !this.drawings.includes(d)) return;
    const why = leaveRefusal();
    if (why) {
      toast(why, "info");
      return;
    }
    if (d.asleep) return void this.wake(d);
    this.stash();
    // the drawing the Start tab was picked over comes back in the 3D view it was left in
    const left = this.behindStart?.d === d ? this.behindStart : null;
    this.present(d);
    if (left?.cam && !multiPane()) void this.show3d().then(() => this.shown === d && store.view3d && this.view3d?.setCameraState(left.cam!));
  }

  /**
   * The Start tab, or Window > Home Screen: the start page comes to the front, as a tab does. The
   * drawings stay open in their tabs; the one that was in front keeps its layer, selection and view.
   */
  private showStart(): void {
    const d = this.shown;
    if (!d) return;
    const why = leaveRefusal();
    if (why) {
      toast(why, "info");
      return;
    }
    const cam = store.view3d && this.view3d ? this.view3d.cameraState() : null;
    this.stash();
    this.clearWindow();
    this.behindStart = { d, cam };
  }

  /** The start page's Back, or Esc on it: the drawing it was opened over comes back to the front (the first open one if that has closed). */
  private leaveStart(): void {
    if (this.shown) return;
    const back = this.behindStart && this.drawings.includes(this.behindStart.d) ? this.behindStart.d : this.drawings[0];
    if (back) this.switchDrawing(back);
  }

  /**
   * File > Close and a tab's ×: closes a drawing (the front one by default), asking first when it
   * has unsaved changes. The tab to its right comes to the front, or the one before; closing the
   * last goes back to the start page.
   */
  private async closeDrawing(d: OpenDrawing | null = this.shown): Promise<void> {
    if (!d) return;
    this.sync();
    if (d === this.shown) {
      const why = leaveRefusal();
      if (why) {
        toast(why, "info");
        return;
      }
    }
    const busy = closeQuestion(d.ref);
    if (busy && !(await confirmDialog("Close drawing", `${busy} Close ${baseName(d.name)} all the same?`, "Close"))) return;
    if (d.session.dirty && !(await confirmDialog("Unsaved changes", `Close ${baseName(d.name)} and discard its unsaved changes?`, "Discard"))) return;
    const i = this.drawings.indexOf(d);
    if (i < 0) return;
    this.drawings.splice(i, 1);
    d.unlisten();
    drawingClosed(d.ref, null);
    // its bodies still waiting for Parasolid faces are not wanted
    stopDecodingXt(d.session.doc);
    // the module's copy of it (an export's, or warmDrawingReads') is let go
    dropDrawingReads(d.session.doc);
    this.autosave?.forget(d.session);
    if (d !== this.shown) {
      this.redrawTabs();
      return;
    }
    this.controller.cancel();
    // the tab to its right, or the one before; one that is awake first
    const near = [...this.drawings.slice(i), ...this.drawings.slice(0, i).reverse()];
    const next = near.find((n) => !n.asleep) ?? near[0];
    if (next?.asleep) {
      this.clearWindow();
      void this.wake(next);
    } else if (next) {
      try {
        this.present(next);
      } catch (err) {
        // it stays in its tab; the window is left empty rather than showing it half-attached
        this.clearWindow();
        toast(`Could not show ${baseName(next.name)}: ${errorMessage(err)}`);
      }
    } else this.clearWindow();
  }

  /**
   * File > Close All: closes every open drawing, those behind first, asking about each with
   * unsaved changes; one kept open (Cancel) stops it there.
   */
  private async closeAll(): Promise<void> {
    const order = [...this.drawings.filter((d) => d !== this.shown), ...(this.shown ? [this.shown] : [])];
    for (const d of order) {
      await this.closeDrawing(d);
      if (this.drawings.includes(d)) return;
    }
  }

  /**
   * File > Quit (Exit): in the desktop app the window closes as its close button closes it. In a
   * browser every drawing closes, each with unsaved changes asked about, and then the tab, where
   * the browser lets a page close it (an installed app's window; an ordinary tab stays, on the
   * start page).
   */
  private async quit(): Promise<void> {
    if (quitShell()) return;
    await this.closeAll();
    if (this.drawings.length === 0) window.close();
  }

  /** No drawing in front (the last one closed, or the Start tab picked): the window shows the start page. */
  private clearWindow(): void {
    this.shown = null;
    this.detachSession?.();
    this.detachSession = null;
    document.body.classList.remove("read-only");
    if (this.view3d?.visible) this.view3d.hide();
    store.view3d = false;
    store.session = null;
    store.fileName = "";
    store.handle = null;
    store.fileSize = 0;
    store.overwriteConfirmed = false;
    this.untitled = false;
    store.symbolEdit = null;
    store.editGroupId = null;
    store.editVertex = null;
    store.preselect = null;
    this.scene.setDocument(null);
    this.snap.invalidate();
    reconcile();
    this.stale3d = true;
    this.memory3dFull = false;
    this.shown3d = false;
    this.view3d?.letGo();
    this.paneCams.clear();
    this.planViews.clear();
    store.emit("session", "file", "layer", "class", "selection", "view3d");
    documentChanged(null, null);
    this.requestDraw();
  }

  /** The open drawings as their tabs show them. */
  private tabs(): DocTab[] {
    this.sync();
    return this.drawings.map((d) => ({
      name: baseName(d.name),
      title: d.source?.label ? `${d.name} · ${d.source.label}` : d.name,
      dirty: d.session.dirty,
      front: d === this.shown,
      asleep: d.asleep !== null,
      marks: extensionTabMarks(d.ref),
    }));
  }

  /** The open drawing that came from `source` (the same kind and id), if any. */
  private tabOfSource(source: DocumentSource | null): OpenDrawing | null {
    if (source?.id === undefined) return null;
    return this.drawings.find((d) => d.source?.kind === source.kind && d.source.id === source.id) ?? null;
  }

  /** The open drawing whose file is `handle`, if any. */
  private async tabOfHandle(handle: FileSystemFileHandle): Promise<OpenDrawing | null> {
    this.sync();
    for (const d of this.drawings) {
      if (d === this.waking) continue;
      try {
        if (d.handle && (await d.handle.isSameEntry(handle))) return d;
      } catch {
        // a handle that can no longer be read is not the same file
      }
    }
    return null;
  }

  /**
   * The open drawing that is `file` as it is on disk now, asleep or not, if any: a file Rodeo doesn't write, so that the
   * drawing has no handle. (One of another name only had the file come into it.) In an app only.
   */
  private tabMadeFrom(file: Blob): OpenDrawing | null {
    const ref = shellFileOf(file);
    if (!ref) return null;
    this.sync();
    return this.drawings.find((d) => {
      const own = d === this.waking ? null : (d.asleep?.file ?? fileBehind(d.session, d.handle));
      return d.name === ref.name && own?.id === ref.id && own.modified === ref.modified && own.size === ref.size;
    }) ?? null;
  }

  private onDocChange(e: ChangeEvent): void {
    this.scene.invalidate(e);
    this.snap.invalidate();
    reconcile();
    // a layer's saved view changes no geometry
    if (this.savingView) {
      store.emit("session");
      return;
    }
    this.stale3d = true;
    // rebuilding a big model takes a moment: wait for a pause in the edits
    if (this.seen3d) {
      clearTimeout(this.rebuild3dTimer);
      const now = performance.now();
      const alone = now - this.editedAt > REBUILD_3D_PAUSE_MS && this.rebuild3dMs <= REBUILD_3D_CHEAP_MS;
      this.editedAt = now;
      this.rebuild3dTimer = window.setTimeout(() => this.update3d(), alone ? 0 : Math.min(REBUILD_3D_MOST_MS, Math.max(REBUILD_3D_LEAST_MS, this.rebuild3dMs)));
    }
    store.emit("session");
    const session = store.session;
    if (session) editMade(session, e, () => store.session === session);
  }

  /**
   * File > Save (⌘S): writes the drawing back to the file it was opened from or saved to. A Vectorworks
   * file (or template) is written with its held parts following it. Another format is written as its
   * export writes it, without asking, so a .dxf stays a DXF. A document in Rodeo's own storage (cloud,
   * a share, a branch) always takes .vwx; a document in the person's drive takes the format its name
   * ends in. A drawing with no file yet goes to Save As.
   */
  async save(): Promise<void> {
    const session = store.session;
    if (!session) return;
    const source = documentSource();
    if (source?.readOnly) {
      toast("This drawing is view only");
      return;
    }
    if (source?.save) {
      const upload = source.save.bind(source);
      const format = source.byName ? saveFormatOf(store.fileName) : null;
      // an upload takes a while: an edit made meanwhile isn't in it, so the drawing stays unsaved
      let editedSince = false;
      const off = session.onStep(() => (editedSince = true));
      try {
        const started = performance.now();
        let written = true;
        if (format && format.id !== "vwx") written = await this.writeDrawingAs(format, async (_name, blob) => upload(new Uint8Array(await blob.arrayBuffer())), false);
        else await upload(await documentBytes(session));
        const ms = performance.now() - started;
        if (ms > 1000) note(`File > Save: writing the drawing out took ${(ms / 1000).toFixed(1)} s`);
        if (written && store.session === session && !editedSince) session.markSaved();
        store.emit("session", "file");
      } catch (err) {
        toast(`Save failed: ${errorMessage(err)}`);
      } finally {
        off();
      }
      return;
    }
    const handle = store.handle;
    if (!handle) {
      await this.saveAs();
      return;
    }
    // another program changed the file since it was opened or last written here: say so before writing over it
    const d = this.drawingOf(session);
    const now = await handle.getFile().catch(() => null);
    if (d && changedSince(d.seen, now)) {
      const choice = await showDialog<"copy" | "overwrite">({
        title: "Save",
        body: [h("p", { cls: "menu-dialog-text", text: `${baseName(handle.name)} changed since you opened it.` })],
        okLabel: "Overwrite",
        check: () => ({ value: "overwrite" }),
        second: { label: "Save a Copy", value: "copy" },
      });
      if (choice === null) return;
      if (choice === "copy") {
        await this.saveAs();
        return;
      }
      store.overwriteConfirmed = true;
    }
    if (!store.overwriteConfirmed) {
      if (!(await confirmDialog("Save", "Overwrite the original file?", "Overwrite"))) return;
      store.overwriteConfirmed = true;
    }
    this.storeLayerView();
    const format = saveFormatOf(handle.name);
    // a file in another format, or a Vectorworks file written in an older year than the drawing's own, is written
    // in the version it was last written in (fileVersion); the rest as the drawing is
    const version = fileVersion(handle);
    const saved = (): void => {
      if (store.session === session) session.markSaved();
    };
    if (format && format.id !== "vwx" && format.id !== "rodeo") {
      await this.writeOver(session, format, handle, false, saved, version);
      store.emit("session", "file");
      return;
    }
    const own = drawingYear(session.doc);
    if (format?.id === "vwx" && version !== undefined && own !== null && Number(version) < own) {
      await this.writeOver(session, format, handle, false, saved, version);
      store.emit("session", "file");
      return;
    }
    await this.writeFile(session, handle, true, () => {
      if (store.session === session) session.markSaved();
      store.emit("session", "file");
    });
  }

  /**
   * Writes the drawing to `handle`'s file (writeToFile), with the loading overlay up while a big
   * one takes its time: its X stops the save, leaving the file as it was. `saved` runs once it is
   * written, unless the drawing changed meanwhile (those changes aren't in it). Returns whether it
   * was written.
   */
  private async writeFile(session: EditSession, handle: FileSystemFileHandle, follow: boolean, saved: () => void): Promise<boolean> {
    let edited = false;
    const off = session.onStep(() => (edited = true));
    const stop = new AbortController();
    const overlay = slowLoading(`Saving ${baseName(handle.name)}…`, () => stop.abort());
    try {
      // a .rodeo file is written as one (writeRodeoToFile), any other as a .vwx
      const write = isRodeoName(handle.name) ? writeRodeoToFile : writeToFile;
      const name = store.session === session ? store.fileName : (this.drawingOf(session)?.name ?? handle.name);
      await write(session, handle, { name, follow, onProgress: (f) => overlay.progress(f), signal: stop.signal });
      await this.noteWritten(session, handle);
      if (!edited) saved();
      return true;
    } catch (err) {
      // stopped by hand, or (a phone or tablet) the sheet asking where the file goes was put away: nothing to say
      if (!stop.signal.aborted && !saveCancelled(err)) toast(`Save failed: ${errorMessage(err)}`);
      return false;
    } finally {
      overlay.done();
      off();
    }
  }

  /** The drawing's file as it is now, once Rodeo has written it: the next Save compares with this. A copy written elsewhere is not its file. */
  private async noteWritten(session: EditSession, handle: FileSystemFileHandle): Promise<void> {
    const d = this.drawingOf(session);
    const own = store.session === session ? store.handle : d?.handle;
    if (!d || !own || (own !== handle && !(await own.isSameEntry(handle).catch(() => false)))) return;
    const now = await handle.getFile().catch(() => null);
    if (now) d.seen = stampOf(now);
  }

  private drawingOf(session: EditSession): OpenDrawing | undefined {
    return this.drawings.find((d) => d.session === session);
  }

  /**
   * Writes the drawing in `format` over `handle`'s file, as its export writes that format (asking what
   * it asks when `ask`). `saved` runs once it is written with no change meanwhile. Returns whether it
   * was written; a failure is said to the person.
   */
  private async writeOver(session: EditSession, format: SaveFormat, handle: FileSystemFileHandle, ask: boolean, saved: () => void, version?: string): Promise<boolean> {
    let written = false;
    const out: FileOut = async (_name, blob) => writeHandle(handle, new Uint8Array(await blob.arrayBuffer()));
    try {
      await saveSnapshot(
        session,
        async () => {
          written = await this.writeDrawingAs(format, out, ask, version);
        },
        () => {
          if (written) saved();
        },
      );
      if (written) await this.noteWritten(session, handle);
      return written;
    } catch (err) {
      if (saveCancelled(err)) return false;
      toast(`Save failed: ${errorMessage(err)}`);
      return false;
    }
  }

  /**
   * File > Save As…: asks where, and in which format, to save the drawing. The name suggested is the
   * drawing's own format's, with "-edited" added to a file that exists. A .vwx (or template) is written
   * as before and the window moves to that file; a file in any other format Rodeo writes is written as
   * its export writes it (asking what that asks) and the window moves to it too, but for a page or a picture
   * (PDF, SVG…) of a drawing that isn't one: that is a copy, and the window stays on the drawing with its
   * unsaved changes. Where the browser can't pick a place, the drawing is downloaded in the format picked in a small dialog.
   */
  async saveAs(): Promise<void> {
    const session = store.session;
    if (!session) return;
    const first = defaultSaveFormat(store.fileName);
    const formats = saveFormatsFrom(first);
    const suggested = nameIn(this.untitled ? store.fileName : `${baseOf(store.fileName)}-edited`, first);
    const copies = (format: SaveFormat): boolean => format.page && format !== first;
    const copied = (name: string): void => toast(`Saved a copy as ${name}.`, "info");
    try {
      const target = await chooseSaveTarget(suggested, formats, "Save As");
      if (!target) return;
      if (target.kind === "handle") {
        // a name with no extension, or one Rodeo doesn't write, tells no format: ask, and write the file the picker made
        const format = saveFormatOf(target.handle.name) ?? (await askFormatFor(target.handle.name, formats));
        if (!format) return;
        this.storeLayerView();
        const copy = copies(format);
        const markSaved = (): void => {
          if (!copy && store.session === session) session.markSaved();
        };
        const version = await this.saveToHandle(session, format, target.handle, !copy, markSaved, "Save As");
        if (version === null) return;
        if (version !== undefined) keepFileVersion(target.handle, version);
        if (copy) return copied(target.handle.name);
        if (store.session === session) {
          store.handle = target.handle;
          store.fileName = target.handle.name;
          store.overwriteConfirmed = true;
          this.untitled = false;
          await this.noteWritten(session, target.handle);
        }
        void rememberRecent(target.handle);
      } else {
        const choice = await askSaveFormat("Save As", suggested, formats);
        if (!choice) return;
        this.storeLayerView();
        let written = false;
        await saveSnapshot(
          session,
          async () => {
            written = await this.writeDrawingAs(choice.format, (_name, blob) => download(choice.name, blob), true);
          },
          () => {
            if (written && !copies(choice.format) && store.session === session) session.markSaved();
          },
        );
        if (!written) return;
        if (copies(choice.format)) return copied(choice.name);
      }
      store.emit("session", "file");
    } catch (err) {
      toast(`Save failed: ${errorMessage(err)}`);
    }
  }

  /**
   * Writes the drawing to `handle` as Save As and Save a Copy As do, in `format`: a .rodeo as it is; a
   * Vectorworks file in the year picked (asked first, the drawing's own year writing it as it is, and an
   * older year through writeOver); any other format as its export writes it, asking what that asks. Resolves
   * the version written (undefined when none is, or the drawing's own year is unknown), or null when
   * cancelled or nothing was written.
   */
  private async saveToHandle(session: EditSession, format: SaveFormat, handle: FileSystemFileHandle, follow: boolean, saved: () => void, title: string): Promise<string | undefined | null> {
    if (format.id === "rodeo") return (await this.writeFile(session, handle, follow, saved)) ? undefined : null;
    if (format.id === "vwx") {
      const own = drawingYear(session.doc);
      const year = await askVwxYear(own, title);
      if (year === "cancel") return null;
      if (year === null || year === own) return (await this.writeFile(session, handle, follow, saved)) ? (own === null ? undefined : String(own)) : null;
      return (await this.writeOver(session, format, handle, false, saved, String(year))) ? String(year) : null;
    }
    if (!(await this.writeOver(session, format, handle, true, saved))) return null;
    return lastVersion(format.id);
  }

  /**
   * File > Save a Copy As…: the drawing as it stands to a file of its own, in the format the name
   * chosen gives (asked as Save As asks), while the window goes on working on the file it had, unsaved
   * changes and all. Save as Template… (`template`) does the same to a .sta, which New from Template…
   * starts drawings from.
   */
  async saveCopyAs(template = false): Promise<void> {
    const session = store.session;
    if (!session) return;
    const first = template ? TEMPLATE_FORMAT : defaultSaveFormat(store.fileName);
    const formats = saveFormatsFrom(first);
    const suggested = nameIn(template ? baseOf(store.fileName) : `${baseOf(store.fileName)} copy`, first);
    try {
      const target = await chooseSaveTarget(suggested, formats, template ? "Save as Template" : "Save a Copy As");
      if (!target) return;
      let copy: string;
      if (target.kind === "handle") {
        // a name with no extension, or one Rodeo doesn't write, tells no format: ask, and write the file the picker made
        const format = saveFormatOf(target.handle.name) ?? (await askFormatFor(target.handle.name, formats));
        if (!format) return;
        this.storeLayerView();
        const version = await this.saveToHandle(session, format, target.handle, false, () => undefined, "Save a Copy As");
        if (version === null) return;
        if (version !== undefined) keepFileVersion(target.handle, version);
        copy = target.handle.name;
      } else {
        const choice = await askSaveFormat(template ? "Save as Template" : "Save a Copy As", suggested, formats);
        if (!choice) return;
        this.storeLayerView();
        const written = await this.writeDrawingAs(choice.format, (_name, blob) => download(choice.name, blob), true);
        if (!written) return;
        copy = choice.name;
      }
      toast(`Saved ${template ? "a template" : "a copy"} as ${copy}; you're still working on ${baseOf(store.fileName)}.`, "info");
    } catch (err) {
      toast(`Save failed: ${errorMessage(err)}`);
    }
  }

  /**
   * Writes the open drawing in `format` through `out`, as the Save or Export command for that format
   * writes it: a Vectorworks file (or template) as it is saved, each other format as its export writes
   * it. The export's dialogs ask what they ask (version, options) unless `ask` is false, which takes
   * `version` when given (the version a file was last written in, fileVersion) else the version last picked
   * for a format that has one (a Vectorworks file: its own year, never an older one). Resolves true once a
   * file is handed to `out`; false when cancelled, when there is nothing to write, or on failure (the export
   * says why). Throws for a format with no writer.
   */
  async writeDrawingAs(format: SaveFormat, out: FileOut, ask = true, version?: string): Promise<boolean> {
    const session = store.session;
    if (!session) return false;
    const id = format.id;
    // a file of this format the drawing was opened from, and hasn't changed since, is written out as it was (drawingSources.ts)
    const kept = unchangedSource(session, id);
    if (kept) {
      await out(nameIn(store.fileName, format), kept.blob);
      toast("Written as it was opened.", "info");
      return true;
    }
    switch (id) {
      case "rodeo":
        await out(nameIn(store.fileName, format), await rodeoBlob(session, store.fileName));
        return true;
      case "vwx":
        return this.writeVwxAs(session, format, out, ask, version);
      case "dxf":
        return this.exportDxf(ask, out, version);
      case "pdf":
        return this.exportPdf(out);
      case "svg":
        return this.exportSvg(out, ask);
      case "eps":
        return this.exportEps(out, ask);
      case "emf":
        return this.exportEmf(out);
      case "ifc":
      case "skp":
      case "3dm":
      case "glb":
      case "obj":
      case "fbx":
      case "dae":
      case "ply":
      case "3mf":
      case "3ds":
      case "las":
        return this.exportModel(id as ModelFormat, ask, out, version);
      case "stl":
        return exportStlDialog(this.layers3d(), out);
      case "usdz":
        return exportUsdDialog(this.layers3d(), out, "usdz");
      case "step":
      case "iges":
        return (await import("./brepExport.ts")).exportBrepDialog(id as "step" | "iges", out);
      default:
        throw new Error(`Rodeo has no writer for the ${id} format`);
    }
  }

  /**
   * The drawing as a Vectorworks file in the year asked for (the dialog, when `ask`), else `version` (a year, as
   * a string), else the drawing's own year (never an older one). The own year writes the drawing as it is
   * (documentBlob); an older year through exportForYear, its notes toasted. Resolves true once it is handed to
   * `out`; false when cancelled.
   */
  private async writeVwxAs(session: EditSession, format: SaveFormat, out: FileOut, ask: boolean, version?: string): Promise<boolean> {
    const own = drawingYear(session.doc);
    const year = ask ? await askVwxYear(own, "Export Vectorworks") : version !== undefined ? Number(version) : own;
    if (year === "cancel") return false;
    if (year === null || year === own) {
      const overlay = slowLoading(`Saving ${baseName(store.fileName)}…`);
      try {
        await out(nameIn(store.fileName, format), await documentBlob(session, (f) => overlay.progress(f)));
      } finally {
        overlay.done();
      }
      return true;
    }
    const older = exportForAnyYear(await withHeldImages(session.doc, () => vectorworksBytes(session, year)), year);
    const said = noteSummary(older.notes, year);
    if (said) toast(said + ".", "info");
    await out(nameIn(store.fileName, format), new Blob([older.bytes as BlobPart], { type: "application/octet-stream" }));
    return true;
  }

  /**
   * File > Export > Export Original Files…: a file the drawing came from, written out as it was. With several kept, a
   * list picks one (drawingSources.ts). Resolves true once a file is handed to `out`.
   */
  async exportOriginals(out: FileOut = download): Promise<boolean> {
    const session = store.session;
    if (!session) return false;
    const kept = sourcesOf(session);
    if (!kept.length) {
      toast("No original files are kept with this drawing.", "info");
      return false;
    }
    let chosen = kept[0];
    if (kept.length > 1) {
      const picked = await toolPrefs("Original Files", [{ kind: "choice", key: "file", label: "File", wide: true, value: "0", options: kept.map((k, i) => ({ value: String(i), label: k.name })) }]);
      if (!picked) return false;
      chosen = kept[Number(picked.choice("file"))] ?? kept[0];
    }
    await out(chosen.name, chosen.blob);
    return true;
  }

  /** Whether an open drawing has changes to save. */
  anyUnsaved(): boolean {
    return this.drawings.some((d) => d.session.dirty);
  }

  /**
   * File > Save All: saves each open drawing with unsaved changes as Save would (asking where for
   * one never saved), the front one first, then brings back the one that was in front.
   */
  async saveAll(): Promise<void> {
    const front = this.shown;
    const unsaved = this.drawings.filter((d) => d.session.dirty).sort((a, b) => Number(b === front) - Number(a === front));
    if (!unsaved.length) {
      toast("Every open drawing is saved.", "info");
      return;
    }
    for (const d of unsaved) {
      if (!this.drawings.includes(d)) continue;
      if (d !== this.shown) {
        this.switchDrawing(d);
        // the front one couldn't be left (a tool's work in progress, say): stop here
        if (this.shown !== d) return;
      }
      await this.save();
    }
    if (front && this.shown !== front) this.switchDrawing(front);
    const left = this.drawings.filter((d) => d.session.dirty).length;
    if (left) toast(`${left} drawing${left === 1 ? " is" : "s are"} still unsaved.`, "info");
  }

  /**
   * File > Export > Export DXF…: asks which AutoCAD version (`given`, else the last one picked, when `ask` is
   * false), then hands the DXF to `out` (a download unless given). Resolves true once it is written.
   */
  async exportDxf(ask = true, out: FileOut = download, given?: string): Promise<boolean> {
    const session = store.session;
    if (!session) return false;
    // the module's copy and object index readied while the version is asked (exportDxfParts' held route, warmExportDxf)
    if (ask) warmWhileAsking(session, warmExportDxf);
    const version = ask ? await askVersion("dxf", "Export DXF") : (given ?? lastVersion("dxf"));
    if (version === null || store.session !== session) return false;
    try {
      // written in a worker when the drawing is big enough (drawingWrite.ts); a big drawing's pictures are read back from its file on the page (withHeldImages)
      const { blob, report = {} } = await drawingFile(session.doc, { hidden: [...hiddenObjects()], job: { format: "dxf", version, views: savedViews()?.dxfViews(), at: exportMap() } });
      const name = `${baseOf(store.fileName)}.dxf`;
      await out(name, blob);
      // lights: AutoCAD 2004 and older have no light, and one in a symbol or a group isn't written yet
      const tooOld = report[LIGHT_TOO_OLD] ?? 0;
      const lights = tooOld + (report[LIGHT_NOT_PLACED] ?? 0);
      if (lights > 0) toast(`Exported ${name} without ${lights === 1 ? "a light" : `${lights} lights`}: ${tooOld > 0 ? "pick AutoCAD 2007 or newer to keep lights" : "lights in symbols and groups aren't written yet"}.`, "info");
      else if (report[CLOUDS_LEFT_OUT]) toast(`Exported ${name} without its point clouds.`, "info");
      return true;
    } catch (err) {
      toast(`DXF export failed: ${errorMessage(err)}`);
      return false;
    }
  }

  /**
   * File > Export > Export Vectorworks…: the drawing as the file an older Vectorworks opens, named
   * as Vectorworks names its own ("plan v2026.vwx"). The drawing itself stays as it is.
   */
  async exportVwx(): Promise<void> {
    const session = store.session;
    if (!session) return;
    const own = drawingYear(session.doc);
    const year = await askVwxYear(own);
    if (year === "cancel" || store.session !== session) return;
    const done = showLoading("Writing the Vectorworks file…");
    try {
      await nextPaint();
      if (year === null || year === own) {
        // the drawing as it is: its own year, or one not known (then the name says no year)
        downloadBlob(year === null ? `${baseName(store.fileName)}.vwx` : `${baseName(store.fileName)} v${year}.vwx`, await documentBlob(session, (f) => done.progress(f)));
        return;
      }
      const out = exportForAnyYear(await withHeldImages(session.doc, () => vectorworksBytes(session, year)), year);
      downloadBlob(`${baseName(store.fileName)} v${year}.vwx`, new Blob([out.bytes as BlobPart], { type: "application/octet-stream" }));
      const said = noteSummary(out.notes, year);
      if (said) toast(said + ".", "info");
    } catch (err) {
      toast(`Vectorworks export failed: ${errorMessage(err)}`);
    } finally {
      done();
    }
  }

  /**
   * File > Export > Export SVG…: the layers the drawing shows, handed to `out` (a download unless given). Asks
   * the version first (SVG 1.1, the one Rodeo writes) unless `ask` is false. Resolves true once written.
   */
  async exportSvg(out: FileOut = download, ask = true): Promise<boolean> {
    const session = store.session;
    if (!session) return false;
    if (ask) warmWhileAsking(session, warmExportSvg);
    if (ask && (await askVersion("svg", "Export SVG")) === null) return false;
    if (store.session !== session) return false;
    const layerIds = this.scene.drawnLayers(store.activeLayerId).map((l) => l.id);
    try {
      // a drawing with many hatched objects is written in svg.wasm (moduleWritesSvg), fetched the first time
      await withWasm(import("@rodeo.build/svg"), "svg");
      const parts = await withHeldImages(session.doc, () => exportSvgParts(withoutHidden(session.doc), layerIds));
      await out(`${baseOf(store.fileName)}.svg`, partsBlob(parts, "image/svg+xml"));
      return true;
    } catch (err) {
      toast(`SVG export failed: ${errorMessage(err)}`);
      return false;
    }
  }

  /** The toast of an export with nothing drawn on the layers shown: false, for the caller to return. */
  private nothingDrawn(): false {
    toast("Nothing is drawn on the layers shown.", "info");
    return false;
  }

  /** Says how many images an EPSF or metafile export left out, when it left any. */
  private imagesLeftOut(file: string, count: number, why = "this format is written with vector objects only"): void {
    if (count > 0) toast(`Exported ${file} without its ${count} ${count === 1 ? "image" : "images"}: ${why}.`, "info");
  }

  /**
   * File > Export > Export EPSF…: the layers the drawing shows on one page, at the active layer's scale, handed to
   * `out` (a download unless given). Asks the version first (EPSF 3.0, the one Rodeo writes) unless `ask` is false.
   * Resolves true once written.
   */
  async exportEps(out: FileOut = download, ask = true): Promise<boolean> {
    try {
      const session = store.session;
      if (ask && session) warmWhileAsking(session, warmLayersPage);
      if (ask && (await askVersion("eps", "Export EPSF")) === null) return false;
      if (!session || store.session !== session) return false;
      const drawn = this.scene.drawnLayers(store.activeLayerId);
      const active = drawn.find((l) => l.id === store.activeLayerId) ?? drawn[0];
      if (!active) return this.nothingDrawn();
      const name = baseOf(store.fileName);
      // the page's layers at the active layer's scale, laid out and written in a worker when the drawing is big enough (drawingWrite.ts):
      // the layout is the module's own (eps.wasm, its pictures about 5 times faster), fetched the first time, or the TypeScript's if it doesn't start
      const eps = await drawingFile(session.doc, { hidden: [...hiddenObjects()], job: { format: "eps", ids: drawn.map((l) => l.id), scale: paperScale(active), name } });
      if (eps.empty) return this.nothingDrawn();
      await out(`${name}.eps`, eps.blob);
      this.imagesLeftOut(`${name}.eps`, eps.imagesLeftOut ?? 0, "CMYK JPEGs aren't written");
      const left = eps.charactersLeftOut ?? 0;
      if (left > 0) toast(`${left} ${left === 1 ? "character" : "characters"} of ${name}.eps left out. Export PDF to keep them.`, "info");
      return true;
    } catch (err) {
      toast(`EPSF export failed: ${errorMessage(err)}`);
      return false;
    }
  }

  /** File > Export > Export Metafile: the same page as Export EPSF, as a Windows enhanced metafile (EMF), handed to `out` (a download unless given). Resolves true once written. */
  async exportEmf(out: FileOut = download): Promise<boolean> {
    try {
      const session = store.session;
      if (!session) return false;
      const drawn = this.scene.drawnLayers(store.activeLayerId);
      const active = drawn.find((l) => l.id === store.activeLayerId) ?? drawn[0];
      if (!active) return this.nothingDrawn();
      const name = baseOf(store.fileName);
      const emf = await drawingFile(session.doc, { hidden: [...hiddenObjects()], job: { format: "emf", ids: drawn.map((l) => l.id), scale: paperScale(active), name } });
      if (emf.empty) return this.nothingDrawn();
      await out(`${name}.emf`, emf.blob);
      this.imagesLeftOut(`${name}.emf`, emf.imagesLeftOut ?? 0, "progressive JPEGs and very large pictures aren't written");
      return true;
    } catch (err) {
      toast(`Metafile export failed: ${errorMessage(err)}`);
      return false;
    }
  }

  /**
   * File > Export OBJ, glTF, IFC, 3DS, Rhino 3DM, FBX, Collada, PLY and SketchUp: the 3D model of the
   * design layers the 3D view shows. A Rhino or SketchUp file also takes their 2D linework, so it may hold that alone.
   * The writers of the newer formats (and Rhino's WebAssembly) load when one is first used. `ask` false
   * takes `given` (the version a file was last written in) else the version last picked, rather than asking;
   * the file goes to `out` (a download unless given). Resolves true once it is written.
   */
  async exportModel(format: ModelFormat, ask = true, out: FileOut = download, given?: string): Promise<boolean> {
    const session = store.session;
    if (!session) return false;
    const layers = this.layers3d();
    const doc = withoutHidden(session.doc);
    // a point cloud goes to the formats that hold points (PLY, glTF, LAS), and only it to LAS
    const clouds = format === "ply" || format === "glb" || format === "las" ? doc.pointClouds().some((c) => layers.has(c.layerId)) : false;
    const has3d = format !== "las" && doc.model3d().some((m) => layers.has(m.layerId) && m.triangles.length > 0);
    // a Rhino file takes the 2D, and each site model's contours at their heights; a SketchUp file the 2D, which it is written from in
    // its worker when the drawing has 3D (drawingWrite.ts), so the page takes it out only for a drawing with none
    const flat = format === "3dm" ? [...flatOf(doc, layers), ...contourCurves(doc, layers)] : format === "skp" && !has3d ? flatOf(doc, layers) : [];
    if (!has3d && !clouds && flat.length === 0) {
      toast(format === "las" ? "No point clouds on the visible design layers." : format === "3dm" || format === "skp" ? "No 3D objects or 2D linework on the visible design layers." : "No 3D objects on the visible design layers.", "info");
      return false;
    }
    // the formats written in more than one version ask which; the others answer at once. The writers with a module
    // warm it while that asks (formatWarm.ts)
    if (ask && (format === "ply" || format === "glb" || format === "ifc" || format === "dae" || format === "skp")) void warmFormat(format === "ply" ? "ply" : format === "ifc" ? "ifc" : format === "dae" ? "collada" : format === "skp" ? "skp" : "gltf");
    const version = ask ? await askVersion(format, `Export ${MODEL_FORMAT_NAMES[format]}`) : (given ?? lastVersion(format));
    if (version === null || store.session !== session) return false;
    const done = format === "3dm" ? showLoading("Writing the Rhino file…") : format === "skp" ? showLoading("Writing the SketchUp file…") : () => {};
    try {
      await nextPaint();
      const name = baseOf(store.fileName);
      if (format === "obj") {
        // written in a worker when the drawing is big enough (drawingWrite.ts): a textured drawing downloads as a zip of the .obj, its .mtl and the images; written over a file (Save As), it is the plain .obj
        const o = await drawingFile(session.doc, { hidden: [...hiddenObjects()], job: { format: "obj", layers: [...layers], name, zip: out === download } });
        await out(o.name ?? `${name}.obj`, o.blob);
      }
      else if (format === "ifc") {
        await withWasm(import("@rodeo.build/ifc/wasm"), "ifc");
        // a big drawing is written in a worker (ifcWrite.ts); the rest on the page as before
        await out(`${name}.ifc`, await writeIfcFile(doc, layers, store.fileName, version as IfcVersion | undefined));
      }
      else if (format === "3ds") {
        await out(`${name}.3ds`, (await drawingFile(session.doc, { hidden: [...hiddenObjects()], job: { format: "3ds", layers: [...layers] } })).blob);
      }
      else if (format === "3dm") {
        // rhino.wasm runs the writer's quad pairing and the prisms and flats (the converter loads it too; without it they are TypeScript)
        const [{ rhinoTexturesOf }, { rhinoOver }] = await Promise.all([import("@rodeo.build/rhino/write"), import("./rhinoSource.ts"), withWasm(import("@rodeo.build/rhino/wasm"), "rhino")]);
        const names = new Map(doc.layers().map((l) => [l.id, l.name]));
        // a drawing opened from a Rhino file goes back over it, what Rodeo didn't change kept as Rhino saved it
        const over = await rhinoOver(session, doc, layers);
        // a new file takes the textures' pictures as render materials and the views saved in 3D as named views
        const model = { ...modelOf(doc, layers, true), textures: rhinoTexturesOf(doc), views: savedViews()?.views3d() ?? [] };
        // written in a worker (rhinoWrite.ts) when it can start; on the page otherwise
        await out(`${name}.3dm`, await write3dmFile({ model, flat, names, version: version as RhinoVersion | undefined, over }));
        if (version !== undefined && Number(version) < 5) toast(`Rhino ${version} has no extrusion objects, so extruded solids went as meshes.`, "info");
      } else if (format === "fbx") {
        const [{ exportFbx }] = await Promise.all([import("@rodeo.build/fbx/write"), withWasm(import("@rodeo.build/fbx/wasm"), "fbx")]);
        await out(`${name}.fbx`, new Blob([exportFbx(modelOf(doc, layers, true), undefined, version as FbxVersion | undefined) as BlobPart], { type: "application/octet-stream" }));
      } else if (format === "dae") {
        const { colladaModelOf } = await withWasm(import("@rodeo.build/collada"), "collada");
        // the COLLADA text is written in a worker when one can start (modelWrite.ts)
        await out(`${name}.dae`, await writeModelFile({ kind: "dae", model: colladaModelOf(modelOf(doc, layers, true), doc), version: version as ColladaVersion | undefined }));
      } else if (format === "ply") {
        const { exportPly } = await withWasm(import("@rodeo.build/ply"), "ply");
        await out(`${name}.ply`, new Blob([exportPly(modelOf(doc, layers, false, true), version as PlyVersion | undefined) as BlobPart], { type: "application/octet-stream" }));
      } else if (format === "las") {
        const { exportLas } = await import("@rodeo.build/las");
        await out(`${name}.las`, new Blob([exportLas(modelOf(doc, layers, false, true))], { type: "application/vnd.las" }));
      } else if (format === "3mf") {
        await withWasm(import("@rodeo.build/3mf"), "3mf");
        const textures = doc.resources().flatMap((r) => (r.kind === "texture" && r.image ? [[r.index, r.image] as const] : []));
        // written in a worker when one can start (modelWrite.ts)
        await out(`${name}.3mf`, await writeModelFile({ kind: "3mf", model: modelOf(doc, layers, true), textures }));
      } else if (format === "skp") {
        // written in a worker when the drawing is big enough (drawingWrite.ts), from the drawing's records and what the export reads
        const skp = await drawingFile(session.doc, { hidden: [...hiddenObjects()], job: { format: "skp", layers: [...layers], version, flat: has3d ? null : flat } });
        await out(`${name}.skp`, skp.blob);
        const n = skp.texturesLeftOut;
        if (n) toast(`Exported ${name}.skp with ${n === 1 ? "one texture" : `${n} textures`} as colour. SketchUp keeps only PNG and JPEG images.`, "info");
        else if (skp.textsLeftOut) toast(`Exported ${name}.skp without its ${skp.textsLeftOut === 1 ? "text" : `${skp.textsLeftOut} texts`}.`, "info");
      } else await out(`${name}.glb`, new Blob([exportGlb(doc, layers)], { type: "model/gltf-binary" }));
      return true;
    } catch (err) {
      toast(`${MODEL_FORMAT_NAMES[format]} export failed: ${errorMessage(err)}`);
      return false;
    } finally {
      done();
    }
  }

  /**
   * File > Export PDF…: asks which layers and page options, then hands the PDF to `out` (a download
   * unless given). Resolves true once it is written; false when cancelled or on failure.
   */
  async exportPdf(out: FileOut = download): Promise<boolean> {
    const session = store.session;
    if (!session) return false;
    // the layers the dialog checks at first: the active one (exportDialog's default), so its first export is warm too
    const active = store.activeLayerId;
    warmWhileAsking(session, (doc) => warmExportPdf(doc, active === null ? undefined : [active]));
    const options = await askPdfOptions(session.doc, {
      title: "Export PDF",
      okLabel: "Export",
      activeLayerId: store.activeLayerId,
      askVersion: true,
    });
    if (!options) return false;
    try {
      // what an older PDF version can't hold comes back as notes
      const { blob, notes = [] } = await this.pdfFile(session, options);
      await out(`${baseOf(store.fileName)}.pdf`, blob);
      if (notes.length) toast(`${notes.join(". ")}.`, "info");
      return true;
    } catch (err) {
      toast(`PDF export failed: ${errorMessage(err)}`);
      return false;
    }
  }

  /** The drawing without its hidden objects as a PDF, made in a worker when it is big (drawingWrite.ts). */
  private pdfFile(session: EditSession, options: PdfOptions): Promise<DrawingAnswer> {
    return drawingFile(session.doc, { hidden: [...hiddenObjects()], job: { format: "pdf", options } });
  }

  /** File > Print…: the same dialog with a Print button; the PDF then goes to the print dialog. */
  async print(): Promise<void> {
    const session = store.session;
    if (!session) return;
    const active = store.activeLayerId;
    warmWhileAsking(session, (doc) => warmExportPdf(doc, active === null ? undefined : [active]));
    const options = await askPdfOptions(session.doc, {
      title: "Print",
      okLabel: "Print",
      activeLayerId: store.activeLayerId,
    });
    if (!options) return;
    try {
      const { blob } = await this.pdfFile(session, options);
      // the desktop app has no second window for the print dialog: its PDF is saved, to be opened and printed
      if (inShell()) {
        downloadBlob(`${baseName(store.fileName)}.pdf`, blob);
        toast("Saved as a PDF: open it to print", "info");
        return;
      }
      printPdf(blob);
    } catch (err) {
      toast(`Print failed: ${errorMessage(err)}`);
    }
  }
}

/** the render modes the 3D view draws in, to check a kept one against */
const RENDER_MODES: readonly RenderMode[] = ["shaded", "textured", "wireframe", "hidden", "dashed", "sketch", "realistic", "pathtraced", "ai"];

/** the 3D conversion resolution last given to the core */
let turnStepsSet = 0;

/** Gives the core Preferences' 3D conversion resolution; whether it changed. */
function applyTurnSteps(): boolean {
  const steps = TURN_STEPS[prefs().resolution3d];
  if (steps === turnStepsSet) return false;
  turnStepsSet = steps;
  setTurnSteps(steps);
  return true;
}

/**
 * Readies vwx.wasm for an export of `session`'s drawing once the dialog asking its options has painted (warmExportPdf,
 * warmExportSvg): its object index built while the user chooses, so the export that follows is made in the module from
 * the first. The drawing as the export sees it (withoutHidden), so one with hidden objects, which the TypeScript makes,
 * isn't warmed. A warm-up that answers a next step (warmExportDxf, for a drawing with Parasolid bodies the decoder may not
 * have answered) has each run after the next paint, so none blocks longer than the warm-up did before it was split.
 */
function warmWhileAsking(session: EditSession, warm: (doc: VwxDocument) => unknown): void {
  const step = (run: () => unknown): void => {
    void nextPaint().then(() => {
      if (store.session !== session) return;
      let next: unknown;
      try {
        next = run();
      } catch {
        // the export is made in the TypeScript, as without this
      }
      if (typeof next === "function") step(next as () => unknown);
    });
  };
  step(() => warm(withoutHidden(session.doc)));
}
