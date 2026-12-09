//! ../../src/jpeg.ts in Rust, step for step: decodeJpeg (a JPEG as top-down RGB) and decodeJpegSamples (as gray, RGB or
//! CMYK, the file's own samples). Sequential (SOF0, SOF1) and progressive (SOF2) Huffman JPEGs, 8 bits a sample, with
//! restart intervals, Adobe's transform flag and fancy upsampling of halved chroma, as the TypeScript does them. The
//! arithmetic is the TypeScript's, in its order: the IDCT's Float64 sums, Math.round (js::round), the cosines from the
//! engine (js::cos), and Int16Array and Uint8Array stores wrapping as they do.
//! Operations (op 1000 + these): 0 decodeJpeg(bytes) gives { width, height, rgb }; 1 decodeJpegSamples(bytes) gives
//! { width, height, comps, samples }. A file's errors are the TypeScript's messages.

use rodeo_format::{js, Obj, Value};

/// Decoded pixels: top-down RGB, three bytes a pixel.
#[derive(Clone, Debug, PartialEq)]
pub struct JpegPixels {
    pub width: usize,
    pub height: usize,
    pub rgb: Vec<u8>,
}

/// Decoded samples: top-down, `comps` bytes a pixel (1 gray, 3 RGB, 4 CMYK).
#[derive(Clone, Debug, PartialEq)]
pub struct JpegSamples {
    pub width: usize,
    pub height: usize,
    pub comps: usize,
    pub samples: Vec<u8>,
}

