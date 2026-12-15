// DEFLATE (RFC 1951) as fflate 0.8.3 writes it for deflateSync (the zip entries openskp writes): the same greedy hash-chain
// matcher, the same blocks (cut at 24576 symbols or 7000 matches), the same code lengths (UZIP's tree and its length limit),
// the same stored blocks where they are smaller, byte for byte. Ported from fflate's esm/index.mjs (dflt, wblk, wfblk, hTree,
// hMap, lc, clen and the tables), so each function here follows the one of the same name there.
//
// fflate's MIT License (its LICENSE file; the copyright line is fflate's own):
//
// MIT License
//
// Copyright (c) 2026 Arjun Barrett
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
// files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
// modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
// Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
// Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
// WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
// COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
// ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

/// fleb: the extra bits of each length code
const FLEB: [u8; 32] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0, 0, 0, 0];
/// fdeb: the extra bits of each distance code
const FDEB: [u8; 32] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 0, 0];
/// clim: the order the code-length code lengths are written in
const CLIM: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
/// deo: (nice << 13) | chain, per level 1 to 9
const DEO: [u32; 9] = [65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632];

/// fflate's freb: the first value of each code (31 entries). b[0] is start + 1 (fflate's 1 << eb[-1], an undefined shift, is 1).
fn bases(eb: &[u8], start: u32) -> [u32; 31] {
    let mut b = [0u32; 31];
    let mut st = start;
    for (i, slot) in b.iter_mut().enumerate() {
        let e = if i == 0 { 0 } else { eb[i - 1] as u32 };
        st += 1 << e;
        *slot = st;
    }
    b
}

/// fflate's reverse table r: for a value j in code i's range, (j - b[i]) << 5 | i; 0 below the first range and where unset.
fn reverse_table(b: &[u32; 31], len: usize) -> Vec<i32> {
    let mut r = vec![0i32; len];
    for i in 1..30 {
        for j in b[i]..b[i + 1] {
            if let Some(slot) = r.get_mut(j as usize) {
                *slot = (((j - b[i]) << 5) | i as u32) as i32;
            }
        }
    }
    r
}

/// fflate's rev[]: the 15-bit reversal of v (0 where fflate's table has no entry, which is v at or above 32768)
fn rev15(v: u32) -> u32 {
    if v < 32768 {
        ((v as u16).reverse_bits() >> 1) as u32
    } else {
        0
    }
}

/// The output buffer. A write past its end is dropped and a read past it gives 0, as writes and reads of a Uint8Array do.
struct Out(Vec<u8>);

impl Out {
    /// d[o] |= v
    fn or(&mut self, i: usize, v: u32) {
        if let Some(x) = self.0.get_mut(i) {
            *x |= v as u8;
        }
    }
    /// d[o] = v
    fn set(&mut self, i: usize, v: u32) {
        if let Some(x) = self.0.get_mut(i) {
            *x = v as u8;
        }
    }
    fn get(&self, i: usize) -> u32 {
        self.0.get(i).copied().unwrap_or(0) as u32
    }
}

/// fflate's wbits: the bits of v (up to 16) at bit p
fn wbits(out: &mut Out, p: usize, v: u32) {
    let v = v << (p & 7);
    let o = p >> 3;
    out.or(o, v);
    out.or(o + 1, v >> 8);
}

/// fflate's wbits16: the bits of v (up to 24) at bit p
fn wbits16(out: &mut Out, p: usize, v: u32) {
    let v = v << (p & 7);
    let o = p >> 3;
    out.or(o, v);
    out.or(o + 1, v >> 8);
    out.or(o + 2, v >> 16);
}

/// fflate's wfblk: a stored block of `data` whose header starts at bit pos. Returns the bit after it.
fn wfblk(out: &mut Out, pos: usize, data: &[u8]) -> usize {
    let s = data.len();
    let o = (pos + 2 + 7) / 8;
    out.set(o, (s & 255) as u32);
    out.set(o + 1, ((s >> 8) & 255) as u32);
    let (a, b) = (out.get(o), out.get(o + 1));
    out.set(o + 2, a ^ 255);
    out.set(o + 3, b ^ 255);
    for (i, &x) in data.iter().enumerate() {
        out.set(o + i + 4, x as u32);
    }
    (o + 4 + s) * 8
}

