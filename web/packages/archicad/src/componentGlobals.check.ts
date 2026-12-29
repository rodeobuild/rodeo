// Checks the stair component globals. Run from web/:
//   npx tsx packages/archicad/src/componentGlobals.check.ts
// A synthetic stair (two step lines, a tread on the first, a placeholder at the origin) is checked
// first. Then, with PLN_SAMPLES set to a folder of Archicad files (skipped when it
// isn't set or is missing), each stair tread of "07 Hillside House AC27.pla" and
// "02 Grow.pla" gets its globals: a closed outline whose area is its going times its width, with
// the width the length of the step line it stands on and the going the spacing to the next one;
// consecutive treads of a stair rise by one riser height; and the outline Archicad stored in the
// tread's own payload (where it stores one) is found. Counts are printed per kind.

import { existsSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { GdlArray, Value } from "./gdl/runtime.ts";
import { componentAngle, componentGlobals } from "./componentGlobals.ts";
import { ARCHICAD_CLASSES, decodeArchicad, type ArchicadRead } from "./read.ts";
import type { PlacedObject } from "./libparts.ts";
import { readObjects, type ArchicadObject } from "./objects.ts";
import { flightStringerBodies, stairPartAngle } from "./stairParts.ts";
import { STRUCTURE_CLASSES } from "./structure.ts";

/** The distance from p to the segment a b. */
function toSegment(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const abx = b.x - a.x, aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2)) : 0;
  return Math.hypot(a.x + t * abx - p.x, a.y + t * aby - p.y);
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

// ---- synthetic stair ---------------------------------------------------------------------------

/** The table's rows as x,y pairs of a 5-row, 3-column GDL array. */
function rowsOf(a: Value | undefined): number[][] {
  if (!a || typeof a !== "object" || a.kind !== "array") return [];
  const out: number[][] = [];
  for (let r = 0; r < a.rows; r++) out.push([a.data[r * a.cols] as number, a.data[r * a.cols + 1] as number, a.data[r * a.cols + 2] as number]);
  return out;
}
const area = (pts: readonly number[][]): number => {
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) s += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  return Math.abs(s) / 2;
};

// Plan: the stair's origin at (10, 5), its local frame turned by 30 degrees, so the matrix is
// [[c, s, 0], [-s, c, 0], [0, 0, 1]] as stored, and the step lines 1.0 m wide, 0.25 m apart.
const c = Math.cos((30 * Math.PI) / 180);
const s = Math.sin((30 * Math.PI) / 180);
const origin = { x: 10, y: 5 };
// plan = origin + [[m0, m3], [m1, m4]] · local. With m0 = c, m3 = s, m1 = -s, m4 = c this is a turn by -30 degrees.
const matrix = [c, s, 0, -s, c, 0, 0, 0, 1];
const local = (x: number, y: number) => ({ x, y });
// Step lines in local coordinates: each 1.0 long across the stair (along local x), spaced 0.25 apart along y.
const stepLines = [0, 1, 2].map((k) => ({ a: local(-0.5, 0.25 * k), b: local(0.5, 0.25 * k) }));
const stair = {
  guid: "stair",
  id: "SYN",
  placement: { origin: { x: origin.x, y: origin.y, z: 0 }, matrix },
  stepLines,
  treads: ["t0", "t1"],
  risers: [],
  treadThickness: { t1: 0.05 },
} as const;
// The tread on the first step line: its origin at that line's middle in plan, with the frame turned by the stair's own angle.
const mid0 = { x: (stepLines[0].a.x + stepLines[0].b.x) / 2, y: (stepLines[0].a.y + stepLines[0].b.y) / 2 };
const planMid0 = { x: origin.x + matrix[0] * mid0.x + matrix[3] * mid0.y, y: origin.y + matrix[1] * mid0.x + matrix[4] * mid0.y };
// The tread's x runs along its step line, so its Symb's angle is the line's plan direction.
const lineAngle = Math.atan2(matrix[1], matrix[0]);
const onLine: PlacedObject = {
  guid: "p1", floor: null, layer: 0, id: "", libPart: null, params: [], group: null, database: null,
  position: { x: planMid0.x, y: planMid0.y, z: 0.12 }, angle: lineAngle, mirrored: false, a: 1, b: 1, height: 1, owner: { kind: "stair part", guid: "t1" },
} as unknown as PlacedObject;
const placeholder: PlacedObject = { ...onLine, guid: "p0", position: { x: 0, y: 0, z: 0 }, angle: 0, owner: { kind: "stair part", guid: "t0" } } as unknown as PlacedObject;
const synthetic = { structure: { stairs: [stair] }, libparts: { objects: [] } } as unknown as ArchicadRead;

