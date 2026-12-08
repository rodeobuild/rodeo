// Checks the Roof kind under Node. Run from web/:
//   npx tsx src/features/building/kinds/roof.check.ts
// The roof's levels are worked out here from the formulas of its eave and bearing (the square eave
// by default), so the solid's heights are checked against numbers, not against the builder's own.

import type { Pt, RecordValue } from "../../../core/index.ts";
import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf } from "../kind.ts";
import { boundsOf, ringArea, volume, type Built, type Face, type SolidPart } from "../kit.ts";
import { roof } from "./roof.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

const RECT: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 4000 },
  { x: 0, y: 4000 },
];
const L: Pt[] = [
  { x: 0, y: 0 },
  { x: 8000, y: 0 },
  { x: 8000, y: 4000 },
  { x: 4000, y: 4000 },
  { x: 4000, y: 9000 },
  { x: 0, y: 9000 },
];
const ctx = contextOf(50, "Millimeters");
const build = (given: Record<string, RecordValue> = {}, outline: Pt[] = RECT): Built =>
  renderBuilding(roof, { Path: JSON.stringify(outline), ...given }, ctx);
const part = (b: Built, role: string): SolidPart | undefined => b.solids.find((p) => p.role === role);
const faces = (b: Built, role: string): Face[] => part(b, role)?.faces ?? [];
const maxZ = (fs: readonly Face[]): number => boundsOf(fs)!.max[2];
const minZ = (fs: readonly Face[]): number => boundsOf(fs)!.min[2];
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const problemOf = (given: Record<string, RecordValue>, outline: Pt[] = RECT): string | null => roof.problem?.(valuesOf(roof, { Path: JSON.stringify(outline), ...given })) ?? null;
const planLines = (b: Built) => b.plan.flatMap((p) => (p.shape.kind === "line" ? [p.shape] : []));
const lineLengths = (b: Built) => planLines(b).map((l) => ({ len: Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y), dx: Math.abs(l.b.x - l.a.x), dy: Math.abs(l.b.y - l.a.y) }));
const texts = (b: Built) => b.plan.filter((p) => p.shape.kind === "text").length;
const roofPlanArea = (b: Built): number => {
  const poly = b.plan.find((p) => p.shape.kind === "polygon" && !!p.fill);
  return poly && poly.shape.kind === "polygon" ? Math.abs(ringArea(poly.shape.points)) : 0;
};

// the levels of a square eave, from the settings: the top of the eave, the eave's lowest point, the ridge
const levels = (pitchDeg: number, bearing = 2700, overhang = 450, inset = 100, thickness = 250) => {
  const p = (pitchDeg * Math.PI) / 180;
  const plumb = thickness / Math.cos(p);
  const top0 = bearing + plumb - (overhang + inset) * Math.tan(p);
  return { top0, eaveLow: top0 - thickness * Math.cos(p), ridge: top0 + 2450 * Math.tan(p) };
};

// the starting settings build
const starting = build({}, RECT);
check(!problemOf({}, RECT), "the starting settings are not a problem");
check(starting.solids.map((p) => p.role).join(",") === "Roof,Fascia,Gutter", `a hip roof has a roof, fascia and gutter (${starting.solids.map((p) => p.role).join(", ")})`);
check(starting.solids.every((p) => volume(p.faces) > 0), "every part of the starting roof is closed and faces out");

// hip: levels, plan, fascia and gutter
{
  const lv = levels(35);
  const roofFs = faces(starting, "Roof");
  check(near(minZ(roofFs), lv.eaveLow, 1), `the hip's lowest point is the eave's underside (${minZ(roofFs).toFixed(1)} vs ${lv.eaveLow.toFixed(1)} mm)`);
  check(near(maxZ(roofFs), lv.ridge, 1), `the hip's ridge is ${maxZ(roofFs).toFixed(1)} mm up, as its pitch gives (${lv.ridge.toFixed(1)} mm)`);
  check(minZ(roofFs) < 2700 && maxZ(roofFs) > 2700, "the solid reaches below Bearing Height and above it");
  check(maxZ(roofFs) > lv.top0 && minZ(roofFs) < lv.top0, "the ridge is higher than the eave");
  check(near(roofPlanArea(starting), (6000 + 900) * (4000 + 900), 1e-3 * (6900 * 4900)), `the plan covers (6000 + 900) x (4000 + 900) mm: ${roofPlanArea(starting)}`);
  const ridge = lineLengths(starting).find((l) => l.dy < 1e-6 && near(l.len, 2000, 1e-3));
  check(!!ridge, "a hip roof over 6000 x 4000 has a 2000 mm ridge in plan");
  check(planLines(starting).length >= 5, `its hips and ridge are in plan (${planLines(starting).length} lines)`);
  check(faces(starting, "Fascia").length === 24, `the fascia runs along the four eaves: 4 closed boards of 6 faces (${faces(starting, "Fascia").length})`);
  check(faces(starting, "Gutter").length === 72, `the gutter runs along the four eaves: 4 troughs of 18 faces (${faces(starting, "Gutter").length})`);
  const fb = boundsOf(faces(starting, "Fascia"))!;
  check(near(fb.min[0], -470, 1) && near(fb.max[2], lv.top0, 1) && near(fb.min[2], lv.top0 - 175, 1), `the fascia hangs 20 mm outside the eave, from its top edge down 175 mm (x ${fb.min[0].toFixed(1)}, top ${fb.max[2].toFixed(1)})`);
  const gb = boundsOf(faces(starting, "Gutter"))!;
  check(near(gb.min[0], -580, 1) && near(gb.max[2], lv.top0 - 10, 1) && near(gb.min[2], lv.top0 - 70, 1), `the gutter sits just outside the fascia, 110 wide and 60 deep, under the roof's edge (x ${gb.min[0].toFixed(1)}, top ${gb.max[2].toFixed(1)})`);
  check(starting.data?.RoofArea !== undefined && starting.data?.PlanArea !== undefined && starting.data?.RidgeHeight !== undefined && starting.data?.EaveHeight !== undefined, "its four sizes are worked out");
}

