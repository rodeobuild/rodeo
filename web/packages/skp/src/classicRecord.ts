// The SketchUp 2017 writer's recorder: the calls write.ts makes on openskp's builder, recorded in order into one flat
// stream (ops, floats, names), which skp.wasm's classic.rs (operation 6) replays on openskp's own state to write the file.
// Nothing is written and no randomness is drawn while the drawing is recorded, so a call the module does not take
// (NotRouted) leaves the export to openskp exactly as it was. The GUIDs are drawn last, in the order openskp draws them
// (each definition's as it begins, each group's at the root geometry's start, each instance's as it is placed), from the
// same crypto.getRandomValues, so a seeded source gives the same bytes both ways.
//
// openskp's own checks are repeated here where they decide what write.ts does: a face openskp would refuse (not planar, or
// a hole off its plane) throws SkpWriteError from addFace, as openskp's does, so write.ts takes it as refused.

import { create, SkpWriteError, type Point3, type SkpBuilder, type UvPair } from "openskp";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { Builder, Flagger, Into, Placing } from "./write.ts";

/** write.ts's call that the module does not take (a texture, a construction point, a dimension, ...): the export goes to openskp */
export class NotRouted extends Error {
  constructor(what: string) {
    super(`not routed: ${what}`);
    this.name = "NotRouted";
  }
}

/** The op codes of classic.rs's stream */
const OP = { MATERIAL: 1, LAYER: 2, DEFINITION: 3, DEFINITION_END: 4, FACE: 5, POLYLINE: 6, ARC: 7, INSTANCE: 8, GROUP_INSTANCE: 9, ENSURE: 10, TEXTURE: 11, POINT: 12 } as const;
/** the operation skp.wasm runs the classic writer on (rust/src/lib.rs) */
export const CLASSIC_OP = 6;
/** openskp's order of a v4 GUID's bytes (archiveUuid) */
const GUID_ORDER = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const PLACING_KEYS = new Set(["name", "layer", "translation", "matrix3x3"]);

type Vec = [number, number, number];

/** Numbers in a stream's part: a part is this many (1 MB), so a stream never grows or copies what it has */
const PART = 1 << 17;

/**
 * A stream of numbers the module reads as bytes, held in parts of PART numbers: a big drawing's stream is never a
 * JavaScript array of boxed numbers, is never copied to grow (no slack beyond its last part), and is handed over as
 * one byte view a part (the module reads the parts in place; no copy is made for the call).
 */
export class Stream {
  private parts: Float64Array[] = [];
  private n = 0;

  get length(): number {
    return this.n;
  }

  push(...xs: number[]): number {
    for (let i = 0; i < xs.length; i++) {
      const part = Math.floor(this.n / PART);
      if (part === this.parts.length) this.parts.push(new Float64Array(PART));
      this.parts[part]![this.n % PART] = xs[i]!;
      this.n++;
    }
    return this.n;
  }

  /** push of one number, no list made */
  add(x: number): void {
    const part = Math.floor(this.n / PART);
    if (part === this.parts.length) this.parts.push(new Float64Array(PART));
    this.parts[part]![this.n % PART] = x;
    this.n++;
  }

  set(at: number, v: number): void {
    this.parts[Math.floor(at / PART)]![at % PART] = v;
  }

  /** the stream's bytes (little-endian doubles, as the module reads them), one view a part: nothing is copied */
  bytes(): Uint8Array[] {
    return this.parts.map((part, i) => new Uint8Array(part.buffer, 0, Math.min(PART, this.n - i * PART) * 8));
  }
}

