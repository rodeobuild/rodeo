// Decodes the buffer views that EXT_meshopt_compression (and KHR_meshopt_compression, the same fields)
// compress: the vertex codec (mode ATTRIBUTES, stream versions 0 and 1), the triangle index codec
// (mode TRIANGLES, versions 0 and 1), the index sequence codec (mode INDICES), and the exponential
// filter (filter EXPONENTIAL). Ported from the scalar decoders of meshoptimizer (zeux/meshoptimizer,
// MIT licence: src/vertexcodec.cpp, src/indexcodec.cpp, src/vertexfilter.cpp), following the
// extension's README in KhronosGroup/glTF (Appendix B for the filters). The octahedral, quaternion and exponential
// filters are applied after the codecs, as the README's Appendix B gives them.

/** the compression modes a view names */
export type MeshoptMode = "ATTRIBUTES" | "TRIANGLES" | "INDICES";

const VERTEX_HEADER = 0xa0;
const INDEX_HEADER = 0xe0;
const SEQUENCE_HEADER = 0xd0;
/** a vertex block holds at most this many elements, and its scratch space is this many bytes */
const BLOCK_MAX = 256;
const BLOCK_BYTES = 8192;
/** the bytes of one group of 16 deltas */
const GROUP = 16;
/** a group reads at most this many bytes, so a group short of them is cut off */
const GROUP_LIMIT = 24;
const TAIL_MIN_V0 = 32;
const TAIL_MIN_V1 = 24;
/** the bit widths a version 0 group may use, by its 2-bit selector */
const BITS_V0 = [0, 2, 4, 8];
/** version 1 has five widths; a channel's four selectors take a window of four of them */
const BITS_V1 = [0, 1, 2, 4, 8];

/** Decodes `count` elements of `stride` bytes (ATTRIBUTES), or `count` indices of 2 or 4 bytes (TRIANGLES, INDICES). */
export function decodeMeshopt(mode: MeshoptMode, count: number, stride: number, src: Uint8Array): Uint8Array {
  if (!Number.isInteger(count) || count < 0) throw new Error("a count is not a whole number from 0 up");
  if (mode === "ATTRIBUTES") return decodeVertices(src, count, stride);
  if (stride !== 2 && stride !== 4) throw new Error("an index stream's byte stride is not 2 or 4");
  if (mode === "TRIANGLES") return decodeTriangles(src, count, stride);
  return decodeSequence(src, count, stride);
}

/** The exponential filter: each 32-bit integer is 2^e · m, with e the top 8 bits (signed) and m the low 24 (signed). */
export function decodeExponential(bytes: Uint8Array): Uint8Array {
  if (bytes.length % 4) throw new Error("an exponential-filtered view's length is not a multiple of 4");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Uint8Array(bytes.length);
  const od = new DataView(out.buffer);
  for (let at = 0; at < bytes.length; at += 4) {
    const v = dv.getInt32(at, true);
    const e = v >> 24;
    const m = (v << 8) >> 8;
    od.setFloat32(at, Math.fround(m * 2 ** e), true);
  }
  return out;
}

/** C's round(): halves go away from zero, unlike Math.round, which sends -2.5 to -2. */
function roundHalfAway(v: number): number {
  return Math.sign(v) * Math.round(Math.abs(v));
}

/**
 * The octahedral filter (EXT_meshopt_compression, Appendix B, filter 1): four signed components of 8 bits (stride 4) or 16 bits
 * (stride 8). The first two are a unit vector's x and y in octahedral form, the third holds 1.0 in K bits, and the fourth is
 * passed through as it is. Output: x, y, z as signed normalised integers (127 or 32767), then the fourth component.
 */
