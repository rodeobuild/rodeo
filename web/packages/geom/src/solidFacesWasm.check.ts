// Checks geom.wasm's face maths (../rust/src/solid.rs, module 5: op 510 tangentFaces, 511 shellCopies, 512 taperedFace,
// and the mesh measures 513 meshVolume, 514 isClosedMesh, 515 healed, 516 faceOutline) against solidOps.ts's *Ts bodies:
// the same picks, the same shells and
// tapers to the bit, and the same refusals, on seeded made-up meshes (cubes, prisms, tessellated spheres, sheets,
// open shells, duplicate and degenerate triangles, soups), with picks on real faces, on rims and at random. The
// routed wrappers and the module's own answers (read with wasm.strict) are both compared. Then times the TypeScript
// against the module on a 100,000-triangle sheet. Run from web/:
//   npx tsx packages/geom/src/solidFacesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as S from "./solidOps.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two values the same to the bit (NaN and -0 included), arrays with the same items in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function compare(what: string, got: unknown, want: unknown): void {
  cases++;
  const ok = same(got, want);
  check(ok, what);
  if (ok && want !== null && typeof want === "object" && (Array.isArray(want) ? want.length > 0 : true)) nonEmpty++;
}

type V3 = [number, number, number];
type Pick = { point: V3; normal: V3 };
const flatTris = (tris: V3[][]): Float64Array => Float64Array.from(tris.flatMap((t) => t.flat()));

function cube(o: V3, s: number): V3[][] {
  const v = (x: number, y: number, z: number): V3 => [o[0] + x * s, o[1] + y * s, o[2] + z * s];
  const q = (a: V3, b: V3, c: V3, d: V3): V3[][] => [[a, b, c], [a, c, d]];
  return [
    ...q(v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)),
    ...q(v(0, 0, 1), v(0, 1, 1), v(1, 1, 1), v(1, 0, 1)),
    ...q(v(0, 0, 0), v(0, 0, 1), v(1, 0, 1), v(1, 0, 0)),
    ...q(v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1)),
    ...q(v(0, 0, 0), v(0, 1, 0), v(0, 1, 1), v(0, 0, 1)),
    ...q(v(1, 0, 0), v(1, 0, 1), v(1, 1, 1), v(1, 1, 0)),
  ];
}

/** A prism of an n-gon: its sides are the cylinder's facets, so a pick on one runs on round the rim. */
function prism(o: V3, n: number, r: number, h: number): V3[][] {
  const ring = (z: number, k: number): V3 => {
    const t = (k / n) * Math.PI * 2;
    return [o[0] + r * Math.cos(t), o[1] + r * Math.sin(t), o[2] + z];
  };
  const out: V3[][] = [];
  for (let k = 0; k < n; k++) {
    out.push([ring(0, k), ring(0, (k + 1) % n), ring(h, (k + 1) % n)], [ring(0, k), ring(h, (k + 1) % n), ring(h, k)]);
  }
  for (let k = 1; k + 1 < n; k++) {
    out.push([ring(0, 0), ring(0, k), ring(0, k + 1)], [ring(h, 0), ring(h, k + 1), ring(h, k)]);
  }
  return out;
}

function sphere(o: V3, rows: number, cols: number, r: number): V3[][] {
  const p = (i: number, j: number): V3 => {
    const th = (i / rows) * Math.PI;
    const ph = (j / cols) * Math.PI * 2;
    return [o[0] + r * Math.sin(th) * Math.cos(ph), o[1] + r * Math.sin(th) * Math.sin(ph), o[2] + r * Math.cos(th)];
  };
  const out: V3[][] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return out;
}

function sheet(n: number, rnd: () => number): V3[][] {
  const p = (i: number, j: number): V3 => [i * 10, j * 10, Math.sin(i * 0.3) * 4 + (j % 2) * 0.5 + rnd() * 0.001];
  const out: V3[][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return out;
}

/** A pick on each of the first few triangles (centroid and its normal), and one pointing away from the faces. */
function picksOf(tris: V3[][], rnd: () => number): Pick[] {
  const out: Pick[] = [];
  for (const t of tris.slice(0, 6)) {
    const point: V3 = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3];
    const u = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]];
    const v = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
    const n: V3 = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    out.push({ point, normal: [n[0] / l, n[1] / l, n[2] / l] });
  }
  out.push({ point: [rnd() * 5, rnd() * 5, rnd() * 5], normal: [0, 0, 1] });
  out.push({ point: [0, 0, 0], normal: [1, 0, 0] });
  return out;
}