/** openskp's normalize3 */
function normalize3(v: Vec): Vec {
  const length = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (length < 1e-9) throw new SkpWriteError("cannot determine a texture-positioning basis: the face's first edge is degenerate");
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** openskp's cross */
function cross(a: Vec, b: Vec): Vec {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** openskp's circleBasis */
function circleBasis(normal: Vec): [Vec, Vec] {
  const seed: Vec = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const dot = seed[0] * normal[0] + seed[1] * normal[1] + seed[2] * normal[2];
  const uRaw: Vec = [seed[0] - dot * normal[0], seed[1] - dot * normal[1], seed[2] - dot * normal[2]];
  const u = normalize3(uRaw);
  const w = normalize3(cross(normal, u));
  return [u, w];
}

/** openskp's arcPoints */
function arcPoints(center: Vec, radius: number, numSegments: number, u: Vec, w: Vec, startAngle: number, endAngle: number): Vec[] {
  const pts: Vec[] = [];
  for (let i = 0; i <= numSegments; i++) {
    const angle = startAngle + ((endAngle - startAngle) * i) / numSegments;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    pts.push([
      center[0] + radius * (c * u[0] + s * w[0]),
      center[1] + radius * (c * u[1] + s * w[1]),
      center[2] + radius * (c * u[2] + s * w[2]),
    ]);
  }
  return pts;
}

/** Whether two loops of one plane run the same way round (their Newell normals point the same way) */
function sameWay(a: readonly Point3[], b: readonly Point3[]): boolean {
  const n = newell(a);
  const m = newell(b);
  return n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0;
}

/** openskp's Newell sum over a loop: its normal, as long as twice its area */
function newell(loop: readonly Point3[]): Vec {
  const out: Vec = [0, 0, 0];
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0, z0] = loop[i];
    const [x1, y1, z1] = loop[(i + 1) % loop.length];
    out[0] += (y0 - y1) * (z0 + z1);
    out[1] += (z0 - z1) * (x0 + x1);
    out[2] += (x0 - x1) * (y0 + y1);
  }
  return out;
}

/**
 * openskp's planeFromPolygon and writeFace's hole check, as a yes or no: a face (its outer boundary `points` and `holes`)
 * openskp takes, where it would throw SkpWriteError instead for a degenerate or non-planar face, or a hole off its plane.
 */
function faceAccepted(points: readonly Point3[], holes: readonly (readonly Point3[])[]): boolean {
  // the corners as numbers (Number, as the points were copied into the stream), read in place: no array made per corner
  const n = points.length;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const x0 = Number(a[0]);
    const y0 = Number(a[1]);
    const z0 = Number(a[2]);
    const x1 = Number(b[0]);
    const y1 = Number(b[1]);
    const z1 = Number(b[2]);
    nx += (y0 - y1) * (z0 + z1);
    ny += (z0 - z1) * (x0 + x1);
    nz += (x0 - x1) * (y0 + y1);
  }
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (length < 1e-9) return false;
  nx /= length;
  ny /= length;
  nz /= length;
  // the sums in the order the points are (each a plain loop: the same values as a reduce, with no array made)
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const x = Number(p[0]);
    const y = Number(p[1]);
    const z = Number(p[2]);
    sx += x;
    sy += y;
    sz += z;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const cx = sx / n;
  const cy = sy / n;
  const cz = sz / n;
  const d = nx * cx + ny * cy + nz * cz;
  // the largest of the three extents (NaN where a coordinate is, as Math.max over the coordinates gives)
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  const tol = Math.max(span, 1) * 1e-6;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (Math.abs(nx * Number(p[0]) + ny * Number(p[1]) + nz * Number(p[2]) - d) > tol) return false;
  }
  for (const hole of holes) {
    if (hole.length < 3) return false;
    for (const p of hole) {
      if (Math.abs(nx * Number(p[0]) + ny * Number(p[1]) + nz * Number(p[2]) - d) > tol) return false;
    }
  }
  return true;
}

/**
 * faceAccepted of a face whose corners are numbered: loop l is `len[l]` corners at `corner[l]` in `faces`, each the place of a
 * point in `pts` (its outer boundary first). The same sums in the same order.
 */
