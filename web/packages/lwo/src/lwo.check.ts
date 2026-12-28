// Checks the LightWave object reader under Node. Run from web/:
//   npx tsx packages/lwo/src/lwo.check.ts </dev/null
// Files are built here as bytes: a unit cube in LWO2 and in LWOB (bounds 1 m, which is 1000 mm after the import's frame,
// and positive volume once turned to z up); a 4-byte VX index; a concave face; two surfaces split on one layer; an LWOB
// detail polygon; a tetrahedron that proves the handedness (LightWave +x right, +y up, +z forward land on Rodeo +x, +z and
// +y); a layer pivot left out of the points; a textured surface with a VMAD override; and a missing image counted.
// With LWO_SAMPLES set (default: the version-samples/lwo folder beside the repo, when it exists), every .lwo in it is
// read and a row printed: form, parts, faces, bounds, textures found or missing.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { readLwo } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-5): boolean => Math.abs(a - b) <= tol;

// ---- byte builders ------------------------------------------------------------------------------------------

const text = (s: string): number[] => [...new TextEncoder().encode(s)];
const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const i16 = (n: number): number[] => u16(n & 0xffff);
const f32 = (x: number): number[] => {
  const dv = new DataView(new ArrayBuffer(4));
  dv.setFloat32(0, x);
  return [...new Uint8Array(dv.buffer)];
};
const vec = (p: readonly number[]): number[] => [...f32(p[0] ?? 0), ...f32(p[1] ?? 0), ...f32(p[2] ?? 0)];
const vx = (i: number): number[] => (i < 0xff00 ? u16(i) : [0xff, (i >> 16) & 255, (i >> 8) & 255, i & 255]);
/** a null-ended string padded to an even length */
const s0 = (s: string): number[] => {
  const b = [...text(s), 0];
  return b.length & 1 ? [...b, 0] : b;
};
const even = (b: number[]): number[] => (b.length & 1 ? [...b, 0] : b);
/** a top-level chunk: 4-byte length */
const chunk = (id: string, body: number[]): number[] => [...text(id), ...u32(body.length), ...even(body)];
/** a surface or block sub-chunk: 2-byte length */
const sub = (id: string, body: number[]): number[] => [...text(id), ...u16(body.length), ...even(body)];
const lwFile = (type: string, chunks: number[][]): Uint8Array => {
  const body = [...text(type), ...chunks.flat()];
  return new Uint8Array([...text("FORM"), ...u32(body.length), ...body]);
};

/** a closed box's six quads, each counter-clockwise seen from outside (right-handed normals point out, as the samples do) */
function boxQuads(lo: number[], hi: number[]): { poly: number[]; points: number[][] } {
  const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]] as number[]);
  // faces by their outward normal, corners counter-clockwise from outside
  const quads: number[][] = [
    [0, 2, 3, 1], // -z
    [4, 5, 7, 6], // +z
    [0, 1, 5, 4], // -y
    [2, 6, 7, 3], // +y
    [0, 4, 6, 2], // -x
    [1, 3, 7, 5], // +x
  ];
  return { poly: quads.flat(), points: c };
}

// ---- readers --------------------------------------------------------------------------------------------------

const bounds = (f: MeshModel): number[][] => {
  const out = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]] as number[][];
  for (const p of f.parts) for (const face of facesOf(p)) for (let i = 0; i < face.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = face[i + k] as number;
    out[k]![0] = Math.min(out[k]![0]!, v);
    out[k]![1] = Math.max(out[k]![1]!, v);
  }
  return out;
};
/** the import's own turn of a y-up file to z up, metres to millimetres (meshImport turnUp, frame yUp) */
const turn = (p: readonly number[]): number[] => [p[0]!, -p[2]!, p[1]!];
const turnedFaces = (f: MeshModel): number[][][] =>
  f.parts.flatMap((p) => facesOf(p).map((face) => {
    const out: number[][] = [];
    for (let i = 0; i < face.length; i += 3) out.push(turn([face[i]!, face[i + 1]!, face[i + 2]!]));
    return out;
  }));