const meshes: { name: string; tris: V3[][] }[] = [];
for (let seed = 1; seed <= 20; seed++) {
  const rnd = prng(seed * 7919);
  const kind = seed % 5;
  const sc = seed % 7 === 0 ? 1e3 : seed % 5 === 0 ? 1e-2 : 1;
  let tris: V3[][];
  if (kind === 0) tris = cube([0, 0, 0], sc * (1 + rnd()));
  else if (kind === 1) tris = prism([0, 0, 0], 4 + Math.floor(rnd() * 8), sc * (2 + rnd()), sc * (1 + rnd()));
  else if (kind === 2) tris = sphere([0, 0, 0], 3 + Math.floor(rnd() * 3), 3 + Math.floor(rnd() * 3), sc * 5);
  else if (kind === 3) tris = sheet(2 + Math.floor(rnd() * 3), rnd);
  else tris = [...cube([0, 0, 0], sc), ...cube([0.5 * sc, 0.5 * sc, 0.5 * sc], sc)];
  if (seed % 4 === 0) tris = tris.filter((_, i) => i % 3 !== 0);
  if (seed % 6 === 0) tris.push(tris[0]!, [tris[0]![0]!, tris[0]![0]!, tris[0]![1]!]);
  meshes.push({ name: `mesh ${seed}`, tris });
}
for (let seed = 1; seed <= 10; seed++) {
  const rnd = prng(seed * 104729);
  const tris: V3[][] = [];
  for (let i = 0; i < Math.floor(rnd() * 16); i++) tris.push([0, 1, 2].map(() => [rnd() * 10, rnd() * 10, rnd() * 10] as V3));
  meshes.push({ name: `soup ${seed}`, tris });
}
meshes.push({ name: "empty", tris: [] });
// two cubes that meet along an edge, and a cube and a sheet each drawn on both faces
meshes.push({ name: "touching", tris: [...cube([0, 0, 0], 1), ...cube([1, 1, 0], 1)] });
const turned = (tris: V3[][]): V3[][] => tris.map(([a, b, c]) => [c!, b!, a!]);
meshes.push({ name: "doubled", tris: [...cube([0, 0, 0], 1), ...turned(cube([0, 0, 0], 1))] });
{
  const flat = sheet(3, prng(41));
  meshes.push({ name: "two-sided", tris: [...flat, ...turned(flat)] });
}

// tangentFaces: every pick, routed and module (raw, flat picks of 6 numbers)
for (const m of meshes) {
  const flat = flatTris(m.tris);
  const rnd = prng(m.name.length * 13 + 5);
  for (const pick of picksOf(m.tris, rnd)) {
    const want = S.tangentFacesTs(flat, pick);
    compare(`routed tangentFaces ${m.name}`, S.tangentFaces(flat, pick), want);
    const raw = Array.from(wasm.strict(510, [flat, Float64Array.from([...pick.point, ...pick.normal])]) as ArrayLike<number>);
    compare(`module tangentFaces ${m.name}`, raw, want.flatMap((p) => [...p.point, ...p.normal]));
  }
}

// shellCopies: both sides, several thicknesses, no open faces, one open face and several
for (const m of meshes) {
  const flat = flatTris(m.tris);
  const rnd = prng(m.name.length * 29 + 7);
  const picks = picksOf(m.tris, rnd);
  for (const inside of [true, false]) {
    for (const thickness of [0.5, 2, 1e-3]) {
      for (const open of [[], [picks[0]!], [picks[0]!, picks[1]!]] as Pick[][]) {
        const what = `${m.name} ${inside ? "inside" : "outside"} ${thickness} [${open.length}]`;
        const want = S.shellCopiesTs(flat, thickness, inside, open);
        compare(`routed shellCopies ${what}`, S.shellCopies(flat, thickness, inside, open), want);
        const raw = wasm.strict(511, [flat, thickness, inside ? 1 : 0, Float64Array.from(open.flatMap((p) => [...p.point, ...p.normal]))]) as [number, unknown];
        const expect = typeof want === "string" ? [1, want] : [0, [want.outer, want.inner]];
        compare(`module shellCopies ${what}`, raw, expect);
      }
    }
  }
}