/// A node of UZIP's Huffman tree (fflate's hTree): a leaf for a symbol (s >= 0) or an internal node (s == -1)
#[derive(Clone, Copy)]
struct Node {
    s: i32,
    f: u64,
    l: usize,
    r: usize,
}

const NO_CHILD: usize = usize::MAX;

/// fflate's ln: the depth of each leaf of the tree at n, written to l[symbol]; the largest depth (None where a child is missing)
fn depths(arena: &[Node], n: usize, l: &mut [u64], d: u64) -> Option<u64> {
    let node = *arena.get(n)?;
    if node.s == -1 {
        if node.l == NO_CHILD || node.r == NO_CHILD {
            return None;
        }
        let a = depths(arena, node.l, l, d + 1)?;
        let b = depths(arena, node.r, l, d + 1)?;
        Some(a.max(b))
    } else {
        *l.get_mut(node.s as usize)? = d;
        Some(d)
    }
}

/// fflate's hTree: the code length of each symbol of the frequencies d (mb is the longest code) and the longest code.
/// None where fflate would throw.
fn h_tree(d: &[u32], mb: u64) -> Option<(Vec<u8>, u64)> {
    let mut arena: Vec<Node> = Vec::new();
    let mut t2: Vec<usize> = Vec::new();
    for (i, &f) in d.iter().enumerate() {
        if f != 0 {
            arena.push(Node { s: i as i32, f: f as u64, l: NO_CHILD, r: NO_CHILD });
            t2.push(arena.len() - 1);
        }
    }
    let s = t2.len();
    if s == 0 {
        return Some((Vec::new(), 0));
    }
    if s == 1 {
        let sym = arena[t2[0]].s as usize;
        let mut v = vec![0u8; sym + 1];
        v[sym] = 1;
        return Some((v, 1));
    }
    let mut t: Vec<usize> = t2.clone();
    // stable, as JavaScript's sort is
    t.sort_by(|&a, &b| arena[a].f.cmp(&arena[b].f));
    arena.push(Node { s: -1, f: 25001, l: NO_CHILD, r: NO_CHILD });
    t.push(arena.len() - 1);
    let (l0, r0) = (t[0], t[1]);
    arena.push(Node { s: -1, f: arena[l0].f + arena[r0].f, l: l0, r: r0 });
    t[0] = arena.len() - 1;
    let (mut i0, mut i1, mut i2) = (0usize, 1usize, 2usize);
    while i1 != s - 1 {
        let pick_l = arena[*t.get(i0)?].f < arena[*t.get(i2)?].f;
        let lnode = if pick_l {
            i0 += 1;
            t[i0 - 1]
        } else {
            i2 += 1;
            t[i2 - 1]
        };
        let pick_r = i0 != i1 && arena[*t.get(i0)?].f < arena[*t.get(i2)?].f;
        let rnode = if pick_r {
            i0 += 1;
            t[i0 - 1]
        } else {
            i2 += 1;
            t[i2 - 1]
        };
        arena.push(Node { s: -1, f: arena[lnode].f + arena[rnode].f, l: lnode, r: rnode });
        *t.get_mut(i1)? = arena.len() - 1;
        i1 += 1;
    }
    let max_sym = t2.iter().map(|&id| arena[id].s as usize).max().unwrap_or(0);
    let mut tr = vec![0u64; max_sym + 1];
    let root = t[i1 - 1];
    let mut mbt = depths(&arena, root, &mut tr, 0)?;
    if mbt > mb {
        // UZIP's length limit: the symbols by code length (longest first), then by frequency
        let lft = mbt - mb;
        let cst: i64 = 1i64 << lft;
        let mut t2s = t2.clone();
        t2s.sort_by(|&a, &b| {
            let (sa, sb) = (arena[a].s as usize, arena[b].s as usize);
            tr[sb].cmp(&tr[sa]).then(arena[a].f.cmp(&arena[b].f))
        });
        let mut dt: i64 = 0;
        let mut i = 0usize;
        while i < s {
            let x = arena[t2s[i]].s as usize;
            if tr[x] > mb {
                dt += cst - (1i64 << (mbt - tr[x]));
                tr[x] = mb;
                i += 1;
            } else {
                break;
            }
        }
        dt >>= lft;
        while dt > 0 {
            let x = arena[*t2s.get(i)?].s as usize;
            if tr[x] < mb {
                dt -= 1i64 << (mb - tr[x] - 1);
                tr[x] += 1;
            } else {
                i += 1;
            }
        }
        let mut ii = i as isize;
        while ii >= 0 && dt != 0 {
            let x = arena[*t2s.get(ii as usize)?].s as usize;
            if tr[x] == mb {
                tr[x] -= 1;
                dt += 1;
            }
            ii -= 1;
        }
        mbt = mb;
    }
    Some((tr.iter().map(|&v| v as u8).collect(), mbt))
}

