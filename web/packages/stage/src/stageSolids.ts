// The 3D of a stage deck, stage steps, a stage ramp, a television, a video screen and a blended screen: the
// solids that stand on the plans stageShapes.ts and screenShapes.ts draw, in the same frame (steps and a
// ramp come down +x from the stage's edge at x = 0; a screen faces −y), z above the floor. Each takes the settings
// its plan takes, with the heights a plan doesn't show, so plan and 3D come from the same numbers: rails,
// stringers and legs are read off the plan itself. TypeScript only (docs/port/tools2d.md).

import type { Pt } from "@rodeo.build/vwx";
import { circleOutline, clipOutline, loft, mapSolid, prism, tube, type Point3, type Solid } from "@rodeo.build/geom/solids3d";
import { blendAreas, FOOT_MIN, FOOT_SHARE, imageSize, LEG, MOTOR, PROJECTOR_DEPTH, PROJECTOR_WIDTH, television, thickness, type BlendedScreen, type Television, type VideoScreen } from "./screenShapes.ts";
import { pieceSolid } from "./stageLayout.ts";
import { rampFloorLength, TOE_THICKNESS, type DeckRail, type StageDeck, type StagePlan, type StageRamp, type StageSteps } from "./stageShapes.ts";

/** a free-standing flight's legs at the stage, mm along the flight */
const POST = 50;
/** a tread on stringers or posts, mm, unless its riser is lower */
const TREAD = 40;
/** how far a stringer reaches below the treads' inside corners, mm */
const STRINGER = 150;
/** how far a stringer beside the treads reaches below their undersides, mm */
const BOARD = 40;
/** a top or middle rail's depth, and the furthest apart a railing's posts stand, mm */
const RAIL = 40;
const RAIL_POSTS = 1500;
/** a toe board's height, and a brace's thickness, mm */
const TOE = 100;
const BRACE = 20;
/** how far a picture lies behind its bezel or frame, mm */
const RECESS = 10;
/** a television stand's plate and pole, mm */
const PLATE = 30;
const POLE = 60;
/** a projector's height, and the gap between stacked ones, mm */
const PROJECTOR_HEIGHT = 200;
const PROJECTOR_GAP = 20;
const EPS = 1e-6;

/** The outline `profile` (x along the plan's x, y up) as a solid from `y0` to `y1` across the plan. */
export const across = (profile: readonly Pt[], y0: number, y1: number, holes: readonly (readonly Pt[])[] = []): Solid =>
  mapSolid(prism([profile, ...holes], -y1, -y0), ([x, up, back]): Point3 => [x, -back, up]);

/** A box from one corner to the opposite one. */
export function box3(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Solid {
  if (!(x1 - x0 > EPS && y1 - y0 > EPS && z1 - z0 > EPS)) return [];
  return prism([rect(x0, y0, x1, y1)], z0, z1);
}

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** The least and greatest y of a plan outline. */
const span = (pts: readonly Pt[]): [number, number] => [Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))];

/** A profile without repeats (its first and last points included). */
const clean = (pts: readonly Pt[]): Pt[] => pts.filter((p, i) => {
  const q = pts[(i + pts.length - 1) % pts.length];
  return Math.hypot(p.x - q.x, p.y - q.y) > EPS;
});

/** Heights along a run: straight between the points given, level past them. */
function heightAt(line: readonly Pt[], x: number): number {
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    if (x <= b.x || i === line.length - 1) return b.x - a.x > EPS ? a.y + ((b.y - a.y) * (Math.min(Math.max(x, a.x), b.x) - a.x)) / (b.x - a.x) : b.y;
  }
  return line[0].y;
}

/**
 * A railing `height` above `line` (its foot's height along the run), as thick as the plan's strip: a top
 * rail, one halfway, and posts at both ends and no further apart than RAIL_POSTS, each down to `foot`.
 */
