// A record's bytes as the difference from those it had before a change (or the other way round: the difference is the same both
// ways). What a step in the undo list, or a change in a timelapse's history, keeps of a big record once it is old: moving an
// imported home rewrites 75 MB of vertex lists a nudge, of which 4 to 43% of the bytes change. The bytes are xored four at a
// time; the difference holds a bit for each four (whether any changed), then for each two changed fours a byte saying which of
// their eight bytes changed, and those bytes. Exact: withDelta(a, deltaOf(a, b)) is b, and withDelta(b, deltaOf(a, b)) is a.

/** Records shorter than this are kept as they are. */
export const DELTA_FROM = 1024;

/** `u` from a place its numbers can be read from four bytes at a time, copied there when it isn't at one. */
function words(u: Uint8Array): Uint32Array {
  const at = u.byteOffset % 4 === 0 ? u : new Uint8Array(u);
  return new Uint32Array(at.buffer, at.byteOffset, u.length >> 2);
}

let scratch = new Uint8Array(0);

/** The difference between two records of one length; null when they aren't, are short, or it would save under a quarter. */
export function deltaOf(a: Uint8Array, b: Uint8Array): Uint8Array | null {
  const size = b.length;
  if (a.length !== size || size < DELTA_FROM) return null;
  const x = words(a);
  const y = words(b);
  const n = y.length;
  const bits = (n + 7) >> 3;
  const most = Math.floor(size * 0.75);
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
  return p > most ? null : out.slice(0, p);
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