/// The natural (row by row) index of each of a block's 64 coefficients, in the zigzag order the file codes them.
const ZIGZAG: [usize; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

/// A Huffman table as Annex C builds its canonical codes: per code length, the first code, the last code (-1 for none)
/// and the index of the first symbol.
#[derive(Clone, Debug)]
struct Huffman {
    min_code: [i32; 17],
    max_code: [i32; 17],
    val_ptr: [i32; 17],
    symbols: Vec<u8>,
}

#[derive(Clone, Debug)]
struct Component {
    /// the component's id; None where the file ends before it (JavaScript's undefined, which a scan can match)
    id: Option<u8>,
    h: usize,
    v: usize,
    tq: usize,
    dc: Option<Huffman>,
    ac: Option<Huffman>,
    /// the coefficients in natural order, 64 a block, blocks row by row over the whole MCU grid
    coef: Vec<i16>,
    blocks_per_line: usize,
    blocks_per_column: usize,
    pred: f64,
}

#[derive(Clone, Debug)]
struct Frame {
    width: usize,
    height: usize,
    /// a progressive (SOF2) frame, whose scans add to the coefficients instead of each holding whole blocks
    progressive: bool,
    comps: Vec<Component>,
    hmax: usize,
    vmax: usize,
}

/// The byte at `i`, or 0 past the end (where the TypeScript's undefined reads as 0 in every place this file uses it).
fn byte(b: &[u8], i: usize) -> u8 {
    b.get(i).copied().unwrap_or(0)
}

/// The byte at `i`, or None past the end.
fn byte_opt(b: &[u8], i: usize) -> Option<u8> {
    b.get(i).copied()
}

/// `(bytes[o] << 8) | bytes[o + 1]`
fn u16_at(b: &[u8], o: usize) -> usize {
    ((byte(b, o) as usize) << 8) | byte(b, o + 1) as usize
}

/// `b.subarray(start, end)` and `b.slice(start, end)`: each end clamped to the array.
fn sub(b: &[u8], start: usize, end: usize) -> &[u8] {
    let s = start.min(b.len());
    let e = end.min(b.len()).max(s);
    &b[s..e]
}

fn ceil_div(a: usize, b: usize) -> usize {
    (a + b - 1) / b
}

/// The canonical Huffman table of the code lengths `counts` (a count past the end of `counts` is 0; a table cut short
/// has no codes past its end, as the TypeScript's NaN counts give it).
fn build_huffman(counts: &[u8], symbols: Vec<u8>) -> Huffman {
    let mut min_code = [0i32; 17];
    let mut max_code = [-1i32; 17];
    let mut val_ptr = [0i32; 17];
    let mut code: i32 = 0;
    let mut k: i32 = 0;
    for len in 1..=16 {
        let n = counts.get(len - 1).copied().unwrap_or(0) as i32;
        val_ptr[len] = k;
        min_code[len] = code;
        code += n;
        k += n;
        if n != 0 {
            max_code[len] = code - 1;
        }
        code = code.wrapping_shl(1);
    }
    Huffman { min_code, max_code, val_ptr, symbols }
}

/// Decodes a JPEG (baseline or progressive) into top-down RGB pixels. Errors with a message for a file it cannot read, and for CMYK.
pub fn decode_jpeg(bytes: &[u8]) -> Result<JpegPixels, String> {
    let (frame, quant, adobe) = read_jpeg(bytes)?;
    if frame.comps.len() == 4 {
        return Err("only one- and three-component JPEGs are read (this one has a different component count)".into());
    }
    let samples = to_samples(&frame, &quant, adobe)?;
    if frame.comps.len() == 3 {
        return Ok(JpegPixels { width: frame.width, height: frame.height, rgb: samples });
    }
    let mut rgb = vec![0u8; frame.width * frame.height * 3];
    for (i, &s) in samples.iter().enumerate() {
        rgb[3 * i] = s;
        rgb[3 * i + 1] = s;
        rgb[3 * i + 2] = s;
    }
    Ok(JpegPixels { width: frame.width, height: frame.height, rgb })
}

/// Decodes a JPEG (baseline or progressive) to its samples: gray, RGB or CMYK (see JpegSamples).
pub fn decode_jpeg_samples(bytes: &[u8]) -> Result<JpegSamples, String> {
    let (frame, quant, adobe) = read_jpeg(bytes)?;
    let comps = frame.comps.len();
    let samples = to_samples(&frame, &quant, adobe)?;
    Ok(JpegSamples { width: frame.width, height: frame.height, comps, samples })
}

/// Reads a JPEG's markers and entropy-coded data (every scan, for a progressive one) into its frame and tables.
fn read_jpeg(bytes: &[u8]) -> Result<(Frame, [Option<[i32; 64]>; 4], i32), String> {
    if bytes.len() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return Err("it isn't a JPEG".into());
    }
    let len = bytes.len();
    let mut quant: [Option<[i32; 64]>; 4] = [None, None, None, None];
    let mut dc_tables: [Option<Huffman>; 4] = [None, None, None, None];
    let mut ac_tables: [Option<Huffman>; 4] = [None, None, None, None];
    let mut frame: Option<Frame> = None;
    let mut restart_interval: usize = 0;
    let mut adobe_transform: i32 = -1;
    let mut p = 2usize;
    while p < len {
        if bytes[p] != 0xff {
            return Err("the JPEG's markers are out of step".into());
        }
        let marker = byte(bytes, p + 1);
        if marker == 0xff {
            p += 1;
            continue;
        }
        if marker == 0xd9 {
            break;
        }
        if marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            p += 2;
            continue;
        }
        if p + 4 > len {
            return Err("the JPEG is cut off in a marker".into());
        }
        let seg_len = u16_at(bytes, p + 2);
        let seg = p + 4;
        let end = p + 2 + seg_len;
        if seg_len < 2 || end > len {
            return Err("the JPEG is cut off in a segment".into());
        }
        match marker {
            0xdb => {
                // quantisation tables: a precision and an id in one byte, then 64 values (bytes, or 16-bit at precision 1)
                let mut q = seg;
                while q < end {
                    let pq = byte(bytes, q) >> 4;
                    let tq = (byte(bytes, q) & 3) as usize;
                    let mut table = [0i32; 64];
                    for k in 0..64 {
                        table[ZIGZAG[k]] = if pq != 0 { u16_at(bytes, q + 1 + 2 * k) as i32 } else { byte(bytes, q + 1 + k) as i32 };
                    }
                    quant[tq] = Some(table);
                    q += 1 + if pq != 0 { 128 } else { 64 };
                }
            }
            0xc4 => {
                // Huffman tables: a class (0 DC, 1 AC) and an id, the 16 counts of each code length, then the symbols
                let mut q = seg;
                while q < end {
                    let cls = byte(bytes, q) >> 4;
                    let id = (byte(bytes, q) & 3) as usize;
                    let counts = sub(bytes, q + 1, q + 17);
                    let total: usize = counts.iter().map(|&n| n as usize).sum();
                    let symbols = sub(bytes, q + 17, q + 17 + total).to_vec();
                    if symbols.len() < total {
                        return Err("a Huffman table is cut off".into());
                    }
                    let table = build_huffman(counts, symbols);
                    if cls != 0 {
                        ac_tables[id] = Some(table);
                    } else {
                        dc_tables[id] = Some(table);
                    }
                    q += 17 + total;
                }
            }
            0xc0 | 0xc1 | 0xc2 => {
                if byte(bytes, seg) != 8 {
                    return Err("only 8-bit JPEG samples are read".into());
                }
                let height = u16_at(bytes, seg + 1);
                let width = u16_at(bytes, seg + 3);
                let n = byte(bytes, seg + 5) as usize;
                if !(width > 0 && height > 0) || !(n == 1 || n == 3 || n == 4) {
                    return Err("only one-, three- and four-component JPEGs are read (this one has a different component count)".into());
                }
                let mut parts: Vec<(Option<u8>, usize, usize, usize)> = Vec::with_capacity(n);
                for c in 0..n {
                    let o = seg + 6 + 3 * c;
                    let hv = byte(bytes, o + 1);
                    let h = (hv >> 4) as usize;
                    let h = if h == 0 { 1 } else { h };
                    let v = (hv & 15) as usize;
                    let v = if v == 0 { 1 } else { v };
                    parts.push((byte_opt(bytes, o), h, v, (byte(bytes, o + 2) & 3) as usize));
                }
                let hmax = parts.iter().map(|c| c.1).max().unwrap_or(0);
                let vmax = parts.iter().map(|c| c.2).max().unwrap_or(0);
                let mcus_x = ceil_div(width, 8 * hmax);
                let mcus_y = ceil_div(height, 8 * vmax);
                let comps = parts
                    .iter()
                    .map(|&(id, h, v, tq)| {
                        let blocks_per_line = mcus_x * h;
                        let blocks_per_column = mcus_y * v;
                        Component { id, h, v, tq, dc: None, ac: None, coef: vec![0i16; blocks_per_line * blocks_per_column * 64], blocks_per_line, blocks_per_column, pred: 0.0 }
                    })
                    .collect();
                frame = Some(Frame { width, height, progressive: marker == 0xc2, comps, hmax, vmax });
            }
            0xc3 | 0xc5 | 0xc6 | 0xc7 | 0xc9 | 0xca | 0xcb | 0xcd | 0xce | 0xcf => {
                return Err("only baseline and progressive JPEGs are read (this one is lossless, hierarchical or arithmetic coded)".into());
            }
            0xdd => {
                restart_interval = u16_at(bytes, seg);
            }
            0xee => {
                // Adobe: the transform flag is the twelfth byte of the segment (0 for RGB, 1 for YCbCr)
                if seg_len >= 14 && byte(bytes, seg) == 0x41 && byte(bytes, seg + 1) == 0x64 && byte(bytes, seg + 2) == 0x6f {
                    adobe_transform = byte(bytes, seg + 11) as i32;
                }
            }
            0xda => {
                let fr = frame.as_mut().ok_or("a JPEG's scan comes before its frame")?;
                let ns = byte(bytes, seg) as usize;
                let mut scan: Vec<usize> = Vec::with_capacity(ns);
                for s in 0..ns {
                    let cid = byte_opt(bytes, seg + 1 + 2 * s);
                    let tables = byte(bytes, seg + 2 + 2 * s) as usize;
                    let idx = fr.comps.iter().position(|c| c.id == cid).ok_or("a scan names a component the frame lacks")?;
                    fr.comps[idx].dc = if (tables >> 4) < 4 { dc_tables[tables >> 4].clone() } else { None };
                    fr.comps[idx].ac = if (tables & 15) < 4 { ac_tables[tables & 15].clone() } else { None };
                    scan.push(idx);
                }
                // a baseline scan covers every coefficient; a progressive one names its spectral band and bit position.
                // A band byte past the file is undefined: it passes the checks, and the scan reads nothing.
                let mut ss: Option<usize> = Some(0);
                let mut se: Option<usize> = Some(63);
                let mut ah = 0usize;
                let mut al = 0usize;
                if fr.progressive {
                    ss = byte_opt(bytes, seg + 1 + 2 * ns).map(|v| v as usize);
                    se = byte_opt(bytes, seg + 2 + 2 * ns).map(|v| v as usize);
                    ah = (byte(bytes, seg + 3 + 2 * ns) >> 4) as usize;
                    al = (byte(bytes, seg + 3 + 2 * ns) & 15) as usize;
                    // the DC band is coded alone (and in one scan), an AC band is one component's, and no band passes 63
                    let se_big = se.is_some_and(|v| v > 63);
                    let ss_past_se = matches!((ss, se), (Some(a), Some(b)) if a > b);
                    let dc_with_band = ss == Some(0) && se != Some(0);
                    let ac_with_many = ss.is_some_and(|v| v > 0) && scan.len() != 1;
                    if se_big || ss_past_se || dc_with_band || ac_with_many || ah > 13 || al > 13 {
                        return Err("a progressive JPEG scan has a spectral band or bit position it can't use".into());
                    }
                }
                let kind = if !fr.progressive {
                    Kind::Baseline
                } else if ss.is_none() || se.is_none() {
                    Kind::Nothing
                } else if ss == Some(0) {
                    if ah == 0 {
                        Kind::DcFirst
                    } else {
                        Kind::DcRefine
                    }
                } else if ah == 0 {
                    Kind::AcFirst
                } else {
                    Kind::AcRefine
                };
                let band = Band { ss: ss.unwrap_or(0), se: se.unwrap_or(0), al };
                p = decode_scan(bytes, end, &scan, fr, restart_interval, kind, band)?;
                continue;
            }
            _ => {}
        }
        p = end;
    }
    let frame = frame.ok_or("the JPEG has no frame")?;
    Ok((frame, quant, adobe_transform))
}

