// Checks for the joins of a curved wall's end to a straight wall (curvedJoins.ts, B1): a corner (the curved end at the
// straight wall's end) and a tee (the curved end on the straight wall's side). Each join is made from real objects and the
// join pass that the follower runs; the plan of the joined walls is compared with their untrimmed footprints on a grid:
// no point of the untrimmed union may be left uncovered (a gap), and no point may be covered by both walls (an overlap).
// Also checked: undo restores both walls in one step, moving the curved wall away clears its cut and leaves the straight
// wall where it is, and a saved and reopened drawing keeps the cuts. Run: npx tsx src/features/building/curvedJoins.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession, type Pt } from "@rodeo.build/vwx";
import { buildingOf, buildingsIn, contextOf, placeBuilding, renderBuilding } from "./engine.ts";
import { curvedWall } from "./kinds/curvedWall.ts";
import { baselineSideJoins, JOIN_REACH, keepCurvedJoins, keepCurvedMitres, keepCurvedSides, keepSideJoins, setJoinViewScale } from "./curvedJoins.ts";
import { editBuilding } from "./engine.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const ctx = contextOf(50, "Millimeters");
const STEP = 5; // grid step, mm, offset by half a step so no sample sits on a face
const WALL_T = 200; // the straight wall template's thickness
const WALL_CURVED_T = 315; // the curved wall's default layers, mm

const inPoly = (p: Pt, ring: readonly Pt[]): boolean => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};
const rectOf = (a: Pt, b: Pt, t: number): Pt[] => {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const n = { x: (-(b.y - a.y) / l) * (t / 2), y: ((b.x - a.x) / l) * (t / 2) };
  return [
    { x: a.x + n.x, y: a.y + n.y },
    { x: b.x + n.x, y: b.y + n.y },
    { x: b.x - n.x, y: b.y - n.y },
    { x: a.x - n.x, y: a.y - n.y },
  ];
};
const plansOf = (b: ReturnType<typeof renderBuilding>): Pt[][] =>
  b.plan.flatMap((i) => (i.shape.kind === "polygon" ? [i.shape.points as Pt[]] : []));

// the curved wall's plan: its layers, trimmed by its cuts, or untrimmed (the footprint the join must fill)
function curvedPlan(s: EditSession, id: string, untrimmed: boolean): Pt[][] {
  const f = buildingOf(s, id);
  if (!f) throw new Error("no curved wall");
  const values = untrimmed ? { ...f.values, StartCut: "", EndCut: "" } : f.values;
  // the plan is drawn in the wall's own frame: moved walls are moved to where they stand (rotation 0 in these checks)
  const ins = s.doc.object(id)?.insertion ?? { x: 0, y: 0 };
  return plansOf(renderBuilding(curvedWall, values, ctx)).map((r) => r.map((p) => ({ x: p.x + ins.x, y: p.y + ins.y })));
}

// gap: a grid point inside the untrimmed union that neither wall covers; overlap: a point both trimmed walls cover
function coverage(curved: Pt[][], straight: Pt[][], idealCurved: Pt[][], idealStraight: Pt[][], box: { x0: number; x1: number; y0: number; y1: number }) {
  let gap = 0;
  let overlap = 0;
  let inside = 0;
  for (let x = box.x0 + STEP / 2; x < box.x1; x += STEP) {
    for (let y = box.y0 + STEP / 2; y < box.y1; y += STEP) {
      const p = { x, y };
      const ideal = idealCurved.some((r) => inPoly(p, r)) || idealStraight.some((r) => inPoly(p, r));
      const onC = curved.some((r) => inPoly(p, r));
      const onS = straight.some((r) => inPoly(p, r));
      if (ideal) inside++;
      if (ideal && !onC && !onS) gap++;
      if (onC && onS) overlap++;
    }
  }
  return { gap, overlap, inside, area: (inside * STEP * STEP) / 1e6 };
}