/** signed volume of the turned faces (fan from each triangle's first corner): positive when every face points out */
function volume(faces: number[][][]): number {
  let v = 0;
  for (const tri of faces) for (let i = 1; i + 1 < tri.length; i++) {
    const a = tri[0]!, b = tri[i]!, c = tri[i + 1]!;
    v += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  return v;
}
const modelFaces = (f: MeshModel): number => f.parts.reduce((n, p) => n + faceCount(p), 0);

// ---- the cube, LWO2 and LWOB ----------------------------------------------------------------------------------

{
  const { poly, points } = boxQuads([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
  const pnts = chunk("PNTS", points.flatMap((p) => vec(p)));
  const pols = chunk("POLS", [...text("FACE"), ...poly.flatMap((_, i) => (i % 4 === 0 ? [...u16(4), ...poly.slice(i, i + 4).flatMap((k) => vx(k))] : []))]);
  const surf = chunk("SURF", [...s0("Grey"), ...s0(""), ...sub("COLR", [...f32(0.5), ...f32(0.5), ...f32(0.5), 0, 0])]);
  const f = readLwo(lwFile("LWO2", [chunk("TAGS", s0("Grey")), chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("Cube")]), pnts, chunk("POLS", []), pols, chunk("PTAG", [...text("SURF"), ...vx(0), ...u16(0), ...vx(1), ...u16(0), ...vx(2), ...u16(0), ...vx(3), ...u16(0), ...vx(4), ...u16(0), ...vx(5), ...u16(0)]), surf]), "cube.lwo");
  const b = bounds(f);
  check(f.frame?.mm === 1000 && f.frame?.yUp === true, "LWO2 cube: frame is 1000 mm a metre, y up");
  check(modelFaces(f) === 12, `LWO2 cube: 6 quads make 12 triangles (got ${modelFaces(f)})`);
  check(f.parts.length === 1 && f.parts[0]!.name === "Grey" && f.parts[0]!.group === "Cube", "LWO2 cube: one part, named by its surface and grouped by its layer");
  check(f.parts[0]!.color?.r === 0.5, "LWO2 cube: surface colour read");
  check(b.every(([lo, hi]) => near(lo!, -0.5) && near(hi!, 0.5)), `LWO2 cube: bounds are 1 m across (${JSON.stringify(b)})`);
  const t = turnedFaces(f);
  check(b.every(([lo, hi]) => near(lo!, -0.5) && near(hi!, 0.5)) && near(volume(t), 1), `LWO2 cube: outward faces after the import turn, volume 1 m3 (got ${volume(t).toFixed(4)})`);
  const wide = turnedFaces(f).flat().map((p) => p[0]! * 1000);
  check(near(Math.max(...wide) - Math.min(...wide), 1000), "LWO2 cube: 1 m is 1000 mm in Rodeo");
}
{
  const { poly, points } = boxQuads([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
  const pols: number[] = [];
  for (let i = 0; i < poly.length; i += 4) pols.push(...u16(4), ...poly.slice(i, i + 4).flatMap((k) => u16(k)), ...i16(1));
  const lwob = lwFile("LWOB", [chunk("SRFS", s0("Grey")), chunk("PNTS", points.flatMap((p) => vec(p))), chunk("POLS", pols), chunk("SURF", [...s0("Grey"), ...sub("COLR", [255, 0, 0, 0]), ...sub("TRAN", i16(128))])]);
  const f = readLwo(lwob, "cube-lwob.lwo");
  check(modelFaces(f) === 12 && near(volume(turnedFaces(f)), 1), `LWOB cube: 12 triangles, outward, 1 m3 (got ${modelFaces(f)}, ${volume(turnedFaces(f)).toFixed(4)})`);
  check(near(f.parts[0]!.color!.r, 1) && near(f.parts[0]!.opacity!, 0.5), "LWOB cube: colour 255 is 1, TRAN 128 is opacity 0.5");
}

// ---- subdivision patches --------------------------------------------------------------------------------------

// A box of six SUBD (or PTCH) quads is a smooth surface: two levels make 96 quads (192 triangles), its corners drawn in.
for (const kind of ["SUBD", "PTCH"]) {
  const { poly, points } = boxQuads([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
  const pols = chunk("POLS", [...text(kind), ...poly.flatMap((_, i) => (i % 4 === 0 ? [...u16(4), ...poly.slice(i, i + 4).flatMap((k) => vx(k))] : []))]);
  const f = readLwo(lwFile("LWO2", [chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("Cube")]), chunk("PNTS", points.flatMap((p) => vec(p))), pols]), "smooth.lwo");
  const v = volume(turnedFaces(f));
  check(modelFaces(f) === 192 && v > 0.3 && v < 0.9 && !f.skipped["smooth mesh kept as its cage"], `${kind} box: 192 triangles, smoothed inside its cage, faces out (got ${modelFaces(f)}, volume ${v.toFixed(3)})`);
}

// ---- the 4-byte VX index --------------------------------------------------------------------------------------

{
  const n = 0xff01 + 1;
  const pts: number[][] = Array.from({ length: n }, () => [0, 0, 0]);
  pts[0] = [0, 0, 0];
  pts[1] = [1, 0, 0];
  pts[0xff01] = [0, 1, 2];
  const pols = chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(0xff01)]);
  const f = readLwo(lwFile("LWO2", [chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("L")]), chunk("PNTS", pts.flatMap((p) => vec(p))), pols]), "vx4.lwo");
  const corners = facesOfMaybe(f.parts[0])[0] ?? [];
  // raw (0,1,2) is written as (0,1,-2): the 4-byte VX reached point 0xFF01
  const has = [0, 1, -2].every((v, i) => near(corners[6 + i] ?? NaN, v)) || [0, 1, -2].every((v, i) => near(corners[3 + i] ?? NaN, v)) || [0, 1, -2].every((v, i) => near(corners[i] ?? NaN, v));
  check(modelFaces(f) === 1 && has, `4-byte VX index 0xFF01 reads point 65281 (face ${JSON.stringify(corners)})`);
  check(vx(0xff01).length === 4 && vx(0xfe).length === 2, "VX: 2 bytes below 0xFF00, 4 from 0xFF00 up");
}

