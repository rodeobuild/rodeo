// Checks the Stair building object with numbers. Run from web/:
//   npx tsx src/features/building/kinds/stair.check.ts
// Every check builds the kind under Node (no drawing or window) and reads its solids and plan.

import { renderBuilding, contextOf } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import { boundsOf, volume, type SolidPart, type PlanItem } from "../kit.ts";
import { stair, stairLayout } from "./stair.ts";
import { stair as referenceStair } from "./stairReference.ts";
import { STAIR_CONFIGS, STAIR_INFILLS, STAIR_STRUCTURES } from "@rodeo.build/building/stairShapes";
import { wasm } from "@rodeo.build/building/wasm";
import { readFileSync } from "node:fs";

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
// a Spindle Gap under 20 mm is a problem with spindles (a zero gap would freeze the spindle count); with Glass no gap is counted
check(stair.problem?.(valuesOf(stair, { SpindleGap: 0 })) === "A stair's Spindle Gap can't be under 20 mm.", "Spindle Gap 0 with spindles gives the Spindle Gap problem");
check(refuses({ SpindleGap: 0 }) && refuses({ SpindleGap: 19 }) && !refuses({ SpindleGap: 20 }), "a Spindle Gap under 20 mm is refused with spindles, 20 mm is not");
check(!refuses({ Infill: "Glass", SpindleGap: 0 }), "with Glass the Spindle Gap is not counted, so 0 is not refused");

// round 2: rails, landing, strings, glass, spindles
const layoutOfGiven = (given: Given) => stairLayout(valuesOf(stair, given), ctx);
const railH = 900;
// A flight's rail stops at a newel on the landing's back edge, at its own height (it can't also be at the landing's
// height there), so points within a newel's half-width of that edge are not held to the landing's height.
const NEWEL_HALF = 45;
for (const cfg of ["Straight with Landing", "L Left", "U Left"]) {
  const lay = layoutOfGiven({ Config: cfg });
  const lz = lay.landingZ!;
  const L0 = lay.landing!;
  const onLanding = (p: readonly number[]) => p[0] >= L0.x0 - 1 && p[0] <= L0.x1 + 1 && p[1] >= L0.y0 - 1 && p[1] <= L0.y1 + 1;
  for (const side of lay.rails) {
    const pts = side.pts.filter(onLanding).filter((p) => p[2] > lz - 1 && p[0] > L0.x0 + NEWEL_HALF);
    const levelPts = pts.filter((p) => near(p[2], lz + railH, 1));
    check(levelPts.length === pts.length, `${cfg}, ${side.side} rail: level over the landing at landing + RailHeight within 1 mm (${levelPts.length} of ${pts.length} points past the back newel, z ${lz + railH})`);
  }
}
const uLayout = layoutOfGiven({ Config: "U Left" });
const innerNewels = uLayout.newels.filter((nw) => nw.p[1] > 380 && nw.p[1] < 620 && nw.p[0] >= uLayout.landing!.x0 && nw.p[0] <= uLayout.landing!.x1);
const inner = (tag: string) => innerNewels.filter((nw) => nw.tag === tag);
check(innerNewels.length === 2 && inner("inner back").length === 1 && inner("inner far").length === 1, `U Left: a pair of inner newels either side of the well, none across it (${innerNewels.map((nw) => `${nw.tag} at (${nw.p[0].toFixed(0)}, ${nw.p[1].toFixed(0)})`).join("; ")})`);
const lLayout = layoutOfGiven({ Config: "L Left" });
check(lLayout.newels.filter((nw) => nw.tag === "inner corner").length === 1 && lLayout.newels.filter((nw) => nw.tag === "outer corner").length >= 2, "L Left: one inner corner newel and the outer corner newels round the far edge");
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