function railing(strip: readonly Pt[], line: readonly Pt[], height: number, posts: readonly number[], foot: (x: number) => number): Solid {
  const [y0, y1] = span(strip);
  const band = (top: number): Solid => across([...line.map((p) => ({ x: p.x, y: p.y + top - RAIL })), ...[...line].reverse().map((p) => ({ x: p.x, y: p.y + top }))], y0, y1);
  const out = band(height);
  if (height > 6 * RAIL) out.push(...band(height / 2 + RAIL / 2));
  for (const x of posts) {
    const [a, b] = [x - RAIL / 2, x + RAIL / 2];
    const under = (at: number): number => heightAt(line, at) + height - RAIL;
    const [za, zb] = [foot(a), foot(b)];
    if (under(a) - za > EPS && under(b) - zb > EPS) out.push(...across([{ x: a, y: za }, { x: b, y: zb }, { x: b, y: under(b) }, { x: a, y: under(a) }], y0, y1));
  }
  return out;
}

/** Where a railing's posts stand along a run `length` long, their middles: both ends and evenly between. */
function railPosts(length: number): number[] {
  const [a, b] = [RAIL / 2, length - RAIL / 2];
  if (b - a < RAIL) return [length / 2];
  const n = Math.max(1, Math.ceil((b - a) / RAIL_POSTS - EPS));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
}

/** A side of a deck with a railing, read off its plan's strip: the deck's edge and the railing's inside edge, point for point, and how far along the edge each point is. */
interface Side {
  readonly rail: DeckRail;
  readonly outer: readonly Pt[];
  readonly inner: readonly Pt[];
  readonly along: readonly number[];
  readonly length: number;
}

/** a round deck's sides, as its rails are given */
const START = 0;
const ARC = 1;
const END = 2;
const isWhole = (d: StageDeck): boolean => d.shape === "round" && d.sweep >= 360;

/** A deck's railed sides, each in its place in the deck's rails; the plan's strips are a rectangle's in that order, and a round deck's arc first. */
function railedSides(d: StageDeck, plan: StagePlan): (Side | undefined)[] {
  const whole = isWhole(d);
  const sides: (Side | undefined)[] = [];
  const order = d.shape === "rect" ? [0, 1, 2, 3] : whole ? [ARC] : [ARC, START, END];
  order.filter((i) => (d.rails[i] ?? "none") !== "none").forEach((i, k) => {
    const strip = plan.outlines[k + 1];
    const half = strip.length / 2;
    const [outer, inner] = whole ? [plan.outlines[0], strip].map((ring) => [...ring, ring[0]]) : [strip.slice(0, half), strip.slice(half).reverse()];
    const along = [0];
    for (let j = 1; j < outer.length; j++) along.push(along[j - 1] + Math.hypot(outer[j].x - outer[j - 1].x, outer[j].y - outer[j - 1].y));
    sides[i] = { rail: d.rails[i], outer, inner, along, length: along[along.length - 1] };
  });
  return sides;
}

const mix = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** The strip of a side from `from` to `to` along it, `share` of the way in to the railing's inside edge. */
function band(s: Side, from: number, to: number, share: number): Pt[] {
  const [a, b] = [Math.max(0, from), Math.min(s.length, to)];
  if (b - a < EPS) return [];
  const at = (x: number, k: number): Pt => {
    const past = s.along.findIndex((v) => v >= x);
    const i = past < 0 ? s.along.length - 1 : Math.max(1, past);
    const t = (x - s.along[i - 1]) / (s.along[i] - s.along[i - 1]);
    return mix(mix(s.outer[i - 1], s.outer[i], t), mix(s.inner[i - 1], s.inner[i], t), k);
  };
  const stops = [a, ...s.along.filter((x) => x > a + EPS && x < b - EPS), b];
  return [...stops.map((x) => at(x, 0)), ...stops.reverse().map((x) => at(x, share))];
}

/**
 * What keeps a railing on a round deck's `edge` (its plan's outline: the tip, then the rim). A strip is as
 * wide as its rail however little deck there is, so near a sharp tip, or at the end of a short arc, it
 * would hang past: each half plane of the edges it could cross. Past a half turn only the rim's: the
 * radii turn the other way there.
 */