// ---- a concave face ---------------------------------------------------------------------------------------------

{
  // an L-shape of area 3, counter-clockwise seen from +z
  const L = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
  const f = readLwo(lwFile("LWO2", [chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("L")]), chunk("PNTS", L.flatMap((p) => vec(p))), chunk("POLS", [...text("FACE"), ...u16(6), ...[0, 1, 2, 3, 4, 5].flatMap((k) => vx(k))])]), "L.lwo");
  let area = 0;
  for (const face of facesOfMaybe(f.parts[0]) ?? []) area += Math.abs((face[3]! - face[0]!) * (face[7]! - face[1]!) - (face[4]! - face[1]!) * (face[6]! - face[0]!)) / 2;
  check(modelFaces(f) === 4 && near(area, 3), `concave L face: 4 triangles covering area 3 (got ${modelFaces(f)}, ${area.toFixed(4)})`);
}

// ---- two surfaces on one layer ------------------------------------------------------------------------------

{
  const { poly, points } = boxQuads([-1, -1, -1], [1, 1, 1]);
  const polys = [0, 1, 2, 3, 4, 5].map((i) => poly.slice(i * 4, i * 4 + 4));
  const pols = chunk("POLS", [...text("FACE"), ...polys.flatMap((q) => [...u16(4), ...q.flatMap((k) => vx(k))])]);
  const ptag = chunk("PTAG", [...text("SURF"), ...polys.flatMap((_, i) => [...vx(i), ...u16(i < 3 ? 0 : 1)])]);
  const surfs = [chunk("SURF", [...s0("Red"), ...s0(""), ...sub("COLR", [...f32(1), ...f32(0), ...f32(0), 0, 0])]), chunk("SURF", [...s0("Blue"), ...s0(""), ...sub("COLR", [...f32(0), ...f32(0), ...f32(1), 0, 0])])];
  const f = readLwo(lwFile("LWO2", [chunk("TAGS", [...s0("Red"), ...s0("Blue")]), chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("Box")]), chunk("PNTS", points.flatMap((p) => vec(p))), pols, ptag, ...surfs]), "split.lwo");
  check(f.parts.length === 2 && f.parts[0]!.name === "Red" && f.parts[1]!.name === "Blue", "two surfaces on one layer: two parts, Red and Blue");
  check(f.parts.every((p) => faceCount(p) === 6) && near(volume(turnedFaces(f)), 8), "two surfaces: 6 triangles each, the box's 8 m3 in all");
  check(f.parts[1]!.color?.b === 1, "Blue's colour read on its own part");
}

