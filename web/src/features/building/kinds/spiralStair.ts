// Spiral Stair: a round stair up one column. Each step is a wedge tread on the column, with a riser
// plate under its front edge when the risers are closed, a helical handrail on the outer edge with
// a spindle under it on every tread, and a level rail round a top landing. The origin is the column's
// centre; the first riser's edge lies along +x and the stair turns counter-clockwise going up unless
// Clockwise is on (then the whole object is mirrored in x).

import type { Pt } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, info, integer, length, material, number, text, type BuildingKind, type Values } from "../kind.ts";
import { arcPoints, circleRing, cylinder, mirroredY, planDashes, planLine, planPoly, planText, prism, rectRing, roundBar, type Built, type Face, type P3, type PlanItem, type SolidPart } from "../kit.ts";

/** degrees each tread runs on past the next one's front edge */
const OVERLAP = 3;
const RISER_RULE = 220;
const GOING_RULE = 145;
const WIDTH_RULE = 600;

/** a point `r` from the centre at `deg` degrees counter-clockwise */
const at = (r: number, deg: number): Pt => {
  const t = (deg * Math.PI) / 180;
  return { x: r * Math.cos(t), y: r * Math.sin(t) };
};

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
type Geo = ReturnType<typeof geometry>;

/** the top of the stair's handrail at `deg` (counter-clockwise), level once past the top step */
const railZ = (g: Geo, deg: number): number => (deg >= g.aN ? g.H + g.RR : g.rh * (deg / g.TA + 1) + g.RR);

/** a wedge from the column out to the outer diameter, `a0` to `a1` degrees (convex, so it caps flat) */
const sector = (g: Geo, a0: number, a1: number): Pt[] => [
  ...arcPoints({ x: 0, y: 0 }, g.R, a0, a1, Math.max(4, Math.ceil((a1 - a0) / 5))),
  at(g.colR, a1),
  at(g.colR, a0),
];

/** a radial plate at `deg`, `thick` across, from radius `r0` to `r1`, between `z0` and `z1` */
function radialBar(deg: number, r0: number, r1: number, thick: number, z0: number, z1: number): Face[] {
  const u = at(1, deg);
  const s = { x: -u.y, y: u.x };
  const h = thick / 2;
  const p = (r: number, o: number): Pt => ({ x: u.x * r + s.x * o, y: u.y * r + s.y * o });
  return prism([p(r0, h), p(r1, h), p(r1, -h), p(r0, -h)], z0, z1);
}

