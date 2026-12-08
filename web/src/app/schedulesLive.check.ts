// The schedules on doors and windows made by Rodeo, end to end on a blank drawing: each door's own width, height and
// configuration reach its line (not the format's barn-door settings that sit beside them at their defaults), and a changed
// width shows after a recalculation. Run from web/:
//   npx tsx src/app/schedulesLive.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { EditSession } from "@rodeo.build/vwx";
import { DOOR, fieldsOf, withMark, WINDOW } from "./doorWindowDraw.ts";
import { addSpace } from "./space/make.ts";
import { F, spaceOf } from "@rodeo.build/vwx/space";
import { createSchedule, PRESETS } from "./schedules.ts";

let failures = 0;
function check(ok: boolean, what: string, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

const preset = (id: string) => PRESETS.find((p) => p.id === id)!;
const rows = (s: EditSession, index: number): string[][] => s.doc.worksheetRows(index) ?? [];

// doors as the Door tool places them: the table's defaults, then a width set on one
{
  const s = openVwx(blankDrawing("mm"), "blank.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  const a = s.addPluginObject(layer, DOOR, fieldsOf(DOOR), { DoorWidth: 900, IDLabel: "D1" }, { x: 0, y: 0 }, 0);
  const b = s.addPluginObject(layer, DOOR, fieldsOf(DOOR), { DoorWidth: 1200, DoorHeight: 2400, Config: "Swing Bi-part", IDLabel: "D2" }, { x: 2000, y: 0 }, 0);
  const index = createSchedule(s, preset("door"), "Door Schedule", null);
  let r = rows(s, index);
  const head = r[1];
  const col = (name: string): number => head.indexOf(name);
  check(r.length === 4, "two doors are two lines", JSON.stringify(r));
  check(r[2]?.[col("Width")] === "900" && r[3]?.[col("Width")] === "1200", "each door's own width is listed", JSON.stringify(r));
  check(r[2]?.[col("Height")] === "2100" && r[3]?.[col("Height")] === "2400", "each door's own height is listed", JSON.stringify(r));
  check(r[2]?.[col("Type")] === "Swing Simple" && r[3]?.[col("Type")] === "Swing Bi-part", "each door's configuration is listed", JSON.stringify(r));
  const format = s.doc.records(a).find((x) => x.parametric)!.format;
  s.setRecordField(a, format, "DoorWidth", 1000);
  s.recalculateWorksheets();
  r = rows(s, index);
  check(r[2]?.[col("Width")] === "1000" && r[3]?.[col("Width")] === "1200", "a changed width shows after a recalculation", JSON.stringify(r));
  void b;
}

// windows
{
  const s = openVwx(blankDrawing("mm"), "blank.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.addPluginObject(layer, WINDOW, fieldsOf(WINDOW), { Width: 1000, Height: 1100, IDLabel: "W1" }, { x: 0, y: 0 }, 0);
  s.addPluginObject(layer, WINDOW, fieldsOf(WINDOW), { Width: 1500, Height: 900, IDLabel: "W2" }, { x: 2000, y: 0 }, 0);
  const index = createSchedule(s, preset("window"), "Window Schedule", null);
  const r = rows(s, index);
  const head = r[1];
  check(r.length === 4 && r[2][head.indexOf("Width")] === "1000" && r[3][head.indexOf("Width")] === "1500" && r[3][head.indexOf("Height")] === "900", "each window's own size is listed", JSON.stringify(r));
}

// doors and windows set in a wall as the tools do take marks in order, so the schedule's Mark column is filled; a mark typed is kept
{
  const s = openVwx(blankDrawing("mm"), "blank.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  const [wall] = s.addPlainWalls(layer, [{ start: { x: 0, y: 0 }, end: { x: 8000, y: 0 }, thickness: 200, bottom: 0, top: 2700 }]);
  // as placeInWall sets one: the values given, with the next mark, written into a wall
  const put = (kind: typeof DOOR | typeof WINDOW, x: number, values: Record<string, string | number>): void => {
    s.addWallInsert(wall, kind, fieldsOf(kind), withMark(s.doc, kind, values), { x, y: 0 }, { x0: -450, x1: 450, z0: 0, z1: 2100 });
  };
  put(DOOR, 1000, { DoorWidth: 900 });
  put(DOOR, 3000, { DoorWidth: 900 });
  put(DOOR, 5000, { DoorWidth: 900, IDLabel: "D7" });
  put(DOOR, 7000, { DoorWidth: 900 });
  put(WINDOW, 2000, { Width: 1000 });
  const index = createSchedule(s, preset("door"), "Door Schedule", null);
  const r = rows(s, index);
  const marks = r.slice(2).map((row) => row[r[1].indexOf("Mark")]);
  check(marks.join() === "1,2,8,D7", "new doors are marked in order after the highest number, a typed mark kept", JSON.stringify(marks));
  const w = createSchedule(s, preset("window"), "Window Schedule", null);
  check(rows(s, w)[2]?.[0] === "1", "windows are numbered on their own", JSON.stringify(rows(s, w)));
}

// rooms: a Space of 8.41 m² (2900 x 2900 mm) in a millimetre drawing is listed as 8.41 m², not 8410000, and in a foot drawing as square feet
for (const [units, expect] of [["mm", "8.41 m²"], ["ftin", "90.52 sq ft"]] as const) {
  const s = openVwx(blankDrawing(units), "blank.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  const side = 2900;
  const ring = [{ x: 0, y: 0 }, { x: side, y: 0 }, { x: side, y: side }, { x: 0, y: side }];
  const id = s.batch(() => addSpace(s, { ring, layerId: layer, values: { [F.name]: "Study", [F.number]: "1" } }));
  const field = spaceOf(s.doc, id)!.fields.find((f) => f.name === F.area);
  const index = createSchedule(s, preset("room"), "Room Schedule", null);
  const r = rows(s, index);
  const head = r[1];
  check(r.length === 3 && r[2][head.indexOf("Area")] === expect, `${units}: the room's area reads ${expect}`, `${JSON.stringify(r)} (field ${field?.kind} ${field?.value})`);
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exitCode = 1;
