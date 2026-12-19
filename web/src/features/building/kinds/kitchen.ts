// Kitchen Units: a run of base units (with wall units above them, or on their own as an island, or
// as a run of tall units), each unit a carcass with its fronts, handles and plinth, and a worktop
// with an upstand, a sink and a hob set in it. The origin is the back left corner of the run at the
// floor; the run goes along +x against the wall (y = 0), and the fronts face −y. An island is the
// same units with fronts on its −y side only, a finished back, and a worktop that overhangs on all four
// sides, centred on y. The geometry is in @rodeo.build/building (kitchenShapes.ts, built by building.wasm's
// op 2501); this kind reads its Values, sets the info and the problems.

import type { RecordValue } from "@rodeo.build/vwx";
import {
  KITCHEN_DOORS,
  KITCHEN_HOB_D,
  KITCHEN_HOB_W,
  KITCHEN_HOBS,
  KITCHEN_LAYOUTS,
  KITCHEN_SINK_SIZES,
  KITCHEN_SINKS,
  kitchenGeometry,
  kitchenWorktop,
  type KitchenInput,
} from "@rodeo.build/building/kitchenShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, length, material, text, type BuildingKind, type Gesture, type Values } from "../kind.ts";
import type { Built } from "../kit.ts";
import { materialOf } from "../materials.ts";

const [BASE, WALL, TALL_UNITS, ISLAND] = KITCHEN_LAYOUTS;

const hasBase = (v: Values): boolean => v.text("Layout") !== TALL_UNITS;
const wallOn = (v: Values): boolean => v.text("Layout") === WALL;
const islandOn = (v: Values): boolean => v.text("Layout") === ISLAND;
const worktopOn = (v: Values): boolean => hasBase(v) && v.bool("Worktop");
const sinkOn = (v: Values): boolean => worktopOn(v) && KITCHEN_SINK_SIZES.has(v.text("Sink"));
const hobOn = (v: Values): boolean => worktopOn(v) && (v.text("Hob") === "4 Ring" || v.text("Hob") === "5 Ring");

/** The settings as the package's input (the material colour for the worktop's plan fill is set here). */
function inputOf(v: Values, scale: number): KitchenInput {
  const worktopMat = v.text("WorktopMat");
  return {
    layout: v.text("Layout"),
    handles: v.text("Handles"),
    doors: v.text("Doors"),
    sink: v.text("Sink"),
    hob: v.text("Hob"),
    length: v.num("Length"),
    depth: v.num("Depth"),
    plinth: v.num("Plinth"),
    baseHeight: v.num("BaseHeight"),
    unitWidth: v.num("UnitWidth"),
    worktop: v.bool("Worktop"),
    worktopThk: v.num("WorktopThk"),
    worktopOverhang: v.num("WorktopOverhang"),
    upstand: v.num("Upstand"),
    sinkAt: v.num("SinkAt"),
    hobAt: v.num("HobAt"),
    wallHeight: v.num("WallHeight"),
    wallDepth: v.num("WallDepth"),
    wallBottom: v.num("WallBottom"),
    carcassMat: v.text("CarcassMat"),
    frontMat: v.text("FrontMat"),
    worktopMat,
    handleMat: v.text("HandleMat"),
    worktopColor: materialOf(worktopMat).color,
    mark: v.text("Mark"),
    scale,
  };
}

