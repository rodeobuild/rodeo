//! The glTF writer's pure step (../../src/write.ts, glbBytes) in Rust: the same binary glTF, to the byte, from the GlbScene
//! that gatherGlb makes. Operation 5 of lib.rs writes [scene] as gatherGlb gives it (objects); operation 6 the same scene
//! flat (glbFlat in write.ts: one text of the names and colours, their lengths and the meshes' counts, the opacities, and
//! every mesh's triangles in one Float32Array), which crosses in a fraction of the time. Each fractional number of the
//! JSON is written as JSON.stringify writes it (rodeo_format::js::push_num), every whole one by its digits, and every
//! float is stored as a 32-bit float, as the TypeScript's Float32Arrays store it. A colour that is not ASCII is handed
//! back to the TypeScript (its trim and its regular expression are read as ASCII here).
//!
//! The file is written straight into one buffer, the answer's own (rodeo_format::wasm::encoded): the room for the
//! answer's header and the GLB header, then the JSON as its bytes are needed (the keys are fixed text, the names copied
//! from the input as UTF-8, escaped as JSON.stringify escapes them, no JSON tree, no UTF-16 copy and no String a
//! number), then the binary chunk, which is built in its own buffer as the meshes are read: each mesh's corners and
//! normals are computed into two buffers reused from mesh to mesh, and their bytes appended to the chunk.

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

use rodeo_format::{js, wasm::to_typescript, Value};

const M_PER_MM: f64 = 0.001;
/// The colour white, what a colour that doesn't read is.
const WHITE: [f64; 3] = [1.0, 1.0, 1.0];
/// Room at the start of the buffer: the answer's header (a Uint8Array's tag and length, value.rs) and the GLB header.
const ANSWER_HEAD: usize = 5;
const HEAD: usize = ANSWER_HEAD + 20;

/// A layer's or a mesh's name as the input holds it: a value (operation 5) or a piece of the flat text (operation 6).
#[derive(Clone, Copy)]
enum Name<'a> {
    Val(&'a Value),
    Text(&'a str),
}

/// One mesh of a layer: its name, colour, opacity and triangles.
struct Mesh<'a> {
    name: Name<'a>,
    color: &'a str,
    opacity: f64,
    tris: &'a [f32],
}

/// One point cloud of a layer (operation 7): its name, its origin in mm, its points (mm, z up, relative to the origin)
/// and their colours (three bytes a point, when it has them).
struct Cloud<'a> {
    name: Name<'a>,
    origin: [f64; 3],
    xyz: &'a [f32],
    rgb: Option<&'a [u8]>,
}

/// One layer: its name, its meshes, and its point clouds (after the meshes, as glbBytes writes them), in order.
struct Group<'a> {
    name: Name<'a>,
    meshes: Vec<Mesh<'a>>,
    clouds: Vec<Cloud<'a>>,
}

/// A material: its base colour (None when white and opaque, which glTF's default is) and whether it blends.
struct Material {
    factor: Option<[f64; 4]>,
    blend: bool,
}

/// What the JSON needs of a mesh once its floats are in the chunk: its material, its corner count and its two
/// accessors' bounds (positions, then normals).
struct MeshRec {
    material: usize,
    count: usize,
    bounds: [([f64; 3], [f64; 3]); 2],
}

/// A multiplicative hash for the material keys (a colour and an opacity's bits): the map only finds a material again,
/// and its order is never read, so SipHash's cost buys nothing here.
#[derive(Default)]
struct Mul(u64);

impl Hasher for Mul {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    fn write_usize(&mut self, i: usize) {
        self.write_u64(i as u64);
    }
}

/// A key for a number a JavaScript string key would tell apart: -0 is 0, every NaN is one.
fn num_key(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else if v.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        v.to_bits()
    }
}

/// The sRGB transfer function's linear value of a channel (the TypeScript's linear).
fn linear(c: f64) -> f64 {
    if c < 0.04045 {
        c * 0.0773993808
    } else {
        js::pow(c * 0.9478672986 + 0.0521327014, 2.4)
    }
}

/// A CSS hex colour (#rgb or #rrggbb, case-insensitive, after trimming) as linear RGB; white when it is neither.
fn linear_rgb(hex: &str) -> [f64; 3] {
    let t = js::trim(hex);
    let digits = match t.strip_prefix('#') {
        Some(d) if (d.len() == 3 || d.len() == 6) && d.bytes().all(|c| c.is_ascii_hexdigit()) => d,
        _ => return WHITE,
    };
    let h: String = if digits.len() == 3 { digits.chars().flat_map(|c| [c, c]).collect() } else { digits.to_string() };
    let n = u32::from_str_radix(&h, 16).unwrap_or(0);
    [linear(((n >> 16) & 255) as f64 / 255.0), linear(((n >> 8) & 255) as f64 / 255.0), linear((n & 255) as f64 / 255.0)]
}