// ---- LWOB detail polygons -----------------------------------------------------------------------------------

{
  const pts = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1]];
  const pols = [...u16(4), ...u16(0), ...u16(1), ...u16(2), ...u16(3), ...i16(1), ...u16(3), ...u16(0), ...u16(1), ...u16(4), ...i16(-1)];
  const f = readLwo(lwFile("LWOB", [chunk("SRFS", s0("A")), chunk("PNTS", pts.flatMap((p) => vec(p))), chunk("POLS", pols), chunk("SURF", [...s0("A")])]), "detail.lwob");
  check(modelFaces(f) === 2 && f.skipped["detail polygon"] === 1, `LWOB detail polygon: the quad is drawn, the detail polygon is counted (faces ${modelFaces(f)}, skipped ${JSON.stringify(f.skipped)})`);
}

// ---- handedness: LightWave +x right, +y up, +z forward, to Rodeo +x right, +z up, +y forward -------------------

{
  // a tetrahedron whose corners sit on the LightWave axes, outward counter-clockwise (right-handed)
  const O = [0, 0, 0], R = [1, 0, 0], U = [0, 1, 0], F = [0, 0, 1];
  const faces = [[O, U, R], [O, F, U], [O, R, F], [R, U, F]]; // each oriented so its normal points away from the centre
  const pts = [O, R, U, F];
  const idx = (p: number[]): number => pts.indexOf(p);
  const pols = faces.flatMap((tri) => [...u16(3), ...tri.flatMap((p) => vx(idx(p)))]);
  const f = readLwo(lwFile("LWO2", [chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("T")]), chunk("PNTS", pts.flatMap((p) => vec(p))), chunk("POLS", [...text("FACE"), ...pols])]), "tetra.lwo");
  const rodeo = turnedFaces(f).flat();
  const has = (p: number[]): boolean => rodeo.some((q) => near(q[0]!, p[0]!) && near(q[1]!, p[1]!) && near(q[2]!, p[2]!));
  check(has([1, 0, 0]), "handedness: LightWave +x (right) lands on Rodeo +x");
  check(has([0, 0, 1]), "handedness: LightWave +y (up) lands on Rodeo +z (up)");
  check(has([0, 1, 0]), "handedness: LightWave +z (forward) lands on Rodeo +y (forward)");
  check(near(volume(turnedFaces(f)), 1 / 6), `handedness: outward faces, volume 1/6 (got ${volume(turnedFaces(f)).toFixed(4)})`);
}

// ---- layer pivot: points are not offset -------------------------------------------------------------------------

{
  const f = readLwo(lwFile("LWO2", [chunk("LAYR", [...u16(0), ...u16(0), ...vec([5, 5, 5]), ...s0("Off")]), chunk("PNTS", [...vec([1, 0, 0]), ...vec([0, 1, 0]), ...vec([0, 0, 1])]), chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(2)])]), "pivot.lwo");
  check(near(facesOf(f.parts[0]!)[0]![0]!, 1) && near(facesOf(f.parts[0]!)[0]![1]!, 0), "layer pivot (5, 5, 5) does not move its points");
}

// ---- textures: a colour image by UV, its VMAD override, and a missing image --------------------------------