const g1 = componentGlobals(synthetic, onLine);
check(g1 !== null, "a tread on a step line gets globals");
if (g1) {
  const poly = rowsOf(g1.get("STAIR_TREAD_GEOMETRY"));
  check(poly.length === 5 && near(poly[0][0], poly[4][0]) && near(poly[0][1], poly[4][1]), "its outline is closed");
  const rise = Math.max(...poly.map((p) => p[1])) - Math.min(...poly.map((p) => p[1]));
  const width = Math.max(...poly.map((p) => p[0])) - Math.min(...poly.map((p) => p[0]));
  check(near(width, 1.0) && near(rise, 0.25), `width 1.0 and going 0.25 from the step lines (got ${width.toFixed(4)} x ${rise.toFixed(4)})`);
  check(near(area(poly), 0.25), `its area is going times width (${area(poly).toFixed(6)})`);
  check(g1.get("TREAD_THICKNESS") === 0.05, "the stored thickness is passed on");
  const flags = g1.get("STAIR_TREAD_FLAGS") as GdlArray;
  check(flags.rows === 5 && flags.data.slice(0, 4).join(",") === "1,2,0,3", "edge types trailing, left, leading, right");
}
const g0 = componentGlobals(synthetic, placeholder);
check(g0 !== null && rowsOf(g0.get("STAIR_TREAD_GEOMETRY")).every((p) => p[0] === 0 && p[1] === 0), "a tread off the step lines is a one-point placeholder");
const other = componentGlobals(synthetic, { ...onLine, owner: { kind: "rail", guid: "x" } } as unknown as PlacedObject);
check(other === null, "a part not owned by a stair part gets nothing");

