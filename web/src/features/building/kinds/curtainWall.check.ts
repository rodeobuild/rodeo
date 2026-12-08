// Checks the Curtain Wall kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/curtainWall.check.ts
// Builds the kind with given settings and tests the solids (volumes, bounds, closed parts), the
// bays, glass area, the panel rows, each System's parts, the follow rule and problem().

import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { boundsOf, volume, type Built, type SolidPart } from "../kit.ts";
import { curtainWall, parsePanels } from "./curtainWall.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const ctx = contextOf(50, "Millimeters");
const kind: BuildingKind = curtainWall;
const build = (given: Record<string, string | number | boolean> = {}): Built => renderBuilding(kind, given, ctx);
const part = (built: Built, role: string): SolidPart | undefined => built.solids.find((p) => p.role === role);
const vol = (built: Built, role: string): number => volume(part(built, role)!.faces);
const boundsAll = (built: Built) => boundsOf(built.solids.flatMap((p) => p.faces))!;
const boundsOfPart = (built: Built, role: string) => boundsOf(part(built, role)!.faces)!;
const dataOf = (built: Built, field: string): string => String(built.data?.[field] ?? "");
/** the number at the start of a worked-out value, such as "9.654 m²" */
const leading = (s: string): number => parseFloat(s);

// the starting wall: 4 bays of 1000, one transom at 2100
// (the glass pane sizes below are 1 mm in from the frame on every side: 948 wide, 2023 and 523 high)
const GLASS_START = 4 * (948 * 2023 + 948 * 523) * 24;
{
  const built = build({});
  check(dataOf(built, "Bays").startsWith("4 at"), `the starting wall has 4 bays (${dataOf(built, "Bays")})`);
  check(built.solids.every((p) => volume(p.faces) > 0), "every part of the starting wall is closed, faces out");
  const bb = boundsAll(built);
  check(near(bb.min[2], 0) && near(bb.max[2], 2700), `the starting wall stands from z 0 to 2700 (${bb.min[2]} to ${bb.max[2]})`);
  check(near(bb.min[1], -75) && near(bb.max[1], 75), `the starting wall is within y +-75 (${bb.min[1]} to ${bb.max[1]})`);
  check(near(bb.min[0], -25) && near(bb.max[0], 4025), `the end uprights run 25 mm either side of x 0 and 4000 (${bb.min[0]} to ${bb.max[0]})`);
  check(near(vol(built, "Mullion"), 5 * 50 * 150 * 2700), "five uprights of 50 x 150 x 2700 at x 0, 1000, 2000, 3000, 4000");
  const tr = boundsOfPart(built, "Transom");
  check(near(tr.min[2], 2075) && near(tr.max[2], 2125), `the transom runs at z 2100 (${tr.min[2]} to ${tr.max[2]})`);
  check(near(vol(built, "Transom"), 4 * 950 * 50 * 150), "four transom segments, one per bay, between the uprights");
  check(near(vol(built, "Head"), 4 * 950 * 50 * 150) && near(vol(built, "Sill"), 4 * 950 * 50 * 150), "a head and a sill of four segments each (the perimeter frame)");
  // glass against the clear openings: bays of 1000 less 50 mm mullions, rows less the frame widths
  const clearArea = 4 * (1000 - 50) * ((2075 - 50) + (2650 - 2125));
  check(Math.abs(leading(dataOf(built, "GlassArea")) - clearArea / 1e6) <= 0.02 * (clearArea / 1e6), `glass area is within 2% of the clear openings (${dataOf(built, "GlassArea")} against ${(clearArea / 1e6).toFixed(3)} m2)`);
  check(near(vol(built, "Glass"), GLASS_START, 1e-6), "the eight glass panes are 24 thick and sit 1 mm in from the frame");
  const gb = boundsOfPart(built, "Glass");
  check(near(gb.min[1], -12) && near(gb.max[1], 12), "the glass sits on the centre line, 24 thick, inside the mullions' 150 depth");
  check(part(built, "Panel") === undefined && part(built, "Door Frame") === undefined && part(built, "Track") === undefined, "the starting wall has no panels, doors or tracks");
  check(dataOf(built, "FrameLength") === ctx.len(13500 + 3800 * 3), `FrameLength is the uprights, transoms, head and sill (${dataOf(built, "FrameLength")})`);
  check(built.plan.length === 15 && built.plan.filter((p) => p.shape.kind === "polygon").length === 5, "the starting plan is two frame faces, five section rectangles and eight glass lines");
  check(!built.plan.some((p) => p.shape.kind === "text"), "no Mark, no text in plan");
}

