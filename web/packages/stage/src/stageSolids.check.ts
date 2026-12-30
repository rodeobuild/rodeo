// The 3D of decks, steps, ramps, televisions and screens (stageSolids.ts): closed solids facing out, over the
// footprint their plans draw and as high as their settings say. From web/:
//   node --expose-gc --import tsx packages/stage/src/stageSolids.check.ts
import type { Pt } from "@rodeo.build/vwx";
import type { Solid } from "@rodeo.build/geom/solids3d";
import { blendedScreen, imageSize, television, videoScreen, type BlendedScreen, type Coverage, type Television, type VideoScreen } from "./screenShapes.ts";
import { across, blendedScreenBody, box3, deckBody, rampBody, stepsBody, televisionBody, videoScreenBody, type ScreenHeights } from "./stageSolids.ts";
import { pieceSolid } from "./stageLayout.ts";
import { stageDeck, stageRamp, stageSteps, type DeckRail, type StageDeck, type StagePlan, type StageRamp, type StageSteps } from "./stageShapes.ts";

let failed = 0;
let run = 0;
const ok = (cond: boolean, what: string): void => {
  run++;
  if (cond) return;
  failed++;
  console.log("FAIL", what);
};
const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;
const must = <T>(v: T | string, what: string): T => {
  if (typeof v === "string") throw new Error(`${what}: ${v}`);
  return v;
};

/** six times the volume inside, over 0 when the faces turn outward */
function volume(solid: Solid): number {
  let six = 0;
  for (const f of solid) {
    for (let i = 3; i + 5 < f.length; i += 3) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [f[0], f[1], f[2], f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5]];
      six += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
  }
  return six / 6;
}

/**
 * How many edges have no face the other way along them: 0 for closed solids. A cap's triangles may pass
 * over a corner in a straight line of them, so an edge left over is cut at the corners on it first.
 */
function openEdges(solid: Solid): number {
  type P = [number, number, number];
  const key = (p: P): string => p.map((v) => (Math.round(v * 1e4) / 1e4 + 0).toFixed(4)).join(",");
  const left = (edges: readonly (readonly [P, P, number])[]): [P, P, number][] => {
    const seen = new Map<string, [P, P, number]>();
    for (const [a, b, n] of edges) {
      const [ka, kb] = [key(a), key(b)];
      if (ka === kb) continue;
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const was = seen.get(k) ?? (ka < kb ? [a, b, 0] : [b, a, 0]);
      seen.set(k, [was[0], was[1], was[2] + (ka < kb ? n : -n)]);
    }
    return [...seen.values()].filter((e) => e[2] !== 0);
  };
  const edges = solid.flatMap((f) => Array.from({ length: f.length / 3 }, (_, i): [P, P, number] => {
    const j = ((i + 1) * 3) % f.length;
    return [[f[i * 3], f[i * 3 + 1], f[i * 3 + 2]], [f[j], f[j + 1], f[j + 2]], 1];
  }));
  const open = left(edges);
  const corners = new Map(open.flatMap(([a, b]) => [[key(a), a], [key(b), b]] as [string, P][]));
  const cut = open.flatMap(([a, b, n]) => {
    const d: P = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...d);
    const on = [...corners.values()].flatMap((p) => {
      const t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / len;
      return t > 1e-3 && t < len - 1e-3 && Math.hypot(...p.map((v, i) => a[i] + (d[i] * t) / len - v)) < 1e-3 ? [{ t, p }] : [];
    });
    const stops = [a, ...on.sort((u, v) => u.t - v.t).map((o) => o.p), b];
    return stops.slice(1).map((p, i): [P, P, number] => [stops[i], p, n]);
  });
  return left(cut).length;
}

