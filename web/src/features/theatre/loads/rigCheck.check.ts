// Checks rigCheck.ts under Node. Run from web/:
//   npx tsx src/features/theatre/loads/rigCheck.check.ts
// Every number below is worked by hand in its comment, in kg and mm, against the solver's answer.
//
// Members are straight along +x at y 0 unless a case says otherwise, widthMm 300 (so reach is 300 mm either side).

import assert from "node:assert/strict";
import type { Fixture } from "@rodeo.build/stage/fixture";
import { solveBeam } from "@rodeo.build/stage/loadBeam";
import type { RigHoist, RigLoad, RigMember, Rigging } from "../rigging/types.ts";
import { checkRig, SLICE_MM } from "./rigCheck.ts";

const TOL = 0.1;
/** as good as weightless, for a case about something else (0 is a weight that isn't set, which the status says) */
const LIGHT = 1e-6;
const near = (a: number, b: number, tol = TOL): void => assert.ok(Math.abs(a - b) <= tol, `expected ${b} got ${a}`);

function member(over: Partial<RigMember> & { id: string; lengthMm: number }): RigMember {
  return {
    kind: "truss",
    name: "",
    path: [
      { x: 0, y: 0 },
      { x: over.lengthMm, y: 0 },
    ],
    straight: true,
    widthMm: 300,
    heightMm: 6000,
    kgPerM: 0,
    maxPointKg: 0,
    maxSpreadKgPerM: 0,
    ...over,
  };
}

function hoist(id: string, x: number, y: number, capacityKg = 0, ownKg = 0, hoistId = `H${id}`): RigHoist {
  return { id, hoistId, at: { x, y }, capacityKg, ownKg };
}

function device(id: string, x: number, kg: number, position = "", heightMm = 6000, y = 0): Fixture {
  return { id, at: { x, y }, weightKg: kg, position, heightMm, label: `Lantern ${id}` } as unknown as Fixture;
}

function rig(members: RigMember[], hoists: RigHoist[] = [], loads: RigLoad[] = []): Rigging {
  return { members, hoists, loads };
}

function spread(id: string, x0: number, x1: number, kg: number, name = "Rigging load"): RigLoad {
  return { id, name, loadId: "", category: "", path: [{ x: x0, y: 0 }, { x: x1, y: 0 }], kg };
}

// 1. A uniform beam on 1 span: wL/2 at each end. Span 4000 mm, own weight 10 kg/m, so wL = 40 kg.
//    Reactions 20 and 20 (wL/2 each); total 40, which is the beam's weight.
{
  const r = checkRig(rig([member({ id: "m", lengthMm: 4000, kgPerM: 10 })], [hoist("a", 0, 0), hoist("b", 4000, 0)]), []);
  const m = r.members[0]!;
  near(m.hoists[0]!.reactionKg!, 20);
  near(m.hoists[1]!.reactionKg!, 20);
  near(m.ownKg, 40);
  assert.equal(m.status, "No capacity set");
}

// 2. A uniform beam on 2 equal spans (4000 mm each, 10 kg/m, wL = 40 kg per span): reactions 3/8, 10/8, 3/8 of wL,
//    so 15, 50, 15 kg. Total 80 kg = 10 kg/m x 8 m.
{
  const hs = [hoist("a", 0, 0, 1000), hoist("b", 4000, 0, 1000), hoist("c", 8000, 0, 1000)];
  const r = checkRig(rig([member({ id: "m", lengthMm: 8000, kgPerM: 10 })], hs), []);
  const m = r.members[0]!;
  near(m.hoists[0]!.reactionKg!, 15);
  near(m.hoists[1]!.reactionKg!, 50);
  near(m.hoists[2]!.reactionKg!, 15);
  near(m.hoists.reduce((s, h) => s + h.reactionKg!, 0), m.totalKg);
  assert.equal(m.status, "OK");
}

