// What Rigging's tools add in 3D beside their plan (tools/rigging.ts): a straight or curved truss
// hung with its underside at a height, its chords, bars and lacing as tubes in the sections
// rigShapes.ts draws from above; a lighting pipe as a tube along its path; a junction block with its
// chords out along each arm; a base plate; and a tower of truss section standing from a plate. Each
// is faces in the tool's own frame: x and y across the plan from the click, z up from the layer.
// Kept apart from the tools so it runs without the page.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { bayStations, junctionProblem, JUNCTION_ARMS, sectionProblem, type CurvedTruss, type JunctionKind, type StraightTruss, type TrussSection } from "./rigShapes.ts";
import { prism, tube, type Point3, type Solid } from "@rodeo.build/geom/solids3d";
import { wasm } from "./wasm.ts";

/** most members a truss is drawn with in 3D: past it the piece is refused, not made slow */
export const MAX_MEMBERS = 4000;
/** the refusal for a truss or tower with more members than that */
export const TOO_MANY_MEMBERS = "The truss has too many members to draw in 3D: set a longer Connection Interval or Ladder Bar Spacing.";
/** facets round a truss member's tube, and round a pipe */
const MEMBER_SIDES = 6;
const PIPE_SIDES = 12;
/** degrees a curved truss's section is sampled in */
const ARC_STEP = 2;
/** a run of sections past this is refused (each section is at least two members), and so is a section past the stations or steps below (rust/src/rig_solids.rs refuses the same) */
const MAX_SECTIONS = MAX_MEMBERS / 2;
const MAX_STATIONS = 1_000_000;
const MAX_STEPS = 1_000_000;

/** A tube of a truss: a path through points, and its diameter. */
export interface Member {
  readonly path: readonly Point3[];
  readonly dia: number;
}

/** The point `s` along a section (from its start), `y` across from its middle (positive to the left) and `z` up from its underside. */
type Frame = (s: number, y: number, z: number) => Point3;

const rad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * A section's members through `frame`, as rigShapes' section draws them from above. A box has four
 * chords, with bars across at top and bottom and lacing zig-zagging down each side; a triangle its
 * apex chord up the middle, bars across the base and lacing on its two slopes; a ladder two chords
 * lying flat at the top, with bars across and lacing corner to corner.
 */
export function sectionMembers(t: TrussSection, length: number, spacing: number, frame: Frame, steps: number): Member[] {
  const c = t.chord;
  const yc = t.width / 2 - c / 2;
  const zb = c / 2;
  const zt = t.width - c / 2;
  const out: Member[] = [];
  const along = (y: number, z: number): Point3[] => Array.from({ length: steps + 1 }, (_, i) => frame((length * i) / steps, y, z));
  const chord = (y: number, z: number): void => {
    out.push({ path: along(y, z), dia: c });
  };
  const xs = bayStations(length, c, spacing);
  const bays = xs.length - 1;
  const bar = (x: number, z: number): void => {
    if (t.ladderBar > 0) out.push({ path: [frame(x, -yc, z), frame(x, yc, z)], dia: t.ladderBar });
  };
  const lace = (a: Point3, b: Point3): void => {
    if (t.lacing > 0) out.push({ path: [a, b], dia: t.lacing });
  };
  if (t.profile === "box") {
    chord(-yc, zb);
    chord(yc, zb);
    chord(-yc, zt);
    chord(yc, zt);
    for (const x of xs) {
      bar(x, zb);
      bar(x, zt);
    }
    for (let i = 0; i < bays; i++) {
      const up = i % 2 === 0;
      const [za, zz] = up ? [zb, zt] : [zt, zb];
      for (const side of [-yc, yc]) lace(frame(xs[i], side, za), frame(xs[i + 1], side, zz));
    }
  } else if (t.profile === "triangle") {
    chord(-yc, zb);
    chord(yc, zb);
    chord(0, zt);
    for (const x of xs) bar(x, zb);
    for (let i = 0; i < bays; i++) {
      if (i % 2 === 0) {
        lace(frame(xs[i], -yc, zb), frame(xs[i + 1], 0, zt));
        lace(frame(xs[i], yc, zb), frame(xs[i + 1], 0, zt));
      } else {
        lace(frame(xs[i], 0, zt), frame(xs[i + 1], -yc, zb));
        lace(frame(xs[i], 0, zt), frame(xs[i + 1], yc, zb));
      }
    }
  } else {
    chord(-yc, zt);
    chord(yc, zt);
    for (const x of xs) bar(x, zt);
    for (let i = 0; i < bays; i++) {
      const s = i % 2 === 0 ? 1 : -1;
      lace(frame(xs[i], s * yc, zt), frame(xs[i + 1], -s * yc, zt));
    }
  }
  return out;
}