const box = (solid: Solid) => {
  const at = (k: number): number[] => solid.flatMap((f) => f.filter((_, i) => i % 3 === k));
  const [x, y, z] = [at(0), at(1), at(2)];
  const min = (v: number[]): number => v.reduce((a, b) => Math.min(a, b), Infinity);
  const max = (v: number[]): number => v.reduce((a, b) => Math.max(a, b), -Infinity);
  return { x0: min(x), x1: max(x), y0: min(y), y1: max(y), z0: min(z), z1: max(z) };
};
const planBox = (outlines: readonly (readonly Pt[])[]) => {
  const pts = outlines.flat();
  return { x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) };
};
/** what every one of them is: closed, facing out, finite, off the ground nowhere below it, over its plan's footprint */
function sound(solid: Solid, outlines: readonly (readonly Pt[])[] | null, what: string): void {
  ok(solid.length > 0 && solid.every((f) => f.length >= 9 && f.every(Number.isFinite)), `${what}: has whole faces`);
  ok(openEdges(solid) === 0, `${what}: closed (${openEdges(solid)} open edges)`);
  ok(volume(solid) > 0, `${what}: faces out`);
  ok(box(solid).z0 > -1e-6, `${what}: not below the floor (${box(solid).z0})`);
  if (!outlines) return;
  const [a, b] = [box(solid), planBox(outlines)];
  ok(near(a.x0, b.x0, 0.01) && near(a.x1, b.x1, 0.01) && near(a.y0, b.y0, 0.01) && near(a.y1, b.y1, 0.01), `${what}: over its plan, ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
}

// the parts everything is made of
ok(near(volume(box3(0, 0, 0, 2, 3, 4)), 24) && openEdges(box3(0, 0, 0, 2, 3, 4)) === 0, "a box holds its volume");
ok(box3(0, 0, 0, 0, 3, 4).length === 0, "a box without a width is nothing");
{
  const wedge = across([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }], -2, 2);
  ok(near(volume(wedge), 100) && openEdges(wedge) === 0, `a profile pulled across: ${volume(wedge)}`);
  const holed = across([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], 0, 1, [[{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }, { x: 2, y: 8 }]]);
  ok(near(volume(holed), 64) && openEdges(holed) === 0, `with a hole: ${volume(holed)}, ${openEdges(holed)} open`);
}

// ---- decks
const DECK: StageDeck = { shape: "rect", width: 2440, depth: 1220, radius: 1220, sweep: 180, rails: [], structure: "simple", diameter: 50, profile: "round", spacing: 1220, hideDeck: false };
const deck = (over: Partial<StageDeck>, rail = 1000): { plan: StagePlan; solid: Solid } => {
  const d = { ...DECK, ...over };
  const plan = must(stageDeck({ ...d, hideDeck: false }), "a deck's plan");
  return { plan, solid: must(deckBody(d, plan, 600, 20, rail), "a deck") };
};
/** how far a point is inside a closed outline, under 0 outside it */
function depthIn(p: Pt, ring: readonly Pt[]): number {
  let inside = false;
  let least = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
    least = Math.min(least, Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y)));
  });
  return inside ? least : -least;
}
/** how many faces looking up at height `z` have the point well inside them, or within `slack` of them */
const facesUp = (solid: Solid, z: number, p: Pt, slack = -1): number =>
  solid.filter((f) => {
    if (f.length !== 9 || ![f[2], f[5], f[8]].every((v) => near(v, z))) return false;
    const ring = [0, 3, 6].map((i) => ({ x: f[i], y: f[i + 1] }));
    const turn = (ring[1].x - ring[0].x) * (ring[2].y - ring[0].y) - (ring[1].y - ring[0].y) * (ring[2].x - ring[0].x);
    return turn > 0 && depthIn(p, ring) > -slack;
  }).length;
{
  const plain = deck({});
  ok(JSON.stringify(plain.solid) === JSON.stringify(pieceSolid(plain.plan.outlines[0], plain.plan, "simple", 600, 20)), "a deck without railings is the block Create Stage makes");
  for (const [shape, sweep] of [["rect", 0], ["round", 360], ["round", 270], ["round", 180], ["round", 120], ["round", 90], ["round", 45]] as const) {
    const whole = sweep === 360;
    for (const rails of [["straight", "straight", "straight", "straight"], ["toe", "toe", "toe", "toe"], ["straightToe", "straightToe", "straightToe", "straightToe"], ["straight", "toe", "straightToe", "none"], ["toe", "straight", "none", "straightToe"], ["none", "straightToe", "toe", "straight"], ["straightToe", "none", "straight", "toe"]] satisfies DeckRail[][]) {
      const what = `a ${shape === "rect" ? "rectangular" : `${sweep}°`} deck, ${rails.join(" ")}`;
      const { plan, solid } = deck({ shape, sweep: sweep || 180, rails });
      const edge = plan.outlines[0];
      const order = shape === "rect" ? [0, 1, 2, 3] : whole ? [1] : [1, 0, 2];
      const strips = order.map((i) => rails[i]).filter((r) => r !== "none").map((rail, i) => ({ rail, ring: plan.outlines[i + 1] }));
      const tall = strips.some((s) => s.rail !== "toe");
      // a rail across the end of an arc's strip is as straight as the plan draws it, a hair past the arc
      sound(solid, null, what);
      ok(near(box(solid).z1, tall ? 1600 : strips.length ? 700 : 600), `${what}: up to its rails, ${box(solid).z1}`);
      ok(solid.every((f) => f.every((_, i) => i % 3 !== 0 || f[i + 2] < 600 - 1e-6 || depthIn({ x: f[i], y: f[i + 1] }, edge) > -2.5)), `${what}: nothing past the deck's edge`);
      const xs = edge.map((p) => p.x);
      const ys = edge.map((p) => p.y);
      let [twice, missing, extra, open] = [0, 0, 0, 0];
      for (let x = Math.min(...xs) + 7; x < Math.max(...xs); x += 13) {
        for (let y = Math.min(...ys) + 7; y < Math.max(...ys); y += 13) {
          const p = { x, y };
          const in0 = depthIn(p, edge);
          if (in0 < 3 || in0 > 60) continue;
          const over = (ring: readonly Pt[]): number => (whole ? Math.min(in0, -depthIn(p, ring)) : depthIn(p, ring));
          const of = (rail: (r: DeckRail) => boolean): number => Math.max(-Infinity, ...strips.filter((s) => rail(s.rail)).map((s) => over(s.ring)));
          const [top, toe, post] = [1600, 700, 1080].map((z) => facesUp(solid, z, p));
          if (top > 1 || post > 1) twice++;
          if (of((r) => r === "straight" || r === "straightToe") > 3 && !facesUp(solid, 1600, p, 1)) missing++;
          if (of((r) => r === "straight" || r === "straightToe") < -3 && (top || post)) extra++;
          // a sharp wedge's boards stop at its post
          if (sweep !== 45 && of((r) => r === "toe") > 3 && !toe && !facesUp(solid, 700, p, 1) && !facesUp(solid, 1080, p, 1)) open++;
        }
      }
      ok(!twice && !missing && !extra && !open, `${what}: its rails and boards where the plan has them, once: ${[twice, missing, extra, open]}`);
    }
  }
  // a small, sharply pointed round deck is narrower than a rail near its tip: nothing hangs past it
  for (const radius of [60, 100, 150, 250, 400]) {
    for (const sweep of [2, 5, 15, 45, 90, 200]) {
      for (const rails of [["straight", "straight", "straight"], ["straightToe", "toe", "straight"], ["none", "none", "straight"]] satisfies DeckRail[][]) {
        const what = `a ${sweep}° deck of radius ${radius}, ${rails.join(" ")}`;
        const { plan, solid } = deck({ shape: "round", radius, sweep, rails });
        sound(solid, null, what);
        const past = Math.max(...solid.flatMap((f) => f.flatMap((_, i) => (i % 3 === 0 && f[i + 2] > 600 + 1e-6 ? [-depthIn({ x: f[i], y: f[i + 1] }, plan.outlines[0])] : []))));
        ok(past < 0.01, `${what}: nothing past the deck's edge, ${past.toFixed(1)}`);
      }
    }
  }
  // posts: at each corner once and no further apart than 1500 along a side
  const posts = (solid: Solid): number => solid.filter((f) => f.length === 12 && near(f[2], 600) && near(f[8], 1080)).length / 4;
  ok(posts(deck({ rails: ["straight", "straight", "straight", "straight"] }).solid) === 6, `four sides' posts: ${posts(deck({ rails: ["straight", "straight", "straight", "straight"] }).solid)}`);
  ok(posts(deck({ rails: ["straight"] }).solid) === 3, "one side's posts");
  ok(posts(deck({ rails: ["straight", "none", "straight"] }).solid) === 6, "two sides' posts");
  const low = deck({ rails: ["straightToe"] }, 200).solid;
  sound(low, null, "a low railing");
  ok(near(box(low).z1, 800), `a low railing: ${box(low).z1}`);
  ok(deckBody({ ...DECK, rails: ["straight"] }, must(stageDeck({ ...DECK, rails: ["straight"] }), "plan"), 600, 20, 0) === "Set the Railing Height over 0.", "a railing without a height");
  ok(typeof deckBody({ ...DECK, rails: ["toe"] }, must(stageDeck({ ...DECK, rails: ["toe"] }), "plan"), 600, 20, 0) !== "string", "a toe board needs no railing height");
  ok(deckBody(DECK, plain.plan, 0, 20, 1000) === "Set the Stage Height over 0.", "a deck without a height");
}
for (const shape of ["rect", "round"] as const) {
  const basic = deck({ shape, structure: "legsBasic" });
  const braced = deck({ shape, structure: "legsBraced", rails: ["straight", "toe"] });
  const pairs = braced.plan.hidden.filter((pts) => pts.length === 2);
  sound(braced.solid, null, `a braced ${shape} deck`);
  // each brace's two ends are its only faces of 24 numbers
  const ends = (solid: Solid): number => solid.filter((f) => f.length === 24).length;
  ok(pairs.length > 3 && ends(braced.solid) === pairs.length * 4 && ends(basic.solid) === 0, `two braces between each of ${pairs.length} pairs of legs on a ${shape} deck: ${ends(braced.solid)}`);
  const hidden = deck({ shape, structure: "legsBraced", hideDeck: true, rails: ["straight", "toe"] });
  sound(hidden.solid, null, `a hidden ${shape} deck`);
  ok(near(box(hidden.solid).z1, 580) && ends(hidden.solid) === pairs.length * 4, `a hidden ${shape} deck is its legs and braces: ${box(hidden.solid).z1}`);
  const thick = { ...DECK, shape, structure: "legsBraced", hideDeck: true } as const;
  ok(near(box(must(deckBody(thick, must(stageDeck({ ...thick, hideDeck: false }), "plan"), 600, 700, 1000), "a thick deck")).z1, 600), "a deck as thick as its stage is high stays, with no legs to show");
}