/// fflate's lc: the code lengths c as the run-length codes of the code-length alphabet (the codes and their count)
fn lc(c: &[u8]) -> (Vec<u16>, usize) {
    let mut s = c.len();
    while s != 0 {
        s -= 1;
        if c[s] != 0 {
            break;
        }
    }
    s += 1;
    let at = |i: usize| c.get(i).copied();
    let mut cl: Vec<u16> = Vec::new();
    // cl has s entries in fflate: a write past them is dropped (the count still runs on, and subarray(0, cli) cuts it)
    let w = |cl: &mut Vec<u16>, v: u16| {
        if cl.len() < s {
            cl.push(v);
        }
    };
    let val = |c: Option<u8>| c.unwrap_or(0) as u16;
    let mut cln = at(0);
    let mut cls: i64 = 1;
    for i in 1..=s {
        if at(i) == cln && i != s {
            cls += 1;
        } else {
            if cln.unwrap_or(0) == 0 && cls > 2 {
                while cls > 138 {
                    w(&mut cl, 32754);
                    cls -= 138;
                }
                if cls > 2 {
                    let v = if cls > 10 { ((cls - 11) << 5) | 28690 } else { ((cls - 3) << 5) | 12305 };
                    w(&mut cl, v as u16);
                    cls = 0;
                }
            } else if cls > 3 {
                w(&mut cl, val(cln));
                cls -= 1;
                while cls > 6 {
                    w(&mut cl, 8304);
                    cls -= 6;
                }
                if cls > 2 {
                    w(&mut cl, (((cls - 3) << 5) | 8208) as u16);
                    cls = 0;
                }
            }
            while cls > 0 {
                w(&mut cl, val(cln));
                cls -= 1;
            }
            cls = 1;
            cln = at(i);
        }
    }
    (cl, s)
}

/// fflate's clen: the bits the code lengths cl take at the frequencies cf (None where cf is shorter than cl)
fn clen(cf: &[u32], cl: &[u8]) -> Option<u64> {
    let mut l: u64 = 0;
    for (i, &len) in cl.iter().enumerate() {
        l += (*cf.get(i)? as u64) * len as u64;
    }
    Some(l)
}

/// fflate's hMap with r = 0: the reversed code of each symbol for the code lengths cd (mb is the longest code)
fn h_map(cd: &[u8], mb: usize) -> Vec<u16> {
    let s = cd.len();
    let mut l = vec![0u16; mb];
    for &c in cd {
        if c != 0 {
            if let Some(slot) = l.get_mut(c as usize - 1) {
                *slot = slot.wrapping_add(1);
            }
        }
    }
    let mut le = vec![0u16; mb];
    for i in 1..mb {
        le[i] = ((le[i - 1] as u32 + l[i - 1] as u32) << 1) as u16;
    }
    let mut co = vec![0u16; s];
    for (i, &c) in cd.iter().enumerate() {
        let c = c as usize;
        if c != 0 {
            if let Some(slot) = le.get_mut(c - 1) {
                let old = *slot;
                *slot = old.wrapping_add(1);
                co[i] = (rev15(old as u32) >> (15 - c)) as u16;
            }
        }
    }
    co
}

