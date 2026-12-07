// Checks the Stair building object with numbers. Run from web/:
//   npx tsx src/features/building/kinds/stair.check.ts
// Every check builds the kind under Node (no drawing or window) and reads its solids and plan.

import { renderBuilding, contextOf } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import { boundsOf, volume, type SolidPart, type PlanItem } from "../kit.ts";
import { stair, stairLayout } from "./stair.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const ctx = contextOf(50, "Millimeters");
type Given = Record<string, string | number | boolean>;

function build(given: Given = {}): { solids: SolidPart[]; plan: PlanItem[]; data: Record<string, unknown> } {
  const built = renderBuilding(stair, given, ctx);
  return { solids: built.solids, plan: built.plan, data: (built.data ?? {}) as Record<string, unknown> };
}
const boxOf = (solids: readonly SolidPart[]) => boundsOf(solids.flatMap((p) => p.faces));
const count = (solids: readonly SolidPart[], role: string): number => solids.filter((p) => p.role === role).reduce((sum, p) => sum + p.faces.length / 6, 0);
/** The lowest and highest z of each box (six faces) of a role. */
const prismsOf = (solids: readonly SolidPart[], role: string): { lo: number; hi: number }[] => {
  const out: { lo: number; hi: number }[] = [];
  for (const p of solids.filter((s) => s.role === role)) {
    for (let k = 0; k < p.faces.length; k += 6) {
      let lo = Infinity, hi = -Infinity;
      for (const face of p.faces.slice(k, k + 6)) for (let i = 2; i < face.length; i += 3) { lo = Math.min(lo, face[i]); hi = Math.max(hi, face[i]); }
      out.push({ lo, hi });
    }
  }
  return out;
};
const hiddenPlan = (plan: readonly PlanItem[]): number => plan.filter((p) => "hidden" in p.shape && ((p.shape as { hidden?: number[] }).hidden ?? []).length > 0).length;

// the starting settings
const start = build();
const sb = boxOf(start.solids)!;
check(start.data.Risers === "15" && start.data.RiserHeight === "180 mm" && start.data.Treads === "14", "starting: 15 risers of 180 mm, 14 treads");
check(start.data.Pitch === "35.8°" && start.data.TwoRG === "610 mm", `starting: pitch 35.8 degrees and 2R + G 610 mm (${start.data.Pitch}, ${start.data.TwoRG})`);
check(start.data.TotalRun === "3500 mm" && start.data.Rule === "Meets the usual house rules", `starting: total run 3500 mm and meets the rules (${start.data.TotalRun}, ${start.data.Rule})`);
check(start.solids.every((p) => p.role && volume(p.faces) > 0), "starting: every part is named and closed, its faces facing out");
check(sb.max[2] >= 2699, `starting: solids reach the upper floor (top z ${sb.max[2].toFixed(1)})`);
check(sb.min[2] >= -1, `starting: no solid goes below z = -1 (lowest ${sb.min[2].toFixed(1)})`);
check(sb.min[0] >= -50 && sb.max[0] <= 3500 + 330&& sb.min[1] >= -500 && sb.max[1] <= 500, `starting: the flight sits within its run and its width (the top rail runs 275 past the last riser, to the upper floor's height; x ${sb.min[0].toFixed(0)} to ${sb.max[0].toFixed(0)})`);
check(count(start.solids, "Tread") === 14 && count(start.solids, "Riser") === 15, `starting: 14 treads and 15 risers (${count(start.solids, "Tread")} and ${count(start.solids, "Riser")} counted by their six faces each)`);
check(hiddenPlan(start.plan) > 0, "starting: the treads above the cut are dashed");

// pictures of a tall stair and riser size
const r150 = build({ RiserMax: 150 });
check(r150.data.Risers === "18" && r150.data.RiserHeight === "150 mm", `RiserMax 150 gives 18 risers of 150 (${r150.data.Risers}, ${r150.data.RiserHeight})`);
const tall = build({ Height: 6000, Going: 100 });
check(tall.data.Rule !== "Meets the usual house rules" && String(tall.data.Rule).startsWith("Doesn't meet"), `6000 high with 100 going does not meet the rules (${tall.data.Rule})`);
const tall36 = build({ Height: 3600 });
check(tall36.data.Risers === "19" && boxOf(tall36.solids)!.max[2] >= 3599, `a 3600 stair reaches its upper floor (${tall36.data.Risers} risers)`);

