//! The MagicaVoxel reader (../../src/read.ts) step for step: the same model, keys in the same order, the same error
//! messages, to the bit. Where read.ts leans on JavaScript it does what JavaScript does: a DataView read past the end
//! throws, a Map keeps insertion order and keys -0 as 0 and NaN as NaN, and a subarray with a negative end counts from
//! the end. An XYZI chunk gives only the voxels it holds, so no byte read is past the file.

use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

const SHIFT: f64 = 32768.0;
const STRIDE: f64 = 65536.0;
const IDENT: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

/// the spec's default palette: 0xAABBGGRR per colour index, index 0 unused
const DEFAULT_PALETTE: [u32; 256] = [
  0x00000000, 0xffffffff, 0xffccffff, 0xff99ffff, 0xff66ffff, 0xff33ffff, 0xff00ffff, 0xffffccff,
  0xffccccff, 0xff99ccff, 0xff66ccff, 0xff33ccff, 0xff00ccff, 0xffff99ff, 0xffcc99ff, 0xff9999ff,
  0xff6699ff, 0xff3399ff, 0xff0099ff, 0xffff66ff, 0xffcc66ff, 0xff9966ff, 0xff6666ff, 0xff3366ff,
  0xff0066ff, 0xffff33ff, 0xffcc33ff, 0xff9933ff, 0xff6633ff, 0xff3333ff, 0xff0033ff, 0xffff00ff,
  0xffcc00ff, 0xff9900ff, 0xff6600ff, 0xff3300ff, 0xff0000ff, 0xffffffcc, 0xffccffcc, 0xff99ffcc,
  0xff66ffcc, 0xff33ffcc, 0xff00ffcc, 0xffffcccc, 0xffcccccc, 0xff99cccc, 0xff66cccc, 0xff33cccc,
  0xff00cccc, 0xffff99cc, 0xffcc99cc, 0xff9999cc, 0xff6699cc, 0xff3399cc, 0xff0099cc, 0xffff66cc,
  0xffcc66cc, 0xff9966cc, 0xff6666cc, 0xff3366cc, 0xff0066cc, 0xffff33cc, 0xffcc33cc, 0xff9933cc,
  0xff6633cc, 0xff3333cc, 0xff0033cc, 0xffff00cc, 0xffcc00cc, 0xff9900cc, 0xff6600cc, 0xff3300cc,
  0xff0000cc, 0xffffff99, 0xffccff99, 0xff99ff99, 0xff66ff99, 0xff33ff99, 0xff00ff99, 0xffffcc99,
  0xffcccc99, 0xff99cc99, 0xff66cc99, 0xff33cc99, 0xff00cc99, 0xffff9999, 0xffcc9999, 0xff999999,
  0xff669999, 0xff339999, 0xff009999, 0xffff6699, 0xffcc6699, 0xff996699, 0xff666699, 0xff336699,
  0xff006699, 0xffff3399, 0xffcc3399, 0xff993399, 0xff663399, 0xff333399, 0xff003399, 0xffff0099,
  0xffcc0099, 0xff990099, 0xff660099, 0xff330099, 0xff000099, 0xffffff66, 0xffccff66, 0xff99ff66,
  0xff66ff66, 0xff33ff66, 0xff00ff66, 0xffffcc66, 0xffcccc66, 0xff99cc66, 0xff66cc66, 0xff33cc66,
  0xff00cc66, 0xffff9966, 0xffcc9966, 0xff999966, 0xff669966, 0xff339966, 0xff009966, 0xffff6666,
  0xffcc6666, 0xff996666, 0xff666666, 0xff336666, 0xff006666, 0xffff3366, 0xffcc3366, 0xff993366,
  0xff663366, 0xff333366, 0xff003366, 0xffff0066, 0xffcc0066, 0xff990066, 0xff660066, 0xff330066,
  0xff000066, 0xffffff33, 0xffccff33, 0xff99ff33, 0xff66ff33, 0xff33ff33, 0xff00ff33, 0xffffcc33,
  0xffcccc33, 0xff99cc33, 0xff66cc33, 0xff33cc33, 0xff00cc33, 0xffff9933, 0xffcc9933, 0xff999933,
  0xff669933, 0xff339933, 0xff009933, 0xffff6633, 0xffcc6633, 0xff996633, 0xff666633, 0xff336633,
  0xff006633, 0xffff3333, 0xffcc3333, 0xff993333, 0xff663333, 0xff333333, 0xff003333, 0xffff0033,
  0xffcc0033, 0xff990033, 0xff660033, 0xff330033, 0xff000033, 0xffffff00, 0xffccff00, 0xff99ff00,
  0xff66ff00, 0xff33ff00, 0xff00ff00, 0xffffcc00, 0xffcccc00, 0xff99cc00, 0xff66cc00, 0xff33cc00,
  0xff00cc00, 0xffff9900, 0xffcc9900, 0xff999900, 0xff669900, 0xff339900, 0xff009900, 0xffff6600,
  0xffcc6600, 0xff996600, 0xff666600, 0xff336600, 0xff006600, 0xffff3300, 0xffcc3300, 0xff993300,
  0xff663300, 0xff333300, 0xff003300, 0xffff0000, 0xffcc0000, 0xff990000, 0xff660000, 0xff330000,
  0xff0000ee, 0xff0000dd, 0xff0000bb, 0xff0000aa, 0xff000088, 0xff000077, 0xff000055, 0xff000044,
  0xff000022, 0xff000011, 0xff00ee00, 0xff00dd00, 0xff00bb00, 0xff00aa00, 0xff008800, 0xff007700,
  0xff005500, 0xff004400, 0xff002200, 0xff001100, 0xffee0000, 0xffdd0000, 0xffbb0000, 0xffaa0000,
  0xff880000, 0xff770000, 0xff550000, 0xff440000, 0xff220000, 0xff110000, 0xffeeeeee, 0xffdddddd,
  0xffbbbbbb, 0xffaaaaaa, 0xff888888, 0xff777777, 0xff555555, 0xff444444, 0xff222222, 0xff111111,
];