/// Which of the five block decoders a scan uses (jdhuff.c and jdphuff.c's), or none for a band the file leaves undefined.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Baseline,
    DcFirst,
    DcRefine,
    AcFirst,
    AcRefine,
    Nothing,
}

#[derive(Clone, Copy, Debug)]
struct Band {
    ss: usize,
    se: usize,
    al: usize,
}

/// The bit reader of one scan: stuffed bytes read as 0xff, a marker ends the data (zeros follow it).
struct Bits<'a> {
    bytes: &'a [u8],
    pos: usize,
    buf: u32,
    bits: u32,
    at_marker: bool,
    /// progressive AC scans: the blocks still to come that have no coefficients left in this band (an end-of-band run)
    eobrun: i64,
}

impl Bits<'_> {
    fn bit(&mut self) -> u32 {
        if self.bits == 0 {
            let mut byte = 0u32;
            if !self.at_marker && self.pos < self.bytes.len() {
                if self.bytes[self.pos] == 0xff {
                    if self.bytes.get(self.pos + 1) == Some(&0) {
                        byte = 0xff;
                        self.pos += 2;
                    } else {
                        self.at_marker = true;
                    }
                } else {
                    byte = self.bytes[self.pos] as u32;
                    self.pos += 1;
                }
            }
            self.buf = byte;
            self.bits = 8;
        }
        self.bits -= 1;
        (self.buf >> self.bits) & 1
    }

    fn receive(&mut self, n: u32) -> i32 {
        let mut v: i32 = 0;
        for _ in 0..n {
            v = v.wrapping_shl(1) | self.bit() as i32;
        }
        v
    }

    /// The next Huffman symbol. A code the table holds no symbol for is an error; a symbol past the table's end is 0
    /// (what the TypeScript's undefined does in every place it is read).
    fn symbol(&mut self, t: &Option<Huffman>) -> Result<u8, String> {
        let t = t.as_ref().ok_or("a JPEG scan uses a Huffman table it does not have")?;
        let mut code: i32 = 0;
        for len in 1..=16 {
            code = code.wrapping_shl(1) | self.bit() as i32;
            if t.max_code[len] >= 0 && code <= t.max_code[len] {
                let idx = t.val_ptr[len] as i64 + code as i64 - t.min_code[len] as i64;
                return Ok(if idx >= 0 { t.symbols.get(idx as usize).copied().unwrap_or(0) } else { 0 });
            }
        }
        Err("a Huffman code in the JPEG is not in its table".into())
    }
}