// configurations
const landing = build({ Config: "Straight with Landing" });
check(landing.data.TotalRun === "4150 mm", `straight with landing: total run is 14 x 250 plus the landing extra 650 (${landing.data.TotalRun})`);
const lleft = build({ Config: "L Left" });
const lr = build({ Config: "L Right" });
const lb = boxOf(lleft.solids)!;
check(lb.max[1] > 1500 && lb.min[1] > -500, `L Left turns toward +y (y from ${lb.min[1].toFixed(0)} to ${lb.max[1].toFixed(0)})`);
check(boxOf(lr.solids)!.min[1] < -1500 && boxOf(lr.solids)!.max[1] < 500, `L Right turns toward -y (y from ${boxOf(lr.solids)!.min[1].toFixed(0)} to ${boxOf(lr.solids)!.max[1].toFixed(0)})`);
const uleft = build({ Config: "U Left", FlightGap: 100 });
const uright = build({ Config: "U Right", FlightGap: 100 });
const ul = uleft.solids.filter((p) => p.role === "Landing").flatMap((p) => p.faces);
const landBox = boundsOf(ul)!;
check(near(landBox.max[1] - landBox.min[1], 2 * 900 + 100, 1), `U's landing spans 2 x Width + FlightGap (${(landBox.max[1] - landBox.min[1]).toFixed(0)} vs 1900)`);
const ubox = boxOf(uleft.solids)!;
check(ubox.max[1] - ubox.min[1] >= 1900 && ubox.max[1] - ubox.min[1] <= 1960, `U's whole plan is that wide with its newels (${(ubox.max[1] - ubox.min[1]).toFixed(0)})`);
check(boxOf(uright.solids)!.min[1] < -1400 && boxOf(uright.solids)!.max[1] < 500, "U Right turns toward -y and stays on that side");
for (const cfg of ["Straight", "Straight with Landing", "L Left", "L Right", "U Left", "U Right"]) {
  const b = build({ Config: cfg });
  check(b.solids.length > 0 && b.solids.every((p) => volume(p.faces) > 0), `${cfg}: builds with every part closed`);
}

// structures
for (const st of ["Closed Strings", "Cut Strings", "Central Spine", "Concrete"]) {
  const b = build({ Structure: st });
  const minZ = boxOf(b.solids)!.min[2];
  check(b.solids.every((p) => volume(p.faces) > 0) && minZ >= -1, `${st}: builds closed, nothing below the floor`);
}
check(count(build({ Structure: "Concrete" }).solids, "Waist") > 0 && count(build({ Structure: "Concrete" }).solids, "String") === 0, "Concrete: a solid waist and no separate strings");
check(count(build({ Structure: "Closed Strings" }).solids, "String") > 0, "Closed Strings: strings are drawn");
check(count(build({ OpenRisers: true }).solids, "Riser") < count(start.solids, "Riser"), "Open Risers: fewer riser boards");

// infill
for (const inf of ["Spindles", "Glass", "Horizontal Bars", "None"]) {
  const b = build({ Infill: inf });
  check(b.solids.every((p) => volume(p.faces) > 0), `${inf}: builds closed`);
}
check(count(build({ Infill: "Glass" }).solids, "Glass") > 0, "Glass: panels are glass");
const spNarrow = count(build({ SpindleGap: 99 }).solids, "Spindle");
const spWide = count(build({ SpindleGap: 200 }).solids, "Spindle");
check(spNarrow > spWide && spNarrow > 0, `Spindle Gap: a narrower gap puts more spindles (${spNarrow} at 99, ${spWide} at 200)`);
check(count(build({ RailLeft: false, RailRight: false }).solids, "Handrail") === 0, "no handrails when both are off");

// the plan
check(hiddenPlan(build({ CutHeight: 3000 }).plan) === 0, "a cut above the stair draws every tread solid");
check(build({ ShowArrow: false }).plan.length < start.plan.length, "Show Arrow off removes the arrow");
check(build({ ShowNumbers: true }).plan.length > start.plan.length, "Show Riser Numbers adds a number to each tread");

