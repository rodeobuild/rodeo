// Checks the Column kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/column.check.ts
// Builds the kind with given settings and tests the solids (volumes, heights, closed parts), the
// plan's items, the Shape choices, the follow rule for material, and problem().

import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { boundsOf, volume, type Built } from "../kit.ts";
import { column } from "./column.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const ctx = contextOf(50, "Millimeters");
const kind: BuildingKind = column;
const build = (given: Record<string, string | number | boolean> = {}): Built => renderBuilding(kind, given, ctx);
const boundsAll = (built: Built) => boundsOf(built.solids.flatMap((p) => p.faces))!;
const part = (built: Built, role: string) => built.solids.find((p) => p.role === role);

const SHAPES = ["Rectangular", "Round", "Steel I-Section", "Steel Box", "Classical"];

// the starting column
{
  const built = build({});
  const shaft = part(built, "Shaft")!;
  check(near(volume(shaft.faces), 300 * 300 * 2700), "a starting column of 300 x 300 x 2700 has volume 300 x 300 x 2700 mm3");
  const bb = boundsAll(built);
  check(near(bb.min[2], 0) && near(bb.max[2], 2700), `the starting column stands from z 0 to 2700 (${bb.min[2]} to ${bb.max[2]})`);
  check(built.solids.length === 1 && built.plan.length === 3, "the starting column is one shaft and its plan is the section and the centre cross");
  check(built.data?.Area === ctx.area(90000) && built.data?.Volume === ctx.volume(300 * 300 * 2700), "the starting Area and Volume are worked out");
  check(built.solids.every((p) => volume(p.faces) > 0), "every part of the starting column is closed, faces out");
}

// Bottom lifts everything
{
  const bb = boundsAll(build({ Bottom: 500 }));
  check(near(bb.min[2], 500) && near(bb.max[2], 3200), `Bottom 500 lifts the column by 500 (${bb.min[2]} to ${bb.max[2]})`);
}

// Base and capital stay within the overall height
{
  const built = build({ Base: true, Capital: true });
  const bb = boundsAll(built);
  check(near(bb.min[2], 0) && near(bb.max[2], 2700), `with a base and capital, the overall height is still 2700 (${bb.min[2]} to ${bb.max[2]})`);
  const shaft = part(built, "Shaft")!;
  const sb = boundsOf(shaft.faces)!;
  check(near(sb.min[2], 150) && near(sb.max[2], 2550), `the shaft stands on the base and under the capital (${sb.min[2]} to ${sb.max[2]})`);
  check(["Plinth", "Shaft", "Capital"].every((r) => part(built, r)), "a base and capital each have their part");
  check(near(volume(part(built, "Plinth")!.faces), 450 * 450 * 150), "the base is a square plinth of its size and height");
}

// Round, 64 sides
{
  const built = build({ Shape: "Round", Sides: 64 });
  const want = Math.PI * 150 * 150 * 2700;
  check(near(volume(part(built, "Shaft")!.faces), want, 0.01), "a round column of 64 sides is within 1% of pi r2 h");
  check(typeof built.data?.Area === "string" && built.data.Area !== "", "a round column's Area is written");
}

// Steel I-Section
{
  const built = build({ Shape: "Steel I-Section", Width: 200, Depth: 300, Flange: 15, Web: 10 });
  const want = (2 * 200 * 15 + (300 - 2 * 15) * 10) * 2700;
  check(near(volume(part(built, "Shaft")!.faces), want), `a steel I-section's volume is (2 W Flange + (D - 2 Flange) Web) H = ${want}`);
  check(near(boundsAll(built).max[2], 2700), "a steel I-section stands to its height");
}

// Steel Box, hollow
{
  const built = build({ Shape: "Steel Box", Width: 300, Depth: 200, Web: 10 });
  const want = (300 * 200 - 280 * 180) * 2700;
  check(near(volume(part(built, "Shaft")!.faces), want), `a steel box is hollow: volume (W D - (W - 2t)(D - 2t)) H = ${want}`);
  check(volume(part(built, "Shaft")!.faces) < 300 * 200 * 2700 / 2, "a steel box is well under half a solid box of its outline");
}