function onDeck(d: StageDeck, edge: readonly Pt[]): (area: readonly Pt[]) => readonly Pt[] {
  if (d.shape !== "round" || isWhole(d)) return (area) => area;
  const edges = edge.map((a, i): [Pt, Pt] => [a, edge[(i + 1) % edge.length]]);
  const lines = d.sweep <= 180 ? edges : edges.slice(1, -1);
  return (area) => lines.reduce<readonly Pt[]>((kept, [a, b]) => {
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    // a hair's grace, for the corners that lie on the edge
    return clipOutline(kept, (p) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / long + EPS);
  }, area);
}

/**
 * A deck's railings standing on it at `height`: rails `rail` high on posts, and toe boards between the
 * posts. Where two sides meet square, the wider railing runs through and the other stops at it, one post
 * for both; a round deck's start and end radius meet along the line halfway between them.
 */
function deckRailings(d: StageDeck, edge: readonly Pt[], sides: readonly (Side | undefined)[], height: number, rail: number): Solid {
  const out: Solid = [];
  const keep = onDeck(d, edge);
  const under = Math.max(0, rail - RAIL);
  /** the middle rail's underside and top */
  const [low, high] = rail > 6 * RAIL ? [(rail - RAIL) / 2, (rail + RAIL) / 2] : [under, under];
  const round = d.shape === "round";
  const sweep = (d.sweep * Math.PI) / 180;
  const sharp = sweep < Math.PI / 2;
  const railed = (s: Side | undefined): boolean => s !== undefined && s.rail !== "toe";
  const toed = (s: Side | undefined): boolean => s !== undefined && s.rail !== "straight";
  const width = (s: Side | undefined): number => (s ? (railed(s) ? RAIL : TOE_THICKNESS) : 0);
  const stand = (area: readonly Pt[], z0: number, z1: number): void => {
    const ring = clean(keep(area));
    if (ring.length > 2 && z1 - z0 > EPS) out.push(...prism([ring], height + z0, height + z1));
  };
  sides.forEach((s, i) => {
    if (!s) return;
    // where it stops at the sides beside it; a round deck's arc runs through
    const [before, after] = round ? [sides[i - 1], sides[i + 1]] : [sides[(i + 3) % 4], sides[(i + 1) % 4]];
    const stop = (next: Side | undefined, through: boolean): number => (width(next) > width(s) || (width(next) === width(s) && through) ? width(next) : 0);
    const from = stop(before, !round || i === END);
    const to = s.length - stop(after, round && i === START);

    // a radius, and the one it meets at the middle: halfway, or as far as the deck goes where that one has none
    const radius = round && i !== ARC;
    const other = radius ? sides[END - i] : undefined;
    const cut = (area: readonly Pt[], meets: boolean): readonly Pt[] => {
      const half = meets ? sweep / 2 : sweep;
      if (!radius || half >= Math.PI / 2) return area;
      const [side, line] = i === START ? [1, half - sweep / 2 - Math.PI / 2] : [-1, sweep / 2 - half - Math.PI / 2];
      return clipOutline(area, (p) => side * (p.x * Math.sin(line) - p.y * Math.cos(line)));
    };

    let posts: number[] = [];
    if (railed(s) && isWhole(d)) {
      const n = Math.max(3, Math.ceil(s.length / RAIL_POSTS - EPS));
      posts = Array.from({ length: n }, (_, k) => ((k + 0.5) * s.length) / n);
    } else if (railed(s)) {
      // in a sharp wedge the post at the middle stands clear of the tip, wholly on the deck
      const clear = radius && sharp ? Math.min(RAIL / Math.tan(sweep), s.length / 2) : 0;
      posts = railPosts(s.length - clear).map((x) => (i === START ? x + clear : x));
      // the start radius's post at the middle serves both
      if (i === END && railed(other)) posts.pop();
      posts = posts.filter((x) => x > from && x < to);
    }

    if (railed(s)) {
      const top = cut(band(s, from, to, 1), railed(other));
      stand(top, under, rail);
      stand(top, low, high);
      for (const x of posts) {
        const post = band(s, x - RAIL / 2, x + RAIL / 2, 1);
        stand(post, 0, low);
        stand(post, high, under);
      }
    }
    if (toed(s)) {
      // radii that meet square have the one's post in the other's way
      const past = railed(other) && Math.abs(sweep - Math.PI / 2) < EPS ? RAIL : 0;
      const stops = [from + (i === START && !railed(s) ? past : 0), ...posts.flatMap((x) => [x - RAIL / 2, x + RAIL / 2]), to - (i === END ? past : 0)];
      const [share, top] = railed(s) ? [TOE_THICKNESS / RAIL, Math.min(TOE, under)] : [1, TOE];
      for (let k = 0; k < stops.length; k += 2) stand(cut(band(s, stops[k], stops[k + 1], share), toed(other)), 0, top);
    }
  });
  return out;
}

