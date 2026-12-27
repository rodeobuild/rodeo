// The SketchUp 2025 writer's recorder: the calls write.ts makes on openskp's VffBuilder (materials, layers, faces, definitions,
// groups and instances so far), recorded in order into a flat stream (ops, names, numbers) that skp.wasm's vff.rs (operation
// 8) replays on openskp's template state to give the model.dat. The ids the calls return are worked out here the way openskp
// allocates them (from the blank template's next id), so a handle written into a later call is the id the module gives the
// same entity. Nothing is written while the drawing is recorded: a call the module does not take throws NotRouted, and the
// export goes to openskp exactly as it was. The material.xml entries of a colour material or a layer (the zip's) are not in
// the stream yet; the routed writer must add them before it takes a drawing with either.
//
// GUIDs: each one is a slot of 16 numbers in the stream, drawn in modelDat (in the order openskp draws them) from
// crypto.getRandomValues: a component's or a group's definition guid (uuid-style bytes, a component's drawn as it begins, a
// group's as it closes), an instance's and a placed group's (the template's bytes). `draws` keeps the raw bytes, so a fallback
// to openskp after a refusal by the module replays them (write.ts's replayingGuids) and writes the bytes openskp writes alone.

import { buildBlankVff, buildPlainPng, SkpWriteError } from "openskp";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { NotRouted, Stream } from "./classicRecord.ts";
import { zipRust, ZIP_OP, type ZipEntryLike } from "./zipRust.ts";
import type { Flagger } from "./write.ts";

/** the operation skp.wasm runs the VFF replay on (rust/src/lib.rs) */
export const VFF_OP = 8;
/** the stream's op codes (vff.rs's CALL_*) */
const CALL = { MATERIAL: 1, LAYER: 2, FACE: 3, BEGIN: 4, END: 5, INSTANCE: 6, GROUP_INSTANCE: 7, POLYLINE: 8, ARC: 9, TEXTURE: 10, FACE_UV: 11, GUIDE: 12, CIRCLE: 13 } as const;
/** the soft and smooth edge flags of a face's new edges that openskp's hook gives them (6, plus 8 soft and 16 smooth) */
const SOFT_FLAGS = 6 | 8 | 16;
/** openskp's byte order of a uuid (archiveUuid, randomUuidLeBytes) */
const GUID_ORDER = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];

let blankCache: ReturnType<typeof buildBlankVff> | null = null;
/** openskp's blank template, built once (the same template openskp's createVff starts from) */
export function blankTemplate(): ReturnType<typeof buildBlankVff> {
  return (blankCache ??= buildBlankVff());
}

/**
 * A name openskp takes that the replay can give to the bit: text with no unpaired surrogate (UTF-8 cannot hold one), no control
 * character but tab, newline and carriage return, and no U+FFFE or U+FFFF. Non-ASCII text is folded alike on both sides: openskp
 * and the module both lowercase with the engine's toLowerCase (the module's Rust str::to_lowercase gives the same strings).
 */
function plainName(name: unknown): string {
  if (typeof name !== "string") throw new NotRouted("a name that is not text");
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = name.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) throw new NotRouted("a name with an unpaired surrogate");
      i++;
    } else if ((c >= 0xdc00 && c <= 0xdfff) || (c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 0xfffe || c === 0xffff) {
      throw new NotRouted("a name the replay does not take");
    }
  }
  return name;
}

/** openskp's validatedRgba: three or four integers in 0 to 255 */
function checkRgba(rgba: unknown): void {
  if (!Array.isArray(rgba) && !ArrayBuffer.isView(rgba)) throw new NotRouted("a colour that is not a list");
  const list = rgba as ArrayLike<unknown>;
  const full = list.length === 3 ? [list[0], list[1], list[2], 255] : Array.from(list);
  if (full.length !== 4 || !full.every((ch) => typeof ch === "number" && Number.isInteger(ch) && ch >= 0 && ch <= 255)) {
    throw new NotRouted("a colour that is not three or four integers");
  }
}

/** Attributes (openskp writes them into the entity) are not in the stream yet */
function noAttributes(opts: Record<string, unknown>): void {
  for (const key of ["attributes", "attributeDicts"]) {
    const v = opts[key];
    if (v !== undefined && !(Array.isArray(v) && v.length === 0)) throw new NotRouted(`${key} is not routed yet`);
  }
}

/** A point as openskp's pointsList takes it: three finite numbers (NotRouted otherwise, and openskp throws there) */
function pointOf(p: unknown): [number, number, number] {
  if ((!Array.isArray(p) && !ArrayBuffer.isView(p)) || (p as ArrayLike<unknown>).length !== 3) throw new NotRouted("a point that is not a triple");
  const a = p as ArrayLike<unknown>;
  const c: [number, number, number] = [Number(a[0]), Number(a[1]), Number(a[2])];
  if (!Number.isFinite(c[0]) || !Number.isFinite(c[1]) || !Number.isFinite(c[2])) throw new NotRouted("a point that is not finite");
  return c;
}

/** openskp's matrix13(translation, matrix3x3, rotation): the 13 numbers an instance or group writes (NotRouted where openskp throws, or a rotation is given) */
function matrix13Of(translation: unknown, matrix3x3: unknown, rotation: unknown): number[] {
  if (rotation !== undefined) throw new NotRouted("a rotation is not routed yet");
  let m: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (matrix3x3 !== undefined) {
    if (!Array.isArray(matrix3x3) && !ArrayBuffer.isView(matrix3x3)) throw new NotRouted("a matrix that is not a list");
    const flat: number[] = [];
    for (const item of matrix3x3 as Iterable<unknown>) {
      if (Array.isArray(item) || ArrayBuffer.isView(item)) for (const sub of item as Iterable<unknown>) flat.push(Number(sub));
      else flat.push(Number(item));
    }
    if (flat.length !== 9 || !flat.every(Number.isFinite)) throw new NotRouted("a matrix that is not nine finite numbers");
    m = flat;
  }
  const t = translation as ArrayLike<unknown>;
  if ((!Array.isArray(translation) && !ArrayBuffer.isView(translation)) || t.length !== 3) throw new NotRouted("a translation that is not a triple");
  const tx = [Number(t[0]), Number(t[1]), Number(t[2])];
  if (!tx.every(Number.isFinite)) throw new NotRouted("a translation that is not finite");
  return [...m, tx[0], tx[1], tx[2], 1];
}

/** a material or layer handle an option gives: 0 or none, or one of this recorder's (NotRouted otherwise, as openskp's _validate* throws) */
function handleOf(value: unknown, known: Set<number>, what: string): number {
  if (value === undefined || value === null || value === 0) return 0;
  if (typeof value !== "number" || !known.has(value)) throw new NotRouted(`a ${what} that is not this recorder's`);
  return value;
}