export function decodeOctahedral(bytes: Uint8Array, stride: number): Uint8Array {
  if (stride !== 4 && stride !== 8) throw new Error("an octahedral-filtered view's byte stride is not 4 or 8");
  if (bytes.length % stride) throw new Error("an octahedral-filtered view's length is not a whole number of elements");
  const bits = stride === 4 ? 8 : 16;
  const max = (1 << (bits - 1)) - 1;
  const out = new Uint8Array(bytes.length);
  const read = (at: number): number => (bits === 8 ? (bytes[at] << 24) >> 24 : ((bytes[at] | (bytes[at + 1] << 8)) << 16) >> 16);
  const write = (at: number, v: number): void => {
    out[at] = v & 0xff;
    if (bits === 16) out[at + 1] = (v >> 8) & 0xff;
  };
  const size = bits / 8;
  for (let at = 0; at < bytes.length; at += stride) {
    // input[2] is the 1.0 of this vector, in the K bits its encoder chose
    const one = read(at + 2 * size);
    const x0 = read(at) / one;
    const y0 = read(at + size) / one;
    let x = x0;
    let y = y0;
    const z0 = 1 - Math.abs(x) - Math.abs(y);
    // octahedral fixup for the negative hemisphere: pull x and y back in by the overshoot
    const t = Math.min(z0, 0);
    x -= x < 0 || Object.is(x, -0) ? -Math.abs(t) : Math.abs(t);
    y -= y < 0 || Object.is(y, -0) ? -Math.abs(t) : Math.abs(t);
    const len = Math.sqrt(x * x + y * y + z0 * z0);
    // a zero vector has no direction; its output is left at zero rather than NaN
    const s = len === 0 ? 0 : 1 / len;
    write(at, roundHalfAway(Math.max(-1, Math.min(1, x * s)) * max));
    write(at + size, roundHalfAway(Math.max(-1, Math.min(1, y * s)) * max));
    write(at + 2 * size, roundHalfAway(Math.max(-1, Math.min(1, z0 * s)) * max));
    // the fourth component is passed through unfiltered
    for (let k = 0; k < size; k++) out[at + 3 * size + k] = bytes[at + 3 * size + k];
  }
  return out;
}

/**
 * The quaternion filter (EXT_meshopt_compression, Appendix B, filter 2): four signed 16-bit components per element. The first three
 * are the quaternion's components other than the largest, scaled by sqrt(2), and the fourth holds 1.0 in its top bits and, in its
 * bottom two, the index of the largest component (which is taken as positive). Output: the four components as signed 16-bit
 * normalised integers, in x, y, z, w order.
 */
export function decodeQuaternion(bytes: Uint8Array): Uint8Array {
  if (bytes.length % 8) throw new Error("a quaternion-filtered view's length is not a whole number of 8-byte elements");
  const out = new Uint8Array(bytes.length);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const od = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const range = 1 / Math.sqrt(2);
  for (let at = 0; at < bytes.length; at += 8) {
    const in0 = dv.getInt16(at, true);
    const in1 = dv.getInt16(at + 2, true);
    const in2 = dv.getInt16(at + 4, true);
    const in3 = dv.getInt16(at + 6, true);
    // the top bits of in3 carry K-bit 1.0, the bottom two the index of the largest component
    const one = in3 | 3;
    const x = (in0 / one) * range;
    const y = (in1 / one) * range;
    const z = (in2 / one) * range;
    const w = Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z));
    const maxcomp = in3 & 3;
    // maxcomp says where the largest component goes; the other three follow it in cyclic order
    const put = (slot: number, v: number): void => od.setInt16(at + 2 * slot, roundHalfAway(Math.max(-1, Math.min(1, v)) * 32767), true);
    put((maxcomp + 1) % 4, x);
    put((maxcomp + 2) % 4, y);
    put((maxcomp + 3) % 4, z);
    put((maxcomp + 0) % 4, w);
  }
  return out;
}