/// Normalises one vector of a normal in place, as the TypeScript's unit does: length || 1, the product stored as a 32-bit float.
#[inline]
fn unit3(c: &mut [f32], zero: &mut bool) {
    let (x, y, z) = (c[0] as f64, c[1] as f64, c[2] as f64);
    let length = (x * x + y * y + z * z).sqrt();
    if length == 0.0 {
        *zero = true;
    }
    // length || 1: zero and NaN both read as 1
    let d = if length == 0.0 || length.is_nan() { 1.0 } else { length };
    let s = 1.0 / d;
    c[0] = (x * s) as f32;
    c[1] = (y * s) as f32;
    c[2] = (z * s) as f32;
}

/// The smallest and largest value of each of x, y and z so far (the TypeScript's bounds, one value at a time). Kept as
/// 32-bit floats: a float's order and its conversion to 64 bits are the same either way (no value is NaN here), so the
/// bounds are the TypeScript's.
struct Span {
    min: [f32; 3],
    max: [f32; 3],
}

impl Span {
    fn new() -> Span {
        Span { min: [f32::INFINITY; 3], max: [f32::NEG_INFINITY; 3] }
    }

    #[inline]
    fn add(&mut self, c: &[f32]) {
        for k in 0..3 {
            let x = c[k];
            if x < self.min[k] {
                self.min[k] = x;
            }
            if x > self.max[k] {
                self.max[k] = x;
            }
        }
    }

    fn get(&self) -> ([f64; 3], [f64; 3]) {
        let (min, max) = (self.min, self.max);
        ([min[0] as f64, min[1] as f64, min[2] as f64], [max[0] as f64, max[1] as f64, max[2] as f64])
    }
}

/// Numbers in a block: a mesh's floats are made a block at a time, each block a call of its own (`block`), because V8
/// optimises a module's function for its next call once it has run a while, not the call running: a big mesh made in one
/// call ran its first call wholly in the engine's first, quick code, about three times as slow; made block by block, its
/// later blocks run the optimised code once the engine has it, on the module's first call too.
const BLOCK: usize = 9 * 256;

/// One block of whole triangles `t`: each corner in glTF's axes and metres into `pos` (the TypeScript's positionsOf) and
/// each triangle's face normal, unit length, at its three corners into `nrm` (normalsOf's first pass: (c − b) × (a − b) of
/// the corners as stored, each a 32-bit float, then made unit length once and its three copies stored), every value a
/// 32-bit float; each one's bounds gathered. Returns whether a value is NaN, and whether a triangle has no area.
#[inline(never)]
fn block(t: &[f32], pos: &mut [f32], nrm: &mut [f32], ps: &mut Span, ns: &mut Span) -> (bool, bool) {
    let mut nan = false;
    let mut zero = false;
    for ((s, p), n) in t.chunks_exact(9).zip(pos.chunks_exact_mut(9)).zip(nrm.chunks_exact_mut(9)) {
        for c in 0..3 {
            let (s, d) = (&s[3 * c..3 * c + 3], &mut p[3 * c..3 * c + 3]);
            d[0] = (s[0] as f64 * M_PER_MM) as f32;
            d[1] = (s[2] as f64 * M_PER_MM) as f32;
            d[2] = ((-(s[1] as f64)) * M_PER_MM) as f32;
            nan |= d[0].is_nan() | d[1].is_nan() | d[2].is_nan();
            ps.add(d);
        }
        let (ax, ay, az) = (p[0] as f64, p[1] as f64, p[2] as f64);
        let (bx, by, bz) = (p[3] as f64, p[4] as f64, p[5] as f64);
        let (cx, cy, cz) = (p[6] as f64, p[7] as f64, p[8] as f64);
        let (ux, uy, uz) = (cx - bx, cy - by, cz - bz);
        let (vx, vy, vz) = (ax - bx, ay - by, az - bz);
        let mut k = [(uy * vz - uz * vy) as f32, (uz * vx - ux * vz) as f32, (ux * vy - uy * vx) as f32];
        unit3(&mut k, &mut zero);
        nan |= k[0].is_nan() | k[1].is_nan() | k[2].is_nan();
        ns.add(&k);
        n[..3].copy_from_slice(&k);
        n[3..6].copy_from_slice(&k);
        n[6..].copy_from_slice(&k);
    }
    (nan, zero)
}

