// The top bar: the file's name, the tools in named groups, and Save with a caret that
// drops the export, share and print rows. Each group (toolShelf.ts) has a slot: its
// last used tool, its name, and a caret that drops the group's tools in named parts;
// the last slot opens All Tools (toolBrowser.ts), which lists every group and finds a
// tool by name. Also the tool palettes, Tools and Tool Sets, for those who want
// Vectorworks' grid of tool buttons (Window > Palettes). As in Vectorworks' workspace
// editor, the tool sets can be rearranged (Window > Workspaces > Tool Sets…), and the
// palettes show small icons, large icons or icons with names (their title bar's menu);
// both are kept per browser and go with saved and exported workspaces.

import { byId, h } from "./dom.ts";
import { appContext } from "./ext.ts";
import { PALETTE_ICON, TOOL_ICON, UI_ICON } from "./icons.ts";
import { menuButton, openContextMenu, type Item, type Row } from "./menu.ts";
import { roving } from "./a11y.ts";
import { allMenus } from "./menubar.ts";
import { store, type ToolId } from "./state.ts";
import { onToolKeys, toolKeyLabel } from "./toolKeys.ts";
import { screenTip, type ScreenTip } from "./screenTips.ts";
import { SHELF, SLOT_GROUPS, groupOf, groupTools, type ShelfGroup } from "./toolShelf.ts";
import { onToolColumn, toolColumnOn, workNow } from "./toolColumnState.ts";
import { isCommand, PLAIN_NAME } from "./disciplines.ts";
import { onLayoutChange, ownLayout } from "./ownLayout.ts";
import { closeToolBrowser, openToolBrowser, toolBrowserOpenAt } from "./toolBrowser.ts";

export interface ToolbarActions {
  save(): void;
  exportPdf(): void;
  exportImage(): void;
  exportSvg(): void;
  exportDxf(): void;
  print(): void;
}

/** A tool button; its key comes from the tool shortcuts (toolKeys.ts), which can change. */
export interface ToolDef {
  readonly id: ToolId;
  readonly label: string;
  readonly separatorBefore?: boolean;
}

const BASIC: readonly ToolDef[] = [
  { id: "select", label: "Select" },
  { id: "reshape", label: "Reshape" },
  { id: "pan", label: "Pan" },
  { id: "zoom", label: "Zoom" },
  { id: "text", label: "Text" },
  { id: "line", label: "Line", separatorBefore: true },
  { id: "doubleline", label: "Double Line" },
  { id: "dlpolygon", label: "Double Line Polygon" },
  { id: "rect", label: "Rectangle" },
  { id: "roundrect", label: "Rounded Rectangle" },
  { id: "circle", label: "Circle" },
  { id: "arc", label: "Arc" },
  { id: "quarterarc", label: "Quarter Arc" },
  { id: "freehand", label: "Freehand" },
  { id: "polyline", label: "Polyline" },
  { id: "polygon", label: "Polygon" },
  { id: "triangle", label: "Triangle" },
  { id: "regpoly", label: "Regular Polygon" },
  { id: "oval", label: "Oval" },
  { id: "spiral", label: "Spiral" },
  { id: "locus", label: "2D Locus" },
  // transform tools act on the selection, so they sit apart from the drawing tools
  { id: "mirror", label: "Mirror", separatorBefore: true },
  { id: "rotate", label: "Rotate" },
  { id: "moveby", label: "Move by Points" },
  { id: "eyedropper", label: "Eyedropper" },
  { id: "attrmap", label: "Attribute Mapping" },
  { id: "visibility", label: "Visibility" },
  { id: "selectsimilar", label: "Select Similar" },
  { id: "offset", label: "Offset" },
  { id: "fillet", label: "Fillet" },
  { id: "chamfer", label: "Chamfer" },
  { id: "trim", label: "Trim" },
  { id: "clip", label: "Clip" },
  { id: "shear", label: "Shear" },
  { id: "fpresize", label: "Fixed Point Resize" },
  { id: "split", label: "Split" },
  { id: "connect", label: "Connect" },
];

interface ToolSet {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly tools: readonly ToolDef[];
}