// ---- keys --------------------------------------------------------------------------------------------------------

/// A fast hash for the integer keys below (no crates): splitmix64 on each word written.
#[derive(Default)]
pub struct Mix(u64);

impl Hasher for Mix {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(b as u64);
        }
    }
    fn write_u8(&mut self, i: u8) {
        self.write_u64(i as u64);
    }
    fn write_u64(&mut self, i: u64) {
        let mut z = (self.0 ^ i).wrapping_add(0x9e37_79b9_7f4a_7c15);
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        self.0 = z ^ (z >> 31);
    }
}

type Fast<K, V> = HashMap<K, V, BuildHasherDefault<Mix>>;
type FastSet<K> = HashSet<K, BuildHasherDefault<Mix>>;

/// A Map or Set key's identity: SameValueZero, so -0 is 0 and every NaN is the same key.
fn kb(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        f64::NAN.to_bits()
    } else {
        x.to_bits()
    }
}

/// cellKey: the voxel cell's number, as read.ts computes it (the float arithmetic, in the same order).
fn cell_key(x: f64, y: f64, z: f64) -> f64 {
    ((x + SHIFT) * STRIDE + (y + SHIFT)) * STRIDE + (z + SHIFT)
}

/// cellOf: the cell's coordinates back from its key.
fn cell_of(k: f64) -> [f64; 3] {
    let z = js::rem(k, STRIDE) - SHIFT;
    let y = js::rem((k / STRIDE).floor(), STRIDE) - SHIFT;
    let x = (k / (STRIDE * STRIDE)).floor() - SHIFT;
    [x, y, z]
}

/// A Map from cell keys to colours, in insertion order (a set of an existing key keeps its place).
#[derive(Default)]
struct Cells {
    keys: Vec<f64>,
    vals: Vec<f64>,
    at: Fast<u64, usize>,
}