/// A mesh's corners and normals (whole triangles, checked by the caller) into `pos` and `nrm`, as the TypeScript's
/// positionsOf and normalsOf make them, and their bounds; None when a value is NaN. A triangle with no area keeps
/// (0, 0, 0) until the end; then, if any has, every normal is made unit length once more and those become (1, 0, 0), as
/// glTF needs unit normals.
fn mesh_floats(t: &[f32], pos: &mut Vec<f32>, nrm: &mut Vec<f32>) -> Option<[([f64; 3], [f64; 3]); 2]> {
    pos.clear();
    pos.resize(t.len(), 0.0);
    nrm.clear();
    nrm.resize(t.len(), 0.0);
    let (mut ps, mut ns) = (Span::new(), Span::new());
    let (mut nan, mut zero) = (false, false);
    let mut at = 0;
    while at < t.len() {
        let end = (at + BLOCK).min(t.len());
        let (a, z) = block(&t[at..end], &mut pos[at..end], &mut nrm[at..end], &mut ps, &mut ns);
        nan |= a;
        zero |= z;
        at = end;
    }
    // a NaN's sign comes from its arithmetic, which the engine decides (the TypeScript's negation keeps it, the
    // module's does not), so a scene with a NaN corner or normal is written by the TypeScript (the second pass below
    // keeps a NaN a NaN and makes none)
    if nan {
        return None;
    }
    if zero {
        let mut ns = Span::new();
        for corner in nrm.chunks_exact_mut(3) {
            if corner[0] == 0.0 && corner[1] == 0.0 && corner[2] == 0.0 {
                corner[0] = 1.0;
            } else {
                unit3(corner, &mut zero);
            }
            ns.add(corner);
        }
        return Some([ps.get(), ns.get()]);
    }
    Some([ps.get(), ns.get()])
}

/// The JSON being written, as bytes, with a String for push_num to write a fractional number into.
struct Json {
    out: Vec<u8>,
    scratch: String,
}

impl Json {
    #[inline]
    fn text(&mut self, s: &str) {
        self.out.extend_from_slice(s.as_bytes());
    }

    #[inline]
    fn byte(&mut self, b: u8) {
        self.out.push(b);
    }

    /// A whole number (an index, a count, a byte offset) by its digits, as JSON.stringify writes one.
    fn uint(&mut self, mut n: usize) {
        let mut tmp = [0u8; 20];
        let mut i = tmp.len();
        loop {
            i -= 1;
            tmp[i] = b'0' + (n % 10) as u8;
            n /= 10;
            if n == 0 {
                break;
            }
        }
        self.out.extend_from_slice(&tmp[i..]);
    }

    /// A whole number below 2^64 by its digits.
    fn u64(&mut self, mut n: u64) {
        let mut tmp = [0u8; 20];
        let mut i = tmp.len();
        loop {
            i -= 1;
            tmp[i] = b'0' + (n % 10) as u8;
            n /= 10;
            if n == 0 {
                break;
            }
        }
        self.out.extend_from_slice(&tmp[i..]);
    }

    /// A number as JSON.stringify writes it: a non-finite one is null, a whole one below 2^53 its digits, the rest by
    /// push_num (String(n)).
    fn num(&mut self, x: f64) {
        if !x.is_finite() {
            self.text("null");
        } else if x.fract() == 0.0 && x.abs() < 9007199254740992.0 {
            if x < 0.0 {
                self.byte(b'-');
            }
            // -0 is "0" too
            self.u64(x.abs() as u64);
        } else {
            self.scratch.clear();
            js::push_num(&mut self.scratch, x);
            self.out.extend_from_slice(self.scratch.as_bytes());
        }
    }

    /// A numbers list as a JSON array's items (no brackets), separated by commas.
    fn nums(&mut self, xs: &[f64]) {
        for (i, &x) in xs.iter().enumerate() {
            if i > 0 {
                self.byte(b',');
            }
            self.num(x);
        }
    }

    /// An accessor's `"max":[…],"min":[…]`: a minimum equal to its maximum (a flat side, a mesh's one normal) is the same
    /// text, copied rather than written again.
    fn max_min(&mut self, min: &[f64; 3], max: &[f64; 3]) {
        let mut at = [(0usize, 0usize); 3];
        self.text("\"max\":[");
        for k in 0..3 {
            if k > 0 {
                self.byte(b',');
            }
            let start = self.out.len();
            self.num(max[k]);
            at[k] = (start, self.out.len());
        }
        self.text("],\"min\":[");
        for k in 0..3 {
            if k > 0 {
                self.byte(b',');
            }
            if min[k].to_bits() == max[k].to_bits() {
                self.out.extend_from_within(at[k].0..at[k].1);
            } else {
                self.num(min[k]);
            }
        }
        self.byte(b']');
    }

    /// One character as JSON.stringify writes it inside a string: the escapes it takes, a control character as \u00xx,
    /// the rest as it is.
    fn escape_char(&mut self, c: char) {
        match c {
            '"' => self.text("\\\""),
            '\\' => self.text("\\\\"),
            '\u{8}' => self.text("\\b"),
            '\u{c}' => self.text("\\f"),
            '\n' => self.text("\\n"),
            '\r' => self.text("\\r"),
            '\t' => self.text("\\t"),
            c if (c as u32) < 0x20 => self.unit_escape(c as u16),
            c => {
                let mut b = [0u8; 4];
                self.text(c.encode_utf8(&mut b));
            }
        }
    }

    /// A UTF-16 unit as \uxxxx, lower-case hex, as JSON.stringify writes a control character or a lone surrogate.
    fn unit_escape(&mut self, u: u16) {
        const HEX: &[u8; 16] = b"0123456789abcdef";
        self.text("\\u");
        for shift in [12, 8, 4, 0] {
            self.byte(HEX[((u >> shift) & 15) as usize]);
        }
    }

