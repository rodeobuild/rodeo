// The tool groups: every tool filed once, by what it is for. The top bar shows a slot for each of
// the first groups (toolbar.ts), and All Tools lists them all (toolBrowser.ts). A group's tools are
// in named parts, so a long group reads as short lists. The Tools and Tool Sets palettes keep
// Vectorworks' own sets (toolbar.ts TOOL_SETS), for those who know them.
//
// A tool added to toolbar.ts goes into one part here too: toolShelf.check.ts fails until it does.

import type { ToolId } from "./state.ts";

/** A named part of a group: tools that do one kind of thing. */
export interface ShelfPart {
  readonly title: string;
  /** the key the title is translated by where the word alone means something else: "Tool group › Ground" */
  readonly i18n?: string;
  readonly tools: readonly ToolId[];
}

/** A group of tools. */
export interface ShelfGroup {
  readonly id: string;
  readonly label: string;
  /** the key the label is translated by where the word alone means something else */
  readonly i18n?: string;
  /** whether the top bar has a slot for it; the rest are in All Tools */
  readonly slot: boolean;
  /** the columns its menu drops in */
  readonly columns: number;
  readonly parts: readonly ShelfPart[];
}

/** Each tool followed by its 3D twin, whose id is the tool's with "3d" after it. */
function with3d(...ids: string[]): ToolId[] {
  return ids.flatMap((id) => [id, `${id}3d`]) as ToolId[];
}

