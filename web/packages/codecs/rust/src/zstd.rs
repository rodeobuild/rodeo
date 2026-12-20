//! Zstandard decompression: decompress(bytes) gives fzstd's decompress(bytes) (fzstd 0.1.1, MIT, Arjun Barrett) to the
//! byte, and fails wherever fzstd throws. It follows RFC 8878 with fzstd's behaviour at the edges: skippable frames
//! are skipped, frames run back to back, the checksum is not checked (its 4 bytes are skipped), a dictionary id is
//! ignored, the window is the declared window size, and a cut stream or any bytes fzstd refuses are refused.
//!
//! Port of fzstd's esm/index.mjs, step for step on typed-array semantics: reads past the data are 0 (undefined in
//! JavaScript), writes past a buffer are dropped, and subarray/fill take relative negative indexes. Two cases are
//! handed to the TypeScript (which is fzstd, so the bytes are still fzstd's) rather than followed: a Huffman table of
//! more than 11 bits, and a literal or match symbol past the end of its table (fzstd carries NaN through those).
//!
//! MIT License, Copyright (c) 2020 Arjun Barrett. Permission is hereby granted, free of charge, to any person obtaining
//! a copy of this software and associated documentation files (the "Software"), to deal in the Software without
//! restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
//! and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to
//! the following conditions: The above copyright notice and this permission notice shall be included in all copies
//! or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//! IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
//! NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//! LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
//! SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

type R<T> = Result<T, String>;

fn bad<T>() -> R<T> {
    Err("invalid zstd data".to_string())
}

/// dat[i] in JavaScript: 0 past either end (undefined reads as 0 in every bit operation here)
fn g(d: &[u8], i: i64) -> u32 {
    if i >= 0 && (i as usize) < d.len() {
        d[i as usize] as u32
    } else {
        0
    }
}

/// the bytes at c, c+1 (and c+2, c+3) as one little-endian number: 0 past the data, as `g` reads them
#[inline(always)]
fn r2(d: &[u8], c: i64) -> u32 {
    if c >= 0 && (c as usize) + 2 <= d.len() {
        d[c as usize] as u32 | (d[c as usize + 1] as u32) << 8
    } else {
        g(d, c) | (g(d, c + 1) << 8)
    }
}

#[inline(always)]
fn r3(d: &[u8], c: i64) -> u32 {
    if c >= 0 && (c as usize) + 3 <= d.len() {
        d[c as usize] as u32 | (d[c as usize + 1] as u32) << 8 | (d[c as usize + 2] as u32) << 16
    } else {
        g(d, c) | (g(d, c + 1) << 8) | (g(d, c + 2) << 16)
    }
}

#[inline(always)]
fn r4(d: &[u8], c: i64) -> u32 {
    if c >= 0 && (c as usize) + 4 <= d.len() {
        u32::from_le_bytes([d[c as usize], d[c as usize + 1], d[c as usize + 2], d[c as usize + 3]])
    } else {
        g(d, c) | (g(d, c + 1) << 8) | (g(d, c + 2) << 16) | (g(d, c + 3) << 24)
    }
}

/// msb: floor(log2(v)) for v >= 1, -1 for 0 or less (fzstd's msb)
fn msb(v: i64) -> i64 {
    if v <= 0 {
        -1
    } else {
        63 - v.leading_zeros() as i64
    }
}

/// JavaScript's `1 << n` as an int32 (n's low five bits)
fn js_shl(a: i64, n: i64) -> i64 {
    (a as i32).wrapping_shl((n & 31) as u32) as i64
}

/// rb(d, b, n): n little-endian bytes into an int32, the way fzstd's `|` and `<<` build it
fn rb(d: &[u8], b: i64, n: i64) -> i64 {
    let mut o: i32 = 0;
    for i in 0..n {
        o |= (g(d, b + i) as i32).wrapping_shl(((i * 8) & 31) as u32);
    }
    o as i64
}

/// a typed-array view: `len` bytes from `base` in the memory vector
#[derive(Clone, Copy)]
struct Buf {
    base: i64,
    len: i64,
}

/// the start index of subarray(start) / fill(v, start): a negative start counts from the end; both clamp
fn rel(len: i64, start: i64) -> i64 {
    if start < 0 {
        (len + start).max(0)
    } else {
        start.min(len)
    }
}

fn sub(b: Buf, start: i64) -> Buf {
    let s = rel(b.len, start);
    Buf { base: b.base + s, len: b.len - s }
}

fn rd(w: &[u8], b: Buf, i: i64) -> u8 {
    if i >= 0 && i < b.len {
        w[(b.base + i) as usize]
    } else {
        0
    }
}