// 3. A uniform beam on 3 equal spans (wL = 40 kg per span): end reactions 0.4 wL = 16 kg, the two middle ones
//    1.1 wL = 44 kg. Total 120 kg = 10 kg/m x 12 m.
{
  const hs = [hoist("a", 0, 0, 1000), hoist("b", 4000, 0, 1000), hoist("c", 8000, 0, 1000), hoist("d", 12000, 0, 1000)];
  const r = checkRig(rig([member({ id: "m", lengthMm: 12000, kgPerM: 10 })], hs), []);
  const m = r.members[0]!;
  near(m.hoists[0]!.reactionKg!, 16);
  near(m.hoists[1]!.reactionKg!, 44);
  near(m.hoists[2]!.reactionKg!, 44);
  near(m.hoists[3]!.reactionKg!, 16);
  near(m.hoists.reduce((s, h) => s + h.reactionKg!, 0), 120);
}

// 4. An off-centre point load on a simple span: 100 kg at 1000 mm of a 4000 mm span, hoists at the ends.
//    Reactions: at the near end 100 x 3000/4000 = 75 kg, at the far end 100 x 1000/4000 = 25 kg.
//    The instrument is named for the member, so the check takes it whatever the distance.
{
  const r = checkRig(rig([member({ id: "m", lengthMm: 4000, name: "T1" })], [hoist("a", 0, 0), hoist("b", 4000, 0)]), [device("d", 1000, 100, "T1")]);
  const m = r.members[0]!;
  assert.equal(m.devices.length, 1);
  near(m.devices[0]!.alongMm, 1000);
  near(m.hoists[0]!.reactionKg!, 75);
  near(m.hoists[1]!.reactionKg!, 25);
}

// 5. A cantilever that lifts the far hoist: hoists at 0 and 1000, 100 kg at 4000 (3000 mm past the second hoist).
//    Moments about 0: R2 x 1000 = 100 x 4000, so R2 = 400 kg; R1 = 100 - 400 = -300 kg, an uplift: H1 lifts off.
{
  const hs = [hoist("a", 0, 0, 1000, 0, "H1"), hoist("b", 1000, 0, 350, 0, "H2")];
  const r = checkRig(rig([member({ id: "m", lengthMm: 4000, name: "T1", kgPerM: LIGHT })], hs), [device("d", 4000, 100, "T1")]);
  const m = r.members[0]!;
  near(m.hoists[0]!.reactionKg!, -300);
  near(m.hoists[1]!.reactionKg!, 400);
  assert.equal(m.hoists[0]!.lifts, true);
  // H2 carries 400 against its 350 limit: 50 kg over, and the words say H1 lifts off first
  near(m.hoists[1]!.overKg, 50);
  assert.equal(m.status, "H1 lifts off · H2 over by 50 kg");
  assert.equal(m.level, "bad");
}

// 6. A distributed load over the first half of a simple span: 200 kg spread over 0 to 2000 mm of a 4000 mm span,
//    hoists at the ends. Its middle is at 1000 mm, so the far hoist takes 200 x 1000/4000 = 50 kg, the near one 150 kg.
{
  const r = checkRig(rig([member({ id: "m", lengthMm: 4000 })], [hoist("a", 0, 0), hoist("b", 4000, 0)], [spread("L", 0, 2000, 200)]), []);
  const m = r.members[0]!;
  near(m.hoists[0]!.reactionKg!, 150);
  near(m.hoists[1]!.reactionKg!, 50);
  assert.equal(m.loads[0]!.fromMm, 0);
  assert.equal(m.loads[0]!.toMm, 2000);
}

// 7. A spread load over one span of a 2-span beam, cut into slices: the slices must give the same reactions as a
//    finer cut to 0.1 kg. Hand values for a uniform load of W over span 1 of two equal spans (length L):
//    R1 = 7/16 W, R2 = 10/16 W, R3 = -1/16 W (an uplift). With W = 400 kg: 175, 250 and -25 kg.
{
  const hs = [hoist("a", 0, 0), hoist("b", 4000, 0), hoist("c", 8000, 0)];
  const r = checkRig(rig([member({ id: "m", lengthMm: 8000 })], hs, [spread("L", 0, 4000, 400)]), []);
  const m = r.members[0]!;
  near(m.hoists[0]!.reactionKg!, 175);
  near(m.hoists[1]!.reactionKg!, 250);
  near(m.hoists[2]!.reactionKg!, -25);
  assert.equal(m.hoists[2]!.lifts, true);
  // the slices against a much finer cut, straight from the solver
  const fine = Array.from({ length: 400 }, (_, i) => ({ atMm: ((i + 0.5) * 4000) / 400, kg: 1 }));
  const ref = solveBeam(8000, [0, 4000, 8000], fine, 0).reactionsKg;
  m.hoists.forEach((h, i) => near(h.reactionKg!, ref[i]!));
  assert.ok(SLICE_MM > 0);
}

