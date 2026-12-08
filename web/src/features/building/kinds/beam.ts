// Beam: a timber, glulam, steel, concrete or flitch beam (or a concrete lintel) along a line, sitting on
// a support at each end. The origin is on the beam's centre line in plan at its start; Bottom is its
// underside above the layer; it runs along +x. Slope tilts it: its far end is higher by Length x tan(Slope).

import type { RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, length, material, number, text, type BuildingKind, type BuildContext, type Gesture } from "../kind.ts";
import { planDashes, planLine, planText, pt, rectRing, slopedPrism, volume, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";

const TIMBER = "Timber";
const GLULAM = "Glulam";
const ISEC = "Steel I-Section";
const CHAN = "Steel Channel";
const BOX = "Steel Box";
const CONC = "Concrete";
const LINTEL = "Lintel (Concrete)";
const FLITCH = "Flitch (Timber and Steel)";
const SHAPES = [TIMBER, GLULAM, ISEC, CHAN, BOX, CONC, LINTEL, FLITCH];

const isSteel = (shape: string): boolean => shape === ISEC || shape === CHAN || shape === BOX;
const DENSITY = { timber: 500, glulam: 480, steel: 7850, concrete: 2400 } as const;
const DEFAULT_MATERIALS = ["Softwood Framing", "Oak", "Steel", "Concrete"];

/** The material a shape is made of when the user has not chosen one. */
function materialFor(shape: string): string {
  if (isSteel(shape)) return "Steel";
  if (shape === CONC || shape === LINTEL) return "Concrete";
  if (shape === GLULAM) return "Oak";
  return "Softwood Framing";
}

interface Piece {
  readonly role: string;
  readonly material: string;
  readonly density: number;
  readonly faces: Face[];
}

export const beam: BuildingKind = {
  name: "Rodeo Beam",
  label: "Beam",
  blurb: "A timber, glulam, steel, concrete or flitch beam, or a concrete lintel, sloped if need be",
  place: "linear",
  fields: [
    length("Length", "Length", 4000, { group: "Size" }),
    choice("Shape", "Shape", TIMBER, SHAPES, { group: "Size" }),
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
    const shape = v.text("Shape");
    const L = v.num("Length");
    const W = v.num("Width");
    const D = v.num("Depth");
    const F = v.num("Flange");
    const web = v.num("Web");
    const B = v.num("Bottom");
    const t = Math.tan((v.num("Slope") * Math.PI) / 180);
    const mat = v.text("Material");
    const steel = isSteel(shape);
    const timberDensity = shape === GLULAM ? DENSITY.glulam : DENSITY.timber;
    const pieces: Piece[] = [];

    // a rectangle of the section (y from y0 to y1, z from z0 to z1 above the underside), run the length
    // of the beam; its underside and top follow the slope
    const bar = (y0: number, y1: number, z0: number, z1: number, role: string, material: string, density: number): void => {
      const zb = (x: number): number => B + x * t;
      const faces = slopedPrism(rectRing(0, y0, L, y1), (p) => zb(p.x) + z0, (p) => zb(p.x) + z1);
      if (faces.length) pieces.push({ role, material, density, faces });
    };

    if (shape === ISEC) {
      bar(-W / 2, W / 2, D - F, D, "Flange", mat, DENSITY.steel);
      bar(-W / 2, W / 2, 0, F, "Flange", mat, DENSITY.steel);
      bar(-web / 2, web / 2, F, D - F, "Web", mat, DENSITY.steel);
    } else if (shape === CHAN) {
      // a C facing +y: the web at the back, the flanges reaching forward
      bar(-W / 2, -W / 2 + web, 0, D, "Web", mat, DENSITY.steel);
      bar(-W / 2, W / 2, D - F, D, "Flange", mat, DENSITY.steel);
      bar(-W / 2, W / 2, 0, F, "Flange", mat, DENSITY.steel);
    } else if (shape === BOX) {
      bar(-W / 2, W / 2, 0, web, "Wall", mat, DENSITY.steel);
      bar(-W / 2, W / 2, D - web, D, "Wall", mat, DENSITY.steel);
      bar(-W / 2, -W / 2 + web, web, D - web, "Wall", mat, DENSITY.steel);
      bar(W / 2 - web, W / 2, web, D - web, "Wall", mat, DENSITY.steel);
    } else if (shape === FLITCH) {
      const timber = (W - 10) / 2;
      bar(-W / 2, -W / 2 + timber, 0, D, "Timber", mat, timberDensity);
      bar(W / 2 - timber, W / 2, 0, D, "Timber", mat, timberDensity);
      bar(-5, 5, 0, D, "Steel Plate", "Steel", DENSITY.steel);
    } else {
      const density = shape === GLULAM ? DENSITY.glulam : shape === CONC || shape === LINTEL ? DENSITY.concrete : DENSITY.timber;
      bar(-W / 2, W / 2, 0, D, "Beam", mat, density);
    }

    // end plates on steel: 10 mm, 20 larger than the section all round, just beyond each end
    if (steel && v.bool("EndPlates")) {
      const zb = (x: number): number => B + x * t;
      for (const x0 of [-10, L]) {
        const faces = slopedPrism(rectRing(x0, -W / 2 - 10, x0 + 10, W / 2 + 10), (p) => zb(p.x) - 10, (p) => zb(p.x) + D + 10);
        pieces.push({ role: "End Plate", material: mat, density: DENSITY.steel, faces });
      }
    }

    const solids: SolidPart[] = pieces.map((p) => ({ role: p.role, material: p.material, faces: p.faces }));
    const vols = pieces.map((p) => volume(p.faces));
    const totalVolume = vols.reduce((a, b) => a + b, 0);
    const kg = pieces.reduce((sum, p, i) => sum + (vols[i] / 1e9) * p.density, 0);

    // the plan: the outline dashed (above the cut plane), a centre line, a bearing line at each end, the Mark
    const plan: PlanItem[] = [];
    const outline = rectRing(0, -W / 2, L, W / 2);
    plan.push(planDashes([...outline, outline[0]], 3 * ctx.scale, 1.5 * ctx.scale, { weight: 0.18 }));
    plan.push(planDashes([pt(0, 0), pt(L, 0)], 6 * ctx.scale, 1.5 * ctx.scale, { weight: 0.13 }));
    const bear = v.num("Bearing");
    if (bear > 0 && bear < L / 2) {
      for (const x of [bear, L - bear]) plan.push(planLine(pt(x, -W / 2 - 3 * ctx.scale), pt(x, W / 2 + 3 * ctx.scale), { weight: 0.18 }));
    }
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(pt(L / 2, W / 2 + 3 * ctx.scale), mark, 2.5 * ctx.scale));

    const size = `${Math.round(W)} × ${Math.round(D)}`;
    return {
      plan,
      solids,
      data: { Size: size, Volume: ctx.volume(totalVolume), Weight: `${Math.round(kg)} kg` },
    };
  },
};

registerBuilding(beam);