const TOOL_SETS: readonly ToolSet[] = [
  {
    id: "dims",
    label: "Dims/Notes",
    icon: UI_ICON.dims,
    tools: [
      { id: "dimension", label: "Dimension" },
      { id: "arclength", label: "Arc Length Dimension" },
      { id: "slopedim", label: "Slope Dimension" },
      { id: "measure", label: "Tape Measure" },
      { id: "dimtape", label: "Dimension Tape" },
      { id: "protractor", label: "Protractor" },
      { id: "callout", label: "Callout" },
      { id: "leadersimple", label: "Leader Line Simple" },
      { id: "leaderline", label: "Leader Line" },
      { id: "hyperlink", label: "Hyperlink" },
      { id: "cloud", label: "Revision Cloud" },
      { id: "secmarker", label: "Section-Elevation Marker" },
      { id: "secline", label: "Section-Elevation Line" },
      { id: "intelev", label: "Interior Elevation Marker" },
      { id: "detailcallout", label: "Detail Callout" },
      { id: "drawlabel", label: "Drawing Label" },
      { id: "refmarker", label: "Reference Marker" },
      { id: "gridline", label: "Grid Line" },
      { id: "redline", label: "Redline" },
      { id: "generalnotes", label: "General Notes" },
      { id: "tbborder", label: "Title Block Border" },
      { id: "benchmark", label: "Elevation Benchmark" },
      { id: "northarrow", label: "North Arrow" },
      { id: "scalebar", label: "Scale Bar" },
      { id: "datatag", label: "Data Tag" },
      { id: "legend", label: "Graphic Legend" },
      { id: "symmetry", label: "Symmetry Label" },
      { id: "centermark", label: "Center Mark" },
      { id: "fcf", label: "Feature Control Frame" },
      { id: "gdtnote", label: "Geom Dim and Tol Note" },
      { id: "weldfilletaws", label: "Welding Sym-Fillet (AWS)" },
      { id: "weldfilletiso", label: "Welding Sym-Fillet (ISO)" },
      { id: "weldflangeaws", label: "Welding Sym-Flange (AWS)" },
      { id: "weldflangeiso", label: "Welding Sym-Flange (ISO)" },
      { id: "weldgrooveaws", label: "Welding Sym-Groove (AWS)" },
      { id: "weldgrooveiso", label: "Welding Sym-Groove (ISO)" },
      { id: "weldmiscaws", label: "Welding Sym-Misc (AWS)" },
      { id: "weldmisciso", label: "Welding Sym-Misc (ISO)" },
      { id: "weldslotplugaws", label: "Welding Sym-Slot-Plug (AWS)" },
      { id: "weldslotplugiso", label: "Welding Sym-Slot-Plug (ISO)" },
    ],
  },
  {
    id: "detailing",
    label: "Detailing",
    icon: TOOL_ICON.insulation,
    tools: [
      { id: "breakline", label: "Break Line" },
      { id: "insulation", label: "Insulation" },
      { id: "repunit", label: "Repetitive Unit" },
      { id: "steel", label: "Steel Section" },
      { id: "steel3d", label: "Steel Section - 3D" },
      { id: "lumber", label: "Lumber" },
      { id: "linearmaterial", label: "Linear Material" },
      { id: "framing", label: "Framing Member" },
      { id: "bulbflat", label: "Bulb Flat" },
      { id: "shaftbreak", label: "Shaft Break" },
      { id: "shaftbreak2", label: "Shaft Break 2" },
      { id: "bolt", label: "Bolt" },
      { id: "screw", label: "Screw" },
      { id: "nail", label: "Nail" },
      { id: "anchor", label: "Anchor" },
      { id: "carriagebolt", label: "Carriage Bolt" },
      { id: "carriagebolt3d", label: "Carriage Bolt - 3D" },
      { id: "lagscrew", label: "Lag Screw" },
      { id: "lagscrew3d", label: "Lag Screw - 3D" },
      { id: "boltnutinch", label: "Bolt and Nut - inch" },
      { id: "boltnutmm", label: "Bolt and Nut - mm" },
      { id: "woodscrew", label: "Wood Screw" },
      { id: "woodscrew3d", label: "Wood Screw - 3D" },
      { id: "sheetmetalscrew", label: "Sheet Metal Screw" },
      { id: "sheetmetalscrew3d", label: "Sheet Metal Screw - 3D" },
      { id: "weld", label: "Weld" },
      { id: "stipple", label: "Stipple" },
      { id: "drilledhole", label: "Hole - Drilled" },
      { id: "drilledhole3d", label: "Hole - Drilled - 3D" },
      { id: "tappedmm", label: "Hole - Tapped (Metric)" },
      { id: "tappedmm3d", label: "Hole - Tapped (Metric) - 3D" },
      { id: "tappedin", label: "Hole - Tapped (Inch)" },
      { id: "tappedin3d", label: "Hole - Tapped (Inch) - 3D" },
      { id: "slot", label: "Slot" },
      { id: "holepattern", label: "Hole Pattern" },
      { id: "screwthread", label: "Screw Threads" },
      { id: "keyway", label: "Keyway" },
    ],
  },
  {
    id: "machine",
    label: "Machine Components",
    icon: TOOL_ICON.spurgear,
    tools: [
      { id: "spurgear", label: "Spur Gear" },
      { id: "spurgear3d", label: "Spur Gear - 3D" },
      { id: "gearrack", label: "Spur Gear Rack" },
      { id: "gearrack3d", label: "Spur Gear Rack - 3D" },
      { id: "sprocket", label: "Sprocket" },
      { id: "sprocket3d", label: "Sprocket - 3D" },
      { id: "chainlinear", label: "Roller Chain - Linear" },
      { id: "chainlinear3d", label: "Roller Chain - Linear - 3D" },
      { id: "chaincircular", label: "Roller Chain - Circular" },
      { id: "chaincircular3d", label: "Roller Chain - Circular - 3D" },
      { id: "offsetlink", label: "Roller Chain - Offset Link" },
      { id: "offsetlink3d", label: "Roller Chain - Offset Link - 3D" },
      { id: "bevelgear", label: "Bevel Gears" },
      { id: "bevelgear3d", label: "Bevel Gears - 3D" },
      { id: "worm", label: "Worm" },
      { id: "worm3d", label: "Worm - 3D" },
      { id: "wormgear", label: "Worm Gear" },
      { id: "wormgear3d", label: "Worm Gear - 3D" },
      { id: "shaft", label: "Shaft" },
      { id: "shaft3d", label: "Shaft - 3D" },
      { id: "ballbearing", label: "Ball Bearing" },
      { id: "ballbearing3d", label: "Ball Bearing - 3D" },
      { id: "rollerbearing", label: "Roller Bearing" },
      { id: "rollerbearing3d", label: "Roller Bearing - 3D" },
      { id: "needlebearing", label: "Needle Bearing" },
      { id: "needlebearing3d", label: "Needle Bearing - 3D" },
      { id: "taperedbearing", label: "Tapered Roller Bearing" },
      { id: "taperedbearing3d", label: "Tapered Roller Bearing - 3D" },
      { id: "thrustbearing", label: "Thrust Bearing" },
      { id: "thrustbearing3d", label: "Thrust Bearing - 3D" },
      { id: "locknut", label: "Bearing Lock Nut" },
      { id: "locknut3d", label: "Bearing Lock Nut - 3D" },
      { id: "pillowblock", label: "Pillow Block" },
      { id: "pillowblock3d", label: "Pillow Block - 3D" },
      { id: "flanged2", label: "Flanged Bearing - 2 Hole" },
      { id: "flanged23d", label: "Flanged Bearing - 2 Hole - 3D" },
      { id: "flanged4", label: "Flanged Bearing - 4 Hole" },
      { id: "flanged43d", label: "Flanged Bearing - 4 Hole - 3D" },
      { id: "pulley", label: "Pulley" },
      { id: "pulley3d", label: "Pulley - 3D" },
      { id: "key", label: "Key" },
      { id: "key3d", label: "Key - 3D" },
      { id: "woodruffkey", label: "Woodruff Key" },
      { id: "woodruffkey3d", label: "Woodruff Key - 3D" },
      { id: "compspring1", label: "Compression Spring 1" },
      { id: "compspring13d", label: "Compression Spring 1 - 3D" },
      { id: "compspring2", label: "Compression Spring 2" },
      { id: "compspring23d", label: "Compression Spring 2 - 3D" },
      { id: "conicalspring", label: "Conical Compression Spring" },
      { id: "conicalspring3d", label: "Conical Comp Spring - 3D" },
      { id: "diespring", label: "Die Spring" },
      { id: "diespring3d", label: "Die Spring - 3D" },
      { id: "extspringfront", label: "Extension Spring - Front" },
      { id: "extspring3d", label: "Extension Spring - 3D" },
      { id: "extspringend", label: "Extension Spring - End" },
      { id: "torsionfront", label: "Torsion Spring - Front" },
      { id: "torsion3d", label: "Torsion Spring - 3D" },
      { id: "torsionend", label: "Torsion Spring - End" },
      { id: "belleville", label: "Belleville Spring" },
      { id: "belleville3d", label: "Belleville Spring - 3D" },
    ],
  },
  {
    id: "fasteners",
    label: "Fasteners",
    icon: TOOL_ICON.clevisinch,
    tools: [
      { id: "fastener", label: "Fastener" },
      { id: "clevisinch", label: "Clevis Pin (Inch)" },
      { id: "clevisinch3d", label: "Clevis Pin (Inch) - 3D" },
      { id: "clevismetric", label: "Clevis Pin (Metric)" },
      { id: "clevismetric3d", label: "Clevis Pin (Metric) - 3D" },
      { id: "clevisdin", label: "Clevis Pin (DIN)" },
      { id: "clevisdin3d", label: "Clevis Pin (DIN) - 3D" },
      { id: "cotterpin", label: "Cotter Pin (Inch)" },
      { id: "cotterpin3d", label: "Cotter Pin (Inch) - 3D" },
      { id: "dowelpin", label: "Dowel Pin (Inch)" },
      { id: "dowelpin3d", label: "Dowel Pin (Inch) - 3D" },
      { id: "parallelpin", label: "Parallel Pin (DIN)" },
      { id: "parallelpin3d", label: "Parallel Pin (DIN) - 3D" },
      { id: "taperpininch", label: "Taper Pin (Inch)" },
      { id: "taperpininch3d", label: "Taper Pin (Inch) - 3D" },
      { id: "taperpindin", label: "Taper Pin (DIN)" },
      { id: "taperpindin3d", label: "Taper Pin (DIN) - 3D" },
      { id: "rivetlarge", label: "Large Rivet (Inch)" },
      { id: "rivetlarge3d", label: "Large Rivet (Inch) - 3D" },
      { id: "rivetsmall", label: "Small Rivet (Inch)" },
      { id: "rivetsmall3d", label: "Small Rivet (Inch) - 3D" },
      { id: "rivetdin", label: "Rivet (DIN)" },
      { id: "rivetdin3d", label: "Rivet (DIN) - 3D" },
      { id: "rivettubular", label: "Tubular Rivet (DIN)" },
      { id: "rivettubular3d", label: "Tubular Rivet (DIN) - 3D" },
      { id: "acornnut", label: "Acorn Nut (Inch)" },
      { id: "acornnut3d", label: "Acorn Nut (Inch) - 3D" },
      { id: "hexcapnut", label: "Hex Cap Nut (DIN)" },
      { id: "hexcapnut3d", label: "Hex Cap Nut (DIN) - 3D" },
      { id: "knurleddin", label: "Knurled Thumb Nut (DIN)" },
      { id: "knurleddin3d", label: "Knurled Thumb Nut (DIN) - 3D" },
      { id: "knurledinch", label: "Knurled Thumb Nut (Inch)" },
      { id: "knurledinch3d", label: "Knurled Thumb Nut (Inch) - 3D" },
      { id: "wingdin", label: "Wing Nut (DIN)" },
      { id: "wingdin3d", label: "Wing Nut (DIN) - 3D" },
      { id: "winga", label: "Wing Nut - Type A (Inch)" },
      { id: "winga3d", label: "Wing Nut - Type A (Inch) - 3D" },
      { id: "wingb", label: "Wing Nut - Type B (Inch)" },
      { id: "wingb3d", label: "Wing Nut - Type B (Inch) - 3D" },
      { id: "wingc", label: "Wing Nut - Type C (Inch)" },
      { id: "wingc3d", label: "Wing Nut - Type C (Inch) - 3D" },
      { id: "wingd", label: "Wing Nut - Type D (Inch)" },
      { id: "wingd3d", label: "Wing Nut - Type D (Inch) - 3D" },
      { id: "ringasme", label: "Retaining Ring (ASME)" },
      { id: "ringasme3d", label: "Retaining Ring (ASME) - 3D" },
      { id: "ringdin", label: "Retaining Ring (DIN)" },
      { id: "ringdin3d", label: "Retaining Ring (DIN) - 3D" },
      { id: "washerdin", label: "Retaining Washer (DIN)" },
      { id: "washerdin3d", label: "Retaining Washer (DIN) - 3D" },
      { id: "eyebolt", label: "Eye Bolt" },
      { id: "eyebolt3d", label: "Eye Bolt - 3D" },
      { id: "jbolt", label: "J-Bolt" },
      { id: "jbolt3d", label: "J-Bolt - 3D" },
      { id: "swingbolt", label: "Swing Bolt" },
      { id: "swingbolt3d", label: "Swing Bolt - 3D" },
      { id: "swingeyebolt", label: "Swing Eye Bolt" },
      { id: "swingeyebolt3d", label: "Swing Eye Bolt - 3D" },
      { id: "tbolt", label: "T-Bolt" },
      { id: "tbolt3d", label: "T-Bolt - 3D" },
      { id: "thumbscrew", label: "Thumb Screw (Inch)" },
      { id: "thumbscrew3d", label: "Thumb Screw (Inch) - 3D" },
      { id: "ubolt", label: "U-Bolt" },
      { id: "ubolt3d", label: "U-Bolt - 3D" },
    ],
  },
  {
    id: "furniture",
    label: "Furniture/Fixtures",
    icon: TOOL_ICON.tablechairs,
    tools: [
      { id: "tablechairs", label: "Table and Chairs" },
      { id: "desk", label: "Desk" },
      { id: "shelving", label: "Shelving Unit" },
      { id: "clothesrod", label: "Clothes Rod" },
      { id: "bathshower", label: "Bath-Shower" },
      { id: "grabbars", label: "Grab Bars" },
      { id: "fireplace", label: "Fireplace" },
      { id: "toiletstall", label: "Toilet Stall" },
      { id: "cabinet", label: "Cabinet" },
      { id: "customcab", label: "Custom Cabinet" },
      { id: "countertop", label: "Countertop" },
      { id: "compsink", label: "Compartment Sink" },
      { id: "railing", label: "Railing/Fence" },
      { id: "ceilinggrid", label: "Ceiling Grid" },
      { id: "seating", label: "Seating Section" },
    ],
  },
  {
    id: "spaceplanning",
    label: "Space Planning",
    icon: TOOL_ICON.space,
    tools: [
      { id: "space", label: "Space" },
      { id: "spacelink", label: "Space Link" },
      { id: "adjacencymatrix", label: "Adjacency Matrix" },
      { id: "adjacencyscore", label: "Adjacency Score" },
      { id: "stackingdiagram", label: "Stacking Diagram" },
    ],
  },
  {
    id: "siteplanning",
    label: "Site Planning",
    icon: TOOL_ICON.plant,
    tools: [
      { id: "plant", label: "Plant" },
      { id: "hardscape", label: "Hardscape" },
      { id: "massingmodel", label: "Massing Model" },
      { id: "landscape", label: "Landscape Area" },
      { id: "hedgerow", label: "Hedgerow" },
      { id: "sitemodifier", label: "Site Modifiers" },
      { id: "grade", label: "Grade" },
      { id: "existingtree", label: "Existing Tree" },
      { id: "propline", label: "Property Line" },
      { id: "parking", label: "Parking Space" },
      { id: "parkingspaces", label: "Parking Spaces" },
      { id: "parkingarea", label: "Parking Area" },
      { id: "parkingpath", label: "Parking Along Path" },
      { id: "stake", label: "Stake" },
      { id: "fence", label: "Fence" },
      { id: "curb", label: "Curb" },
      { id: "roadstraight", label: "Roadway (Straight)" },
      { id: "roadcurved", label: "Roadway (Curved)" },
      { id: "roadtee", label: "Roadway (Tee)" },
      { id: "roadpoly", label: "Roadway (Poly)" },
    ],
  },
  {
    id: "gis",
    label: "GIS",
    icon: TOOL_ICON.graticule,
    tools: [
      { id: "graticule", label: "Graticule" },
      { id: "greatcircle", label: "Great Circle" },
      { id: "surveypoint", label: "Survey Point" },
      { id: "gisstake", label: "GIS Stake" },
    ],
  },
  {
    id: "event",
    label: "Event Design",
    icon: TOOL_ICON.stagedeck,
    tools: [
      { id: "stagedeck", label: "Stage Deck" },
      { id: "stageplug", label: "Stage Plug" },
      { id: "stagesteps", label: "Stage Steps" },
      { id: "stageramp", label: "Stage Ramp" },
      { id: "ropestanchion", label: "Rope and Stanchion" },
      { id: "softgoods", label: "Soft Goods" },
      { id: "television", label: "Television" },
      { id: "videoscreen", label: "Video Screen" },
      { id: "blendedscreen", label: "Blended Screen" },
      { id: "ledscreen", label: "LED Screen" },
      { id: "speaker", label: "Speaker" },
      { id: "speakerarray", label: "Speaker Array" },
    ],
  },
  {
    id: "connectcad",
    label: "ConnectCAD Schematics",
    icon: TOOL_ICON.ccdevice,
    tools: [
      { id: "ccdevice", label: "Device" },
      { id: "ccdevicebuilder", label: "Device Builder" },
      { id: "ccexternal", label: "External" },
      { id: "ccda", label: "Distribution Amplifier" },
      { id: "cctermpanel", label: "Term Panel" },
      { id: "ccjack", label: "Jackfield" },
      { id: "cclinkedjack", label: "Linked Jackfield" },
      { id: "ccconnectorpanel", label: "Connector Panel" },
      { id: "ccadapter", label: "Adapter" },
      { id: "ccsocket", label: "Socket" },
      { id: "ccsocketloop", label: "Socket Loop" },
      { id: "ccterminator", label: "Terminator" },
      { id: "ccconnect", label: "Connect" },
      { id: "ccreroute", label: "ReRoute Circuits" },
      { id: "hopover", label: "HopOver" },
      { id: "cclegend", label: "Legend" },
    ],
  },
  {
    id: "connectcadlayout",
    label: "ConnectCAD Layout",
    icon: TOOL_ICON.cclayoutroom,
    tools: [
      { id: "cclayoutroom", label: "Layout Room" },
      { id: "ccrack", label: "Equipment Rack 3D" },
      { id: "ccequip", label: "Equipment Item" },
      { id: "ccrackframe", label: "Rack Frame" },
      { id: "ccadapterslot", label: "Adapter Slot" },
      { id: "ccrackws", label: "Make Rack Equipment Worksheet" },
      { id: "ccpanelconnector", label: "Panel Connector" },
      { id: "cclabelcolor", label: "Color-Coded Linked Text" },
      { id: "cclabelqr", label: "Linked QR Code" },
      { id: "rackruler", label: "Rack Ruler" },
    ],
  },
  {
    id: "connectcadroute",
    label: "ConnectCAD Cable Route",
    icon: TOOL_ICON.cccableroute,
    tools: [
      { id: "cccableroute", label: "Cable Route" },
      { id: "ccdroppoint", label: "Drop Point" },
      { id: "cceditcabling", label: "Edit Cabling" },
    ],
  },
  {
    id: "mep",
    label: "MEP",
    icon: TOOL_ICON.receptacle,
    tools: [
      { id: "receptacle", label: "Receptacle" },
      { id: "switch", label: "Switch" },
      { id: "commdevice", label: "Comm Device" },
      { id: "incandescent", label: "Incandescent Fixture" },
      { id: "pipingrun", label: "Piping Run" },
      { id: "hvacduct", label: "HVAC Straight Duct" },
      { id: "hvacelbow", label: "HVAC Elbow Duct" },
      { id: "hvacflex", label: "HVAC Flex Duct" },
      { id: "hvacvertical", label: "HVAC Vertical Duct" },
      { id: "hvactransition", label: "HVAC Transition" },
      { id: "hvacsplitter", label: "HVAC Splitter" },
      { id: "hvacdamper", label: "HVAC Damper" },
      { id: "hvacdiffuser", label: "HVAC Diffuser" },
      { id: "hvacoutlet", label: "HVAC Outlet" },
    ],
  },
  {
    id: "rigging",
    label: "Rigging",
    icon: TOOL_ICON.trussstraight,
    tools: [
      { id: "trussstraight", label: "Straight Truss" },
      { id: "trusscurved", label: "Curved Truss" },
      { id: "trussjunction", label: "Truss Junction" },
      { id: "baseplate", label: "Base Plate" },
      { id: "trusstower", label: "Truss Tower" },
      { id: "lightingpipe", label: "Lighting Pipe" },
      { id: "pipeladder", label: "Lighting Pipe Ladder" },
      { id: "rigpoint", label: "House Rigging Point" },
      { id: "hoist", label: "Hoist" },
      { id: "hoistorigin", label: "Hoist Origin" },
      { id: "bridle", label: "Bridle" },
      { id: "mothergrid", label: "Mother Grid" },
      { id: "riggingload", label: "Rigging Load" },
      { id: "cablepath", label: "Cable Path" },
      { id: "cable", label: "Cable" },
      { id: "distributor", label: "Distributor" },
      { id: "eleccomponent", label: "Electrical Component" },
      { id: "hangingposition", label: "Hanging Position" },
      { id: "lightdevice", label: "Lighting Device" },
      { id: "lightaccessory", label: "Lighting Accessory" },
      { id: "ganging", label: "Ganging" },
      { id: "focuspoint", label: "Focus Point" },
      { id: "focusalongpath", label: "Focus Lighting Devices Along Path" },
      { id: "photometer", label: "Photometer" },
      { id: "photogrid", label: "Photometric Grid" },
      { id: "equipmentkey", label: "Equipment Summary Key" },
      { id: "aligndistribute", label: "Align and Distribute" },
    ],
  },
  {
    id: "theatre",
    label: "Theatre",
    icon: TOOL_ICON.stageorigin,
    tools: [
      { id: "stageorigin", label: "Stage Origin" },
      { id: "focusinstrument", label: "Focus Instrument" },
      { id: "spikemark", label: "Spike Mark" },
    ],
  },
  {
    id: "irrigation",
    label: "Irrigation",
    icon: TOOL_ICON.outlet,
    tools: [
      { id: "outlet", label: "Outlet" },
      { id: "dripoutlet", label: "Drip Outlet" },
      { id: "irrpipe", label: "Pipe" },
      { id: "valve", label: "Valve" },
      { id: "poc", label: "Point of Connection" },
      { id: "controller", label: "Controller" },
      { id: "syscomponent", label: "System Component" },
      { id: "designzone", label: "Design Zone" },
      { id: "hydrozone", label: "Hydrozone" },
    ],
  },
  {
    id: "insertion",
    label: "Insertion",
    icon: UI_ICON.insertion,
    tools: [
      { id: "symbol", label: "Symbol Insertion" },
      { id: "plugin", label: "Plug-in Insertion" },
    ],
  },
  {
    id: "buildingshell",
    label: "Building Shell",
    icon: TOOL_ICON.wall,
    tools: [
      { id: "wall", label: "Wall" },
      { id: "curvedwall", label: "Curved Wall" },
      { id: "walljoin", label: "Wall Join" },
      { id: "door", label: "Door" },
      { id: "window", label: "Window" },
      { id: "curtainwall", label: "Curtain Wall" },
      { id: "slab", label: "Slab" },
      { id: "roof", label: "Roof" },
      { id: "column", label: "Column" },
      { id: "beam", label: "Beam" },
      { id: "stair", label: "Stair" },
      { id: "spiralstair", label: "Spiral Stair" },
      { id: "simplestair", label: "Simple Stair" },
      { id: "ramp", label: "Ramp" },
      { id: "chimney", label: "Chimney" },
      { id: "kitchen", label: "Kitchen Units" },
      { id: "sanitary", label: "Sanitary Fixture" },
      { id: "furniture", label: "Furniture" },
      { id: "paintmaterial", label: "Paint Material" },
      { id: "elevator", label: "Elevator" },
      { id: "escalator", label: "Escalator" },
      { id: "pilaster", label: "Pilaster" },
      { id: "structmember", label: "Structural Member" },
      { id: "chainextrude", label: "Chain Extrude" },
    ],
  },
  {
    id: "visualization",
    label: "Visualization",
    icon: PALETTE_ICON.visualization,
    tools: [
      { id: "light", label: "Light" },
      { id: "camera", label: "Camera" },
      { id: "videocamera", label: "Video Camera" },
      { id: "flyover", label: "Flyover" },
      { id: "translateview", label: "Translate View" },
      { id: "walkthrough", label: "Walkthrough" },
      { id: "heliodon", label: "Heliodon" },
      { id: "renderbitmap", label: "Render Bitmap" },
    ],
  },
  {
    id: "modeling3d",
    label: "3D Modeling",
    icon: UI_ICON.cube,
    tools: [
      { id: "extrect", label: "Extruded Rectangle" },
      { id: "extpoly", label: "Extruded Polygon" },
      { id: "sphere", label: "Sphere" },
      { id: "hemisphere", label: "Hemisphere" },
      { id: "cone", label: "Cone" },
      { id: "cylinder", label: "Cylinder" },
      { id: "torus", label: "Torus" },
      { id: "poly3d", label: "3D Polygon" },
      { id: "locus3d", label: "3D Locus" },
      { id: "chamferedge", label: "Chamfer Edge" },
      { id: "filletedge", label: "Fillet Edge" },
      { id: "shellsolid", label: "Shell Solid" },
      { id: "taperface", label: "Taper Face" },
      { id: "pushpull", label: "Push/Pull" },
      { id: "offsetedge", label: "Offset Edge" },
      { id: "deform", label: "Deform" },
      { id: "extract", label: "Extract" },
      { id: "project", label: "Project" },
      { id: "analysis", label: "Analysis" },
      { id: "loftsurface", label: "Loft Surface" },
      { id: "alignplane", label: "Align Plane" },
    ],
  },
  {
    // painting, retouching and selecting the pixels of images (raster/): Photoshop's tools, in Rodeo's own look too
    id: "bitmap",
    label: "Bitmap",
    icon: TOOL_ICON.paint,
    tools: [
      { id: "pxselect", label: "Pixel Selection" },
      { id: "paint", label: "Paint" },
      { id: "pxcrop", label: "Crop Image" },
    ],
  },
];

