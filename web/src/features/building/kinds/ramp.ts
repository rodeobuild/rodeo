// Ramp: a sloping slab from a level foot to a level top, with optional level landings at either end,
// kerbs along both sides and handrails on posts. The origin is the middle of the ramp's foot (the
// walking surface at the foot is z = 0); it rises along +x. The sloping part runs from x = 0 to
// x = Length, the top landing (if any) from Length to Length + LandingTop, the bottom one from
// -LandingBottom to 0. Z = 0 is the ground the ramp stands on.

import type { RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, info, length, material, text, type BuildingKind, type Gesture, type Values } from "../kind.ts";
import { bar, box, planArrow, planLine, planPoly, planText, rectRing, slopedPrism, type Built, type Face, type P3, type PlanItem, type SolidPart } from "../kit.ts";

const GENTLEST_RULE = 12; // the run for one of rise, at most, for access
const GENTLE_LONG_FLIGHT = 15; // the run for a rise over 500 mm in one flight
const LONG_FLIGHT_RISE = 500;
const MIN_WIDTH = 900;
const POST = 50;

/** the ramp's derived numbers, in mm and degrees */
function geometry(v: Values) {
  const L = v.num("Length");
  const rise = v.num("Rise");
  const W = v.num("Width");
  const run = rise > 0 ? L / rise : Infinity;
  return { L, rise, W, run, LB: v.num("LandingBottom"), LT: v.num("LandingTop"), kerb: v.num("Kerb"), KW: v.num("KerbWidth") };
}

/** the walking surface's height at `x` (the landings are level) */
const surfaceAt = (g: { L: number; rise: number }, x: number): number => (x <= 0 ? 0 : x >= g.L ? g.rise : (g.rise * x) / g.L);

/** the gradient as the access rules write it: "1:12", one decimal when the run is not whole */
function gradientText(run: number): string {
  if (!Number.isFinite(run)) return "Level";
  return Number.isInteger(run) ? `1:${run}` : `1:${run.toFixed(1)}`;
}