/** The vertex codec: a header byte, the blocks of deltas, and a tail (the last vertex, and for version 1 the channels). */
function decodeVertices(src: Uint8Array, count: number, stride: number): Uint8Array {
  if (!Number.isInteger(stride) || stride <= 0 || stride > 256 || stride % 4) throw new Error(`a vertex stream's stride (${stride}) is not a multiple of 4 up to 256`);
  const block = Math.min(BLOCK_MAX, Math.floor(BLOCK_BYTES / stride) & ~15);
  // every block takes at least stride / 4 bytes of its stream (its control bytes, or the headers of its byte planes), so a count
  // past what the bytes can hold is refused before its output is made, rather than made as a count of zeros
  if (count > block * Math.floor(src.length / (stride / 4))) throw new Error(`a vertex stream of ${count} elements is too long for its ${src.length} bytes`);
  const out = new Uint8Array(count * stride);
  if (count === 0) return out;
  if (src.length < 1 + stride) throw new Error("a vertex stream is cut short");
  const header = src[0];
  if ((header & 0xf0) !== VERTEX_HEADER) throw new Error("the data is not a meshopt vertex stream");
  const version = header & 0x0f;
  if (version > 1) throw new Error(`a meshopt vertex stream of version ${version} is not read`);
  const end = src.length;
  const tailSize = stride + (version === 0 ? 0 : stride / 4);
  const tailPad = Math.max(tailSize, version === 0 ? TAIL_MIN_V0 : TAIL_MIN_V1);
  if (end - 1 < tailPad) throw new Error("a vertex stream is cut short");
  const tail = end - tailSize;
  // the vertex before the first block: the tail's last vertex, which the first deltas are taken from. A copy, as each block's
  // deltas are added to it: a Node Buffer's slice is a view, which would write them into the caller's bytes.
  const last = new Uint8Array(src.subarray(tail, tail + stride));
  const channels = tail + stride;
  let pos = 1;
  for (let at = 0; at < count; at += block) {
    const n = Math.min(block, count - at);
    pos = decodeBlock(src, pos, out, at * stride, n, stride, last, version, channels);
  }
  if (end - pos !== tailPad) throw new Error("a vertex stream does not end where its tail says");
  return out;
}

/** One block of up to 256 vertices: for each group of 4 bytes, four byte planes, then the deltas of each plane's channel. */
function decodeBlock(src: Uint8Array, start: number, out: Uint8Array, outAt: number, n: number, stride: number, last: Uint8Array, version: number, channels: number): number {
  const end = src.length;
  let pos = start;
  const aligned = (n + GROUP - 1) & ~(GROUP - 1);
  const controlSize = version === 0 ? 0 : stride / 4;
  if (end - pos < controlSize) throw new Error("a vertex stream is cut short");
  const control = pos;
  pos += controlSize;
  // four byte planes of up to a block each, the last one padded to whole groups
  const planes = new Uint8Array(4 * BLOCK_MAX);
  for (let k = 0; k < stride; k += 4) {
    const ctrlByte = version === 0 ? 0 : src[control + k / 4];
    for (let j = 0; j < 4; j++) {
      const ctrl = (ctrlByte >> (j * 2)) & 3;
      if (ctrl === 3) {
        // literal: the plane's n deltas as they are
        if (end - pos < n) throw new Error("a vertex stream is cut short");
        planes.set(src.subarray(pos, pos + n), j * n);
        pos += n;
      } else if (ctrl === 2) {
        planes.fill(0, j * n, j * n + n);
      } else {
        const bits = version === 0 ? BITS_V0 : BITS_V1.slice(ctrl, ctrl + 4);
        pos = decodeBytes(src, pos, planes, j * n, aligned, bits);
      }
    }
    const channel = version === 0 ? 0 : src[channels + k / 4];
    applyChannel(planes, n, out, outAt, stride, k, last, channel);
  }
  // the block's last vertex is the next block's first delta's base
  last.set(out.subarray(outAt + (n - 1) * stride, outAt + n * stride));
  return pos;
}