    /// Text as a JSON string's characters: as it is when nothing in it is escaped, else character by character.
    fn str_body(&mut self, s: &str) {
        if s.bytes().all(|b| b >= 0x20 && b != b'"' && b != b'\\') {
            self.text(s);
        } else {
            for c in s.chars() {
                self.escape_char(c);
            }
        }
    }

    /// A name, quoted: the text of a flat name or of a string value (its characters escaped as above), a UTF-16 string's
    /// units (a lone surrogate escaped as \udxxx), and nothing else (an empty name).
    fn name(&mut self, n: Name) {
        self.byte(b'"');
        match n {
            Name::Text(s) => self.str_body(s),
            Name::Val(Value::Str(s)) => self.str_body(s),
            Name::Val(Value::Str16(u)) => {
                for r in char::decode_utf16(u.iter().copied()) {
                    match r {
                        Ok(c) => self.escape_char(c),
                        Err(e) => self.unit_escape(e.unpaired_surrogate()),
                    }
                }
            }
            Name::Val(_) => {}
        }
        self.byte(b'"');
    }
}

/// A name's text's length in bytes (UTF-8, or two a unit of a UTF-16 one).
fn name_len(n: Name) -> usize {
    match n {
        Name::Text(s) => s.len(),
        Name::Val(Value::Str(s)) => s.len(),
        Name::Val(Value::Str16(u)) => u.len() * 2,
        Name::Val(_) => 0,
    }
}

/// The groups of the scene as the TypeScript's gatherGlb gives them (operation 5's input). A mesh whose numbers are not
/// whole triangles is handed back, as the TypeScript reads a short triangle with undefined corners.
fn groups_of(input: &Value) -> Result<Vec<Group<'_>>, String> {
    let mut out = Vec::new();
    for g in input.get("groups").as_arr().unwrap_or(&[]) {
        let mut meshes = Vec::new();
        for m in g.get("meshes").as_arr().unwrap_or(&[]) {
            let color = m.get("color").as_str().unwrap_or("");
            if !color.is_ascii() {
                return Err(to_typescript("a colour that is not ASCII"));
            }
            let tris: &[f32] = match m.get("triangles") {
                Value::F32s(t) => t,
                _ => return Err(to_typescript("the triangles are not a Float32Array")),
            };
            if tris.len() % 9 != 0 {
                return Err(to_typescript("the triangles are not whole triangles"));
            }
            meshes.push(Mesh { name: Name::Val(m.get("name")), color, opacity: m.get("opacity").as_f64().unwrap_or(f64::NAN), tris });
        }
        out.push(Group { name: Name::Val(g.get("name")), meshes, clouds: Vec::new() });
    }
    Ok(out)
}

/// The flat text's pieces, taken in order by their lengths in UTF-16 units (JavaScript's `.length`).
struct Pieces<'a> {
    text: &'a str,
    at: usize,
    ascii: bool,
}

impl<'a> Pieces<'a> {
    fn take(&mut self, units: usize) -> Result<&'a str, String> {
        let start = self.at;
        let end = if self.ascii {
            start.saturating_add(units)
        } else {
            let mut n = 0;
            let mut end = start;
            for c in self.text[start..].chars() {
                if n >= units {
                    break;
                }
                n += c.len_utf16();
                end += c.len_utf8();
            }
            if n != units {
                return Err(to_typescript("a name's length runs past the text or splits a character"));
            }
            end
        };
        if end > self.text.len() {
            return Err(to_typescript("a name's length runs past the text"));
        }
        self.at = end;
        Ok(&self.text[start..end])
    }
}

/// The numbers of operation 6's `counts`, read in order.
struct Counts<'a> {
    all: &'a [f64],
    at: usize,
}

impl Counts<'_> {
    fn number(&mut self) -> Result<f64, String> {
        let x = self.all.get(self.at).copied().ok_or_else(flat_bad)?;
        self.at += 1;
        Ok(x)
    }

    /// A count or a length: a whole number, at most u32's.
    fn count(&mut self) -> Result<usize, String> {
        let x = self.number()?;
        if x >= 0.0 && x <= u32::MAX as f64 && x.fract() == 0.0 {
            Ok(x as usize)
        } else {
            Err(flat_bad())
        }
    }
}

fn flat_bad() -> String {
    to_typescript("the flat scene does not add up")
}

/// The groups of operation 6's flat scene, [text, counts, triangles] (glbFlat in write.ts). `counts` (a Float64Array) is
/// the layer count, then for each layer its name's length and its mesh count, then for each of its meshes its name's
/// length, its colour's length, its number of floats and its opacity (lengths in UTF-16 units); `text` is each layer's
/// name followed by each of its meshes' name and colour; `triangles` the meshes' floats one after another, or a list of
/// each mesh's.
fn flat_groups(input: &Value) -> Result<Vec<Group<'_>>, String> {
    flat_groups_of(input, false)
}

