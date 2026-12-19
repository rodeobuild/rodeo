// Spiral Stair: a round stair up one column. Each step is a wedge tread on the column, with a riser
// plate under its front edge when the risers are closed, a helical handrail on the outer edge with
// a spindle under it on every tread, and a level rail round a top landing. The origin is the column's
// centre; the first riser's edge lies along +x and the stair turns counter-clockwise going up unless
// Clockwise is on (then the whole object is mirrored in x). The solids and the plan are built by
// @rodeo.build/building/spiralStairShapes (building.wasm's op 2901 when in use).

import { registerBuilding } from "../engine.ts";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { bool, info, integer, length, material, number, text, type BuildingKind, type Values } from "../kind.ts";
import { planText, type Built, type SolidPart } from "../kit.ts";
import { SPIRAL_MAX_RISERS, SPIRAL_RISERS_REFUSAL, spiralStairGeometry, type SpiralPart } from "@rodeo.build/building/spiralStairShapes";

const RISER_RULE = 220;
const GOING_RULE = 145;
const WIDTH_RULE = 600;

/** the stair's derived numbers, all in mm and degrees */
function geometry(v: Values) {
  const R = v.num("Diameter") / 2;
  const colR = v.num("ColumnDia") / 2;
  const H = v.num("Height");
  const n = Math.max(1, Math.ceil(H / v.num("RiserMax") - 1e-9));
  const rh = H / n;
  const TA = v.num("TreadAngle");
  const RR = v.num("RailHeight");
  const RS = R - Math.max(30, v.num("RailSize") / 2 + 8); // the spindles' and the rail's centre
  const landing = v.bool("Landing");
  const aN = (n - 1) * TA; // the front edge of the top step
  const turnEnd = aN + (landing ? 90 : TA);
  const rw = (2 / 3) * R; // the walking line
  const going = rw * ((TA * Math.PI) / 180);
  const clear = RS - v.num("RailSize") / 2 - colR;
  return { R, colR, H, n, rh, TA, RR, RS, landing, aN, turnEnd, rw, going, clear };
}

export const spiralStair: BuildingKind = {
  name: "Rodeo Spiral Stair",
  label: "Spiral Stair",
  blurb: "A round stair up one column, with a helical handrail",
  place: "point",
  fields: [
    text("Mark", "Mark"),
    length("Diameter", "Diameter", 1800, { group: "Size" }),
    length("Height", "Height", 2700, { group: "Size" }),
    length("RiserMax", "Maximum Riser", 200, { group: "Steps" }),
    number("TreadAngle", "Tread Angle", 30, { group: "Steps" }),
    bool("Clockwise", "Clockwise", false, { group: "Steps" }),
    bool("OpenRisers", "Open Risers", true, { group: "Steps" }),
    length("TreadThk", "Tread Thickness", 40, { group: "Steps" }),
    bool("Landing", "Top Landing", true, { group: "Steps" }),
    length("ColumnDia", "Column Diameter", 120, { group: "Column" }),
    length("RailHeight", "Rail Height", 1000, { group: "Handrails" }),
    length("RailSize", "Rail Size", 42, { group: "Handrails" }),
    integer("SpindlesPerTread", "Spindles per Tread", 2, { group: "Handrails" }),
    length("SpindleSize", "Spindle Size", 16, { group: "Handrails", when: (v) => v.num("SpindlesPerTread") > 0 }),
    material("TreadMat", "Tread Material", "Oak"),
    material("ColumnMat", "Column Material", "Steel"),
    material("RailMat", "Rail Material", "Steel"),
    bool("ShowArrow", "Show Arrow", true, { group: "Plan" }),
    length("CutHeight", "Cut Height", 1200, { group: "Plan" }),
    info("Risers", "Risers", { group: "Worked Out" }),
    info("RiserHeight", "Riser Height", { group: "Worked Out" }),
    info("Going", "Going", { group: "Worked Out" }),
    info("Pitch", "Pitch", { group: "Worked Out" }),
    info("Turn", "Turn", { group: "Worked Out" }),
    info("Rule", "Rule", { group: "Worked Out" }),
  ],
  problem(v) {
    if (v.num("Diameter") < 900) return "A spiral stair's diameter is at least 900 mm.";
    const TA = v.num("TreadAngle");
    if (TA < 15 || TA > 60) return "Each tread turns between 15° and 60°.";
    if (v.num("ColumnDia") >= v.num("Diameter") / 2) return "The column must be narrower than half the diameter.";
    if (v.num("Height") <= 0) return "The height must be more than 0.";
    if (v.num("RiserMax") <= 0) return "The maximum riser must be more than 0.";
    const g = geometry(v);
    if (g.n < 2) return "The height is within one riser: the stair needs a larger height or a smaller maximum riser.";
    if (g.n > SPIRAL_MAX_RISERS) return SPIRAL_RISERS_REFUSAL;
    if (g.clear <= 0) return "The handrail would run into the column.";
    return null;
  },
  build(v, ctx): Built {
    startBuildingWasm();
    const g = geometry(v);
    const cw = v.bool("Clockwise");
    const treadMat = v.text("TreadMat");
    const railMat = v.text("RailMat");
    const geo = spiralStairGeometry({
      R: g.R,
      colR: g.colR,
      H: g.H,
      n: g.n,
      rh: g.rh,
      TA: g.TA,
      RR: g.RR,
      RS: g.RS,
      aN: g.aN,
      turnEnd: g.turnEnd,
      rw: g.rw,
      landing: g.landing,
      clockwise: cw,
      openRisers: v.bool("OpenRisers"),
      treadThk: v.num("TreadThk"),
      spindles: Math.max(0, Math.round(v.num("SpindlesPerTread"))),
      spindleSize: v.num("SpindleSize"),
      railSize: v.num("RailSize"),
      cutHeight: v.num("CutHeight"),
      showArrow: v.bool("ShowArrow"),
      scale: ctx.scale,
    });
    const materials: Record<SpiralPart, string> = {
      Column: v.text("ColumnMat"),
      Tread: treadMat,
      Landing: treadMat,
      Riser: treadMat,
      Handrail: railMat,
      Spindle: railMat,
      Bracket: railMat,
    };
    const solids: SolidPart[] = geo.parts.map((p) => ({ role: p.part, material: materials[p.part], faces: p.faces }));

    const plan = [...geo.plan];
    if (geo.upAt) plan.push(planText(geo.upAt, "UP", 2.5 * ctx.scale));
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(cw ? { x: 0, y: g.R + 200 } : { x: 0, y: -(g.R + 200) }, mark, 2.5 * ctx.scale));

    // ---- worked-out values and the rule ----
    const pitch = (Math.atan2(g.rh, g.going) * 180) / Math.PI;
    const issues: string[] = [];
    if (g.rh > RISER_RULE) issues.push(`a riser over ${RISER_RULE} mm`);
    if (g.going < GOING_RULE) issues.push(`a going on the walking line under ${GOING_RULE} mm`);
    if (g.clear < WIDTH_RULE) issues.push(`a clear width between column and rail under ${WIDTH_RULE} mm`);
    const rule = issues.length ? `Fails the usual spiral stair rules: ${issues.join(", ")}.` : "Meets the usual spiral stair rules";

    return {
      plan,
      solids,
      data: {
        Risers: String(g.n),
        RiserHeight: ctx.len(g.rh),
        Going: ctx.len(g.going),
        Pitch: `${pitch.toFixed(1)}°`,
        Turn: `${Math.round(g.aN)}°`,
        Rule: rule,
      },
    };
  },
};

registerBuilding(spiralStair);
