// Checks rooms from walls (walls.ts) on footprints alone, so it needs no drawing. Run from web/:
//   npx tsx src/app/space/walls.check.ts
// Four 200 mm walls round a 4000 x 3000 room give one room of 12 m² net and 13.44 m² gross (to the
// walls' centre lines); two rooms sharing a 100 mm partition meet on its centre line; an L-shaped
// room; walls that don't close make no room; and a wall of another thickness on one side.

import type { Pt } from "@rodeo.build/vwx";
import { roomsOf, type WallRoom } from "./spaceRooms.ts";
import { roomFigures } from "./spaceFigures.ts";
import { figuresOfTs, lessArea } from "@rodeo.build/vwx/space";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, eps = 0.5): boolean => Math.abs(a - b) <= eps;
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const area = (ring: readonly Pt[]): number => Math.abs(ring.reduce((a, p, i) => a + p.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * p.y, 0)) / 2;
const bounds = (ring: readonly Pt[]): { x0: number; x1: number; y0: number; y1: number } => ({
  x0: Math.min(...ring.map((p) => p.x)),
  x1: Math.max(...ring.map((p) => p.x)),
  y0: Math.min(...ring.map((p) => p.y)),
  y1: Math.max(...ring.map((p) => p.y)),
});
const hasCorner = (ring: readonly Pt[], x: number, y: number): boolean => ring.some((p) => near(p.x, x, 0.01) && near(p.y, y, 0.01));

/** Four 200 mm walls round a 4000 x 3000 room, the right one `right` thick (its centre line at x = 4100). */
const box = (right = 200): Pt[][] => [
  rect(-100, -200, 4100, 0), // bottom
  rect(-100, 3000, 4100, 3200), // top
  rect(-200, -100, 0, 3100), // left
  rect(4100 - right / 2, -100, 4100 + right / 2, 3100), // right
];

// one room, net and gross
{
  const rooms = roomsOf(box());
  check(rooms.length === 1, `four walls round a room give one room (${rooms.length})`);
  const r = rooms[0];
  check(near(area(r.net), 12e6, 1), `its net area is 12 m² (${area(r.net)})`);
  check(!!r.gross && near(area(r.gross), 13.44e6, 1), `its gross area is 13.44 m², 4200 x 3200 to the centre lines (${r.gross && area(r.gross)})`);
  check(!!r.gross && hasCorner(r.gross, -100, -100) && hasCorner(r.gross, 4100, 3100), "the gross corners lie on the walls' centre lines");
}

// two rooms sharing a 100 mm partition
{
  const rooms = roomsOf([...box(), rect(1950, -100, 2050, 3100)]);
  check(rooms.length === 2, `two rooms with a partition give two (${rooms.length})`);
  const grossSum = rooms.reduce((a, r) => a + (r.gross ? area(r.gross) : NaN), 0);
  check(near(grossSum, 13.44e6, 1), `their gross areas sum to the area inside the outer centre lines (${grossSum})`);
  const xs = rooms.map((r) => bounds(r.gross ?? []));
  check(xs.some((b) => near(b.x1, 2000)) && xs.some((b) => near(b.x0, 2000)), "the gross boundaries meet on the partition's centre line x = 2000");
}

// an L-shaped room
{
  const walls: Pt[][] = [
    rect(-100, -200, 4100, 0), // bottom
    rect(4000, -100, 4200, 1700), // right, lower part
    rect(2000, 1500, 4100, 1700), // the step's wall
    rect(2000, 1500, 2200, 3200), // the upper part's right wall
    rect(-100, 3000, 2200, 3200), // top of the upper part
    rect(-200, -100, 0, 3100), // left
  ];
  const rooms = roomsOf(walls);
  check(rooms.length === 1, `an L-shaped room is one room (${rooms.length})`);
  const r = rooms[0];
  check(near(area(r.net), 9e6, 1), `its net area is 9 m² (${area(r.net)})`);
  check(!!r.gross && near(area(r.gross), 10.44e6, 1), `its gross area is 10.44 m² (${r.gross && area(r.gross)})`);
  check(!!r.gross && hasCorner(r.gross, 2100, 1600) && hasCorner(r.gross, 4100, 1600), "its inner corner goes out to the step's centre line");
}

// walls that don't close
{
  const open = roomsOf([rect(-100, -200, 4100, 0), rect(-200, -100, 0, 3100), rect(4000, -100, 4200, 3100)]);
  check(open.length === 0, "walls that do not close make no room");
  check(roomsOf([]).length === 0, "no walls make no room");
}

// a wall of another thickness on one side: the room's net side moves, its gross stays at the centre line
{
  const rooms = roomsOf(box(300));
  check(rooms.length === 1, "a wall of 300 mm on one side still closes one room");
  const r = rooms[0];
  check(near(area(r.net), 3950 * 3000, 1), `its net area is the 3950 x 3000 inside (${area(r.net)})`);
  check(!!r.gross && near(area(r.gross), 13.44e6, 1), `its gross area is still 13.44 m² to the centre lines (${r.gross && area(r.gross)})`);
}

