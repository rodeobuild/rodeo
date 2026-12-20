// PDF's standard security handler, the reading side. The reader is synchronous and WebCrypto is not,
// so MD5, RC4, AES (decryption, and the encryption that the revision 6 hash runs), and SHA-256, SHA-384
// and SHA-512 are written here. Each is checked against node:crypto in pdfCrypt.check.ts.
//
// The handler: openStandard derives the file key from the empty user password (ISO 32000-1 §7.6.3.3,
// Algorithms 2, 4, 5, and ISO 32000-2 §7.6.4.3.3 for revisions 5 and 6), and refuses a file whose
// user password is not empty. decryptWith undoes one string or stream with the object's key
// (Algorithm 1), or with the file key itself for AES-256.
//
// The routines and the handler's functions are also in Rust (../rust, built to ../pdf.wasm): the exported names run
// there once a program hands the module over, and the *Ts functions here until then or if it ever traps.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

// ---- MD5 (RFC 1321) ------------------------------------------------------------------------

const MD5_SHIFT = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
/** the sine table of RFC 1321: floor(2^32 * |sin(i + 1)|) */
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0);

export function md5Ts(data: Uint8Array): Uint8Array {
  const total = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[data.length] = 0x80;
  const dv = new DataView(buf.buffer);
  const bits = data.length * 8;
  dv.setUint32(total - 8, bits >>> 0, true);
  dv.setUint32(total - 4, Math.floor(bits / 4294967296), true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476;
  const m = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) m[i] = dv.getUint32(off + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      f = (f + a + MD5_K[i] + m[g]) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((f << MD5_SHIFT[i]) | (f >>> (32 - MD5_SHIFT[i])))) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0 >>> 0, true);
  ov.setUint32(4, b0 >>> 0, true);
  ov.setUint32(8, c0 >>> 0, true);
  ov.setUint32(12, d0 >>> 0, true);
  return out;
}

// ---- RC4 -----------------------------------------------------------------------------------

/** RC4 (the stream cipher of PDF's revisions 2 and 3, and of AESV2-free V2 crypt filters). Encrypts and decrypts alike. */
export function rc4Ts(key: Uint8Array, data: Uint8Array): Uint8Array {
  if (key.length === 0) throw new Error("RC4 needs a key");
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    const t = s[i];
    s[i] = s[j];
    s[j] = t;
  }
  const out = new Uint8Array(data.length);
  let x = 0;
  let y = 0;
  for (let k = 0; k < data.length; k++) {
    x = (x + 1) & 255;
    y = (y + s[x]) & 255;
    const t = s[x];
    s[x] = s[y];
    s[y] = t;
    out[k] = data[k] ^ s[(s[x] + s[y]) & 255];
  }
  return out;
}

// ---- AES (FIPS 197) ------------------------------------------------------------------------

const xtime = (a: number): number => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;

function gmul(a: number, b: number): number {
  let p = 0;
  for (; b; b >>= 1) {
    if (b & 1) p ^= a;
    a = xtime(a);
  }
  return p;
}

/** The S-box and its inverse, from the field inverse and the affine map of FIPS 197 §5.1.1. */
const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
const rotl8 = (x: number, s: number): number => ((x << s) | (x >>> (8 - s))) & 0xff;
for (let x = 0; x < 256; x++) {
  let inv = 0;
  if (x !== 0) for (let y = 1; y < 256; y++) if (gmul(x, y) === 1) inv = y;
  const s = inv ^ rotl8(inv, 1) ^ rotl8(inv, 2) ^ rotl8(inv, 3) ^ rotl8(inv, 4) ^ 0x63;
  SBOX[x] = s;
  INV_SBOX[s] = x;
}
const MUL = (k: number): Uint8Array => Uint8Array.from({ length: 256 }, (_, i) => gmul(i, k));
const M2 = MUL(2);
const M3 = MUL(3);
const M9 = MUL(9);
const M11 = MUL(11);
const M13 = MUL(13);
const M14 = MUL(14);