fn wr(w: &mut [u8], b: Buf, i: i64, v: u8) {
    if i >= 0 && i < b.len {
        w[(b.base + i) as usize] = v;
    }
}

/// buf[dst..dst+n] = buf[src..src+n], one byte after another, as JavaScript's loop does
fn copy_lit(w: &mut [u8], b: Buf, src: i64, dst: i64, n: i64) {
    if src >= 0 && dst >= 0 && src + n <= b.len && dst + n <= b.len {
        let (s0, d0) = ((b.base + src) as usize, (b.base + dst) as usize);
        if n > 32 && dst < src {
            // the bytes read are never written before they are read: a move gives the same bytes
            w.copy_within(s0..s0 + n as usize, d0);
        } else {
            for k in 0..n as usize {
                w[d0 + k] = w[s0 + k];
            }
        }
    } else {
        for i in 0..n {
            let v = rd(w, b, src + i);
            wr(w, b, dst + i, v);
        }
    }
}

/// a match copied from `src` to `dst` (src < dst) over n bytes of w from `base`: the bytes repeat with period
/// dst - src, so a long match copies in runs that double, each between bytes already written
fn copy_match(w: &mut [u8], base: usize, src: usize, dst: usize, n: usize) {
    if n <= 32 {
        for k in 0..n {
            w[base + dst + k] = w[base + src + k];
        }
        return;
    }
    let end = dst + n;
    let mut d = dst;
    while d < end {
        let len = (d - src).min(end - d);
        w.copy_within(base + src..base + src + len, base + d);
        d += len;
    }
}

/// TypedArray fill(value, start, end) over a region
fn fill(w: &mut [u8], b: Buf, v: u8, start: i64, end: Option<i64>) {
    let s = rel(b.len, start);
    let e = match end {
        None => b.len,
        Some(e) => rel(b.len, e),
    };
    if s < e {
        w[(b.base + s) as usize..(b.base + e) as usize].fill(v);
    }
}

/// the frame header (rzfh): a frame's checksum flag, content size and window size, or a skippable frame's size
enum Hdr {
    Skip(i64),
    Frame { b: i64, cc: i64, fss: i64, ws: i64 },
}

fn rzfh(dat: &[u8]) -> R<Hdr> {
    let n3 = g(dat, 0) | (g(dat, 1) << 8) | (g(dat, 2) << 16);
    if n3 == 0x2FB528 && g(dat, 3) == 253 {
        let flg = g(dat, 4) as i64;
        let ss = (flg >> 5) & 1;
        let cc = (flg >> 2) & 1;
        let df = flg & 3;
        let fcf = flg >> 6;
        if flg & 8 != 0 {
            return bad();
        }
        let mut bt = 6 - ss;
        let db = if df == 3 { 4 } else { df };
        bt += db;
        let fsb = if fcf != 0 { 1i64 << fcf } else { ss };
        let fss = rb(dat, bt, fsb) + if fcf == 1 { 256 } else { 0 };
        let mut ws = fss;
        if ss == 0 {
            let wb = js_shl(1, 10 + (g(dat, 5) as i64 >> 3));
            ws = wb + (wb >> 3) * (g(dat, 5) as i64 & 7);
        }
        if ws > 2145386496 {
            return bad();
        }
        Ok(Hdr::Frame { b: bt + fsb, cc, fss, ws })
    } else if ((n3 >> 4) | (g(dat, 3) << 20)) == 0x184D2A5 {
        let size = (g(dat, 4) | (g(dat, 5) << 8) | (g(dat, 6) << 16) | (g(dat, 7) << 24)) as i64;
        Ok(Hdr::Skip(size + 8))
    } else {
        bad()
    }
}

/// a finite-state table: accuracy log b; per state the symbol, the bit count and the next state's base
#[derive(Clone)]
struct Fse {
    b: i64,
    s: Vec<u8>,
    n: Vec<u8>,
    t: Vec<u16>,
    /// per state: symbol | bit count << 8 | next state's base << 16, the three read together
    pk: Vec<u32>,
}

impl Fse {
    fn new(b: i64, s: Vec<u8>, n: Vec<u8>, t: Vec<u16>) -> Fse {
        let pk = (0..s.len()).map(|i| s[i] as u32 | (n[i] as u32) << 8 | (t[i] as u32) << 16).collect();
        Fse { b, s, n, t, pk }
    }
}

/// a Huffman table: max bits b; per index the symbol and its bit count
#[derive(Clone)]
struct Huf {
    b: i64,
    s: Vec<u8>,
    n: Vec<u8>,
    /// per state: symbol << 8 | bit count (s and n together)
    e: Vec<u32>,
}