// ---- steps
const STEPS: StageSteps = { structure: "simple", stageHeight: 600, width: 1200, steps: 3, topStep: false, depth: 280, stringerLength: 1200, stringerWidth: 40, stringerType: "inside", extraStringers: 0, indent: 50, left: false, right: false, extraRails: 0, arrow: "none", arrowSize: 150, textHeight: 50 };
const steps = (over: Partial<StageSteps>, rail = 1000): { plan: StagePlan; solid: Solid } => {
  const s = { ...STEPS, ...over };
  const plan = must(stageSteps(s), "steps' plan");
  return { plan, solid: must(stepsBody(s, plan, rail), "steps") };
};
/** the height of the highest level face over (x, y) */
function topAt(solid: Solid, x: number, y: number): number {
  let best = -Infinity;
  for (const f of solid) {
    const pts: [number, number, number][] = [];
    for (let i = 0; i < f.length; i += 3) pts.push([f[i], f[i + 1], f[i + 2]]);
    if (Math.max(...pts.map((p) => p[2])) - Math.min(...pts.map((p) => p[2])) > 1e-6) continue;
    let inside = false;
    pts.forEach(([ax, ay], i) => {
      const [bx, by] = pts[(i + 1) % pts.length];
      if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) inside = !inside;
    });
    if (inside) best = Math.max(best, pts[0][2]);
  }
  return best;
}
for (const structure of ["simple", "solid", "open", "frame", "selfAdjusting"] as const) {
  for (const topStep of [false, true]) {
    for (const stringerType of ["inside", "outside"] as const) {
      const { plan, solid } = steps({ structure, topStep, stringerType });
      const what = `${structure} steps${topStep ? " with a top step" : ""}${structure === "open" ? `, ${stringerType} stringers` : ""}`;
      sound(solid, plan.outlines, what);
      const b = planBox([plan.outlines[0]]);
      const treads = topStep ? 4 : 3;
      const depth = (b.x1 - b.x0) / treads;
      const heights = Array.from({ length: treads }, (_, k) => topAt(solid, (k + 0.5) * depth, 13));
      ok(heights.every((z, k) => near(z, 600 - 150 * (k + (topStep ? 0 : 1)))), `${what}: treads fall by the riser, ${heights}`);
    }
  }
}
ok(near(volume(steps({}).solid), 1200 * 280 * (450 + 300 + 150)), "a solid flight's volume is its treads down to the floor");
{
  const { plan, solid } = steps({ structure: "open", left: true, right: true, extraRails: 1 }, 1100);
  sound(solid, plan.outlines, "steps with railings");
  ok(near(box(solid).z1, 600 + 1100), `railings reach their height over the stage: ${box(solid).z1}`);
  ok(typeof stepsBody({ ...STEPS, left: true }, must(stageSteps({ ...STEPS, left: true }), "plan"), 0) === "string", "railings 0 high are refused");
  for (const structure of ["simple", "open", "frame", "selfAdjusting"] as const) sound(steps({ structure, left: true, steps: 12, stageHeight: 2000, stringerLength: 4000, topStep: true }).solid, null, `a long ${structure} flight with a railing`);
}
ok(typeof stepsBody({ ...STEPS, stageHeight: 0 }, must(stageSteps(STEPS), "plan"), 1000) === "string", "steps 0 high are refused");
// low, steep and one-step flights hold together
for (const structure of ["simple", "open", "frame", "selfAdjusting"] as const) {
  for (const over of [{ stageHeight: 60 }, { steps: 1 }, { steps: 1, topStep: true, stageHeight: 100 }, { stageHeight: 3000, stringerLength: 3100 }, { width: 400 }]) {
    for (const stringerType of ["inside", "outside"] as const) sound(steps({ structure, stringerType, ...over }).solid, null, `${structure} (${stringerType}) steps ${JSON.stringify(over)}`);
  }
}