// 8. Two trusses crossing: one along x at y 0, height 6000; one along y at x 2000, height 4000. A lantern at (2000,
//    100) with no Position, at height 5500, is in reach of both. The heights are 500 and 1500 mm from it, so the
//    x truss takes it, though the y truss is nearer in plan. Heights go before distance.
{
  const a = member({ id: "a", lengthMm: 4000, heightMm: 6000 });
  const b = member({ id: "b", lengthMm: 4000, heightMm: 4000, path: [{ x: 2000, y: -2000 }, { x: 2000, y: 2000 }] });
  const r = checkRig(rig([a, b], [], []), [device("d", 2000, 80, "", 5500, 100)]);
  const ma = r.members.find((m) => m.member.id === "a")!;
  const mb = r.members.find((m) => m.member.id === "b")!;
  assert.equal(ma.devices.length, 1);
  assert.equal(mb.devices.length, 0);
}

// 9. Lb units: a hoist 50 kg over is said in lb: 50 x 2.20462 = 110.2, rounded up to 111 lb.
{
  const r = checkRig(rig([member({ id: "m", lengthMm: 4000, name: "T1", kgPerM: LIGHT })], [hoist("a", 0, 0, 350), hoist("b", 4000, 0, 350)]), [device("d", 2000, 400, "T1")]);
  const m = r.members[0]!;
  near(m.hoists[0]!.reactionKg!, 200);
  near(m.hoists[1]!.reactionKg!, 200);
  // 200 kg each on 350 kg hoists: nothing over
  assert.equal(m.status, "OK");
  // the same 400 kg on 150 kg hoists: 50 kg over each, which is 110.2 lb, said as 111 lb
  const lb = checkRig(rig([member({ id: "m", lengthMm: 4000, name: "T1", kgPerM: LIGHT })], [hoist("a", 0, 0, 150, 0, "H1"), hoist("b", 4000, 0, 150, 0, "H2")]), [device("d", 2000, 400, "T1")], true);
  assert.equal(lb.members[0]!.status, "H1 over by 111 lb · H2 over by 111 lb");
  const kg = checkRig(rig([member({ id: "m", lengthMm: 4000, name: "T1", kgPerM: LIGHT })], [hoist("a", 0, 0, 150, 0, "H1"), hoist("b", 4000, 0, 150, 0, "H2")]), [device("d", 2000, 400, "T1")]);
  assert.equal(kg.members[0]!.status, "H1 over by 50 kg · H2 over by 50 kg");
}

// 10. Total of reactions = total weight, every time: a few shapes, with uplifts and loads past the ends.
{
  const cases: Rigging[] = [
    rig([member({ id: "m", lengthMm: 8000, kgPerM: 12 })], [hoist("a", 0, 0), hoist("b", 3000, 0), hoist("c", 8000, 0)], [spread("L", 1000, 6000, 300), spread("K", 5000, 9000, 90)]),
    rig([member({ id: "m", lengthMm: 6000, kgPerM: 4 })], [hoist("a", 500, 0), hoist("b", 5500, 0)], [spread("L", 0, 6000, 500)]),
  ];
  for (const c of cases) {
    const devices = [device("d", 2000, 120, "", 6000), device("e", 9000, 60, "", 6000)];
    const r = checkRig(c, devices);
    const m = r.members[0]!;
    const hungPlusOwn = m.hungKg + m.ownKg;
    near(m.hoists.reduce((s, h) => s + h.reactionKg!, 0), hungPlusOwn, 0.01);
  }
}

