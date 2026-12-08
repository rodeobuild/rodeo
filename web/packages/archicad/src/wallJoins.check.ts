// Checks the wall join rule under Node (the rule and its join classes are below, the check's own). Run from web/:
//   npx tsx packages/archicad/src/wallJoins.check.ts
// Made-up walls built here: an L (two walls ending on each other), a T (a stem ending on a through wall's
// run), a crossing (two walls passing through each other, no end on the other), three walls at one point
// (ambiguous), walls on two storeys at one point (they don't join), a curved wall (no outline from the
// rule). Then the outline the rule keeps is the wall's rectangle, square at both ends, for every join.
// With PLN_SAMPLES set to a folder of .pln/.pla files it also walks each file's walls with a stored
// footprint and checks the rule against it: a stored outline lying on the other side of its reference line
// (stale, or a flip the reader does not match) is counted, not checked. Each file must match at least 90% of
// the rest, every join kind reported. Nothing from those files is printed but counts.
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/wallJoins.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSTRUCTION_CLASSES, readConstruction, type Point2, type Wall } from "./construction.ts";
import { objectsInFile } from "./objects.ts";

// ---- the join model -------------------------------------------------------------------------------
// Where straight walls meet, and the plan outline a wall keeps there. Archicad stores each wall's
// outline on its own: the wall's rectangle from its reference line and faces, square at both ends
// where the reference line ends. That holds at an L corner (the two outlines overlap or leave a corner
// notch, as they are stored), at a T (the stem stops on the through wall's reference line, not on its
// near face) and where three or more walls meet. Measured on the Archicad 29 samples (wallJoins.check.ts):
// no stored outline is cut at a join, and no L end is mitred in any sample. So the outline of a wall
// with no stored footprint is its rectangle, as building.ts draws it; this model of the joins is the check's
// own, kept here as the evidence (nothing in the import uses it).
//
// The model classes the join at each end of a wall: what meets it (nothing, one wall's end (an L),
// one wall's run (a T), several walls, or a curve). The check counts those per file; nothing is drawn
// from them. The NWall junctions (junctions.ts) name the walls of a joint and are in every file; where a
// joint's own place is stored is not known.


/** Two reference-line points this close (metres) meet: 2 mm. */
const MEET = 0.002;

/** What meets one end of a wall: nothing, one wall's end (L), one wall's run (T), several walls, or a curve. */
type EndKind = "plain" | "L" | "T" | "ambiguous" | "curved";

/** The walls of one storey, by the grid cell their reference lines cross. */
interface JoinIndex {
  /** the walls whose reference lines cross this point's grid cell (test them with the exact distance) */
  near(p: Point2): readonly Wall[];
}

const CELL = 2;

const cellKey = (x: number, y: number): string => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;

/** An index of the walls by storey (`floor`, "" for none), each in the grid cells its reference line crosses. */
function buildJoinIndex(walls: readonly Wall[]): ReadonlyMap<string, JoinIndex> {
  const byFloor = new Map<string, Map<string, Wall[]>>();
  for (const w of walls) {
    const floor = w.floor ?? "";
    let cells = byFloor.get(floor);
    if (!cells) byFloor.set(floor, (cells = new Map()));
    const x0 = Math.min(w.begin.x, w.end.x) - MEET;
    const x1 = Math.max(w.begin.x, w.end.x) + MEET;
    const y0 = Math.min(w.begin.y, w.end.y) - MEET;
    const y1 = Math.max(w.begin.y, w.end.y) + MEET;
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        const key = `${i},${j}`;
        const list = cells.get(key);
        if (list) list.push(w);
        else cells.set(key, [w]);
      }
  }
  const out = new Map<string, JoinIndex>();
  for (const [floor, cells] of byFloor) out.set(floor, { near: (p) => cells.get(cellKey(p.x, p.y)) ?? [] });
  return out;
}

/** The index of a wall's own storey (an empty one when that storey has no walls). */
function joinIndexFor(index: ReadonlyMap<string, JoinIndex>, w: Wall): JoinIndex {
  return index.get(w.floor ?? "") ?? { near: () => [] };
}

const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point2, b: Point2): number => a.x * b.x + a.y * b.y;
const len = (a: Point2): number => Math.hypot(a.x, a.y);

/** Whether a wall is straight and has a length (arcs and polygonal outlines are outside the rule). */
function isStraight(w: Wall): boolean {
  return w.arcAngle === 0 && w.polygon === null && len(sub(w.end, w.begin)) > 0;
}

/** The distance from p to the segment a-b. */
function segmentDistance(p: Point2, a: Point2, b: Point2): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return len(sub(p, { x: a.x + ab.x * t, y: a.y + ab.y * t }));
}

/**
 * What meets a wall's end at P, among `nearby` (the walls near P, `self` among them and left out): a
 * straight wall with an end within MEET of P is an L, one whose run passes within MEET of P a T; two or
 * more make the end ambiguous (a three-way joint, decided by NWall junctions the rule does not read); a
 * curved or polygonal wall reaching P with nothing straight there is a curve.
 */