/** The round keys of a 16, 24 or 32 byte key: (rounds + 1) blocks of 16 bytes (FIPS 197 §5.2). */
function expandKey(key: Uint8Array): { rk: Uint8Array; rounds: number } {
  const nk = key.length / 4;
  if (nk !== 4 && nk !== 6 && nk !== 8) throw new Error("AES needs a 16, 24 or 32 byte key");
  const rounds = nk + 6;
  const w = new Uint8Array(16 * (rounds + 1));
  w.set(key);
  let rcon = 1;
  for (let i = nk; i < 4 * (rounds + 1); i++) {
    let t = [w[(i - 1) * 4], w[(i - 1) * 4 + 1], w[(i - 1) * 4 + 2], w[(i - 1) * 4 + 3]];
    if (i % nk === 0) {
      t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
      rcon = xtime(rcon);
    } else if (nk > 6 && i % nk === 4) {
      t = t.map((v) => SBOX[v]);
    }
    for (let j = 0; j < 4; j++) w[i * 4 + j] = w[(i - nk) * 4 + j] ^ t[j];
  }
  return { rk: w, rounds };
}

/** Encrypts one 16-byte block in place (FIPS 197 §5.1). The state is column by column: byte r + 4c. */
function encryptBlock(rk: Uint8Array, rounds: number, s: Uint8Array): void {
  const t = new Uint8Array(16);
  const addKey = (round: number): void => {
    for (let i = 0; i < 16; i++) s[i] ^= rk[round * 16 + i];
  };
  addKey(0);
  for (let round = 1; round <= rounds; round++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) t[r + 4 * c] = s[r + 4 * ((c + r) & 3)];
    s.set(t);
    if (round < rounds) {
      for (let c = 0; c < 4; c++) {
        const a0 = s[4 * c];
        const a1 = s[4 * c + 1];
        const a2 = s[4 * c + 2];
        const a3 = s[4 * c + 3];
        s[4 * c] = M2[a0] ^ M3[a1] ^ a2 ^ a3;
        s[4 * c + 1] = a0 ^ M2[a1] ^ M3[a2] ^ a3;
        s[4 * c + 2] = a0 ^ a1 ^ M2[a2] ^ M3[a3];
        s[4 * c + 3] = M3[a0] ^ a1 ^ a2 ^ M2[a3];
      }
    }
    addKey(round);
  }
}

/** Decrypts one 16-byte block in place (FIPS 197 §5.3). */
function decryptBlock(rk: Uint8Array, rounds: number, s: Uint8Array): void {
  const t = new Uint8Array(16);
  const addKey = (round: number): void => {
    for (let i = 0; i < 16; i++) s[i] ^= rk[round * 16 + i];
  };
  addKey(rounds);
  for (let round = rounds; round >= 1; round--) {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) t[r + 4 * c] = s[r + 4 * ((c - r + 4) & 3)];
    s.set(t);
    for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
    addKey(round - 1);
    if (round > 1) {
      for (let c = 0; c < 4; c++) {
        const a0 = s[4 * c];
        const a1 = s[4 * c + 1];
        const a2 = s[4 * c + 2];
        const a3 = s[4 * c + 3];
        s[4 * c] = M14[a0] ^ M11[a1] ^ M13[a2] ^ M9[a3];
        s[4 * c + 1] = M9[a0] ^ M14[a1] ^ M11[a2] ^ M13[a3];
        s[4 * c + 2] = M13[a0] ^ M9[a1] ^ M14[a2] ^ M11[a3];
        s[4 * c + 3] = M11[a0] ^ M13[a1] ^ M9[a2] ^ M14[a3];
      }
    }
  }
}

/**
 * AES-CBC decryption of whole blocks (a trailing partial block is dropped). With `unpad`, the PKCS #5
 * padding is taken off when its last byte is a valid count, and the data kept whole when it is not.
 */
