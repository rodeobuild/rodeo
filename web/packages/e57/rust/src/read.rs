//! read.ts's parseE57, step for step: the pages and their CRC-32C, the XML section, each scan's bit-packed records (one
//! bytestream per field, carried across the packets' buffers), the poses, the colour and intensity limits, and the
//! warnings in the order read.ts gives them. Numbers are the JavaScript doubles read.ts computes with, in the same order
//! of operations, so the points come out to the bit. The point arrays are typed Values (F64s, Bytes, U16s).

use rodeo_codecs::xml::{attr, child, children_named, parse_xml, XmlNode};
use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const PAGE: usize = 1024;
const PAGE_DATA: usize = 1020;
const DATA_PACKET: u8 = 1;
/// The bit count's largest that the decoder's number arithmetic holds exactly.
const MAX_BITS: f64 = 52.0;

fn is_int(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// The CRC-32C table (read.ts's CRC_TABLE).
fn crc_table() -> [u32; 256] {
    let mut t = [0u32; 256];
    for (n, slot) in t.iter_mut().enumerate() {
        let mut c = n as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0x82f63b78 ^ (c >> 1) } else { c >> 1 };
        }
        *slot = c;
    }
    t
}

/// CRC-32C (Castagnoli) of bytes [from, to).
fn crc32c(t: &[u32; 256], b: &[u8], from: usize, to: usize) -> u32 {
    let mut c: u32 = 0xffff_ffff;
    for &byte in &b[from..to] {
        c = t[((c ^ byte as u32) & 0xff) as usize] ^ (c >> 8);
    }
    c ^ 0xffff_ffff
}

/// 2 to the power k for a whole k from 0 to 1023: exact, as JavaScript's 2 ** k is (a power of two is one exponent bit
/// pattern, so no host call is needed for it).
fn pow2(k: u32) -> f64 {
    f64::from_bits(((1023 + k as u64) & 0x7ff) << 52)
}

/// The number of bits a range of `r` distinct steps needs (the bit length of r).
fn bit_length(r: f64) -> f64 {
    let mut bits = 0.0;
    let mut x = r;
    while x >= 1.0 {
        bits += 1.0;
        x = (x / 2.0).floor();
    }
    bits
}

/// read.ts's numberOf: a number from an attribute's or an element's text, with a default when it is missing or empty.
fn number_of(text: Option<&str>, fallback: f64) -> f64 {
    let Some(t) = text else { return fallback };
    let trimmed = js::trim(t);
    if trimmed.is_empty() {
        return fallback;
    }
    let v = js::to_number(trimmed);
    if v.is_finite() {
        v
    } else {
        fallback
    }
}

/// `node?.text` of an optional element.
fn text_of(node: Option<&XmlNode>) -> Option<&str> {
    node.map(|n| n.text.as_str())
}

/// `child(node, name)` where the node may be missing (read.ts's child takes undefined).
fn kid<'a>(node: Option<&'a XmlNode>, name: &str) -> Option<&'a XmlNode> {
    node.and_then(|n| child(n, name))
}

/// `childrenNamed(node, name)` where the node may be missing.
fn kids_named<'a>(node: Option<&'a XmlNode>, name: &str) -> Vec<&'a XmlNode> {
    node.map(|n| children_named(n, name)).unwrap_or_default()
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    F32,
    F64,
    Int,
    Const,
}

/// How one prototype field is stored in its bytestream.
#[derive(Clone)]
struct Field {
    name: String,
    kind: Kind,
    bits: f64,
    base: f64,
    scale: f64,
    offset: f64,
    min: Option<f64>,
    max: Option<f64>,
}

/// The decoder for one bytestream: its bits (or bytes, for a float) carried across the packets' buffers.
struct Channel {
    out: Vec<f64>,
    n: usize,
    count: usize,
    field: Field,
    buf: f64,
    nbits: f64,
    fbytes: [u8; 8],
    fnum: usize,
}

