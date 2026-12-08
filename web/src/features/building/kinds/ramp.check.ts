// Checks the Ramp kind's facts under Node. Run from web/:
//   npx tsx src/features/building/kinds/ramp.check.ts
// Builds the ramp with its settings and some combinations, and checks the gradient, the heights and
// volumes, that every part is closed, the rails and posts, the access rule and what problem() refuses.

import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import { boundsOf, volume, facesProblem, type Built, type Face, type SolidPart } from "../kit.ts";
import { ramp } from "./ramp.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const ctx = contextOf(50, "Millimeters");
const build = (given: Record<string, number | boolean | string> = {}): Built => renderBuilding(ramp, given, ctx);
const parts = (b: Built, role: string): SolidPart[] => b.solids.filter((p) => p.role === role);
const volumeOf = (b: Built, role: string): number => parts(b, role).reduce((s, p) => s + volume(p.faces), 0);
const boxOf = (faces: Face[]) => boundsOf(faces)!;
const refuses = (given: Record<string, number>): boolean => {
  try {
    build(given);
    return false;
  } catch {
    return true;
  }
};

// starting settings
const start = build();
check(start.solids.every((p) => volume(p.faces) > 0 && facesProblem(p.faces) === null), "starting settings: every part is closed, faces out");
check(start.data?.Gradient === "1:12", `gradient is 1:12 (got ${start.data?.Gradient})`);
check(start.data?.Slope === "4.8°", `slope is 4.8° (got ${start.data?.Slope})`);
check(start.data?.Rule === "Meets the usual access rules", `starting settings meet the access rules (got ${start.data?.Rule})`);
const ramp0 = volumeOf(start, "Ramp");
check(near(ramp0, 3600 * 1200 * 300 / 2, 1e-6), `Solid ramp part is the wedge 3600 x 1200 x 300 / 2 (got ${ramp0.toExponential(4)})`);
const landTop = parts(start, "Landing").map((p) => boxOf(p.faces));
check(landTop.length === 1 && near(landTop[0].max[2], 300, 1e-6), `top of the top landing at z = 300 (got ${landTop[0]?.max[2]})`);
const everything = boxOf(start.solids.filter((p) => p.role !== "Post" && p.role !== "Handrail").flatMap((p) => p.faces));
check(near(everything.min[0], 0, 1e-6) && near(everything.max[0], 4800, 1e-6), `overall plan length 3600 + 1200 = 4800 (got ${everything.min[0]} to ${everything.max[0]})`);
check(near(everything.min[1], -600, 1e-6) && near(everything.max[1], 600, 1e-6), "ramp is 1200 wide, centred on its line");
check(parts(start, "Kerb").length === 4 && parts(start, "Kerb").every((p) => volume(p.faces) > 0), "two kerbs on the slope, one each side on the top landing");
const posts = parts(start, "Post");
check(posts.length === 1 && posts[0].faces.length > 0, `posts built (${posts[0] ? posts[0].faces.length / 6 : 0} boxes, one per 1200 mm on each rail)`);
const postBox = boxOf(posts[0].faces);
check(near(postBox.min[2], 0, 1e-6) || near(postBox.min[2], 100, 1e-6), `posts stand on the ground or on the kerb (lowest ${postBox.min[2].toFixed(1)})`);
const rail = boxOf(parts(start, "Handrail").flatMap((p) => p.faces));
check(rail.max[2] >= 1200 - 1e-3 && rail.max[2] <= 1200 + 30, `top rail at RailHeight above the top (300 + 900 = 1200), got ${rail.max[2].toFixed(1)}`);
check(parts(start, "Handrail").length === 1 && parts(start, "Handrail")[0].faces.length > 0, "both rails built, one part");
check(start.plan.some((p) => p.shape.kind === "text" && p.shape.text === "UP  1:12"), "the arrow reads UP 1:12");

// Solid off: a sloping slab of Thickness, plumb
const hollow = build({ Solid: false, Thickness: 100 });
check(near(volumeOf(hollow, "Ramp"), 3600 * 1200 * 100, 1e-6), `Solid off: a slab of 100 plumb, volume L x W x T (got ${volumeOf(hollow, "Ramp").toExponential(4)})`);
check(near(boxOf(parts(hollow, "Ramp")[0].faces).min[2], -100, 1e-6), "Solid off: the slab's underside at the foot is 100 below the ground line");
check(near(volumeOf(build({ Thickness: 100 }), "Ramp"), 3600 * 1200 * 300 / 2, 1e-6), "Solid on: the wedge does not depend on Thickness");

// no landings, no kerb, one rail, steep, bottom landing
const bare = build({ LandingTop: 0, Kerb: 0, RailRight: false, LowRail: false });
check(parts(bare, "Landing").length === 0 && parts(bare, "Kerb").length === 0 && parts(bare, "Post").length > 0, "no top landing, no kerb, one rail still builds with posts");
check(bare.solids.every((p) => volume(p.faces) > 0), "no landings, no kerb: every part closed");
const bottom = build({ LandingBottom: 1200 });
check(boxOf(parts(bottom, "Landing")[0].faces).min[0] === -1200 && bottom.data?.Rule !== undefined, "a bottom landing reaches back to x = -1200");
check(bottom.solids.every((p) => volume(p.faces) > 0), "a bottom landing: every part closed");
const steep = build({ Length: 1500 });
check(steep.data?.Gradient === "1:5" && !String(steep.data?.Rule).startsWith("Meets"), `Length 1500 is 1:5 and fails (${steep.data?.Rule})`);
const narrow = build({ Width: 800 });
check(String(narrow.data?.Rule).includes("narrower than 900 mm"), `Width 800 is narrower than 900 (${narrow.data?.Rule})`);
const longFlight = build({ Length: 7500, Rise: 600 });
check(String(longFlight.data?.Rule).includes("a rise over 500 mm in one flight"), `a 600 rise over 7500 (1:12.5) fails the long-flight rule (${longFlight.data?.Rule})`);
const small = build({ Rise: 0, LandingTop: 0, LandingBottom: 0, Solid: true });
check(small.data?.Gradient === "Level" && small.solids.length > 0, "a ramp with no rise builds: level, with its landings");
check(parts(build({ ShowArrow: false }), "Ramp").length === 1 && !build({ ShowArrow: false }).plan.some((p) => p.shape.kind === "text" && String(p.shape.text).startsWith("UP")), "no arrow when Show Arrow is off");
check(refuses({ Width: 500 }) && refuses({ Length: 200 }) && refuses({ Rise: 2000 }), "a width under 600, a length under 300 and a rise steeper than 1:2 are refused");
check(valuesProblem(ramp, valuesOf(ramp).all()) === null && ramp.problem!(valuesOf(ramp)) === null, "the starting settings have no problem");

// a drag sets the length
const dragged = ramp.from!({ kind: "linear", length: 2400 }, valuesOf(ramp));
check(dragged.Length === 2400, "a drag of 2400 sets Length to 2400");
check(Object.keys(ramp.from!({ kind: "linear", length: 200 }, valuesOf(ramp))).length === 0, "a drag under 300 leaves Length alone");

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