// Classical
{
  const built = build({ Shape: "Classical" });
  check(["Plinth", "Base", "Shaft", "Capital"].every((r) => part(built, r)), "a Classical column has a plinth, base, shaft and capital");
  check(built.solids.every((p) => volume(p.faces) > 0), "every part of a Classical column is closed, faces out");
  const bb = boundsAll(built);
  check(near(bb.min[2], 0) && near(bb.max[2], 2700), `a Classical column's top is at Height (${bb.min[2]} to ${bb.max[2]})`);
  const shaft = boundsOf(part(built, "Shaft")!.faces)!;
  check(near(shaft.max[0], 150) && near(shaft.min[0], -150), "a Classical shaft is 300 across at its foot");
  const top = build({ Shape: "Classical", Height: 3000 });
  check(near(boundsAll(top).max[2], 3000), "a taller Classical column still stands to Height");
}

// every shape, with and without base and capital, lifted or not
{
  let ok = true;
  for (const shape of SHAPES) {
    for (const base of [false, true]) {
      for (const cap of [false, true]) {
        for (const bottom of [0, 500]) {
          const built = build({ Shape: shape, Base: base, Capital: cap, Bottom: bottom });
          const bb = boundsAll(built);
          const sound = built.solids.every((p) => volume(p.faces) > 0);
          const height = near(bb.min[2], bottom) && near(bb.max[2], bottom + 2700);
          if (!sound || !height) {
            ok = false;
            console.log(`     ${shape} base ${base} cap ${cap} bottom ${bottom}: sound ${sound}, z ${bb.min[2]} to ${bb.max[2]}`);
          }
        }
      }
    }
  }
  check(ok, "every shape, with and without base and capital, is sound and stands from Bottom to Bottom + Height");
}

// Mark and plan
{
  check(build({ Mark: "C1" }).plan.some((p) => p.shape.kind === "text"), "a Mark is written beside the column in plan");
  check(!build({}).plan.some((p) => p.shape.kind === "text"), "no Mark, no text in plan");
  check(build({ Base: true, BaseSize: 450 }).plan.some((p) => p.shape.kind === "polyline"), "a base larger than the shaft is dashed in plan");
}

// settings: the choices, the sizes, the follow rule
{
  check(valuesProblem(kind, { Sides: 4 }) !== null, "Sides under 8 is refused");
  check(kind.problem?.(valuesOf(kind)) === null, "the starting settings are good");
  check(kind.problem?.(valuesOf(kind, { Height: 50 })) !== null, "problem() refuses a Height under 100");
  check(kind.problem?.(valuesOf(kind, { Width: 10 })) !== null, "problem() refuses a size under 20");
  check(kind.problem?.(valuesOf(kind, { Shape: "Steel I-Section", Flange: 200 })) !== null, "problem() refuses flanges thicker than half the depth");
  check(kind.problem?.(valuesOf(kind, { Shape: "Classical", Height: 200 })) !== null, "problem() refuses a Classical column under 1.3 diameters high");
  check(kind.problem?.(valuesOf(kind, { Base: true, BaseHeight: 2700 })) !== null, "problem() refuses a base that leaves no shaft");
  check(kind.follow?.(valuesOf(kind, { Shape: "Steel I-Section", Material: "Concrete" }), ["Shape"])?.Material === "Steel", "choosing a steel shape sets Material to Steel");
  check(kind.follow?.(valuesOf(kind, { Shape: "Classical", Material: "Concrete" }), ["Shape"])?.Material === "Stone", "choosing Classical sets Material to Stone");
  check(Object.keys(kind.follow?.(valuesOf(kind, { Shape: "Steel Box", Material: "Oak" }), ["Shape"]) ?? {}).length === 0, "a material of one's own is kept");
  check(part(build({ Shape: "Round", Sides: 64 }), "Shaft")!.faces.length === 66, "a 64-sided round shaft is 64 sides and two caps");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
