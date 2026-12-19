// Ramp: a sloping slab from a level foot to a level top, with optional level landings at either end,
// kerbs along both sides and handrails on posts. The origin is the middle of the ramp's foot (the
// walking surface at the foot is z = 0); it rises along +x. The sloping part runs from x = 0 to
// x = Length, the top landing (if any) from Length to Length + LandingTop, the bottom one from
// -LandingBottom to 0. Z = 0 is the ground the ramp stands on. The solids and the plan outline are
// built by @rodeo.build/building/rampShapes (building.wasm's op 3001 when in use).

import type { RecordValue } from "@rodeo.build/vwx";
import { registerBuilding } from "../engine.ts";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { bool, info, length, material, text, type BuildingKind, type Gesture, type Values } from "../kind.ts";
import { planArrow, planText, type Built, type PlanItem, type SolidPart } from "../kit.ts";
import { rampGeometry, type RampPart } from "@rodeo.build/building/rampShapes";

const GENTLEST_RULE = 12; // the run for one of rise, at most, for access
const GENTLE_LONG_FLIGHT = 15; // the run for a rise over 500 mm in one flight
const LONG_FLIGHT_RISE = 500;
const MIN_WIDTH = 900;

/** the ramp's derived numbers, in mm and degrees */
function geometry(v: Values) {
  const L = v.num("Length");
  const rise = v.num("Rise");
  const W = v.num("Width");
  const run = rise > 0 ? L / rise : Infinity;
  return { L, rise, W, run, LB: v.num("LandingBottom"), LT: v.num("LandingTop"), kerb: v.num("Kerb"), KW: v.num("KerbWidth") };
}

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
    startBuildingWasm();
    const g = geometry(v);
    const rampMat = v.text("RampMat");
    const railMat = v.text("RailMat");
    const geo = rampGeometry({
      length: g.L,
      rise: g.rise,
      width: g.W,
      thickness: v.num("Thickness"),
      solid: v.bool("Solid"),
      landingBottom: g.LB,
      landingTop: g.LT,
      kerb: g.kerb,
      kerbWidth: g.KW,
      railLeft: v.bool("RailLeft"),
      railRight: v.bool("RailRight"),
      railHeight: v.num("RailHeight"),
      railSize: v.num("RailSize"),
      postSpacing: v.num("PostSpacing"),
      lowRail: v.bool("LowRail"),
    });
    const materials: Record<RampPart, string> = { Ramp: rampMat, Landing: rampMat, Kerb: rampMat, Post: railMat, Handrail: railMat };
    const solids: SolidPart[] = geo.parts.map((p) => ({ role: p.part, material: materials[p.part], faces: p.faces }));

    const plan: PlanItem[] = [...geo.plan];
    const half = g.W / 2;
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