impl Cells {
    fn set(&mut self, key: f64, val: f64) {
        let key = if key == 0.0 { 0.0 } else { key };
        match self.at.get(&kb(key)) {
            Some(&i) => self.vals[i] = val,
            None => {
                self.at.insert(kb(key), self.keys.len());
                self.keys.push(key);
                self.vals.push(val);
            }
        }
    }
    fn has(&self, key: f64) -> bool {
        self.at.contains_key(&kb(key))
    }
    fn clear(&mut self) {
        self.keys.clear();
        self.vals.clear();
        self.at.clear();
    }
}

// ---- the file -----------------------------------------------------------------------------------------------------

/// A DataView over the whole file: a read outside it throws, as read.ts's does.
struct Dv<'a>(&'a [u8]);

impl Dv<'_> {
    fn i32_at(&self, pos: i64) -> Result<i32, String> {
        if pos < 0 || pos + 4 > self.0.len() as i64 {
            return Err("Offset is outside the bounds of the DataView".into());
        }
        let p = pos as usize;
        Ok(i32::from_le_bytes([self.0[p], self.0[p + 1], self.0[p + 2], self.0[p + 3]]))
    }
}

/// p.v: an int32 read at the cursor, which moves on by 4
fn rd_i32(dv: &Dv, pos: &mut i64) -> Result<i32, String> {
    let v = dv.i32_at(*pos)?;
    *pos += 4;
    Ok(v)
}

/// JavaScript's relative index for subarray: a negative one counts from the end, and both are clamped.
fn rel(i: i64, len: i64) -> i64 {
    if i < 0 {
        (len + i).max(0)
    } else {
        i.min(len)
    }
}

/// str(p): a length, then that many bytes read as UTF-8 (a TextDecoder's, so lossy and BOM-stripped).
fn rd_str(dv: &Dv, pos: &mut i64) -> Result<String, String> {
    let n = rd_i32(dv, pos)? as i64;
    let len = dv.0.len() as i64;
    let (a, b) = (rel(*pos, len), rel(*pos + n, len));
    let text = if b > a { js::decode_utf8(&dv.0[a as usize..b as usize]) } else { String::new() };
    *pos += n;
    Ok(text)
}

/// dict(p): the pairs in order; a key set twice keeps its place and its last value (a Map).
fn rd_dict(dv: &Dv, pos: &mut i64) -> Result<Vec<(String, String)>, String> {
    let n = rd_i32(dv, pos)? as i64;
    let mut out = Vec::new();
    let mut i = 0;
    while i < n {
        let k = rd_str(dv, pos)?;
        let v = rd_str(dv, pos)?;
        out.push((k, v));
        i += 1;
    }
    Ok(out)
}

/// map.get(key): the value last set for the key
fn dget<'a>(d: &'a [(String, String)], key: &str) -> Option<&'a str> {
    d.iter().rev().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

struct Chunk {
    id: [u8; 4],
    start: i64,
    /// the end of the chunk's own content (its children come after it)
    end: i64,
    children: Vec<Chunk>,
}

/// chunksIn(start, end): every chunk in the range, with its children read as well (so a bad child fails the file)
fn chunks_in(dv: &Dv, start: i64, end: i64) -> Result<Vec<Chunk>, String> {
    let b = dv.0;
    let mut out = Vec::new();
    let mut p = start;
    while p + 12 <= end {
        let p_us = p as usize;
        let id = [b[p_us], b[p_us + 1], b[p_us + 2], b[p_us + 3]];
        let n = dv.i32_at(p + 4)? as i64;
        let m = dv.i32_at(p + 8)? as i64;
        let cs = p + 12;
        let ce = cs + n;
        if n < 0 || m < 0 || ce + m > end {
            return Err(format!("the {} chunk runs past the end of the file", js::latin1(&id)));
        }
        let children = if m != 0 { chunks_in(dv, ce, ce + m)? } else { Vec::new() };
        out.push(Chunk { id, start: cs, end: ce, children });
        p = ce + m;
    }
    Ok(out)
}

// ---- the scene graph ----------------------------------------------------------------------------------------------

