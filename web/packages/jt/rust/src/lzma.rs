//! The LZMA decoder (../src/lzma.ts) in Rust: the ".lzma" form, raw LZMA with the properties the caller gives, LZMA2 chunks,
//! and the XZ container JT 10 segments use. It follows Igor Pavlov's LzmaDec.c decode step for step, as lzma.ts does, with the
//! same error messages. The output grows as it is written, so a size the file declares is only a preallocation, capped.

pub type R<T> = Result<T, String>;

const PROB_INIT: u16 = 1024;
const TOP: u32 = 0x0100_0000;
/// The largest preallocation for an output (16 MiB): a size from the file never allocates more than this up front.
const MAX_PREALLOC: usize = 1 << 24;

/// The LZMA properties: literal context bits, literal position bits, position bits.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LzmaProps {
    pub lc: u32,
    pub lp: u32,
    pub pb: u32,
}

/// Reads the properties byte, (pb * 5 + lp) * 9 + lc, as the SDK's LzmaProps_Decode does.
pub fn props_from_byte(b: u8) -> R<LzmaProps> {
    if b as u32 >= 9 * 5 * 5 {
        return Err("an LZMA properties byte out of range".to_string());
    }
    let b = b as u32;
    let lc = b % 9;
    let rest = b / 9;
    let lp = rest % 5;
    let pb = rest / 5;
    Ok(LzmaProps { lc, lp, pb })
}

struct RangeDecoder<'a> {
    buf: &'a [u8],
    pos: usize,
    end: usize,
    range: u32,
    code: u32,
}