/// The fixed code lengths of the literal and length alphabet (flt) and of the distances (fdt)
fn fixed_lengths() -> ([u8; 288], [u8; 32]) {
    let mut flt = [0u8; 288];
    for (i, v) in flt.iter_mut().enumerate() {
        *v = if i < 144 {
            8
        } else if i < 256 {
            9
        } else if i < 280 {
            7
        } else {
            8
        };
    }
    (flt, [5u8; 32])
}

/// The tables a deflate call shares: the fixed codes, and the length and distance reverse tables (with fflate's fix-up
/// of length 258 to code 28)
struct Tables {
    flt: [u8; 288],
    fdt: [u8; 32],
    flm: Vec<u16>,
    fdm: Vec<u16>,
    revfl: Vec<i32>,
    revfd: Vec<i32>,
}

impl Tables {
    fn new() -> Tables {
        let (flt, fdt) = fixed_lengths();
        let fl_base = bases(&FLEB, 2);
        let fd_base = bases(&FDEB, 0);
        let mut revfl = reverse_table(&fl_base, fl_base[30] as usize);
        revfl[258] = 28;
        let revfd = reverse_table(&fd_base, fd_base[30] as usize);
        Tables { flm: h_map(&flt, 9), fdm: h_map(&fdt, 5), flt, fdt, revfl, revfd }
    }
}

/// fflate's wblk: one block of the symbols in syms (a match has bit 28 set, its length code in bits 18 to 22, its extra
/// length in bits 23 to 27, its distance code in the low 5 bits and its distance extra in bits 5 to 17; a literal is its
/// byte) over dat, the block being bl bytes from bs. Writes at bit p and returns the bit after the block.
#[allow(clippy::too_many_arguments)]
fn wblk(
    tb: &Tables,
    dat: &[u8],
    out: &mut Out,
    last: bool,
    syms: &[i32],
    lf: &mut [u32; 288],
    df: &mut [u32; 32],
    eb: u64,
    bs: usize,
    bl: usize,
    mut p: usize,
) -> Option<usize> {
    wbits(out, p, last as u32);
    p += 1;
    lf[256] += 1;
    let (dlt, mlb) = h_tree(lf, 15)?;
    let (ddt, mdb) = h_tree(df, 15)?;
    let (lclt, nlc) = lc(&dlt);
    let (lcdt, ndc) = lc(&ddt);
    let mut lcfreq = [0u32; 19];
    for &x in lclt.iter().chain(lcdt.iter()) {
        if let Some(slot) = lcfreq.get_mut((x & 31) as usize) {
            *slot += 1;
        }
    }
    let (lct, mlcb) = h_tree(&lcfreq, 7)?;
    let mut nlcc = 19usize;
    while nlcc > 4 && lct.get(CLIM[nlcc - 1]).copied().unwrap_or(0) == 0 {
        nlcc -= 1;
    }
    let flen = ((bl + 5) << 3) as u64;
    let ftlen = clen(lf, &tb.flt)? + clen(df, &tb.fdt)? + eb;
    let dtlen = clen(lf, &dlt)?
        + clen(df, &ddt)?
        + eb
        + 14
        + 3 * nlcc as u64
        + clen(&lcfreq, &lct)?
        + 2 * lcfreq[16] as u64
        + 3 * lcfreq[17] as u64
        + 7 * lcfreq[18] as u64;
    if flen <= ftlen && flen <= dtlen {
        return Some(wfblk(out, p, &dat[bs..bs + bl]));
    }
    let dynamic = dtlen < ftlen;
    wbits(out, p, 1 + dynamic as u32);
    p += 2;
    let (lm, ll, dm, dl): (&[u16], &[u8], &[u16], &[u8]);
    let (dyn_lm, dyn_dm);
    if dynamic {
        dyn_lm = h_map(&dlt, mlb as usize);
        dyn_dm = h_map(&ddt, mdb as usize);
        let llm = h_map(&lct, mlcb as usize);
        wbits(out, p, (nlc - 257) as u32);
        wbits(out, p + 5, (ndc - 1) as u32);
        wbits(out, p + 10, (nlcc - 4) as u32);
        p += 14;
        for i in 0..nlcc {
            wbits(out, p + 3 * i, lct.get(CLIM[i]).copied().unwrap_or(0) as u32);
        }
        p += 3 * nlcc;
        for clct in [&lclt, &lcdt] {
            for &x in clct.iter() {
                let len = (x & 31) as usize;
                wbits(out, p, llm.get(len).copied().unwrap_or(0) as u32);
                p += lct.get(len).copied().unwrap_or(0) as usize;
                if len > 15 {
                    wbits(out, p, ((x >> 5) & 127) as u32);
                    p += (x >> 12) as usize;
                }
            }
        }
        lm = &dyn_lm;
        ll = &dlt;
        dm = &dyn_dm;
        dl = &ddt;
    } else {
        lm = &tb.flm;
        ll = &tb.flt;
        dm = &tb.fdm;
        dl = &tb.fdt;
    }
    for &sym in syms {
        let sym = sym as u32;
        if sym > 255 {
            let len = ((sym >> 18) & 31) as usize;
            wbits16(out, p, lm[len + 257] as u32);
            p += ll[len + 257] as usize;
            if len > 7 {
                wbits(out, p, (sym >> 23) & 31);
                p += FLEB[len] as usize;
            }
            let dst = (sym & 31) as usize;
            wbits16(out, p, dm[dst] as u32);
            p += dl[dst] as usize;
            if dst > 3 {
                wbits16(out, p, (sym >> 5) & 8191);
                p += FDEB[dst] as usize;
            }
        } else {
            wbits16(out, p, lm[sym as usize] as u32);
            p += ll[sym as usize] as usize;
        }
    }
    wbits16(out, p, lm[256] as u32);
    Some(p + ll[256] as usize)
}