// a curved wall (an annulus of short segments): its edges stay put and the gross, when given, is no smaller than the net
{
  const n = 48;
  const ring = (r: number): Pt[] => Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((2 * Math.PI * i) / n), y: r * Math.sin((2 * Math.PI * i) / n) }));
  const outer = ring(3000);
  const inner = ring(2500);
  const band: Pt[][] = outer.map((p, i) => {
    const q = outer[(i + 1) % n];
    const ip = inner[i];
    const iq = inner[(i + 1) % n];
    return [p, q, iq, ip];
  });
  const rooms: WallRoom[] = roomsOf(band);
  check(rooms.length === 1, `a closed curved wall gives one room (${rooms.length})`);
  const r = rooms[0];
  check(!!r && (r.gross === null || area(r.gross) >= area(r.net) - 1), "a curved room's gross is null or no smaller than its net");
}

// a free wall ring and a column standing in a room: the room keeps its outline and gross, and its islands come off its net area
{
  const t = 200;
  const ring = (x0: number, y0: number, x1: number, y1: number): Pt[][] => [
    rect(x0 - t / 2, y0 - t / 2, x1 + t / 2, y0 + t / 2),
    rect(x0 - t / 2, y1 - t / 2, x1 + t / 2, y1 + t / 2),
    rect(x0 - t / 2, y0 + t / 2, x0 + t / 2, y1 - t / 2),
    rect(x1 - t / 2, y0 + t / 2, x1 + t / 2, y1 - t / 2),
  ];
  // a 10 x 10 m room, walls 200 thick
  const room10: Pt[][] = [rect(-100, -200, 10100, 0), rect(-100, 10000, 10100, 10200), rect(-200, -100, 0, 10100), rect(10000, -100, 10200, 10100)];
  const islandArea = (r: WallRoom): number => r.islands.reduce((a, ring2) => a + area(ring2), 0);
  const withRing = roomsOf([...room10, ...ring(4000, 4000, 6000, 6000)]);
  const outer = withRing.find((r) => near(area(r.net), 100e6, 1));
  check(!!outer && near(islandArea(outer), 4.84e6, 1), `a free 2 x 2 m ring is an island of the room: 4.84 m² of outer outline (${outer && islandArea(outer)})`);
  check(!!outer && !!outer.gross && near(area(outer.gross), 104.04e6, 1), `the gross area is still to the outer centre lines (${outer?.gross && area(outer.gross)})`);
  check(withRing.some((r) => near(area(r.net), 3.24e6, 1)), "the ring's inside is a room of its own, 3.24 m²");
  const withCol = roomsOf([...room10, rect(7000, 7000, 7500, 7500)]);
  check(withCol.length === 1 && near(islandArea(withCol[0]), 0.25e6, 1), `a 500 mm column standing in the room is an island of 0.25 m² (${withCol.map((r) => islandArea(r))})`);
  // a column (200 mm, 0.04 m²) inside the free ring: the ring's own room loses the column, and the outer room loses the ring only
  const nested = roomsOf([...room10, ...ring(4000, 4000, 6000, 6000), rect(4900, 4900, 5100, 5100)]);
  const outerN = nested.find((r) => near(area(r.net), 100e6, 1));
  const innerN = nested.find((r) => near(area(r.net), 3.24e6, 1));
  check(!!outerN && outerN.islands.length === 1 && near(islandArea(outerN), 4.84e6, 1), `the outer room loses the ring only, not the column inside it (${outerN && islandArea(outerN)})`);
  check(!!innerN && near(islandArea(innerN), 0.04e6, 1), `the ring's room loses the column inside it: 0.04 m² (${innerN && islandArea(innerN)})`);
  const both = roomsOf([...room10, ...ring(4000, 4000, 6000, 6000), rect(8000, 8000, 8500, 8500)]);
  const o2 = both.find((r) => near(area(r.net), 100e6, 1));
  check(!!o2 && o2.islands.length === 2 && near(islandArea(o2), 5.09e6, 1), `the ring and the column both come off: 5.09 m² (${o2 && islandArea(o2)})`);
  // the figures: the room's net area less its islands; the room's gross (to the outer centre lines) is not changed
  const f = figuresOfTs(o2!.net, o2!.gross, 2700, 3000);
  check(near(lessArea(f, islandArea(o2!), 2700).area, 94.91e6, 1), `the room's net figure is 94.91 m² (${lessArea(f, islandArea(o2!), 2700).area})`);
  check(near(lessArea(f, islandArea(o2!), 2700).grossArea, 104.04e6, 1), "its gross figure stays 104.04 m²");
  check(near(roomFigures(o2!.net, o2!.islands).area, 94.91e6, 1), `roomFigures takes the islands off too (${roomFigures(o2!.net, o2!.islands).area})`);
  check(near(roomFigures(o2!.net).area, 100e6, 1), "roomFigures without islands is the outline (100 m²)");
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