/// a packed rotation byte (the spec's ROTATION type): the row-major matrix with one signed 1 per row. The TypeScript
/// writes into an array of nine that grows to ten on a write at 9, which the product never reads, so a write past
/// the nine is dropped here.
fn rotation(r: f64) -> [f64; 9] {
    let mut m = [0.0f64; 9];
    let r32 = js::to_int32(r);
    let r0 = r32 & 3;
    let r1 = (r32 >> 2) & 3;
    let r2 = 3 - r0 - r1;
    let s0 = if r32 & (1 << 4) != 0 { -1.0 } else { 1.0 };
    let s1 = if r32 & (1 << 5) != 0 { -1.0 } else { 1.0 };
    let s2 = if r32 & (1 << 6) != 0 { -1.0 } else { 1.0 };
    set9(&mut m, r0, s0);
    set9(&mut m, 3 + r1, s1);
    set9(&mut m, 6 + r2, s2);
    m
}

fn set9(m: &mut [f64; 9], i: i32, v: f64) {
    if (0..9).contains(&i) {
        m[i as usize] = v;
    }
}

fn mul_rot(a: &[f64; 9], b: &[f64; 9]) -> [f64; 9] {
    let mut out = [0.0f64; 9];
    for i in 0..3 {
        for j in 0..3 {
            let mut s = 0.0;
            for k in 0..3 {
                s += a[i * 3 + k] * b[k * 3 + j];
            }
            out[i * 3 + j] = s;
        }
    }
    out
}

#[derive(Clone)]
enum Kind {
    Trn { frame: Option<([f64; 9], [f64; 3])>, hidden: bool, layer: i32 },
    Grp,
    Shp(Vec<i32>),
}

#[derive(Clone)]
struct Node {
    children: Vec<i32>,
    kind: Kind,
}

/// a model's voxels: x, y, z and colour index as bytes, the voxels its XYZI chunk holds
struct Model {
    size: [f64; 3],
    voxels: Vec<[u8; 4]>,
}

/// place(m, A, t): each voxel's cell, turned by A and moved by t
fn place(cells: &mut Cells, m: &Model, a: &[f64; 9], t: [f64; 3]) {
    let cx = (m.size[0] / 2.0).floor();
    let cy = (m.size[1] / 2.0).floor();
    let cz = (m.size[2] / 2.0).floor();
    for v in &m.voxels {
        let x = v[0] as f64 - cx;
        let y = v[1] as f64 - cy;
        let z = v[2] as f64 - cz;
        let colour = v[3] as f64;
        let wx = js::round(a[0] * x + a[1] * y + a[2] * z + t[0]);
        let wy = js::round(a[3] * x + a[4] * y + a[5] * z + t[1]);
        let wz = js::round(a[6] * x + a[7] * y + a[8] * z + t[2]);
        cells.set(cell_key(wx, wy, wz), colour);
    }
}

/// Array.prototype.sort's comparator result as an Ordering: NaN counts as equal, as the sort gives it
fn ordering(r: f64) -> std::cmp::Ordering {
    if r < 0.0 {
        std::cmp::Ordering::Less
    } else if r > 0.0 {
        std::cmp::Ordering::Greater
    } else {
        std::cmp::Ordering::Equal
    }
}

/// the rows of greedy meshing for one plane: (u, v, w, h) rectangles, as read.ts merges them (or one unit square each)
fn rects_of(uv: &[(f64, f64)], merge: bool) -> Vec<(f64, f64, f64, f64)> {
    if !merge {
        return uv.iter().map(|&(u, v)| (u, v, 1.0, 1.0)).collect();
    }
    let mut has: FastSet<(u64, u64)> = FastSet::default();
    for &(u, v) in uv {
        has.insert((kb(u), kb(v)));
    }
    // read.ts: order.sort((p, q) => p[1] - q[1] || p[0] - q[0]), a stable sort
    let mut order = uv.to_vec();
    order.sort_by(|p, q| {
        let d = p.1 - q.1;
        ordering(if d == 0.0 || d.is_nan() { p.0 - q.0 } else { d })
    });
    let mut done: FastSet<(u64, u64)> = FastSet::default();
    let mut rects = Vec::new();
    for (u, v) in order {
        if done.contains(&(kb(u), kb(v))) {
            continue;
        }
        let mut w = 1.0;
        while has.contains(&(kb(u + w), kb(v))) && !done.contains(&(kb(u + w), kb(v))) {
            w += 1.0;
        }
        let row_ok = |vv: f64, w: f64, done: &FastSet<(u64, u64)>| -> bool {
            let mut i = 0.0;
            while i < w {
                let key = (kb(u + i), kb(vv));
                if !has.contains(&key) || done.contains(&key) {
                    return false;
                }
                i += 1.0;
            }
            true
        };
        let mut h = 1.0;
        while row_ok(v + h, w, &done) {
            h += 1.0;
        }
        let mut i = 0.0;
        while i < w {
            let mut j = 0.0;
            while j < h {
                done.insert((kb(u + i), kb(v + j)));
                j += 1.0;
            }
            i += 1.0;
        }
        rects.push((u, v, w, h));
    }
    rects
}