const SET_KEY = "openvwx.toolset";
const GROUP_KEY = "openvwx.toolgroup.";
const SETS_KEY = "openvwx.toolsets.v1";
const DISPLAY_KEY = "openvwx.tooldisplay";

/** How the tool palettes show their tools. */
export type ToolDisplay = "small" | "large" | "named";
const DISPLAYS: readonly { readonly id: ToolDisplay; readonly label: string }[] = [
  { id: "small", label: "Small Icons" },
  { id: "large", label: "Large Icons" },
  { id: "named", label: "Icons and Names" },
];

/** A tool set as arranged in Window > Workspaces > Tool Sets…: its name and its tools, in order. */
export interface ToolSetConfig {
  readonly id: string;
  readonly label: string;
  readonly tools: readonly ToolId[];
}

const ALL_TOOLS: readonly ToolDef[] = [...BASIC, ...TOOL_SETS.flatMap((s) => s.tools)];

/** The trade's names of the tools Rodeo's own layout calls something plainer (disciplines.ts); a Work Like layout keeps them. */
const tradeNames = new Map<ToolId, string>();
for (const tool of ALL_TOOLS) {
  const plain = PLAIN_NAME[tool.id];
  if (plain === undefined || tradeNames.has(tool.id)) continue;
  const trade = tool.label;
  tradeNames.set(tool.id, trade);
  Object.defineProperty(tool, "label", { get: () => (ownLayout() ? plain : trade), enumerable: true });
}