// taperedFace: faces and references, with references square to the face (the usual case), parallel and at angles
for (const m of meshes) {
  const flat = flatTris(m.tris);
  const rnd = prng(m.name.length * 41 + 3);
  const picks = picksOf(m.tris, rnd);
  const refs: Pick[] = [
    { point: [0, 0, 0], normal: [1, 0, 0] },
    { point: [0, 0, 0], normal: [0, 1, 0] },
    { point: [0.2, 0.1, 0.3], normal: [0.3, 0.2, 1] },
    { point: [1, 1, 1], normal: [0, 0, 1] },
  ];
  for (const face of picks.slice(0, 4)) {
    for (const reference of refs) {
      for (const angle of [5, -10, 30, 60, 0]) {
        const what = `${m.name} angle ${angle}`;
        const want = S.taperedFaceTs(flat, face, reference, angle);
        compare(`routed taperedFace ${what}`, S.taperedFace(flat, face, reference, angle), want);
        const raw = wasm.strict(512, [flat, Float64Array.from([...face.point, ...face.normal]), Float64Array.from([...reference.point, ...reference.normal]), angle]) as [number, unknown];
        compare(`module taperedFace ${what}`, raw, typeof want === "string" ? [1, want] : [0, want]);
      }
    }
  }
}

// meshVolume (513), isClosedMesh (514), healed (515) and faceOutline (516): the routed wrappers and the module against
// their *Ts bodies, on every mesh above (open ones, soups, degenerate triangles included) and on the picks above
for (const m of meshes) {
  const flat = flatTris(m.tris);
  const vol = S.meshVolumeTs(flat);
  compare(`routed meshVolume ${m.name}`, S.meshVolume(flat), vol);
  compare(`module meshVolume ${m.name}`, wasm.strict(513, [flat]), vol);
  const closed = S.isClosedMeshTs(flat);
  compare(`routed isClosedMesh ${m.name}`, S.isClosedMesh(flat), closed);
  compare(`module isClosedMesh ${m.name}`, wasm.strict(514, [flat]), closed);
  const healedWant = S.healedTs(flat);
  compare(`routed healed ${m.name}`, S.healed(flat), healedWant);
  compare(`module healed ${m.name}`, Array.from(wasm.strict(515, [flat]) as ArrayLike<number>), healedWant);
  const rnd = prng(m.name.length * 67 + 11);
  const picks = picksOf(m.tris, rnd);
  const sets: Pick[][] = [[], picks.slice(0, 1), picks.slice(1, 3), picks];
  for (const set of sets) {
    const want = S.faceOutlineTs(flat, set);
    compare(`routed faceOutline ${m.name} [${set.length}]`, S.faceOutline(flat, set), want);
    const raw = wasm.strict(516, [flat, Float64Array.from(set.flatMap((p) => [...p.point, ...p.normal]))]);
    compare(`module faceOutline ${m.name} [${set.length}]`, Array.from(raw as ArrayLike<number>), want);
  }
}

// solidFace (517) and the faces' ops (518 faceSlab, 519 faceSlabLines, 520 movedFace, 521 movedFaceLines, 522 onFacePlane,
// 523 ringSlab): each pick's face, the routed answer and the module's own (read with wasm.strict) against the *Ts bodies.
// A SolidFace has Sets in it, so it is compared as plain arrays.
const plain = (f: S.SolidFace | string): unknown =>
  typeof f === "string"
    ? f
    : {
        mesh: { points: f.mesh.points, triangles: f.mesh.triangles, planes: f.mesh.planes, planeOf: f.mesh.planeOf, planesAt: f.mesh.planesAt.map((set) => [...set]), tol: f.mesh.tol },
        triangles: [...f.triangles],
        flat: f.flat,
        plane: f.plane,
        normal: f.normal,
        point: f.point,
        rings: f.rings,
        carried: [...f.carried],
      };
