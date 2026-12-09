//! @rodeo.build/pdf's ICC profile readers (../../src/pdfIcc.ts) in Rust. The readers give colour functions, which can't
//! cross into JavaScript, and those are called once per pixel: so the Rust does what is expensive and exact, the
//! profile's parse (its tag directory, its tone curves, the matrices and the lut tables, as plain numbers), and
//! pdfIcc.ts builds the same functions from that plan, with the same arithmetic. labToSrgbFrom is the whole of its
//! work and is done here. Every reader gives the same plan (or null, where the TypeScript gives null) to the bit.

use rodeo_format::{js, Obj, Value};

// ---- the bytes, read as a DataView reads them (big-endian), and as a subarray slices them -------------------------

fn get_u8(b: &[u8], at: u64) -> Option<u8> {
    b.get(usize::try_from(at).ok()?).copied()
}

fn get_u16(b: &[u8], at: u64) -> Option<u16> {
    let at = usize::try_from(at).ok()?;
    Some(u16::from_be_bytes([*b.get(at)?, *b.get(at + 1)?]))
}

fn get_u32(b: &[u8], at: u64) -> Option<u32> {
    let at = usize::try_from(at).ok()?;
    if at + 4 > b.len() {
        return None;
    }
    Some(u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]))
}

fn get_i32(b: &[u8], at: u64) -> Option<i32> {
    get_u32(b, at).map(|v| v as i32)
}

/// `b.subarray(start, end)` for the non-negative whole numbers the readers slice by.
fn bytes_at(b: &[u8], start: u64, end: u64) -> &[u8] {
    let s = start.min(b.len() as u64) as usize;
    let e = end.min(b.len() as u64).max(s as u64) as usize;
    &b[s..e]
}

pub fn mul3(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut out = [[0.0f64; 3]; 3];
    for (i, row) in a.iter().enumerate() {
        for j in 0..3 {
            out[i][j] = row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j];
        }
    }
    out
}

pub const SRGB_FROM_XYZ: [[f64; 3]; 3] = [[3.2404542, -1.5371385, -0.4985314], [-0.969266, 1.8760108, 0.041556], [0.0556434, -0.2040259, 1.0572252]];
pub const BRADFORD_D50_TO_D65: [[f64; 3]; 3] = [[0.9555766, -0.0230393, 0.0631636], [-0.0282895, 1.0099416, 0.0210077], [0.0122982, -0.020483, 1.3299098]];
pub const BRADFORD: [[f64; 3]; 3] = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
pub const BRADFORD_INVERSE: [[f64; 3]; 3] = [[0.9869929, -0.1470543, 0.1599627], [0.4323053, 0.5183603, 0.0492912], [-0.0085287, 0.0400428, 0.9684867]];
pub const D65_WHITE: [f64; 3] = [0.95047, 1.0, 1.08883];

// ---- the tag directory and the tone curves ---------------------------------------------------------------------------

struct Tag {
    name: [u8; 4],
    off: u64,
    len: u64,
}

/// The tags in directory order (pdfIcc.ts's tagsOf; a name given twice finds its last entry, as Map.set does).
fn tags_of(b: &[u8]) -> Option<Vec<Tag>> {
    let count = get_u32(b, 128)?;
    let mut tags = Vec::new();
    for i in 0..count as u64 {
        let rec = 132 + 12 * i;
        let off = get_u32(b, rec + 4)? as u64;
        let len = get_u32(b, rec + 8)? as u64;
        let name = bytes_at(b, rec, rec + 4);
        tags.push(Tag { name: [name[0], name[1], name[2], name[3]], off, len });
    }
    Some(tags)
}

fn tag<'a>(tags: &'a [Tag], sig: &[u8; 4]) -> Option<&'a Tag> {
    tags.iter().rev().find(|t| &t.name == sig)
}

/// A tone curve: the identity, a gamma, a sampled table (values 0 to 1), or a parametric curve of one of five kinds.
enum Curve {
    Identity,
    Gamma(f64),
    Table(Vec<f64>),
    Para { kind: u16, p: [f64; 7] },
}

