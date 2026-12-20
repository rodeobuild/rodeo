//! Tier-1 of JPEG 2000 (T.800 Annex C and D): the MQ decoder and the code-block's three coding passes (pdfJpx.ts).

use super::bits::{join_chunks, BitReader};
use std::borrow::Cow;

const QE: [u32; 47] = [
    0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1c01, 0x1601, 0x5601,
    0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201, 0x1c01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101,
    0x0ac1, 0x09c1, 0x08a1, 0x0521, 0x0441, 0x02a1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005,
    0x0001, 0x5601,
];
const NMPS: [u8; 47] = [
    1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
    33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46,
];
const NLPS: [u8; 47] = [
    1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
    29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46,
];
const SWITCH: [u8; 47] = {
    let mut s = [0u8; 47];
    s[0] = 1;
    s[6] = 1;
    s[14] = 1;
    s
};

/// The context numbers: 0 to 8 zero coding, 9 to 13 sign, 14 to 16 refinement, 17 run length, 18 uniform.
pub const CX_RUN: usize = 17;
pub const CX_UNI: usize = 18;
const NUM_CX: usize = 19;

/// A fresh set of contexts (state << 1 | mps): zero coding context 0 at 4, run length at 3, uniform at 46.
fn fresh_contexts() -> [u8; NUM_CX] {
    let mut cx = [0u8; NUM_CX];
    cx[0] = 4 << 1;
    cx[CX_RUN] = 3 << 1;
    cx[CX_UNI] = 46 << 1;
    cx
}

pub struct MQDecoder<'a> {
    data: Cow<'a, [u8]>,
    bp: usize,
    chigh: i64,
    clow: i64,
    ct: i64,
    a: i64,
}