/// The magnitude of a received value of `n` bits, with its sign (JPEG's EXTEND). A JavaScript number, so not wrapped.
fn extend(v: i32, n: u32) -> i64 {
    if n == 0 {
        return 0;
    }
    let v = v as i64;
    if v < 1i32.wrapping_shl(n - 1) as i64 {
        v - 1i32.wrapping_shl(n) as i64 + 1
    } else {
        v
    }
}

/// Reads the entropy-coded data of one scan into its components' coefficients; returns the offset of the next marker.
/// A baseline scan writes whole blocks. A progressive scan adds one band (ss to se) at one bit position: a first scan
/// (ah 0) writes the band's coefficients shifted left by al, a refinement scan (ah > 0) adds the next bit to coefficients
/// already there, as libjpeg's jdphuff.c does.
fn decode_scan(bytes: &[u8], start: usize, scan: &[usize], f: &mut Frame, restart: usize, kind: Kind, band: Band) -> Result<usize, String> {
    let mut r = Bits { bytes, pos: start, buf: 0, bits: 0, at_marker: false, eobrun: 0 };
    let (width, height, hmax, vmax) = (f.width, f.height, f.hmax, f.vmax);
    // a scan of one component walks that component's own blocks (its share of the image); an interleaved scan walks the MCUs
    let single = if scan.len() == 1 { Some(scan[0]) } else { None };
    let cols = match single {
        Some(i) => ceil_div(ceil_div(width * f.comps[i].h, hmax), 8),
        None => ceil_div(width, 8 * hmax),
    };
    let rows = match single {
        Some(i) => ceil_div(ceil_div(height * f.comps[i].v, vmax), 8),
        None => ceil_div(height, 8 * vmax),
    };
    for &i in scan {
        f.comps[i].pred = 0.0;
    }
    for m in 0..cols * rows {
        if restart != 0 && m > 0 && m % restart == 0 {
            // a restart: the bits left over are dropped, the predictors and any end-of-band run reset, and the marker (RST0 to RST7) is passed
            r.bits = 0;
            r.at_marker = false;
            r.eobrun = 0;
            while r.pos + 1 < bytes.len() && !(bytes[r.pos] == 0xff && (0xd0..=0xd7).contains(&bytes[r.pos + 1])) {
                r.pos += 1;
            }
            r.pos += 2;
            for &i in scan {
                f.comps[i].pred = 0.0;
            }
        }
        let my = m / cols;
        let mx = m % cols;
        match single {
            Some(i) => {
                let c = &mut f.comps[i];
                let base = (my * c.blocks_per_line + mx) * 64;
                run_block(kind, &mut r, c, base, band)?;
            }
            None => {
                for &i in scan {
                    let c = &mut f.comps[i];
                    for v in 0..c.v {
                        for h in 0..c.h {
                            let base = ((my * c.v + v) * c.blocks_per_line + mx * c.h + h) * 64;
                            run_block(kind, &mut r, c, base, band)?;
                        }
                    }
                }
            }
        }
    }
    // the scan ends at the next marker that is neither a stuffed byte nor a restart
    while r.pos + 1 < bytes.len() && !(bytes[r.pos] == 0xff && bytes[r.pos + 1] != 0 && !(0xd0..=0xd7).contains(&bytes[r.pos + 1])) {
        r.pos += 1;
    }
    Ok(r.pos)
}

