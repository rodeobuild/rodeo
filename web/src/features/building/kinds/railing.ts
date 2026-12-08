// Railing: a balustrade, glass balustrade or fence along the floor edge it guards. Its corners are
// clicked along that edge (the Path, in the object's own frame); each straight run is divided evenly
// into bays no wider than Post Spacing, with a post at every corner and at both ends. Rails run from
// post face to post face; the infill (balusters, glass panels, bars, cables or pickets) fills each bay.

import type { Pt, RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, hidden, info, length, material, text, type BuildingKind, type BuildContext, type Gesture, type Values } from "../kind.ts";
import { add, circleRing, cylinder, dist, left, lerp, planLine, planPoly, planText, prism, pt, rectRing, roundBar, scale, sub, unit, type Built, type Face, type P3, type PlanItem, type SolidPart } from "../kit.ts";
import { materialOf } from "../materials.ts";

const STYLES = ["Timber Balustrade", "Glass Balustrade", "Steel Bars", "Cable Rail", "Picket Fence", "Custom"];
const BALUSTERS = "Balusters";
const GLASS = "Glass Panels";
const BARS = "Horizontal Bars";
const CABLES = "Cables";
const PICKETS = "Pickets";
const INFILLS = [BALUSTERS, GLASS, BARS, CABLES, PICKETS, "None"];

/** What each style writes (Custom writes nothing). */
const PRESETS: Readonly<Record<string, Readonly<Record<string, RecordValue>>>> = {
  "Timber Balustrade": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 90, PostShape: "Square", TopRail: true, RailSize: 60, RailDepth: 45, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: BALUSTERS, InfillGap: 99, InfillSize: 32, PostMat: "Oak", RailMat: "Oak", InfillMat: "Painted Timber White" },
  "Glass Balustrade": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 60, PostShape: "Square", TopRail: true, RailSize: 50, RailDepth: 50, RailShape: "Rectangular", BottomRail: true, BottomGap: 0, Infill: GLASS, InfillGap: 99, InfillSize: 32, GlassThk: 12, PostMat: "Stainless Steel", RailMat: "Stainless Steel", InfillMat: "Glass" },
  "Steel Bars": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 60, PostShape: "Square", TopRail: true, RailSize: 60, RailDepth: 40, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: BARS, InfillGap: 99, InfillSize: 12, PostMat: "Steel", RailMat: "Steel", InfillMat: "Steel" },
  "Cable Rail": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 60, PostShape: "Square", TopRail: true, RailSize: 50, RailDepth: 50, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: CABLES, InfillGap: 99, InfillSize: 5, PostMat: "Stainless Steel", RailMat: "Stainless Steel", InfillMat: "Stainless Steel" },
  "Picket Fence": { Height: 1200, Posts: true, PostSpacing: 1200, PostSize: 90, PostShape: "Square", TopRail: true, RailSize: 60, RailDepth: 45, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: PICKETS, InfillGap: 50, InfillSize: 90, PostMat: "Oak", RailMat: "Oak", InfillMat: "Painted Timber White" },
};

const notGlass = (v: Values): boolean => v.text("Infill") !== GLASS;
const hasInfillSize = (v: Values): boolean => v.text("Infill") !== GLASS && v.text("Infill") !== "None";

/** The corners of the path, without repeats, in the object's frame. */
function cornersOf(v: Values): Pt[] {
  const raw = v.json<Pt[]>("Path", []);
  const out: Pt[] = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
    const q = pt(p.x, p.y);
    if (!out.length || dist(out[out.length - 1], q) > 1e-6) out.push(q);
  }
  return out;
}

/**
 * How many pieces of `size` fit a clear run of `clear` with no clear gap more than `gap`, and the
 * even gap they leave (the whole run when there are none). Pure: a check tests it directly.
 */
export function infillFit(clear: number, size: number, gap: number): { count: number; gap: number } {
  if (clear <= 0) return { count: 0, gap: 0 };
  // never more pieces than physically fit (a piece wider than the run's share is then a wider gap)
  const count = Math.min(Math.max(0, Math.ceil((clear - gap) / (size + gap) - 1e-9)), Math.floor(clear / size));
  return { count, gap: count ? (clear - count * size) / (count + 1) : clear };
}

interface Run {
  readonly a: Pt;
  readonly b: Pt;
  /** along the run, and to its left */
  readonly u: Pt;
  readonly n: Pt;
  readonly length: number;
  readonly bays: number;
  /** a bay's length, centre of post to centre of post */
  readonly bay: number;
}