function facesAccepted(pts: Float64Array, faces: Uint32Array, corner: readonly number[], len: readonly number[]): boolean {
  const n = len[0]!;
  const c0 = corner[0]!;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const a = 3 * faces[c0 + i]!;
    const b = 3 * faces[c0 + ((i + 1) % n)]!;
    const x0 = pts[a]!;
    const y0 = pts[a + 1]!;
    const z0 = pts[a + 2]!;
    const x1 = pts[b]!;
    const y1 = pts[b + 1]!;
    const z1 = pts[b + 2]!;
    nx += (y0 - y1) * (z0 + z1);
    ny += (z0 - z1) * (x0 + x1);
    nz += (x0 - x1) * (y0 + y1);
    sx += x0;
    sy += y0;
    sz += z0;
    minX = Math.min(minX, x0);
    maxX = Math.max(maxX, x0);
    minY = Math.min(minY, y0);
    maxY = Math.max(maxY, y0);
    minZ = Math.min(minZ, z0);
    maxZ = Math.max(maxZ, z0);
  }
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (length < 1e-9) return false;
  nx /= length;
  ny /= length;
  nz /= length;
  const d = nx * (sx / n) + ny * (sy / n) + nz * (sz / n);
  const tol = Math.max(Math.max(maxX - minX, maxY - minY, maxZ - minZ), 1) * 1e-6;
  for (let l = 0; l < len.length; l++) {
    if (len[l]! < 3) return false;
    for (let i = corner[l]!, e = i + len[l]!; i < e; i++) {
      const k = 3 * faces[i]!;
      if (Math.abs(nx * pts[k]! + ny * pts[k + 1]! + nz * pts[k + 2]! - d) > tol) return false;
    }
  }
  return true;
}

/**
 * A random GUID as openskp draws it: the 16 raw bytes from crypto.getRandomValues (kept in `draws`, so a fallback to
 * openskp replays them, see exportSkp), then the version bits set and, for a definition's, openskp's byte order
 */
function randomGuid(reorder: boolean, draws: Uint8Array[]): number[] {
  const raw = new Uint8Array(16);
  (globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): void } }).crypto.getRandomValues(raw);
  draws.push(raw);
  const bytes = Uint8Array.from(raw);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const out = Array.from(bytes);
  return reorder ? GUID_ORDER.map((i) => out[i]) : out;
}