/** Two crossed braces between the feet and heads of each pair of legs a deck's plan braces, `under` its height below the top. */
function braces(plan: StagePlan, under: number): Solid {
  const clear = Math.min(100, under / 6);
  return plan.hidden.filter((pts) => pts.length === 2).flatMap(([a, b]) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    // side by side where they cross
    const [x, y] = [(-(b.y - a.y) / l) * (BRACE / 2), ((b.x - a.x) / l) * (BRACE / 2)];
    return [
      ...tube([[a.x + x, a.y + y, clear], [b.x + x, b.y + y, under - clear]], BRACE / 2, false, 8),
      ...tube([[a.x - x, a.y - y, under - clear], [b.x - x, b.y - y, clear]], BRACE / 2, false, 8),
    ];
  });
}

/**
 * A stage deck from the floor up to its Stage Height, its top `top` mm thick and its railings `rail`
 * high: a block, or its top on its legs with the braces between them. `plan` is its plan with the deck
 * showing; Hide Deck leaves the top out, and the railings that stand on it. A message when it can't stand.
 */
export function deckBody(d: StageDeck, plan: StagePlan, height: number, top: number, rail: number): Solid | string {
  if (!(height > 0)) return "Set the Stage Height over 0.";
  const under = Math.max(0, height - Math.min(top, height));
  const braced = d.structure === "legsBraced" && under > EPS ? braces(plan, under) : [];
  const legs = plan.hidden.filter((pts) => pts.length > 2);
  if (d.hideDeck && d.structure === "legsBraced" && legs.length && under > EPS) return [...legs.flatMap((leg) => prism([leg], 0, under)), ...braced];
  const sides = railedSides(d, plan);
  if (!(rail > 0) && sides.some((s) => s && s.rail !== "toe")) return "Set the Railing Height over 0.";
  return [...pieceSolid(plan.outlines[0], plan, d.structure, height, top), ...braced, ...deckRailings(d, plan.outlines[0], sides, height, rail)];
}

/**
 * Stage steps standing on the floor up to their Stage Height, their railings `rail` high: Simple and
 * Solid ones a solid flight, Open and Self-Adjusting ones treads on stringers (under them or beside
 * them), Frame ones treads on posts. A message when they can't stand.
 */