impl Channel {
    fn new(field: Field, count: usize) -> Channel {
        let mut out = vec![0.0f64; count];
        let mut n = 0;
        if field.kind == Kind::Const {
            let v = field.base * field.scale + field.offset;
            out.iter_mut().for_each(|x| *x = v);
            n = count;
        }
        Channel { out, n, count, field, buf: 0.0, nbits: 0.0, fbytes: [0; 8], fnum: 0 }
    }

    /// Decodes the bytes [from, to) of `src`, the next part of this bytestream.
    fn feed(&mut self, src: &[u8], from: usize, to: usize) {
        if self.n >= self.count || self.field.kind == Kind::Const {
            return;
        }
        if self.field.kind == Kind::F32 || self.field.kind == Kind::F64 {
            let size = if self.field.kind == Kind::F32 { 4 } else { 8 };
            let mut i = from;
            while i < to && self.n < self.count {
                self.fbytes[self.fnum] = src[i];
                self.fnum += 1;
                if self.fnum == size {
                    let v = if size == 4 {
                        f32::from_le_bytes([self.fbytes[0], self.fbytes[1], self.fbytes[2], self.fbytes[3]]) as f64
                    } else {
                        f64::from_le_bytes(self.fbytes)
                    };
                    self.out[self.n] = v;
                    self.n += 1;
                    self.fnum = 0;
                }
                i += 1;
            }
            return;
        }
        // bit-packed, least significant bit first, as libE57Format reads a word
        let span = pow2(self.field.bits as u32);
        let mut i = from;
        while i < to && self.n < self.count {
            self.buf += src[i] as f64 * pow2(self.nbits as u32);
            self.nbits += 8.0;
            while self.nbits >= self.field.bits && self.n < self.count {
                let w = self.buf % span;
                self.buf = (self.buf - w) / span;
                self.nbits -= self.field.bits;
                self.out[self.n] = (self.field.base + w) * self.field.scale + self.field.offset;
                self.n += 1;
            }
            i += 1;
        }
    }
}

/// A limit element's value: its text, scaled when the element is a ScaledInteger, else the fallback when it is missing.
fn limit_of(node: Option<&XmlNode>, fallback: f64) -> f64 {
    let Some(n) = node else { return fallback };
    let raw = number_of(Some(n.text.as_str()), fallback);
    if attr(n, "type") == Some("ScaledInteger") {
        return raw * number_of(attr(n, "scale"), 1.0) + number_of(attr(n, "offset"), 0.0);
    }
    raw
}

/// The decoder field for one prototype node. Errors for a type Rodeo does not decode.
fn field_of(node: &XmlNode) -> R<Field> {
    let ty = attr(node, "type");
    let name = node.name.clone();
    let plain = |kind: Kind| Field { name: name.clone(), kind, bits: 0.0, base: 0.0, scale: 1.0, offset: 0.0, min: None, max: None };
    if ty == Some("Float") {
        let precision = attr(node, "precision").unwrap_or("double");
        if precision != "single" && precision != "double" {
            return Err(format!("field {name} has precision \"{precision}\""));
        }
        return Ok(plain(if precision == "single" { Kind::F32 } else { Kind::F64 }));
    }
    if ty == Some("Integer") || ty == Some("ScaledInteger") {
        let scaled = ty == Some("ScaledInteger");
        let min = number_of(attr(node, "minimum"), -2147483648.0);
        let max = number_of(attr(node, "maximum"), 2147483647.0);
        let scale = if scaled { number_of(attr(node, "scale"), 1.0) } else { 1.0 };
        let offset = if scaled { number_of(attr(node, "offset"), 0.0) } else { 0.0 };
        if max < min {
            return Err(format!("field {name} has a maximum below its minimum"));
        }
        let bits = bit_length(max - min);
        if bits > MAX_BITS {
            return Err(format!("field {name} spans {} steps, more than Rodeo decodes", s(max - min)));
        }
        return Ok(Field {
            name,
            kind: if bits == 0.0 { Kind::Const } else { Kind::Int },
            bits,
            base: min,
            scale,
            offset,
            min: Some(min * scale + offset),
            max: Some(max * scale + offset),
        });
    }
    Err(format!("field {name} has type {}, which Rodeo does not decode", ty.unwrap_or("(none)")))
}

