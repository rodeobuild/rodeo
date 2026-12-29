// Checks the solid primitives (./prims3d.ts) on hand cases, with volumes from the faces (positive
// means outward): a unit BLOCK has volume 6 and a zero side a rectangle, a CYLIND has the volume of
// its polygon, a CONE with a point is a pyramid and a frustum has its polygon-frustum volume, a
// SPHERE is close to 4/3 pi r³, an ELBOW has its path length times its tube's area (Pappus), PYRAMID
// and the flat faces have their areas, LIN_, ARC and CIRCLE draw lines and no body, RESOL and TOLER change the
// number of segments, and a non-finite argument is counted, not drawn. Then every 3D script of the
// corpus (the sample projects' library parts, read through parse and run) runs with these commands
// and its warnings from them are counted, with the non-finite coordinates it makes (must be 0).
//   npx tsx packages/archicad/src/gdl/prims3d.check.ts        (from web/)
//   GDL_CORPUS=/path/to/gdl npx tsx packages/archicad/src/gdl/prims3d.check.ts   (to change the corpus folder)

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Expr } from "./ast.ts";
import { GdlSyntaxError } from "./ast.ts";
import { run } from "./interp.ts";
import { parse } from "./parser.ts";
import { signedVolume } from "./prisms.ts";
import "./prims2d.ts";
import "./prisms.ts";
import "./prims3d.ts";
import { commandOf, defaultState, Model3, num, PartMaterials, Plan2, Space, type Body, type DrawState, type Runtime, type Value } from "./runtime.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

// ---- a minimal runtime for hand cases ------------------------------------------------------------

function evalNum(e: Expr): number | null {
  switch (e.k) {
    case "num":
      return e.v;
    case "un": {
      const v = evalNum(e.e);
      return v === null ? null : e.op === "-" ? -v : v;
    }
    case "bin": {
      const a = evalNum(e.a), b = evalNum(e.b);
      if (a === null || b === null) return null;
      if (e.op === "+") return a + b;
      if (e.op === "-") return a - b;
      if (e.op === "*") return a * b;
      if (e.op === "/") return a / b;
      return null;
    }
    default:
      return null;
  }
}

function makeRuntime(state: DrawState = defaultState()): { rt: Runtime; model: Model3; warnings: string[] } {
  const space = new Space();
  const model = new Model3(space);
  const plan = new Plan2(space);
  const warnings: string[] = [];
  const rt: Runtime = {
    script: "3d",
    spend: () => {},
    room: () => Infinity,
    space,
    model,
    plan,
    materials: new PartMaterials(),
    state,
    buffer: [],
    value: (e: Expr): Value => {
      const n = evalNum(e);
      if (n !== null) return n;
      if (e.k === "str") return e.v;
      return 0;
    },
    number: (e: Expr) => num(rt.value(e)),
    string: (e: Expr) => String(rt.value(e)),
    numbers: (args: readonly Expr[], from = 0) => args.slice(from).map((a) => num(rt.value(a))),
    keyword: () => null,
    assign: () => {},
    attributeIndex: (_kind, name) => (name.length ? 100 + name.length : 0),
    warn: (what: string) => warnings.push(what),
  };
  return { rt, model, warnings };
}

const num_ = (v: number): Expr => ({ k: "num", v });
const rowsOf = (...r: number[][]): Expr[] => r.flat().map(num_);

/** Runs a command on the arguments; returns the bodies it made and its warnings. */
function run3(name: string, args: Expr[], state?: DrawState): { bodies: Body[]; wires: Model3["wires"]; warnings: string[] } {
  const { rt, model, warnings } = makeRuntime(state);
  const c = commandOf(name);
  if (!c) return { bodies: [], wires: [], warnings: [`no command ${name}`] };
  c(rt, args);
  return { bodies: model.out, wires: model.wires, warnings };
}

const volumeOf = (b: Body | undefined): number => (b ? signedVolume(b.faces.map((f) => ({ pts: f.pts }))) : NaN);

/** The Newell normal of a face: its length is twice the face's area, and it points by the corners' order. */
function newellOf(p: readonly (readonly number[])[]): number[] {
  const n = [0, 0, 0];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], c = p[(i + 1) % p.length];
    n[0] += (a[1] - c[1]) * (a[2] + c[2]);
    n[1] += (a[2] - c[2]) * (a[0] + c[0]);
    n[2] += (a[0] - c[0]) * (a[1] + c[1]);
  }
  return n;
}

const areaOf = (b: Body): number => b.faces.reduce((s, f) => s + Math.hypot(...newellOf(f.pts)) / 2, 0);

