// A sanitary fixture's geometry from plain numbers and labels: the parts (the solids of one role and material) and the plan.
// The editor's sanitary kind (features/building/kinds/sanitary.ts) reads its Values, sets the size info and the problems;
// this file builds the rest. building.wasm's op 3601 (rust/src/sanitary.rs) gives the same values to the bit, one call per
// redraw, and the TypeScript below is what runs when the module is not in use or hands the fixture over.
//
// A fixture's origin is the middle of its back edge at the floor: the wall lies along the x axis behind it and the fixture
// comes forward toward -y. "left" says which end a bath's tap or a shower's fittings are at (mirrored for right).

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { box, cylinder, planArc, planPoly, planText, prism, pt, roundBar, type Face, type PlanItem, type SolidPart } from "./kit.ts";
import { wasm } from "./wasm.ts";

/** A type's usual [width, depth, height]: a WC's seat height, a basin's rim, a bath's depth. */
export const SANITARY_USUAL: Readonly<Record<string, readonly [number, number, number]>> = {
  WC: [380, 680, 400],
  "Wall-Hung WC": [360, 540, 420],
  Basin: [550, 440, 850],
  "Pedestal Basin": [550, 440, 850],
  "Vanity Unit": [800, 480, 850],
  Bath: [1700, 700, 550],
  "Freestanding Bath": [1700, 780, 600],
  "Shower Tray": [900, 900, 40],
  "Shower Enclosure": [900, 900, 2000],
  Bidet: [360, 560, 400],
  Urinal: [350, 330, 600],
};
export const SANITARY_TYPES = Object.keys(SANITARY_USUAL);
/** the types whose tap or fittings are at one end (the Handed setting) */
export const SANITARY_HANDED = ["Bath", "Freestanding Bath", "Shower Enclosure"];

const ENCLOSURE_TRAY = 40;
const WC_CISTERN_DEPTH = 180;
const URINAL_HUNG = 600;

/** The roles of the parts, in the order the module numbers them (a part's role is SANITARY_ROLES[code]). */
export const SANITARY_ROLES = [
  "Pan",
  "Rim",
  "Seat",
  "Ledge",
  "Cistern",
  "Flush Button",
  "Flush Plate",
  "Bowl",
  "Bracket",
  "Pedestal",
  "Tap",
  "Plinth",
  "Carcass",
  "Door",
  "Top",
  "Basin Rim",
  "Floor",
  "Wall",
  "Tray",
  "Waste",
  "Glass",
  "Riser Rail",
  "Shower Arm",
  "Shower Head",
  "Back Plate",
  "Flush Pipe",
] as const;

/** The fixed material of a part that is always painted timber, and the material codes: 0 the body, 1 the fittings, 2 the glass, 3 this. */
const MAT_FIXED = "Painted Timber White";

/** The settings the geometry reads: the Type, the sizes (0 for the usual one), the handedness and the three materials, the mark and the scale. */
export interface SanitaryInput {
  readonly type: string;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  /** true unless the Handed setting is Right */
  readonly left: boolean;
  readonly body: string;
  readonly fit: string;
  readonly glass: string;
  readonly mark: string;
  readonly scale: number;
}

export interface SanitaryGeometry {
  readonly plan: PlanItem[];
  readonly solids: SolidPart[];
}

/** The sizes the fixture is built to: a size left at 0 is the usual one for its Type (the Type's usual, WC's for a Type unknown). */
export function sanitarySizes(type: string, width: number, depth: number, height: number): { w: number; d: number; h: number } {
  const usual = SANITARY_USUAL[type] ?? SANITARY_USUAL.WC;
  return { w: width || usual[0], d: depth || usual[1], h: height || usual[2] };
}

/** A part as the geometry builds it: its role, its material code (0 body, 1 fittings, 2 glass, 3 painted timber) and its faces. */
interface Part {
  readonly role: number;
  readonly mat: number;
  readonly faces: Face[];
}
/** A plan item before its words are set: a polygon (op 0) or a circle (op 2). */
type PlanOp = { readonly op: 0; readonly pts: Pt[]; readonly closed: boolean; readonly weight: number } | { readonly op: 2; readonly center: Pt; readonly radius: number; readonly weight: number };

