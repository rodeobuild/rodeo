// Checks the Beam kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/beam.check.ts
// Builds the kind with given settings and tests the solids (volumes, bounds, closed parts), the
// shapes, slope, end plates, flitch, the follow rule, the plan, and problem().

import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { boundsOf, volume, type Built, type SolidPart } from "../kit.ts";
import { beam } from "./beam.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const ctx = contextOf(50, "Millimeters");
const kind: BuildingKind = beam;
const build = (given: Record<string, string | number | boolean> = {}): Built => renderBuilding(kind, given, ctx);
const parts = (built: Built, role: string): SolidPart[] => built.solids.filter((p) => p.role === role);
const volOf = (built: Built, role: string): number => parts(built, role).reduce((s, p) => s + volume(p.faces), 0);
const boundsAll = (built: Built) => boundsOf(built.solids.flatMap((p) => p.faces))!;
const boundsRole = (built: Built, role: string) => boundsOf(parts(built, role).flatMap((p) => p.faces))!;
const soundAll = (built: Built): boolean => built.solids.every((p) => volume(p.faces) > 0);

// the starting beam: 4000 x 100 x 250, underside at 2400
{
  const built = build({});
  check(built.solids.length === 1 && soundAll(built), "the starting beam is one closed solid");
  check(near(volume(built.solids[0].faces), 1e8), "the starting beam is 4000 x 100 x 250 = 1e8 mm3");
  const bb = boundsAll(built);
  check(near(bb.min[2], 2400) && near(bb.max[2], 2650), `the starting beam stands from z 2400 to 2650 (${bb.min[2]} to ${bb.max[2]})`);
  check(near(bb.min[0], 0) && near(bb.max[0], 4000) && near(bb.min[1], -50) && near(bb.max[1], 50), "the starting beam runs from x 0 to 4000, centred on y 0");
  check(built.data?.Weight === "50 kg", `the starting beam weighs 50 kg (${built.data?.Weight})`);
  check(built.data?.Size === "100 × 250", `the size reads 100 × 250 (${built.data?.Size})`);
  const dashed = built.plan.filter((p) => p.shape.kind === "polyline");
  check(dashed.length === 2 && dashed.some((p) => p.weight === 0.18) && dashed.some((p) => p.weight === 0.13), "the plan's outline and centre line are dashed");
  check(built.plan.filter((p) => p.shape.kind === "line").length === 2, "a bearing line at each end");
  check(!built.plan.some((p) => p.shape.kind === "text"), "no Mark, no text in plan");
}

// a steel I-section: flanges and web
{
  const built = build({ Shape: "Steel I-Section" });
  const want = (2 * 100 * 12 + (250 - 2 * 12) * 8) * 4000;
  check(near(volOf(built, "Flange") + volOf(built, "Web"), want), `a steel I-section's volume is (2 W F + (D - 2 F) Web) L = ${want}`);
  check(soundAll(built) && built.solids.length === 3, "a steel I-section is three closed parts");
  check(built.data?.Weight === `${Math.round((want / 1e9) * 7850)} kg`, `a steel I-section weighs volume x 7850 (${built.data?.Weight})`);
  const flangeTop = boundsRole(built, "Flange");
  check(near(flangeTop.max[2], 2650) && near(flangeTop.min[2], 2400), "the flanges run the beam's full depth");
}

// Slope 10: the far end is higher by 4000 tan 10 = 705.3, the plan length stays 4000
{
  const built = build({ Slope: 10 });
  const rise = 4000 * Math.tan((10 * Math.PI) / 180);
  const bb = boundsAll(built);
  check(near(bb.max[0], 4000) && near(bb.min[0], 0), "a sloped beam's plan length stays 4000");
  check(near(bb.max[2], 2650 + rise, 1e-6), `the far end is higher by ${rise.toFixed(1)} (top at ${bb.max[2].toFixed(1)})`);
  check(near(bb.min[2], 2400), "the near end's underside stays at Bottom");
  check(soundAll(built), "a sloped beam is closed, faces out");
  const minus = boundsAll(build({ Slope: -10 }));
  check(near(minus.max[2], 2650), "a negative slope drops the far end, so the near end is the top");
}

// Bottom lifts it
{
  const bb = boundsAll(build({ Bottom: 3000 }));
  check(near(bb.min[2], 3000) && near(bb.max[2], 3250), `Bottom 3000 lifts the beam (${bb.min[2]} to ${bb.max[2]})`);
}

// Flitch: two timbers of (W - 10)/2 with a 10 mm steel plate between: three parts
{
  const built = build({ Shape: "Flitch (Timber and Steel)", Width: 140, Depth: 300 });
  check(built.solids.length === 3, `a flitch has three parts (${built.solids.length})`);
  const timbers = parts(built, "Timber");
  check(timbers.length === 2, "a flitch has two timbers");
  const tw = timbers.map((p) => {
    const b = boundsOf(p.faces)!;
    return b.max[1] - b.min[1];
  });
  check(tw.every((w) => near(w, 65)), `each timber is (140 - 10) / 2 = 65 wide (${tw.join(", ")})`);
  check(near(volOf(built, "Steel Plate"), 10 * 300 * 4000), "the steel plate is 10 x 300 x 4000");
  check(parts(built, "Steel Plate")[0].material === "Steel", "the plate is steel");
  check(soundAll(built), "a flitch is closed, faces out");
}

