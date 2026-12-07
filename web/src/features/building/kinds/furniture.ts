// Furniture: a bed, sofa, table, chair, desk, wardrobe, chest, bookcase, bedside table, TV unit or
// rug, drawn from its Type with the usual size (a 0 Width, Depth or Height) or the typed sizes. A
// piece stands with its back along the x axis and its front toward -y, its origin at the middle of
// the back edge on the floor. Tables and rugs are centred on the origin. The chairs of a table are
// one "Chair Seat" part, so the seat count is that part's faces over six (a box has six).

import type { NewShape, Pt, RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { choice, info, integer, length, material, text, type BuildingKind, type Values } from "../kind.ts";
import { add, box, circleRing, cylinder, moved, planLine, planPoly, planText, pt, rectRing, roundBar, rot, scale, sub, turned, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";
import { materialOf } from "../materials.ts";

const TYPES = [
  "Double Bed",
  "Single Bed",
  "Bunk Bed",
  "Sofa",
  "Corner Sofa",
  "Armchair",
  "Dining Table",
  "Dining Table and Chairs",
  "Round Table and Chairs",
  "Coffee Table",
  "Desk",
  "Desk and Chair",
  "Chair",
  "Wardrobe",
  "Chest of Drawers",
  "Bookcase",
  "Bedside Table",
  "TV Unit",
  "Rug",
] as const;

/** width, depth and height (mm) of each Type's usual size */
const USUAL: Readonly<Record<string, readonly [number, number, number]>> = {
  "Double Bed": [1500, 2050, 450],
  "Single Bed": [950, 2050, 450],
  "Bunk Bed": [1000, 2050, 1650],
  Sofa: [2100, 900, 800],
  "Corner Sofa": [2600, 1900, 800],
  Armchair: [900, 850, 800],
  "Dining Table": [1800, 900, 750],
  "Dining Table and Chairs": [1800, 900, 750],
  "Round Table and Chairs": [1200, 1200, 750],
  "Coffee Table": [1100, 600, 400],
  Desk: [1400, 700, 740],
  "Desk and Chair": [1400, 700, 740],
  Chair: [450, 500, 850],
  Wardrobe: [1200, 600, 2100],
  "Chest of Drawers": [800, 450, 900],
  Bookcase: [900, 300, 1800],
  "Bedside Table": [450, 400, 500],
  "TV Unit": [1600, 400, 500],
  Rug: [2000, 1400, 10],
};

const ROUND = "Round Table and Chairs";
const CHAIR_TYPES = ["Dining Table and Chairs", ROUND];
const USUAL_SEATS: Readonly<Record<string, number>> = { "Dining Table and Chairs": 6, [ROUND]: 4 };
const CHAIR_W = 450;
const CHAIR_D = 500;
const CHAIR_H = 850;
/** how far a chair's seat goes in under the edge of a table */
const TUCK = 30;
/** the thickness of a carcass's sides, top and back */
const WALL = 18;

interface Mats {
  readonly frame: string;
  readonly fabric: string;
  readonly handle: string;
}

/** The piece's width, depth and height: the typed sizes, or the usual ones where 0 is typed. */
function sizeOf(v: Values): { w: number; d: number; h: number } {
  const t = v.text("Type");
  const u = USUAL[t] ?? USUAL["Double Bed"];
  const typed = (name: string, usual: number): number => (v.num(name) > 0 ? v.num(name) : usual);
  const w = typed("Width", u[0]);
  return { w, d: t === ROUND ? w : typed("Depth", u[1]), h: typed("Height", u[2]) };
}

/** A table's chairs: those along the two long sides, and those at the ends (one more each end from 8 seats up). */
function seatCounts(seats: number): { perSide: number; head: number; tail: number } {
  const perSide = seats >= 8 ? Math.floor((seats - 2) / 2) : Math.floor(seats / 2);
  const ends = seats - 2 * perSide;
  return { perSide, head: Math.ceil(ends / 2), tail: Math.floor(ends / 2) };
}

/** The most chairs a round table of `dia` takes: their seat fronts keep 450 mm apart round the table. */
function roundMax(dia: number): number {
  const rf = dia / 2 - TUCK;
  return Math.floor(Math.PI / Math.asin(Math.min(1, CHAIR_W / (2 * rf))));
}

/** The paler colour a material is filled with in plan. */
const tint = (name: string): string => materialOf(name).color;

/** Points of a shape moved by `f`. */
function mapShape(s: NewShape, f: (p: Pt) => Pt): NewShape {
  switch (s.kind) {
    case "line":
      return { kind: "line", a: f(s.a), b: f(s.b) };
    case "polygon":
    case "polyline":
      return { ...s, points: s.points.map(f) };
    case "arc":
      return { ...s, center: f(s.center) };
    case "text":
      return { ...s, at: f(s.at) };
    default:
      return s;
  }
}

/** What a builder draws: its solids by role and material, and its plan. */
class Drawing {
  readonly plan: PlanItem[] = [];
  private readonly parts = new Map<string, SolidPart>();

  /** Adds faces to the part of this role and material (made when first given). */
  part(role: string, material: string, faces: Face[]): void {
    if (!faces.length) return;
    const key = `${role}\n${material}`;
    const have = this.parts.get(key);
    if (have) (have.faces as Face[]).push(...faces);
    else this.parts.set(key, { role, material, faces: [...faces] });
  }

  solids(): SolidPart[] {
    return [...this.parts.values()];
  }

  /** Another drawing turned `deg` counter-clockwise about the origin and moved to `at`. */
  place(from: Drawing, deg: number, at: Pt): void {
    for (const p of from.solids()) this.part(p.role, p.material, moved(turned(p.faces, deg), at.x, at.y, 0));
    for (const item of from.plan) this.plan.push({ ...item, shape: mapShape(item.shape, (q) => add(rot(q, deg), at)) });
  }
}

/** The turn (degrees) that makes a piece's front face `f`, a direction in plan. */
const turnFor = (f: Pt): number => (Math.atan2(f.x, -f.y) * 180) / Math.PI;

/** A chair whose seat front is at `front` and which faces `f` (the way the table is from it). */
function chairAt(dr: Drawing, m: Mats, front: Pt, f: Pt): void {
  dr.place(chairDrawing(m, CHAIR_W, CHAIR_D, CHAIR_H), turnFor(f), sub(front, scale(f, CHAIR_D)));
}

/** A chair in its own frame: back at y 0, front at -d, seat at 450, back to h. */
function chairDrawing(m: Mats, w: number, d: number, h: number): Drawing {
  const c = new Drawing();
  const LEG = 35;
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - LEG / 2);
    c.part("Chair Leg", m.frame, box(x - LEG / 2, -LEG, 0, x + LEG / 2, 0, 410));
    c.part("Chair Leg", m.frame, box(x - LEG / 2, -d, 0, x + LEG / 2, -d + LEG, 410));
  }
  c.part("Chair Seat", m.fabric, box(-w / 2, -d, 410, w / 2, 0, 450));
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - LEG / 2);
    c.part("Chair Back", m.frame, box(x - LEG / 2, -LEG, 450, x + LEG / 2, 0, h - LEG));
  }
  c.part("Chair Back", m.frame, box(-w / 2, -LEG, h - LEG, w / 2, 0, h));
  c.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, -LEG), true, { weight: 0.18 }));
  c.plan.push(planPoly(rectRing(-w / 2, -LEG, w / 2, 0), true, { weight: 0.35 }));
  return c;
}

