// Checks the prism commands (./prisms.ts) on hand cases, with volumes from the faces (positive
// means outward): a unit square PRISM_ has volume 1 and every face points away from the body's
// middle, a square with a square hole gives the frame's volume, a circle by centre and a 4000 row
// has the area of its 36-gon, a tangential arc and an invisible side status (the body is open),
// CPRISM_ takes its top, bottom and side materials, SPRISM_ with a 45-degree top plane has the
// volume of its wedge, and BPRISM_ bends its profile round the radius. Then every 3D script of the
// corpus (the sample projects' library parts, read through parse and run) runs with these commands
// and its warnings from them are counted; no part's text is printed.
//   npx tsx packages/archicad/src/gdl/prisms.check.ts        (from web/)
//   GDL_CORPUS=/path/to/gdl npx tsx packages/archicad/src/gdl/prisms.check.ts   (to change the corpus folder)

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Expr } from "./ast.ts";
import { GdlSyntaxError } from "./ast.ts";
import { run } from "./interp.ts";
import { parse } from "./parser.ts";
import { signedVolume } from "./prisms.ts";
import { commandOf, defaultState, Model3, num, PartMaterials, Plan2, Space, type Body, type Runtime, type Value } from "./runtime.ts";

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

function makeRuntime(): { rt: Runtime; model: Model3; warnings: string[] } {
  const space = new Space();
  const model = new Model3(space);
  const plan = new Plan2(space);
  const warnings: string[] = [];
  const state = defaultState();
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
    // Hand cases name materials; each name gets its own index so the check can tell them apart.
    attributeIndex: (_kind, name) => (name.length ? 100 + name.length : 0),
    warn: (what: string) => warnings.push(what),
  };
  return { rt, model, warnings };
}

const num_ = (v: number): Expr => ({ k: "num", v });
const str_ = (v: string): Expr => ({ k: "str", v });
const cmd = (name: string) => commandOf(name);

/** Runs a 3D command on the given arguments and returns the one body it made (or fails the check). */
function bodyOf(name: string, args: Expr[]): { body: Body | undefined; warnings: string[] } {
  const { rt, model, warnings } = makeRuntime();
  const c = cmd(name);
  if (!c) return { body: undefined, warnings: [`no command ${name}`] };
  c(rt, args);
  return { body: model.out[0], warnings };
}

const volumeOf = (b: Body | undefined): number => (b ? signedVolume(b.faces.map((f) => ({ pts: f.pts }))) : NaN);

/** Whether each face of a convex body points away from the body's middle (its outward normal). */
function outward(b: Body): boolean {
  const all = b.faces.flatMap((f) => f.pts);
  const mid = [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k], 0) / all.length);
  return b.faces.every((f) => {
    const p = f.pts;
    const n = [0, 0, 0];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], c = p[(i + 1) % p.length];
      n[0] += (a[1] - c[1]) * (a[2] + c[2]);
      n[1] += (a[2] - c[2]) * (a[0] + c[0]);
      n[2] += (a[0] - c[0]) * (a[1] + c[1]);
    }
    const cen = [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length);
    return n[0] * (cen[0] - mid[0]) + n[1] * (cen[1] - mid[1]) + n[2] * (cen[2] - mid[2]) > 0;
  });
}

const rows = (...r: number[]): Expr[] => r.map(num_);

// ---- hand cases ----------------------------------------------------------------------------------