/// The same with point clouds (operation 7, glbCloudsFlat in write.ts): each layer's counts also give its cloud count after
/// its mesh count, and after each mesh's counts come each cloud's name length, its origin, its point count and whether it
/// has colours; the text holds each cloud's name after the meshes'; the clouds' positions and colours are the lists at
/// inputs 3 and 4, one Float32Array and one Uint8Array a cloud.
fn flat_groups_of(input: &Value, with_clouds: bool) -> Result<Vec<Group<'_>>, String> {
    let text = input.at(0).as_str().ok_or_else(flat_bad)?;
    let all: &[f64] = match input.at(1) {
        Value::F64s(c) => c,
        _ => return Err(flat_bad()),
    };
    // every mesh's floats in one Float32Array, or (a scene of big meshes, which glbFlat does not copy) one each
    let (floats, each): (&[f32], Option<&[Value]>) = match input.at(2) {
        Value::F32s(t) => (t, None),
        Value::Arr(list) => (&[], Some(list)),
        _ => return Err(flat_bad()),
    };
    let (cloud_xyz, cloud_rgb): (&[Value], &[Value]) = match (with_clouds, input.at(3), input.at(4)) {
        (false, _, _) => (&[], &[]),
        (true, Value::Arr(x), Value::Arr(r)) => (x, r),
        _ => return Err(flat_bad()),
    };
    let mut mesh = 0;
    let mut cloud = 0;
    let mut pieces = Pieces { text, at: 0, ascii: text.is_ascii() };
    let mut c = Counts { all, at: 0 };
    let layers = c.count()?;
    let mut out = Vec::new();
    let mut at = 0usize;
    for _ in 0..layers {
        let name = pieces.take(c.count()?)?;
        let n = c.count()?;
        let nc = if with_clouds { c.count()? } else { 0 };
        let mut meshes = Vec::new();
        for _ in 0..n {
            let name = pieces.take(c.count()?)?;
            let color = pieces.take(c.count()?)?;
            let len = c.count()?;
            let opacity = c.number()?;
            if !color.is_ascii() {
                return Err(to_typescript("a colour that is not ASCII"));
            }
            if len % 9 != 0 {
                return Err(to_typescript("the triangles are not whole triangles"));
            }
            let tris = match each {
                None => floats.get(at..at + len).ok_or_else(flat_bad)?,
                Some(list) => match list.get(mesh) {
                    Some(Value::F32s(t)) if t.len() == len => t.as_slice(),
                    _ => return Err(flat_bad()),
                },
            };
            at += len;
            mesh += 1;
            meshes.push(Mesh { name: Name::Text(name), color, opacity, tris });
        }
        let mut clouds = Vec::new();
        for _ in 0..nc {
            let name = pieces.take(c.count()?)?;
            let origin = [c.number()?, c.number()?, c.number()?];
            let points = c.count()?;
            let has = c.count()?;
            let xyz = match cloud_xyz.get(cloud) {
                Some(Value::F32s(t)) if t.len() == 3 * points => t.as_slice(),
                _ => return Err(flat_bad()),
            };
            let rgb = match (has, cloud_rgb.get(cloud)) {
                (0, _) => None,
                (1, Some(Value::Bytes(b))) if b.len() == 3 * points => Some(b.as_slice()),
                _ => return Err(flat_bad()),
            };
            cloud += 1;
            clouds.push(Cloud { name: Name::Text(name), origin, xyz, rgb });
        }
        out.push(Group { name: Name::Text(name), meshes, clouds });
    }
    if each.map_or(at != floats.len(), |list| mesh != list.len()) || c.at != all.len() || pieces.at != text.len() || cloud != cloud_xyz.len() {
        return Err(flat_bad());
    }
    Ok(out)
}

/// Operation 5: the binary glTF of a scene as gatherGlb gives it (the TypeScript's glbBytes).
pub fn write_glb(input: &Value) -> Result<Value, String> {
    let groups = groups_of(input)?;
    write_scene(&groups)
}

/// Operation 6: the same of the scene flat (glbFlat).
pub fn write_glb_flat(input: &Value) -> Result<Value, String> {
    let groups = flat_groups(input)?;
    write_scene(&groups)
}

/// Operation 7: the scene flat with its point clouds (glbCloudsFlat in write.ts).
pub fn write_glb_clouds(input: &Value) -> Result<Value, String> {
    let groups = flat_groups_of(input, true)?;
    write_scene(&groups)
}

/// Appends a float array's bytes, as little-endian 32-bit floats, to the binary chunk.
fn push_floats(bin: &mut Vec<u8>, v: &[f32]) {
    if let Some(b) = rodeo_format::wasm::le_bytes(v) {
        bin.extend_from_slice(b);
        return;
    }
    for x in v {
        bin.extend_from_slice(&x.to_le_bytes());
    }
}

/// One item of the scene, in the order glbBytes makes them: a mesh, or a point cloud.
enum Rec {
    Mesh(MeshRec),
    Cloud(CloudRec),
}

/// A point cloud's record: its points, its bounds (of its positions), and whether it has colours.
struct CloudRec {
    count: usize,
    bounds: ([f64; 3], [f64; 3]),
    colours: bool,
}

