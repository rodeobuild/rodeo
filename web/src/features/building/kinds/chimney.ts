// Chimney: a masonry stack with one to four flues side by side, a cap (corbelled courses, a flat
// concrete slab or none), clay pots on the flues, optional lead-coloured flashing where a roof meets it,
// and an optional fireplace recessed into its front. The origin is the centre of the stack at its foot;
// the stack runs along x (its width) and y (its depth), and z up.

import type { Pt } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, integer, length, material, number, text, type BuildingKind, type BuildContext, type Values } from "../kind.ts";
import { box, circleRing, planDashes, planPoly, planText, pt, prism, rectRing, slopedPrism, volume, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";
import { materialOf } from "../materials.ts";

const CORBEL = "Corbelled";
const FLAT = "Flat Slab";
const NONE = "None";
const ROUND = "Round";
const SQUARE = "Square";
const TOP_HOLLOW = 600; // the top of the stack, hollow down each flue
const FLUE_WALL = 115; // between flues and at each end of the stack
const COURSE = 75; // a corbelled course, and the flat slab, high
const CORBEL_OUT = 40; // each course steps out this far
const SLAB_OUT = 50;
const POT_OUT_FOOT = 125; // a pot's outside, half its width, at the foot and at the top
const POT_OUT_TOP = 100;
const POT_WALL = 20;
const POT_SIDES = 16;
const RECESS = 350; // the fireplace opening, into the front
const HEARTH = { w: 1100, d: 450, t: 100 };
const LINTEL = 100;
const FLASH_HIGH = 150;
const FLASH_PROUD = 3;

const flashingOn = (v: Values): boolean => v.bool("Flashing");
const fireOn = (v: Values): boolean => v.bool("Fireplace");
const potsOn = (v: Values): boolean => v.text("Pots") !== NONE;

/** The centres of the flues, side by side along x, each in its own bay of the stack's width. */
function flueCentres(W: number, flues: number): Pt[] {
  const pitch = W / flues;
  return Array.from({ length: flues }, (_, i) => pt(-W / 2 + pitch * (i + 0.5), 0));
}

/** The stack's outline in plan, with the fireplace's recess cut into its front when it has one. */
function stackOutline(W: number, D: number, recess: { w: number } | null): Pt[] {
  if (!recess) return rectRing(-W / 2, -D / 2, W / 2, D / 2);
  const hw = recess.w / 2;
  return [pt(-W / 2, -D / 2), pt(-hw, -D / 2), pt(-hw, -D / 2 + RECESS), pt(hw, -D / 2 + RECESS), pt(hw, -D / 2), pt(W / 2, -D / 2), pt(W / 2, D / 2), pt(-W / 2, D / 2)];
}

/** A flue's square opening. */
const flueRing = (c: Pt, size: number): Pt[] => rectRing(c.x - size / 2, c.y - size / 2, c.x + size / 2, c.y + size / 2);

/** A pot's ring at a level: round (16 sides) or square, `half` out from its centre. */
const potRing = (c: Pt, shape: string, half: number): Pt[] => (shape === ROUND ? circleRing(c, half, POT_SIDES) : rectRing(c.x - half, c.y - half, c.x + half, c.y + half));

/**
 * A pot: a hollow tapering tube from z0 up to z1, outside `POT_OUT_FOOT` at the foot and `POT_OUT_TOP`
 * at the top, `POT_WALL` thick, open at both ends. Its walls and its two annular ends, faces out.
 */
function potFaces(c: Pt, shape: string, z0: number, z1: number): Face[] {
  const o0 = potRing(c, shape, POT_OUT_FOOT);
  const o1 = potRing(c, shape, POT_OUT_TOP);
  const i0 = potRing(c, shape, POT_OUT_FOOT - POT_WALL);
  const i1 = potRing(c, shape, POT_OUT_TOP - POT_WALL);
  const n = o0.length;
  const f = (p: Pt, z: number): number[] => [p.x, p.y, z];
  const faces: Face[] = [];
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n;
    faces.push([...f(o0[k], z0), ...f(o0[m], z0), ...f(o1[m], z1), ...f(o1[k], z1)]); // outside
    faces.push([...f(i0[m], z0), ...f(i0[k], z0), ...f(i1[k], z1), ...f(i1[m], z1)]); // bore, facing in
    faces.push([...f(o1[k], z1), ...f(o1[m], z1), ...f(i1[m], z1), ...f(i1[k], z1)]); // top end
    faces.push([...f(o0[k], z0), ...f(i0[k], z0), ...f(i0[m], z0), ...f(o0[m], z0)]); // foot end
  }
  return faces;
}