// 11. Edge cases: a device past the end of its named member counts at the end; an unnamed far device is unassigned;
//     a bent member is weighed only; a member with no hoists says so; a lone hoist off the balance point says so.
{
  const straight = member({ id: "m", lengthMm: 4000, name: "T1", kgPerM: 5 });
  const bent = member({
    id: "bent",
    lengthMm: 3000,
    straight: false,
    path: [
      { x: 0, y: 10000 },
      { x: 2000, y: 10000 },
      { x: 2000, y: 11000 },
    ],
    kgPerM: 3,
  });
  const r = checkRig(rig([straight, bent], [hoist("a", 1000, 0, 1000)]), [device("past", 6000, 50, "T1"), device("far", 50000, 70, "")]);
  const s = r.members.find((m) => m.member.id === "m")!;
  near(s.devices[0]!.alongMm, 4000);
  assert.equal(r.unassignedFixtures.length, 1);
  assert.equal(r.unassignedFixtures[0]!.id, "far");
  // one hoist at 1000 of 4000: the truss balances at (50 x 4000 + 20 x 2000) / 70 = 3429, so it tips
  assert.equal(s.status, "Not balanced on one hoist");
  near(s.hoists[0]!.reactionKg!, 70);
  const b = r.members.find((m) => m.member.id === "bent")!;
  assert.equal(b.status, "Bent: total only");
  near(b.totalKg, 3 * 3 + 0);
  assert.equal(b.beam, null);
}

{
  const r = checkRig(rig([member({ id: "m", lengthMm: 4000, name: "T1" })]), [device("d", 1000, 100, "T1")]);
  assert.equal(r.members[0]!.status, "No hoists on it");
}

{
  // a lone hoist at the middle of an empty truss is balanced
  const r = checkRig(rig([member({ id: "m", lengthMm: 4000, kgPerM: 10 })], [hoist("a", 2000, 0, 1000)]), []);
  assert.equal(r.members[0]!.status, "OK");
}

// Limits: a point load over the member's max point load, and a total over its spread limit.
{
  const m1 = member({ id: "m", lengthMm: 4000, name: "T1", maxPointKg: 250, kgPerM: LIGHT });
  const r1 = checkRig(rig([m1], [hoist("a", 0, 0, 1000), hoist("b", 4000, 0, 1000)]), [device("d", 2000, 300, "T1")]);
  assert.equal(r1.members[0]!.status, "Over max point load");
  const m2 = member({ id: "m", lengthMm: 4000, name: "T1", maxSpreadKgPerM: 50, kgPerM: LIGHT });
  // 300 kg over 4 m is 75 kg/m, above 50
  const r2 = checkRig(rig([m2], [hoist("a", 0, 0, 1000), hoist("b", 4000, 0, 1000)]), [device("d", 2000, 300, "T1")]);
  assert.equal(r2.members[0]!.status, "Over max spread load");
}

// One hoist: level where the whole lot balances, not at the truss's middle. 40 kg of truss (its middle at 2000) and
// 40 kg at 4000 balance at (40 x 2000 + 40 x 4000) / 80 = 3000.
{
  const m = member({ id: "m", lengthMm: 4000, name: "T1", kgPerM: 10 });
  const at = (x: number): string => checkRig(rig([m], [hoist("a", x, 0, 1000)]), [device("d", 4000, 40, "T1")]).members[0]!.status;
  assert.equal(at(3000), "OK");
  assert.equal(at(2000), "Not balanced on one hoist");
}

// A weight that isn't known is never passed as OK: a light or load with none, a truss with none.
{
  const hs = [hoist("a", 0, 0, 1000), hoist("b", 4000, 0, 1000)];
  const t = member({ id: "m", lengthMm: 4000, name: "T1", kgPerM: 10 });
  const one = checkRig(rig([t], hs), [device("d", 1000, 0, "T1"), device("e", 2000, 20, "T1")]).members[0]!;
  assert.equal(one.status, "1 thing on it has no weight");
  assert.equal(one.level, "unset");
  const two = checkRig(rig([t], hs, [spread("L", 0, 1000, 0)]), [device("d", 1000, 0, "T1")]).members[0]!;
  assert.equal(two.status, "2 things on it have no weight");
  assert.equal(checkRig(rig([member({ id: "m", lengthMm: 4000 })], hs), []).members[0]!.status, "Its own weight isn't set");
}

// A bent member's hoists are not worked out: no share, no total and no use, rather than a low figure that looks safe.
{
  const bent = member({ id: "m", lengthMm: 3000, straight: false, path: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 1000 }], kgPerM: 8 });
  const h = checkRig(rig([bent], [hoist("a", 0, 0, 500, 30)]), []).members[0]!.hoists[0]!;
  assert.equal(h.reactionKg, null);
  assert.equal(h.totalKg, null);
  assert.equal(h.usePct, null);
}

console.log("rigCheck: all cases pass");
