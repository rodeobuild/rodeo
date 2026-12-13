// Checks for the end cuts of a curved wall (StartCut, EndCut): the plan and solids clipped to the kept side, the end faces
// on their lines, the plan area against the integral of each radius's angle, the volumes against the plan, the openings
// held off a cut, and an empty cut left as it was. Run: npx tsx src/features/building/curvedCut.check.ts

import type { Pt } from "@rodeo.build/vwx";
import { contextOf, renderBuilding } from "./engine.ts";
import { curvedWall, formatCut, parseCut, type Cut } from "./kinds/curvedWall.ts";
import { layersThickness, parseLayers } from "./layers.ts";
import { volume } from "./kit.ts";
import { WALL_BUILD_UPS } from "./wallBuildUps.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

// a quarter arc, centre at the origin, radius R, from the x axis round to the y axis (counter-clockwise, 90 degrees)
const R = 2000;
const HEIGHT = 2700;
const PATH = JSON.stringify([{ x: R, y: 0 }, { x: R * Math.SQRT1_2, y: R * Math.SQRT1_2 }, { x: 0, y: R }]);
const T = layersThickness(parseLayers(WALL_BUILD_UPS[0].layers));
const CAP = 3 * T / R; // the arc's reach past an end, radians (the code's cap, in mm, over the radius)
const ctx = contextOf(50, "Millimeters");
const RI = R - T / 2;
const RO = R + T / 2;
const HALF_PI = Math.PI / 2;

const sideOf = (c: Cut, q: Pt): number => c.d.x * (q.y - c.p.y) - c.d.y * (q.x - c.p.x);
const cut = (px: number, py: number, dx: number, dy: number): Cut => ({ p: { x: px, y: py }, d: { x: dx, y: dy } });

function build(extra: Record<string, string> = {}, openings = "") {
  return renderBuilding(curvedWall, { Path: PATH, Height: HEIGHT, Openings: openings, ...extra }, ctx);
}
function polys(b: ReturnType<typeof build>): Pt[][] {
  return b.plan.flatMap((i) => {
    const s = i.shape as { kind: string; points?: Pt[] };
    return s.kind === "polygon" && s.points ? [s.points] : [];
  });
}
function area(p: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i];
    const n = p[(i + 1) % p.length];
    a += q.x * n.y - n.x * q.y;
  }
  return Math.abs(a) / 2;
}
const angleOf = (p: Pt): number => Math.atan2(p.y, p.x);

// the angle at radius r where the cut's line is crossed, searched from `from` in direction dir (+1 or -1) out past the arc
function crossAngle(r: number, c: Cut, from: number, dir: 1 | -1): number {
  const f = (a: number): number => sideOf(c, { x: r * Math.cos(a), y: r * Math.sin(a) });
  const span = HALF_PI + CAP;
  let prev = from;
  const steps = 20000;
  for (let k = 1; k <= steps; k++) {
    const a = from + dir * span * (k / steps);
    if (f(a) < 0) {
      let lo = prev;
      let hi = a;
      for (let i = 0; i < 80; i++) {
        const m = (lo + hi) / 2;
        if (f(m) >= 0) lo = m;
        else hi = m;
      }
      return (lo + hi) / 2;
    }
    prev = a;
  }
  return from + dir * span;
}

// the kept area by integrating, over each radius of the wall, the angle the wall covers there (Simpson over the radius)
function analyticArea(startCut: Cut | null, endCut: Cut | null): number {
  const g = (r: number): number => {
    const lo = startCut ? crossAngle(r, startCut, HALF_PI, -1) : 0;
    const hi = endCut ? crossAngle(r, endCut, 0, 1) : HALF_PI;
    return r * (hi - lo);
  };
  const n = 400;
  const h = (RO - RI) / n;
  let s = g(RI) + g(RO);
  for (let i = 1; i < n; i++) s += g(RI + i * h) * (i % 2 ? 4 : 2);
  return (s * h) / 3;
}

