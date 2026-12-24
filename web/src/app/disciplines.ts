// The kinds of work the tool column (toolColumn.ts) is laid out for: each its everyday tools, in the
// order the work goes, and the few commands that finish it. All Tools and the menus still hold
// everything; a kind of work only brings its own to hand. disciplines.check.ts checks every id and path.

import type { ToolId } from "./state.ts";

/** One button: a tool, or a family of like tools of which the last used is in hand. */
export interface ToolFamily {
  readonly tools: readonly ToolId[];
}

/** One button that runs a command, by its menu path as built ("Model › Add Solids"). */
export interface ColumnCommand {
  readonly run: string;
  readonly label: string;
  /** an icon of COMMAND_ICON (toolColumn.ts) */
  readonly icon: string;
}

export type ColumnItem = ToolFamily | ColumnCommand;

/** A kind of work: its name, its icon, and its buttons in parts a hairline apart. */
export interface Discipline {
  readonly id: string;
  readonly label: string;
  /** the key the label is translated by: alone, some of these words mean something else ("Rendering", a render mode) */
  readonly i18n: string;
  readonly icon: string;
  readonly parts: readonly (readonly ColumnItem[])[];
  /** the tools a new drawing offers first (features/quickstart) */
  readonly start: readonly ToolId[];
}

/** A tool with the rest of its family behind it. */
const t = (...tools: ToolId[]): ToolFamily => ({ tools });
const c = (run: string, label: string, icon: string): ColumnCommand => ({ run, label, icon });

export const DISCIPLINES: readonly Discipline[] = [
  {
    id: "architecture",
    label: "Architecture",
    i18n: "Work › Architecture",
    icon: "house",
    start: ["wall", "door", "window", "slab", "roof", "stair"],
    parts: [
      [t("wall", "curvedwall", "curtainwall", "pilaster", "walljoin"), t("door"), t("window")],
      [t("slab"), t("roof", "chimney"), t("ceilinggrid"), t("stair", "spiralstair", "simplestair", "ramp", "elevator", "escalator"), t("railing"), t("column", "beam", "structmember")],
      [
        t("space", "spacelink"),
        t("furniture", "tablechairs", "desk", "shelving", "clothesrod", "fireplace"),
        t("kitchen", "cabinet", "customcab", "countertop", "compsink"),
        t("sanitary", "bathshower", "toiletstall", "grabbars"),
      ],
      [t("secline", "secmarker", "intelev", "detailcallout")],
    ],
  },
  {
    id: "theatre",
    label: "Theatre",
    i18n: "Work › Theatre",
    icon: "spotlight",
    start: ["stagedeck", "softgoods", "seating", "lightingpipe", "lightdevice", "trussstraight"],
    parts: [
      [t("stagedeck", "stageplug", "stageramp"), t("stagesteps"), t("softgoods"), t("seating", "ropestanchion"), t("spikemark", "stageorigin")],
      [t("lightdevice", "lightaccessory"), t("lightingpipe", "pipeladder", "hangingposition"), t("focuspoint", "focusinstrument", "focusalongpath")],
      [t("trussstraight", "trusscurved", "trussjunction", "trusstower", "baseplate"), t("hoist", "rigpoint", "bridle", "mothergrid", "hoistorigin", "riggingload")],
      [t("videoscreen", "ledscreen", "blendedscreen", "television"), t("speaker", "speakerarray"), t("cable", "cablepath", "distributor", "eleccomponent")],
      [c("Stage › Lighting Paperwork › Paperwork…", "Paperwork", "sheet"), c("Stage › Loads and Power › Load Check…", "Load Check", "weight")],
    ],
  },
  {
    id: "electrical",
    label: "Electrical",
    i18n: "Work › Electrical",
    icon: "bolt",
    start: ["receptacle", "switch", "incandescent", "ccdevice", "ccsocket", "ccconnect"],
    parts: [
      [t("receptacle"), t("switch"), t("incandescent"), t("commdevice")],
      [t("ccdevice", "ccdevicebuilder", "ccexternal"), t("ccsocket", "ccsocketloop", "ccterminator"), t("ccconnect", "ccreroute", "hopover"), t("cctermpanel", "ccjack", "cclinkedjack", "ccconnectorpanel", "ccadapter", "ccda")],
      [t("cable", "cablepath", "cccableroute"), t("distributor", "eleccomponent"), t("ccrack", "ccequip", "ccrackframe")],
      [c("Stage › ConnectCAD › Number Cables…", "Number Cables", "number"), c("Stage › ConnectCAD › Check Drawing…", "Check Drawing", "check")],
    ],
  },
  {
    id: "model",
    label: "3D Modelling",
    i18n: "Work › 3D Modelling",
    icon: "cube",
    start: ["extrect", "extpoly", "cylinder", "sphere", "pushpull", "filletedge"],
    parts: [
      [t("extrect"), t("extpoly", "chainextrude", "poly3d"), t("cylinder", "cone"), t("sphere", "hemisphere", "torus")],
      [t("pushpull"), t("filletedge", "chamferedge"), t("shellsolid", "offsetedge"), t("taperface", "deform"), t("loftsurface", "project", "extract")],
      [
        c("Model › Extrude…", "Extrude", "extrude"),
        c("Model › Add Solids", "Add Solids", "add"),
        c("Model › Subtract Solids", "Subtract Solids", "subtract"),
        c("Model › Intersect Solids", "Intersect Solids", "intersect"),
      ],
      [t("paintmaterial", "attrmap"), c("Model › 3D Print Check", "3D Print Check", "check")],
    ],
  },
  {
    id: "site",
    label: "Site",
    i18n: "Work › Site",
    icon: "tree",
    start: ["plant", "landscape", "hardscape", "roadstraight", "parkingspaces", "fence"],
    parts: [
      [t("plant", "existingtree"), t("hedgerow"), t("landscape"), t("hardscape")],
      [t("fence", "curb"), t("roadstraight", "roadcurved", "roadtee", "roadpoly"), t("parkingspaces", "parking", "parkingarea", "parkingpath")],
      [t("sitemodifier", "grade"), t("propline", "stake", "surveypoint", "gisstake"), t("massingmodel")],
      [t("outlet", "dripoutlet", "irrpipe", "valve", "poc", "controller", "syscomponent", "designzone", "hydrozone")],
    ],
  },
  {
    id: "render",
    label: "Rendering",
    i18n: "Work › Rendering",
    icon: "render",
    start: ["paintmaterial", "light", "camera", "heliodon", "walkthrough", "flyover"],
    parts: [
      [t("paintmaterial"), t("attrmap")],
      [t("light"), t("heliodon"), c("Studies › Sun › Sun Path…", "Sun Path", "sun"), c("Studies › Sun › Shadow Plan…", "Shadow Plan", "shadow")],
      [t("camera", "videocamera"), t("walkthrough"), t("flyover")],
      [c("View › Rendering › Realistic", "Realistic", "render"), c("View › Rendering › Path Traced", "Path Traced", "traced"), c("View › Render Studio", "Render Studio", "studio")],
    ],
  },
  {
    id: "drafting",
    label: "Drafting",
    i18n: "Work › Drafting",
    icon: "pencil",
    start: ["line", "rect", "circle", "polyline", "dimension", "text"],
    parts: [
      [t("line", "doubleline", "dlpolygon"), t("polyline", "freehand", "spiral"), t("rect", "roundrect"), t("circle", "oval"), t("arc", "quarterarc"), t("polygon", "triangle", "regpoly")],
      [t("text"), t("callout", "leadersimple", "leaderline"), t("dimension", "arclength", "slopedim", "centermark"), t("measure", "dimtape", "protractor")],
      [t("offset"), t("trim", "split", "clip"), t("fillet", "chamfer"), t("mirror"), t("rotate", "moveby")],
      [t("symbol")],
    ],
  },
];