impl<'a> RangeDecoder<'a> {
    fn new(buf: &'a [u8], start: usize, end: usize) -> R<RangeDecoder<'a>> {
        if end.saturating_sub(start) < 5 || end < start {
            return Err("an LZMA stream too short for its range coder".to_string());
        }
        if buf[start] != 0 {
            return Err("an LZMA stream whose first byte is not zero".to_string());
        }
        let mut rc = RangeDecoder { buf, pos: start + 1, end, range: 0xffff_ffff, code: 0 };
        for _ in 0..4 {
            rc.code = (rc.code << 8) | buf[rc.pos] as u32;
            rc.pos += 1;
        }
        if rc.code == rc.range {
            return Err("an LZMA stream with a bad range coder start".to_string());
        }
        Ok(rc)
    }

    fn next(&mut self) -> R<u32> {
        if self.pos >= self.end {
            return Err("the LZMA stream ends early".to_string());
        }
        let b = self.buf[self.pos] as u32;
        self.pos += 1;
        Ok(b)
    }

    /// The input position after the bytes this decoder has taken.
    fn end_position(&self) -> usize {
        self.pos
    }

    /// One adaptive bit, its probability kept in probs[i].
    fn bit(&mut self, probs: &mut [u16], i: usize) -> R<u32> {
        let p = probs[i] as u32;
        let bound = (self.range >> 11) * p;
        let b;
        if self.code < bound {
            self.range = bound;
            probs[i] = (p + ((2048 - p) >> 5)) as u16;
            b = 0;
        } else {
            self.range -= bound;
            self.code -= bound;
            probs[i] = (p - (p >> 5)) as u16;
            b = 1;
        }
        if self.range < TOP {
            self.range <<= 8;
            self.code = (self.code << 8) | self.next()?;
        }
        Ok(b)
    }

    /// `n` bits with a fixed probability of one half, most significant first.
    fn direct(&mut self, n: u32) -> R<u32> {
        let mut res: u32 = 0;
        for _ in 0..n {
            self.range >>= 1;
            let mut t = 0;
            if self.code >= self.range {
                self.code -= self.range;
                t = 1;
            }
            res = res * 2 + t;
            if self.range < TOP {
                self.range <<= 8;
                self.code = (self.code << 8) | self.next()?;
            }
        }
        Ok(res)
    }

    /// A bit tree of `n` bits, most significant first, its probabilities from base + 1.
    fn tree(&mut self, probs: &mut [u16], base: usize, n: u32) -> R<u32> {
        let mut m: u32 = 1;
        for _ in 0..n {
            m = (m << 1) + self.bit(probs, base + m as usize)?;
        }
        Ok(m - (1 << n))
    }

    /// A bit tree of `n` bits, least significant first.
    fn reverse_tree(&mut self, probs: &mut [u16], base: usize, n: u32) -> R<u32> {
        let mut m: u32 = 1;
        let mut sym: u32 = 0;
        for i in 0..n {
            let b = self.bit(probs, base + m as usize)?;
            m = (m << 1) + b;
            sym |= b << i;
        }
        Ok(sym)
    }
}

struct LenCoder {
    choice: Vec<u16>,
    low: Vec<u16>,
    mid: Vec<u16>,
    high: Vec<u16>,
}

fn new_len_coder() -> LenCoder {
    LenCoder {
        choice: vec![PROB_INIT; 2],
        low: vec![PROB_INIT; 16 << 3],
        mid: vec![PROB_INIT; 16 << 3],
        high: vec![PROB_INIT; 256],
    }
}

fn len_decode(rc: &mut RangeDecoder, l: &mut LenCoder, pos_state: usize) -> R<u32> {
    if rc.bit(&mut l.choice, 0)? == 0 {
        return rc.tree(&mut l.low, pos_state << 3, 3);
    }
    if rc.bit(&mut l.choice, 1)? == 0 {
        return Ok(8 + rc.tree(&mut l.mid, pos_state << 3, 3)?);
    }
    Ok(16 + rc.tree(&mut l.high, 0, 8)?)
}

struct LzmaProbs {
    is_match: Vec<u16>,
    is_rep: Vec<u16>,
    is_rep_g0: Vec<u16>,
    is_rep_g1: Vec<u16>,
    is_rep_g2: Vec<u16>,
    is_rep0_long: Vec<u16>,
    pos_slot: Vec<u16>,
    spec_pos: Vec<u16>,
    align: Vec<u16>,
    len_coder: LenCoder,
    rep_len_coder: LenCoder,
    literal: Vec<u16>,
}

fn new_probs(lc: u32, lp: u32) -> LzmaProbs {
    LzmaProbs {
        is_match: vec![PROB_INIT; 12 << 4],
        is_rep: vec![PROB_INIT; 12],
        is_rep_g0: vec![PROB_INIT; 12],
        is_rep_g1: vec![PROB_INIT; 12],
        is_rep_g2: vec![PROB_INIT; 12],
        is_rep0_long: vec![PROB_INIT; 12 << 4],
        pos_slot: vec![PROB_INIT; 4 << 6],
        spec_pos: vec![PROB_INIT; 115],
        align: vec![PROB_INIT; 16],
        len_coder: new_len_coder(),
        rep_len_coder: new_len_coder(),
        literal: vec![PROB_INIT; 0x300 << (lc + lp)],
    }
}

/// The decoder's state: its output (kept whole, so no distance can point before it), its probabilities, and the state and
/// the four repeat distances. LZMA2 keeps this state across its chunks.
struct LzmaDecoderState {
    /// the output so far; its length is the position
    out: Vec<u8>,
    /// where the current dictionary starts: after an LZMA2 dictionary reset, nothing before it can be copied
    dict_start: usize,
    props: LzmaProps,
    probs: Option<Box<LzmaProbs>>,
    state: usize,
    rep0: u64,
    rep1: u64,
    rep2: u64,
    rep3: u64,
}

/// The preallocation for an output of `capacity` bytes: at least 16, at most MAX_PREALLOC.
fn prealloc(capacity: f64) -> usize {
    let c = if capacity.is_nan() { 0.0 } else { capacity.max(16.0) };
    (c.min(MAX_PREALLOC as f64)) as usize
}

impl LzmaDecoderState {
    fn new(capacity: f64) -> LzmaDecoderState {
        LzmaDecoderState {
            out: Vec::with_capacity(prealloc(capacity)),
            dict_start: 0,
            props: LzmaProps { lc: 0, lp: 0, pb: 0 },
            probs: None,
            state: 0,
            rep0: 0,
            rep1: 0,
            rep2: 0,
            rep3: 0,
        }
    }