/// read finite state entropy: the byte after the table, and the table
fn rfse(dat: &[u8], bt: i64, mal: i64) -> R<(i64, Fse)> {
    let mut tpos: i64 = (bt << 3) + 4;
    let al = (g(dat, bt) as i64 & 15) + 5;
    if al > mal {
        return bad();
    }
    let sz = 1i64 << al;
    let mut probs = sz;
    let mut sym: i64 = -1;
    let mut ht = sz;
    let mut freq = vec![0i16; 1024];
    let mut syms = vec![0u8; sz as usize];
    let mut nbits = vec![0u8; sz as usize];
    let mut nstate = vec![0u16; sz as usize];
    while sym < 255 && probs > 0 {
        let bits = msb(probs + 1);
        let cbt = tpos >> 3;
        let msk = (1i64 << (bits + 1)) - 1;
        let val0 = (r3(dat, cbt) as i64 >> (tpos & 7)) & msk;
        let msk1fb = (1i64 << bits) - 1;
        let msv = msk - probs - 1;
        let sval = val0 & msk1fb;
        let mut val = val0;
        if sval < msv {
            tpos += bits;
            val = sval;
        } else {
            tpos += bits + 1;
            if val > msk1fb {
                val -= msv;
            }
        }
        val -= 1;
        sym += 1;
        if sym < 1024 {
            freq[sym as usize] = val as i16;
        }
        if val == -1 {
            probs += val;
            ht -= 1;
            syms[ht as usize] = sym as u8;
        } else {
            probs -= val;
        }
        if val == 0 {
            loop {
                let rbt = tpos >> 3;
                let re = (r2(dat, rbt) as i64 >> (tpos & 7)) & 3;
                tpos += 2;
                sym += re;
                if re != 3 {
                    break;
                }
            }
        }
    }
    if sym > 255 || probs != 0 {
        return bad();
    }
    let mut sympos: i64 = 0;
    let sstep = (sz >> 1) + (sz >> 3) + 3;
    let smask = sz - 1;
    // dstate is the u16 view of freq: a symbol's count starts at its frequency (or -freq below one)
    let mut dstate: Vec<u16> = (0..256).map(|s| freq[s] as u16).collect();
    for s in 0..=sym {
        let sf = freq[s as usize] as i64;
        if sf < 1 {
            dstate[s as usize] = (-sf) as u16;
            continue;
        }
        for _ in 0..sf {
            syms[sympos as usize] = s as u8;
            let mut guard = 0i64;
            loop {
                sympos = (sympos + sstep) & smask;
                guard += 1;
                if sympos < ht {
                    break;
                }
                if guard > 2 * sz {
                    return bad();
                }
            }
        }
    }
    if sympos != 0 {
        return bad();
    }
    for i in 0..sz as usize {
        let si = syms[i] as usize;
        let ns = dstate[si] as i64;
        dstate[si] = dstate[si].wrapping_add(1);
        let nb = al - msb(ns);
        nbits[i] = nb as u8;
        nstate[i] = (js_shl(ns, nb) - sz) as u16;
    }
    Ok(((tpos + 7) >> 3, Fse::new(al, syms, nbits, nstate)))
}

/// the bytes dat.subarray(from, to) in JavaScript: both clamped to the data, empty when to < from
fn sl(dat: &[u8], from: i64, to: i64) -> &[u8] {
    let n = dat.len() as i64;
    let f = from.clamp(0, n);
    let t = to.clamp(f, n);
    &dat[f as usize..t as usize]
}

/// out.subarray(start, end) over a region
fn subr(b: Buf, start: i64, end: i64) -> Buf {
    let s = rel(b.len, start);
    let e = rel(b.len, end);
    Buf { base: b.base + s, len: (e - s).max(0) }
}

