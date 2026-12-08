// Checks the Kitchen Units kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/kitchen.check.ts
// Builds the kind with given settings and tests the solids (volumes, bounds, face counts of the
// boxes, closed parts), the worktop and its area, the layouts and popups, and problem().

import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import { boundsOf, volume, type Built, type Face } from "../kit.ts";
import { kitchen } from "./kitchen.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const ctx = contextOf(50, "Millimeters");
type Given = Record<string, string | number | boolean>;
const build = (given: Given = {}): Built => renderBuilding(kitchen, given, ctx);
/** The faces of every part with this role, one list. */
const facesOf = (built: Built, role: string): Face[] => built.solids.filter((p) => p.role === role).flatMap((p) => p.faces);
const boundsF = (faces: Face[]) => boundsOf(faces)!;
const allFaces = (built: Built): Face[] => built.solids.flatMap((p) => p.faces);
/** Each closed box is six faces: how many boxes a part's faces make. */
const boxes = (faces: Face[]): number => faces.length / 6;

// the starting settings
{
  const built = build({});
  check(built.data?.Units === "5", "a starting run of 3000 is 5 units");
  check(built.data?.WorktopArea === ctx.area(3040 * 620), `the starting worktop area is (3000 + 2 x 20) x (600 + 20) = ${ctx.area(3040 * 620)}`);
  const wt = boundsF(facesOf(built, "Worktop"));
  check(near(wt.min[0], -20) && near(wt.max[0], 3020), `the worktop overhangs 20 at both ends (${wt.min[0]} to ${wt.max[0]})`);
  check(near(wt.min[1], -620) && near(wt.max[1], 0), `the worktop overhangs 20 at the front and runs to the wall (${wt.min[1]} to ${wt.max[1]})`);
  check(near(wt.max[2], 910), `the worktop's top is at BaseHeight + WorktopThk = 910 (${wt.max[2]})`);
  check(near(wt.min[2], 870), "the worktop sits on the carcass top at 870");
  check(allFaces(built).every((f) => f.every((_, i) => i % 3 !== 2 || f[i] >= -1e-6)), "nothing is below z = 0 (every corner)");
  check(built.solids.every((p) => volume(p.faces) > 0), "every part of the starting run is closed, its faces facing out");
  check(boxes(facesOf(built, "Door")) === 10, "5 units of 600 wide, each with two doors: 10 doors");
  check(boxes(facesOf(built, "Carcass")) === 5, "5 carcasses, one per unit");
  check(near(boundsF(facesOf(built, "Door")).min[1], -600), "the doors stand on the front, at y = -Depth (-600)");
  check(near(boundsF(facesOf(built, "Handle")).min[1], -636), "the bar handles stand off the fronts to y = -636 (30 mm off, 6 mm bar)");
  check(near(boundsF(facesOf(built, "Plinth")).min[1], -550) && near(boundsF(facesOf(built, "Plinth")).max[2], 150), "the plinth is 150 high and set back 50 mm from the fronts (y = -550)");
  check(built.plan.length > 0 && built.plan.every((p) => p.shape.kind !== "polygon" || p.shape.points.length >= 3), "the plan has its outline and divisions");
}

// unit width: 3100 gives 6 units of 516.67, each wider than 450 so two doors each
{
  const built = build({ Length: 3100 });
  check(built.data?.Units === "6", "a length of 3100 is 6 units");
  const bb = boundsF(allFaces(built));
  check(near(bb.min[0], -20) && near(bb.max[0], 3120), "a 3100 run's worktop runs from -20 to 3120");
  check(boxes(facesOf(built, "Door")) === 12, "6 units of 516.67, each wider than 450, have two doors each: 12 doors");
  const carcass = boundsF(facesOf(built, "Carcass"));
  check(near(carcass.min[0], 0) && near(carcass.max[0], 3100), "the carcasses run from 0 to 3100");
  check(near(volume(facesOf(built, "Carcass")), 3100 * 582 * 720), "the carcasses' volume is 3100 x 582 x 720");
}

// a unit of 300 has one door
{
  const built = build({ UnitWidth: 300 });
  check(built.data?.Units === "10" && boxes(facesOf(built, "Door")) === 10, "units of 300 are one door each (10 doors on a 3000 run)");
}