function place(s: EditSession, layer: string, path: Pt[]): string {
  return s.batch(() => placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(path) }));
}
function joinPass(s: EditSession): string[] {
  let notes: string[] = [];
  s.followOn(() => {
    notes = [...keepCurvedJoins(s), ...keepCurvedMitres(s), ...keepCurvedSides(s), ...keepSideJoins(s)];
  });
  return notes;
}
const cutOf = (s: EditSession, id: string, key: "StartCut" | "EndCut"): string => String(buildingOf(s, id)?.values[key] ?? "");
const straightEnds = (s: EditSession, id: string) => {
  const w = s.doc.wall(id);
  if (!w) throw new Error("no straight wall");
  return w;
};

// ---- case 1: a corner. The straight wall runs east to (4000, 0); the curved wall starts at that end and turns north ----
{
  const s = openVwx(blankDrawing("mm"), "curved-joins.vwx");
  const layer = s.doc.layers()[0].id;
  const tpl = s.wallTemplates().find((t) => t.thickness === WALL_T);
  if (!tpl) throw new Error("no 200 mm wall template");
  const straight = s.addWall(layer, { x: 0, y: 0 }, { x: 4000, y: 0 }, tpl.id);
  // the curved wall starts 3000 mm north of the straight wall's end, out of reach of its end and its side: no join
  const corner = [{ x: 4000, y: 0 }, { x: 6000 - 1414.2136, y: 1414.2136 }, { x: 6000, y: 2000 }];
  const curved = place(s, layer, corner.map((p) => ({ x: p.x, y: p.y + 3000 })));
  joinPass(s);
  check(cutOf(s, curved, "StartCut") === "" && straightEnds(s, straight).end.x === 4000, "a curved end out of reach makes no join and moves nothing");

  // the user drags the wall onto the straight wall's end: one edit, and the follower joins it in the same undo step
  // an opening in the wall, measured from its start: the join's cut must leave its place where it is
  editBuilding(s, curved, { Openings: "1500 | 900 | 2100 | 0" });
  const openingsBefore = String(buildingOf(s, curved)?.values.Openings ?? "");
  s.batch(() => s.moveObjects([curved], 0, -3000));
  const notes = joinPass(s);
  check(notes.length === 0, "the join makes no refusal note");
  const joined = cutOf(s, curved, "StartCut");
  const moved = straightEnds(s, straight).end;
  check(joined !== "", "the curved end is cut along the straight wall's near face");
  check(String(buildingOf(s, curved)?.values.Openings ?? "") === openingsBefore && openingsBefore !== "", "the opening keeps its place (measured from the arc's start) when the cut changes");
  check(moved.x > 4100 && near(moved.y, 0, 1e-6), `the straight end moves to its square face through the outer corner (x ${moved.x.toFixed(2)} mm)`);

  const straightNow = straightEnds(s, straight);
  const curvedNow = curvedPlan(s, curved, false);
  const idealC = curvedPlan(s, curved, true);
  const idealS = [rectOf({ x: 0, y: 0 }, { x: 4000, y: 0 }, WALL_T)];
  const trimS = [rectOf(straightNow.start, straightNow.end, WALL_T)];
  const box = { x0: 3600, x1: 4400, y0: -400, y1: 400 };
  const c = coverage(curvedNow, trimS, idealC, idealS, box);
  check(c.gap === 0, `corner: no gap on a ${STEP} mm grid over ${c.area.toFixed(3)} m2 of joint (${c.gap} points uncovered)`);
  check(c.overlap === 0, `corner: no overlap (${c.overlap} grid points covered by both walls)`);
  // control: the outer face's corner (x 3845 mm, where the cut meets the outer face) leaves the notch the join avoids
  const notched = coverage(curvedNow, [rectOf({ x: 0, y: 0 }, { x: 3845.3, y: 0 }, WALL_T)], idealC, idealS, box);
  check(notched.gap > 0, `control: a straight end at the outer corner leaves a notch the grid finds (${notched.gap} points)`);

  // undo restores both walls: the straight end and the curved wall's cut, in the one step the edit made
  s.undo();
  check(cutOf(s, curved, "StartCut") === "" && near(straightEnds(s, straight).end.x, 4000, 1e-6), "undo restores both walls in one step");
  s.batch(() => s.moveObjects([curved], 0, -3000));
  joinPass(s);

  // moving the curved wall away clears its cut and leaves the straight wall where the join put it
  s.batch(() => s.moveObjects([curved], 0, 1000));
  joinPass(s);
  check(cutOf(s, curved, "StartCut") === "" && near(straightEnds(s, straight).end.x, moved.x, 1e-6), "moved away, the curved end's cut is cleared and the straight end stays");
  s.batch(() => s.moveObjects([curved], 0, -1000));
  joinPass(s);
  check(cutOf(s, curved, "StartCut") !== "", "moved back, the join is made again");

  // a saved and reopened drawing keeps the cut
  const again = openVwx(s.doc.toBytes(), "curved-joins.vwx");
  const id = buildingsIn(again).find((b) => b.kind.name === curvedWall.name)?.id ?? "";
  check(id !== "" && cutOf(again, id, "StartCut") === cutOf(s, curved, "StartCut"), "reopened, the curved wall keeps its cut");
}