// ---- ramps
const RAMP: StageRamp = { structure: "simple", top: 600, bottom: 0, width: 1220, basis: "ratio", value: 12, legs: { structure: "legsBasic", diameter: 50, profile: "round", spacing: 1220, hideDeck: false }, left: false, right: false, extraRails: 0, arrow: "none", arrowSize: 300, textHeight: 50 };
const ramp = (over: Partial<StageRamp>, thick = 20, rail = 1000): { plan: StagePlan; solid: Solid } => {
  const r = { ...RAMP, ...over };
  const plan = must(stageRamp(r), "a ramp's plan");
  return { plan, solid: must(rampBody(r, plan, thick, rail), "a ramp") };
};
{
  const { plan, solid } = ramp({});
  sound(solid, plan.outlines, "a simple ramp");
  ok(near(volume(solid), (600 * 7200 * 1220) / 2, 1), `a 1:12 ramp 600 high is a wedge 7200 long: ${volume(solid)}`);
  const cut = ramp({ bottom: 200 });
  sound(cut.solid, cut.plan.outlines, "a ramp ending above the floor");
  ok(near(box(cut.solid).z1, 600) && near(volume(cut.solid), 400 * 12 * 1220 * 400, 1), "it stands on the floor under its low end");
  const legs = ramp({ structure: "legsBasic", bottom: 100 });
  sound(legs.solid, legs.plan.outlines, "a ramp on legs");
  ok(near(box(legs.solid).z1, 600) && near(box(legs.solid).z0, 0), "legs reach from the floor to the deck");
  sound(ramp({ structure: "legsBasic" }).solid, null, "a ramp on legs down to the floor");
  const rails = ramp({ structure: "legsBasic", left: true, right: true }, 20, 900);
  sound(rails.solid, rails.plan.outlines, "a ramp with railings");
  ok(near(box(rails.solid).z1, 1500), "its railings stand over the deck");
  ok(typeof rampBody({ ...RAMP, structure: "legsBasic" }, must(stageRamp({ ...RAMP, structure: "legsBasic" }), "plan"), 0, 1000) === "string", "a deck 0 thick is refused");
}