// settings that can't be drawn
const refuses = (given: Given): boolean => {
  try {
    renderBuilding(stair, given, ctx);
    return false;
  } catch {
    return true;
  }
};
check(refuses({ Width: 300 }) && refuses({ Height: 200 }) && refuses({ Going: 50 }), "a Width under 400, a Height under 300 and a Going under 100 are refused");
check(!refuses({}), "the starting settings are not refused");

// round 2: rails, landing, strings, glass, spindles
const layoutOfGiven = (given: Given) => stairLayout(valuesOf(stair, given), ctx);
const railH = 900;
for (const cfg of ["Straight with Landing", "L Left", "U Left"]) {
  const lay = layoutOfGiven({ Config: cfg });
  const lz = lay.landingZ!;
  const onLanding = (p: readonly number[]) => p[0] >= lay.landing!.x0 - 1 && p[0] <= lay.landing!.x1 + 1 && p[1] >= lay.landing!.y0 - 1 && p[1] <= lay.landing!.y1 + 1;
  for (const side of lay.rails) {
    const pts = side.pts.filter(onLanding).filter((p) => p[2] > lz - 1);
    const levelPts = pts.filter((p) => near(p[2], lz + railH, 1));
    check(levelPts.length >= 2 && levelPts.length === pts.length, `${cfg}, ${side.side} rail: level over the landing at landing + RailHeight within 1 mm (${levelPts.length} of ${pts.length} points, z ${lz + railH})`);
  }
}
const uLayout = layoutOfGiven({ Config: "U Left" });
const innerShared = uLayout.newels.filter((nw) => nw.tag === "shared inner");
check(innerShared.length === 1 && uLayout.newels.filter((nw) => nw.p[1] > 450 && nw.p[1] < 550 && nw.p[0] >= uLayout.landing!.x0 && nw.p[0] <= uLayout.landing!.x1).length === 1, `U Left: exactly one inner newel at the landing (${innerShared.length} shared, at y ${innerShared[0]?.p[1].toFixed(0)})`);
const lLayout = layoutOfGiven({ Config: "L Left" });
check(lLayout.newels.filter((nw) => nw.tag === "inner corner").length === 1 && lLayout.newels.filter((nw) => nw.tag === "outer corner").length === 1, "L Left: one inner corner newel and one outer corner newel");
for (const st of ["Closed Strings", "Cut Strings"]) {
  const lay = layoutOfGiven({ Config: "Straight with Landing", Structure: st });
  for (const e of lay.stringEnds) {
    const want = e.end === "landing" ? lay.landingZ! : 2700;
    check(near(e.z, want, 2), `${st}: a string top end is within 2 mm of its level (${e.end}, ${e.z.toFixed(1)} vs ${want})`);
  }
  // the built strings reach the landing: their highest point at the landing's riser is the landing level
  const b = build({ Config: "Straight with Landing", Structure: st });
  const sp = b.solids.filter((p) => p.role === "String").flatMap((p) => p.faces);
  const tL = lay.landing!.x0;
  let zAtLanding = -Infinity;
  for (const face of sp) for (let i = 0; i < face.length; i += 3) if (face[i] >= tL - 1 && face[i] <= tL + 21) zAtLanding = Math.max(zAtLanding, face[i + 2]);
  check(near(zAtLanding, lay.landingZ!, 2), `${st}: the string at the landing ends flush at the landing level (top ${zAtLanding.toFixed(1)} vs ${lay.landingZ})`);
}
for (const cfg of ["Straight with Landing", "L Left", "U Left"]) {
  const lay = layoutOfGiven({ Config: cfg, Infill: "Glass" });
  check(lay.glassPanels === lay.bays && lay.bays > 0, `${cfg} glass: ${lay.glassPanels} panels for ${lay.bays} bays`);
}
const glassSolids = build({ Infill: "Glass", Config: "Straight with Landing" }).solids.filter((p) => p.role === "Glass").flatMap((p) => p.faces);
let glassLow = Infinity;
for (const f of glassSolids) for (let i = 2; i < f.length; i += 3) glassLow = Math.min(glassLow, f[i]);
check(glassLow >= 49 && glassLow < 400, `glass bottoms sit 50 mm above the pitch line (lowest glass point ${glassLow.toFixed(1)} mm)`);
// two spindles per tread on a cut string: one per rail side, 14 treads
const cutSpindles = build({ Structure: "Cut Strings", SpindleGap: 99 });
const cutSp = prismsOf(cutSpindles.solids, "Spindle");
const onTreads = cutSp.filter((x) => x.lo < 2699);
check(onTreads.length === 28 && cutSp.length - onTreads.length === 8, `Cut Strings: two spindles per tread (${onTreads.length} on the treads for 14 treads) and the rest on the upper floor (${cutSp.length - onTreads.length} run-on)`);
const closedLayout = layoutOfGiven({ Structure: "Closed Strings", SpindleGap: 99 });
check(closedLayout.spindleSpacing <= 99.001 && closedLayout.spindleSpacing > 0, `Closed Strings: spindle spacing ${closedLayout.spindleSpacing.toFixed(1)} mm is within the Spindle Gap of 99`);
const cutVol = (structure: string): number => build({ Structure: structure }).solids.filter((p) => p.role === "String").reduce((sum, p) => sum + volume(p.faces), 0);
const cutSolid = cutVol("Cut Strings"), closedSolid = cutVol("Closed Strings");
check(cutSolid < closedSolid, `cut string volume (${(cutSolid / 1e9).toFixed(3)} m3) is less than closed string volume (${(closedSolid / 1e9).toFixed(3)} m3)`);

