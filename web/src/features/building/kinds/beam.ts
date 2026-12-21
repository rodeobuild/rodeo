// Beam: a timber, glulam, steel, concrete or flitch beam (or a concrete lintel) along a line, sitting on
// a support at each end. The origin is on the beam's centre line in plan at its start; Bottom is its
// underside above the layer; it runs along +x. Slope tilts it: its far end is higher by Length x tan(Slope).

import type { RecordValue } from "@rodeo.build/vwx";
import { BEAM_SHAPES, beamGeometry, isSteel } from "@rodeo.build/building/beamShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, length, material, number, text, type BuildingKind, type BuildContext, type Gesture } from "../kind.ts";
import { type Built } from "../kit.ts";

const TIMBER = "Timber";
const GLULAM = "Glulam";
const ISEC = "Steel I-Section";
const CHAN = "Steel Channel";
const BOX = "Steel Box";
const CONC = "Concrete";
const LINTEL = "Lintel (Concrete)";
const FLITCH = "Flitch (Timber and Steel)";
const DEFAULT_MATERIALS = ["Softwood Framing", "Oak", "Steel", "Concrete"];

/** The material a shape is made of when the user has not chosen one. */
function materialFor(shape: string): string {
  if (isSteel(shape)) return "Steel";
  if (shape === CONC || shape === LINTEL) return "Concrete";
  if (shape === GLULAM) return "Oak";
  return "Softwood Framing";
}

export const beam: BuildingKind = {
  name: "Rodeo Beam",
  label: "Beam",
  blurb: "A timber, glulam, steel, concrete or flitch beam, or a concrete lintel",
  place: "linear",
  fields: [
    length("Length", "Length", 4000, { group: "Size" }),
    choice("Shape", "Shape", TIMBER, [...BEAM_SHAPES], { group: "Size" }),
    length("Width", "Width", 100, { min: 0, group: "Size" }),
    length("Depth", "Depth", 250, { min: 0, group: "Size" }),
    length("Flange", "Flange", 12, { min: 0, group: "Size", when: (v) => isSteel(v.text("Shape")) }),
    length("Web", "Web", 8, { min: 0, group: "Size", when: (v) => isSteel(v.text("Shape")) }),
    length("Bottom", "Bottom", 2400, { min: -100000, group: "Position" }),
    number("Slope", "Slope", 0, { min: -45, max: 45, group: "Position" }),
    length("Bearing", "Bearing", 100, { min: 0, group: "Position" }),
    bool("EndPlates", "End Plates", false, { group: "Steel", when: (v) => isSteel(v.text("Shape")) }),
    material("Material", "Material", "Softwood Framing", { group: "Materials" }),
    text("Mark", "Mark"),
    info("Size", "Size", { group: "Totals" }),
    info("Volume", "Volume", { group: "Totals" }),
    info("Weight", "Weight", { group: "Totals" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a dragged line sets the beam's length when it is more than 300 mm
    if (g.kind !== "linear" || g.length <= 300) return {};
    return { Length: Math.round(g.length) };
  },
  follow(v, changed): Record<string, RecordValue> {
    // choosing a shape sets its material, unless the user chose one of their own
    if (!changed.includes("Shape")) return {};
    return DEFAULT_MATERIALS.includes(v.text("Material")) ? { Material: materialFor(v.text("Shape")) } : {};
  },
  problem(v) {
    const shape = v.text("Shape");
    if (v.num("Length") < 100) return "A beam is at least 100 mm long.";
    if (Math.min(v.num("Width"), v.num("Depth")) < 20) return "A beam's section is at least 20 mm across.";
    if (Math.abs(v.num("Slope")) > 45) return "A beam's slope is 45 degrees or less either way.";
    if (shape === ISEC && v.num("Flange") * 2 > v.num("Depth")) return "The flanges are thicker than half the depth.";
    if (shape === CHAN && v.num("Flange") * 2 > v.num("Depth")) return "The flanges are thicker than half the depth.";
    if (shape === BOX && v.num("Web") * 2 >= Math.min(v.num("Width"), v.num("Depth"))) return "The walls are thicker than half the smaller side.";
    if (shape === FLITCH && v.num("Width") <= 10) return "A flitch is wider than its 10 mm steel plate.";
    return null;
  },
  build(v, ctx: BuildContext): Built {
    startBuildingWasm();
    const W = v.num("Width");
    const D = v.num("Depth");
    const g = beamGeometry({
      length: v.num("Length"),
      shape: v.text("Shape"),
      width: W,
      depth: D,
      flange: v.num("Flange"),
      web: v.num("Web"),
      bottom: v.num("Bottom"),
      slope: v.num("Slope"),
      bearing: v.num("Bearing"),
      endPlates: v.bool("EndPlates"),
      material: v.text("Material"),
      mark: v.text("Mark"),
      scale: ctx.scale,
    });
    const size = `${Math.round(W)} × ${Math.round(D)}`;
    return {
      plan: g.plan,
      solids: g.solids,
      data: { Size: size, Volume: ctx.volume(g.volume), Weight: `${Math.round(g.kg)} kg` },
    };
  },
};

registerBuilding(beam);