/** The straight runs between the corners (and back to the first when closed). */
function runsOf(pts: readonly Pt[], closed: boolean, spacing: number): Run[] {
  const ends: [Pt, Pt][] = [];
  for (let i = 0; i + 1 < pts.length; i++) ends.push([pts[i], pts[i + 1]]);
  if (closed) ends.push([pts[pts.length - 1], pts[0]]);
  return ends.map(([a, b]) => {
    const len = dist(a, b);
    const u = unit(a, b);
    const bays = Math.max(1, Math.ceil(len / spacing - 1e-9));
    return { a, b, u, n: left(u), length: len, bays, bay: len / bays };
  });
}

/** The centre of every post: at each bay's start, and at the last corner of an open path. */
function postSpots(runs: readonly Run[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const r of runs) for (let k = 0; k < r.bays; k++) out.push(add(r.a, scale(r.u, k * r.bay)));
  if (!closed && runs.length) out.push(runs[runs.length - 1].b);
  return out;
}

/** A rectangle centred on `c`, `along` either side of it along `u` and `across` to either side of it. */
function slab(c: Pt, u: Pt, along: number, across: number): Pt[] {
  const n = left(u);
  const corner = (s: number, t: number): Pt => pt(c.x + u.x * s + n.x * t, c.y + u.y * s + n.y * t);
  return [corner(-along, -across), corner(along, -across), corner(along, across), corner(-along, across)];
}

const p3 = (p: Pt, z: number): P3 => [p.x, p.y, z];