export const SHELF: readonly ShelfGroup[] = [
  {
    id: "select",
    label: "Select",
    slot: true,
    columns: 1,
    parts: [{ title: "Select", tools: ["select", "reshape", "selectsimilar", "visibility"] }],
  },
  {
    id: "navigate",
    label: "Navigate",
    slot: true,
    columns: 1,
    parts: [{ title: "Navigate", tools: ["pan", "zoom", "flyover", "walkthrough", "translateview"] }],
  },
  {
    id: "draw",
    label: "Draw",
    slot: true,
    columns: 2,
    parts: [
      { title: "Lines", tools: ["line", "polyline", "freehand", "doubleline", "dlpolygon"] },
      { title: "Insert", tools: ["symbol", "plugin", "locus"] },
      { title: "Shapes", tools: ["rect", "roundrect", "circle", "oval", "arc", "quarterarc", "polygon", "triangle", "regpoly", "spiral"] },
    ],
  },
  {
    id: "text",
    label: "Text",
    slot: true,
    columns: 1,
    parts: [
      { title: "Text and Notes", tools: ["text", "callout", "leadersimple", "leaderline", "generalnotes", "datatag", "legend", "hyperlink"] },
      { title: "Markup", tools: ["cloud", "redline"] },
    ],
  },
  {
    id: "dimension",
    label: "Dimension",
    slot: true,
    columns: 3,
    parts: [
      { title: "Dimensions", i18n: "Tool group › Dimensions", tools: ["dimension", "arclength", "slopedim", "centermark", "symmetry"] },
      { title: "Measure", tools: ["measure", "dimtape", "protractor"] },
      {
        title: "Drawing Marks",
        tools: ["secmarker", "secline", "intelev", "detailcallout", "drawlabel", "refmarker", "gridline", "benchmark", "northarrow", "scalebar", "tbborder"],
      },
      {
        title: "Tolerances and Welds",
        tools: [
          "fcf",
          "gdtnote",
          "weldfilletaws",
          "weldfilletiso",
          "weldflangeaws",
          "weldflangeiso",
          "weldgrooveaws",
          "weldgrooveiso",
          "weldmiscaws",
          "weldmisciso",
          "weldslotplugaws",
          "weldslotplugiso",
        ],
      },
    ],
  },
  {
    id: "modify",
    label: "Modify",
    slot: true,
    columns: 2,
    parts: [
      { title: "Move and Transform", tools: ["moveby", "rotate", "mirror", "offset", "shear", "fpresize"] },
      { title: "Cut and Join", tools: ["fillet", "chamfer", "trim", "split", "connect", "clip"] },
      { title: "Attributes", tools: ["eyedropper", "attrmap"] },
    ],
  },
  {
    id: "building",
    label: "Building",
    slot: true,
    columns: 3,
    parts: [
      { title: "Walls", tools: ["wall", "curvedwall", "walljoin", "curtainwall", "pilaster"] },
      { title: "Doors and Windows", tools: ["door", "window"] },
      { title: "Floors and Roofs", tools: ["slab", "roof", "ceilinggrid", "chimney"] },
      { title: "Structure", tools: ["column", "beam", "structmember"] },
      { title: "Stairs and Lifts", tools: ["stair", "spiralstair", "simplestair", "ramp", "railing", "elevator", "escalator"] },
      { title: "Rooms", tools: ["space", "spacelink", "adjacencymatrix", "adjacencyscore", "stackingdiagram"] },
      {
        title: "Furniture and Fixtures",
        tools: [
          "furniture",
          "kitchen",
          "sanitary",
          "tablechairs",
          "desk",
          "shelving",
          "cabinet",
          "customcab",
          "countertop",
          "compsink",
          "clothesrod",
          "bathshower",
          "grabbars",
          "toiletstall",
          "fireplace",
          "paintmaterial",
        ],
      },
      {
        title: "Services",
        tools: [
          "receptacle",
          "switch",
          "commdevice",
          "incandescent",
          "pipingrun",
          "hvacduct",
          "hvacelbow",
          "hvacflex",
          "hvacvertical",
          "hvactransition",
          "hvacsplitter",
          "hvacdamper",
          "hvacdiffuser",
          "hvacoutlet",
        ],
      },
    ],
  },
  {
    id: "model",
    label: "Model",
    slot: true,
    columns: 2,
    parts: [
      { title: "Solids", tools: ["extrect", "extpoly", "sphere", "hemisphere", "cone", "cylinder", "torus", "chainextrude", "poly3d", "locus3d"] },
      { title: "Lights and Cameras", tools: ["light", "camera", "videocamera", "heliodon", "renderbitmap"] },
      {
        title: "Shape and Refine",
        tools: ["pushpull", "filletedge", "chamferedge", "shellsolid", "taperface", "offsetedge", "deform", "loftsurface", "extract", "project", "analysis", "alignplane"],
      },
    ],
  },
  {
    id: "site",
    label: "Site",
    slot: true,
    columns: 3,
    parts: [
      { title: "Planting", tools: ["plant", "existingtree", "landscape", "hedgerow"] },
      { title: "Ground and Boundaries", tools: ["hardscape", "sitemodifier", "grade", "massingmodel", "propline", "stake", "fence", "curb"] },
      { title: "Roads and Parking", tools: ["roadstraight", "roadcurved", "roadtee", "roadpoly", "parking", "parkingspaces", "parkingarea", "parkingpath"] },
      { title: "Irrigation", tools: ["outlet", "dripoutlet", "irrpipe", "valve", "poc", "controller", "syscomponent", "designzone", "hydrozone"] },
      { title: "Survey", tools: ["surveypoint", "gisstake", "graticule", "greatcircle"] },
    ],
  },
  {
    id: "stage",
    label: "Stage",
    slot: true,
    columns: 3,
    parts: [
      { title: "Stage and Seating", tools: ["stagedeck", "stageplug", "stagesteps", "stageramp", "seating", "ropestanchion", "softgoods", "stageorigin", "spikemark"] },
      { title: "Screens and Sound", tools: ["television", "videoscreen", "blendedscreen", "ledscreen", "speaker", "speakerarray"] },
      {
        title: "Lighting",
        tools: [
          "lightdevice",
          "lightaccessory",
          "focuspoint",
          "focusinstrument",
          "focusalongpath",
          "ganging",
          "hangingposition",
          "photometer",
          "photogrid",
          "equipmentkey",
          "aligndistribute",
        ],
      },
      {
        title: "Rigging",
        tools: [
          "trussstraight",
          "trusscurved",
          "trussjunction",
          "trusstower",
          "baseplate",
          "lightingpipe",
          "pipeladder",
          "rigpoint",
          "hoist",
          "hoistorigin",
          "bridle",
          "mothergrid",
          "riggingload",
        ],
      },
      { title: "Power and Cable", tools: ["cablepath", "cable", "distributor", "eleccomponent"] },
    ],
  },
  {
    id: "detailing",
    label: "Detailing",
    slot: false,
    columns: 2,
    parts: [
      { title: "Details", tools: ["breakline", "insulation", "repunit", "stipple", "weld", "shaftbreak", "shaftbreak2"] },
      { title: "Structural Sections", tools: [...with3d("steel"), "lumber", "linearmaterial", "framing", "bulbflat"] },
      {
        title: "Bolts and Screws",
        tools: ["bolt", "screw", "nail", "anchor", ...with3d("carriagebolt", "lagscrew", "woodscrew", "sheetmetalscrew"), "boltnutinch", "boltnutmm"],
      },
      { title: "Holes", tools: [...with3d("drilledhole", "tappedmm", "tappedin"), "slot", "holepattern", "screwthread", "keyway"] },
    ],
  },
  {
    id: "machine",
    label: "Machine Parts",
    slot: false,
    columns: 2,
    parts: [
      { title: "Gears", tools: with3d("spurgear", "gearrack", "bevelgear", "worm", "wormgear") },
      { title: "Chains and Belts", tools: with3d("sprocket", "chainlinear", "chaincircular", "offsetlink", "pulley") },
      {
        title: "Shafts and Bearings",
        tools: with3d(
          "shaft",
          "key",
          "woodruffkey",
          "ballbearing",
          "rollerbearing",
          "needlebearing",
          "taperedbearing",
          "thrustbearing",
          "locknut",
          "pillowblock",
          "flanged2",
          "flanged4",
        ),
      },
      {
        title: "Springs",
        tools: [
          ...with3d("compspring1", "compspring2", "conicalspring", "diespring"),
          "extspringfront",
          "extspringend",
          "extspring3d",
          "torsionfront",
          "torsionend",
          "torsion3d",
          ...with3d("belleville"),
        ],
      },
    ],
  },
  {
    id: "fasteners",
    label: "Fasteners",
    slot: false,
    columns: 2,
    parts: [
      { title: "Pins", tools: with3d("clevisinch", "clevismetric", "clevisdin", "cotterpin", "dowelpin", "parallelpin", "taperpininch", "taperpindin") },
      { title: "Rivets", tools: with3d("rivetlarge", "rivetsmall", "rivetdin", "rivettubular") },
      { title: "Nuts", tools: with3d("acornnut", "hexcapnut", "knurleddin", "knurledinch", "wingdin", "winga", "wingb", "wingc", "wingd") },
      { title: "Rings and Washers", tools: with3d("ringasme", "ringdin", "washerdin") },
      { title: "Bolts", tools: ["fastener", ...with3d("eyebolt", "jbolt", "swingbolt", "swingeyebolt", "tbolt", "thumbscrew", "ubolt")] },
    ],
  },
  {
    id: "connectcad",
    label: "ConnectCAD",
    slot: false,
    columns: 2,
    parts: [
      {
        title: "Schematics",
        tools: [
          "ccdevice",
          "ccdevicebuilder",
          "ccexternal",
          "ccda",
          "cctermpanel",
          "ccjack",
          "cclinkedjack",
          "ccconnectorpanel",
          "ccadapter",
          "ccsocket",
          "ccsocketloop",
          "ccterminator",
          "ccconnect",
          "ccreroute",
          "hopover",
          "cclegend",
        ],
      },
      {
        title: "Layout",
        tools: ["cclayoutroom", "ccrack", "ccequip", "ccrackframe", "ccadapterslot", "ccrackws", "ccpanelconnector", "cclabelcolor", "cclabelqr", "rackruler"],
      },
      { title: "Cable Route", tools: ["cccableroute", "ccdroppoint", "cceditcabling"] },
    ],
  },
  {
    id: "bitmap",
    label: "Bitmap",
    slot: false,
    columns: 1,
    parts: [{ title: "Bitmap", tools: ["pxselect", "paint", "pxcrop"] }],
  },
];

/** The groups the top bar has a slot for, in its order. */
export const SLOT_GROUPS: readonly ShelfGroup[] = SHELF.filter((g) => g.slot);

/** A group's tools, part after part. */
export function groupTools(group: ShelfGroup): readonly ToolId[] {
  return group.parts.flatMap((p) => p.tools);
}

const GROUP_OF = new Map<ToolId, ShelfGroup>(SHELF.flatMap((g) => groupTools(g).map((id): [ToolId, ShelfGroup] => [id, g])));

/** The group a tool is filed in; undefined for a tool a command takes up, which no group holds. */
export function groupOf(id: ToolId): ShelfGroup | undefined {
  return GROUP_OF.get(id);
}

/**
 * A tool's 3D twin when it has one in the same part: "Spur Gear" and "Spur Gear - 3D" show as one
 * row with a 3D button. `label` gives a tool's name.
 */
export function twinOf(id: ToolId, part: ShelfPart, label: (id: ToolId) => string): ToolId | undefined {
  const twin = `${id}3d` as ToolId;
  return part.tools.includes(twin) && label(twin) === `${label(id)} - 3D` ? twin : undefined;
}
