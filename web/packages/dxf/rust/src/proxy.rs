//! dwgProxy.ts in Rust: the drawing a proxy entity carries (proxyGraphic, proxyStyle), and read.ts's proxyGraphicHex,
//! withProxyGraphics and imageKey. Step for step with ../../src/dwgProxy.ts and ../../src/read.ts. A record too short
//! for its command is left out (the TypeScript's RangeError, here `Err(())`), and every other shortfall is counted as the
//! TypeScript counts it.

use crate::read::PairValue;
use crate::read::{Entry, Pair};
use rodeo_format::geometry::triangulate_holes;
use rodeo_format::js;
use rodeo_format::text::decode_latin1;

const CIRCLE: u32 = 2;
const CIRCULAR_ARC: u32 = 4;
const POLYLINE: u32 = 6;
const POLYGON: u32 = 7;
const TEXT: u32 = 10;
const TEXT2: u32 = 11;
const SHELL: u32 = 9;
const UNICODE_TEXT2: u32 = 38;
const LOGGED51: u32 = 51;
const COLOUR: u32 = 14;
const LAYER: u32 = 16;
const LINETYPE: u32 = 18;
const TRUE_COLOUR: u32 = 22;
const LINEWEIGHT: u32 = 23;
const LTSCALE: u32 = 24;
const LWPOLYLINE: u32 = 33;
const PUSH_MATRIX: u32 = 29;
const PUSH_MATRIX2: u32 = 30;
const POP_MATRIX: u32 = 31;
const MARKER: u32 = 19;
const FILL_ON: u32 = 20;
const MATERIAL: u32 = 34;

/// The largest lineweight in hundredths of a millimetre; a larger unsigned value is a negative code.
const MAX_LINEWEIGHT: u32 = 2111;

/// A RangeError in the TypeScript: the record is too short for what it reads, and is left out.
type R<T> = Result<T, ()>;

/// One shape of a proxy's drawing (the TypeScript's ProxyShape): its type ("CIRCLE", "ARC", "LWPOLYLINE", "TEXT",
/// "3DFACE" or "HATCH"), its geometry pairs and the style the graphic set for it.
#[derive(Clone, Debug)]
pub struct ProxyShape {
    pub kind: &'static str,
    pub pairs: Vec<Pair>,
    pub style: Vec<Pair>,
}

/// The TypeScript's ProxyGraphic. `unsupported` and `logged` keep their keys in the order they were first counted.
#[derive(Clone, Debug)]
pub struct ProxyGraphic {
    pub shapes: Vec<ProxyShape>,
    pub unsupported: Vec<(String, f64)>,
    pub logged: Vec<(String, f64)>,
    pub refused: bool,
}

type Vec3 = [f64; 3];

/// An object coordinate system from its normal (ocsOf).
#[derive(Clone, Copy, Debug)]
struct Ocs {
    ax: Vec3,
    ay: Vec3,
    n: Vec3,
    up: bool,
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn unit_of(v: Vec3) -> Vec3 {
    let l = js::hypot3(v[0], v[1], v[2]);
    [v[0] / l, v[1] / l, v[2] / l]
}

fn ocs_of(normal: Vec3) -> R<Ocs> {
    if !(js::hypot3(normal[0], normal[1], normal[2]) > 0.0) {
        return Err(());
    }
    let n = unit_of(normal);
    let world: Vec3 = if n[0].abs() < 1.0 / 64.0 && n[1].abs() < 1.0 / 64.0 { [0.0, 1.0, 0.0] } else { [0.0, 0.0, 1.0] };
    let ax = unit_of(cross(world, n));
    let ay = unit_of(cross(n, ax));
    Ok(Ocs { ax, ay, n, up: n[0] == 0.0 && n[1] == 0.0 && n[2] == 1.0 })
}

/// A world point in an OCS, as its x, y and z (the elevation along the normal).
fn to_ocs(o: &Ocs, p: Vec3) -> Vec3 {
    [dot(p, o.ax), dot(p, o.ay), dot(p, o.n)]
}

/// The extrusion codes for an OCS, left out for the usual +z.
fn extrusion_of(o: &Ocs) -> Vec<Pair> {
    if o.up {
        Vec::new()
    } else {
        vec![pair(210.0, o.n[0]), pair(220.0, o.n[1]), pair(230.0, o.n[2])]
    }
}

fn pair(code: f64, value: f64) -> Pair {
    Pair { code, value: PairValue::num(value) }
}

fn pair_s(code: f64, value: String) -> Pair {
    Pair { code, value: PairValue::Text((value).into()) }
}

fn u32_at(b: &[u8], at: usize) -> R<u32> {
    match b.get(at..at + 4) {
        Some(s) => Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]])),
        None => Err(()),
    }
}

