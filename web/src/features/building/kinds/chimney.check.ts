// Checks the Chimney kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/chimney.check.ts
// Builds the kind with given settings and tests the solids (volumes, bounds, closed parts), the flues,
// the pots, the cap, the flashing, the fireplace, and problem().

import { contextOf, renderBuilding } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { boundsOf, volume, type Built, type SolidPart } from "../kit.ts";
import { chimney } from "./chimney.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const ctx = contextOf(50, "Millimeters");
const kind: BuildingKind = chimney;
const build = (given: Record<string, string | number | boolean> = {}): Built => renderBuilding(kind, given, ctx);
const parts = (built: Built, role: string): SolidPart[] => built.solids.filter((p) => p.role === role);
const volOf = (built: Built, role: string): number => parts(built, role).reduce((s, p) => s + volume(p.faces), 0);
const boundsRole = (built: Built, role: string) => boundsOf(parts(built, role).flatMap((p) => p.faces))!;
const boundsAll = (built: Built) => boundsOf(built.solids.flatMap((p) => p.faces))!;
const soundAll = (built: Built): boolean => built.solids.every((p) => volume(p.faces) > 0);

// the starting stack: 900 x 450, 6500 high, one 225 flue, corbelled cap, round pots
{
  const built = build({});
  check(soundAll(built), "every part of the starting chimney is closed, faces out");
  const bb = boundsAll(built);
  check(near(bb.min[2], 0) && near(bb.max[2], 6950), `the stack runs from z 0 and its round pots stand to 6950 (${bb.min[2]} to ${bb.max[2]})`);
  check(near(boundsRole(built, "Pot").max[2], 6950), "the pots stand 450 above the stack");
  const stackVol = volOf(built, "Stack");
  const full = 900 * 450 * 6500;
  const hollow = 225 * 225 * 600;
  // the top 600 is hollow down the flue, the rest solid
  check(Math.abs(full - hollow - stackVol) / hollow < 0.1 && stackVol < full, `the stack is hollow in its top 600 by about the flue's area (${stackVol} vs ${full - hollow})`);
  const corbel = boundsRole(built, "Corbel");
  check(near(corbel.min[0], -530) && near(corbel.max[0], 530), `the top course oversails 80 mm: x -530 to 530 (${corbel.min[0]} to ${corbel.max[0]})`);
  check(near(corbel.min[2], 6350) && near(corbel.max[2], 6500), `the corbel courses are at the top of the stack (${corbel.min[2]} to ${corbel.max[2]})`);
  check(near(corbel.min[1], -305) && near(corbel.max[1], 305), "the top course oversails 80 mm front and back too");
  check(parts(built, "Slab").length === 0 && parts(built, "Hearth").length === 0 && parts(built, "Flashing").length === 0, "the starting chimney has no slab, hearth or flashing");
  check(parts(built, "Pot").length === 1, "one flue, one pot");
  check(built.plan.length === 2 && built.plan.some((p) => p.weight === 0.35) && built.plan.some((p) => p.weight === 0.18), "the plan is the stack cut heavy and one flue inner square");
}

// two flues: two pots at x = +-Width/4
{
  const built = build({ Flues: 2 });
  const pots = parts(built, "Pot");
  check(pots.length === 2, "two flues give two pots");
  const cx = pots.map((p) => (boundsOf(p.faces)!.min[0] + boundsOf(p.faces)!.max[0]) / 2).sort((a, b) => a - b);
  check(near(cx[0], -225, 1e-3) && near(cx[1], 225, 1e-3), `the pots stand centred at x = +-Width/4 (${cx.map((c) => c.toFixed(1)).join(", ")})`);
  const hollowAll = 900 * 450 * 6500 - 2 * 225 * 225 * 600;
  check(Math.abs(volOf(built, "Stack") - hollowAll) / hollowAll < 0.1, "two flues: the stack's top 600 is hollow by two flue areas, within 10%");
  check(soundAll(built), "two flues: every part closed");
}

// Bottom lifts everything
{
  const bb = boundsAll(build({ Bottom: 3000 }));
  check(near(bb.min[2], 3000) && near(bb.max[2], 9950), `Bottom 3000 lifts everything (${bb.min[2]} to ${bb.max[2]})`);
}