// round 3: nothing that guards an edge reaches below the surface it stands on
// Spindle bound: a spindle runs from its tread, string top or the upper floor up to the rail bottom, so its
// length is at most RailHeight (less the rail's half-depth and any string lift). RailHeight + 400 allows
// the 20 mm string lift and the rail's own depth with room to spare.
// Newel bound: the longest newel is the head newel, which laps 250 mm below the upper floor and stands
// RailHeight + RailSize/2 above it: 250 + 900 + 22 = 1172. RailHeight + 1600 allows that and rejects any
// newel that reaches down to the ground from the upper floor (about 2700 + 900 long).
const SPINDLE_MAX = 900 + 400;
const NEWEL_MAX = 900 + 1600;
for (const cfg of ["Straight", "Straight with Landing", "L Left", "L Right", "U Left", "U Right"]) {
  for (const st of ["Closed Strings", "Cut Strings", "Central Spine", "Concrete"]) {
    const b = build({ Config: cfg, Structure: st });
    const sp = prismsOf(b.solids, "Spindle");
    const nw = prismsOf(b.solids, "Newel");
    check(sp.length > 0 && sp.every((x) => x.lo >= -1 && x.hi - x.lo <= SPINDLE_MAX), `${cfg}, ${st}: every spindle stands above the floor and is at most RailHeight + 400 long (${sp.length} spindles, longest ${Math.max(...sp.map((x) => x.hi - x.lo)).toFixed(0)}, lowest ${Math.min(...sp.map((x) => x.lo)).toFixed(0)})`);
    check(nw.length > 0 && nw.every((x) => x.hi - x.lo <= NEWEL_MAX), `${cfg}, ${st}: no newel is longer than RailHeight + 1600 (${nw.length} newels, longest ${Math.max(...nw.map((x) => x.hi - x.lo)).toFixed(0)})`);
  }
}
const headNewels = prismsOf(build({ Config: "Straight" }).solids, "Newel").filter((x) => x.hi > 2700);
check(headNewels.length > 0 && headNewels.every((x) => near(x.lo, 2700 - 250, 1)), `Straight: the head newel laps 250 mm below the upper floor (base ${headNewels.map((x) => x.lo.toFixed(0)).join(", ")}, want 2450)`);
// the grey end blocks of the strings must not run down from the rail to the floor at the head or the landing
const strHead = build({ Config: "Straight", Structure: "Cut Strings" }).solids.filter((p) => p.role === "String").flatMap((p) => p.faces);
let headLo = Infinity;
for (const face of strHead) for (let i = 0; i < face.length; i += 3) if (face[i] > 3000) headLo = Math.min(headLo, face[i + 2]);
check(headLo > 1500, `Straight, Cut Strings: the string at the head starts at the upper floor's flight, not the ground (lowest point past x = 3000: ${headLo.toFixed(0)} mm)`);

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