{
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const pts = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  const uvs: [number, number, number][] = [[0, 0.1, 0.2], [1, 0.3, 0.4], [2, 0.5, 0.6]];
  const vmap = chunk("VMAP", [...text("TXUV"), ...u16(2), ...s0("UVMap"), ...uvs.flatMap(([i, u, v]) => [...vx(i), ...f32(u), ...f32(v)])]);
  const vmad = chunk("VMAD", [...text("TXUV"), ...u16(2), ...s0("UVMap"), ...vx(1), ...vx(0), ...f32(0.9), ...f32(0.9)]);
  const blok = sub("BLOK", [...sub("IMAP", [...s0(""), ...sub("CHAN", [...text("COLR")])]), ...sub("PROJ", u16(5)), ...sub("IMAG", vx(1)), ...sub("VMAP", s0("UVMap"))]);
  const surf = chunk("SURF", [...s0("Pic"), ...s0(""), ...sub("COLR", [...f32(1), ...f32(1), ...f32(1), 0, 0]), ...blok]);
  const clip = chunk("CLIP", [...u32(1), ...sub("STIL", s0("Q:assets/pic.png"))]);
  const ptag = chunk("PTAG", [...text("SURF"), ...vx(0), ...u16(0)]);
  const tagsChunk = chunk("TAGS", s0("Pic"));
  const build = (name: string): MeshModel => readLwo(lwFile("LWO2", [tagsChunk, chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("P")]), chunk("PNTS", pts.flatMap((p) => vec(p))), chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(2)]), ptag, vmap, vmad, clip, surf]), name, new Map([["pic.png", png]]));
  const f = build("tex.lwo");
  const part = f.parts[0]!;
  check(part.texture === 0 && f.textures?.[0]?.name === "pic" && f.textures?.[0]?.size === 1, "texture: the CLIP's image is found by base name and sized 1 m");
  const uv = uvsOfPart(part)?.[0] ?? [];
  // face corners are written in the reversed order: (vertex 0), (vertex 2), (vertex 1)
  const expect = [0.1, 0.2, 0.5, 0.6, 0.9, 0.9];
  check(uv.length === 6 && uv.every((x, i) => near(x, expect[i]!, 1e-6)), `texture: UVs from VMAP with the VMAD override on vertex 1 (got ${JSON.stringify(uv.map((x) => +x.toFixed(3)))})`);
  const missing = readLwo(lwFile("LWO2", [tagsChunk, chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0("P")]), chunk("PNTS", pts.flatMap((p) => vec(p))), chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(2)]), ptag, vmap, clip, surf]), "miss.lwo");
  check(missing.parts[0]!.texture === undefined && missing.skipped.texture === 1 && !missing.textures, "missing image: counted in skipped, the surface drawn plain");
}

// ---- samples ----------------------------------------------------------------------------------------------------

const samplesDir = process.env.LWO_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/lwo`;
if (existsSync(samplesDir)) {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : /\.lwo$/i.test(n) ? [p] : [];
  });
  const pictures = new Map<string, Uint8Array>();
  const grab = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) grab(p);
      else if (/\.(png|jpe?g|bmp|gif)$/i.test(n)) pictures.set(basename(p), new Uint8Array(readFileSync(p)));
    }
  };
  grab(samplesDir);
  for (const p of walk(samplesDir)) {
    const rel = p.slice(samplesDir.length + 1);
    try {
      const f = readLwo(new Uint8Array(readFileSync(p)), basename(p), pictures);
      const b = bounds(f);
      const vol = volume(turnedFaces(f));
      const tex = (f.textures ?? []).map((t) => t.name).join(",") || "none";
      console.log(`sample ${rel}: parts ${f.parts.length}, faces ${modelFaces(f)}, bounds ${b.map(([lo, hi]) => `${(lo! * 1000).toFixed(0)}..${(hi! * 1000).toFixed(0)}`).join(" x ")} mm, volume ${vol.toFixed(3)}, textures ${tex}, skipped ${JSON.stringify(f.skipped)}${f.warnings?.length ? `, warnings ${f.warnings.length}` : ""}`);
    } catch (e) {
      console.log(`sample ${rel}: refused: ${(e as Error).message}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