fn i32_at(b: &[u8], at: usize) -> R<i32> {
    u32_at(b, at).map(|v| v as i32)
}

fn f64_at(b: &[u8], at: usize) -> R<f64> {
    match b.get(at..at + 8) {
        Some(s) => Ok(f64::from_le_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]])),
        None => Err(()),
    }
}

/// A 3D point from a record's raw doubles at `at`.
fn vec_at(b: &[u8], at: usize) -> R<Vec3> {
    Ok([f64_at(b, at)?, f64_at(b, at + 8)?, f64_at(b, at + 16)?])
}

/// A bit stream over a proxy record's data, read the way the DWG bit-packed values are (MSB first).
struct Bits<'a> {
    pos: u64,
    b: &'a [u8],
}

impl<'a> Bits<'a> {
    fn new(b: &'a [u8]) -> Bits<'a> {
        Bits { pos: 0, b }
    }

    fn bit(&mut self) -> R<u32> {
        let p = self.pos;
        self.pos += 1;
        let i = p / 8;
        if i >= self.b.len() as u64 {
            return Err(());
        }
        Ok(((self.b[i as usize] >> (7 - (p % 8))) & 1) as u32)
    }

    fn bb(&mut self) -> R<u32> {
        let hi = self.bit()?;
        let lo = self.bit()?;
        Ok((hi << 1) | lo)
    }

    /// one byte at any bit position
    fn byte(&mut self) -> R<u32> {
        let p = self.pos;
        self.pos += 8;
        let i = p / 8;
        let s = p % 8;
        let len = self.b.len() as u64;
        if i >= len || (s != 0 && i + 1 >= len) {
            return Err(());
        }
        let i = i as usize;
        if s == 0 {
            Ok(self.b[i] as u32)
        } else {
            Ok((((self.b[i] as u32) << s) | ((self.b[i + 1] as u32) >> (8 - s))) & 0xff)
        }
    }

    /// a raw double, eight bytes little-endian
    fn rd(&mut self) -> R<f64> {
        let mut bytes = [0u8; 8];
        for k in 0..8 {
            bytes[k] = self.byte()? as u8;
        }
        Ok(f64::from_le_bytes(bytes))
    }

    /// BS: a bit short
    fn bs(&mut self) -> R<i32> {
        match self.bb()? {
            0 => {
                let lo = self.byte()? as i32;
                let hi = self.byte()? as i32;
                Ok(((hi.wrapping_shl(24)) >> 16) | lo)
            }
            1 => Ok(self.byte()? as i32),
            2 => Ok(0),
            _ => Ok(256),
        }
    }

    /// BL: a bit long
    fn bl(&mut self) -> R<i32> {
        match self.bb()? {
            0 => {
                let b0 = self.byte()? as i32;
                let b1 = self.byte()? as i32;
                let b2 = self.byte()? as i32;
                let b3 = self.byte()? as i32;
                Ok(b0 | b1.wrapping_shl(8) | b2.wrapping_shl(16) | b3.wrapping_shl(24))
            }
            1 => Ok(self.byte()? as i32),
            _ => Ok(0),
        }
    }

    /// BD: a bit double
    fn bd(&mut self) -> R<f64> {
        match self.bb()? {
            0 => self.rd(),
            1 => Ok(1.0),
            _ => Ok(0.0),
        }
    }

    /// DD: a double stored as a change to a default, byte by byte, as the DWG format stores it
    fn dd(&mut self, def: f64) -> R<f64> {
        let code = self.bb()?;
        if code == 0 {
            return Ok(def);
        }
        if code == 3 {
            return self.rd();
        }
        let mut bytes = def.to_le_bytes();
        if code == 2 {
            bytes[4] = self.byte()? as u8;
            bytes[5] = self.byte()? as u8;
        }
        for k in 0..4 {
            bytes[k] = self.byte()? as u8;
        }
        Ok(f64::from_le_bytes(bytes))
    }

    /// 3BD: three bit doubles
    fn bd3(&mut self) -> R<Vec3> {
        Ok([self.bd()?, self.bd()?, self.bd()?])
    }
}

/// A graphic's own colour pair from a 32-bit colour value, as the proxy's attribute records give it.
fn colour_of(value: u32) -> Vec<Pair> {
    if value <= 256 {
        vec![pair(62.0, value as f64)]
    } else {
        vec![pair(62.0, 256.0)]
    }
}

/// A raw colour value: a true colour (0xC2), an index (0xC3), by layer (0xC0) or by block (0xC1).
fn raw_colour_of(value: u32) -> Vec<Pair> {
    let kind = value >> 24;
    if kind == 0xc2 {
        return vec![pair(420.0, (value & 0xff_ffff) as f64)];
    }
    if kind == 0xc3 {
        return vec![pair(62.0, (value & 0xff) as f64)];
    }
    if kind == 0xc1 {
        return vec![pair(62.0, 0.0)];
    }
    vec![pair(62.0, 256.0)]
}

/// The next 4-byte boundary, as ezdxf's byte stream reads on after a string.
fn align_to_4(n: usize) -> usize {
    if n % 4 == 0 {
        n
    } else {
        n + 4 - (n % 4)
    }
}

/// A proxy's text: the bytes up to a zero byte, in the Windows code page the drawings of that time use.
fn padded_text(data: &[u8], at: usize) -> R<(String, usize)> {
    let mut end = at;
    while end < data.len() && data[end] != 0 {
        end += 1;
    }
    if end >= data.len() {
        return Err(());
    }
    Ok((decode_latin1(&data[at..end]), align_to_4(end + 1)))
}

/// A unicode text's string: UTF-16 little-endian from `at` to its first two zero bytes at an even offset (ezdxf's PUS).
fn padded_unicode(data: &[u8], at: usize) -> R<(String, usize)> {
    let mut end = at;
    while end + 1 < data.len() {
        if data[end] == 0 && data[end + 1] == 0 {
            return Ok((js::decode_utf16(&data[at..end], false), align_to_4(end + 2)));
        }
        end += 2;
    }
    Err(())
}

/// The style a proxy's shape is drawn in: the proxy entity's own colour, lineweight and line type codes, with those the
/// graphic sets (its colour, 62 or 420, replaces both colour codes) in their place.
pub fn proxy_style(own: &[Pair], set: &[Pair]) -> Vec<Pair> {
    if set.is_empty() {
        return own.to_vec();
    }
    let mut codes: Vec<f64> = set.iter().map(|p| p.code).collect();
    if codes.contains(&62.0) || codes.contains(&420.0) {
        codes.push(62.0);
        codes.push(420.0);
    }
    let mut out: Vec<Pair> = own.iter().filter(|p| !codes.contains(&p.code)).cloned().collect();
    out.extend(set.iter().cloned());
    out
}

/// Adds one to a count keyed by text, keeping the keys in the order they were first counted.
fn bump(counts: &mut Vec<(String, f64)>, key: String) {
    match counts.iter_mut().find(|(k, _)| *k == key) {
        Some(entry) => entry.1 += 1.0,
        None => counts.push((key, 1.0)),
    }
}

/// The state a graphic's records change as they are read (the TypeScript's locals in proxyGraphic).
struct State {
    shapes: Vec<ProxyShape>,
    unsupported: Vec<(String, f64)>,
    logged: Vec<(String, f64)>,
    colour: Vec<Pair>,
    weight: Vec<Pair>,
    scale: Vec<Pair>,
    fill: bool,
}

impl State {
    fn skip(&mut self, kind: u32) {
        bump(&mut self.unsupported, kind.to_string());
    }