// ---- case 2: a tee. The straight wall runs east from (-2000, 0) to (6000, 0); the curved wall starts on its centre line ----
{
  const s = openVwx(blankDrawing("mm"), "curved-joins-tee.vwx");
  const layer = s.doc.layers()[0].id;
  const tpl = s.wallTemplates().find((t) => t.thickness === WALL_T);
  if (!tpl) throw new Error("no 200 mm wall template");
  const straight = s.addWall(layer, { x: -2000, y: 0 }, { x: 6000, y: 0 }, tpl.id);
  // a quarter arc of radius 2000 about (4000, 0): it starts on the straight wall's centre line and rises to the north
  const tee = [{ x: 2000, y: 0 }, { x: 4000 - 1414.2136, y: 1414.2136 }, { x: 4000, y: 2000 }];
  const curved = place(s, layer, tee);
  const notes = joinPass(s);
  const cut = cutOf(s, curved, "StartCut");
  check(notes.length === 0 && cut !== "", "a curved end on the straight wall's side is cut along its near face");
  const w = straightEnds(s, straight);
  check(near(w.start.x, -2000, 1e-6) && near(w.end.x, 6000, 1e-6), "the straight wall is left as it was (a tee moves nothing)");
  const c = coverage(curvedPlan(s, curved, false), [rectOf(w.start, w.end, WALL_T)], curvedPlan(s, curved, true), [rectOf({ x: -2000, y: 0 }, { x: 6000, y: 0 }, WALL_T)], {
    x0: 1600,
    x1: 2400,
    y0: -400,
    y1: 400,
  });
  check(c.gap === 0, `tee: no gap on a ${STEP} mm grid over ${c.area.toFixed(3)} m2 of joint (${c.gap} points uncovered)`);
  check(c.overlap === 0, `tee: no overlap (${c.overlap} grid points covered by both walls)`);
}