/** Whether each face of a convex body points away from the body's middle. */
function outward(b: Body): boolean {
  const all = b.faces.flatMap((f) => f.pts);
  const mid = [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k], 0) / all.length);
  return b.faces.every((f) => {
    const n = newellOf(f.pts);
    const cen = [0, 1, 2].map((k) => f.pts.reduce((s, q) => s + q[k], 0) / f.pts.length);
    return n[0] * (cen[0] - mid[0]) + n[1] * (cen[1] - mid[1]) + n[2] * (cen[2] - mid[2]) > 0;
  });
}

const finite = (b: Body): boolean => b.faces.every((f) => f.pts.every((p) => p.every(Number.isFinite)));

// ---- hand cases ----------------------------------------------------------------------------------

{
  const r = run3("BLOCK", [num_(1), num_(2), num_(3)]);
  check(r.bodies.length === 1 && r.bodies[0].closed && near(volumeOf(r.bodies[0]), 6, 1e-12), `BLOCK 1, 2, 3 is a closed box of volume 6 (got ${volumeOf(r.bodies[0]).toFixed(6)})`);
  check(r.bodies.length === 1 && outward(r.bodies[0]) && r.warnings.length === 0, "the box's faces point outward, with no warnings");
}
{
  const r = run3("BRICK", [num_(2), num_(2), num_(2)]);
  check(r.bodies.length === 1 && near(volumeOf(r.bodies[0]), 8, 1e-12), "BRICK 2, 2, 2 has volume 8");
}
{
  const zero = run3("BLOCK", [num_(0), num_(0), num_(0)]);
  check(zero.bodies.length === 0 && zero.warnings.length === 0, "a zero BLOCK makes nothing and warns nothing");
  const flat = run3("BLOCK", [num_(1), num_(2), num_(0)]);
  check(flat.bodies.length === 1 && flat.bodies[0].closed === false && flat.bodies[0].faces.length === 1 && flat.warnings.length === 0, "BLOCK with one zero side is one open rectangle");
  check(flat.bodies.length === 1 && near(areaOf(flat.bodies[0]), 2, 1e-12), "that rectangle has area 2");
}
{
  const r = run3("BLOCK", [num_(1), num_(1), num_(1)], { ...defaultState(), material: 7 });
  check(r.bodies[0].faces.every((f) => f.material === 7), "faces take the current material");
}
{
  // CYLIND h=2 r=1 at RESOL 36: the 36-gon's area is 18 sin 10 degrees, times the height.
  const r = run3("CYLIND", [num_(2), num_(1)]);
  const ideal = 18 * Math.sin((10 * Math.PI) / 180) * 2;
  check(r.bodies.length === 1 && r.bodies[0].closed && near(volumeOf(r.bodies[0]), ideal, 1e-9), `CYLIND 2, 1 has the 36-gon's volume ${ideal.toFixed(6)} (got ${volumeOf(r.bodies[0]).toFixed(6)})`);
  check(r.bodies.length === 1 && outward(r.bodies[0]), "the cylinder's faces point outward");
}
{
  const zero = run3("CYLIND", [num_(0), num_(1)]);
  check(zero.bodies.length === 0 && zero.warnings.length === 0, "a zero-height CYLIND makes nothing (a circle is a wire) and warns nothing");
  const r0 = run3("CYLIND", [num_(1), num_(0)]);
  check(r0.bodies.length === 0 && r0.warnings.length === 0, "a zero-radius CYLIND makes nothing and warns nothing");
}
{
  // CONE with a point: a pyramid on the 36-gon base of radius 1, height 2: a third of base area times height.
  const base = 18 * Math.sin((10 * Math.PI) / 180);
  const r = run3("CONE", [num_(2), num_(1), num_(0), num_(90), num_(90)]);
  check(r.bodies.length === 1 && near(volumeOf(r.bodies[0]), (base * 2) / 3, 1e-9), `CONE 2, 1, 0 is a pyramid of its 36-gon base (got ${volumeOf(r.bodies[0]).toFixed(6)})`);
  // A frustum of two similar polygons (radii 1 and 0.5, height 3): (h/3)(A1 + A2 + sqrt(A1 A2)).
  const f = run3("CONE", [num_(3), num_(1), num_(0.5), num_(90), num_(90)]);
  const A1 = base, A2 = base * 0.25;
  const ideal = A1 + A2 + Math.sqrt(A1 * A2);
  check(f.bodies.length === 1 && near(volumeOf(f.bodies[0]), ideal, 1e-9), `CONE 3, 1, 0.5 is a frustum (got ${volumeOf(f.bodies[0]).toFixed(6)} vs ${ideal.toFixed(6)})`);
  check(f.bodies.length === 1 && outward(f.bodies[0]), "the frustum's faces point outward");
}
{
  const r = run3("CONE", [num_(0), num_(1), num_(0.5), num_(90), num_(90)]);
  check(r.bodies.length === 1 && r.bodies[0].closed === false && near(areaOf(r.bodies[0]), 18 * Math.sin((10 * Math.PI) / 180) * (1 - 0.25), 1e-9), "CONE with height 0 is an annulus of the two polygons' area");
  const inc = run3("CONE", [num_(1), num_(1), num_(0), num_(60), num_(90)]);
  check(inc.warnings.length === 1, "a CONE with an end inclination other than 90 is counted");
}
{
  // SPHERE r=1: the segmented sphere is within 2% of 4/3 pi.
  const r = run3("SPHERE", [num_(1)]);
  const ideal = (4 / 3) * Math.PI;
  check(r.bodies.length === 1 && r.bodies[0].closed && Math.abs(volumeOf(r.bodies[0]) - ideal) / ideal < 0.02, `SPHERE 1 has about 4/3 pi (got ${volumeOf(r.bodies[0]).toFixed(5)} vs ${ideal.toFixed(5)})`);
  check(r.bodies.length === 1 && outward(r.bodies[0]), "the sphere's faces point outward");
  check(run3("SPHERE", [num_(0)]).bodies.length === 0, "a zero SPHERE makes nothing");
}
{
  // ELLIPS h=1 r=1: a half ellipsoid of volume 2/3 pi.
  const r = run3("ELLIPS", [num_(1), num_(1)]);
  const ideal = (2 / 3) * Math.PI;
  check(r.bodies.length === 1 && r.bodies[0].closed && Math.abs(volumeOf(r.bodies[0]) - ideal) / ideal < 0.03, `ELLIPS 1, 1 is a half ellipsoid of volume 2/3 pi (got ${volumeOf(r.bodies[0]).toFixed(5)})`);
  check(r.bodies.length === 1 && outward(r.bodies[0]), "the half ellipsoid's faces point outward");
}
{
  // ELBOW r1=1, 90 degrees, r2=0.1: Pappus: the path's length (pi/2) times the tube's polygon area.
  const tube = 18 * Math.sin((10 * Math.PI) / 180) * 0.01;
  const ideal = (Math.PI / 2) * tube;
  const r = run3("ELBOW", [num_(1), num_(90), num_(0.1)]);
  check(r.bodies.length === 1 && r.bodies[0].closed && Math.abs(volumeOf(r.bodies[0]) - ideal) / ideal < 0.03, `ELBOW 1, 90, 0.1 has the Pappus volume ${ideal.toFixed(6)} (got ${volumeOf(r.bodies[0]).toFixed(6)})`);
  check(r.bodies.length === 1 && volumeOf(r.bodies[0]) > 0, "the elbow's faces point outward (positive volume)");
  check(run3("ELBOW", [num_(0), num_(90), num_(0.1)]).bodies.length === 0, "a zero-radius ELBOW makes nothing");
}
{
  // PYRAMID 4, 1, mask 21: a square base of circumradius 1 (area 2) and height 1: volume 2/3.
  const r = run3("PYRAMID", [num_(4), num_(1), num_(21)]);
  check(r.bodies.length === 1 && r.bodies[0].closed && near(volumeOf(r.bodies[0]), 2 / 3, 1e-9), `PYRAMID 4, 1, 21 has volume 2/3 (got ${volumeOf(r.bodies[0]).toFixed(6)})`);
  check(r.bodies.length === 1 && outward(r.bodies[0]), "the pyramid's faces point outward");
}
{
  const r = run3("RECT", [num_(2), num_(3)]);
  check(r.bodies.length === 1 && r.bodies[0].closed === false && near(areaOf(r.bodies[0]), 6, 1e-12), "RECT 2, 3 is an open face of area 6");
  check(r.bodies.length === 1 && r.bodies[0].faces.every((f) => f.pts.every((p) => p[2] === 0)), "RECT lies in the x-y plane, facing +z");
}
{
  // POLY_: a square of side 4 with a square hole of side 2 (the hole's first point repeated with status -1): area 12.
  const r = run3("POLY_", [num_(10), ...rowsOf([0, 0, 15], [4, 0, 15], [4, 4, 15], [0, 4, 15], [0, 0, -1], [1, 1, 15], [1, 3, 15], [3, 3, 15], [3, 1, 15], [1, 1, -1])]);
  const area = r.bodies.length ? areaOf(r.bodies[0]) : NaN;
  check(near(area, 12, 1e-9), `POLY_ with a hole has the frame's area 12 (got ${area.toFixed(6)})`);
  check(r.warnings.length === 0, "the polygon with its hole raises no warnings");
  check(r.bodies.length === 1 && r.bodies[0].faces.every((f) => f.pts.every((p) => p[2] === 0)), "POLY_ stays in the x-y plane");
}
{
  // POLY of a unit square given clockwise: its faces still point +z.
  const r = run3("POLY", [num_(4), num_(0), num_(0), num_(0), num_(1), num_(1), num_(1), num_(1), num_(0)]);
  check(r.bodies.length === 1 && near(areaOf(r.bodies[0]), 1, 1e-12) && r.bodies[0].faces.every((f) => newellOf(f.pts)[2] > 0), "POLY of a clockwise square faces +z");
}
{
  // PLANE: a triangle (0,0,0), (1,0,0), (0,1,1): area sqrt(2)/2, its normal along (0,-1,1).
  const r = run3("PLANE", [3, 0, 0, 0, 1, 0, 0, 0, 1, 1].map(num_));
  check(r.bodies.length === 1 && near(areaOf(r.bodies[0]), Math.SQRT2 / 2, 1e-9), `PLANE of a tilted triangle has area sqrt 2 / 2 (got ${r.bodies.length ? areaOf(r.bodies[0]).toFixed(6) : "none"})`);
  check(r.bodies.length === 1 && r.bodies[0].faces.every((f) => { const n = newellOf(f.pts); return n[0] * 0 + n[1] * -1 + n[2] * 1 > 0; }), "the tilted triangle's faces follow its own normal");
}
{
  // PLANE_: a unit square on the plane z = x (its nodes (0,0,0), (1,0,1), (1,1,1), (0,1,0)): area sqrt 2.
  const r = run3("PLANE_", [num_(4), num_(0), num_(0), num_(0), num_(15), num_(1), num_(0), num_(1), num_(15), num_(1), num_(1), num_(1), num_(15), num_(0), num_(1), num_(0), num_(15)]);
  check(r.bodies.length === 1 && near(areaOf(r.bodies[0]), Math.SQRT2, 1e-9), `PLANE_ of a square on z = x has area sqrt 2 (got ${r.bodies.length ? areaOf(r.bodies[0]).toFixed(6) : "none"})`);
}
{
  const outs = ["TEXT", "PICTURE", "LIGHT"].map((n) => run3(n, [num_(1), num_(0), num_(90)]));
  check(outs.every((r) => r.bodies.length === 0 && r.wires.length === 0 && r.warnings.length === 0), "the text, picture and light commands draw nothing and warn nothing");
}
{
  // LIN_: its two ends, in the pen in effect; ARC and CIRCLE: points on the circle, from and to the angles given
  const lin = run3("LIN_", [1, 2, 3, 4, 5, 6].map(num_), { ...defaultState(), pen: 7 });
  check(lin.bodies.length === 0 && JSON.stringify(lin.wires) === '[{"pts":[[1,2,3],[4,5,6]],"pen":7}]', `LIN_ is a line in its pen, no body (${JSON.stringify(lin.wires)})`);
  const none = run3("LIN_", [1, 2, 3, 1, 2, 3].map(num_));
  check(none.wires.length === 0 && none.warnings.length === 0, "a LIN_ of no length draws nothing");
  const bad = run3("LIN_", [num_(1), num_(2), num_(3), num_(NaN), num_(5), num_(6)]);
  check(bad.wires.length === 0 && bad.warnings.length === 1, "a LIN_ to a point that is no number is counted, not drawn");
  const arc = run3("ARC", [2, 270, 90].map(num_));
  const [a, b] = [arc.wires[0]?.pts[0], arc.wires[0]?.pts[arc.wires[0].pts.length - 1]];
  check(arc.wires.length === 1 && arc.wires[0].pts.length === 19 && near(a[1], -2, 1e-9) && near(b[1], 2, 1e-9) && arc.wires[0].pts.every((p) => near(Math.hypot(p[0], p[1]), 2, 1e-9) && p[0] > -1e-9 && p[2] === 0), "ARC 2, 270, 90 runs anticlockwise through 0 degrees, 18 of RESOL 36's segments");
  const round = run3("CIRCLE", [num_(3)]);
  check(round.wires.length === 1 && round.wires[0].pts.length === 37 && round.wires[0].pts.every((p) => near(Math.hypot(p[0], p[1]), 3, 1e-9)) && near(round.wires[0].pts[36][0], 3, 1e-9), "CIRCLE 3 is one line all the way round");
}
{
  const armc = run3("ARMC", [num_(1), num_(1), num_(1), num_(1), num_(1), num_(90)]);
  check(armc.bodies.length === 0 && armc.warnings.length === 1, "ARMC is counted as not drawn yet");
}
{
  // RESOL: a CYLIND's faces are 3 per segment (a side and two caps); RESOL 12 gives 36, RESOL 36 gives 108.
  const s12 = defaultState();
  s12.resol = 12;
  const a = run3("CYLIND", [num_(1), num_(1)], s12);
  const b = run3("CYLIND", [num_(1), num_(1)]);
  check(a.bodies[0].faces.length === 36 && b.bodies[0].faces.length === 108, `RESOL sets the segments (${a.bodies[0].faces.length} and ${b.bodies[0].faces.length} faces)`);
  // TOLER: a chord error of 0.001 on a radius of 1 needs about 71 segments, more than RESOL 36 gives.
  const st = defaultState();
  st.toler = 0.001;
  const t = run3("CYLIND", [num_(1), num_(1)], st);
  check(t.bodies[0].faces.length > 108, `TOLER divides the arcs finer (${t.bodies[0].faces.length} faces)`);
}
{
  // A non-finite argument is counted and draws nothing; it never throws.
  const r = run3("CYLIND", [num_(Infinity), num_(1)]);
  check(r.bodies.length === 0 && r.warnings.length === 1, "an infinite height is counted, not drawn");
  const s = run3("BLOCK", [num_(NaN), num_(1), num_(1)]);
  check(s.bodies.every(finite), "a NaN argument never makes a non-finite coordinate");
}