impl<'a> MQDecoder<'a> {
    pub fn new(data: Cow<'a, [u8]>) -> MQDecoder<'a> {
        let mut m = MQDecoder { data, bp: 0, chigh: 0, clow: 0, ct: 0, a: 0x8000 };
        m.chigh = m.byte_at(0) as i64;
        m.byte_in();
        m.chigh = ((m.chigh << 7) & 0xffff) | ((m.clow >> 9) & 0x7f);
        m.clow = (m.clow << 7) & 0xffff;
        m.ct -= 7;
        m.a = 0x8000;
        m
    }

    /// A byte of the segment; past its end the marker 0xFF reads, as an exhausted MQ coder sees it.
    fn byte_at(&self, i: usize) -> u32 {
        if i < self.data.len() {
            self.data[i] as u32
        } else {
            0xff
        }
    }

    fn byte_in(&mut self) {
        if self.byte_at(self.bp) == 0xff {
            if self.byte_at(self.bp + 1) > 0x8f {
                self.clow += 0xff00;
                self.ct = 8;
            } else {
                self.bp += 1;
                self.clow += (self.byte_at(self.bp) as i64) << 9;
                self.ct = 7;
            }
        } else {
            self.bp += 1;
            self.clow += (self.byte_at(self.bp) as i64) << 8;
            self.ct = 8;
        }
        if self.clow > 0xffff {
            self.chigh += self.clow >> 16;
            self.clow &= 0xffff;
        }
    }

    /// One decision with the context `cx` of `ctx`, which it updates.
    pub fn decode(&mut self, ctx: &mut [u8], cx: usize) -> u32 {
        let st = ctx[cx];
        let mut index = (st >> 1) as usize;
        let mut mps = (st & 1) as u32;
        let qe = QE[index] as i64;
        let mut a = self.a - qe;
        let d: u32;
        if self.chigh < qe {
            if a < qe {
                a = qe;
                d = mps;
                index = NMPS[index] as usize;
            } else {
                a = qe;
                d = 1 - mps;
                if SWITCH[index] != 0 {
                    mps = 1 - mps;
                }
                index = NLPS[index] as usize;
            }
        } else {
            self.chigh -= qe;
            if a & 0x8000 != 0 {
                self.a = a;
                return mps;
            }
            if a < qe {
                d = 1 - mps;
                if SWITCH[index] != 0 {
                    mps = 1 - mps;
                }
                index = NLPS[index] as usize;
            } else {
                d = mps;
                index = NMPS[index] as usize;
            }
        }
        ctx[cx] = ((index as u8) << 1) | mps as u8;
        loop {
            if self.ct == 0 {
                self.byte_in();
            }
            a <<= 1;
            self.chigh = ((self.chigh << 1) & 0xffff) | ((self.clow >> 15) & 1);
            self.clow = (self.clow << 1) & 0xffff;
            self.ct -= 1;
            if a & 0x8000 != 0 {
                break;
            }
        }
        self.a = a;
        d
    }
}

const SIG: u8 = 1;
const VIS: u8 = 2;
const REFINED: u8 = 4;
const NEG: u8 = 8;

/// Zero coding context from the significant neighbours: h horizontal, v vertical, d diagonal.
fn zero_context(orient: u32, h: u32, v: u32, d: u32) -> u32 {
    if orient == 2 {
        let hv = h + v;
        if d >= 3 {
            return 8;
        }
        if d == 2 {
            return if hv >= 1 { 7 } else { 6 };
        }
        if d == 1 {
            return if hv >= 2 {
                5
            } else if hv == 1 {
                4
            } else {
                3
            };
        }
        return if hv >= 2 {
            2
        } else if hv == 1 {
            1
        } else {
            0
        };
    }
    // LL and LH (orient 0) look at horizontal neighbours first, HL (orient 1) at vertical ones
    let p = if orient == 1 { v } else { h };
    let s = if orient == 1 { h } else { v };
    if p == 2 {
        return 8;
    }
    if p == 1 {
        return if s >= 1 {
            7
        } else if d >= 1 {
            6
        } else {
            5
        };
    }
    if s == 2 {
        return 4;
    }
    if s == 1 {
        return 3;
    }
    if d >= 2 {
        2
    } else if d == 1 {
        1
    } else {
        0
    }
}

/// The significant neighbours of padded index i, packed as the TypeScript's `neighbours`: counts in bits 0-7 (h),
/// 8-15 (v), 16-23 (d); the sign sums (each clamped to -1..1, plus one) in 24-27 (H) and 28-31 (V).
fn neighbours(flags: &[u8], w: usize, i: usize, below: bool) -> u32 {
    let sb = |j: usize| (flags[j] & SIG) as u32;
    let sg = |j: usize| -> i32 {
        if flags[j] & SIG != 0 {
            if flags[j] & NEG != 0 {
                -1
            } else {
                1
            }
        } else {
            0
        }
    };
    let h = sb(i - 1) + sb(i + 1);
    let v = sb(i - w) + if below { 0 } else { sb(i + w) };
    let d = sb(i - w - 1) + sb(i - w + 1) + if below { 0 } else { sb(i + w - 1) + sb(i + w + 1) };
    let hs = sg(i - 1) + sg(i + 1);
    let vs = sg(i - w) + if below { 0 } else { sg(i + w) };
    let hc = (hs.clamp(-1, 1) + 1) as u32;
    let vc = (vs.clamp(-1, 1) + 1) as u32;
    h | (v << 8) | (d << 16) | (hc << 24) | (vc << 28)
}

/// Sign context and XOR bit, indexed by (H + 1) * 3 + (V + 1).
const SIGN_CTX: [(usize, u32); 9] = [(13, 1), (12, 1), (11, 1), (10, 1), (9, 0), (10, 0), (11, 0), (12, 0), (13, 0)];

/// Which pass a coding pass is: 0 significance propagation, 1 magnitude refinement, 2 cleanup.
fn pass_kind(p: usize) -> usize {
    if p == 0 {
        2
    } else {
        (p - 1) % 3
    }
}

/// The segment (codeword) a coding pass is in.
pub fn segment_of(p: usize, style: u32) -> usize {
    if style & 4 != 0 {
        return p;
    }
    if style & 1 == 0 || p < 10 {
        return 0;
    }
    let q = p - 10;
    1 + (q / 3) * 2 + usize::from(q % 3 == 2)
}

/// Whether a pass is raw (bypass: the refinement and significance passes after the first four bit-planes).
pub fn is_raw_pass(p: usize, style: u32) -> bool {
    style & 1 != 0 && p >= 10 && (p - 10) % 3 != 2
}

/// One code-block: its rectangle in band coordinates, its packets' state, and the bytes of each segment.
pub struct CodeBlock<'a> {
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
    pub included: bool,
    pub zbp: f64,
    pub lblock: i64,
    pub passes: usize,
    /// the bytes of each segment, by its number
    pub segs: Vec<(usize, Vec<&'a [u8]>)>,
}

impl<'a> CodeBlock<'a> {
    pub fn seg(&self, sid: usize) -> Option<&[&'a [u8]]> {
        self.segs.iter().find(|(s, _)| *s == sid).map(|(_, v)| v.as_slice())
    }