export const kitchen: BuildingKind = {
  name: "Rodeo Kitchen Units",
  label: "Kitchen Units",
  blurb: "A run of base, wall or tall kitchen units, or an island, with fronts, handles, a worktop, a sink and a hob",
  place: "linear",
  fields: [
    text("Mark", "Mark"),
    choice("Layout", "Layout", BASE, [BASE, WALL, TALL_UNITS, ISLAND]),
    length("Length", "Length", 3000, { group: "Size" }),
    length("Depth", "Depth", 600, { group: "Size" }),
    length("BaseHeight", "Base Height", 870, { group: "Size", when: hasBase }),
    length("Plinth", "Plinth", 150, { group: "Size" }),
    length("UnitWidth", "Unit Width", 600, { group: "Size", min: 100 }),
    choice("Doors", "Doors", "Doors", [...KITCHEN_DOORS], { group: "Fronts", when: hasBase }),
    choice("Handles", "Handles", "Bar", ["Bar", "Knob", "Handleless"], { group: "Fronts" }),
    bool("Worktop", "Worktop", true, { group: "Worktop", when: hasBase }),
    length("WorktopThk", "Worktop Thickness", 40, { group: "Worktop", when: worktopOn }),
    length("WorktopOverhang", "Worktop Overhang", 20, { group: "Worktop", when: worktopOn }),
    length("Upstand", "Upstand", 100, { group: "Worktop", when: (v) => worktopOn(v) && !islandOn(v) }),
    choice("Sink", "Sink", "None", [...KITCHEN_SINKS], { group: "Sink", when: worktopOn }),
    length("SinkAt", "Sink Position", 900, { group: "Sink", when: sinkOn }),
    choice("Hob", "Hob", "None", [...KITCHEN_HOBS], { group: "Hob", when: worktopOn }),
    length("HobAt", "Hob Position", 2100, { group: "Hob", when: hobOn }),
    length("WallHeight", "Wall Unit Height", 720, { group: "Wall Units", when: wallOn }),
    length("WallDepth", "Wall Unit Depth", 320, { group: "Wall Units", when: wallOn }),
    length("WallBottom", "Wall Unit Bottom", 1400, { group: "Wall Units", when: wallOn, min: 0 }),
    material("CarcassMat", "Carcass Material", "Painted Timber White", { group: "Materials" }),
    material("FrontMat", "Front Material", "Painted Timber White", { group: "Materials" }),
    material("WorktopMat", "Worktop Material", "Oak", { group: "Materials" }),
    material("HandleMat", "Handle Material", "Stainless Steel", { group: "Materials" }),
    info("Units", "Units", { group: "Totals" }),
    info("WorktopArea", "Worktop Area", { group: "Totals" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a drag along the run sets its length when it is more than 300 mm
    if (g.kind !== "linear" || g.length <= 300) return {};
    return { Length: Math.round(g.length) };
  },
  problem(v) {
    const L = v.num("Length");
    if (L < 300) return "A run of units is at least 300 mm long.";
    if (v.num("Depth") < 300) return "Units are at least 300 mm deep.";
    if (hasBase(v) && v.num("BaseHeight") - v.num("Plinth") < 200) return "The units are too short for their plinth.";
    if (wallOn(v) && (v.num("WallDepth") < 100 || v.num("WallHeight") < 200)) return "A wall unit is at least 100 mm deep and 200 mm high.";
    if (worktopOn(v)) {
      const w = kitchenWorktop(L, v.num("Depth"), v.num("WorktopOverhang"), islandOn(v));
      const sink = KITCHEN_SINK_SIZES.get(v.text("Sink"));
      if (sink) {
        const at = v.num("SinkAt");
        if (at < 0 || at > L) return "The sink's centre is off the run.";
        if (at - sink.w / 2 < w.x0 || at + sink.w / 2 > w.x1) return "The sink hangs past the end of the worktop.";
        if (w.y1 - w.y0 < sink.d + 40) return "The worktop is too shallow for the sink.";
      }
      if (hobOn(v)) {
        const at = v.num("HobAt");
        if (at < 0 || at > L) return "The hob's centre is off the run.";
        if (at - KITCHEN_HOB_W / 2 < w.x0 || at + KITCHEN_HOB_W / 2 > w.x1) return "The hob hangs past the end of the worktop.";
        if (w.y1 - w.y0 < KITCHEN_HOB_D + 40) return "The worktop is too shallow for the hob.";
      }
      if (sink && hobOn(v) && Math.abs(v.num("SinkAt") - v.num("HobAt")) < (sink.w + KITCHEN_HOB_W) / 2) return "The sink and the hob overlap.";
    }
    return null;
  },
  build(v, ctx): Built {
    startBuildingWasm();
    const g = kitchenGeometry(inputOf(v, ctx.scale));
    const area = g.worktopArea;
    return { plan: g.plan, solids: g.parts, data: { Units: String(g.units), WorktopArea: ctx.area(area) } };
  },
};

registerBuilding(kitchen);