export const railing: BuildingKind = {
  name: "Rodeo Railing",
  label: "Railing",
  blurb: "A balustrade, glass balustrade, steel bar rail, cable rail or picket fence along a path",
  place: "path",
  closed: false,
  minPoints: 2,
  pathField: "Path",
  fields: [
    choice("Style", "Style", "Timber Balustrade", STYLES),
    length("Height", "Height", 1100, { group: "Sizes" }),
    length("Bottom", "Bottom", 0, { min: -100000, group: "Sizes" }),
    bool("Posts", "Posts", true, { group: "Posts" }),
    length("PostSpacing", "Post Spacing", 1200, { group: "Posts" }),
    length("PostSize", "Post Size", 90, { group: "Posts" }),
    choice("PostShape", "Post Shape", "Square", ["Square", "Round"], { group: "Posts" }),
    bool("TopRail", "Top Rail", true, { group: "Handrails" }),
    length("RailSize", "Rail Width", 60, { group: "Handrails" }),
    length("RailDepth", "Rail Depth", 45, { group: "Handrails", when: (v) => v.text("RailShape") !== "Round" }),
    choice("RailShape", "Rail Shape", "Rectangular", ["Rectangular", "Round"], { group: "Handrails" }),
    bool("BottomRail", "Bottom Rail", true, { group: "Handrails" }),
    length("BottomGap", "Bottom Gap", 100, { group: "Handrails", when: (v) => v.bool("BottomRail") }),
    choice("Infill", "Infill", BALUSTERS, INFILLS, { group: "Infill" }),
    length("InfillGap", "Infill Gap", 99, { min: 1, group: "Infill", when: hasInfillSize }),
    length("InfillSize", "Infill Size", 32, { min: 1, group: "Infill", when: hasInfillSize }),
    length("GlassThk", "Glass Thickness", 12, { min: 1, group: "Infill", when: (v) => v.text("Infill") === GLASS }),
    bool("Closed", "Closed", false),
    material("PostMat", "Post Material", "Oak", { group: "Materials" }),
    material("RailMat", "Rail Material", "Oak", { group: "Materials" }),
    material("InfillMat", "Infill Material", "Painted Timber White", { group: "Materials", when: notGlass }),
    text("Mark", "Mark"),
    hidden("Path", "[]"),
    info("Length", "Length", { group: "Totals" }),
    info("PostCount", "Post Count", { group: "Totals" }),
    info("InfillCount", "Infill Count", { group: "Totals" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a dragged line is a run of two corners; a dragged rectangle, four corners closed
    if (g.kind === "linear") return { Path: JSON.stringify([{ x: 0, y: 0 }, { x: g.length, y: 0 }]) };
    if (g.kind === "rect") return { Path: JSON.stringify([{ x: 0, y: 0 }, { x: g.width, y: 0 }, { x: g.width, y: g.height }, { x: 0, y: g.height }]), Closed: true };
    return {};
  },
  follow(v, changed): Record<string, RecordValue> {
    // choosing a style writes its settings; Custom leaves them as they are
    if (!changed.includes("Style")) return {};
    return { ...(PRESETS[v.text("Style")] ?? {}) };
  },
  problem(v) {
    const pts = cornersOf(v);
    if (pts.length < 2) return "A railing takes a path of two corners or more.";
    if (v.bool("Closed") && pts.length < 3) return "A closed railing takes three corners or more.";
    if (v.num("Height") < 300) return "A railing is at least 300 mm high.";
    if (v.num("PostSpacing") < 300) return "Posts can't be less than 300 mm apart.";
    const picket = v.text("Infill") === PICKETS;
    const rd = v.text("RailShape") === "Round" ? v.num("RailSize") : v.num("RailDepth");
    const taken = (v.bool("BottomRail") ? v.num("BottomGap") + rd : 0) + (v.bool("TopRail") ? rd + (picket ? 150 : 0) : 0);
    if (v.num("Height") - taken < 50) return "The rails take up the whole height.";
    return null;
  },
  build(v: Values, ctx: BuildContext): Built {
    const pts = cornersOf(v);
    const closed = v.bool("Closed") && pts.length > 2;
    const b = v.num("Bottom");
    const H = v.num("Height");
    const infill = v.text("Infill");
    const picket = infill === PICKETS;
    const hasPosts = v.bool("Posts");
    const hasTop = v.bool("TopRail");
    const hasBot = v.bool("BottomRail");
    const roundRail = v.text("RailShape") === "Round";
    const rw = v.num("RailSize");
    const rd = roundRail ? rw : v.num("RailDepth");
    const postW = v.num("PostSize");
    const roundPost = v.text("PostShape") === "Round";
    const half = hasPosts ? postW / 2 : 0;
    const size = v.num("InfillSize");
    const thk = v.num("GlassThk");
    const runs = runsOf(pts, closed, Math.max(300, v.num("PostSpacing")));
    const spots = postSpots(runs, closed);

    // the levels, up from Bottom
    const botBot = b + v.num("BottomGap");
    const botTop = botBot + rd;
    const topTop = b + H - (picket && hasTop ? 150 : 0);
    const topBot = topTop - rd;
    const postTop = hasTop && !picket ? topBot : b + H;
    const infLo = hasBot ? botTop : b;
    const infHi = hasTop ? topBot : b + H;
    const glassHi = hasTop ? topBot - 20 : b + H;
    const pickLo = hasBot ? botBot : b;
    const pickHi = b + H - 100;

    // the infill's gap: widened, when there would be more than 600 parts in all, until there are not
    const countAt = (gap: number): number =>
      runs.reduce((sum, r) => {
        if (infill === BALUSTERS || picket) return sum + r.bays * infillFit(r.bay - 2 * half, size, gap).count;
        if (infill === BARS || infill === CABLES) return sum + r.bays * infillFit(infHi - infLo, size, gap).count;
        if (infill === GLASS) return sum + r.bays;
        return sum;
      }, 0);
    const budget = Math.max(0, 600 - (hasPosts ? spots.length : 0));
    let gap = Math.max(1, v.num("InfillGap"));
    for (let i = 0; i < 300 && countAt(gap) > budget; i++) gap *= 1.1;

    const posts: Face[] = [];
    if (hasPosts)
      for (const p of spots)
        posts.push(
          ...(roundPost
            ? cylinder(p, postW / 2, b, postTop, 16)
            : prism(rectRing(p.x - postW / 2, p.y - postW / 2, p.x + postW / 2, p.y + postW / 2), b, postTop)),
        );

    // the rails, each run from post face to post face
    const rail = (z0: number, z1: number, out: Face[]): void => {
      for (const r of runs) {
        const from = add(r.a, scale(r.u, half));
        const to = sub(r.b, scale(r.u, half));
        const len = dist(from, to);
        if (len < 1) continue;
        if (roundRail) out.push(...roundBar([p3(from, (z0 + z1) / 2), p3(to, (z0 + z1) / 2)], rw / 2, 12));
        else out.push(...prism(slab(lerp(from, to, 0.5), r.u, len / 2, rw / 2), z0, z1));
      }
    };
    const topFaces: Face[] = [];
    const botFaces: Face[] = [];
    if (hasTop) rail(topBot, topTop, topFaces);
    if (hasBot) rail(botBot, botTop, botFaces);

    // the infill, bay by bay
    const balusters: Face[] = [];
    const pickets: Face[] = [];
    const bars: Face[] = [];
    const cables: Face[] = [];
    const glass: Face[] = [];
    const plan: PlanItem[] = [];
    let infillCount = 0;
    if (infHi > infLo + 1 || picket) {
      for (const r of runs) {
        const at = (d: number): Pt => add(r.a, scale(r.u, d));
        for (let k = 0; k < r.bays; k++) {
          const clearStart = k * r.bay + half;
          const clear = r.bay - 2 * half;
          if (clear <= 0) continue;
          if (infill === BALUSTERS || picket) {
            const f = infillFit(clear, size, gap);
            for (let j = 0; j < f.count; j++) {
              const c0 = at(clearStart + f.gap + size / 2 + j * (size + f.gap));
              if (picket) {
                // a board fixed to the outside (right of travel) of the two rails, 20 thick
                const c = add(c0, scale(r.n, -(rw / 2 + 10)));
                pickets.push(...prism(slab(c, r.u, size / 2, 10), pickLo, pickHi));
                plan.push(planPoly(slab(c, r.u, size / 2, 10), true, { weight: 0.18 }));
              } else {
                balusters.push(...prism(slab(c0, r.u, size / 2, size / 2), infLo, infHi));
                plan.push(planPoly(slab(c0, r.u, size / 2, size / 2), true, { weight: 0.18 }));
              }
              infillCount++;
            }
          } else if (infill === BARS || infill === CABLES) {
            const fv = infillFit(infHi - infLo, size, gap);
            for (let j = 0; j < fv.count; j++) {
              const z = infLo + fv.gap * (j + 1) + size * j + size / 2;
              const run3: P3[] = [p3(at(clearStart), z), p3(at(clearStart + clear), z)];
              (infill === BARS ? bars : cables).push(...roundBar(run3, size / 2, infill === BARS ? 10 : 6));
              infillCount++;
            }
          } else if (infill === GLASS && glassHi > infLo + 1) {
            // one panel per bay, 20 clear of the posts each side
            const d0 = clearStart + 20;
            const d1 = clearStart + clear - 20;
            if (d1 - d0 > 1) {
              const c = at((d0 + d1) / 2);
              glass.push(...prism(slab(c, r.u, (d1 - d0) / 2, thk / 2), infLo, glassHi));
              plan.push(planLine(at(d0), at(d1), { weight: 0.18 }));
              infillCount++;
            }
          }
        }
      }
    }

    // the plan: the rail band, each post's section, and the infill's sections
    if (hasTop || hasBot)
      for (const r of runs) {
        const from = add(r.a, scale(r.u, half));
        const to = sub(r.b, scale(r.u, half));
        for (const sideOf of [1, -1]) plan.push(planLine(add(from, scale(r.n, (sideOf * rw) / 2)), add(to, scale(r.n, (sideOf * rw) / 2)), { weight: 0.18 }));
      }
    if (hasPosts) {
      const fill = materialOf(v.text("PostMat")).color;
      for (const p of spots)
        plan.push(planPoly(roundPost ? circleRing(p, postW / 2, 16) : rectRing(p.x - postW / 2, p.y - postW / 2, p.x + postW / 2, p.y + postW / 2), true, { weight: 0.25, fill, opacity: 0.25 }));
    }
    const mark = v.text("Mark").trim();
    if (mark && runs.length) {
      const longest = runs.reduce((m, r) => (r.length > m.length ? r : m), runs[0]);
      plan.push(planText(add(lerp(longest.a, longest.b, 0.5), scale(longest.n, rw / 2 + 2.5 * ctx.scale)), mark, 2.5 * ctx.scale));
    }

    const solids: SolidPart[] = [];
    const part = (role: string, material: string, faces: Face[]): void => {
      if (faces.length) solids.push({ role, material, faces });
    };
    part("Post", v.text("PostMat"), posts);
    part("Top Rail", v.text("RailMat"), topFaces);
    part("Bottom Rail", v.text("RailMat"), botFaces);
    part("Baluster", v.text("InfillMat"), balusters);
    part("Picket", v.text("InfillMat"), pickets);
    part("Bar", v.text("InfillMat"), bars);
    part("Cable", v.text("InfillMat"), cables);
    part("Glass Panel", "Glass", glass);

    const total = runs.reduce((sum, r) => sum + r.length, 0);
    return {
      plan,
      solids,
      data: { Length: ctx.len(total), PostCount: String(hasPosts ? spots.length : 0), InfillCount: String(infillCount) },
    };
  },
};

registerBuilding(railing);