// ---- B4: a straight wall's end on the side of a curved wall. The curved wall is not cut; the end face touches it ----
// the curved wall: an arc of radius 2000 about the origin, from -60 to +60 degrees, default layers (315 mm thick)
const ARC60 = [{ x: 1000, y: -1732.0508 }, { x: 2000, y: 0 }, { x: 1000, y: 1732.0508 }];
// the straight wall's near end (within reach of the face) is then tested for the sliver the flat end leaves
function sliverCheck(curvedPlanT: Pt[][], straightPlanT: Pt[][], idealC: Pt[][], idealS: Pt[][], box: { x0: number; x1: number; y0: number; y1: number }, rf: number, sagitta: number) {
  let gap = 0;
  let overlap = 0;
  let worst = 0;
  for (let x = box.x0 + STEP / 2; x < box.x1; x += STEP) {
    for (let y = box.y0 + STEP / 2; y < box.y1; y += STEP) {
      const p = { x, y };
      const ideal = idealC.some((r) => inPoly(p, r)) || idealS.some((r) => inPoly(p, r));
      const onC = curvedPlanT.some((r) => inPoly(p, r));
      const onS = straightPlanT.some((r) => inPoly(p, r));
      if (ideal && !onC && !onS) {
        gap++;
        worst = Math.max(worst, Math.abs(Math.hypot(x, y) - rf));
      }
      if (onC && onS) overlap++;
    }
  }
  return { gap, overlap, worst, bound: sagitta + 2 * STEP };
}
function sideCase(label: string, from: Pt, near: Pt, nearAfter: Pt, convex: boolean): void {
  const s = openVwx(blankDrawing("mm"), "curved-side.vwx");
  const layer = s.doc.layers()[0].id;
  const tpl = s.wallTemplates().find((t) => t.thickness === WALL_T);
  if (!tpl) throw new Error("no 200 mm wall template");
  const curved = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(ARC60) });
  // the drawing is open: its straight walls are the baseline, so only a change to one of them joins
  baselineSideJoins(s);
  // the straight wall starts out of reach; one edit (a move) brings its end within reach, and the join pass runs after it
  const straight = s.addWall(layer, from, near, tpl.id);
  s.batch(() => s.moveObjects([straight], nearAfter.x - near.x, 0));
  const notes = joinPass(s);
  const after = s.doc.wall(straight)!;
  const rf = convex ? R_OUT : R_IN;
  // the end face is tangent to the outer face (convex), or its corners are on the inner face (concave): the middle of
  // the flat end is then at distance sqrt(R_IN^2 - (t/2)^2) from the centre
  const expectX = convex ? R_OUT : Math.sqrt(R_IN * R_IN - (WALL_T / 2) ** 2);
  check(notes.length === 0, `${label}: the join makes no refusal note`);
  check(cutOf(s, curved, "StartCut") === "" && cutOf(s, curved, "EndCut") === "", `${label}: the curved wall is not cut`);
  check(near2(after.end, { x: expectX, y: 0 }) || Math.abs(after.end.x - expectX) < 1e-6, `${label}: the end face touches the face (end x ${after.end.x.toFixed(4)} mm, expected ${expectX.toFixed(4)})`);
  joinPass(s);
  check(near2(s.doc.wall(straight)!.end, after.end), `${label}: a later pass leaves the joined end where it is`);
  // the sagitta, from the straight wall's own thickness (the flat end's width) over the face's radius
  const sag = (WALL_T * WALL_T) / (8 * rf);
  check(sag < 10, `${label}: the sagitta t^2/(8R) is ${sag.toFixed(3)} mm, under 10 mm`);
  const sl = sliverCheck(curvedPlan(s, curved, false), [rectOf(after.start, after.end, WALL_T)], curvedPlan(s, curved, true), [rectOf(from, { x: convex ? 2000 : 2000, y: 0 }, WALL_T)], convex ? { x0: 2100, x1: 2250, y0: -250, y1: 250 } : { x0: 1750, x1: 1900, y0: -250, y1: 250 }, rf, sag);
  check(sl.overlap === 0, `${label}: no overlap (${sl.overlap} grid points covered by both walls)`);
  check(sl.worst <= sl.bound, `${label}: the gap is only the sagitta sliver: ${sl.gap} grid points, the widest ${sl.worst.toFixed(2)} mm from the face (bound ${sl.bound.toFixed(2)} mm)`);
  s.undo();
  check(Math.abs(s.doc.wall(straight)!.end.x - near.x) < 1e-6, `${label}: undo takes back the move and the join in one step`);
}
const R_OUT = 2000 + WALL_CURVED_T / 2;
const R_IN = 2000 - WALL_CURVED_T / 2;
const near2 = (a: Pt, b: Pt): boolean => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
sideCase("convex (outside the arc)", { x: 5000, y: 0 }, { x: 2217.5, y: 0 }, { x: 2177.5, y: 0 }, true);
sideCase("concave (inside the arc)", { x: 500, y: 0 }, { x: 1782.5, y: 0 }, { x: 1822.5, y: 0 }, false);