// Cap and Pots choices
{
  const none = build({ Cap: "None", Pots: "None" });
  check(none.solids.length === 2 && parts(none, "Stack").length === 2 && none.solids.every((p) => p.role === "Stack"), "None for Cap and Pots leaves only the stack");
  check(near(boundsAll(none).max[2], 6500), "with no pots and no cap the stack stands to Height");
  const flat = build({ Cap: "Flat Slab", Pots: "Square", Flues: 2 });
  check(parts(flat, "Slab").length === 1, "a Flat Slab is one part");
  const sb = boundsRole(flat, "Slab");
  check(near(sb.min[0], -500) && near(sb.max[0], 500) && near(sb.min[2], 6425) && near(sb.max[2], 6500), `the flat slab oversails 50 mm and is 75 thick (${sb.min[0]} to ${sb.max[0]}, z ${sb.min[2]} to ${sb.max[2]})`);
  check(soundAll(flat), "a Flat Slab with square pots: every part closed");
  check(parts(flat, "Pot").length === 2 && near(boundsRole(flat, "Pot").max[2], 6950), "square pots stand on the slab, two of them");
  const round = build({ Cap: "Corbelled", Pots: "Round", PotHeight: 450 });
  check(parts(round, "Pot").every((p) => p.faces.length === 16 * 4), "round pots are 16-sided hollow tubes, 64 faces");
}

// Flashing: a 150 high band following a 35 degree roof through the stack at 4500
{
  const built = build({ Flashing: true, RoofPitch: 35, RoofAt: 4500 });
  const fl = parts(built, "Flashing");
  check(fl.length === 1 && fl[0].material === "Zinc", "the flashing is one Zinc part");
  check(soundAll(built), "with flashing, every part is closed");
  const fb = boundsRole(built, "Flashing");
  check(fb.max[1] > 225 && fb.min[1] < -225, "the flashing stands 3 mm proud of the faces on both sides");
  const slope = Math.tan((35 * Math.PI) / 180);
  check(near(fb.min[2], 4500 - slope * 453, 1e-6), `the band's low edge follows the slope: lowest at the far end, z ${fb.min[2].toFixed(1)}`);
  check(fb.max[2] - fb.min[2] > 150, "the band is 150 high and sloped");
}

// Fireplace: a recess into the front, a hearth in front, a lintel
{
  const plain = build({});
  const fire = build({ Fireplace: true });
  check(volOf(fire, "Stack") < volOf(plain, "Stack"), "the fireplace takes volume out of the stack");
  const hb = boundsRole(fire, "Hearth");
  check(near(hb.min[1], -225 - 450) && near(hb.max[1], -225), "the hearth lies in front of the stack (-y)");
  check(near(hb.max[2] - hb.min[2], 100) && near(hb.max[0] - hb.min[0], 1100), "the hearth is 1100 x 450 x 100");
  check(parts(fire, "Lintel").length === 1 && near(boundsRole(fire, "Lintel").min[2], 650), "a lintel stands over the opening, at the opening's head");
  check(soundAll(fire), "with a fireplace, every part is closed");
  check(build({ Fireplace: true, Cap: "None", Pots: "None" }).solids.length === 5, "a fireplace with no cap or pots has its body, lintel, stack top and hearth");
}

// problem(): the starting settings are fine, bad settings are refused
{
  check(kind.problem?.(valuesOf(kind)) === null, "the starting settings are good");
  check(kind.problem?.(valuesOf(kind, { Flues: 3 })) !== null, "problem() refuses three flues that don't fit in 900");
  check(kind.problem?.(valuesOf(kind, { Flues: 2 })) === null, "two flues fit in 900");
  check(kind.problem?.(valuesOf(kind, { Height: 400 })) !== null, "problem() refuses a Height under 600");
  check(kind.problem?.(valuesOf(kind, { Fireplace: true, OpeningWidth: 800 })) !== null, "problem() refuses a fireplace opening wider than the stack less 225");
  check(kind.problem?.(valuesOf(kind, { Fireplace: true, OpeningWidth: 600 })) === null, "a 600 opening in the stack is fine");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