/** The trade's name of a tool shown under a plainer one now, else null. */
export function tradeName(id: ToolId): string | null {
  return ownLayout() ? (tradeNames.get(id) ?? null) : null;
}

/** An object kind's name as the tool that draws it is called now ("Receptacle" is a Power Outlet in Rodeo's own layout). */
export function kindCalled(name: string): string {
  if (!ownLayout()) return name;
  for (const [id, trade] of tradeNames) if (trade === name) return PLAIN_NAME[id] ?? name;
  return name;
}

/** Tools a command takes up for its clicks, on no palette. */
const COMMAND_TOOLS: readonly ToolDef[] = [
  { id: "section2d", label: "Cut Section" },
  { id: "hatch", label: "Hatch" },
  { id: "dividing", label: "Dividing Lines" },
  { id: "alignleaders", label: "Leader Lines" },
  { id: "rotate3dcentre", label: "Rotate 3D" },
  { id: "roofaxis", label: "Roof Face" },
  { id: "building", label: "Building Object" },
  { id: "placeat", label: "Place" },
  { id: "adddims", label: "Add Dimensions" },
  { id: "visualzone", label: "Zone of Visual Influence" },
  { id: "sitesculpt", label: "Surface Sculpting" },
  { id: "sitecontour", label: "Site Model Contour" },
  { id: "sitelabels", label: "Contour Labels" },
  { id: "spotnumber", label: "Spotlight Numbering" },
  { id: "rotateplan", label: "Rotate Plan" },
  // Photoshop's toolbar tools (looks/photoshop.ts), reached from its toolbar and keys
  { id: "pxartboard", label: "Artboard" },
  { id: "pxpcrop", label: "Perspective Crop" },
  { id: "pxslice", label: "Slice" },
  { id: "pxframe", label: "Frame" },
  { id: "pxsample", label: "Color Sampler" },
  { id: "pxnote", label: "Note" },
  { id: "pxcount", label: "Count" },
  { id: "matpick", label: "Material Eyedropper" },
  { id: "pxcamove", label: "Content-Aware Move" },
  { id: "pxtypemask", label: "Type Mask" },
  { id: "vtype", label: "Vertical Text" },
  { id: "customshape", label: "Custom Shape" },
];