// Base and Wall Units
{
  const built = build({ Layout: "Base and Wall Units" });
  const carcass = facesOf(built, "Carcass");
  const wallCarcass = carcass.filter((f) => f.filter((_, i) => i % 3 === 2).every((z) => z >= 1399));
  const wb = boundsF(wallCarcass);
  check(near(wb.min[2], 1400) && near(wb.max[2], 2120), `the wall units run from z = 1400 to 2120 (${wb.min[2]} to ${wb.max[2]})`);
  check(near(wb.min[1], -302) && near(wb.max[1], 0), `the wall carcass is 320 deep from the back, less its 18 mm front (${wb.min[1]} to ${wb.max[1]})`);
  const wallDoors = facesOf(built, "Door").filter((f) => f.filter((_, i) => i % 3 === 2).every((z) => z >= 1399));
  check(near(boundsF(wallDoors).min[1], -320), `the wall doors stand 320 from the back (${boundsF(wallDoors).min[1]})`);
  check(built.solids.every((p) => volume(p.faces) > 0), "every part of a run with wall units is closed");
  check(built.plan.some((p) => p.shape.kind === "polyline" && p.shape.points.length >= 4), "the wall units' front edge is a dashed line in plan");
}

// Island
{
  const built = build({ Layout: "Island", Sink: "Double Bowl", Hob: "5 Ring" });
  const wt = boundsF(facesOf(built, "Worktop"));
  check(near(wt.max[0] - wt.min[0], 3040) && near(wt.max[1] - wt.min[1], 640), `an island's worktop is (L + 40) x (Depth + 40) = 3040 x 640 (${wt.max[0] - wt.min[0]} x ${wt.max[1] - wt.min[1]})`);
  check(near((wt.min[1] + wt.max[1]) / 2, 0), "an island's worktop is centred on y = 0");
  check(built.data?.WorktopArea === ctx.area(3040 * 640), "an island's WorktopArea is (L + 40) x (Depth + 40)");
  check(boundsF(facesOf(built, "Door")).max[1] < 0 && near(boundsF(facesOf(built, "Door")).min[1], -300), "an island's fronts are on its -y side only (y from -300)");
  check(boundsF(facesOf(built, "Carcass")).max[1] > 299 && near(boundsF(facesOf(built, "Carcass")).max[1], 300), "an island's back is finished, the carcass runs to y = 300");
  check(facesOf(built, "Upstand").length === 0, "an island has no upstand");
  check(facesOf(built, "Carcass").length > 0 && !built.solids.some((p) => p.role === "Wall Unit"), "an island has no wall units");
  check(built.solids.every((p) => volume(p.faces) > 0), "every part of an island is closed");
}

// Tall Units reach 2100
{
  const built = build({ Layout: "Tall Units" });
  check(near(boundsF(facesOf(built, "Carcass")).max[2], 2100), "tall units reach z = 2100");
  check(facesOf(built, "Worktop").length === 0 && facesOf(built, "Sink").length === 0, "tall units have no worktop, sink or hob");
  check(boxes(facesOf(built, "Door")) === 10, "two doors each one above the other: 5 units, 2 doors each");
  check(built.solids.every((p) => volume(p.faces) > 0), "every part of the tall units is closed");
}

// Drawers, Mixed, Handleless
{
  const drawers = build({ Doors: "Drawers" });
  check(boxes(facesOf(drawers, "Drawer Front")) === 15 && facesOf(drawers, "Door").length === 0, "Drawers: each of 5 base units has 3 drawers");
  const mixed = build({ Doors: "Mixed" });
  check(boxes(facesOf(mixed, "Drawer Front")) === 3 && boxes(facesOf(mixed, "Door")) === 8, "Mixed on 5 units: the third unit has 3 drawers, the other four 2 doors each");
  const hl = build({ Handles: "Handleless" });
  check(!hl.solids.some((p) => p.role === "Handle"), "handleless fronts have no handles");
  check(near(boundsF(facesOf(hl, "Door")).max[2], 850), "a handleless front stops 20 below the worktop (850): the shadow gap");
  const knob = build({ Handles: "Knob" });
  check(facesOf(knob, "Handle").length > 0 && boundsF(facesOf(knob, "Handle")).min[1] > -640, "knobs stand off the fronts and are on them");
}