export const ramp: BuildingKind = {
  name: "Rodeo Ramp",
  label: "Ramp",
  blurb: "A sloping ramp with landings, kerbs and handrails",
  place: "linear",
  fields: [
    text("Mark", "Mark"),
    length("Length", "Length", 3600, { group: "Size" }),
    length("Rise", "Rise", 300, { group: "Size" }),
    length("Width", "Width", 1200, { group: "Size" }),
    length("Thickness", "Thickness", 150, { group: "Size" }),
    bool("Solid", "Solid", true, { group: "Size" }),
    length("LandingBottom", "Bottom Landing", 0, { group: "Landings" }),
    length("LandingTop", "Top Landing", 1200, { group: "Landings" }),
    length("Kerb", "Kerb Height", 100, { group: "Kerbs" }),
    length("KerbWidth", "Kerb Width", 100, { group: "Kerbs" }),
    bool("RailLeft", "Left Rail", true, { group: "Handrails" }),
    bool("RailRight", "Right Rail", true, { group: "Handrails" }),
    length("RailHeight", "Rail Height", 900, { group: "Handrails" }),
    length("RailSize", "Rail Size", 45, { group: "Handrails" }),
    length("PostSpacing", "Post Spacing", 1200, { group: "Handrails" }),
    bool("LowRail", "Lower Rail", true, { group: "Handrails" }),
    material("RampMat", "Ramp Material", "Concrete"),
    material("RailMat", "Rail Material", "Stainless Steel"),
    bool("ShowArrow", "Show Arrow", true, { group: "Plan" }),
    info("Gradient", "Gradient", { group: "Worked Out" }),
    info("Slope", "Slope", { group: "Worked Out" }),
    info("Rule", "Rule", { group: "Worked Out" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a drag along the ramp sets its length when it is more than 300 mm
    if (g.kind !== "linear" || g.length <= 300) return {};
    return { Length: Math.round(g.length) };
  },
  problem(v) {
    if (v.num("Rise") < 0) return "A ramp rises, so its rise is 0 or more.";
    if (v.num("Length") < 300) return "The sloping part of a ramp is at least 300 mm long.";
    if (v.num("Width") < 600) return "A ramp is at least 600 mm wide.";
    if (v.num("Rise") > v.num("Length") / 2) return "That rise makes the slope steeper than 1:2.";
    return null;
  },
  build(v, ctx): Built {
    const g = geometry(v);
    const T = v.num("Thickness");
    const solid = v.bool("Solid");
    const rampMat = v.text("RampMat");
    const railMat = v.text("RailMat");
    const hasKerb = g.kerb > 0;
    const x0 = -g.LB;
    const x1 = g.L + g.LT;
    const half = g.W / 2;
    const slopeRing = rectRing(0, -half, g.L, half);

    // ---- solids ----
    const solids: SolidPart[] = [];
    const slope: Face[] = solid
      ? slopedPrism(slopeRing, () => 0, (p) => surfaceAt(g, p.x))
      : slopedPrism(slopeRing, (p) => surfaceAt(g, p.x) - T, (p) => surfaceAt(g, p.x));
    if (slope.length) solids.push({ role: "Ramp", material: rampMat, faces: slope });
    // landings: the bottom one sits on the ground, the top one is filled down to it when Solid
    if (g.LB > 0) solids.push({ role: "Landing", material: rampMat, faces: box(-g.LB, -half, -T, 0, half, 0) });
    if (g.LT > 0) solids.push({ role: "Landing", material: rampMat, faces: solid ? box(g.L, -half, 0, g.L + g.LT, half, g.rise) : box(g.L, -half, g.rise - T, g.L + g.LT, half, g.rise) });
    // kerbs: upstands along both sides of the walking surface
    if (hasKerb) {
      const inner = half - g.KW;
      for (const [a, b] of [[inner, half], [-half, -inner]] as const) {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const kerbSlope = slopedPrism(rectRing(0, lo, g.L, hi), (p) => surfaceAt(g, p.x), (p) => surfaceAt(g, p.x) + g.kerb);
        if (kerbSlope.length) solids.push({ role: "Kerb", material: rampMat, faces: kerbSlope });
        if (g.LB > 0) solids.push({ role: "Kerb", material: rampMat, faces: box(-g.LB, lo, 0, 0, hi, g.kerb) });
        if (g.LT > 0) solids.push({ role: "Kerb", material: rampMat, faces: box(g.L, lo, g.rise, g.L + g.LT, hi, g.rise + g.kerb) });
      }
    }
    // handrails on posts, level over the landings and following the slope, at RailHeight above the surface
    const postY = half - (hasKerb ? g.KW / 2 : 50);
    const base = (x: number): number => surfaceAt(g, x) + (hasKerb ? g.kerb : 0);
    const n = Math.max(1, Math.ceil((x1 - x0) / Math.max(100, v.num("PostSpacing"))));
    const xs = Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n);
    const railCentre = (x: number, h: number): number => surfaceAt(g, x) + h - v.num("RailSize") / 2;
    const rails: { side: number }[] = [];
    if (v.bool("RailLeft")) rails.push({ side: 1 });
    if (v.bool("RailRight")) rails.push({ side: -1 });
    const railBreaks = [x0, 0, g.L, x1].filter((x, i, a) => a.indexOf(x) === i).sort((a, b) => a - b);
    const railPath = (side: number, h: number): P3[] => railBreaks.map((x) => [x, side * postY, railCentre(x, h)] as const);
    const railSize = v.num("RailSize");
    const postFaces: Face[] = [];
    const railFaces: Face[] = [];
    for (const { side } of rails) {
      railFaces.push(...bar(railPath(side, v.num("RailHeight")), railSize, railSize));
      if (v.bool("LowRail") && v.num("RailHeight") > 600 + railSize) railFaces.push(...bar(railPath(side, 600), railSize, railSize));
      for (const x of xs) {
        const b = base(x);
        const top = railCentre(x, v.num("RailHeight")) + railSize / 2;
        if (top > b) postFaces.push(...box(x - POST / 2, side * postY - POST / 2, b, x + POST / 2, side * postY + POST / 2, top));
      }
    }
    if (postFaces.length) solids.push({ role: "Post", material: railMat, faces: postFaces });
    if (railFaces.length) solids.push({ role: "Handrail", material: railMat, faces: railFaces });

    // ---- plan ----
    const plan: PlanItem[] = [];
    plan.push(planPoly([{ x: x0, y: -half }, { x: x1, y: -half }, { x: x1, y: half }, { x: x0, y: half }], true, { weight: 0.18 }));
    if (g.LB > 0) plan.push(planLine({ x: 0, y: -half }, { x: 0, y: half }, { weight: 0.13 }));
    if (g.LT > 0) plan.push(planLine({ x: g.L, y: -half }, { x: g.L, y: half }, { weight: 0.13 }));
    if (hasKerb) {
      const inner = half - g.KW;
      plan.push(planLine({ x: x0, y: inner }, { x: x1, y: inner }, { weight: 0.13 }));
      plan.push(planLine({ x: x0, y: -inner }, { x: x1, y: -inner }, { weight: 0.13 }));
    }
    if (v.bool("ShowArrow") && g.L > 0) {
      const a = { x: g.L * 0.2, y: 0 };
      const b = { x: g.L * 0.8, y: 0 };
      plan.push(...planArrow(a, b, 3 * ctx.scale, { weight: 0.18 }));
      plan.push(planText({ x: g.L / 2, y: -half - 3 * ctx.scale }, `UP  ${gradientText(g.run)}`, 2.5 * ctx.scale));
    }
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText({ x: g.L / 2, y: half + 6 * ctx.scale }, mark, 2.5 * ctx.scale));

    // ---- worked-out values and the rule ----
    const slopeDeg = (Math.atan2(g.rise, g.L) * 180) / Math.PI;
    const issues: string[] = [];
    if (g.run < GENTLEST_RULE) issues.push(`steeper than 1:${GENTLEST_RULE}`);
    if (g.W < MIN_WIDTH) issues.push(`narrower than ${MIN_WIDTH} mm`);
    if (g.rise > LONG_FLIGHT_RISE && g.run < GENTLE_LONG_FLIGHT) issues.push(`a rise over ${LONG_FLIGHT_RISE} mm in one flight without the gradient being 1:${GENTLE_LONG_FLIGHT} or gentler`);
    const rule = issues.length ? `Fails the usual access rules: ${issues.join(", ")}.` : "Meets the usual access rules";

    return {
      plan,
      solids,
      data: {
        Gradient: gradientText(g.run),
        Slope: `${slopeDeg.toFixed(1)}°`,
        Rule: rule,
      },
    };
  },
};

registerBuilding(ramp);
