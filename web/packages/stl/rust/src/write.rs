//! The STL writer (../../src/write.ts) step for step: binary and ASCII. The TypeScript gathers the drawing's meshes
//! (their triangles as Float32Arrays) and the ASCII solid's name (normalised in TypeScript: NFKD is the engine's);
//! this writes the file's bytes, or its text in the parts joinParts cuts it into.

use rodeo_format::js::{self, hypot3, round};

/// The part size of @rodeo.build/codecs' joinParts (PART_CHARS: 16 MiB of text).
const PART_CHARS: usize = 16 * 1024 * 1024;

/// write.ts's facets: each triangle with area, as its unit normal, the mesh's triangles and its first index there.
/// A triangle whose normal is not longer than 1e-9 (or not a number) is left out.
fn each_facet(meshes: &[&[f32]], mut f: impl FnMut([f64; 3], &[f32], usize)) {
    for t in meshes {
        let mut i = 0;
        while i + 9 <= t.len() {
            let (ux, uy, uz) = (t[i + 3] as f64 - t[i] as f64, t[i + 4] as f64 - t[i + 1] as f64, t[i + 5] as f64 - t[i + 2] as f64);
            let (vx, vy, vz) = (t[i + 6] as f64 - t[i] as f64, t[i + 7] as f64 - t[i + 1] as f64, t[i + 8] as f64 - t[i + 2] as f64);
            let nx = uy * vz - uz * vy;
            let ny = uz * vx - ux * vz;
            let nz = ux * vy - uy * vx;
            let n = hypot3(nx, ny, nz);
            if n > 1e-9 {
                f([nx / n, ny / n, nz / n], t, i);
            }
            i += 9;
        }
    }
}

/// write.ts's stlTriangleCount: how many facets the meshes have. The same test as each_facet's (the normal's length, from
/// Math.hypot, is above 1e-9), but a normal whose squared length is clearly above or below (1e-9)² by a margin of 1e-6
/// is decided from that squared length: its rounding is some 1e-16 of it, and Math.hypot is within an ulp of the true
/// length, so only a length within a millionth of 1e-9 (and NaN) goes to hypot3. Counting needs no crossing into JavaScript.
pub fn facet_count(meshes: &[&[f32]]) -> usize {
    const THRESHOLD: f64 = 1e-9;
    const HIGH: f64 = THRESHOLD * THRESHOLD * (1.0 + 1e-6);
    const LOW: f64 = THRESHOLD * THRESHOLD * (1.0 - 1e-6);
    let mut count = 0usize;
    for t in meshes {
        let mut i = 0;
        while i + 9 <= t.len() {
            let (ux, uy, uz) = (t[i + 3] as f64 - t[i] as f64, t[i + 4] as f64 - t[i + 1] as f64, t[i + 5] as f64 - t[i + 2] as f64);
            let (vx, vy, vz) = (t[i + 6] as f64 - t[i] as f64, t[i + 7] as f64 - t[i + 1] as f64, t[i + 8] as f64 - t[i + 2] as f64);
            let nx = uy * vz - uz * vy;
            let ny = uz * vx - ux * vz;
            let nz = ux * vy - uy * vx;
            let s = nx * nx + ny * ny + nz * nz;
            let long = if s > HIGH {
                true
            } else if s < LOW {
                false
            } else {
                hypot3(nx, ny, nz) > THRESHOLD
            };
            if long {
                count += 1;
            }
            i += 9;
        }
    }
    count
}

/// `setFloat32(at, v, true)`, with a NaN written as the canonical quiet NaN (write.ts does the same).
fn put_f32(out: &mut [u8], at: usize, v: f64) {
    let bits = if v.is_nan() { 0x7fc0_0000u32 } else { (v as f32).to_bits() };
    out[at..at + 4].copy_from_slice(&bits.to_le_bytes());
}

/// exportStlBinary: an 80-byte header (spaces after the text), the count, then 50 bytes a facet.
pub fn binary(meshes: &[&[f32]]) -> Vec<u8> {
    let mut count = 0usize;
    each_facet(meshes, |_, _, _| count += 1);
    let mut out = vec![0u8; 84 + 50 * count];
    let header = "Rodeo STL export, millimetres, z up";
    out[..80].fill(0x20);
    out[..header.len()].copy_from_slice(header.as_bytes());
    out[80..84].copy_from_slice(&(count as u32).to_le_bytes());
    let mut at = 84;
    each_facet(meshes, |n, t, i| {
        for (k, v) in n.iter().enumerate() {
            put_f32(&mut out, at + 4 * k, *v);
        }
        for k in 0..9 {
            put_f32(&mut out, at + 12 + 4 * k, t[i + k] as f64);
        }
        // the attribute byte count stays 0
        at += 50;
    });
    out
}