/// glbBytes's LINEAR_U16: each sRGB byte as linear light in 16 bits (Math.round of the linear value times 65535).
fn linear_u16_table() -> [u16; 256] {
    core::array::from_fn(|i| js::round(linear(i as f64 / 255.0) * 65535.0) as u16)
}

/// positionsOf for a cloud's points, into `pos` (cleared first): metres, z up, each as the float32 it is stored as, and
/// the bounds of those values. None when a position is NaN: the TypeScript writes it (a NaN's bits are the engine's).
fn cloud_positions(xyz: &[f32], pos: &mut Vec<f32>) -> Option<([f64; 3], [f64; 3])> {
    pos.clear();
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for p in xyz.chunks_exact(3) {
        if p.iter().any(|x| x.is_nan()) {
            return None;
        }
        let v = [(p[0] as f64 * M_PER_MM) as f32, (p[2] as f64 * M_PER_MM) as f32, ((-(p[1] as f64)) * M_PER_MM) as f32];
        for k in 0..3 {
            let x = v[k] as f64;
            if x < min[k] {
                min[k] = x;
            }
            if x > max[k] {
                max[k] = x;
            }
        }
        pos.extend_from_slice(&v);
    }
    Some((min, max))
}

/// A cloud's colours as glbBytes writes them: four 16-bit numbers a point (each byte's linear light, then 65535), little
/// endian, into `out` (cleared first).
fn cloud_colours(rgb: &[u8], table: &[u16; 256], out: &mut Vec<u8>) {
    out.clear();
    for c in rgb.chunks_exact(3) {
        for &b in c {
            out.extend_from_slice(&table[b as usize].to_le_bytes());
        }
        out.extend_from_slice(&65535u16.to_le_bytes());
    }
}

