// A room with a wall run standing free in it (a shaft): its Space's net area is less the run's, the run's inside is a room of
// its own, and each Space stays with its own room when the run moves, grows or goes.
// Run from web/:  node_modules/.bin/tsx src/app/space/islands.check.ts

import assert from "node:assert/strict";
import { openVwx, type Pt } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { F, insideRingTs, measured, netBoundaryOf, signedArea, spaceOf } from "@rodeo.build/vwx/space";
import { refitSpaces } from "@rodeo.build/building/spaceRefit";
import { roomHolding, wallRooms } from "@rodeo.build/building/spaceRooms";
import { addSpace } from "./make.ts";

const s = openVwx(blankDrawing("mm"), "islands.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
const P = (x: number, y: number): Pt => ({ x, y });
const run = (x0: number, y0: number, x1: number, y1: number): string[] => {
  const c = [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];
  const ids: string[] = [];
  c.forEach((a, i) => ids.push(s.addWall(layer, a, c[(i + 1) % 4]!, "plain-wall:200:3000", undefined, { before: ids[i - 1], after: i === 3 ? ids[0] : undefined })));
  return ids;
};
const m2 = (id: string, field: string): number => measured(spaceOf(s.doc, id)!, field, s.doc.info.units) / 1e6;
const near = (got: number, want: number, what: string): void => assert.ok(Math.abs(got - want) < 0.002, `${what}: ${got}, not ${want}`);

const outer = run(0, 0, 10000, 10000);
let shaft = run(4000, 4000, 6000, 6000);
const rooms = wallRooms(s, [...outer, ...shaft]);
assert.equal(rooms.length, 2);
const [big, small] = [roomHolding(rooms, P(2000, 2000))!, roomHolding(rooms, P(5000, 5000))!];
near(Math.abs(signedArea(big.net)) / 1e6, 96.04, "a click beside the shaft takes the big room");
near(Math.abs(signedArea(small.net)) / 1e6, 3.24, "a click in the shaft takes the shaft's own room");

const make = (room: typeof big): string => addSpace(s, { ring: room.net, layerId: layer, gross: room.gross, islands: room.islands, values: { [F.autoBoundary]: true } });
const [hall, core] = s.batch(() => [make(big), make(small)]);
near(m2(hall, F.area), 91.2, "the hall's net area is less the shaft");
near(m2(hall, F.grossArea), 100, "its gross area isn't");
near(m2(core, F.area), 3.24, "the shaft's own room");
const hallSpace = spaceOf(s.doc, hall)!;
const label = P(hallSpace.num(F.labelX) + big.net[0]!.x, hallSpace.num(F.labelY) + big.net[0]!.y);
assert.ok(!insideRingTs(label, big.islands[0]!), "the hall's label stands beside the shaft");

const width = (id: string): number => Math.max(...netBoundaryOf(s.doc, id)!.map((p) => p.x)) - Math.min(...netBoundaryOf(s.doc, id)!.map((p) => p.x));
refitSpaces(s); // the first call only looks
s.moveObjects(shaft, 500, 0);
refitSpaces(s);
near(m2(hall, F.area), 91.2, "moved: the hall keeps its area");
assert.ok(Math.abs(width(hall) - 9800) < 1 && Math.abs(width(core) - 1800) < 1, "and each Space its own room");
s.moveObjects(shaft, 1000, 0);
refitSpaces(s);
near(m2(core, F.area), 3.24, "moved off its Space's label: that Space doesn't take the hall");
near(m2(hall, F.area), 91.2, "and the hall is as it was");
s.deleteObjects(shaft);
refitSpaces(s);
near(m2(hall, F.area), 96.04, "gone: the hall has its whole area back");
near(m2(core, F.area), 3.24, "and the shaft's Space still doesn't take it");
s.moveObjects([outer[1]!], 1000, 0);
refitSpaces(s);
near(m2(core, F.area), 3.24, "nor when the hall's own walls move");
s.moveObjects([outer[1]!], -1000, 0);
refitSpaces(s);
shaft = run(3000, 3000, 6000, 6000);
refitSpaces(s);
near(m2(hall, F.area), 96.04 - 3.2 * 3.2, "a bigger one: its area comes off");
assert.ok(Math.abs(width(hall) - 9800) < 1, "and the hall is still the hall");
console.log("all passed");
