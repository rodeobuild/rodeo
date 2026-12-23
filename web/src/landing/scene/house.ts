// The first project the landing page draws, and the one its story follows: a small house given as
// boxes (walls, glass, roofs, a deck, a pool), the plan those boxes make on the ground, the trees
// that arrive with the render, and the neighbouring blocks of its site. Lengths are metres.

import { Color, CylinderGeometry, EdgesGeometry, Group, IcosahedronGeometry, Mesh, MeshStandardMaterial, PlaneGeometry } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { clamp, easeOut, easeSpring, lerp, ramp } from "../lib.ts";
import { edgeOpacity, figure, grow, Kit, lineOf, Plan, type Box, type Finish, type Moment, type Paint, type Piece, type Project } from "./kit.ts";

type Kind = "wall" | "clad" | "glass" | "roof" | "deck" | "floor" | "furniture" | "water" | "coping" | "block";

const PALETTE: Record<Kind, Paint> = {
  wall: { day: 0xece9e2, night: 0xb9bdc8, rough: 0.92 },
  clad: { day: 0x8a674a, night: 0x54402f, rough: 0.8 },
  glass: { day: 0x9fc4d6, night: 0x5b6470, glow: 0xffb469, rough: 0.06, glass: true },
  roof: { day: 0xdedbd4, night: 0x9aa0ab, rough: 0.9, fades: true },
  deck: { day: 0xb08a62, night: 0x7d6249, rough: 0.75 },
  floor: { day: 0xd6cfc2, night: 0xb89b78, rough: 0.7 },
  furniture: { day: 0xe2ded6, night: 0xa39582, rough: 0.9 },
  water: { day: 0x74b6c9, night: 0x1d5f7c, glow: 0x2aa3c9, rough: 0.22 },
  coping: { day: 0xdfdcd5, night: 0x8f95a0, rough: 0.9 },
  block: { day: 0xe9e7e1, night: 0x7b808b, rough: 0.95, fades: true },
};

const T = 0.25; // wall thickness
const H = 3; // storey height
const SILL = 1;
const HEAD = 2.3;
const DOOR = 2.6; // top of the tall glass
/** how far the site reaches from the house */
export const SITE_RADIUS = 36;