/**
 * The front of a cabinet's doors and drawer fronts (at y `face`, 14 mm inside the piece's front, which
 * is y = -d): the carcass stands 2 mm behind it, and knobs and bar handles reach out to the front.
 */
const FRONT_IN = 14;

/** A knob standing out of a front (at y `face`) at height `z`, centred on `x`, reaching to the front. */
function knob(dr: Drawing, m: Mats, x: number, z: number, face: number): void {
  dr.part("Knob", m.handle, roundBar([[x, face - FRONT_IN, z], [x, face, z]], 8, 8));
}

/** A bar handle standing out of a door's front (at y `face`), from height z0 to z1, its bar reaching to the front. */
function handle(dr: Drawing, m: Mats, x: number, face: number, z0: number, z1: number): void {
  const yb = face - 7;
  dr.part("Handle", m.handle, roundBar([[x, yb, z0], [x, yb, z1]], 7, 8));
  for (const z of [z0, z1]) dr.part("Handle", m.handle, box(x - 6, yb, z - 6, x + 6, face, z + 6));
}

/** Four legs standing under a carcass, set in 30 mm from its corners, up to `top`. */
function carcassLegs(dr: Drawing, m: Mats, w: number, d: number, leg: number, top: number): void {
  for (const sx of [-1, 1]) for (const y of [-30, -d + 30]) {
    const x = sx * (w / 2 - 30);
    dr.part("Leg", m.frame, box(x - leg / 2, y - leg / 2, 0, x + leg / 2, y + leg / 2, top));
  }
}