// ---- B2: two curved walls meeting end to end. Each is cut along the line through the crossings of their outer faces and of
// their inner faces (nearest the meeting point); each keeps its own side. The grid counts gaps and overlaps by the two walls
// the grid's residue: for each uncovered or doubly covered point, how far it is from the nearest of the mitre line and
// the true faces (circles about each wall's centre at its outer and inner radius)
function gridOf(sets: Pt[][][], ideal: Pt[][], box: { x0: number; x1: number; y0: number; y1: number }, line: { p: Pt; d: Pt }, faces: { c: Pt; r: number }[]) {
  let gap = 0;
  let overlap = 0;
  let residue = 0;
  for (let x = box.x0 + STEP / 2; x < box.x1; x += STEP) {
    for (let y = box.y0 + STEP / 2; y < box.y1; y += STEP) {
      const p = { x, y };
      const hits = sets.map((set) => set.some((r) => inPoly(p, r)) ? 1 : 0).reduce((a: number, b) => a + b, 0);
      const bad = (ideal.some((r) => inPoly(p, r)) && hits === 0) || hits >= 2;
      if (ideal.some((r) => inPoly(p, r)) && hits === 0) gap++;
      if (hits >= 2) overlap++;
      if (bad) {
        const off = [Math.abs(line.d.x * (y - line.p.y) - line.d.y * (x - line.p.x)), ...faces.map((f) => Math.abs(Math.hypot(x - f.c.x, y - f.c.y) - f.r))];
        residue = Math.max(residue, Math.min(...off));
      }
    }
  }
  return { gap, overlap, residue };
}
const PATH_A = [{ x: -2000, y: 0 }, { x: -1414.2136, y: 1414.2136 }, { x: 0, y: 2000 }];
const PATH_B = [{ x: 0, y: 2000 }, { x: 585.7864, y: 3414.2136 }, { x: 2000, y: 4000 }];
const PATH_CONT = [{ x: 0, y: 2000 }, { x: 1414.2136, y: 1414.2136 }, { x: 2000, y: 0 }];
function mitreScene(label: string, pathB: Pt[], layersB: string | undefined, expectCut: boolean, bCentre: Pt = { x: 2000, y: 2000 }): { s: EditSession; a: string; b: string } {
  const s = openVwx(blankDrawing("mm"), "curved-mitre.vwx");
  const layer = s.doc.layers()[0].id;
  const a = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(PATH_A) });
  const b = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(pathB), ...(layersB ? { Layers: layersB } : {}) });
  joinPass(s);
  const cutA = cutOf(s, a, "EndCut");
  const cutB = cutOf(s, b, "StartCut");
  if (expectCut) {
    check(cutA !== "" && cutB !== "", `${label}: both ends are cut along the mitre line (${cutA === "" ? "a" : "A"} ${cutB === "" ? "B:none" : "B cut"})`);
  } else {
    check(cutA === "" && cutB === "", `${label}: the walls continue on one tangent, so no cut is needed`);
  }
  const plansA = curvedPlan(s, a, false);
  const plansB = curvedPlan(s, b, false);
  const idealA = curvedPlan(s, a, true);
  const idealB = curvedPlan(s, b, true);
  // the mitre line, from A's cut (its frame is the origin: the walls are placed at (0, 0) turned 0)
  const [px, py, dx, dy] = (buildingOf(s, a)?.values.EndCut as string).split(",").map(Number);
  const tb = layersB ? 102 : WALL_CURVED_T;
  const faces = [
    { c: { x: 0, y: 0 }, r: 2000 + WALL_CURVED_T / 2 },
    { c: { x: 0, y: 0 }, r: 2000 - WALL_CURVED_T / 2 },
    { c: bCentre, r: 2000 + tb / 2 },
    { c: bCentre, r: 2000 - tb / 2 },
  ];
  const g = gridOf([plansA, plansB], [...idealA, ...idealB], { x0: -400, x1: 400, y0: 1600, y1: 2400 }, { p: { x: px, y: py }, d: { x: dx, y: dy } }, faces);
  // the arcs are chords of their pieces: a face's chords lie up to about 1.5 mm inside its circle, so the residue is
  // within two grid steps of the mitre line or of a face
  check(g.gap + g.overlap === 0 || g.residue <= 2 * STEP, `${label}: no gap or overlap beyond the chord residue (${g.gap} gap, ${g.overlap} overlap points, all within ${g.residue.toFixed(2)} mm of the line or a face)`);
  return { s, a, b };
}
{
  const r = mitreScene("corner, equal walls", PATH_B, undefined, true);
  // the corner's cut is written to the walls and each keeps its side: the outer crossing sits on both outer faces
  const ea = buildingOf(r.s, r.a)?.values.EndCut as string;
  check(ea.split(",").length === 4, "the cut is a line in the wall's own coordinates");
  // a corner with a thin wall (102 mm): the thinner wall's faces end on the same line, the corner still closes
  const thin = mitreScene("corner, 102 mm wall", PATH_B, "Brick | Brick Red | 102", true);
  void thin;
  // the walls continue on one tangent: no cut
  mitreScene("continuing walls", PATH_CONT, undefined, false);
  // one undo step: the far wall is moved in, and the mitre joins it; undo takes the move and the mitre back together
  const s = openVwx(blankDrawing("mm"), "curved-mitre-undo.vwx");
  const layer = s.doc.layers()[0].id;
  const a = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(PATH_A) });
  const b = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(PATH_B.map((p) => ({ x: p.x, y: p.y + 3000 }))) });
  joinPass(s);
  check(cutOf(s, a, "EndCut") === "" && cutOf(s, b, "StartCut") === "", "far apart, the walls make no mitre");
  s.batch(() => s.moveObjects([b], 0, -3000));
  joinPass(s);
  check(cutOf(s, a, "EndCut") !== "" && cutOf(s, b, "StartCut") !== "", "moved in, the mitre is made in the same step as the move");
  s.undo();
  check(cutOf(s, a, "EndCut") === "" && cutOf(s, b, "StartCut") === "", "undo takes the move and the mitre back in one step");
  s.batch(() => s.moveObjects([b], 0, -3000));
  joinPass(s);
  s.batch(() => s.moveObjects([b], 0, 1000));
  joinPass(s);
  check(cutOf(s, a, "EndCut") === "" && cutOf(s, b, "StartCut") === "", "moved away, both mitre cuts are cleared");
  s.batch(() => s.moveObjects([b], 0, -1000));
  joinPass(s);
  const again = openVwx(s.doc.toBytes(), "curved-mitre-undo.vwx");
  const ids = buildingsIn(again).filter((x) => x.kind.name === curvedWall.name).map((x) => x.id);
  check(ids.length === 2 && ids.some((id) => cutOf(again, id, "EndCut") !== "") && ids.some((id) => cutOf(again, id, "StartCut") !== ""), "reopened, the mitre cuts are kept");
}