/** An ellipse as a polygon of `n` points, counter-clockwise, its centre (cx, cy). */
function ellipse(cx: number, cy: number, rx: number, ry: number, n = 40): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return pt(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  });
}

/** The solid between two rings of the same number of corners, one at each height: a loft. */
function loft(a: readonly Pt[], b: readonly Pt[], z0: number, z1: number): Face[] {
  const faces: Face[] = [];
  const n = a.length;
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n;
    faces.push([a[k].x, a[k].y, z0, a[m].x, a[m].y, z0, b[m].x, b[m].y, z1, b[k].x, b[k].y, z1]);
  }
  faces.push(b.flatMap((p) => [p.x, p.y, z1]), [...a].reverse().flatMap((p) => [p.x, p.y, z0]));
  return faces;
}

/** One stage of a bowl: an oval of half-sizes rx and ry, centred at cy, at height z. */
interface Stage {
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly cy: number;
}

/** The front half of an ellipse: a flat back on the line y = backY, bulging out toward -y by ry. */
function halfEllipse(cx: number, backY: number, rx: number, ry: number, n = 24): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = Math.PI + (Math.PI * i) / n;
    return pt(cx + rx * Math.cos(a), backY + ry * Math.sin(a));
  });
}

/** Lofts through rings given as [z, ring] pairs, each ring the same number of corners. */
function lofted(stages: readonly (readonly [number, readonly Pt[]])[]): Face[] {
  const out: Face[] = [];
  for (let i = 0; i + 1 < stages.length; i++) {
    const [[z0, a], [z1, b]] = [stages[i], stages[i + 1]];
    out.push(...loft(a, b, z0, z1));
  }
  return out;
}

/** A bowl or a pedestal: stacked ovals, each stage a loft into the next. */
function stacked(stages: readonly Stage[], cx = 0): Face[] {
  const out: Face[] = [];
  for (let i = 0; i + 1 < stages.length; i++) {
    const [a, b] = [stages[i], stages[i + 1]];
    out.push(...loft(ellipse(cx, a.cy, a.rx, a.ry), ellipse(cx, b.cy, b.rx, b.ry), a.z, b.z));
  }
  return out;
}

