// Transform controllers of a 3ds Max scene: a node's own placement (its key-0 reference) evaluated at time 0.
//
// The facts follow BlenderMax (GPL-3.0; source/import_max.py and source/max_animation.py): a Position/Rotation/Scale
// controller (class 0x2005) keeps its position, rotation and scale controllers as its positional references 0, 1 and 2;
// Position XYZ (0xFFEE238A118F7E02) and Euler XYZ (0x2012) keep three float controllers, and Scale XYZ keeps three
// too; a float controller's value is its 0x2501 (under 0x7127, or direct); Bezier Scale (0x2010) and TCB Zoom keep a
// 7-float 0x2505 (scale, then an axis quaternion x, y, z, w); TCB Rotation keeps a quaternion 0x2504; quaternions from
// 3ds Max are negated on x, y and z before use (BlenderMax's max_quaternion). Keyed controllers: the key whose time is
// earliest gives the value at time 0 (the key chunk layouts are BlenderMax's). Nothing here is evaluated at any other
// time. A controller class not listed is counted by the caller and its part of the placement is left as identity.
//
// The matrices are row-major 4 x 4 with column vectors, as in max.ts.
import { NO_WASM } from "@rodeo.build/format";
import { firstChunk, u32, type MaxChunk } from "./maxChunks.ts";
import { wasm } from "./wasm.ts";

export type Mat = number[];
export type Quat = [number, number, number, number]; // w, x, y, z

const FLOAT32_EPS = 1.1920929e-7; // np.finfo(np.float32).eps, as BlenderMax's quaternion checks use it
const MAX_DEPTH = 32;

// --- class ids (BlenderMax: max_animation.py and import_max.py) ----------------------------------------------------

export const PRS_CONTROL = 0x2005n;
export const POSITION_XYZ = 0xffee238a118f7e02n;
export const SCALE_XYZ = 0xfeee238b118f7c01n;
export const ROTATION_WIRE = 0x3a90416731381913n;
export const FLOAT_WIRE = 0x71f11549498702e7n;
export const BEZIER_FLOAT = 0x2007n;
export const LINEAR_FLOAT = 0x2001n;
export const BEZIER_POSITION = 0x2008n;
export const TCB_POSITION = 0x442312n;
export const EULER_XYZ = 0x2012n;
export const TCB_ROTATION = 0x442313n;
export const BEZIER_SCALE = 0x2010n;
export const TCB_ZOOM = 0x442315n;
export const POSITION_LIST = 0x4b4b1002n;
export const ROTATION_LIST = 0x4b4b1003n;
export const SCALE_LIST = 0x4b4b1004n;
const EULER_ORDER_CHUNK = 0x1003;
const EULER_ORDERS = ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX", "XYX", "YZY", "ZXZ"];

// Keyed controllers: [chunk type, record size in bytes, components]. The time is an int32 at 0 and the value starts at
// byte 8 in every layout BlenderMax reads.
const POSITION_KEYS: [number, number, number][] = [[0x2513, 20, 3], [0x2521, 64, 3], [0x2524, 56, 3], [0x2526, 80, 3]];
const ROTATION_KEYS: [number, number, number][] = [[0x2514, 24, 4], [0x2522, 92, 4]];
const SCALE_KEYS: [number, number, number][] = [[0x2515, 36, 7], [0x2523, 112, 7], [0x2519, 92, 7], [0x2528, 148, 7]];
const FLOAT_KEYS: [number, number, number][] = [[0x2525, 28, 1], [0x2516, 20, 1]];

// --- matrices and quaternions ---------------------------------------------------------------------------------------

export const identityMat = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** a * b, in max.wasm (operation 4) when `wasm` has the module, else in TypeScript; the same values to the bit. */
export function mulMat(a: Mat, b: Mat): Mat {
  const o = wasm.call(4, [a, b]);
  return o === NO_WASM ? mulMatTs(a, b) : (o as Mat);
}

/** mulMat in TypeScript (the reference the module is checked against). */
export function mulMatTs(a: Mat, b: Mat): Mat {
  const o = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
  return o;
}

