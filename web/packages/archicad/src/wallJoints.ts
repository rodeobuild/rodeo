// Where walls meet: Archicad stores each wall as its own straight box and joins them as it draws, so the corners
// have to be worked out. Walls join where the end of one's reference line stands on another's, on layers of one
// intersection group, over the heights they share. The rules below are measured against the joined corners the
// sections and elevations of Graphisoft's own samples keep (docs/formats/pln.md, Wall joins; wallJoints.check.ts).
//
// The Rust twin is rust/src/wall_joints.rs: change both together (web/packages/RUST.md).

export interface JointPoint {
  x: number;
  y: number;
}

/** A straight wall, as its joints see it. One unit throughout (metres here). */
export interface JointWall {
  /** its reference line in plan */
  begin: JointPoint;
  end: JointPoint;
  /** how far its two faces stand to the left of that line, the left one more than the right; a leaning wall's, the furthest they reach at any height */
  left: number;
  right: number;
  bottom: number;
  top: number;
  /** its layer's intersection group: walls of different groups don't join, and none of group 0 do */
  group: number;
  /** its element's serial number: of walls as thick as each other, the older joins first */
  serial: number;
  /** it leans: walls that end on its run stop at it, but its own ends stay square, and so do walls that meet it there */
  leans: boolean;
}

/** What one end of a wall is cut to over some of its height: where each face starts, from the line's end into the wall (less than nothing is past the end). */
export interface JointCut {
  bottom: number;
  top: number;
  left: number;
  right: number;
}

/** reference lines meet when they come this close */
const MEET = 0.005;
/** walls turned less than this from each other run along one line */
const PARALLEL = 0.02;
const EPS = 1e-6;
/** a height less than this goes with what is over it */
const SLIVER = 1e-3;
/** a face runs no further past its corner than this many thicknesses of the thicker wall: a needle of a corner is left square */
const REACH = 8;

/** one wall seen from a joint: the way it leaves, and its faces to the left of that way (`l` ≥ `r`) */
interface Arm {
  wall: number;
  /** the wall runs on past the joint both ways: an arm each way, neither cut */
  through: boolean;
  px: number;
  py: number;
  ax: number;
  ay: number;
  l: number;
  r: number;
  /** the cut worked out so far, for the left and right of the arm */
  tl: number;
  tr: number;
  state: "free" | "corner" | "run" | "cut" | "through";
}

const armOf = (w: JointWall, wall: number, atEnd: boolean, through: boolean, p: JointPoint): Arm => {
  const dx = w.end.x - w.begin.x, dy = w.end.y - w.begin.y, length = Math.sqrt(dx * dx + dy * dy);
  const ux = dx / length, uy = dy / length;
  const at = through ? p : atEnd ? w.end : w.begin;
  return atEnd
    ? { wall, through, px: at.x, py: at.y, ax: -ux, ay: -uy, l: -w.right, r: -w.left, tl: 0, tr: 0, state: "free" }
    : { wall, through, px: at.x, py: at.y, ax: ux, ay: uy, l: w.left, r: w.right, tl: 0, tr: 0, state: "free" };
};

/** how a wall stands at a joint: by its begin (0), by its end (1), or running on through it (2) */
type Place = 0 | 1 | 2;

/** the arms of wall `i` at the joint at `p`: one, or one each way when it runs on through it */
const armsAt = (w: JointWall, i: number, at: Place, p: JointPoint): Arm[] => (at === 2 ? [armOf(w, i, false, true, p), armOf(w, i, true, true, p)] : [armOf(w, i, at === 1, false, p)]);

const cross = (a: Arm, b: Arm): number => a.ax * b.ay - a.ay * b.ax;
const dot = (a: Arm, b: Arm): number => a.ax * b.ax + a.ay * b.ay;
const along = (a: Arm, b: Arm): boolean => Math.abs(cross(a, b)) < PARALLEL;
const sameWay = (a: Arm, b: Arm): boolean => along(a, b) && dot(a, b) > 0;
const opposite = (a: Arm, b: Arm): boolean => along(a, b) && dot(a, b) < 0;

/** where the face of `a` standing `q` to its left meets the face of `b` standing `s` to its left, from a's end */
const meets = (a: Arm, q: number, b: Arm, s: number): number => {
  const fx = a.px - a.ay * q, fy = a.py + a.ax * q, gx = b.px - b.ay * s, gy = b.py + b.ax * s;
  return ((gx - fx) * b.ay - (gy - fy) * b.ax) / cross(a, b);
};