function bed(dr: Drawing, m: Mats, w: number, d: number, h: number, pillows: number): void {
  const HB = 60;
  const HEAD_H = 1100;
  const mattT = Math.min(200, h * 0.45);
  const baseT = Math.min(150, h * 0.3);
  const mTop = h;
  const mBot = h - mattT;
  const bTop = mBot;
  const bBot = bTop - baseT;
  const hm = w / 2 - 50;
  dr.part("Headboard", m.frame, box(-w / 2, -HB, 0, w / 2, 0, HEAD_H));
  dr.part("Base", m.frame, box(-w / 2, -d, bBot, w / 2, -HB, bTop));
  for (const x of [-w / 2 + 40, w / 2 - 40]) for (const y of [-d + 40, -HB - 40]) dr.part("Foot", m.frame, box(x - 40, y - 40, 0, x + 40, y + 40, bBot));
  dr.part("Mattress", "Paint White", box(-hm, -(d - 10), mBot, hm, -HB, mTop));
  const pw = pillows === 2 ? hm - 30 : Math.min(600, 2 * hm - 60);
  const xs = pillows === 2 ? [-(pw / 2 + 10), pw / 2 + 10] : [0];
  for (const x of xs) dr.part("Pillow", m.fabric, box(x - pw / 2, -500, mTop, x + pw / 2, -100, mTop + 130));
  // a duvet over the lower two thirds of the mattress, its head folded back
  const fold = -HB - (d - 10 - HB) / 3;
  dr.part("Duvet", m.fabric, box(-hm - 5, -d, mTop, hm + 5, fold, mTop + 30));

  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
  dr.plan.push(planLine(pt(-w / 2, -HB), pt(w / 2, -HB), { weight: 0.18 }));
  for (const x of xs) dr.plan.push(planPoly(rectRing(x - pw / 2, -500, x + pw / 2, -100), true, { weight: 0.13 }));
  dr.plan.push(planPoly(rectRing(-hm - 5, -d, hm + 5, fold), true, { weight: 0.13 }));
  dr.plan.push(planLine(pt(-hm - 5, fold), pt(hm + 5, fold), { weight: 0.13 }));
  dr.plan.push(planLine(pt(hm + 5, fold), pt(hm - 145, fold + 150), { weight: 0.13 }));
}