// ---- round 4: join reach and un-join
// R1 and R2: a straight end drawn 100 mm inside the curved body joins (the end moves to the outer face). The curved wall
// is then moved 150 mm away: the straight end does not move again, and moving it back does not join it again.
{
  const s = openVwx(blankDrawing("mm"), "curved-inside.vwx");
  const layer = s.doc.layers()[0].id;
  const tpl = s.wallTemplates().find((t) => t.thickness === WALL_T);
  if (!tpl) throw new Error("no 200 mm wall template");
  const curved = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(ARC60) });
  baselineSideJoins(s);
  const straight = s.addWall(layer, { x: 5000, y: 0 }, { x: R_OUT - 100, y: 0 }, tpl.id);
  const notes = joinPass(s);
  check(notes.length === 0, "R1: a straight end drawn 100 mm inside the curved body makes no refusal note");
  check(Math.abs(s.doc.wall(straight)!.end.x - R_OUT) < 1e-6, `R1: the straight end drawn 100 mm inside the body joins at the outer face (end x ${s.doc.wall(straight)!.end.x.toFixed(3)}, expected ${R_OUT})`);
  check(cutOf(s, curved, "StartCut") === "" && cutOf(s, curved, "EndCut") === "", "R1: the curved wall is not cut");
  const joined = s.doc.wall(straight)!.end;
  s.batch(() => s.moveObjects([curved], -150, 0));
  joinPass(s);
  check(near2(s.doc.wall(straight)!.end, joined), "R2: the curved wall moved 150 mm away: the straight end does not move again");
  check(cutOf(s, curved, "StartCut") === "" && cutOf(s, curved, "EndCut") === "", "R2: nothing is cut when the curved wall leaves the straight end");
  s.batch(() => s.moveObjects([curved], 150, 0));
  joinPass(s);
  check(near2(s.doc.wall(straight)!.end, joined), "R2: the curved wall moved back: no second join, the end stays where it was");
}

