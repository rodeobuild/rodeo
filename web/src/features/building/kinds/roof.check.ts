// Checks the Roof kind under Node. Run from web/:
//   npx tsx src/features/building/kinds/roof.check.ts
// The roof's levels are worked out here from the formulas of its eave and bearing (the square eave
// by default), so the solid's heights are checked against numbers, not against the builder's own.

import type { Pt, RecordValue } from "@rodeo.build/vwx";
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
// Pitches: a pitch for each side. Rows name an edge and its pitch; the Eave Height stays common, every
// slope meets its neighbours at one height at one time, and the solid stays closed.
{
  const closed = (fs: readonly Face[]): boolean => {
    const key = (x: number, y: number, z: number): string => [x, y, z].map((v) => v.toFixed(3)).join(",");
    const seen = new Map<string, number>();
    for (const f of fs) {
      const n = f.length / 3;
      for (let i = 0; i < n; i++) {
        const a = key(f[3 * i], f[3 * i + 1], f[3 * i + 2]);
        const j = (i + 1) % n;
        const b = key(f[3 * j], f[3 * j + 1], f[3 * j + 2]);
        seen.set(`${a}>${b}`, (seen.get(`${a}>${b}`) ?? 0) + 1);
      }
    }
    for (const k of seen.keys()) {
      const [a, b] = k.split(">");
      if (seen.get(k) !== 1 || !seen.has(`${b}>${a}`)) return false;
    }
    return true;
  };
  const planar = (fs: readonly Face[]): boolean =>
    fs.every((f) => {
      const p = (i: number) => [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
      const [a, b, c] = [p(0), p(1), p(2)];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(n[0], n[1], n[2]);
      for (let i = 3; i < f.length / 3; i++) {
        const q = p(i);
        if (Math.abs((n[0] * (q[0] - a[0]) + n[1] * (q[1] - a[1]) + n[2] * (q[2] - a[2])) / len) > 1e-3) return false;
      }
      return true;
    });
  const unfit = (given: Record<string, RecordValue>, outline: Pt[] = RECT): string | null => problemOf(given, outline);

  // the same pitch named for each side is the roof with no Pitches at all
  const same = build({ Pitches: "1: 35, 2: 35, 3: 35, 4: 35" });
  check(JSON.stringify(faces(same, "Roof")) === JSON.stringify(faces(starting, "Roof")), "Pitches naming every side at the main pitch builds the same roof");

  // two sides steeper: the eave stays at the Eave Height, the ridge is higher, and the solid is closed
  const mixed = build({ Pitches: "1: 50, 3: 50", Overhang: 0 });
  const mixedRoof = faces(mixed, "Roof");
  const lv0 = levels(35, 2700, 0);
  check(problemOf({ Pitches: "1: 50, 3: 50", Overhang: 0 }) === null, "two steeper sides are no problem");
  check(near(minZ(mixedRoof), lv0.eaveLow, 1), `the eave's lowest point is the Eave Height on every side (${minZ(mixedRoof).toFixed(1)} vs ${lv0.eaveLow.toFixed(1)} mm)`);
  check(maxZ(mixedRoof) > maxZ(faces(build({ Overhang: 0 }), "Roof")), `a steeper pair of sides raises the ridge (${maxZ(mixedRoof).toFixed(0)} mm)`);
  check(closed(mixedRoof) && planar(mixedRoof), "the roof with two pitches is planar and closed");
  check(volume(mixedRoof) > 0, "the roof with two pitches has volume");
  // the L with one steep side: every face planar, the surface closed, the solid's faces facing out
  const steepL = build({ Pitches: "5: 60", Pitch: 30 }, L);
  check(planar(faces(steepL, "Roof")) && closed(faces(steepL, "Roof")), "an L with one steep side: its faces are planar and its surface is closed");
  check(volume(faces(steepL, "Roof")) > 0, "an L with one steep side has volume (its faces face out)");
  check(steepL.data?.RoofArea !== undefined, "the L's Roof Area is worked out with its mixed pitches");

  // problems, each with its one-line reason
  check(!!unfit({ Pitches: "9: 30" }), "a Pitches edge past the outline is a problem");
  check(!!unfit({ Pitches: "2: 80" }) && !!unfit({ Pitches: "2: 4" }), "a Pitches angle outside 5 to 75 degrees is a problem");
  check(!!unfit({ Pitches: "2" }), "a Pitches row with no pitch is a problem");
  check(!!unfit({ Pitches: "2: 30, 2: 40" }), "the same edge twice in Pitches is a problem");
  check(!!unfit({ Form: "Gable", Gables: "2, 4", Pitches: "2: 40" }), "a Pitches edge that is a gable is a problem");
  check(unfit({ Pitches: "1: 40, 3: 50" }) === null, "Pitches rows separated by commas are read");
}

// Dormers: a Gable and a Shed on a 10 x 7 m hip roof at 40 degrees, the main slope's eaves at y = -450
// (edge 1) and y = 7450 (edge 3). Every face is planar, the valley points lie on the dormer's plane and
// on the main slope, each cheek's bottom corners are on the main slope, each solid is closed, nothing
// is above the ridge or under the roof's underside, and the refusals say why.
{
  const RECT10x7 = [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 7000 }, { x: 0, y: 7000 }];
  const hip = { Path: JSON.stringify(RECT10x7), Pitch: 40, Overhang: 450 };
  const both = build({ ...hip, Dormers: "1 | 5000 | 2000 | 1000 | Gable; 3 | 5000 | 1800 | 900 | Shed" }, RECT10x7);
  const lv = levels(40, 2700, 450);
  const tan40 = Math.tan((40 * Math.PI) / 180);
  const plumb = 250 / Math.cos((40 * Math.PI) / 180);
  // the main slope in plan: from its eave line at eaveY, falling inward by dir
  const mainZ = (y: number, eaveY: number, dir: number): number => lv.top0 + tan40 * dir * (y - eaveY);
  const onMain = (p: number[], eaveY: number, dir: number): boolean => Math.abs(p[2] - mainZ(p[1], eaveY, dir)) < 1e-6;
  const side = (y: number): [number, number] => (y < 3500 ? [-450, 1] : [7450, -1]);
  // the plane of a face from its whole outline (Newell's normal), through its first corner
  const planeOf = (f: Face): { n: number[]; a: number[] } => {
    let n = [0, 0, 0];
    const count = f.length / 3;
    for (let i = 0; i < count; i++) {
      const p = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
      const q = [f[3 * ((i + 1) % count)], f[3 * ((i + 1) % count) + 1], f[3 * ((i + 1) % count) + 2]];
      n = [n[0] + (p[1] - q[1]) * (p[2] + q[2]), n[1] + (p[2] - q[2]) * (p[0] + q[0]), n[2] + (p[0] - q[0]) * (p[1] + q[1])];
    }
    const len = Math.hypot(n[0], n[1], n[2]);
    return { n: n.map((x) => x / len), a: [f[0], f[1], f[2]] };
  };
  const planar = (fs: readonly Face[]): boolean =>
    fs.every((f) => {
      const { n, a } = planeOf(f);
      for (let i = 3; i < f.length; i += 3) {
        if (Math.abs(n[0] * (f[i] - a[0]) + n[1] * (f[i + 1] - a[1]) + n[2] * (f[i + 2] - a[2])) > 1e-6) return false;
      }
      return true;
    });
  check(planar([...faces(both, "Dormer Roof"), ...faces(both, "Dormer Wall"), ...faces(both, "Dormer Window"), ...faces(both, "Dormer Glass")]), "every dormer face is planar");

  // the gable's roof planes: their back corners are the valley ends and the ridge end, all on the main
  // slope; each lies on the dormer's plane to 1e-6 mm
  const topsOf = (b: ReturnType<typeof build>): Face[] => faces(b, "Dormer Roof").filter((f) => planeOf(f).n[2] > 0.5);
  const gableRoof = topsOf(both).filter((f) => Math.max(...f.filter((_, i) => i % 3 === 1)) < 3500);
  check(gableRoof.length === 2, `the gable has its two roof planes (${gableRoof.length})`);
  for (const f of gableRoof) {
    const { n, a } = planeOf(f);
    for (let i = 0; i < f.length / 3; i++) {
      const q = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
      if (q[1] > 1000) {
        check(onMain(q, -450, 1), `a valley or ridge end (${q[0].toFixed(0)}, ${q[1].toFixed(0)}) lies on the main slope to 1e-6 mm`);
        check(Math.abs(n[0] * (q[0] - a[0]) + n[1] * (q[1] - a[1]) + n[2] * (q[2] - a[2])) < 1e-6, "and on the dormer's plane to 1e-6 mm");
      }
    }
  }
  // the cheeks: wall faces in a plane of constant x (the two sides), running back up the slope; a window's
  // reveals are in such planes too, but only 100 mm deep, so the span along y tells them apart
  const cheeks = faces(both, "Dormer Wall").filter((f) => {
    const xs = f.filter((_, i) => i % 3 === 0);
    const ys = f.filter((_, i) => i % 3 === 1);
    return xs.every((x) => Math.abs(x - xs[0]) < 1e-6) && Math.max(...ys) - Math.min(...ys) > 300;
  });
  check(cheeks.length === 8, `the two dormers have four cheeks, outer and inner faces each (${cheeks.length})`);
  for (const f of cheeks) {
    const on = Array.from({ length: f.length / 3 }, (_, i) => i).filter((i) => {
      const p = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
      const [eaveY, dir] = side(p[1]);
      return onMain(p, eaveY, dir);
    }).length;
    check(on >= 2, "a cheek's bottom corners are on the main slope");
  }
  // each solid closed: every directed edge matched by its reverse, once
  const closed = (fs: readonly Face[]): boolean => {
    const key = (f: Face, i: number): string => [f[3 * i], f[3 * i + 1], f[3 * i + 2]].map((v) => v.toFixed(3)).join(",");
    const seen = new Map<string, number>();
    for (const f of fs) {
      const n = f.length / 3;
      for (let i = 0; i < n; i++) {
        const k = `${key(f, i)}>${key(f, (i + 1) % n)}`;
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
    }
    return [...seen.keys()].every((k) => {
      const [a, b] = k.split(">");
      return seen.get(k) === 1 && seen.get(`${b}>${a}`) === 1;
    });
  };
  const gableOnly = build({ ...hip, Dormers: "1 | 5000 | 2000 | 1000 | Gable" }, RECT10x7);
  const shedOnly = build({ ...hip, Dormers: "3 | 5000 | 1800 | 900 | Shed" }, RECT10x7);
  check(closed(faces(gableOnly, "Dormer Roof")), "the gable dormer's roof is a closed solid: top, underside and rims");
  check(closed(faces(shedOnly, "Dormer Roof")), "the shed dormer's roof is a closed solid: top, underside and rims");
  check(volume(faces(gableOnly, "Dormer Roof")) > 0 && volume(faces(shedOnly, "Dormer Roof")) > 0, "both dormer roofs have volume");
  // the overhang: the roof's front edge runs 150 mm out past the wall (the wall is 600 in from the eave at y -450,
  // so the roof's front is at y 0); an overhang of 0 puts it back at the wall (y 150); its underside is 60 mm below its top
  const frontY = (b: Built): number => Math.min(...topsOf(b).map((f) => Math.min(...f.filter((_, i) => i % 3 === 1))));
  const flush = build({ ...hip, Dormers: "1 | 5000 | 2000 | 1000 | Gable | 600 | | yes | 0" }, RECT10x7);
  check(near(frontY(gableOnly), 0, 1e-6), `the gable roof runs 150 mm past its front wall, to y 0 (${frontY(gableOnly).toFixed(1)})`);
  check(near(frontY(flush), 150, 1e-6), `an overhang of 0 puts the roof's front edge at the wall, y 150 (${frontY(flush).toFixed(1)})`);
  const undersides = faces(gableOnly, "Dormer Roof").filter((f) => planeOf(f).n[2] < -0.5);
  check(undersides.length === 2 && near(minZ(topsOf(gableOnly)) - minZ(undersides), 60, 1e-6), "the roof's underside is 60 mm below its top");
  // the window's frame bars and pane are each closed boxes
  check(closed(faces(both, "Dormer Glass")) && closed(faces(gableOnly, "Dormer Window").slice(0, 6)), "the pane and each frame bar are closed boxes");

  // nothing above the ridge; no corner under the roof's underside
  const ridge = maxZ(faces(both, "Roof"));
  check(maxZ([...faces(both, "Dormer Roof"), ...faces(both, "Dormer Wall"), ...faces(both, "Dormer Window")]) <= ridge + 1e-6, `the dormers stand below the ridge (${ridge.toFixed(0)} mm)`);
  const underside = (y: number): [number, number] => [mainZ(y, ...side(y)) - plumb, 0];
  const low = [...faces(both, "Dormer Wall"), ...faces(both, "Dormer Roof")].flatMap((f) => [0, 1, 2, 3].slice(0, f.length / 3).map((i) => [f[3 * i], f[3 * i + 1], f[3 * i + 2]]));
  check(low.every((p) => p[2] >= underside(p[1])[0] - 1e-6), "no dormer corner is under the roof's underside");

  // the window: four frame bars and a pane per dormer
  check(faces(both, "Dormer Window").length === 48 && faces(both, "Dormer Glass").length === 12, "each dormer's window: four frame bars and a pane of glass");
  const noWindow = build({ ...hip, Dormers: "1 | 5000 | 2000 | 1000 | Gable | 600 | | no" }, RECT10x7);
  check(!part(noWindow, "Dormer Window") && !part(noWindow, "Dormer Glass") && closed(faces(noWindow, "Dormer Roof")), "window no: no frame or glass, and the roof is closed");

  // each wall piece is a closed solid: the front wall's four pieces and the cheeks, for each form
  const shedWalls = faces(shedOnly, "Dormer Wall");
  // the pieces, in the order the builder makes them: the front wall's pieces (their face counts), then the two cheeks
  const eachPiece = (fs: readonly Face[], sizes: readonly number[]): boolean => {
    let at = 0;
    return sizes.every((n) => { const g = fs.slice(at, at + n); at += n; return g.length === n && closed(g); }) && at === fs.length;
  };
  check(eachPiece(faces(gableOnly, "Dormer Wall"), [6, 6, 6, 7, 5, 5]) && eachPiece(shedWalls, [6, 6, 6, 6, 5, 5]) && eachPiece(faces(noWindow, "Dormer Wall"), [7, 5, 5]), "every dormer wall piece is a closed solid (the gable, the shed and the no-window wall)");
  check(volume(faces(gableOnly, "Dormer Wall")) > 0 && volume(shedWalls) > 0, "the dormer walls have volume");
  // the walls: a front wall 150 mm thick with its window through it, two cheeks of the same thickness, the roof on
  // top of them, and nothing inside. Edge 1 runs along +x from its eave at y -450, so the dormer's centre is x 5000.
  const wallsG = faces(gableOnly, "Dormer Wall");
  const winG = faces(gableOnly, "Dormer Window");
  const sillG = minZ(winG);
  const headG = maxZ(winG);
  const cen = (f: Face): number[] => {
    const n = f.length / 3;
    return [0, 1, 2].map((k) => Array.from({ length: n }, (_, i) => f[3 * i + k]).reduce((s, v) => s + v, 0) / n);
  };
  check(wallsG.every((f) => { const c = cen(f); return !(Math.abs(c[0] - 5000) < 600 - 1 && c[2] > sillG + 1 && c[2] < headG - 1); }), "the window is open through the front wall: no wall face lies in the opening");
  const onX = (x: number): Face[] => wallsG.filter((f) => f.filter((_, i) => i % 3 === 0).every((v) => Math.abs(v - x) < 1e-6));
  const onY = (y: number): Face[] => wallsG.filter((f) => f.filter((_, i) => i % 3 === 1).every((v) => Math.abs(v - y) < 1e-6));
  check(onX(4000).length > 0 && onX(4150).length > 0, "the cheeks are 150 mm thick: faces at x 4000 and 4150");
  check(onY(150).length > 0 && onY(300).length > 0, "the front wall is 150 mm thick: faces at y 150 and 300");
  check(wallsG.every((f) => { const c = cen(f); return !(Math.abs(c[0] - 5000) < 850 && c[1] > 310); }), "the dormer is hollow: no wall face lies between the cheeks past the front wall");
  // the roof on top: the wall's front top corner (x 4000, y 150) lies on the roof's underside plane
  const under = faces(gableOnly, "Dormer Roof").find((f) => planeOf(f).n[2] < -0.5 && f.filter((_, i) => i % 3 === 0).every((x) => x <= 5000 + 1e-6));
  check(!!under, "the roof has an underside on its left plane");
  if (under) {
    const pl = planeOf(under);
    const zPlane = pl.a[2] - (pl.n[0] * (4000 - pl.a[0]) + pl.n[1] * (150 - pl.a[1])) / pl.n[2];
    const corner = wallsG.flatMap((f) => Array.from({ length: f.length / 3 }, (_, i) => [f[3 * i], f[3 * i + 1], f[3 * i + 2]])).find((q) => Math.abs(q[0] - 4000) < 1e-6 && Math.abs(q[1] - 150) < 1e-6 && q[2] > sillG);
    check(!!corner && Math.abs(corner[2] - zPlane) < 1e-6, `the wall stands up to the roof's underside: its top corner is on that plane (${corner ? corner[2].toFixed(3) : "none"} vs ${zPlane.toFixed(3)})`);
  }

  // the opening through the main roof under each dormer: the roof is cut through its top and underside, closed,
  // its volume drops by the plumb thickness times the opening's plan area, and its Roof Area drops by that area's
  // sloping size. The opening's plan area is worked out here from the same formulas as the dormer's walls.
  const plainRoof = build({ ...hip }, RECT10x7);
  const plumbV = 250 / Math.cos((40 * Math.PI) / 180);
  const tanOfPitch = (deg: number): number => Math.tan((deg * Math.PI) / 180);
  const top0 = lv.top0;
  const tE40 = tanOfPitch(40);
  const zFg = top0 + tE40 * 600 + 1000;
  const zAg = zFg + tE40 * 1000;
  const dInG = (u: number): number => (zAg - tE40 * Math.abs(u) - 60 - top0 + plumbV) / tE40;
  const planGable = 1700 * (dInG(850) - 750) + 0.5 * 1700 * (dInG(0) - dInG(850));
  const tD10 = tanOfPitch(10);
  const zFs = top0 + tE40 * 600 + 900;
  const dInS = (zFs - 60 - top0 - tD10 * 600 + plumbV) / (tE40 - tD10);
  const planShed = 1500 * (dInS - 750);
  const areaOfFace = (f: Face): number => {
    const n = [0, 0, 0];
    const c = f.length / 3;
    for (let i = 0; i < c; i++) {
      const a = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
      const b = [f[3 * ((i + 1) % c)], f[3 * ((i + 1) % c) + 1], f[3 * ((i + 1) % c) + 2]];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]);
      n[1] += (a[2] - b[2]) * (a[0] + b[0]);
      n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return Math.hypot(n[0], n[1], n[2]) / 2;
  };
  // is plan point (x, y) inside the face's plan outline (a crossing count)
  const coversXY = (f: Face, x: number, y: number): boolean => {
    const c = f.length / 3;
    let inside = false;
    for (let i = 0, j = c - 1; i < c; j = i++) {
      const xi = f[3 * i], yi = f[3 * i + 1], xj = f[3 * j], yj = f[3 * j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const roofVolume = (b: Built): number => volume(faces(b, "Roof"));
  const roofAreaM2 = (b: Built): number => Number(String((b.data as Record<string, unknown>).RoofArea).split(" ")[0]) * 1e6;
  const dormerTop = faces(gableOnly, "Dormer Roof").filter((f) => planeOf(f).n[2] > 0.5).reduce((s, f) => s + areaOfFace(f), 0);
  check(closed(faces(gableOnly, "Roof")) && closed(faces(shedOnly, "Roof")) && closed(faces(both, "Roof")), "the main roof, cut open under the dormers, is a closed solid");
  check(faces(gableOnly, "Roof").length > faces(plainRoof, "Roof").length, `the gable's opening is cut into the roof (${faces(plainRoof, "Roof").length} to ${faces(gableOnly, "Roof").length} faces)`);
  const dropG = roofVolume(plainRoof) - roofVolume(gableOnly);
  check(Math.abs(dropG - plumbV * planGable) < 1e-3 * plumbV * planGable, `the gable opening takes ${(dropG / 1e9).toFixed(4)} m3 out of the roof: plumb x plan area (${((plumbV * planGable) / 1e9).toFixed(4)} m3)`);
  const removedG = roofAreaM2(plainRoof) - roofAreaM2(gableOnly) + dormerTop;
  check(Math.abs(removedG - planGable / Math.cos((40 * Math.PI) / 180)) < 2e-3 * planGable, `the gable opening takes ${(removedG / 1e6).toFixed(3)} m2 of Roof Area: its sloping area (${((planGable / Math.cos((40 * Math.PI) / 180)) / 1e6).toFixed(3)} m2)`);
  const dropS = roofVolume(plainRoof) - roofVolume(shedOnly);
  check(Math.abs(dropS - plumbV * planShed) < 1e-3 * plumbV * planShed, `the shed opening takes ${(dropS / 1e9).toFixed(4)} m3 out of the roof: plumb x plan area (${((plumbV * planShed) / 1e9).toFixed(4)} m3)`);
  // inside the opening the roof has no top or underside: the point 1500 mm in from the gable's eave, on its centre line
  const hole = (fs: readonly Face[], x: number, y: number): boolean => fs.some((f) => coversXY(f, x, y) && Math.abs(planeOf(f).n[2]) > 0.5);
  check(hole(faces(plainRoof, "Roof"), 5000, 1050) && !hole(faces(gableOnly, "Roof"), 5000, 1050), "the gable's opening is clear through the roof: no top or underside covers its centre");
  check(hole(faces(plainRoof, "Roof"), 5000, 5950) && !hole(faces(shedOnly, "Roof"), 5000, 5950), "the shed's opening is clear through the roof: no top or underside covers its centre");

  // a mixed roof (one side at 30 degrees, the rest at 40) takes a gable and a shed; the gable sits clear of the hip
  // between the two pitches. Its opening is cut through and closed; a gable that reaches the hip keeps the roof whole.
  const MIX = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
  const mixed = build({ Path: JSON.stringify(MIX), Pitch: 40, Overhang: 450, Pitches: "2: 30", Dormers: "1 | 3300 | 800 | 800 | Gable; 2 | 3000 | 1500 | 900 | Shed" }, MIX);
  const mixedPlain = build({ Path: JSON.stringify(MIX), Pitch: 40, Overhang: 450, Pitches: "2: 30" }, MIX);
  check(faces(mixed, "Roof").length > faces(mixedPlain, "Roof").length && closed(faces(mixed, "Roof")), `a mixed roof takes its dormers' openings and stays closed (${faces(mixedPlain, "Roof").length} to ${faces(mixed, "Roof").length} faces)`);
  check(volume(faces(mixed, "Roof")) < volume(faces(mixedPlain, "Roof")), "the mixed roof's volume drops with its openings");
  const mixedHip = build({ Path: JSON.stringify(MIX), Pitch: 40, Overhang: 450, Pitches: "2: 30", Dormers: "1 | 4000 | 2000 | 1000 | Gable" }, MIX);
  check(faces(mixedHip, "Roof").length === faces(mixedPlain, "Roof").length, "a gable that reaches over the hip between the pitches keeps the roof whole");
  // problems, each with its reason
  const refuses = (given: Record<string, RecordValue>, why: RegExp): boolean => {
    const msg = roof.problem?.(valuesOf(roof, { ...hip, ...given })) ?? null;
    return !!msg && why.test(msg);
  };
  check(roof.problem?.(valuesOf(roof, { ...hip, Dormers: "1 | 5000 | 2000 | 1000 | Gable; 3 | 5000 | 1800 | 900 | Shed" })) === null, "a Gable and a Shed on two slopes are no problem");
  check(refuses({ Dormers: "3 | 2000 | 1800 | 900 | Shed" }, /runs past this slope/), "a dormer too close to a hip is refused");
  check(refuses({ Dormers: "1 | 5000 | 9000 | 900 | Shed" }, /runs past this slope/), "a dormer wider than its slope is refused");
  check(refuses({ Dormers: "1 | 5000 | 9000 | 1000 | Gable" }, /rises above the roof's ridge/), "a gable dormer too wide for its pitch is refused for rising past the ridge");
  check(refuses({ Dormers: "1 | 5000 | 2000 | 1000 | Gable; 1 | 5400 | 2000 | 1000 | Gable" }, /overlap/), "two dormers on one slope that overlap are refused");
  check(refuses({ Dormers: "1 | 5000 | 2000 | 9000 | Gable" }, /above the roof's ridge/), "a dormer rising above the ridge is refused");
  check(refuses({ Dormers: "1 | 5000 | 2000 | 1000 | Shed", Pitch: 8 }, /shallower/), "a shed dormer on a slope not steeper than its own pitch is refused");
  check(refuses({ Dormers: "1 | 5000 | 2000 | 100 | Gable" }, /too low/), "a dormer too low for its walls or window is refused");
  check(refuses({ Dormers: "2 | 5000 | 2000 | 1000 | Gable", Gables: "2, 4" }, /is a gable/), "a dormer on a gable edge is refused");
  check(refuses({ Dormers: "1 | 5000 | 2000 | 1000 | Gable | 600 | | yes | 900" }, /runs past this slope/), "an overhang that runs past the eave is refused");
  check(refuses({ Dormers: "1 | 1500 | 2000 | 1000 | Gable" }, /runs past this slope/), "a dormer whose roof runs over the hip is refused");
  check(problemOf({ ...hip, Dormers: "1 | 3000 | 2000 | 1000 | Gable" }, RECT10x7) === null, "the same dormer moved clear of the hip fits with its overhang");
  check(refuses({ Dormers: "x | 5000 | 2000 | 1000 | Gable" }, /Dormers names edge x/), "a dormer row that can't be read says so");
}

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exit(1);
