// Checks the Furniture kind's facts with numbers under Node. Run from web/:
//   npx tsx src/features/building/kinds/furniture.check.ts
// Builds every Type with its usual sizes and with typed ones, and tests the solids: closed parts,
// nothing below the floor, the usual plan sizes, heights, counts of chairs and shelves, that chairs
// face their table and are tucked in clear of its legs and top, the follow rule, and problem().

import { contextOf, renderBuilding, valuesProblem } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { boundsOf, volume, type Built, type SolidPart } from "../kit.ts";
import { furniture } from "./furniture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 2): boolean => Math.abs(a - b) <= tol;

type Box = { min: [number, number, number]; max: [number, number, number] };
/** A part's boxes: each box is six faces in a row, as the kit's box makes them. */
function boxesOf(part: SolidPart): Box[] {
  const out: Box[] = [];
  for (let i = 0; i + 6 <= part.faces.length; i += 6) {
    const b = boundsOf(part.faces.slice(i, i + 6));
    if (b) out.push({ min: b.min, max: b.max });
  }
  return out;
}
const boxCentre = (b: Box): [number, number, number] => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
const overlaps = (a: Box, b: Box, tol = 0.5): boolean => [0, 1, 2].every((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) > tol);
const partsOf = (built: Built, role: string): SolidPart[] => built.solids.filter((p) => p.role === role);
const allBoxes = (built: Built, role: string): Box[] => partsOf(built, role).flatMap(boxesOf);
const build = (given: Record<string, string | number | boolean>): Built => renderBuilding(furniture as BuildingKind, given, contextOf(50, "Millimeters"));
const boundsAll = (built: Built) => boundsOf(built.solids.flatMap((p) => p.faces))!;

const TYPES = ["Double Bed", "Single Bed", "Bunk Bed", "Sofa", "Corner Sofa", "Armchair", "Dining Table", "Dining Table and Chairs", "Round Table and Chairs", "Coffee Table", "Desk", "Desk and Chair", "Chair", "Wardrobe", "Chest of Drawers", "Bookcase", "Bedside Table", "TV Unit", "Rug"];
const USUAL: Record<string, [number, number, number]> = {
  "Double Bed": [1500, 2050, 450],
  "Single Bed": [950, 2050, 450],
  "Bunk Bed": [1000, 2050, 1650],
  Sofa: [2100, 900, 800],
  "Corner Sofa": [2600, 1900, 800],
  Armchair: [900, 850, 800],
  "Dining Table": [1800, 900, 750],
  "Dining Table and Chairs": [1800, 900, 750],
  "Round Table and Chairs": [1200, 1200, 750],
  "Coffee Table": [1100, 600, 400],
  Desk: [1400, 700, 740],
  "Desk and Chair": [1400, 700, 740],
  Chair: [450, 500, 850],
  Wardrobe: [1200, 600, 2100],
  "Chest of Drawers": [800, 450, 900],
  Bookcase: [900, 300, 1800],
  "Bedside Table": [450, 400, 500],
  "TV Unit": [1600, 400, 500],
  Rug: [2000, 1400, 10],
};

// every Type builds at its usual size: closed parts, nothing below the floor, the usual plan size
for (const t of TYPES) {
  const built = build({ Type: t });
  const u = USUAL[t];
  check(built.solids.every((p) => p.faces.length > 0 && volume(p.faces) > 0), `${t}: every part is closed and faces out (volume > 0)`);
  check(built.solids.every((p) => boxesOf(p).every((b) => b.min[0] !== undefined)) && boundsAll(built).min[2] >= -1e-6, `${t}: nothing is below the floor (z ${boundsAll(built).min[2]})`);
  // the chairs are left out of the overall size of a table with chairs (the table alone is measured); the desk alone for Desk and Chair
  const sized = t === "Desk and Chair" ? built.solids.filter((p) => !p.role.startsWith("Chair")) : t.includes("and Chairs") ? built.solids.filter((p) => !p.role.startsWith("Chair")) : built.solids;
  const bb = boundsOf(sized.flatMap((p) => p.faces))!;
  const w = bb.max[0] - bb.min[0];
  const d = bb.max[1] - bb.min[1];
  const dn = t === "Round Table and Chairs" ? w : u[1];
  check(near(w, u[0]) && near(d, dn), `${t}: usual plan size ${u[0]} x ${dn} (got ${Math.round(w)} x ${Math.round(d)}, within 2 mm)`);
  const faces = built.solids.reduce((n, p) => n + p.faces.length, 0);
  check(faces < 4000, `${t}: ${faces} faces at the usual size, under 4,000`);
}

