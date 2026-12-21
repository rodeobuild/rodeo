// Column: a post, pillar or classical order standing on its foot. Rectangular, round, a steel
// I-section, a hollow steel box, or Classical (a shaft that tapers to 85% of its foot on a round base
// and under a capital, on a square plinth). Its origin is the centre of the column at its foot.

import type { RecordValue } from "@rodeo.build/vwx";
import { columnGeometry, type ColumnInput } from "@rodeo.build/building/columnShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, integer, length, material, text, type BuildingKind, type Values } from "../kind.ts";
import { volume, type Built } from "../kit.ts";
import { materialOf } from "../materials.ts";

const RECT = "Rectangular";
const ROUND = "Round";
const ISEC = "Steel I-Section";
const BOX = "Steel Box";
const CLASSICAL = "Classical";
const SHAPES = [RECT, ROUND, ISEC, BOX, CLASSICAL];
const DEFAULT_MATERIALS = ["Concrete", "Steel", "Stone"];

const rectish = (v: Values): boolean => [RECT, ISEC, BOX].includes(v.text("Shape"));
const roundish = (v: Values): boolean => v.text("Shape") === ROUND || v.text("Shape") === CLASSICAL;
const notClassical = (v: Values): boolean => v.text("Shape") !== CLASSICAL;
// Classical builds its own base and capital, so the switches do not apply to it
const baseOn = (v: Values): boolean => notClassical(v) && v.bool("Base");
const capOn = (v: Values): boolean => notClassical(v) && v.bool("Capital");

export const column: BuildingKind = {
  name: "Rodeo Column",
  label: "Column",
  blurb: "A column in rectangular, round, steel or classical form",
  place: "point",
  fields: [
    choice("Shape", "Shape", RECT, SHAPES),
    length("Width", "Width", 300, { group: "Sizes", when: rectish }),
    length("Depth", "Depth", 300, { group: "Sizes", when: rectish }),
    length("Diameter", "Diameter", 300, { group: "Sizes", when: roundish }),
    length("Height", "Height", 2700, { group: "Sizes" }),
    length("Bottom", "Bottom", 0, { min: -100000, group: "Sizes" }),
    length("Flange", "Flange", 15, { min: 1, group: "Sizes", when: (v) => v.text("Shape") === ISEC }),
    length("Web", "Web", 10, { min: 1, group: "Sizes", when: (v) => v.text("Shape") === ISEC || v.text("Shape") === BOX }),
    integer("Sides", "Sides", 24, { min: 8, max: 64, group: "Sizes", when: roundish }),
    bool("Base", "Base", false, { group: "Base", when: notClassical }),
    length("BaseSize", "Base Size", 450, { group: "Base", when: baseOn }),
    length("BaseHeight", "Base Height", 150, { group: "Base", when: baseOn }),
    bool("Capital", "Capital", false, { group: "Capital", when: notClassical }),
    length("CapSize", "Capital Size", 450, { group: "Capital", when: capOn }),
    length("CapHeight", "Capital Height", 150, { group: "Capital", when: capOn }),
    material("Material", "Material", "Concrete"),
    text("Mark", "Mark"),
    info("Area", "Area", { group: "Totals" }),
    info("Volume", "Volume", { group: "Totals" }),
  ],
  follow(v, changed): Record<string, RecordValue> {
    // a steel shape is steel and a classical one stone, unless the user chose a material of their own
    if (!changed.includes("Shape")) return {};
    const shape = v.text("Shape");
    const want = shape === CLASSICAL ? "Stone" : shape === ISEC || shape === BOX ? "Steel" : "Concrete";
    return DEFAULT_MATERIALS.includes(v.text("Material")) ? { Material: want } : {};
  },
  problem(v) {
    const shape = v.text("Shape");
    const h = v.num("Height");
    if (h < 100) return "A column is at least 100 mm high.";
    if ((roundish(v) ? v.num("Diameter") : Math.min(v.num("Width"), v.num("Depth"))) < 20) return "A column is at least 20 mm across.";
    if (shape === ISEC) {
      if (v.num("Flange") * 2 >= v.num("Depth")) return "The flanges are thicker than half the depth.";
      if (v.num("Web") >= v.num("Width")) return "The web is as wide as the flanges.";
    }
    if (shape === BOX && v.num("Web") * 2 >= Math.min(v.num("Width"), v.num("Depth"))) return "The walls are thicker than half the smaller side.";
    if (shape === CLASSICAL) return h < 1.3 * v.num("Diameter") ? "A Classical column is at least 1.3 times its diameter high." : null;
    const shaft = h - (baseOn(v) ? v.num("BaseHeight") : 0) - (capOn(v) ? v.num("CapHeight") : 0);
    if (shaft < 20) return "The base and capital leave no height for the shaft.";
    if (baseOn(v) && v.num("BaseSize") < 20) return "A base is at least 20 mm square.";
    if (capOn(v) && v.num("CapSize") < 20) return "A capital is at least 20 mm square.";
    return null;
  },
  build(v, ctx): Built {
    startBuildingWasm();
    const input: ColumnInput = {
      shape: v.text("Shape"),
      bottom: v.num("Bottom"),
      height: v.num("Height"),
      width: v.num("Width"),
      depth: v.num("Depth"),
      diameter: v.num("Diameter"),
      sides: Math.round(v.num("Sides")),
      web: v.num("Web"),
      flange: v.num("Flange"),
      baseHeight: baseOn(v) ? v.num("BaseHeight") : 0,
      baseSize: v.num("BaseSize"),
      capHeight: capOn(v) ? v.num("CapHeight") : 0,
      capSize: v.num("CapSize"),
      scale: ctx.scale,
      mark: v.text("Mark"),
      material: v.text("Material"),
      tint: materialOf(v.text("Material")).color,
    };
    const g = columnGeometry(input);
    const volumeMm3 = g.solids.reduce((sum, p) => sum + volume(p.faces), 0);
    return { plan: g.plan, solids: g.solids, data: { Area: ctx.area(g.area), Volume: ctx.volume(volumeMm3) } };
  },
};

registerBuilding(column);