/** The flat members machine's module answers with: each member's diameter, its count of points and its points, flat (x, y, z). */
interface FlatMembers {
  readonly dia: Float64Array;
  readonly lens: readonly number[];
  readonly pts: Float64Array;
}

/** The members of the module's flat answer. */
function membersOf(f: FlatMembers): Member[] {
  let k = 0;
  return f.lens.map((n, i) => {
    const path: Point3[] = [];
    for (let j = 0; j < n; j++, k++) path.push([f.pts[3 * k]!, f.pts[3 * k + 1]!, f.pts[3 * k + 2]!]);
    return { path, dia: f.dia[i]! };
  });
}

/** A section's profile as the module codes it: 0 box, 1 triangle, 2 ladder. */
const profileCode = (t: TrussSection): number => (t.profile === "box" ? 0 : t.profile === "triangle" ? 1 : 2);

/** Whether a section of `length` takes few enough stations and steps to be drawn (see MAX_STATIONS). */
function sectionFits(length: number, chord: number, spacing: number, steps: number): boolean {
  return !(Math.max(1, Math.round((length - chord) / spacing)) + 1 > MAX_STATIONS) && !(steps > MAX_STEPS);
}

/** The members of a straight truss `length` long from the origin along +x, its underside at `height`: sections as straightTruss lays them; null when it is too many to draw (routed). */
export function straightTrussMembers(t: StraightTruss, length: number, height: number): Member[] | null {
  const out = wasm.call(3501, [profileCode(t), t.width, t.chord, t.ladderBar, t.lacing, t.interval, t.ladderSpacing, length, height]);
  if (out === NO_WASM) return straightTrussMembersTs(t, length, height);
  return out === null ? null : membersOf(out as FlatMembers);
}

export function straightTrussMembersTs(t: StraightTruss, length: number, height: number): Member[] | null {
  const full = Math.floor((length + 0.5) / t.interval);
  if (full > MAX_SECTIONS) return null;
  const rest = length - full * t.interval;
  const out: Member[] = [];
  for (let i = 0; i < full; i++) {
    if (!sectionFits(t.interval, t.chord, t.ladderSpacing, 1)) return null;
    const x0 = i * t.interval;
    out.push(...sectionMembers(t, t.interval, t.ladderSpacing, (s, y, z): Point3 => [x0 + s, y, height + z], 1));
  }
  if (rest > t.chord) {
    if (!sectionFits(rest, t.chord, t.ladderSpacing, 1)) return null;
    const x0 = full * t.interval;
    out.push(...sectionMembers(t, rest, t.ladderSpacing, (s, y, z): Point3 => [x0 + s, y, height + z], 1));
  }
  return out.length > MAX_MEMBERS ? null : out;
}

/** The members of a curved truss round the origin, its arc's middle on +y, its underside at `height`: sections as curvedTruss lays them; null when it is too many to draw (routed). */
export function curvedTrussMembers(t: CurvedTruss, height: number): Member[] | null {
  const out = wasm.call(3502, [profileCode(t), t.width, t.chord, t.ladderBar, t.lacing, t.diameter, t.totalArc, t.segmentArc, t.ladderArc, height]);
  if (out === NO_WASM) return curvedTrussMembersTs(t, height);
  return out === null ? null : membersOf(out as FlatMembers);
}