export function stepsBody(s: StageSteps, plan: StagePlan, rail: number): Solid | string {
  const height = s.stageHeight;
  if (!(height > 0)) return "Set the Stage Height over 0.";
  const run = plan.outlines[0];
  const length = Math.max(...run.map((p) => p.x));
  const [y0, y1] = span(run);
  const treads = Math.round(s.steps) + (s.topStep ? 1 : 0);
  const rise = height / (Math.round(s.steps) + 1);
  const depth = length / treads;
  const top = (k: number): number => rise * (treads - k);
  const thick = Math.min(TREAD, 0.9 * rise);
  const slope = rise / depth;
  const out: Solid = [];
  const solid = s.structure === "simple" || s.structure === "solid";
  if (solid) {
    const profile: Pt[] = [{ x: 0, y: 0 }, { x: length, y: 0 }];
    for (let k = treads - 1; k >= 0; k--) profile.push({ x: (k + 1) * depth, y: top(k) }, { x: k * depth, y: top(k) });
    out.push(...across(profile, y0, y1));
  } else for (let k = 0; k < treads; k++) out.push(...box3(k * depth, y0, top(k) - thick, (k + 1) * depth, y1, top(k)));

  // a line down the flight through the treads' inside corners, their undersides taken off
  const under = (x: number): number => top(0) - thick - slope * x;
  /** the front edges' line, no higher than the stage */
  const nosing: Pt[] = clean([{ x: 0, y: Math.min(height, top(0) + rise) }, { x: s.topStep ? depth : 0, y: height }, { x: length, y: rise }]);
  const free = s.structure === "open";
  const beside = s.structure === "selfAdjusting" || (free && s.stringerType === "outside");
  if (free && !beside) {
    for (const strip of plan.hidden) {
      const low = (x: number): number => Math.max(0, under(x) - STRINGER);
      const floor = Math.min(length, Math.max(0, (under(0) - STRINGER) / slope));
      const leg = Math.min(POST, length / 2);
      const profile: Pt[] = [];
      for (let k = 0; k < treads; k++) profile.push({ x: k * depth, y: top(k) - thick }, { x: (k + 1) * depth, y: top(k) - thick });
      profile.push({ x: length, y: 0 });
      if (floor > leg) profile.push({ x: floor, y: 0 }, { x: leg, y: low(leg) }, { x: leg, y: 0 });
      profile.push({ x: 0, y: 0 });
      out.push(...across(clean(profile), ...span(strip)));
    }
  } else if (beside) {
    const line = (x: number): number => top(0) + rise - slope * x;
    let board = clipOutline(rect(0, 0, length, height), (p) => line(p.x) - p.y);
    board = clean(clipOutline(board, (p) => p.y - (under(p.x) - BOARD)));
    const leg = Math.min(POST, length / 2);
    const legTop = (x: number): number => under(x) - BOARD;
    for (const strip of plan.outlines.slice(1, 3)) {
      out.push(...across(board, ...span(strip)));
      if (free && legTop(leg) > EPS) out.push(...across([{ x: 0, y: 0 }, { x: leg, y: 0 }, { x: leg, y: legTop(leg) }, { x: 0, y: legTop(0) }], ...span(strip)));
    }
  } else if (s.structure === "frame") {
    const post = Math.min(TREAD, depth / 2, (y1 - y0) / 4);
    for (const y of [y0, y1 - post]) {
      out.push(...box3(0, y, 0, length, y + post, Math.min(post, rise - thick)));
      out.push(...box3(0, y, post, post, y + post, top(0) - thick));
      for (let k = 0; k < treads; k++) out.push(...box3((k + 1) * depth - post, y, post, (k + 1) * depth, y + post, top(k) - thick));
    }
  }

  const strips = plan.outlines.slice(beside ? 3 : 1);
  if (strips.length) {
    if (!(rail > 0)) return "Set the Railing Height over 0.";
    // a post stands on the middle of a tread, or on the stringer beside it
    const every = Math.max(1, Math.floor(RAIL_POSTS / depth));
    const on = Array.from({ length: treads }, (_, k) => k).filter((k) => k % every === 0 || k === treads - 1);
    const foot = beside ? (x: number): number => Math.min(height, top(0) + rise - slope * x) : (x: number): number => top(Math.min(treads - 1, Math.max(0, Math.floor(x / depth))));
    for (const strip of strips) out.push(...railing(strip, nosing, rail, on.map((k) => (k + 0.5) * depth), foot));
  }
  return out;
}

/**
 * A stage ramp from its Top Height down to its Bottom Height, its railings `rail` high: a Simple one
 * solid to the floor, a Legs-Basic one a deck `thick` mm deep on the legs its plan shows, each cut to
 * the slope. A message when it can't stand.
 */