function endKind(p: Point2, self: Wall, nearby: readonly Wall[]): EndKind {
  let ends = 0;
  let runs = 0;
  let curved = false;
  for (const v of nearby) {
    if (v === self || v.guid === self.guid) continue;
    if (!isStraight(v)) {
      if (segmentDistance(p, v.begin, v.end) <= MEET) curved = true;
      continue;
    }
    if (len(sub(p, v.begin)) <= MEET || len(sub(p, v.end)) <= MEET) ends++;
    else if (segmentDistance(p, v.begin, v.end) <= MEET) runs++;
  }
  const n = ends + runs;
  if (n === 0) return curved ? "curved" : "plain";
  if (n > 1) return "ambiguous";
  return ends === 1 ? "L" : "T";
}

/** The kinds at the two ends of a wall, in the index of its storey. */
function joinKinds(w: Wall, index: JoinIndex): { begin: EndKind; end: EndKind } {
  return { begin: endKind(w.begin, w, index.near(w.begin)), end: endKind(w.end, w, index.near(w.end)) };
}

/**
 * A straight wall's plan outline as the rule keeps it, in the walls' units: its rectangle from its
 * reference line and faces, square at both ends wherever it joins. Null for a curved or polygonal
 * wall, which the caller draws another way.
 */
function joinRuleOutline(w: Wall): Point2[] | null {
  if (!isStraight(w)) return null;
  const dx = w.end.x - w.begin.x;
  const dy = w.end.y - w.begin.y;
  const l = Math.hypot(dx, dy);
  const nx = -dy / l;
  const ny = dx / l;
  const at = (p: Point2, off: number): Point2 => ({ x: p.x + nx * off, y: p.y + ny * off });
  return [at(w.begin, w.faces.outside), at(w.end, w.faces.outside), at(w.end, w.faces.insideEnd), at(w.begin, w.faces.insideBegin)];
}

// ---- the check --------------------------------------------------------------------------------------

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: Point2, b: Point2, eps = 1e-9): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= eps;

// ---- made-up walls ---------------------------------------------------------------------------------

let serial = 0;
/** A straight wall from a to b, `t` thick, its reference line on its outside face (offset 0, faces on its left). */
function wall(a: Point2, b: Point2, t = 0.2, floor = "storey-1"): Wall {
  serial++;
  return {
    guid: `w${serial}`,
    id: `W${serial}`,
    floor,
    begin: a,
    end: b,
    arcAngle: 0,
    centre: null,
    polygon: null,
    thickness: t,
    endThickness: t,
    faces: { outside: 0, insideBegin: -t, insideEnd: -t },
    footprint: null,
  } as unknown as Wall;
}
const at = (x: number, y: number): Point2 => ({ x, y });
const kinds = (walls: Wall[], w: Wall): { begin: EndKind; end: EndKind } => joinKinds(w, joinIndexFor(buildJoinIndex(walls), w));

// L: A ends where B begins, at (4, 0)
{
  const A = wall(at(0, 0), at(4, 0));
  const B = wall(at(4, 0), at(4, 3));
  const walls = [A, B];
  check(kinds(walls, A).end === "L" && kinds(walls, B).begin === "L", "L: each wall's meeting end is an L");
  check(kinds(walls, A).begin === "plain" && kinds(walls, B).end === "plain", "L: the free ends are plain");
}

// T: stem D ends at (2, 0), the middle of through wall E
{
  const E = wall(at(0, 0), at(4, 0));
  const D = wall(at(2, 3), at(2, 0));
  const walls = [E, D];
  check(kinds(walls, D).end === "T", "T: a stem ending on a through wall's run is a T");
  check(kinds(walls, E).begin === "plain" && kinds(walls, E).end === "plain", "T: the through wall's own ends stay plain");
}

// crossing: two walls pass through each other, neither ends on the other
{
  const G = wall(at(0, -2), at(0, 2));
  const H = wall(at(-2, 0), at(2, 0));
  const walls = [G, H];
  check(kinds(walls, G).begin === "plain" && kinds(walls, G).end === "plain" && kinds(walls, H).begin === "plain", "crossing: neither wall's ends sit on the other");
}

// three walls meeting at one point: ambiguous at the shared end
{
  const P = at(4, 0);
  const A = wall(at(0, 0), P);
  const B = wall(P, at(4, 3));
  const C = wall(P, at(4, -3));
  const walls = [A, B, C];
  check(kinds(walls, A).end === "ambiguous" && kinds(walls, B).begin === "ambiguous", "three walls at a point: their ends are ambiguous");
}

// walls on different storeys at one point do not join
{
  const A = wall(at(0, 0), at(4, 0), 0.2, "storey-1");
  const B = wall(at(4, 0), at(4, 3), 0.2, "storey-2");
  const walls = [A, B];
  check(kinds(walls, A).end === "plain" && kinds(walls, B).begin === "plain", "two storeys: walls do not join across a storey");
}