/// read a Huffman table (rhu): the byte after it, and the table
fn rhu(dat: &[u8], bt0: i64) -> R<(i64, Huf)> {
    let mut bt = bt0;
    let mut hw = [0u8; 256];
    let mut rc = [0u8; 12];
    let mut ri = [0u16; 12];
    let mut wc: i64 = -1;
    if bt < 0 || bt >= dat.len() as i64 {
        return bad();
    }
    let hb = g(dat, bt) as i64;
    if hb < 128 {
        let (ebt, fdt) = rfse(dat, bt + 1, 6)?;
        bt += hb;
        let epos = ebt << 3;
        let lb = g(dat, bt);
        if lb == 0 {
            return bad();
        }
        let mut st1: i64 = 0;
        let mut st2: i64 = 0;
        let mut btr1 = fdt.b;
        let mut btr2 = btr1;
        bt += 1;
        let mut fpos = (bt << 3) - 8 + msb(lb as i64);
        let st_ok = |s: i64| s >= 0 && (s as usize) < fdt.s.len();
        loop {
            fpos -= btr1;
            if fpos < epos {
                break;
            }
            let cbt = fpos >> 3;
            st1 += (r2(dat, cbt) as i64 >> (fpos & 7)) & ((1i64 << btr1) - 1);
            if !st_ok(st1) {
                return bad();
            }
            wc += 1;
            if wc >= 255 {
                return bad();
            }
            hw[wc as usize] = fdt.s[st1 as usize];
            fpos -= btr2;
            if fpos < epos {
                break;
            }
            let cbt = fpos >> 3;
            st2 += (r2(dat, cbt) as i64 >> (fpos & 7)) & ((1i64 << btr2) - 1);
            if !st_ok(st2) {
                return bad();
            }
            wc += 1;
            if wc >= 255 {
                return bad();
            }
            hw[wc as usize] = fdt.s[st2 as usize];
            btr1 = fdt.n[st1 as usize] as i64;
            st1 = fdt.t[st1 as usize] as i64;
            btr2 = fdt.n[st2 as usize] as i64;
            st2 = fdt.t[st2 as usize] as i64;
        }
        wc += 1;
        if wc > 255 {
            return bad();
        }
    } else {
        wc = hb - 127;
        let mut i: i64 = 0;
        while i < wc {
            bt += 1;
            let byte = g(dat, bt);
            hw[i as usize] = (byte >> 4) as u8;
            hw[i as usize + 1] = (byte & 15) as u8;
            i += 2;
        }
        bt += 1;
    }
    let mut wes: i64 = 0;
    for i in 0..wc as usize {
        let wt = hw[i] as i64;
        if wt > 11 {
            return bad();
        }
        if wt != 0 {
            wes += 1 << (wt - 1);
        }
    }
    let mb = msb(wes) + 1;
    if mb > 11 {
        // fzstd reads past its 12-entry rank view here; refused instead (see the module notes)
        return bad();
    }
    let ts = 1i64 << mb;
    let rem = ts - wes;
    if rem & (rem - 1) != 0 {
        return bad();
    }
    hw[wc as usize] = (msb(rem) + 1) as u8;
    wc += 1;
    for i in 0..wc as usize {
        let wt = hw[i] as i64;
        let v = if wt != 0 { mb + 1 - wt } else { 0 };
        hw[i] = v as u8;
        rc[v as usize] = rc[v as usize].wrapping_add(1);
    }
    let mut syms = vec![0u8; ts as usize];
    let mut nb = vec![0u8; ts as usize];
    let ntb = Buf { base: 0, len: ts };
    ri[mb as usize] = 0;
    let mut i = mb;
    while i > 0 {
        let pv = ri[i as usize] as i64;
        let end = pv + rc[i as usize] as i64 * (1i64 << (mb - i));
        ri[(i - 1) as usize] = end as u16;
        fill(&mut nb, ntb, i as u8, pv, Some(end));
        i -= 1;
    }
    if ri[0] as i64 != ts {
        return bad();
    }
    for i in 0..wc as usize {
        let bits = hw[i] as i64;
        if bits != 0 {
            let code = ri[bits as usize] as i64;
            let end = code + (1i64 << (mb - bits));
            ri[bits as usize] = end as u16;
            fill(&mut syms, ntb, i as u8, code, Some(end));
        }
    }
    let e: Vec<u32> = syms.iter().zip(nb.iter()).map(|(&sy, &n)| ((sy as u32) << 8) | n as u32).collect();
    Ok((bt, Huf { b: mb, s: syms, n: nb, e }))
}

/// the default tables (dmlt, doct, dllt) of RFC 8878 as fzstd builds them
fn default_tables() -> R<[Fse; 3]> {
    let dmlt = rfse(
        &[33, 20, 196, 24, 99, 140, 33, 132, 16, 66, 8, 33, 132, 16, 66, 8, 33, 68, 68, 68, 68, 68, 68, 68, 68, 36, 9],
        0,
        6,
    )?
    .1;
    let doct = rfse(&[32, 132, 16, 66, 102, 70, 68, 68, 68, 68, 36, 73, 2], 0, 5)?.1;
    let dllt = rfse(&[81, 16, 99, 140, 49, 198, 24, 99, 12, 33, 196, 24, 99, 102, 102, 134, 70, 146, 4], 0, 6)?.1;
    Ok([dmlt, doct, dllt])
}