    fn pos(&self) -> usize {
        self.out.len()
    }

    /// Sets new properties, which resets the probabilities and the state.
    fn set_props(&mut self, props: LzmaProps) -> R<()> {
        if props.lc > 8 || props.lp > 4 || props.pb > 4 {
            return Err("an LZMA stream with properties out of range".to_string());
        }
        if props.lc + props.lp > 12 {
            return Err("an LZMA stream with too many literal bits".to_string());
        }
        self.props = props;
        self.reset_state();
        Ok(())
    }

    /// Starts the probabilities and the state again, keeping the output.
    fn reset_state(&mut self) {
        self.probs = Some(Box::new(new_probs(self.props.lc, self.props.lp)));
        self.state = 0;
        self.rep0 = 0;
        self.rep1 = 0;
        self.rep2 = 0;
        self.rep3 = 0;
    }

    /// Decodes one range-coded run from input[start, end) until the output reaches `limit` bytes (or, when `limit` is
    /// negative, until the end marker). Returns the position in the input after the run's last byte.
    fn decode(&mut self, input: &[u8], start: usize, end: usize, limit: f64) -> R<usize> {
        let LzmaProps { lc, lp, pb } = self.props;
        let pb_mask = (1usize << pb) - 1;
        let lp_mask = (1usize << lp) - 1;
        let mut rc = RangeDecoder::new(input, start, end)?;
        let mut probs = self.probs.take().expect("the probabilities are set before a run");
        let mut state = self.state;
        let mut rep0 = self.rep0;
        let mut rep1 = self.rep1;
        let mut rep2 = self.rep2;
        let mut rep3 = self.rep3;
        let dict_start = self.dict_start;
        let p = probs.as_mut();

        let result: R<()> = (|| {
            while limit < 0.0 || (self.out.len() as f64) < limit {
                let pos = self.out.len();
                let pos_state = pos & pb_mask;
                if rc.bit(&mut p.is_match, (state << 4) + pos_state)? == 0 {
                    // A literal: its byte coded from the previous byte's high bits, or, after a match, against the byte at rep0.
                    let prev: usize = if pos > dict_start { self.out[pos - 1] as usize } else { 0 };
                    let base = 0x300 * (((pos & lp_mask) << lc) + (prev >> (8 - lc)));
                    let mut symbol: usize = 1;
                    if state < 7 {
                        while symbol < 0x100 {
                            symbol = (symbol << 1) | rc.bit(&mut p.literal, base + symbol)? as usize;
                        }
                    } else {
                        if rep0 >= (pos - dict_start) as u64 {
                            return Err("an LZMA match before the start of its output".to_string());
                        }
                        let mut match_byte = self.out[pos - rep0 as usize - 1] as usize;
                        while symbol < 0x100 {
                            let match_bit = (match_byte >> 7) & 1;
                            match_byte <<= 1;
                            let b = rc.bit(&mut p.literal, base + ((1 + match_bit) << 8) + symbol)? as usize;
                            symbol = (symbol << 1) | b;
                            if match_bit != b {
                                break;
                            }
                        }
                        while symbol < 0x100 {
                            symbol = (symbol << 1) | rc.bit(&mut p.literal, base + symbol)? as usize;
                        }
                    }
                    self.out.push((symbol & 0xff) as u8);
                    state = if state < 4 {
                        0
                    } else if state < 10 {
                        state - 3
                    } else {
                        state - 6
                    };
                    continue;
                }

                let len: u32;
                if rc.bit(&mut p.is_rep, state)? == 0 {
                    // A new match: its length, then its distance, which becomes rep0.
                    len = len_decode(&mut rc, &mut p.len_coder, pos_state)?;
                    state = if state < 7 { 7 } else { 10 };
                    let len_state = (len as usize).min(3);
                    let slot = rc.tree(&mut p.pos_slot, len_state << 6, 6)?;
                    let mut dist: u64;
                    if slot < 4 {
                        dist = slot as u64;
                    } else {
                        let num_direct = (slot >> 1) - 1;
                        dist = (2 + (slot & 1) as u64) << num_direct;
                        if slot < 14 {
                            dist += rc.reverse_tree(&mut p.spec_pos, (dist - slot as u64) as usize, num_direct)? as u64;
                        } else {
                            dist += rc.direct(num_direct - 4)? as u64 * 16;
                            dist += rc.reverse_tree(&mut p.align, 0, 4)? as u64;
                        }
                    }
                    if dist == 0xffff_ffff {
                        if limit >= 0.0 {
                            return Err("an LZMA end marker before the stated size".to_string());
                        }
                        break;
                    }
                    rep3 = rep2;
                    rep2 = rep1;
                    rep1 = rep0;
                    rep0 = dist;
                } else {
                    // A repeat of an earlier distance (rep0 to rep3), or a single byte at rep0.
                    if rc.bit(&mut p.is_rep_g0, state)? == 0 {
                        if rc.bit(&mut p.is_rep0_long, (state << 4) + pos_state)? == 0 {
                            if rep0 >= (pos - dict_start) as u64 {
                                return Err("an LZMA repeat before the start of its output".to_string());
                            }
                            state = if state < 7 { 9 } else { 11 };
                            let b = self.out[pos - rep0 as usize - 1];
                            self.out.push(b);
                            continue;
                        }
                    } else {
                        let dist: u64;
                        if rc.bit(&mut p.is_rep_g1, state)? == 0 {
                            dist = rep1;
                        } else {
                            if rc.bit(&mut p.is_rep_g2, state)? == 0 {
                                dist = rep2;
                            } else {
                                dist = rep3;
                                rep3 = rep2;
                            }
                            rep2 = rep1;
                        }
                        rep1 = rep0;
                        rep0 = dist;
                    }
                    len = len_decode(&mut rc, &mut p.rep_len_coder, pos_state)?;
                    state = if state < 7 { 8 } else { 11 };
                }

                // A match copies len + 2 bytes from rep0 + 1 back; a match past the stated limit is cut at it.
                let mut count = len as usize + 2;
                if rep0 >= (self.out.len() - dict_start) as u64 {
                    return Err("an LZMA distance before the start of its output".to_string());
                }
                if limit >= 0.0 && (self.out.len() + count) as f64 > limit {
                    count = (limit - self.out.len() as f64) as usize;
                }
                for _ in 0..count {
                    let b = self.out[self.out.len() - rep0 as usize - 1];
                    self.out.push(b);
                }
            }
            Ok(())
        })();

        self.probs = Some(probs);
        result?;
        self.state = state;
        self.rep0 = rep0;
        self.rep1 = rep1;
        self.rep2 = rep2;
        self.rep3 = rep3;
        Ok(rc.end_position())
    }