    pub fn push_seg(&mut self, sid: usize, chunk: &'a [u8]) {
        match self.segs.iter_mut().find(|(s, _)| *s == sid) {
            Some((_, v)) => v.push(chunk),
            None => self.segs.push((sid, vec![chunk])),
        }
    }
}

struct State<'a> {
    w: usize,
    h: usize,
    pad_w: usize,
    orient: u32,
    causal: bool,
    flags: Vec<u8>,
    mag: Vec<i32>,
    touch: Vec<i32>,
    cx: [u8; NUM_CX],
    mq: Option<MQDecoder<'a>>,
    raw: Option<BitReader<'a>>,
}

impl<'a> State<'a> {
    fn zc_of(&self, i: usize, y: usize) -> u32 {
        let n = neighbours(&self.flags, self.pad_w, i, self.causal && (y & 3) == 3);
        zero_context(self.orient, n & 255, (n >> 8) & 255, (n >> 16) & 255)
    }

    fn bit_of(&mut self, c: usize) -> u32 {
        if let Some(r) = self.raw.as_mut() {
            return r.bit();
        }
        self.mq.as_mut().expect("an MQ or raw decoder").decode(&mut self.cx, c)
    }

    fn decode_sign(&mut self, i: usize, y: usize) -> u32 {
        let n = neighbours(&self.flags, self.pad_w, i, self.causal && (y & 3) == 3);
        let (c, xr) = SIGN_CTX[((((n >> 24) & 15) * 3) + ((n >> 28) & 15)) as usize];
        if let Some(r) = self.raw.as_mut() {
            return r.bit();
        }
        self.mq.as_mut().expect("an MQ decoder").decode(&mut self.cx, c) ^ xr as u32
    }

    fn set_significant(&mut self, i: usize, idx: usize, y: usize, plane: i32) {
        let neg = self.decode_sign(i, y);
        self.flags[i] |= SIG | if neg != 0 { NEG } else { 0 };
        self.mag[idx] |= 1i32.wrapping_shl(plane as u32);
        self.touch[idx] = plane;
    }
}