/// the bit counts and baselines of literal lengths and match lengths (llb, llbl, mlb, mlbl)
fn code_tables() -> (Vec<u8>, Vec<i64>, Vec<u8>, Vec<i64>) {
    let llb_ints: [i32; 9] = [0, 0, 0, 0, 16843009, 50528770, 134678020, 202050057, 269422093];
    let mlb_ints: [i32; 14] = [0, 0, 0, 0, 0, 0, 0, 0, 16843009, 50528770, 117769220, 185207048, 252579084, 16];
    let llb: Vec<u8> = llb_ints.iter().flat_map(|x| x.to_le_bytes()).take(36).collect();
    let mlb: Vec<u8> = mlb_ints.iter().flat_map(|x| x.to_le_bytes()).take(53).collect();
    let b2bl = |b: &[u8], s0: i64| -> Vec<i64> {
        let mut s = s0;
        let mut out = Vec::with_capacity(b.len());
        for &bits in b {
            out.push(s);
            s += 1i64 << bits;
        }
        out
    };
    let llbl = b2bl(&llb, 0);
    let mlbl = b2bl(&mlb, 3);
    (llb, llbl, mlb, mlbl)
}

/// decode a Huffman stream into a region, one stream (dhu): the symbol and bit count of each state come from the
/// table's entries (symbol << 8 | bits), and the bits are read as fzstd reads them, with its one extra step past the
/// region's end
fn dhu(dat: &[u8], w: &mut [u8], out: Buf, hu: &Huf) -> R<()> {
    let len = dat.len() as i64;
    let ss = out.len;
    if len == 0 {
        return bad();
    }
    let lb = dat[(len - 1) as usize] as i64;
    if lb == 0 {
        return bad();
    }
    let msk = ((1i64 << hu.b) - 1) as u32;
    let eb = -hu.b;
    let mut st: u32 = 0;
    let mut btr = hu.b;
    let mut pos = (len << 3) - 8 + msb(lb) - btr;
    let mut i: i64 = -1;
    while pos > eb && i < ss {
        let val = r3(dat, pos >> 3) >> ((pos & 7) as u32);
        st = ((st << btr) | val) & msk;
        let e = hu.e[st as usize];
        i += 1;
        if i < ss {
            w[(out.base + i) as usize] = (e >> 8) as u8;
        }
        btr = (e & 0xff) as i64;
        pos -= btr;
    }
    if pos != eb || i + 1 != ss {
        return bad();
    }
    Ok(())
}

/// decode a Huffman stream split into four (dhu4)
fn dhu4(dat: &[u8], w: &mut [u8], out: Buf, hu: &Huf) -> R<()> {
    let ss = out.len;
    let sz1 = (ss + 3) >> 2;
    let sz2 = sz1 << 1;
    let sz3 = sz1 + sz2;
    let dlen = dat.len() as i64;
    let mut bt: i64 = 6;
    let x = (g(dat, 0) | (g(dat, 1) << 8)) as i64;
    let d1 = sl(dat, bt, bt + x);
    bt += x;
    dhu(d1, w, subr(out, 0, sz1), hu)?;
    let x = (g(dat, 2) | (g(dat, 3) << 8)) as i64;
    let d2 = sl(dat, bt, bt + x);
    bt += x;
    dhu(d2, w, subr(out, sz1, sz2), hu)?;
    let x = (g(dat, 4) | (g(dat, 5) << 8)) as i64;
    let d3 = sl(dat, bt, bt + x);
    bt += x;
    dhu(d3, w, subr(out, sz2, sz3), hu)?;
    let d4 = sl(dat, bt, dlen);
    dhu(d4, w, subr(out, sz3, ss), hu)?;
    Ok(())
}

/// what a frame carries across its blocks (fzstd's state object)
struct St {
    /// byte position in the frame's data
    b: i64,
    /// output position (a frame whose content size is known writes into its whole output)
    y: i64,
    /// the frame's last block was read
    last: bool,
    /// window end for matches that reach back before the block (fzstd's st.e)
    e: i64,
    /// repeat offsets (int32 in fzstd)
    o: [i64; 3],
    /// the largest block (min(128 KB, window size))
    m: i64,
    /// the last compressed block's tables, for repeat-mode tables
    t: Option<[Fse; 3]>,
    /// the last Huffman table, for treeless literals
    h: Option<Huf>,
    /// the window's length
    wl: i64,
}

/// the default tables and the literal/match code tables, built once per call
struct Ctx {
    defaults: [Fse; 3],
    llb: Vec<u8>,
    llbl: Vec<i64>,
    mlb: Vec<u8>,
    mlbl: Vec<i64>,
}

/// the window's byte at i (0 outside it, as fzstd's undefined reads); the window starts at `shift` in w
fn win(w: &[u8], wl: i64, shift: i64, i: i64) -> u8 {
    if i >= 0 && i < wl {
        let a = shift + i;
        if a >= 0 && (a as usize) < w.len() {
            return w[a as usize];
        }
    }
    0
}

/// an int32 stored in an Int32Array: wraps
fn s32(x: i64) -> i64 {
    x as i32 as i64
}

