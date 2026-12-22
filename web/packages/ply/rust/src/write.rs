//! The PLY writer (../../src/write.ts) step for step: binary little endian 1.0 or ASCII. The TypeScript gathers each
//! piece's triangles (Float32Arrays, in the model's order) and its colour as three bytes; this writes the file.
//!
//! Operation 1 takes [pieces, colours, version] (a list of each piece's Float32Array); operation 2 the same model flat,
//! [triangles, counts, version] (plyFlat in write.ts): every piece's floats in one Float32Array (or, where pieces are big,
//! the list of each one's), and a Float64Array of four numbers a piece, its float count and its colour's three bytes. A
//! piece of a few triangles crossing as a Float32Array of its own costs more than the module's work on it. Both write
//! the same bytes, straight into the module's answer.

use rodeo_format::js::{self, hypot3};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The bytes before an answer's own (value.rs's tag of a Uint8Array and its length), written in place.
const ANSWER_HEAD: usize = 5;
/// The numbers of a block of the loops below: each block is a call of its own (`#[inline(never)]`), so on a module's
/// first call the engine's optimised code, compiled in the background while the first blocks run, takes over from the
/// next block rather than only at the next call.
const BLOCK: usize = 9 * 256;

/// `Math.hypot` of the squashed test: a triangle whose normal has no length (write.ts's `squashed`).
#[inline]
fn squashed(t: &[f32], i: usize) -> bool {
    let (ux, uy, uz) = (t[i + 3] as f64 - t[i] as f64, t[i + 4] as f64 - t[i + 1] as f64, t[i + 5] as f64 - t[i + 2] as f64);
    let (vx, vy, vz) = (t[i + 6] as f64 - t[i] as f64, t[i + 7] as f64 - t[i + 1] as f64, t[i + 8] as f64 - t[i + 2] as f64);
    !(hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-9)
}

/// The key write.ts's `vertex` makes of a corner (`${x},${y},${z}`): two corners share a key when their texts are the
/// same, which is when their floats are equal, with -0 the same as 0 and every NaN the same.
#[inline]
fn key_of(x: f32) -> u32 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        0x7fc0_0000
    } else {
        x.to_bits()
    }
}

/// A slot of the corner table: a corner's key, its vertex, and the piece it was set in (`stamp`).
#[derive(Clone, Copy, Default)]
struct Slot {
    key: [u32; 3],
    v: u32,
    stamp: u32,
}

/// Each piece's map of its corners to their vertices (write.ts makes a new Map per piece): one table for every piece,
/// open addressing, a slot counting only when stamped with the piece now gathered, so nothing is cleared or made again
/// between pieces. Sized to twice the piece's corners (a power of two), within the slots an earlier piece grew.
struct Corners {
    slots: Vec<Slot>,
    stamp: u32,
    mask: usize,
}

impl Corners {
    fn start(&mut self, corners: usize) {
        let mut cap = 16;
        while cap < corners * 2 {
            cap *= 2;
        }
        if self.slots.len() < cap {
            self.slots.resize(cap, Slot::default());
        }
        if self.stamp == u32::MAX {
            for s in &mut self.slots {
                s.stamp = 0;
            }
            self.stamp = 0;
        }
        self.stamp += 1;
        self.mask = cap - 1;
    }

    /// The vertex of a corner with this key, and whether it is new (then `next`).
    #[inline]
    fn find_or_add(&mut self, key: [u32; 3], next: u32) -> (u32, bool) {
        let h = (key[0] as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ (key[1] as u64).wrapping_mul(0xc2b2_ae3d_27d4_eb4f) ^ (key[2] as u64).wrapping_mul(0x1656_67b1_9e37_79f9);
        let mut at = ((h >> 32) ^ h) as usize & self.mask;
        loop {
            let s = &mut self.slots[at];
            if s.stamp != self.stamp {
                *s = Slot { key, v: next, stamp: self.stamp };
                return (next, true);
            }
            if s.key == key {
                return (s.v, false);
            }
            at = (at + 1) & self.mask;
        }
    }
}

/// The model's vertices and faces, as write.ts gathers them: vertices shared within a piece where their positions
/// match, in order of first use (each piece's after the one before's: `starts`), positions in metres as the float32 each
/// is written as, and the faces as vertex indices.
struct Mesh {
    xyz: Vec<f32>,
    tri: Vec<u32>,
    /// the first vertex of each piece, and the vertex count last
    starts: Vec<usize>,
}

/// A point cloud as operation 3 passes it: its points (metres after the origin, mm), its origin in mm and its colours
/// (three bytes a point, or none: white).
struct Cloud<'a> {
    origin: [f64; 3],
    xyz: &'a [f32],
    rgb: Option<&'a [u8]>,
}

