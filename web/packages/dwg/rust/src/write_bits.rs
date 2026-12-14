//! dwgBits.ts's BitWriter, crc16 and the sentinels, and write.ts's object map, section and object framing (the parts of
//! the writer that turn fields into bits and bytes). Step for step: the same bits, the same bytes, the same errors.

use rodeo_format::js;

pub type R<T> = Result<T, String>;

/// A handle reference's code, as dwgBits.ts's HANDLE names them.
pub const HANDLE_SOFT_OWNER: f64 = 2.0;
pub const HANDLE_HARD_OWNER: f64 = 3.0;
pub const HANDLE_SOFT_POINTER: f64 = 4.0;
pub const HANDLE_HARD_POINTER: f64 = 5.0;

/// A double's eight little-endian bytes as `DataView.setFloat64(0, v, true)` writes them. V8 writes a NaN as the
/// canonical quiet NaN, so every NaN gives the same bytes here.
pub fn double_bytes(v: f64) -> [u8; 8] {
    if v.is_nan() {
        return 0x7ff8_0000_0000_0000u64.to_le_bytes();
    }
    v.to_le_bytes()
}

/// `Object.is(a, b)`.
pub fn same_value(a: f64, b: f64) -> bool {
    if a.is_nan() || b.is_nan() {
        return a.is_nan() && b.is_nan();
    }
    a == b && a.is_sign_negative() == b.is_sign_negative()
}

/// `x & 0xff` as an unsigned byte (ToInt32, then the low eight bits: a Uint8Array store gives the same).
pub fn to_byte(x: f64) -> u8 {
    (js::to_int32(x) & 0xff) as u8
}

/// A point of three numbers (a 3BD's x, y and z).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Vec3 {
    pub const fn new(x: f64, y: f64, z: f64) -> Vec3 {
        Vec3 { x, y, z }
    }
}

/// `Number.isInteger`.
pub fn is_integer(v: f64) -> bool {
    v.is_finite() && v.trunc() == v
}

/// The bit stream being written: bytes filled from the top bit down, with the count of bits written.
#[derive(Default, Clone)]
pub struct BitWriter {
    bytes: Vec<u8>,
    count: usize,
}

impl BitWriter {
    pub fn new() -> BitWriter {
        BitWriter { bytes: Vec::new(), count: 0 }
    }

    /// The number of bits written so far.
    pub fn length(&self) -> usize {
        self.count
    }

    #[inline]
    fn push_bit(&mut self, on: bool) {
        let p = self.count;
        self.count += 1;
        if p & 7 == 0 {
            self.bytes.push(0);
        }
        if on {
            self.bytes[p >> 3] |= 0x80 >> (p & 7);
        }
    }

    /// One bit for a boolean.
    pub fn bit(&mut self, on: bool) {
        self.push_bit(on);
    }

    /// One bit for a number (`v !== 0`: NaN is on).
    pub fn bit_n(&mut self, v: f64) {
        self.push_bit(v != 0.0);
    }

    /// BB: two bits, the high one first.
    pub fn bb(&mut self, v: f64) -> R<()> {
        if v < 0.0 || v > 3.0 || !is_integer(v) {
            return Err(format!("a two-bit code cannot hold {}", js::num_to_string(v)));
        }
        let x = v as u32;
        self.push_bit(x & 2 != 0);
        self.push_bit(x & 1 != 0);
        Ok(())
    }

    /// RC: eight bits as a raw byte.
    pub fn rc(&mut self, v: f64) {
        self.rc_byte(to_byte(v));
    }

    fn rc_byte(&mut self, b: u8) {
        for k in (0..8).rev() {
            self.push_bit((b >> k) & 1 != 0);
        }
    }

    /// RS: a 16-bit little-endian value.
    pub fn rs(&mut self, v: f64) {
        let u = (js::to_int32(v) as u32) & 0xffff;
        self.rc_byte((u & 0xff) as u8);
        self.rc_byte((u >> 8) as u8);
    }

    /// RL: a 32-bit little-endian value.
    pub fn rl(&mut self, v: f64) {
        let u = js::to_uint32(v);
        self.rc_byte((u & 0xff) as u8);
        self.rc_byte(((u >> 8) & 0xff) as u8);
        self.rc_byte(((u >> 16) & 0xff) as u8);
        self.rc_byte((u >> 24) as u8);
    }

    /// RD: a raw little-endian double.
    pub fn rd(&mut self, v: f64) {
        for b in double_bytes(v) {
            self.rc_byte(b);
        }
    }