/** Turns one group's byte planes into the vertices' bytes, as deltas of 1, 2 or 4 bytes (or a rotated xor for 4). */
function applyChannel(planes: Uint8Array, n: number, out: Uint8Array, outAt: number, stride: number, k: number, last: Uint8Array, channel: number): void {
  const kind = channel & 3;
  if (kind === 0) {
    // one byte at a time, zigzag deltas from the previous vertex's byte
    for (let q = 0; q < 4; q++) {
      let p = last[k + q];
      for (let i = 0; i < n; i++) {
        const z = planes[q * n + i];
        const v = ((z >> 1) ^ (z & 1 ? 0xff : 0)) + p;
        const b = v & 0xff;
        out[outAt + i * stride + k + q] = b;
        p = b;
      }
    }
  } else if (kind === 1) {
    // two bytes at a time, zigzag deltas of 16-bit values
    for (let q = 0; q < 2; q++) {
      const at = 2 * q;
      let p = last[k + at] | (last[k + at + 1] << 8);
      for (let i = 0; i < n; i++) {
        const z = planes[at * n + i] | (planes[(at + 1) * n + i] << 8);
        const w = (((z >> 1) ^ (z & 1 ? 0xffff : 0)) + p) & 0xffff;
        out[outAt + i * stride + k + at] = w & 0xff;
        out[outAt + i * stride + k + at + 1] = w >> 8;
        p = w;
      }
    }
  } else if (kind === 2) {
    // four bytes at a time: the stored value rotated, then xor'd with the previous vertex's value (for floats)
    const rot = (32 - (channel >> 4)) & 31;
    let p = (last[k] | (last[k + 1] << 8) | (last[k + 2] << 16) | (last[k + 3] << 24)) >>> 0;
    for (let i = 0; i < n; i++) {
      const z = (planes[i] | (planes[n + i] << 8) | (planes[2 * n + i] << 16) | (planes[3 * n + i] << 24)) >>> 0;
      const r = rot === 0 ? z : ((z << rot) | (z >>> (32 - rot))) >>> 0;
      const w = (r ^ p) >>> 0;
      const at = outAt + i * stride + k;
      out[at] = w & 0xff;
      out[at + 1] = (w >>> 8) & 0xff;
      out[at + 2] = (w >>> 16) & 0xff;
      out[at + 3] = w >>> 24;
      p = w;
    }
  } else {
    throw new Error("a vertex stream has an unknown channel");
  }
}

/** `size` deltas in groups of 16, each group's width from a 2-bit selector in the header bytes before them. */
function decodeBytes(src: Uint8Array, start: number, out: Uint8Array, at: number, size: number, bits: readonly number[]): number {
  const end = src.length;
  let pos = start;
  const headerSize = (size / GROUP + 3) >> 2;
  if (end - pos < headerSize) throw new Error("a vertex stream is cut short");
  const header = pos;
  pos += headerSize;
  for (let i = 0; i < size; i += GROUP) {
    if (end - pos < GROUP_LIMIT) throw new Error("a vertex stream is cut short");
    const g = i / GROUP;
    const sel = (src[header + (g >> 2)] >> ((g & 3) * 2)) & 3;
    pos = decodeGroup(src, pos, out, at + i, bits[sel]);
  }
  return pos;
}

/** The bit-reversal of a byte: version 1 writes its 1-bit groups in reverse order. */
function reverse8(b: number): number {
  let r = 0;
  for (let i = 0; i < 8; i++) r |= ((b >> i) & 1) << (7 - i);
  return r;
}

/** One group of 16 deltas at `width` bits each; a value equal to the all-ones sentinel takes its full byte from after the packed bytes. */
function decodeGroup(src: Uint8Array, start: number, out: Uint8Array, at: number, width: number): number {
  if (width === 0) {
    out.fill(0, at, at + GROUP);
    return start;
  }
  if (width === 8) {
    out.set(src.subarray(start, start + GROUP), at);
    return start + GROUP;
  }
  // 1, 2 or 4 bits: the packed bytes first, then the escape bytes, read in order
  const per = 8 / width;
  const sentinel = (1 << width) - 1;
  const reads = GROUP / per;
  let escape = start + reads;
  let read = start;
  let o = at;
  for (let r = 0; r < reads; r++) {
    let byte = src[read++];
    if (width === 1) byte = reverse8(byte);
    for (let s = 0; s < per; s++) {
      const enc = byte >> (8 - width);
      byte = (byte << width) & 0xff;
      if (enc === sentinel) {
        if (escape >= src.length) throw new Error("a vertex stream is cut short");
        out[o++] = src[escape++];
      } else out[o++] = enc;
    }
  }
  return escape;
}

