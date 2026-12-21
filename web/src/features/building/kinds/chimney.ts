// Chimney: a masonry stack with one to four flues side by side, a cap (corbelled courses, a flat
// concrete slab or none), clay pots on the flues, optional lead-coloured flashing where a roof meets it,
// and an optional fireplace recessed into its front. The origin is the centre of the stack at its foot;
// the stack runs along x (its width) and y (its depth), and z up.

import { chimneyGeometry, type ChimneyInput } from "@rodeo.build/building/chimneyShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, integer, length, material, number, text, type BuildingKind, type BuildContext, type Values } from "../kind.ts";
import { volume, type Built } from "../kit.ts";
import { materialOf } from "../materials.ts";

const CORBEL = "Corbelled";
const FLAT = "Flat Slab";
const NONE = "None";
const ROUND = "Round";
const SQUARE = "Square";
const TOP_HOLLOW = 600; // the top of the stack, hollow down each flue
const FLUE_WALL = 115; // between flues and at each end of the stack
const RECESS = 350; // the fireplace opening, into the front
const LINTEL = 100;

const flashingOn = (v: Values): boolean => v.bool("Flashing");
const fireOn = (v: Values): boolean => v.bool("Fireplace");
const potsOn = (v: Values): boolean => v.text("Pots") !== NONE;

export const chimney: BuildingKind = {
  name: "Rodeo Chimney",
  label: "Chimney",
  blurb: "A masonry chimney with flues, a cap and a fireplace",
  place: "point",
  fields: [
    length("Width", "Width", 900, { min: 100, group: "Sizes" }),
    length("Depth", "Depth", 450, { min: 100, group: "Sizes" }),
    length("Height", "Height", 6500, { min: 600, group: "Sizes" }),
    length("Bottom", "Bottom", 0, { min: -100000, group: "Sizes" }),
    integer("Flues", "Flues", 1, { min: 1, max: 4, group: "Flues" }),
    length("FlueSize", "Flue Size", 225, { min: 50, group: "Flues" }),
    choice("Cap", "Cap", CORBEL, [CORBEL, FLAT, NONE], { group: "Cap" }),
    choice("Pots", "Pots", ROUND, [ROUND, SQUARE, NONE], { group: "Pots" }),
    length("PotHeight", "Pot Height", 450, { min: 50, group: "Pots", when: potsOn }),
    bool("Flashing", "Flashing", false, { group: "Flashing" }),
    number("RoofPitch", "Roof Pitch", 35, { group: "Flashing", when: flashingOn }),
    length("RoofAt", "Roof Height", 4500, { group: "Flashing", when: flashingOn }),
    bool("Fireplace", "Fireplace", false, { group: "Fireplace" }),
    length("OpeningWidth", "Opening Width", 600, { min: 100, group: "Fireplace", when: fireOn }),
    length("OpeningHeight", "Opening Height", 650, { min: 100, group: "Fireplace", when: fireOn }),
    material("Material", "Material", "Brick Red", { group: "Materials" }),
    material("CapMat", "Cap Material", "Concrete", { group: "Materials" }),
    text("Mark", "Mark"),
    info("Volume", "Volume", { group: "Totals" }),
  ],
  problem(v) {
    const W = v.num("Width");
    const D = v.num("Depth");
    const H = v.num("Height");
    const fs = v.num("FlueSize");
    const flues = Math.round(v.num("Flues"));
    if (H < TOP_HOLLOW) return "A chimney is at least 600 mm high, so its hollow top fits.";
    if (flues * (fs + FLUE_WALL) + FLUE_WALL > W) return "The flues don't fit across the stack: make it wider or the flues smaller.";
    if (fs < 50) return "A flue is at least 50 mm square.";
    if (v.bool("Flashing") && (v.num("RoofPitch") < 5 || v.num("RoofPitch") > 70)) return "A roof pitch is between 5 and 70 degrees.";
    if (v.bool("Fireplace")) {
      if (v.num("OpeningWidth") > W - fs) return "A fireplace opening is wider than the stack less one flue.";
      if (D < RECESS + 100) return `The stack is too shallow for a fireplace recess of ${RECESS} mm.`;
      if (v.num("OpeningHeight") + LINTEL >= H - TOP_HOLLOW) return "The fireplace opening reaches the top of the stack.";
    }
    return null;
  },
  build(v, ctx: BuildContext): Built {
    startBuildingWasm();
    const mat = v.text("Material");
    const input: ChimneyInput = {
      width: v.num("Width"),
      depth: v.num("Depth"),
      height: v.num("Height"),
      bottom: v.num("Bottom"),
      flues: Math.max(1, Math.round(v.num("Flues"))),
      flueSize: v.num("FlueSize"),
      cap: v.text("Cap"),
      pots: v.text("Pots"),
      potHeight: v.num("PotHeight"),
      flashing: v.bool("Flashing"),
      roofPitch: v.num("RoofPitch"),
      roofAt: v.num("RoofAt"),
      fireplace: v.bool("Fireplace"),
      openingWidth: v.num("OpeningWidth"),
      openingHeight: v.num("OpeningHeight"),
      material: mat,
      tint: materialOf(mat).color,
      capMat: v.text("CapMat"),
      mark: v.text("Mark"),
      scale: ctx.scale,
    };
    const g = chimneyGeometry(input);
    const total = g.solids.reduce((sum, p) => sum + volume(p.faces), 0);
    return { plan: g.plan, solids: g.solids, data: { Volume: ctx.volume(total) } };
  },
};

registerBuilding(chimney);
