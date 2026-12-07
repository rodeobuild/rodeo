// Column: a post, pillar or classical order standing on its foot. Rectangular, round, a steel
// I-section, a hollow steel box, or Classical (a shaft that tapers to 85% of its foot on a round base
// and under a capital, on a square plinth). Its origin is the centre of the column at its foot.

import type { Pt, RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, integer, length, material, text, type BuildingKind, type Values } from "../kind.ts";
import { arcPoints, boundsOf, box, circleRing, cylinder, planDashes, planLine, planPoly, planText, prism, pt, rectRing, ringArea, volume, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";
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

/** The outline of a steel I-section, counter-clockwise: flanges of width `w`, the web `tw` thick. */
function iRing(w: number, d: number, tf: number, tw: number): Pt[] {
  const [hw, hd, hv] = [w / 2, d / 2, tw / 2];
  return [
    pt(-hw, -hd), pt(hw, -hd), pt(hw, -hd + tf), pt(hv, -hd + tf),
    pt(hv, hd - tf), pt(hw, hd - tf), pt(hw, hd), pt(-hw, hd),
    pt(-hw, hd - tf), pt(-hv, hd - tf), pt(-hv, -hd + tf), pt(-hw, -hd + tf),
  ];
}

/** The solid between two rings of the same corners, one at each height: a tapering shaft. */
function loft(bottom: readonly Pt[], top: readonly Pt[], z0: number, z1: number): Face[] {
  const faces: Face[] = [];
  const n = bottom.length;
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n;
    faces.push([bottom[k].x, bottom[k].y, z0, bottom[m].x, bottom[m].y, z0, top[m].x, top[m].y, z1, top[k].x, top[k].y, z1]);
  }
  faces.push(top.flatMap((p) => [p.x, p.y, z1]), [...bottom].reverse().flatMap((p) => [p.x, p.y, z0]));
  return faces;
}