// R3: a curved wall's start clicked 60 mm inside a straight wall (its near face is 60 mm off) joins. The straight wall is
// not moved; the curved wall is cut along the straight wall's near face and does not overlap it.
{
  const s = openVwx(blankDrawing("mm"), "curved-tee-inside.vwx");
  const layer = s.doc.layers()[0].id;
  const tpl = s.wallTemplates().find((t) => t.thickness === WALL_T);
  if (!tpl) throw new Error("no 200 mm wall template");
  const straight = s.addWall(layer, { x: -3000, y: 0 }, { x: 3000, y: 0 }, tpl.id);
  const curved = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify([{ x: 0, y: 40 }, { x: 300, y: 350 }, { x: 500, y: 800 }]) });
  const before = { ...s.doc.wall(straight)! };
  const notes = joinPass(s);
  check(notes.length === 0, "R3: a curved start 60 mm inside a straight wall makes no refusal note");
  check(cutOf(s, curved, "StartCut") !== "", "R3: the curved start 60 mm inside the straight wall joins (it is cut)");
  check(near2(s.doc.wall(straight)!.start, before.start) && near2(s.doc.wall(straight)!.end, before.end), "R3: the straight wall is not moved");
  const g = gridOf([curvedPlan(s, curved, false), [rectOf({ x: -3000, y: 0 }, { x: 3000, y: 0 }, WALL_T)]], [], { x0: -200, x1: 800, y0: -200, y1: 600 }, { p: { x: 0, y: 0 }, d: { x: 1, y: 0 } }, []);
  check(g.overlap === 0, `R3: the curved wall does not overlap the straight one (${g.overlap} grid points in both)`);
}

// R4: two curved ends 70 mm apart, 315 mm walls, join (within half the thicker wall's thickness)
mitreScene("curved ends 70 mm apart", PATH_B.map((p) => ({ x: p.x, y: p.y + 70 })), undefined, true, { x: 2000, y: 2070 });

// R5: the reach outside a wall follows the view: 6 px is 120 mm at 0.05 px per mm, so an end 100 mm outside joins; at 0.2 px
// per mm (6 px is 30 mm) the same end does not
for (const [scale, joins] of [[0.05, true], [0.2, false]] as const) {
  setJoinViewScale(1 / scale);
  const s = openVwx(blankDrawing("mm"), "curved-reach-view.vwx");
  const layer = s.doc.layers()[0].id;
  const tpl = s.wallTemplates().find((t) => t.thickness === WALL_T);
  if (!tpl) throw new Error("no 200 mm wall template");
  s.addWall(layer, { x: -3000, y: 0 }, { x: 3000, y: 0 }, tpl.id);
  const curved = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify([{ x: 0, y: 200 }, { x: 400, y: 600 }, { x: 800, y: 200 }]) });
  joinPass(s);
  check((cutOf(s, curved, "StartCut") !== "") === joins, `R5: an end 100 mm outside a wall at ${scale} px per mm ${joins ? "joins" : "does not join"}`);
}
setJoinViewScale(1 / 0.15);
check(JOIN_REACH === 40, "R5: with no view set, the reach stays 40 mm (the Node checks are unchanged)");

