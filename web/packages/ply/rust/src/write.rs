//! The PLY writer (../../src/write.ts) step for step: binary little endian 1.0 or ASCII. The TypeScript gathers each
//! piece's triangles (Float32Arrays, in the model's order) and its colour as three bytes; this writes the file.

use rodeo_format::js::{self, hypot3};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// A multiplicative hash for a corner's three float bit patterns: the map only finds a vertex again, and its order is
/// never read, so SipHash's cost (a random seed per map, a dozen rounds a key) buys nothing here.
#[derive(Default)]
struct Corner(u64);

impl Hasher for Corner {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    fn write_u32(&mut self, i: u32) {
        self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    fn write_usize(&mut self, i: usize) {
        self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
}

/// `Math.hypot` of the squashed test: a triangle whose normal has no length (write.ts's `squashed`).
fn squashed(t: &[f32], i: usize) -> bool {
    let (ux, uy, uz) = (t[i + 3] as f64 - t[i] as f64, t[i + 4] as f64 - t[i + 1] as f64, t[i + 5] as f64 - t[i + 2] as f64);
    let (vx, vy, vz) = (t[i + 6] as f64 - t[i] as f64, t[i + 7] as f64 - t[i + 1] as f64, t[i + 8] as f64 - t[i + 2] as f64);
    !(hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-9)
}

/// The key write.ts's `vertex` makes of a corner (`${x},${y},${z}`): two corners share a key when their texts are the
/// same, which is when their floats are equal, with -0 the same as 0 and every NaN the same.
fn key_of(x: f32) -> u32 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        0x7fc0_0000
    } else {
        x.to_bits()
    }
}

/// The model's vertices and faces, as write.ts gathers them: vertices shared within a piece where their positions
/// match, in order of first use, and the faces as vertex indices.
struct Mesh {
    xyz: Vec<f64>,
    rgb: Vec<f64>,
    tri: Vec<f64>,
}

fn gather(pieces: &[&[f32]], colours: &[f64]) -> Mesh {
    let mut m = Mesh { xyz: Vec::new(), rgb: Vec::new(), tri: Vec::new() };
    for (p, t) in pieces.iter().enumerate() {
        let colour = [colours[3 * p], colours[3 * p + 1], colours[3 * p + 2]];
        // a piece's own map of its corners, as write.ts makes a new one per piece
        let mut index: HashMap<[u32; 3], f64, BuildHasherDefault<Corner>> = HashMap::default();
        let mut vertex = |m: &mut Mesh, i: usize| -> f64 {
            let key = [key_of(t[i]), key_of(t[i + 1]), key_of(t[i + 2])];
            if let Some(v) = index.get(&key) {
                return *v;
            }
            let v = (m.xyz.len() / 3) as f64;
            index.insert(key, v);
            m.xyz.push(t[i] as f64 / 1000.0);
            m.xyz.push(t[i + 1] as f64 / 1000.0);
            m.xyz.push(t[i + 2] as f64 / 1000.0);
            m.rgb.extend_from_slice(&colour);
            v
        };
        let mut i = 0;
        while i + 9 <= t.len() {
            if !squashed(t, i) {
                let a = vertex(&mut m, i);
                let b = vertex(&mut m, i + 3);
                let c = vertex(&mut m, i + 6);
                m.tri.push(a);
                m.tri.push(b);
                m.tri.push(c);
            }
            i += 9;
        }
    }
    m
}

/// `setFloat32(at, v, true)`, with a NaN written as the canonical quiet NaN (write.ts does the same).
fn put_f32(out: &mut [u8], at: usize, v: f64) {
    let bits = if v.is_nan() { 0x7fc0_0000u32 } else { (v as f32).to_bits() };
    out[at..at + 4].copy_from_slice(&bits.to_le_bytes());
}

/// exportPly for the pieces' triangles (a list of Float32Arrays) and their colours (three bytes a piece, flat).
pub fn write(pieces: &[&[f32]], colours: &[f64], ascii: bool) -> Vec<u8> {
    let m = gather(pieces, colours);
    let nv = m.xyz.len() / 3;
    let nf = m.tri.len() / 3;
    let head = format!(
        "ply\n{}\ncomment Rodeo 3D model, metres, z up\nelement vertex {nv}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face {nf}\nproperty list uchar int vertex_indices\nend_header\n",
        if ascii { "format ascii 1.0" } else { "format binary_little_endian 1.0" },
    );
    if ascii {
        let mut text = head.into_bytes();
        // about 15 bytes a number's text on average; the buffer is grown once
        let mut body = String::with_capacity(20 * (3 * nv + 3 * nf) + 16 * nv);
        for v in 0..nv {
            // Math.fround of each float, written as the number it is
            for c in 0..3 {
                js::push_num(&mut body, (m.xyz[3 * v + c] as f32) as f64);
                body.push(' ');
            }
            for c in 0..3 {
                js::push_num(&mut body, m.rgb[3 * v + c]);
                if c < 2 {
                    body.push(' ');
                }
            }
            body.push('\n');
        }
        for f in 0..nf {
            body.push_str("3 ");
            js::push_num(&mut body, m.tri[3 * f]);
            body.push(' ');
            js::push_num(&mut body, m.tri[3 * f + 1]);
            body.push(' ');
            js::push_num(&mut body, m.tri[3 * f + 2]);
            body.push('\n');
        }
        text.extend_from_slice(body.as_bytes());
        return text;
    }
    // a vertex is 15 bytes (three floats, three bytes); a triangle 13 (a count of 3, three ints)
    let mut out = vec![0u8; head.len() + 15 * nv + 13 * nf];
    out[..head.len()].copy_from_slice(head.as_bytes());
    let mut at = head.len();
    for v in 0..nv {
        for c in 0..3 {
            put_f32(&mut out, at + 4 * c, m.xyz[3 * v + c]);
        }
        for c in 0..3 {
            out[at + 12 + c] = m.rgb[3 * v + c] as u8;
        }
        at += 15;
    }
    for f in 0..nf {
        out[at] = 3;
        for k in 0..3 {
            out[at + 1 + 4 * k..at + 5 + 4 * k].copy_from_slice(&(m.tri[3 * f + k] as i32).to_le_bytes());
        }
        at += 13;
    }
    out
}
