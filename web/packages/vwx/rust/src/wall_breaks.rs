//! wallBreaks.ts in Rust, step for step: the break list at the end of a wall record (type 68) and the sizes it is read
//! with. The layout and the reasons are in that file. Probe operations 100 to 108 (geom.rs) put each function to the
//! check (src/vwxGeomWasm.check.ts).

use crate::types::{field, items, num, truthy};
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};

const SCAN_FROM: usize = 0x112;
const MAX_COUNT: f64 = 400.0;
const MIN_BLOCK: usize = 26;
/// SEARCH_STEPS in wallBreaks.ts: the steps one wall's search of its half and peak bases may take.
const SEARCH_STEPS: f64 = 1_000_000.0;

/// A WallBreakSizes. A field the TypeScript leaves undefined reads as NaN, as arithmetic reads it. `one` is the
/// optional oneComponentSymbols: None when the object has no such key.
#[derive(Clone, Copy, Debug)]
pub struct Sizes {
    pub cap: f64,
    pub half: f64,
    pub peak: f64,
    pub symbol_base: f64,
    pub symbol_per: f64,
    pub comp69_base: f64,
    pub comp69_stride: f64,
    pub one: Option<bool>,
}

/// YEAR_BREAK_SIZES[2023]
pub const YEAR_2023: Sizes = Sizes {
    cap: 603.0,
    half: f64::NAN,
    peak: f64::NAN,
    symbol_base: 694.0,
    symbol_per: 0.0,
    comp69_base: 82.0,
    comp69_stride: 294.0,
    one: Some(true),
};

/// YEAR_BREAK_SIZES[2027]
pub const YEAR_2027: Sizes = Sizes {
    cap: 607.0,
    half: 599.0,
    peak: f64::NAN,
    symbol_base: 699.0,
    symbol_per: 0.0,
    comp69_base: 84.0,
    comp69_stride: 296.0,
    one: Some(true),
};

/// YEAR_BREAK_SIZES[year] for a number year (undefined, None, for any other).
pub fn year_break_sizes(year: f64) -> Option<Sizes> {
    if year == 2023.0 {
        Some(YEAR_2023)
    } else if year == 2027.0 {
        Some(YEAR_2027)
    } else {
        None
    }
}

/// Whether a number is a whole number or not a finite one (NaN and the infinities are left to the arithmetic).
pub fn integral(x: f64) -> bool {
    !x.is_finite() || x.fract() == 0.0
}

impl Sizes {
    pub fn from_value(v: &Value) -> Sizes {
        Sizes {
            cap: num(field(v, "cap")),
            half: num(field(v, "half")),
            peak: num(field(v, "peak")),
            symbol_base: num(field(v, "symbolBase")),
            symbol_per: num(field(v, "symbolPer")),
            comp69_base: num(field(v, "comp69Base")),
            comp69_stride: num(field(v, "comp69Stride")),
            one: match field(v, "oneComponentSymbols") {
                Value::Undefined => None,
                x => Some(truthy(x)),
            },
        }
    }

    /// The object the TypeScript builds, its keys in the order wallBreaks.ts gives them.
    pub fn to_value(&self) -> Value {
        let o = Obj::new()
            .set("cap", self.cap)
            .set("half", self.half)
            .set("peak", self.peak)
            .set("symbolBase", self.symbol_base)
            .set("symbolPer", self.symbol_per)
            .set("comp69Base", self.comp69_base)
            .set("comp69Stride", self.comp69_stride);
        match self.one {
            Some(b) => o.set("oneComponentSymbols", b).into(),
            None => o.into(),
        }
    }

    /// Every size is a whole number or NaN/infinite: the block arithmetic below then stays in whole bytes.
    pub fn integral(&self) -> bool {
        [self.cap, self.half, self.peak, self.symbol_base, self.symbol_per, self.comp69_base, self.comp69_stride].iter().all(|x| integral(*x))
    }