/** Every tool with its name, for the mode bar. */
export function toolDef(id: ToolId): ToolDef | undefined {
  return allTools().find((t) => t.id === id) ?? COMMAND_TOOLS.find((t) => t.id === id);
}

/** Every tool, in the order of the Basic palette and then the tool sets as they come. */
export function allTools(): readonly ToolDef[] {
  return ALL_TOOLS;
}

// ---- tool sets and how the palettes show tools ----------------------------

export function defaultToolSets(): ToolSetConfig[] {
  return TOOL_SETS.map((s) => ({ id: s.id, label: s.label, tools: s.tools.map((t) => t.id) }));
}

/** Tool sets read back from storage or a workspace file: named sets of known tools, each tool once; null when unusable. */
export function readToolSets(raw: unknown): ToolSetConfig[] | null {
  if (!Array.isArray(raw)) return null;
  const known = new Set<string>(ALL_TOOLS.map((t) => t.id));
  const seen = new Set<string>();
  const out: ToolSetConfig[] = [];
  for (const s of raw as unknown[]) {
    const set = s as Partial<ToolSetConfig> | null;
    if (!set || typeof set.id !== "string" || typeof set.label !== "string" || !set.label.trim() || !Array.isArray(set.tools)) return null;
    const tools = set.tools.filter((t): t is ToolId => typeof t === "string" && known.has(t) && !seen.has(t));
    for (const t of tools) seen.add(t);
    if (tools.length) out.push({ id: set.id, label: set.label.trim(), tools });
  }
  return out.length ? out : null;
}

export function readToolDisplay(raw: unknown): ToolDisplay | null {
  return DISPLAYS.some((d) => d.id === raw) ? (raw as ToolDisplay) : null;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // storage blocked: the defaults
    return null;
  }
}

function keep(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage blocked: kept for this visit
  }
}

