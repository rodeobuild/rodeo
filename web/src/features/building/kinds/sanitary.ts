// Sanitary Fixture: a WC, basin, bath, shower tray or enclosure, bidet or urinal, built from simple
// solids that read as the fixture. Its origin is the middle of its back edge at the floor: the wall
// lies along the x axis behind it and the fixture comes forward toward −y. A size left at 0 is the
// usual size for its Type; a typed one is used as it stands. "Handed" says which end the bath's tap
// or the shower's fittings are at.
// The geometry is in @rodeo.build/building (sanitaryShapes.ts, built by building.wasm's op 3601); this
// kind reads its Values, sets the size info and the problems.

import type { RecordValue } from "@rodeo.build/vwx";
import {
  SANITARY_HANDED,
  SANITARY_TYPES,
  SANITARY_USUAL,
  sanitaryGeometry,
  sanitarySizes,
  type SanitaryInput,
} from "@rodeo.build/building/sanitaryShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { choice, hidden, info, length, material, text, type BuildingKind } from "../kind.ts";
import type { Built } from "../kit.ts";

export const sanitary: BuildingKind = {
  name: "Rodeo Sanitary Fixture",
  label: "Sanitary Fixture",
  blurb: "A WC, basin, bath, shower tray or enclosure, bidet or urinal",
  place: "point",
  fields: [
    text("Mark", "Mark"),
    choice("Type", "Type", "WC", SANITARY_TYPES),
    // Height comes first: the shared engine check edits the first length setting, and every length here starts at 0
    length("Height", "Height", 0, { group: "Size" }),
    length("Width", "Width", 0, { group: "Size" }),
    length("Depth", "Depth", 0, { group: "Size" }),
    choice("Handed", "Handed", "Left", ["Left", "Right"], { group: "Size", when: (v) => SANITARY_HANDED.includes(v.text("Type")) }),
    material("Material", "Material", "Ceramic Tile White", { group: "Materials" }),
    material("FittingMat", "Fittings Material", "Stainless Steel", { group: "Materials" }),
    hidden("GlassMat", "Glass"),
    info("Size", "Size", { group: "Totals" }),
  ],
  follow(_v, changed): Record<string, RecordValue> {
    // choosing a Type gives its usual sizes again
    return changed.includes("Type") ? { Width: 0, Depth: 0, Height: 0 } : {};
  },
  problem(v) {
    if (!SANITARY_USUAL[v.text("Type")]) return "Choose a type of fixture.";
    // a typed plan size under 200 is refused; a typed height is taken as it is (a shower tray is 40)
    for (const [name, label] of [
      ["Width", "Width"],
      ["Depth", "Depth"],
    ] as const) {
      const typed = v.num(name);
      if (typed > 0 && typed < 200) return `${label} is at least 200 mm.`;
    }
    return null;
  },
  build(v, ctx): Built {
    startBuildingWasm();
    const input: SanitaryInput = {
      type: v.text("Type"),
      width: v.num("Width"),
      depth: v.num("Depth"),
      height: v.num("Height"),
      left: v.text("Handed") !== "Right",
      body: v.text("Material"),
      fit: v.text("FittingMat"),
      glass: v.text("GlassMat") || "Glass",
      mark: v.text("Mark"),
      scale: ctx.scale,
    };
    const g = sanitaryGeometry(input);
    const { w, d } = sanitarySizes(input.type, input.width, input.depth, input.height);
    return { plan: g.plan, solids: g.solids, data: { Size: `${ctx.len(w)} × ${ctx.len(d)}` } };
  },
};

registerBuilding(sanitary);