/**
 * The recorder's keys in flat typed arrays (no object or string per key): an open-addressing table, its slots holding entry
 * numbers and each entry's three coordinates and value in parallel arrays. A point's numbers are the key; -0 is read as 0
 * (as openskp's text key reads it), and points are finite (pointOf), so the same numbers are the same point.
 */
const HASH_FLOATS = new Float64Array(1);
const HASH_WORDS = new Uint32Array(HASH_FLOATS.buffer);
/** a number's bits, mixed to 32 bits (its +0 is taken by the caller) */
function bitsMix(v: number): number {
  HASH_FLOATS[0] = v;
  return Math.imul(HASH_WORDS[0] ^ Math.imul(HASH_WORDS[1], 0x27d4eb2d), 0x9e3779b1);
}

class PointMap {
  private slots = new Int32Array(16).fill(-1);
  private xs = new Float64Array(8);
  private ys = new Float64Array(8);
  private zs = new Float64Array(8);
  private vals = new Float64Array(8);
  private n = 0;

  private slotOf(x: number, y: number, z: number): number {
    let h = bitsMix(x) ^ Math.imul(bitsMix(y), 0x85ebca6b) ^ Math.imul(bitsMix(z), 0xc2b2ae35);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return h & (this.slots.length - 1);
  }

  /** the entry for a point's numbers, or -1 */
  private find(x: number, y: number, z: number): number {
    const mask = this.slots.length - 1;
    for (let s = this.slotOf(x, y, z); ; s = (s + 1) & mask) {
      const e = this.slots[s];
      if (e < 0) return -1;
      if (this.xs[e] === x && this.ys[e] === y && this.zs[e] === z) return e;
    }
  }

  get(p: readonly number[]): number | undefined {
    const e = this.find(p[0] + 0, p[1] + 0, p[2] + 0);
    return e < 0 ? undefined : this.vals[e];
  }

  has(p: readonly number[]): boolean {
    return this.find(p[0] + 0, p[1] + 0, p[2] + 0) >= 0;
  }

  set(p: readonly number[], v: number): void {
    const x = p[0] + 0;
    const y = p[1] + 0;
    const z = p[2] + 0;
    const e = this.find(x, y, z);
    if (e >= 0) {
      this.vals[e] = v;
      return;
    }
    if (this.n === this.xs.length) this.grow();
    const at = this.n++;
    this.xs[at] = x;
    this.ys[at] = y;
    this.zs[at] = z;
    this.vals[at] = v;
    const mask = this.slots.length - 1;
    let s = this.slotOf(x, y, z);
    while (this.slots[s] >= 0) s = (s + 1) & mask;
    this.slots[s] = at;
    if (this.n * 2 > this.slots.length) this.rehash(this.slots.length * 2);
  }

  private grow(): void {
    const size = this.xs.length * 2;
    const widen = (a: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> => {
      const b = new Float64Array(size);
      b.set(a);
      return b;
    };
    this.xs = widen(this.xs);
    this.ys = widen(this.ys);
    this.zs = widen(this.zs);
    this.vals = widen(this.vals);
  }

  private rehash(size: number): void {
    this.slots = new Int32Array(size).fill(-1);
    const mask = size - 1;
    for (let e = 0; e < this.n; e++) {
      let s = this.slotOf(this.xs[e], this.ys[e], this.zs[e]);
      while (this.slots[s] >= 0) s = (s + 1) & mask;
      this.slots[s] = e;
    }
  }
}

/** The same for a pair of whole numbers (ids), in the order given: an edge's two vertices, ordered by the caller */
class PairMap {
  private slots = new Int32Array(16).fill(-1);
  private as = new Float64Array(8);
  private bs = new Float64Array(8);
  private vals = new Float64Array(8);
  private n = 0;

  private slotOf(a: number, b: number): number {
    let h = Math.imul(bitsMix(a), 0x85ebca6b) ^ bitsMix(b);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return h & (this.slots.length - 1);
  }

  private find(a: number, b: number): number {
    const mask = this.slots.length - 1;
    for (let s = this.slotOf(a, b); ; s = (s + 1) & mask) {
      const e = this.slots[s];
      if (e < 0) return -1;
      if (this.as[e] === a && this.bs[e] === b) return e;
    }
  }

  get(a: number, b: number): number | undefined {
    const e = this.find(a, b);
    return e < 0 ? undefined : this.vals[e];
  }

  has(a: number, b: number): boolean {
    return this.find(a, b) >= 0;
  }

  set(a: number, b: number, v: number): void {
    const e = this.find(a, b);
    if (e >= 0) {
      this.vals[e] = v;
      return;
    }
    if (this.n === this.as.length) {
      const size = this.as.length * 2;
      const widen = (x: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> => {
        const y = new Float64Array(size);
        y.set(x);
        return y;
      };
      this.as = widen(this.as);
      this.bs = widen(this.bs);
      this.vals = widen(this.vals);
    }
    const at = this.n++;
    this.as[at] = a;
    this.bs[at] = b;
    this.vals[at] = v;
    const mask = this.slots.length - 1;
    let s = this.slotOf(a, b);
    while (this.slots[s] >= 0) s = (s + 1) & mask;
    this.slots[s] = at;
    if (this.n * 2 > this.slots.length) {
      const size = this.slots.length * 2;
      this.slots = new Int32Array(size).fill(-1);
      for (let e = 0; e < this.n; e++) {
        let t = this.slotOf(this.as[e], this.bs[e]);
        while (this.slots[t] >= 0) t = (t + 1) & (size - 1);
        this.slots[t] = e;
      }
    }
  }
}

/**
 * The soft flags write.ts's flagger gives a face's edges, by their two ends (either order): each end is numbered, and the
 * edges at an end are listed (a face's edges meet two or so at a point), so a lookup is short.
 */
class PointEdges {
  private readonly index = new PointMap();
  private readonly at: number[][] = [];
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  private readonly soft: boolean[] = [];

  private numberOf(p: readonly number[]): number {
    const have = this.index.get(p);
    if (have !== undefined) return have;
    const k = this.at.length;
    this.index.set(p, k);
    this.at.push([]);
    return k;
  }

  set(a: readonly number[], b: readonly number[], soft: boolean): void {
    const ia = this.numberOf(a);
    const ib = this.numberOf(b);
    const k = this.soft.length;
    this.from.push(ia);
    this.to.push(ib);
    this.soft.push(soft);
    this.at[ia].push(k);
    if (ib !== ia) this.at[ib].push(k);
  }

  /** the last edge set between a and b (in either order), its soft flag; undefined where there is none */
  get(a: readonly number[], b: readonly number[]): boolean | undefined {
    const ia = this.index.get(a);
    const ib = this.index.get(b);
    if (ia === undefined || ib === undefined) return undefined;
    let found: boolean | undefined;
    for (const k of this.at[ia]) {
      const f = this.from[k];
      const t = this.to[k];
      if ((f === ia && t === ib) || (f === ib && t === ia)) found = this.soft[k];
    }
    return found;
  }