/** the face of `b` that `a` comes to first */
const nearFace = (a: Arm, b: Arm): number => (cross(a, b) > 0 ? b.r : b.l);

/** walls on one line that cover some of the same strip */
const overlap = (a: Arm, b: Arm): boolean => {
  const off = (b.px - a.px) * -a.ay + (b.py - a.py) * a.ax, turned = dot(a, b) < 0;
  const l = off + (turned ? -b.r : b.l), r = off + (turned ? -b.l : b.r);
  return Math.min(a.l, l) - Math.max(a.r, r) > 1e-4;
};

const reaches = (a: Arm, b: Arm, ...t: number[]): boolean => {
  const most = REACH * Math.max(a.l - a.r, b.l - b.r) + Math.max(Math.abs(a.l), Math.abs(a.r), Math.abs(b.l), Math.abs(b.r));
  return t.every((v) => Math.abs(v) <= most);
};

/** two walls that turn a corner: the left face of each runs to the right face of the other */
function corner(a: Arm, b: Arm): boolean {
  const al = meets(a, a.l, b, b.r), ar = meets(a, a.r, b, b.l), bl = meets(b, b.l, a, a.r), br = meets(b, b.r, a, a.l);
  if (!reaches(a, b, al, ar, bl, br)) return false;
  a.tl = al;
  a.tr = ar;
  b.tl = bl;
  b.tr = br;
  a.state = b.state = "corner";
  return true;
}

/** Which of two ends joins first: the thicker, to a tenth of a millimetre, and then the older. */
function first(a: Arm, b: Arm, walls: readonly JointWall[]): number {
  const thickness = (x: Arm): number => Math.round((x.l - x.r) * 1e4);
  return thickness(b) - thickness(a) || walls[a.wall].serial - walls[b.wall].serial || a.wall - b.wall;
}

/**
 * Joins the arms of one joint, those of the walls standing there at one height. Walls that run on through it are there
 * first; then each end joins in turn, the thicker first and then the older. The first two make the corner, or one
 * straight run; each after them stops at the face it comes to. A wall laid along one that joins before it (`laid`) joins the
 * other wall laid so, if there is one, as if the first two weren't there: also at heights only one of those stands at.
 */
function join(arms: Arm[], walls: readonly JointWall[], laid: ReadonlySet<number>): void {
  const there: Arm[] = [];
  const ends: Arm[] = [];
  for (const a of arms) {
    if (a.through) {
      a.state = "through";
      there.push(a);
    } else ends.push(a);
  }
  ends.sort((a, b) => first(a, b, walls));
  for (const a of ends) {
    const doubled = there.some((b) => sameWay(a, b));
    const crossing = there.filter((b) => !along(a, b));
    const on = there.find((b) => opposite(a, b) && b.state === "free" && overlap(a, b));
    if (on && !doubled) {
      a.state = on.state = "run";
      there.push(a);
      continue;
    }
    // the corner: with the one wall there that is still uncut, or for a wall laid along another, with its like
    const free = crossing.filter((b) => b.state === "free");
    const like = laid.has(a.wall) ? ends.find((b) => b !== a && b.state === "free" && !there.includes(b) && !along(a, b) && laid.has(b.wall)) : undefined;
    const open = like ?? (!doubled && crossing.length === 1 && free.length === 1 ? free[0] : undefined);
    if (a.state === "free" && open && corner(a, open)) {
      there.push(a);
      continue;
    }
    if (a.state === "corner") {
      if (!there.includes(a)) there.push(a);
      continue;
    }
    let most = -Infinity;
    for (const b of crossing) {
      const s = nearFace(a, b), tl = meets(a, a.l, b, s), tr = meets(a, a.r, b, s);
      if (!reaches(a, b, tl, tr) || tl + tr <= most) continue;
      most = tl + tr;
      a.tl = tl;
      a.tr = tr;
    }
    if (most > -Infinity) a.state = "cut";
    there.push(a);
  }
}

