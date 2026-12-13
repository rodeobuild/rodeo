// Checks the doors and windows set in a Curved Wall (curvedDoors.ts) under Node on a blank drawing. Run from web/:
//   npx tsx src/features/building/curvedDoors.check.ts
// A door placed by the tool's function sits on the arc at the place clicked, turned to the tangent (flipped to the side
// clicked); its opening is cut through the wall (the volume removed is the thickness times the width along the centre
// line times the height). Resizing, moving along the arc, moving the wall, reshaping it, deleting the door and deleting
// the wall are each kept in step after an edit, in the same undo step; a saved and reopened drawing keeps them. The door
// is drawn by the editor, so this checks its place and the wall's solids, not its drawing.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type EditSession, type Pt } from "@rodeo.build/vwx";
import { buildingOf, contextOf, placeBuilding, renderBuilding } from "./engine.ts";
import { valuesOf } from "./kind.ts";
import { volume, type Face } from "./kit.ts";
import { curvedWall, openingsOf } from "./kinds/curvedWall.ts";
import { doorHooks, keepCurvedDoors, placeInCurvedWall, previewInCurvedWall, watchCurvedDoors } from "./curvedDoors.ts";

// the editor draws a door or window (doorWindow.ts); this check only needs its place in the wall
doorHooks.redraw = () => {};

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const ctx = contextOf(50, "Millimeters");
const THICK = 315;
const deg = (r: number): number => (r * 180) / Math.PI;
const rad = (d: number): number => (d * Math.PI) / 180;

/** A half circle of radius 2000 centred at (2000, 0), from (0,0) over the top to (4000,0). */
const HALF = JSON.stringify([{ x: 0, y: 0 }, { x: 2000, y: 2000 }, { x: 4000, y: 0 }]);
/** The same at radius 6000, centred at (6000, 0). */
const BIG = JSON.stringify([{ x: 0, y: 0 }, { x: 6000, y: 6000 }, { x: 12000, y: 0 }]);

function fresh(path = HALF, given: Record<string, string> = {}): { s: EditSession; wall: string; layer: string } {
  const s = openVwx(blankDrawing("mm"), "curved-doors.vwx");
  const layer = s.doc.layers()[0].id;
  const wall = s.batch(() => placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: path, ...given }));
  watchCurvedDoors(s);
  return { s, wall, layer };
}

/** The wall's settings as its builder reads them. */
const valuesOfWall = (s: EditSession, wall: string): Record<string, string | number | boolean> => buildingOf(s, wall)!.values as Record<string, string | number | boolean>;
const openingsText = (s: EditSession, wall: string): string => String(valuesOfWall(s, wall).Openings ?? "");
const faceVolume = (faces: readonly Face[]): number => volume(faces);
/** The wall's solids' volume as its builder draws them now. */
const wallVolume = (s: EditSession, wall: string): number => {
  const b = renderBuilding(curvedWall, valuesOfWall(s, wall), ctx);
  return b.solids.reduce((t, p) => t + faceVolume(p.faces), 0);
};
const solidVolume = (path: string): number => {
  const s = openVwx(blankDrawing("mm"), "solid.vwx");
  const layer = s.doc.layers()[0].id;
  const w = s.batch(() => placeBuilding(s, layer, curvedWall, { x: 0, y: 0 }, 0, { Path: path }));
  return wallVolume(s, w);
};
/** Where a point lies on a circle of radius `r` centred at `c`, at `theta` degrees. */
const onArc = (c: Pt, r: number, theta: number): Pt => ({ x: c.x + r * Math.cos(rad(theta)), y: c.y + r * Math.sin(rad(theta)) });
const doorPose = (s: EditSession, d: string): { at: Pt; turn: number } => {
  const o = s.doc.object(d)!;
  return { at: o.insertion!, turn: o.turned ?? 0 };
};
/** The wall's rows as they read now, or the reason they don't. */
const rowsOf = (s: EditSession, wall: string) => openingsOf(openingsText(s, wall));
/** The row naming `door`, if the wall has one. */
const rowFor = (s: EditSession, wall: string, door: string) => {
  const r = rowsOf(s, wall);
  return Array.isArray(r) ? r.find((o) => o.door === door) : undefined;
};
const doorRec = (s: EditSession, d: string) => s.doc.records(d).find((r) => r.parametric && (r.name === "Door" || r.name === "Window"))!;
const field = (s: EditSession, d: string, name: string): number => Number(doorRec(s, d).fields.find((f) => f.name === name)!.value);