// bays: 4100 gives 5 bays of 820
{
  const built = build({ Length: 4100 });
  check(dataOf(built, "Bays").startsWith("5 at"), `Length 4100 gives 5 bays (${dataOf(built, "Bays")})`);
  check(near(vol(built, "Mullion"), 6 * 50 * 150 * 2700), "Length 4100 has six uprights, the ends included");
  check(near(boundsAll(built).max[0], 4125), "Length 4100 ends its end upright at x 4125");
}

// Bottom lifts everything
{
  const bb = boundsAll(build({ Bottom: 3000 }));
  check(near(bb.min[2], 3000) && near(bb.max[2], 5700), `Bottom 3000 lifts the wall (${bb.min[2]} to ${bb.max[2]})`);
}

// Panels: a door, a solid, an open bay
{
  const door = build({ Panels: "2, 1 = Door" });
  check(part(door, "Door Frame") !== undefined && part(door, "Handle") !== undefined, "a Door row gives a door leaf with a handle");
  check(near(vol(door, "Sill"), 3 * 950 * 50 * 150), "a door has no sill under it: three sill segments of four");
  const dbb = boundsOfPart(door, "Door Frame");
  check(near(dbb.min[2], 0) && near(dbb.max[2], 2075), `the door leaf stands from the floor to the transom (${dbb.min[2]} to ${dbb.max[2]})`);
  check(dbb.min[0] >= 1025 - 0.5 && dbb.max[0] <= 1975 + 0.5, `the door leaf stays in its bay, between the mullions (${dbb.min[0]} to ${dbb.max[0]})`);
  check(dbb.min[1] < -400, `the open door leaf stands out to the -y side (${dbb.min[1]})`);
  const solid = build({ Panels: "1, 2 = Solid" });
  check(near(vol(solid, "Panel"), 948 * 60 * 523), `the solid panel is 948 x 60 x 523 (${vol(solid, "Panel")})`);
  check(part(solid, "Panel")!.material === "Aluminium", "the panel takes PanelMat, Aluminium");
  const open = build({ Panels: "3, 1 = Open" });
  check(near(vol(open, "Glass"), GLASS_START - 948 * 2023 * 24, 1e-6), "an Open bay has its glass pane left out");
  check(open.solids.every((p) => volume(p.faces) > 0), "an Open bay builds, every part closed");
}

// the other systems
{
  const frameless = build({ System: "Frameless Glass", BayWidth: 1200, GlassThk: 12 });
  check(part(frameless, "Mullion") === undefined && part(frameless, "Transom") === undefined, "Frameless has no mullion or transom parts");
  check(part(frameless, "Channel") !== undefined && part(frameless, "Glass") !== undefined, "Frameless has channels and glass");
  check(near(vol(frameless, "Glass"), (995 + 990 + 990 + 995) * 12 * (2700 - 22)), "Frameless panels are 995, 990, 990, 995 wide, 12 thick, with 10 mm joints");
  const fbb = boundsAll(frameless);
  check(fbb.min[2] >= -0.001 && fbb.max[2] <= 2700.001, "Frameless stands within its height");

  const sliding = build({ System: "Sliding Doors" });
  check(part(sliding, "Transom") === undefined && part(sliding, "Mullion") === undefined, "Sliding Doors has no transom or mullion parts");
  check(part(sliding, "Track") !== undefined && vol(sliding, "Track") > 0, "Sliding Doors has a head track and a sill track");
  const lbb = boundsOfPart(sliding, "Leaf Frame");
  check(lbb.min[1] >= -75 && lbb.max[1] <= 75, "sliding leaves stay within the track depth");

  const bifold = build({ System: "Bifold Doors" });
  check(part(bifold, "Handle") !== undefined, "Bifold leaves each have a handle");
  check(bifold.solids.some((p) => p.role === "Leaf Frame" && p.faces.length > 0), "Bifold Doors has its leaves");

  const shop = build({ System: "Shopfront", Transoms: "300, 2100", Panels: "*, 1 = Solid; 2, 1 = Door; 2, 2 = Open" });
  check(part(shop, "Door Frame") !== undefined, "a Shopfront has its door");
  check(near(vol(shop, "Panel"), 3 * 948 * 60 * 223), "a Shopfront's stall riser is solid in the three bays that aren't the door (51 to 274 high)");
  check(near(boundsOfPart(shop, "Door Frame").max[2], 2075), "the shopfront door runs up to the transom at 2100");
  for (const sys of ["Stick (Mullions and Transoms)", "Frameless Glass", "Sliding Doors", "Bifold Doors", "Shopfront"]) {
    const b = build({ System: sys, BayWidth: sys === "Frameless Glass" ? 1200 : 1000, Transoms: "300, 2100", Panels: "" });
    check(b.solids.every((p) => volume(p.faces) > 0), `${sys} builds, every part closed`);
    const bb = boundsAll(b);
    check(bb.min[2] >= -0.001 && bb.max[2] <= 2700.001, `${sys} stands within its height (${bb.min[2]} to ${bb.max[2]})`);
  }
}

