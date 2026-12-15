// Checks the OBJ free-form surfaces under Node. Run from web/:
//   npx tsx packages/obj/src/surfaces.check.ts
//   OBJ_SAMPLES=/path/to/folder npx tsx packages/obj/src/surfaces.check.ts   (also prints a row per .obj in that folder)
// Every case is built in the check: hand-written control points and OBJ text. The bezier and bspline results are
// compared with the bicubic Bernstein formula and with each other. With OBJ_SAMPLES set, each .obj in the folder is
// read and one row printed: its triangles, the box they fill, and what was skipped (counts only, no file content).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MeshPart } from "@rodeo.build/format";
import { readObj } from "./read.ts";
import { evalObjSurface, evalObjSurfaceCut, evalObjTrimCurve, surfaceTriangles, type ObjSurface, type ObjTrimGroup } from "./surfaces.ts";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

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
  const faces = (file.parts ?? []).reduce((n, p) => n + faceCount(p), 0);
  check(file.skipped["curve or surface"] === undefined, "a bspline surf is not counted as a curve or surface");
  check(faces === 128, `a bspline surf is drawn as triangles (${faces} faces, 128 expected for a 9 by 9 grid)`);
  const bez = readObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ng sheet\ncstype bezier\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\nend\n");
  check(bez.file.parts?.[0]?.name === "sheet" && facesOfMaybe(bez.file.parts?.[0]).length === 128, "a bezier surf is a part with the name of its group");
  const rat = readObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype rat bezier\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\nend\n").file;
  check(rat.skipped["curve or surface"] === 1 && !rat.parts?.length, "a rational surf is still counted and not drawn");
  const trim = readObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bezier\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 1 1\nend\n").file;
  check(facesOfMaybe(trim.parts?.[0]).length === 128 && (trim.warnings ?? []).some((w) => w.includes("drawn untrimmed")), "a trimmed surf is drawn untrimmed, with a warning saying so");
}

// ---- trimmed surfaces: each loop is a curv2 (or pieces of them) in parameter space, the surface is cut to the region ----

/** The area of a list of triangles, each nine numbers (three corners' x, y, z). */
function areaOf(tris: number[][]): number {
  let area = 0;
  for (const t of tris) {
    const u = [t[3] - t[0], t[4] - t[1], t[5] - t[2]];
    const w = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
    area += 0.5 * Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
  }
  return area;
}

/** The triangles' centroids all lie inside the square [lo, hi] in x and y (z is 0 for the flat patches here). */
const centroidsIn = (tris: number[][], lo: number, hi: number): boolean =>
  tris.every((t) => {
    const x = (t[0] + t[3] + t[6]) / 3;
    const y = (t[1] + t[4] + t[7]) / 3;
    return x > lo && x < hi && y > lo && y < hi;
  });

/** A flat bezier patch over [0, 1] x [0, 1] (identity), trimmed by the given OBJ body text, read through readObj. */
const trimmedFlat = (body: string) => readObj(`v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bezier\ndeg 1 1\n${body}\n`);

