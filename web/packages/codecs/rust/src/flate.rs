//! ../../src/flate.ts in Rust: inflate (zlib), inflateRaw and deflate, step for step, so deflate's bytes are the
//! TypeScript's to the bit, and inflate reads the same streams and fails with the same messages.
//!
//! Operations (op 100 + these): 0 inflate(bytes) → bytes; 1 inflateRaw(raw, dictionary or undefined) → bytes;
//! 2 deflate(bytes) → bytes.

use rodeo_format::Value;

/// order the code length code lengths are stored in
const CL_ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const LEN_BASE: [usize; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA: [usize; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [usize; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA: [usize; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const MAX_BITS: usize = 15;

const BAD_CODE: &str = "the zlib stream has a bad code";
const NONE: usize = usize::MAX;

// ---- inflate ---------------------------------------------------------------------------------------------------------

/// A Huffman code as a lookup table of 2^bits entries indexed by the next `bits` input bits (least significant first,
/// as deflate packs them): symbol << 4 | its code's length.
struct Table {
    bits: usize,
    entries: Vec<u32>,
}

fn table(lengths: &[usize]) -> Table {
    let mut bits = 0;
    let mut count = [0u32; MAX_BITS + 1];
    for &l in lengths {
        count[l] += 1;
        bits = bits.max(l);
    }
    count[0] = 0;
    let mut next = [0u32; MAX_BITS + 2];
    let mut code = 0u32;
    for len in 1..=MAX_BITS {
        code = (code + count[len - 1]) << 1;
        next[len] = code;
    }
    let size = bits.max(1);
    let mut entries = vec![0u32; 1 << size];
    for (sym, &len) in lengths.iter().enumerate() {
        if len == 0 {
            continue;
        }
        let code = next[len];
        next[len] += 1;
        let mut rev = 0u32;
        for i in 0..len {
            rev |= ((code >> i) & 1) << (len - 1 - i);
        }
        let mut i = rev as usize;
        while i < entries.len() {
            entries[i] = ((sym as u32) << 4) | len as u32;
            i += 1 << len;
        }
    }
    Table { bits: size, entries }
}

/// Fails, as zlib does, when a stream's own code lengths make no prefix code: more codes than the lengths have room
/// for, or fewer, except a lone one-bit code (one distance) or none at all.
fn check_code(lengths: &[usize], code_lengths: bool) -> Result<(), String> {
    let mut count = [0i64; MAX_BITS + 1];
    let mut max = 0;
    for &l in lengths {
        count[l] += 1;
        max = max.max(l);
    }
    if max == 0 {
        return Ok(());
    }
    let mut left: i64 = 1;
    for len in 1..=MAX_BITS {
        left = (left << 1) - count[len];
        if left < 0 {
            return Err(BAD_CODE.into());
        }
    }
    if left > 0 && (code_lengths || max != 1) {
        return Err(BAD_CODE.into());
    }
    Ok(())
}

fn fixed_tables() -> (Table, Table) {
    let mut l = [0usize; 288];
    for (i, x) in l.iter_mut().enumerate() {
        *x = if i < 144 {
            8
        } else if i < 256 {
            9
        } else if i < 280 {
            7
        } else {
            8
        };
    }
    (table(&l), table(&[5usize; 30]))
}

/// The bit reader of the deflate blocks: `buf` holds `have` bits not yet used, least significant first. Bits of `buf`
/// above `have` are either 0 or the stream's own next bits (refill's whole-word load reads a byte or so past what it
/// counts): never anything else, so masking at most `have` bits, or OR-ing the same bytes in again, reads the stream.
struct Bits<'a> {
    z: &'a [u8],
    pos: usize,
    buf: u64,
    have: usize,
}

impl Bits<'_> {
    /// As many whole bytes into `buf` as fit (at least 56 bits held, or every byte left).
    #[inline]
    fn refill(&mut self) {
        if self.pos + 8 <= self.z.len() {
            let mut w = [0u8; 8];
            w.copy_from_slice(&self.z[self.pos..self.pos + 8]);
            self.buf |= u64::from_le_bytes(w) << self.have;
            self.pos += (63 - self.have) >> 3;
            self.have |= 56;
        } else {
            while self.have <= 56 && self.pos < self.z.len() {
                self.buf |= (self.z[self.pos] as u64) << self.have;
                self.pos += 1;
                self.have += 8;
            }
        }
    }

    #[inline(always)]
    fn need(&mut self, n: usize) -> Result<(), String> {
        if self.have < n {
            self.refill();
            if self.have < n {
                return Err("the zlib stream ends early".into());
            }
        }
        Ok(())
    }

    #[inline(always)]
    fn bits(&mut self, n: usize) -> Result<u32, String> {
        self.need(n)?;
        let v = (self.buf & ((1u64 << n) - 1)) as u32;
        self.buf >>= n;
        self.have -= n;
        Ok(v)
    }

    /// The next code's symbol, or None where the stream has no code here (a bad code, or one cut short by the stream's end).
    #[inline(always)]
    fn sym(&mut self, t: &Table) -> Option<u32> {
        // the table is indexed by `t.bits` bits, which may run past the stream's end on its last code (read as 0s)
        if self.have < t.bits {
            self.refill();
        }
        let e = t.entries[(self.buf & ((1u64 << t.bits) - 1)) as usize];
        let len = (e & 15) as usize;
        if len == 0 || len > self.have {
            return None;
        }
        self.buf >>= len;
        self.have -= len;
        Some(e >> 4)
    }

    #[inline(always)]
    fn decode(&mut self, t: &Table) -> Result<u32, String> {
        self.sym(t).ok_or_else(|| BAD_CODE.to_string())
    }
}

/// The code lengths of a dynamic block, and the two codes they make.
fn dynamic_tables(bits: &mut Bits) -> Result<(Table, Table), String> {
    let nlit = bits.bits(5)? as usize + 257;
    let ndist = bits.bits(5)? as usize + 1;
    let ncl = bits.bits(4)? as usize + 4;
    let mut cl = [0usize; 19];
    for &order in CL_ORDER.iter().take(ncl) {
        cl[order] = bits.bits(3)? as usize;
    }
    check_code(&cl, true)?;
    let cl_table = table(&cl);
    let mut lengths: Vec<usize> = Vec::new();
    while lengths.len() < nlit + ndist {
        let sym = bits.decode(&cl_table)?;
        if sym < 16 {
            lengths.push(sym as usize);
        } else if sym == 16 {
            let Some(&prev) = lengths.last() else {
                return Err(BAD_CODE.into());
            };
            let r = 3 + bits.bits(2)? as usize;
            for _ in 0..r {
                lengths.push(prev);
            }
        } else {
            let r = if sym == 17 { 3 + bits.bits(3)? as usize } else { 11 + bits.bits(7)? as usize };
            for _ in 0..r {
                lengths.push(0);
            }
        }
    }
    if lengths.len() > nlit + ndist {
        return Err(BAD_CODE.into());
    }
    if lengths[256] == 0 {
        return Err("the zlib stream has no end-of-block code".into());
    }
    check_code(&lengths[..nlit], false)?;
    check_code(&lengths[nlit..], false)?;
    Ok((table(&lengths[..nlit]), table(&lengths[nlit..])))
}

/// The bytes a zlib stream inflates to. Fails on a damaged or preset-dictionary stream.
pub fn inflate(z: &[u8]) -> Result<Vec<u8>, String> {
    if z.len() < 2 || (z[0] & 0x0f) != 8 || (((z[0] as u32) << 8) | z[1] as u32) % 31 != 0 {
        return Err("not a zlib stream".into());
    }
    if z[1] & 0x20 != 0 {
        return Err("the zlib stream needs a preset dictionary".into());
    }
    inflate_blocks(z, 2, &[], MAX_INFLATED)
}

/// The most a stream may inflate to: 1 GB (flate.ts's MAX_INFLATED_BYTES). Past it a stream is refused, not inflated.
pub const MAX_INFLATED: usize = 1 << 30;

/// The error a stream gets when it inflates past its limit (flate.ts's INFLATED_TOO_BIG).
const INFLATED_TOO_BIG: &str = "it inflates to more than 1 GB";

/// The bytes a raw deflate stream (RFC 1951: blocks, no zlib or gzip header) inflates to. `dictionary` is what came
/// before it, which its back-references may reach into; it is not part of what is returned. Fails on a damaged stream.
pub fn inflate_raw(raw: &[u8], dictionary: &[u8]) -> Result<Vec<u8>, String> {
    inflate_blocks(raw, 0, dictionary, MAX_INFLATED)
}

/// The deflate blocks of `z` from byte `start`, inflated after `dictionary`: the bytes after the dictionary.
fn inflate_blocks(z: &[u8], start: usize, dictionary: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let mut bits = Bits { z, pos: start, buf: 0, have: 0 };
    let mut out: Vec<u8> = Vec::with_capacity(1024.max(dictionary.len() + z.len() * 4));
    out.extend_from_slice(dictionary);
    let mut fixed: Option<(Table, Table)> = None;

    let mut last = false;
    while !last {
        last = bits.bits(1)? == 1;
        let kind = bits.bits(2)?;
        if kind == 0 {
            // a stored block starts on a byte: drop the partial one, and give back whole bytes read ahead
            bits.pos -= bits.have >> 3;
            bits.buf = 0;
            bits.have = 0;
            let p = bits.pos;
            if p + 4 > z.len() {
                return Err("the zlib stream ends early".into());
            }
            let len = z[p] as usize | ((z[p + 1] as usize) << 8);
            // the length's ones' complement follows it, as zlib checks
            if (z[p + 2] as usize | ((z[p + 3] as usize) << 8)) != (!len & 0xffff) {
                return Err("the zlib stream has a bad stored block".into());
            }
            bits.pos = p + 4;
            if bits.pos + len > z.len() {
                return Err("the zlib stream ends early".into());
            }
            if out.len() + len > limit {
                return Err(INFLATED_TOO_BIG.into());
            }
            out.extend_from_slice(&z[bits.pos..bits.pos + len]);
            bits.pos += len;
            continue;
        }
        let dynamic;
        let (lit, dist) = match kind {
            1 => {
                let f = fixed.get_or_insert_with(fixed_tables);
                (&f.0, &f.1)
            }
            2 => {
                dynamic = dynamic_tables(&mut bits)?;
                (&dynamic.0, &dynamic.1)
            }
            _ => return Err("the zlib stream has a bad block".into()),
        };

        loop {
            let sym = bits.sym(lit).ok_or(BAD_CODE)? as usize;
            if sym < 256 {
                if out.len() >= limit {
                    return Err(INFLATED_TOO_BIG.into());
                }
                out.push(sym as u8);
            } else if sym == 256 {
                break;
            } else {
                let li = sym - 257;
                if li >= 29 {
                    return Err(BAD_CODE.into());
                }
                let len = LEN_BASE[li] + bits.bits(LEN_EXTRA[li])? as usize;
                let di = bits.sym(dist).ok_or(BAD_CODE)? as usize;
                if di >= 30 {
                    return Err(BAD_CODE.into());
                }
                let d = DIST_BASE[di] + bits.bits(DIST_EXTRA[di])? as usize;
                if d > out.len() {
                    return Err("the zlib stream reaches back too far".into());
                }
                // the `len` bytes from `d` back, in runs: what is copied repeats every d bytes, so each run may be
                // as long as everything from the source on (d, 2d, 4d...)
                if out.len() + len > limit {
                    return Err(INFLATED_TOO_BIG.into());
                }
                let src = out.len() - d;
                let mut left = len;
                while left > 0 {
                    let n = left.min(out.len() - src);
                    out.extend_from_within(src..src + n);
                    left -= n;
                }
            }
        }
    }
    // the bytes after the dictionary: all of them when there is none (no copy)
    if dictionary.is_empty() {
        return Ok(out);
    }
    Ok(out.split_off(dictionary.len()))
}

// ---- deflate ---------------------------------------------------------------------------------------------------------

const WINDOW: usize = 32768;
const HASH_BITS: usize = 15;
const MAX_MATCH: usize = 258;
/// previous positions with the same three bytes that are tried for a match: speed over size
const MAX_CHAIN: usize = 24;
/// symbols per block, each block getting its own codes
const BLOCK_SYMBOLS: usize = 1 << 16;

/// Writes bits least significant first, as deflate packs them. The zlib header is written first.
struct BitWriter {
    out: Vec<u8>,
    /// the bits not written yet, fewer than 32 between calls
    buf: u64,
    have: usize,
}

impl BitWriter {
    /// Appends the low `count` bits of v (at most 32).
    #[inline(always)]
    fn bits(&mut self, v: u32, count: usize) {
        self.buf |= (v as u64) << self.have;
        self.have += count;
        if self.have >= 32 {
            self.out.extend_from_slice(&(self.buf as u32).to_le_bytes());
            self.buf >>= 32;
            self.have -= 32;
        }
    }

    fn finish(mut self) -> Vec<u8> {
        while self.have > 0 {
            self.out.push((self.buf & 0xff) as u8);
            self.buf >>= 8;
            self.have = self.have.saturating_sub(8);
        }
        self.out
    }
}

/// Code lengths for symbol frequencies, none longer than `limit`: Huffman's, then any that are too long cut to the
/// limit and shorter ones lengthened until the code is complete again.
fn code_lengths(freq: &[usize], limit: usize) -> Vec<usize> {
    let mut lengths = vec![0usize; freq.len()];
    let used: Vec<usize> = (0..freq.len()).filter(|&i| freq[i] > 0).collect();
    if used.is_empty() {
        return lengths;
    }
    if used.len() == 1 {
        lengths[used[0]] = 1;
        return lengths;
    }
    // nodes: leaves first, then the merged ones; a sorted queue is plenty for 30 to 286 symbols
    let mut weight: Vec<usize> = used.iter().map(|&i| freq[i]).collect();
    let mut parent: Vec<usize> = vec![NONE; used.len()];
    let mut queue: Vec<usize> = (0..used.len()).collect();
    // a stable sort, as JavaScript's sort is
    queue.sort_by(|&a, &b| weight[a].cmp(&weight[b]));
    while queue.len() > 1 {
        let (a, b) = (queue[0], queue[1]);
        let node = weight.len();
        let sum = weight[a] + weight[b];
        weight.push(sum);
        parent.push(NONE);
        parent[a] = node;
        parent[b] = node;
        queue.drain(..2);
        let w = weight[node];
        let at = queue.iter().position(|&q| weight[q] > w).unwrap_or(queue.len());
        queue.insert(at, node);
    }
    for (k, &sym) in used.iter().enumerate() {
        let mut depth = 0;
        let mut p = parent[k];
        while p != NONE {
            depth += 1;
            p = parent[p];
        }
        lengths[sym] = depth.min(limit);
    }
    // the Kraft sum in units of 2^-limit; over 2^limit the code is over-full
    let full: i64 = 1 << limit;
    let mut kraft: i64 = used.iter().map(|&s| 1i64 << (limit - lengths[s])).sum();
    while kraft > full {
        // lengthen the longest code that can still grow
        let mut pick = NONE;
        for &s in &used {
            if lengths[s] < limit && (pick == NONE || lengths[s] > lengths[pick]) {
                pick = s;
            }
        }
        kraft -= 1i64 << (limit - lengths[pick] - 1);
        lengths[pick] += 1;
    }
    // Lengthening can overshoot and leave the code incomplete, which zlib refuses: shorten the longest codes whose
    // step fits the gap until it is exactly full.
    while kraft < full {
        let mut pick = NONE;
        for &s in &used {
            let step = 1i64 << (limit - lengths[s]);
            if lengths[s] > 1 && step <= full - kraft && (pick == NONE || lengths[s] > lengths[pick]) {
                pick = s;
            }
        }
        if pick == NONE {
            break;
        }
        kraft += 1i64 << (limit - lengths[pick]);
        lengths[pick] -= 1;
    }
    lengths
}

/// Canonical codes for code lengths, each turned round, as deflate stores a code's most significant bit first.
fn codes_of(lengths: &[usize]) -> Vec<u32> {
    let mut count = [0u32; MAX_BITS + 1];
    for &l in lengths {
        count[l] += 1;
    }
    count[0] = 0;
    let mut next = [0u32; MAX_BITS + 2];
    let mut code = 0u32;
    for len in 1..=MAX_BITS {
        code = (code + count[len - 1]) << 1;
        next[len] = code;
    }
    lengths
        .iter()
        .map(|&l| {
            if l > 0 {
                let c = next[l];
                next[l] += 1;
                c.reverse_bits() >> (32 - l)
            } else {
                0
            }
        })
        .collect()
}

/// The symbol of each match length (up to MAX_MATCH), looked up for every match: the last whose base is not above it.
const LENGTH_SYMBOL: [u8; MAX_MATCH + 1] = {
    let mut t = [0u8; MAX_MATCH + 1];
    let mut len = 3;
    while len <= MAX_MATCH {
        let mut i = 28;
        while LEN_BASE[i] > len {
            i -= 1;
        }
        t[len] = i as u8;
        len += 1;
    }
    t
};

#[inline(always)]
fn length_symbol(len: usize) -> usize {
    LENGTH_SYMBOL[len] as usize
}

/// The symbol of a distance (from 1): two for each power of two from 4 on, by the bit after the highest.
#[inline(always)]
fn dist_symbol(d: usize) -> usize {
    let x = (d - 1) as u32;
    if x < 2 {
        return x as usize;
    }
    let top = 31 - x.leading_zeros();
    (2 * top + ((x >> (top - 1)) & 1)) as usize
}

/// One dynamic block of symbols: literals as 0-255, matches as their length (lits) and distance (dists, non-zero).
fn write_block(w: &mut BitWriter, lits: &[u16], dists: &[u16], last: bool) {
    let count = lits.len();
    let mut lit_freq = [0usize; 286];
    let mut dist_freq = [0usize; 30];
    for i in 0..count {
        if dists[i] == 0 {
            lit_freq[lits[i] as usize] += 1;
        } else {
            lit_freq[257 + length_symbol(lits[i] as usize)] += 1;
            dist_freq[dist_symbol(dists[i] as usize)] += 1;
        }
    }
    lit_freq[256] = 1;
    // a block with no matches still needs a distance code
    if dist_freq.iter().all(|&f| f == 0) {
        dist_freq[0] = 1;
    }
    let lit_len = code_lengths(&lit_freq, MAX_BITS);
    let dist_len = code_lengths(&dist_freq, MAX_BITS);
    let mut nlit = 286;
    while nlit > 257 && lit_len[nlit - 1] == 0 {
        nlit -= 1;
    }
    let mut ndist = 30;
    while ndist > 1 && dist_len[ndist - 1] == 0 {
        ndist -= 1;
    }

    // the two code lengths in a row, run-length coded with 16 (repeat), 17 and 18 (zeros)
    let all: Vec<usize> = lit_len[..nlit].iter().chain(dist_len[..ndist].iter()).copied().collect();
    let mut rle: Vec<(usize, u32, usize)> = Vec::new();
    let mut i = 0;
    while i < all.len() {
        let l = all[i];
        let mut run = 1;
        while i + run < all.len() && all[i + run] == l {
            run += 1;
        }
        let mut left = run;
        if l == 0 {
            while left >= 11 {
                let k = left.min(138);
                rle.push((18, (k - 11) as u32, 7));
                left -= k;
            }
            if left >= 3 {
                rle.push((17, (left - 3) as u32, 3));
                left = 0;
            }
        } else {
            rle.push((l, 0, 0));
            left -= 1;
            while left >= 3 {
                let k = left.min(6);
                rle.push((16, (k - 3) as u32, 2));
                left -= k;
            }
        }
        while left > 0 {
            rle.push((l, 0, 0));
            left -= 1;
        }
        i += run;
    }
    let mut cl_freq = [0usize; 19];
    for &(s, _, _) in &rle {
        cl_freq[s] += 1;
    }
    let cl_len = code_lengths(&cl_freq, 7);
    let cl_code = codes_of(&cl_len);
    let mut ncl = 19;
    while ncl > 4 && cl_len[CL_ORDER[ncl - 1]] == 0 {
        ncl -= 1;
    }

    w.bits(if last { 1 } else { 0 }, 1);
    w.bits(2, 2);
    w.bits((nlit - 257) as u32, 5);
    w.bits((ndist - 1) as u32, 5);
    w.bits((ncl - 4) as u32, 4);
    for &order in CL_ORDER.iter().take(ncl) {
        w.bits(cl_len[order] as u32, 3);
    }
    for &(s, extra, n) in &rle {
        w.bits(cl_code[s], cl_len[s]);
        if n > 0 {
            w.bits(extra, n);
        }
    }
    let lit_code = codes_of(&lit_len);
    let dist_code = codes_of(&dist_len);
    for i in 0..count {
        let d = dists[i] as usize;
        if d == 0 {
            w.bits(lit_code[lits[i] as usize], lit_len[lits[i] as usize]);
        } else {
            let len = lits[i] as usize;
            let ls = length_symbol(len);
            w.bits(lit_code[257 + ls], lit_len[257 + ls]);
            if LEN_EXTRA[ls] > 0 {
                w.bits((len - LEN_BASE[ls]) as u32, LEN_EXTRA[ls]);
            }
            let ds = dist_symbol(d);
            w.bits(dist_code[ds], dist_len[ds]);
            if DIST_EXTRA[ds] > 0 {
                w.bits((d - DIST_BASE[ds]) as u32, DIST_EXTRA[ds]);
            }
        }
    }
    w.bits(lit_code[256], lit_len[256]);
}

fn adler32(data: &[u8]) -> u32 {
    let mut a: u64 = 1;
    let mut b: u64 = 0;
    for chunk in data.chunks(5552) {
        for &x in chunk {
            a += x as u64;
            b += a;
        }
        a %= 65521;
        b %= 65521;
    }
    (((b as u32) << 16) | a as u32) as u32
}

/// No position in a hash chain (the head of an empty one).
const NO_POS: u32 = u32::MAX;

/// Four bytes of `data` at `at`, as one number.
#[inline(always)]
fn four(data: &[u8], at: usize) -> u32 {
    match data.get(at..at + 4) {
        Some(b) => u32::from_le_bytes([b[0], b[1], b[2], b[3]]),
        None => 0,
    }
}

/// Eight bytes of `data` at `at`, as one number.
#[inline(always)]
fn eight(data: &[u8], at: usize) -> u64 {
    match data.get(at..at + 8) {
        Some(b) => u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]),
        None => 0,
    }
}