// ---- a door outside the wall: on the arc at the click, turned to its tangent, the outside its side ----
const SOLID_HALF = solidVolume(HALF);
{
  const { s, wall } = fresh();
  const P = onArc({ x: 2000, y: 0 }, 2100, 60);
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, P, {}));
  const pose = doorPose(s, d);
  const dist = Math.hypot(pose.at.x - 2000, pose.at.y);
  check(near(dist, 2000, 0.05), `a door clicked outside a radius-2000 wall stands on its centre line (${dist.toFixed(3)} mm from the centre)`);
  const angle = deg(Math.atan2(pose.at.y, pose.at.x - 2000));
  check(near(angle, 60, 0.01), `the door stands where the click lies along the arc (${angle.toFixed(3)} degrees)`);
  check(near(pose.turn, -30, 0.01), `the door is turned to the tangent there, -30 degrees (${pose.turn.toFixed(3)})`);
  const row = rowFor(s, wall, d)!;
  check(row !== undefined && near(row.at, (Math.PI - rad(60)) * 2000, 0.5), `its row's middle is at the arc length to the click (${row?.at.toFixed(2)} vs ${((Math.PI - rad(60)) * 2000).toFixed(2)})`);
  const normal = { x: Math.cos(rad(pose.turn + 90)), y: Math.sin(rad(pose.turn + 90)) };
  check(normal.x * (pose.at.x - 2000) + normal.y * pose.at.y > 0, "clicked outside, the door's side faces outside the wall");
  const want = THICK * row!.width * row!.height;
  const drop = SOLID_HALF - wallVolume(s, wall);
  check(near(drop, want, 0.0025 * want), `the opening takes the wall's thickness, width and height out of it (${(drop / 1e9).toFixed(4)} m³ of ${(want / 1e9).toFixed(4)})`);
  check(doorRec(s, d).name === "Door", "the door is a Door object: a real door with its own record");
  check(openingsText(s, wall).endsWith(`| ${d}`), "its row names the door's id");
}

// ---- a click inside the wall faces the door inside ----
{
  const { s, wall } = fresh();
  const P = onArc({ x: 2000, y: 0 }, 1900, 60);
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, P, {}));
  const pose = doorPose(s, d);
  check(near(pose.turn, 150, 0.01), `clicked inside, the door is turned half round to face inside (${pose.turn.toFixed(3)} degrees)`);
  const normal = { x: Math.cos(rad(pose.turn + 90)), y: Math.sin(rad(pose.turn + 90)) };
  check(normal.x * (pose.at.x - 2000) + normal.y * pose.at.y < 0, "clicked inside, the door's side faces inside the wall");
}

// The wall's faces are chords of its arc (a piece of Smooth length), so a cut comes out a fraction under the sector it
// should be: 0.25% of it is the tolerance here.
// ---- a window: its sill is its opening's floor in the wall ----
{
  const { s, wall } = fresh();
  const w = s.batch(() => placeInCurvedWall(s, "Window", wall, onArc({ x: 2000, y: 0 }, 2100, 90), {}));
  const row = rowFor(s, wall, w);
  check(row !== undefined && row.sill > 0 && row.height > 0, `a window's row has a sill above the floor (sill ${row?.sill}, height ${row?.height})`);
  const drop = SOLID_HALF - wallVolume(s, wall);
  check(row !== undefined && near(drop, THICK * row.width * row.height, 0.0025 * THICK * row.width * row.height), "a window cuts the wall from its sill to its head through every layer");
}