// the end face each layer's polygon has on a cut: its vertices on the line, which must be two, and on the kept side
function endFaceOk(ps: Pt[][], c: Cut): boolean {
  return ps.every((p) => {
    const on = p.filter((q) => Math.abs(sideOf(c, q)) <= 1e-6);
    const kept = p.every((q) => sideOf(c, q) >= -1e-6);
    return kept && on.length === 2 && on[0] !== on[1];
  });
}

// ---- parsing ----
{
  const c = cut(1.5, -2.25, 0.6, 0.8);
  const back = parseCut(formatCut(c));
  check(back !== null && near(back.p.x, 1.5, 1e-12) && near(back.d.y, 0.8, 1e-12), "a cut round-trips through its text");
  check(parseCut("") === null && parseCut("1,2,3") === null && parseCut("0,0,0,0") === null, "an empty, short or zero-direction cut reads as none");
}

// ---- an empty cut is no cut: the same solids and plan as a wall with no StartCut or EndCut at all ----
{
  const plain = JSON.stringify(build());
  const empty = JSON.stringify(build({ StartCut: "", EndCut: "" }));
  check(plain === empty, "an empty StartCut and EndCut give the wall it gave before the field existed");
}

// ---- case 1: the end of the 90 degree arc cut 30 degrees off its radial, the wall kept on the left of d ----
const E = { x: 0, y: R };
const d30 = { x: -Math.sin(Math.PI / 6), y: -Math.cos(Math.PI / 6) };
const endCut30 = cut(E.x, E.y, d30.x, d30.y);
{
  const b = build({ EndCut: formatCut(endCut30) });
  const ps = polys(b);
  const layers = b.solids.length;
  check(ps.length === layers && layers > 0, `one plan polygon per layer (${ps.length} for ${layers} layers)`);
  check(endFaceOk(ps, endCut30), "every layer's end is one face on the cut line, with the wall on its kept side, to 1e-6 mm");
  // the end face runs across the whole wall: its two ends lie on the faces, between the inner and outer radius
  let radiiOk = true;
  for (const p of ps) {
    for (const q of p.filter((q) => Math.abs(sideOf(endCut30, q)) <= 1e-6)) {
      const r = Math.hypot(q.x, q.y);
      if (r < RI - 1e-6 || r > RO + 1e-6) radiiOk = false;
    }
  }
  check(radiiOk, "the end face's ends lie between the wall's inner and outer faces");
  // the end face lies along the cut line, not across it: its direction is the cut's
  const seg = ps[0].filter((q) => Math.abs(sideOf(endCut30, q)) <= 1e-6);
  const dir = { x: seg[1].x - seg[0].x, y: seg[1].y - seg[0].y };
  const dl = Math.hypot(dir.x, dir.y);
  check(dl > 1 && Math.abs(dir.x * d30.y - dir.y * d30.x) / dl <= 1e-9, `the end face is along the cut, ${dl.toFixed(3)} mm long (thickness ${T} mm at 30 degrees off radial: ${(T / Math.cos(Math.PI / 6)).toFixed(3)} mm across)`);
  // the arc runs past its radial end to reach the cut, and no further than the cap
  const reach = Math.max(...ps.flat().map((q) => angleOf(q)));
  check(reach > HALF_PI + 1e-6 && reach <= HALF_PI + CAP + 1e-9, `the arc runs past 90 degrees to reach the cut: ${((reach - HALF_PI) * 180 / Math.PI).toFixed(3)} degrees beyond, within the ${(CAP * 180 / Math.PI).toFixed(3)} degree cap`);
  // the plan's area against the integral over the radii
  const planArea = ps.reduce((s, p) => s + area(p), 0);
  const exact = analyticArea(null, endCut30);
  const rel = Math.abs(planArea - exact) / exact;
  check(rel <= 0.0025, `plan area ${planArea.toFixed(1)} mm2 against the analytic ${exact.toFixed(1)} mm2 (relative ${(rel * 100).toFixed(4)} %, tolerance 0.25 % for chords)`);
  // the layers' volumes sum to their plan areas times the height
  let volSum = 0;
  let expect = 0;
  // each layer's own height: its top and bottom offsets come off the wall's height
  const defs = parseLayers(WALL_BUILD_UPS[0].layers);
  b.solids.forEach((part, li) => {
    volSum += volume(part.faces);
    expect += area(ps[li]) * (HEIGHT - defs[li].topOffset - defs[li].bottomOffset);
  });
  check(near(volSum, expect, expect * 1e-6), `layer volumes ${volSum.toFixed(0)} mm3 sum to plan area times height ${expect.toFixed(0)} (to 1e-6)`);
}