/// How far `data` is the same from `c` on and from `i` on (c < i), at most `limit`, where i + limit is inside it.
#[inline(always)]
fn match_len(data: &[u8], c: usize, i: usize, limit: usize) -> usize {
    let mut len = 0;
    while len + 8 <= limit {
        let x = eight(data, c + len) ^ eight(data, i + len);
        if x != 0 {
            return len + (x.trailing_zeros() / 8) as usize;
        }
        len += 8;
    }
    while len < limit && data[c + len] == data[i + len] {
        len += 1;
    }
    len
}

/// `data` as a zlib stream: greedy matches over a 32 KiB window, a dynamic code per block.
pub fn deflate(data: &[u8]) -> Vec<u8> {
    let n = data.len();
    let mut w = BitWriter { out: vec![0x78, 0x9c], buf: 0, have: 0 };
    // three bytes' hash; the callers have i + 2 < n
    let hash = |i: usize| -> usize {
        match data.get(i..i + 3) {
            Some(b) => (((b[0] as u32) << 10) ^ ((b[1] as u32) << 5) ^ b[2] as u32) as usize & ((1 << HASH_BITS) - 1),
            None => 0,
        }
    };
    // the chains' tables, of a fixed size so a masked index needs no check
    let mut head: Box<[u32; 1 << HASH_BITS]> = Box::new([NO_POS; 1 << HASH_BITS]);
    let mut prev: Box<[u32; WINDOW]> = Box::new([0; WINDOW]);
    let insert = |head: &mut [u32; 1 << HASH_BITS], prev: &mut [u32; WINDOW], i: usize| {
        if i + 2 >= n {
            return;
        }
        let h = hash(i);
        prev[i & (WINDOW - 1)] = head[h];
        head[h] = i as u32;
    };
    let mut lits = vec![0u16; BLOCK_SYMBOLS];
    let mut dists = vec![0u16; BLOCK_SYMBOLS];
    let mut count = 0usize;
    let mut i = 0usize;
    while i < n {
        // a match of one or two bytes is never written, so only longer ones are looked for
        let mut best = 2usize;
        let mut best_dist = 0usize;
        if i + 2 < n {
            let limit = MAX_MATCH.min(n - i);
            let mut cand = head[hash(i)];
            let mut chain = 0;
            // a longer match than the best has these bytes too, the last of them the one after the best's end: most candidates
            // fall at this one comparison. (Within three of the data's end four bytes can't be read: every one is measured.)
            let whole = i + 4 <= n;
            let mut mask: u32 = 0x00ff_ffff;
            let mut from = 0usize;
            let mut want = four(data, i) & mask;
            while cand != NO_POS && i - cand as usize <= WINDOW && chain < MAX_CHAIN {
                let c = cand as usize;
                if !whole || four(data, c + from) & mask == want {
                    let len = match_len(data, c, i, limit);
                    if len > best {
                        best = len;
                        best_dist = i - c;
                        if len == limit {
                            break;
                        }
                        // best < limit, so the byte after its end is inside the data
                        mask = u32::MAX;
                        from = best - 3;
                        want = four(data, i + from);
                    }
                }
                let p = prev[c & (WINDOW - 1)];
                // (an empty chain's NO_POS is past every position, so it ends the walk here)
                if p >= cand {
                    break;
                }
                cand = p;
                chain += 1;
            }
        }
        if best >= 3 {
            lits[count] = best as u16;
            dists[count] = best_dist as u16;
            count += 1;
            for k in 0..best {
                insert(&mut head, &mut prev, i + k);
            }
            i += best;
        } else {
            lits[count] = data[i] as u16;
            dists[count] = 0;
            count += 1;
            insert(&mut head, &mut prev, i);
            i += 1;
        }
        if count == BLOCK_SYMBOLS {
            write_block(&mut w, &lits[..count], &dists[..count], i >= n);
            count = 0;
        }
    }
    if count > 0 || n == 0 {
        write_block(&mut w, &lits[..count], &dists[..count], true);
    }
    let mut z = w.finish();
    z.extend_from_slice(&adler32(data).to_be_bytes());
    z
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0 to 2, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = |i: usize| input.at(i).as_bytes().expect("bytes");
    match op {
        0 => inflate(bytes(0)).map(Value::Bytes),
        1 => {
            let dictionary: &[u8] = match input.at(1) {
                Value::Undefined => &[],
                d => d.as_bytes().expect("bytes"),
            };
            inflate_raw(bytes(0), dictionary).map(Value::Bytes)
        }
        2 => Ok(Value::Bytes(deflate(bytes(0)))),
        _ => Err(format!("no operation {op}")),
    }
}