/// Decodes one code-block's passes into `out` (the band's samples, `stride` a row), as signed values: the magnitude
/// of each sample with the midpoint of its last decoded bit-plane, times the step `delta` when irreversible. A block
/// whose planes are all missing is left at zero.
#[allow(clippy::too_many_arguments)]
pub fn decode_code_block(cb: &CodeBlock, kind: u32, style: u32, mb: f64, delta: f64, reversible: bool, out: &mut [f32], stride: usize, ox: usize, oy: usize) {
    let w_f = cb.x1 - cb.x0;
    let h_f = cb.y1 - cb.y0;
    if w_f <= 0.0 || h_f <= 0.0 {
        return;
    }
    let w = w_f as usize;
    let h = h_f as usize;
    let p_top = mb - 1.0 - cb.zbp;
    let limit = if p_top >= 0.0 { 3.0 * (p_top + 1.0) - 2.0 } else { 0.0 };
    let npass_f = (cb.passes as f64).min(limit);
    if npass_f <= 0.0 {
        return;
    }
    let npass = npass_f as usize;
    let p_top = p_top as i64;
    let pad_w = w + 2;
    let mut st = State {
        w,
        h,
        pad_w,
        orient: if kind == 1 {
            1
        } else if kind == 3 {
            2
        } else {
            0
        },
        causal: style & 8 != 0,
        flags: vec![0u8; pad_w * (h + 2)],
        mag: vec![0i32; w * h],
        touch: vec![-1i32; w * h],
        cx: fresh_contexts(),
        mq: None,
        raw: None,
    };
    let mut seg: isize = -1;

    for p in 0..npass {
        let sid = segment_of(p, style);
        if sid as isize != seg {
            seg = sid as isize;
            let bytes = join_chunks(cb.seg(sid));
            if is_raw_pass(p, style) && pass_kind(p) != 2 {
                st.raw = Some(BitReader::new(bytes, 0));
                st.mq = None;
            } else {
                st.mq = Some(MQDecoder::new(bytes));
                st.raw = None;
            }
        }
        if style & 2 != 0 {
            st.cx = fresh_contexts();
        }
        let plane = p_top - ((p as i64 + 2) / 3);
        let kind_p = pass_kind(p);
        let ww = st.w;
        let hh = st.h;
        let pw = st.pad_w;
        let causal = st.causal;
        if kind_p == 0 {
            // significance propagation: samples with a significant neighbour that are not yet significant
            let mut y0 = 0;
            while y0 < hh {
                for x in 0..ww {
                    for y in y0..(y0 + 4).min(hh) {
                        let i = (y + 1) * pw + x + 1;
                        if st.flags[i] & SIG != 0 {
                            continue;
                        }
                        let zc = st.zc_of(i, y);
                        if zc == 0 {
                            continue;
                        }
                        st.flags[i] |= VIS;
                        if st.bit_of(zc as usize) != 0 {
                            st.set_significant(i, y * ww + x, y, plane as i32);
                        }
                    }
                }
                y0 += 4;
            }
        } else if kind_p == 1 {
            // magnitude refinement: significant samples not coded in this plane's significance pass
            let mut y0 = 0;
            while y0 < hh {
                for x in 0..ww {
                    for y in y0..(y0 + 4).min(hh) {
                        let i = (y + 1) * pw + x + 1;
                        if st.flags[i] & SIG == 0 || st.flags[i] & VIS != 0 {
                            continue;
                        }
                        let c: u32 = if st.flags[i] & REFINED != 0 {
                            16
                        } else {
                            let n = neighbours(&st.flags, pw, i, causal && (y & 3) == 3);
                            if n & 0xff_ffff != 0 {
                                15
                            } else {
                                14
                            }
                        };
                        if st.bit_of(c as usize) != 0 {
                            st.mag[y * ww + x] |= 1i32.wrapping_shl(plane as u32);
                        }
                        st.touch[y * ww + x] = plane as i32;
                        st.flags[i] |= REFINED;
                    }
                }
                y0 += 4;
            }
        } else {
            // cleanup: the rest of the samples, with run-length coding of a column of four that stays zero
            let mut y0 = 0;
            while y0 < hh {
                let ymax = (y0 + 4).min(hh);
                for x in 0..ww {
                    let mut y = y0;
                    if ymax - y0 == 4 {
                        let mut all_zero = true;
                        let mut k = 0;
                        while k < 4 && all_zero {
                            let i = (y0 + k + 1) * pw + x + 1;
                            if st.flags[i] & (SIG | VIS) != 0 || st.zc_of(i, y0 + k) != 0 {
                                all_zero = false;
                            }
                            k += 1;
                        }
                        if all_zero {
                            let mq = st.mq.as_mut().expect("an MQ decoder");
                            if mq.decode(&mut st.cx, CX_RUN) == 0 {
                                continue;
                            }
                            let hi = st.mq.as_mut().expect("an MQ decoder").decode(&mut st.cx, CX_UNI);
                            let lo = st.mq.as_mut().expect("an MQ decoder").decode(&mut st.cx, CX_UNI);
                            let r = ((hi << 1) | lo) as usize;
                            y = y0 + r;
                            let i = (y + 1) * pw + x + 1;
                            st.set_significant(i, y * ww + x, y, plane as i32);
                            y += 1;
                        }
                    }
                    while y < ymax {
                        let i = (y + 1) * pw + x + 1;
                        if st.flags[i] & (SIG | VIS) == 0 {
                            let zc = st.zc_of(i, y);
                            if st.bit_of(zc as usize) != 0 {
                                st.set_significant(i, y * ww + x, y, plane as i32);
                            }
                        }
                        y += 1;
                    }
                }
                y0 += 4;
            }
            for f in st.flags.iter_mut() {
                *f &= !VIS;
            }
            if style & 0x20 != 0 {
                // segmentation symbols: four uniform decisions at the end of each cleanup pass, not used here
                for _ in 0..4 {
                    st.bit_of(CX_UNI);
                }
            }
        }
    }

    // the reconstruction point is the midpoint of the interval the decoded bits leave: half of the last plane the
    // sample was decoded in (zero for a reversible sample decoded to plane 0, half a step for an irreversible one)
    for y in 0..h {
        for x in 0..w {
            let i = (y + 1) * pad_w + x + 1;
            if st.flags[i] & SIG == 0 {
                continue;
            }
            let k = y * w + x;
            let last = st.touch[k];
            let m = st.mag[k] as f64;
            let v = if reversible {
                m + if last > 0 { 1i32.wrapping_shl((last - 1) as u32) as f64 } else { 0.0 }
            } else {
                (m + if last > 0 { 1i32.wrapping_shl((last - 1) as u32) as f64 } else { 0.5 }) * delta
            };
            let v = if st.flags[i] & NEG != 0 { -v } else { v };
            let at = (oy + y) * stride + ox + x;
            if at < out.len() {
                out[at] = v as f32;
            }
        }
    }
}