  has(a: readonly number[], b: readonly number[]): boolean {
    return this.get(a, b) !== undefined;
  }
}

/** openskp's addCurveEdges takes no layer or hidden, soft and smooth flags here (not routed); these are refused */
function noCurveOptions(opts: Record<string, unknown>): void {
  for (const key of ["layer", "hiddenEdges", "softEdges", "smoothEdges", "attributes", "attributeDicts"]) {
    const v = opts[key];
    if (v !== undefined && v !== null && v !== false && !(Array.isArray(v) && v.length === 0)) throw new NotRouted(`${key} is not routed for a curve yet`);
  }
}

/** openskp's addCurveEdges' repeated-point check: no segment of a curve runs from a point to itself (NotRouted where openskp throws) */
function checkCurveSegments(pts: readonly (readonly number[])[], closed: boolean): void {
  const n = pts.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i % n];
    const b = pts[(i + 1) % n];
    if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) throw new NotRouted("a curve with a repeated adjacent point");
  }
}

/** openskp's sum3: three numbers added with a compensated sum (the plain sum where one is not finite) */
function sum3(a: number, b: number, c: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return a + b + c;
  let s = a;
  let cs = 0;
  for (const x of [b, c]) {
    const t = s + x;
    cs += Math.abs(s) >= Math.abs(x) ? s - t + x : x - t + s;
    s = t;
  }
  return s + cs;
}

/**
 * openskp's computeCurvePoints for an arc (numSegments + 1 points, the basis from circleBasis2 of the unit normal): the arc's
 * points as they fall on the module's own arithmetic, so its vertices are the ones openskp dedupes (NotRouted where it throws)
 */
function arcPointsOf(center: readonly number[], normal: readonly number[], radius: number, segments: number, start: number, end: number): number[][] {
  return curvePointsOf(center, normal, radius, segments + 1, (i) => start + ((end - start) * i) / segments);
}

/** openskp's computeCurvePoints for a whole circle (buildCirclePoints: numSegments points, the first at angle 0, none repeated) */
function circlePointsOf(center: readonly number[], normal: readonly number[], radius: number, segments: number): number[][] {
  return curvePointsOf(center, normal, radius, segments, (i) => (2 * Math.PI * i) / segments);
}

/** `count` points of a circle through the basis of its normal (circleBasis2), at the angles `angleOf` gives (NotRouted where openskp throws) */
function curvePointsOf(center: readonly number[], normal: readonly number[], radius: number, count: number, angleOf: (i: number) => number): number[][] {
  const len = Math.sqrt(sum3(normal[0] * normal[0], normal[1] * normal[1], normal[2] * normal[2]));
  if (!Number.isFinite(len) || len < 1e-12) throw new NotRouted("a curve normal must not be the zero vector");
  const n = [normal[0] / len, normal[1] / len, normal[2] / len];
  const seed = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const dot = sum3(seed[0] * n[0], seed[1] * n[1], seed[2] * n[2]);
  const uRaw = [seed[0] - dot * n[0], seed[1] - dot * n[1], seed[2] - dot * n[2]];
  const uLen = Math.sqrt(sum3(uRaw[0] * uRaw[0], uRaw[1] * uRaw[1], uRaw[2] * uRaw[2]));
  const u = [uRaw[0] / uLen, uRaw[1] / uLen, uRaw[2] / uLen];
  const wRaw = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const wLen = Math.sqrt(sum3(wRaw[0] * wRaw[0], wRaw[1] * wRaw[1], wRaw[2] * wRaw[2]));
  const w = [wRaw[0] / wLen, wRaw[1] / wLen, wRaw[2] / wLen];
  const pts: number[][] = [];
  for (let i = 0; i < count; i++) {
    const angle = angleOf(i);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    pts.push([
      center[0] + radius * (c * u[0] + s * w[0]),
      center[1] + radius * (c * u[1] + s * w[1]),
      center[2] + radius * (c * u[2] + s * w[2]),
    ]);
  }
  if (!pts.every((p) => p.every(Number.isFinite))) throw new NotRouted("curve points overflowed");
  return pts;
}

/** openskp's planeFromPolygon2: the unit normal (nx, ny, nz) and the plane's d of a ring (NotRouted where it throws) */
function planeOf(points: readonly (readonly number[])[]): [number, number, number, number] {
  const n = points.length;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0, z0] = points[i];
    const [x1, y1, z1] = points[(i + 1) % n];
    nx += (y0 - y1) * (z0 + z1);
    ny += (z0 - z1) * (x0 + x1);
    nz += (x0 - x1) * (y0 + y1);
  }
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (length < 1e-9) throw new NotRouted("face points are collinear or degenerate");
  nx /= length;
  ny /= length;
  nz /= length;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of points) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= n;
  cy /= n;
  cz /= n;
  return [nx, ny, nz, nx * cx + ny * cy + nz * cz];
}

/** openskp's unit normal of a ring (newellNormal, then unitNormal with sum3), as EntityEditor.addFace takes it */
function unitNormalOf(points: readonly (readonly number[])[]): number[] {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1, z1] = points[i];
    const [x2, y2, z2] = points[(i + 1) % n];
    nx += (y1 - y2) * (z1 + z2);
    ny += (z1 - z2) * (x1 + x2);
    nz += (x1 - x2) * (y1 + y2);
  }
  const length = Math.sqrt(sum3(nx ** 2, ny ** 2, nz ** 2));
  if (length === 0) throw new NotRouted("a zero-area face");
  return [nx / length, ny / length, nz / length];
}

/** openskp's frontUv pins as the module takes them: three [x, y, z, u, v] (NotRouted where openskp's check would throw) */
function pinsOf(frontUv: unknown): number[][] {
  if (!Array.isArray(frontUv) || frontUv.length !== 3) throw new NotRouted("texture positioning that is not three pins");
  return frontUv.map((pair: unknown) => {
    if (!Array.isArray(pair) || pair.length !== 2 || !Array.isArray(pair[0]) || pair[0].length !== 3 || !Array.isArray(pair[1]) || pair[1].length !== 2) {
      throw new NotRouted("texture positioning that is not (point, uv) pairs");
    }
    const v = [...pair[0], ...pair[1]].map((x) => Number(x));
    if (!v.every(Number.isFinite)) throw new NotRouted("texture pins that are not finite");
    return v;
  });
}

/** The options of VffBuilder.addFace this recorder takes (the rest of openskp's are refused, see addFace) */
export interface FaceOptions {
  material?: number | null;
  backMaterial?: number | null;
  layer?: number | null;
  holes?: readonly (readonly unknown[])[];
  hidden?: boolean;
  hiddenEdges?: boolean;
  softEdges?: boolean;
  smoothEdges?: boolean;
  [key: string]: unknown;
}

/** The options of addComponentDefinition this recorder takes */
export interface DefinitionOptions {
  isGroup?: boolean;
  alwaysFacesCamera?: boolean;
  shadowsFaceSun?: boolean;
  [key: string]: unknown;
}