/** openskp's det3 (its order of products and sums, so the same value to the bit) */
function det3(m: readonly (readonly number[])[]): number {
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

/** openskp's image subtype for a texture (CDib's format tag: 4 for PNG, 1 for JPEG); NotRouted for any other image */
function imageSubtype(image: Uint8Array): number {
  if (image.length >= 8 && image[0] === 137 && image[1] === 80 && image[2] === 78 && image[3] === 71 && image[4] === 13 && image[5] === 10 && image[6] === 26 && image[7] === 10) return 4;
  if (image.length >= 3 && image[0] === 255 && image[1] === 216 && image[2] === 255) return 1;
  throw new NotRouted("a texture image that is not PNG or JPEG");
}

/**
 * openskp's texture positioning check (solveUvMatrix's, on the pins already scaled): exactly three pins whose (u, v) are
 * not collinear. Where openskp would refuse the face, this is false, and the recorder refuses it too (SkpWriteError).
 */
function uvAccepted(pins: readonly (readonly [Vec, readonly [number, number]])[]): boolean {
  if (pins.length !== 3) return false;
  const a = pins.map(([, uv]) => [uv[0], uv[1], 1]);
  return Math.abs(det3(a)) >= 1e-9;
}

/** A 1x1 PNG for the warm-up's texture (openskp's average of its colour decodes it) */
const WARM_PNG = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 218, 99, 248, 207, 192, 240, 31, 0, 5, 5, 2, 0, 166, 160, 222, 155, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

/** The fields of openskp's blank template the module needs, which SkpBuilder keeps as it is built */
interface TemplateFields {
  data: Uint8Array;
  materialInsertPos: number;
  base: number;
  layerCountPos: number;
  origLayerCount: number;
  layerInsertPos: number;
  defCountPos: number;
  origDefCount: number;
  rootCountPos: number;
  origRootCount: number;
  tailPos: number;
  scaffoldNextSlot: number;
  layerWriterBase: number;
  pidStart: number;
  scaffoldClassSlot: Record<string, number>;
  modelGuid: number[] | null;
  doc: {
    modelGuidOffset: number;
    pidCounterOffset: number;
    materialCountPos: number;
    activeLayerRefPos: number;
    attrContainerSlot: number;
    ccameraSlot: number;
    tailRefPositions: number[];
  };
}

/** A definition as the recorder hands it to write.ts (the Into and Builder calls on it), by its index in the stream */
export class RecDef implements Into<RecDef> {
  constructor(
    private readonly rec: ClassicRecorder,
    readonly index: number,
    readonly name: string,
  ) {}

  addFace(points: readonly Point3[], options?: { material?: number; backMaterial?: number; layer?: number; frontUv?: UvPair[]; holes?: Point3[][] }): void {
    this.rec.face(this, points, options ?? {});
  }

  /** ClassicRecorder.numbered */
  addNumbered(pts: Float64Array, faces: Uint32Array, corner: readonly number[], len: readonly number[], flags: readonly number[], material: number | undefined, layer: number | undefined): boolean {
    return this.rec.numbered(this, pts, faces, corner, len, flags, material, layer);
  }

  addPolyline(points: readonly Point3[], options?: { closed?: boolean }): void {
    this.rec.polyline(this, points, options ?? {});
  }

  addCircle(): void {
    throw new NotRouted("addCircle");
  }

  addArc(center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, options?: { numSegments?: number }): void {
    this.rec.arc(this, center, normal, radius, startAngle, endAngle, options ?? {});
  }

  addInstance(definition: RecDef, options?: Placing): void {
    this.rec.instance(this, definition, options ?? {}, false);
  }

  addGroupInstance(definition: RecDef, options?: Placing): void {
    this.rec.instance(this, definition, options ?? {}, true);
  }
}

/** Records write.ts's calls on openskp's builder; `toBytes` has the module write the file from them. */
export class ClassicRecorder implements Builder<RecDef> {
  private readonly ops = new Stream();
  private readonly fl = new Stream();
  private readonly names: string[] = [];
  /** where each GUID's 16 bytes sit in `ops`, in the order they are drawn, and whether openskp puts them in its byte order */
  private readonly guids: { at: number; reorder: boolean }[] = [];
  /** every GUID's raw bytes as they were drawn (toBytes), for a fallback to replay into openskp's random source */
  readonly draws: Uint8Array[] = [];
  /** the texture images, concatenated in `images` order (the stream's offsets index them) */
  private readonly images: Uint8Array[] = [];
  private imageLength = 0;
  /** the applied size of each texture material by handle (openskp's _appliedSizes), to scale the pins of the faces on it */
  private readonly sizes = new Map<number, [number, number]>();
  private readonly materials = new Map<string, number>();
  private readonly layers = new Map<string, number>();
  private materialCount = 0;
  private layerCount = 0;
  private defCount = 0;
  private open: RecDef | null = null;
  private flags: number[] | null = null;
  /** group definitions begun and not yet written into the root geometry */
  private pendingGroups = 0;
  private ensured = false;

  constructor(private readonly skp: SkpBuilder) {}

  /** write.ts's Flagger: the soft and smooth flags of the new edges the next face draws (openskp's edgeFlags hook) */
  flagger(): Flagger<RecDef> {
    return (_target, fresh) => {
      this.flags = fresh.map((e) => (e[2] ? 1 : 0));
      return () => {
        this.flags = null;
        return true;
      };
    };
  }

  private name(s: string): number {
    this.names.push(s);
    return this.names.length - 1;
  }

  private guid(reorder: boolean): void {
    this.guids.push({ at: this.ops.length, reorder });
    for (let i = 0; i < 16; i++) this.ops.push(0);
  }

  /** openskp's ensureGeometryWriter, as the first root call (or toBytes) reaches it */
  private ensure(): void {
    if (this.ensured) return;
    this.ensured = true;
    this.ops.push(OP.ENSURE, this.pendingGroups);
    for (let i = 0; i < this.pendingGroups; i++) this.guid(false);
    this.pendingGroups = 0;
  }

  private rootCall(): void {
    if (this.open) throw new NotRouted("a root call while a definition is open");
    this.ensure();
  }

  private handle(h: number | undefined): number {
    return h ?? 0;
  }

  addMaterial(name: string, rgba: readonly number[], opacity?: number): number {
    const have = this.materials.get(name);
    if (have !== undefined) return have;
    const c = rgba.length === 3 ? [...rgba, 255] : [...rgba];
    if (c.length !== 4 || !c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) throw new SkpWriteError("rgba must be 3 or 4 integers in 0-255");
    // a colour's own alpha is its opacity, as openskp has it since 1.9
    if (c[3] < 255) {
      opacity ??= c[3] / 255;
      c[3] = 255;
    }
    this.ops.push(OP.MATERIAL, this.name(name), c[0], c[1], c[2], c[3], opacity === undefined ? 0 : 1);
    if (opacity !== undefined) this.fl.push(opacity);
    const handle = ++this.materialCount;
    this.materials.set(name, handle);
    return handle;
  }

  /**
   * openskp's addTextureMaterial: the image's bytes as they are, its subtype, the average colour openskp takes of it (its own
   * decoder, so the same bytes), the applied size and the opacity; a material of a name already there is that one
   */
  addTextureMaterial(name: string, image: Uint8Array, texturePath: string, appliedHeight: number, appliedWidth: number, opacity?: number): number {
    const have = this.materials.get(name);
    if (have !== undefined) return have;
    const subtype = imageSubtype(image);
    const decoder = (this.skp as unknown as { materialWriter: { constructor: { averageTextureRgba(bytes: Uint8Array, subtype: number): number[] } } }).materialWriter.constructor;
    const avg = decoder.averageTextureRgba(image, subtype);
    this.ops.push(OP.TEXTURE, this.name(name), this.name(texturePath), subtype, this.imageLength, image.length, avg[0], avg[1], avg[2], avg[3], opacity === undefined ? 0 : 1);
    this.fl.push(appliedWidth, appliedHeight);
    if (opacity !== undefined) this.fl.push(opacity);
    this.images.push(image);
    this.imageLength += image.length;
    const handle = ++this.materialCount;
    this.materials.set(name, handle);
    this.sizes.set(handle, [appliedWidth ?? 1, appliedHeight ?? 1]);
    return handle;
  }

  addLayer(name: string, options: { hidden: boolean }): number {
    const have = this.layers.get(name);
    if (have !== undefined) return have;
    this.ops.push(OP.LAYER, this.name(name), options.hidden ? 1 : 0);
    const handle = ++this.layerCount;
    this.layers.set(name, handle);
    return handle;
  }

  /** openskp's ComponentDefinitionBuilder life: begun (its GUID drawn), its calls, closed (its stamp) */
  private define(name: string, build: (def: RecDef) => void, isGroup: boolean, pending: boolean, layer: number, behaviour = 0): RecDef {
    if (this.open) throw new NotRouted("a definition inside a definition");
    const def = new RecDef(this, this.defCount++, name);
    this.ops.push(OP.DEFINITION, this.name(name), isGroup ? 1 : 0, pending ? 1 : 0, 0, layer, 0);
    this.guid(true);
    this.ops.push(behaviour);
    // the placement (translation, then the matrix): none for a component, the identity for a group
    this.fl.push(0, 0, 0, ...IDENTITY);
    this.open = def;
    build(def);
    this.open = null;
    this.ops.push(OP.DEFINITION_END, Math.floor(Date.now() / 1e3));
    if (pending) this.pendingGroups++;
    return def;
  }

  addComponentDefinition(name: string, build: (def: RecDef) => void, options: { isGroup?: boolean; alwaysFacesCamera?: boolean; shadowsFaceSun?: boolean } = {}): RecDef {
    if (Object.keys(options).some((k) => k !== "isGroup" && k !== "alwaysFacesCamera" && k !== "shadowsFaceSun")) throw new NotRouted("a definition option");
    // openskp's behaviour byte: 1 faces the camera, 2 shadows face the sun
    const behaviour = (options.alwaysFacesCamera ? 1 : 0) | (options.shadowsFaceSun ? 2 : 0);
    return this.define(name, build, options.isGroup === true, false, 0, behaviour);
  }

  addGroup(build: (def: RecDef) => void, options: Placing): RecDef {
    if (Object.keys(options).some((k) => k !== "name" && k !== "layer")) throw new NotRouted("a group option");
    return this.define(options.name ?? "Group", build, false, true, this.handle(options.layer));
  }

  /** a placed definition: into the open definition (`target`), or at the root */
  instance(target: RecDef | null, def: RecDef, options: Placing, group: boolean): void {
    if (Object.keys(options).some((k) => !PLACING_KEYS.has(k))) throw new NotRouted("a placement option");
    if (target) {
      if (this.open !== target) throw new NotRouted("an instance into a closed definition");
    } else {
      this.rootCall();
    }
    if (def === this.open) throw new NotRouted("an instance of the open definition");
    const t = options.translation ?? [0, 0, 0];
    const m = options.matrix3x3 ?? IDENTITY;
    const name = options.name ?? def.name;
    this.ops.push(group ? OP.GROUP_INSTANCE : OP.INSTANCE, def.index, this.name(name), 0, this.handle(options.layer), 0);
    this.guid(false);
    this.fl.push(t[0], t[1], t[2], ...(m as number[]));
  }

  addInstance(definition: RecDef, options?: Placing): void {
    this.instance(null, definition, options ?? {}, false);
  }

  /** openskp's SkpBuilder.addConstructionPoint: a guide point at the root, on its layer (a handle addLayer returned) */
  addConstructionPoint(position: Point3, options: { layer?: number } = {}): void {
    if (Object.keys(options).some((k) => k !== "layer")) throw new NotRouted("a construction point option");
    const p = [Number(position[0]), Number(position[1]), Number(position[2])];
    if (!p.every(Number.isFinite)) throw new NotRouted("a construction point that is not finite");
    this.rootCall();
    this.ops.push(OP.POINT, this.handle(options.layer), 0);
    this.fl.push(p[0], p[1], p[2]);
  }

  /** a face of the open definition: its loops, its material and layer, and the flags its new edges take */
  face(target: RecDef, points: readonly Point3[], options: { material?: number; backMaterial?: number; layer?: number; frontUv?: UvPair[]; holes?: Point3[][] }): void {
    if (this.open !== target) throw new NotRouted("a face outside its definition");
    if (points.length < 3) throw new SkpWriteError("a face needs at least 3 points");
    const flags = this.flags ?? [];
    this.flags = null;
    // openskp (1.9 on) saves a hole wound against its outside, as SketchUp does; the new edges' flags are in the loops' order
    const holes = (options.holes ?? []).map((h) => {
      if (!sameWay(points, h)) return h;
      if (flags.length > 0) throw new NotRouted("a hole to turn round, with its edges' flags");
      return [...h].reverse();
    });
    if (!faceAccepted(points, holes)) throw new SkpWriteError("face points are not coplanar");
    // openskp's scalePins by the material's applied size, then its texture positioning: a face whose pins openskp
    // would refuse is refused here too, so the writer takes it as the same SkpWriteError
    let pins: [Vec, [number, number]][] | null = null;
    if (options.frontUv !== undefined) {
      const size = options.material === undefined ? undefined : this.sizes.get(options.material);
      const scale = size !== undefined && !(size[0] === 1 && size[1] === 1);
      pins = options.frontUv.map(([p, [u, v]]) => [[Number(p[0]), Number(p[1]), Number(p[2])], scale ? [u * size![0], v * size![1]] : [u, v]] as [Vec, [number, number]]);
      if (!uvAccepted(pins)) throw new SkpWriteError("the 3 texture-positioning points map to collinear (u, v) coordinates - cannot determine a texture mapping from them");
    }
    this.ops.push(OP.FACE, this.handle(options.material), this.handle(options.backMaterial), this.handle(options.layer), 0, flags.length, ...flags, 1 + holes.length);
    this.ops.push(points.length);
    for (const h of holes) this.ops.push(h.length);
    this.ops.push(pins === null ? 0 : 1);
    for (const p of points) this.fl.push(Number(p[0]), Number(p[1]), Number(p[2]));
    for (const h of holes) for (const p of h) this.fl.push(Number(p[0]), Number(p[1]), Number(p[2]));
    if (pins !== null) for (const [p, [u, v]] of pins) this.fl.push(p[0], p[1], p[2], u, v);
  }

  /**
   * `face` for one with no texture, its corners given as places in `pts` (facesAccepted) and the same material on both
   * sides, with its new edges' flags: the same stream with no point, loop or option made on the way. False where `face`
   * throws SkpWriteError, with nothing written.
   */
  numbered(target: RecDef, pts: Float64Array, faces: Uint32Array, corner: readonly number[], len: readonly number[], flags: readonly number[], material: number | undefined, layer: number | undefined): boolean {
    if (this.open !== target) throw new NotRouted("a face outside its definition");
    if (len[0]! < 3 || !facesAccepted(pts, faces, corner, len)) return false;
    const { ops, fl } = this;
    ops.add(OP.FACE);
    ops.add(this.handle(material));
    ops.add(this.handle(material));
    ops.add(this.handle(layer));
    ops.add(0);
    ops.add(flags.length);
    for (let i = 0; i < flags.length; i++) ops.add(flags[i]!);
    ops.add(len.length);
    for (let l = 0; l < len.length; l++) ops.add(len[l]!);
    ops.add(0);
    for (let l = 0; l < len.length; l++) {
      for (let i = corner[l]!, e = i + len[l]!; i < e; i++) {
        const k = 3 * faces[i]!;
        fl.add(pts[k]!);
        fl.add(pts[k + 1]!);
        fl.add(pts[k + 2]!);
      }
    }
    return true;
  }

  polyline(target: RecDef, points: readonly Point3[], options: { closed?: boolean }): void {
    if (this.open !== target) throw new NotRouted("a polyline outside its definition");
    if (Object.keys(options).some((k) => k !== "closed")) throw new NotRouted("a polyline option");
    if (points.length < 2) throw new SkpWriteError("a polyline needs at least 2 points");
    this.ops.push(OP.POLYLINE, options.closed ? 1 : 0, points.length);
    for (const p of points) this.fl.push(Number(p[0]), Number(p[1]), Number(p[2]));
  }

  arc(target: RecDef, center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, options: { numSegments?: number }): void {
    if (this.open !== target) throw new NotRouted("an arc outside its definition");
    if (Object.keys(options).some((k) => k !== "numSegments")) throw new NotRouted("an arc option");
    const numSegments = options.numSegments ?? 24;
    if (!(numSegments >= 3 && numSegments <= 255)) throw new SkpWriteError(`num_segments must be between 3 and 255, got ${numSegments}`);
    if (endAngle === startAngle) throw new SkpWriteError("start_angle and end_angle must differ - use addCircle for a full circle");
    const c: Vec = [Number(center[0]), Number(center[1]), Number(center[2])];
    const n = normalize3([Number(normal[0]), Number(normal[1]), Number(normal[2])]);
    const [u, w] = circleBasis(n);
    const xaxis: Vec = [radius * u[0], radius * u[1], radius * u[2]];
    const points = arcPoints(c, radius, numSegments, u, w, startAngle, endAngle);
    this.ops.push(OP.ARC, numSegments, points.length);
    for (const p of points) this.fl.push(p[0], p[1], p[2]);
    this.fl.push(c[0], c[1], c[2], n[0], n[1], n[2], xaxis[0], xaxis[1], xaxis[2], startAngle, endAngle, radius);
  }

  /** openskp's toBytes, by the module: the template's fields and the stream (the GUIDs drawn now, in order), or NotRouted */
  toBytes(): Uint8Array {
    if (this.open) throw new NotRouted("toBytes with a definition open");
    if (this.pendingGroups > 0) this.ensure();
    // every GUID is drawn only now, once the routed write is about to run; the raw draws are kept (`draws`), so a fallback
    // to openskp after a refusal by the module replays them and writes the bytes openskp writes alone
    for (const g of this.guids) {
      const b = randomGuid(g.reorder, this.draws);
      for (let i = 0; i < 16; i++) this.ops.set(g.at + i, b[i]!);
    }
    const out = wasm.call(CLASSIC_OP, this.callInput());
    if (out === NO_WASM || !(out instanceof Uint8Array)) throw new NotRouted("the module gave nothing back");
    return out;
  }

  /** The input of operation 6 for this stream, as the template's fields and the stream's arrays (GUIDs as they are now) */
  callInput(): Record<string, unknown> {
    const s = this.skp as unknown as TemplateFields;
    // a drawing with a document guid of its own: openskp keeps the file's bytes, so the module leaves them too (guid [])
    const modelGuid = s.modelGuid ?? [];
    const img = new Uint8Array(this.imageLength);
    let at = 0;
    for (const x of this.images) {
      img.set(x, at);
      at += x.length;
    }
    return {
      tpl: s.data,
      head: [
        s.materialInsertPos,
        s.base,
        s.layerCountPos,
        s.origLayerCount,
        s.layerInsertPos,
        s.defCountPos,
        s.origDefCount,
        s.rootCountPos,
        s.origRootCount,
        s.tailPos,
        s.scaffoldNextSlot,
        s.layerWriterBase,
        s.doc.modelGuidOffset,
        s.doc.pidCounterOffset,
        s.doc.materialCountPos,
        s.doc.activeLayerRefPos,
        s.doc.attrContainerSlot,
        s.doc.ccameraSlot,
        s.pidStart,
      ],
      tailRefs: [...s.doc.tailRefPositions].sort((a, b) => a - b),
      scNames: Object.keys(s.scaffoldClassSlot),
      scSlots: Object.values(s.scaffoldClassSlot),
      guid: modelGuid,
      ops: this.ops.bytes(),
      fl: this.fl.bytes(),
      names: this.names,
      img,
    };
  }
}

/**
 * The warm-up's input for operation 6 (format's WasmSlot.warmWith): a tiny made-up drawing's stream, one of each kind
 * the writer replays (a texture, a colour, a layer, a definition with a face, a textured face, a polyline and an arc,
 * an instance, a guide point), with no GUID drawn (the GUIDs are zeros: the code runs the same either way)
 */
export function classicWarmInput(): Record<string, unknown> {
  const rec = new ClassicRecorder(create());
  const colour = rec.addMaterial("warm", [200, 100, 50]);
  const texture = rec.addTextureMaterial("warm texture", WARM_PNG, "warm.png", 2, 2);
  const layer = rec.addLayer("Layer warm", { hidden: false });
  const def = rec.addComponentDefinition(
    "warm",
    (d) => {
      d.addFace([[0, 0, 0], [1, 0, 0], [1, 1, 0]], { material: colour, layer });
      d.addFace([[0, 0, 1], [2, 0, 1], [2, 2, 1]], { material: texture, frontUv: [[[0, 0, 1], [0, 0]], [[2, 0, 1], [1, 0]], [[2, 2, 1], [1, 1]]] });
      d.addPolyline([[0, 0, 2], [1, 0, 2], [1, 1, 2]], { closed: false });
      d.addArc([0, 0, 3], [0, 0, 1], 1, 0, Math.PI, { numSegments: 4 });
    },
    {},
  );
  rec.addInstance(def, { translation: [0, 0, 0] });
  rec.addConstructionPoint([0, 0, 4], { layer });
  return rec.callInput();
}