export function curvedTrussMembersTs(t: CurvedTruss, height: number): Member[] | null {
  const mid = t.diameter / 2 - t.width / 2;
  const perDeg = rad(mid);
  const start = 90 - t.totalArc / 2;
  const sectionAt = (from: number, sweep: number): Member[] | null => {
    const steps = Math.max(2, Math.ceil(sweep / ARC_STEP));
    if (!sectionFits(sweep * perDeg, t.chord, t.ladderArc * perDeg, steps)) return null;
    return sectionMembers(
      t,
      sweep * perDeg,
      t.ladderArc * perDeg,
      (s, y, z): Point3 => {
        const a = rad(from + s / perDeg);
        const r = mid + y;
        return [r * Math.cos(a), r * Math.sin(a), height + z];
      },
      steps,
    );
  };
  const full = Math.floor(t.totalArc / t.segmentArc + 1e-9);
  if (full > MAX_SECTIONS) return null;
  const out: Member[] = [];
  for (let i = 0; i < full; i++) {
    const part = sectionAt(start + i * t.segmentArc, t.segmentArc);
    if (!part) return null;
    out.push(...part);
  }
  const rest = t.totalArc - full * t.segmentArc;
  if (rest * perDeg > t.chord) {
    const part = sectionAt(start + full * t.segmentArc, rest);
    if (!part) return null;
    out.push(...part);
  }
  return out.length > MAX_MEMBERS ? null : out;
}

/** Each member as a tube (degenerate ones left out). */
function membersSolid(members: readonly Member[]): Solid {
  const faces: Solid = [];
  for (const m of members) {
    if (!(m.dia > 0)) continue;
    const a = m.path[0];
    const b = m.path[m.path.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6) continue;
    faces.push(...tube([...m.path], m.dia / 2, false, MEMBER_SIDES));
  }
  return faces;
}

/** A straight truss's solid, or why it can't be drawn in 3D. */
export function straightTrussSolid(t: StraightTruss, length: number, height: number): Solid | string {
  const members = straightTrussMembers(t, length, height);
  return members === null ? TOO_MANY_MEMBERS : membersSolid(members);
}

/** A curved truss's solid, or why it can't be drawn in 3D. */
export function curvedTrussSolid(t: CurvedTruss, height: number): Solid | string {
  const members = curvedTrussMembers(t, height);
  return members === null ? TOO_MANY_MEMBERS : membersSolid(members);
}

/**
 * A lighting pipe along a clicked path at `height`: a tube its diameter across, closed when the
 * path is; or why it can't be drawn. Repeated points are dropped.
 */
export function pipeSolid(path: readonly Pt[], closed: boolean, diameter: number, height: number): Solid | string {
  if (!(diameter > 0)) return "Set a pipe Diameter over 0.";
  const pts = pipeOutline(path, closed);
  if (pts.length < 2) return "Click points apart for the pipe.";
  return tube(
    pts.map((p): Point3 => [p.x, p.y, height]),
    diameter / 2,
    closed && pts.length > 2,
    PIPE_SIDES,
  );
}

/** A pipe's clicked points, the repeats dropped, and a closed path's last point dropped where it comes back to its first (routed). */
export function pipeOutline(path: readonly Pt[], closed: boolean): Pt[] {
  const out = wasm.call(3505, [new Float64Array(path.flatMap((p) => [p.x, p.y])), closed ? 1 : 0]);
  if (out === NO_WASM) return pipeOutlineTs(path, closed);
  const f = out as Float64Array;
  return Array.from({ length: f.length / 2 }, (_, i) => ({ x: f[2 * i]!, y: f[2 * i + 1]! }));
}

export function pipeOutlineTs(path: readonly Pt[], closed: boolean): Pt[] {
  const pts: Pt[] = [];
  for (const p of path) if (!pts.length || Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y) > 1e-6) pts.push(p);
  if (closed && pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6) pts.pop();
  return pts;
}

/** Square outline of half-width `h`, centred on the origin. */
const square = (h: number): Pt[] => [
  { x: -h, y: -h },
  { x: h, y: -h },
  { x: h, y: h },
  { x: -h, y: h },
];

/**
 * A junction block of truss `width` and `chord`, its centre at (0, 0) and its underside at `height`:
 * a block a width square and as high, with the chords out along each of its kind's arms, a width
 * beyond the block; or why it can't be drawn.
 */
export function junctionSolid(kind: JunctionKind, width: number, chord: number, height: number): Solid | string {
  const problem = junctionProblem(width, chord);
  if (problem) return problem;
  const members = junctionMembers(width, chord, height, JUNCTION_ARMS[kind]);
  const block = prism([square(width / 2)], height, height + width);
  return [...block, ...membersSolid(members)];
}