// ---- radius 6 m: the same click gives the same angle at the bigger radius ----
{
  const { s, wall } = fresh(BIG);
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 6000, y: 0 }, 6100, 60), {}));
  const pose = doorPose(s, d);
  check(near(Math.hypot(pose.at.x - 6000, pose.at.y), 6000, 0.05) && near(pose.turn, -30, 0.01), `radius 6 m: the door stands on the arc and turned to its tangent (${pose.turn.toFixed(3)})`);
}

// ---- refusals: an end passed, an overlap, a Bottom that isn't 0 ----
{
  const { s, wall } = fresh();
  let msg = "";
  try {
    s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 179), {}));
  } catch (err) {
    msg = (err as Error).message;
  }
  check(/past an end/.test(msg), `a door that would reach past an end is refused (${msg})`);
  check(openingsText(s, wall) === "" && s.doc.objects(s.doc.layers()[0].id).filter((o) => o.parentId === null).length === 1, "a refused door leaves the wall and the drawing as they were");
  const first = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  let overlap = "";
  try {
    s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 62), {}));
  } catch (err) {
    overlap = (err as Error).message;
  }
  check(/overlap/.test(overlap), `a door over another is refused (${overlap})`);
  check(openingsText(s, wall).split(";").length === 1 && openingsText(s, wall).endsWith(first), "the refused door leaves one row");
  // a door clear of the first one goes in beside it, with its own row
  const second = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 120), {}));
  check(rowFor(s, wall, second) !== undefined && openingsText(s, wall).split(";").length === 2, "a door clear of another goes in beside it, with its own row");
  s.batch(() => s.setRecordField(wall, buildingOf(s, wall)!.format, "Bottom", 300));
  const bottom = curvedWall.problem!(valuesOf(curvedWall, { ...valuesOfWall(s, wall), Bottom: 300 }));
  check(bottom !== null && /Bottom/.test(bottom), `a wall with doors in it can't have its Bottom moved (${bottom})`);
}

// ---- a door resized: its row follows, and the opening with it; undo turns both back ----
{
  const { s, wall, layer: _layer } = fresh();
  void _layer;
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  const before = rowFor(s, wall, d)!;
  const at0 = doorPose(s, d).at;
  s.batch(() => s.setRecordField(d, doorRec(s, d).format, "DoorWidth", 1200));
  s.followOn(() => keepCurvedDoors(s));
  const after = rowFor(s, wall, d)!;
  check(after.width > before.width + 290 && near(after.width - before.width, 300, 0.01), `resizing the door to 1200 wide widens its row by 300 (${before.width} to ${after.width})`);
  check(near(after.at, before.at, 0.01) && near(doorPose(s, d).at.x, at0.x, 0.01), "resizing keeps the door's place along the arc");
  const drop = SOLID_HALF - wallVolume(s, wall);
  check(near(drop, THICK * after.width * after.height, 0.0025 * THICK * after.width * after.height), "the opening is cut to the new width");
  s.undo();
  check(near(rowFor(s, wall, d)!.width, before.width, 0.01) && field(s, d, "DoorWidth") !== 1200, "one undo puts the door's width and its row back together");
}

// ---- a door moved along the arc: its row follows, and it stands on the arc; dragged off the arc it is put back ----
{
  const { s, wall } = fresh();
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  const now = doorPose(s, d).at;
  const to = onArc({ x: 2000, y: 0 }, 2000, 90);
  s.batch(() => s.moveObjects([d], to.x - now.x, to.y - now.y));
  s.followOn(() => keepCurvedDoors(s));
  const row = rowFor(s, wall, d)!;
  check(near(row.at, (Math.PI / 2) * 2000, 0.5), `a door dragged along the arc to 90 degrees moves its row's place to ${row.at.toFixed(2)} mm`);
  const pose = doorPose(s, d);
  check(near(Math.hypot(pose.at.x - 2000, pose.at.y), 2000, 0.05) && near(pose.turn, 0, 0.01), "the door stands on the arc, turned to its tangent (0 degrees at the top)");
  s.batch(() => s.moveObjects([d], 0, 80));
  s.followOn(() => keepCurvedDoors(s));
  const put = doorPose(s, d).at;
  check(near(Math.hypot(put.x - 2000, put.y), 2000, 0.05), "a door dragged off the arc is put back on it");
}