/// The binary glTF of a scene's groups (the TypeScript's glbBytes), as the operation's answer. Each layer's meshes come
/// first, then its point clouds; each item is one buffer view or two and as many accessors, in the order its bytes go
/// into the binary chunk.
fn write_scene(groups: &[Group]) -> Result<Value, String> {
    let all = || groups.iter().flat_map(|g| g.meshes.iter());
    let mesh_count = all().count();
    let cloud_count: usize = groups.iter().map(|g| g.clouds.len()).sum();
    // the binary chunk, and the buffers each mesh's corners and normals (and each cloud's positions and colours) are
    // computed in, sized up front: a corner and a normal a float each, a cloud's position three floats and its colours
    // four 16-bit numbers
    let numbers: usize = all().map(|m| m.tris.len()).sum();
    let largest = all().map(|m| m.tris.len()).max().unwrap_or(0);
    let clouds = || groups.iter().flat_map(|g| g.clouds.iter());
    let points: usize = clouds().map(|c| c.xyz.len() / 3).sum();
    let largest_cloud = clouds().map(|c| c.xyz.len() / 3).max().unwrap_or(0);
    // the JSON's length at most (a mesh's part of it is some 400 bytes and twelve numbers of up to 24; a name's character
    // at most six bytes escaped), which the binary chunk's buffer leaves room for (answer)
    let name_bytes: usize = groups.iter().map(|g| name_len(g.name) + g.meshes.iter().map(|m| name_len(m.name)).sum::<usize>() + g.clouds.iter().map(|c| name_len(c.name)).sum::<usize>()).sum();
    let json_room = HEAD + 1024 + groups.len() * 64 + (mesh_count + cloud_count) * 1024 + all().map(|m| m.color.len()).sum::<usize>() * 4 + name_bytes * 6 + 16;
    let mut bin: Vec<u8> = Vec::with_capacity(numbers * 8 + points * 20 + json_room);
    let mut pos: Vec<f32> = Vec::with_capacity(largest.max(3 * largest_cloud));
    let mut nrm: Vec<f32> = Vec::with_capacity(largest);
    let mut col: Vec<u8> = Vec::with_capacity(8 * largest_cloud);
    let table = linear_u16_table();
    let mut materials: Vec<Material> = Vec::new();
    let mut material_of: HashMap<(&str, u64), usize, BuildHasherDefault<Mul>> = HashMap::default();
    // the last mesh's material key: meshes of one colour mostly come together
    let mut last: Option<((&str, u64), usize)> = None;
    let mut recs: Vec<Rec> = Vec::with_capacity(mesh_count + cloud_count);
    // materials are numbered as their first mesh is reached, layer by layer
    for g in groups {
        for m in &g.meshes {
            let k = (m.color, num_key(m.opacity));
            let material = match last {
                Some((lk, at)) if lk == k => at,
                _ => {
                    let at = match material_of.get(&k) {
                        Some(&at) => at,
                        None => {
                            let [r, g, b] = linear_rgb(m.color);
                            let factor = [r, g, b, m.opacity];
                            let white = factor.iter().all(|&c| c == 1.0);
                            materials.push(Material { factor: if white { None } else { Some(factor) }, blend: m.opacity < 1.0 });
                            material_of.insert(k, materials.len() - 1);
                            materials.len() - 1
                        }
                    };
                    last = Some((k, at));
                    at
                }
            };
            let Some(bounds) = mesh_floats(m.tris, &mut pos, &mut nrm) else {
                return Err(to_typescript("a NaN corner: the sign of a NaN is the engine's, so the TypeScript writes it"));
            };
            recs.push(Rec::Mesh(MeshRec { material, count: pos.len() / 3, bounds }));
            push_floats(&mut bin, &pos);
            push_floats(&mut bin, &nrm);
        }
        for c in &g.clouds {
            let Some(bounds) = cloud_positions(c.xyz, &mut pos) else {
                return Err(to_typescript("a NaN position in a point cloud: the sign of a NaN is the engine's, so the TypeScript writes it"));
            };
            let colours = match c.rgb {
                Some(rgb) => {
                    cloud_colours(rgb, &table, &mut col);
                    true
                }
                None => false,
            };
            recs.push(Rec::Cloud(CloudRec { count: pos.len() / 3, bounds, colours }));
            push_floats(&mut bin, &pos);
            if colours {
                bin.extend_from_slice(&col);
            }
        }
    }
    // each item's first buffer view and accessor (the same numbers: a mesh takes two of each, a cloud one or two)
    let mut firsts = Vec::with_capacity(recs.len());
    let mut next = 0usize;
    for r in &recs {
        firsts.push(next);
        next += match r {
            Rec::Mesh(_) => 2,
            Rec::Cloud(c) => 1 + c.colours as usize,
        };
    }

    // the JSON, in the key order JSON.stringify gives the TypeScript's object, after the room for the headers
    let mut j = Json { out: Vec::with_capacity(HEAD + 256 + groups.len() * 48 + (mesh_count + cloud_count) * 420 + materials.len() * 120 + 16), scratch: String::with_capacity(32) };
    j.out.resize(HEAD, 0);
    j.text("{\"asset\":{\"version\":\"2.0\",\"generator\":\"@rodeo.build/gltf\"},\"scenes\":[");
    if groups.is_empty() {
        j.text("{}");
    } else {
        // each layer's node, numbered before its items' nodes
        j.text("{\"nodes\":[");
        let mut node = 0;
        for (i, g) in groups.iter().enumerate() {
            if i > 0 {
                j.byte(b',');
            }
            j.uint(node);
            node += 1 + g.meshes.len() + g.clouds.len();
        }
        j.text("]}");
    }
    j.text("],\"scene\":0");
    if !groups.is_empty() {
        j.text(",\"nodes\":[");
        let mut node = 0;
        let mut item = 0;
        for (i, g) in groups.iter().enumerate() {
            if i > 0 {
                j.byte(b',');
            }
            let items = g.meshes.len() + g.clouds.len();
            j.text("{\"name\":");
            j.name(g.name);
            j.text(",\"children\":[");
            for c in 0..items {
                if c > 0 {
                    j.byte(b',');
                }
                j.uint(node + 1 + c);
            }
            j.text("]}");
            for m in &g.meshes {
                j.text(",{\"name\":");
                j.name(m.name);
                j.text(",\"mesh\":");
                j.uint(item);
                j.byte(b'}');
                item += 1;
            }
            for c in &g.clouds {
                j.text(",{\"name\":");
                j.name(c.name);
                j.text(",\"mesh\":");
                j.uint(item);
                // the cloud's node is placed at its origin: metres, y up
                j.text(",\"translation\":[");
                j.nums(&[c.origin[0] * M_PER_MM, c.origin[2] * M_PER_MM, -c.origin[1] * M_PER_MM]);
                j.text("]}");
                item += 1;
            }
            node += 1 + items;
        }
        j.byte(b']');
    }
    if !recs.is_empty() {
        // buffer views: a mesh's corners then normals, a cloud's positions then colours, one after another in the chunk
        j.text(",\"bufferViews\":[");
        let mut offset = 0;
        let mut first = true;
        let view = |j: &mut Json, length: usize, stride: usize, first: &mut bool, offset: &mut usize| {
            if !*first {
                j.byte(b',');
            }
            *first = false;
            j.text("{\"buffer\":0,\"byteOffset\":");
            j.uint(*offset);
            j.text(",\"byteLength\":");
            j.uint(length);
            j.text(",\"target\":34962,\"byteStride\":");
            j.uint(stride);
            j.byte(b'}');
            *offset += length;
        };
        for r in &recs {
            match r {
                Rec::Mesh(m) => {
                    let length = m.count * 12;
                    view(&mut j, length, 12, &mut first, &mut offset);
                    view(&mut j, length, 12, &mut first, &mut offset);
                }
                Rec::Cloud(c) => {
                    view(&mut j, c.count * 12, 12, &mut first, &mut offset);
                    if c.colours {
                        view(&mut j, c.count * 8, 8, &mut first, &mut offset);
                    }
                }
            }
        }
        j.text("],\"buffers\":[{\"byteLength\":");
        j.uint(bin.len());
        j.text("}],\"accessors\":[");
        let mut first = true;
        for (r, &at) in recs.iter().zip(&firsts) {
            match r {
                Rec::Mesh(m) => {
                    for (v, (min, max)) in m.bounds.iter().enumerate() {
                        if !first {
                            j.byte(b',');
                        }
                        first = false;
                        accessor_vec3(&mut j, at + v, m.count, min, max);
                    }
                }
                Rec::Cloud(c) => {
                    if !first {
                        j.byte(b',');
                    }
                    first = false;
                    accessor_vec3(&mut j, at, c.count, &c.bounds.0, &c.bounds.1);
                    if c.colours {
                        j.text(",{\"bufferView\":");
                        j.uint(at + 1);
                        j.text(",\"componentType\":5123,\"normalized\":true,\"count\":");
                        j.uint(c.count);
                        j.text(",\"type\":\"VEC4\"}");
                    }
                }
            }
        }
        if !materials.is_empty() {
            j.text("],\"materials\":[");
            for (i, m) in materials.iter().enumerate() {
                if i > 0 {
                    j.byte(b',');
                }
                j.text("{\"pbrMetallicRoughness\":{");
                if let Some(f) = m.factor {
                    j.text("\"baseColorFactor\":[");
                    j.nums(&f);
                    j.text("],");
                }
                j.text("\"metallicFactor\":0,\"roughnessFactor\":0.8}");
                if m.blend {
                    j.text(",\"alphaMode\":\"BLEND\"");
                }
                j.text(",\"doubleSided\":true}");
            }
            j.text("],\"meshes\":[");
        } else {
            j.text("],\"meshes\":[");
        }
        for (i, (r, &at)) in recs.iter().zip(&firsts).enumerate() {
            if i > 0 {
                j.byte(b',');
            }
            match r {
                Rec::Mesh(m) => {
                    j.text("{\"primitives\":[{\"mode\":4,\"attributes\":{\"POSITION\":");
                    j.uint(at);
                    j.text(",\"NORMAL\":");
                    j.uint(at + 1);
                    j.text("},\"material\":");
                    j.uint(m.material);
                    j.text("}]}");
                }
                Rec::Cloud(c) => {
                    j.text("{\"primitives\":[{\"mode\":0,\"attributes\":{\"POSITION\":");
                    j.uint(at);
                    if c.colours {
                        j.text(",\"COLOR_0\":");
                        j.uint(at + 1);
                    }
                    j.text("}}]}");
                }
            }
        }
        j.byte(b']');
    }
    j.byte(b'}');
    Ok(answer(j.out, bin))
}