export function aesCbcDecryptTs(key: Uint8Array, iv: Uint8Array, data: Uint8Array, unpad: boolean): Uint8Array {
  const { rk, rounds } = expandKey(key);
  const len = data.length - (data.length % 16);
  const out = new Uint8Array(len);
  let prev = new Uint8Array(16);
  prev.set(iv.subarray(0, 16));
  const block = new Uint8Array(16);
  for (let off = 0; off < len; off += 16) {
    const ct = data.subarray(off, off + 16);
    block.set(ct);
    decryptBlock(rk, rounds, block);
    for (let i = 0; i < 16; i++) out[off + i] = block[i] ^ prev[i];
    prev = Uint8Array.from(ct);
  }
  if (unpad && len > 0) {
    const p = out[len - 1];
    if (p >= 1 && p <= 16 && p <= len) {
      let ok = true;
      for (let i = len - p; i < len; i++) if (out[i] !== p) ok = false;
      if (ok) return out.subarray(0, len - p);
    }
  }
  return out;
}

/** AES-CBC encryption of whole blocks, with no padding (the revision 6 hash encrypts blocks it has made). */
export function aesCbcEncryptTs(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  if (data.length % 16 !== 0) throw new Error("AES encryption needs whole blocks");
  const { rk, rounds } = expandKey(key);
  const out = new Uint8Array(data.length);
  const prev = new Uint8Array(16);
  prev.set(iv.subarray(0, 16));
  const block = new Uint8Array(16);
  for (let off = 0; off < data.length; off += 16) {
    for (let i = 0; i < 16; i++) block[i] = data[off + i] ^ prev[i];
    encryptBlock(rk, rounds, block);
    out.set(block, off);
    prev.set(block);
  }
  return out;
}

// ---- SHA-2 (FIPS 180-4) --------------------------------------------------------------------
// The round constants and starting values are not typed in: they are the first bits of the cube and
// square roots of the first primes, found here with integer roots, as the standard defines them.

const PRIMES: number[] = (() => {
  const out: number[] = [];
  for (let n = 2; out.length < 80; n++) if (out.every((p) => n % p !== 0)) out.push(n);
  return out;
})();

/** floor(cube root of n) for a bigint n */
function icbrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 3) + 1);
  for (;;) {
    const y = (2n * x + n / (x * x)) / 3n;
    if (y >= x) break;
    x = y;
  }
  while (x * x * x > n) x--;
  while ((x + 1n) * (x + 1n) * (x + 1n) <= n) x++;
  return x;
}

/** floor(square root of n) for a bigint n */
function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2) + 1);
  for (;;) {
    const y = (x + n / x) / 2n;
    if (y >= x) break;
    x = y;
  }
  return x;
}

const K256 = Uint32Array.from(PRIMES.slice(0, 64), (p) => Number(icbrt(BigInt(p) << 96n) & 0xffffffffn));
const H256 = Uint32Array.from(PRIMES.slice(0, 8), (p) => Number(isqrt(BigInt(p) << 64n) & 0xffffffffn));
const K512 = PRIMES.slice(0, 80).map((p) => icbrt(BigInt(p) << 192n) & 0xffffffffffffffffn);
const H512 = PRIMES.slice(0, 8).map((p) => isqrt(BigInt(p) << 128n) & 0xffffffffffffffffn);
const H384 = PRIMES.slice(8, 16).map((p) => isqrt(BigInt(p) << 128n) & 0xffffffffffffffffn);

const rotr32 = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

export function sha256Ts(data: Uint8Array): Uint8Array {
  const total = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[data.length] = 0x80;
  const dv = new DataView(buf.buffer);
  const bits = data.length * 8;
  dv.setUint32(total - 8, Math.floor(bits / 4294967296));
  dv.setUint32(total - 4, bits >>> 0);
  const h = Int32Array.from(H256);
  const w = new Int32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getInt32(off + t * 4);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr32(w[t - 15], 7) ^ rotr32(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr32(w[t - 2], 17) ^ rotr32(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[t] + w[t]) | 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + hh) | 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setInt32(i * 4, h[i]);
  return out;
}

/**
 * SHA-512 on 64-bit words kept as [high, low] pairs of 32-bit numbers, since JavaScript's bit operators
 * are 32-bit. `init` gives the starting words as bigints; the digest is cut to `outBytes`.
 */