{
  // a square loop of four vp points, as one curv2 with five references (the last names the first), parm 0..4 (the
  // bezier's four segments): a bezier of degree 1 with five points is the polyline through them
  const square = "vp 0.25 0.25\nvp 0.75 0.25\nvp 0.75 0.75\nvp 0.25 0.75\ncurv2 1 2 3 4 1\nparm u 0 1 2 3 4\nend\n";
  const { file } = trimmedFlat(`${square}surf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 4 1\nend`);
  const tris = (file.parts ?? []).flatMap((p) => facesOf(p));
  check(near(areaOf(tris), 0.25, 1e-9), `a flat patch trimmed by a square loop 0.25..0.75 has area 0.25 (${areaOf(tris).toFixed(6)})`);
  check(centroidsIn(tris, 0.25, 0.75), "every triangle of the square-trimmed patch lies inside the loop");
  check((file.warnings ?? []).every((w) => !w.includes("drawn untrimmed")), "readObj on the trimmed text gives the cut triangles, with no untrimmed warning");
  // the loop's four corners are on the cut's boundary: the ends of the loop's segments, and the cut keeps its corners
  const corner = (x: number, y: number) => tris.some((t) => [0, 1, 2].some((k) => near(t[3 * k], x, 1e-9) && near(t[3 * k + 1], y, 1e-9)));
  check(corner(0.25, 0.25) && corner(0.75, 0.75), "the cut has the loop's corners as triangle corners");

  // the same loop with a hole 0.4..0.6: the area is 0.25 less 0.04
  const hole = "vp 0.4 0.4\nvp 0.6 0.4\nvp 0.6 0.6\nvp 0.4 0.6\ncurv2 5 6 7 8 5\nparm u 0 1 2 3 4\nend\n";
  const holed = trimmedFlat(`${square}${hole}surf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 4 1\nhole 0 4 2\nend`);
  const ht = (holed.file.parts ?? []).flatMap((p) => facesOf(p));
  check(near(areaOf(ht), 0.21, 1e-9), `the square with its hole 0.4..0.6 has area 0.21 (${areaOf(ht).toFixed(6)})`);
  check(ht.every((t) => { const x = (t[0] + t[3] + t[6]) / 3; const y = (t[1] + t[4] + t[7]) / 3; return !(x > 0.4 && x < 0.6 && y > 0.4 && y < 0.6); }), "no triangle lies in the hole");

  // a loop of two curv2 pieces, each a three-point bezier, joined end to end: the square again
  const pieces = "vp 0.25 0.25\nvp 0.75 0.25\nvp 0.75 0.75\nvp 0.25 0.75\ncurv2 1 2 3\nparm u 0 1 2\nend\ncurv2 3 4 1\nparm u 0 1 2\nend\n";
  const two = trimmedFlat(`${pieces}surf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 2 1 0 2 2\nend`);
  check(near(areaOf((two.file.parts ?? []).flatMap((p) => facesOf(p))), 0.25, 1e-9), "a loop of two curv2 pieces that meet at their ends joins into the square (area 0.25)");
  // the second piece now starts at vp 4 (0.25, 0.75), where the first one stops at vp 3 (0.75, 0.75): they do not meet
  const gap = trimmedFlat(`${pieces.replace("curv2 3 4 1\nparm u 0 1 2\nend\n", "curv2 4 1\nparm u 0 1\nend\n")}surf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 2 1 0 1 2\nend`);
  check(near(areaOf((gap.file.parts ?? []).flatMap((p) => facesOf(p))), 1, 1e-9) && (gap.file.warnings ?? []).some((w) => w.includes("drawn untrimmed")), "pieces that do not meet leave the surface whole, counted in the warning");

  // a negative curv2 number counts back from the last curv2 read so far: -1 is curv2 1 here
  const neg = trimmedFlat(`${square}surf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 4 -1\nend`);
  check(near(areaOf((neg.file.parts ?? []).flatMap((p) => facesOf(p))), 0.25, 1e-9), "a negative curv2 number (-1) names the last curv2 before the trim");

  // a trim that names a curv2 the file does not have leaves the surface whole and counted
  const missing = trimmedFlat(`${square}surf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 4 9\nend`);
  check(near(areaOf((missing.file.parts ?? []).flatMap((p) => facesOf(p))), 1, 1e-9) && (missing.file.warnings ?? []).some((w) => w.includes("drawn untrimmed")), "a trim naming a missing curv2 leaves the surface whole and counted");

  // a piece whose range runs past its curve's parameter range is refused, and so is a rational curve
  const past = trimmedFlat(`${square}surf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 5 1\nend`);
  check((past.file.warnings ?? []).some((w) => w.includes("drawn untrimmed")), "a piece past its curve's parameter range is refused, the surface drawn whole");
  const ratCurve = trimmedFlat(`vp 0.25 0.25\nvp 0.75 0.25\nvp 0.75 0.75\nvp 0.25 0.75\ncstype rat bezier\ndeg 1\ncurv2 1 2 3 4 1\nparm u 0 1 2 3 4\nend\ncstype bezier\ndeg 1 1\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 4 1\nend`);
  check((ratCurve.file.warnings ?? []).some((w) => w.includes("drawn untrimmed")), "a trim on a rational curv2 is refused, the surface drawn whole and counted");

  // a trim that covers the whole parameter range gives the untrimmed surface's area
  const full = trimmedFlat(`vp 0 0\nvp 1 0\nvp 1 1\nvp 0 1\ncurv2 1 2 3 4 1\nparm u 0 1 2 3 4\nend\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 4 1\nend`);
  check(near(areaOf((full.file.parts ?? []).flatMap((p) => facesOf(p))), 1, 1e-9), "a trim round the whole parameter range keeps the whole area");
}