// the sink and the hob
{
  const built = build({ Sink: "Single Bowl", SinkAt: 900, Hob: "4 Ring", HobAt: 2100 });
  const sink = boundsF(facesOf(built, "Sink"));
  check(near(sink.max[2], 912), `the sink's rim stands 2 mm proud of the worktop (top ${sink.max[2]})`);
  check(near(sink.min[0], 900 - 250) && near(sink.max[0], 900 + 250), "a single bowl sink is 500 wide, centred at SinkAt");
  check(near(volume(facesOf(built, "Hob")), 580 * 510 * 5), "the hob is a 580 x 510 plate 5 mm thick");
  check(facesOf(built, "Hob Ring").length > 0 && boundsF(facesOf(built, "Hob Ring")).max[2] > 915, "the hob has ring marks standing 1 mm proud of the glass");
  check(built.solids.every((p) => volume(p.faces) > 0), "every part with a sink and a hob is closed");
  const five = build({ Hob: "5 Ring" });
  check(facesOf(five, "Hob Ring").length > facesOf(build({ Hob: "4 Ring" }), "Hob Ring").length, "a 5 ring hob has more rings than a 4 ring");
  const bowl = build({ Sink: "Bowl and a Half", SinkAt: 1500 });
  check(near(boundsF(facesOf(bowl, "Sink")).max[0] - boundsF(facesOf(bowl, "Sink")).min[0], 760), "a bowl and a half sink is 760 wide");
  const tap = boundsF(facesOf(built, "Tap"));
  check(tap.max[2] > 1200 && tap.max[2] < 1250, `a tap stands about 300 above the worktop (top ${tap.max[2]})`);
}

// every popup choice builds, with sound solids
{
  const layouts = ["Base Units", "Base and Wall Units", "Tall Units", "Island"];
  const doors = ["Doors", "Drawers", "Mixed"];
  const handles = ["Bar", "Knob", "Handleless"];
  const sinks = ["None", "Single Bowl", "Bowl and a Half", "Double Bowl"];
  const hobs = ["None", "4 Ring", "5 Ring"];
  let made = 0;
  let bad = "";
  for (const layout of layouts)
    for (const d of doors)
      for (const h of handles)
        for (const s of sinks)
          for (const hb of hobs) {
            const given: Given = { Layout: layout, Doors: d, Handles: h, Sink: s, Hob: hb, Length: 3600, UnitWidth: 450 };
            try {
              const built = build(given);
              made++;
              if (!built.solids.every((p) => volume(p.faces) > 0 && boundsF(p.faces).min[2] >= -1e-6)) bad = `${JSON.stringify(given)} has an open part or one below the floor`;
            } catch (err) {
              bad = `${JSON.stringify(given)}: ${(err as Error).message}`;
            }
          }
  check(made === 4 * 3 * 3 * 4 * 3 && bad === "", `all ${made} combinations of layout, doors, handles, sink and hob build with closed parts (${bad || "none failed"})`);
}

// problem()
{
  const v = (given: Given) => valuesProblem(kitchen, given);
  check(kitchen.problem!(valuesOf(kitchen, {})) === null, "the starting settings draw");
  check(kitchen.problem!(valuesOf(kitchen, { Length: 200 })) !== null, "problem() refuses a Length under 300");
  check(kitchen.problem!(valuesOf(kitchen, { Depth: 250 })) !== null, "problem() refuses a Depth under 300");
  check(kitchen.problem!(valuesOf(kitchen, { Sink: "Single Bowl", SinkAt: 3500 })) !== null, "problem() refuses a sink whose centre is off the run");
  check(kitchen.problem!(valuesOf(kitchen, { Hob: "4 Ring", HobAt: -100 })) !== null, "problem() refuses a hob whose centre is off the run");
  check(kitchen.problem!(valuesOf(kitchen, { Sink: "Single Bowl", SinkAt: 900, Hob: "4 Ring", HobAt: 1000 })) !== null, "problem() refuses a sink and a hob that overlap");
  check(v({ Handles: "Floating" }) !== null, "a popup's value that isn't a choice is refused");
  check(v({ UnitWidth: 50 }) !== null, "a unit under 100 mm wide is refused");
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