/** The options of addGroup (a placed group), addInstance and addGroupInstance this recorder takes */
export interface PlacementOptions {
  name?: string;
  translation?: readonly number[];
  matrix3x3?: unknown;
  rotation?: unknown;
  material?: number | null;
  layer?: number | null;
  hidden?: boolean;
  [key: string]: unknown;
}

/** A definition the recorder closed: its container id and its name (the handle addInstance takes) */
export class RecordedDefinition {
  constructor(
    readonly id: number,
    readonly name: string,
  ) {}
}

/** Records VffBuilder's calls and gives the model.dat they make over the blank template. */
/** openskp's VffBuilder as the recorder uses it: the material and layer calls, and its file (its template is reached for the model.dat) */
export interface Shadow {
  /** openskp's EntityEditor of the shadow's root: its uvPlacement reads the shadow's texture sizes and throws where openskp does */
  addMaterial(name: string, rgba: readonly number[], opacityOrOptions?: number | Record<string, unknown>): unknown;
  addLayer(name: string, optionsOrColor?: readonly number[] | Record<string, unknown>): unknown;
  addTextureMaterial(name: string, image: Uint8Array, texturePath: string, appliedHeight: number, appliedWidth: number, opacity?: number): unknown;
  toBytes(): Uint8Array;
  _template: ShadowTemplate;
  _openDefinitions: { size: number };
  _root: { uvPlacement(pins: unknown, material: unknown, normal: readonly number[]): unknown; finalize(): unknown };
}

/** openskp's Template under the shadow: its document (replaced by the module's model.dat), and what its build writes around it */
interface ShadowTemplate {
  document: unknown;
  readonly header: Uint8Array;
  readonly entries: readonly ZipEntryLike[];
  readonly newEntries: readonly ZipEntryLike[];
  readonly thumbnailPng: Uint8Array | null;
  metaBytes(): Uint8Array;
  build(): Uint8Array;
}

/** the 2025 files whose zip the module wrote (routed), and those openskp's build wrote after the module declined (fallback) */
export const zipRoutes = { routed: 0, fallback: 0 };

const MODEL_THUMBNAIL = "meta/model_thumbnail.png";
const PREVIEW_THUMBNAIL = "meta/preview_thumbnail.png";

/**
 * The entries openskp's Template.build writes around the model.dat, in its order: the two thumbnails (a missing one is the
 * plain picture), the meta, the materials, the entries added since, the others, and the model.dat last.
 */
function shadowEntries(t: ShadowTemplate, modelDat: Uint8Array): ZipEntryLike[] {
  const meta = t.metaBytes();
  const thumbs: ZipEntryLike[] = [];
  const materials: ZipEntryLike[] = [];
  const others: ZipEntryLike[] = [];
  for (const entry of t.entries) {
    if (entry.name === "model.dat" || entry.name === "meta/meta.dat") continue;
    if (entry.name === MODEL_THUMBNAIL || entry.name === PREVIEW_THUMBNAIL) thumbs.push({ name: entry.name, data: entry.data, flag: 0, internalAttr: 0 });
    else if (entry.name.startsWith("materials/")) materials.push(entry);
    else others.push(entry);
  }
  if (thumbs.length < 2) {
    const fallbackPng = t.thumbnailPng ?? buildPlainPng();
    const existing = new Set(thumbs.map((e) => e.name));
    for (const fallback of [MODEL_THUMBNAIL, PREVIEW_THUMBNAIL]) {
      if (!existing.has(fallback)) thumbs.push({ name: fallback, data: fallbackPng, flag: 0, internalAttr: 0 });
    }
  }
  const model = thumbs.find((e) => e.name === MODEL_THUMBNAIL);
  const preview = thumbs.find((e) => e.name === PREVIEW_THUMBNAIL);
  if (!model || !preview) throw new Error("a thumbnail is missing");
  return [model, preview, { name: "meta/meta.dat", data: meta, flag: 6, internalAttr: 0 }, ...materials, ...t.newEntries, ...others, { name: "model.dat", data: modelDat, flag: 6, internalAttr: 0 }];
}

export class VffRecorder {
  /** the stream: each call's op, its name, and its numbers */
  readonly ops: number[] = [];
  readonly names: string[] = [];
  readonly nums = new Stream();
  /** each GUID's raw bytes as they were drawn, in order (for a fallback to openskp to replay, see write.ts) */
  readonly draws: Uint8Array[] = [];

  // openskp's state: the builder's name maps (raw names), and the template's (its unique names and their lowercase forms)
  private readonly blank = blankTemplate();
  private nextId = this.blank.initialNextId;
  private readonly builderMaterials = new Map<string, number>();
  private readonly builderLayers = new Map<string, number>();
  private readonly materials = new Map<string, number>();
  private readonly materialNames = new Map<string, string>();
  private readonly layers = new Map<string, number>();
  private readonly layerNames = new Map<string, string>();
  private readonly materialIds = new Set<number>();
  private readonly layerIds = new Set<number>();
  /** openskp's definition names (lowercase), and the container ids of the definitions closed so far */
  private readonly definitionNames = new Set<string>();
  private readonly definitions = new Set<number>();
  /** the open definition (one at a time): its container id, name and kind */
  private open: { id: number; name: string; kind: 0 | 1 } | null = null;
  /** the editor's vertices and edges by openskp's keys (its ids only: the count of new ones is what the ids depend on): the root's, or the open definition's */
  private vertexIds = new PointMap();
  private edgeIds = new PairMap();
  /** the root editor's maps while a definition is open */
  private parked: { vertexIds: PointMap; edgeIds: PairMap } | null = null;
  /** GUID slots: where each sits in `nums`, and whether openskp draws it as the template's guid (true) or a uuid (false) */
  private readonly guids: { at: number; template: boolean }[] = [];
  /** the soft flags of the face being written, set by the flagger write.ts takes for it (openskp's hook: null otherwise) */
  private soft: PointEdges | null = null;
  /** the fresh edges of the face the flagger is set for, and whether that face drew them as openskp's hook would (null until addFace) */
  private softCount = 0;
  private faceRight: boolean | null = null;

  /**
   * `shadow` is openskp's own VffBuilder for the same drawing: it takes only the material and layer calls (which draw no GUIDs),
   * so its template holds their material.xml entries, and toBytes hands it the model.dat from Rust to write the file with openskp's zip
   */
  constructor(private readonly shadow: Shadow | null = null) {
    // initFromBlankDocument: the default layer is the template's, and the builder's name map starts with it
    this.layers.set(this.blank.defaultLayerName, this.blank.defaultLayerId);
    this.layerNames.set(this.blank.defaultLayerName.toLowerCase(), this.blank.defaultLayerName);
    this.builderLayers.set(this.blank.defaultLayerName, this.blank.defaultLayerId);
    this.layerIds.add(this.blank.defaultLayerId);
  }

