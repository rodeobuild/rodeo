// Checks the OBJ free-form surfaces under Node. Run from web/:
//   npx tsx src/import/objSurfaces.check.ts
//   OBJ_SAMPLES=/path/to/folder npx tsx src/import/objSurfaces.check.ts   (also prints a row per .obj in that folder)
// Every case is built in the check: hand-written control points and OBJ text. The bezier and bspline results are
// compared with the bicubic Bernstein formula and with each other. With OBJ_SAMPLES set, each .obj in the folder is
// read and one row printed: its triangles, the box they fill, and what was skipped (counts only, no file content).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readObj, type MeshPart } from "./mesh.ts";
import { evalObjSurface, surfaceTriangles, type ObjSurface } from "./objSurfaces.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

/** Control points as flat x, y, z, and the surf naming them in order (u varies fastest). */
function patch(nu: number, nv: number, point: (i: number, j: number) => [number, number, number]): { verts: number[]; surf: ObjSurface } {
  const verts: number[] = [];
  const refs: number[] = [];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      refs.push(verts.length / 3);
      verts.push(...point(i, j));
    }
  }
  return { verts, surf: { s0: 0, s1: 1, t0: 0, t1: 1, refs } };
}

/** The point at grid cell (a, b) of an evaluated grid. */
const at = (g: { nu: number; points: number[] }, a: number, b: number): number[] => {
  const k = a + g.nu * b;
  return [g.points[3 * k], g.points[3 * k + 1], g.points[3 * k + 2]];
};

const cubicOf = (point: (i: number, j: number) => [number, number, number]) => patch(4, 4, point);
const wavy = (i: number, j: number): [number, number, number] => [i, j, Math.sin(i + 2 * j) + 0.1 * i * j];

// ---- a flat bilinear bezier patch: its corners are its four control points, and u is the fastest index ----

{
  const { verts, surf } = patch(2, 2, (i, j) => [i, j, 0]);
  const g = evalObjSurface("bezier", 1, 1, [], [], surf, verts);
  check(g !== null && g.nu === 9 && g.nv === 9, "a deg 1 1 bezier patch samples to a 9 by 9 grid");
  const c = g ? [at(g, 0, 0), at(g, 8, 0), at(g, 0, 8), at(g, 8, 8)] : [];
  check(c.length === 4 && near(c[0][0], 0) && near(c[0][1], 0) && near(c[1][0], 1) && near(c[1][1], 0) && near(c[2][0], 0) && near(c[2][1], 1) && near(c[3][0], 1) && near(c[3][1], 1), "the corners are the four control points, with the second one named the one at u = 1 (u varies fastest)");
  check(g !== null && near(at(g, 4, 4)[0], 0.5) && near(at(g, 4, 4)[1], 0.5) && near(at(g, 4, 4)[2], 0), "the centre of the flat patch is (0.5, 0.5, 0)");
  const tris = g ? surfaceTriangles(g) : [];
  check(tris.length === 128 && tris.every((t) => t.length === 9), "a 9 by 9 grid is 128 triangles of nine numbers");
}

// ---- a deg 3 3 bezier patch: the corners are the corner control points, and the middle is the Bernstein formula ----

{
  const { verts, surf } = cubicOf(wavy);
  const g = evalObjSurface("bezier", 3, 3, [], [], surf, verts);
  check(g !== null, "a 4 by 4 bicubic bezier patch evaluates");
  if (g) {
    const corner = (i: number, j: number): number[] => wavy(i, j);
    const ends = [at(g, 0, 0), at(g, 8, 0), at(g, 0, 8), at(g, 8, 8)];
    const want = [corner(0, 0), corner(3, 0), corner(0, 3), corner(3, 3)];
    check(ends.every((p, k) => p.every((x, d) => near(x, want[k][d], 1e-9))), "the four corners of the bicubic patch are its four corner control points");
    // at u = v = 0.5 the Bernstein weights are 1/8, 3/8, 3/8, 1/8 in each direction
    const w = [1 / 8, 3 / 8, 3 / 8, 1 / 8];
    const mid = [0, 0, 0];
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const p = wavy(i, j);
      for (let d = 0; d < 3; d++) mid[d] += w[i] * w[j] * p[d];
    }
    const got = at(g, 4, 4);
    check(got.every((x, d) => near(x, mid[d], 1e-9)), "the middle of the bicubic patch is the Bernstein formula's point at (0.5, 0.5)");
  }
}

// ---- a bspline with clamped knots is the same patch as the bezier one ----

{
  const { verts, surf } = cubicOf(wavy);
  const bez = evalObjSurface("bezier", 3, 3, [], [], surf, verts);
  const clamped = [0, 0, 0, 0, 1, 1, 1, 1];
  const bs = evalObjSurface("bspline", 3, 3, clamped, clamped, surf, verts);
  check(bez !== null && bs !== null && bez.points.length === bs.points.length && bez.points.every((x, k) => near(x, bs.points[k], 1e-9)), "a bspline with clamped knots gives the same grid as the bezier patch");
}

