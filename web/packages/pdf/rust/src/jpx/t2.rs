//! Tier-2 of JPEG 2000 (T.800 Annex B.10): tag trees, the number of coding passes, and a packet's header and body
//! (pdfJpx.ts's TagTree, passCount and readPacket).

use super::bits::BitReader;
use super::t1::{segment_of, CodeBlock};
use std::borrow::Cow;

/// A tag tree: each node holds a value once it is known, and the lower bound known so far.
pub struct TagTree {
    levels: Vec<TagLevel>,
}

struct TagLevel {
    w: usize,
    low: Vec<i64>,
    val: Vec<i64>,
}

impl TagTree {
    pub fn new(w: usize, h: usize) -> TagTree {
        let mut levels = Vec::new();
        let (mut lw, mut lh) = (w, h);
        loop {
            let n = lw * lh;
            levels.push(TagLevel { w: lw, low: vec![0; n], val: vec![0x7fff_ffff; n] });
            if lw <= 1 && lh <= 1 {
                break;
            }
            lw = lw.div_ceil(2);
            lh = lh.div_ceil(2);
        }
        TagTree { levels }
    }

    /// Reads the path to leaf (x, y) up to `threshold`; returns whether the leaf's value is below it.
    pub fn decode(&mut self, x: usize, y: usize, threshold: i64, br: &mut BitReader) -> bool {
        let mut low: i64 = 0;
        for l in (0..self.levels.len()).rev() {
            let lv = &mut self.levels[l];
            let i = (y >> l) * lv.w + (x >> l);
            if low > lv.low[i] {
                lv.low[i] = low;
            } else {
                low = lv.low[i];
            }
            while low < threshold && low < lv.val[i] {
                if br.zero_tail() {
                    // every bit from here reads 0, so each one only raises low: the same state, in one step
                    let target = threshold.min(lv.val[i]);
                    br.skip_zeros((target - low) as u64);
                    low = target;
                    break;
                }
                if br.bit() != 0 {
                    lv.val[i] = low;
                } else {
                    low += 1;
                }
            }
            lv.low[i] = low;
        }
        let l0 = &self.levels[0];
        l0.val[y * l0.w + x] < threshold
    }

    pub fn value(&self, x: usize, y: usize) -> i64 {
        let l0 = &self.levels[0];
        l0.val[y * l0.w + x]
    }
}

/// The number of coding passes a packet header codes (B.10.6).
pub fn pass_count(br: &mut BitReader) -> usize {
    if br.bit() == 0 {
        return 1;
    }
    if br.bit() == 0 {
        return 2;
    }
    let v = br.bits(2) as usize;
    if v < 3 {
        return 3 + v;
    }
    let w = br.bits(5) as usize;
    if w < 31 {
        return 6 + w;
    }
    37 + br.bits(7) as usize
}

pub struct PrecBand<'a> {
    pub cols: usize,
    pub rows: usize,
    pub cbs: Vec<CodeBlock<'a>>,
    pub incl: TagTree,
    pub zero: TagTree,
    /// the index of the band (in its level) this precinct's code-blocks belong to
    pub band: usize,
}

pub struct Precinct<'a> {
    pub bands: Vec<PrecBand<'a>>,
}

/// The codestream values a packet reads with: SOP and EPH markers, and the code-block style.
pub struct PacketCod {
    pub sop: bool,
    pub eph: bool,
    pub style: u32,
}

/// The largest length a code-block segment may give (bits): a segment's bytes fit well inside this.
pub const MAX_LENGTH_BITS: i64 = 40;

fn byte_is(data: &[u8], pos: u64, want: u8) -> bool {
    data.get(pos as usize) == Some(&want)
}

/// Reads one packet's header and body at `pos`; returns the position after its body.
pub fn read_packet<'a>(data: &'a [u8], mut pos: u64, cod: &PacketCod, layer: usize, pr: &mut Precinct<'a>) -> Result<u64, String> {
    if cod.sop && byte_is(data, pos, 0xff) && byte_is(data, pos + 1, 0x91) {
        pos += 6;
    }
    let mut br = BitReader::new(Cow::Borrowed(data), pos as usize);
    // (precinct band, code-block, segment, length) for each segment this packet adds
    let mut added: Vec<(usize, usize, usize, u64)> = Vec::new();
    if br.bit() != 0 {
        for (bi, pb) in pr.bands.iter_mut().enumerate() {
            let PrecBand { cols, cbs, incl, zero, .. } = pb;
            let cols = *cols;
            for k in 0..cbs.len() {
                let cb = &mut cbs[k];
                let cx = k % cols;
                let cy = k / cols;
                let inc = if cb.included { br.bit() == 1 } else { incl.decode(cx, cy, layer as i64 + 1, &mut br) };
                if !inc {
                    continue;
                }
                if !cb.included {
                    cb.included = true;
                    let mut t: i64 = 1;
                    while !zero.decode(cx, cy, t, &mut br) {
                        t += 1;
                        if t > 64 {
                            return Err("JPEG 2000: a packet header has no zero bit-plane count".to_string());
                        }
                    }
                    cb.zbp = zero.value(cx, cy) as f64;
                    cb.lblock = 3;
                }
                let np = pass_count(&mut br);
                while br.bit() != 0 {
                    cb.lblock += 1;
                }
                let mut p = cb.passes;
                let end = cb.passes + np;
                while p < end {
                    let sid = segment_of(p, cod.style);
                    let mut q = p;
                    while q < end && segment_of(q, cod.style) == sid {
                        q += 1;
                    }
                    let n = q - p;
                    let bits = cb.lblock + (31 - (n as u32).leading_zeros()) as i64;
                    if bits > MAX_LENGTH_BITS {
                        return Err("JPEG 2000: a code-block segment is longer than the decoder reads".to_string());
                    }
                    let len = br.bits(bits as u32) as u64;
                    added.push((bi, k, sid, len));
                    p = q;
                }
                cb.passes = end;
            }
        }
    }
    pos = br.align() as u64;
    if cod.eph && byte_is(data, pos, 0xff) && byte_is(data, pos + 1, 0x92) {
        pos += 2;
    }
    for (band, k, sid, len) in added {
        let end = (pos + len).min(data.len() as u64);
        let chunk: &'a [u8] = if pos < end { &data[pos as usize..end as usize] } else { &data[0..0] };
        pr.bands[band].cbs[k].push_seg(sid, chunk);
        pos += len;
    }
    Ok(pos)
}
