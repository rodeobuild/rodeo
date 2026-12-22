// A record's bytes as the difference from those it had before a change (or the other way round: the difference is the same both
// ways). What a step in the undo list, or a change in a timelapse's history, keeps of a big record once it is old: moving an
// imported home rewrites 75 MB of vertex lists a nudge, of which 4 to 43% of the bytes change. The bytes are xored four at a
// time; the difference holds a bit for each four (whether any changed), then for each two changed fours a byte saying which of
// their eight bytes changed, and those bytes. Exact: withDelta(a, deltaOf(a, b)) is b, and withDelta(b, deltaOf(a, b)) is a.
//
// A mesh that was only moved has a difference of its own (movedOf): how far, and what adding that to each corner (or taking it
// away, going back) leaves wrong, mostly nothing or the last digit's rounding. A tenth or less of the difference in bytes, as
// a moved number changes in five or six of its eight.

/** Records shorter than this are kept as they are. */
export const DELTA_FROM = 1024;

/** `u` from a place its numbers can be read from four bytes at a time, copied there when it isn't at one. */
function words(u: Uint8Array): Uint32Array {
  const at = u.byteOffset % 4 === 0 ? u : new Uint8Array(u);
  return new Uint32Array(at.buffer, at.byteOffset, u.length >> 2);
}

let scratch = new Uint8Array(0);

// ---- moved meshes ----
//
// A mesh record (FORMAT.md): its corners' count at 0xd0, then 28 bytes a corner from 0xd4, three numbers and four bytes of flags.
// The difference: MOVED, the count of corners, the place of the number that tells the two sides apart and its bits on `a`'s side,
// how far each of the three moved, then for each way (there, back) and number a list of what adding leaves wrong: a byte, 0
// when nothing is, else two bits a corner (nothing, one byte, two bytes, or the eight bytes themselves) and those. Last the
// difference in bytes of what is not corners.

const CORNERS_AT = 0xd4;
const CORNER = 28;
/** What a moved mesh's difference starts with: no difference in bytes does (bytesDelta gives none that would). */
const MOVED = [0x4d6f7665, 0x64c0721e] as const;

const num = new Float64Array(1);
const bits = new Uint32Array(num.buffer);

function isMoved(delta: Uint8Array): boolean {
  if (delta.length < 48) return false;
  const v = new DataView(delta.buffer, delta.byteOffset, delta.length);
  return v.getUint32(0, true) === MOVED[0] && v.getUint32(4, true) === MOVED[1];
}

/** What is not corners of a record of `n` corners, in one piece. */
function besides(d: Uint8Array, n: number): Uint8Array {
  const end = CORNERS_AT + CORNER * n;
  const out = new Uint8Array(CORNERS_AT + d.length - end);
  out.set(d.subarray(0, CORNERS_AT));
  out.set(d.subarray(end), CORNERS_AT);
  return out;
}

let codes = new Uint8Array(0);
let wrongs = new Uint8Array(0);