function sha512Family(data: Uint8Array, init: readonly bigint[], outBytes: number): Uint8Array {
  // Every 64-bit word is a high and a low 32-bit half in a Uint32Array, and the rounds use plain numbers: the first version
  // made an array per operation (about 3 MB a second). The arithmetic is the standard's, so the digest is the same.
  const K = new Uint32Array(160);
  K512.forEach((k, t) => {
    K[2 * t] = Number(k >> 32n);
    K[2 * t + 1] = Number(k & 0xffffffffn);
  });
  const total = Math.ceil((data.length + 17) / 128) * 128;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[data.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setBigUint64(total - 8, BigInt(data.length) * 8n);
  const h = new Uint32Array(16);
  init.forEach((x, i) => {
    h[2 * i] = Number(x >> 32n);
    h[2 * i + 1] = Number(x & 0xffffffffn);
  });
  const w = new Uint32Array(160);
  const v = new Uint32Array(16);
  for (let off = 0; off < total; off += 128) {
    for (let t = 0; t < 32; t++) w[t] = dv.getUint32(off + 4 * t);
    for (let t = 16; t < 80; t++) {
      // W[t] = sigma1(W[t-2]) + W[t-7] + sigma0(W[t-15]) + W[t-16], each sum on the low halves first (the carry goes up)
      sigma(w[2 * (t - 2)], w[2 * (t - 2) + 1], 19, 61, 6, true);
      const s1h = H64[0];
      const s1l = H64[1];
      sigma(w[2 * (t - 15)], w[2 * (t - 15) + 1], 1, 8, 7, true);
      const lo = s1l + w[2 * (t - 7) + 1] + H64[1] + w[2 * (t - 16) + 1];
      w[2 * t] = s1h + w[2 * (t - 7)] + H64[0] + w[2 * (t - 16)] + Math.floor(lo / 4294967296);
      w[2 * t + 1] = lo;
    }
    v.set(h);
    for (let t = 0; t < 80; t++) {
      const ah = v[0];
      const al = v[1];
      const bh = v[2];
      const bl = v[3];
      const cH = v[4];
      const cl = v[5];
      const dh = v[6];
      const dl = v[7];
      const eh = v[8];
      const el = v[9];
      const fh = v[10];
      const fl = v[11];
      const gh = v[12];
      const gl = v[13];
      const hh = v[14];
      const hl = v[15];
      sigma(eh, el, 14, 18, 41, false);
      const s1h = H64[0];
      const s1l = H64[1];
      // the bit operations give signed 32-bit numbers: >>> 0 makes them the unsigned halves the sums need
      const chh = ((eh & fh) ^ (~eh & gh)) >>> 0;
      const chl = ((el & fl) ^ (~el & gl)) >>> 0;
      // t1 = h + Sigma1(e) + Ch(e, f, g) + K[t] + W[t]: its low half's carry goes into the high half once, and t1lo is the low half
      const t1l = hl + s1l + chl + K[2 * t + 1] + w[2 * t + 1];
      const t1c = Math.floor(t1l / 4294967296);
      const t1lo = t1l - t1c * 4294967296;
      const t1h = hh + s1h + chh + K[2 * t] + w[2 * t] + t1c;
      sigma(ah, al, 28, 34, 39, false);
      const s0h = H64[0];
      const s0l = H64[1];
      const majh = ((ah & bh) ^ (ah & cH) ^ (bh & cH)) >>> 0;
      const majl = ((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0;
      // t2 = Sigma0(a) + Maj(a, b, c), the same way
      const t2l = s0l + majl;
      const t2c = Math.floor(t2l / 4294967296);
      const t2lo = t2l - t2c * 4294967296;
      const t2h = s0h + majh + t2c;
      // the new e = d + t1, the new a = t1 + t2; the rest move down one
      const el2 = dl + t1lo;
      const eh2 = dh + t1h + Math.floor(el2 / 4294967296);
      const al2 = t1lo + t2lo;
      const ah2 = t1h + t2h + Math.floor(al2 / 4294967296);
      v[0] = ah2;
      v[1] = al2;
      v[2] = ah;
      v[3] = al;
      v[4] = bh;
      v[5] = bl;
      v[6] = cH;
      v[7] = cl;
      v[8] = eh2;
      v[9] = el2;
      v[10] = eh;
      v[11] = el;
      v[12] = fh;
      v[13] = fl;
      v[14] = gh;
      v[15] = gl;
    }
    for (let i = 0; i < 8; i++) {
      const lo = h[2 * i + 1] + v[2 * i + 1];
      h[2 * i] = h[2 * i] + v[2 * i] + Math.floor(lo / 4294967296);
      h[2 * i + 1] = lo;
    }
  }
  const full = new Uint8Array(64);
  const fv = new DataView(full.buffer);
  for (let i = 0; i < 16; i++) fv.setUint32(4 * i, h[i]);
  return full.subarray(0, outBytes);
}

/** Where the 64-bit helpers below leave their result: the high half, then the low half. */
const H64 = new Uint32Array(2);

/**
 * SHA-512's sigma functions on the 64-bit word (hi, lo), into H64: the xor of two rotations by n1 and n2 bits and a third
 * by n3 bits, or a shift by n3 when `lower` is set (sigma0 and sigma1 of the message schedule).
 */
function sigma(hi: number, lo: number, n1: number, n2: number, n3: number, lower: boolean): void {
  rot64(hi, lo, n1);
  let h = H64[0];
  let l = H64[1];
  rot64(hi, lo, n2);
  h ^= H64[0];
  l ^= H64[1];
  if (lower) {
    // a shift by n3 (below 32 here): the high half shifts in zeros
    h ^= hi >>> n3;
    l ^= (lo >>> n3) | (hi << (32 - n3));
  } else {
    rot64(hi, lo, n3);
    h ^= H64[0];
    l ^= H64[1];
  }
  H64[0] = h;
  H64[1] = l;
}

/** The rotation of the 64-bit word (hi, lo) by n bits, 0 < n < 64, into H64: a turn by 32 or more swaps the halves first. */
function rot64(hi: number, lo: number, n: number): void {
  const swap = n >= 32;
  const h = swap ? lo : hi;
  const l = swap ? hi : lo;
  const m = swap ? n - 32 : n;
  if (m === 0) {
    H64[0] = h;
    H64[1] = l;
    return;
  }
  H64[0] = (h >>> m) | (l << (32 - m));
  H64[1] = (l >>> m) | (h << (32 - m));
}

export const sha512Ts = (data: Uint8Array): Uint8Array => sha512Family(data, H512, 64);
export const sha384Ts = (data: Uint8Array): Uint8Array => sha512Family(data, H384, 48);

// ---- the standard security handler ---------------------------------------------------------

/** the 32-byte padding string that stands in for a password shorter than 32 bytes (ISO 32000-1 Table 21) */
const PAD = Uint8Array.of(
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
);
const SALT_AES = Uint8Array.of(0x73, 0x41, 0x6c, 0x54);
const ZERO16 = new Uint8Array(16);

/** The encryption dictionary's entries that the handler needs, read from the file. */
export interface StandardSecurity {
  /** /R */
  revision: number;
  /** the file key's length in bytes (/Length over 8 for revisions 2 to 4; 32 for revisions 5 and 6) */
  keyBytes: number;
  /** /O and /U, 32 bytes (48 for /U in revisions 5 and 6) */
  o: Uint8Array;
  u: Uint8Array;
  /** /OE and /UE, 32 bytes, revisions 5 and 6 only */
  ue: Uint8Array;
  /** /P, the permission bits */
  p: number;
  /** the first string of the trailer's /ID */
  id0: Uint8Array;
  /** /EncryptMetadata */
  encryptMetadata: boolean;
}

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The revision 6 hash (ISO 32000-2 Algorithm 2.B), also used for revision 5's check with its SHA-256 alone. */
function hashR6(pw: Uint8Array, salt: Uint8Array, udata: Uint8Array): Uint8Array {
  let k = sha256(concat(pw, salt, udata));
  for (let round = 0; ; round++) {
    const unit = concat(pw, k, udata);
    const k1 = new Uint8Array(unit.length * 64);
    for (let i = 0; i < 64; i++) k1.set(unit, i * unit.length);
    const e = aesCbcEncrypt(k.subarray(0, 16), k.subarray(16, 32), k1);
    // the first 16 bytes of E, as a big-endian number mod 3, is their byte sum mod 3 (256 is 1 mod 3)
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += e[i];
    const pick = sum % 3;
    k = pick === 0 ? sha256(e) : pick === 1 ? sha384(e) : sha512(e);
    const done = round + 1;
    if (done >= 64 && e[e.length - 1] <= done - 32) break;
  }
  return k.subarray(0, 32);
}

/** Revision 5 and 6 hash of a password, a salt and the user or owner data (empty for the user key). */
export const hashFor = (revision: number, pw: Uint8Array, salt: Uint8Array, udata: Uint8Array): Uint8Array =>
  revision === 5 ? sha256(concat(pw, salt, udata)) : hashR6(pw, salt, udata);

/** The key length in bytes for a revision 2 to 4 file: 5 for revision 2, else the file's own length. */
const rc4Length = (s: StandardSecurity): number => (s.revision === 2 ? 5 : s.keyBytes);

/**
 * The file key of a revision 2 to 4 file (Algorithm 2): MD5 of the padded empty password, the owner entry,
 * the permissions, the ID and, from revision 4 with the metadata unencrypted, FF FF FF FF; then, from
 * revision 3, fifty more MD5s of the key's own length.
 */
export function fileKeyOfTs(s: StandardSecurity): Uint8Array {
  const n = rc4Length(s);
  const tail: Uint8Array[] = [PAD, s.o.subarray(0, 32), Uint8Array.of(s.p & 255, (s.p >> 8) & 255, (s.p >> 16) & 255, (s.p >>> 24) & 255), s.id0];
  if (s.revision >= 4 && !s.encryptMetadata) tail.push(Uint8Array.of(255, 255, 255, 255));
  let h = md5(concat(...tail));
  if (s.revision >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, n));
  return Uint8Array.from(h.subarray(0, n));
}

/**
 * The 32 bytes of the user entry /U that a revision 2 to 4 file with this key carries: the padding
 * under RC4 (Algorithm 4), or from revision 3 the padding and the ID's MD5 under RC4 twenty times
 * with the key changed each time (Algorithm 5; its first 16 bytes are the check, the rest is arbitrary).
 */
export function userEntryOfTs(revision: number, key: Uint8Array, id0: Uint8Array): Uint8Array {
  if (revision === 2) return rc4(key, PAD);
  let x = rc4(key, md5(concat(PAD, id0)));
  for (let i = 1; i <= 19; i++) x = rc4(key.map((v) => v ^ i), x);
  return x;
}

/**
 * The file key when the empty user password is the right one, or null when it is not. Revisions 2 to 4
 * (RC4 and AES-128) use Algorithms 2, 4 and 5; revisions 5 and 6 (AES-256) use Algorithm 2.A.
 */
export function openStandardTs(s: StandardSecurity): Uint8Array | null {
  if (s.revision >= 5) {
    if (s.u.length < 48 || s.ue.length < 32) return null;
    const pw = new Uint8Array(0);
    if (!equalBytes(hashFor(s.revision, pw, s.u.subarray(32, 40), pw), s.u.subarray(0, 32))) return null;
    const intermediate = hashFor(s.revision, pw, s.u.subarray(40, 48), pw);
    return aesCbcDecrypt(intermediate, ZERO16, s.ue.subarray(0, 32), false);
  }
  const n = rc4Length(s);
  if (n < 5 || n > 16) return null;
  const key = fileKeyOf(s);
  return equalBytes(userEntryOf(s.revision, key, s.id0).subarray(0, s.revision === 2 ? 32 : 16), s.u.subarray(0, s.revision === 2 ? 32 : 16)) ? key : null;
}

/** The key an object's strings or stream use under RC4 or AESV2 (Algorithm 1). */
export function objectKeyTs(key: Uint8Array, num: number, gen: number, aes: boolean): Uint8Array {
  const extra = aes ? SALT_AES : new Uint8Array(0);
  const m = concat(key, Uint8Array.of(num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255), extra);
  return md5(m).subarray(0, Math.min(key.length + 5, 16));
}

/** The method names a crypt filter can name. */
export type CryptMethod = "rc4" | "aesv2" | "aesv3";

/**
 * One string or stream undone. AES data starts with its 16-byte IV and carries PKCS #5 padding. AESV3
 * uses the file key itself; the others use the object's key.
 */
export function decryptWithTs(method: CryptMethod, key: Uint8Array, num: number, gen: number, data: Uint8Array): Uint8Array {
  if (method === "rc4") return rc4(objectKey(key, num, gen, false), data);
  const k = method === "aesv3" ? key : objectKey(key, num, gen, true);
  if (data.length < 16) return new Uint8Array(0);
  return aesCbcDecrypt(k, data.subarray(0, 16), data.subarray(16), true);
}

// ---- the routed names: pdf.wasm runs each once a program hands it the module, else the *Ts function above ----

/** MD5 of bytes (md5Ts). */
export function md5(data: Uint8Array): Uint8Array {
  const out = wasm.call(3, [data]);
  return out === NO_WASM ? md5Ts(data) : (out as Uint8Array);
}

/** RC4 of data under key (rc4Ts). */
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const out = wasm.call(4, [key, data]);
  return out === NO_WASM ? rc4Ts(key, data) : (out as Uint8Array);
}

/** AES-CBC decryption of whole blocks (aesCbcDecryptTs). */
export function aesCbcDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, unpad: boolean): Uint8Array {
  const out = wasm.call(5, [key, iv, data, unpad]);
  return out === NO_WASM ? aesCbcDecryptTs(key, iv, data, unpad) : (out as Uint8Array);
}