function bunk(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  const px = w / 2 - 40;
  const yHead: [number, number] = [-80, 0];
  const yFoot: [number, number] = [-d + 60, -d + 140];
  // four posts, the bed's frame stands between them
  for (const sx of [-1, 1]) for (const [y0, y1] of [yHead, yFoot]) dr.part("Post", m.frame, box(sx * px - 40, y0, 0, sx * px + 40, y1, h));
  const inX = w / 2 - 80;
  const y0 = yFoot[1];
  const y1 = yHead[0];
  const lowTop = 250;
  const uTop = h - 450;
  const deckTop = uTop - 200;
  dr.part("Bed Base", m.frame, [...box(-inX, y0, 100, inX, y1, lowTop), ...box(-inX, y0, deckTop - 80, inX, y1, deckTop)]);
  const mx = w / 2 - 90;
  dr.part("Mattress", "Paint White", [...box(-mx, y0 + 10, lowTop, mx, y1 - 10, lowTop + 200), ...box(-mx, y0 + 10, deckTop, mx, y1 - 10, uTop)]);
  // a guard rail along the open side of the top bunk, fixed to the posts
  dr.part("Guard Rail", m.frame, box(w / 2 - 70, y0, uTop + 100, w / 2 - 50, y1, uTop + 140));
  // a ladder at the foot, standing free beside the bed
  for (const sx of [-1, 1]) dr.part("Ladder", m.frame, box(sx * 150 - 20, -d, 0, sx * 150 + 20, -d + 24, 1020));
  for (const z of [250, 500, 750, 1000]) dr.part("Ladder", m.frame, box(-130, -d, z - 12, 130, -d + 24, z + 12));

  dr.plan.push(planPoly(rectRing(-w / 2, -d + 60, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
  for (const sx of [-1, 1]) for (const [a, b] of [yHead, yFoot]) dr.plan.push(planPoly(rectRing(sx * px - 40, a, sx * px + 40, b), true, { weight: 0.35, fill: tint(m.frame), opacity: 0.6 }));
  dr.plan.push(planPoly(rectRing(-170, -d, 170, -d + 24), true, { weight: 0.18 }));
}

/** An upholstered sofa or armchair: `n` seat cushions and as many back cushions. */
function sofa(dr: Drawing, m: Mats, w: number, d: number, h: number, n: number): void {
  const ARM = 180;
  const BACK = 200;
  const base0 = 100;
  const base1 = 330;
  const seat = 430;
  const armTop = h - 180;
  const backTop = h - 70;
  for (const sx of [-1, 1]) for (const y of [-60, -d + 60]) {
    const x = sx * (w / 2 - 60);
    dr.part("Leg", m.frame, box(x - 25, y - 25, 0, x + 25, y + 25, base0));
  }
  dr.part("Base", m.fabric, box(-w / 2, -d, base0, w / 2, 0, base1));
  dr.part("Arm", m.fabric, [...box(-w / 2, -d, base1, -w / 2 + ARM, 0, armTop), ...box(w / 2 - ARM, -d, base1, w / 2, 0, armTop)]);
  dr.part("Back", m.fabric, box(-w / 2 + ARM, -BACK, base1, w / 2 - ARM, 0, h));
  const gap = n > 1 ? 4 : 0;
  const cw = (w - 2 * ARM - gap * (n - 1)) / n;
  const cushions = Array.from({ length: n }, (_, i) => {
    const a = -w / 2 + ARM + i * (cw + gap);
    return [a, a + cw] as const;
  });
  dr.part("Seat Cushion", m.fabric, cushions.flatMap(([a, b]) => box(a, -d, base1, b, -BACK, seat)));
  dr.part("Back Cushion", m.fabric, cushions.flatMap(([a, b]) => box(a, -BACK - 150, seat, b, -BACK, backTop)));

  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.fabric), opacity: 0.15 }));
  for (const sx of [-1, 1]) dr.plan.push(planLine(pt(sx * (w / 2 - ARM), -d), pt(sx * (w / 2 - ARM), 0), { weight: 0.13 }));
  dr.plan.push(planLine(pt(-(w / 2 - ARM), -BACK), pt(w / 2 - ARM, -BACK), { weight: 0.13 }));
  for (const [a] of cushions.slice(1)) dr.plan.push(planLine(pt(a - gap / 2, -d), pt(a - gap / 2, -BACK), { weight: 0.13 }));
}

/** An L of two runs and a corner: the main run along the back, its return coming forward on the right. */
function cornerSofa(dr: Drawing, m: Mats, W: number, D: number, H: number): void {
  const M = 900;
  const A = 200;
  const R = 180;
  const base0 = 100;
  const base1 = 330;
  const seat = 430;
  const arm = H - 180;
  const backTop = H - 70;
  const xL = -W / 2;
  const xR = W / 2;
  const xI = W / 2 - M;
  const xe = xR - A;
  const mid = (xL + R + xe) / 2;
  for (const [x, y] of [[xL + 60, -60], [xL + 60, -M + 60], [xR - 60, -60], [xR - 60, -D + 60], [xI + 60, -D + 60]] as const) {
    dr.part("Leg", m.frame, box(x - 25, y - 25, 0, x + 25, y + 25, base0));
  }
  dr.part("Base", m.fabric, [...box(xL, -M, base0, xI, 0, base1), ...box(xI, -M, base0, xR, 0, base1), ...box(xI, -D, base0, xR, -M, base1)]);
  dr.part("Back", m.fabric, [...box(xL + R, -A, base1, xe, 0, H), ...box(xe, -D, base1, xR, 0, H)]);
  dr.part("Arm", m.fabric, [...box(xL, -M, base1, xL + R, 0, arm), ...box(xI, -D + R, base1, xI + R, -M, arm), ...box(xI, -D, base1, xe, -D + R, arm)]);
  const runs: [number, number][] = [[xL + R, mid - 2], [mid + 2, xe]];
  dr.part("Seat Cushion", m.fabric, [...runs.flatMap(([a, b]) => box(a, -M, base1, b, -A, seat)), ...box(xI + R, -D + R, base1, xe, -M, seat)]);
  dr.part("Back Cushion", m.fabric, [...runs.flatMap(([a, b]) => box(a, -A - 150, seat, b, -A, backTop)), ...box(xe - 150, -D + R, seat, xe, -A - 150, backTop)]);

  const L = (a: Pt, b: Pt): void => {
    dr.plan.push(planLine(a, b, { weight: 0.13 }));
  };
  dr.plan.push(planPoly([pt(xL, 0), pt(xR, 0), pt(xR, -D), pt(xI, -D), pt(xI, -M), pt(xL, -M)], true, { weight: 0.18, fill: tint(m.fabric), opacity: 0.15 }));
  L(pt(xL + R, -M), pt(xL + R, 0));
  L(pt(xL + R, -A), pt(xe, -A));
  L(pt(xe, 0), pt(xe, -D));
  L(pt(xI + R, -D + R), pt(xI + R, -M));
  L(pt(xI + R, -D + R), pt(xe, -D + R));
  L(pt(xI + R, -M), pt(xe, -M));
  L(pt(mid, -M), pt(mid, -A));
}

