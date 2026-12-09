//! @rodeo.build/pdf's standard security handler (../../src/pdfCrypt.ts) in Rust: MD5, RC4, AES-CBC (FIPS 197), SHA-256,
//! SHA-384 and SHA-512 (FIPS 180-4), and the handler (ISO 32000-1 Algorithms 1, 2, 4 and 5; ISO 32000-2 Algorithm 2.A and
//! 2.B). The standards define every output, so these give the TypeScript's bytes, and its errors' words. Where the
//! TypeScript reads a number from the file and slices by it (`subarray`), js.rs's `subarray` gives the same slice.

use crate::util::{flag, handed, num};
use rodeo_format::{js, Value};
use std::sync::OnceLock;

// ---- MD5 (RFC 1321) -------------------------------------------------------------------------------------------------

const MD5_SHIFT: [u32; 64] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

/// The sine table of RFC 1321, floor(2^32 * |sin(i + 1)|), taken from the engine's Math.sin as pdfCrypt.ts does.
fn md5_k() -> &'static [u32; 64] {
    static K: OnceLock<[u32; 64]> = OnceLock::new();
    K.get_or_init(|| {
        let mut k = [0u32; 64];
        for (i, v) in k.iter_mut().enumerate() {
            *v = (js::sin((i + 1) as f64).abs() * 4294967296.0).floor() as u32;
        }
        k
    })
}