// a straight flight's stringer, with the numbers of Jooste House's "STAIR - 001" (ten treads 0.3 m apart and 0.15 m up, a
// band 0.152 m deep and 0.05 m thick whose path runs from 0.3 m before the first tread to 0.3 m past the last): Archicad's
// own sections and elevations draw it from -4.5 to -3 m, 3.3 m long, its head 0.152 m deep and level with the last tread
{
  const flight = Array.from({ length: 10 }, (_, k) => ({ a: local(-0.5, 0.3 * k), b: local(0.5, 0.3 * k) }));
  const treads = flight.map((_, k) => `f${k}`);
  const planOf = (p: { x: number; y: number }) => ({ x: origin.x + matrix[0] * p.x + matrix[3] * p.y, y: origin.y + matrix[1] * p.x + matrix[4] * p.y });
  const placed = (guid: string, x: number, y: number, z: number): PlacedObject => ({ ...onLine, guid: `p${guid}`, position: { ...planOf(local(x, y)), z }, params: [{ name: "matBeamLeft", value: 7 }], owner: { kind: "stair part", guid } }) as unknown as PlacedObject;
  const band = { side: 1, from: local(-0.5, -0.3), to: local(-0.5, 3), first: "f0", last: "f9", thickness: 0.152, width: 0.05, offset: 0, start: 1, end: 4, drop: 0 };
  const readOf = (stringer: object): ArchicadRead =>
    ({
      structure: { stairs: [{ ...stair, stepLines: flight, treads, structures: ["b0"], treadThickness: {}, stringers: { b0: { ...band, ...stringer } } }] },
      libparts: { objects: [...treads.map((g, k) => placed(g, 0, 0.3 * k, -4.35 + 0.15 * k)), placed("b0", 0, 0, -4.35)] },
      attributes: { buildingMaterials: [] },
    }) as unknown as ArchicadRead;
  /** A stringer's body in the stair's local plan (x across, y along the flight) at its real height. */
  const drawn = (stringer: object): { pts: number[][]; box: number[][]; material: number } | null => {
    const read = readOf(stringer);
    const part = read.libparts.objects[10];
    const bodies = flightStringerBodies(read, part);
    if (bodies.length !== 1 || !bodies[0].closed) return null;
    const turn = stairPartAngle(read, part);
    const pts = bodies[0].faces.flatMap((f) =>
      f.pts.map(([x, y, z]) => {
        const px = part.position.x + Math.cos(turn) * x - Math.sin(turn) * y - origin.x;
        const py = part.position.y + Math.sin(turn) * x + Math.cos(turn) * y - origin.y;
        return [matrix[0] * px + matrix[1] * py, matrix[3] * px + matrix[4] * py, z + part.position.z];
      }),
    );
    return { pts, box: [0, 1, 2].map((k) => [Math.min(...pts.map((p) => p[k])), Math.max(...pts.map((p) => p[k]))]), material: bodies[0].faces[0].material };
  };
  const at = (d: ReturnType<typeof drawn>, y: number): number[] => [...new Set((d?.pts ?? []).filter((p) => near(p[1], y, 1e-6)).map((p) => Math.round(p[2] * 1e4) / 1e4))].sort((p, q) => p - q);
  const boxIs = (d: ReturnType<typeof drawn>, want: number[]): boolean => !!d && d.box.flat().every((v, i) => near(v, want[i], 1e-6));
  const left = drawn({});
  check(boxIs(left, [-0.55, -0.5, -0.3, 3, -4.5, -3]) && left?.material === 7, `a left stringer stands outside its path, from the floor to its last tread, in its own surface (${left?.box.flat().map((v) => v.toFixed(3)).join(" ")})`);
  check(at(left, 3).join() === "-3.152,-3", `its head runs level to its path's end, as deep as the band (${at(left, 3).join(" ")})`);
  check(boxIs(drawn({ side: -1, from: local(0.5, -0.3), to: local(0.5, 3) }), [0.5, 0.55, -0.3, 3, -4.5, -3]), "a right one stands outside its own side");
  // Hillside House's: the foot stands upright on the floor from the path's start, as deep as the band, the drop below it
  const upright = drawn({ from: local(-0.5, 0), offset: 0.02, start: 6, drop: 0.13 });
  check(boxIs(upright, [-0.55, -0.5, 0, 3, -4.63, -3]) && at(upright, 0.152)[0] === -4.63, `an upright foot stands on the floor less its drop (${upright?.box.flat().map((v) => v.toFixed(3)).join(" ")})`);
}

// a winding stair's step lines widen up the flight: a riser standing on a line 1 m off its middle (more than a
// step's run from any line's middle) still stands on that line, its front along it, and the stair's rise
// comes from the risers' own levels when no tread is on a line's middle
{
  const wide = [0, 1, 2].map((k) => ({ a: local(-0.5, 0.25 * k), b: local(3, 0.25 * k) }));
  const winding = { ...stair, stepLines: wide, treads: [], risers: ["e0", "e1", "e2"], riserThickness: {}, riserSlant: {} };
  const at = (k: number, z: number): PlacedObject => {
    const p = local(1.5, 0.25 * k);
    return { ...onLine, guid: `pe${k}`, position: { x: origin.x + matrix[0] * p.x + matrix[3] * p.y, y: origin.y + matrix[1] * p.x + matrix[4] * p.y, z }, owner: { kind: "stair part", guid: `e${k}` } } as unknown as PlacedObject;
  };
  const risers = [at(0, 0), at(1, 0.175), at(2, 0.35)];
  const read = { structure: { stairs: [winding] }, libparts: { objects: risers } } as unknown as ArchicadRead;
  const g = componentGlobals(read, risers[1]);
  const front = rowsOf(g?.get("STAIR_RISER_GEOMETRY"));
  check(front.length === 2 && near(Math.abs(front[1][0] - front[0][0]), 3.5), `a riser on a line off its middle runs along that line (${front.map((p) => p[0].toFixed(3)).join(" to ")})`);
  check(near(Number(g?.get("RISER_HEIGHT")), 0.175), `its height is the risers' own rise (${g?.get("RISER_HEIGHT")})`);
}