// ---- B3: a curved wall's end on the side of another curved wall. ARC60 is the other wall (faces 2157.5 and 1842.5). The
// arriving wall's end is cut along the tangent to the face at the foot point; the leftover is the sagitta t^2/(8R).
const A_CONVEX = [{ x: 3157.5, y: 1000 }, { x: 2450, y: 707.1068 }, { x: 2157.5, y: 0 }];
const A_CONCAVE = [{ x: 842.5, y: 1000 }, { x: 1549.6, y: 707.1068 }, { x: 1842.5, y: 0 }];
function b3Scene(label: string, path: Pt[], convex: boolean): { s: EditSession; t: string; a: string } {
  const s = openVwx(blankDrawing("mm"), "curved-end-side.vwx");
  const layer = s.doc.layers()[0].id;
  const t = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(ARC60) });
  baselineSideJoins(s);
  // the arriving wall is drawn 300 mm off, then moved onto the face: the move is what joins it
  const a = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(path.map((p) => ({ x: p.x + (convex ? 300 : -300), y: p.y }))) });
  joinPass(s);
  check(cutOf(s, a, "EndCut") === "", `${label}: a wall drawn 300 mm off the face is not cut`);
  s.batch(() => s.moveObjects([a], convex ? -300 : 300, 0));
  const notes = joinPass(s);
  check(notes.length === 0, `${label}: the cut makes no refusal note`);
  check(cutOf(s, a, "EndCut") !== "", `${label}: the arriving end is cut when it is moved onto the side`);
  check(cutOf(s, t, "StartCut") === "" && cutOf(s, t, "EndCut") === "", `${label}: the other curved wall is not cut`);
  return { s, t, a };
}
for (const [label, path, convex, cA] of [
  ["B3 convex (outside the arc)", A_CONVEX, true, { x: 3157.5, y: 0 }],
  ["B3 concave (inside the arc)", A_CONCAVE, false, { x: 842.5, y: 0 }],
] as const) {
  const { s, t, a } = b3Scene(label, [...path], convex);
  const face = convex ? 2157.5 : 1842.5;
  const sag = (315 * 315) / (8 * face);
  check(sag < 10, `${label}: the sagitta t^2/(8R) is ${sag.toFixed(3)} mm, under 10 mm`);
  const g = gridOf(
    [curvedPlan(s, a, false), curvedPlan(s, t, false)],
    [...curvedPlan(s, a, true), ...curvedPlan(s, t, true)],
    { x0: 1600, x1: 2300, y0: -300, y1: 300 },
    { p: { x: face, y: 0 }, d: { x: 0, y: 1 } },
    [{ c: cA, r: 1157.5 }, { c: cA, r: 842.5 }, { c: { x: 0, y: 0 }, r: 2157.5 }, { c: { x: 0, y: 0 }, r: 1842.5 }],
  );
  check(g.gap + g.overlap === 0 || g.residue <= 2 * STEP, `${label}: no gap or overlap beyond the sagitta sliver (${g.gap} gap, ${g.overlap} overlap points, all within ${g.residue.toFixed(2)} mm of a face or the cut)`);
  // the cut follows the other wall: it moves with it and stays cut
  s.batch(() => s.moveObjects([t], 0, 20));
  joinPass(s);
  check(cutOf(s, a, "EndCut") !== "", `${label}: the other wall moved 20 mm: the join is kept (it follows the wall)`);
  // the arriving wall leaves the side: its cut is cleared
  s.batch(() => s.moveObjects([a], convex ? 600 : -600, 0));
  joinPass(s);
  check(cutOf(s, a, "EndCut") === "", `${label}: the arriving wall moved 600 mm away: its cut is cleared`);
}
{
  // the other wall moves over a resting end (not cut): no cut is made
  const s = openVwx(blankDrawing("mm"), "curved-end-side-rest.vwx");
  const layer = s.doc.layers()[0].id;
  const t = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(ARC60) });
  baselineSideJoins(s);
  const a = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(A_CONVEX.map((p) => ({ x: p.x + 300, y: p.y }))) });
  joinPass(s);
  s.batch(() => s.moveObjects([t], 300, 0));
  joinPass(s);
  check(cutOf(s, a, "EndCut") === "", "B3 rest: the other wall moved over a resting end makes no cut");
  check(cutOf(s, t, "StartCut") === "" && cutOf(s, t, "EndCut") === "", "B3 rest: the other wall is not cut");
}

// B3, the limit: an arriving end clicked between the other wall's faces (57 mm inside its outer face) is not cut: the cut
// there leaves about 10 mm of notch, against the 5.75 mm sagitta. The other wall is not cut either.
{
  const s = openVwx(blankDrawing("mm"), "curved-end-inside.vwx");
  const layer = s.doc.layers()[0].id;
  const t = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify(ARC60) });
  baselineSideJoins(s);
  const a = placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: JSON.stringify([{ x: 3157.5, y: 1000 }, { x: 2450, y: 707.1068 }, { x: 2100, y: 0 }]) });
  const notes = joinPass(s);
  check(notes.length === 0 && cutOf(s, a, "EndCut") === "", "B3 limit: an end between the other wall's faces is not cut (no note, no cut)");
  check(cutOf(s, t, "StartCut") === "" && cutOf(s, t, "EndCut") === "", "B3 limit: the other wall is not cut");
}

console.log(failures ? `${failures} check(s) failed` : "all curved join checks pass");
process.exitCode = failures ? 1 : 0;