/// A physical offset in the file as an offset into the logical bytes (the pages' CRCs taken out).
fn to_logical(physical: f64) -> f64 {
    (physical / PAGE as f64).floor() * PAGE_DATA as f64 + (physical % PAGE as f64)
}

fn read_u16(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

fn read_u64(b: &[u8], at: usize) -> u64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[at..at + 8]);
    u64::from_le_bytes(a)
}

/// The records of a compressed vector's binary section, one array per prototype field (read.ts's decodeScan).
fn decode_scan(logical: &[u8], section_at: f64, count: f64, fields: &[Field], warnings: &mut Vec<String>) -> R<Vec<Vec<f64>>> {
    let len = logical.len() as f64;
    if section_at + 32.0 > len {
        return Err("the binary section starts past the end of the file".to_string());
    }
    // logical[sectionAt]: undefined (never 1) unless it is a whole index in the bytes
    let byte_at = |i: f64| -> Option<u8> {
        if is_int(i) && i >= 0.0 && i < len {
            Some(logical[i as usize])
        } else {
            None
        }
    };
    if byte_at(section_at) != Some(1) {
        return Err(format!("the binary section at {} is not a compressed vector section", s(section_at)));
    }
    let sa = section_at as usize;
    let section_length = read_u64(logical, sa + 8) as f64;
    let data_physical = read_u64(logical, sa + 16) as f64;
    let end = section_at + section_length;
    if section_length < 32.0 || end > len {
        return Err("the binary section runs past the end of the file".to_string());
    }
    let mut p = to_logical(data_physical);
    // no more records than the bytes can hold (a bit-packed record takes at least one bit): a larger count is read as
    // the points the bytes give, the rest reported as missing, so a header's count sizes no more than the file. A record
    // whose fields are all constant takes no bits at all, so there the count stands (its points are the constant)
    let effective = if fields.iter().any(|f| f.kind != Kind::Const) { count.min(8.0 * len) } else { count };
    let mut channels: Vec<Channel> = fields.iter().map(|f| Channel::new(f.clone(), effective as usize)).collect();
    let short = |c: &Channel| (c.n as f64) < count;
    while p < end && channels.iter().any(short) {
        if p + 6.0 > end {
            break;
        }
        let pi = p as usize;
        let ty = byte_at(p);
        let plen = read_u16(logical, pi + 2) as f64 + 1.0;
        let streams = read_u16(logical, pi + 4) as f64;
        if p + plen > end {
            return Err("a packet runs past the end of its binary section".to_string());
        }
        if ty == Some(DATA_PACKET) {
            if streams != fields.len() as f64 {
                return Err(format!("a data packet has {} bytestreams for {} fields", s(streams), fields.len()));
            }
            let mut sp = p + 6.0 + 2.0 * streams;
            if sp > p + plen {
                return Err("a data packet is too short for its bytestream lengths".to_string());
            }
            for k in 0..(streams as usize) {
                let l = read_u16(logical, pi + 6 + 2 * k) as f64;
                if sp + l > p + plen {
                    return Err("a bytestream runs past its data packet".to_string());
                }
                channels[k].feed(logical, sp as usize, (sp + l) as usize);
                sp += l;
            }
        }
        // An index packet (0) or an empty one is skipped by its length.
        p += plen;
    }
    let got = channels.iter().map(|c| c.n as f64).fold(f64::INFINITY, js::min);
    if got < count {
        warnings.push(format!("the data has {} of the {} points the scan declares; the rest are left out", s(got), s(count)));
    }
    Ok(channels
        .into_iter()
        .map(|c| if got == count { c.out } else { c.out[..got as usize].to_vec() })
        .collect())
}