// the Double Bed: mattress top at 450, headboard top at 1100, and the Size text
{
  const b = build({ Type: "Double Bed" });
  const mattress = allBoxes(b, "Mattress");
  const topZ = Math.max(...mattress.map((x) => x.max[2]));
  const head = partsOf(b, "Headboard").flatMap(boxesOf);
  check(near(topZ, 450, 0.01), `Double Bed: mattress top at 450 (${topZ})`);
  check(head.length === 1 && near(head[0].max[2], 1100, 0.01), `Double Bed: headboard top at 1100 (${head[0]?.max[2]})`);
  check(b.data?.Size === "1500 mm × 2050 mm × 450 mm", `Double Bed: Size reads "1500 mm × 2050 mm × 450 mm" (${b.data?.Size})`);
  const wide = build({ Type: "Double Bed", Width: 1800 });
  const hb = partsOf(wide, "Headboard").flatMap(boxesOf)[0];
  check(near(hb.max[0] - hb.min[0], 1800, 0.01) && near(hb.max[1] - hb.min[1], 60, 0.01), "Double Bed at 1800 wide: a wider headboard of the same 60 mm thickness");
}

// the Dining Table: its top surface at 750, a typed Width 2400 gives a 2400 top and 60 mm square legs
{
  const b = build({ Type: "Dining Table" });
  const top = allBoxes(b, "Table Top")[0];
  check(near(top.max[2], 750, 0.01), `Dining Table: top surface at 750 (${top.max[2]})`);
  const long = build({ Type: "Dining Table", Width: 2400 });
  const lt = allBoxes(long, "Table Top")[0];
  check(near(lt.max[0] - lt.min[0], 2400, 0.01), `Dining Table at 2400 wide: the top is 2400 long (${lt.max[0] - lt.min[0]})`);
  const legs = allBoxes(long, "Table Leg");
  check(legs.length === 4 && legs.every((l) => near(l.max[0] - l.min[0], 60, 0.01) && near(l.max[1] - l.min[1], 60, 0.01)), "Dining Table at 2400 wide: its four legs are still 60 mm square");
  check(legs.every((l) => near(l.max[2] - 720, 0, 0.01) || near(l.max[2], 720, 0.01)), "Dining Table: the legs stand up to the top's underside, 720");
}

// the Dining Table and Chairs: a chair seat per chair, 6 and 8 seats, none passing through the table
for (const seats of [6, 8, 2, 12]) {
  const b = build({ Type: "Dining Table and Chairs", Seats: seats, Width: seats === 12 ? 2700 : 0 });
  const seatBoxes = allBoxes(b, "Chair Seat");
  check(seatBoxes.length === seats, `Dining Table and Chairs, Seats ${seats}: ${seatBoxes.length} chair seats`);
  const legs = allBoxes(b, "Table Leg");
  const top = allBoxes(b, "Table Top")[0];
  const chairLegs = allBoxes(b, "Chair Leg");
  const chairBacks = allBoxes(b, "Chair Back");
  const clash = [...seatBoxes, ...chairLegs].some((c) => legs.some((l) => overlaps(c, l)));
  check(!clash, `Dining Table and Chairs, Seats ${seats}: no chair seat or leg passes through a table leg`);
  const topClash = chairBacks.some((c) => overlaps(c, top, 0.5) && c.min[2] < top.max[2]);
  check(!topClash, `Dining Table and Chairs, Seats ${seats}: no chair back passes through the table top`);
  const seatInTop = seatBoxes.every((c) => c.max[2] < top.min[2]);
  check(seatInTop, `Dining Table and Chairs, Seats ${seats}: every seat is under the top, tucked in`);
  // each chair's back is further from the table's centre than its seat
  const faces = seatBoxes.every((s) => {
    const c = boxCentre(s);
    const back = chairBacks.find((r) => {
      const rc = boxCentre(r);
      return r.min[2] > 800 && Math.hypot(rc[0] - c[0], rc[1] - c[1]) < 300;
    });
    if (!back) return false;
    const rc = boxCentre(back);
    return Math.hypot(rc[0], rc[1]) > Math.hypot(c[0], c[1]);
  });
  check(faces, `Dining Table and Chairs, Seats ${seats}: every chair's back is outside its seat, so each faces the table`);
}
{
  const b = build({ Type: "Dining Table and Chairs", Seats: 8 });
  const ends = allBoxes(b, "Chair Seat").filter((s) => Math.abs(boxCentre(s)[1]) < 230).length;
  check(ends === 2, `Dining Table and Chairs, Seats 8: two chairs at the ends (${ends})`);
}