    fn result(&self) -> Vec<u8> {
        self.out.clone()
    }
}

/// Decodes a raw LZMA stream. `out_size` is the uncompressed size, or negative when the stream ends with an end marker. A
/// match running past a stated size is cut at it; a distance before the start of the output is an error.
pub fn decode_lzma_raw(props: LzmaProps, input: &[u8], out_size: f64) -> R<Vec<u8>> {
    let capacity = if out_size >= 0.0 { out_size } else { (1024usize).max(input.len() * 4) as f64 };
    let mut st = LzmaDecoderState::new(capacity);
    st.set_props(props)?;
    st.decode(input, 0, input.len(), out_size)?;
    Ok(st.result())
}

/// Decodes a ".lzma" stream (the 13-byte header, then the coded data) into its bytes. The uncompressed size in the header is
/// used when it is stated; all ones means the stream ends with its end marker.
pub fn decode_lzma_alone(bytes: &[u8]) -> R<Vec<u8>> {
    if bytes.len() < 13 {
        return Err("an LZMA stream shorter than its header".to_string());
    }
    let props = props_from_byte(bytes[0])?;
    let mut size: f64 = 0.0;
    let mut unknown = true;
    for i in (0..8).rev() {
        if bytes[5 + i] != 0xff {
            unknown = false;
        }
        size = size * 256.0 + bytes[5 + i] as f64;
    }
    decode_lzma_raw(props, &bytes[13..], if unknown { -1.0 } else { size })
}

/// Decodes an LZMA2 stream: chunks, each either stored (control 1 with a dictionary reset, 2 without) or LZMA coded (control
/// 0x80 and up: bits 5 and 6 say what to reset, the low five bits are the high bits of the unpacked size). The stream ends
/// with a zero control byte. Its output is what the chunks give.
pub fn decode_lzma2(input: &[u8]) -> R<Vec<u8>> {
    let mut st = LzmaDecoderState::new((1024usize).max(input.len() * 4) as f64);
    let mut p: usize = 0;
    let mut need_props = true;
    let u8f = |p: &mut usize| -> R<usize> {
        if *p >= input.len() {
            return Err("the LZMA2 stream ends early".to_string());
        }
        let v = input[*p] as usize;
        *p += 1;
        Ok(v)
    };
    loop {
        let control = u8f(&mut p)?;
        if control == 0 {
            break;
        }
        if control == 1 || control == 2 {
            let hi = u8f(&mut p)?;
            let lo = u8f(&mut p)?;
            let size = ((hi << 8) | lo) + 1;
            if control == 1 {
                st.dict_start = st.pos();
            }
            if p + size > input.len() {
                return Err("an LZMA2 stored chunk runs past its stream".to_string());
            }
            st.out.extend_from_slice(&input[p..p + size]);
            p += size;
            continue;
        }
        if control < 0x80 {
            return Err(format!("an LZMA2 control byte of {control}"));
        }
        let a = u8f(&mut p)?;
        let b = u8f(&mut p)?;
        let unpacked = ((control & 0x1f) << 16) + ((a << 8) | b) + 1;
        let c = u8f(&mut p)?;
        let d = u8f(&mut p)?;
        let packed = ((c << 8) | d) + 1;
        let reset = (control >> 5) & 3;
        if reset == 3 {
            st.dict_start = st.pos();
        }
        if reset >= 2 {
            let pb = u8f(&mut p)?;
            st.set_props(props_from_byte(pb as u8)?)?;
            need_props = false;
        } else if need_props {
            return Err("an LZMA2 chunk before its properties".to_string());
        } else if reset == 1 {
            st.reset_state();
        }
        if p + packed > input.len() {
            return Err("an LZMA2 chunk runs past its stream".to_string());
        }
        let target = st.pos() + unpacked;
        st.decode(input, p, p + packed, target as f64)?;
        if st.pos() != target {
            return Err("an LZMA2 chunk that gives a different size from its header".to_string());
        }
        p += packed;
    }
    Ok(st.result())
}

/// Decodes a JT 10 LZMA segment's data: an XZ container (its 12-byte stream header, a block header whose filter is LZMA2, the
/// LZMA2 chunks). Its check and index are not read: the output is what the chunks give.
pub fn decode_xz(bytes: &[u8]) -> R<Vec<u8>> {
    let magic = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00];
    if bytes.len() < 24 || magic.iter().enumerate().any(|(i, &b)| bytes[i] != b) {
        return Err("an LZMA segment without an XZ stream header".to_string());
    }
    let block_header_size = (bytes[12] as usize + 1) * 4;
    let flags = bytes[13];
    if block_header_size < 8 || 12 + block_header_size > bytes.len() {
        return Err("an XZ block header that runs past its stream".to_string());
    }
    if flags & 0x03 != 0 {
        return Err("an XZ block with more than one filter".to_string());
    }
    if bytes[14] != 0x21 {
        return Err(format!("an XZ filter other than LZMA2 (id {})", bytes[14]));
    }
    decode_lzma2(&bytes[12 + block_header_size..])
}