{
  const r = bodyOf("PRISM_", [num_(4), num_(1), ...rows(0, 0, 15, 1, 0, 15, 1, 1, 15, 0, 1, 15, 0, 0, -1)]);
  check(r.body !== undefined && near(volumeOf(r.body), 1, 1e-9), `a unit square PRISM_ has volume 1 (got ${volumeOf(r.body).toFixed(6)})`);
  check(r.body !== undefined && r.body.closed && outward(r.body), "the unit square's faces point outward and the body is closed");
  check(r.warnings.length === 0, "the square raises no warnings");
}
{
  // A square of side 4 with a square hole of side 2, height 1: area 12.
  const args = [num_(8), num_(1), ...rows(0, 0, 15, 4, 0, 15, 4, 4, 15, 0, 4, 15, 0, 0, -1, 1, 1, 15, 1, 3, 15, 3, 3, 15, 3, 1, 15, 1, 1, -1)];
  const r = bodyOf("PRISM_", args);
  check(r.body !== undefined && near(volumeOf(r.body), 12, 1e-6), `a square with a square hole has the frame's volume 12 (got ${volumeOf(r.body).toFixed(6)})`);
}
{
  // A circle of radius 0.5 by centre (900) and a full-circle row (4000 with r, 360, and bits 15), height 1.
  // The full-circle row carries bits 15 (the side is drawn); a 4000 row with no bits would leave the side out.
  const args = [num_(3), num_(1), num_(0.5), num_(0), num_(15), num_(0), num_(0), num_(900), num_(0.5), num_(360), num_(4015)];
  const r = bodyOf("PRISM_", args);
  const ideal = Math.PI * 0.25;
  check(r.body !== undefined && Math.abs(volumeOf(r.body) - ideal) / ideal < 0.01, `a circle prism has the area of its 36-gon (got ${volumeOf(r.body).toFixed(5)} vs ${ideal.toFixed(5)})`);
}
{
  // A tangential arc from (1,0) along +x to (2,1), closed by a straight line back to the start.
  const args = [num_(5), num_(1), ...rows(0, 0, 15, 1, 0, 15, 2, 1, 1000, 0, 1, 15, 0, 0, -1)];
  const r = bodyOf("PRISM_", args);
  check(r.body !== undefined && volumeOf(r.body) > 0 && r.body.faces.length > 4, `a tangential arc prism has positive volume (got ${volumeOf(r.body).toFixed(5)})`);
}
{
  // Side 0 without its side bit: the body is open, the others still stand.
  const args = [num_(4), num_(1), ...rows(0, 0, 7, 1, 0, 15, 1, 1, 15, 0, 1, 15, 0, 0, -1)];
  const r = bodyOf("PRISM_", args);
  check(r.body !== undefined && r.body.closed === false, "a side without its side bit leaves the body open");
  check(r.body !== undefined && r.body.faces.length === 2 + 2 + 3, `the other three sides and both caps stand (got ${r.body?.faces.length} faces)`);
}
{
  // CPRISM_ top 1, bottom 2, side: the name "abc" (3 letters), so 103; the square's sides take the per-row material.
  const top = 7, bottom = 9;
  const args = [num_(top), num_(bottom), str_("side"), num_(4), num_(1), ...rows(0, 0, 15, 1, 0, 15, 1, 1, 15, 0, 1, 15, 0, 0, -1)];
  const r = bodyOf("CPRISM_", args);
  const mats = new Set((r.body?.faces ?? []).map((f) => f.material));
  const bottomFaces = (r.body?.faces ?? []).filter((f) => f.pts.every((p) => near(p[2], 0, 1e-12)));
  const topFaces = (r.body?.faces ?? []).filter((f) => f.pts.every((p) => near(p[2], 1, 1e-12)));
  check(bottomFaces.length === 2 && bottomFaces.every((f) => f.material === bottom), "CPRISM_: the bottom faces take the second material");
  check(topFaces.length === 2 && topFaces.every((f) => f.material === top), "CPRISM_: the top faces take the first material");
  check(mats.has(104) && mats.size === 3, `CPRISM_: the sides take the third material (materials ${[...mats].join(",")})`);
}
{
  // CPRISM_{3} and {4} keep a mask before n: a unit square 0.5 high (rows of x, y, z, status, material)
  // stands 0.5 high, not n high.
  for (const name of ["CPRISM_{3}", "CPRISM_{4}"]) {
    const args = [num_(1), num_(2), num_(3), num_(7), num_(5), num_(0.5), ...rows(0, 0, 0, 15, 4, 1, 0, 0, 15, 4, 1, 1, 0, 15, 4, 0, 1, 0, 15, 4, 0, 0, 0, -1, 4)];
    const r = bodyOf(name, args);
    const zs = (r.body?.faces ?? []).flatMap((f) => f.pts.map((p) => p[2]));
    check(r.body !== undefined && near(volumeOf(r.body), 0.5, 1e-9) && near(Math.max(...zs), 0.5, 1e-12), `${name}: the mask before n is skipped, the square stands 0.5 high (volume ${volumeOf(r.body).toFixed(6)})`);
    check(r.warnings.length === 0, `${name}: no warnings (${r.warnings.join("; ")})`);
  }
}
{
  // SPRISM_: the unit square, the top a plane through the line (0,0)-(1,0) at z 1 rising 45 degrees
  // to the left of it: z = 1 + v, so the volume is 1 + 1/2.
  const args = [num_(0), num_(0), num_(0), num_(4), num_(0), num_(0), num_(1), num_(0), num_(1), num_(45), ...rows(0, 0, 15, 1, 0, 15, 1, 1, 15, 0, 1, 15, 0, 0, -1)];
  const r = bodyOf("SPRISM_", args);
  check(r.body !== undefined && near(volumeOf(r.body), 1.5, 1e-9), `SPRISM_ with a 45-degree top has the wedge's volume 1.5 (got ${volumeOf(r.body).toFixed(6)})`);
}
{
  // SPRISM_{2}: the unit square between two planes, the top's line, height and slope given first: z = 2 + v over z = 0.5, so the
  // volume is 1.5 + 1/2, and the top material (11) lies on the upper face. {3} and {4} have a mask before the corners' count.
  const planes = [0, 0, 1, 0, 2, 45, 0, 0, 1, 0, 0.5, 0];
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]].flatMap(([x, y], i) => [x!, y!, i === 4 ? -1 : 15, 13]);
  const mean = (b: Body, material: number): string => {
    const zs = b.faces.filter((f) => f.material === material).flatMap((f) => f.pts.map((p) => p[2]));
    return (zs.reduce((s, z) => s + z, 0) / zs.length).toFixed(2);
  };
  const got = ["SPRISM_{2}", "SPRISM_{3}", "SPRISM_{4}"].map((name) => {
    const r = bodyOf(name, [11, 12, 13, ...(name === "SPRISM_{2}" ? [] : [7]), 5, ...planes, ...corners].map(num_));
    return r.body ? `${volumeOf(r.body).toFixed(4)} top ${mean(r.body, 11)} bottom ${mean(r.body, 12)}${r.warnings.length ? ` warned ${r.warnings[0]}` : ""}` : `none (${r.warnings.join("; ")})`;
  });
  check(got.every((g) => g === "2.0000 top 2.50 bottom 0.50"), `SPRISM_{2}, {3} and {4} stand between two planes, the top one first (${got.join(" | ")})`);
}
{
  // BPRISM_: a profile 1 long along the bend of radius 2 and 1 high, 0.1 thick: the sector's volume.
  const R = 2, t = 0.1, L = 1, H = 1;
  const args = [str_("a"), str_("b"), str_("c"), num_(4), num_(t), num_(R), ...rows(0, 0, 15, L, 0, 15, L, H, 15, 0, H, 15, 0, 0, -1)];
  const r = bodyOf("BPRISM_", args);
  const theta = L / R;
  const ideal = theta * ((R + t) ** 2 - R * R) * 0.5 * H;
  const v = volumeOf(r.body);
  check(r.body !== undefined && v > 0 && Math.abs(v - ideal) / ideal < 0.02, `BPRISM_ bends its profile into a sector (got ${v.toFixed(5)} vs ${ideal.toFixed(5)})`);
  check(r.warnings.length === 0, "the bent profile raises no warnings");
}
{
  // One value left over after the rows: it is counted, and the rows still draw.
  const args = [num_(4), num_(1), ...rows(0, 0, 15, 1, 0, 15, 1, 1, 15, 0, 1, 15, 0, 0, -1), num_(3)];
  const r = bodyOf("PRISM_", args);
  check(r.body !== undefined && near(volumeOf(r.body), 1, 1e-9) && r.warnings.length === 1, "a bad row count is counted and the rows still draw");
}
{
  // A status the reader does not know is counted and drawn as a vertex.
  const args = [num_(4), num_(1), ...rows(0, 0, 15, 1, 0, 450, 1, 1, 15, 0, 1, 15, 0, 0, -1)];
  const r = bodyOf("PRISM_", args);
  check(r.warnings.some((w) => w.startsWith("PRISM_")), "an unknown status is counted under its command");
  check(r.body !== undefined, "an unknown status still makes a body");
}