/** What Rodeo's own layout calls some tools (toolbar.ts), where the trade's name is long or needs knowing already; search finds them by either. */
export const PLAIN_NAME: Partial<Record<ToolId, string>> = {
  secline: "Section Line",
  secmarker: "Section Marker",
  intelev: "Interior Elevation",
  sanitary: "Bathroom Units",
  structmember: "Structure",
  space: "Room",
  receptacle: "Power Outlet",
  incandescent: "Light Fixture",
  commdevice: "Data Outlet",
  ccrack: "Equipment Rack",
  cclinkedjack: "Linked Jack",
  extrect: "3D Box",
  extpoly: "Extrude Shape",
  attrmap: "Map Texture",
  seating: "Seating",
  roadstraight: "Road",
  roadcurved: "Curved Road",
  roadtee: "Road Junction",
  parkingspaces: "Parking",
  focusinstrument: "Focus Lights",
  outlet: "Sprinkler",
  measure: "Measure",
  symbol: "Symbol",
};

/** Whether an item is a command rather than tools. */
export function isCommand(item: ColumnItem): item is ColumnCommand {
  return "run" in item;
}

/** The discipline of that id, or the first. */
export function disciplineOf(id: string | null | undefined): Discipline {
  return DISCIPLINES.find((d) => d.id === id) ?? DISCIPLINES[0];
}

/** Words in an object's plug-in name that say which kind of work a drawing is for; the first kind that matches takes it. */
const WORK_WORDS: readonly (readonly [string, RegExp])[] = [
  ["theatre", /instrument|lighting|truss|hoist|stage|soft goods|bridle|rigging|seating|speaker|(led|video|blended) screen|focus point/i],
  ["electrical", /^cc|connectcad|^(device|socket|circuit|equipment item)\b|receptacle|^switch|light fixture|comm device|jackfield|term(ination)? panel/i],
  ["site", /plant|tree|hardscape|landscape|site mod|roadway|parking|hedge|irrigation|sprinkler|property line|massing/i],
  ["architecture", /door|window|stair|roof|slab|space|column|railing|kitchen|sanitary|furniture|chimney|curtain wall|ceiling|cabinet/i],
];
/** a drawing with fewer telling objects than this says nothing about the work */
const TELLING = 3;

/** The kind of work a drawing's objects are of, by what most of them are; null when they don't say. Its walls count for architecture, its solids (with little else) for 3D modelling. */
export function workOf(objects: Iterable<{ readonly type: string; readonly plugin?: string }>): string | null {
  const n = new Map<string, number>();
  for (const o of objects) {
    const work = o.plugin !== undefined ? WORK_WORDS.find(([, re]) => re.test(o.plugin!))?.[0] : o.type === "wall" ? "architecture" : /^(extrude|solid|sweep|multiple-extrude|generic-solid)$/.test(o.type) ? "model" : undefined;
    if (work !== undefined) n.set(work, (n.get(work) ?? 0) + 1);
  }
  // solids are in every kind of drawing: they say 3D modelling only where nothing else does
  const others = [...n].filter(([w]) => w !== "model").sort((a, b) => b[1] - a[1]);
  if (others.length > 0 && others[0][1] >= TELLING) return others[0][0];
  return others.length === 0 && (n.get("model") ?? 0) >= TELLING ? "model" : null;
}
