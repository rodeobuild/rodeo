// The gearbox: a planetary set drawn as a drawing office would (teeth, pitch circles, centre lines),
// extruded, then rendered in steel and brass, turning. Once rendered it comes apart along its axis
// and goes back together. The teeth really mesh: 18 on the sun, 12 on each of three planets and 42
// inside the ring, which stands still. One unit is 20 mm.

import { ExtrudeGeometry, Group, Path, Shape, type BufferGeometry } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { clamp, damp, easeInOut, lerp } from "../lib.ts";
import { figure, Kit, lineOf, Plan, type Moment, type Paint, type Project } from "./kit.ts";

type Kind = "housing" | "ring" | "sun" | "planet" | "carrier" | "bolt";

const PALETTE: Record<Kind, Paint> = {
  housing: { day: 0x4a4e57, night: 0x454a55, rough: 0.48, metal: 0.75 },
  ring: { day: 0xc3c7ce, night: 0xaab0bc, rough: 0.3, metal: 0.95 },
  sun: { day: 0xd6d9de, night: 0xc3c8d2, rough: 0.2, metal: 1 },
  planet: { day: 0xd9a95a, night: 0xe2ab55, rough: 0.27, metal: 1 },
  carrier: { day: 0xdd5c0a, night: 0xff6f31, rough: 0.38, metal: 0.35 },
  bolt: { day: 0x8d929c, night: 0x868c98, rough: 0.35, metal: 0.95 },
};

const TAU = Math.PI * 2;
const M = 0.22; // module: a pitch circle's radius is half of it times the teeth
const SUN = 18;
const PLANET = 12;
const RING = 42;
const radius = (teeth: number): number => (M * teeth) / 2;
const ORBIT = radius(SUN) + radius(PLANET);
const RING_OUT = 5.3;
const BOLTS = 6;
const BOLT_AT = 5.95;

type Point = readonly [number, number];

/** A gear's outline, a tooth centred on angle 0. Inside a ring the teeth point inwards. */
function teeth(count: number, inside = false): Point[] {
  const pitch = radius(count);
  const tip = inside ? pitch - M : pitch + M;
  const root = inside ? pitch + 1.2 * M : pitch - 1.2 * M;
  const out: Point[] = [];
  for (let i = 0; i < count; i++) {
    for (const [share, r] of [
      [-0.34, root],
      [-0.235, pitch],
      [-0.11, tip],
      [0.11, tip],
      [0.235, pitch],
      [0.34, root],
    ] as const) {
      const a = ((i + share) / count) * TAU;
      out.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  }
  return out;
}

const circle = (r: number, steps: number, cx = 0, cz = 0): Point[] => Array.from({ length: steps }, (_, i) => [cx + Math.cos((i / steps) * TAU) * r, cz + Math.sin((i / steps) * TAU) * r]);

/** A disc of radius `r` with `arms` smooth arms reaching `reach` further, each `half` radians either side of its middle. */
const lobes = (r: number, arms: number, reach: number, half: number, steps: number): Point[] =>
  Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * TAU;
    const off = Math.abs((((a / TAU) * arms + 0.5) % 1) - 0.5) * (TAU / arms);
    const k = clamp(1 - off / half);
    const at = r + reach * k * k * (3 - 2 * k);
    return [Math.cos(a) * at, Math.sin(a) * at];
  });
/** the base, with an ear out to each bolt, and the carrier, with an arm over each planet */
const flange = (): Point[] => lobes(5.5, BOLTS, 1, 0.2, 180);
const spider = (): Point[] => lobes(1.75, 3, 2.45, 0.62, 120);

/** A flat outline, with holes, stood up to a height on y = 0. */
function extrude(outline: readonly Point[], holes: readonly (readonly Point[])[], height: number): BufferGeometry {
  const trace = <T extends Path>(path: T, points: readonly Point[]): T => {
    points.forEach(([x, z], i) => (i === 0 ? path.moveTo(x, z) : path.lineTo(x, z)));
    path.closePath();
    return path;
  };
  const shape = trace(new Shape(), outline);
  for (const hole of holes) shape.holes.push(trace(new Path(), hole));
  const geometry = new ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
  // the shape's second axis becomes z, and its depth hangs down from there
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, height, 0);
  return geometry;
}