// pitch: steeper is higher
{
  const r25 = maxZ(faces(build({ Pitch: 25 }), "Roof"));
  const r45 = maxZ(faces(build({ Pitch: 45 }), "Roof"));
  check(r45 > r25, `a steeper pitch gives a higher ridge (${r25.toFixed(0)} mm at 25, ${r45.toFixed(0)} mm at 45)`);
  check(near(r45, levels(45).ridge, 1) && near(r25, levels(25).ridge, 1), "the ridge heights at 25 and 45 degrees match the pitch formula");
}

// gable: the two shortest facing edges (2 and 4) are the gable ends; the ridge runs the whole length
{
  const formed = roof.follow?.(valuesOf(roof, { Path: JSON.stringify(RECT), Form: "Gable" }), ["Form"]) ?? {};
  check(formed.Gables === "2, 4", `Form Gable writes Gables "2, 4" on the 6000 x 4000 rectangle (got "${String(formed.Gables)}")`);
  const gable = build({ Form: "Gable", Gables: "2, 4" });
  check(same(part(gable, "Roof")?.faces, part(build({ Gables: "2, 4" }), "Roof")?.faces), "Gables \"2, 4\" builds what Form Gable builds");
  const ridge = lineLengths(gable).find((l) => l.dy < 1e-6 && near(l.len, 6900, 1e-3));
  check(!!ridge, "the gable roof's ridge runs the roof's whole length (6900 mm, overhang included)");
  check(faces(gable, "Fascia").length === 12 && faces(gable, "Gutter").length === 36, "a gable roof has 2 fascias and 2 gutters, one per eave run");
  check(volume(faces(gable, "Roof")) > 0, "the gable roof is closed");
  // the other pair of edges: gables on the long sides, the ridge across the short direction
  const long = build({ Gables: "1, 3" });
  check(!!lineLengths(long).find((l) => l.dx < 1e-6 && near(l.len, 4900, 1e-3)), "Gables \"1, 3\" gives gables on the 6000 mm sides, the ridge 4900 mm across");
  check(!same(part(long, "Roof")?.faces, part(gable, "Roof")?.faces), "\"1, 3\" and \"2, 4\" are different roofs");
  // the same roof drawn clockwise, its edges numbered as the Path is: 1 and 3 are now the 4000 mm edges
  const cw = [...RECT].reverse();
  // reversed, the 4000 mm sides are edges 2 and 4 again, so the same gables; the faces may start elsewhere
  const cwRoof = build({ Gables: "2, 4" }, cw);
  check(near(volume(faces(cwRoof, "Roof")), volume(faces(gable, "Roof")), 1e-6 * volume(faces(gable, "Roof"))) && !!lineLengths(cwRoof).find((l) => l.dy < 1e-6 && near(l.len, 6900, 1e-3)), "a clockwise outline numbers its edges as drawn, and builds the same roof");
  const followed = roof.follow?.(valuesOf(roof, { Path: JSON.stringify(RECT), Gables: "1, 3" }), ["Gables"]) ?? {};
  check(followed.Form === "Custom", `typing "1, 3" sets Form to Custom (got ${String(followed.Form)})`);
  check((roof.follow?.(valuesOf(roof, { Path: JSON.stringify(RECT), Gables: "2, 4" }), ["Gables"]) ?? {}).Form === "Gable", "typing \"2, 4\" sets Form to Gable");
  check((roof.follow?.(valuesOf(roof, { Path: JSON.stringify(RECT), Gables: "" }), ["Gables"]) ?? {}).Form === "Hip", "clearing Gables sets Form to Hip");
  check((roof.follow?.(valuesOf(roof, { Path: JSON.stringify(RECT), Form: "Hip", Gables: "" }), ["Form"]) ?? {}).Gables === "", "Form Hip clears Gables");
  check(same(build({ Form: "Hip" }).solids.map((p) => p.faces), starting.solids.map((p) => p.faces)), "Form Hip builds the starting roof");
  check(!!build({ Form: "Custom", Gables: "1" }) && !!build({ Form: "Custom", Gables: "1, 2" }), "Custom builds with one and with two gables typed");
  const lGable = roof.follow?.(valuesOf(roof, { Path: JSON.stringify(L), Form: "Gable" }), ["Form"]) ?? {};
  check(!!build({ Form: "Gable", ...lGable }, L), `an L-shaped outline builds as a gable roof too (Gables "${String(lGable.Gables)}")`);
}