    /// BS: a bit short, coded 00 (16 bits), 01 (one byte), 10 (zero) or 11 (256).
    pub fn bs(&mut self, v: f64) -> R<()> {
        if v == 0.0 {
            self.bb(2.0)?;
        } else if v == 256.0 {
            self.bb(3.0)?;
        } else if v > 0.0 && v < 256.0 {
            self.bb(1.0)?;
            self.rc(v);
        } else {
            self.bb(0.0)?;
            self.rs(v);
        }
        Ok(())
    }

    /// BL: a bit long, coded 00 (32 bits), 01 (one byte), 10 (zero).
    pub fn bl(&mut self, v: f64) -> R<()> {
        if v == 0.0 {
            self.bb(2.0)?;
        } else if v > 0.0 && v < 256.0 {
            self.bb(1.0)?;
            self.rc(v);
        } else {
            self.bb(0.0)?;
            self.rl(v);
        }
        Ok(())
    }

    /// BD: a bit double, coded 00 (raw), 01 (1.0) or 10 (0.0).
    pub fn bd(&mut self, v: f64) -> R<()> {
        if v == 1.0 {
            self.bb(1.0)?;
        } else if v == 0.0 {
            self.bb(2.0)?;
        } else {
            self.bb(0.0)?;
            self.rd(v);
        }
        Ok(())
    }

    /// DD: a double as a change to a default (00 the default, 01, 10 or 11 raw).
    pub fn dd(&mut self, v: f64, def: f64) -> R<()> {
        if same_value(v, def) {
            return self.bb(0.0);
        }
        let vb = double_bytes(v);
        let db = double_bytes(def);
        if vb[4..8] == db[4..8] {
            self.bb(1.0)?;
            for &b in &vb[0..4] {
                self.rc_byte(b);
            }
        } else if vb[6] == db[6] && vb[7] == db[7] {
            self.bb(2.0)?;
            self.rc_byte(vb[4]);
            self.rc_byte(vb[5]);
            for &b in &vb[0..4] {
                self.rc_byte(b);
            }
        } else {
            self.bb(3.0)?;
            self.rd(v);
        }
        Ok(())
    }

    /// 2RD: two raw doubles.
    pub fn rd2(&mut self, x: f64, y: f64) {
        self.rd(x);
        self.rd(y);
    }

    /// 3BD: three bit doubles.
    pub fn bd3(&mut self, p: Vec3) -> R<()> {
        self.bd(p.x)?;
        self.bd(p.y)?;
        self.bd(p.z)
    }

    /// BT: a thickness, one bit for zero, else a bit double.
    pub fn bt(&mut self, v: f64) -> R<()> {
        if v == 0.0 {
            self.bit(true);
        } else {
            self.bit(false);
            self.bd(v)?;
        }
        Ok(())
    }

    /// BE: an extrusion, one bit for the normal (0, 0, 1), else three bit doubles.
    pub fn be(&mut self, n: Vec3) -> R<()> {
        if n.x == 0.0 && n.y == 0.0 && n.z == 1.0 {
            self.bit(true);
            Ok(())
        } else {
            self.bit(false);
            self.bd3(n)
        }
    }

    /// MC: an unsigned modular char.
    pub fn mc(&mut self, v: f64) -> R<()> {
        if !is_integer(v) || v < 0.0 {
            return Err(format!("a modular char cannot hold {}", js::num_to_string(v)));
        }
        let mut groups: Vec<u32> = Vec::new();
        let mut rest = v;
        loop {
            groups.push((rest % 128.0) as u32);
            rest = (rest / 128.0).floor();
            if rest <= 0.0 {
                break;
            }
        }
        let n = groups.len();
        for (k, g) in groups.iter().enumerate() {
            self.rc_byte(if k + 1 < n { (*g | 0x80) as u8 } else { *g as u8 });
        }
        Ok(())
    }

    /// H: a handle reference: the form byte (code in the high nibble, the count of value bytes in the low), then the
    /// value big-endian with no leading zero bytes.
    pub fn h(&mut self, code: f64, handle: f64) -> R<()> {
        if !is_integer(handle) || handle < 0.0 {
            return Err(format!("a handle cannot be {}", js::num_to_string(handle)));
        }
        let mut bytes: Vec<u8> = Vec::new();
        let mut rest = handle;
        while rest > 0.0 {
            bytes.push((rest % 256.0) as u8);
            rest = (rest / 256.0).floor();
        }
        bytes.reverse();
        if bytes.len() > 15 {
            return Err(format!("handle {} is too large", js::num_to_string(handle)));
        }
        let form = ((js::to_int32(code) as u32) << 4) | bytes.len() as u32;
        self.rc_byte((form & 0xff) as u8);
        for b in bytes {
            self.rc_byte(b);
        }
        Ok(())
    }

