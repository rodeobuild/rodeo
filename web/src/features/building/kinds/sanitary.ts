// Sanitary Fixture: a WC, basin, bath, shower tray or enclosure, bidet or urinal, built from simple
// solids that read as the fixture. Its origin is the middle of its back edge at the floor: the wall
// lies along the x axis behind it and the fixture comes forward toward −y. A size left at 0 is the
// usual size for its Type; a typed one is used as it stands. "Handed" says which end the bath's tap
// or the shower's fittings are at.

import type { Pt, RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { choice, hidden, info, length, material, text, type BuildingKind } from "../kind.ts";
import { box, cylinder, planArc, planPoly, planText, prism, pt, roundBar, type Built, type Face, type PlanItem, type SolidPart } from "../kit.ts";

/** A type's usual [width, depth, height]: a WC's seat height, a basin's rim, a bath's depth. */
const USUAL: Readonly<Record<string, readonly [number, number, number]>> = {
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
const TYPES = Object.keys(USUAL);
const HANDED = ["Bath", "Freestanding Bath", "Shower Enclosure"];
const ENCLOSURE_TRAY = 40;
const WC_CISTERN_DEPTH = 180;
const URINAL_HUNG = 600;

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

/** The front half of an ellipse: a flat back on the line y = backY, bulging out toward −y by ry. */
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

export const sanitary: BuildingKind = {
  name: "Rodeo Sanitary Fixture",
  label: "Sanitary Fixture",
  blurb: "A WC, basin, bath, shower tray or enclosure, bidet or urinal",
  place: "point",
  fields: [
    text("Mark", "Mark"),
    choice("Type", "Type", "WC", TYPES),
    // Height comes first: the shared engine check edits the first length setting, and every length here starts at 0
    length("Height", "Height", 0, { group: "Size" }),
    length("Width", "Width", 0, { group: "Size" }),
    length("Depth", "Depth", 0, { group: "Size" }),
    choice("Handed", "Handed", "Left", ["Left", "Right"], { group: "Size", when: (v) => HANDED.includes(v.text("Type")) }),
    material("Material", "Material", "Ceramic Tile White", { group: "Materials" }),
    material("FittingMat", "Fittings Material", "Stainless Steel", { group: "Materials" }),
    hidden("GlassMat", "Glass"),
    info("Size", "Size", { group: "Totals" }),
  ],
  follow(_v, changed): Record<string, RecordValue> {
    // choosing a Type gives its usual sizes again
    return changed.includes("Type") ? { Width: 0, Depth: 0, Height: 0 } : {};
  },
  problem(v) {
    if (!USUAL[v.text("Type")]) return "Choose a type of fixture.";
    // a typed plan size under 200 is refused; a typed height is taken as it is (a shower tray is 40)
    for (const [name, label] of [
      ["Width", "Width"],
      ["Depth", "Depth"],
    ] as const) {
      const typed = v.num(name);
      if (typed > 0 && typed < 200) return `${label} is at least 200 mm.`;
    }
    return null;
  },
  build(v, ctx): Built {
    const type = v.text("Type");
    const usual = USUAL[type] ?? USUAL.WC;
    const W = v.num("Width") || usual[0];
    const D = v.num("Depth") || usual[1];
    const H = v.num("Height") || usual[2];
    const body = v.text("Material");
    const fit = v.text("FittingMat");
    const glass = v.text("GlassMat") || "Glass";
    const left = v.text("Handed") !== "Right";
    /** a position across the fixture, mirrored for Right */
    const sx = (x: number): number => (left ? x : -x);
    /** a box given by its x range in the Left frame, mirrored for Right */
    const bx = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Face[] => box(Math.min(sx(x0), sx(x1)), y0, z0, Math.max(sx(x0), sx(x1)), y1, z1);
    const solids: SolidPart[] = [];
    const add = (role: string, mat: string, faces: Face[]): void => {
      if (faces.length) solids.push({ role, material: mat, faces });
    };
    const plan: PlanItem[] = [];
    const outline = (points: readonly Pt[], weight = 0.18): void => {
      plan.push(planPoly(points, true, { weight }));
    };
    const tapPlan = (p: Pt, r: number): void => {
      plan.push(planArc(p, r, 0, 360, { weight: 0.18 }));
    };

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
        add("Pan", body, lofted([
          [0, ellipse(0, cy, 110, 150)],
          [120, ellipse(0, cy, 125, 170)],
          [floor * 0.7, ellipse(0, cy, 160, 215)],
          [floor, outer],
        ]));
        add("Rim", body, prism(outer, floor, H, [inner]));
        add("Seat", body, prism(outer, H, H + 20, [inner]));
        add("Ledge", body, box(-W / 2, -WC_CISTERN_DEPTH, 0, W / 2, 0, H));
        add("Cistern", body, box(-W / 2, -WC_CISTERN_DEPTH, H, W / 2, 0, H + 380));
        add("Flush Button", fit, cylinder(pt(0, -WC_CISTERN_DEPTH / 2), 25, H + 380, H + 390, 24));
        outline(outer);
        plan.push(planPoly(inner, true, { weight: 0.13 }));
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
        add("Pan", body, lofted([
          [120, ellipse(0, -110, 80, 110)],
          [200, ellipse(0, -180, 150, 180)],
          [floor, outer],
        ]));
        add("Rim", body, prism(outer, floor, H, [inner]));
        add("Seat", body, prism(outer, H, H + 20, [inner]));
        add("Flush Plate", fit, box(-125, -15, 920, 125, 0, 1080));
        outline(outer);
        plan.push(planPoly(inner, true, { weight: 0.13 }));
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
        add("Bowl", body, stacked([{ z: cupFloor - 50, rx: 170, ry: 130, cy }, { z: cupFloor - 30, rx: 240, ry: 190, cy }, { z: cupFloor, rx: rxR, ry: ryR, cy }]));
        add("Rim", body, prism(ellipse(0, cy, rxR, ryR), cupFloor, H, [ellipse(0, cy, holeRx, holeRy)]));
        if (type === "Basin") {
          // two wall brackets under the body, from the wall to inside its footprint
          add("Bracket", fit, [...box(-120, -150, cupFloor - 110, -40, 0, cupFloor - 50), ...box(40, -150, cupFloor - 110, 120, 0, cupFloor - 50)]);
        } else {
          add("Pedestal", body, stacked([{ z: 0, rx: 110, ry: 95, cy }, { z: cupFloor - 50, rx: 110, ry: 95, cy }]));
        }
        add("Tap", fit, [...roundBar([[0, -15, H], [0, -15, H + 150]], 14, 12), ...roundBar([[0, -15, H + 150], [0, -110, H + 150]], 10, 12)]);
        outline(ellipse(0, cy, rxR, ryR));
        plan.push(planPoly(ellipse(0, cy, holeRx, holeRy), true, { weight: 0.13 }));
        tapPlan(pt(0, -15), 14);
        break;
      }
      case "Vanity Unit": {
        // a carcass with two doors and a plinth, a top slab, and a basin let into the top
        const cy = -D * 0.42;
        const outerRx = W * 0.275;
        const outerRy = D * 0.354;
        add("Plinth", "Painted Timber White", box(-W / 2 + 20, -D + 60, 0, W / 2 - 20, -40, 100));
        add("Carcass", "Painted Timber White", box(-W / 2 + 10, -D + 36, 100, W / 2 - 10, 0, 790));
        add(
          "Door",
          "Painted Timber White",
          [...box(-W / 2 + 11.5, -D + 18, 102, -1.5, -D + 36, 788), ...box(1.5, -D + 18, 102, W / 2 - 11.5, -D + 36, 788)],
        );
        add("Top", body, box(-W / 2, -D, 790, W / 2, 0, 830));
        add("Basin Rim", body, prism(ellipse(0, cy, outerRx, outerRy), 830, 850, [ellipse(0, cy, W * 0.225, D * 0.27)]));
        add("Tap", fit, [...roundBar([[0, -15, 830], [0, -15, 980]], 12, 12), ...roundBar([[0, -15, 980], [0, -110, 980]], 9, 12)]);
        outline([pt(-W / 2, -D), pt(W / 2, -D), pt(W / 2, 0), pt(-W / 2, 0)]);
        plan.push(planPoly(ellipse(0, cy, outerRx, outerRy), true, { weight: 0.13 }));
        tapPlan(pt(0, -15), 12);
        break;
      }
      case "Bath": {
        // a box with its well set down: five boxes, a floor and four walls 20 mm thick (the rim)
        const tx = sx(-W / 2 + 120);
        add("Floor", body, box(-W / 2, -D, 0, W / 2, 0, 120));
        add("Wall", body, [
          ...box(-W / 2, -D, 120, -W / 2 + 20, 0, H),
          ...box(W / 2 - 20, -D, 120, W / 2, 0, H),
          ...box(-W / 2 + 20, -20, 120, W / 2 - 20, 0, H),
          ...box(-W / 2 + 20, -D, 120, W / 2 - 20, -D + 20, H),
        ]);
        // the tap stands on the back wall's rim, its column inside the wall so it doesn't stick out behind
        add("Tap", fit, [...roundBar([[tx, -14, H], [tx, -14, H + 160]], 14, 12), ...roundBar([[tx, -14, H + 160], [tx, -110, H + 160]], 10, 12)]);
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
        add("Plinth", body, prism(ellipse(0, cy, W / 2 - 30, D / 2 - 30, 48), 0, 60));
        add("Floor", body, prism(outer, 60, 180));
        add("Wall", body, prism(outer, 180, H, [inner]));
        // the spout reaches in toward the middle of the bath
        const spoutX = tx - Math.sign(tx) * 170;
        add("Tap", fit, [...roundBar([[tx, cy, H], [tx, cy, H + 150]], 9, 12), ...roundBar([[tx, cy, H + 150], [spoutX, cy, H + 150]], 9, 12)]);
        outline(outer);
        plan.push(planPoly(inner, true, { weight: 0.13 }));
        tapPlan(pt(tx, cy), 9);
        break;
      }
      case "Shower Tray": {
        const tray = H;
        add("Tray", body, box(-W / 2, -D, 0, W / 2, 0, tray));
        add("Waste", fit, cylinder(pt(0, -D / 2), 35, tray, tray + 3, 24));
        outline([pt(-W / 2, -D), pt(W / 2, -D), pt(W / 2, 0), pt(-W / 2, 0)]);
        outline([pt(-W / 2 + 40, -D + 40), pt(W / 2 - 40, -D + 40), pt(W / 2 - 40, -40), pt(-W / 2 + 40, -40)], 0.13);
        plan.push(planArc(pt(0, -D / 2), 35, 0, 360, { weight: 0.18 }));
        break;
      }
      case "Shower Enclosure": {
        // a tray, 10 mm glass on the two open sides (a fixed panel and a door gap at the front, glass
        // along the far side), 2000 high above the tray, with a riser rail and shower head at the other end
        const top = ENCLOSURE_TRAY + H;
        add("Tray", body, box(-W / 2, -D, 0, W / 2, 0, ENCLOSURE_TRAY));
        add("Glass", glass, [...bx(W / 2 - 10, -D, ENCLOSURE_TRAY, W / 2, 0, top), ...bx(-W / 2, -D, ENCLOSURE_TRAY, -W / 2 + 200, -D + 10, top)]);
        // the riser at the corner, and an arm reaching into the tray to a head of 140 mm across
        const xr = sx(-W / 2 + 30);
        const hx = sx(-W / 2 + 170);
        add("Riser Rail", fit, roundBar([[xr, -30, ENCLOSURE_TRAY], [xr, -30, 1100]], 12, 12));
        add("Shower Arm", fit, roundBar([[xr, -30, 1100], [hx, -140, 1100]], 10, 12));
        add("Shower Head", fit, cylinder(pt(hx, -140), 70, 1080, 1090, 24));
        outline([pt(-W / 2, -D), pt(W / 2, -D), pt(W / 2, 0), pt(-W / 2, 0)]);
        plan.push(planPoly([pt(sx(W / 2 - 5), -D), pt(sx(W / 2 - 5), 0)], false, { weight: 0.18 }));
        plan.push(planPoly([pt(Math.min(sx(-W / 2), sx(-W / 2 + 200)), -D + 5), pt(Math.max(sx(-W / 2), sx(-W / 2 + 200)), -D + 5)], false, { weight: 0.18 }));
        plan.push(planPoly([pt(sx(-W / 2 + 200), -D + 5), pt(sx(W / 2 - 10), -D + 5)], false, { weight: 0.13 }));
        tapPlan(pt(xr, -30), 12);
        plan.push(planArc(pt(hx, -140), 70, 0, 360, { weight: 0.13 }));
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
        add("Bowl", body, lofted([
          [0, ellipse(0, cy, 110, 150)],
          [120, ellipse(0, cy, 125, 170)],
          [200, ellipse(0, cy, 160, 215)],
          [floor, outer],
        ]));
        add("Rim", body, prism(outer, floor, H, [ellipse(0, cy, rx - 60, ry - 60)]));
        add("Tap", fit, [...roundBar([[0, -20, H], [0, -20, H + 80]], 12, 12), ...roundBar([[0, -20, H + 80], [0, -110, H + 80]], 9, 12)]);
        outline(outer);
        plan.push(planPoly(ellipse(0, cy, rx - 60, ry - 60), true, { weight: 0.13 }));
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
        add("Back Plate", body, box(-W / 2, -30, URINAL_HUNG, W / 2, 0, top));
        add("Bowl", body, lofted([
          [URINAL_HUNG, halfEllipse(0, -30, 100, 150)],
          [URINAL_HUNG + 160, outer],
          [top - 120, outer],
        ]));
        add("Rim", body, prism(outer, top - 120, top, [inner]));
        add("Flush Pipe", fit, roundBar([[0, -15, top], [0, -15, top + 150]], 10, 12));
        outline([pt(-W / 2, -30), pt(W / 2, -30), pt(W / 2, 0), pt(-W / 2, 0)]);
        outline(outer);
        plan.push(planPoly(inner, true, { weight: 0.13 }));
        break;
      }
      default:
        break;
    }

    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(pt(0, -D / 2), mark, 2.5 * ctx.scale));

    return { plan, solids, data: { Size: `${ctx.len(W)} × ${ctx.len(D)}` } };
  },
};

registerBuilding(sanitary);