export const column: BuildingKind = {
  name: "Rodeo Column",
  label: "Column",
  blurb: "A column or pillar in rectangular, round, steel or classical form, with an optional base and capital",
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
    const shape = v.text("Shape");
    const b = v.num("Bottom");
    const H = v.num("Height");
    const mat = v.text("Material");
    const tint = materialOf(mat).color;
    const n = Math.round(v.num("Sides"));
    const origin = pt(0, 0);
    const solids: SolidPart[] = [];
    const plan: PlanItem[] = [];
    const part = (role: string, faces: Face[]): void => {
      if (faces.length) solids.push({ role, material: mat, faces });
    };
    // a dashed outline (its points closed by the caller): what is wider than the shaft
    const dashed = (points: readonly Pt[]): PlanItem => planDashes(points, 3 * ctx.scale, 1.5 * ctx.scale, { weight: 0.18 });
    const sectionInk = { weight: 0.35, fill: tint, opacity: 0.25 };
    let area: number;

    if (shape === CLASSICAL) {
      const d = v.num("Diameter");
      const plinthTop = b + 0.4 * d;
      const baseMid = plinthTop + 0.15 * d;
      const shaft0 = baseMid + 0.15 * d;
      const cap0 = b + H - 0.22 * d;
      const echinusTop = cap0 + 0.12 * d;
      const plinthSide = 1.6 * d;
      const abacus = 1.35 * d;
      part("Plinth", box(-plinthSide / 2, -plinthSide / 2, b, plinthSide / 2, plinthSide / 2, plinthTop));
      part("Base", [...cylinder(origin, 0.65 * d, plinthTop, baseMid, n), ...cylinder(origin, 0.575 * d, baseMid, shaft0, n)]);
      part("Shaft", loft(circleRing(origin, d / 2, n), circleRing(origin, 0.425 * d, n), shaft0, cap0));
      part("Capital", [...cylinder(origin, 0.575 * d, cap0, echinusTop, n), ...box(-abacus / 2, -abacus / 2, echinusTop, abacus / 2, abacus / 2, b + H)]);
      // the shaft as it stands 1.2 m up (clamped to the shaft), and what is wider than it dashed
      const cutZ = Math.min(Math.max(b + 1200, shaft0), cap0);
      const t = (cutZ - shaft0) / (cap0 - shaft0);
      plan.push(planPoly(circleRing(origin, (d / 2) * (1 - t) + 0.425 * d * t, n), true, sectionInk));
      plan.push(dashed(arcPoints(origin, 0.65 * d, 0, 360, 48)), dashed(arcPoints(origin, 0.575 * d, 0, 360, 48)));
      const plinthRing = rectRing(-plinthSide / 2, -plinthSide / 2, plinthSide / 2, plinthSide / 2);
      plan.push(dashed([...plinthRing, plinthRing[0]]));
      const abacusRing = rectRing(-abacus / 2, -abacus / 2, abacus / 2, abacus / 2);
      plan.push(dashed([...abacusRing, abacusRing[0]]));
      area = Math.abs(ringArea(circleRing(origin, d / 2, n)));
    } else {
      const W = v.num("Width");
      const D = v.num("Depth");
      const d = v.num("Diameter");
      const web = v.num("Web");
      const flange = v.num("Flange");
      const bH = baseOn(v) ? v.num("BaseHeight") : 0;
      const bs = v.num("BaseSize");
      const cH = capOn(v) ? v.num("CapHeight") : 0;
      const cs = v.num("CapSize");
      const shaft0 = b + bH;
      const shaft1 = b + H - cH;
      let outline: Pt[];
      let hole: Pt[] | null = null;
      let extent: number;
      if (shape === ROUND) {
        outline = circleRing(origin, d / 2, n);
        extent = d;
      } else if (shape === ISEC) {
        outline = iRing(W, D, flange, web);
        extent = Math.max(W, D);
      } else {
        outline = rectRing(-W / 2, -D / 2, W / 2, D / 2);
        if (shape === BOX) hole = rectRing(-W / 2 + web, -D / 2 + web, W / 2 - web, D / 2 - web);
        extent = Math.max(W, D);
      }
      if (bH > 0) part("Plinth", box(-bs / 2, -bs / 2, b, bs / 2, bs / 2, shaft0));
      part("Shaft", prism(outline, shaft0, shaft1, hole ? [hole] : []));
      if (cH > 0) part("Capital", box(-cs / 2, -cs / 2, shaft1, cs / 2, cs / 2, b + H));
      plan.push(planPoly(outline, true, sectionInk));
      if (hole) plan.push(planPoly(hole, true, { weight: 0.35, fill: "#ffffff", opacity: 1 }));
      if (bH > 0 && bs > extent) {
        const ring = rectRing(-bs / 2, -bs / 2, bs / 2, bs / 2);
        plan.push(dashed([...ring, ring[0]]));
      }
      if (cH > 0 && cs > extent) {
        const ring = rectRing(-cs / 2, -cs / 2, cs / 2, cs / 2);
        plan.push(dashed([...ring, ring[0]]));
      }
      area = Math.abs(ringArea(outline)) - (hole ? Math.abs(ringArea(hole)) : 0);
    }

    // the centre cross
    plan.push(planLine(pt(-2 * ctx.scale, 0), pt(2 * ctx.scale, 0), { weight: 0.13 }), planLine(pt(0, -2 * ctx.scale), pt(0, 2 * ctx.scale), { weight: 0.13 }));
    const mark = v.text("Mark").trim();
    const bb = boundsOf(solids.flatMap((p) => p.faces));
    if (mark && bb) plan.push(planText(pt(bb.max[0] + 2.5 * ctx.scale, 0), mark, 2.5 * ctx.scale, { align: "left" }));

    const volumeMm3 = solids.reduce((sum, p) => sum + volume(p.faces), 0);
    return { plan, solids, data: { Area: ctx.area(area), Volume: ctx.volume(volumeMm3) } };
  },
};

registerBuilding(column);