/** a thin radial plate, 6 mm, at `deg`, from the column to the outside, between `z0` and `z1` */
function plate(g: Geo, deg: number, z0: number, z1: number): Face[] {
  return radialBar(deg, g.colR, g.R, 6, z0, z1);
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
    if (g.clear <= 0) return "The handrail would run into the column.";
    return null;
  },
  build(v, ctx): Built {
    const g = geometry(v);
    const cw = v.bool("Clockwise");
    const mp = (p: Pt): Pt => (cw ? { x: p.x, y: -p.y } : p);
    const c0: Pt = { x: 0, y: 0 };
    const TT = v.num("TreadThk");
    const sp = Math.max(0, Math.round(v.num("SpindlesPerTread")));
    const SS = v.num("SpindleSize");
    const railR = v.num("RailSize") / 2;
    const topOf = (k: number): number => k * g.rh;
    const cut = v.num("CutHeight");
    const dashOn = 3 * ctx.scale;
    const dashOff = 1.5 * ctx.scale;
    // wedge treads: steps 1 .. n-1 (plus the top landing, or a last tread as step n when there is no landing)
    const wedges = g.landing ? g.n - 1 : g.n;
    const treadMat = v.text("TreadMat");
    const railMat = v.text("RailMat");

    // ---- solids, counter-clockwise; mirrored at the end for Clockwise ----
    const solids: SolidPart[] = [];
    solids.push({ role: "Column", material: v.text("ColumnMat"), faces: cylinder(c0, g.colR, 0, g.H + g.RR, 24) });
    for (let k = 1; k <= wedges; k++) {
      const a0 = (k - 1) * g.TA;
      solids.push({ role: "Tread", material: treadMat, faces: prism(sector(g, a0, a0 + g.TA + OVERLAP), topOf(k) - TT, topOf(k)) });
    }
    if (g.landing) {
      solids.push({ role: "Landing", material: treadMat, faces: prism(sector(g, g.aN, g.aN + 90), g.H - TT, g.H) });
    }
    if (!v.bool("OpenRisers")) {
      const faces: Face[] = [];
      for (let k = 1; k <= g.n; k++) {
        const z0 = (k - 1) * g.rh;
        const z1 = topOf(k) - TT;
        if (z1 > z0) faces.push(...plate(g, (k - 1) * g.TA, z0, z1));
      }
      if (faces.length) solids.push({ role: "Riser", material: treadMat, faces });
    }
    // the handrail: a helix on the outer edge, sampled every 5 degrees and at the level top
    const steps = Math.max(2, Math.ceil(g.turnEnd / 5));
    const path: P3[] = Array.from({ length: steps + 1 }, (_, i) => {
      const deg = (i / steps) * g.turnEnd;
      const p = at(g.RS, deg);
      return [p.x, p.y, railZ(g, deg)] as const;
    });
    solids.push({ role: "Handrail", material: railMat, faces: roundBar(path, v.num("RailSize") / 2, 10) });
    if (sp > 0) {
      const faces: Face[] = [];
      for (let k = 1; k <= wedges; k++) {
        for (let j = 0; j < sp; j++) {
          const deg = (k - 1) * g.TA + (g.TA * (j + 1)) / (sp + 1);
          const p = at(g.RS, deg);
          const z0 = topOf(k);
          const z1 = railZ(g, deg);
          if (z1 > z0) faces.push(...prism(rectRing(p.x - SS / 2, p.y - SS / 2, p.x + SS / 2, p.y + SS / 2), z0, z1));
        }
      }
      if (faces.length) solids.push({ role: "Spindle", material: railMat, faces });
    } else {
      // with no spindles the handrail is carried on brackets out from the column, one per tread
      const faces: Face[] = [];
      for (let k = 1; k <= wedges; k++) {
        const deg = (k - 1) * g.TA + g.TA / 2;
        const zr = railZ(g, deg);
        // from the column to the rail's centre: its underside, 30 mm deep, up into the rail
        faces.push(...radialBar(deg, g.colR, g.RS, 30, zr - railR, zr - railR + 30));
      }
      if (faces.length) solids.push({ role: "Bracket", material: railMat, faces });
    }
    const finalSolids = cw ? solids.map((p) => ({ ...p, faces: mirroredY(p.faces) })) : solids;

    // ---- plan, in the same counter-clockwise frame, mirrored for Clockwise ----
    const plan: PlanItem[] = [];
    plan.push(planPoly(circleRing(c0, g.colR, 24).map(mp), true, { weight: 0.35, fill: "#d6d9dc" }));
    // each step's front edge as a radial line, and its outer edge as an arc, dashed above the cut
    for (let k = 1; k <= g.n; k++) {
      const deg = (k - 1) * g.TA;
      const above = topOf(k) > cut;
      const pts = [mp(at(g.colR, deg)), mp(at(g.R, deg))];
      plan.push(above ? planDashes(pts, dashOn, dashOff, { weight: 0.18 }) : planLine(pts[0], pts[1], { weight: 0.18 }));
      const isLanding = k === g.n && g.landing;
      const a1 = isLanding ? g.aN + 90 : deg + g.TA;
      const edge = arcPoints(c0, g.R, deg, a1, Math.max(4, Math.ceil((a1 - deg) / 3))).map(mp);
      plan.push(above ? planDashes(edge, dashOn, dashOff, { weight: 0.18 }) : planPoly(edge, false, { weight: 0.18 }));
    }
    const endEdge = [mp(at(g.colR, g.turnEnd)), mp(at(g.R, g.turnEnd))];
    plan.push(g.H > cut ? planDashes(endEdge, dashOn, dashOff, { weight: 0.18 }) : planLine(endEdge[0], endEdge[1], { weight: 0.18 }));
    // the arrow up the walking line, with UP at its foot
    if (v.bool("ShowArrow")) {
      const s0 = 0.5 * g.TA;
      const s1 = s0 + 2 * g.TA;
      const headLen = 3 * ctx.scale;
      const headHalf = 1.2 * ctx.scale;
      const headDeg = (headLen / g.rw) * (180 / Math.PI);
      const shaft = arcPoints(c0, g.rw, s0, s1 - headDeg, 16).map(mp);
      const tip = mp(at(g.rw, s1));
      const base = at(g.rw, s1 - headDeg);
      const radial = at(1, s1 - headDeg);
      plan.push(planPoly(shaft, false, { weight: 0.25 }));
      plan.push(planPoly([tip, mp({ x: base.x + radial.x * headHalf, y: base.y + radial.y * headHalf }), mp({ x: base.x - radial.x * headHalf, y: base.y - radial.y * headHalf })], true, { pen: "#000000", weight: 0.18, fill: "#000000" }));
      // UP sits just outside the walking line, at the foot
      plan.push(planText(mp(at(g.rw + 0.25 * g.R, s0)), "UP", 2.5 * ctx.scale));
    }
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(mp({ x: 0, y: -(g.R + 200) }), mark, 2.5 * ctx.scale));

    // ---- worked-out values and the rule ----
    const pitch = (Math.atan2(g.rh, g.going) * 180) / Math.PI;
    const issues: string[] = [];
    if (g.rh > RISER_RULE) issues.push(`a riser over ${RISER_RULE} mm`);
    if (g.going < GOING_RULE) issues.push(`a going on the walking line under ${GOING_RULE} mm`);
    if (g.clear < WIDTH_RULE) issues.push(`a clear width between column and rail under ${WIDTH_RULE} mm`);
    const rule = issues.length ? `Fails the usual spiral stair rules: ${issues.join(", ")}.` : "Meets the usual spiral stair rules";

    return {
      plan,
      solids: finalSolids,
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