/// partFor's record: a colour's part (its faces are made by ../index.ts from the rectangles)
struct Part {
    c: f64,
    name: String,
    color: [f64; 3],
}

/// one plane of faces: a colour, an axis, a direction, a position, and the (b, d) cells on it
struct Plane {
    c: f64,
    a: usize,
    s: f64,
    k: f64,
    uv: Vec<(f64, f64)>,
}

/// palette[i] or DEFAULT_PALETTE[i] for an index read.ts looks up: undefined (0 here) when out of range
fn lookup(tab: &[u32], i: f64) -> u32 {
    if i >= 0.0 && i < tab.len() as f64 && i.fract() == 0.0 {
        tab[i as usize]
    } else {
        0
    }
}

/// the byte at q, or 0 past the file (read.ts's `bytes[q] | ...` gives 0 for an undefined byte)
fn byte_or_zero(b: &[u8], q: i64) -> u32 {
    if q >= 0 && (q as usize) < b.len() {
        b[q as usize] as u32
    } else {
        0
    }
}

struct Reader<'a> {
    name: &'a str,
    models: Vec<Model>,
    nodes: HashMap<i32, Node>,
    palette: Option<[u32; 256]>,
    /// skipped: the counts in the order their keys were first set
    skipped: Vec<(String, usize)>,
    looks: Vec<String>,
    hidden_layers: HashSet<i32>,
    pack_frames: i32,
    pending_size: Option<[f64; 3]>,
    placed: usize,
    cells: Cells,
    parts: Vec<Part>,
    part_at: Fast<u64, usize>,
}

impl<'a> Reader<'a> {
    fn count(&mut self, key: &str) {
        match self.skipped.iter_mut().find(|(k, _)| k == key) {
            Some(e) => e.1 += 1,
            None => self.skipped.push((key.to_string(), 1)),
        }
    }

    fn look(&mut self, what: String) {
        if !self.looks.contains(&what) {
            self.looks.push(what);
        }
    }