  private alloc(): number {
    return this.nextId++;
  }

  /** a GUID slot of 16 numbers, drawn in modelDat */
  private guidSlot(template: boolean): void {
    this.guids.push({ at: this.nums.length, template });
    for (let i = 0; i < 16; i++) this.nums.add(0);
  }

  /** openskp's uniqueMaterialName */
  private uniqueMaterialName(name: string): string {
    if (this.materials.has(name)) return name;
    if (this.materialNames.has(name.toLowerCase())) {
      let counter = 1;
      while (this.materialNames.has(`${name}${counter}`.toLowerCase())) counter += 1;
      return `${name}${counter}`;
    }
    return name;
  }

  /** openskp's _uniqueDefinitionName */
  private uniqueDefinitionName(name: string): string {
    const lower = name.toLowerCase();
    if (!this.definitionNames.has(lower)) {
      this.definitionNames.add(lower);
      return name;
    }
    let counter = 1;
    while (this.definitionNames.has(`${name}#${counter}`.toLowerCase())) counter += 1;
    const unique = `${name}#${counter}`;
    this.definitionNames.add(unique.toLowerCase());
    return unique;
  }

  /** VffBuilder.addMaterial for a colour material: its id (the builder's own map first, then openskp's template's) */
  addMaterial(name: string, rgba: readonly number[], opacityOrOptions?: number | Record<string, unknown>): number {
    const id = this.recordMaterial(name, rgba, opacityOrOptions);
    this.shadow?.addMaterial(name, rgba, opacityOrOptions);
    return id;
  }

  private recordMaterial(name: string, rgba: readonly number[], opacityOrOptions?: number | Record<string, unknown>): number {
    plainName(name);
    const existing = this.builderMaterials.get(name);
    if (existing !== undefined) return existing;
    checkRgba(rgba);
    let opacity: unknown = opacityOrOptions;
    if (typeof opacityOrOptions === "object" && opacityOrOptions !== null) {
      noAttributes(opacityOrOptions);
      opacity = opacityOrOptions.opacity;
    }
    if (opacity !== undefined && !Number.isFinite(Number(opacity))) throw new NotRouted("a material opacity that is not finite");
    let id = this.materials.get(name);
    if (id === undefined) {
      const unique = this.uniqueMaterialName(name);
      id = this.alloc();
      this.ops.push(CALL.MATERIAL);
      this.names.push(name);
      this.materials.set(unique, id);
      this.materialIds.add(id);
      this.materialNames.set(unique.toLowerCase(), unique);
    }
    this.builderMaterials.set(name, id);
    return id;
  }

  /**
   * VffBuilder.addTextureMaterial: its id, and the shadow's call (which writes the image and the material.xml into the zip). The
   * material's record is a colour material's; its applied size is in the stream for the UVs of the faces placed on it.
   */
  addTextureMaterial(name: string, image: Uint8Array, texturePath: string, appliedHeight: number, appliedWidth: number, opacity?: number): number {
    const id = this.recordTexture(name, appliedWidth, appliedHeight, opacity);
    this.shadow?.addTextureMaterial(name, image, texturePath, appliedHeight, appliedWidth, opacity);
    return id;
  }