    /// TV: a 16-bit count and that many code-page bytes; a code point above 255 is written as "?".
    pub fn tv(&mut self, s: &str) -> R<()> {
        let mut bytes: Vec<u8> = Vec::with_capacity(s.len());
        for c in s.chars() {
            let cp = c as u32;
            bytes.push(if cp <= 0xff { cp as u8 } else { 0x3f });
        }
        if bytes.len() > 0x7fff {
            return Err("a text is too long for a DWG text field".to_string());
        }
        self.bs(bytes.len() as f64)?;
        for b in bytes {
            self.rc_byte(b);
        }
        Ok(())
    }

    /// Writes raw bytes from the bit the stream is on.
    pub fn raw(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.rc_byte(*b);
        }
    }

    /// Pads with zero bits to a byte boundary.
    pub fn align(&mut self) {
        while self.count % 8 != 0 {
            self.push_bit(false);
        }
    }

    /// Appends another stream's bits in order.
    pub fn append(&mut self, other: &BitWriter) {
        if self.count % 8 == 0 {
            // byte-aligned: the other's whole bytes go across as they are, then its last bits one by one
            let whole = other.count / 8;
            self.bytes.extend_from_slice(&other.bytes[..whole]);
            self.count += whole * 8;
            for p in whole * 8..other.count {
                self.push_bit((other.bytes[p >> 3] >> (7 - (p & 7))) & 1 != 0);
            }
            return;
        }
        for p in 0..other.count {
            self.push_bit((other.bytes[p >> 3] >> (7 - (p & 7))) & 1 != 0);
        }
    }

    /// The bytes written, padded with zero bits to a whole byte.
    pub fn finish(&self) -> Vec<u8> {
        self.bytes.clone()
    }
}

/// CRC-16 with the reflected polynomial 0xA001 from the seed.
pub fn crc16(bytes: &[u8], seed: u32) -> u32 {
    let mut c = seed;
    for &x in bytes {
        let mut t = (c ^ x as u32) & 0xff;
        for _ in 0..8 {
            t = if t & 1 != 0 { (t >> 1) ^ 0xa001 } else { t >> 1 };
        }
        c = ((c >> 8) ^ t) & 0xffff;
    }
    c
}

/// R2000's CRC seed.
pub const CRC_SEED: u32 = 0xc0c1;

/// The sentinels (dwgBits.ts SENTINEL).
pub const HEADER_START: [u8; 16] = [0xcf, 0x7b, 0x1f, 0x23, 0xfd, 0xde, 0x38, 0xa9, 0x5f, 0x7c, 0x68, 0xb8, 0x4e, 0x6d, 0x33, 0x5f];
pub const HEADER_END: [u8; 16] = [0x30, 0x84, 0xe0, 0xdc, 0x02, 0x21, 0xc7, 0x56, 0xa0, 0x83, 0x97, 0x47, 0xb1, 0x92, 0xcc, 0xa0];
pub const CLASSES_START: [u8; 16] = [0x8d, 0xa1, 0xc4, 0xb8, 0xc4, 0xa9, 0xf8, 0xc5, 0xc0, 0xdc, 0xf4, 0x5f, 0xe7, 0xcf, 0xb6, 0x8a];
pub const CLASSES_END: [u8; 16] = [0x72, 0x5e, 0x3b, 0x47, 0x3b, 0x56, 0x07, 0x3a, 0x3f, 0x23, 0x0b, 0xa0, 0x18, 0x30, 0x49, 0x75];
pub const FILE_HEADER_END: [u8; 16] = [0x95, 0xa0, 0x4e, 0x28, 0x99, 0x82, 0x1a, 0xe5, 0x5e, 0x41, 0xe0, 0x5f, 0x9d, 0x3a, 0x4d, 0x00];
pub const IMAGE_START: [u8; 16] = [0x1f, 0x25, 0x6d, 0x07, 0xd4, 0x36, 0x28, 0x28, 0x9d, 0x57, 0xca, 0x3f, 0x9d, 0x44, 0x10, 0x2b];