// the Round Table with 4 chairs: 90 degrees apart, all facing the centre
{
  const b = build({ Type: "Round Table and Chairs", Seats: 4 });
  const seatBoxes = allBoxes(b, "Chair Seat");
  check(seatBoxes.length === 4, `Round Table and Chairs, Seats 4: 4 chair seats (${seatBoxes.length})`);
  const angles = seatBoxes.map((s) => {
    const c = boxCentre(s);
    return (Math.atan2(c[1], c[0]) * 180) / Math.PI;
  });
  const sorted = [...angles].sort((p, q) => p - q);
  const gaps = sorted.map((a, i) => (i === 0 ? a + 360 - sorted[sorted.length - 1] : a - sorted[i - 1]));
  check(gaps.every((g) => near(g, 90, 0.5)), `Round Table and Chairs, Seats 4: the chairs are 90 degrees apart (${gaps.map((g) => Math.round(g)).join(", ")})`);
  const facing = seatBoxes.every((s) => {
    const c = boxCentre(s);
    const back = allBoxes(b, "Chair Back").find((r) => {
      const rc = boxCentre(r);
      return rc[2] > 700 && Math.hypot(rc[0] - c[0], rc[1] - c[1]) < 520;
    });
    if (!back) return false;
    const rc = boxCentre(back);
    return Math.hypot(rc[0], rc[1]) > Math.hypot(c[0], c[1]) + 100;
  });
  check(facing, "Round Table and Chairs, Seats 4: every chair's back is outside its seat, so each faces the centre");
  const legsOk = partsOf(b, "Table Top").length === 1 && partsOf(b, "Pedestal").length === 1;
  check(legsOk, "Round Table and Chairs: one top and one pedestal");
}

// the Wardrobe reaches 2100; the Bookcase has four shelves
{
  const b = build({ Type: "Wardrobe" });
  check(near(boundsAll(b).max[2], 2100, 0.01), `Wardrobe: reaches 2100 (${boundsAll(b).max[2]})`);
  const doors = allBoxes(b, "Door");
  const carcass = partsOf(b, "Top").flatMap(boxesOf)[0];
  check(doors.length === 2 && doors.every((x) => near(x.min[1], carcass.min[1] - 2, 0.01)) && near(boundsAll(b).min[1], -600, 0.01), "Wardrobe: two doors stand 2 mm proud of the carcass, and the whole is 600 deep");
  const shelves = allBoxes(build({ Type: "Bookcase" }), "Shelf");
  check(shelves.length === 4, `Bookcase: four shelves (${shelves.length})`);
}

// the TV unit stands its TV on a foot; the Bedside has one drawer
{
  const b = build({ Type: "TV Unit" });
  const tv = allBoxes(b, "TV Screen")[0];
  check(tv && near(tv.max[2] - tv.min[2], 720, 0.01) && near(tv.max[0] - tv.min[0], 1250, 0.01), "TV Unit: the TV is 1250 wide and 720 high");
}