function transposeMat(a: Mat): Mat {
  const o = new Array<number>(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[r * 4 + c] = a[c * 4 + r];
  return o;
}

/** The translation matrix of t, in max.wasm (operation 5) when `wasm` has the module, else in TypeScript. */
export function translationMat(t: number[]): Mat {
  const m = wasm.call(5, [t]);
  return m === NO_WASM ? translationMatTs(t) : (m as Mat);
}

/** translationMat in TypeScript (the reference the module is checked against). */
export function translationMatTs(t: number[]): Mat {
  const m = identityMat();
  m[3] = t[0]; m[7] = t[1]; m[11] = t[2];
  return m;
}

/** Rotation matrix of a unit quaternion (w, x, y, z), column vectors (Blender's Quaternion.to_matrix). */
export function quatToMat(q: Quat): Mat {
  const [w, x, y, z] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
}

/** Hamilton product a * b, as Blender's quaternion `@`. */
export function mulQuat(a: Quat, b: Quat): Quat {
  const [a0, a1, a2, a3] = a;
  const [b0, b1, b2, b3] = b;
  return [
    a0 * b0 - a1 * b1 - a2 * b2 - a3 * b3,
    a0 * b1 + a1 * b0 + a2 * b3 - a3 * b2,
    a0 * b2 - a1 * b3 + a2 * b0 + a3 * b1,
    a0 * b3 + a1 * b2 - a2 * b1 + a3 * b0,
  ];
}

function normQuat(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return n === 0 ? [1, 0, 0, 0] : [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/** BlenderMax's max_quaternion: stored (x, y, z, w), negated on x, y, z, normalised; identity when empty. */
export function maxQuat(v: number[]): Quat {
  const q: Quat = [v[3], -v[0], -v[1], -v[2]];
  if (q.reduce((s, c) => s + c * c, 0) <= FLOAT32_EPS) return [1, 0, 0, 0];
  return normQuat(q);
}

/** Blender's Quaternion(axis, angle): a right-handed rotation about the normalised axis. */
function axisAngleQuat(axis: [number, number, number], angle: number): Quat {
  const n = Math.hypot(axis[0], axis[1], axis[2]);
  const s = Math.sin(angle / 2) / n;
  return [Math.cos(angle / 2), axis[0] * s, axis[1] * s, axis[2] * s];
}

/** BlenderMax's euler_quaternion: angles in radians, applied in the order's axes (each new rotation on the left). */
export function eulerQuat(angles: number[], order: number): Quat {
  const axes = EULER_ORDERS[order] ?? EULER_ORDERS[0];
  let q: Quat = [1, 0, 0, 0];
  for (let i = 0; i < Math.min(3, angles.length); i++) {
    const a = axes[i];
    const axis: [number, number, number] = [a === "X" ? 1 : 0, a === "Y" ? 1 : 0, a === "Z" ? 1 : 0];
    q = mulQuat(axisAngleQuat(axis, angles[i]), q);
  }
  return q;
}

/**
 * BlenderMax's max_scale_matrix: the scale values (x, y, z), then optionally an axis quaternion (x, y, z, w) for the
 * scale's direction; the matrix is Aᵀ S A. Fewer than three values is the identity; three is a plain diagonal.
 */
export function scaleMat(values: number[]): Mat {
  if (values.length < 3) return identityMat();
  const s: Mat = [values[0], 0, 0, 0, 0, values[1], 0, 0, 0, 0, values[2], 0, 0, 0, 0, 1];
  if (values.length < 7) return s;
  const axis: Quat = [values[6], values[3], values[4], values[5]];
  if (axis.reduce((t, c) => t + c * c, 0) <= FLOAT32_EPS) return s;
  const a = quatToMat(normQuat(axis));
  return mulMatTs(mulMatTs(transposeMat(a), s), a);
}

// --- controller reading ---------------------------------------------------------------------------------------------

/** What the reader needs from the scene: the object at a scene index, its class id and name, and its positional refs. */
export interface ControllerScene {
  chunkAt(index: number): MaxChunk | null;
  classIdAt(index: number): bigint | null;
  nameAt(index: number): string;
  refsOf(chunk: MaxChunk): number[];
}

function floatsOf(data: Uint8Array, count: number, at = 0): number[] | null {
  if (data.length < at + count * 4) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Array.from({ length: count }, (_, i) => v.getFloat32(at + i * 4, true));
}

/** The value of the key with the earliest time, or null when the controller has none of these key chunks. */
function firstKey(c: MaxChunk, table: [number, number, number][]): number[] | null {
  for (const [type, size, n] of table) {
    const k = firstChunk(c.children, type);
    if (!k) continue;
    if (k.data.length === 0) return null;
    if (k.data.length % size !== 0) throw new Error(`keys 0x${type.toString(16)} have ${k.data.length} bytes, not a multiple of ${size}`);
    const v = new DataView(k.data.buffer, k.data.byteOffset, k.data.byteLength);
    let best = 0;
    let bestTime = Infinity;
    for (let r = 0; r * size < k.data.length; r++) {
      const t = v.getInt32(r * size, true);
      if (t < bestTime) { bestTime = t; best = r; }
    }
    return floatsOf(k.data, n, best * size + 8);
  }
  return null;
}

/** A float controller's static value: 0x2501 under 0x7127, or 0x2501 directly. */
function staticFloat(c: MaxChunk): number | null {
  const direct = firstChunk(c.children, 0x2501) ?? firstChunk(firstChunk(c.children, 0x7127)?.children ?? [], 0x2501);
  if (!direct || direct.data.length < 4) return null;
  return floatsOf(direct.data, 1)?.[0] ?? null;
}

export interface ControllerReading {
  /** the node's placement matrix (identity when its controller is missing or not evaluated) */
  matrix: Mat;
  /** controller classes that could not be evaluated, with how many were met */
  unevaluated: Map<string, number>;
  /** keyed controllers read at their earliest key */
  keyed: number;
}

export class ControllerReader {
  readonly unevaluated = new Map<string, number>();
  keyed = 0;

  constructor(private readonly scene: ControllerScene) {}

  private note(index: number): void {
    const name = this.scene.nameAt(index);
    this.unevaluated.set(name, (this.unevaluated.get(name) ?? 0) + 1);
  }

  private chunk(index: number): MaxChunk | null {
    return index >= 0 ? this.scene.chunkAt(index) : null;
  }

  private keyedValue(c: MaxChunk, table: [number, number, number][]): number[] | null {
    const v = firstKey(c, table);
    if (v) this.keyed++;
    return v;
  }

  /** a float controller's value at time 0; `def` when there is none (BlenderMax's default for a missing component). */
  floatAt(index: number, def: number, depth = 0): number {
    if (depth > MAX_DEPTH) return def;
    let cur = index;
    let c = this.chunk(cur);
    let guid = c ? this.scene.classIdAt(cur) : null;
    for (let d = 0; guid === FLOAT_WIRE && c && d < MAX_DEPTH; d++) {
      const refs = this.scene.refsOf(c);
      if (refs.length === 0) return def;
      cur = refs[0];
      c = this.chunk(cur);
      guid = c ? this.scene.classIdAt(cur) : null;
    }
    if (!c) return def;
    if (guid !== BEZIER_FLOAT && guid !== LINEAR_FLOAT) this.note(cur);
    const key = this.keyedValue(c, FLOAT_KEYS);
    if (key) return key[0];
    return staticFloat(c) ?? def;
  }

  /** a position controller at time 0 (x, y, z); zero when it is not one this reader evaluates. */
  positionAt(index: number, depth = 0): number[] {
    const zero = [0, 0, 0];
    const c = this.chunk(index);
    if (!c || depth > MAX_DEPTH) return zero;
    const guid = this.scene.classIdAt(index);
    if (guid === POSITION_XYZ) {
      const refs = this.scene.refsOf(c);
      return [0, 1, 2].map((k) => this.floatAt(refs[k] ?? -1, 0, depth + 1));
    }
    if (guid === BEZIER_POSITION || guid === TCB_POSITION) {
      const key = this.keyedValue(c, POSITION_KEYS);
      if (key) return key;
      const s = firstChunk(c.children, 0x2503);
      const v = s ? floatsOf(s.data, 3) : null;
      if (v) return v;
      this.note(index);
      return zero;
    }
    if (guid === POSITION_LIST) {
      const refs = this.scene.refsOf(c);
      return refs.length >= 3 ? this.positionAt(refs[0], depth + 1) : zero;
    }
    this.note(index);
    return zero;
  }

  /** a rotation controller at time 0, as a quaternion (w, x, y, z). */
  rotationAt(index: number, depth = 0): Quat {
    const identity: Quat = [1, 0, 0, 0];
    const c = this.chunk(index);
    if (!c || depth > MAX_DEPTH) return identity;
    const guid = this.scene.classIdAt(index);
    if (guid === EULER_XYZ) {
      const refs = this.scene.refsOf(c);
      const angles = [0, 1, 2].map((k) => this.floatAt(refs[k] ?? -1, 0));
      const order = firstChunk(c.children, EULER_ORDER_CHUNK);
      const o = order && order.data.length >= 4 ? new DataView(order.data.buffer, order.data.byteOffset, 4).getInt32(0, true) : 0;
      if (o < 0 || o >= EULER_ORDERS.length) {
        this.unevaluated.set(`Euler order ${o} (read as XYZ)`, (this.unevaluated.get(`Euler order ${o} (read as XYZ)`) ?? 0) + 1);
      }
      return eulerQuat(angles, o >= 0 && o < EULER_ORDERS.length ? o : 0);
    }
    if (guid === TCB_ROTATION) {
      const key = this.keyedValue(c, ROTATION_KEYS);
      if (key) return maxQuat(key);
      const s = firstChunk(c.children, 0x2504);
      const v = s ? floatsOf(s.data, 4) : null;
      if (v) return maxQuat(v);
      this.note(index);
      return identity;
    }
    if (guid === ROTATION_WIRE) {
      const refs = this.scene.refsOf(c);
      return refs.length ? this.rotationAt(refs[0], depth + 1) : identity;
    }
    if (guid === ROTATION_LIST) {
      const refs = this.scene.refsOf(c);
      return refs.length > 3 ? this.rotationAt(refs[0], depth + 1) : identity;
    }
    this.note(index);
    return identity;
  }

  /** a scale controller at time 0, as a scale matrix (BlenderMax's get_scale_matrix). */
  scaleAt(index: number, depth = 0): Mat {
    const c = this.chunk(index);
    if (!c || depth > MAX_DEPTH) return identityMat();
    const guid = this.scene.classIdAt(index);
    if (guid === SCALE_XYZ) {
      const refs = this.scene.refsOf(c);
      return scaleMat([0, 1, 2].map((k) => this.floatAt(refs[k] ?? -1, 1)));
    }
    if (guid === BEZIER_SCALE || guid === TCB_ZOOM) {
      const key = this.keyedValue(c, SCALE_KEYS);
      if (key) return scaleMat(key);
      const s = firstChunk(c.children, 0x2505) ?? firstChunk(c.children, 0x2501);
      if (s) return scaleMat(floatsOf(s.data, Math.floor(s.data.length / 4)) ?? []);
      this.note(index);
      return identityMat();
    }
    if (guid === SCALE_LIST) {
      const refs = this.scene.refsOf(c);
      return refs.length ? this.scaleAt(refs[0], depth + 1) : identityMat();
    }
    this.note(index);
    return identityMat();
  }

  /** a node's placement: its key-0 controller (a Position/Rotation/Scale) at time 0, parent not included. */
  controllerMatrix(index: number | null): Mat {
    if (index === null) return identityMat();
    const c = this.chunk(index);
    if (!c) return identityMat();
    if (this.scene.classIdAt(index) !== PRS_CONTROL) {
      this.note(index);
      return identityMat();
    }
    const refs = this.scene.refsOf(c);
    const t = this.positionAt(refs[0] ?? -1);
    const r = this.rotationAt(refs[1] ?? -1);
    const s = this.scaleAt(refs[2] ?? -1);
    return mulMatTs(mulMatTs(translationMatTs(t), quatToMat(r)), s);
  }
}

/** A node's object offset (pivot): 0x096A translation, 0x096B quaternion, 0x096C scale; BlenderMax's object_offset. */
export function objectOffset(node: MaxChunk): Mat {
  const t = firstChunk(node.children, 0x096a);
  const q = firstChunk(node.children, 0x096b);
  const s = firstChunk(node.children, 0x096c);
  const tt = (t && floatsOf(t.data, 3)) || [0, 0, 0];
  const qq = (q && floatsOf(q.data, 4)) || [0, 0, 0, 1];
  const ss = s ? floatsOf(s.data, Math.min(7, Math.floor(s.data.length / 4))) : null;
  return mulMatTs(mulMatTs(translationMatTs(tt), quatToMat(maxQuat(qq))), scaleMat(ss ?? [1, 1, 1]));
}

/** The 0x2035 reference of a node or controller, key 0 (the transform controller) when present. */
export function keyZeroRef(node: MaxChunk): number | null {
  const r = firstChunk(node.children, 0x2035);
  if (!r) return null;
  for (let at = 4; at + 8 <= r.data.length; at += 8) if (u32(r.data, at) === 0) return u32(r.data, at + 4);
  return null;
}