/// An unsigned step: seven bits a byte, low first, the high bit on while more bytes follow.
fn unsigned_step(v: f64, out: &mut Vec<f64>) {
    let mut r = v;
    loop {
        let low = r % 128.0;
        r = (r / 128.0).floor();
        out.push(if r > 0.0 { low + 128.0 } else { low });
        if r <= 0.0 {
            break;
        }
    }
}

/// A signed step as the object map carries it: continuation bytes of seven bits, then six bits with 0x40 for negative.
fn signed_step(v: f64, out: &mut Vec<f64>) {
    let mut r = v.abs();
    while r >= 64.0 {
        out.push(((js::to_int32(r) & 0x7f) | 0x80) as f64);
        r = (r / 128.0).floor();
    }
    out.push(r + if v < 0.0 { 64.0 } else { 0.0 });
}

/// One run of the object map: a big-endian size, the body, a big-endian CRC.
fn map_run(body: &[u8], out: &mut Vec<u8>) {
    let size = body.len() + 2;
    let mut head: Vec<u8> = vec![(size >> 8) as u8, (size & 0xff) as u8];
    head.extend_from_slice(body);
    let c = crc16(&head, CRC_SEED);
    out.extend_from_slice(&head);
    out.push((c >> 8) as u8);
    out.push((c & 0xff) as u8);
}

/// The object map: runs of at most 2032 bytes; then an empty run.
pub fn object_map_bytes(entries: &[(f64, f64)]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut body: Vec<u8> = Vec::new();
    let mut prev_handle = 0.0;
    let mut prev_at = 0.0;
    let mut steps: Vec<f64> = Vec::new();
    for &(handle, at) in entries {
        steps.clear();
        unsigned_step(handle - prev_handle, &mut steps);
        signed_step(at - prev_at, &mut steps);
        if body.len() + steps.len() > 2030 {
            map_run(&body, &mut out);
            body.clear();
            // each run counts its steps from handle 0 at place 0, as the reader (and AutoCAD's files) count them
            steps.clear();
            unsigned_step(handle, &mut steps);
            signed_step(at, &mut steps);
        }
        body.extend(steps.iter().map(|s| to_byte(*s)));
        prev_handle = handle;
        prev_at = at;
    }
    if !body.is_empty() {
        map_run(&body, &mut out);
    }
    map_run(&[], &mut out);
    out
}

/// A section as the file carries it: the start sentinel, the size, the data, the CRC over the size and data, the end sentinel.
pub fn section_bytes(start: &[u8], data: &[u8], end: &[u8]) -> Vec<u8> {
    let mut body: Vec<u8> = Vec::with_capacity(4 + data.len());
    body.extend_from_slice(&(data.len() as u32).to_le_bytes());
    body.extend_from_slice(data);
    let c = crc16(&body, CRC_SEED);
    let mut out = Vec::with_capacity(start.len() + body.len() + 2 + end.len());
    out.extend_from_slice(start);
    out.extend_from_slice(&body);
    out.push((c & 0xff) as u8);
    out.push((c >> 8) as u8);
    out.extend_from_slice(end);
    out
}

/// An object as its bytes: its size (MS), then the type, the bit count from the type to the handle stream (RL), its
/// handle, no extended data, the graphic flag of an entity, the data and the handle stream, padded to a byte; then its CRC.
pub fn object_bytes(ty: f64, handle: f64, entity: bool, data: &BitWriter, handles: &BitWriter) -> R<Vec<u8>> {
    let prefix = |bits: f64| -> R<BitWriter> {
        let mut p = BitWriter::new();
        p.bs(ty)?;
        p.rl(bits);
        p.h(0.0, handle)?;
        p.bs(0.0)?;
        if entity {
            p.bit(false);
        }
        Ok(p)
    };
    let head_bits = prefix(0.0)?.length();
    let mut full = prefix((head_bits + data.length()) as f64)?;
    full.append(data);
    full.append(handles);
    let body = full.finish();
    let size = body.len();
    if size as f64 >= 2f64.powi(30) {
        return Err(format!("an object of {} bytes is too large for a DWG object", size));
    }
    let mut with_size: Vec<u8> = if size < 0x8000 {
        vec![(size & 0xff) as u8, (size >> 8) as u8]
    } else {
        vec![(size & 0xff) as u8, (((size >> 8) & 0x7f) | 0x80) as u8, ((size >> 15) & 0xff) as u8, (size >> 23) as u8]
    };
    with_size.extend_from_slice(&body);
    let c = crc16(&with_size, CRC_SEED);
    with_size.push((c & 0xff) as u8);
    with_size.push((c >> 8) as u8);
    Ok(with_size)
}