export function buildHouse(): Project {
  const kit = new Kit(PALETTE);
  const { group, finishes } = kit;
  const roofLine = new LineMaterial({ linewidth: 1.1, transparent: true });
  const blockLine = new LineMaterial({ linewidth: 1, transparent: true });
  const plan = new Plan();
  const seg = plan.seg.bind(plan);
  const rect = plan.rect.bind(plan);
  const arc = plan.arc.bind(plan);
  const dim = plan.dim.bind(plan);

  // ---- walls: a run along x or z with openings cut out of it ----
  interface Opening {
    readonly from: number;
    readonly to: number;
    /** bottom and top of the hole; glass fills it unless `open` */
    readonly sill: number;
    readonly head: number;
    readonly open?: boolean;
  }
  const planGlass: Box[] = [];
  const planWalls: Box[] = [];
  let order = 0;

  /** A wall from `a` to `b` along one axis at `at` (its outer face), `t` thick towards `inward`. */
  const wall = (axis: "x" | "z", at: number, a: number, b: number, y0: number, y1: number, kind: Kind, openings: readonly Opening[] = [], t = T, inward = 1): void => {
    const lo = Math.min(at, at + inward * t);
    const hi = Math.max(at, at + inward * t);
    const box = (from: number, to: number, bottom: number, top: number): Box => (axis === "x" ? [from, lo, to, hi, bottom, top] : [lo, from, hi, to, bottom, top]);
    const delay = Math.min(0.55, order++ * 0.022) + (y0 > 0 ? 0.25 : 0);
    const add = (k: Kind, bx: Box): void => {
      kit.piece(kit.box(k, bx), delay);
    };
    let cursor = a;
    for (const o of [...openings].sort((p, q) => p.from - q.from)) {
      if (o.from > cursor) {
        add(kind, box(cursor, o.from, y0, y1));
        if (y0 === 0) planWalls.push(box(cursor, o.from, 0, 0));
      }
      if (o.sill > y0) add(kind, box(o.from, o.to, y0, o.sill));
      if (o.head < y1) add(kind, box(o.from, o.to, o.head, y1));
      if (!o.open) {
        const mid = (lo + hi) / 2;
        const pane: Box = axis === "x" ? [o.from, mid - 0.03, o.to, mid + 0.03, o.sill, o.head] : [mid - 0.03, o.from, mid + 0.03, o.to, o.sill, o.head];
        add("glass", pane);
      }
      if (y0 === 0) planGlass.push([...box(o.from, o.to, 0, 0)] as unknown as Box);
      cursor = o.to;
    }
    if (cursor < b) {
      add(kind, box(cursor, b, y0, y1));
      if (y0 === 0) planWalls.push(box(cursor, b, 0, 0));
    }
  };

  const win = (from: number, to: number): Opening => ({ from, to, sill: SILL, head: HEAD });
  const tall = (from: number, to: number): Opening => ({ from, to, sill: 0, head: DOOR });
  const gap = (from: number, to: number): Opening => ({ from, to, sill: 0, head: 2.1, open: true });

  // the main wing: living room and kitchen, glass to the south
  wall("x", -4, -6, 2, 0, H, "wall", [win(-4.6, -3.2), win(-1.8, -0.4)]);
  wall("z", -6, -3.75, 1, 0, H, "wall", [{ from: -2.3, to: -1.5, sill: 0, head: H }]);
  wall("x", 1, -5.75, 2, 0, H, "wall", [tall(-5.2, 1.2)], T, -1);
  // the bedroom wing
  wall("x", -4, 2, 6.5, 0, H, "wall", [win(3.6, 5.2)]);
  wall("z", 6.5, -3.75, 4.5, 0, H, "wall", [win(-2.4, -1), win(1.6, 3.2)], T, -1);
  wall("x", 4.5, 2, 6.25, 0, H, "wall", [tall(3, 5.4)], T, -1);
  wall("z", 2, 1, 4.25, 0, H, "wall", [tall(1.8, 3.4)]);
  // inside
  wall("z", 2, -3.75, 0.75, 0, H, "wall", [gap(-1.2, -0.3)]);
  wall("x", 0.5, 2.25, 6.25, 0, H, "wall", [gap(2.6, 3.5)], 0.15);
  wall("z", -2, -3.75, -1.2, 0, H, "wall", [], 0.15);
  // the upper room, clad in timber
  const U0 = H + T;
  const U1 = 5.8;
  wall("x", -4, 2, 6.5, U0, U1, "clad", [{ from: 3.4, to: 5.2, sill: U0 + 0.9, head: U1 - 0.5 }]);
  wall("z", 6.5, -3.75, 0.65, U0, U1, "clad", [{ from: -2.6, to: -0.8, sill: U0 + 0.9, head: U1 - 0.5 }], T, -1);
  wall("x", 0.65, 2, 6.25, U0, U1, "clad", [{ from: 2.7, to: 5.6, sill: U0 + 0.35, head: U1 - 0.4 }], T, -1);
  wall("z", 2, -3.75, 0.4, U0, U1, "clad");

  // floors, the deck, its steps and canopy posts, the pool
  const low = (kind: Kind, b: Box, delay: number): void => {
    kit.piece(kit.box(kind, b), delay);
  };
  low("floor", [-5.75, -3.75, 2, 0.75, 0, 0.05], 0);
  low("floor", [2.25, -3.75, 6.25, 4.25, 0, 0.05], 0);
  low("deck", [-6, 1, 2, 4.2, 0, 0.12], 0.05);
  low("deck", [-3.2, 4.2, -0.8, 4.55, 0, 0.06], 0.08);
  low("wall", [-5.95, 2.25, -5.83, 2.37, 0.12, H], 0.4);
  low("wall", [-1.56, 2.25, -1.44, 2.37, 0.12, H], 0.42);
  low("coping", [-5.6, 5.5, -1.4, 8.3, 0, 0.1], 0.1);
  low("water", [-5.35, 5.75, -1.65, 8.05, 0.1, 0.13], 0.12);
  // furniture: a sofa, a table, the kitchen counter, a bed
  low("furniture", [-4.7, -0.7, -2.3, 0.15, 0.05, 0.72], 0.3);
  low("furniture", [-1.1, -2.9, 0.9, -1.7, 0.72, 0.78], 0.32);
  low("furniture", [-5.7, -3.72, -2.2, -3.12, 0.05, 0.92], 0.34);
  low("furniture", [3.7, 2.1, 5.7, 4.1, 0.05, 0.55], 0.36);
  // the slab under the upper room
  low("roof", [2, -4, 6.5, 0.65, H, U0], 0.3);

  // roofs, which come down last
  const roof = (b: Box, delay: number): void => {
    kit.piece(kit.box("roof", b, roofLine), delay, true);
  };
  roof([-6.6, -4.6, 2, 2.7, H, H + T], 0.62);
  roof([2, 0.65, 7.1, 5.1, H, H + T], 0.68);
  roof([1.6, -4.5, 7, 1.15, U1, U1 + 0.22], 0.78);
  roof([-4.5, -3.3, -3.7, -2.6, H + T, 4.5], 0.84);

  // ---- the plan, in the order it is drawn: walls, glass, doors, furniture, outside, dimensions ----
  for (const b of planWalls) rect(b[0], b[1], b[2], b[3], true);
  for (const b of planGlass) {
    const alongX = Math.abs(b[2] - b[0]) > Math.abs(b[3] - b[1]);
    if (alongX) {
      const mid = (b[1] + b[3]) / 2;
      seg(b[0], b[1], b[2], b[1]);
      seg(b[0], mid, b[2], mid);
      seg(b[0], b[3], b[2], b[3]);
    } else {
      const mid = (b[0] + b[2]) / 2;
      seg(b[0], b[1], b[0], b[3]);
      seg(mid, b[1], mid, b[3]);
      seg(b[2], b[1], b[2], b[3]);
    }
  }
  // two doors and their swings
  seg(2.125, -1.2, 1.225, -1.2);
  arc(2.125, -1.2, 0.9, Math.PI, Math.PI / 2);
  seg(2.6, 0.575, 2.6, 1.475);
  arc(2.6, 0.575, 0.9, Math.PI / 2, 0);
  // furniture
  rect(-4.7, -0.7, -2.3, 0.15);
  seg(-4.7, -0.45, -2.3, -0.45);
  rect(-1.1, -2.9, 0.9, -1.7);
  for (const x of [-0.7, 0, 0.5]) {
    rect(x - 0.2, -3.35, x + 0.2, -3);
    rect(x - 0.2, -1.6, x + 0.2, -1.25);
  }
  rect(-5.7, -3.72, -2.2, -3.12);
  rect(-4.9, -3.62, -4.2, -3.22);
  rect(3.7, 2.1, 5.7, 4.1);
  seg(3.7, 2.7, 5.7, 2.7);
  // the deck's boards, its steps and the pool
  rect(-6, 1, 2, 4.2, true);
  for (let z = 1.4; z < 4.2; z += 0.4) seg(-6, z, 2, z);
  rect(-3.2, 4.2, -0.8, 4.55);
  rect(-5.6, 5.5, -1.4, 8.3, true);
  rect(-5.35, 5.75, -1.65, 8.05);
  // dimension strings to the north and west: a line, its ticks and the lines out to it
  dim(-6, -5.9, 6.5, -5.9, 1.5);
  dim(-6, -5.2, 2, -5.2, 0.8);
  dim(2, -5.2, 6.5, -5.2, 0.8);
  dim(8.4, -4, 8.4, 4.5, -1.5);

  // ---- trees: a circle on the plan, a trunk and a crown in the render ----
  const trunkFinish: Finish = { material: new MeshStandardMaterial({ roughness: 1 }), day: new Color(0x6f5a46), night: new Color(0x2c2622), metal: 0, rough: 1 };
  const crownFinish: Finish = { material: new MeshStandardMaterial({ roughness: 1, flatShading: true }), day: new Color(0x86a070), night: new Color(0x3b5546), metal: 0, rough: 1 };
  finishes.push(trunkFinish, crownFinish);
  const trunk = new CylinderGeometry(0.1, 0.16, 1.8, 6);
  trunk.translate(0, 0.9, 0);
  const crown = new IcosahedronGeometry(1, 1);
  const trees: Group[] = [];
  const tree = (x: number, z: number, size: number, plan = true): void => {
    const g = new Group();
    const stem = new Mesh(trunk, trunkFinish.material);
    stem.castShadow = true;
    g.add(stem);
    for (const [dx, dy, dz, r] of [
      [0, 2.5, 0, 1.25],
      [0.7, 2, 0.3, 0.85],
      [-0.5, 2.1, -0.5, 0.9],
    ] as const) {
      const ball = new Mesh(crown, crownFinish.material);
      ball.position.set(dx, dy, dz);
      ball.scale.setScalar(r);
      ball.castShadow = true;
      g.add(ball);
    }
    g.position.set(x, 0, z);
    g.scale.setScalar(0.001);
    g.userData.size = size;
    g.userData.site = !plan;
    g.rotation.y = x * 1.7 + z;
    group.add(g);
    trees.push(g);
    if (plan) {
      arc(x, z, 1.5 * size, 0, Math.PI * 2, 22);
      seg(x - 0.25, z, x + 0.25, z);
      seg(x, z - 0.25, x, z + 0.25);
    }
  };
  tree(9.6, 5.8, 1.2);
  tree(4.6, -7.4, 1);
  tree(-3, -7.8, 0.85);
  tree(9.3, -2.6, 1);
  tree(1.6, 7.9, 0.8);

  plan.build(group);

  // ---- the site: streets and the blocks along them, out past the garden ----
  const blocks: Piece[] = [];
  const blockGroup = new Group();
  group.add(blockGroup);
  const lots: readonly (readonly [number, number, number, number, number])[] = [
    [-15, -25, 8, 7, 7],
    [-3, -25, 9, 7, 10.5],
    [10, -25, 8, 7, 6],
    [-13, 26.5, 8, 7, 8.5],
    [0, 26.5, 9, 7, 5.5],
    [13, 26.5, 8, 7, 9.5],
    [-30, -6, 6, 9, 6.5],
    [-30, 7, 6, 8, 11],
    [28.5, -7, 7, 9, 9],
    [28.5, 8, 7, 8, 6],
  ];
  lots.forEach(([x, z, w, d, hgt], i) => {
    const mesh = kit.box("block", [x - w / 2, z - d / 2, x + w / 2, z + d / 2, 0, hgt], blockLine, blockGroup);
    blocks.push({ mesh, delay: Math.min(0.6, 0.1 + (i % 5) * 0.09), roof: false, y: 0 });
  });
  for (const [x, z, sz] of [
    [-18, -12, 1.2],
    [-12, -13, 0.95],
    [15, -13, 1.15],
    [17, 15, 1.05],
    [-18, 13, 1.2],
    [-11, 16, 0.9],
    [11, 17, 1],
    [-19, 2, 1.05],
    [17, 1, 1.1],
  ] as const)
    tree(x, z, sz, false);

  const roads = new Group();
  const roadFinish: Finish = { material: new MeshStandardMaterial({ roughness: 1, transparent: true, opacity: 0 }), day: new Color(0xd8d7d2), night: new Color(0x4a4f5a), metal: 0, rough: 1 };
  finishes.push(roadFinish);
  for (const [x, z, w, d] of [
    [0, -17.5, 57, 5],
    [0, 20.5, 53, 5],
    [-23.5, 0, 5, 49],
    [22, 0, 5, 51],
  ] as const) {
    const strip = new Mesh(new PlaneGeometry(w, d), roadFinish.material);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(x, 0.004, z);
    strip.receiveShadow = true;
    roads.add(strip);
  }
  // the round base the site stands on, like a model on its plinth
  const baseGeometry = new CylinderGeometry(SITE_RADIUS, SITE_RADIUS, 0.8, 96);
  baseGeometry.translate(0, -0.41, 0);
  const base = new Mesh(baseGeometry, kit.finish("block").material);
  base.receiveShadow = true;
  base.add(lineOf(new EdgesGeometry(baseGeometry, 30).attributes.position?.array as Float32Array, blockLine));
  roads.add(base);
  group.add(roads);

  // the dimensions' figures, in millimetres as a drawing gives them
  const figures = [figure("12 500", 0.25, -6.38), figure("8 000", -2, -4.72), figure("4 500", 4.25, -4.72), figure("8 500", 7.92, 0.25, true)];
  group.add(...figures);

  const frame = (m: Moment): void => {
    const { rise, shade, site, night } = m;
    kit.raise(rise);
    for (const piece of blocks) grow(piece.mesh, easeOut(clamp((site * 1.6 - piece.delay) / 0.4)));
    trees.forEach((tree, i) => {
      const far = tree.userData.site === true;
      const k = far ? easeOut(ramp(site, 0.3, 0.95)) : easeSpring(ramp(shade, 0.2 + (i % 6) * 0.07, 0.75 + (i % 6) * 0.04));
      tree.visible = k > 0.002;
      tree.scale.setScalar(Math.max(0.001, k * (tree.userData.size as number)));
    });

    kit.paint(m);
    const roofAlpha = easeOut(ramp(rise, 0.6, 0.86));
    kit.finish("roof").material.opacity = roofAlpha;
    kit.finish("block").material.opacity = clamp(site * 1.4);
    roadFinish.material.opacity = site * 0.9;
    roads.visible = site > 0.01;
    roofLine.color.copy(m.ink);
    roofLine.opacity = edgeOpacity(m) * roofAlpha;
    blockLine.color.copy(m.ink);
    blockLine.opacity = lerp(0.3, 0.16, night) * clamp(site * 1.4);
  };

  return {
    group,
    views: {
      plan: { draw: 1, rise: 0, shade: 0, site: 0, az: 0, el: 1.52, dist: 56, ty: 0, fov: 22 },
      model: { draw: 1, rise: 1, shade: 0, site: 0, az: -0.62, el: 0.6, dist: 50, ty: 1.3, fov: 24 },
      render: { draw: 1, rise: 1, shade: 1, site: 0, az: -0.8, el: 0.2, dist: 44, ty: 1.9, fov: 25 },
      site: { draw: 1, rise: 1, shade: 1, site: 1, az: -0.42, el: 0.58, dist: 168, ty: 2, fov: 26 },
    },
    look: [0.3, 1.6, 0.9],
    plan,
    planUnder: 1,
    figures,
    lines: [plan.line, kit.edgeLine, roofLine, blockLine],
    // lit from inside at night
    lamps: [
      { at: [-2.4, 2.5, -1.4], color: 0xffb469, day: 0, night: 34 },
      { at: [4.3, 2.5, 2.4], color: 0xffb469, day: 0, night: 34 },
      { at: [4.3, 5.2, -1.7], color: 0xffb469, day: 0, night: 34 },
    ],
    room: [0.42, 0.1],
    sun: [1, 1],
    back: 1,
    mm: 1000,
    snap: "Endpoint",
    frame,
  };
}