for (const m of meshes) {
  const flat = flatTris(m.tris);
  const rnd = prng(m.name.length * 53 + 17);
  const picks = picksOf(m.tris, rnd);
  for (const pick of picks.slice(0, 5)) {
    const want = S.solidFaceTs(flat, pick);
    compare(`routed solidFace ${m.name}`, plain(S.solidFace(flat, pick)), plain(want));
    if (m.name=="mesh 4" && !same(plain(S.solidFace(flat, pick)), plain(want))) { const g:any=plain(S.solidFace(flat,pick)), w:any=plain(want); for (const k of Object.keys(w)) if (!same(g[k],w[k])) for (const j of Object.keys(w[k])) if (!same(g[k][j],w[k][j])) console.log("DIFF", k, j, JSON.stringify(g[k][j]).slice(0,200), "|| TS", JSON.stringify(w[k][j]).slice(0,200)); }
    const raw = wasm.strict(517, [flat, Float64Array.from([...pick.point, ...pick.normal])]) as [number, unknown];
    compare(`module solidFace tag ${m.name}`, raw[0], typeof want === "string" ? 1 : 0);
    if (typeof want === "string") {
      compare(`module solidFace refusal ${m.name}`, raw[1], want);
      continue;
    }
    const face = want;
    const args = S.faceArgs(face);
    for (const d of [0.5, -0.5, 2]) {
      compare(`routed faceSlab ${m.name} ${d}`, S.faceSlab(face, d), S.faceSlabTs(face, d));
      compare(`module faceSlab ${m.name} ${d}`, Array.from(wasm.strict(518, [...args, d]) as ArrayLike<number>), S.faceSlabTs(face, d));
    }
    compare(`routed faceSlabLines ${m.name}`, S.faceSlabLines(face, 0.5), S.faceSlabLinesTs(face, 0.5));
    compare(`module faceSlabLines ${m.name}`, Array.from(wasm.strict(519, [...args, 0.5]) as ArrayLike<number>), S.faceSlabLinesTs(face, 0.5));
    for (const d of [0.5, -1, 1e-3, 40]) {
      const wantMoved = S.movedFaceTs(face, d);
      compare(`routed movedFace ${m.name} ${d}`, S.movedFace(face, d), wantMoved);
      const rawMoved = wasm.strict(520, [...args, d]) as [number, unknown];
      compare(`module movedFace ${m.name} ${d}`, rawMoved, typeof wantMoved === "string" ? [1, wantMoved] : [0, wantMoved]);
    }
    compare(`routed movedFaceLines ${m.name}`, S.movedFaceLines(face, 0.5), S.movedFaceLinesTs(face, 0.5));
    compare(`module movedFaceLines ${m.name}`, Array.from(wasm.strict(521, [...args, 0.5]) as ArrayLike<number>), S.movedFaceLinesTs(face, 0.5));
    const onPlane = [...m.tris.slice(0, 3).flat(), [0.3, -0.2, 4.1]] as V3[];
    compare(`routed onFacePlane ${m.name}`, S.onFacePlane(face, onPlane), S.onFacePlaneTs(face, onPlane));
    compare(`module onFacePlane ${m.name}`, Array.from(wasm.strict(522, [...args, Float64Array.from(onPlane.flat())]) as ArrayLike<number>), S.onFacePlaneTs(face, onPlane).flat());
    for (const ring of face.rings.slice(0, 2)) {
      const pts = ring.map((v) => face.mesh.points[v]!);
      for (const d of [0.5, -0.5]) {
        const wantRing = S.ringSlabTs(pts, face.normal, d);
        compare(`routed ringSlab ${m.name} ${d}`, S.ringSlab(pts, face.normal, d), wantRing);
        const rawRing = wasm.strict(523, [Float64Array.from(pts.flat()), Float64Array.from(face.normal), d]) as [number, unknown];
        compare(`module ringSlab ${m.name} ${d}`, rawRing, typeof wantRing === "string" ? [1, wantRing] : [0, wantRing]);
      }
    }
  }
}