// ---- the wall moved: its doors go with it; the wall reshaped: its doors go to the new arc at their rows ----
{
  const { s, wall } = fresh();
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  const row0 = rowFor(s, wall, d)!;
  const p0 = doorPose(s, d).at;
  s.batch(() => s.moveObjects([wall], 1000, 500));
  s.followOn(() => keepCurvedDoors(s));
  const p1 = doorPose(s, d).at;
  check(near(p1.x - p0.x, 1000, 0.05) && near(p1.y - p0.y, 500, 0.05), `moving the wall moves its door with it (${(p1.x - p0.x).toFixed(2)}, ${(p1.y - p0.y).toFixed(2)})`);
  check(near(rowFor(s, wall, d)!.at, row0.at, 0.01), "moving the wall keeps the door's row");
  s.batch(() => s.moveObjects([wall], -1000, -500));
  s.followOn(() => keepCurvedDoors(s));
  // reshape: the middle point is pushed out to y 2500, the arc through the same ends with a bigger radius
  const reshaped = JSON.stringify([{ x: 0, y: 0 }, { x: 2000, y: 2500 }, { x: 4000, y: 0 }]);
  s.batch(() => s.setRecordField(wall, buildingOf(s, wall)!.format, "Path", reshaped));
  s.followOn(() => keepCurvedDoors(s));
  const k = Math.pow(2000, 2) + Math.pow(0, 2);
  void k;
  // the new centre: x 2000, y such that (2000)^2 + y^2 = (2500 - y)^2  -> y = (2500^2 - 2000^2) / (2 * 2500)
  const cy = (2500 * 2500 - 2000 * 2000) / (2 * 2500);
  const R2 = 2500 - cy;
  const p2 = doorPose(s, d).at;
  check(near(Math.hypot(p2.x - 2000, p2.y - cy), R2, 0.05), `reshaping the wall puts its door on the new arc (${Math.hypot(p2.x - 2000, p2.y - cy).toFixed(2)} vs ${R2.toFixed(2)} from its centre)`);
}

// ---- a door deleted: its row goes and the wall closes up ----
{
  const { s, wall } = fresh();
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  s.batch(() => s.deleteObjects([d]));
  s.followOn(() => keepCurvedDoors(s));
  check(!openingsText(s, wall).includes(d), "deleting the door takes its row out");
  check(near(wallVolume(s, wall), SOLID_HALF, 1), "the wall closes up where the door was");
  s.undo();
  check(openingsText(s, wall).includes(d) && wallVolume(s, wall) < SOLID_HALF - 1, "one undo brings the door and its opening back together");
}

// ---- a wall deleted: its doors go with it ----
{
  const { s, wall } = fresh();
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  s.batch(() => s.deleteObjects([wall]));
  s.followOn(() => keepCurvedDoors(s));
  check(s.doc.object(d) === null, "deleting the wall deletes the door set in it");
  s.undo();
  check(s.doc.object(d) !== null && s.doc.object(wall) !== null, "one undo brings the wall and its door back");
}

// ---- a saved and reopened drawing keeps the doors in their walls ----
{
  const { s, wall } = fresh();
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  const again = openVwx(s.doc.toBytes(), "curved-doors.vwx");
  const back = rowFor(again, wall, d);
  check(back !== undefined && back.door === d, "reopened, the wall's row still names its door");
  const w2 = Array.isArray(back) ? back : undefined;
  void w2;
  check(near(wallVolume(again, wall), wallVolume(s, wall), 1e-6), "reopened, the wall's solids are cut as before");
}