// ---- case 2: a radial cut inside the wall at 45 degrees: the wall stops there and the pieces past it are dropped ----
{
  const a = Math.PI / 4;
  const inside = cut(R * Math.cos(a), R * Math.sin(a), -Math.cos(a), -Math.sin(a));
  const b = build({ EndCut: formatCut(inside) });
  const ps = polys(b);
  check(ps.every((p) => p.every((q) => angleOf(q) <= a + 1e-6)), "no vertex lies past the 45 degree cut: the wall stops there");
  check(ps.every((p) => area(p) > 0), "no empty or sliver piece is left past the cut");
  const planArea = ps.reduce((s, p) => s + area(p), 0);
  const exact = analyticArea(null, inside);
  const rel = Math.abs(planArea - exact) / exact;
  check(rel <= 0.0025, `45 degree wall area ${planArea.toFixed(1)} mm2 against the analytic ${exact.toFixed(1)} mm2 (relative ${(rel * 100).toFixed(4)} %)`);
  // openings: the cut end is measured against the opening, a width and 100 mm more from its middle
  const endS = R * a;
  check(!refused(() => build({ EndCut: formatCut(inside) }, "500 | 900 | 2100 | 0")), "an opening 1070 mm from the cut end is kept");
  const tooClose = refusal(() => build({ EndCut: formatCut(inside) }, "600 | 900 | 2100 | 0"));
  check(tooClose === "An opening is too close to a cut end of the wall.", `an opening closer than its width plus 100 mm to the cut is refused (${tooClose})`);
  check(endS > 1500 && !refused(() => build({ EndCut: formatCut(inside) }, "500 | 900 | 2100 | 0")), "the same opening is kept without the cut as well");
}

// ---- case 3: a start cut, radial at the start (the wall kept on the side of d): the wall starts at the cut ----
// radial at the start: the line along the radius through the start point, the wall kept on the side of +y
const startCut = cut(R, 0, 1, 0);
{
  const b = build({ StartCut: formatCut(startCut) });
  const ps = polys(b);
  check(endFaceOk(ps, startCut), "the start cut is one face on its line, the wall on its kept side");
  const planArea = ps.reduce((s, p) => s + area(p), 0);
  const exact = analyticArea(startCut, null);
  check(near(planArea, exact, exact * 0.0025), `start cut area ${planArea.toFixed(1)} mm2 against the analytic ${exact.toFixed(1)} mm2`);
}

// ---- case 4: both ends cut, 30 degrees at the end and radial at the start ----
{
  const b = build({ StartCut: formatCut(startCut), EndCut: formatCut(endCut30) });
  const ps = polys(b);
  const planArea = ps.reduce((s, p) => s + area(p), 0);
  const exact = analyticArea(startCut, endCut30);
  check(endFaceOk(ps, endCut30) && near(planArea, exact, exact * 0.0025), `both ends cut: area ${planArea.toFixed(1)} mm2 against the analytic ${exact.toFixed(1)} mm2, both faces on their lines`);
}

// ---- helpers for the refusals, after the cases that use them ----
function refusal(run: () => unknown): string {
  try {
    run();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
}
function refused(run: () => unknown): boolean {
  return refusal(run) !== "";
}

console.log(failures ? `${failures} check(s) failed` : "all curved cut checks pass");
process.exitCode = failures ? 1 : 0;