fn run_block(kind: Kind, r: &mut Bits, c: &mut Component, base: usize, band: Band) -> Result<(), String> {
    match kind {
        Kind::Baseline => baseline_block(r, c, base),
        Kind::DcFirst => dc_first(r, c, base, band.al),
        Kind::DcRefine => {
            // one more bit of the DC coefficient, at position al
            if r.bit() != 0 {
                c.coef[base] = (c.coef[base] as i32 | (1i32 << band.al)) as i16;
            }
            Ok(())
        }
        Kind::AcFirst => ac_first(r, c, base, band),
        Kind::AcRefine => ac_refine(r, c, base, band),
        Kind::Nothing => Ok(()),
    }
}

fn baseline_block(r: &mut Bits, c: &mut Component, base: usize) -> Result<(), String> {
    let t = r.symbol(&c.dc)?;
    if t != 0 {
        c.pred += extend(r.receive(t as u32), t as u32) as f64;
    }
    c.coef[base] = js::to_int32(c.pred) as i16;
    let mut k = 1usize;
    while k < 64 {
        let rs = r.symbol(&c.ac)?;
        let run = (rs >> 4) as usize;
        let s = (rs & 15) as u32;
        if s == 0 {
            if run != 15 {
                break;
            }
            k += 16;
            continue;
        }
        k += run;
        if k > 63 {
            break;
        }
        c.coef[base + ZIGZAG[k]] = extend(r.receive(s), s) as i16;
        k += 1;
    }
    Ok(())
}