// follow: choosing a system writes its settings
{
  const sf = kind.follow?.(valuesOf(kind, { System: "Frameless Glass" }), ["System"]) ?? {};
  check(sf.GlassThk === 12 && sf.Frame === false && sf.Transoms === "", "choosing Frameless Glass writes 12 mm glass, no frame and no transoms");
  const sh = kind.follow?.(valuesOf(kind, { System: "Shopfront" }), ["System"]) ?? {};
  check(sh.Transoms === "300, 2100" && String(sh.Panels).includes("Door"), "choosing Shopfront writes its transoms and its door");
  const st = kind.follow?.(valuesOf(kind, { System: "Stick (Mullions and Transoms)" }), ["System"]) ?? {};
  check(st.Transoms === "2100" && st.BayWidth === 1000 && st.Panels === "", "choosing Stick writes 2100 transoms and no panels");
  check(Object.keys(kind.follow?.(valuesOf(kind, { BayWidth: 900 }), ["BayWidth"]) ?? {}).length === 0, "a setting that doesn't select a system writes nothing");
}

// the panel rows read
{
  check(parsePanels("2, 1 = Door; 1, 2 = Solid").rows.length === 2, "two panel rows read");
  check(parsePanels("*, 1 = Solid").rows[0].bay === "*", "a bay of * reads as every bay");
  check(parsePanels("2, 1 = Brick").bad !== null, "an unknown kind is not a panel row");
}

// problem(): the starting settings are good, bad settings are refused
{
  check(kind.problem?.(valuesOf(kind)) === null, "the starting settings are good");
  check(kind.problem?.(valuesOf(kind, { Length: 200 })) !== null, "problem() refuses a Length under 300");
  check(kind.problem?.(valuesOf(kind, { Height: 200 })) !== null, "problem() refuses a Height under 300");
  check(kind.problem?.(valuesOf(kind, { Transoms: "5000" })) !== null, "problem() refuses a transom height outside the wall");
  check(kind.problem?.(valuesOf(kind, { Transoms: "0" })) !== null, "problem() refuses a transom at the floor");
  check(kind.problem?.(valuesOf(kind, { Transoms: "2100, 2150" })) !== null, "problem() refuses transoms less than 100 apart");
  check(kind.problem?.(valuesOf(kind, { Panels: "5, 1 = Solid" })) !== null, "problem() refuses a panel row naming a bay that doesn't exist");
  check(kind.problem?.(valuesOf(kind, { Panels: "1, 3 = Door" })) !== null, "problem() refuses a panel row naming a row that doesn't exist");
  check(kind.problem?.(valuesOf(kind, { Panels: "1, 1 = Brick" })) !== null, "problem() refuses a panel row it can't read");
  check(kind.problem?.(valuesOf(kind, { Panels: "2, 1 = Door; 1, 2 = Solid" })) === null, "problem() takes the two-row example");
  check(valuesProblem(kind, { System: "Curved" }) !== null, "a System that isn't on the list is refused");
  check(valuesProblem(kind, { BayWidth: 50 }) !== null, "a Bay Width under 100 is refused");
}

// from(): a dragged line sets the length when it is over 300 mm
{
  const a = kind.from?.({ kind: "linear", length: 5000 }, valuesOf(kind)) ?? {};
  check(a.Length === 5000, "a line dragged 5000 mm long sets Length to 5000");
  check(Object.keys(kind.from?.({ kind: "linear", length: 200 }, valuesOf(kind)) ?? {}).length === 0, "a line under 300 mm long sets nothing");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