pub fn md5(data: &[u8]) -> Vec<u8> {
    let total = (data.len() + 9).div_ceil(64) * 64;
    let mut buf = vec![0u8; total];
    buf[..data.len()].copy_from_slice(data);
    buf[data.len()] = 0x80;
    let bits = (data.len() as u64).wrapping_mul(8);
    buf[total - 8..].copy_from_slice(&bits.to_le_bytes());
    let k = md5_k();
    let (mut a0, mut b0, mut c0, mut d0) = (0x67452301u32, 0xefcdab89u32, 0x98badcfeu32, 0x10325476u32);
    for off in (0..total).step_by(64) {
        let mut m = [0u32; 16];
        for (i, w) in m.iter_mut().enumerate() {
            let p = off + i * 4;
            *w = u32::from_le_bytes([buf[p], buf[p + 1], buf[p + 2], buf[p + 3]]);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = if i < 16 {
                ((b & c) | (!b & d), i)
            } else if i < 32 {
                ((d & b) | (!d & c), (5 * i + 1) % 16)
            } else if i < 48 {
                (b ^ c ^ d, (3 * i + 5) % 16)
            } else {
                (c ^ (b | !d), (7 * i) % 16)
            };
            let f = f.wrapping_add(a).wrapping_add(k[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(f.rotate_left(MD5_SHIFT[i]));
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }
    let mut out = Vec::with_capacity(16);
    for v in [a0, b0, c0, d0] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

// ---- RC4 ------------------------------------------------------------------------------------------------------------

/// RC4 (the stream cipher of revisions 2 to 4). Encrypts and decrypts alike.
pub fn rc4(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    if key.is_empty() {
        return Err("RC4 needs a key".to_string());
    }
    let mut s = [0u8; 256];
    for (i, v) in s.iter_mut().enumerate() {
        *v = i as u8;
    }
    let mut j = 0u8;
    for i in 0..256 {
        j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]);
        s.swap(i, j as usize);
    }
    let mut out = Vec::with_capacity(data.len());
    let (mut x, mut y) = (0u8, 0u8);
    for &byte in data {
        x = x.wrapping_add(1);
        y = y.wrapping_add(s[x as usize]);
        s.swap(x as usize, y as usize);
        out.push(byte ^ s[s[x as usize].wrapping_add(s[y as usize]) as usize]);
    }
    Ok(out)
}

// ---- AES (FIPS 197) -------------------------------------------------------------------------------------------------

fn xtime(a: u8) -> u8 {
    (a << 1) ^ if a & 0x80 != 0 { 0x1b } else { 0 }
}

fn gmul(mut a: u8, mut b: u8) -> u8 {
    let mut p = 0u8;
    while b != 0 {
        if b & 1 != 0 {
            p ^= a;
        }
        a = xtime(a);
        b >>= 1;
    }
    p
}

struct Aes {
    sbox: [u8; 256],
    inv: [u8; 256],
    m2: [u8; 256],
    m3: [u8; 256],
    m9: [u8; 256],
    m11: [u8; 256],
    m13: [u8; 256],
    m14: [u8; 256],
}

fn aes() -> &'static Aes {
    static AES: OnceLock<Aes> = OnceLock::new();
    AES.get_or_init(|| {
        let rotl8 = |x: u8, s: u32| ((x as u32) << s | (x as u32) >> (8 - s)) as u8;
        let mut sbox = [0u8; 256];
        let mut inv = [0u8; 256];
        for x in 0..256usize {
            let mut iv = 0u8;
            if x != 0 {
                for y in 1..256usize {
                    if gmul(x as u8, y as u8) == 1 {
                        iv = y as u8;
                    }
                }
            }
            let s = iv ^ rotl8(iv, 1) ^ rotl8(iv, 2) ^ rotl8(iv, 3) ^ rotl8(iv, 4) ^ 0x63;
            sbox[x] = s;
            inv[s as usize] = x as u8;
        }
        let table = |k: u8| -> [u8; 256] {
            let mut t = [0u8; 256];
            for (i, v) in t.iter_mut().enumerate() {
                *v = gmul(i as u8, k);
            }
            t
        };
        Aes { sbox, inv, m2: table(2), m3: table(3), m9: table(9), m11: table(11), m13: table(13), m14: table(14) }
    })
}

/// The round keys of a 16, 24 or 32 byte key: (rounds + 1) blocks of 16 bytes (FIPS 197 section 5.2).
fn expand_key(key: &[u8]) -> Result<(Vec<u8>, usize), String> {
    if !matches!(key.len(), 16 | 24 | 32) {
        return Err("AES needs a 16, 24 or 32 byte key".to_string());
    }
    let a = aes();
    let nk = key.len() / 4;
    let rounds = nk + 6;
    let mut w = vec![0u8; 16 * (rounds + 1)];
    w[..key.len()].copy_from_slice(key);
    let mut rcon = 1u8;
    for i in nk..4 * (rounds + 1) {
        let mut t = [w[(i - 1) * 4], w[(i - 1) * 4 + 1], w[(i - 1) * 4 + 2], w[(i - 1) * 4 + 3]];
        if i % nk == 0 {
            t = [a.sbox[t[1] as usize] ^ rcon, a.sbox[t[2] as usize], a.sbox[t[3] as usize], a.sbox[t[0] as usize]];
            rcon = xtime(rcon);
        } else if nk > 6 && i % nk == 4 {
            t = t.map(|v| a.sbox[v as usize]);
        }
        for j in 0..4 {
            w[i * 4 + j] = w[(i - nk) * 4 + j] ^ t[j];
        }
    }
    Ok((w, rounds))
}

/// Encrypts one 16-byte block in place (FIPS 197 section 5.1). The state is column by column: byte r + 4c.
fn encrypt_block(rk: &[u8], rounds: usize, s: &mut [u8; 16]) {
    let a = aes();
    let add_key = |s: &mut [u8; 16], round: usize| {
        for i in 0..16 {
            s[i] ^= rk[round * 16 + i];
        }
    };
    add_key(s, 0);
    for round in 1..=rounds {
        for v in s.iter_mut() {
            *v = a.sbox[*v as usize];
        }
        let mut t = [0u8; 16];
        for r in 0..4 {
            for c in 0..4 {
                t[r + 4 * c] = s[r + 4 * ((c + r) & 3)];
            }
        }
        *s = t;
        if round < rounds {
            for c in 0..4 {
                let (a0, a1, a2, a3) = (s[4 * c] as usize, s[4 * c + 1] as usize, s[4 * c + 2] as usize, s[4 * c + 3] as usize);
                s[4 * c] = a.m2[a0] ^ a.m3[a1] ^ a2 as u8 ^ a3 as u8;
                s[4 * c + 1] = a0 as u8 ^ a.m2[a1] ^ a.m3[a2] ^ a3 as u8;
                s[4 * c + 2] = a0 as u8 ^ a1 as u8 ^ a.m2[a2] ^ a.m3[a3];
                s[4 * c + 3] = a.m3[a0] ^ a1 as u8 ^ a2 as u8 ^ a.m2[a3];
            }
        }
        add_key(s, round);
    }
}

/// Decrypts one 16-byte block in place (FIPS 197 section 5.3).
fn decrypt_block(rk: &[u8], rounds: usize, s: &mut [u8; 16]) {
    let a = aes();
    let add_key = |s: &mut [u8; 16], round: usize| {
        for i in 0..16 {
            s[i] ^= rk[round * 16 + i];
        }
    };
    add_key(s, rounds);
    for round in (1..=rounds).rev() {
        let mut t = [0u8; 16];
        for r in 0..4 {
            for c in 0..4 {
                t[r + 4 * c] = s[r + 4 * ((c + 4 - r) & 3)];
            }
        }
        *s = t;
        for v in s.iter_mut() {
            *v = a.inv[*v as usize];
        }
        add_key(s, round - 1);
        if round > 1 {
            for c in 0..4 {
                let (a0, a1, a2, a3) = (s[4 * c] as usize, s[4 * c + 1] as usize, s[4 * c + 2] as usize, s[4 * c + 3] as usize);
                s[4 * c] = a.m14[a0] ^ a.m11[a1] ^ a.m13[a2] ^ a.m9[a3];
                s[4 * c + 1] = a.m9[a0] ^ a.m14[a1] ^ a.m11[a2] ^ a.m13[a3];
                s[4 * c + 2] = a.m13[a0] ^ a.m9[a1] ^ a.m14[a2] ^ a.m11[a3];
                s[4 * c + 3] = a.m11[a0] ^ a.m13[a1] ^ a.m9[a2] ^ a.m14[a3];
            }
        }
    }
}

/// The first 16 bytes of `iv`, zero where it is short (JavaScript's `undefined ^ x` is `x`).
fn iv16(iv: &[u8]) -> [u8; 16] {
    let mut prev = [0u8; 16];
    let n = iv.len().min(16);
    prev[..n].copy_from_slice(&iv[..n]);
    prev
}

/// AES-CBC decryption of whole blocks (a trailing partial block is dropped). With `unpad`, the PKCS #5 padding is taken
/// off when its last byte is a valid count, and the data kept whole when it is not.
pub fn aes_cbc_decrypt(key: &[u8], iv: &[u8], data: &[u8], unpad: bool) -> Result<Vec<u8>, String> {
    let (rk, rounds) = expand_key(key)?;
    let len = data.len() - data.len() % 16;
    let mut out = vec![0u8; len];
    let mut prev = iv16(iv);
    for off in (0..len).step_by(16) {
        let ct = &data[off..off + 16];
        let mut block = [0u8; 16];
        block.copy_from_slice(ct);
        decrypt_block(&rk, rounds, &mut block);
        for i in 0..16 {
            out[off + i] = block[i] ^ prev[i];
        }
        prev.copy_from_slice(ct);
    }
    if unpad && len > 0 {
        let p = out[len - 1] as usize;
        if (1..=16).contains(&p) && p <= len && out[len - p..].iter().all(|&v| v as usize == p) {
            out.truncate(len - p);
        }
    }
    Ok(out)
}

/// AES-CBC encryption of whole blocks, with no padding (the revision 6 hash encrypts blocks it has made).
pub fn aes_cbc_encrypt(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() % 16 != 0 {
        return Err("AES encryption needs whole blocks".to_string());
    }
    let (rk, rounds) = expand_key(key)?;
    let mut out = vec![0u8; data.len()];
    let mut prev = iv16(iv);
    for off in (0..data.len()).step_by(16) {
        let mut block = [0u8; 16];
        for i in 0..16 {
            block[i] = data[off + i] ^ prev[i];
        }
        encrypt_block(&rk, rounds, &mut block);
        out[off..off + 16].copy_from_slice(&block);
        prev = block;
    }
    Ok(out)
}

// ---- SHA-2 (FIPS 180-4) ---------------------------------------------------------------------------------------------

pub fn sha256(data: &[u8]) -> Vec<u8> {
    let total = (data.len() + 9).div_ceil(64) * 64;
    let mut buf = vec![0u8; total];
    buf[..data.len()].copy_from_slice(data);
    buf[data.len()] = 0x80;
    let bits = (data.len() as u64).wrapping_mul(8);
    buf[total - 8..].copy_from_slice(&bits.to_be_bytes());
    let mut h = H256;
    for off in (0..total).step_by(64) {
        let mut w = [0u32; 64];
        for (t, v) in w.iter_mut().take(16).enumerate() {
            let p = off + t * 4;
            *v = u32::from_be_bytes([buf[p], buf[p + 1], buf[p + 2], buf[p + 3]]);
        }
        for t in 16..64 {
            let s0 = w[t - 15].rotate_right(7) ^ w[t - 15].rotate_right(18) ^ (w[t - 15] >> 3);
            let s1 = w[t - 2].rotate_right(17) ^ w[t - 2].rotate_right(19) ^ (w[t - 2] >> 10);
            w[t] = w[t - 16].wrapping_add(s0).wrapping_add(w[t - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for t in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K256[t]).wrapping_add(w[t]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (x, v) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *x = x.wrapping_add(v);
        }
    }
    h.iter().flat_map(|v| v.to_be_bytes()).collect()
}

/// SHA-512 on 64-bit words, the digest cut to `out_bytes` (384 bits for SHA-384).
fn sha512_family(data: &[u8], init: [u64; 8], out_bytes: usize) -> Vec<u8> {
    let total = (data.len() + 17).div_ceil(128) * 128;
    let mut buf = vec![0u8; total];
    buf[..data.len()].copy_from_slice(data);
    buf[data.len()] = 0x80;
    let bits = (data.len() as u64).wrapping_mul(8);
    buf[total - 8..].copy_from_slice(&bits.to_be_bytes());
    let mut h = init;
    for off in (0..total).step_by(128) {
        let mut w = [0u64; 80];
        for (t, v) in w.iter_mut().take(16).enumerate() {
            let p = off + t * 8;
            let mut b8 = [0u8; 8];
            b8.copy_from_slice(&buf[p..p + 8]);
            *v = u64::from_be_bytes(b8);
        }
        for t in 16..80 {
            let s0 = w[t - 15].rotate_right(1) ^ w[t - 15].rotate_right(8) ^ (w[t - 15] >> 7);
            let s1 = w[t - 2].rotate_right(19) ^ w[t - 2].rotate_right(61) ^ (w[t - 2] >> 6);
            w[t] = w[t - 16].wrapping_add(s0).wrapping_add(w[t - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for t in 0..80 {
            let s1 = e.rotate_right(14) ^ e.rotate_right(18) ^ e.rotate_right(41);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K512[t]).wrapping_add(w[t]);
            let s0 = a.rotate_right(28) ^ a.rotate_right(34) ^ a.rotate_right(39);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (x, v) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *x = x.wrapping_add(v);
        }
    }
    let full: Vec<u8> = h.iter().flat_map(|v| v.to_be_bytes()).collect();
    full[..out_bytes].to_vec()
}

pub fn sha512(data: &[u8]) -> Vec<u8> {
    sha512_family(data, H512, 64)
}

pub fn sha384(data: &[u8]) -> Vec<u8> {
    sha512_family(data, H384, 48)
}

pub const K256: [u32; 64] = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
pub const H256: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
pub const K512: [u64; 80] = [0x428a2f98d728ae22, 0x7137449123ef65cd, 0xb5c0fbcfec4d3b2f, 0xe9b5dba58189dbbc, 0x3956c25bf348b538, 0x59f111f1b605d019, 0x923f82a4af194f9b, 0xab1c5ed5da6d8118, 0xd807aa98a3030242, 0x12835b0145706fbe, 0x243185be4ee4b28c, 0x550c7dc3d5ffb4e2, 0x72be5d74f27b896f, 0x80deb1fe3b1696b1, 0x9bdc06a725c71235, 0xc19bf174cf692694, 0xe49b69c19ef14ad2, 0xefbe4786384f25e3, 0x0fc19dc68b8cd5b5, 0x240ca1cc77ac9c65, 0x2de92c6f592b0275, 0x4a7484aa6ea6e483, 0x5cb0a9dcbd41fbd4, 0x76f988da831153b5, 0x983e5152ee66dfab, 0xa831c66d2db43210, 0xb00327c898fb213f, 0xbf597fc7beef0ee4, 0xc6e00bf33da88fc2, 0xd5a79147930aa725, 0x06ca6351e003826f, 0x142929670a0e6e70, 0x27b70a8546d22ffc, 0x2e1b21385c26c926, 0x4d2c6dfc5ac42aed, 0x53380d139d95b3df, 0x650a73548baf63de, 0x766a0abb3c77b2a8, 0x81c2c92e47edaee6, 0x92722c851482353b, 0xa2bfe8a14cf10364, 0xa81a664bbc423001, 0xc24b8b70d0f89791, 0xc76c51a30654be30, 0xd192e819d6ef5218, 0xd69906245565a910, 0xf40e35855771202a, 0x106aa07032bbd1b8, 0x19a4c116b8d2d0c8, 0x1e376c085141ab53, 0x2748774cdf8eeb99, 0x34b0bcb5e19b48a8, 0x391c0cb3c5c95a63, 0x4ed8aa4ae3418acb, 0x5b9cca4f7763e373, 0x682e6ff3d6b2b8a3, 0x748f82ee5defb2fc, 0x78a5636f43172f60, 0x84c87814a1f0ab72, 0x8cc702081a6439ec, 0x90befffa23631e28, 0xa4506cebde82bde9, 0xbef9a3f7b2c67915, 0xc67178f2e372532b, 0xca273eceea26619c, 0xd186b8c721c0c207, 0xeada7dd6cde0eb1e, 0xf57d4f7fee6ed178, 0x06f067aa72176fba, 0x0a637dc5a2c898a6, 0x113f9804bef90dae, 0x1b710b35131c471b, 0x28db77f523047d84, 0x32caab7b40c72493, 0x3c9ebe0a15c9bebc, 0x431d67c49c100d4c, 0x4cc5d4becb3e42b6, 0x597f299cfc657e2a, 0x5fcb6fab3ad6faec, 0x6c44198c4a475817];
pub const H512: [u64; 8] = [0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1, 0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179];
pub const H384: [u64; 8] = [0xcbbb9d5dc1059ed8, 0x629a292a367cd507, 0x9159015a3070dd17, 0x152fecd8f70e5939, 0x67332667ffc00b31, 0x8eb44a8768581511, 0xdb0c2e0d64f98fa7, 0x47b5481dbefa4fa4];

// ---- the standard security handler ----------------------------------------------------------------------------------

/// The 32-byte padding string that stands in for a password shorter than 32 bytes (ISO 32000-1 Table 21).
const PAD: [u8; 32] = [
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
];
const SALT_AES: [u8; 4] = [0x73, 0x41, 0x6c, 0x54];

/// The encryption dictionary's entries the handler needs (pdfCrypt.ts's StandardSecurity).
pub struct Standard {
    pub revision: f64,
    pub key_bytes: f64,
    /// key_bytes as a slice end: undefined in the TypeScript slices to the whole array, NaN to nothing
    pub key_end: f64,
    pub o: Vec<u8>,
    pub u: Vec<u8>,
    pub ue: Vec<u8>,
    pub p: f64,
    pub id0: Vec<u8>,
    pub encrypt_metadata: bool,
}

/// The crypt method names (pdfCrypt.ts's CryptMethod); a name it does not know is read as AESV2, as the TypeScript does.
#[derive(Clone, Copy, PartialEq)]
pub enum Method {
    Rc4,
    Aesv2,
    Aesv3,
}

fn concat(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::with_capacity(parts.iter().map(|p| p.len()).sum());
    for p in parts {
        out.extend_from_slice(p);
    }
    out
}

/// The revision 6 hash (ISO 32000-2 Algorithm 2.B). Its loop ends by round 288 at the latest: from there the last byte
/// of E is at most the round less 32 whatever it is, so the loop needs no cap.
fn hash_r6(pw: &[u8], salt: &[u8], udata: &[u8]) -> Result<Vec<u8>, String> {
    let mut k = sha256(&concat(&[pw, salt, udata]));
    let mut round = 0usize;
    loop {
        let unit = concat(&[pw, &k, udata]);
        let mut k1 = Vec::with_capacity(unit.len() * 64);
        for _ in 0..64 {
            k1.extend_from_slice(&unit);
        }
        let e = aes_cbc_encrypt(&k[0..16], &k[16..32], &k1)?;
        // the first 16 bytes of E, as a big-endian number mod 3, is their byte sum mod 3 (256 is 1 mod 3)
        let sum: usize = e[..16].iter().map(|&v| v as usize).sum();
        k = match sum % 3 {
            0 => sha256(&e),
            1 => sha384(&e),
            _ => sha512(&e),
        };
        let done = round + 1;
        if done >= 64 && (e[e.len() - 1] as f64) <= done as f64 - 32.0 {
            break;
        }
        round += 1;
    }
    Ok(k[0..32].to_vec())
}

/// Revision 5 and 6 hash of a password, a salt and the user or owner data (revision 5 is SHA-256 alone).
fn hash_for(revision: f64, pw: &[u8], salt: &[u8], udata: &[u8]) -> Result<Vec<u8>, String> {
    if revision == 5.0 {
        Ok(sha256(&concat(&[pw, salt, udata])))
    } else {
        hash_r6(pw, salt, udata)
    }
}

/// The key length in bytes for a revision 2 to 4 file: 5 for revision 2, else the file's own length.
fn rc4_length(s: &Standard) -> (f64, f64) {
    if s.revision == 2.0 {
        (5.0, 5.0)
    } else {
        (s.key_bytes, s.key_end)
    }
}

/// The file key of a revision 2 to 4 file (Algorithm 2).
pub fn file_key_of(s: &Standard) -> Result<Vec<u8>, String> {
    let (_, n) = rc4_length(s);
    let pi = js::to_int32(s.p);
    let pu = js::to_uint32(s.p);
    let perm = [(pi & 255) as u8, ((pi >> 8) & 255) as u8, ((pi >> 16) & 255) as u8, ((pu >> 24) & 255) as u8];
    let mut tail: Vec<&[u8]> = vec![&PAD[..], js::subarray(&s.o, 0.0, 32.0), &perm[..], &s.id0[..]];
    let ff = [255u8; 4];
    if s.revision >= 4.0 && !s.encrypt_metadata {
        tail.push(&ff[..]);
    }
    let mut h = md5(&concat(&tail));
    if s.revision >= 3.0 {
        for _ in 0..50 {
            h = md5(js::subarray(&h, 0.0, n));
        }
    }
    Ok(js::subarray(&h, 0.0, n).to_vec())
}

/// The 32 bytes of the user entry a revision 2 to 4 file with this key carries (Algorithms 4 and 5).
pub fn user_entry_of(revision: f64, key: &[u8], id0: &[u8]) -> Result<Vec<u8>, String> {
    if revision == 2.0 {
        return rc4(key, &PAD);
    }
    let mut x = rc4(key, &md5(&concat(&[&PAD[..], id0])))?;
    for i in 1..=19u8 {
        let k2: Vec<u8> = key.iter().map(|v| v ^ i).collect();
        x = rc4(&k2, &x)?;
    }
    Ok(x)
}

/// The file key when the empty user password is the right one, or None when it is not.
pub fn open_standard(s: &Standard) -> Result<Option<Vec<u8>>, String> {
    if s.revision >= 5.0 {
        if s.u.len() < 48 || s.ue.len() < 32 {
            return Ok(None);
        }
        let pw: [u8; 0] = [];
        if hash_for(s.revision, &pw, &s.u[32..40], &pw)? != s.u[0..32] {
            return Ok(None);
        }
        let intermediate = hash_for(s.revision, &pw, &s.u[40..48], &pw)?;
        return Ok(Some(aes_cbc_decrypt(&intermediate, &[0u8; 16], &s.ue[0..32], false)?));
    }
    let (n, _) = rc4_length(s);
    if n < 5.0 || n > 16.0 {
        return Ok(None);
    }
    let key = file_key_of(s)?;
    let len = if s.revision == 2.0 { 32.0 } else { 16.0 };
    let entry = user_entry_of(s.revision, &key, &s.id0)?;
    if js::subarray(&entry, 0.0, len) == js::subarray(&s.u, 0.0, len) {
        Ok(Some(key))
    } else {
        Ok(None)
    }
}

/// The key an object's strings or stream use under RC4 or AESV2 (Algorithm 1).
pub fn object_key(key: &[u8], num: f64, gen: f64, aes_salt: bool) -> Vec<u8> {
    let (ni, gi) = (js::to_int32(num), js::to_int32(gen));
    let mut m = concat(&[key, &[(ni & 255) as u8, ((ni >> 8) & 255) as u8, ((ni >> 16) & 255) as u8, (gi & 255) as u8, ((gi >> 8) & 255) as u8][..]]);
    if aes_salt {
        m.extend_from_slice(&SALT_AES);
    }
    let h = md5(&m);
    let take = (key.len() + 5).min(16);
    h[..take].to_vec()
}

/// One string or stream undone. AES data starts with its 16-byte IV and carries PKCS #5 padding. AESV3 uses the file key
/// itself; the others use the object's key.
pub fn decrypt_with(method: Method, key: &[u8], num: f64, gen: f64, data: &[u8]) -> Result<Vec<u8>, String> {
    if method == Method::Rc4 {
        return rc4(&object_key(key, num, gen, false), data);
    }
    let k = if method == Method::Aesv3 { key.to_vec() } else { object_key(key, num, gen, true) };
    if data.len() < 16 {
        return Ok(Vec::new());
    }
    aes_cbc_decrypt(&k, &data[0..16], &data[16..], true)
}

// ---- the module's values ----------------------------------------------------------------------------------------------

/// A field that must be bytes; any other value is handed to the TypeScript.
pub fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err(handed()),
    }
}

/// The StandardSecurity object from its value.
pub fn standard_of(v: &Value) -> Result<Standard, String> {
    if !matches!(v, Value::Obj(_)) {
        return Err(handed());
    }
    Ok(Standard {
        revision: num(v.get("revision"))?,
        key_bytes: num(v.get("keyBytes"))?,
        key_end: if v.get("keyBytes").is_undefined() { f64::INFINITY } else { num(v.get("keyBytes"))? },
        o: bytes_of(v.get("o"))?.to_vec(),
        u: bytes_of(v.get("u"))?.to_vec(),
        ue: bytes_of(v.get("ue"))?.to_vec(),
        p: num(v.get("p"))?,
        id0: bytes_of(v.get("id0"))?.to_vec(),
        encrypt_metadata: flag(v.get("encryptMetadata"))?,
    })
}

/// The method from its value: "rc4", "aesv3", or anything else (AESV2, as the TypeScript's comparisons read it).
pub fn method_of(v: &Value) -> Method {
    match v.as_str() {
        Some("rc4") => Method::Rc4,
        Some("aesv3") => Method::Aesv3,
        _ => Method::Aesv2,
    }
}

/// The operations of this module that take bytes and give bytes (pdfCrypt.ts's names).
pub fn bytes_op(op: u32, input: &Value) -> Result<Value, String> {
    let at = |i: usize| input.at(i);
    let out = match op {
        3 => md5(bytes_of(at(0))?),
        4 => rc4(bytes_of(at(0))?, bytes_of(at(1))?)?,
        5 => aes_cbc_decrypt(bytes_of(at(0))?, bytes_of(at(1))?, bytes_of(at(2))?, flag(at(3))?)?,
        6 => aes_cbc_encrypt(bytes_of(at(0))?, bytes_of(at(1))?, bytes_of(at(2))?)?,
        7 => sha256(bytes_of(at(0))?),
        8 => sha384(bytes_of(at(0))?),
        9 => sha512(bytes_of(at(0))?),
        10 => file_key_of(&standard_of(at(0))?)?,
        11 => user_entry_of(num(at(0))?, bytes_of(at(1))?, bytes_of(at(2))?)?,
        12 => match open_standard(&standard_of(at(0))?)? {
            Some(key) => return Ok(Value::Bytes(key)),
            None => return Ok(Value::Null),
        },
        13 => object_key(bytes_of(at(0))?, num(at(1))?, num(at(2))?, flag(at(3))?),
        14 => decrypt_with(method_of(at(0)), bytes_of(at(1))?, num(at(2))?, num(at(3))?, bytes_of(at(4))?)?,
        _ => return Err(format!("no operation {op}")),
    };
    Ok(Value::Bytes(out))
}