/// A first DC scan: the difference from the predictor, shifted left by al (the bit position it starts at).
fn dc_first(r: &mut Bits, c: &mut Component, base: usize, al: usize) -> Result<(), String> {
    let t = r.symbol(&c.dc)?;
    if t != 0 {
        c.pred += extend(r.receive(t as u32), t as u32) as f64;
    }
    c.coef[base] = js::to_int32(c.pred).wrapping_shl(al as u32) as i16;
    Ok(())
}

/// A first AC scan over the band ss to se. An end-of-band symbol (EOBn) ends this block and, with its run of following
/// blocks, the blocks after it are left out of the band (eobrun counts them).
fn ac_first(r: &mut Bits, c: &mut Component, base: usize, band: Band) -> Result<(), String> {
    if r.eobrun > 0 {
        r.eobrun -= 1;
        return Ok(());
    }
    let mut k = band.ss;
    while k <= band.se {
        let rs = r.symbol(&c.ac)?;
        let run = (rs >> 4) as usize;
        let s = (rs & 15) as u32;
        if s != 0 {
            k += run;
            if k > band.se {
                break;
            }
            c.coef[base + ZIGZAG[k]] = (extend(r.receive(s), s) as i32).wrapping_shl(band.al as u32) as i16;
        } else {
            // a run of sixteen zero coefficients (ZRL) is 15 here and the loop's own step makes it sixteen
            if run == 15 {
                k += 15;
            } else {
                r.eobrun = (1i64 << run) - 1;
                if run != 0 {
                    r.eobrun += r.receive(run as u32) as i64;
                }
                break;
            }
        }
        k += 1;
    }
    Ok(())
}

/// An AC refinement scan, as jdphuff.c's decode_mcu_AC_refine: coefficients already nonzero get the next bit (moved
/// away from zero by 1 << al), and each newly nonzero coefficient is +1 or -1 at that bit, placed after the count of
/// zero coefficients the symbol gives. An end-of-band run refines the nonzero coefficients left in the band.
fn ac_refine(r: &mut Bits, c: &mut Component, base: usize, band: Band) -> Result<(), String> {
    let p1: i32 = 1i32.wrapping_shl(band.al as u32);
    let m1: i32 = (-1i32).wrapping_shl(band.al as u32);
    let mut k = band.ss;
    if r.eobrun == 0 {
        while k <= band.se {
            let rs = r.symbol(&c.ac)?;
            let mut run = (rs >> 4) as i64;
            let s = rs & 15;
            let mut value: i32 = 0;
            if s != 0 {
                value = if r.bit() != 0 { p1 } else { m1 };
            } else if run != 15 {
                r.eobrun = 1i64 << run;
                if run != 0 {
                    r.eobrun += r.receive(run as u32) as i64;
                }
                break;
            }
            loop {
                let idx = base + ZIGZAG[k];
                let cur = c.coef[idx] as i32;
                if cur != 0 {
                    if r.bit() != 0 && (cur & p1) == 0 {
                        c.coef[idx] = (if cur >= 0 { cur + p1 } else { cur + m1 }) as i16;
                    }
                } else {
                    run -= 1;
                    if run < 0 {
                        break;
                    }
                }
                k += 1;
                if k > band.se {
                    break;
                }
            }
            if value != 0 && k <= band.se {
                c.coef[base + ZIGZAG[k]] = value as i16;
            }
            k += 1;
        }
    }
    if r.eobrun > 0 {
        while k <= band.se {
            let idx = base + ZIGZAG[k];
            let cur = c.coef[idx] as i32;
            if cur != 0 && r.bit() != 0 && (cur & p1) == 0 {
                c.coef[idx] = (if cur >= 0 { cur + p1 } else { cur + m1 }) as i16;
            }
            k += 1;
        }
        r.eobrun -= 1;
    }
    Ok(())
}

/// cos((2x + 1) u π / 16) with the 1/√2 of the first frequency, halved: the 8-point inverse DCT's basis.
fn basis() -> [f64; 64] {
    let mut out = [0f64; 64];
    for x in 0..8 {
        for u in 0..8 {
            let factor = if u == 0 { 0.7071067811865476 } else { 1.0 };
            let angle = ((2 * x + 1) as f64 * u as f64 * std::f64::consts::PI) / 16.0;
            out[x * 8 + u] = (factor * js::cos(angle)) / 2.0;
        }
    }
    out
}