/// Appends write.ts's `num`: a coordinate or a normal to a ten-thousandth, 0 for what is nearly zero. For a value
/// the ten-thousandth rounds to an integer k below 1e15, String(k / 1e4) is k's digits with a point four places in
/// from the right and the trailing zeros gone (a decimal of up to 15 digits is the only short text its double reads
/// back as), so it is written without an allocation; anything else goes through js::num_to_string.
fn push_num(out: &mut String, v: f64) {
    if v.abs() < 5e-10 {
        out.push('0');
        return;
    }
    let k = round(v * 1e4);
    if k.is_finite() && k != 0.0 && k.abs() < 1e15 {
        let m = k.abs() as u64;
        if k < 0.0 {
            out.push('-');
        }
        let (int, frac) = (m / 10_000, m % 10_000);
        push_digits(out, int);
        if frac != 0 {
            out.push('.');
            // the four places of the fraction, from the tenths, with the trailing zeros left out
            let mut f = frac;
            let mut width: u32 = 4;
            while f % 10 == 0 {
                f /= 10;
                width -= 1;
            }
            for j in 0..width {
                out.push((b'0' + ((frac / 10u64.pow(3 - j)) % 10) as u8) as char);
            }
        }
    } else if k == 0.0 {
        out.push('0');
    } else {
        out.push_str(&js::num_to_string(k / 1e4));
    }
}

/// The digits of a whole number, no allocation.
fn push_digits(out: &mut String, n: u64) {
    let mut buf = [0u8; 20];
    let mut at = buf.len();
    let mut n = n;
    loop {
        at -= 1;
        buf[at] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    for b in &buf[at..] {
        out.push(*b as char);
    }
}

/// joinParts(lines, "\n") as exportStlAsciiParts uses it: the lines go into parts of about PART_CHARS, each part
/// ending in a newline but the last. The lines are ASCII, so their UTF-16 lengths are their byte lengths.
struct Parts {
    parts: Vec<String>,
    cur: String,
    first: bool,
    line_start: usize,
    chars: usize,
}

impl Parts {
    /// Starts a line: its separator, which joins it to the one before in the same part.
    fn start(&mut self) {
        if !self.first {
            self.cur.push('\n');
        }
        self.first = false;
        self.line_start = self.cur.len();
    }

    /// Ends the line started last; `last` for the final line of the file, which ends the last part.
    fn end(&mut self, last: bool) {
        self.chars += self.cur.len() - self.line_start + 1;
        if self.chars >= PART_CHARS || last {
            if !last {
                self.cur.push('\n');
            }
            self.parts.push(std::mem::take(&mut self.cur));
            self.first = true;
            self.chars = 0;
        }
    }
}

/// exportStlAsciiParts: one solid named `solid` (already ASCII, from write.ts), a facet per triangle.
pub fn ascii_parts(meshes: &[&[f32]], solid: &str) -> Vec<String> {
    let mut out = Parts { parts: Vec::new(), cur: String::new(), first: true, line_start: 0, chars: 0 };
    out.start();
    out.cur.push_str("solid ");
    out.cur.push_str(solid);
    out.end(false);
    each_facet(meshes, |n, t, i| {
        out.start();
        out.cur.push_str("  facet normal ");
        push_num(&mut out.cur, n[0]);
        out.cur.push(' ');
        push_num(&mut out.cur, n[1]);
        out.cur.push(' ');
        push_num(&mut out.cur, n[2]);
        out.end(false);
        out.start();
        out.cur.push_str("    outer loop");
        out.end(false);
        for k in (0..9).step_by(3) {
            out.start();
            out.cur.push_str("      vertex ");
            for c in 0..3 {
                if c > 0 {
                    out.cur.push(' ');
                }
                push_num(&mut out.cur, t[i + k + c] as f64);
            }
            out.end(false);
        }
        out.start();
        out.cur.push_str("    endloop");
        out.end(false);
        out.start();
        out.cur.push_str("  endfacet");
        out.end(false);
    });
    out.start();
    out.cur.push_str("endsolid ");
    out.cur.push_str(solid);
    out.end(false);
    // the empty line that ends the file
    out.start();
    out.end(true);
    out.parts
}