/** AES-CBC encryption of whole blocks, no padding (aesCbcEncryptTs). */
export function aesCbcEncrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  const out = wasm.call(6, [key, iv, data]);
  return out === NO_WASM ? aesCbcEncryptTs(key, iv, data) : (out as Uint8Array);
}

/** SHA-256 of bytes (sha256Ts). */
export function sha256(data: Uint8Array): Uint8Array {
  const out = wasm.call(7, [data]);
  return out === NO_WASM ? sha256Ts(data) : (out as Uint8Array);
}

/** SHA-384 of bytes (sha384Ts). */
export function sha384(data: Uint8Array): Uint8Array {
  const out = wasm.call(8, [data]);
  return out === NO_WASM ? sha384Ts(data) : (out as Uint8Array);
}

/** SHA-512 of bytes (sha512Ts). */
export function sha512(data: Uint8Array): Uint8Array {
  const out = wasm.call(9, [data]);
  return out === NO_WASM ? sha512Ts(data) : (out as Uint8Array);
}

/** The file key of a revision 2 to 4 file (fileKeyOfTs). */
export function fileKeyOf(s: StandardSecurity): Uint8Array {
  const key = wasm.call(10, [s]);
  return key === NO_WASM ? fileKeyOfTs(s) : (key as Uint8Array);
}