// Timing: a 100,000-triangle sheet, one pick on its middle, the reference square to it
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const flat = flatTris(sheet(224, prng(99)));
  const triCount = flat.length / 9;
  const pick: Pick = { point: [1100, 1100, 0], normal: [0, 0, 1] };
  const ref: Pick = { point: [0, 0, 0], normal: [1, 0, 0] };
  const tPick = Float64Array.from([...pick.point, ...pick.normal]);
  const tRef = Float64Array.from([...ref.point, ...ref.normal]);
  const tTs = timeIt(() => S.tangentFacesTs(flat, pick), 1);
  const tMod = timeIt(() => wasm.strict(510, [flat, tPick]), 1);
  console.log(`timing tangentFaces ${triCount.toLocaleString("en")} triangles: TS ${tTs.toFixed(1)} ms, module ${tMod.toFixed(1)} ms`);
  const sTs = timeIt(() => S.shellCopiesTs(flat, 1, true, [pick]), 1);
  const sMod = timeIt(() => wasm.strict(511, [flat, 1, 1, tPick]), 1);
  console.log(`timing shellCopies ${triCount.toLocaleString("en")} triangles: TS ${sTs.toFixed(1)} ms, module ${sMod.toFixed(1)} ms`);
  const kTs = timeIt(() => S.taperedFaceTs(flat, pick, ref, 10), 1);
  const kMod = timeIt(() => wasm.strict(512, [flat, tPick, tRef, 10]), 1);
  console.log(`timing taperedFace ${triCount.toLocaleString("en")} triangles: TS ${kTs.toFixed(1)} ms, module ${kMod.toFixed(1)} ms`);
}

{
  const flat = flatTris(sheet(224, prng(99)));
  const triCount = flat.length / 9;
  const picks: Pick[] = [{ point: [1100, 1100, 0], normal: [0, 0, 1] }];
  const tFlat = flat;
  const tPicks = Float64Array.from(picks.flatMap((p) => [...p.point, ...p.normal]));
  const label = `${triCount.toLocaleString("en")} triangles`;
  const vTs = timeIt(() => S.meshVolumeTs(tFlat), 3);
  const vMod = timeIt(() => wasm.strict(513, [tFlat]), 3);
  console.log(`timing meshVolume ${label}: TS ${vTs.toFixed(2)} ms, module ${vMod.toFixed(2)} ms`);
  const cTs = timeIt(() => S.isClosedMeshTs(tFlat), 1);
  const cMod = timeIt(() => wasm.strict(514, [tFlat]), 1);
  console.log(`timing isClosedMesh ${label}: TS ${cTs.toFixed(1)} ms, module ${cMod.toFixed(1)} ms`);
  const hTs = timeIt(() => S.healedTs(tFlat), 1);
  const hMod = timeIt(() => wasm.strict(515, [tFlat]), 1);
  console.log(`timing healed ${label}: TS ${hTs.toFixed(1)} ms, module ${hMod.toFixed(1)} ms`);
  const fTs = timeIt(() => S.faceOutlineTs(tFlat, picks), 1);
  const fMod = timeIt(() => wasm.strict(516, [tFlat, tPicks]), 1);
  console.log(`timing faceOutline ${label}: TS ${fTs.toFixed(1)} ms, module ${fMod.toFixed(1)} ms`);
}

{
  const flat = flatTris(sheet(224, prng(99)));
  const triCount = flat.length / 9;
  const label = `${triCount.toLocaleString("en")} triangles`;
  const pick: Pick = { point: [(flat[0]! + flat[3]! + flat[6]!) / 3, (flat[1]! + flat[4]! + flat[7]!) / 3, (flat[2]! + flat[5]! + flat[8]!) / 3], normal: [0, 0, 1] };
  const fTs = timeIt(() => S.solidFaceTs(flat, pick), 1);
  const fMod = timeIt(() => wasm.strict(517, [flat, Float64Array.from([...pick.point, ...pick.normal])]), 1);
  console.log(`timing solidFace ${label}: TS ${fTs.toFixed(1)} ms, module ${fMod.toFixed(1)} ms`);
  const faceOrText = S.solidFaceTs(flat, pick);
  if (typeof faceOrText === "string") console.log(`timing skipped (no face): ${faceOrText}`);
  else {
  const face = faceOrText;
  const args = S.faceArgs(face);
  const sTs = timeIt(() => S.faceSlabTs(face, 1), 1);
  const sMod = timeIt(() => wasm.strict(518, [...args, 1]), 1);
  console.log(`timing faceSlab ${label}: TS ${sTs.toFixed(1)} ms, module ${sMod.toFixed(1)} ms`);
  const mTs = timeIt(() => S.movedFaceTs(face, 1), 1);
  const mMod = timeIt(() => wasm.strict(520, [...args, 1]), 1);
  console.log(`timing movedFace ${label}: TS ${mTs.toFixed(1)} ms, module ${mMod.toFixed(1)} ms`);
}
}

console.log(`solidFacesWasm: ${cases} cases, ${nonEmpty} non-empty`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