    fn style(&self) -> Vec<Pair> {
        let mut out = self.colour.clone();
        out.extend(self.weight.iter().cloned());
        out.extend(self.scale.iter().cloned());
        out
    }

    fn push(&mut self, kind: &'static str, pairs: Vec<Pair>) {
        let style = self.style();
        self.shapes.push(ProxyShape { kind, pairs, style });
    }

    /// One record. Err when it is too short for its command (the caller leaves it out).
    fn record(&mut self, kind: u32, data: &[u8]) -> R<()> {
        match kind {
            COLOUR => {
                self.colour = colour_of(u32_at(data, 0)?);
            }
            TRUE_COLOUR => {
                self.colour = raw_colour_of(u32_at(data, 0)?);
            }
            LINEWEIGHT => {
                let lw = u32_at(data, 0)?;
                if lw <= MAX_LINEWEIGHT {
                    self.weight = vec![pair(370.0, lw as f64)];
                } else {
                    // by layer (-1) and by block (-2) are kept as they are; any other negative value is the default (-3)
                    let signed = lw as f64 - 4_294_967_296.0;
                    let v = if signed == -1.0 || signed == -2.0 { signed } else { -3.0 };
                    self.weight = vec![pair(370.0, v)];
                }
            }
            LTSCALE => {
                self.scale = vec![pair(48.0, f64_at(data, 0)?)];
            }
            // a layer or line type is an index into the file's tables, which this reader does not keep in order; left out
            LAYER | LINETYPE => {}
            FILL_ON => {
                if data.len() < 4 {
                    return Err(());
                }
                self.fill = u32_at(data, 0)? != 0;
            }
            LOGGED51 => {
                // 4 bytes no layout here names; kept by value so a later reader can see what it holds
                if data.len() < 4 {
                    return Err(());
                }
                let key = format!("51 {:08x}", u32_at(data, 0)?);
                bump(&mut self.logged, key);
                self.skip(kind);
            }
            // a point marker, a fill flag and a material change how a shape is marked or filled, not its outline: read
            // past (their size counts them) and not counted as unsupported
            MARKER | MATERIAL => {
                if data.len() < 4 {
                    return Err(());
                }
            }
            CIRCLE => {
                let centre = ocs_of(vec_at(data, 32)?)?;
                let c = to_ocs(&centre, vec_at(data, 0)?);
                let r = f64_at(data, 24)?;
                let mut pairs = vec![pair(10.0, c[0]), pair(20.0, c[1]), pair(30.0, c[2]), pair(40.0, r)];
                pairs.extend(extrusion_of(&centre));
                self.push("CIRCLE", pairs);
            }
            CIRCULAR_ARC => {
                let o = ocs_of(vec_at(data, 32)?)?;
                let c = to_ocs(&o, vec_at(data, 0)?);
                // the start vector gives the start angle, measured in the OCS; the sweep is the same in any plane
                let start = vec_at(data, 56)?;
                let a0 = (js::atan2(dot(start, o.ay), dot(start, o.ax)) * 180.0) / std::f64::consts::PI;
                let a1 = a0 + (f64_at(data, 80)? * 180.0) / std::f64::consts::PI;
                let r = f64_at(data, 24)?;
                let mut pairs = vec![pair(10.0, c[0]), pair(20.0, c[1]), pair(30.0, c[2]), pair(40.0, r), pair(50.0, a0), pair(51.0, a1)];
                pairs.extend(extrusion_of(&o));
                self.push("ARC", pairs);
            }
            TEXT => {
                // the insertion point, normal and direction; height, width factor, oblique angle; then the text
                let o = ocs_of(vec_at(data, 24)?)?;
                let at3 = to_ocs(&o, vec_at(data, 0)?);
                let dir = vec_at(data, 48)?;
                let (text, _) = padded_text(data, 96)?;
                let height = f64_at(data, 72)?;
                let width = f64_at(data, 80)?;
                let oblique = f64_at(data, 88)?;
                let pairs = text_pairs(at3, dir, &o, height, width, oblique, text);
                self.push("TEXT", pairs);
            }
            TEXT2 | UNICODE_TEXT2 => {
                // as TEXT, but the text is followed by two lengths, four doubles, five flags and two font names;
                // command 38 holds the text as UTF-16 with two zero bytes at its end
                let o = ocs_of(vec_at(data, 24)?)?;
                let at3 = to_ocs(&o, vec_at(data, 0)?);
                let dir = vec_at(data, 48)?;
                let (text, next) = if kind == UNICODE_TEXT2 { padded_unicode(data, 72)? } else { padded_text(data, 72)? };
                if next > data.len() {
                    return Err(());
                }
                let rest = &data[next..];
                let height = f64_at(rest, 8)?;
                let width = f64_at(rest, 16)?;
                let oblique = f64_at(rest, 24)?;
                let pairs = text_pairs(at3, dir, &o, height, width, oblique, text);
                self.push("TEXT", pairs);
            }
            SHELL => {
                for face in shell_faces(data)? {
                    self.push("3DFACE", face);
                }
            }
            POLYLINE | POLYGON => {
                // count is -1 (no data for it) or the points it names must fit the record
                if data.len() < 4 {
                    self.skip(kind);
                    return Ok(());
                }
                let count = u32_at(data, 0)? as u64;
                if 4 + count * 24 > data.len() as u64 {
                    self.skip(kind);
                    return Ok(());
                }
                let mut xy: Vec<f64> = Vec::with_capacity(2 * count as usize);
                for k in 0..count as usize {
                    let p = 4 + k * 24;
                    xy.push(f64_at(data, p)?);
                    xy.push(f64_at(data, p + 8)?);
                }
                if kind == POLYGON && self.fill {
                    // a filled polygon is a solid HATCH with one polyline loop, as ezdxf makes it
                    let mut pairs = vec![pair(70.0, 1.0), pair(91.0, 1.0), pair(92.0, 2.0), pair(72.0, 0.0), pair(73.0, 1.0), pair(93.0, count as f64)];
                    for k in 0..count as usize {
                        pairs.push(pair(10.0, xy[2 * k]));
                        pairs.push(pair(20.0, xy[2 * k + 1]));
                    }
                    self.push("HATCH", pairs);
                    return Ok(());
                }
                let mut pairs = vec![pair(90.0, count as f64), pair(70.0, if kind == POLYGON { 1.0 } else { 0.0 })];
                for k in 0..count as usize {
                    pairs.push(pair(10.0, xy[2 * k]));
                    pairs.push(pair(20.0, xy[2 * k + 1]));
                }
                self.push("LWPOLYLINE", pairs);
            }
            LWPOLYLINE => match lw_polyline(data)? {
                Some(pairs) => self.push("LWPOLYLINE", pairs),
                None => self.skip(kind),
            },
            _ => self.skip(kind),
        }
        Ok(())
    }
}

/// The text's group codes: insertion, height, width factor, rotation, oblique and the text, in the OCS.
fn text_pairs(at: Vec3, dir: Vec3, o: &Ocs, height: f64, width: f64, oblique: f64, text: String) -> Vec<Pair> {
    let turn = (js::atan2(dot(dir, o.ay), dot(dir, o.ax)) * 180.0) / std::f64::consts::PI;
    let mut out = vec![
        pair(10.0, at[0]),
        pair(20.0, at[1]),
        pair(30.0, at[2]),
        pair(40.0, height),
        pair(41.0, width),
        pair(50.0, turn),
        pair(51.0, (oblique * 180.0) / std::f64::consts::PI),
        pair_s(1.0, text),
    ];
    out.extend(extrusion_of(o));
    out
}

/// A shell's faces (command 9) as 3DFACE pairs, one per triangle: a triangle repeats its third corner, a quad is one face
/// of four corners, and an n-gon is fanned from its first corner. Err when its vertices or faces run past the record.
fn shell_faces(data: &[u8]) -> R<Vec<Vec<Pair>>> {
    let len = data.len() as u64;
    let nv = u32_at(data, 0)? as u64;
    let verts_at = 4u64;
    let faces_at = verts_at + nv * 24;
    if faces_at + 4 > len {
        return Err(());
    }
    let entries = u32_at(data, faces_at as usize)? as u64;
    let mut at = faces_at + 4;
    let mut read: u64 = 0;
    let mut loops: Vec<(Vec<Vec3>, bool)> = Vec::new();
    while read < entries {
        if at + 4 > len {
            return Err(());
        }
        let signed = i32_at(data, at as usize)?;
        let edges = signed.unsigned_abs() as u64;
        at += 4;
        read += 1 + edges;
        if at + edges * 4 > len {
            return Err(());
        }
        let mut corners: Vec<Vec3> = Vec::new();
        let mut valid = edges >= 3;
        for _ in 0..edges {
            let index = u32_at(data, at as usize)? as u64;
            at += 4;
            if index < nv {
                corners.push(vec_at(data, (verts_at + index * 24) as usize)?);
            } else {
                valid = false;
            }
        }
        if !valid {
            continue;
        }
        loops.push((corners, signed < 0));
    }
    // a negative count marks a hole in the face before it: that face is drawn with the hole cut out, and a hole with no
    // face before it is left out. A face with no hole is a quad as it is, or fanned from its first corner
    let mut out: Vec<Vec<Pair>> = Vec::new();
    let mut i = 0;
    while i < loops.len() {
        let (corners, is_hole) = (&loops[i].0, loops[i].1);
        let mut holes: Vec<Vec<Vec3>> = Vec::new();
        let mut j = i + 1;
        while j < loops.len() && loops[j].1 {
            holes.push(loops[j].0.clone());
            j += 1;
        }
        i = j;
        if is_hole {
            continue;
        }
        if !holes.is_empty() {
            let mut rings = vec![corners.clone()];
            rings.extend(holes);
            let pts: Vec<Vec3> = rings.iter().flat_map(|r| r.iter().copied()).collect();
            for t in triangulate_holes(&rings) {
                out.push(face_of(&[pts[t[0]], pts[t[1]], pts[t[2]], pts[t[2]]]));
            }
            continue;
        }
        if corners.len() == 4 {
            out.push(face_of(corners));
        } else {
            // a triangle repeats its third corner as the fourth; a larger face is fanned from its first corner
            for k in 1..corners.len().saturating_sub(1) {
                out.push(face_of(&[corners[0], corners[k], corners[k + 1], corners[k + 1]]));
            }
        }
    }
    Ok(out)
}

/// A 3DFACE's group codes for four corners.
fn face_of(corners: &[Vec3]) -> Vec<Pair> {
    let mut pairs = Vec::new();
    for (k, p) in corners.iter().enumerate() {
        let c = [10.0, 11.0, 12.0, 13.0][k];
        pairs.push(pair(c, p[0]));
        pairs.push(pair(c + 10.0, p[1]));
        pairs.push(pair(c + 20.0, p[2]));
    }
    pairs
}

/// A bit-packed LWPOLYLINE (command 33): its flags, points (the first raw, the rest as changes to the one before), bulges,
/// vertex ids (read and dropped) and widths, in the object's own OCS. None for a polyline with no points.
fn lw_polyline(data: &[u8]) -> R<Option<Vec<Pair>>> {
    let body: &[u8] = if data.len() >= 4 { &data[4..] } else { &[] };
    let mut bits = Bits::new(body);
    let flag = bits.bs()?;
    let const_width = if flag & 4 != 0 { Some(bits.bd()?) } else { None };
    if flag & 8 != 0 {
        bits.bd()?; // elevation
    }
    if flag & 2 != 0 {
        bits.bd()?; // thickness
    }
    let normal: Vec3 = if flag & 1 != 0 { bits.bd3()? } else { [0.0, 0.0, 1.0] };
    let count = bits.bl()?;
    if count <= 0 {
        return Ok(None);
    }
    let bulges = if flag & 16 != 0 { bits.bl()? } else { 0 };
    let vertex_ids = if flag & 1024 != 0 { bits.bl()? } else { 0 };
    let widths = if flag & 32 != 0 { bits.bl()? } else { 0 };
    let mut points: Vec<(f64, f64)> = Vec::new();
    let mut x = bits.rd()?;
    let mut y = bits.rd()?;
    points.push((x, y));
    for _ in 1..count {
        x = bits.dd(x)?;
        y = bits.dd(y)?;
        points.push((x, y));
    }
    let mut bulge: Vec<f64> = Vec::new();
    for _ in 0..bulges.max(0) {
        bulge.push(bits.bd()?);
    }
    for _ in 0..vertex_ids.max(0) {
        bits.bl()?;
    }
    let mut width: Vec<(f64, f64)> = Vec::new();
    for _ in 0..widths.max(0) {
        let start = bits.bd()?;
        let end = bits.bd()?;
        width.push((start, end));
    }
    let o = ocs_of(normal)?;
    let mut pairs = vec![pair(70.0, if flag & 512 != 0 { 1.0 } else { 0.0 })];
    if let Some(w) = const_width {
        pairs.push(pair(43.0, w));
    }
    pairs.extend(extrusion_of(&o));
    for (k, p) in points.iter().enumerate() {
        pairs.push(pair(10.0, p.0));
        pairs.push(pair(20.0, p.1));
        if k < width.len() {
            pairs.push(pair(40.0, width[k].0));
            pairs.push(pair(41.0, width[k].1));
        }
        if k < bulge.len() {
            pairs.push(pair(42.0, bulge[k]));
        }
    }
    Ok(Some(pairs))
}

/// The proxy graphics stream: an 8-byte header, then records (a size that counts its own 8 header bytes, a command, its
/// data). A graphic that moves what follows with a matrix, or a record that runs past its end, is refused whole.
pub fn proxy_graphic(bytes: &[u8]) -> ProxyGraphic {
    let refuse = || ProxyGraphic { shapes: Vec::new(), unsupported: Vec::new(), logged: Vec::new(), refused: true };
    if bytes.len() < 8 {
        return refuse();
    }
    let len = bytes.len() as u64;
    let mut st = State {
        shapes: Vec::new(),
        unsupported: Vec::new(),
        logged: Vec::new(),
        colour: Vec::new(),
        weight: Vec::new(),
        scale: Vec::new(),
        fill: false,
    };
    let mut index: u64 = 8;
    while index < len {
        if index + 8 > len {
            return refuse();
        }
        let i = index as usize;
        let size = match u32_at(bytes, i) {
            Ok(v) => v as u64,
            Err(_) => return refuse(),
        };
        let kind = match u32_at(bytes, i + 4) {
            Ok(v) => v,
            Err(_) => return refuse(),
        };
        if size < 8 || index + size > len {
            return refuse();
        }
        if kind == PUSH_MATRIX || kind == PUSH_MATRIX2 || kind == POP_MATRIX {
            return refuse();
        }
        let at = (index + 8) as usize;
        let end = (index + size) as usize;
        let data = &bytes[at..end];
        let shapes_before = st.shapes.len();
        if st.record(kind, data).is_err() {
            // a record too short for its own command is left out, as a command this reader does not read is
            st.skip(kind);
        }
        // a shape made by this record uses the fill, which then resets; a record that makes none leaves it set
        if st.shapes.len() > shapes_before {
            st.fill = false;
        }
        index += size;
    }
    ProxyGraphic { shapes: st.shapes, unsupported: st.unsupported, logged: st.logged, refused: false }
}

/// read.ts's proxyGraphicHex: the 310 lines between an ACAD_PROXY_ENTITY's graphics size (160, or 92 before R2010) and its
/// object data size (161, or 93), trimmed and joined.
pub fn proxy_graphic_hex(pairs: &[Pair]) -> String {
    let mut in_graphic = false;
    let mut hex = String::new();
    for p in pairs {
        if p.code == 160.0 || p.code == 92.0 {
            in_graphic = true;
        } else if p.code == 161.0 || p.code == 93.0 {
            in_graphic = false;
        } else if p.code == 310.0 && in_graphic {
            hex.push_str(js::trim(&p.value.text()));
        }
    }
    hex
}

/// read.ts's fromHex: two characters a byte, each read by parseInt(…, 16) and stored in a Uint8Array (a NaN is 0).
pub fn from_hex(hex: &str) -> Vec<u8> {
    let units: Vec<u16> = hex.encode_utf16().collect();
    let n = units.len() / 2;
    let mut out: Vec<u8> = Vec::with_capacity(n);
    for i in 0..n {
        let two = String::from_utf16_lossy(&units[2 * i..2 * i + 2]);
        out.push(js::to_uint32(js::parse_int(&two, 16)) as u8);
    }
    out
}

/// read.ts's withProxyGraphics: each ACAD_PROXY_ENTITY that draws something is replaced by its shapes, on its layer and
/// in its colour unless the graphic sets one; the other entries pass through.
pub fn with_proxy_graphics(list: &[Entry]) -> Vec<Entry> {
    const OWN_CODES: [f64; 8] = [6.0, 8.0, 48.0, 60.0, 62.0, 67.0, 370.0, 420.0];
    let mut out: Vec<Entry> = Vec::new();
    for e in list {
        let hex = if e.kind == "ACAD_PROXY_ENTITY" { proxy_graphic_hex(&e.pairs) } else { String::new() };
        let graphic = if hex.is_empty() { None } else { Some(proxy_graphic(&from_hex(&hex))) };
        let graphic = match graphic {
            Some(g) if !g.refused && !g.shapes.is_empty() => g,
            _ => {
                out.push(e.clone());
                continue;
            }
        };
        let own: Vec<Pair> = e.pairs.iter().filter(|p| OWN_CODES.contains(&p.code)).cloned().collect();
        for shape in &graphic.shapes {
            let mut pairs = shape.pairs.clone();
            pairs.extend(proxy_style(&own, &shape.style));
            out.push(Entry { kind: shape.kind.to_string(), pairs, extra: Default::default() });
        }
    }
    out
}

/// read.ts's imageKey: the base name in upper case, so a path from another machine still matches.
pub fn image_key(path: &str) -> String {
    let last = path.rsplit(|c| c == '/' || c == '\\').next().unwrap_or("");
    js::trim(last).to_uppercase()
}