// Steel Channel: the web at the back, the C facing +y
{
  const built = build({ Shape: "Steel Channel", Width: 100, Depth: 200, Flange: 10, Web: 8 });
  const web = boundsRole(built, "Web");
  check(near(web.min[1], -50) && near(web.max[1], -42), "the channel's web is at the -y back");
  const flange = boundsRole(built, "Flange");
  check(near(flange.max[1], 50), "the channel's flanges reach forward to +y");
  check(soundAll(built), "a steel channel is closed, faces out");
}

// Steel Box: hollow
{
  const built = build({ Shape: "Steel Box", Width: 200, Depth: 200, Web: 10 });
  const want = (200 * 200 - 180 * 180) * 4000;
  check(near(volOf(built, "Wall"), want), `a steel box is hollow: (W D - (W - 2t)(D - 2t)) L = ${want}`);
  check(soundAll(built), "a steel box is closed, faces out");
}

// the other shapes build, and the solid ones are one part
{
  for (const shape of ["Timber", "Glulam", "Concrete", "Lintel (Concrete)"]) {
    const built = build({ Shape: shape, Width: 150, Depth: 150 });
    check(built.solids.length === 1 && soundAll(built), `${shape} is one closed part`);
    check(near(volume(built.solids[0].faces), 150 * 150 * 4000), `${shape} is 150 x 150 x 4000`);
  }
  check(build({ Shape: "Glulam" }).data?.Weight === `${Math.round(0.1 * 480)} kg`, "glulam weighs 480 kg/m3");
  check(build({ Shape: "Concrete" }).data?.Weight === `${Math.round(0.1 * 2400)} kg`, "concrete weighs 2400 kg/m3");
}

// End plates: on steel only, two parts, 20 larger than the section
{
  const steel = build({ Shape: "Steel I-Section", EndPlates: true });
  const plates = parts(steel, "End Plate");
  check(plates.length === 2, "steel with end plates has two more parts");
  const pb = boundsOf(plates[0].faces)!;
  check(near(pb.max[1] - pb.min[1], 120) && near(pb.max[0] - pb.min[0], 10), "an end plate is 10 thick and 20 larger than the 100 flange");
  check(near(boundsOf(plates[1].faces)!.min[0], 4000), "the second plate sits beyond x 4000");
  check(soundAll(steel), "steel with end plates is closed");
  check(parts(build({ EndPlates: true }), "End Plate").length === 0, "end plates are not added to a timber beam");
}

// follow: a shape sets its material, unless the user chose one
{
  check(kind.follow?.(valuesOf(kind, { Shape: "Steel Box" }), ["Shape"])?.Material === "Steel", "a steel shape sets Material to Steel");
  check(kind.follow?.(valuesOf(kind, { Shape: "Concrete" }), ["Shape"])?.Material === "Concrete", "concrete sets Material to Concrete");
  check(kind.follow?.(valuesOf(kind, { Shape: "Glulam" }), ["Shape"])?.Material === "Oak", "glulam sets Material to Oak");
  check(kind.follow?.(valuesOf(kind, { Shape: "Timber" }), ["Shape"])?.Material === "Softwood Framing", "timber sets Material to Softwood Framing");
  check(Object.keys(kind.follow?.(valuesOf(kind, { Shape: "Steel Box", Material: "Walnut" }), ["Shape"]) ?? {}).length === 0, "a material of one's own is kept");
}

// problem(): the starting settings are good, bad ones refused
{
  check(kind.problem?.(valuesOf(kind)) === null, "the starting settings are good");
  check(kind.problem?.(valuesOf(kind, { Length: 50 })) !== null, "problem() refuses a Length under 100");
  check(kind.problem?.(valuesOf(kind, { Width: 10 })) !== null, "problem() refuses a section under 20");
  check(kind.problem?.(valuesOf(kind, { Shape: "Steel I-Section", Flange: 200 })) !== null, "problem() refuses flanges thicker than half the depth");
  check(valuesProblem(kind, { Slope: 50 }) !== null, "a slope over 45 degrees is refused");
  check(valuesProblem(kind, { Slope: -45 }) === null, "a slope of -45 is allowed");
}

// from(): a dragged line sets the length when it is over 300 mm
{
  check(kind.from?.({ kind: "linear", length: 5000 }, valuesOf(kind))?.Length === 5000, "a line dragged 5000 mm sets Length to 5000");
  check(Object.keys(kind.from?.({ kind: "linear", length: 200 }, valuesOf(kind)) ?? {}).length === 0, "a line under 300 mm sets nothing");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