// ---- the corpus: every 3D script that uses these commands -----------------------------------------

const corpus = process.env.GDL_CORPUS ?? "";
const MINE = ["BLOCK", "BRICK", "CYLIND", "CONE", "SPHERE", "ELLIPS", "ELBOW", "PYRAMID", "ARMC", "ARME", "RECT", "POLY_", "POLY", "PLANE_", "PLANE", "CIRCLE", "ARC", "LIN_", "TEXT", "PICTURE", "LIGHT"];
const mine = (w: string): boolean => MINE.some((n) => w === n || w.startsWith(`${n} `) || w.startsWith(`${n}(`));

if (existsSync(corpus)) {
  const files: string[] = [];
  for (const project of readdirSync(corpus)) {
    const lib = join(corpus, project, "lib");
    if (!existsSync(lib)) continue;
    for (const f of readdirSync(lib)) if (f.endsWith(".3DSC.gdl")) files.push(join(lib, f));
  }
  let scripts = 0, syntax = 0, bodies = 0, closed = 0, negative = 0, nonFinite = 0;
  const warnings = new Map<string, number>();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!/\b(BLOCK|BRICK|CYLIND|CONE|SPHERE|ELLIPS|ELBOW|PYRAMID|ARMC|ARME|RECT|POLY_?|PLANE_?|CIRCLE|ARC|LIN_|TEXT|PICTURE|LIGHT)\b/i.test(text)) continue;
    let program;
    try {
      program = parse(text);
    } catch (err) {
      if (err instanceof GdlSyntaxError) syntax++;
      continue;
    }
    scripts++;
    const space = new Space();
    const model = new Model3(space);
    const plan = new Plan2(space);
    const counted = new Map<string, number>();
    try {
      run(program, { script: "3d", vars: new Map(), globals: new Map(), space, model, plan, state: defaultState(), buffer: [], warnings: counted });
    } catch {
      counted.set("(run threw)", 1);
    }
    for (const [w, n] of counted) if (mine(w) || w.includes("(run threw)")) warnings.set(w, (warnings.get(w) ?? 0) + n);
    for (const b of model.out) {
      bodies++;
      if (b.closed) {
        closed++;
        if (volumeOf(b) < 0) negative++;
      }
      if (!finite(b)) nonFinite++;
    }
  }
  console.log(`info ${files.length} 3D scripts, ${scripts} use these commands, ${syntax} the parser refuses, ${bodies} bodies (${closed} closed, ${negative} closed with negative volume)`);
  const total = [...warnings.values()].reduce((a, b) => a + b, 0);
  console.log(`info ${total} warnings from these commands${total ? ": " + [...warnings].map(([w, n]) => `${w.slice(0, 80)} x${n}`).join("; ") : ""}`);
  check(nonFinite === 0, `no body in the corpus has a non-finite coordinate (${nonFinite})`);
  check(scripts > 0, "the corpus scripts run through the parser and interpreter");
} else {
  console.log(`info no corpus at ${corpus}; the real-script run is skipped`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