    /// one of the file's top-level MAIN children
    fn chunk(&mut self, dv: &Dv, c: &Chunk) -> Result<(), String> {
        let st = c.start;
        let bytes = dv.0;
        match &c.id {
            b"PACK" => self.pack_frames = dv.i32_at(st)?,
            b"SIZE" => {
                self.pending_size = Some([dv.i32_at(st)? as f64, dv.i32_at(st + 4)? as f64, dv.i32_at(st + 8)? as f64]);
            }
            b"XYZI" => {
                let size = self.pending_size.ok_or_else(|| "an XYZI chunk has no SIZE before it".to_string())?;
                // read.ts: Math.min(count, Math.floor((end - start - 4) / 4)), so only the voxels the chunk holds
                let count = dv.i32_at(st)? as i64;
                let held = (c.end - st - 4).div_euclid(4);
                let n = count.min(held);
                let mut voxels: Vec<[u8; 4]> = Vec::new();
                for i in 0..n.max(0) {
                    let q = (st + 4 + i * 4) as usize;
                    voxels.push([bytes[q], bytes[q + 1], bytes[q + 2], bytes[q + 3]]);
                }
                self.models.push(Model { size, voxels });
                self.pending_size = None;
            }
            b"RGBA" => {
                let mut pal = [0u32; 256];
                for (i, slot) in pal.iter_mut().enumerate() {
                    let q = st + (i as i64) * 4;
                    *slot = byte_or_zero(bytes, q) | (byte_or_zero(bytes, q + 1) << 8) | (byte_or_zero(bytes, q + 2) << 16) | (byte_or_zero(bytes, q + 3) << 24);
                }
                self.palette = Some(pal);
            }
            b"nTRN" => {
                let mut p = st;
                let id = rd_i32(dv, &mut p)?;
                let attrs = rd_dict(dv, &mut p)?;
                let child = rd_i32(dv, &mut p)?;
                rd_i32(dv, &mut p)?; // reserved
                let layer = rd_i32(dv, &mut p)?;
                let frames = rd_i32(dv, &mut p)? as i64;
                let mut frame = None;
                let mut f = 0i64;
                while f < frames {
                    let d = rd_dict(dv, &mut p)?;
                    if f == 0 {
                        let r = rotation(js::to_number(dget(&d, "_r").unwrap_or("4")));
                        let t = js::numbers(js::trim(dget(&d, "_t").unwrap_or("0 0 0")));
                        let at = |i: usize| t.get(i).copied().unwrap_or(0.0);
                        frame = Some((r, [at(0), at(1), at(2)]));
                    }
                    f += 1;
                }
                let hidden = dget(&attrs, "_hidden") == Some("1");
                self.nodes.insert(id, Node { children: vec![child], kind: Kind::Trn { frame, hidden, layer } });
            }
            b"nGRP" => {
                let mut p = st;
                let id = rd_i32(dv, &mut p)?;
                rd_dict(dv, &mut p)?;
                let n = rd_i32(dv, &mut p)? as i64;
                let mut kids = Vec::new();
                let mut i = 0i64;
                while i < n {
                    kids.push(rd_i32(dv, &mut p)?);
                    i += 1;
                }
                self.nodes.insert(id, Node { children: kids, kind: Kind::Grp });
            }
            b"nSHP" => {
                let mut p = st;
                let id = rd_i32(dv, &mut p)?;
                rd_dict(dv, &mut p)?;
                let n = rd_i32(dv, &mut p)? as i64;
                let mut ms = Vec::new();
                let mut i = 0i64;
                while i < n {
                    ms.push(rd_i32(dv, &mut p)?);
                    rd_dict(dv, &mut p)?;
                    i += 1;
                }
                self.nodes.insert(id, Node { children: Vec::new(), kind: Kind::Shp(ms) });
            }
            b"MATL" => {
                // a palette entry's material: only its colour is drawn, so the rest is named in the warnings
                let mut p = st;
                rd_i32(dv, &mut p)?;
                let d = rd_dict(dv, &mut p)?;
                let ty = dget(&d, "_type").unwrap_or("_diffuse");
                if ty != "_diffuse" {
                    let named = ty.strip_prefix('_').unwrap_or(ty).to_string();
                    self.look(named);
                }
            }
            b"MATT" => {
                // version 150's material: type 0 is diffuse, 1 metal, 2 glass, 3 emissive
                let ty = dv.i32_at(st + 4)?;
                if ty != 0 {
                    let names = ["diffuse", "metal", "glass", "emit"];
                    let named = if (0..4).contains(&ty) { names[ty as usize].to_string() } else { format!("type {ty}") };
                    self.look(named);
                }
            }
            b"LAYR" => {
                let mut p = st;
                let layer = rd_i32(dv, &mut p)?;
                let d = rd_dict(dv, &mut p)?;
                if dget(&d, "_hidden") == Some("1") {
                    self.hidden_layers.insert(layer);
                }
            }
            // MagicaVoxel's render settings, camera views, palette notes and palette order: not part of the model
            b"rOBJ" | b"rCAM" | b"NOTE" | b"IMAP" => {}
            _ => {
                let id = js::latin1(&c.id);
                let trimmed = js::trim(&id);
                let key = if trimmed.is_empty() { "unknown" } else { trimmed };
                self.count(&format!("{key} chunk"));
            }
        }
        Ok(())
    }