// ---- a row typed out of the wall: its door goes back in it ----
{
  const { s, wall } = fresh();
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, onArc({ x: 2000, y: 0 }, 2100, 60), {}));
  s.batch(() => s.setRecordField(wall, buildingOf(s, wall)!.format, "Openings", ""));
  s.followOn(() => keepCurvedDoors(s));
  check(rowFor(s, wall, d) !== undefined && s.doc.object(d) !== null, "a row typed out of its wall is put back, with its door");
}

// ---- a plain opening typed by hand is still a plain opening; a row whose door is gone goes ----
{
  const { s, wall } = fresh(HALF, { Openings: "3141.6 | 1000 | 2100 | 0" });
  s.batch(() => s.setRecordField(wall, buildingOf(s, wall)!.format, "Openings", "3141.6 | 1000 | 2100 | 0"));
  s.followOn(() => keepCurvedDoors(s));
  check(openingsText(s, wall) === "3141.6 | 1000 | 2100 | 0", "a typed opening with no door is left as it is");
  check(near(SOLID_HALF - wallVolume(s, wall), THICK * 1000 * 2100, 0.0025 * THICK * 1000 * 2100), "a typed opening still cuts the wall");
  s.batch(() => s.setRecordField(wall, buildingOf(s, wall)!.format, "Openings", "3141.6 | 1000 | 2100 | 0 | 9999-missing"));
  // the only row names a door that isn't there: the row goes, and the wall has no opening
  s.followOn(() => keepCurvedDoors(s));
  check(openingsText(s, wall) === "", "a row naming a door that isn't there is dropped");
}

// ---- the parts of an opening row read back ----
{
  const rows = openingsOf("3141.6 | 1000 | 2100 | 0 | abc-123; 500 | 800 | 2000");
  check(Array.isArray(rows) && rows.length === 2 && rows[0].door === "abc-123" && rows[1].door === undefined, "a row with an id reads back its id; a row without one is plain");
}

// ---- the hover preview: a click puts the door where the preview is drawn (within 1 mm, turned alike); nothing where refused ----
for (const [label, r, theta] of [["outside", 2100, 60], ["inside", 1900, 120]] as const) {
  const { s, wall } = fresh();
  const P = onArc({ x: 2000, y: 0 }, r, theta);
  const pv = previewInCurvedWall(s, "Door", wall, P, {});
  check(pv !== null, `the preview of a door ${label} is drawn`);
  if (!pv) continue;
  const d = s.batch(() => placeInCurvedWall(s, "Door", wall, P, {}));
  const o = s.doc.object(d)!;
  const dist = Math.hypot(o.insertion!.x - pv.origin.x, o.insertion!.y - pv.origin.y);
  let dt = ((o.turned ?? 0) * Math.PI) / 180 - pv.turn;
  dt = Math.abs(Math.atan2(Math.sin(dt), Math.cos(dt)));
  check(dist < 1 && dt < 1e-6, `a click ${label} places the door within 1 mm of its preview (${dist.toFixed(4)} mm, ${dt.toFixed(6)} rad)`);
  check(previewInCurvedWall(s, "Door", wall, P, {}) === null, `the preview ${label} is drawn nowhere where the door is already (the openings refuse the overlap)`);
}

// a click past an end of the arc: no preview, and the placement is refused as well
{
  const { s, wall } = fresh();
  const P = onArc({ x: 2000, y: 0 }, 2100, 200);
  check(previewInCurvedWall(s, "Door", wall, P, {}) === null, "a door clicked past the arc's end has no preview");
  let refused = false;
  try { s.batch(() => placeInCurvedWall(s, "Door", wall, P, {})); } catch { refused = true; }
  check(refused, "and a click past the arc's end is refused when placed");
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures) process.exit(1);