/// Operation 3's clouds: meta a Float64Array of five numbers a cloud (its point count, origin x, y, z, whether it has
/// colours), xyz a list of each cloud's Float32Array, rgb a list of each cloud's bytes (empty where it has none).
fn clouds_of(input: &Value) -> Result<Vec<Cloud<'_>>, String> {
    let bad = |why: &str| to_typescript(why);
    let meta: &[f64] = match input.at(3) {
        Value::F64s(m) => m,
        _ => return Err(bad("the cloud meta is not a Float64Array")),
    };
    let xyz = input.at(4).as_arr().ok_or_else(|| bad("the cloud xyz are not a list"))?;
    let rgb = input.at(5).as_arr().ok_or_else(|| bad("the cloud colours are not a list"))?;
    if meta.len() != 5 * xyz.len() || rgb.len() != xyz.len() {
        return Err(bad("the clouds do not add up"));
    }
    let mut out = Vec::with_capacity(xyz.len());
    for (k, x) in xyz.iter().enumerate() {
        let Value::F32s(xyz) = x else { return Err(bad("a cloud's xyz is not a Float32Array")) };
        let m = &meta[5 * k..5 * k + 5];
        let points = xyz.len() / 3;
        if m[0] != points as f64 || xyz.len() % 3 != 0 {
            return Err(bad("a cloud's count does not add up"));
        }
        let rgb = match &rgb[k] {
            Value::Bytes(b) if m[4] != 0.0 && b.len() == 3 * points => Some(b.as_slice()),
            Value::Bytes(_) if m[4] == 0.0 => None,
            _ => return Err(bad("a cloud's colours do not add up")),
        };
        out.push(Cloud { origin: [m[1], m[2], m[3]], xyz, rgb });
    }
    Ok(out)
}

/// A block of a piece's triangles, `from` to `to` (a whole number of triangles, but the piece's last block).
#[inline(never)]
fn gather_block(t: &[f32], from: usize, to: usize, corners: &mut Corners, m: &mut Mesh) {
    let mut i = from;
    while i + 9 <= to {
        if !squashed(t, i) {
            for k in 0..3 {
                let j = i + 3 * k;
                let next = (m.xyz.len() / 3) as u32;
                let (v, new) = corners.find_or_add([key_of(t[j]), key_of(t[j + 1]), key_of(t[j + 2])], next);
                if new {
                    // t / 1000 in doubles, then the float32 both forms write (Math.fround, setFloat32)
                    m.xyz.push((t[j] as f64 / 1000.0) as f32);
                    m.xyz.push((t[j + 1] as f64 / 1000.0) as f32);
                    m.xyz.push((t[j + 2] as f64 / 1000.0) as f32);
                }
                m.tri.push(v);
            }
        }
        i += 9;
    }
}

fn gather(pieces: &[&[f32]]) -> Mesh {
    let floats: usize = pieces.iter().map(|t| t.len()).sum();
    let mut m = Mesh { xyz: Vec::with_capacity(floats), tri: Vec::with_capacity(floats / 3), starts: Vec::with_capacity(pieces.len() + 1) };
    let mut corners = Corners { slots: Vec::new(), stamp: 0, mask: 0 };
    for t in pieces {
        m.starts.push(m.xyz.len() / 3);
        corners.start(t.len() / 3);
        let mut from = 0;
        while from < t.len() {
            let to = (from + BLOCK).min(t.len());
            gather_block(t, from, to, &mut corners, &mut m);
            from = to;
        }
    }
    m.starts.push(m.xyz.len() / 3);
    m
}