/** The difference of a mesh moved as a whole, of which `a` and `b` are the two sides; null when it isn't one. */
function movedOf(a: Uint8Array, b: Uint8Array): Uint8Array | null {
  const size = a.length;
  const x = words(a);
  const y = words(b);
  const n = x[(CORNERS_AT - 4) >> 2]!;
  const end = CORNERS_AT + CORNER * n;
  if (n < 16 || end > size || CORNER * n < size / 2 || y[(CORNERS_AT - 4) >> 2] !== n) return null;
  const at = (i: number, axis: number): number => (CORNERS_AT + CORNER * i + 8 * axis) >> 2;
  const read = (w: Uint32Array, p: number): number => {
    bits[0] = w[p]!;
    bits[1] = w[p + 1]!;
    return num[0]!;
  };
  // how far: from the corner nearest nought of a few, whose numbers have the most digits
  const by = [0, 0, 0];
  let tell = -1;
  const step = Math.max(1, Math.floor(n / 16));
  for (let axis = 0; axis < 3; axis++) {
    let least = Infinity;
    for (let i = 0; i < n; i += step) {
      const p = at(i, axis);
      const from = read(x, p);
      const to = read(y, p);
      const far = Math.max(Math.abs(from), Math.abs(to));
      if (!(far < Infinity)) return null;
      if (tell < 0 && (x[p] !== y[p] || x[p + 1] !== y[p + 1])) tell = p;
      if (far < least) {
        least = far;
        by[axis] = to - from;
      }
    }
    // not one move for them all: turned, resized, or some corners alone
    for (let i = 0; i < n; i += step) {
      const p = at(i, axis);
      const from = read(x, p);
      const to = read(y, p);
      if (Math.abs(to - from - by[axis]!) > 1e-9 * Math.max(1, Math.abs(from), Math.abs(to))) return null;
    }
  }
  if (tell < 0) return null;
  for (let i = 0, p = (CORNERS_AT + 24) >> 2; i < n; i++, p += CORNER >> 2) if (x[p] !== y[p]) return null;
  const most = size >> 2;
  const quarter = (n + 3) >> 2;
  if (codes.length < quarter) codes = new Uint8Array(quarter);
  if (wrongs.length < most + 8) wrongs = new Uint8Array(most + 8);
  const parts: Uint8Array[] = [];
  let kept = 0;
  for (const back of [false, true]) {
    const from = back ? y : x;
    const to = back ? x : y;
    for (let axis = 0; axis < 3; axis++) {
      const d = back ? -by[axis]! : by[axis]!;
      let any = false;
      let w = 0;
      codes.fill(0, 0, quarter);
      for (let i = 0, p = at(0, axis); i < n; i++, p += CORNER >> 2) {
        const lo = to[p]!;
        const hi = to[p + 1]!;
        // a move of nought leaves the number's bits be (adding it would make -0 of 0)
        if (d === 0) {
          bits[0] = from[p]!;
          bits[1] = from[p + 1]!;
        } else num[0] = read(from, p) + d;
        const glo = bits[0]!;
        const ghi = bits[1]!;
        // (what adding to a number that isn't one gives may differ from one run to the next)
        const none = num[0]! !== num[0]!;
        if (glo === lo && ghi === hi && !none) continue;
        any = true;
        const off = (lo - glo) | 0;
        let code = 3;
        if (ghi === hi && lo - glo === off && !none) {
          if (off >= -128 && off < 128) code = 1;
          else if (off >= -32768 && off < 32768) code = 2;
        }
        codes[i >> 2]! |= code << (2 * (i & 3));
        if (code < 3) {
          wrongs[w++] = off & 255;
          if (code === 2) wrongs[w++] = (off >> 8) & 255;
        } else {
          for (let k = 0; k < 32; k += 8) {
            wrongs[w + (k >> 3)] = lo >>> k;
            wrongs[w + 4 + (k >> 3)] = hi >>> k;
          }
          w += 8;
        }
        if (w > most) return null;
      }
      parts.push(any ? Uint8Array.of(1) : Uint8Array.of(0));
      if (any) parts.push(codes.slice(0, quarter), wrongs.slice(0, w));
      kept += any ? 1 + quarter + w : 1;
      if (kept > most) return null;
    }
  }
  const p = besides(a, n);
  const q = besides(b, n);
  const fewer = bytesDelta(p, q, p.length);
  const rest = fewer ?? p.map((v, i) => v ^ q[i]!);
  const plain = fewer ? 0 : 1;
  const out = new Uint8Array(48 + kept + rest.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, MOVED[0], true);
  v.setUint32(4, MOVED[1], true);
  v.setUint32(8, n | (plain << 31), true);
  v.setUint32(12, tell, true);
  v.setUint32(16, x[tell]!, true);
  v.setUint32(20, x[tell + 1]!, true);
  for (let axis = 0; axis < 3; axis++) v.setFloat64(24 + 8 * axis, by[axis]!, true);
  let o = 48;
  for (const part of parts) {
    out.set(part, o);
    o += part.length;
  }
  out.set(rest, o);
  return out;
}

/** The mesh on the other side of a moved mesh's difference. */
function withMoved(a: Uint8Array, delta: Uint8Array): Uint8Array {
  const v = new DataView(delta.buffer, delta.byteOffset, delta.length);
  const plain = v.getUint32(8, true) >>> 31 === 1;
  const n = v.getUint32(8, true) & 0x7fffffff;
  const out = new Uint8Array(a);
  const y = new Uint32Array(out.buffer, 0, out.length >> 2);
  const tell = v.getUint32(12, true);
  const back = !(y[tell] === v.getUint32(16, true) && y[tell + 1] === v.getUint32(20, true));
  const quarter = (n + 3) >> 2;
  let o = 48;
  for (const way of [false, true]) {
    for (let axis = 0; axis < 3; axis++) {
      const any = delta[o++] === 1;
      const code = o;
      if (any) o += quarter;
      if (way !== back) {
        // the other way's: past it
        if (any) for (let i = 0; i < quarter; i++) for (let c = delta[code + i]!; c; c >>= 2) o += (c & 3) === 3 ? 8 : c & 3;
        continue;
      }
      const far = v.getFloat64(24 + 8 * axis, true);
      const d = back ? -far : far;
      if (d === 0 && !any) continue;
      for (let i = 0, p = (CORNERS_AT + 8 * axis) >> 2; i < n; i++, p += CORNER >> 2) {
        const c = any ? (delta[code + (i >> 2)]! >> (2 * (i & 3))) & 3 : 0;
        if (c === 3) {
          y[p] = v.getUint32(o, true);
          y[p + 1] = v.getUint32(o + 4, true);
          o += 8;
          continue;
        }
        bits[0] = y[p]!;
        bits[1] = y[p + 1]!;
        if (d !== 0) num[0] = num[0]! + d;
        if (c === 1) bits[0] = bits[0]! + v.getInt8(o++);
        else if (c === 2) {
          bits[0] = bits[0]! + v.getInt16(o, true);
          o += 2;
        }
        y[p] = bits[0]!;
        y[p + 1] = bits[1]!;
      }
    }
  }
  const was = besides(a, n);
  const rest = delta.subarray(o);
  const now = plain ? was.map((b, i) => b ^ rest[i]!) : withBytes(was, rest);
  out.set(now.subarray(0, CORNERS_AT));
  out.set(now.subarray(CORNERS_AT), CORNERS_AT + CORNER * n);
  return out;
}