/** A table's top (30 thick, its top at h) on four legs set in 60 mm from its edges, centred on the origin. */
function table(dr: Drawing, m: Mats, w: number, d: number, h: number, leg: number): void {
  dr.part("Table Top", m.frame, box(-w / 2, -d / 2, h - 30, w / 2, d / 2, h));
  const cx = w / 2 - 60 - leg / 2;
  const cy = d / 2 - 60 - leg / 2;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) dr.part("Table Leg", m.frame, box(sx * cx - leg / 2, sy * cy - leg / 2, 0, sx * cx + leg / 2, sy * cy + leg / 2, h - 30));
  dr.plan.push(planPoly(rectRing(-w / 2, -d / 2, w / 2, d / 2), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
}

/** Chairs tucked round a rectangular table: an even number along the long sides, and the rest at the ends. */
function diningChairs(dr: Drawing, m: Mats, w: number, d: number, seats: number): void {
  const { perSide, head, tail } = seatCounts(seats);
  const spread = (len: number, n: number): number[] => Array.from({ length: n }, (_, i) => -len / 2 + (len * (i + 0.5)) / n);
  for (const x of spread(w, perSide)) {
    chairAt(dr, m, pt(x, d / 2 - TUCK), pt(0, -1));
    chairAt(dr, m, pt(x, -d / 2 + TUCK), pt(0, 1));
  }
  for (const y of spread(d, head)) chairAt(dr, m, pt(-w / 2 + TUCK, y), pt(1, 0));
  for (const y of spread(d, tail)) chairAt(dr, m, pt(w / 2 - TUCK, y), pt(-1, 0));
}

/** A round table's chairs, evenly round it, each facing the centre. */
function roundChairs(dr: Drawing, m: Mats, dia: number, seats: number): void {
  const rf = dia / 2 - TUCK;
  for (let k = 0; k < seats; k++) {
    const a = (2 * Math.PI * k) / seats;
    const u = pt(Math.cos(a), Math.sin(a));
    chairAt(dr, m, scale(u, rf), scale(u, -1));
  }
}

function roundTable(dr: Drawing, m: Mats, dia: number, h: number): void {
  const R = dia / 2;
  dr.part("Table Top", m.frame, cylinder(pt(0, 0), R, h - 30, h, 48));
  dr.part("Pedestal", m.frame, cylinder(pt(0, 0), 60, 30, h - 30, 24));
  dr.part("Foot", m.frame, cylinder(pt(0, 0), R / 2, 0, 30, 36));
  dr.plan.push(planPoly(circleRing(pt(0, 0), R, 48), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
}

function desk(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  const T = WALL;
  dr.part("Desk Top", m.frame, box(-w / 2, -d, h - 30, w / 2, 0, h));
  dr.part("Side Panel", m.frame, [...box(-w / 2, -d, 0, -w / 2 + T, 0, h - 30), ...box(w / 2 - T, -d, 0, w / 2, 0, h - 30)]);
  dr.part("Modesty Panel", m.frame, box(-w / 2 + T, -60, 150, w / 2 - T, -42, h - 30));
  // a drawer unit under the right side, with three drawers
  const px0 = w / 2 - T - 400;
  const px1 = w / 2 - T;
  dr.part("Drawer Unit", m.frame, box(px0, -d + 58, 0, px1, -60, h - 30));
  const f = (h - 42) / 3;
  for (let i = 0; i < 3; i++) {
    const z0 = 3 + i * (f + 3);
    dr.part("Drawer Front", m.frame, box(px0 + 2, -d + 40, z0, px1 - 2, -d + 58, z0 + f));
    knob(dr, m, (px0 + px1) / 2, z0 + f / 2, -d + 40);
  }
  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
}

function wardrobe(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  const T = WALL;
  const C = -d + 16; // the carcass's front
  const F = -d + FRONT_IN; // the doors' front
  dr.part("Side", m.frame, [...box(-w / 2, C, 0, -w / 2 + T, 0, h), ...box(w / 2 - T, C, 0, w / 2, 0, h)]);
  dr.part("Plinth", m.frame, box(-w / 2 + T, C + 50, 0, w / 2 - T, 0, 100));
  dr.part("Bottom", m.frame, box(-w / 2 + T, C, 100, w / 2 - T, -6, 118));
  dr.part("Top", m.frame, box(-w / 2 + T, C, h - T, w / 2 - T, 0, h));
  dr.part("Back", m.frame, box(-w / 2 + T, -6, 118, w / 2 - T, 0, h - T));
  // two doors, 2 mm proud of the carcass, 3 mm apart
  const z0 = 119.5;
  const z1 = h - T - 1.5;
  dr.part("Door", m.frame, [...box(-w / 2 + T + 1.5, F, z0, -1.5, F + 18, z1), ...box(1.5, F, z0, w / 2 - T - 1.5, F + 18, z1)]);
  handle(dr, m, -45, F, h / 2 - 100, h / 2 + 100);
  handle(dr, m, 45, F, h / 2 - 100, h / 2 + 100);
  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
  dr.plan.push(planLine(pt(-w / 2, -d), pt(w / 2, 0), { weight: 0.13 }));
  dr.plan.push(planLine(pt(-w / 2, 0), pt(w / 2, -d), { weight: 0.13 }));
}

function chest(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  const T = WALL;
  const C = -d + 16;
  const F = -d + FRONT_IN;
  dr.part("Side", m.frame, [...box(-w / 2, C, 0, -w / 2 + T, 0, h), ...box(w / 2 - T, C, 0, w / 2, 0, h)]);
  dr.part("Top", m.frame, box(-w / 2 + T, C, h - T, w / 2 - T, 0, h));
  dr.part("Base Board", m.frame, box(-w / 2 + T, C, 0, w / 2 - T, 0, T));
  dr.part("Back", m.frame, box(-w / 2 + T, -6, T, w / 2 - T, 0, h - T));
  const f = (h - 36 - 5 * 3) / 4;
  for (let i = 0; i < 4; i++) {
    const z0 = T + 3 + i * (f + 3);
    dr.part("Drawer Front", m.frame, box(-w / 2 + T + 1.5, F, z0, w / 2 - T - 1.5, F + 18, z0 + f));
    knob(dr, m, 0, z0 + f / 2, F);
  }
  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
}

function bookcase(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  const T = WALL;
  dr.part("Side", m.frame, [...box(-w / 2, -d, 0, -w / 2 + T, 0, h), ...box(w / 2 - T, -d, 0, w / 2, 0, h)]);
  dr.part("Top", m.frame, box(-w / 2 + T, -d, h - T, w / 2 - T, 0, h));
  dr.part("Bottom", m.frame, box(-w / 2 + T, -d, 0, w / 2 - T, 0, T));
  dr.part("Back", m.frame, box(-w / 2 + T, -6, T, w / 2 - T, 0, h - T));
  const inner = h - 2 * T;
  const shelves = Array.from({ length: 4 }, (_, k) => {
    const z = T + ((k + 1) * inner) / 5;
    return box(-w / 2 + T, -d, z - 9, w / 2 - T, -6, z + 9);
  });
  dr.part("Shelf", m.frame, shelves.flat());
  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
  dr.plan.push(planLine(pt(-w / 2, -d), pt(w / 2, 0), { weight: 0.13 }));
  dr.plan.push(planLine(pt(-w / 2, 0), pt(w / 2, -d), { weight: 0.13 }));
}

/** The carcass of a low cabinet on four legs: sides, top, a base board and a back. */
function lowCarcass(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  const T = WALL;
  const C = -d + 16;
  carcassLegs(dr, m, w, d, 40, 60);
  dr.part("Side", m.frame, [...box(-w / 2, C, 60, -w / 2 + T, 0, h - T), ...box(w / 2 - T, C, 60, w / 2, 0, h - T)]);
  dr.part("Top", m.frame, box(-w / 2, C, h - T, w / 2, 0, h));
  dr.part("Base Board", m.frame, box(-w / 2 + T, C, 60, w / 2 - T, -6, 78));
  dr.part("Back", m.frame, box(-w / 2 + T, -6, 78, w / 2 - T, 0, h - T));
}

function bedside(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  lowCarcass(dr, m, w, d, h);
  const z0 = 81;
  const z1 = h - WALL - 3;
  const F = -d + FRONT_IN;
  dr.part("Drawer Front", m.frame, box(-w / 2 + WALL + 1.5, F, z0, w / 2 - WALL - 1.5, F + 18, z1));
  knob(dr, m, 0, (z0 + z1) / 2, F);
  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
}

function tvUnit(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  const T = WALL;
  lowCarcass(dr, m, w, d, h);
  const z0 = 81;
  const z1 = h - T - 3;
  const F = -d + FRONT_IN;
  dr.part("Door", m.frame, [...box(-w / 2 + T + 1.5, F, z0, -1.5, F + 18, z1), ...box(1.5, F, z0, w / 2 - T - 1.5, F + 18, z1)]);
  knob(dr, m, -40, (z0 + z1) / 2, F);
  knob(dr, m, 40, (z0 + z1) / 2, F);
  // a thin TV on a small foot, black, near the middle of the unit
  const tvW = Math.min(1250, 0.8 * w);
  const yc = -d / 2;
  dr.part("TV Foot", "Painted Timber Black", box(-150, yc - 60, h, 150, yc + 60, h + 20));
  dr.part("TV Screen", "Painted Timber Black", box(-tvW / 2, yc - 15, h + 20, tvW / 2, yc + 15, h + 740));
  dr.plan.push(planPoly(rectRing(-w / 2, -d, w / 2, 0), true, { weight: 0.18, fill: tint(m.frame), opacity: 0.15 }));
  dr.plan.push(planPoly(rectRing(-tvW / 2, yc - 15, tvW / 2, yc + 15), true, { weight: 0.18 }));
}

function rug(dr: Drawing, m: Mats, w: number, d: number, h: number): void {
  dr.part("Rug", m.fabric, box(-w / 2, -d / 2, 0, w / 2, d / 2, h));
  dr.plan.push(planPoly(rectRing(-w / 2, -d / 2, w / 2, d / 2), true, { weight: 0.18, fill: tint(m.fabric), opacity: 0.15 }));
  dr.plan.push(planPoly(rectRing(-w / 2 + 100, -d / 2 + 100, w / 2 - 100, d / 2 - 100), true, { weight: 0.13 }));
}

export const furniture: BuildingKind = {
  name: "Rodeo Furniture",
  label: "Furniture",
  blurb: "A bed, sofa, table and chairs, desk, storage, TV unit or rug, drawn in plan and in 3D",
  place: "point",
  fields: [
    choice("Type", "Type", "Double Bed", TYPES),
    length("Width", "Width", 0, { group: "Size" }),
    length("Depth", "Depth", 0, { group: "Size", when: (v) => v.text("Type") !== ROUND }),
    length("Height", "Height", 0, { group: "Size" }),
    integer("Seats", "Seats", 6, { min: 2, max: 12, group: "Size", when: (v) => CHAIR_TYPES.includes(v.text("Type")) }),
    material("FrameMat", "Frame Material", "Oak", { group: "Materials" }),
    material("FabricMat", "Fabric Material", "Carpet Grey", { group: "Materials" }),
    material("HandleMat", "Handle Material", "Stainless Steel", { group: "Materials" }),
    text("Mark", "Mark"),
    info("Size", "Size", { group: "Size" }),
  ],
  follow(v, changed): Record<string, RecordValue> {
    // a new Type takes its usual sizes, and its usual number of seats where it has chairs
    if (!changed.includes("Type")) return {};
    const t = v.text("Type");
    const out: Record<string, RecordValue> = { Width: 0, Depth: 0, Height: 0 };
    if (USUAL_SEATS[t] !== undefined) out.Seats = USUAL_SEATS[t];
    return out;
  },
  problem(v): string | null {
    const t = v.text("Type");
    const typed: [string, number][] = [["Width", v.num("Width")], ["Depth", v.num("Depth")], ["Height", v.num("Height")]];
    for (const [label, x] of typed) {
      if (label === "Depth" && t === ROUND) continue;
      if (label === "Height" && t === "Rug") continue;
      if (x > 0 && x < 100) return `${label} is under 100 mm: leave it at 0 for the usual size.`;
    }
    const { w, d, h } = sizeOf(v);
    if (CHAIR_TYPES.includes(t)) {
      const s = v.num("Seats");
      if (!(s >= 2 && s <= 12)) return "Seats is from 2 to 12.";
      if (t === ROUND) {
        const max = roundMax(w);
        if (s > max) return `A round table ${Math.round(w)} mm across takes at most ${max} chairs.`;
      } else {
        const { perSide, head } = seatCounts(s);
        if (w < CHAIR_W * perSide) return "The table is too short for that many chairs along its sides.";
        if (d < CHAIR_W * head) return "The table is too narrow for that many chairs at its ends.";
      }
    }
    if (t === "Sofa" || t === "Armchair") {
      if (w - 360 < 200) return "The sofa is too narrow for its arms.";
      if (d - 200 < 300) return "The sofa is too shallow for its back.";
    }
    if (t === "Corner Sofa") {
      if (w < 1800) return "A corner sofa is at least 1800 mm wide.";
      if (d < 1500) return "A corner sofa's return is at least 600 mm long: make it at least 1500 mm deep.";
    }
    if (t === "Bunk Bed" && h < 1200) return "A bunk bed is at least 1200 mm high.";
    if (t.includes("Bed") && h < 250) return "A bed's mattress top is at least 250 mm up.";
    return null;
  },
  build(v, ctx): Built {
    const t = v.text("Type");
    const { w, d, h } = sizeOf(v);
    const m: Mats = { frame: v.text("FrameMat"), fabric: v.text("FabricMat"), handle: v.text("HandleMat") };
    const dr = new Drawing();
    let centred = false;
    switch (t) {
      case "Double Bed":
        bed(dr, m, w, d, h, 2);
        break;
      case "Single Bed":
        bed(dr, m, w, d, h, 1);
        break;
      case "Bunk Bed":
        bunk(dr, m, w, d, h);
        break;
      case "Sofa":
        sofa(dr, m, w, d, h, 3);
        break;
      case "Armchair":
        sofa(dr, m, w, d, h, 1);
        break;
      case "Corner Sofa":
        cornerSofa(dr, m, w, d, h);
        break;
      case "Dining Table":
        centred = true;
        table(dr, m, w, d, h, 60);
        break;
      case "Dining Table and Chairs":
        centred = true;
        table(dr, m, w, d, h, 60);
        diningChairs(dr, m, w, d, v.num("Seats"));
        break;
      case ROUND:
        centred = true;
        roundTable(dr, m, w, h);
        roundChairs(dr, m, w, v.num("Seats"));
        break;
      case "Coffee Table":
        centred = true;
        table(dr, m, w, d, h, 50);
        break;
      case "Desk":
        desk(dr, m, w, d, h);
        break;
      case "Desk and Chair":
        desk(dr, m, w, d, h);
        chairAt(dr, m, pt(0, -d + 150), pt(0, 1));
        break;
      case "Chair":
        dr.place(chairDrawing(m, w, d, h), 0, pt(0, 0));
        break;
      case "Wardrobe":
        wardrobe(dr, m, w, d, h);
        break;
      case "Chest of Drawers":
        chest(dr, m, w, d, h);
        break;
      case "Bookcase":
        bookcase(dr, m, w, d, h);
        break;
      case "Bedside Table":
        bedside(dr, m, w, d, h);
        break;
      case "TV Unit":
        tvUnit(dr, m, w, d, h);
        break;
      case "Rug":
        centred = true;
        rug(dr, m, w, d, h);
        break;
      default:
        bed(dr, m, w, d, h, 2);
    }
    const mark = v.text("Mark").trim();
    if (mark) dr.plan.push(planText(centred ? pt(0, 0) : pt(0, -d / 2), mark, 2.5 * ctx.scale));
    return {
      plan: dr.plan,
      solids: dr.solids(),
      data: { Size: `${ctx.len(w)} × ${ctx.len(d)} × ${ctx.len(h)}` },
    };
  },
};

registerBuilding(furniture);