/// The pose's translation and unit quaternion (w, x, y, z), or None when the scan has none.
struct Pose {
    t: [f64; 3],
    q: [f64; 4],
}

fn pose_of(scan: &XmlNode) -> Option<Pose> {
    let pose = child(scan, "pose")?;
    let tr = child(pose, "translation");
    let ro = child(pose, "rotation");
    let t = [
        number_of(text_of(kid(tr, "x")), 0.0),
        number_of(text_of(kid(tr, "y")), 0.0),
        number_of(text_of(kid(tr, "z")), 0.0),
    ];
    let q = [
        number_of(text_of(kid(ro, "w")), 1.0),
        number_of(text_of(kid(ro, "x")), 0.0),
        number_of(text_of(kid(ro, "y")), 0.0),
        number_of(text_of(kid(ro, "z")), 0.0),
    ];
    let len = js::hypot(&q);
    let q = if len > 0.0 { [q[0] / len, q[1] / len, q[2] / len, q[3] / len] } else { [1.0, 0.0, 0.0, 0.0] };
    Some(Pose { t, q })
}

/// One scan's points, in the file's frame with its pose applied, plus its colour and intensity.
struct ScanCloud {
    count: usize,
    xyz: Vec<f64>,
    rgb: Option<Vec<u8>>,
    intensity: Option<Vec<u16>>,
}