// ---- a bspline with interior knots: it stays inside the convex hull of its control points ----

{
  const flat = patch(4, 4, (i, j) => [i, j, 0]);
  const knots = [-3, -2, -1, 0, 1, 2, 3, 4];
  const g = evalObjSurface("bspline", 3, 3, knots, knots, flat.surf, flat.verts);
  check(g !== null && g.points.length === 3 * g.nu * g.nv, "a bspline with eight knots per direction (four control points) evaluates");
  check(g !== null && g.points.every((x, k) => k % 3 !== 2 ? x >= -1e-9 && x <= 3 + 1e-9 : near(x, 0)), "an interior-knot bspline on a flat grid stays flat and inside the control box");
}

// ---- what is refused: rational, another basis, a knot count that does not fit, a bad range ----

{
  const { verts, surf } = patch(2, 2, (i, j) => [i, j, 0]);
  check(evalObjSurface("rat bezier", 1, 1, [], [], surf, verts) === null, "a rational bezier surface is refused (null)");
  check(evalObjSurface("rat bspline", 1, 1, [0, 0, 1, 1], [0, 0, 1, 1], surf, verts) === null, "a rational bspline surface is refused (null)");
  check(evalObjSurface("bmatrix", 1, 1, [], [], surf, verts) === null, "a basis-matrix surface is refused (null)");
  check(evalObjSurface("bspline", 1, 1, [0, 1], [0, 0, 1, 1], surf, verts) === null, "a bspline with too few u knots for its degree is refused (null)");
  check(evalObjSurface("bspline", 1, 1, [0, 0, 1, 1, 2], [0, 0, 1, 1], surf, verts) === null, "a bspline with five u knots for four points is refused (null)");
  check(evalObjSurface("bspline", 1, 1, [0, 1, 0, 1], [0, 0, 1, 1], surf, verts) === null, "knots that decrease are refused (null)");
  check(evalObjSurface("bezier", 1, 1, [], [], { ...surf, refs: [0, 1, 2] }, verts) === null, "a bezier surface with the wrong number of control points is refused (null)");
  check(evalObjSurface("bezier", 1, 1, [], [], { ...surf, s0: 1, s1: 1 }, verts) === null, "an empty parameter range is refused (null)");
  check(evalObjSurface("bezier", 1, 1, [], [], { ...surf, refs: [0, 1, 2, 9] }, verts) === null, "a control vertex that is not in the file is refused (null)");
}

// ---- readObj: a surf is drawn as triangles, and not counted as a curve or surface ----

{
  const text = "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bspline\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 0 1 1\nparm v 0 0 1 1\nend\n";
  const { file } = readObj(text);
  const faces = (file.parts ?? []).reduce((n, p) => n + p.faces.length, 0);
  check(file.skipped["curve or surface"] === undefined, "a bspline surf is not counted as a curve or surface");
  check(faces === 128, `a bspline surf is drawn as triangles (${faces} faces, 128 expected for a 9 by 9 grid)`);
  const bez = readObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ng sheet\ncstype bezier\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\nend\n");
  check(bez.file.parts?.[0]?.name === "sheet" && bez.file.parts?.[0]?.faces.length === 128, "a bezier surf is a part with the name of its group");
  const rat = readObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype rat bezier\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\nend\n").file;
  check(rat.skipped["curve or surface"] === 1 && !rat.parts?.length, "a rational surf is still counted and not drawn");
  const trim = readObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bezier\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 1 1\nend\n").file;
  check(trim.parts?.[0]?.faces.length === 128 && (trim.warnings ?? []).some((w) => w.includes("drawn untrimmed")), "a trimmed surf is drawn untrimmed, with a warning saying so");
}

// ---- the public sample folder (local only): one row per .obj, counts and box only ----

function boxOf(parts: MeshPart[]): string {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const f of p.faces) for (let k = 0; k < f.length; k += 3) for (let d = 0; d < 3; d++) {
    lo[d] = Math.min(lo[d], f[k + d]);
    hi[d] = Math.max(hi[d], f[k + d]);
  }
  return lo[0] === Infinity ? "none" : lo.map((x, d) => `${x.toFixed(3)}..${hi[d].toFixed(3)}`).join(" ");
}

const samples = process.env.OBJ_SAMPLES;
if (samples) {
  console.log("\nfile | triangles | box (x y z) | skipped");
  for (const name of readdirSync(samples).filter((n) => /\.obj$/i.test(n)).sort()) {
    const text = readFileSync(join(samples, name), "utf8");
    const { file } = readObj(text, undefined, name.replace(/\.obj$/i, ""));
    const tris = (file.parts ?? []).reduce((n, p) => n + p.faces.length, 0);
    const skipped = Object.entries(file.skipped).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
    console.log(`${name} | ${tris} | ${boxOf(file.parts ?? [])} | ${skipped}`);
  }
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