// a winder (Grow's ESCADA 04): the line after a tread's turns, so no parallel line lies ahead; the tread is the
// polygon from its line to the next, and where a side turns a corner between them (its edges from the line
// before and to the line after meet past both ends) that corner is taken in
{
  const lines = [
    { a: local(-0.5, 0), b: local(0.5, 0) },
    { a: local(-0.5, 0.25), b: local(0.5, 0.25) },
    { a: local(-0.5, 0.5), b: local(0.5, 0.9) },
  ];
  const fan = { ...stair, stepLines: lines, treads: ["w1"], treadThickness: {} };
  const mid1 = local(0, 0.25);
  const part = { ...onLine, guid: "pw1", position: { x: origin.x + matrix[0] * mid1.x + matrix[3] * mid1.y, y: origin.y + matrix[1] * mid1.x + matrix[4] * mid1.y, z: 0.17 }, owner: { kind: "stair part", guid: "w1" } } as unknown as PlacedObject;
  const g = componentGlobals({ structure: { stairs: [fan] }, libparts: { objects: [] } } as unknown as ArchicadRead, part);
  const poly = rowsOf(g?.get("STAIR_TREAD_GEOMETRY"));
  check(poly.length === 5 && near(area(poly), 0.45), `a winder's tread runs to the turned line after it (area ${area(poly).toFixed(4)})`);
  // a fourth line turned on round a corner: the right side's edges, up from line 0 to 1 and back from line 3 to 2,
  // meet at (0.5, 0.75), past line 1's end and line 2's: (0.5, 0.5) from the tread's origin on line 1
  const turned = [
    { a: local(-0.5, 0), b: local(0.5, 0) },
    { a: local(-0.5, 0.25), b: local(0.5, 0.25) },
    { a: local(-0.5, 0.5), b: local(0.75, 0.75) },
    { a: local(-0.5, 0.5), b: local(1, 0.75) },
  ];
  const g2 = componentGlobals({ structure: { stairs: [{ ...fan, stepLines: turned }] }, libparts: { objects: [] } } as unknown as ArchicadRead, part);
  const poly2 = rowsOf(g2?.get("STAIR_TREAD_GEOMETRY"));
  check(poly2.length === 6 && poly2.some((p) => near(p[0], 0.5) && near(p[1], 0.5)) && near(area(poly2), 0.34375), `and takes in the corner its side turns between them (${poly2.map((p) => p.slice(0, 2).map((v) => v.toFixed(2)).join(",")).join(" ")})`);
}

// ---- sample files ------------------------------------------------------------------------------

const SAMPLES = process.env.PLN_SAMPLES ?? "";
const FILES = ["07 Hillside House AC27.pla", "02 Grow.pla"];

/** The rectangle the stair's own tread outline is in a payload: five x,y pairs 16 bytes apart, matching the outline (any start), in either order. */
function storedOutlineIn(payload: Uint8Array, outline: readonly number[][]): boolean {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const n = outline.length;
  for (let o = 0; o + 16 * n <= payload.length; o++) {
    let ok = true;
    for (let k = 0; k < n && ok; k++) {
      const x = view.getFloat64(o + 16 * k, true);
      const y = view.getFloat64(o + 16 * k + 8, true);
      if (!near(x, outline[k][0], 1e-6) || !near(y, outline[k][1], 1e-6)) ok = false;
    }
    if (ok) return true;
  }
  return false;
}