/// read.ts's readScan.
fn read_scan(logical: &[u8], points: &XmlNode, scan: &XmlNode, warnings: &mut Vec<String>) -> R<ScanCloud> {
    let record_count = number_of(attr(points, "recordCount"), 0.0);
    let file_offset = number_of(attr(points, "fileOffset"), 0.0);
    let prototype = child(points, "prototype").ok_or_else(|| "it has no prototype".to_string())?;
    if child(points, "codecs").is_some_and(|c| !c.children.is_empty()) {
        return Err("it names codecs other than the default bit packing, which Rodeo does not read".to_string());
    }
    let fields: Vec<Field> = prototype.children.iter().map(field_of).collect::<R<Vec<Field>>>()?;
    let mut by_name: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for (i, f) in fields.iter().enumerate() {
        by_name.insert(f.name.as_str(), i);
    }
    let has = |n: &str| by_name.contains_key(n);
    let cart = has("cartesianX") && has("cartesianY") && has("cartesianZ");
    let sph = has("sphericalRange") && has("sphericalAzimuth") && has("sphericalElevation");
    if !cart && !sph {
        return Err("it has no Cartesian or spherical positions".to_string());
    }
    if record_count == 0.0 {
        return Ok(ScanCloud { count: 0, xyz: Vec::new(), rgb: None, intensity: None });
    }
    // a count is a whole, non-negative number: the arrays are sized by it
    if !is_int(record_count) || record_count < 0.0 {
        return Err(format!("the scan declares {} points, which is not a count", s(record_count)));
    }

    let cols = decode_scan(logical, to_logical(file_offset), record_count, &fields, warnings)?;
    let n = cols[0].len();
    let at = |name: &str| -> Option<&Vec<f64>> { by_name.get(name).map(|&i| &cols[i]) };
    let mut xyz = vec![0.0f64; n * 3];
    if cart {
        let (cx, cy, cz) = (at("cartesianX").unwrap(), at("cartesianY").unwrap(), at("cartesianZ").unwrap());
        for i in 0..n {
            xyz[i * 3] = cx[i];
            xyz[i * 3 + 1] = cy[i];
            xyz[i * 3 + 2] = cz[i];
        }
    } else {
        let (r, az, el) = (at("sphericalRange").unwrap(), at("sphericalAzimuth").unwrap(), at("sphericalElevation").unwrap());
        for i in 0..n {
            xyz[i * 3] = r[i] * js::cos(el[i]) * js::cos(az[i]);
            xyz[i * 3 + 1] = r[i] * js::cos(el[i]) * js::sin(az[i]);
            xyz[i * 3 + 2] = r[i] * js::sin(el[i]);
        }
    }

    // A point whose invalid state is not 0 has no position: it is left out.
    let invalid = at("cartesianInvalidState").or_else(|| at("sphericalInvalidState"));
    let mut keep = vec![1u8; n];
    let mut dropped = 0usize;
    if let Some(inv) = invalid {
        for i in 0..n {
            if inv[i] != 0.0 {
                keep[i] = 0;
                dropped += 1;
            }
        }
    }
    if dropped > 0 {
        warnings.push(format!("{dropped} points with an invalid state left out"));
    }

    // The pose moves each scan's points into the file's frame.
    let pose = pose_of(scan);
    let [w, x, y, z] = pose.as_ref().map_or([1.0, 0.0, 0.0, 0.0], |p| p.q);
    let t = pose.as_ref().map_or([0.0, 0.0, 0.0], |p| p.t);
    let rot = [
        1.0 - 2.0 * (y * y + z * z),
        2.0 * (x * y - z * w),
        2.0 * (x * z + y * w),
        2.0 * (x * y + z * w),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z - x * w),
        2.0 * (x * z - y * w),
        2.0 * (y * z + x * w),
        1.0 - 2.0 * (x * x + y * y),
    ];

    let kept = n - dropped;
    let mut out_xyz = vec![0.0f64; kept * 3];
    // colour and intensity, mapped by the scan's limits (or the field's own range)
    let colour_fields = [at("colorRed"), at("colorGreen"), at("colorBlue")];
    let mut rgb = match colour_fields {
        [Some(_), Some(_), Some(_)] => Some(vec![0u8; kept * 3]),
        _ => None,
    };
    let intensity_col = at("intensity");
    let mut intensity = intensity_col.map(|_| vec![0u16; kept]);
    let limits = child(scan, "colorLimits");
    let ilimits = child(scan, "intensityLimits");
    // A colour channel's range: the scan's colorLimits, else the field's own minimum and maximum (0..1 for a float,
    // 0..255 for an integer that gives none).
    let colour_range = |name: &str, limit: &str| -> (f64, f64) {
        let f = by_name.get(name).map(|&i| &fields[i]);
        let is_float = f.is_some_and(|f| f.kind == Kind::F32 || f.kind == Kind::F64);
        let lo = limit_of(kid(limits, &format!("{limit}Minimum")), f.and_then(|f| f.min).unwrap_or(0.0));
        let hi = limit_of(
            kid(limits, &format!("{limit}Maximum")),
            f.and_then(|f| f.max).unwrap_or(if is_float { 1.0 } else { 255.0 }),
        );
        (lo, hi)
    };
    let colour_ranges = [colour_range("colorRed", "colorRed"), colour_range("colorGreen", "colorGreen"), colour_range("colorBlue", "colorBlue")];
    let i_range: (f64, f64) = {
        let f = by_name.get("intensity").map(|&i| &fields[i]);
        let lo = limit_of(kid(ilimits, "intensityMinimum"), f.and_then(|f| f.min).unwrap_or(0.0));
        let hi = limit_of(kid(ilimits, "intensityMaximum"), f.and_then(|f| f.max).unwrap_or(1.0));
        (lo, hi)
    };

    let mut j = 0usize;
    for i in 0..n {
        if keep[i] == 0 {
            continue;
        }
        let (px, py, pz) = (xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]);
        out_xyz[j * 3] = rot[0] * px + rot[1] * py + rot[2] * pz + t[0];
        out_xyz[j * 3 + 1] = rot[3] * px + rot[4] * py + rot[5] * pz + t[1];
        out_xyz[j * 3 + 2] = rot[6] * px + rot[7] * py + rot[8] * pz + t[2];
        if let Some(rgb) = rgb.as_mut() {
            for c in 0..3 {
                let (lo, hi) = colour_ranges[c];
                let v = colour_fields[c].as_ref().map_or(0.0, |col| col[i]);
                let scaled = if hi > lo { ((v - lo) / (hi - lo)) * 255.0 } else { v };
                rgb[j * 3 + c] = js::max(0.0, js::min(255.0, js::round(scaled))) as u8;
            }
        }
        if let (Some(intensity), Some(col)) = (intensity.as_mut(), intensity_col) {
            let (lo, hi) = i_range;
            let scaled = if hi > lo { ((col[i] - lo) / (hi - lo)) * 65535.0 } else { 0.0 };
            intensity[j] = js::max(0.0, js::min(65535.0, js::round(scaled))) as u16;
        }
        j += 1;
    }
    Ok(ScanCloud { count: kept, xyz: out_xyz, rgb, intensity })
}