{
  // the surface's own parameter range: a hole with no trim before it is cut from the whole range
  const { file } = trimmedFlat("vp 0.25 0.25\nvp 0.75 0.25\nvp 0.75 0.75\nvp 0.25 0.75\ncurv2 1 2 3 4 1\nparm u 0 1 2 3 4\nend\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\nhole 0 4 1\nend");
  check(near(areaOf((file.parts ?? []).flatMap((p) => facesOf(p))), 0.75, 1e-9), "a hole with no trim before it cuts the square from the whole parameter range (area 0.75)");
}

{
  // example 7 of the Wavefront description, as public copy 13 has it: a bezier patch 0..2 by 0..2 (parm 0 2) with two
  // regions, each an outer loop with a hole. Its regions are 0.48 each in parameter space, and the patch maps the
  // parameter square to a unit square at a quarter scale, so the drawn area is 0.96 / 4 = 0.24
  const ex7 = [
    "cstype bezier", "deg 1",
    "vp 0.100 0.100", "vp 0.900 0.100", "vp 0.900 0.900", "vp 0.100 0.900",
    "curv2 1 2 3 4 1", "parm u 0.00 1.00 2.00 3.00 4.00", "end",
    "vp 0.300 0.300", "vp 0.700 0.300", "vp 0.700 0.700", "vp 0.300 0.700",
    "curv2 5 6 7 8 5", "parm u 0.00 1.00 2.00 3.00 4.00", "end",
    "vp 1.100 1.100", "vp 1.900 1.100", "vp 1.900 1.900", "vp 1.100 1.900",
    "curv2 9 10 11 12 9", "parm u 0.00 1.00 2.00 3.00 4.00", "end",
    "vp 1.300 1.300", "vp 1.700 1.300", "vp 1.700 1.700", "vp 1.300 1.700",
    "curv2 13 14 15 16 13", "parm u 0.00 1.00 2.00 3.00 4.00", "end",
    "v 0 0 0", "v 1 0 0", "v 0 1 0", "v 1 1 0", "deg 1 1", "cstype bezier",
    "surf 0.0 2.0 0.0 2.0 1 2 3 4", "parm u 0.00 2.00", "parm v 0.00 2.00",
    "trim 0.0 4.0 1", "hole 0.0 4.0 2", "trim 0.0 4.0 3", "hole 0.0 4.0 4", "end",
  ].join("\n");
  const { file } = readObj(ex7);
  const tris = (file.parts ?? []).flatMap((p) => facesOf(p));
  check(near(areaOf(tris), 0.24, 1e-9), `two regions with holes, as example 7 (sum of the two, each 0.12 drawn) have area 0.24 (${areaOf(tris).toFixed(6)})`);
  check(!(file.warnings ?? []).some((w) => w.includes("drawn untrimmed")), "example 7's trims are all read: no untrimmed warning");
}

{
  // a pentagon loop: its five points and the first repeated
  const { file } = trimmedFlat("vp 0.5 0\nvp 1 0\nvp 1 1\nvp 0 1\nvp 0 0.5\ncurv2 1 2 3 4 5 1\nparm u 0 1 2 3 4 5\nend\nsurf 0 1 0 1 1 2 3 4\nparm u 0 1\nparm v 0 1\ntrim 0 5 1\nend");
  // a pentagon: the square with its bottom-left corner triangle (legs 0.5, area 0.125) cut off, so 0.875
  check(near(areaOf((file.parts ?? []).flatMap((p) => facesOf(p))), 0.875, 1e-9), "a pentagonal loop (the square with a corner triangle of 0.125 cut off) has area 0.875");
}

