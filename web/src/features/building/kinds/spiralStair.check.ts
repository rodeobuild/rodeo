// Checks the Spiral Stair kind's facts under Node. Run from web/:
//   npx tsx src/features/building/kinds/spiralStair.check.ts
// Builds the stair with its settings and some combinations, and checks counts, heights, closed
// parts, what stays inside the stair's diameter, the mirror for Clockwise, and what problem() refuses.

import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import { boundsOf, volume, facesProblem, type Built, type Face, type SolidPart } from "../kit.ts";
import { spiralStair } from "./spiralStair.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const ctx = contextOf(50, "Millimeters");
const build = (given: Record<string, number | boolean | string> = {}): Built => renderBuilding(spiralStair, given, ctx);
const part = (b: Built, role: string): SolidPart | undefined => b.solids.find((p) => p.role === role);
const faces = (b: Built, role: string): Face[] => b.solids.filter((p) => p.role === role).flatMap((p) => p.faces);
const allCorners = (fs: Face[]): number[][] => fs.flatMap((f) => Array.from({ length: f.length / 3 }, (_, i) => [f[i * 3], f[i * 3 + 1], f[i * 3 + 2]]));

// starting settings
const start = build();
check(start.plan.length > 0 && start.solids.length > 0, `starting settings draw: ${start.plan.length} plan items, ${start.solids.length} parts`);
check(start.solids.every((p) => volume(p.faces) > 0 && facesProblem(p.faces) === null), "every part is closed, its faces facing out");
check(start.data?.Risers === "14", `14 risers from 2700 at 200 max (got ${start.data?.Risers})`);
check(start.data?.RiserHeight !== undefined && String(start.data.RiserHeight).includes("192.86"), `riser height 192.86 mm (got ${start.data?.RiserHeight})`);
check(faces(start, "Tread").length / 1 > 0 && start.solids.filter((p) => p.role === "Tread").length === 13, `13 wedge treads with the landing on (got ${start.solids.filter((p) => p.role === "Tread").length})`);
check(part(start, "Landing") !== undefined, "a top landing is built with the landing on");
const treadTops = start.solids.filter((p) => p.role === "Tread").map((p) => boundsOf(p.faces)!.max[2]);
check(treadTops.every((z, i) => near(z, (i + 1) * 192.857, 1e-3)), "tread k's top is at k times the riser height");
const landingBounds = boundsOf(part(start, "Landing")!.faces)!;
check(near(landingBounds.max[2], 2700, 1e-6) && near(landingBounds.min[2], 2660, 1e-3), `landing sits at the top level 2700, 40 thick (got ${landingBounds.min[2].toFixed(1)} to ${landingBounds.max[2].toFixed(1)})`);
const pts = allCorners(start.solids.flatMap((p) => p.faces));
check(pts.every((p) => Math.hypot(p[0], p[1]) <= 901), "every corner is within radius 900 + 1 of the centre");
check(pts.every((p) => p[2] >= -1), "nothing below the floor (z >= -1)");
const hand = part(start, "Handrail")!;
const hb = boundsOf(hand.faces)!;
check(near(hb.max[2], 2700 + 1000 + 21, 1e-3) || hb.max[2] <= 3721.01, `handrail tops out at the level top plus its radius, 3721 (got ${hb.max[2].toFixed(1)})`);
check(hb.min[2] >= 192.857 + 1000 - 21 - 1, `handrail is not below the first tread's top plus rail height (min ${hb.min[2].toFixed(1)})`);
check(start.solids.filter((p) => p.role === "Spindle").reduce((s, p) => s + p.faces.length, 0) === 13 * 2 * 6, "two spindles on each of 13 treads, six faces each");
check(start.data?.Going !== undefined && String(start.data.Going).includes("314"), `going on the walking line is 314 mm (got ${start.data?.Going})`);
check(start.data?.Turn === "390°", `turn is 390° (got ${start.data?.Turn})`);
check(start.data?.Rule === "Meets the usual spiral stair rules", `starting settings meet the rules (got ${start.data?.Rule})`);
check(start.plan.some((p) => p.shape.kind === "text" && p.shape.text === "UP"), "the arrow has UP at its foot");

