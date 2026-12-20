// Stair: a real 3D stair in one of six layouts (straight, straight with a landing, L or U turning
// left or right), with treads, risers, strings (closed or cut, a central spine, or a solid waist),
// handrails running continuously up each flight, across the landing and round each turn at newels,
// glass, bars or spindles, and a plan drawn the way an architect draws one (cut at a height, the part
// above dashed, a break line, an arrow up). Its origin is the middle of the foot of the first riser;
// the first flight runs along +x and y is across it, left of travel being +y. A "Right" turn is the
// "Left" one mirrored in y. The geometry is built unmirrored and mirrored once when it is put in place.
// The geometry itself is @rodeo.build/building's stairShapes (building.wasm's op 2301 when it is in use);
// this file reads the settings and formats the info strings.

import { STAIR_CONFIGS, STAIR_INFILLS, STAIR_STRUCTURES, stairGeometry, type StairInput, type StairLayout } from "@rodeo.build/building/stairShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, integer, length, material, text, type BuildingKind, type Values } from "../kind.ts";
import type { Built } from "../kit.ts";

type Ctx = Parameters<BuildingKind["build"]>[1];

export type { StairLayout } from "@rodeo.build/building/stairShapes";

const warn = (v: Values): string | null =>
  v.num("Width") < 400 ? "A stair's Width can't be under 400 mm." : v.num("Height") < 300 ? "A stair's Height can't be under 300 mm." : v.num("Going") < 100 ? "A stair's Going can't be under 100 mm." : v.text("Infill") === "Spindles" && v.num("SpindleGap") < 20 ? "A stair's Spindle Gap can't be under 20 mm." : null;

export const stair: BuildingKind = {
  name: "Rodeo Stair",
  label: "Stair",
  blurb: "A stair in plan and 3D: straight, with a landing, or turning",
  place: "point",
  fields: [
    choice("Config", "Configuration", "Straight", STAIR_CONFIGS),
    length("Height", "Height", 2700),
    length("Width", "Width", 900),
    length("RiserMax", "Maximum Riser", 190),
    length("Going", "Going", 250),
    length("Nosing", "Nosing", 25),
    length("TreadThk", "Tread Thickness", 40),
    length("RiserThk", "Riser Thickness", 20),
    bool("OpenRisers", "Open Risers", false),
    integer("LandingAfter", "Risers Before Landing", 0, { when: (v) => v.text("Config") !== "Straight" }),
    length("LandingDepth", "Landing Depth", 0, { when: (v) => v.text("Config") !== "Straight" }),
    length("FlightGap", "Gap Between Flights", 100, { when: (v) => v.text("Config").startsWith("U") }),
    choice("Structure", "Structure", "Closed Strings", STAIR_STRUCTURES),
    length("StringThk", "String Thickness", 32, { when: (v) => v.text("Structure") !== "Concrete" && v.text("Structure") !== "Central Spine" }),
    length("StringDepth", "String Depth", 275, { when: (v) => v.text("Structure") !== "Concrete" }),
    length("WaistThk", "Waist Thickness", 150, { when: (v) => v.text("Structure") === "Concrete" }),
    bool("RailLeft", "Left Handrail", true, { group: "Handrails" }),
    bool("RailRight", "Right Handrail", true, { group: "Handrails" }),
    length("RailHeight", "Handrail Height", 900, { group: "Handrails" }),
    length("RailSize", "Handrail Size", 45, { group: "Handrails" }),
    choice("Infill", "Infill", "Spindles", STAIR_INFILLS, { group: "Handrails" }),
    length("SpindleGap", "Spindle Gap", 99, { group: "Handrails", when: (v) => v.text("Infill") === "Spindles" }),
    length("NewelSize", "Newel Size", 90, { group: "Handrails" }),
    material("TreadMat", "Tread Material", "Oak", { group: "Materials" }),
    material("RiserMat", "Riser Material", "Painted Timber White", { group: "Materials" }),
    material("StringMat", "String Material", "Painted Timber White", { group: "Materials" }),
    material("RailMat", "Handrail Material", "Oak", { group: "Materials" }),
    material("InfillMat", "Infill Material", "Painted Timber White", { group: "Materials" }),
    length("CutHeight", "Cut Height", 1200, { group: "Plan" }),
    bool("ShowArrow", "Show Arrow", true, { group: "Plan" }),
    bool("ShowNumbers", "Show Riser Numbers", false, { group: "Plan" }),
    text("Mark", "Mark"),
    info("Risers", "Risers", { group: "Sizes" }),
    info("RiserHeight", "Riser Height", { group: "Sizes" }),
    info("Treads", "Treads", { group: "Sizes" }),
    info("Pitch", "Pitch", { group: "Sizes" }),
    info("TwoRG", "2R + G", { group: "Sizes" }),
    info("TotalRun", "Total Run", { group: "Sizes" }),
    info("Rule", "Rule", { group: "Sizes" }),
  ],
  problem: warn,
  build(v, ctx): Built {
    startBuildingWasm();
    return layoutOf(v, ctx).built;
  },
};

/** The layout the checks read: the same geometry the stair is built from. */
export function stairLayout(v: Values, ctx: Ctx): StairLayout {
  return layoutOf(v, ctx).layout;
}

/** The settings the geometry reads: numbers, the choices' indexes and the material labels. */
function inputOf(v: Values, scale: number): StairInput {
  return {
    W: v.num("Width"),
    H: v.num("Height"),
    G: v.num("Going"),
    N: v.num("Nosing"),
    TT: v.num("TreadThk"),
    RT: v.num("RiserThk"),
    S: v.num("StringThk"),
    SD: v.num("StringDepth"),
    RH: v.num("RailHeight"),
    RS: v.num("RailSize"),
    NS: v.num("NewelSize"),
    CUT: v.num("CutHeight"),
    RiserMax: v.num("RiserMax"),
    config: STAIR_CONFIGS.indexOf(v.text("Config")),
    structure: STAIR_STRUCTURES.indexOf(v.text("Structure")),
    infill: STAIR_INFILLS.indexOf(v.text("Infill")),
    openRisers: v.bool("OpenRisers"),
    railLeft: v.bool("RailLeft"),
    railRight: v.bool("RailRight"),
    showNumbers: v.bool("ShowNumbers"),
    showArrow: v.bool("ShowArrow"),
    landingAfter: v.num("LandingAfter"),
    landingDepth: v.num("LandingDepth"),
    flightGap: v.num("FlightGap"),
    waistThk: v.num("WaistThk"),
    spindleGap: v.num("SpindleGap"),
    scale,
    mark: v.text("Mark"),
    mats: { tread: v.text("TreadMat"), riser: v.text("RiserMat"), string: v.text("StringMat"), rail: v.text("RailMat"), infill: v.text("InfillMat") },
  };
}

function layoutOf(v: Values, ctx: Ctx): { built: Built; layout: StairLayout } {
  const g = stairGeometry(inputOf(v, ctx.scale));
  return {
    built: {
      plan: g.plan,
      solids: g.parts,
      data: {
        Risers: String(g.risers),
        RiserHeight: ctx.len(g.riserHeight),
        Treads: String(g.treads),
        Pitch: `${g.pitch.toFixed(1)}°`,
        TwoRG: ctx.len(g.twoRG),
        TotalRun: ctx.len(g.run),
        Rule: g.issues.length ? `Doesn't meet the usual house rules: ${g.issues.join(", ")}.` : "Meets the usual house rules",
      },
    },
    layout: g.layout,
  };
}

registerBuilding(stair);