// L-shape: valleys, every part closed, a fascia and gutter for each of its six edges
{
  const b = build({}, L);
  check(b.solids.every((p) => volume(p.faces) > 0), "the L-shaped roof's parts are all closed (volume > 0)");
  check(faces(b, "Fascia").length === 36 && faces(b, "Gutter").length === 108, "the L's six eaves each get a fascia and a gutter");
  check(lineLengths(b).some((l) => l.dx > 1 && l.dy > 1), "the L has diagonal hips and valleys in plan");
  // the L is 52 m2 with a perimeter of 34 m; grown 450 mm all round it is about 15 m2 more
  check(roofPlanArea(b) > 52e6 + 34000 * 450 * 0.9 && roofPlanArea(b) < 52e6 + 34000 * 450 * 1.1, `the L's plan area is its outline grown by the overhang (${roofPlanArea(b)})`);
  check(volume(faces(b, "Roof")) > 0, "the L's roof has volume");
}

// eaves: each profile builds; Double shows the fascia depth
{
  for (const eave of ["Square", "Vertical", "Horizontal", "Double"]) {
    const b = build({ Eave: eave });
    const r = faces(b, "Roof");
    check(volume(r) > 0 && minZ(r) < 2700 && maxZ(r) > 2700, `the ${eave} eave builds, and its solid reaches over and under Bearing Height`);
  }
  check(roof.fields.find((f) => f.name === "FasciaDepth")?.when?.(valuesOf(roof, { Eave: "Double" })) === true, "Fascia Depth shows for a Double eave");
  check(roof.fields.find((f) => f.name === "FasciaDepth")?.when?.(valuesOf(roof, { Eave: "Square" })) === false, "Fascia Depth hides for a Square eave");
  const vert = build({ Eave: "Vertical" });
  check(near(minZ(faces(vert, "Roof")), 2700 - 550 * Math.tan((35 * Math.PI) / 180), 1), "a vertical eave's lowest point is the eave height the bearing gives");
}

// gable walls: they stand under the gables, and the roof is the same with or without them
{
  const walled = build({ Form: "Gable", Gables: "2, 4", GableWall: 300 });
  check(faces(walled, "Gable Wall").length > 0 && volume(faces(walled, "Gable Wall")) > 0, "a gable wall is drawn under each gable, closed");
  check(same(faces(walled, "Roof"), faces(build({ Form: "Gable", Gables: "2, 4" }), "Roof")), "the roof is the same with its gable walls");
  check(!part(starting, "Gable Wall"), "no gable wall when its thickness is 0");
  check(part(walled, "Gable Wall")?.material === "Brick Red", "the gable wall takes its material");
}

// fascia and gutter off
{
  const bare = build({ Fascia: false, Gutter: false });
  check(bare.solids.map((p) => p.role).join(",") === "Roof", "with no fascia and no gutter there is only the roof");
  const fasciaOnly = build({ Gutter: false });
  check(!part(fasciaOnly, "Gutter") && !!part(fasciaOnly, "Fascia"), "the gutter goes off by itself");
}

// plan: edge numbers, Mark, dashed wall line
{
  check(texts(starting) === 0, "no text on the plan unless it's asked for");
  check(texts(build({ ShowEdgeNumbers: true })) === 4, "Show Edge Numbers writes each edge's number on the plan (4)");
  check(texts(build({ Mark: "R1" })) === 1, "a Mark writes one label");
  check(starting.plan.some((p) => p.shape.kind === "polyline"), "the wall line is drawn dashed");
  check(starting.plan.some((p) => p.shape.kind === "polygon" && p.weight === 0.25), "the roof's edge is drawn at 0.25");
}

// problems
{
  check(problemOf({}, RECT) === null, "no problem for the starting settings");
  check(!!problemOf({ Gables: "9" }), "an edge number past the outline is a problem");
  check(!!problemOf({ Gables: "1, x" }), "a Gables that isn't a list of numbers is a problem");
  check(!!problemOf({ Gables: "1, 2, 3, 4" }), "every edge a gable is a problem");
  check(!!problemOf({ Thickness: 0 }), "no thickness is a problem");
  check(!!problemOf({}, [{ x: 0, y: 0 }, { x: 5000, y: 0 }]), "an outline of two corners is a problem");
  check(!!valuesProblem(roof, { Pitch: 80 }) && !!valuesProblem(roof, { Pitch: 4 }), "a pitch outside 5 to 75 degrees is a problem");
  check(!!valuesProblem(roof, { Overhang: -5 }), "a negative overhang is a problem");
}

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exit(1);