fn curve_of(b: &[u8], off: u64, len: u64) -> Option<Curve> {
    let kind = bytes_at(b, off, off + 4);
    if kind == b"curv" {
        let n = get_u32(b, off + 8)? as u64;
        if n == 0 {
            return Some(Curve::Identity);
        }
        if n == 1 {
            return Some(Curve::Gamma(get_u16(b, off + 12)? as f64 / 256.0));
        }
        // the table's entries are read one by one, so a count past the data stops at its end
        let mut table = Vec::new();
        for i in 0..n {
            table.push(get_u16(b, off + 12 + 2 * i)? as f64 / 65535.0);
        }
        return Some(Curve::Table(table));
    }
    if kind == b"para" && len >= 12 {
        let f = get_u16(b, off + 8)?;
        let count = match f {
            0 => 1,
            1 => 3,
            2 => 4,
            3 => 5,
            4 => 7,
            _ => return None,
        };
        let mut p = [0.0f64; 7];
        for (i, v) in p.iter_mut().enumerate() {
            if i < count {
                *v = get_i32(b, off + 12 + 4 * i as u64)? as f64 / 65536.0;
            }
        }
        return Some(Curve::Para { kind: f, p });
    }
    None
}

fn curve_value(c: &Curve) -> Value {
    match c {
        Curve::Identity => Value::Obj(Obj::new().set("kind", "identity").0),
        Curve::Gamma(g) => Value::Obj(Obj::new().set("kind", "gamma").set("gamma", *g).0),
        Curve::Table(t) => Value::Obj(Obj::new().set("kind", "table").set("table", Value::Nums(t.clone())).0),
        Curve::Para { kind, p } => Value::Obj(Obj::new().set("kind", "para").set("fn", *kind as f64).set("p", Value::Nums(p.to_vec())).0),
    }
}

// ---- iccColor: an RGB or gray profile -----------------------------------------------------------------------------

/// The plan of pdfIcc.ts's iccColor: { kind: "srgb" } or { kind: "gray", curve } or { kind: "rgb", curves, m } (m the
/// three rows of the matrix taking the linear colours to sRGB, row-major), or null for a profile this doesn't read.
pub fn icc_color(b: &[u8]) -> Option<Value> {
    let space = bytes_at(b, 16, 20);
    let tags = tags_of(b)?;
    // a profile named sRGB is sRGB: its colours are the ones it is given
    if let Some(desc) = tag(&tags, b"desc") {
        let n = get_u32(b, desc.off + 8)? as u64;
        let text = bytes_at(b, desc.off + 12, desc.off + 12 + n.saturating_sub(1));
        if text.windows(4).any(|w| w == b"sRGB") {
            return if space == b"RGB " { Some(Value::Obj(Obj::new().set("kind", "srgb").0)) } else { None };
        }
    }
    if space == b"GRAY" {
        let k = tag(&tags, b"kTRC")?;
        let curve = curve_of(b, k.off, k.len)?;
        return Some(Value::Obj(Obj::new().set("kind", "gray").set("curve", curve_value(&curve)).0));
    }
    if space != b"RGB " {
        return None;
    }
    // the colourants are XYZ values (s15Fixed16), one column per primary
    let xyz = |sig: &[u8; 4]| -> Option<[f64; 3]> {
        let t = tag(&tags, sig)?;
        let mut out = [0.0f64; 3];
        for (i, v) in out.iter_mut().enumerate() {
            *v = get_i32(b, t.off + 8 + 4 * i as u64)? as f64 / 65536.0;
        }
        Some(out)
    };
    let r = xyz(b"rXYZ")?;
    let g = xyz(b"gXYZ")?;
    let bl = xyz(b"bXYZ")?;
    let mut curves = Vec::with_capacity(3);
    for sig in [b"rTRC", b"gTRC", b"bTRC"] {
        let t = tag(&tags, sig)?;
        curves.push(curve_of(b, t.off, t.len)?);
    }
    let to_srgb = mul3(&SRGB_FROM_XYZ, &BRADFORD_D50_TO_D65);
    let primaries = [[r[0], g[0], bl[0]], [r[1], g[1], bl[1]], [r[2], g[2], bl[2]]];
    let m = mul3(&to_srgb, &primaries);
    let flat: Vec<f64> = m.iter().flat_map(|row| row.iter().copied()).collect();
    Some(Value::Obj(
        Obj::new()
            .set("kind", "rgb")
            .set("curves", Value::Arr(curves.iter().map(curve_value).collect()))
            .set("m", Value::Nums(flat))
            .0,
    ))
}

// ---- iccCmykColor: a CMYK profile's A2B table ----------------------------------------------------------------------