export function rampBody(r: StageRamp, plan: StagePlan, thick: number, rail: number): Solid | string {
  const length = rampFloorLength(r);
  if (typeof length === "string") return length;
  const [y0, y1] = span(plan.outlines[0]);
  const fall = (r.top - r.bottom) / length;
  const top = (x: number): number => r.top - fall * x;
  const floor = Math.min(0, r.bottom);
  const out: Solid = [];
  if (r.structure === "simple") out.push(...across(clean([{ x: 0, y: floor }, { x: length, y: floor }, { x: length, y: r.bottom }, { x: 0, y: r.top }]), y0, y1));
  else {
    if (!(thick > 0)) return "Set the Top Thickness over 0.";
    // as deep upright as makes the deck its thickness across the slope
    const deep = thick * Math.hypot(1, fall);
    const deck = [{ x: 0, y: r.top - deep }, { x: length, y: r.bottom - deep }, { x: length, y: r.bottom }, { x: 0, y: r.top }];
    out.push(...across(clean(clipOutline(deck, (p) => p.y - floor)), y0, y1));
    for (const leg of plan.hidden) {
      const tops = leg.map((p) => top(p.x) - deep);
      if (leg.length < 3 || Math.min(...tops) - floor < EPS) continue;
      out.push(...loft([leg.map((p): Point3 => [p.x, p.y, floor]), leg.map((p, i): Point3 => [p.x, p.y, tops[i]])]));
    }
  }
  const strips = plan.outlines.slice(1);
  if (strips.length) {
    if (!(rail > 0)) return "Set the Railing Height over 0.";
    for (const strip of strips) out.push(...railing(strip, [{ x: 0, y: r.top }, { x: length, y: r.bottom }], rail, railPosts(length), top));
  }
  return out;
}

/**
 * A panel `outer` (x and z) from `y0` back to `y1` with a picture `inner` set RECESS into its face; one
 * flat panel where the picture reaches an edge on any side.
 */
function framed(outer: readonly [number, number, number, number], inner: readonly [number, number, number, number], y0: number, y1: number): Solid {
  const [x0, z0, x1, z1] = outer;
  const [a0, b0, a1, b1] = inner;
  const recess = Math.min(RECESS, (y1 - y0) / 4);
  const back = box3(x0, y0 + recess, z0, x1, y1, z1);
  if (!(a0 - x0 > EPS && x1 - a1 > EPS && b0 - z0 > EPS && z1 - b1 > EPS)) {
    return [
      ...back,
      ...box3(x0, y0, z0, a0, y0 + recess, z1),
      ...box3(a1, y0, z0, x1, y0 + recess, z1),
      ...box3(a0, y0, z0, a1, y0 + recess, b0),
      ...box3(a0, y0, b1, a1, y0 + recess, z1),
    ];
  }
  return [...back, ...across(rect(x0, z0, x1, z1), y0, y0 + recess, [rect(a0, b0, a1, b1)])];
}