/// The tables a deflate call shares, built once (they are the same for every call)
static TABLES: std::sync::OnceLock<Tables> = std::sync::OnceLock::new();

fn tables() -> &'static Tables {
    TABLES.get_or_init(Tables::new)
}

/// DEFLATE-compresses dat the way fflate's deflateSync does at `level` (0 to 9), with a hash of `mem` bits. fflate's
/// dopt picks mem as ceil(max(8, min(13, ln(length))) * 1.5) (the caller does that in JavaScript, where Math.log is the
/// engine's). None where fflate would throw or the arguments are out of range.
pub fn deflate(dat: &[u8], level: u32, mem: u32) -> Option<Vec<u8>> {
    let s = dat.len();
    let mut out = Out(vec![0u8; s + 5 * (1 + (s + 6999) / 7000)]);
    let mut pos: usize;
    if level == 0 {
        // dflt's stored blocks: 65535 bytes at a time, the last one final (and an empty final one when s is a multiple of it)
        pos = 0;
        let mut i = 0usize;
        while i < s + 1 {
            let mut e = i + 65535;
            if e >= s {
                out.set(pos >> 3, 1);
                e = s;
            }
            pos = wfblk(&mut out, pos + 1, &dat[i.min(s)..e]);
            i += 65535;
        }
    } else {
        if level > 9 || mem == 0 || mem > 24 {
            return None;
        }
        let tb = tables();
        let opt = DEO[level as usize - 1];
        let (nice, chain) = ((opt >> 13) as usize, (opt & 8191) as usize);
        let msk: usize = (1usize << mem) - 1;
        let mut head = vec![0u16; msk + 1];
        let mut prev = vec![0u16; 32768];
        let bs1 = (mem + 2) / 3;
        let bs2 = 2 * bs1;
        // the hash of the three bytes at i, which must have i + 2 < s
        let hsh = |i: usize| -> usize { ((dat[i] as u32 ^ ((dat[i + 1] as u32) << bs1) ^ ((dat[i + 2] as u32) << bs2)) as usize) & msk };
        let mut syms: Vec<i32> = Vec::with_capacity(25000);
        let mut lf = [0u32; 288];
        let mut df = [0u32; 32];
        let (mut lc_cnt, mut eb): (u64, u64) = (0, 0);
        let mut bs = 0usize;
        // wi: the first position not yet covered by a match (fflate's wi)
        let mut wi = 0usize;
        let mut p = 0usize;
        let mut i = 0usize;
        while i + 2 < s {
            let hv = hsh(i);
            let imod0 = i & 32767;
            let pimod0 = head[hv] as usize;
            prev[imod0] = pimod0 as u16;
            head[hv] = imod0 as u16;
            if wi <= i {
                let rem = s - i;
                if (lc_cnt > 7000 || syms.len() > 24576) && rem > 423 {
                    p = wblk(tb, dat, &mut out, false, &syms, &mut lf, &mut df, eb, bs, i - bs, p)?;
                    syms.clear();
                    lc_cnt = 0;
                    eb = 0;
                    bs = i;
                    lf[..286].iter_mut().for_each(|x| *x = 0);
                    df[..30].iter_mut().for_each(|x| *x = 0);
                }
                let mut l = 2usize;
                let mut d = 0usize;
                let mut ch = chain;
                let mut imod = imod0;
                let mut pimod = pimod0;
                let mut dif = imod.wrapping_sub(pimod) & 32767;
                // fflate's maxd: a candidate further back than the start of the data (or the window) is never tried
                let maxd = i.min(32767);
                if rem > 2 && dif <= maxd && hv == hsh(i - dif) {
                    let maxn = nice.min(rem) - 1;
                    let ml = 258usize.min(rem);
                    loop {
                        if dif > maxd {
                            break;
                        }
                        ch -= 1;
                        if ch == 0 || imod == pimod {
                            break;
                        }
                        // i + l may be past the data (fflate's undefined compares unequal); i - dif is never before it
                        if i + l < s && dat[i + l] == dat[i + l - dif] {
                            let mut nl = 0usize;
                            while nl < ml && dat[i + nl] == dat[i + nl - dif] {
                                nl += 1;
                            }
                            if nl > l {
                                l = nl;
                                d = dif;
                                if nl > maxn {
                                    break;
                                }
                                // the rarest 2-byte sequence within this length, searched for instead of the start
                                let mmd = dif.min(nl - 2);
                                let mut md = 0usize;
                                for j in 0..mmd {
                                    let ti = (i - dif + j) & 32767;
                                    let cd = ti.wrapping_sub(prev[ti] as usize) & 32767;
                                    if cd > md {
                                        md = cd;
                                        pimod = ti;
                                    }
                                }
                            }
                        }
                        imod = pimod;
                        pimod = prev[imod] as usize;
                        dif = dif.wrapping_add(imod.wrapping_sub(pimod) & 32767);
                    }
                }
                if d != 0 {
                    let rl = tb.revfl[l] as u32;
                    let rd = tb.revfd[d] as u32;
                    syms.push((268435456u32 | (rl << 18) | rd) as i32);
                    let lin = (rl & 31) as usize;
                    let din = (rd & 31) as usize;
                    eb += FLEB[lin] as u64 + FDEB[din] as u64;
                    lf[257 + lin] += 1;
                    df[din] += 1;
                    wi = i + l;
                    lc_cnt += 1;
                } else {
                    let b = dat[i];
                    syms.push(b as i32);
                    lf[b as usize] += 1;
                }
            }
            i += 1;
        }
        let mut j = i.max(wi);
        while j < s {
            let b = dat[j];
            syms.push(b as i32);
            lf[b as usize] += 1;
            j += 1;
        }
        pos = wblk(tb, dat, &mut out, true, &syms, &mut lf, &mut df, eb, bs, s - bs, p)?;
    }
    let end = ((pos + 7) / 8).min(out.0.len());
    out.0.truncate(end);
    Some(out.0)
}