/** A junction's chords out along each of its arms, a width long, at the block's corners (routed). */
export function junctionMembers(width: number, chord: number, height: number, arms: readonly (readonly [number, number, number])[]): Member[] {
  const out = wasm.call(3504, [width, chord, height, new Float64Array(arms.flat())]);
  if (out === NO_WASM) return junctionMembersTs(width, chord, height, arms);
  return membersOf(out as FlatMembers);
}

export function junctionMembersTs(width: number, chord: number, height: number, arms: readonly (readonly [number, number, number])[]): Member[] {
  const h = width / 2;
  const yc = h - chord / 2;
  const members: Member[] = [];
  for (const arm of arms) {
    // the arm's two across axes, the chords at their corners
    const [u, v] = arm[0] !== 0 ? [[0, 1, 0], [0, 0, 1]] : arm[1] !== 0 ? [[1, 0, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0]];
    for (const a of [-yc, yc]) {
      for (const b of [-yc, yc]) {
        const at = (k: number): Point3 => [u[0] * a + v[0] * b + arm[0] * k, u[1] * a + v[1] * b + arm[1] * k, height + h + u[2] * a + v[2] * b + arm[2] * k];
        members.push({ path: [at(0), at(width)], dia: chord });
      }
    }
  }
  return members;
}

/** A base plate `size` square on the layer, `thickness` thick, centred on the origin: or why it can't be drawn. */
export function plateSolid(size: number, thickness: number): Solid | string {
  if (!(size > 0) || !(thickness > 0)) return "Set the plate's Size and Thickness over 0.";
  return prism([square(size / 2)], 0, thickness);
}

/**
 * A tower of truss section `t` standing on a plate `base` thick at the origin, `height` tall above
 * it: four vertical chords, a square of bars at each bay and lacing down each face; or why not.
 */
export function towerSolid(t: TrussSection, height: number, spacing: number, base: number): Solid | string {
  const problem = sectionProblem(t) ?? junctionProblem(t.width, t.chord);
  if (problem) return problem;
  if (!(height > t.chord)) return "Set the tower's Height over the chord width.";
  if (!(spacing > 0)) return "Set the Ladder Bar Spacing over 0.";
  const members = towerMembers(t, height, spacing, base);
  return members === null ? TOO_MANY_MEMBERS : membersSolid(members);
}

/** A tower's members: four chords, the bars across each bay and the lacing down each face, from the plate at `base` (routed; null when too many). */
export function towerMembers(t: TrussSection, height: number, spacing: number, base: number): Member[] | null {
  const out = wasm.call(3503, [t.width, t.chord, t.ladderBar, t.lacing, height, spacing, base]);
  if (out === NO_WASM) return towerMembersTs(t, height, spacing, base);
  return out === null ? null : membersOf(out as FlatMembers);
}

export function towerMembersTs(t: TrussSection, height: number, spacing: number, base: number): Member[] | null {
  if (!sectionFits(height, t.chord, spacing, 1)) return null;
  const yc = t.width / 2 - t.chord / 2;
  const top = base + height;
  const zs = bayStations(height, t.chord, spacing).map((z) => base + z);
  const corners: [number, number][] = [
    [-yc, -yc],
    [yc, -yc],
    [yc, yc],
    [-yc, yc],
  ];
  const members: Member[] = corners.map(([x, y]) => ({ path: [[x, y, base], [x, y, top]], dia: t.chord }));
  if (members.length + zs.length * 4 + zs.length * 4 > MAX_MEMBERS) return null;
  if (t.ladderBar > 0) {
    for (const z of zs) {
      for (let k = 0; k < 4; k++) {
        const [a, b] = corners[k];
        const [c, d] = corners[(k + 1) % 4];
        members.push({ path: [[a, b, z], [c, d, z]], dia: t.ladderBar });
      }
    }
  }
  if (t.lacing > 0) {
    for (let i = 0; i + 1 < zs.length; i++) {
      for (let k = 0; k < 4; k++) {
        const [a, b] = corners[k];
        const [c, d] = corners[(k + 1) % 4];
        const up = i % 2 === 0;
        members.push({ path: up ? [[a, b, zs[i]], [c, d, zs[i + 1]]] : [[c, d, zs[i]], [a, b, zs[i + 1]]], dia: t.lacing });
      }
    }
  }
  return members;
}
