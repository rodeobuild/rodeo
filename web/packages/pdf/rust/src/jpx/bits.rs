//! The bit reader of a packet header or a raw pass, and the bytes of a segment (pdfJpx.ts's BitReader and joinChunks).

use std::borrow::Cow;

/// Bits from the top of each byte; a byte after 0xFF has seven. Past the end the bytes read as 0.
pub struct BitReader<'a> {
    b: Cow<'a, [u8]>,
    pub p: usize,
    cur: u32,
    left: u32,
    prev_ff: bool,
}

impl<'a> BitReader<'a> {
    pub fn new(b: Cow<'a, [u8]>, p: usize) -> BitReader<'a> {
        BitReader { b, p, cur: 0, left: 0, prev_ff: false }
    }

    pub fn bit(&mut self) -> u32 {
        if self.left == 0 {
            let byte = if self.p < self.b.len() { self.b[self.p] } else { 0 };
            self.p += 1;
            self.cur = byte as u32;
            self.left = if self.prev_ff { 7 } else { 8 };
            self.prev_ff = byte == 0xff;
        }
        self.left -= 1;
        (self.cur >> self.left) & 1
    }

    /// The next n bits as a number, the first bit the most significant (v * 2 + bit, as a JavaScript number).
    pub fn bits(&mut self, n: u32) -> f64 {
        let mut v = 0.0f64;
        for _ in 0..n {
            v = v * 2.0 + self.bit() as f64;
        }
        v
    }

    /// Whether every bit from here on reads as 0 (the reader is past the end of its bytes).
    pub fn zero_tail(&self) -> bool {
        self.p > self.b.len() || (self.left == 0 && self.p >= self.b.len())
    }

    /// Skips k bits that are all zero (only when zero_tail): the same state bit() would leave after reading them.
    pub fn skip_zeros(&mut self, mut k: u64) {
        if k <= self.left as u64 {
            self.left -= k as u32;
            return;
        }
        k -= self.left as u64;
        self.left = 0;
        // the first byte fetched: seven bits after a 0xFF, else eight; a zero byte is never 0xFF
        let first = if self.prev_ff { 7u64 } else { 8u64 };
        self.prev_ff = false;
        self.cur = 0;
        if k <= first {
            self.p += 1;
            self.left = (first - k) as u32;
            return;
        }
        k -= first;
        self.p += 1;
        let bytes = k.div_ceil(8);
        self.p += bytes as usize;
        self.left = (bytes * 8 - k) as u32;
    }

    /// The position after the bits read, skipping the stuffed byte a 0xFF at the end leaves.
    pub fn align(&mut self) -> usize {
        self.left = 0;
        if self.prev_ff {
            self.p += 1;
            self.prev_ff = false;
        }
        self.p
    }
}

/// A segment's bytes: its chunks from the packets that carried it, joined (a single chunk is used as it is).
pub fn join_chunks<'a>(list: Option<&[&'a [u8]]>) -> Cow<'a, [u8]> {
    match list {
        None => Cow::Borrowed(&[]),
        Some(l) if l.is_empty() => Cow::Borrowed(&[]),
        Some(l) if l.len() == 1 => Cow::Borrowed(l[0]),
        Some(l) => {
            let mut out = Vec::with_capacity(l.iter().map(|c| c.len()).sum());
            for c in l {
                out.extend_from_slice(c);
            }
            Cow::Owned(out)
        }
    }
}