    /// walk(id, A, t, depth): the scene graph from a node, placing each shape's models
    fn walk(&mut self, id: i32, a: [f64; 9], t: [f64; 3], depth: u32) -> Result<(), String> {
        if depth > 64 {
            return Err("the MagicaVoxel scene graph nests too deep".into());
        }
        let Some(node) = self.nodes.get(&id).cloned() else {
            return Ok(());
        };
        match node.kind {
            Kind::Trn { frame, hidden, layer } => {
                if hidden || self.hidden_layers.contains(&layer) {
                    self.count("hidden object");
                    return Ok(());
                }
                let (r, lt) = match frame {
                    Some((r, lt)) => (r, lt),
                    None => (IDENT, [0.0; 3]),
                };
                let na = mul_rot(&a, &r);
                let nt = [
                    a[0] * lt[0] + a[1] * lt[1] + a[2] * lt[2] + t[0],
                    a[3] * lt[0] + a[4] * lt[1] + a[5] * lt[2] + t[1],
                    a[6] * lt[0] + a[7] * lt[1] + a[8] * lt[2] + t[2],
                ];
                for c in node.children {
                    self.walk(c, na, nt, depth + 1)?;
                }
            }
            Kind::Grp => {
                for c in node.children {
                    self.walk(c, a, t, depth + 1)?;
                }
            }
            Kind::Shp(ms) => {
                for mi in ms {
                    let idx = usize::try_from(mi).ok().filter(|&i| i < self.models.len());
                    let Some(idx) = idx else {
                        return Err(format!("a shape node places model {mi}, but the file has {}", self.models.len()));
                    };
                    place(&mut self.cells, &self.models[idx], &a, t);
                    self.placed += 1;
                }
            }
        }
        Ok(())
    }

    /// partFor(c): the part for a colour index, made when first asked for
    fn part_for(&mut self, c: f64) -> usize {
        let key = kb(c);
        if let Some(&i) = self.part_at.get(&key) {
            return i;
        }
        let rgba = match &self.palette {
            Some(p) => lookup(&p[..], c - 1.0),
            None => lookup(&DEFAULT_PALETTE[..], c),
        };
        let color = [
            ((rgba & 0xff) as f64) / 255.0,
            (((rgba >> 8) & 0xff) as f64) / 255.0,
            (((rgba >> 16) & 0xff) as f64) / 255.0,
        ];
        let i = self.parts.len();
        self.parts.push(Part { c, name: format!("{} colour {}", self.name, s(c)), color });
        self.part_at.insert(key, i);
        i
    }
}

/// readVox(bytes, name): the file's parts, a MeshModel as read.ts gives it (merge on, as read.ts's default)
pub fn read_vox(bytes: &[u8], name: &str) -> Result<Value, String> {
    read_vox_with(bytes, name, true)
}