// ---- televisions
const ZONE: Coverage = { show: false, reference: "width", maxAngle: 45, near: 1.5, far: 6 };
for (const [type, aspect] of [["flat", 16 / 9], ["flat", 4 / 3], ["crt", 16 / 9], ["crtCurved", 4 / 3]] as const) {
  for (const stand of [false, true]) {
    const t: Television = { type, aspect, diagonal: 1400, stand, coverage: ZONE };
    const solid = must(televisionBody(t, 1000), "a television");
    const plan = must(television(t), "a television's plan");
    const what = `a ${type} television${stand ? " on a stand" : ""}`;
    sound(solid, plan.outlines, what);
    const b = box(solid);
    const { height } = imageSize(1400, aspect);
    ok(near(b.z0, stand && type === "flat" ? 0 : 1000), `${what}: its underside ${b.z0}`);
    ok(b.z1 - 1000 > height && b.z1 - 1000 < height * 1.3, `${what}: a casing round its picture, ${b.z1 - 1000} against ${height}`);
  }
}
ok(near(box(must(televisionBody({ type: "flat", aspect: 16 / 9, diagonal: 1400, stand: true, coverage: ZONE }, 0), "tv")).z0, 0), "a television on the floor needs no stand under it");

// ---- screens
const SCREEN: VideoScreen = { type: "front", width: 4000, height: 2250, frame: "border", borderLeft: 150, borderRight: 100, frameDepth: 75, support: "none", feet: "both", caseDepth: 200, motor: "none", centreline: false, projector: false, cone: false, throwRatio: 1.5, coverage: ZONE };
const HEIGHTS: ScreenHeights = { bottom: 1000, borderTop: 200, borderBottom: 50 };
for (const type of ["front", "rear", "led"] as const) {
  for (const frame of ["none", "frame", "border"] as const) {
    for (const support of ["none", "goalpost", "tripod", "rollDown", "rollUp"] as const) {
      const s: VideoScreen = { ...SCREEN, type, frame, support };
      const { solid, rays } = videoScreenBody(s, HEIGHTS);
      const what = `a ${type} screen, ${frame}, ${support}`;
      const plan = must(videoScreen(s), "a screen's plan");
      sound(solid, support === "tripod" ? null : [...plan.outlines, ...plan.lines], what);
      const high = 1000 + 2250 + (frame === "none" ? 0 : 250);
      const b = box(solid);
      ok(near(b.z1, support === "rollDown" ? high + 200 : high), `${what}: its top ${b.z1}`);
      ok(near(b.z0, support === "goalpost" ? 0 : support === "rollUp" ? 800 : support === "tripod" ? b.z0 : 1000), `${what}: its lowest ${b.z0}`);
      ok(rays.length === 0, `${what}: no cone unless asked for`);
    }
  }
}
for (const type of ["front", "rear"] as const) {
  const { solid, rays } = videoScreenBody({ ...SCREEN, type, projector: true, cone: true }, HEIGHTS);
  sound(solid, null, `a ${type} screen and its projector`);
  const lens = rays[0][1];
  ok(rays.length === 2 && near(lens[2], 1000 + 50 + 1125), `the lens is level with the image's middle: ${lens}`);
  ok(type === "front" ? near(lens[1], -6000) : lens[1] > 6000, `thrown from 1.5 widths ${type === "front" ? "in front" : "behind"}: ${lens[1]}`);
  ok(rays.flat().every((p) => p[2] >= 1050 - 1e-6 && p[2] <= 3300 + 1e-6), "the cone fits the image's height");
}
ok(videoScreenBody({ ...SCREEN, type: "led", projector: true, cone: true }, HEIGHTS).rays.length === 0, "an LED screen has no projector");
{
  const b: BlendedScreen = { screen: { ...SCREEN, width: 12000, height: 3000 }, projectorAspect: 16 / 9, overshoot: 0, areas: 3, throwRatio: 1.5, projectors: true, multiple: "single", horizSpace: 100, cones: true, centrelines: false };
  must(blendedScreen(b), "a blended screen's plan");
  const boxes = (m: BlendedScreen["multiple"]): number => (videoScreenBody(b.screen, HEIGHTS).solid.length, blendedScreenBody({ ...b, multiple: m }, HEIGHTS).solid.length - blendedScreenBody({ ...b, projectors: false }, HEIGHTS).solid.length) / box3(0, 0, 0, 1, 1, 1).length;
  ok(boxes("single") === 3 && boxes("stacked") === 6 && boxes("sideBySide") === 6, `three areas' projectors: ${boxes("single")}, ${boxes("stacked")}, ${boxes("sideBySide")}`);
  const body = blendedScreenBody(b, HEIGHTS);
  sound(body.solid, null, "a blended screen");
  ok(body.rays.length === 6, "a cone each");
  ok(blendedScreenBody({ ...b, projectors: false }, HEIGHTS).rays.length === 0, "none without projectors");
}

console.log(failed ? `${failed} of ${run} FAILED` : `all ${run} stage solid checks pass`);
process.exit(failed ? 1 : 0);