/** A read cursor over a stream: the variable-length numbers the index codecs use, and the bytes after them. */
class Cursor {
  pos: number;
  constructor(
    readonly src: Uint8Array,
    pos: number,
  ) {
    this.pos = pos;
  }
  byte(): number {
    if (this.pos >= this.src.length) throw new Error("an index stream is cut short");
    return this.src[this.pos++];
  }
  /** a variable-length unsigned number, 7 bits to a byte, low bits first, at most 5 bytes */
  vbyte(): number {
    const lead = this.byte();
    if (lead < 128) return lead;
    let result = lead & 127;
    let shift = 7;
    for (let i = 0; i < 4; i++) {
      const group = this.byte();
      result += (group & 127) * 2 ** shift;
      shift += 7;
      if (group < 128) break;
    }
    return result >>> 0;
  }
  /** a free index: a zigzag delta from the last one */
  index(last: number): number {
    const v = this.vbyte();
    const d = ((v >>> 1) ^ (v & 1 ? 0xffffffff : 0)) >>> 0;
    return (last + d) >>> 0;
  }
}

function writeIndex(out: Uint8Array, at: number, size: number, v: number): void {
  if (size === 2) {
    out[at * 2] = v & 0xff;
    out[at * 2 + 1] = (v >>> 8) & 0xff;
  } else {
    out[at * 4] = v & 0xff;
    out[at * 4 + 1] = (v >>> 8) & 0xff;
    out[at * 4 + 2] = (v >>> 16) & 0xff;
    out[at * 4 + 3] = v >>> 24;
  }
}