/** each wall's two ends (begin, end) as its neighbours cut them, lowest first; an end no other wall cuts has none */
export function wallJoints(walls: readonly JointWall[]): [JointCut[], JointCut[]][] {
  const out: [JointCut[], JointCut[]][] = walls.map(() => [[], []]);
  const groups = new Map<number, number[]>();
  walls.forEach((w, i) => {
    const dx = w.end.x - w.begin.x, dy = w.end.y - w.begin.y;
    if (w.group && w.left > w.right && w.top > w.bottom && dx * dx + dy * dy > MEET * MEET) (groups.get(w.group) ?? groups.set(w.group, []).get(w.group)!).push(i);
  });
  for (const list of groups.values()) {
    // by where they start from the left, so an end looks only at walls that start before it
    const box = list.map((i) => {
      const { begin, end } = walls[i];
      return { i, x0: Math.min(begin.x, end.x) - MEET, x1: Math.max(begin.x, end.x) + MEET, y0: Math.min(begin.y, end.y) - MEET, y1: Math.max(begin.y, end.y) + MEET };
    });
    box.sort((a, b) => a.x0 - b.x0 || a.i - b.i);
    for (const i of list) {
      if (walls[i].leans) continue;
      for (const e of [0, 1] as const) {
        const w = walls[i], p = e ? w.end : w.begin;
        // the walls that meet at this end, at any height, with it
        const near: { i: number; at: Place }[] = [];
        const close = (q: JointPoint): boolean => (q.x - p.x) * (q.x - p.x) + (q.y - p.y) * (q.y - p.y) < MEET * MEET;
        for (const b of box) {
          if (b.x0 > p.x) break;
          if (b.i === i || b.x1 < p.x || b.y0 > p.y || b.y1 < p.y) continue;
          const o = walls[b.i];
          if (close(o.begin) || close(o.end)) {
            if (!o.leans) near.push({ i: b.i, at: close(o.begin) ? 0 : 1 });
          } else {
            const dx = o.end.x - o.begin.x, dy = o.end.y - o.begin.y, l = Math.sqrt(dx * dx + dy * dy);
            const t = ((p.x - o.begin.x) * dx + (p.y - o.begin.y) * dy) / l, q = ((p.y - o.begin.y) * dx - (p.x - o.begin.x) * dy) / l;
            if (t > 0 && t < l && Math.abs(q) < MEET) near.push({ i: b.i, at: 2 });
          }
        }
        if (!near.length) continue;
        near.push({ i, at: e });
        near.sort((a, b) => a.i - b.i);
        // the ends laid along a wall that joins before them, at some height they share
        const all = near.flatMap((n) => armsAt(walls[n.i], n.i, n.at, p));
        const meet = (a: Arm, b: Arm): boolean => walls[a.wall].bottom < walls[b.wall].top - EPS && walls[b.wall].bottom < walls[a.wall].top - EPS;
        const laid = new Set(all.filter((a) => !a.through && all.some((b) => b.wall !== a.wall && sameWay(a, b) && meet(a, b) && (b.through || first(b, a, walls) < 0))).map((a) => a.wall));
        // the heights its neighbours start and stop at, but for a sliver
        const levels = [w.bottom, w.top];
        for (const n of near) for (const z of [walls[n.i].bottom, walls[n.i].top]) if (z - w.bottom > SLIVER && w.top - z > SLIVER) levels.push(z);
        levels.sort((a, b) => a - b);
        const cuts = out[i][e];
        let from = levels[0];
        for (const to of levels) {
          if (to === from || (to - from < SLIVER && to !== w.top)) continue;
          const mid = (from + to) / 2;
          const arms = near.filter((n) => walls[n.i].bottom < mid && walls[n.i].top > mid).flatMap((n) => armsAt(walls[n.i], n.i, n.at, p));
          join(arms, walls, laid);
          const me = arms.find((a) => a.wall === i && !a.through)!;
          // at its end the arm's left is the wall's right
          const left = e ? me.tr : me.tl, right = e ? me.tl : me.tr, last = cuts[cuts.length - 1];
          if (last && Math.abs(last.left - left) < EPS && Math.abs(last.right - right) < EPS) last.top = to;
          else cuts.push({ bottom: from, top: to, left, right });
          from = to;
        }
        if (cuts.every((c) => Math.abs(c.left) < EPS && Math.abs(c.right) < EPS)) cuts.length = 0;
      }
    }
  }
  return out;
}