/// read a Zstandard block (rzb): None where fzstd returns nothing (a truncated block). With `out` the block is
/// written into the frame's output (w, from st.y); otherwise the block's bytes are returned, and w is the window
/// with a block's room after its end while the block is decoded (back to the window's length on return).
fn rzb(dat: &[u8], st: &mut St, w: &mut Vec<u8>, ctx: &Ctx, out: bool) -> R<Option<Vec<u8>>> {
    let wl = st.wl;
    let dlen = dat.len() as i64;
    let mut bt = st.b;
    let b0 = g(dat, bt) as i64;
    let btype = (b0 >> 1) & 3;
    st.last = b0 & 1 != 0;
    let sz = (b0 >> 3) | ((g(dat, bt + 1) as i64) << 5) | ((g(dat, bt + 2) as i64) << 13);
    bt += 3;
    let ebt = bt + sz;
    if btype == 1 {
        if bt >= dlen {
            return Ok(None);
        }
        st.b = bt + 1;
        let v = g(dat, bt) as u8;
        if out {
            let y = st.y;
            fill(w, Buf { base: 0, len: wl }, v, y, Some(y + sz));
            st.y += sz;
            return Ok(Some(Vec::new()));
        }
        w.resize(w.len() + sz as usize, v);
        return Ok(Some(Vec::new()));
    }
    if ebt > dlen {
        return Ok(None);
    }
    if btype == 0 {
        st.b = ebt;
        let src = sl(dat, bt, ebt);
        if out {
            let y = st.y;
            if y + src.len() as i64 > wl {
                return bad();
            }
            w[y as usize..y as usize + src.len()].copy_from_slice(src);
            st.y += sz;
            return Ok(Some(Vec::new()));
        }
        w.extend_from_slice(src);
        return Ok(Some(Vec::new()));
    }
    if btype != 2 {
        return bad();
    }
    // literals section
    let b3 = g(dat, bt) as i64;
    let lbt = b3 & 3;
    let sf = (b3 >> 2) & 3;
    let mut lss = b3 >> 4;
    let mut lcs: i64 = 0;
    let mut s4: i64 = 0;
    if lbt < 2 {
        if sf & 1 != 0 {
            bt += 1;
            let mut v = (g(dat, bt) as i64) << 4;
            if sf & 2 != 0 {
                bt += 1;
                v |= (g(dat, bt) as i64) << 12;
            }
            lss |= v;
        } else {
            lss = b3 >> 3;
        }
    } else {
        s4 = sf;
        if sf < 2 {
            bt += 1;
            lss |= ((g(dat, bt) as i64) & 63) << 4;
            lcs = (g(dat, bt) as i64) >> 6;
            bt += 1;
            lcs |= (g(dat, bt) as i64) << 2;
        } else if sf == 2 {
            bt += 1;
            lss |= (g(dat, bt) as i64) << 4;
            bt += 1;
            lss |= ((g(dat, bt) as i64) & 3) << 12;
            lcs = (g(dat, bt) as i64) >> 2;
            bt += 1;
            lcs |= (g(dat, bt) as i64) << 6;
        } else {
            bt += 1;
            lss |= (g(dat, bt) as i64) << 4;
            bt += 1;
            lss |= ((g(dat, bt) as i64) & 63) << 12;
            lcs = (g(dat, bt) as i64) >> 6;
            bt += 1;
            lcs |= (g(dat, bt) as i64) << 2;
            bt += 1;
            lcs |= (g(dat, bt) as i64) << 10;
        }
    }
    bt += 1;
    // the block's buffer: the output from st.y (out), or a block's room after the window
    let buf = if out {
        let base = st.y.min(wl);
        let end = (st.y + st.m).min(wl);
        Buf { base, len: (end - base).max(0) }
    } else {
        if st.m < 0 {
            return bad();
        }
        let base = w.len() as i64;
        w.resize((base + st.m) as usize, 0);
        Buf { base, len: st.m }
    };
    let mut spl = buf.len - lss;
    // window reads: the window is the wl bytes before the block in block mode, the output itself otherwise
    let shift = if out { 0 } else { buf.base - wl };
    if lbt == 0 {
        let src = sl(dat, bt, bt + lss);
        bt += lss;
        if spl < 0 || spl + src.len() as i64 > buf.len {
            return bad();
        }
        let at = (buf.base + spl) as usize;
        w[at..at + src.len()].copy_from_slice(src);
    } else if lbt == 1 {
        let v = g(dat, bt) as u8;
        bt += 1;
        fill(w, buf, v, spl, None);
    } else {
        let hu: Huf;
        if lbt == 2 {
            let (nbt, h) = rhu(dat, bt)?;
            lcs += bt - nbt;
            bt = nbt;
            st.h = Some(h.clone());
            hu = h;
        } else {
            hu = match &st.h {
                Some(h) => h.clone(),
                None => return bad(),
            };
        }
        let lit = sl(dat, bt, bt + lcs);
        bt += lcs;
        let region = sub(buf, spl);
        if s4 != 0 {
            dhu4(lit, w, region, &hu)?;
        } else {
            dhu(lit, w, region, &hu)?;
        }
    }
    // sequences
    let mut ns = g(dat, bt) as i64;
    bt += 1;
    if ns != 0 {
        if ns == 255 {
            ns = r2(dat, bt) as i64 + 0x7F00;
            bt += 2;
        } else if ns > 127 {
            ns = ((ns - 128) << 8) | g(dat, bt) as i64;
            bt += 1;
        }
        let scm = g(dat, bt) as i64;
        bt += 1;
        if scm & 3 != 0 {
            return bad();
        }
        let mut dts = ctx.defaults.clone();
        for i in [2usize, 1, 0] {
            let md = (scm >> (i as i64 * 2 + 2)) & 3;
            if md == 1 {
                dts[i] = Fse::new(0, vec![g(dat, bt) as u8], vec![0], vec![0]);
                bt += 1;
            } else if md == 2 {
                let (nbt, t) = rfse(dat, bt, 9 - (i as i64 & 1))?;
                bt = nbt;
                dts[i] = t;
            } else if md == 3 {
                match &st.t {
                    Some(p) => dts[i] = p[i].clone(),
                    None => return bad(),
                }
            }
        }
        let (mlt, oct, llt) = (dts[0].clone(), dts[1].clone(), dts[2].clone());
        st.t = Some(dts);
        let lb = g(dat, ebt - 1) as i64;
        if lb == 0 {
            return bad();
        }
        let mut spos = (ebt << 3) - 8 + msb(lb) - llt.b;
        let mut cbt = spos >> 3;
        let mut oubt: i64 = 0;
        let mut lst = (r2(dat, cbt) as i64 >> (spos & 7)) & ((1i64 << llt.b) - 1);
        spos -= oct.b;
        cbt = spos >> 3;
        let mut ost = (r2(dat, cbt) as i64 >> (spos & 7)) & ((1i64 << oct.b) - 1);
        spos -= mlt.b;
        cbt = spos >> 3;
        let mut mst = (r2(dat, cbt) as i64 >> (spos & 7)) & ((1i64 << mlt.b) - 1);
        for _ in 0..ns {
            let el = llt.pk[lst as usize];
            let em = mlt.pk[mst as usize];
            let eo = oct.pk[ost as usize];
            let llc = (el & 0xff) as usize;
            let lbtr = ((el >> 8) & 0xff) as i64;
            let mlc = (em & 0xff) as usize;
            let mbtr = ((em >> 8) & 0xff) as i64;
            let ofc = (eo & 0xff) as i64;
            let obtr = ((eo >> 8) & 0xff) as i64;
            if llc >= ctx.llb.len() || mlc >= ctx.mlb.len() {
                // fzstd reads NaN lengths from such symbols; refused
                return bad();
            }
            spos -= ofc;
            cbt = spos >> 3;
            let ofp = js_shl(1, ofc);
            let x = r4(dat, cbt) >> ((spos & 7) as u32);
            let mask = (ofp - 1) as i32;
            let mut off = ofp + ((x as i32 & mask) as i64);
            spos -= ctx.mlb[mlc] as i64;
            cbt = spos >> 3;
            let ml0 = (r3(dat, cbt) as i64 >> (spos & 7))
                & ((1i64 << ctx.mlb[mlc]) - 1);
            let mut ml = ctx.mlbl[mlc] + ml0;
            spos -= ctx.llb[llc] as i64;
            cbt = spos >> 3;
            let ll0 = (r3(dat, cbt) as i64 >> (spos & 7))
                & ((1i64 << ctx.llb[llc]) - 1);
            let ll = ctx.llbl[llc] + ll0;
            spos -= lbtr;
            cbt = spos >> 3;
            lst = (el >> 16) as i64 + ((r2(dat, cbt) as i64 >> (spos & 7)) & ((1i64 << lbtr) - 1));
            spos -= mbtr;
            cbt = spos >> 3;
            mst = (em >> 16) as i64 + ((r2(dat, cbt) as i64 >> (spos & 7)) & ((1i64 << mbtr) - 1));
            spos -= obtr;
            cbt = spos >> 3;
            ost = (eo >> 16) as i64 + ((r2(dat, cbt) as i64 >> (spos & 7)) & ((1i64 << obtr) - 1));
            if off > 3 {
                st.o[2] = st.o[1];
                st.o[1] = st.o[0];
                off -= 3;
                st.o[0] = s32(off);
            } else {
                let idx = off - (ll != 0) as i64;
                if idx != 0 {
                    off = if idx == 3 { st.o[0] - 1 } else { st.o[idx as usize] };
                    if idx > 1 {
                        st.o[2] = st.o[1];
                    }
                    st.o[1] = st.o[0];
                    st.o[0] = s32(off);
                } else {
                    off = st.o[0];
                }
            }
            copy_lit(w, buf, spl, oubt, ll);
            oubt += ll;
            spl += ll;
            let mut stin = oubt - off;
            if stin < 0 {
                let mut len = -stin;
                let bs = st.e + stin;
                if len > ml {
                    len = ml;
                }
                for i in 0..len {
                    let v = win(w, wl, shift, bs + i);
                    wr(w, buf, oubt + i, v);
                }
                oubt += len;
                ml -= len;
                stin = 0;
            }
            if stin >= 0 && oubt + ml <= buf.len {
                copy_match(w, buf.base as usize, stin as usize, oubt as usize, ml as usize);
            } else {
                for i in 0..ml {
                    let v = rd(w, buf, stin + i);
                    wr(w, buf, oubt + i, v);
                }
            }
            oubt += ml;
        }
        if oubt != spl {
            while spl < buf.len {
                let v = rd(w, buf, spl);
                wr(w, buf, oubt, v);
                oubt += 1;
                spl += 1;
            }
        } else {
            oubt = buf.len;
        }
        st.b = ebt;
        if out {
            st.y += oubt;
            return Ok(Some(Vec::new()));
        }
        let n = oubt.min(buf.len).max(0);
        w.truncate((buf.base + n) as usize);
        return Ok(Some(Vec::new()));
    }
    // no sequences: the literals are the block
    if out {
        st.y += lss;
        if spl != 0 {
            for i in 0..lss {
                let v = rd(w, buf, spl + i);
                wr(w, buf, i, v);
            }
        }
        st.b = ebt;
        return Ok(Some(Vec::new()));
    }
    let start = if spl != 0 { rel(buf.len, spl) } else { 0 };
    w.copy_within((buf.base + start) as usize..(buf.base + buf.len) as usize, buf.base as usize);
    w.truncate((buf.base + buf.len - start) as usize);
    st.b = ebt;
    Ok(Some(Vec::new()))
}