// a curved wall beside a straight one's end: the end is a curve, not an L
{
  const A = wall(at(0, 0), at(4, 0));
  const curve = { ...wall(at(4, 0), at(4, 3)), arcAngle: 1 } as unknown as Wall;
  const walls = [A, curve];
  check(endKind(at(4, 0), A, walls) === "curved", "curve: an end that meets only a curved wall is curved");
}

// the outline the rule keeps: the rectangle from the reference line and faces, square at both ends
{
  const A = wall(at(0, 0), at(4, 0), 0.2);
  const B = wall(at(4, 0), at(4, 3), 0.2);
  const ring = joinRuleOutline(A);
  const want = [at(0, 0), at(4, 0), at(4, -0.2), at(0, -0.2)];
  check(ring !== null && ring.length === 4 && ring.every((p, i) => near(p, want[i])), "outline: the L wall's rectangle, square where it meets B");
  // B runs north from (4, 0), its faces on its left (west) side, so its rectangle lies from x 4 to 4.2
  const wantB = [at(4, 0), at(4, 3), at(4.2, 3), at(4.2, 0)];
  const ringB = joinRuleOutline(B);
  check(ringB !== null && ringB.length === 4 && ringB.every((p, i) => near(p, wantB[i])), "outline: the wall beside it keeps its own rectangle (its corner overlaps A's, nothing is cut)");
  const curve = { ...wall(at(4, 0), at(4, 3)), arcAngle: 1 } as unknown as Wall;
  check(joinRuleOutline(curve) === null, "outline: a curved wall is left to the caller");
}

// ---- sample files ----------------------------------------------------------------------------------

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const files = readdirSync(folder)
    .filter((f) => /\.(pln|pla)$/i.test(f))
    .sort();
  for (const [i, file] of files.entries()) {
    const walls = readConstruction(objectsInFile(readFileSync(join(folder, file)), CONSTRUCTION_CLASSES)).walls;
    const index = buildJoinIndex(walls);
    const dist = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.y - b.y);
    const same = (a: readonly Point2[], b: readonly Point2[]): boolean =>
      a.length === b.length && Math.max(...a.map((p) => Math.min(...b.map((q) => dist(p, q)))), ...b.map((q) => Math.min(...a.map((p) => dist(p, q))))) <= 0.001;
    // the stored outline on the reference line's left (positive) or right side, against the faces' midline
    const stored = (w: Wall, f: readonly Point2[]): boolean => {
      const dx = w.end.x - w.begin.x;
      const dy = w.end.y - w.begin.y;
      const l = Math.hypot(dx, dy);
      const cx = f.reduce((s, p) => s + p.x, 0) / f.length;
      const cy = f.reduce((s, p) => s + p.y, 0) / f.length;
      const side = (cx - w.begin.x) * (-dy / l) + (cy - w.begin.y) * (dx / l);
      const mid = (w.faces.outside + (w.faces.insideBegin + w.faces.insideEnd) / 2) / 2;
      return Math.abs(side) < 1e-6 || Math.sign(side) === Math.sign(mid);
    };
    const rows = new Map<string, [number, number]>();
    const none = new Map<string, number>();
    let withFootprint = 0;
    let other = 0;
    let matched = 0;
    let checked = 0;
    for (const w of walls) {
      if (!isStraight(w)) continue;
      const k = joinKinds(w, joinIndexFor(index, w));
      const key = [k.begin, k.end].sort().join("+");
      if (!w.footprint) {
        none.set(key, (none.get(key) ?? 0) + 1);
        continue;
      }
      withFootprint++;
      const f = w.footprint.contours[0];
      if (!stored(w, f)) {
        other++;
        continue;
      }
      checked++;
      const ok = same(f, joinRuleOutline(w)!);
      if (ok) matched++;
      const r = rows.get(key) ?? [0, 0];
      r[1]++;
      if (ok) r[0]++;
      rows.set(key, r);
    }
    const share = checked ? matched / checked : 1;
    console.log(`file ${i + 1}: straight walls with a stored footprint ${withFootprint}, on the other side of their reference line ${other} (not checked), matched ${matched}/${checked}`);
    console.log(`  checked by join: ${[...rows].sort((a, b) => b[1][1] - a[1][1]).map(([k, [o, n]]) => `${k} ${o}/${n}`).join(", ") || "none"}`);
    console.log(`  no stored footprint, by join: ${[...none].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`);
    if (checked === 0) console.log(`  note: file ${i + 1}: no stored footprint to check (not counted as passed)`);
    else check(share >= 0.9, `file ${i + 1}: the join rule matches the stored outlines ${matched}/${checked}`);
  }
}

console.log(failures ? `${failures} failed` : "all wall join checks passed");
process.exit(failures ? 1 : 0);