async function sampleFile(name: string): Promise<void> {
  const path = join(SAMPLES, name);
  if (!existsSync(path)) {
    console.log(`skip ${name}: not in ${SAMPLES}`);
    return;
  }
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  const read = async (off: number, len: number) => {
    const b = Buffer.alloc(len);
    readSync(fd, b, 0, len, off);
    return new Uint8Array(b.buffer, b.byteOffset, len);
  };
  const objects = await readObjects(read, size, ARCHICAD_CLASSES);
  const arch = decodeArchicad(objects);
  const byGuid = new Map<string, ArchicadObject>();
  for (const cls of STRUCTURE_CLASSES) for (const o of objects.get(cls) ?? []) byGuid.set(o.guid, o);

  const stairParts = arch.libparts.objects.filter((o) => o.owner && o.owner.kind === "stair part");
  const kinds: Record<string, number> = {};
  for (const o of arch.libparts.objects) if (o.owner) kinds[o.owner.kind] = (kinds[o.owner.kind] ?? 0) + 1;
  console.log(`${name}: owned parts by kind ${JSON.stringify(kinds)}`);

  const treadOf = new Set<string>();
  for (const st of arch.structure.stairs) for (const t of st.treads) treadOf.add(t);
  let treads = 0, handled = 0, placeholders = 0, outlinesFound = 0, thick = 0;
  const realByStair = new Map<string, { z: number; part: PlacedObject }[]>();
  let closedOk = 0, areaOk = 0, expectOk = 0, virtualCount = 0, atOrigin = 0, schemeOk = 0;
  for (const o of stairParts) {
    const t = o.owner!.guid;
    if (!treadOf.has(t)) continue;
    treads++;
    const g = componentGlobals(arch, o);
    if (!g) continue;
    handled++;
    const poly = rowsOf(g.get("STAIR_TREAD_GEOMETRY"));
    if (poly.every((p) => p[0] === 0 && p[1] === 0)) {
      placeholders++;
      if (Math.hypot(o.position.x, o.position.y) < 1e-9) atOrigin++;
      continue;
    }
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const going = Math.max(...ys) - Math.min(...ys);
    if (near(poly[0][0], poly.at(-1)![0]) && near(poly[0][1], poly.at(-1)![1])) closedOk++;
    const st = arch.structure.stairs.find((x) => x.treads.includes(t))!;
    if (st.placement) {
      const m = st.placement.matrix;
      const plan = (p: { x: number; y: number }) => ({ x: st.placement!.origin.x + m[0] * p.x + m[3] * p.y, y: st.placement!.origin.y + m[1] * p.x + m[4] * p.y });
      // A tread on a line whose outline the scheme stores: its outline, placed as the part is, lies on that polygon.
      const onLine = st.stepLines.findIndex((l) => toSegment(o.position, plan(l.a), plan(l.b)) < 0.02);
      const stored = onLine >= 0 ? st.treadOutlines?.[onLine] : null;
      if (stored) {
        const a = componentAngle(arch, o) ?? o.angle;
        const placed = poly.map(([x, y]) => ({ x: o.position.x + x * Math.cos(a) - y * Math.sin(a), y: o.position.y + x * Math.sin(a) + y * Math.cos(a) }));
        const target = stored.map(plan);
        const onto = (ps: { x: number; y: number }[], qs: { x: number; y: number }[]) => ps.every((p) => qs.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6));
        if (onto(placed, target) && onto(target, placed)) schemeOk++;
      } else {
        // Else a rectangle: its width the length of the step line standing at the tread's origin, its going the spacing to the next one.
        if (near(area(poly), w * going, 1e-9)) areaOk++;
        const near0 = st.stepLines.map((l) => ({ a: plan(l.a), b: plan(l.b) })).find((l) => {
          const mx = (l.a.x + l.b.x) / 2, my = (l.a.y + l.b.y) / 2;
          return Math.hypot(mx - o.position.x, my - o.position.y) < 0.02;
        });
        if (!near0) virtualCount++;
        else if (near(Math.hypot(near0.b.x - near0.a.x, near0.b.y - near0.a.y), w, 1e-6)) expectOk++;
      }
    }
    const thickness = g.get("TREAD_THICKNESS");
    if (typeof thickness === "number") thick++;
    const payload = byGuid.get(t);
    if (payload && storedOutlineIn(payload.data, poly)) outlinesFound++;
    const key = st.guid;
    const list = realByStair.get(key) ?? [];
    list.push({ z: o.position.z, part: o });
    realByStair.set(key, list);
  }
  let angleSame = 0, angleStair = 0, angleOther = 0;
  for (const o of stairParts) {
    const t = o.owner!.guid;
    if (!treadOf.has(t)) continue;
    const a = componentAngle(arch, o);
    if (a === null) continue;
    const st = arch.structure.stairs.find((x) => x.treads.includes(t))!;
    const sa = st.placement ? Math.atan2(st.placement.matrix[1], st.placement.matrix[0]) : 0;
    const same = (x: number, y: number) => Math.abs(Math.cos(x - y) - 1) < 1e-6;
    if (same(a, o.angle)) angleSame++;
    else if (same(a, o.angle + sa)) angleStair++;
    else angleOther++;
  }
  console.log(`  frame angle = Symb angle ${angleSame}, = Symb angle + stair turn ${angleStair}, neither ${angleOther}`);
  console.log(`  treads ${treads}, handled ${handled}, placeholders ${placeholders} (${atOrigin} at the origin), outline closed ${closedOk}, the scheme's polygon in place ${schemeOk}, else area = going x width ${areaOk}, width = step line ${expectOk}, off the scheme ${virtualCount}, thickness ${thick}, outline stored in payload ${outlinesFound}`);
  check(handled === treads, `${name}: every stair tread gets globals (${handled}/${treads})`);
  check(closedOk === handled - placeholders, `${name}: every real tread outline is closed`);
  check(schemeOk + areaOk === handled - placeholders, `${name}: every real tread is the scheme's polygon for its line, in place (${schemeOk}), or a rectangle (${areaOk})`);
  check(expectOk + virtualCount === areaOk, `${name}: every rectangle's width is its step line's length (${expectOk}; ${virtualCount} stand where the scheme has no step line and take the run's width)`);
  // Riser height: real treads on adjacent step lines of one stair rise by the same amount. The
  // step line each tread stands on is the one nearest its origin in plan.
  let stairsChecked = 0, stairsEven = 0;
  for (const [stairGuid, list] of realByStair) {
    const st = arch.structure.stairs.find((x) => x.guid === stairGuid)!;
    if (!st.placement) continue;
    const m = st.placement.matrix;
    const plan = (p: { x: number; y: number }) => ({ x: st.placement!.origin.x + m[0] * p.x + m[3] * p.y, y: st.placement!.origin.y + m[1] * p.x + m[4] * p.y });
    const mids = st.stepLines.map((l) => plan({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
    // Only treads that stand on a step line of the scheme (a tread off the scheme is counted apart).
    const byStep = list.flatMap((x) => {
      let best = 0, bd = Infinity;
      mids.forEach((mid, i) => {
        const d = Math.hypot(mid.x - x.part.position.x, mid.y - x.part.position.y);
        if (d < bd) (bd = d), (best = i);
      });
      return bd < 0.02 ? [{ step: best, z: x.z }] : [];
    }).sort((p, q) => p.step - q.step);
    const adjacent: number[] = [];
    for (let i = 1; i < byStep.length; i++) if (byStep[i].step - byStep[i - 1].step === 1) adjacent.push(byStep[i].z - byStep[i - 1].z);
    if (adjacent.length === 0) continue;
    stairsChecked++;
    if (adjacent.every((r) => near(r, adjacent[0], 2e-3))) stairsEven++;
    else if (process.env.CG_DEBUG) console.log("  rise", st.id, byStep.map((x) => `${x.step}:${x.z.toFixed(3)}`).join(" "), "adj", adjacent.map((r) => r.toFixed(4)).join(" "));
  }
  check(stairsEven === stairsChecked, `${name}: treads on adjacent step lines rise evenly, within 2 mm (${stairsEven}/${stairsChecked} stairs)`);
  // Risers: a real riser's width is its tread's width (the tread on the same step line, at the same
  // origin), and its height is the stair's rise between treads, within 2 mm.
  const riseOfStair = (st: (typeof arch.structure.stairs)[number]): number | null => {
    const list = realByStair.get(st.guid) ?? [];
    const m = st.placement!.matrix;
    const plan = (p: { x: number; y: number }) => ({ x: st.placement!.origin.x + m[0] * p.x + m[3] * p.y, y: st.placement!.origin.y + m[1] * p.x + m[4] * p.y });
    const mids = st.stepLines.map((l) => plan({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
    const byStep = list.flatMap((x) => {
      let best = 0, bd = Infinity;
      mids.forEach((mid, i) => {
        const d = Math.hypot(mid.x - x.part.position.x, mid.y - x.part.position.y);
        if (d < bd) (bd = d), (best = i);
      });
      return bd < 0.02 ? [{ step: best, z: x.z }] : [];
    }).sort((p, q) => p.step - q.step);
    const adj: number[] = [];
    for (let i = 1; i < byStep.length; i++) if (byStep[i].step - byStep[i - 1].step === 1) adj.push(byStep[i].z - byStep[i - 1].z);
    return adj.length ? adj.reduce((a, b) => a + b, 0) / adj.length : null;
  };
  const riserGuids = new Map<string, string>();
  for (const st of arch.structure.stairs) for (const r of st.risers) riserGuids.set(r, st.guid);
  let risers = 0, riserReal = 0, riserVirtual = 0, widthChecked = 0, widthOk = 0, heightChecked = 0, heightOk = 0, riserFlat = 0;
  for (const o of arch.libparts.objects) {
    if (!o.owner || o.owner.kind !== "stair part" || !riserGuids.has(o.owner.guid)) continue;
    risers++;
    const g = componentGlobals(arch, o);
    if (!g) continue;
    const geo = rowsOf(g.get("STAIR_RISER_GEOMETRY"));
    if (geo.every((p) => p[0] === 0 && p[1] === 0)) continue;
    riserReal++;
    const rw = Math.abs(geo[1][0] - geo[0][0]);
    const ownStair = arch.structure.stairs.find((x) => x.guid === riserGuids.get(o.owner!.guid))!;
    const tread = arch.libparts.objects.find((t) => t.owner?.kind === "stair part" && ownStair.treads.includes(t.owner.guid) && Math.hypot(t.position.x - o.position.x, t.position.y - o.position.y) < 0.02);
    const tglobals = tread ? componentGlobals(arch, tread) : null;
    const tg = rowsOf(tglobals?.get("STAIR_TREAD_GEOMETRY"));
    const tflags = rowsOf(tglobals?.get("STAIR_TREAD_FLAGS"));
    if (tg.length && !tg.every((p) => p[0] === 0 && p[1] === 0)) {
      widthChecked++;
      // the tread's front: its leading edges (flag 0), the step line the riser stands on
      let tw = 0;
      for (let i = 0; i + 1 < tg.length; i++) if (tflags[i]?.[0] === 0) tw += Math.hypot(tg[i + 1][0] - tg[i][0], tg[i + 1][1] - tg[i][1]);
      // a riser where the scheme has no step line takes the run's mean width (counted apart)
      const pl = ownStair.placement;
      const onScheme = !!pl && ownStair.stepLines.some((l) => {
        const [mx, my] = [(l.a.x + l.b.x) / 2, (l.a.y + l.b.y) / 2];
        return Math.hypot(pl.origin.x + pl.matrix[0] * mx + pl.matrix[3] * my - o.position.x, pl.origin.y + pl.matrix[1] * mx + pl.matrix[4] * my - o.position.y) < 0.02;
      });
      if (!onScheme) riserVirtual++;
      // the scheme's polygon and its step line agree to a millimetre
      if (!onScheme || near(rw, tw, 1e-3)) widthOk++;
      else if (process.env.CG_DEBUG) console.log("  riser width", rw, "tread width", tw, "at", o.position);
    }
    const h = g.get("RISER_HEIGHT");
    const st = ownStair;
    const rise = riseOfStair(st);
    if (typeof h === "number" && rise !== null) {
      heightChecked++;
      if (Math.abs(h - rise) <= 2e-3) heightOk++;
      else if (process.env.CG_DEBUG) console.log("  riser height", h, "stair rise", rise, st.id);
    }
    if (typeof h !== "number") riserFlat++;
  }
  console.log(`  risers ${risers}, real ${riserReal}, width = tread width ${widthOk}/${widthChecked} (${riserVirtual} off the scheme take the run's width), height = stair rise within 2 mm ${heightOk}/${heightChecked}, without a height ${riserFlat}`);
  check(widthOk === widthChecked, `${name}: every real riser is as wide as its tread (${widthOk}/${widthChecked})`);
  check(heightOk === heightChecked, `${name}: every riser's height is its stair's rise, within 2 mm (${heightOk}/${heightChecked})`);
  // Stringers: the path runs from the first step line's end to the last one's, on the side the
  // stringer stands, within 5 cm, and it does not fall as the treads rise.
  const structureGuids = new Map<string, string>();
  for (const st of arch.structure.stairs) for (const x of st.structures) structureGuids.set(x, st.guid);
  let noScheme = 0, stringers = 0, stringersWithGlobals = 0, endsOk = 0, endsChecked = 0, risesOk = 0, flatStringers = 0;
  for (const o of arch.libparts.objects) {
    if (!o.owner || o.owner.kind !== "stair part" || !structureGuids.has(o.owner.guid)) continue;
    stringers++;
    const g = componentGlobals(arch, o);
    const geo = g ? rowsOf(g.get("STAIR_STRUCTURE_GEOMETRY")) : [];
    const stairOfStringer = arch.structure.stairs.find((x) => x.guid === structureGuids.get(o.owner!.guid))!;
    if (stairOfStringer.stepLines.length < 2) { noScheme++; continue; }
    if (geo.length < 2) continue;
    stringersWithGlobals++;
    const st = stairOfStringer;
    if (!st.placement) continue;
    const m = st.placement.matrix;
    const plan = (p: { x: number; y: number }) => ({ x: st.placement!.origin.x + m[0] * p.x + m[3] * p.y, y: st.placement!.origin.y + m[1] * p.x + m[4] * p.y });
    const ends = st.stepLines.map((l) => ({ a: plan(l.a), b: plan(l.b) }));
    const c = Math.cos(o.angle), sn = Math.sin(o.angle);
    const toPlan = (r: number[]) => ({ x: o.position.x + c * r[0] - sn * r[1], y: o.position.y + sn * r[0] + c * r[1], z: o.position.z + r[2] });
    const pts = geo.map(toPlan);
    const first = pts[0], last = pts[pts.length - 1];
    const d = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y);
    // The side is the one whose first end is nearer the path's first point.
    const useA = d(first, ends[0].a) <= d(first, ends[0].b);
    const pick = (e: { a: { x: number; y: number }; b: { x: number; y: number } }) => (useA ? e.a : e.b);
    endsChecked++;
    if (d(first, pick(ends[0])) < 0.05 && d(last, pick(ends[ends.length - 1])) < 0.05) endsOk++;
    else if (process.env.CG_DEBUG) console.log("  stringer ends", st.id, d(first, pick(ends[0])).toFixed(3), d(last, pick(ends[ends.length - 1])).toFixed(3));
    const zs = pts.map((p) => p.z);
    const rising = zs.every((z, i) => i === 0 || z >= zs[i - 1] - 2e-3);
    if (rising) risesOk++;
    if (Math.max(...zs) - Math.min(...zs) < 2e-3) flatStringers++;
  }
  console.log(`  stringers ${stringers}, with globals ${stringersWithGlobals}, ends within 5 cm ${endsOk}/${endsChecked}, rising ${risesOk}/${stringersWithGlobals} (${flatStringers} flat)`);
  console.log(`  stringers on stairs with no step-line scheme (no path to follow): ${noScheme}`);
  check(stringersWithGlobals + noScheme === stringers, `${name}: every stringer on a stair with a scheme gets a path (${stringersWithGlobals}/${stringers - noScheme}, ${noScheme} without a scheme)`);
  check(endsOk === endsChecked, `${name}: every stringer path runs from the first to the last step line's end within 5 cm (${endsOk}/${endsChecked})`);
  check(risesOk === stringersWithGlobals, `${name}: every stringer path rises with its treads (${risesOk}/${stringersWithGlobals})`);
  console.log(`  stored outlines found in tread payloads: ${outlinesFound} of ${handled - placeholders}`);
}

for (const f of FILES) await sampleFile(f);

if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all passed");