function parsed(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

let toolSetList: ToolSetConfig[] = readToolSets(parsed(stored(SETS_KEY))) ?? defaultToolSets();
let display: ToolDisplay = readToolDisplay(stored(DISPLAY_KEY)) ?? "large";
const setListeners = new Set<() => void>();
document.documentElement.dataset.toolDisplay = display;

export function toolSets(): readonly ToolSetConfig[] {
  return toolSetList;
}

/** Puts tool sets in place (null: the defaults) and keeps them for the next visit. */
export function setToolSets(next: readonly ToolSetConfig[] | null): void {
  toolSetList = (next && readToolSets(next)) || defaultToolSets();
  const custom = toolSetChanges() !== null;
  keep(SETS_KEY, custom ? JSON.stringify(toolSetList) : null);
  for (const fn of setListeners) fn();
}

/** The tool sets when they differ from the defaults, for a workspace; null when they don't. */
export function toolSetChanges(): ToolSetConfig[] | null {
  return JSON.stringify(toolSetList) === JSON.stringify(defaultToolSets()) ? null : toolSetList.map((s) => ({ ...s, tools: [...s.tools] }));
}

export function toolDisplay(): ToolDisplay {
  return display;
}

export function setToolDisplay(next: ToolDisplay): void {
  display = next;
  document.documentElement.dataset.toolDisplay = next;
  keep(DISPLAY_KEY, next === "large" ? null : next);
}

/** The tool palettes' own title bar rows: small icons, large icons, or icons with names. */
export function toolDisplayRows(): Row[] {
  return DISPLAYS.map((d): Row => ({ label: d.label, checked: () => display === d.id, run: () => setToolDisplay(d.id) }));
}

/** A set's icon: its own for the sets openvwx starts with, else its first tool's. */
function setIcon(set: ToolSetConfig): string {
  return TOOL_SETS.find((s) => s.id === set.id)?.icon ?? TOOL_ICON[set.tools[0]];
}

/**
 * A grid of tool buttons for a tool palette; the button of the active tool is pressed. `dispose`
 * stops it following the tool and its keys, for a grid that is rebuilt.
 */
function toolGrid(tools: readonly ToolDef[], setTool: (id: ToolId) => void): { el: HTMLElement; dispose: () => void } {
  const grid = h("div", { cls: "tool-grid pal-tools", attrs: { role: "toolbar" } });
  const buttons = new Map<ToolId, HTMLButtonElement>();
  const offs: (() => void)[] = [];
  for (const t of tools) {
    if (t.separatorBefore) grid.append(h("div", { attrs: { role: "separator" } }));
    const key = h("kbd", { cls: "tool-key" });
    const btn = h(
      "button",
      { cls: "tool", attrs: { "data-tool": t.id, "aria-label": t.label } },
      h("span", { cls: "tool-icon", html: TOOL_ICON[t.id] }),
      h("span", { cls: "tool-name", text: t.label }),
      key,
    );
    const syncKey = (): void => {
      key.textContent = toolKeyLabel(t.id);
    };
    syncKey();
    screenTip(btn, () => toolScreenTip(t.id));
    offs.push(onToolKeys(syncKey));
    btn.addEventListener("click", () => {
      // so Space keeps working for panning instead of re-pressing the button
      btn.blur();
      setTool(t.id);
    });
    grid.append(btn);
    buttons.set(t.id, btn);
  }
  const sync = (): void => {
    for (const [id, btn] of buttons) {
      const on = id === store.tool;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  };
  offs.push(store.on("tool", sync));
  // a tool can have another name in another layout
  offs.push(
    onLayoutChange(() => {
      for (const t of tools) {
        const btn = buttons.get(t.id);
        btn?.setAttribute("aria-label", t.label);
        btn?.querySelector(".tool-name")?.replaceChildren(t.label);
      }
    }),
  );
  sync();
  // one stop in the Tab order; the arrows move along the grid (a flat list, so Up and Down step as Left and Right)
  roving(grid, () => [...grid.querySelectorAll<HTMLElement>("button.tool")], { axis: "both" });
  return { el: grid, dispose: () => offs.forEach((off) => off()) };
}

/** The Basic palette's body. */
export function basicPalette(setTool: (id: ToolId) => void): HTMLElement {
  return toolGrid(BASIC, setTool).el;
}

/** The Tool Sets palette's body: a button per set over the chosen set's tools, rebuilt when the sets are rearranged. */
export function toolSetsPalette(setTool: (id: ToolId) => void): HTMLElement {
  const root = h("div", { cls: "toolsets" });
  let current = stored(SET_KEY) ?? "";
  let grids: { el: HTMLElement; dispose: () => void }[] = [];
  let choose: (id: string) => void = () => {};
  const build = (): void => {
    for (const g of grids) g.dispose();
    const sets = toolSets();
    const byId = new Map(sets.map((s) => [s.id, toolGrid(s.tools.map((id) => toolDef(id)!), setTool)]));
    grids = [...byId.values()];
    const host = h("div");
    const setButtons = sets.map((s) => {
      const btn = h("button", {
        cls: "tool",
        html: setIcon(s),
        title: s.label,
        attrs: { type: "button", role: "tab", "aria-label": s.label, "data-set": s.id },
      });
      btn.addEventListener("click", () => {
        btn.blur();
        choose(s.id);
      });
      return btn;
    });
    choose = (id: string): void => {
      current = id;
      for (const btn of setButtons) {
        const on = btn.dataset.set === id;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-selected", String(on));
      }
      host.replaceChildren(byId.get(id)?.el ?? "");
      keep(SET_KEY, id);
    };
    const strip = h("div", { cls: "tool-grid toolset-strip", attrs: { role: "tablist", "aria-label": "Tool sets" } }, ...setButtons);
    // one stop in the Tab order; Left and Right move along the sets and choose them
    roving(strip, () => setButtons.filter((b) => b.isConnected), {
      axis: "x",
      wrap: true,
      current: () => strip.querySelector<HTMLElement>("[aria-selected=true]"),
      moved: (el) => choose(el.dataset.set ?? ""),
    });
    root.replaceChildren(strip, host);
    choose(sets.some((s) => s.id === current) ? current : sets[0].id);
  };
  // a set's tool chosen by its key brings the set forward
  store.on("tool", () => {
    const set = toolSets().find((s) => s.tools.includes(store.tool));
    if (set && set.id !== current) choose(set.id);
  });
  setListeners.add(build);
  build();
  return root;
}

/**
 * The Smart Options display's tools: a tab for Basic and for each tool set over the chosen one's
 * tools, opening on the set that holds the active tool; rebuilt when the sets are rearranged.
 */
export function toolPicker(setTool: (id: ToolId) => void): { el: HTMLElement; front: () => void } {
  const root = h("div", { cls: "tool-picker" });
  let grids: { el: HTMLElement; dispose: () => void }[] = [];
  let choose: (id: string) => void = () => {};
  let sets: { id: string; tools: readonly ToolId[] }[] = [];
  const build = (): void => {
    for (const g of grids) g.dispose();
    const all = [{ id: "basic", label: "Basic", tools: BASIC.map((t) => t.id) }, ...toolSets()];
    sets = all;
    const byId = new Map(all.map((s) => [s.id, toolGrid(s.tools.map((id) => toolDef(id)!), setTool)]));
    grids = [...byId.values()];
    const host = h("div");
    const tabs = all.map((s) => {
      const tab = h("button", { cls: "picker-tab", text: s.label, attrs: { type: "button", role: "tab", "data-set": s.id } });
      tab.addEventListener("click", () => choose(s.id));
      return tab;
    });
    choose = (id: string): void => {
      for (const tab of tabs) tab.setAttribute("aria-selected", String(tab.dataset.set === id));
      host.replaceChildren(byId.get(id)?.el ?? "");
    };
    const strip = h("div", { cls: "picker-tabs", attrs: { role: "tablist", "aria-label": "Tool sets" } }, ...tabs);
    // one stop in the Tab order; Left and Right move along the tabs and choose them
    roving(strip, () => tabs, {
      axis: "x",
      wrap: true,
      current: () => strip.querySelector<HTMLElement>("[aria-selected=true]"),
      moved: (el) => choose(el.dataset.set ?? ""),
    });
    root.replaceChildren(strip, host);
    choose(all[0].id);
  };
  setListeners.add(build);
  build();
  // brings forward the set holding the active tool, as the display opens
  return { el: root, front: () => choose((sets.find((s) => s.tools.includes(store.tool)) ?? sets[0]).id) };
}

function label(id: ToolId): string {
  return toolDef(id)?.label ?? id;
}

/** How a tool says what to do as it starts (its Mode bar help), set by the app once its tools are made. */
let toolHelp: (id: ToolId) => string = () => "";

export function setToolHelp(help: (id: ToolId) => string): void {
  toolHelp = help;
}

/** A tool's screen tip: its name and key, the tool set it is in and how to use it. */
export function toolScreenTip(id: ToolId): ScreenTip {
  const set = BASIC.some((t) => t.id === id) ? "Basic" : toolSets().find((s) => s.tools.includes(id))?.label;
  return { title: label(id), keys: toolKeyLabel(id) || undefined, note: set ? `${set} tool set` : undefined, detail: toolHelp(id) || undefined };
}

/** A tool's menu row: its icon, name and key, ticked while it is the tool. */
function toolRow(id: ToolId, setTool: (id: ToolId) => void): Row {
  return { label: label(id), icon: TOOL_ICON[id], keys: toolKeyLabel(id) || undefined, checked: () => store.tool === id, run: () => setTool(id) };
}

/** A group's menu: its tools under their parts' names (one part needs no name), in the group's columns. */
function groupRows(group: ShelfGroup, setTool: (id: ToolId) => void): Row[] {
  const named = group.parts.length > 1;
  return group.parts.flatMap((part): Row[] => [
    ...(named ? [{ label: part.title, heading: true, i18n: part.i18n } satisfies Row] : []),
    ...part.tools.map((id) => toolRow(id, setTool)),
  ]);
}

/** A slot's screen tip: its tool's name and key, the group it is in and how to use it. */
function slotScreenTip(id: ToolId, group: ShelfGroup): ScreenTip {
  return { title: label(id), keys: toolKeyLabel(id) || undefined, note: group.label, detail: toolHelp(id) || undefined };
}

/**
 * One top bar slot: the button of the group's current tool (its last used one), a caret that drops
 * the group's tools, and the group's name under them where the bar has room for names.
 */
function toolSlot(group: ShelfGroup, setTool: (id: ToolId) => void): HTMLElement {
  const tools = groupTools(group);
  const key = GROUP_KEY + group.id;
  let current = tools[0];
  try {
    const saved = localStorage.getItem(key) as ToolId | null;
    if (saved && tools.includes(saved)) current = saved;
  } catch {
    // storage blocked: the group's first tool
  }
  const btn = h("button", { cls: "tool", attrs: { type: "button" } });
  screenTip(btn, () => slotScreenTip(current, group));
  btn.addEventListener("click", () => {
    // so Space keeps working for panning instead of re-pressing the button
    btn.blur();
    setTool(current);
  });
  const more = h("button", {
    cls: "tb-tool-more",
    html: UI_ICON.caret,
    title: `${group.label} tools`,
    attrs: { type: "button", "aria-label": `${group.label} tools` },
  });
  // the name drops the group's tools too; the caret is the button a keyboard and a screen reader use
  const name = h("span", { cls: "tb-tool-name", text: group.label, attrs: { "aria-hidden": "true", ...(group.i18n ? { "data-i18n": group.i18n } : {}) } });
  name.addEventListener("click", () => more.click());
  const slot = h("div", { cls: "tb-tool has-more", attrs: { "data-group": group.id } }, btn, more, name);
  // the menu drops under the whole slot, clear of its name
  menuButton(
    more,
    () => groupRows(group, setTool),
    () => ({ columns: group.columns, anchor: slot }),
  );
  const sync = (): void => {
    if (tools.includes(store.tool) && store.tool !== current) {
      current = store.tool;
      try {
        localStorage.setItem(key, current);
      } catch {
        // storage blocked: the choice lasts for this visit
      }
    }
    const on = store.tool === current;
    btn.innerHTML = TOOL_ICON[current];
    btn.setAttribute("aria-label", label(current));
    btn.setAttribute("aria-pressed", String(on));
    slot.classList.toggle("active", on);
  };
  store.on("tool", sync);
  onToolKeys(sync);
  sync();
  return slot;
}

/** A narrow window, where the tools are a bar along the bottom that a finger swipes (styles.css). */
const PHONE = typeof matchMedia === "function" ? matchMedia("(max-width: 560px)") : null;

/** The top bar's tools: a slot per group, and the All Tools slot after them. */
function mountTools(setTool: (id: ToolId) => void): void {
  const row = byId("tb-tools");
  const slots = SLOT_GROUPS.map((g) => toolSlot(g, setTool));
  // the tools every drawing uses, then the kinds of work (a building, a model, a site, a stage)
  const kinds = SLOT_GROUPS.findIndex((g) => g.id === "building");
  row.append(...slots.slice(0, kinds), h("div", { cls: "tb-sep", attrs: { role: "separator" } }), ...slots.slice(kinds));
  // one stop in the Tab order for the whole row; Left and Right move between its tools (letters are left to the shortcuts)
  roving(row, () => [...row.querySelectorAll<HTMLElement>("button")], { axis: "x" });
  const all = mountAllTools(setTool, slots);
  scrollTools(row, () => fitSlots(row, slots, all));
}

/**
 * Makes the slots fit the room the bar's ends leave: with their groups' names where there is room
 * for names, without where there isn't, and then without the last slots, whose groups All Tools
 * still lists. A phone's bar keeps every slot and is swiped.
 */
function fitSlots(row: HTMLElement, slots: readonly HTMLElement[], all: { sync(): void }): void {
  const wrap = row.parentElement;
  if (!wrap) return;
  // the tool column has the kinds of work's tools to hand: the bar keeps the ones they share
  const column = toolColumnOn();
  for (const slot of slots) slot.hidden = column && KINDS.has(slot.dataset.group ?? "");
  const rule = row.querySelector<HTMLElement>(":scope > .tb-sep");
  if (rule) rule.hidden = column;
  if (PHONE?.matches) {
    wrap.dataset.names = "off";
    all.sync();
    return;
  }
  const over = (): boolean => row.scrollWidth > row.clientWidth + 1;
  wrap.dataset.names = "on";
  if (over()) wrap.dataset.names = "off";
  for (const id of LEAVES_FIRST) {
    if (!over()) break;
    const slot = slots.find((s) => s.dataset.group === id);
    if (slot) slot.hidden = true;
  }
  all.sync();
}

/** The groups that are kinds of work, whose slots stand aside for the tool column (toolColumn.ts). */
const KINDS: ReadonlySet<string> = new Set(["building", "model", "site", "stage"]);

/**
 * The order slots leave a bar too narrow for them all: the kinds of work from the last, then moving
 * round (the wheel and Space do that), then the rest from the end. Select always stays.
 */
const LEAVES_FIRST: readonly string[] = ["stage", "site", "model", "navigate", "building", "dimension", "modify", "text", "draw"];

/**
 * The tool row scrolls where it is too wide for a phone's bar along the bottom. Its edges fade
 * where more tools lie beyond them (the classes set the fades' width in styles.css), and the active
 * tool is brought into view when it changes. On a desk `fit` makes the slots fit first, so nothing
 * scrolls and the scroll buttons either side stay away.
 */
function scrollTools(row: HTMLElement, fit: () => void): void {
  const back = byId<HTMLButtonElement>("btn-tools-back");
  const ahead = byId<HTMLButtonElement>("btn-tools-ahead");
  back.innerHTML = CHEVRON_LEFT;
  ahead.innerHTML = CHEVRON_RIGHT;
  for (const [button, sign] of [[back, -1], [ahead, 1]] as const) {
    button.addEventListener("click", () => {
      // so Space keeps working for panning instead of re-pressing the button
      button.blur();
      row.scrollBy({ left: sign * row.clientWidth * 0.8, behavior: "smooth" });
    });
  }
  const fades = (): void => {
    const start = row.scrollLeft > 1;
    const end = row.scrollLeft < row.scrollWidth - row.clientWidth - 1;
    row.classList.toggle("more-start", start);
    row.classList.toggle("more-end", end);
    back.disabled = !start;
    ahead.disabled = !end;
  };
  // whether the row overflows is measured without the scroll buttons, as their room may be all it lacks
  const refit = (): void => {
    back.hidden = true;
    ahead.hidden = true;
    fit();
    const scrolls = row.scrollWidth > row.clientWidth + 1;
    back.hidden = !scrolls;
    ahead.hidden = !scrolls;
    fades();
  };
  row.addEventListener("scroll", fades, { passive: true });
  // the room the tools have is their wrap's, which the window and the bar's ends set, not the slots
  let width = -1;
  new ResizeObserver(() => {
    const w = row.parentElement?.clientWidth ?? 0;
    if (w === width) return;
    width = w;
    refit();
  }).observe(row.parentElement ?? row);
  PHONE?.addEventListener("change", refit);
  onToolColumn(refit);
  // a slot's name in another language is another width: fitted again as the names are translated, and once the font is in
  new MutationObserver(() => requestAnimationFrame(refit)).observe(row, { characterData: true, subtree: true });
  document.fonts?.ready.then(refit).catch(() => {});
  // after the slots have shown the active one, so it is the one to bring in
  store.on("tool", () => {
    const on = row.querySelector<HTMLElement>(".tb-tool.active");
    if (!on) return;
    const box = row.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    if (r.left < box.left + 8 || r.right > box.right - 8) {
      row.scrollTo({ left: row.scrollLeft + (r.left + r.width / 2) - (box.left + box.width / 2), behavior: "smooth" });
    }
  });
  refit();
}

/**
 * The All Tools slot at the tool row's end. On a desk it opens All Tools (toolBrowser.ts): every
 * group, and a field that finds a tool by name. On a phone it drops a menu with a submenu per
 * group. It is pressed while the tool in hand is one no slot on show holds.
 */
function mountAllTools(setTool: (id: ToolId) => void, slots: readonly HTMLElement[]): { sync(): void } {
  const btn = byId<HTMLButtonElement>("btn-toolsets");
  btn.innerHTML = `<span class="tb-all-icon">${PALETTE_ICON.toolSets}${UI_ICON.caret}</span><span class="tb-tool-name" aria-hidden="true">More</span>`;
  btn.title = "All tools";
  btn.setAttribute("aria-label", "All tools");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  const showPalette = (): void => appContext()?.palettes.show("toolsets");
  btn.addEventListener("click", (e) => {
    const keyboard = e.detail === 0;
    if (!keyboard) btn.blur();
    if (PHONE?.matches) {
      const r = btn.getBoundingClientRect();
      openContextMenu(
        [
          ...SHELF.map((g): Row => ({ label: g.label, i18n: g.i18n, icon: TOOL_ICON[groupTools(g)[0]], items: groupRows(g, setTool) })),
          "-",
          { label: "Show Tool Sets Palette", run: showPalette },
        ],
        r.left,
        r.bottom + 2,
        btn,
        undefined,
        keyboard,
      );
      return;
    }
    if (toolBrowserOpenAt(btn)) {
      closeToolBrowser();
      return;
    }
    openToolBrowser(btn, { label, keys: toolKeyLabel, setTool, showPalette });
  });
  const sync = (): void => {
    const group = groupOf(store.tool);
    const column = toolColumnOn() && workNow().parts.some((part) => part.some((i) => !isCommand(i) && i.tools.includes(store.tool)));
    const shown = !group || column || slots.some((s) => !s.hidden && s.dataset.group === group.id);
    btn.classList.toggle("active", !shown);
  };
  store.on("tool", sync);
  sync();
  return { sync };
}

/** The caret's chevron, down. */
const CHEVRON = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** The tool row's scroll buttons' chevrons, left and right. */
const CHEVRON_LEFT = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 3 4.5 6 7.5 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHEVRON_RIGHT = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3 7.5 6 4.5 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** A file's name without its extension: a short one with a letter in it, so "Plan 2.1" keeps its ".1". */
function baseName(name: string): string {
  return name.replace(/\.(?=[a-z0-9]*[a-z])[a-z0-9]{1,5}$/i, "");
}

/**
 * The rows of Save's caret, read as it opens: the File menu's save rows, then its export, share
 * and print rows, with a separator between the groups. A row the File menu lacks is left out.
 */
function saveCaretRows(): Row[] {
  const rows = allMenus().find((m) => m.title === "File")?.rows ?? [];
  const pick = (label: string): Row | undefined => rows.find((r): r is Item => r !== "-" && r.label === label);
  const groups: (Row | undefined)[][] = [
    ["Save", "Save As…", "Save to Cloud…", "Save to Google Drive…", "Save to OneDrive…"].map(pick),
    [pick("Export"), pick("Share"), pick("Publish…"), pick("Print…")],
  ];
  const out: Row[] = [];
  for (const group of groups) {
    const found = group.filter((r): r is Row => r !== undefined);
    if (found.length === 0) continue;
    if (out.length > 0) out.push("-");
    out.push(...found);
  }
  return out;
}

/** how long the Save button's tick shows once a drawing is saved (ms) */
const SAID_MS = 1600;

/** The top bar: the file's name and whether it has unsaved changes, the tools, and Save with its menu. */
export function mountTopBar(actions: ToolbarActions, setTool: (id: ToolId) => void): void {
  mountTools(setTool);
  const save = byId<HTMLButtonElement>("btn-save");
  save.addEventListener("click", () => {
    save.blur();
    actions.save();
  });
  const saveMore = byId<HTMLButtonElement>("btn-save-menu");
  saveMore.innerHTML = CHEVRON;
  menuButton(saveMore, saveCaretRows);

  // Save is the brand's colour while there is something to save, and says once when it has been
  // (motion.css); undoing back to the saved drawing is quiet
  const split = byId("save-split");
  let was: { readonly session: typeof store.session; readonly dirty: boolean; readonly redo: boolean } | null = null;
  let said = 0;
  const saveState = (): void => {
    const s = store.session;
    const now = { session: s, dirty: !!s?.dirty, redo: !!s?.canRedo() };
    if (was && s && was.session === s && was.dirty && !now.dirty && was.redo === now.redo) {
      split.classList.add("just-saved");
      window.clearTimeout(said);
      said = window.setTimeout(() => split.classList.remove("just-saved"), SAID_MS);
    } else if (now.dirty || was?.session !== s) {
      window.clearTimeout(said);
      split.classList.remove("just-saved");
    }
    split.classList.toggle("nothing-new", !!s && !s.dirty);
    was = now;
  };

  const sync = (): void => {
    const s = store.session;
    saveState();
    const name = byId("file-name");
    name.textContent = s ? baseName(store.fileName) : "Rodeo";
    name.title = s ? store.fileName : "";
    byId("dirty-dot").hidden = !(s && s.dirty);
    save.disabled = !s;
    saveMore.disabled = !s;
    document.title = s ? `${store.fileName} · Rodeo` : "Rodeo";
  };
  store.on(["session", "file"], sync);
  sync();
}