/** The user entry /U of a revision 2 to 4 file with this key (userEntryOfTs). */
export function userEntryOf(revision: number, key: Uint8Array, id0: Uint8Array): Uint8Array {
  const entry = wasm.call(11, [revision, key, id0]);
  return entry === NO_WASM ? userEntryOfTs(revision, key, id0) : (entry as Uint8Array);
}

/** The file key when the empty user password opens the file, or null (openStandardTs). */
export function openStandard(s: StandardSecurity): Uint8Array | null {
  const key = wasm.call(12, [s]);
  return key === NO_WASM ? openStandardTs(s) : (key as Uint8Array | null);
}

/** The key an object's strings or stream use (objectKeyTs). */
export function objectKey(key: Uint8Array, num: number, gen: number, aes: boolean): Uint8Array {
  const out = wasm.call(13, [key, num, gen, aes]);
  return out === NO_WASM ? objectKeyTs(key, num, gen, aes) : (out as Uint8Array);
}

/** One string or stream undone (decryptWithTs). */
export function decryptWith(method: CryptMethod, key: Uint8Array, num: number, gen: number, data: Uint8Array): Uint8Array {
  const out = wasm.call(14, [method, key, num, gen, data]);
  return out === NO_WASM ? decryptWithTs(method, key, num, gen, data) : (out as Uint8Array);
}