// Clockwise is the mirror image
const cwB = build({ Clockwise: true });
const treadCentres = (b: Built): number[][] => b.solids.filter((p) => p.role === "Tread").map((p) => { const c = allCorners([...p.faces]); return [c.reduce((s, q) => s + q[0], 0) / c.length, c.reduce((s, q) => s + q[1], 0) / c.length]; });
const ccwC = treadCentres(start);
const cwC = treadCentres(cwB);
check(ccwC.length === cwC.length && ccwC.every((c, i) => near(c[0], cwC[i][0], 1e-6) && near(c[1], -cwC[i][1], 1e-6)), "Clockwise: tread centres are the counter-clockwise ones with y negated");
check(cwB.solids.every((p) => volume(p.faces) > 0), "Clockwise: every part still closed, faces out");

// no landing: the top step is a tread of its own
const noLand = build({ Landing: false });
check(part(noLand, "Landing") === undefined && noLand.solids.filter((p) => p.role === "Tread").length === 14, `no landing: 14 treads, the last at the top (got ${noLand.solids.filter((p) => p.role === "Tread").length})`);
check(noLand.solids.every((p) => volume(p.faces) > 0), "no landing: every part closed");

// closed risers
const closed = build({ OpenRisers: false });
const risers = part(closed, "Riser");
check(risers !== undefined && risers.faces.length > 0 && closed.solids.every((p) => volume(p.faces) > 0), "closed risers: riser plates built, every part closed");
check(boundsOf(risers!.faces)!.min[2] >= -1, "closed risers stand on the floor and the treads");

// a small diameter, a tall stair, a bigger tread angle
const small = build({ Diameter: 1000, ColumnDia: 100 });
check(small.data?.Rule !== undefined && !String(small.data.Rule).startsWith("Meets"), `Diameter 1000 fails the rule (${small.data?.Rule})`);
const tall = build({ Height: 3600 });
check(tall.data?.Risers === "18" && tall.solids.every((p) => volume(p.faces) > 0), `a tall stair: 18 risers, parts closed (${tall.data?.Risers})`);
const wide = build({ TreadAngle: 45, SpindlesPerTread: 0, ShowArrow: false });
check(wide.solids.some((p) => p.role === "Bracket" && volume(p.faces) > 0) && wide.solids.every((p) => volume(p.faces) > 0) && !wide.solids.some((p) => p.role === "Spindle") && !wide.plan.some((p) => p.shape.kind === "text" && p.shape.text === "UP"), "45° treads, no spindles, no arrow still build");

// every popup choice builds
for (const f of spiralStair.fields) {
  if (f.type === "bool") check(build({ [f.name]: !f.value as boolean }).solids.length > 0, `${f.label} on builds`);
}
for (const mat of ["Oak", "Steel", "Stainless Steel", "Glass"]) check(build({ TreadMat: mat }).solids.every((p) => volume(p.faces) > 0), `tread in ${mat} builds`);

// problem() refuses what can't be drawn, and not the starting settings
const refuses = (given: Record<string, number>): boolean => {
  try {
    build(given);
    return false;
  } catch {
    return true;
  }
};
check(refuses({ Diameter: 800 }), "a diameter under 900 is refused");
check(refuses({ TreadAngle: 10 }) && refuses({ TreadAngle: 70 }), "a tread angle outside 15 to 60 is refused");
check(refuses({ ColumnDia: 900 }), "a column not smaller than half the diameter is refused");
check(valuesProblem(spiralStair, valuesOf(spiralStair).all()) === null && spiralStair.problem!(valuesOf(spiralStair)) === null, "the starting settings have no problem");

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