  private recordTexture(name: string, width: number, height: number, opacity?: number): number {
    plainName(name);
    const existing = this.builderMaterials.get(name);
    if (existing !== undefined) return existing;
    // openskp's _registerTextureMaterial: a finite, positive size and a finite opacity (the shadow throws the same where not)
    const w = Number(width);
    const h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) throw new NotRouted("a texture size that is not positive and finite");
    if (opacity !== undefined && !Number.isFinite(Number(opacity))) throw new NotRouted("a texture opacity that is not finite");
    let id = this.materials.get(name);
    if (id === undefined) {
      const unique = this.uniqueMaterialName(name);
      id = this.alloc();
      this.ops.push(CALL.TEXTURE);
      this.names.push(name);
      this.nums.push(w, h);
      this.materials.set(unique, id);
      this.materialIds.add(id);
      this.materialNames.set(unique.toLowerCase(), unique);
    }
    this.builderMaterials.set(name, id);
    return id;
  }

  /** VffBuilder.addLayer: its id (the builder's own map first, then openskp's template's, which also takes the layer's name ignoring case) */
  addLayer(name: string, optionsOrColor?: readonly number[] | Record<string, unknown>): number {
    const id = this.recordLayer(name, optionsOrColor);
    this.shadow?.addLayer(name, optionsOrColor);
    return id;
  }

  private recordLayer(name: string, optionsOrColor?: readonly number[] | Record<string, unknown>): number {
    plainName(name);
    const existing = this.builderLayers.get(name);
    if (existing !== undefined) return existing;
    const opts: Record<string, unknown> =
      Array.isArray(optionsOrColor) || ArrayBuffer.isView(optionsOrColor) ? { color: optionsOrColor } : { ...((optionsOrColor as Record<string, unknown> | undefined) ?? {}) };
    if (opts.color !== undefined) checkRgba(opts.color);
    noAttributes(opts);
    const hidden = Boolean(opts.hidden ?? false);
    let id = this.layers.get(name);
    if (id === undefined) {
      const canon = this.layerNames.get(name.toLowerCase());
      if (canon !== undefined) {
        id = this.layers.get(canon);
      } else {
        id = this.alloc();
        this.alloc(); // the layer's material
        this.ops.push(CALL.LAYER);
        this.names.push(name);
        this.nums.push(hidden ? 1 : 0);
        this.layers.set(name, id);
        this.layerIds.add(id);
        this.layerNames.set(name.toLowerCase(), name);
      }
    }
    this.builderLayers.set(name, id as number);
    return id as number;
  }

  /** openskp's editor vertex for a point: a new id unless the point is already there */
  private vertex(p: readonly number[]): number {
    const have = this.vertexIds.get(p);
    if (have !== undefined) return have;
    const id = this.alloc();
    this.vertexIds.set(p, id);
    return id;
  }

  /** openskp's editor edge between two vertices: a new id unless the pair is already an edge */
  private edge(a: number, b: number): void {
    const lo = a <= b ? a : b;
    const hi = a <= b ? b : a;
    if (!this.edgeIds.has(lo, hi)) this.edgeIds.set(lo, hi, this.alloc());
  }

  /**
   * openskp's addCurveEdges id allocation: the segments that add an edge (simulated with the new vertices' temporary ids), the
   * runs of them (a closed curve's first and last join, runs of one dropped) each taking a curve id, then each segment's
   * vertices and edge in order. Only the ids are kept here; vff.rs writes the records.
   */
  private curveIds(pts: readonly (readonly number[])[], closed: boolean): void {
    const n = pts.length;
    const count = closed ? n : n - 1;
    const tempIds = new PointMap();
    let nextTemp = -1;
    const vertexId = (p: readonly number[]): number => {
      const have = this.vertexIds.get(p);
      if (have !== undefined) return have;
      let tmp = tempIds.get(p);
      if (tmp === undefined) {
        tmp = nextTemp;
        nextTemp -= 1;
        tempIds.set(p, tmp);
      }
      return tmp;
    };
    // the edges this curve adds so far, on top of the editor's own (which it never changes): no copy of the editor's map per curve
    const added = new PairMap();
    const segNew: boolean[] = [];
    for (let i = 0; i < count; i++) {
      const a = vertexId(pts[i % n]);
      const b = vertexId(pts[(i + 1) % n]);
      const lo = a <= b ? a : b;
      const hi = a <= b ? b : a;
      if (this.edgeIds.has(lo, hi) || added.has(lo, hi)) segNew.push(false);
      else {
        added.set(lo, hi, 1);
        segNew.push(true);
      }
    }
    let runs: number[][] = [];
    let current: number[] = [];
    for (let i = 0; i < segNew.length; i++) {
      if (segNew[i]) current.push(i);
      else if (current.length > 0) {
        runs.push(current);
        current = [];
      }
    }
    if (current.length > 0) runs.push(current);
    if (closed && runs.length >= 2 && runs[0][0] === 0 && runs[runs.length - 1][runs[runs.length - 1].length - 1] === count - 1) {
      runs = [[...runs[runs.length - 1], ...runs[0]], ...runs.slice(1, -1)];
    }
    runs = runs.filter((r) => r.length >= 2);
    for (let r = 0; r < runs.length; r++) this.alloc();
    for (let i = 0; i < count; i++) {
      const start = this.vertex(pts[i % n]);
      const end = this.vertex(pts[(i + 1) % n]);
      this.edge(start, end);
    }
  }

  /**
   * VffBuilder.addFace on the root editor, or on the open definition's (as _addFaceTo and EntityEditor.addFace take it): the
   * points checked as openskp checks them (a hole on the outer boundary's plane within its tolerance), and the vertices, edges
   * and face given their ids in openskp's order. The module writes the records (vff.rs's FACE call, holes turned as openskp
   * turns them). Refused (NotRouted): UV positioning, attributes, automatic triangulation, and anything openskp would throw on.
   */
  addFace(points: readonly unknown[], options: FaceOptions = {}): void {
    // openskp's soft hook is on only inside a definition's editor: a root face with a flagger set is not routed
    if (this.open === null && this.soft !== null) throw new NotRouted("soft flags on a root face are not routed");
    if (options.autoTriangulate) throw new NotRouted("autoTriangulate is not routed yet");
    if (options.backUv != null) throw new NotRouted("back UV positioning is not routed yet");
    // openskp's uvMatrixFromPins takes exactly three (point, uv) pairs; the module places the front by them
    const pins = options.frontUv != null ? pinsOf(options.frontUv) : null;
    noAttributes(options);
    const outer = points.map(pointOf);
    if (outer.length < 3) throw new NotRouted("a face needs three points");
    const holes = (options.holes ?? []).map((h) => {
      const ring = (Array.isArray(h) ? h : []).map(pointOf);
      if (ring.length < 3) throw new NotRouted("a hole needs three points");
      return ring;
    });
    // openskp places the front from its pins (EntityEditor.uvPlacement, reading the shadow's texture sizes) before it makes any entity:
    // a degenerate placement throws SkpWriteError there, and write.ts leaves that face out; the shadow gives the same error
    if (options.frontUv != null && this.shadow) this.shadow._root.uvPlacement(options.frontUv, options.material ?? null, unitNormalOf(outer));
    const material = options.material ?? 0;
    const back = options.backMaterial ?? 0;
    const layer = options.layer ?? 0;
    if (material && !this.materialIds.has(material)) throw new NotRouted("a material that is not this recorder's");
    if (back && !this.materialIds.has(back)) throw new NotRouted("a back material that is not this recorder's");
    if (layer && !this.layerIds.has(layer)) throw new NotRouted("a layer that is not this recorder's");
    const flags = 6 | (options.hiddenEdges ? 1 : 0) | (options.softEdges ? 8 : 0) | (options.smoothEdges ? 16 : 0);

    // _addFaceTo: the outer boundary's plane, and each hole's points on it within a tolerance from the outer span
    const [nx, ny, nz, planeD] = planeOf(outer);
    let span = 0;
    for (let axis = 0; axis < 3; axis++) {
      let minV = Infinity;
      let maxV = -Infinity;
      for (const p of outer) {
        if (p[axis] < minV) minV = p[axis];
        if (p[axis] > maxV) maxV = p[axis];
      }
      if (maxV - minV > span) span = maxV - minV;
    }
    const tolerance = Math.max(span, 1) * 1e-6;
    for (const ring of holes) {
      for (const pt of ring) {
        if (Math.abs(nx * pt[0] + ny * pt[1] + nz * pt[2] - planeD) > tolerance) throw new NotRouted("a hole off the face's plane");
      }
    }

    // EntityEditor.addFace: no ring may repeat a point next to itself; then each ring's vertices and edges, then the face
    const rings = [outer, ...holes];
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const b = ring[(i + 1) % ring.length];
        if (ring[i][0] === b[0] && ring[i][1] === b[1] && ring[i][2] === b[2]) throw new NotRouted("a ring with a repeated point");
      }
    }
    // write.ts's hook, while its flagger is set: drew counts the new edges, unknown those not in the fresh list
    const hooked = this.soft !== null;
    let drew = 0;
    let unknown = 0;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const start = this.vertex(ring[i]);
        const end = this.vertex(ring[(i + 1) % ring.length]);
        const isNew = !this.edgeIds.has(start <= end ? start : end, start <= end ? end : start);
        this.edge(start, end);
        if (hooked && isNew) {
          drew++;
          if (!this.soft?.has(ring[i], ring[(i + 1) % ring.length])) unknown++;
        }
      }
    }
    if (hooked) this.faceRight = drew === this.softCount && unknown === 0;
    this.alloc(); // the face

    this.ops.push(pins ? CALL.FACE_UV : CALL.FACE);
    this.nums.push(material, back, layer, options.hidden ? 1 : 0, flags, rings.length);
    for (const ring of rings) {
      this.nums.push(ring.length);
      for (const p of ring) this.nums.push(p[0], p[1], p[2]);
    }
    // each edge's flags in the order the rings run: openskp's hook gives a new edge SOFT_FLAGS when the face's soft map says so
    const edgeFlags: number[] = [];
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        edgeFlags.push(this.soft ? (this.soft.get(a, b) ? SOFT_FLAGS : 6) : flags);
      }
    }
    this.nums.push(edgeFlags.length, ...edgeFlags);
    if (pins) for (const pin of pins) this.nums.push(...pin);
  }

  /**
   * write.ts's flagger (the Flagger its 2025 writer takes): the soft and smooth flags of the new edges of the face about to be
   * written, set until its done() is called (openskp's hook is on only inside that face's addFace)
   */
  flagger(): Flagger<VffRecorder> {
    return (_target, fresh) => {
      const soft = new PointEdges();
      for (const [a, b, s] of fresh) soft.set(a, b, s);
      this.soft = soft;
      this.softCount = fresh.length;
      this.faceRight = null;
      return () => {
        // the hook's answer: whether the face drew exactly its fresh edges (true when no face was written)
        const right = this.faceRight ?? true;
        this.soft = null;
        this.faceRight = null;
        return right;
      };
    };
  }

  /**
   * VffBuilder.addCircle (openskp's _addCircleTo): the circle's closed curve (its points, and a whole turn's frame, edges drawn with
   * flags 6), then the face on those points with its material, back material, layer and hidden flag (no holes, UV or attributes:
   * refused). `optionsOrSegments` is openskp's: a number of segments, or an options object (numSegments, 24 by default).
   */
  addCircle(center: unknown, normal: unknown, radius: number, optionsOrSegments: number | Record<string, unknown> = {}): void {
    const opts: Record<string, unknown> = typeof optionsOrSegments === "number" ? { numSegments: optionsOrSegments } : optionsOrSegments;
    for (const key of ["holes", "frontUv", "backUv", "attributes", "attributeDicts", "attributeDictName"]) {
      const v = opts[key];
      if (v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0)) throw new NotRouted(`${key} is not routed for a circle yet`);
    }
    const segments = opts.numSegments ?? 24;
    if (typeof segments !== "number" || !Number.isInteger(segments) || segments < 3 || segments > 255) throw new NotRouted("a circle's segments are out of range");
    const c = pointOf(center);
    const n = pointOf(normal);
    const r = Number(radius);
    if (!Number.isFinite(r)) throw new NotRouted("a circle's radius is not finite");
    const pts = circlePointsOf(c, n, r, segments);
    if (!pts.every((p) => p.every(Number.isFinite))) throw new NotRouted("curve points overflowed");
    checkCurveSegments(pts, true);
    this.curveIds(pts, true);
    this.ops.push(CALL.CIRCLE);
    this.nums.push(segments, c[0], c[1], c[2], n[0], n[1], n[2], r);
    this.addFace(pts, {
      material: opts.material as FaceOptions["material"],
      backMaterial: opts.backMaterial as FaceOptions["backMaterial"],
      layer: opts.layer as FaceOptions["layer"],
      hidden: Boolean(opts.hidden ?? false),
    });
  }

  /** not routed yet (step 5): a drawing with a construction point goes to openskp */
  /** VffBuilder.addConstructionPoint on the root: one guide point (its layer and hidden flag), its id allocated as openskp's is */
  addConstructionPoint(position: readonly number[], options: { layer?: number; hidden?: boolean } = {}): void {
    if (this.open) throw new NotRouted("a construction point inside a definition is not routed yet");
    const layer = handleOf(options.layer, this.layerIds, "layer");
    const p = pointOf(position);
    this.alloc(); // the point's id
    this.ops.push(CALL.GUIDE);
    this.nums.push(layer, options.hidden ? 1 : 0, p[0], p[1], p[2]);
  }

  /** the whole .skp file: openskp's zip and entry order around the model.dat the module wrote (the shadow template's build) */
  toBytes(): Uint8Array {
    if (this.shadow === null) throw new NotRouted("no builder to write the file with");
    const modelDat = this.modelDat();
    const shadow = this.shadow;
    shadow._template.document = { encode: () => modelDat };
    if (shadow._openDefinitions.size > 0 || !wasm.inUse() || !wasm.warm(ZIP_OP)) return shadow.toBytes();
    // openskp's toBytes (its finalize, then the template's build), with the zip written by the module (zipRust.ts); the module's
    // answer is what openskp's build gives for the same entries, and where the module hands it back, openskp's build writes it
    shadow._root.finalize();
    const t = shadow._template;
    let bytes: Uint8Array | typeof NO_WASM;
    try {
      bytes = zipRust(t.header, shadowEntries(t, modelDat));
    } catch {
      bytes = NO_WASM;
    }
    if (bytes !== NO_WASM) {
      zipRoutes.routed++;
      return bytes;
    }
    zipRoutes.fallback++;
    try {
      return t.build();
    } catch (err) {
      if (err instanceof SkpWriteError) throw err;
      throw new SkpWriteError(err instanceof Error ? err.message : String(err));
    }
  }

  /** VffBuilder.addPolyline into the open editor: the points as one curve (closed when asked), its edges drawn with openskp's flags of 6 */
  addPolyline(points: readonly unknown[], options: { closed?: boolean; [key: string]: unknown } = {}): void {
    noCurveOptions(options);
    const pts = points.map(pointOf);
    if (pts.length < 2) throw new NotRouted("a polyline needs at least 2 points");
    const closed = Boolean(options.closed);
    checkCurveSegments(pts, closed);
    this.curveIds(pts, closed);
    this.ops.push(CALL.POLYLINE);
    this.nums.push(closed ? 1 : 0, pts.length);
    for (const p of pts) this.nums.push(p[0], p[1], p[2]);
  }

  /** VffBuilder.addArc into the open editor: openskp's arc (segments from 3 to 255, the default 24), its points and frame made by the module */
  addArc(
    center: unknown,
    normal: unknown,
    radius: number,
    startAngle: number,
    endAngle: number,
    options: { numSegments?: number; [key: string]: unknown } = {},
  ): void {
    noCurveOptions(options);
    const segments = options.numSegments ?? 24;
    if (!Number.isInteger(segments) || segments < 3 || segments > 255) throw new NotRouted("an arc's segments are out of range");
    const c = pointOf(center);
    const n = pointOf(normal);
    const r = Number(radius);
    const start = Number(startAngle);
    const end = Number(endAngle);
    if (!Number.isFinite(r) || !Number.isFinite(start) || !Number.isFinite(end) || start === end) throw new NotRouted("an arc's radius or angles are not routed");
    const arcPts = arcPointsOf(c, n, r, segments, start, end);
    checkCurveSegments(arcPts, false);
    this.curveIds(arcPts, false);
    this.ops.push(CALL.ARC);
    this.nums.push(segments, start, end, c[0], c[1], c[2], n[0], n[1], n[2], r);
  }

  /** Opens a definition: openskp's VffComponentDefinitionBuilder (its id allocated, its editor empty, the root's maps parked) */
  private begin(name: string, kind: 0 | 1, alwaysFacesCamera: boolean, shadowsFaceSun: boolean, uuidGuid: boolean): void {
    if (this.open) throw new NotRouted("a definition opened inside another (openskp takes it, the replay does not yet)");
    plainName(name);
    const unique = this.uniqueDefinitionName(name);
    const id = this.alloc();
    this.parked = { vertexIds: this.vertexIds, edgeIds: this.edgeIds };
    this.vertexIds = new PointMap();
    this.edgeIds = new PairMap();
    this.open = { id, name: unique, kind };
    this.ops.push(CALL.BEGIN);
    this.names.push(unique);
    this.nums.push(id, kind, alwaysFacesCamera ? 1 : 0, shadowsFaceSun ? 1 : 0, uuidGuid ? 1 : 0);
    if (uuidGuid) this.guidSlot(false);
  }

  /**
   * Closes the open definition: the time it is added, its guid when openskp draws it at the close (a group's), and the group
   * placed around it in the root (`placed`: the placement's material, layer, hidden and matrix, its guid drawn after the
   * definition's)
   */
  private end(ownGuid: boolean, placed: { material: number; layer: number; hidden: boolean; matrix: number[] } | null): RecordedDefinition {
    const open = this.open;
    const parked = this.parked;
    if (!open || !parked) throw new NotRouted("no definition is open");
    this.ops.push(CALL.END);
    this.nums.push(Math.floor(Date.now() / 1000), ownGuid ? 1 : 0);
    if (ownGuid) this.guidSlot(true);
    this.nums.push(placed ? 1 : 0);
    if (placed) this.nums.push(placed.material, placed.layer, placed.hidden ? 1 : 0, ...placed.matrix);
    this.vertexIds = parked.vertexIds;
    this.edgeIds = parked.edgeIds;
    this.parked = null;
    this.open = null;
    this.definitions.add(open.id);
    if (placed) {
      this.alloc(); // the placed group's instance
      this.guidSlot(true);
    }
    return new RecordedDefinition(open.id, open.name);
  }

  /** VffBuilder.addComponentDefinition: `build` records the definition's calls, which are closed here */
  addComponentDefinition(name: string, build: (def: VffRecorder) => void, options: DefinitionOptions = {}): RecordedDefinition {
    noAttributes(options);
    const kind: 0 | 1 = options.isGroup ? 1 : 0;
    // since openskp 1.9 a component's guid is drawn as it closes, like a group's
    this.begin(name, kind, Boolean(options.alwaysFacesCamera), Boolean(options.shadowsFaceSun), false);
    build(this);
    return this.end(true, null);
  }

  /** VffBuilder.addGroup: a group definition (named "Group" when it has no name), placed in the root once `build` has recorded it */
  addGroup(build: (def: VffRecorder) => void, options: PlacementOptions = {}): RecordedDefinition {
    noAttributes(options);
    const material = handleOf(options.material, this.materialIds, "material");
    const layer = handleOf(options.layer, this.layerIds, "layer");
    const matrix = matrix13Of(options.translation ?? [0, 0, 0], options.matrix3x3, options.rotation);
    const hidden = Boolean(options.hidden ?? false);
    this.begin(options.name || "Group", 1, false, false, false);
    build(this);
    return this.end(true, { material, layer, hidden, matrix });
  }

  /** VffBuilder.addInstance (or, inside a definition, its addInstance): one instance of a closed definition */
  addInstance(definition: RecordedDefinition, options: PlacementOptions = {}): void {
    this.place(definition, options, false);
  }

  /** a group instance of a closed definition (addGroupInstance) */
  addGroupInstance(definition: RecordedDefinition, options: PlacementOptions = {}): void {
    this.place(definition, options, true);
  }

  private place(definition: RecordedDefinition, options: PlacementOptions, group: boolean): void {
    if (!(definition instanceof RecordedDefinition) || !this.definitions.has(definition.id)) throw new NotRouted("a definition this recorder did not close");
    noAttributes(options);
    const material = handleOf(options.material, this.materialIds, "material");
    const layer = handleOf(options.layer, this.layerIds, "layer");
    const matrix = matrix13Of(options.translation ?? [0, 0, 0], options.matrix3x3, options.rotation);
    const name = plainName(options.name ?? definition.name);
    this.alloc(); // the instance's id
    this.ops.push(group ? CALL.GROUP_INSTANCE : CALL.INSTANCE);
    this.names.push(name);
    this.nums.push(definition.id, material, layer, options.hidden ? 1 : 0, ...matrix);
    this.guidSlot(true);
  }

  /**
   * The model.dat the calls make over the blank template, from the module (operation 8), the GUIDs drawn first in the order
   * openskp draws them. Throws NotRouted where the module hands it back.
   */
  modelDat(): Uint8Array {
    this.drawGuids();
    const out = wasm.strict(VFF_OP, this.input());
    if (!(out instanceof Uint8Array)) throw new NotRouted(`the module gave ${typeof out === "string" ? `the text ${out.slice(0, 80)}` : typeof out}`);
    return out;
  }

  /** the call stream as vff.rs (op 8) reads it, with the blank template and the default layer */
  input(): Record<string, unknown> {
    if (this.open) throw new NotRouted("a definition still open");
    return {
      modelDat: this.blank.modelDat,
      nextId: this.blank.initialNextId,
      defaultLayer: [this.blank.defaultLayerName, this.blank.defaultLayerId, this.blank.defaultLayerMaterialFolder],
      ops: this.ops,
      names: this.names,
      nums: this.nums.bytes(),
    };
  }

  /** the GUID slots drawn in openskp's order, into the numbers before the module reads them */
  private drawGuids(): void {
    if (this.open) throw new NotRouted("a definition still open");
    for (const g of this.guids) {
      const raw = new Uint8Array(16);
      (globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): void } }).crypto.getRandomValues(raw);
      this.draws.push(raw);
      // openskp's randomUuidLeBytes (version and variant bits, then its byte order) or guidBytes (the template's bits, in order)
      const b = Uint8Array.from(raw);
      if (g.template) {
        b[7] = (b[7] & 15) | 64;
        b[8] = (b[8] & 63) | 128;
      } else {
        b[6] = (b[6] & 15) | 64;
        b[8] = (b[8] & 63) | 128;
      }
      for (let i = 0; i < 16; i++) this.nums.set(g.at + i, g.template ? b[i] : b[GUID_ORDER[i]]);
    }
  }
}

/** The warm-up input for op 8 (format's WasmSlot.warmWith): a made-up root with a layer, a colour material and a face */
export function vffWarmInput(): Record<string, unknown> {
  const rec = new VffRecorder();
  rec.addLayer("Warm layer", { hidden: false });
  rec.addMaterial("Warm", [200, 100, 50]);
  rec.addFace([[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
  rec.addConstructionPoint([0.5, 0.5, 0]);
  // a textured face (its material's applied size, and three pins) so the UV placement runs once warm too
  rec.addTextureMaterial("Warm texture", new Uint8Array(0), "warm.png", 2, 3);
  rec.addFace(
    [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
    { material: rec.addTextureMaterial("Warm texture 2", new Uint8Array(0), "warm2.png", 1, 1), frontUv: [[[0, 0, 0], [0, 0]], [[1, 0, 0], [1, 0]], [[0, 1, 0], [0, 1]]] },
  );
  return rec.input();
}