/// A VEC3 float accessor's JSON, over buffer view `view`: its count, its bounds (max, then min).
fn accessor_vec3(j: &mut Json, view: usize, count: usize, min: &[f64; 3], max: &[f64; 3]) {
    j.text("{\"bufferView\":");
    j.uint(view);
    j.text(",\"componentType\":5126,\"count\":");
    j.uint(count);
    j.byte(b',');
    j.max_min(min, max);
    j.text(",\"type\":\"VEC3\"}");
}

/// The GLB container: the JSON written after HEAD bytes of `out`, its header, the JSON chunk padded with spaces and the
/// binary chunk `bin` padded with zeros, to 4 bytes; in the module, the answer's own bytes (a Uint8Array of the file, as
/// value.rs writes one), elsewhere the file as a Bytes value. The binary chunk, the bulk of a big file, is moved up within
/// its own buffer (made with room for the JSON) and the rest put before it, rather than copied after the JSON into memory
/// of its own: a fresh instance's first call pays for every page of memory it first writes.
fn answer(mut out: Vec<u8>, mut bin: Vec<u8>) -> Value {
    let text = out.len() - HEAD;
    let json_length = (text + 3) & !3;
    let bin_padded = (bin.len() + 3) & !3;
    let total = 12 + 8 + json_length + if !bin.is_empty() { 8 + bin_padded } else { 0 };
    out.resize(HEAD + json_length, 0x20);
    let mut head = [0u8; HEAD];
    head[0] = 8;
    head[1..5].copy_from_slice(&(total as u32).to_le_bytes());
    head[5..9].copy_from_slice(&0x46546c67u32.to_le_bytes());
    head[9..13].copy_from_slice(&2u32.to_le_bytes());
    head[13..17].copy_from_slice(&(total as u32).to_le_bytes());
    head[17..21].copy_from_slice(&(json_length as u32).to_le_bytes());
    head[21..25].copy_from_slice(&0x4e4f534au32.to_le_bytes());
    out[..HEAD].copy_from_slice(&head);
    if !bin.is_empty() {
        out.extend_from_slice(&(bin_padded as u32).to_le_bytes());
        out.extend_from_slice(&0x004e4942u32.to_le_bytes());
        let (front, n) = (out.len(), bin.len());
        bin.resize(front + n, 0);
        bin.copy_within(0..n, front);
        bin[..front].copy_from_slice(&out);
        bin.resize(ANSWER_HEAD + total, 0);
        out = bin;
    }
    if cfg!(target_arch = "wasm32") {
        rodeo_format::wasm::encoded(out)
    } else {
        out.drain(..ANSWER_HEAD);
        Value::Bytes(out)
    }
}