/// read.ts's parseE57: one point cloud of every scan, in the file's frame (metres) with each pose applied, as the
/// PointCloud's Value. Errors with the message read.ts throws for a file it cannot read.
pub fn parse_e57(bytes: &[u8]) -> R<Value> {
    if bytes.len() < 48 {
        return Err(format!("not an E57 file: {} bytes is shorter than the 48-byte header", bytes.len()));
    }
    if js::decode_utf8(&bytes[0..8]) != "ASTM-E57" {
        return Err("not an E57 file: no ASTM-E57 signature at its start".to_string());
    }
    let u32_at = |at: usize| u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
    let major = u32_at(8);
    let minor = u32_at(12);
    let file_length = read_u64(bytes, 16) as f64;
    let xml_physical = read_u64(bytes, 24) as f64;
    let xml_length = read_u64(bytes, 32) as f64;
    let page_size = read_u64(bytes, 40) as f64;
    if major != 1 {
        return Err(format!("E57 {major}.{minor} is not a version Rodeo reads (E57 1.0)"));
    }
    if page_size != PAGE as f64 {
        return Err(format!("E57 page size {} is not the 1024 bytes the standard sets", s(page_size)));
    }
    if file_length > bytes.len() as f64 {
        return Err(format!(
            "the file is {} bytes but its header says {}: the file is short or truncated",
            bytes.len(),
            s(file_length)
        ));
    }
    if bytes.len() % PAGE != 0 {
        return Err(format!("the file is {} bytes, not a whole number of 1024-byte pages", bytes.len()));
    }

    // The logical bytes: every page's 1020 data bytes, its CRC-32C (stored big-endian) checked.
    let table = crc_table();
    let pages = bytes.len() / PAGE;
    let mut logical = vec![0u8; pages * PAGE_DATA];
    let mut warnings: Vec<String> = Vec::new();
    let mut bad_pages = 0usize;
    for pg in 0..pages {
        let at = pg * PAGE;
        logical[pg * PAGE_DATA..(pg + 1) * PAGE_DATA].copy_from_slice(&bytes[at..at + PAGE_DATA]);
        let stored = u32::from_be_bytes([bytes[at + PAGE_DATA], bytes[at + PAGE_DATA + 1], bytes[at + PAGE_DATA + 2], bytes[at + PAGE_DATA + 3]]);
        if crc32c(&table, bytes, at, at + PAGE_DATA) != stored {
            bad_pages += 1;
        }
    }
    if bad_pages > 0 {
        warnings.push(format!("{bad_pages} pages fail their checksum; their data is read as it is"));
    }

    // The XML section is the xmlLength logical bytes at the physical offset, with no header of its own.
    let xml_at = to_logical(xml_physical);
    if xml_at + xml_length > logical.len() as f64 {
        return Err("the XML section runs past the end of the file".to_string());
    }
    let (xa, xb) = (xml_at as usize, (xml_at + xml_length) as usize);
    let xml_text = js::decode_utf8(&logical[xa..xb]);
    let root = parse_xml(&xml_text)?;
    if root.name != "e57Root" {
        return Err(format!("the XML root is <{}>, not <e57Root>", root.name));
    }

    let images = child(&root, "images2D");
    let image_count = kids_named(images, "vectorChild").len();
    if image_count > 0 {
        warnings.push(format!("{image_count} 2D images counted, not read"));
    }
    let crs_text = text_of(child(&root, "coordinateMetadata")).map(js::trim).unwrap_or("").to_string();

    let mut xs: Vec<Vec<f64>> = Vec::new();
    let mut colours: Vec<Option<Vec<u8>>> = Vec::new();
    let mut intensities: Vec<Option<Vec<u16>>> = Vec::new();
    let mut total = 0usize;
    let scans = kids_named(child(&root, "data3D"), "vectorChild");
    if scans.is_empty() {
        warnings.push("the file has no scans".to_string());
    }
    for scan in scans {
        // child(scan,"name")?.text.trim() || child(scan,"guid")?.text.trim() || "scan"
        let named = text_of(child(scan, "name")).map(js::trim).filter(|t| !t.is_empty());
        let guid = text_of(child(scan, "guid")).map(js::trim).filter(|t| !t.is_empty());
        let label = named.or(guid).unwrap_or("scan").to_string();
        let points = child(scan, "points");
        let compressed = points.filter(|p| attr(p, "type") == Some("CompressedVector"));
        let Some(points) = compressed else {
            warnings.push(format!("scan \"{label}\" has no compressed points; left out"));
            continue;
        };
        let mut scan_warnings: Vec<String> = Vec::new();
        match read_scan(&logical, points, scan, &mut scan_warnings) {
            Ok(cloud) => {
                for w in scan_warnings {
                    warnings.push(format!("scan \"{label}\": {w}"));
                }
                if cloud.count == 0 {
                    continue;
                }
                xs.push(cloud.xyz);
                colours.push(cloud.rgb);
                intensities.push(cloud.intensity);
                total += cloud.count;
            }
            Err(e) => warnings.push(format!("scan \"{label}\" left out: {e}")),
        }
    }

    let mut xyz = vec![0.0f64; total * 3];
    let any_colour = colours.iter().any(|c| c.is_some());
    let any_intensity = intensities.iter().any(|c| c.is_some());
    let mut rgb = if any_colour { Some(vec![0u8; total * 3]) } else { None };
    let mut intensity = if any_intensity { Some(vec![0u16; total]) } else { None };
    let mut at = 0usize;
    for s_i in 0..xs.len() {
        xyz[at * 3..at * 3 + xs[s_i].len()].copy_from_slice(&xs[s_i]);
        let n = xs[s_i].len() / 3;
        if let (Some(rgb), Some(c)) = (rgb.as_mut(), colours[s_i].as_ref()) {
            rgb[at * 3..at * 3 + c.len()].copy_from_slice(c);
        }
        if let (Some(intensity), Some(i)) = (intensity.as_mut(), intensities[s_i].as_ref()) {
            intensity[at..at + i.len()].copy_from_slice(i);
        }
        at += n;
    }
    if any_colour && colours.iter().any(|c| c.is_none()) {
        warnings.push("some scans have no colour; their points are black".to_string());
    }
    if any_intensity && intensities.iter().any(|c| c.is_none()) {
        warnings.push("some scans have no intensity; their points are 0".to_string());
    }
    if total == 0 {
        warnings.push("the file has no points".to_string());
    }

    let mut cloud = Obj::new()
        .set("version", format!("E57 {major}.{minor}").as_str())
        .set("count", total as f64)
        .set("xyz", Value::F64s(xyz))
        .set("mm", 1000.0)
        .set("warnings", Value::Arr(warnings.iter().map(|w| Value::Str(w.clone())).collect()));
    if let Some(rgb) = rgb {
        cloud = cloud.set("rgb", Value::Bytes(rgb));
    }
    if let Some(intensity) = intensity {
        cloud = cloud.set("intensity", Value::U16s(intensity));
    }
    if !crs_text.is_empty() {
        cloud = cloud.set("crs", crs_text.as_str());
    }
    Ok(cloud.into())
}