// ---- the commands added with the reference's layouts --------------------------------------------

function bodiesOf(name: string, args: Expr[], buffer: Value[] = []): { out: Body[]; warnings: string[] } {
  const { rt, model, warnings } = makeRuntime();
  rt.buffer.push(...buffer);
  const c = cmd(name);
  if (!c) return { out: [], warnings: [`no command ${name}`] };
  c(rt, args);
  return { out: model.out, warnings };
}

{
  // PRISM (no status) of a unit square, height 1.
  const r = bodiesOf("PRISM", [num_(4), num_(1), num_(0), num_(0), num_(1), num_(0), num_(1), num_(1), num_(0), num_(1)]);
  check(r.out.length === 1 && near(volumeOf(r.out[0]), 1, 1e-9), `a bare PRISM of a unit square has volume 1 (got ${volumeOf(r.out[0]).toFixed(6)})`);
}
{
  // GET(NSP): a row list PUT into the buffer and read back, as the sample projects do; run through the
  // real interpreter, since GET is its function.
  const space = new Space();
  const model = new Model3(space);
  const warnings = new Map<string, number>();
  const prog = parse("PUT 0, 0, 15, 1, 0, 15, 1, 1, 15, 0, 1, 15, 0, 0, -1\nPRISM_ NSP / 3, 1, GET(NSP)\n");
  run(prog, { script: "3d", vars: new Map(), globals: new Map(), space, model, plan: new Plan2(space), state: defaultState(), buffer: [], warnings });
  const vol = model.out.length === 1 ? volumeOf(model.out[0]) : NaN;
  check(model.out.length === 1 && near(vol, 1, 1e-9) && warnings.size === 0, `GET(NSP) passes the buffer's rows (volume ${vol.toFixed(6)}, warnings ${[...warnings.keys()].join("; ")})`);
}
{
  // FPRISM_ of a 2 by 2 square: thickness 1, hill height 0.5 (quarter circle ramp at angle 0).
  // Volume: the walls to z = 0.5 give 4 * 0.5; the ramp is the integral of the inset square's area over the quarter circle.
  const T = 1, H = 0.5, side = 2;
  let ramp = 0;
  const N = 2000;
  for (let i = 0; i < N; i++) {
    const phi = ((i + 0.5) / N) * (Math.PI / 2);
    const o = H * (1 - Math.cos(phi));
    ramp += (side - 2 * o) ** 2 * H * Math.cos(phi) * ((Math.PI / 2) / N);
  }
  const ideal = side * side * (T - H) + ramp;
  const args = [num_(0), num_(0), num_(0), num_(0), num_(4), num_(T), num_(0), num_(H), ...rows(0, 0, 15, 2, 0, 15, 2, 2, 15, 0, 2, 15, 0, 0, -1)];
  const r = bodiesOf("FPRISM_", args);
  const v = r.out.length ? volumeOf(r.out[0]) : NaN;
  check(Math.abs(v - ideal) / ideal < 0.02, `FPRISM_ with a quarter-circle ramp has the ramp's volume (got ${v.toFixed(5)} vs ${ideal.toFixed(5)})`);
}
{
  // HPRISM_ with the hill edges hidden (status 1): the body still stands.
  const args = [num_(0), num_(0), num_(0), num_(0), num_(4), num_(1), num_(0), num_(0.5), num_(1), ...rows(0, 0, 15, 2, 0, 15, 2, 2, 15, 0, 2, 15, 0, 0, -1)];
  const r = bodiesOf("HPRISM_", args);
  check(r.out.length === 1 && volumeOf(r.out[0]) > 0, "HPRISM_ with hidden hill edges still makes its body");
}
{
  // CROOF_: a unit square under a roof lower face through the x axis at height 0, angle 0, thickness 1: volume 1.
  const r = bodiesOf("CROOF_", [num_(0), num_(0), num_(0), num_(4), num_(0), num_(0), num_(1), num_(0), num_(0), num_(0), num_(1), ...rows(0, 0, 0, 15, 1, 0, 0, 15, 1, 1, 0, 15, 0, 1, 0, 15, 0, 0, 0, -1)]);
  check(r.out.length === 1 && near(volumeOf(r.out[0]), 1, 1e-9), `a flat CROOF_ slab of thickness 1 has volume 1 (got ${volumeOf(r.out[0]).toFixed(6)})`);
}
{
  // CROOF_ at 45 degrees along the x axis: the lower face is z = y, the upper raised by 1 / cos 45 = sqrt 2: volume sqrt 2.
  const r = bodiesOf("CROOF_", [num_(0), num_(0), num_(0), num_(4), num_(0), num_(0), num_(1), num_(0), num_(0), num_(45), num_(1), ...rows(0, 0, 0, 15, 1, 0, 0, 15, 1, 1, 0, 15, 0, 1, 0, 15, 0, 0, 0, -1)]);
  check(r.out.length === 1 && near(volumeOf(r.out[0]), Math.SQRT2, 1e-9), `a CROOF_ slab at 45 degrees has volume sqrt 2 (got ${volumeOf(r.out[0]).toFixed(6)})`);
}
{
  // SLAB_ with z 2 at every point, height 1: a slab from z 2 to 3 over the unit square.
  const r = bodiesOf("SLAB_", [num_(4), num_(1), ...rows(0, 0, 2, 15, 1, 0, 2, 15, 1, 1, 2, 15, 0, 1, 2, 15)]);
  check(r.out.length === 1 && near(volumeOf(r.out[0]), 1, 1e-9), `a flat SLAB_ of height 1 has volume 1 (got ${volumeOf(r.out[0]).toFixed(6)})`);
}
{
  // CSLAB_ with three materials: the top and bottom take the first two.
  const r = bodiesOf("CSLAB_", [num_(7), num_(9), str_("side"), num_(4), num_(1), ...rows(0, 0, 0, 15, 1, 0, 0, 15, 1, 1, 0, 15, 0, 1, 0, 15)]);
  const mats = new Set((r.out[0]?.faces ?? []).filter((f) => f.pts.every((p) => near(p[2], 1, 1e-12))).map((f) => f.material));
  check(mats.size === 1 && mats.has(7), "CSLAB_: the top faces take the first material");
}