/// decompress(bytes): fzstd's decompress(bytes) with no output buffer
pub fn decompress(dat0: &[u8]) -> R<Vec<u8>> {
    let (llb, llbl, mlb, mlbl) = code_tables();
    let ctx = Ctx { defaults: default_tables()?, llb, llbl, mlb, mlbl };
    let mut pieces: Vec<Vec<u8>> = Vec::new();
    let mut ol: i64 = 0;
    let mut pos: i64 = 0;
    while pos < dat0.len() as i64 {
        let dat = &dat0[pos as usize..];
        match rzfh(dat)? {
            Hdr::Skip(k) => pos += k,
            Hdr::Frame { b, cc, fss, ws } => {
                let len = if fss != 0 { fss } else { ws };
                if len + 12 < 0 {
                    return bad();
                }
                let wl = len.max(0);
                let declared = wl == fss;
                let mut st = St { b, y: 0, last: false, e: ws, o: [1, 4, 8], m: ws.min(131072), t: None, h: None, wl };
                let mut w = if declared { vec![0u8; wl as usize] } else { Vec::new() };
                if declared {
                    ol += fss;
                }
                loop {
                    let before = w.len() as i64;
                    if rzb(dat, &mut st, &mut w, &ctx, declared)?.is_none() {
                        return bad();
                    }
                    if declared {
                        st.e = st.y;
                    } else {
                        // a block is at most the window's length (fzstd copies it into the window)
                        let bl = w.len() as i64 - before;
                        if bl > wl {
                            return bad();
                        }
                        ol += bl;
                    }
                    if st.last {
                        break;
                    }
                }
                pieces.push(w);
                pos += st.b + cc * 4;
            }
        }
    }
    if pieces.len() == 1 {
        return Ok(pieces.pop().unwrap_or_default());
    }
    let mut out = Vec::with_capacity(ol.max(0) as usize);
    for p in pieces {
        out.extend_from_slice(&p);
    }
    Ok(out)
}

use rodeo_format::Value;

/// The module's operations (op 1500 + these): 0 decompress(bytes) → bytes, where fzstd throws, the TypeScript reads it.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let bytes = input.at(0).as_bytes().expect("bytes");
            match decompress(bytes) {
                Ok(out) => Ok(Value::Bytes(out)),
                Err(_) => Err(rodeo_format::wasm::to_typescript("zstd: fzstd would throw")),
            }
        }
        _ => Err(format!("no operation {op}")),
    }
}