/** The difference between two records of one length; null when they aren't, are short, or it would save under a quarter. */
export function deltaOf(a: Uint8Array, b: Uint8Array): Uint8Array | null {
  if (a.length !== b.length || b.length < DELTA_FROM) return null;
  return movedOf(a, b) ?? bytesDelta(a, b, Math.floor(b.length * 0.75));
}

/** The difference in bytes; null when it would take more than `most` of them. */
function bytesDelta(a: Uint8Array, b: Uint8Array, most: number): Uint8Array | null {
  const size = b.length;
  const x = words(a);
  const y = words(b);
  const n = y.length;
  const bits = (n + 7) >> 3;
  // room for the largest difference kept and one more pair of fours past it
  if (scratch.length < most + 16) scratch = new Uint8Array(most + 16);
  const out = scratch;
  out.fill(0, 0, bits);
  let p = bits;
  let control = -1;
  for (let i = 0; i < n; i++) {
    const d = x[i]! ^ y[i]!;
    if (d === 0) continue;
    out[i >> 3]! |= 1 << (i & 7);
    let mask = 0;
    const second = control >= 0;
    const at = second ? control : p++;
    for (let k = 0; k < 4; k++) {
      const byte = (d >>> (8 * k)) & 255;
      if (byte === 0) continue;
      mask |= 1 << k;
      out[p++] = byte;
    }
    if (second) {
      out[at]! |= mask << 4;
      control = -1;
    } else {
      out[at] = mask;
      control = at;
    }
    if (p > most) return null;
  }
  for (let i = n * 4; i < size; i++) out[p++] = a[i]! ^ b[i]!;
  if (p > most) return null;
  const made = out.slice(0, p);
  return isMoved(made) ? null : made;
}

/** the last difference made to each record, while the record lives: undo's steps and the timelapse's history ask for the same ones */
const made = new WeakMap<Uint8Array, { readonly from: WeakRef<Uint8Array>; readonly delta: Uint8Array | null }>();

/** deltaOf, made once for whoever asks while `b` lives: the same bytes, never to be written into. */
export function sharedDelta(a: Uint8Array, b: Uint8Array): Uint8Array | null {
  const known = made.get(b);
  if (known && known.from.deref() === a) return known.delta;
  const delta = deltaOf(a, b);
  made.set(b, { from: new WeakRef(a), delta });
  return delta;
}

/** The record on the other side of `delta` from `a`: new bytes, `a` left as it is. */
export function withDelta(a: Uint8Array, delta: Uint8Array): Uint8Array {
  return isMoved(delta) ? withMoved(a, delta) : withBytes(a, delta);
}

function withBytes(a: Uint8Array, delta: Uint8Array): Uint8Array {
  const out = new Uint8Array(a);
  const n = out.length >> 2;
  const y = new Uint32Array(out.buffer, 0, n);
  const bits = (n + 7) >> 3;
  let p = bits;
  let high = -1;
  for (let b = 0; b < bits; b++) {
    const eight = delta[b]!;
    if (eight === 0) continue;
    for (let k = 0; k < 8; k++) {
      if ((eight & (1 << k)) === 0) continue;
      let mask: number;
      if (high >= 0) {
        mask = high;
        high = -1;
      } else {
        const control = delta[p++]!;
        mask = control & 15;
        high = control >> 4;
      }
      let d = 0;
      if (mask & 1) d = delta[p++]!;
      if (mask & 2) d |= delta[p++]! << 8;
      if (mask & 4) d |= delta[p++]! << 16;
      if (mask & 8) d |= delta[p++]! << 24;
      y[8 * b + k]! ^= d;
    }
  }
  for (let i = n * 4; i < out.length; i++) out[i]! ^= delta[p++]!;
  return out;
}