// ---- the corpus: every 3D script that uses these commands ----------------------------------------

const corpus = process.env.GDL_CORPUS ?? "";
const PRISM_NAMES = ["PRISM_", "CPRISM_", "BPRISM_", "SPRISM_", "FPRISM_", "CROOF_"];
const mine = (w: string) => PRISM_NAMES.some((n) => w.startsWith(n));

if (existsSync(corpus)) {
  const files: string[] = [];
  for (const project of readdirSync(corpus)) {
    const lib = join(corpus, project, "lib");
    if (!existsSync(lib)) continue;
    for (const f of readdirSync(lib)) if (f.endsWith(".3DSC.gdl")) files.push(join(lib, f));
  }
  let scripts = 0, syntax = 0, bodies = 0, closed = 0, negative = 0;
  const warnings = new Map<string, number>();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!/\b(PRISM_|CPRISM_|BPRISM_|SPRISM_|FPRISM_|CROOF_)/i.test(text)) continue;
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
    }
  }
  console.log(`info ${files.length} 3D scripts, ${scripts} use these commands, ${syntax} the parser refuses, ${bodies} bodies (${closed} closed, ${negative} closed with negative volume)`);
  const total = [...warnings.values()].reduce((a, b) => a + b, 0);
  console.log(`info ${total} warnings from these commands${total ? ": " + [...warnings].map(([w, n]) => `${w.slice(0, 80)} x${n}`).join("; ") : ""}`);
  check(scripts > 0, "the corpus scripts run through the parser and interpreter");
} else {
  console.log(`info no corpus at ${corpus}; the real-script run is skipped`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