/// The plan of pdfIcc.ts's iccCmykColor: { grid, wide, inTables (four), clut, outTables (three) }, the lut's sample
/// values as numbers (a lut8's byte over 255, a lut16's word over 65535), or null for a profile this doesn't read.
pub fn icc_cmyk(b: &[u8]) -> Option<Value> {
    if bytes_at(b, 16, 20) != b"CMYK" || bytes_at(b, 20, 24) != b"Lab " {
        return None;
    }
    let tags = tags_of(b)?;
    let t = tag(&tags, b"A2B1").or_else(|| tag(&tags, b"A2B0"))?;
    let o = t.off;
    let kind = bytes_at(b, o, o + 4);
    if kind != b"mft1" && kind != b"mft2" {
        return None;
    }
    let in_ch = get_u8(b, o + 8)?;
    let out_ch = get_u8(b, o + 9)?;
    let grid = get_u8(b, o + 10)?;
    if in_ch != 4 || out_ch != 3 || grid < 2 {
        return None;
    }
    // a lut16 has its own table lengths, and 16-bit samples; a lut8 has 256 samples a table
    let wide = kind == b"mft2";
    let (n_in, n_out) = if wide { (get_u16(b, o + 48)? as u64, get_u16(b, o + 50)? as u64) } else { (256, 256) };
    let width: u64 = if wide { 2 } else { 1 };
    if n_in < 2 || n_out < 2 {
        return None;
    }
    let in_start = o + if wide { 52 } else { 48 };
    let clut_start = in_start + 4 * n_in * width;
    let grid64 = grid as u64;
    let points = grid64 * grid64 * grid64 * grid64 * 3;
    let out_start = clut_start + points * width;
    // the output tables end inside the file, which bounds the grid's size too
    if out_start + 3 * n_out * width > b.len() as u64 {
        return None;
    }
    let sample = |p: u64| -> Option<f64> {
        if wide {
            get_u16(b, p).map(|v| v as f64 / 65535.0)
        } else {
            get_u8(b, p).map(|v| v as f64 / 255.0)
        }
    };
    let table = |start: u64, n: u64| -> Option<Vec<f64>> {
        let mut out = Vec::with_capacity(n as usize);
        for i in 0..n {
            out.push(sample(start + i * width)?);
        }
        Some(out)
    };
    let mut in_tables = Vec::with_capacity(4);
    for ch in 0..4u64 {
        in_tables.push(Value::Nums(table(in_start + ch * n_in * width, n_in)?));
    }
    let clut = table(clut_start, points)?;
    let mut out_tables = Vec::with_capacity(3);
    for ch in 0..3u64 {
        out_tables.push(Value::Nums(table(out_start + ch * n_out * width, n_out)?));
    }
    Some(Value::Obj(
        Obj::new()
            .set("grid", grid as f64)
            .set("wide", wide)
            .set("inTables", Value::Arr(in_tables))
            .set("clut", Value::Nums(clut))
            .set("outTables", Value::Arr(out_tables))
            .0,
    ))
}

// ---- labToSrgbFrom ------------------------------------------------------------------------------------------------

/// Lab to sRGB through a Lab space's own white point (pdfIcc.ts's labToSrgbFrom).
pub fn lab_to_srgb_from(white: &[f64; 3], l: f64, a: f64, b: f64) -> [f64; 3] {
    let fy = (l + 16.0) / 116.0;
    let fx = fy + a / 500.0;
    let fz = fy - b / 200.0;
    let inv = |t: f64| -> f64 {
        if t > 6.0 / 29.0 {
            t * t * t
        } else {
            (3.0 * 36.0) / 841.0 * (t - 4.0 / 29.0)
        }
    };
    let xyz = [white[0] * inv(fx), white[1] * inv(fy), white[2] * inv(fz)];
    // the Bradford matrix that takes this white to D65: cone responses scaled by the ratio of the two whites' responses
    let mut src = [0.0f64; 3];
    let mut dst = [0.0f64; 3];
    for (i, row) in BRADFORD.iter().enumerate() {
        src[i] = row[0] * white[0] + row[1] * white[1] + row[2] * white[2];
        dst[i] = row[0] * D65_WHITE[0] + row[1] * D65_WHITE[1] + row[2] * D65_WHITE[2];
    }
    let mut scaled = [[0.0f64; 3]; 3];
    for (i, row) in BRADFORD.iter().enumerate() {
        for j in 0..3 {
            scaled[i][j] = row[j] * (dst[i] / src[i]);
        }
    }
    let adapt = mul3(&BRADFORD_INVERSE, &scaled);
    let m = mul3(&SRGB_FROM_XYZ, &adapt);
    let mut out = [0.0f64; 3];
    for (i, v) in out.iter_mut().enumerate() {
        let lin = m[i][0] * xyz[0] + m[i][1] * xyz[1] + m[i][2] * xyz[2];
        let c = if lin < 0.0 { 0.0 } else if lin > 1.0 { 1.0 } else { lin };
        *v = srgb_encode(c);
    }
    out
}

pub fn srgb_encode(l: f64) -> f64 {
    if l <= 0.0031308 {
        12.92 * l
    } else {
        1.055 * js::pow(l, 1.0 / 2.4) - 0.055
    }
}