/** A television with its casing's underside `bottom` above the floor: a flat panel, on its stand's pole and plate when it has one, or a CRT's bezel and tube. A message when it can't draw. */
export function televisionBody(t: Television, bottom: number): Solid | string {
  const plan = television(t);
  if (typeof plan === "string") return plan;
  const { width: w, height: h } = imageSize(t.diagonal, t.aspect);
  if (t.type === "flat") {
    const [half, face] = [Math.max(...plan.outlines[0].map((p) => p.x)), Math.min(...plan.outlines[0].map((p) => p.y))];
    const bezel = half - w / 2;
    const out = framed([-half, bottom, half, bottom + h + 2 * bezel], [-w / 2, bottom + bezel, w / 2, bottom + bezel + h], face, 0);
    const base = plan.outlines[1];
    if (base && bottom > EPS) {
      const plate = Math.min(PLATE, bottom);
      out.push(...prism([base], 0, plate), ...box3(-POLE / 2, face * 0.8, plate, POLE / 2, face * 0.2, bottom));
    }
    return out;
  }
  // the plan's outline is the bezel's front, its back corner, the tube's two back corners and the bezel's other back corner
  const outline = plan.outlines[0];
  const n = outline.length;
  const [front, back, tail] = [outline.slice(0, n - 4), outline[n - 4], outline[n - 3]];
  const height = h * 1.15;
  const bezel = [...front, back, outline[n - 1]];
  const face = Math.min(...outline.map((p) => p.y));
  const out =
    t.type === "crt"
      ? framed([-back.x, bottom, back.x, bottom + height], [-w / 2, bottom + (height - h) / 2, w / 2, bottom + (height + h) / 2], face, back.y)
      : prism([bezel], bottom, bottom + height);
  const middle = bottom + height / 2;
  const share = tail.x / back.x;
  const ring = (y: number, x: number, z: number): Point3[] => [[-x, y, middle - z], [-x, y, middle + z], [x, y, middle + z], [x, y, middle - z]];
  out.push(...loft([ring(back.y, back.x, height / 2), ring(tail.y, tail.x, (height / 2) * share)]));
  return out;
}

/** The heights a screen's plan doesn't show, mm: its underside above the floor, and its frame's or border's top and bottom. */
export interface ScreenHeights {
  readonly bottom: number;
  readonly borderTop: number;
  readonly borderBottom: number;
}

/** A screen's 3D, and its projection cones' edges as lines of 3D points. */
export interface ScreenBody {
  readonly solid: Solid;
  readonly rays: Point3[][];
}

/** Where a screen's image is, up: its bottom, its top, and the screen's own top. */
function imageHeights(s: VideoScreen, h: ScreenHeights): { low: number; high: number; top: number } {
  const [below, above] = s.frame === "none" ? [0, 0] : [Math.max(0, h.borderBottom), Math.max(0, h.borderTop)];
  const low = h.bottom + below;
  return { low, high: low + s.height, top: low + s.height + above };
}

/** The screen, its frame or border and what holds it up. */
function screenPanel(s: VideoScreen, h: ScreenHeights): Solid {
  const thick = thickness(s);
  const [left, right] = s.frame === "none" ? [0, 0] : [Math.max(0, s.borderLeft), Math.max(0, s.borderRight)];
  const [x0, x1] = [-s.width / 2 - left, s.width / 2 + right];
  const { low, high, top } = imageHeights(s, h);
  const bare = s.frame === "none" || !(left > 0 || right > 0 || low > h.bottom || top > high);
  const out = bare ? box3(x0, 0, h.bottom, x1, thick, top) : framed([x0, h.bottom, x1, top], [-s.width / 2, low, s.width / 2, high], 0, thick);
  const middle = thick / 2;
  if (s.support === "goalpost") {
    const foot = Math.max(FOOT_MIN, FOOT_SHARE * s.height);
    for (const x of [x0 - LEG, x1]) {
      out.push(...box3(x, middle - LEG / 2, 0, x + LEG, middle + LEG / 2, top));
      if (s.feet === "front" || s.feet === "both") out.push(...box3(x, middle - foot, 0, x + LEG, middle - LEG / 2, LEG));
      if (s.feet === "back" || s.feet === "both") out.push(...box3(x, middle + LEG / 2, 0, x + LEG, middle + foot, LEG));
    }
  } else if (s.support === "tripod") {
    const hub = { x: 0, y: thick + LEG };
    const reach = Math.max(FOOT_MIN, FOOT_SHARE * s.height);
    const knee = Math.min(0.6 * reach, 0.8 * top);
    if (top > knee) out.push(...prism([circleOutline(hub, LEG / 2, 16)], knee / 2, top));
    for (const a of [Math.PI / 2, Math.PI / 2 + (2 * Math.PI) / 3, Math.PI / 2 - (2 * Math.PI) / 3]) {
      out.push(...tube([[hub.x, hub.y, knee], [hub.x + reach * Math.cos(a), hub.y + reach * Math.sin(a), LEG / 4]], LEG / 4));
    }
  } else if (s.support === "rollDown" || s.support === "rollUp") {
    const [c0, c1] = [x0 - (s.motor === "left" ? MOTOR : 0), x1 + (s.motor === "right" ? MOTOR : 0)];
    const z = s.support === "rollDown" ? top : Math.max(0, h.bottom - s.caseDepth);
    out.push(...box3(c0, middle - s.caseDepth / 2, z, c1, middle + s.caseDepth / 2, z + s.caseDepth));
  }
  return out;
}