/// readVox(bytes, name, undefined, merge): merge false gives each face its own unit square
pub fn read_vox_with(bytes: &[u8], name: &str, merge: bool) -> Result<Value, String> {
    if bytes.len() < 20 || bytes[..4] != *b"VOX " {
        return Err("not a MagicaVoxel file: it does not start VOX".into());
    }
    let dv = Dv(bytes);
    let version = dv.i32_at(4)?;
    if version != 150 && version != 200 {
        return Err(format!("MagicaVoxel version {version} is not read: 150 and 200"));
    }
    let len = bytes.len() as i64;
    let top = chunks_in(&dv, 8, len)?;
    let main = top.iter().find(|c| &c.id == b"MAIN").ok_or_else(|| "the MagicaVoxel file has no MAIN chunk".to_string())?;

    let mut r = Reader {
        name,
        models: Vec::new(),
        nodes: HashMap::new(),
        palette: None,
        skipped: Vec::new(),
        looks: Vec::new(),
        hidden_layers: HashSet::new(),
        pack_frames: 0,
        pending_size: None,
        placed: 0,
        cells: Cells::default(),
        parts: Vec::new(),
        part_at: Fast::default(),
    };
    for c in &main.children {
        r.chunk(&dv, c)?;
    }
    if r.models.is_empty() {
        return Err("the MagicaVoxel file has no voxel model".into());
    }

    // place the models: a scene graph from node 0, or each model at the origin
    if r.nodes.contains_key(&0) {
        r.walk(0, IDENT, [0.0, 0.0, 0.0], 0)?;
    }
    if !r.nodes.contains_key(&0) || r.placed == 0 {
        r.cells.clear();
        let n_place = if r.pack_frames != 0 { r.models.len().min(1) } else { r.models.len() };
        if r.pack_frames > 1 {
            r.count("animation frame");
        }
        // with no scene graph, each model stands on the ground (z 0) about its middle, as MagicaVoxel shows it
        for m in &r.models[..n_place] {
            let t = [0.0, 0.0, (m.size[2] / 2.0).floor()];
            place(&mut r.cells, m, &IDENT, t);
        }
    }

    // faces between a filled cell and an empty one, grouped by colour, direction and plane
    let mut planes: Vec<Plane> = Vec::new();
    let mut plane_at: Fast<(u64, usize, bool, u64), usize> = Fast::default();
    for idx in 0..r.cells.keys.len() {
        let key = r.cells.keys[idx];
        let c = r.cells.vals[idx];
        let at = cell_of(key);
        for a in 0..3usize {
            for s_sign in [1.0f64, -1.0] {
                let mut nb = at;
                nb[a] = at[a] + s_sign;
                if r.cells.has(cell_key(nb[0], nb[1], nb[2])) {
                    continue;
                }
                let b = (a + 1) % 3;
                let d = (a + 2) % 3;
                let k = if s_sign > 0.0 { at[a] + 1.0 } else { at[a] };
                let pk = (kb(c), a, s_sign < 0.0, kb(k));
                let pi = match plane_at.get(&pk) {
                    Some(&i) => i,
                    None => {
                        planes.push(Plane { c, a, s: s_sign, k, uv: Vec::new() });
                        plane_at.insert(pk, planes.len() - 1);
                        planes.len() - 1
                    }
                };
                planes[pi].uv.push((at[b], at[d]));
            }
        }
    }

    // the planes' rectangles, eight numbers each: the part's place in the output, the axis, the direction, the plane's
    // position, then the rectangle's corner and size. ../index.ts turns each into its two triangles, in this order,
    // so the faces of a big model are not carried across the WebAssembly boundary (a list of them is over 2 GB).
    let mut rows: Vec<f64> = Vec::new();
    for pl in &planes {
        let pi = r.part_for(pl.c);
        for (u, v, w, h) in rects_of(&pl.uv, merge) {
            rows.extend_from_slice(&[pi as f64, pl.a as f64, pl.s, pl.k, u, v, w, h]);
        }
    }

    // parts by colour index: each name ends in its colour index (a number), so the sort is by that number
    let mut order: Vec<usize> = (0..r.parts.len()).collect();
    order.sort_by(|&a, &b| ordering(r.parts[a].c - r.parts[b].c));
    if order.is_empty() {
        return Err("the MagicaVoxel file has no visible voxels".into());
    }
    let mut rank = vec![0usize; r.parts.len()];
    for (pos, &orig) in order.iter().enumerate() {
        rank[orig] = pos;
    }
    for row in rows.chunks_exact_mut(8) {
        row[0] = rank[row[0] as usize] as f64;
    }

    let mut skipped = Obj::new();
    for (k, n) in &r.skipped {
        skipped.put(k.clone(), *n);
    }
    let warnings = if r.looks.is_empty() {
        None
    } else {
        Some(vec![format!("{} materials are drawn as their plain colours", r.looks.join(", "))])
    };
    let out_parts: Vec<Value> = order
        .iter()
        .map(|&i| {
            let p = &r.parts[i];
            Value::from(
                Obj::new()
                    .set("name", p.name.as_str())
                    .set("color", Obj::new().set("r", p.color[0]).set("g", p.color[1]).set("b", p.color[2])),
            )
        })
        .collect();
    Ok(Obj::new()
        .set("parts", Value::Arr(out_parts))
        .set("rects", Value::F64s(rows))
        .set("skipped", skipped)
        .set("frame", Obj::new().set("mm", 1000.0).set("yUp", false))
        .set_opt("warnings", warnings)
        .into())
}