/// A whole number by its digits.
#[inline]
fn push_uint(out: &mut String, mut n: u32) {
    let mut tmp = [0u8; 10];
    let mut i = tmp.len();
    loop {
        i -= 1;
        tmp[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    for &b in &tmp[i..] {
        out.push(b as char);
    }
}

/// A block of vertex lines, `${x} ${y} ${z}` then the piece's colour text (` ${r} ${g} ${b}` and the line's end).
#[inline(never)]
fn vertex_lines(xyz: &[f32], from: usize, to: usize, colour: &str, out: &mut String) {
    for v in from..to {
        js::push_num(out, xyz[3 * v] as f64);
        out.push(' ');
        js::push_num(out, xyz[3 * v + 1] as f64);
        out.push(' ');
        js::push_num(out, xyz[3 * v + 2] as f64);
        out.push_str(colour);
    }
}

/// A block of face lines, `3 ${a} ${b} ${c}`.
#[inline(never)]
fn face_lines(tri: &[u32], from: usize, to: usize, out: &mut String) {
    for f in from..to {
        out.push_str("3 ");
        push_uint(out, tri[3 * f]);
        out.push(' ');
        push_uint(out, tri[3 * f + 1]);
        out.push(' ');
        push_uint(out, tri[3 * f + 2]);
        out.push('\n');
    }
}

/// `setFloat32(at, v, true)`, with a NaN written as the canonical quiet NaN (write.ts does the same).
#[inline]
fn put_f32(out: &mut [u8], at: usize, v: f32) {
    let bits = if v.is_nan() { 0x7fc0_0000u32 } else { v.to_bits() };
    out[at..at + 4].copy_from_slice(&bits.to_le_bytes());
}

/// A block of a cloud's text lines, `${x} ${y} ${z}` (metres, each as the float32 it is written as) then its colour
/// (` ${r} ${g} ${b}`, or white) and the line's end, as write.ts writes them.
#[inline(never)]
fn cloud_lines(c: &Cloud, from: usize, to: usize, out: &mut String) {
    for i in from..to {
        for k in 0..3 {
            js::push_num(out, (((c.origin[k] + c.xyz[3 * i + k] as f64) / 1000.0) as f32) as f64);
            out.push(' ');
        }
        match c.rgb {
            Some(rgb) => {
                push_uint(out, rgb[3 * i] as u32);
                out.push(' ');
                push_uint(out, rgb[3 * i + 1] as u32);
                out.push(' ');
                push_uint(out, rgb[3 * i + 2] as u32);
            }
            None => out.push_str("255 255 255"),
        }
        out.push('\n');
    }
}

/// A block of a cloud's binary vertices (15 bytes each) from `at`: its position as the float32 it is written as, and its
/// colour's three bytes, or white.
#[inline(never)]
fn cloud_bytes(c: &Cloud, from: usize, to: usize, out: &mut [u8], mut at: usize) {
    for i in from..to {
        for k in 0..3 {
            put_f32(out, at + 4 * k, ((c.origin[k] + c.xyz[3 * i + k] as f64) / 1000.0) as f32);
        }
        match c.rgb {
            Some(rgb) => out[at + 12..at + 15].copy_from_slice(&rgb[3 * i..3 * i + 3]),
            None => out[at + 12..at + 15].copy_from_slice(&[255, 255, 255]),
        }
        at += 15;
    }
}

/// A block of binary vertices (15 bytes each) from `at`.
#[inline(never)]
fn vertex_bytes(xyz: &[f32], from: usize, to: usize, colour: [u8; 3], out: &mut [u8], mut at: usize) {
    for v in from..to {
        put_f32(out, at, xyz[3 * v]);
        put_f32(out, at + 4, xyz[3 * v + 1]);
        put_f32(out, at + 8, xyz[3 * v + 2]);
        out[at + 12..at + 15].copy_from_slice(&colour);
        at += 15;
    }
}

/// A block of binary faces (13 bytes each) from `at`.
#[inline(never)]
fn face_bytes(tri: &[u32], from: usize, to: usize, out: &mut [u8], mut at: usize) {
    for f in from..to {
        out[at] = 3;
        for k in 0..3 {
            out[at + 1 + 4 * k..at + 5 + 4 * k].copy_from_slice(&(tri[3 * f + k] as i32).to_le_bytes());
        }
        at += 13;
    }
}

/// The file for the pieces' triangles and their colours (three numbers a piece), after ANSWER_HEAD bytes left for the
/// answer's head (made in `answer` or dropped by `write`).
fn build(pieces: &[&[f32]], colours: &[f64], ascii: bool, clouds: &[Cloud]) -> Vec<u8> {
    let m = gather(pieces);
    // the clouds' points are vertices of their own, after the pieces' (write.ts)
    let points: usize = clouds.iter().map(|c| c.xyz.len() / 3).sum();
    let nv = m.xyz.len() / 3 + points;
    let nf = m.tri.len() / 3;
    let head = format!(
        "ply\n{}\ncomment Rodeo 3D model, metres, z up\nelement vertex {nv}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face {nf}\nproperty list uchar int vertex_indices\nend_header\n",
        if ascii { "format ascii 1.0" } else { "format binary_little_endian 1.0" },
    );
    let colour = |p: usize| [colours[3 * p], colours[3 * p + 1], colours[3 * p + 2]];
    if ascii {
        // the answer's head as five characters (replaced in `answer`), so the text is written straight into the answer;
        // a vertex line is at most 3 numbers of 24 characters and a colour's text, a face line 3 of 10
        let mut text = String::with_capacity(ANSWER_HEAD + head.len() + 90 * nv + 36 * nf);
        text.push_str("\0\0\0\0\0");
        text.push_str(&head);
        let mut ctext = String::with_capacity(32);
        for p in 0..pieces.len() {
            // the piece's colour, as each of its vertex lines ends: ` ${r} ${g} ${b}\n`
            ctext.clear();
            for c in colour(p) {
                ctext.push(' ');
                // a byte (as every colour write.ts sends is) by its digits; anything else as String(n) writes it
                if (0.0..=255.0).contains(&c) && c.fract() == 0.0 {
                    push_uint(&mut ctext, c as u32);
                } else {
                    js::push_num(&mut ctext, c);
                }
            }
            ctext.push('\n');
            let (mut from, end) = (m.starts[p], m.starts[p + 1]);
            while from < end {
                let to = (from + BLOCK / 3).min(end);
                vertex_lines(&m.xyz, from, to, &ctext, &mut text);
                from = to;
            }
        }
        for c in clouds {
            let n = c.xyz.len() / 3;
            let mut from = 0;
            while from < n {
                let to = (from + BLOCK / 3).min(n);
                cloud_lines(c, from, to, &mut text);
                from = to;
            }
        }
        let mut from = 0;
        while from < nf {
            let to = (from + BLOCK / 3).min(nf);
            face_lines(&m.tri, from, to, &mut text);
            from = to;
        }
        return text.into_bytes();
    }
    // a vertex is 15 bytes (three floats, three bytes); a triangle 13 (a count of 3, three ints)
    let mut out = vec![0u8; ANSWER_HEAD + head.len() + 15 * nv + 13 * nf];
    out[ANSWER_HEAD..ANSWER_HEAD + head.len()].copy_from_slice(head.as_bytes());
    let mut at = ANSWER_HEAD + head.len();
    for p in 0..pieces.len() {
        // setUint8 of each colour number, as a byte
        let [r, g, b] = colour(p);
        let bytes = [to_byte(r), to_byte(g), to_byte(b)];
        let (mut from, end) = (m.starts[p], m.starts[p + 1]);
        while from < end {
            let to = (from + BLOCK / 3).min(end);
            vertex_bytes(&m.xyz, from, to, bytes, &mut out, at);
            at += 15 * (to - from);
            from = to;
        }
    }
    for c in clouds {
        let n = c.xyz.len() / 3;
        let mut from = 0;
        while from < n {
            let to = (from + BLOCK / 3).min(n);
            cloud_bytes(c, from, to, &mut out, at);
            at += 15 * (to - from);
            from = to;
        }
    }
    let mut from = 0;
    while from < nf {
        let to = (from + BLOCK / 3).min(nf);
        face_bytes(&m.tri, from, to, &mut out, at);
        at += 13 * (to - from);
        from = to;
    }
    out
}

/// DataView's setUint8 of a number: ToUint8, the number truncated and taken modulo 256 (NaN and infinities 0).
fn to_byte(x: f64) -> u8 {
    if !x.is_finite() {
        return 0;
    }
    (x.trunc() % 256.0 + 256.0) as i64 as u8
}

/// The file as the operation's answer: in the module, the answer's own bytes (a Uint8Array of the file, as value.rs
/// writes one), elsewhere the file as a Bytes value.
fn answer(mut out: Vec<u8>) -> Value {
    let n = out.len() - ANSWER_HEAD;
    out[0] = 8;
    out[1..ANSWER_HEAD].copy_from_slice(&(n as u32).to_le_bytes());
    if cfg!(target_arch = "wasm32") {
        rodeo_format::wasm::encoded(out)
    } else {
        out.drain(..ANSWER_HEAD);
        Value::Bytes(out)
    }
}

/// exportPly for the pieces' triangles (a list of Float32Arrays) and their colours (three bytes a piece, flat).
pub fn write(pieces: &[&[f32]], colours: &[f64], ascii: bool) -> Vec<u8> {
    let mut out = build(pieces, colours, ascii, &[]);
    out.drain(..ANSWER_HEAD);
    out
}

/// Operation 1: [pieces, colours, version].
pub fn write_pieces(input: &Value) -> Result<Value, String> {
    let pieces = input.at(0).as_arr().ok_or("the pieces are not a list")?;
    let triangles: Vec<&[f32]> = pieces
        .iter()
        .map(|p| match p {
            Value::F32s(t) => Ok(t.as_slice()),
            _ => Err("a piece's triangles are not a Float32Array".to_string()),
        })
        .collect::<Result<_, String>>()?;
    let colours = input.at(1).nums().unwrap_or_default();
    if colours.len() < 3 * triangles.len() {
        return Err(to_typescript("fewer colours than pieces"));
    }
    let ascii = input.at(2).as_str() == Some("ascii");
    Ok(answer(build(&triangles, &colours, ascii, &[])))
}

/// Operation 2: [triangles, counts, version], the model flat (plyFlat in write.ts); a count that does not add up hands
/// the model to the TypeScript.
pub fn write_flat(input: &Value) -> Result<Value, String> {
    flat(input, &[])
}

/// Operation 3: [triangles, counts, version, cloudMeta, xyz, rgb]: the model flat as operation 2, and its point clouds
/// (clouds_of), each a vertex after the pieces' in the file.
pub fn write_clouds(input: &Value) -> Result<Value, String> {
    let clouds = clouds_of(input)?;
    flat(input, &clouds)
}

fn flat(input: &Value, clouds: &[Cloud]) -> Result<Value, String> {
    let bad = || to_typescript("the flat model does not add up");
    let counts: &[f64] = match input.at(1) {
        Value::F64s(c) => c,
        _ => return Err(bad()),
    };
    if counts.len() % 4 != 0 {
        return Err(bad());
    }
    let n = counts.len() / 4;
    let mut pieces: Vec<&[f32]> = Vec::with_capacity(n);
    let mut colours: Vec<f64> = Vec::with_capacity(3 * n);
    match input.at(0) {
        Value::F32s(all) => {
            let mut at = 0usize;
            for c in counts.chunks_exact(4) {
                let len = c[0];
                if !(len >= 0.0 && len.fract() == 0.0 && len <= (all.len() - at) as f64) {
                    return Err(bad());
                }
                let len = len as usize;
                pieces.push(&all[at..at + len]);
                at += len;
                colours.extend_from_slice(&c[1..4]);
            }
            if at != all.len() {
                return Err(bad());
            }
        }
        Value::Arr(list) => {
            if list.len() != n {
                return Err(bad());
            }
            for (c, t) in counts.chunks_exact(4).zip(list.iter()) {
                match t {
                    Value::F32s(t) if c[0] == t.len() as f64 => pieces.push(t),
                    _ => return Err(bad()),
                }
                colours.extend_from_slice(&c[1..4]);
            }
        }
        _ => return Err(bad()),
    }
    let ascii = input.at(2).as_str() == Some("ascii");
    Ok(answer(build(&pieces, &colours, ascii, clouds)))
}