export const chimney: BuildingKind = {
  name: "Rodeo Chimney",
  label: "Chimney",
  blurb: "A masonry chimney with flues, a cap, clay pots, lead flashing and a fireplace",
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
    if (flues * (fs + FLUE_WALL) + FLUE_WALL > W) return "The flues don't fit across the stack: each needs its size and a 115 mm wall, and the stack needs one more wall.";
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
    const W = v.num("Width");
    const D = v.num("Depth");
    const H = v.num("Height");
    const B = v.num("Bottom");
    const fs = v.num("FlueSize");
    const flues = Math.max(1, Math.round(v.num("Flues")));
    const mat = v.text("Material");
    const capMat = v.text("CapMat");
    const cap = v.text("Cap");
    const pots = v.text("Pots");
    const fire = v.bool("Fireplace");
    const ow = fire ? v.num("OpeningWidth") : 0;
    const oh = fire ? v.num("OpeningHeight") : 0;
    const tint = materialOf(mat).color;

    const solids: SolidPart[] = [];
    const part = (role: string, material: string, faces: Face[]): void => {
      if (faces.length) solids.push({ role, material, faces });
    };
    const centres = flueCentres(W, flues);
    const holes = centres.map((c) => flueRing(c, fs));
    const full = rectRing(-W / 2, -D / 2, W / 2, D / 2);
    const outline = stackOutline(W, D, fire ? { w: ow } : null);
    const topAt = B + H;
    const hollowAt = topAt - TOP_HOLLOW;

    // the body: the front recess (if any) up to the opening's head, a lintel over it, then the full stack
    if (fire) {
      part("Stack", mat, prism(outline, B, B + oh));
      part("Lintel", mat, prism(full, B + oh, B + oh + LINTEL));
      part("Stack", mat, prism(full, B + oh + LINTEL, hollowAt));
    } else {
      part("Stack", mat, prism(full, B, hollowAt));
    }
    // the top, hollow down each flue; under a flat slab it stops short of the slab
    const tubeTop = cap === FLAT ? topAt - COURSE : topAt;
    part("Stack", mat, prism(full, hollowAt, tubeTop, holes));

    // the cap
    if (cap === CORBEL) {
      const c1 = CORBEL_OUT;
      const c2 = 2 * CORBEL_OUT;
      part("Corbel", capMat, [
        ...prism(rectRing(-W / 2 - c1, -D / 2 - c1, W / 2 + c1, D / 2 + c1), topAt - 2 * COURSE, topAt - COURSE, [full]),
        ...prism(rectRing(-W / 2 - c2, -D / 2 - c2, W / 2 + c2, D / 2 + c2), topAt - COURSE, topAt, [full]),
      ]);
    } else if (cap === FLAT) {
      part("Slab", capMat, prism(rectRing(-W / 2 - SLAB_OUT, -D / 2 - SLAB_OUT, W / 2 + SLAB_OUT, D / 2 + SLAB_OUT), topAt - COURSE, topAt, holes));
    }

    // the pots, one to each flue, standing on the cap
    if (pots !== NONE) {
      const ph = v.num("PotHeight");
      for (const c of centres) part("Pot", "Terracotta Tile", potFaces(c, pots, topAt, topAt + ph));
    }

    // lead flashing: four plates proud of the faces, following a roof that slopes along x and meets the stack
    if (v.bool("Flashing")) {
      const slope = Math.tan((v.num("RoofPitch") * Math.PI) / 180);
      const roofAt = (x: number): number => B + v.num("RoofAt") + slope * x;
      const up = (p: Pt): number => roofAt(p.x);
      const top = (p: Pt): number => roofAt(p.x) + FLASH_HIGH;
      const pr = FLASH_PROUD;
      const plates = [
        rectRing(-W / 2 - pr, -D / 2 - pr, W / 2 + pr, -D / 2),
        rectRing(-W / 2 - pr, D / 2, W / 2 + pr, D / 2 + pr),
        rectRing(-W / 2 - pr, -D / 2, -W / 2, D / 2),
        rectRing(W / 2, -D / 2, W / 2 + pr, D / 2),
      ];
      part("Flashing", "Zinc", plates.flatMap((r) => slopedPrism(r, up, top)));
    }

    // the fireplace's hearth, a stone slab in front of the opening
    if (fire) part("Hearth", "Stone", box(-HEARTH.w / 2, -D / 2 - HEARTH.d, B, HEARTH.w / 2, -D / 2, B + HEARTH.t));

    // the plan: the stack's outline cut heavy, each flue as an inner square, the hearth and opening light
    const plan: PlanItem[] = [];
    plan.push(planPoly(outline, true, { weight: 0.35, fill: tint, opacity: 0.2 }));
    for (const h of holes) plan.push(planPoly(h, true, { weight: 0.18 }));
    if (fire) {
      const hw = ow / 2;
      plan.push(planDashes([pt(-hw, -D / 2 + RECESS), pt(hw, -D / 2 + RECESS)], 3 * ctx.scale, 1.5 * ctx.scale, { weight: 0.13 }));
      const hr = rectRing(-HEARTH.w / 2, -D / 2 - HEARTH.d, HEARTH.w / 2, -D / 2);
      plan.push(planDashes([...hr, hr[0]], 3 * ctx.scale, 1.5 * ctx.scale, { weight: 0.13 }));
    }
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(pt(W / 2 + 2.5 * ctx.scale, 0), mark, 2.5 * ctx.scale, { align: "left" }));

    const total = solids.reduce((sum, p) => sum + volume(p.faces), 0);
    return { plan, solids, data: { Volume: ctx.volume(total) } };
  },
};

registerBuilding(chimney);