/** The parts and plan operations of a fixture, built in TypeScript (the module's op 3601 gives the same, to the bit). */
function partsTs(i: SanitaryInput, W: number, D: number, H: number): { parts: Part[]; plan: PlanOp[] } {
  const type = i.type;
  const left = i.left;
  /** a position across the fixture, mirrored for right-handed */
  const sx = (x: number): number => (left ? x : -x);
  /** a box given by its x range in the left frame, mirrored for right-handed */
  const bx = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Face[] =>
    box(Math.min(sx(x0), sx(x1)), y0, z0, Math.max(sx(x0), sx(x1)), y1, z1);
  const parts: Part[] = [];
  const add = (role: string, mat: number, faces: Face[]): void => {
    if (faces.length) parts.push({ role: SANITARY_ROLES.indexOf(role as (typeof SANITARY_ROLES)[number]), mat, faces });
  };
  const plan: PlanOp[] = [];
  const poly = (points: readonly Pt[], closed: boolean, weight: number): void => {
    plan.push({ op: 0, pts: [...points], closed, weight });
  };
  const outline = (points: readonly Pt[], weight = 0.18): void => poly(points, true, weight);
  const circle = (center: Pt, radius: number, weight: number): void => {
    plan.push({ op: 2, center, radius, weight });
  };
  const tapPlan = (p: Pt, r: number): void => circle(p, r, 0.18);
  const BODY = 0;
  const FIT = 1;
  const GLASS = 2;
  const FIXED = 3;

  switch (type) {
    case "WC": {
      // an oval pan on a foot narrower than the bowl, its top open: a rim round a bowl 120 deep, a seat
      // ring on the rim, and a cistern on a ledge behind the bowl
      const bowlRy = (D - WC_CISTERN_DEPTH - 20) / 2;
      const bowlRx = W / 2 - 10;
      const cy = -D + bowlRy;
      const outer = ellipse(0, cy, bowlRx, bowlRy);
      const inner = ellipse(0, cy, bowlRx - 45, bowlRy - 45);
      const floor = H - 120;
      add("Pan", BODY, lofted([
        [0, ellipse(0, cy, 110, 150)],
        [120, ellipse(0, cy, 125, 170)],
        [floor * 0.7, ellipse(0, cy, 160, 215)],
        [floor, outer],
      ]));
      add("Rim", BODY, prism(outer, floor, H, [inner]));
      add("Seat", BODY, prism(outer, H, H + 20, [inner]));
      add("Ledge", BODY, box(-W / 2, -WC_CISTERN_DEPTH, 0, W / 2, 0, H));
      add("Cistern", BODY, box(-W / 2, -WC_CISTERN_DEPTH, H, W / 2, 0, H + 380));
      add("Flush Button", FIT, cylinder(pt(0, -WC_CISTERN_DEPTH / 2), 25, H + 380, H + 390, 24));
      outline(outer);
      poly(inner, true, 0.13);
      outline([pt(-W / 2, -WC_CISTERN_DEPTH), pt(W / 2, -WC_CISTERN_DEPTH), pt(W / 2, 0), pt(-W / 2, 0)]);
      break;
    }
    case "Wall-Hung WC": {
      // a pan hung from the wall by its back: no foot, its underside tapers to a small flat 120 up, the
      // same rim and seat as the WC, and a flush plate on the wall above it
      const ryT = D / 2;
      const rxT = W / 2;
      const cy = -ryT;
      const floor = H - 120;
      const outer = ellipse(0, cy, rxT, ryT);
      const inner = ellipse(0, cy, rxT - 45, ryT - 45);
      add("Pan", BODY, lofted([
        [120, ellipse(0, -110, 80, 110)],
        [200, ellipse(0, -180, 150, 180)],
        [floor, outer],
      ]));
      add("Rim", BODY, prism(outer, floor, H, [inner]));
      add("Seat", BODY, prism(outer, H, H + 20, [inner]));
      add("Flush Plate", FIT, box(-125, -15, 920, 125, 0, 1080));
      outline(outer);
      poly(inner, true, 0.13);
      break;
    }
    case "Basin":
    case "Pedestal Basin": {
      // a bowl set in a rim on the wall (a basin) or on a pedestal, with a tap at the back
      const cy = -D / 2;
      const rxR = W / 2;
      const ryR = D / 2;
      const holeRx = W / 2 - 40;
      const holeRy = D / 2 - 35;
      // a cup 100 deep, its walls 40 thick, on a body of stacked ovals that flares out under it
      const cupFloor = H - 100;
      add("Bowl", BODY, stacked([{ z: cupFloor - 50, rx: 170, ry: 130, cy }, { z: cupFloor - 30, rx: 240, ry: 190, cy }, { z: cupFloor, rx: rxR, ry: ryR, cy }]));
      add("Rim", BODY, prism(ellipse(0, cy, rxR, ryR), cupFloor, H, [ellipse(0, cy, holeRx, holeRy)]));
      if (type === "Basin") {
        // two wall brackets under the body, from the wall to inside its footprint
        add("Bracket", FIT, [...box(-120, -150, cupFloor - 110, -40, 0, cupFloor - 50), ...box(40, -150, cupFloor - 110, 120, 0, cupFloor - 50)]);
      } else {
        add("Pedestal", BODY, stacked([{ z: 0, rx: 110, ry: 95, cy }, { z: cupFloor - 50, rx: 110, ry: 95, cy }]));
      }
      add("Tap", FIT, [...roundBar([[0, -15, H], [0, -15, H + 150]], 14, 12), ...roundBar([[0, -15, H + 150], [0, -110, H + 150]], 10, 12)]);
      outline(ellipse(0, cy, rxR, ryR));
      poly(ellipse(0, cy, holeRx, holeRy), true, 0.13);
      tapPlan(pt(0, -15), 14);
      break;
    }
    case "Vanity Unit": {
      // a carcass with two doors and a plinth, a top slab, and a basin let into the top
      const cy = -D * 0.42;
      const outerRx = W * 0.275;
      const outerRy = D * 0.354;
      add("Plinth", FIXED, box(-W / 2 + 20, -D + 60, 0, W / 2 - 20, -40, 100));
      add("Carcass", FIXED, box(-W / 2 + 10, -D + 36, 100, W / 2 - 10, 0, 790));
      add("Door", FIXED, [...box(-W / 2 + 11.5, -D + 18, 102, -1.5, -D + 36, 788), ...box(1.5, -D + 18, 102, W / 2 - 11.5, -D + 36, 788)]);
      add("Top", BODY, box(-W / 2, -D, 790, W / 2, 0, 830));
      add("Basin Rim", BODY, prism(ellipse(0, cy, outerRx, outerRy), 830, 850, [ellipse(0, cy, W * 0.225, D * 0.27)]));
      add("Tap", FIT, [...roundBar([[0, -15, 830], [0, -15, 980]], 12, 12), ...roundBar([[0, -15, 980], [0, -110, 980]], 9, 12)]);
      outline([pt(-W / 2, -D), pt(W / 2, -D), pt(W / 2, 0), pt(-W / 2, 0)]);
      poly(ellipse(0, cy, outerRx, outerRy), true, 0.13);
      tapPlan(pt(0, -15), 12);
      break;
    }
    case "Bath": {
      // a box with its well set down: five boxes, a floor and four walls 20 mm thick (the rim)
      const tx = sx(-W / 2 + 120);
      add("Floor", BODY, box(-W / 2, -D, 0, W / 2, 0, 120));
      add("Wall", BODY, [
        ...box(-W / 2, -D, 120, -W / 2 + 20, 0, H),
        ...box(W / 2 - 20, -D, 120, W / 2, 0, H),
        ...box(-W / 2 + 20, -20, 120, W / 2 - 20, 0, H),
        ...box(-W / 2 + 20, -D, 120, W / 2 - 20, -D + 20, H),
      ]);
      // the tap stands on the back wall's rim, its column inside the wall so it doesn't stick out behind
      add("Tap", FIT, [...roundBar([[tx, -14, H], [tx, -14, H + 160]], 14, 12), ...roundBar([[tx, -14, H + 160], [tx, -110, H + 160]], 10, 12)]);
      outline([pt(-W / 2, -D), pt(W / 2, -D), pt(W / 2, 0), pt(-W / 2, 0)]);
      outline([pt(-W / 2 + 20, -D + 20), pt(W / 2 - 20, -D + 20), pt(W / 2 - 20, -20), pt(-W / 2 + 20, -20)], 0.13);
      tapPlan(pt(tx, -14), 14);
      break;
    }
    case "Freestanding Bath": {
      // an oval shell with a 20 mm wall on a plinth, its tap on the rim at one end
      const cy = -D / 2;
      const outer = ellipse(0, cy, W / 2, D / 2, 48);
      const inner = ellipse(0, cy, W / 2 - 20, D / 2 - 20, 48);
      const tx = sx(-(W / 2 - 10));
      add("Plinth", BODY, prism(ellipse(0, cy, W / 2 - 30, D / 2 - 30, 48), 0, 60));
      add("Floor", BODY, prism(outer, 60, 180));
      add("Wall", BODY, prism(outer, 180, H, [inner]));
      // the spout reaches in toward the middle of the bath
      const spoutX = tx - Math.sign(tx) * 170;
      add("Tap", FIT, [...roundBar([[tx, cy, H], [tx, cy, H + 150]], 9, 12), ...roundBar([[tx, cy, H + 150], [spoutX, cy, H + 150]], 9, 12)]);
      outline(outer);
      poly(inner, true, 0.13);
      circle(pt(tx, cy), 9, 0.18);
      break;
    }
    case "Shower Tray": {
      const tray = H;
      add("Tray", BODY, box(-W / 2, -D, 0, W / 2, 0, tray));
      add("Waste", FIT, cylinder(pt(0, -D / 2), 35, tray, tray + 3, 24));
      outline([pt(-W / 2, -D), pt(W / 2, -D), pt(W / 2, 0), pt(-W / 2, 0)]);
      outline([pt(-W / 2 + 40, -D + 40), pt(W / 2 - 40, -D + 40), pt(W / 2 - 40, -40), pt(-W / 2 + 40, -40)], 0.13);
      circle(pt(0, -D / 2), 35, 0.18);
      break;
    }
    case "Shower Enclosure": {
      // a tray, 10 mm glass on the two open sides (a fixed panel and a door gap at the front, glass
      // along the far side), 2000 high above the tray, with a riser rail and shower head at the other end
      const top = ENCLOSURE_TRAY + H;
      add("Tray", BODY, box(-W / 2, -D, 0, W / 2, 0, ENCLOSURE_TRAY));
      add("Glass", GLASS, [...bx(W / 2 - 10, -D, ENCLOSURE_TRAY, W / 2, 0, top), ...bx(-W / 2, -D, ENCLOSURE_TRAY, -W / 2 + 200, -D + 10, top)]);
      // the riser at the corner, and an arm reaching into the tray to a head of 140 mm across
      const xr = sx(-W / 2 + 30);
      const hx = sx(-W / 2 + 170);
      add("Riser Rail", FIT, roundBar([[xr, -30, ENCLOSURE_TRAY], [xr, -30, 1100]], 12, 12));
      add("Shower Arm", FIT, roundBar([[xr, -30, 1100], [hx, -140, 1100]], 10, 12));
      add("Shower Head", FIT, cylinder(pt(hx, -140), 70, 1080, 1090, 24));
      outline([pt(-W / 2, -D), pt(W / 2, -D), pt(W / 2, 0), pt(-W / 2, 0)]);
      poly([pt(sx(W / 2 - 5), -D), pt(sx(W / 2 - 5), 0)], false, 0.18);
      poly([pt(Math.min(sx(-W / 2), sx(-W / 2 + 200)), -D + 5), pt(Math.max(sx(-W / 2), sx(-W / 2 + 200)), -D + 5)], false, 0.18);
      poly([pt(sx(-W / 2 + 200), -D + 5), pt(sx(W / 2 - 10), -D + 5)], false, 0.13);
      tapPlan(pt(xr, -30), 12);
      circle(pt(hx, -140), 70, 0.13);
      break;
    }
    case "Bidet": {
      // an oval pan on a foot narrower than the bowl, its back on the wall: a flat 60 mm rim, the bowl
      // open inside it, and a mixer tap on the rim at the back
      const ry = D / 2;
      const rx = W / 2;
      const cy = -ry;
      const floor = H - 80;
      const outer = ellipse(0, cy, rx, ry);
      add("Bowl", BODY, lofted([
        [0, ellipse(0, cy, 110, 150)],
        [120, ellipse(0, cy, 125, 170)],
        [200, ellipse(0, cy, 160, 215)],
        [floor, outer],
      ]));
      add("Rim", BODY, prism(outer, floor, H, [ellipse(0, cy, rx - 60, ry - 60)]));
      add("Tap", FIT, [...roundBar([[0, -20, H], [0, -20, H + 80]], 12, 12), ...roundBar([[0, -20, H + 80], [0, -110, H + 80]], 9, 12)]);
      outline(outer);
      poly(ellipse(0, cy, rx - 60, ry - 60), true, 0.13);
      tapPlan(pt(0, -20), 12);
      break;
    }
    case "Urinal": {
      // a half-oval bowl hung from a back plate on the wall: its bottom third bulges, its top 120 is a rim
      // with the basin open inside it, and a flush pipe rises from the back plate
      const top = URINAL_HUNG + H;
      const depth = D - 30;
      const outer = halfEllipse(0, -30, W / 2, depth);
      const inner = halfEllipse(0, -70, W / 2 - 40, depth - 80);
      add("Back Plate", BODY, box(-W / 2, -30, URINAL_HUNG, W / 2, 0, top));
      add("Bowl", BODY, lofted([
        [URINAL_HUNG, halfEllipse(0, -30, 100, 150)],
        [URINAL_HUNG + 160, outer],
        [top - 120, outer],
      ]));
      add("Rim", BODY, prism(outer, top - 120, top, [inner]));
      add("Flush Pipe", FIT, roundBar([[0, -15, top], [0, -15, top + 150]], 10, 12));
      outline([pt(-W / 2, -30), pt(W / 2, -30), pt(W / 2, 0), pt(-W / 2, 0)]);
      outline(outer);
      poly(inner, true, 0.13);
      break;
    }
    default:
      break;
  }
  return { parts, plan };
}