/** The sun's shaft, cut with ten splines. */
const spline = (): Point[] => Array.from({ length: 40 }, (_, i) => [Math.cos(((i - 0.5) / 40) * TAU) * (i % 4 < 2 ? 0.7 : 0.58), Math.sin(((i - 0.5) / 40) * TAU) * (i % 4 < 2 ? 0.7 : 0.58)]);

/** A planet's own turn, for its teeth to sit in the sun's gaps: planet `i`, the carrier turned by `orbit` and the sun by `turn`. */
function planetTurn(i: number, orbit: number, turn: number): number {
  const at = (i / 3) * TAU + orbit;
  return at + Math.PI - Math.PI / PLANET + ((at - turn) * SUN) / PLANET;
}

const boltAt = (i: number): Point => [Math.cos((i / BOLTS) * TAU) * BOLT_AT, Math.sin((i / BOLTS) * TAU) * BOLT_AT];
const planetAt = (i: number, orbit = 0): Point => [Math.cos((i / 3) * TAU + orbit) * ORBIT, Math.sin((i / 3) * TAU + orbit) * ORBIT];

export function buildGears(): Project {
  const kit = new Kit(PALETTE);
  const plan = new Plan();
  const EDGE = 24; // degrees between faces before their edge is drawn: teeth, not the facets of a circle

  // each part is a group that lifts off by so much when the gearbox comes apart
  const parts: { readonly group: Group; readonly lift: number }[] = [];
  const part = (lift: number): Group => {
    const group = new Group();
    kit.group.add(group);
    parts.push({ group, lift });
    return group;
  };
  const add = (kind: Kind, geometry: BufferGeometry, x: number, y: number, z: number, delay: number, parent: Group): void => {
    kit.piece(kit.solid(kind, geometry, [x, y, z], kit.edgeLine, parent, EDGE), delay);
  };

  // the base, and the ring that stands on it, held by the bolts
  const base = part(0);
  add("housing", extrude(flange(), [circle(1.1, 48), ...Array.from({ length: BOLTS }, (_, i) => circle(0.3, 20, ...boltAt(i)))], 0.5), 0, 0, 0, 0, base);
  const ring = part(1.5);
  add("ring", extrude(circle(RING_OUT, 120), [teeth(RING, true)], 1.7), 0, 0.5, 0, 0.12, ring);
  add("housing", extrude(circle(RING_OUT + 0.16, 120), [circle(RING_OUT, 120)], 0.55), 0, 1.05, 0, 0.2, ring);
  const bolts = part(2.4);
  for (let i = 0; i < BOLTS; i++) {
    const [x, z] = boltAt(i);
    add("bolt", extrude(circle(0.46, 6), [circle(0.2, 6)], 0.42), x, 0.5, z, 0.35 + i * 0.03, bolts);
  }

  // the planets, each on its own centre
  const planets = part(3.3);
  const wheels = [0, 1, 2].map((i) => {
    const wheel = new Group();
    planets.add(wheel);
    add("planet", extrude(teeth(PLANET), [circle(0.5, 28)], 1.4), 0, 0.65, 0, 0.26 + i * 0.05, wheel);
    return wheel;
  });

  // the sun, on its shaft
  const sun = part(5);
  add("sun", extrude(teeth(SUN), [circle(0.7, 36)], 1.4), 0, 0.65, 0, 0.4, sun);
  add("bolt", extrude(spline(), [], 4.1), 0, 0.1, 0, 0.44, sun);

  // the carrier, with a pin down into each planet
  const carrier = part(6.8);
  const pins = [0, 1, 2].map((i) => planetAt(i));
  add("carrier", extrude(spider(), [circle(1, 40), ...pins.map((at) => circle(0.42, 24, ...at))], 0.42), 0, 2.35, 0, 0.55, carrier);
  for (const [x, z] of pins) add("bolt", extrude(circle(0.42, 32), [], 2.3), x, 0.6, z, 0.5, carrier);

  // ---- the plan: centre lines, the ring, the sun, the planets, the base and its bolts, a dimension ----
  const centre = (x: number, z: number, r: number): void => {
    plan.seg(x - r, z, x + r, z);
    plan.seg(x, z - r, x, z + r);
    plan.catch(x, z);
  };
  centre(0, 0, 6.9);
  plan.outline(teeth(RING, true));
  plan.arc(0, 0, RING_OUT, 0, TAU, 96);
  plan.outline(teeth(SUN));
  plan.outline(spline());
  // the circle the planets go round on, dashed
  for (let i = 0; i < 36; i++) plan.arc(0, 0, ORBIT, (i / 36) * TAU, ((i + 0.6) / 36) * TAU, 2);
  pins.forEach(([x, z], i) => {
    const turn = planetTurn(i, 0, 0);
    plan.outline(teeth(PLANET).map(([px, pz]) => [x + px * Math.cos(turn) - pz * Math.sin(turn), z + px * Math.sin(turn) + pz * Math.cos(turn)]));
    plan.arc(x, z, 0.5, 0, TAU, 24);
    centre(x, z, 0.85);
  });
  plan.outline(flange());
  for (let i = 0; i < BOLTS; i++) {
    const [x, z] = boltAt(i);
    plan.outline(circle(0.46, 6, x, z));
    plan.arc(x, z, 0.3, 0, TAU, 18);
    plan.catch(x, z);
  }
  plan.dim(-RING_OUT, -7.6, RING_OUT, -7.6, 7);
  plan.build(kit.group);
  const figures = [figure("Ø 212", 0, -8.1)];
  kit.group.add(...figures);

  // the centre lines it comes apart along: a long dash and a short one, up from the middle and each bolt
  const axisLine = new LineMaterial({ linewidth: 1.1, transparent: true });
  const axes: number[] = [];
  for (const [x, z, top] of [[0, 0, 10.4], ...Array.from({ length: BOLTS }, (_, i) => [...boltAt(i), 3.6] as const)] as const) {
    for (let y = -0.6; y < top; y += 0.95) axes.push(x, y, z, x, Math.min(top, y + 0.6), z, x, y + 0.72, z, x, y + 0.83, z);
  }
  const axis = lineOf(axes, axisLine);
  kit.group.add(axis);

  let turn = 0; // the sun's
  let apart = 0;
  let clock = 0; // since it was rendered

  const frame = (m: Moment): void => {
    kit.raise(m.rise);
    kit.paint(m);

    // it turns once it is rendered, and starts from the plan's place each time it is drawn
    if (m.rise < 0.05) turn = 0;
    else if (!m.still) turn += m.dt * 0.9 * m.shade;
    const orbit = (turn * SUN) / (SUN + RING);
    sun.rotation.y = -turn;
    carrier.rotation.y = -orbit;
    wheels.forEach((wheel, i) => {
      const [x, z] = planetAt(i, orbit);
      wheel.position.set(x, 0, z);
      wheel.rotation.y = -planetTurn(i, orbit, turn);
    });

    // together, apart, and together again, over and over
    clock = m.shade > 0.9 ? clock + m.dt : 0;
    const beat = clock % 9;
    const want = (m.still ? 0.55 : beat > 1.2 && beat < 5 ? 1 : 0) * m.shade;
    apart = m.still ? want : damp(apart, want, 2.6, m.dt);
    const open = easeInOut(clamp(apart));
    for (const p of parts) p.group.position.y = p.lift * open * (m.small ? 0.5 : 1);
    kit.edgeLine.opacity *= lerp(1, 1.5, open * m.shade);
    axis.visible = open > 0.01;
    axisLine.color.copy(m.ink);
    axisLine.opacity = m.small ? 0 : 0.5 * open * m.shade;
  };

  return {
    group: kit.group,
    views: {
      plan: { draw: 1, rise: 0, shade: 0, site: 0, az: 0, el: 1.52, dist: 52, ty: 0, fov: 22 },
      model: { draw: 1, rise: 1, shade: 0, site: 0, az: -0.5, el: 0.72, dist: 44, ty: 1.2, fov: 22 },
      render: { draw: 1, rise: 1, shade: 1, site: 0, az: -0.62, el: 0.46, dist: 50, ty: 3, fov: 22 },
    },
    look: [0, -0.6, 0],
    plan,
    planUnder: 0,
    figures,
    lines: [plan.line, kit.edgeLine, axisLine],
    lamps: [
      { at: [-7, 7, 5], color: 0xffa066, day: 0, night: 120 },
      { at: [8, 6, -3], color: 0x7fa2ff, day: 0, night: 150 },
      { at: [1, 11, 7], color: 0xffffff, day: 0, night: 120 },
    ],
    room: [0.85, 0.6],
    sun: [0.8, 1.6],
    back: 1.16,
    mm: 20,
    snap: "Centre",
    frame,
  };
}