/** The triangle codec: one code byte per triangle, its edge and vertex fifos, and a 16-byte table of extra codes at the end. */
function decodeTriangles(src: Uint8Array, count: number, size: number): Uint8Array {
  if (count % 3) throw new Error("a triangle index stream's count is not a multiple of 3");
  if (src.length < 1 + count / 3 + 16) throw new Error("an index stream is cut short");
  if ((src[0] & 0xf0) !== INDEX_HEADER) throw new Error("the data is not a meshopt triangle index stream");
  const version = src[0] & 0x0f;
  if (version > 1) throw new Error(`a meshopt triangle index stream of version ${version} is not read`);
  const out = new Uint8Array(count * size);
  // edge fifo: 16 pairs of vertex indices; vertex fifo: 16 indices; both start empty (all ones)
  const edge = new Uint32Array(32).fill(0xffffffff);
  const vfifo = new Uint32Array(16).fill(0xffffffff);
  let eo = 0;
  let vo = 0;
  let next = 0;
  let last = 0;
  const fecmax = version >= 1 ? 13 : 15;
  const codeEnd = 1 + count / 3;
  const safeEnd = src.length - 16;
  const cur = new Cursor(src, codeEnd);
  let tri = 0;
  const pushEdge = (a: number, b: number): void => {
    edge[eo * 2] = a;
    edge[eo * 2 + 1] = b;
    eo = (eo + 1) & 15;
  };
  const pushVertex = (v: number, cond: number): void => {
    vfifo[vo] = v;
    vo = (vo + cond) & 15;
  };
  const emit = (a: number, b: number, c: number): void => {
    writeIndex(out, tri * 3, size, a);
    writeIndex(out, tri * 3 + 1, size, b);
    writeIndex(out, tri * 3 + 2, size, c);
    tri++;
  };
  for (let code = 1; code < codeEnd; code++) {
    const codetri = src[code];
    if (codetri < 0xf0) {
      // an edge from the edge fifo, and a third vertex: a fifo entry, the next new index, or a delta
      const fe = codetri >> 4;
      const slot = (eo - 1 - fe) & 15;
      const a = edge[slot * 2];
      const b = edge[slot * 2 + 1];
      const fec = codetri & 15;
      let c: number;
      if (fec < fecmax) {
        const cf = vfifo[(vo - 1 - fec) & 15];
        c = fec === 0 ? next : cf;
        const fec0 = fec === 0 ? 1 : 0;
        next = (next + fec0) >>> 0;
        pushVertex(c, fec0);
      } else {
        if (cur.pos > safeEnd) throw new Error("an index stream is cut short");
        last = c = fec !== 15 ? (last + (fec * 2 - 27)) >>> 0 : cur.index(last);
        pushVertex(c, 1);
      }
      pushEdge(c, b);
      pushEdge(a, c);
      emit(a, b, c);
    } else if (codetri < 0xfe) {
      // a code from the table at the end: both free-standing edges and fifo vertices
      const codeaux = src[safeEnd + (codetri & 15)];
      const feb = codeaux >> 4;
      const fec = codeaux & 15;
      const a = next++;
      const bf = vfifo[(vo - feb) & 15];
      const b = feb === 0 ? next : bf;
      const feb0 = feb === 0 ? 1 : 0;
      next += feb0;
      const cf = vfifo[(vo - fec) & 15];
      const c = fec === 0 ? next : cf;
      const fec0 = fec === 0 ? 1 : 0;
      next += fec0;
      emit(a, b, c);
      pushVertex(a, 1);
      pushVertex(b, feb0);
      pushVertex(c, fec0);
      pushEdge(b, a);
      pushEdge(c, b);
      pushEdge(a, c);
    } else {
      // a code byte of its own: the full codeaux byte follows, and a 0 in it resets `next`
      if (cur.pos > safeEnd) throw new Error("an index stream is cut short");
      const codeaux = cur.byte();
      const fea = codetri === 0xfe ? 0 : 15;
      const feb = codeaux >> 4;
      const fec = codeaux & 15;
      if (codeaux === 0) next = 0;
      let a = fea === 0 ? next++ : 0;
      let b = feb === 0 ? next++ : vfifo[(vo - feb) & 15];
      let c = fec === 0 ? next++ : vfifo[(vo - fec) & 15];
      if (fea === 15) last = a = cur.index(last);
      if (feb === 15) last = b = cur.index(last);
      if (fec === 15) last = c = cur.index(last);
      emit(a, b, c);
      pushVertex(a, 1);
      pushVertex(b, feb === 0 || feb === 15 ? 1 : 0);
      pushVertex(c, fec === 0 || fec === 15 ? 1 : 0);
      pushEdge(b, a);
      pushEdge(c, b);
      pushEdge(a, c);
    }
  }
  if (cur.pos !== safeEnd) throw new Error("an index stream does not end at its table");
  return out;
}

/** The index sequence codec: each index is a zigzag delta from the last index of one of two bases, chosen by a bit. */
function decodeSequence(src: Uint8Array, count: number, size: number): Uint8Array {
  if (src.length < 1 + count + 4) throw new Error("an index stream is cut short");
  if ((src[0] & 0xf0) !== SEQUENCE_HEADER) throw new Error("the data is not a meshopt index sequence");
  const version = src[0] & 0x0f;
  if (version > 1) throw new Error(`a meshopt index sequence of version ${version} is not read`);
  const out = new Uint8Array(count * size);
  const safeEnd = src.length - 4;
  const cur = new Cursor(src, 1);
  const last = [0, 0];
  for (let i = 0; i < count; i++) {
    if (cur.pos >= safeEnd) throw new Error("an index stream is cut short");
    let v = cur.vbyte();
    const base = v & 1;
    v >>>= 1;
    const d = ((v >>> 1) ^ (v & 1 ? 0xffffffff : 0)) >>> 0;
    const index = (last[base] + d) >>> 0;
    last[base] = index;
    writeIndex(out, i, size, index);
  }
  if (cur.pos !== safeEnd) throw new Error("an index sequence does not end at its tail");
  return out;
}