/** The fixture's solids and plan with the mark's words, from its parts and plan operations and the material labels. */
function geometryOf(i: SanitaryInput, D: number, parts: readonly Part[], plan: readonly PlanOp[]): SanitaryGeometry {
  const mats = [i.body, i.fit, i.glass, MAT_FIXED];
  const solids: SolidPart[] = parts.map((p) => ({ role: SANITARY_ROLES[p.role], material: mats[p.mat], faces: p.faces }));
  const items: PlanItem[] = plan.map((o) => (o.op === 0 ? planPoly(o.pts, o.closed, { weight: o.weight }) : planArc(o.center, o.radius, 0, 360, { weight: o.weight })));
  // the mark's text is set after the fixture's own plan, at its middle depth
  const mark = i.mark.trim();
  if (mark) items.push(planText(pt(0, -D / 2), mark, 2.5 * i.scale));
  return { plan: items, solids };
}

/** The fixture's geometry, built in TypeScript. The module (op 3601) gives the same values to the bit. */
export function sanitaryGeometryTs(i: SanitaryInput): SanitaryGeometry {
  const { w, d, h } = sanitarySizes(i.type, i.width, i.depth, i.height);
  const { parts, plan } = partsTs(i, w, d, h);
  return geometryOf(i, d, parts, plan);
}