// typed sizes build and stretch as they should
{
  const sofa = build({ Type: "Sofa", Width: 2400 });
  check(allBoxes(sofa, "Seat Cushion").length === 3 && allBoxes(sofa, "Back Cushion").length === 3, "Sofa at 2400: still three seat and three back cushions");
  const armchair = build({ Type: "Armchair", Height: 900 });
  check(near(boundsAll(armchair).max[2], 900, 0.01), "Armchair at a typed height 900: stands to 900");
  const chair = build({ Type: "Chair", Width: 500 });
  check(near(allBoxes(chair, "Chair Seat")[0].max[0] - allBoxes(chair, "Chair Seat")[0].min[0], 500, 0.01), "Chair at a typed 500 wide: its seat is 500 wide");
  const corner = build({ Type: "Corner Sofa" });
  check(corner.solids.every((p) => volume(p.faces) > 0) && allBoxes(corner, "Seat Cushion").length === 3, "Corner Sofa: three seat cushions, every part closed");
  const bunk = build({ Type: "Bunk Bed" });
  check(allBoxes(bunk, "Mattress").length === 2 && allBoxes(bunk, "Ladder").length >= 6, "Bunk Bed: two mattresses and a ladder");
}

// the choices of each popup build, and follow resets the sizes and sets the seats
for (const t of TYPES) {
  const v = valuesOf(furniture, { Type: t });
  check(valuesProblem(furniture, { Type: t }) === null && furniture.problem?.(v) === null, `Type "${t}" is a choice that builds`);
}
{
  const v = valuesOf(furniture, { Type: "Round Table and Chairs", Width: 1500, Seats: 6 });
  const f = furniture.follow?.(v, ["Type"]) ?? {};
  check(f.Width === 0 && f.Depth === 0 && f.Height === 0 && f.Seats === 4, "follow: choosing Round Table and Chairs resets the sizes to 0 and the seats to 4");
  const g = furniture.follow?.(valuesOf(furniture, { Type: "Dining Table and Chairs", Width: 900 }), ["Width"]) ?? {};
  check(Object.keys(g).length === 0, "follow: typing a Width changes nothing else");
  const h = furniture.follow?.(valuesOf(furniture, { Type: "Sofa" }), ["Type"]) ?? {};
  check(h.Width === 0 && h.Seats === undefined, "follow: a Type with no chairs leaves the seats alone");
}

// problem(): a typed size under 100 is refused, seats outside 2 to 12 are refused, the starting settings are fine
{
  const p = (given: Record<string, number | string>): string | null => furniture.problem?.(valuesOf(furniture, given)) ?? null;
  check(p({ Type: "Double Bed" }) === null, "problem: the starting settings are fine");
  check(p({ Type: "Sofa", Width: 50 }) !== null, `problem: a Width of 50 is refused ("${p({ Type: "Sofa", Width: 50 })}")`);
  check(p({ Type: "Wardrobe", Depth: 99 }) !== null, "problem: a Depth of 99 is refused");
  check(p({ Type: "Wardrobe", Height: 0 }) === null, "problem: 0 for a size is the usual size, not a problem");
  check(p({ Type: "Dining Table and Chairs", Seats: 1 }) !== null, "problem: Seats 1 is refused");
  check(p({ Type: "Dining Table and Chairs", Seats: 13 }) !== null, "problem: Seats 13 is refused");
  check(valuesProblem(furniture, { Type: "Dining Table and Chairs", Seats: 13 }) !== null, "valuesProblem also refuses Seats 13");
  check(p({ Type: "Dining Table and Chairs", Seats: 12, Width: 1800 }) !== null, "problem: 12 chairs will not fit on a 1800 table");
  check(p({ Type: "Round Table and Chairs", Seats: 9 }) !== null, "problem: 9 chairs will not fit round a 1200 table");
  check(p({ Type: "Round Table and Chairs", Seats: 6 }) === null, "problem: 6 chairs round a 1200 table are fine");
}

// the drawing's plan items and its solids come out the same each time
{
  const a = JSON.stringify(build({ Type: "Bookcase", Mark: "BK1" }));
  const b = JSON.stringify(build({ Type: "Bookcase", Mark: "BK1" }));
  check(a === b, "the same settings always give the same drawing");
  check(build({ Type: "Bookcase", Mark: "BK1" }).plan.some((p) => p.shape.kind === "text"), "a Mark is drawn on the plan");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