// the evaluation of a trim curve on its own: a bspline and the bezier it equals, and a piecewise bezier's corners
{
  const bez = evalObjTrimCurve({ basis: "bezier", deg: 3, knots: [], ctrl: [[0, 0], [1, 2], [3, 2], [4, 0]] }, 0, 1);
  const bs = evalObjTrimCurve({ basis: "bspline", deg: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], ctrl: [[0, 0], [1, 2], [3, 2], [4, 0]] }, 0, 1);
  check(bez !== null && bs !== null && bez.length === bs.length && bez.every((q, i) => near(q[0], bs[i][0], 1e-9) && near(q[1], bs[i][1], 1e-9)), "a clamped bspline trim curve equals the bezier with the same points");
  const mid = bez ? bez[Math.floor((bez.length - 1) / 2)] : [0, 0];
  check(near(mid[0], 2, 1e-9) && near(mid[1], 1.5, 1e-9), "a cubic bezier trim curve at its middle is (P0 + 3P1 + 3P2 + P3) / 8 = (2, 1.5)");
  const pw = evalObjTrimCurve({ basis: "bezier", deg: 1, knots: [0, 1, 2], ctrl: [[0, 0], [1, 0], [1, 1]] }, 0, 2);
  check(pw !== null && pw.some((q) => near(q[0], 1, 1e-9) && near(q[1], 0, 1e-9)), "a piecewise bezier of two segments passes through its joint");
  check(evalObjTrimCurve({ basis: "bezier", deg: 2, knots: [], ctrl: [[0, 0], [1, 0]] }, 0, 1) === null, "a bezier with fewer points than its degree needs is refused");
  check(evalObjTrimCurve({ basis: "rat bspline", deg: 1, knots: [0, 0, 1, 1], ctrl: [[0, 0], [1, 0]] }, 0, 1) === null, "a rational trim curve is refused");
}

// a direct cut with hand-written groups: a trim with no pieces is refused
{
  const flat = patch(2, 2, (i, j) => [i, j, 0]);
  const groups: ObjTrimGroup[] = [{ outer: [], holes: [] }];
  check(evalObjSurfaceCut("bezier", 1, 1, [], [], flat.surf, flat.verts, groups) === null, "a trim loop with no pieces is refused (null), so the caller draws the surface whole");
}

// ---- the public sample folder (local only): one row per .obj, counts and box only ----

function boxOf(parts: MeshPart[]): string {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const f of facesOf(p)) for (let k = 0; k < f.length; k += 3) for (let d = 0; d < 3; d++) {
    lo[d] = Math.min(lo[d], f[k + d]);
    hi[d] = Math.max(hi[d], f[k + d]);
  }
  return lo[0] === Infinity ? "none" : lo.map((x, d) => `${x.toFixed(3)}..${hi[d].toFixed(3)}`).join(" ");
}

const samples = process.env.OBJ_SAMPLES;
if (samples) {
  console.log("\nfile | triangles | area | box (x y z) | skipped | area with its trims taken out (the whole patches)");
  for (const name of readdirSync(samples).filter((n) => /\.obj$/i.test(n)).sort()) {
    const text = readFileSync(join(samples, name), "utf8");
    const { file } = readObj(text, undefined, name.replace(/\.obj$/i, ""));
    const parts = file.parts ?? [];
    const tris = parts.reduce((n, p) => n + faceCount(p), 0);
    const skipped = Object.entries(file.skipped).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
    // the same file with its trim and hole statements (and their continuation lines) taken out: each surface whole
    const untrimmed = text.replace(/\\\r?\n/g, " ").split(/\r?\n/).filter((l) => !/^\s*(trim|hole)\b/.test(l)).join("\n");
    const whole = readObj(untrimmed, undefined, name.replace(/\.obj$/i, "")).file;
    const wholeArea = (whole.parts ?? []).flatMap((p) => facesOf(p));
    console.log(`${name} | ${tris} | ${areaOf(parts.flatMap((p) => facesOf(p))).toFixed(4)} | ${boxOf(parts)} | ${skipped} | ${areaOf(wholeArea).toFixed(4)} (${wholeArea.length} triangles)`);
  }
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