/** The numbers the module reads: the Type's index (-1 for one it does not build), the resolved width, depth and height, and handedness. */
export function sanitaryNumbers(i: SanitaryInput): Float64Array {
  const { w, d, h } = sanitarySizes(i.type, i.width, i.depth, i.height);
  return Float64Array.from([SANITARY_TYPES.indexOf(i.type), w, d, h, i.left ? 1 : 0]);
}

/** The module's answer (op 3601), as the wire gives it. */
interface WireSanitary {
  readonly parts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly WirePlanOp[];
}
interface WirePlanOp {
  readonly op: number;
  readonly pts: ArrayLike<number>;
  readonly closed?: boolean;
  readonly radius?: number;
  readonly weight: number;
}

/** The fixture's geometry from the module's answer. */
function sanitaryFromWire(w: WireSanitary, i: SanitaryInput): SanitaryGeometry {
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.faceLens);
  const parts: Part[] = [];
  let face = 0;
  let at = 0;
  for (let k = 0; k < w.parts.length; k += 3) {
    const faces: Face[] = [];
    for (let j = 0; j < w.parts[k + 2]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    parts.push({ role: w.parts[k], mat: w.parts[k + 1], faces });
  }
  const plan: PlanOp[] = w.plan.map((o) => {
    const a = Float64Array.from(o.pts);
    if (o.op === 0) {
      const pts: Pt[] = [];
      for (let k = 0; k < a.length; k += 2) pts.push({ x: a[k], y: a[k + 1] });
      return { op: 0, pts, closed: o.closed!, weight: o.weight };
    }
    return { op: 2, center: { x: a[0], y: a[1] }, radius: o.radius!, weight: o.weight };
  });
  const { d } = sanitarySizes(i.type, i.width, i.depth, i.height);
  return geometryOf(i, d, parts, plan);
}

/** A fixture's geometry: building.wasm's op 3601 when it is in use, else (or when it hands the fixture over) sanitaryGeometryTs. */
export function sanitaryGeometry(i: SanitaryInput): SanitaryGeometry {
  if (!wasm.inUse()) return sanitaryGeometryTs(i);
  const out = wasm.call(3601, [sanitaryNumbers(i)]);
  if (out === NO_WASM) return sanitaryGeometryTs(i);
  return sanitaryFromWire(out as WireSanitary, i);
}

/** The module's fixture, strictly: throws where the module would hand the fixture to the TypeScript (for the check). */
export function sanitaryGeometryWasm(i: SanitaryInput): SanitaryGeometry {
  return sanitaryFromWire(wasm.strict(3601, [sanitaryNumbers(i)]) as WireSanitary, i);
}
