// Furniture: a bed, sofa, table, chair, desk, wardrobe, chest, bookcase, bedside table, TV unit or
// rug, drawn from its Type with the usual size (a 0 Width, Depth or Height) or the typed sizes. A
// piece stands with its back along the x axis and its front toward -y, its origin at the middle of
// the back edge on the floor. Tables and rugs are centred on the origin. The chairs of a table are
// one "Chair Seat" part, so the seat count is that part's faces over six (a box has six).
// The geometry is in @rodeo.build/building (furnitureShapes.ts, built by building.wasm's op 2401); this
// kind reads its Values, sets the info and the problems.

import type { RecordValue } from "@rodeo.build/vwx";
import {
  FURNITURE_CHAIR_TYPES,
  FURNITURE_CHAIR_W,
  FURNITURE_ROUND,
  FURNITURE_TYPES,
  FURNITURE_USUAL_SEATS,
  furnitureGeometry,
  furnitureSizes,
  roundMax,
  seatCounts,
  type FurnitureInput,
} from "@rodeo.build/building/furnitureShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { choice, info, integer, length, material, text, type BuildingKind, type Values } from "../kind.ts";
import type { Built } from "../kit.ts";
import { materialOf } from "../materials.ts";

/** The paler colour a material is filled with in plan. */
const tint = (name: string): string => materialOf(name).color;

/** The piece's settings as the package's input, from the Values (the Mark trimmed). */
function inputOf(v: Values, scale: number): FurnitureInput {
  const frame = v.text("FrameMat");
  const fabric = v.text("FabricMat");
  return {
    type: v.text("Type"),
    width: v.num("Width"),
    depth: v.num("Depth"),
    height: v.num("Height"),
    seats: v.num("Seats"),
    frame,
    fabric,
    handle: v.text("HandleMat"),
    frameColor: tint(frame),
    fabricColor: tint(fabric),
    mark: v.text("Mark"),
    scale,
  };
}

export const furniture: BuildingKind = {
  name: "Rodeo Furniture",
  label: "Furniture",
  blurb: "A bed, sofa, table and chairs, desk, storage, TV unit or rug, drawn in plan and in 3D",
  place: "point",
  fields: [
    choice("Type", "Type", "Double Bed", FURNITURE_TYPES),
    length("Width", "Width", 0, { group: "Size" }),
    length("Depth", "Depth", 0, { group: "Size", when: (v) => v.text("Type") !== FURNITURE_ROUND }),
    length("Height", "Height", 0, { group: "Size" }),
    integer("Seats", "Seats", 6, { min: 2, max: 12, group: "Size", when: (v) => FURNITURE_CHAIR_TYPES.includes(v.text("Type")) }),
    material("FrameMat", "Frame Material", "Oak", { group: "Materials" }),
    material("FabricMat", "Fabric Material", "Carpet Grey", { group: "Materials" }),
    material("HandleMat", "Handle Material", "Stainless Steel", { group: "Materials" }),
    text("Mark", "Mark"),
    info("Size", "Size", { group: "Size" }),
  ],
  follow(v, changed): Record<string, RecordValue> {
    // a new Type takes its usual sizes, and its usual number of seats where it has chairs
    if (!changed.includes("Type")) return {};
    const t = v.text("Type");
    const out: Record<string, RecordValue> = { Width: 0, Depth: 0, Height: 0 };
    if (FURNITURE_USUAL_SEATS[t] !== undefined) out.Seats = FURNITURE_USUAL_SEATS[t];
    return out;
  },
  problem(v): string | null {
    const t = v.text("Type");
    const typed: [string, number][] = [["Width", v.num("Width")], ["Depth", v.num("Depth")], ["Height", v.num("Height")]];
    for (const [label, x] of typed) {
      if (label === "Depth" && t === FURNITURE_ROUND) continue;
      if (label === "Height" && t === "Rug") continue;
      if (x > 0 && x < 100) return `${label} is under 100 mm: leave it at 0 for the usual size.`;
    }
    const { w, d, h } = furnitureSizes(t, v.num("Width"), v.num("Depth"), v.num("Height"));
    if (FURNITURE_CHAIR_TYPES.includes(t)) {
      const s = v.num("Seats");
      if (!(s >= 2 && s <= 12)) return "Seats is from 2 to 12.";
      if (t === FURNITURE_ROUND) {
        const max = roundMax(w);
        if (s > max) return `A round table ${Math.round(w)} mm across takes at most ${max} chairs.`;
      } else {
        const { perSide, head } = seatCounts(s);
        if (w < FURNITURE_CHAIR_W * perSide) return "The table is too short for that many chairs along its sides.";
        if (d < FURNITURE_CHAIR_W * head) return "The table is too narrow for that many chairs at its ends.";
      }
    }
    if (t === "Sofa" || t === "Armchair") {
      if (w - 360 < 200) return "The sofa is too narrow for its arms.";
      if (d - 200 < 300) return "The sofa is too shallow for its back.";
    }
    if (t === "Corner Sofa") {
      if (w < 1800) return "A corner sofa is at least 1800 mm wide.";
      if (d < 1500) return "A corner sofa's return is at least 600 mm long: make it at least 1500 mm deep.";
    }
    if (t === "Bunk Bed" && h < 1200) return "A bunk bed is at least 1200 mm high.";
    if (t.includes("Bed") && h < 250) return "A bed's mattress top is at least 250 mm up.";
    return null;
  },
  build(v, ctx): Built {
    startBuildingWasm();
    const input = inputOf(v, ctx.scale);
    const g = furnitureGeometry(input);
    const { w, d, h } = furnitureSizes(input.type, input.width, input.depth, input.height);
    return {
      plan: g.plan,
      solids: g.parts,
      data: { Size: `${ctx.len(w)} × ${ctx.len(d)} × ${ctx.len(h)}` },
    };
  },
};

registerBuilding(furniture);