/// One block's dequantised coefficients (natural order) to 64 samples, level-shifted and clamped to 0..255.
fn idct(coef: &[i16], base: usize, q: &[i32; 64], basis: &[f64; 64], out: &mut [u8], out_base: usize, stride: usize) {
    let mut tmp = [0f64; 64];
    for y in 0..8 {
        for u in 0..8 {
            let mut s = 0.0;
            for v in 0..8 {
                s += basis[y * 8 + v] * coef[base + v * 8 + u] as f64 * q[v * 8 + u] as f64;
            }
            tmp[y * 8 + u] = s;
        }
    }
    for y in 0..8 {
        for x in 0..8 {
            let mut s = 0.0;
            for u in 0..8 {
                s += basis[x * 8 + u] * tmp[y * 8 + u];
            }
            let value = js::round(s + 128.0);
            out[out_base + y * stride + x] = if value < 0.0 {
                0
            } else if value > 255.0 {
                255
            } else {
                value as u8
            };
        }
    }
}

/// A component's plane (its blocks' samples) with the row length and the factors that map an output pixel to it.
struct Plane {
    data: Vec<u8>,
    pw: usize,
    sx: f64,
    sy: f64,
}

/// The samples of every component, upsampled to the image's size, colour-converted: gray, RGB or CMYK, interleaved.
fn to_samples(f: &Frame, quant: &[Option<[i32; 64]>; 4], adobe: i32) -> Result<Vec<u8>, String> {
    let (width, height, hmax, vmax) = (f.width, f.height, f.hmax, f.vmax);
    let b = basis();
    let mut planes: Vec<Plane> = Vec::with_capacity(f.comps.len());
    for c in &f.comps {
        let q = quant[c.tq].as_ref().ok_or("a JPEG component uses a quantisation table it does not have")?;
        let pw = c.blocks_per_line * 8;
        let ph = c.blocks_per_column * 8;
        let mut plane = vec![0u8; pw * ph];
        for by in 0..c.blocks_per_column {
            for bx in 0..c.blocks_per_line {
                idct(&c.coef, (by * c.blocks_per_line + bx) * 64, q, &b, &mut plane, by * 8 * pw + bx * 8, pw);
            }
        }
        let sx = c.h as f64 / hmax as f64;
        let sy = c.v as f64 / vmax as f64;
        // the component's own size, before the blocks' padding: its last real column and row are its edges
        let dw = ceil_div(width * c.h, hmax);
        let dh = ceil_div(height * c.v, vmax);
        if sx == 0.5 && (sy == 0.5 || sy == 1.0) && dw >= 2 {
            let (data, ow) = fancy_upsample(&plane, pw, dw, dh, sy == 0.5);
            planes.push(Plane { data, pw: ow, sx: 1.0, sy: 1.0 });
        } else {
            planes.push(Plane { data: plane, pw, sx, sy });
        }
    }
    let n = planes.len();
    let mut out = vec![0u8; width * height * n];
    // three components are YCbCr unless Adobe's flag says RGB (0); four are YCCK when Adobe's flag says 2, else CMYK as stored
    let ycc = n == 3 && adobe != 0;
    let ycck = n == 4 && adobe == 2;
    let at = |k: usize, y: usize, x: usize| -> f64 {
        let pl = &planes[k];
        let row = (y as f64 * pl.sy).floor() as usize;
        let col = (x as f64 * pl.sx).floor() as usize;
        pl.data[row * pl.pw + col] as f64
    };
    for y in 0..height {
        for x in 0..width {
            let o = (y * width + x) * n;
            if n == 1 {
                out[o] = at(0, y, x) as u8;
            } else if ycc {
                let yy = at(0, y, x);
                let cb = at(1, y, x) - 128.0;
                let cr = at(2, y, x) - 128.0;
                out[o] = clamp(yy + 1.402 * cr) as u8;
                out[o + 1] = clamp(yy - 0.344136 * cb - 0.714136 * cr) as u8;
                out[o + 2] = clamp(yy + 1.772 * cb) as u8;
            } else if ycck {
                // the YCC part turns to RGB, and its inverse is the cyan, magenta and yellow (the black stays as it is)
                let yy = at(0, y, x);
                let cb = at(1, y, x) - 128.0;
                let cr = at(2, y, x) - 128.0;
                out[o] = (255.0 - clamp(yy + 1.402 * cr)) as u8;
                out[o + 1] = (255.0 - clamp(yy - 0.344136 * cb - 0.714136 * cr)) as u8;
                out[o + 2] = (255.0 - clamp(yy + 1.772 * cb)) as u8;
                out[o + 3] = at(3, y, x) as u8;
            } else {
                for k in 0..n {
                    out[o + k] = at(k, y, x) as u8;
                }
            }
        }
    }
    Ok(out)
}