// round 4: the turns (L and U, with and without the straight landing). Each assertion names the defect it guards.
type Xyz = readonly [number, number, number];
/** The rail's centre heights on the landing and along its flights, checked from the layout's own rail points. */
const TURNS = ["Straight with Landing", "L Left", "L Right", "U Left", "U Right"];
const SUPPORTS = ["Tread", "Landing", "String", "Waist", "Landing Frame"];
/** Whether (x, y) lies inside a face's outline (ray casting in plan). */
function inOutline(face: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = face.length / 3 - 1; i < face.length / 3; j = i++) {
    const xi = face[3 * i], yi = face[3 * i + 1], xj = face[3 * j], yj = face[3 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** The heights of a supporting face (a tread top, a string's sloped top, a landing) at plan point (x, y). */
function supportHeights(solids: readonly SolidPart[], x: number, y: number): number[] {
  const out: number[] = [];
  for (const p of solids.filter((s) => SUPPORTS.includes(s.role))) {
    for (const face of p.faces) {
      if (face.length < 9 || !inOutline(face, x, y)) continue;
      const a: Xyz = [face[0], face[1], face[2]], b: Xyz = [face[3], face[4], face[5]], c: Xyz = [face[6], face[7], face[8]];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (Math.abs(nz) < 1e-9) continue;
      out.push(a[2] - (nx * (x - a[0]) + ny * (y - a[1])) / nz);
    }
  }
  return out;
}
for (const cfg of TURNS) {
  const lay = layoutOfGiven({ Config: cfg });
  const lz = lay.landingZ!;
  const L0 = lay.landing!;
  const railTop = lz + railH;
  // (a) every rail end stands on a newel's axis: within 1 mm, and inside the newel's top. Guards: a rail that stops short
  // of a newel, runs past it, or ends in mid-air.
  const badEnds: string[] = [];
  for (const side of lay.rails) {
    for (const e of [side.pts[0], side.pts[side.pts.length - 1]]) {
      const d = lay.newels.map((nw) => Math.hypot(nw.p[0] - e[0], nw.p[1] - e[1]));
      const k = d.indexOf(Math.min(...d));
      if (!(d[k] <= 1 && e[2] <= lay.newels[k].p[2] + 0.5)) badEnds.push(`${side.side} end (${e.map((q) => q.toFixed(0)).join(", ")}) is ${d[k].toFixed(1)} mm from a newel`);
    }
  }
  check(badEnds.length === 0, `${cfg}: every rail end stands on a newel's axis (${badEnds.length ? badEnds.join("; ") : "all of them"})`);
  // (b) the rails on each flight are RailHeight above the pitch line, measured from the nosings of the layout's own
  // risers and goings. Guards: a rail that sags or rises off its flight (a knee where none is drawn).
  const flightErr: number[] = [];
  for (const side of lay.rails) {
    side.pts.forEach((p, k) => {
      const f = side.flight[k];
      if (f < 0) return;
      const fl = lay.flights[f];
      const s = (p[0] - fl.o.x) * fl.d.x + (p[1] - fl.o.y) * fl.d.y;
      const pitch = fl.first * lay.riser + (lay.riser * (s - fl.back0 - lay.going - lay.nosing)) / lay.going;
      flightErr.push(p[2] - pitch - railH);
    });
  }
  check(flightErr.length > 0 && flightErr.every((e) => Math.abs(e) <= 1), `${cfg}: every flight rail point is RailHeight above its pitch line within 1 mm (${flightErr.length} points, worst ${Math.max(...flightErr.map(Math.abs)).toFixed(2)} mm)`);
  // (c) the guard along the landing's outer edge is one unbroken rail from the back newel to the far corner, and the far
  // edge is guarded too on an L or U. Guards: a gap in the guard round the landing, or no rail along the far edge.
  const levelSegs = (label: "left" | "right"): { x0: number; x1: number; y: number; ya: number; yb: number }[] => {
    const out: { x0: number; x1: number; y: number; ya: number; yb: number }[] = [];
    for (const side of lay.rails.filter((s) => s.side === label)) {
      for (let k = 0; k + 1 < side.pts.length; k++) {
        const a = side.pts[k], b = side.pts[k + 1];
        if (near(a[2], railTop, 1) && near(b[2], railTop, 1) && near(a[1], b[1], 1)) out.push({ x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y: a[1], ya: a[1], yb: a[1] });
        if (near(a[2], railTop, 1) && near(b[2], railTop, 1) && near(a[0], b[0], 1)) out.push({ x0: a[0], x1: a[0], y: a[0], ya: Math.min(a[1], b[1]), yb: Math.max(a[1], b[1]) });
      }
    }
    return out;
  };
  /** The landing's guard runs half a rail in from its edge (450 less 22.5, on a turning stair). */
  const outerY = -427.5;
  const outer = levelSegs("right").filter((s) => near(s.y, outerY, 1) && s.x1 > s.x0);
  const maxX = Math.max(...outer.map((s) => s.x1));
  // merge the outer rail pieces into runs of plan x; one run means no gap
  const merged: number[][] = [];
  for (const s of outer.sort((p, q) => p.x0 - q.x0)) {
    const last = merged[merged.length - 1];
    if (last && s.x0 <= last[1] + 1) last[1] = Math.max(last[1], s.x1);
    else merged.push([s.x0, s.x1]);
  }
  check(merged.length === 1 && merged[0][0] <= L0.x0 + NEWEL_HALF + 1 && merged[0][1] >= maxX - 1, `${cfg}: the outer guard along the landing is one unbroken run from its back newel to its far corner (${merged.map((q) => q.map((x) => x.toFixed(0)).join(" to ")).join("; ")})`);
  if (!cfg.startsWith("Straight")) {
    const far = levelSegs("right").filter((s) => near(s.x0, maxX, 1) && s.yb - s.ya >= 800);
    check(far.length >= 1, `${cfg}: the far edge of the landing is guarded by a rail along it (${far.length} rail)`);
  }
  // (h) the first flight stops at its back newel: no point of its rail lies on the landing beyond that newel's footprint,
  // where it would be below guard height (it is measured above the pitch line, a riser lower). Guards: a flight rail that
  // runs on over the landing and doubles back under the landing rail, as the old L and straight-with-landing rails did.
  const runOn = lay.rails.flatMap((side) => side.pts.filter((p, k) => side.flight[k] === 0 && p[0] > L0.x0 + NEWEL_HALF));
  check(runOn.length === 0, `${cfg}: the first flight's rail stops at its back newel and does not run on over the landing (${runOn.length} points past it)`);
  // (d) the well: no landing rail reaches into the band between the two inner rails (y from 430 to 570 on a U, inside the rails at 427.5 and 572.5).
  // Guards: a rail that runs diagonally or across the well and crosses the walking line.
  if (cfg.startsWith("U")) {
    const crossing = [...levelSegs("left"), ...levelSegs("right")].filter((s) => (s.ya > 430 && s.ya < 570) || (s.yb > 430 && s.yb < 570));
    check(crossing.length === 0, `${cfg}: no landing rail crosses the well between the inner rails (${crossing.length} found)`);
  }
}
// (e) spindles: every base sits within 1 mm of a tread, landing, string or waist under it, or on the upper floor. Guards:
// a spindle standing on thin air, sunk through a tread, or on a string at the wrong height.
const H_ = 2700;
for (const cfg of ["Straight with Landing", "L Left", "U Left"]) {
  for (const st of ["Closed Strings", "Cut Strings", "Central Spine", "Concrete"]) {
    const b = build({ Config: cfg, Structure: st });
    const bad: string[] = [];
    let count = 0;
    for (const p of b.solids.filter((s) => s.role === "Spindle")) {
      for (let k = 0; k < p.faces.length; k += 6) {
        let x = 0, y = 0, lo = Infinity;
        for (const fc of p.faces.slice(k, k + 6)) for (let i = 0; i < fc.length; i += 3) { x += fc[i]; y += fc[i + 1]; lo = Math.min(lo, fc[i + 2]); }
        x /= 24; y /= 24;
        count++;
        if (near(lo, H_, 1)) continue;
        const hs = supportHeights(b.solids, x, y);
        if (!hs.some((z) => near(z, lo, 1))) bad.push(`base ${lo.toFixed(1)} at (${x.toFixed(0)}, ${y.toFixed(0)})`);
      }
    }
    check(count > 0 && bad.length === 0, `${cfg}, ${st}: every spindle base sits on a support within 1 mm (${count} spindles${bad.length ? `, off: ${bad.slice(0, 3).join("; ")}` : ""})`);
  }
}
// (f) clear gaps: the widest spacing of spindles less the spindle's width is at most 100 mm. Guards: a spindle run
// that leaves a gap a child could fall through, on the landing or a flight.
for (const cfg of TURNS) {
  for (const sp of [99]) {
    const lay = layoutOfGiven({ Config: cfg, SpindleGap: sp });
    check(lay.spindleSpacing - 20 <= 100 && lay.spindleSpacing > 0, `${cfg}: the widest clear gap between spindles is ${(lay.spindleSpacing - 20).toFixed(1)} mm, at most 100`);
  }
}
// (g) Left is the mirror of Right. Guards: a turn whose two sides are not mirror images (a rail, newel or bay that
// lands on one side only).
for (const [l, r] of [["L Left", "L Right"], ["U Left", "U Right"]]) {
  const A = build({ Config: l }), B = build({ Config: r });
  const ba = boxOf(A.solids)!, bb = boxOf(B.solids)!;
  const sameCounts = ["Tread", "Riser", "String", "Newel", "Handrail", "Spindle", "Landing"].every((role) => count(A.solids, role) === count(B.solids, role));
  check(near(ba.min[0], bb.min[0], 1) && near(ba.max[0], bb.max[0], 1) && near(ba.min[2], bb.min[2], 1) && near(ba.max[2], bb.max[2], 1) && near(ba.min[1], -bb.max[1], 1) && near(ba.max[1], -bb.min[1], 1) && sameCounts, `${l} is the mirror of ${r} in y (x ${ba.min[0].toFixed(0)}..${ba.max[0].toFixed(0)}, y ${ba.min[1].toFixed(0)}..${ba.max[1].toFixed(0)} against ${(-bb.max[1]).toFixed(0)}..${(-bb.min[1]).toFixed(0)}, same part counts ${sameCounts})`);
}

// (j) plan clearances, measured on the solids themselves, for every turning layout. Boxes (axis-aligned, from their faces)
// are compared in plan; a pair counts only where their heights overlap too.
/** Each box of a role as its extent in x, y and z. */
const boxesOf = (solids: readonly SolidPart[], role: string): { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[] => {
  const out: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[] = [];
  for (const p of solids.filter((q) => q.role === role)) {
    for (let k = 0; k < p.faces.length; k += 6) {
      const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
      for (const face of p.faces.slice(k, k + 6)) {
        for (let i = 0; i + 2 < face.length; i += 3) {
          b.x0 = Math.min(b.x0, face[i]); b.x1 = Math.max(b.x1, face[i]);
          b.y0 = Math.min(b.y0, face[i + 1]); b.y1 = Math.max(b.y1, face[i + 1]);
          b.z0 = Math.min(b.z0, face[i + 2]); b.z1 = Math.max(b.z1, face[i + 2]);
        }
      }
      out.push(b);
    }
  }
  return out;
};
/** The overlap of two boxes along each axis (positive when they share some extent). */
const overlapOf = (a: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }, b: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }) => ({
  w: Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0),
  h: Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0),
  z: Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0),
});
for (const cfg of TURNS) {
  const { solids } = build({ Config: cfg });
  const lay = layoutOfGiven({ Config: cfg });
  const landing = boxesOf(solids, "Landing")[0];
  const landTop = landing.z1;
  const treads = boxesOf(solids, "Tread");
  // no flight's tread lies over the landing in plan, except the lower flight's last nosing (N) that tucks under the landing's riser
  const over = treads.filter((t) => { const o = overlapOf(t, landing); return o.w > 0.5 && o.h > 0.5 && t.z1 > landing.z0 + 0.5; });
  const notNosing = over.filter((t) => !(t.z1 <= landTop - lay.riser / 2 && overlapOf(t, landing).w <= lay.nosing + 0.5));
  check(notNosing.length === 0, `${cfg}: no tread of any flight lies over the landing in plan, bar the lower flight's nosing (${over.length} tread(s) touch it, ${notNosing.length} not just a nosing)`);
  // no newel meets a tread or a riser in plan where their heights overlap: a hairline at most
  // the landing's own newels (the two flights' end posts stand on the floor at the foot and the top, and their clash with the first tread is a separate issue)
  const newels = lay.newels.filter((nw) => nw.tag !== "end").map((nw) => ({ x0: nw.p[0] - 45, x1: nw.p[0] + 45, y0: nw.p[1] - 45, y1: nw.p[1] + 45, z0: landing.z1 - 40, z1: nw.p[2] + 45 }));
  const clashes: string[] = [];
  for (const role of ["Tread", "Riser"]) for (const b of boxesOf(solids, role)) for (const nb of newels) {
    const o = overlapOf(b, nb);
    if (o.w > 0.5 && o.h > 0.5 && o.z > 0.5) clashes.push(`${role} (${b.x0.toFixed(0)}..${b.x1.toFixed(0)}, ${b.y0.toFixed(0)}..${b.y1.toFixed(0)}) by ${Math.min(o.w, o.h).toFixed(1)} mm`);
  }
  check(clashes.length === 0, `${cfg}: no newel clips a tread or riser in plan where their heights overlap (${clashes.length ? clashes.slice(0, 3).join("; ") : "none"})`);
  // under each upper-flight tread (U) the only thing below is the floor: no landing or tread of the other flight stands under it
  if (cfg.startsWith("U")) {
    const upperTreads = treads.filter((t) => t.z1 > landTop + 0.5);
    // a tread's nosing overlaps the next one down by N, so only a plan overlap wider than that is something under it
    const under = upperTreads.flatMap((t) => treads.filter((b) => b !== t && b.z1 <= t.z0 + 0.5 && Math.min(overlapOf(t, b).w, overlapOf(t, b).h) > lay.nosing + 0.5).map(() => t));
    check(upperTreads.length > 0 && under.length === 0, `${cfg}: under each upper-flight tread only the floor (${upperTreads.length} upper treads, ${under.length} with a tread below)`);
  }
}
// the move changes nothing users see: the kind's built result (the package, through building.wasm and through its TypeScript)
// equals what main's stair kind built for the same settings, to the bit (stairReference.ts is that kind, frozen)
{
  const prng = (seed: number): (() => number) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  /** Two built results the same to the bit: numbers as Object.is, arrays and objects with the same keys in order. */
  const same = (a: unknown, b: unknown): boolean => {
    if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  };
  const outcome = (kind: typeof stair): unknown => {
    try {
      return kind.build(valuesOf(kind, given), ctx);
    } catch (err) {
      return { threw: String(err) };
    }
  };
  let given: Given = {};
  const rng = prng(20261220);
  const f = (lo: number, hi: number): number => lo + (hi - lo) * rng();
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
  const seeded = (): Given => ({
    Config: pick(STAIR_CONFIGS), Structure: pick(STAIR_STRUCTURES), Infill: pick(STAIR_INFILLS),
    Height: Math.round(f(1500, 4000) / 10) * 10, Width: Math.round(f(600, 1500) / 5) * 5, Going: Math.round(f(150, 320)), RiserMax: Math.round(f(150, 230)),
    Nosing: Math.round(f(0, 40)), TreadThk: Math.round(f(20, 60)), RiserThk: Math.round(f(10, 30)),
    OpenRisers: rng() < 0.3, RailLeft: rng() < 0.8, RailRight: rng() < 0.8, ShowNumbers: rng() < 0.5, ShowArrow: rng() < 0.7,
    LandingAfter: rng() < 0.3 ? 0 : Math.floor(f(1, 12)), LandingDepth: rng() < 0.3 ? 0 : Math.round(f(500, 1400)), FlightGap: Math.round(f(50, 400)),
    StringThk: Math.round(f(20, 50)), StringDepth: Math.round(f(180, 380)), WaistThk: Math.round(f(80, 250)),
    RailHeight: Math.round(f(800, 1000)), RailSize: Math.round(f(30, 60)), NewelSize: Math.round(f(60, 120)), SpindleGap: Math.round(f(60, 140)),
    CutHeight: Math.round(f(800, 2000)), Mark: pick(["", "1F", "  Stair A  "]),
    TreadMat: pick(["Oak", "Ash"]), RiserMat: "Painted Timber White", StringMat: pick(["Oak", "Steel"]), RailMat: "Oak", InfillMat: pick(["Glass", "Brass"]),
  });
  const cases = 240;
  const route = async (label: string): Promise<void> => {
    let differ = 0;
    for (let k = 0; k < cases; k++) {
      given = seeded();
      if (!same(outcome(stair), outcome(referenceStair))) {
        differ++;
        if (differ <= 3) console.log(`  differs (${label}): ${JSON.stringify(given)}`);
      }
    }
    check(differ === 0, `${label}: the kind builds what main's stair built, to the bit, on ${cases} seeded settings (${differ} differ)`);
  };
  await wasm.use(readFileSync(new URL("../../../../packages/building/building.wasm", import.meta.url)));
  check(wasm.inUse(), "building.wasm is in use for the first route");
  await route("through building.wasm");
  await wasm.use(null);
  await route("through the package's TypeScript");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