/** A projector's body at `x`, its lens at `lensY` and `z` up its middle, thrown toward −y from behind (`rear`) or +y. */
const projectorBox = (x: number, lensY: number, z: number, rear: boolean): Solid =>
  box3(x - PROJECTOR_WIDTH / 2, rear ? lensY : lensY - PROJECTOR_DEPTH, z - PROJECTOR_HEIGHT / 2, x + PROJECTOR_WIDTH / 2, rear ? lensY + PROJECTOR_DEPTH : lensY, z + PROJECTOR_HEIGHT / 2);

/** A cone's edges, from its image's corners to the lens. */
const coneRays = (lens: Point3, face: number, w: number, h: number): Point3[][] => {
  const corner = (sx: number, sz: number): Point3 => [lens[0] + (sx * w) / 2, face, lens[2] + (sz * h) / 2];
  return [
    [corner(-1, -1), lens, corner(1, -1)],
    [corner(-1, 1), lens, corner(1, 1)],
  ];
};

/** A video screen standing `h.bottom` above the floor on its support, with its projector level with the image's middle and its cone. The settings are ones videoScreen draws. */
export function videoScreenBody(s: VideoScreen, h: ScreenHeights): ScreenBody {
  const solid = screenPanel(s, h);
  const rays: Point3[][] = [];
  if (s.type !== "led" && (s.projector || s.cone)) {
    const { low, high } = imageHeights(s, h);
    const rear = s.type === "rear";
    const thick = thickness(s);
    const throwBy = s.throwRatio * s.width;
    const lens: Point3 = [0, rear ? thick + throwBy : -throwBy, (low + high) / 2];
    if (s.projector) solid.push(...projectorBox(0, lens[1], lens[2], rear));
    if (s.cone) rays.push(...coneRays(lens, rear ? thick : 0, s.width, s.height));
  }
  return { solid, rays };
}

/** A blended screen and the projectors sharing its image, stacked pairs one over the other. The settings are ones blendedScreen draws. */
export function blendedScreenBody(b: BlendedScreen, h: ScreenHeights): ScreenBody {
  const s: VideoScreen = { ...b.screen, projector: false, cone: false };
  const solid = screenPanel(s, h);
  const rays: Point3[][] = [];
  const blend = blendAreas(s.width, s.height, b.projectorAspect, b.overshoot, b.areas);
  if (!b.projectors || typeof blend === "string") return { solid, rays };
  const { low, high } = imageHeights(s, h);
  const rear = s.type === "rear";
  const thick = thickness(s);
  const throwBy = b.throwRatio * blend.areaWidth;
  const z = (low + high) / 2;
  const lensY = rear ? thick + throwBy : -throwBy;
  const pair = (PROJECTOR_WIDTH + b.horizSpace) / 2;
  const over = (PROJECTOR_HEIGHT + PROJECTOR_GAP) / 2;
  for (let i = 0; i < blend.count; i++) {
    const x = blend.count === 1 ? 0 : -s.width / 2 + blend.areaWidth / 2 + i * blend.spacing;
    const at: [number, number][] = b.multiple === "sideBySide" ? [[x - pair, z], [x + pair, z]] : b.multiple === "stacked" ? [[x, z - over], [x, z + over]] : [[x, z]];
    for (const [px, pz] of at) solid.push(...projectorBox(px, lensY, pz, rear));
    if (b.cones) rays.push(...coneRays([x, lensY, z], rear ? thick : 0, blend.areaWidth, blend.areaHeight));
  }
  return { solid, rays };
}