/// A component halved across (`down` false: h2v1) or across and down (h2v2) upsampled to twice its size as libjpeg's
/// fancy upsampling makes it (jdsample.c, h2v1_fancy_upsample and h2v2_fancy_upsample): each output sample mixes the
/// nearest input sample 3 to 1 with the next nearest across, and for h2v2 3 to 1 with the next nearest row first (the
/// row above for an output row's upper half, below for its lower), with libjpeg's rounding. The first and last columns
/// take the edge sample whole, and the rows past the top and bottom repeat the edge rows, as libjpeg's context rows do.
/// `dw` by `dh` is the component's real size (at least two columns); `pw` is its plane's row length. Returns the
/// upsampled plane and its row length.
fn fancy_upsample(plane: &[u8], pw: usize, dw: usize, dh: usize, down: bool) -> (Vec<u8>, usize) {
    let ow = 2 * dw;
    let rows = if down { 2 * dh } else { dh };
    let mut out = vec![0u8; ow * rows];
    let mut sum = vec![0i32; dw];
    let p = |i: usize| plane[i] as i32;
    for iy in 0..dh {
        for half in 0..(if down { 2 } else { 1 }) {
            let o = (if down { 2 * iy + half } else { iy }) * ow;
            if !down {
                let r = iy * pw;
                out[o] = plane[r];
                out[o + 1] = ((3 * p(r) + p(r + 1) + 2) >> 2) as u8;
                for i in 1..dw - 1 {
                    let v = 3 * p(r + i);
                    out[o + 2 * i] = ((v + p(r + i - 1) + 1) >> 2) as u8;
                    out[o + 2 * i + 1] = ((v + p(r + i + 1) + 2) >> 2) as u8;
                }
                out[o + ow - 2] = ((3 * p(r + dw - 1) + p(r + dw - 2) + 1) >> 2) as u8;
                out[o + ow - 1] = plane[r + dw - 1];
                continue;
            }
            let r0 = iy * pw;
            let r1 = (if half == 0 { iy.saturating_sub(1) } else { (iy + 1).min(dh - 1) }) * pw;
            for i in 0..dw {
                sum[i] = 3 * p(r0 + i) + p(r1 + i);
            }
            out[o] = ((4 * sum[0] + 8) >> 4) as u8;
            out[o + 1] = ((3 * sum[0] + sum[1] + 7) >> 4) as u8;
            for i in 1..dw - 1 {
                out[o + 2 * i] = ((3 * sum[i] + sum[i - 1] + 8) >> 4) as u8;
                out[o + 2 * i + 1] = ((3 * sum[i] + sum[i + 1] + 7) >> 4) as u8;
            }
            out[o + ow - 2] = ((3 * sum[dw - 1] + sum[dw - 2] + 8) >> 4) as u8;
            out[o + ow - 1] = ((4 * sum[dw - 1] + 7) >> 4) as u8;
        }
    }
    (out, ow)
}

/// Math.round, clamped to 0..255 (the value is a whole number once rounded; a stored one is taken as a Uint8Array does).
fn clamp(v: f64) -> f64 {
    let r = js::round(v);
    if r < 0.0 {
        0.0
    } else if r > 255.0 {
        255.0
    } else {
        r
    }
}

fn bytes_arg(v: &Value) -> &[u8] {
    v.as_bytes().expect("bytes")
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0 and 1, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => decode_jpeg(bytes_arg(input.at(0))).map(|p| Value::from(Obj::new().set("width", p.width).set("height", p.height).set("rgb", p.rgb))),
        1 => decode_jpeg_samples(bytes_arg(input.at(0))).map(|s| {
            Value::from(Obj::new().set("width", s.width).set("height", s.height).set("comps", s.comps).set("samples", s.samples))
        }),
        _ => Err(format!("no operation {}", 1000 + op)),
    }
}