    fn one_component(&self) -> bool {
        self.one == Some(true)
    }
}

/// One break: where its block starts, its size, and the fields the TypeScript reads.
#[derive(Clone, Copy, Debug)]
pub struct WallBreak {
    pub at: usize,
    pub size: usize,
    pub off: f64,
    pub flags: f64,
    pub kind: u8,
    pub ref_: f64,
    pub height: f64,
}

/// A wall's record and its type-69 length (None when it has no type-69 child).
#[derive(Clone, Copy)]
pub struct Wall<'a> {
    pub data: &'a [u8],
    pub components69: Option<f64>,
}

fn u16_at(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}

fn u32_at(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

fn f64_at(d: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(a)
}

/// DataView's setFloat64: a NaN is written as the canonical quiet NaN.
fn set_f64(d: &mut [u8], at: usize, v: f64) {
    let bits = if v.is_nan() { 0x7ff8_0000_0000_0000u64 } else { v.to_bits() };
    d[at..at + 8].copy_from_slice(&bits.to_le_bytes());
}

fn set_u16(d: &mut [u8], at: usize, v: u16) {
    d[at..at + 2].copy_from_slice(&v.to_le_bytes());
}

fn set_u32(d: &mut [u8], at: usize, v: u32) {
    d[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

/// The size of the block at `at` (kind at +10), or -1 when it doesn't fit the record.
fn block_size(d: &[u8], at: usize, components: f64, s: &Sizes) -> f64 {
    if at + MIN_BLOCK > d.len() {
        return -1.0;
    }
    let base = match d[at + 10] {
        4 => s.cap,
        2 => s.half,
        3 => s.peak,
        1 => {
            if s.one_component() && components != 1.0 {
                return -1.0;
            }
            s.symbol_base + s.symbol_per * components
        }
        _ => return -1.0,
    };
    let size = base + 4.0 + u32_at(d, at + 20) as f64;
    if size > 0.0 && at as f64 + size <= d.len() as f64 {
        size
    } else {
        -1.0
    }
}

fn is_cap_at(d: &[u8], at: usize) -> bool {
    at + MIN_BLOCK <= d.len() && f64_at(d, at) == -1.0 && d[at + 10] == 4
}

/// isEndAt, for a position that may be a fraction or negative (the TypeScript reads undefined there).
fn is_end_at(d: &[u8], at: f64) -> bool {
    if !(at >= 0.0) || at + MIN_BLOCK as f64 > d.len() as f64 {
        return false;
    }
    let a = at as usize;
    d[a + 10] == 4 && f64_at(d, a) > 1e90
}

/// Walks the n blocks from `start`; returns them, or None when they don't run exactly to the end.
fn walk(d: &[u8], start: usize, n: usize, components: f64, s: &Sizes) -> Option<Vec<WallBreak>> {
    let mut out: Vec<WallBreak> = Vec::new();
    let mut at = start;
    for _ in 0..n {
        let size = block_size(d, at, components, s);
        if size < 0.0 {
            return None;
        }
        let size = size as usize;
        let kind = d[at + 10];
        let off = f64_at(d, at);
        let mut ref_ = 0.0;
        let mut height = 0.0;
        if kind == 1 {
            height = f64_at(d, at + size - 20);
            ref_ = u32_at(d, at + size - 12) as f64;
        }
        out.push(WallBreak { at, size, off, flags: u16_at(d, at + 8) as f64, kind, ref_, height });
        at += size;
    }
    if at != d.len() {
        return None;
    }
    let first = out[0];
    let last = out[out.len() - 1];
    if first.kind != 4 || first.off != -1.0 || last.kind != 4 || !(last.off > 1e90) {
        return None;
    }
    for i in 2..out.len() - 1 {
        if !(out[i].off >= out[i - 1].off) {
            return None;
        }
    }
    Some(out)
}

/// readWallBreaks: the count's position and the breaks of one wall record, or None when it doesn't parse exactly.
pub fn read_wall_breaks(d: &[u8], components: f64, s: &Sizes) -> Option<(usize, Vec<WallBreak>)> {
    let len = d.len();
    let mut at = SCAN_FROM;
    while at + MIN_BLOCK + 2 <= len {
        if is_cap_at(d, at + 2) {
            let n = u16_at(d, at) as f64;
            if n >= 2.0 && n <= MAX_COUNT {
                if let Some(b) = walk(d, at + 2, n as usize, components, s) {
                    return Some((at, b));
                }
            }
        }
        at += 1;
    }
    None
}

/// wallComponentCount: the component count of a wall from its type-69 length (None: 0 components), or None when the
/// length fits no whole count.
pub fn wall_component_count(len69: Option<f64>, base: f64, stride: f64) -> Option<f64> {
    let l = match len69 {
        None => return Some(0.0),
        Some(l) => l,
    };
    if !(stride > 0.0) || l < base {
        return None;
    }
    let n = (l - base) / stride;
    if n.is_finite() && n.fract() == 0.0 {
        Some(n)
    } else {
        None
    }
}

fn gcd(mut a: f64, mut b: f64) -> f64 {
    while b != 0.0 && !b.is_nan() {
        let t = js::rem(a, b);
        a = b;
        b = t;
    }
    a
}

/// A Map of numbers with their counts, in the order each key was first set (the TypeScript's Map and mode()).
#[derive(Default)]
struct Tally {
    order: Vec<(f64, usize)>,
    index: HashMap<u64, usize>,
}

impl Tally {
    fn add(&mut self, k: f64) {
        let key = js::map_key(k);
        match self.index.get(&key) {
            Some(&i) => self.order[i].1 += 1,
            None => {
                self.index.insert(key, self.order.len());
                self.order.push((k + 0.0, 1));
            }
        }
    }

    /// mode(): the key with the most votes, the first of them on a tie; None when empty.
    fn mode(&self) -> Option<f64> {
        mode_of(self.order.iter().copied())
    }
}

/// mode() over (key, count) pairs in order.
fn mode_of(pairs: impl Iterator<Item = (f64, usize)>) -> Option<f64> {
    let mut best = None;
    let mut count = 0;
    for (k, v) in pairs {
        if v > count {
            best = Some(k);
            count = v;
        }
    }
    best
}

/// The per-component size from symbol points (n, base): the difference that most pairs agree on.
fn symbol_per_from(pts: &[(f64, f64)]) -> Option<f64> {
    let mut votes = Tally::default();
    for a in pts {
        for b in pts {
            if b.0 <= a.0 {
                continue;
            }
            let per = (b.1 - a.1) / (b.0 - a.0);
            if per.is_finite() && per.fract() == 0.0 && per > 0.0 {
                votes.add(per);
            }
        }
    }
    votes.mode()
}

/// listBases: the half and peak bases that make a wall's list run exactly to its end, with the cap and symbol sizes
/// known. Returns the distinct solutions in the order they are found, NaN for a kind the list doesn't have.
fn list_bases(d: &[u8], components: f64, s: &Sizes) -> Vec<(f64, f64)> {
    let mut search = Search { d, comps: components, s: *s, out: Vec::new(), dead: HashSet::new(), ends: 0, steps: 0.0 };
    let len = d.len();
    let mut at = SCAN_FROM;
    while at + MIN_BLOCK + 2 <= len {
        if is_cap_at(d, at + 2) {
            let n = u16_at(d, at) as f64;
            if n >= 2.0 && n <= MAX_COUNT {
                search.rec((at + 2) as f64, n, f64::NAN, f64::NAN);
                if !search.out.is_empty() {
                    break;
                }
            }
        }
        at += 1;
    }
    search.out
}

struct Search<'a> {
    d: &'a [u8],
    comps: f64,
    s: Sizes,
    out: Vec<(f64, f64)>,
    /// walks from (position, blocks to go) that reached no end: whether a walk reaches the end does not depend on the
    /// half and peak it carries, so such a walk is not taken again
    dead: HashSet<i64>,
    /// how many walks reached the end (counted even when the solution was already there)
    ends: usize,
    steps: f64,
}

impl Search<'_> {
    fn add(&mut self, half: f64, peak: f64) {
        if !self.out.iter().any(|o| o.0 == half && o.1 == peak) {
            self.out.push((half, peak));
        }
    }

    fn rec(&mut self, p: f64, left: f64, half: f64, peak: f64) {
        if self.out.len() > 1 {
            return;
        }
        self.steps += 1.0;
        if self.steps > SEARCH_STEPS {
            return;
        }
        if left == 0.0 {
            if p == self.d.len() as f64 {
                self.ends += 1;
                self.add(half, peak);
            }
            return;
        }
        if p < 0.0 || p + MIN_BLOCK as f64 > self.d.len() as f64 {
            return;
        }
        let key = (p * 512.0 + left) as i64;
        if self.dead.contains(&key) {
            return;
        }
        let before = self.ends;
        self.step(p as usize, left, half, peak);
        if self.ends == before {
            self.dead.insert(key);
        }
    }

    fn step(&mut self, p: usize, left: f64, half: f64, peak: f64) {
        let d = self.d;
        let pf = p as f64;
        let kind = d[p + 10];
        let l = u32_at(d, p + 20) as f64;
        if kind == 4 {
            let next = pf + self.s.cap + 4.0 + l;
            return self.rec(next, left - 1.0, half, peak);
        }
        if kind == 1 {
            let next = pf + self.s.symbol_base + self.s.symbol_per * self.comps + 4.0 + l;
            return self.rec(next, left - 1.0, half, peak);
        }
        if kind != 2 && kind != 3 {
            return;
        }
        let known = if kind == 2 { self.s.half } else { self.s.peak };
        let candidates = if known.is_nan() { 2000 } else { 1 };
        for i in 0..candidates {
            let bb = if known.is_nan() { (i + 1) as f64 } else { known };
            if kind == 2 {
                self.rec(pf + bb + 4.0 + l, left - 1.0, bb, peak);
            } else {
                self.rec(pf + bb + 4.0 + l, left - 1.0, half, bb);
            }
            if self.out.len() > 1 || self.steps > SEARCH_STEPS {
                return;
            }
        }
    }
}

/// The sizes solved from a drawing's wall records, or None (solveBreakSizes).
pub fn solve_break_sizes(walls: &[Wall]) -> Option<Sizes> {
    // the type-69 stride: the gcd of the differences between the lengths seen; base: their common remainder
    let mut lens: Vec<f64> = Vec::new();
    for w in walls {
        if let Some(x) = w.components69 {
            if !lens.iter().any(|l| js::map_key(*l) == js::map_key(x)) {
                lens.push(x + 0.0);
            }
        }
    }
    js::sort_by(&mut lens, |a, b| a - b);
    if lens.len() < 2 {
        return None;
    }
    let mut stride = 0.0;
    for l in &lens {
        stride = gcd(stride, l - lens[0]);
    }
    let base = js::rem(lens[0], stride);
    if !(stride > 0.0) || lens.iter().any(|l| *l < base || js::rem(l - base, stride) != 0.0) {
        return None;
    }
    let mut sized: Vec<(&[u8], f64)> = Vec::with_capacity(walls.len());
    for w in walls {
        sized.push((w.data, wall_component_count(w.components69, base, stride)?));
    }

    // cap: two-cap walls, the second cap starts where the first ends; base = size - 4 - u32 at +20
    let mut cap_bases = Tally::default();
    for (d, _) in &sized {
        let len = d.len();
        let mut at = SCAN_FROM;
        while at + MIN_BLOCK + 2 <= len {
            if is_cap_at(d, at + 2) && u16_at(d, at) == 2 {
                let cap = (len - at - 2) as f64 / 2.0;
                if cap.fract() == 0.0 && cap > 0.0 && is_end_at(d, at as f64 + 2.0 + cap) {
                    cap_bases.add(cap - 4.0 - u32_at(d, at + 22) as f64);
                }
            }
            at += 1;
        }
    }
    let cap = cap_bases.mode()?;

    // three-break walls [cap, middle, cap]: the middle block's size gives its kind's base; symbols by component count
    let mut mid: Vec<(u8, f64, usize)> = Vec::new();
    let mut mid_index: HashMap<(u8, u64), usize> = HashMap::new();
    let mut sym_pts: Vec<(f64, f64)> = Vec::new();
    let mut sym_seen: HashSet<(u64, u64)> = HashSet::new();
    for (d, comps) in &sized {
        let len = d.len();
        let mut at = SCAN_FROM;
        while at + MIN_BLOCK + 2 <= len {
            if is_cap_at(d, at + 2) && u16_at(d, at) == 3 {
                let p = (at + 2) as f64 + cap + 4.0 + u32_at(d, at + 22) as f64;
                if !(p < 0.0 || p + MIN_BLOCK as f64 > len as f64) {
                    let p = p as usize;
                    let mut end: Option<f64> = None;
                    let mut l = 0;
                    while l <= 2000 && end.is_none() {
                        let e = len as f64 - cap - 4.0 - l as f64;
                        if e > p as f64 && is_end_at(d, e) && u32_at(d, e as usize + 20) as f64 == l as f64 {
                            end = Some(e);
                        }
                        l += 1;
                    }
                    if let Some(end) = end {
                        let kind = d[p + 10];
                        let bb = end - p as f64 - 4.0 - u32_at(d, p + 20) as f64;
                        if kind == 1 {
                            if sym_seen.insert((js::map_key(*comps), js::map_key(bb))) {
                                sym_pts.push((*comps + 0.0, bb + 0.0));
                            }
                        } else {
                            let key = (kind, js::map_key(bb));
                            match mid_index.get(&key) {
                                Some(&i) => mid[i].2 += 1,
                                None => {
                                    mid_index.insert(key, mid.len());
                                    mid.push((kind, bb + 0.0, 1));
                                }
                            }
                        }
                        break;
                    }
                }
            }
            at += 1;
        }
    }
    let pick = |kind: u8| -> f64 { mode_of(mid.iter().filter(|m| m.0 == kind).map(|m| (m.1, m.2))).unwrap_or(f64::NAN) };
    let mut partial = Sizes {
        cap,
        half: pick(2),
        peak: pick(3),
        symbol_base: f64::NAN,
        symbol_per: f64::NAN,
        comp69_base: base,
        comp69_stride: stride,
        one: None,
    };

    // symbols: base = symbolBase + symbolPer × n, fitted from the most common pair of counts
    let per = symbol_per_from(&sym_pts)?;
    // the Map of (base - per × n, 1) keeps each key once, and mode() of values all 1 takes the first
    let mut first_keys: Vec<f64> = Vec::new();
    for p in &sym_pts {
        let k = p.1 - per * p.0;
        if !first_keys.iter().any(|x| js::map_key(*x) == js::map_key(k)) {
            first_keys.push(k + 0.0);
        }
    }
    let symbol_base = mode_of(first_keys.iter().map(|k| (*k, 1)))?;
    partial.symbol_base = symbol_base;
    partial.symbol_per = per;

    // half and peak not seen in three-break walls: search each wall's list, the other sizes known
    if partial.half.is_nan() || partial.peak.is_nan() {
        let mut votes_h = Tally::default();
        let mut votes_p = Tally::default();
        for (d, comps) in &sized {
            let sols = list_bases(d, *comps, &partial);
            if sols.len() != 1 {
                continue;
            }
            if !sols[0].0.is_nan() {
                votes_h.add(sols[0].0);
            }
            if !sols[0].1.is_nan() {
                votes_p.add(sols[0].1);
            }
        }
        if partial.half.is_nan() {
            partial.half = votes_h.mode().unwrap_or(f64::NAN);
        }
        if partial.peak.is_nan() {
            partial.peak = votes_p.mode().unwrap_or(f64::NAN);
        }
    }
    Some(partial)
}

/// fallbackBreakSizes: the year's table when every wall reads its break list exactly under it, else None.
pub fn fallback_break_sizes(year: Option<f64>, walls: &[Wall]) -> Option<Sizes> {
    let known = year.and_then(year_break_sizes)?;
    if walls.is_empty() {
        return None;
    }
    for w in walls {
        let n = wall_component_count(w.components69, known.comp69_base, known.comp69_stride)?;
        read_wall_breaks(w.data, n, &known)?;
    }
    Some(known)
}

/// A WallBreakList as the TypeScript gives it: the count's place and the blocks, the list's own sizes read back.
pub struct ListIn {
    pub count_at: f64,
    pub components: f64,
    pub sizes: Sizes,
    pub breaks: Vec<(f64, f64, u8)>,
}

impl ListIn {
    pub fn from_value(v: &Value) -> ListIn {
        ListIn {
            count_at: num(field(v, "countAt")),
            components: num(field(v, "components")),
            sizes: Sizes::from_value(field(v, "sizes")),
            breaks: items(field(v, "breaks"))
                .iter()
                .map(|b| (num(field(b, "at")), num(field(b, "size")), num(field(b, "kind")) as u8))
                .collect(),
        }
    }
}

/// An integer index as checkIndex reads it.
fn check_index(list: &ListIn, index: f64) -> Result<usize, String> {
    if !(index.is_finite() && index.fract() == 0.0) || index < 0.0 || index >= list.breaks.len() as f64 {
        return Err(format!("wallBreaks: no break {}", js::num_to_string(index)));
    }
    Ok(index as usize)
}

/// blocksOf: each block's bytes (data.slice(at, at + size)).
fn blocks_of(d: &[u8], list: &ListIn) -> Vec<Vec<u8>> {
    list.breaks.iter().map(|b| js::slice(d, b.0, b.0 + b.1)).collect()
}

/// Writes head + count + blocks as a new record, checked to parse again with the same sizes.
fn assemble(d: &[u8], list: &ListIn, blocks: &[Vec<u8>]) -> Result<Vec<u8>, String> {
    let head = js::subarray(d, 0.0, list.count_at);
    let total = head.len() + 2 + blocks.iter().map(|b| b.len()).sum::<usize>();
    let mut out = vec![0u8; total];
    out[..head.len()].copy_from_slice(head);
    let count_at = list.count_at as usize;
    set_u16(&mut out, count_at, blocks.len() as u16);
    let mut at = count_at + 2;
    for b in blocks {
        out[at..at + b.len()].copy_from_slice(b);
        at += b.len();
    }
    match read_wall_breaks(&out, list.components, &list.sizes) {
        Some((_, again)) if again.len() == blocks.len() => Ok(out),
        _ => Err("wallBreaks: the written list does not parse".to_string()),
    }
}

/// Sorts the middle blocks (not the two caps) by their offsets (the TypeScript's sortMiddle: V8's sort, with the
/// index as the tie-break where the offsets are equal or NaN).
fn sort_middle(blocks: &[Vec<u8>]) -> Vec<Vec<u8>> {
    let n = blocks.len();
    let offs: Vec<f64> = blocks.iter().map(|b| f64_at(b, 0)).collect();
    let mut mid: Vec<usize> = if n >= 2 { (1..n - 1).collect() } else { Vec::new() };
    js::sort_by(&mut mid, |a, b| {
        let x = offs[*a] - offs[*b];
        if x != 0.0 && !x.is_nan() {
            x
        } else {
            *a as f64 - *b as f64
        }
    });
    let mut out = Vec::with_capacity(n);
    out.push(blocks[0].clone());
    for i in mid {
        out.push(blocks[i].clone());
    }
    out.push(blocks[n - 1].clone());
    out
}

/// moveWallBreak: a copy of the record with break `index` at a new offset (the list kept sorted by offset).
pub fn move_wall_break(d: &[u8], list: &ListIn, index: f64, off: f64) -> Result<Vec<u8>, String> {
    let i = check_index(list, index)?;
    let b = list.breaks[i];
    if b.2 == 4 && (i == 0 || i == list.breaks.len() - 1) {
        return Err("wallBreaks: a wall's end caps don't move".to_string());
    }
    if !off.is_finite() || off < 0.0 || off > 1e90 {
        return Err(format!("wallBreaks: offset {} is off the wall", js::num_to_string(off)));
    }
    let mut blocks = blocks_of(d, list);
    set_f64(&mut blocks[i][..], 0, off);
    assemble(d, list, &sort_middle(&blocks))
}

/// removeWallBreak: a copy of the record without break `index` (never the first or last cap).
pub fn remove_wall_break(d: &[u8], list: &ListIn, index: f64) -> Result<Vec<u8>, String> {
    let i = check_index(list, index)?;
    if i == 0 || i == list.breaks.len() - 1 {
        return Err("wallBreaks: a wall's end caps can't be removed".to_string());
    }
    let mut blocks = blocks_of(d, list);
    blocks.remove(i);
    assemble(d, list, &blocks)
}

/// addSymbolBreak: a copy of the record with a new symbol break, copied from `block` and given its off, flags, height
/// and ref.
pub fn add_symbol_break(d: &[u8], list: &ListIn, block: &[u8], off: f64, flags: f64, height: f64, ref_: f64) -> Result<Vec<u8>, String> {
    if block.len() < 11 || block[10] != 1 {
        return Err("wallBreaks: the block to add is not a symbol break".to_string());
    }
    let size = block_size(block, 0, list.components, &list.sizes);
    if size != block.len() as f64 {
        return Err("wallBreaks: the block to add has the wrong size for this wall".to_string());
    }
    let size = size as usize;
    let mut copy = block.to_vec();
    set_f64(&mut copy, 0, off);
    set_u16(&mut copy, 8, js::to_uint32(flags) as u16);
    set_f64(&mut copy, size - 20, height);
    set_u32(&mut copy, size - 12, js::to_uint32(ref_));
    let mut blocks = blocks_of(d, list);
    let at = blocks.len() - 1;
    blocks.insert(at, copy);
    assemble(d, list, &sort_middle(&blocks))
}

/// symbolBreakFlags: the flags of a symbol break, the bits of `keep` outside the symbol bits kept.
pub fn symbol_break_flags(is_plugin: bool, mirrored: bool, y_against_left: bool, keep: f64) -> f64 {
    const SYMBOL_BITS: i32 = 0x04 | 0x20 | 0x40 | 0x80;
    let k = js::to_int32(keep);
    let r = (k & !SYMBOL_BITS) | if is_plugin { 0x04 } else { 0x20 } | if mirrored { 0x40 } else { 0 } | if y_against_left { 0x80 } else { 0 };
    r as f64
}

/// Sizes Value for a wall list's sizes: the input object kept as it was passed (the caller hands it back).
pub fn list_value(count_at: usize, breaks: &[WallBreak], components: f64, sizes: Value) -> Value {
    let bs: Vec<Value> = breaks
        .iter()
        .map(|b| {
            Obj::new()
                .set("at", b.at as f64)
                .set("size", b.size as f64)
                .set("off", b.off)
                .set("flags", b.flags)
                .set("kind", b.kind as f64)
                .set("ref", b.ref_)
                .set("height", b.height)
                .into()
        })
        .collect();
    Obj::new()
        .set("countAt", count_at as f64)
        .set("breaks", Value::Arr(bs))
        .set("components", components)
        .set("sizes", sizes)
        .into()
}
