//! The codestream of JPEG 2000 (T.800 Annex A and the tiles of Annex B, E, F): the marker segments, the tiles'
//! geometry, the packets in their progression order, the code-blocks, the inverse wavelets and the component
//! transform (pdfJpx.ts's readMarkers, buildTileComp, reconstruct, packetOrder and decodeCodestream).

use super::t1::decode_code_block;
use super::t2::{read_packet, PacketCod, PrecBand, Precinct, TagTree};
use super::t1::CodeBlock;
use rodeo_format::js;
use std::collections::BTreeMap;

/// Samples larger than this are refused (the wavelet buffers are a few bytes per sample).
pub const MAX_SAMPLES: f64 = (1u64 << 26) as f64;

pub const ENDS_EARLY: &str = "JPEG 2000: the file ends early";

pub fn u8_at(b: &[u8], i: u64) -> Result<u32, String> {
    if i < b.len() as u64 {
        Ok(b[i as usize] as u32)
    } else {
        Err(ENDS_EARLY.to_string())
    }
}

pub fn u16_at(b: &[u8], i: u64) -> Result<u32, String> {
    let hi = u8_at(b, i)?;
    let lo = u8_at(b, i + 1)?;
    Ok((hi << 8) | lo)
}

pub fn u32_at(b: &[u8], i: u64) -> Result<f64, String> {
    let hi = u16_at(b, i)?;
    let lo = u16_at(b, i + 2)?;
    Ok(hi as f64 * 65536.0 + lo as f64)
}

/// ceil(a / d) as Math.ceil(a / d) gives it.
pub fn ceil_div(a: f64, d: f64) -> f64 {
    (a / d).ceil()
}

/// 2 ** k, as the TypeScript computes it.
fn pow2(k: f64) -> f64 {
    js::pow(2.0, k)
}

pub struct SizComp {
    pub prec: u32,
    pub signed: bool,
    pub dx: u32,
    pub dy: u32,
}

pub struct Siz {
    pub xsiz: f64,
    pub ysiz: f64,
    pub xosiz: f64,
    pub yosiz: f64,
    pub xtsiz: f64,
    pub ytsiz: f64,
    pub xtosiz: f64,
    pub ytosiz: f64,
    pub comps: Vec<SizComp>,
}

/// The coding style of one component (SPcod or SPcoc).
#[derive(Clone)]
pub struct SpCod {
    pub levels: u32,
    pub xcb: u32,
    pub ycb: u32,
    pub style: u32,
    pub reversible: bool,
    pub ppx: Vec<u32>,
    pub ppy: Vec<u32>,
}

/// The quantization of a component: style 0 none, 1 scalar derived, 2 scalar expounded.
#[derive(Clone)]
pub struct Quant {
    pub style: u32,
    pub guard: u32,
    pub eps: Vec<f64>,
    pub mu: Vec<f64>,
}

#[derive(Clone)]
pub struct CodHeader {
    pub progression: u32,
    pub layers: u32,
    pub mct: u32,
    pub sop: bool,
    pub eph: bool,
    pub sp: SpCod,
}

#[derive(Default, Clone)]
pub struct Headers {
    pub siz: Option<SizRef>,
    pub cod: Option<CodHeader>,
    pub cocs: BTreeMap<u32, SpCod>,
    pub qcd: Option<Quant>,
    pub qccs: BTreeMap<u32, Quant>,
}

/// A SIZ, held by each header (a tile's headers repeat the main one's SIZ).
pub type SizRef = std::rc::Rc<Siz>;

fn parse_sp(b: &[u8], s: u64, precincts: bool) -> Result<(SpCod, u64), String> {
    let levels = u8_at(b, s)?;
    let xcb = (u8_at(b, s + 1)? & 15) + 2;
    let ycb = (u8_at(b, s + 2)? & 15) + 2;
    let style = u8_at(b, s + 3)?;
    let tr = u8_at(b, s + 4)?;
    if tr != 0 && tr != 1 {
        return Err(format!("JPEG 2000: the wavelet transform {tr} is not one the standard has"));
    }
    if levels > 32 {
        return Err("JPEG 2000: too many decomposition levels".to_string());
    }
    if xcb > 10 || ycb > 10 || xcb + ycb > 12 {
        return Err("JPEG 2000: the code-block size is out of range".to_string());
    }
    let mut ppx = Vec::new();
    let mut ppy = Vec::new();
    let mut p = s + 5;
    for _ in 0..=levels {
        if precincts {
            let v = u8_at(b, p)?;
            p += 1;
            ppx.push(v & 15);
            ppy.push(v >> 4);
        } else {
            ppx.push(15);
            ppy.push(15);
        }
    }
    Ok((SpCod { levels, xcb, ycb, style, reversible: tr == 1, ppx, ppy }, p))
}

fn parse_quant(b: &[u8], s: u64, e: u64) -> Result<Quant, String> {
    let sq = u8_at(b, s)?;
    let style = sq & 31;
    let guard = sq >> 5;
    let mut eps = Vec::new();
    let mut mu = Vec::new();
    if style == 0 {
        let mut p = s + 1;
        while p < e {
            eps.push((u8_at(b, p)? >> 3) as f64);
            mu.push(0.0);
            p += 1;
        }
    } else if style == 1 || style == 2 {
        let mut p = s + 1;
        while p + 1 < e {
            let v = u16_at(b, p)?;
            eps.push((v >> 11) as f64);
            mu.push((v & 0x7ff) as f64);
            p += 2;
        }
    } else {
        return Err(format!("JPEG 2000: the quantization style {style} is not one the standard has"));
    }
    Ok(Quant { style, guard, eps, mu })
}

/// Reads the marker segments of a main header or a tile-part header into `h`, up to the end `e`.
fn read_markers(b: &[u8], s: u64, e: u64, h: &mut Headers, is_main: bool) -> Result<(), String> {
    let mut p = s;
    while p < e {
        let m = u16_at(b, p)?;
        if m == 0xff90 || m == 0xffd9 || m == 0xff93 {
            break;
        }
        let len = u16_at(b, p + 2)? as u64;
        let body = p + 4;
        let end = p + 2 + len;
        if end > b.len() as u64 {
            return Err("JPEG 2000: a marker segment runs past the end".to_string());
        }
        match m {
            0xff51 => {
                let xsiz = u32_at(b, body + 2)?;
                let ysiz = u32_at(b, body + 6)?;
                let csiz = u16_at(b, body + 34)?;
                let mut comps = Vec::new();
                for c in 0..csiz as u64 {
                    let ssiz = u8_at(b, body + 36 + 3 * c)?;
                    let dx = u8_at(b, body + 37 + 3 * c)?;
                    let dy = u8_at(b, body + 38 + 3 * c)?;
                    comps.push(SizComp { prec: (ssiz & 0x7f) + 1, signed: (ssiz & 0x80) != 0, dx, dy });
                }
                let siz = Siz {
                    xsiz,
                    ysiz,
                    xosiz: u32_at(b, body + 10)?,
                    yosiz: u32_at(b, body + 14)?,
                    xtsiz: u32_at(b, body + 18)?,
                    ytsiz: u32_at(b, body + 22)?,
                    xtosiz: u32_at(b, body + 26)?,
                    ytosiz: u32_at(b, body + 30)?,
                    comps,
                };
                h.siz = Some(std::rc::Rc::new(siz));
            }
            0xff52 => {
                let scod = u8_at(b, body)?;
                let (sp, _) = parse_sp(b, body + 5, (scod & 1) != 0)?;
                h.cod = Some(CodHeader {
                    progression: u8_at(b, body + 1)?,
                    layers: u16_at(b, body + 2)?,
                    mct: u8_at(b, body + 4)?,
                    sop: (scod & 2) != 0,
                    eph: (scod & 4) != 0,
                    sp,
                });
            }
            0xff53 => {
                let csiz = h.siz.as_ref().map_or(0, |s| s.comps.len());
                let (c, q) = if csiz < 257 { (u8_at(b, body)?, body + 1) } else { (u16_at(b, body)?, body + 2) };
                let scoc = u8_at(b, q)?;
                let (sp, _) = parse_sp(b, q + 1, (scoc & 1) != 0)?;
                h.cocs.insert(c, sp);
            }
            0xff5c => {
                h.qcd = Some(parse_quant(b, body, end)?);
            }
            0xff5d => {
                let csiz = h.siz.as_ref().map_or(0, |s| s.comps.len());
                let (c, q) = if csiz < 257 { (u8_at(b, body)?, body + 1) } else { (u16_at(b, body)?, body + 2) };
                let quant = parse_quant(b, q, end)?;
                h.qccs.insert(c, quant);
            }
            0xff5e => return Err("JPEG 2000: a region of interest shift (RGN) is not read".to_string()),
            0xff5f => return Err("JPEG 2000: a progression order change (POC) is not read".to_string()),
            0xff60 => return Err("JPEG 2000: packed packet headers in the main header (PPM) are not read".to_string()),
            0xff61 => return Err("JPEG 2000: packed packet headers in a tile-part (PPT) are not read".to_string()),
            _ => {
                // TLM, PLM, PLT, CRG, COM and any other segment: its length is enough to skip it
            }
        }
        if is_main && m == 0xff93 {
            return Err("JPEG 2000: a start of data marker comes before the first tile-part".to_string());
        }
        p = end;
    }
    Ok(())
}

// ---- tiles -----------------------------------------------------------------------------------

/// One sub-band of a resolution: its rectangle in band coordinates and the samples decoded into it.
pub struct Band {
    /// 0 LL, 1 HL, 2 LH, 3 HH
    pub kind: u32,
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
    pub mb: f64,
    pub delta: f64,
    pub data: Vec<f32>,
}

pub struct Level<'a> {
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
    /// precinct size exponents of this resolution (PPx, PPy)
    pub ppx: u32,
    pub ppy: u32,
    /// the precinct grid's first column and row
    pub gx0: f64,
    pub gy0: f64,
    pub npx: f64,
    pub npy: f64,
    pub bands: Vec<Band>,
    pub precincts: Vec<Precinct<'a>>,
}

pub struct TileComp<'a> {
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
    pub sp: SpCod,
    pub levels: Vec<Level<'a>>,
}

/// The quantization exponent and mantissa of one band (E.1), with the derived form worked out from the LL band's.
/// A missing exponent gives NaN (the derived form), as the TypeScript's undefined arithmetic does.
fn band_step(q: &Quant, sp: &SpCod, r: u32, kind: u32) -> Result<(f64, f64), String> {
    if q.style == 1 {
        let nl = sp.levels as f64;
        let nb = if r == 0 { nl } else { nl - r as f64 + 1.0 };
        let eps = q.eps.first().map_or(f64::NAN, |e| e - nl + nb);
        let mu = q.mu.first().copied().unwrap_or(f64::NAN);
        return Ok((eps, mu));
    }
    let idx = if r == 0 { 0 } else { 3 * (r as usize - 1) + kind as usize };
    let eps = match q.eps.get(idx) {
        Some(e) => *e,
        None => return Err("JPEG 2000: the quantization has too few sub-bands".to_string()),
    };
    Ok((eps, q.mu.get(idx).copied().unwrap_or(0.0)))
}

pub fn build_tile_comp<'a>(x0: f64, x1: f64, y0: f64, y1: f64, sp: &SpCod, q: &Quant, prec: u32) -> Result<TileComp<'a>, String> {
    let nl = sp.levels;
    let mut levels: Vec<Level<'a>> = Vec::new();
    for r in 0..=nl {
        let s = pow2((nl - r) as f64);
        let rx0 = ceil_div(x0, s);
        let rx1 = ceil_div(x1, s);
        let ry0 = ceil_div(y0, s);
        let ry1 = ceil_div(y1, s);
        let ppx = sp.ppx[r as usize];
        let ppy = sp.ppy[r as usize];
        if r > 0 && (ppx < 1 || ppy < 1) {
            return Err("JPEG 2000: a precinct of a resolution above the lowest is smaller than 2".to_string());
        }
        let gx0 = (rx0 / pow2(ppx as f64)).floor();
        let gy0 = (ry0 / pow2(ppy as f64)).floor();
        let npx = if rx1 > rx0 { ceil_div(rx1, pow2(ppx as f64)) - gx0 } else { 0.0 };
        let npy = if ry1 > ry0 { ceil_div(ry1, pow2(ppy as f64)) - gy0 } else { 0.0 };
        let kinds: &[u32] = if r == 0 { &[0] } else { &[1, 2, 3] };
        let mut bands: Vec<Band> = Vec::new();
        for &kind in kinds {
            let mut bx0 = rx0;
            let mut bx1 = rx1;
            let mut by0 = ry0;
            let mut by1 = ry1;
            let gain = if kind == 0 {
                0.0
            } else if kind == 3 {
                2.0
            } else {
                1.0
            };
            if r > 0 {
                let nb = (nl - r + 1) as f64;
                let xob = if kind == 1 || kind == 3 { 1.0 } else { 0.0 };
                let yob = if kind == 2 || kind == 3 { 1.0 } else { 0.0 };
                let d = pow2(nb);
                bx0 = ceil_div(x0 - xob * pow2(nb - 1.0), d);
                bx1 = ceil_div(x1 - xob * pow2(nb - 1.0), d);
                by0 = ceil_div(y0 - yob * pow2(nb - 1.0), d);
                by1 = ceil_div(y1 - yob * pow2(nb - 1.0), d);
            }
            let w = (bx1 - bx0).max(0.0);
            let h = (by1 - by0).max(0.0);
            let (eps, mu) = band_step(q, sp, r, kind)?;
            let mb = q.guard as f64 + eps - 1.0;
            if mb > 30.0 {
                return Err("JPEG 2000: the bit-planes of a band are more than the decoder keeps".to_string());
            }
            let delta = if sp.reversible { 1.0 } else { pow2(prec as f64 + gain - eps) * (1.0 + mu / 2048.0) };
            bands.push(Band { kind, x0: bx0, x1: bx1, y0: by0, y1: by1, mb, delta, data: vec![0.0f32; (w * h) as usize] });
        }
        let mut precincts: Vec<Precinct<'a>> = Vec::new();
        for j in 0..npy as usize {
            for i in 0..npx as usize {
                let mut bands_p: Vec<PrecBand<'a>> = Vec::new();
                for (bi, band) in bands.iter().enumerate() {
                    let pwx = pow2(if r == 0 { ppx as f64 } else { ppx as f64 - 1.0 });
                    let pwy = pow2(if r == 0 { ppy as f64 } else { ppy as f64 - 1.0 });
                    let xcb = (sp.xcb as f64).min(if r == 0 { ppx as f64 } else { ppx as f64 - 1.0 });
                    let ycb = (sp.ycb as f64).min(if r == 0 { ppy as f64 } else { ppy as f64 - 1.0 });
                    let cbw = pow2(xcb);
                    let cbh = pow2(ycb);
                    let xx0 = band.x0.max((gx0 + i as f64) * pwx);
                    let xx1 = band.x1.min((gx0 + i as f64 + 1.0) * pwx);
                    let yy0 = band.y0.max((gy0 + j as f64) * pwy);
                    let yy1 = band.y1.min((gy0 + j as f64 + 1.0) * pwy);
                    let mut cbs: Vec<CodeBlock<'a>> = Vec::new();
                    let mut cols = 0.0;
                    let mut rows = 0.0;
                    if xx1 > xx0 && yy1 > yy0 {
                        let cx0 = (xx0 / cbw).floor();
                        let cx1 = ceil_div(xx1, cbw);
                        let cy0 = (yy0 / cbh).floor();
                        let cy1 = ceil_div(yy1, cbh);
                        cols = cx1 - cx0;
                        rows = cy1 - cy0;
                        let mut cy = cy0;
                        while cy < cy1 {
                            let mut cx = cx0;
                            while cx < cx1 {
                                cbs.push(CodeBlock {
                                    x0: xx0.max(cx * cbw),
                                    x1: xx1.min((cx + 1.0) * cbw),
                                    y0: yy0.max(cy * cbh),
                                    y1: yy1.min((cy + 1.0) * cbh),
                                    included: false,
                                    zbp: 0.0,
                                    lblock: 3,
                                    passes: 0,
                                    segs: Vec::new(),
                                });
                                cx += 1.0;
                            }
                            cy += 1.0;
                        }
                    }
                    bands_p.push(PrecBand {
                        cols: cols as usize,
                        rows: rows as usize,
                        cbs,
                        incl: TagTree::new(cols as usize, rows as usize),
                        zero: TagTree::new(cols as usize, rows as usize),
                        band: bi,
                    });
                }
                precincts.push(Precinct { bands: bands_p });
            }
        }
        levels.push(Level { x0: rx0, x1: rx1, y0: ry0, y1: ry1, ppx: ppx as u32, ppy: ppy as u32, gx0, gy0, npx, npy, bands, precincts });
    }
    Ok(TileComp { x0, x1, y0, y1, sp: sp.clone(), levels })
}

/// Whether the TypeScript's `A[i] = v` on a Float32Array stores (an index out of range is ignored).
fn set_at(a: &mut [f32], idx: f64, v: f32) {
    if idx >= 0.0 && (idx as usize) < a.len() {
        a[idx as usize] = v;
    }
}

/// `arr[i]` on a Float32Array read as a number: out of range is undefined, which the arithmetic makes NaN.
fn get_at(a: &[f32], idx: f64) -> f32 {
    if idx >= 0.0 && (idx as usize) < a.len() {
        a[idx as usize]
    } else {
        f32::NAN
    }
}

/// `x[k]` of the symmetric extension: the sample at index k with the whole-sample symmetric extension about both ends.
fn ext_at(x: &[f64], k: i64) -> f64 {
    let n = x.len() as i64;
    let period = 2 * (n - 1);
    let mut j = ((k % period) + period) % period;
    if j >= n {
        j = period - j;
    }
    x[j as usize]
}

/// One inverse lifting pass over a line of samples whose first sample has absolute index `start`.
fn inverse_line(x: &mut [f64], start: i64, rev: bool) {
    let n = x.len();
    if n == 1 {
        if start & 1 != 0 {
            x[0] = if rev { (x[0] / 2.0).trunc() } else { x[0] / 2.0 };
        }
        return;
    }
    let even = |k: usize| ((start + k as i64) & 1) == 0;
    if rev {
        for k in 0..n {
            if even(k) {
                let v = ext_at(x, k as i64 - 1) + ext_at(x, k as i64 + 1) + 2.0;
                x[k] -= (v / 4.0).floor();
            }
        }
        for k in 0..n {
            if !even(k) {
                let v = ext_at(x, k as i64 - 1) + ext_at(x, k as i64 + 1);
                x[k] += (v / 2.0).floor();
            }
        }
        return;
    }
    const ALPHA: f64 = -1.586134342059924;
    const BETA: f64 = -0.052980118572961;
    const GAMMA: f64 = 0.882911075530934;
    const DELTA: f64 = 0.443506852043971;
    const K: f64 = 1.230174104914001;
    for k in 0..n {
        x[k] *= if even(k) { K } else { 1.0 / K };
    }
    for k in 0..n {
        if even(k) {
            x[k] -= DELTA * (ext_at(x, k as i64 - 1) + ext_at(x, k as i64 + 1));
        }
    }
    for k in 0..n {
        if !even(k) {
            x[k] -= GAMMA * (ext_at(x, k as i64 - 1) + ext_at(x, k as i64 + 1));
        }
    }
    for k in 0..n {
        if even(k) {
            x[k] -= BETA * (ext_at(x, k as i64 - 1) + ext_at(x, k as i64 + 1));
        }
    }
    for k in 0..n {
        if !even(k) {
            x[k] -= ALPHA * (ext_at(x, k as i64 - 1) + ext_at(x, k as i64 + 1));
        }
    }
}

/// The samples of a tile component, from its resolution levels: each level interleaves its bands and inverts them.
pub fn reconstruct(tc: &TileComp) -> Vec<f32> {
    let rev = tc.sp.reversible;
    let first = &tc.levels[0];
    let mut prev: Vec<f32> = first.bands[0].data.clone();
    let mut prev_w = (first.bands[0].x1 - first.bands[0].x0) as i64;
    for r in 1..tc.levels.len() {
        let lev = &tc.levels[r];
        let w = lev.x1 - lev.x0;
        let h = lev.y1 - lev.y0;
        let mut a = vec![0.0f32; (w * h).max(0.0) as usize];
        // the low-low band is the previous level's output, at even positions of this level
        let ll_x0 = ceil_div(lev.x0, 2.0);
        let ll_y0 = ceil_div(lev.y0, 2.0);
        let ll_h = tc.levels[r - 1].y1 - tc.levels[r - 1].y0;
        for j in 0..ll_h.max(0.0) as i64 {
            for i in 0..prev_w.max(0) {
                let x = 2.0 * (ll_x0 + i as f64);
                let y = 2.0 * (ll_y0 + j as f64);
                let v = get_at(&prev, (j * prev_w + i) as f64);
                set_at(&mut a, (y - lev.y0) * w + (x - lev.x0), v);
            }
        }
        for band in &lev.bands {
            let xob = if band.kind == 1 || band.kind == 3 { 1.0 } else { 0.0 };
            let yob = if band.kind == 2 || band.kind == 3 { 1.0 } else { 0.0 };
            let bw = band.x1 - band.x0;
            let bh = band.y1 - band.y0;
            let mut j = 0.0;
            while j < bh {
                let mut i = 0.0;
                while i < bw {
                    let x = 2.0 * (band.x0 + i) + xob;
                    let y = 2.0 * (band.y0 + j) + yob;
                    let v = get_at(&band.data, j * bw + i);
                    set_at(&mut a, (y - lev.y0) * w + (x - lev.x0), v);
                    i += 1.0;
                }
                j += 1.0;
            }
        }
        let mut line = vec![0.0f64; w.max(h).max(0.0) as usize];
        for j in 0..h.max(0.0) as usize {
            let wu = w.max(0.0) as usize;
            for i in 0..wu {
                line[i] = a[j * wu + i] as f64;
            }
            inverse_line(&mut line[..wu], lev.x0 as i64, rev);
            for i in 0..wu {
                a[j * wu + i] = line[i] as f32;
            }
        }
        let wu = w.max(0.0) as usize;
        let hu = h.max(0.0) as usize;
        for i in 0..wu {
            for j in 0..hu {
                line[j] = a[j * wu + i] as f64;
            }
            inverse_line(&mut line[..hu], lev.y0 as i64, rev);
            for j in 0..hu {
                a[j * wu + i] = line[j] as f32;
            }
        }
        prev = a;
        prev_w = w as i64;
    }
    prev
}

/// One precinct of one component and resolution, with the position its packets order by (the packet keys B.12).
pub struct Entry {
    pub c: usize,
    pub r: usize,
    pub pi: usize,
    pub x: f64,
    pub y: f64,
}

/// Lists the packets of a tile in the order its progression gives, without building them all: each entry's packets
/// are the layers, in an order that sorts as the TypeScript's full packet keys do (their keys are unique), and the
/// visit stops when it returns false. The packets read are at most the bytes of the data, so nothing is built past it.
pub fn for_each_packet(progression: u32, layers: usize, entries: &mut [Entry], mut visit: impl FnMut(usize, &Entry) -> Result<bool, String>) -> Result<(), String> {
    if layers == 0 || entries.is_empty() {
        return Ok(());
    }
    let cmp_f = |a: f64, b: f64| a.partial_cmp(&b).unwrap_or(std::cmp::Ordering::Equal);
    match progression {
        0 | 1 => {
            entries.sort_by(|a, b| a.r.cmp(&b.r).then(a.c.cmp(&b.c)).then(a.pi.cmp(&b.pi)));
            if progression == 0 {
                for l in 0..layers {
                    for e in entries.iter() {
                        if !visit(l, e)? {
                            return Ok(());
                        }
                    }
                }
            } else {
                let n = entries.len();
                let mut s = 0;
                while s < n {
                    let r = entries[s].r;
                    let mut t = s;
                    while t < n && entries[t].r == r {
                        t += 1;
                    }
                    for l in 0..layers {
                        for e in &entries[s..t] {
                            if !visit(l, e)? {
                                return Ok(());
                            }
                        }
                    }
                    s = t;
                }
            }
        }
        2 => {
            entries.sort_by(|a, b| a.r.cmp(&b.r).then(cmp_f(a.y, b.y)).then(cmp_f(a.x, b.x)).then(a.c.cmp(&b.c)));
            for e in entries.iter() {
                for l in 0..layers {
                    if !visit(l, e)? {
                        return Ok(());
                    }
                }
            }
        }
        3 => {
            entries.sort_by(|a, b| cmp_f(a.y, b.y).then(cmp_f(a.x, b.x)).then(a.c.cmp(&b.c)).then(a.r.cmp(&b.r)));
            for e in entries.iter() {
                for l in 0..layers {
                    if !visit(l, e)? {
                        return Ok(());
                    }
                }
            }
        }
        4 => {
            entries.sort_by(|a, b| a.c.cmp(&b.c).then(cmp_f(a.y, b.y)).then(cmp_f(a.x, b.x)).then(a.r.cmp(&b.r)));
            for e in entries.iter() {
                for l in 0..layers {
                    if !visit(l, e)? {
                        return Ok(());
                    }
                }
            }
        }
        _ => {
            return Err(format!("JPEG 2000: the progression order {progression} is not one the standard has"));
        }
    }
    Ok(())
}

/// The entries of a tile's components: each precinct at its origin on the reference grid, the first precinct
/// clipped to the tile's start.
fn entries_of(comps: &[TileComp], tx0: f64, ty0: f64) -> Vec<Entry> {
    let mut out = Vec::new();
    for (c, tc) in comps.iter().enumerate() {
        for (r, lev) in tc.levels.iter().enumerate() {
            let s = (tc.sp.levels as i64 - r as i64) as f64;
            for j in 0..lev.npy as usize {
                for i in 0..lev.npx as usize {
                    let x = tx0.max((lev.gx0 + i as f64) * pow2(lev.ppx as f64 + s));
                    let y = ty0.max((lev.gy0 + j as f64) * pow2(lev.ppy as f64 + s));
                    out.push(Entry { c, r, pi: j * lev.npx as usize + i, x, y });
                }
            }
        }
    }
    out
}

/// A decoded codestream: the picture's size and its components as unsigned integers of their precision.
pub struct Decoded {
    pub width: f64,
    pub height: f64,
    pub bits: Vec<f64>,
    pub planes: Vec<Vec<i32>>,
}

struct TileHeader<'a> {
    h: Headers,
    chunks: Vec<&'a [u8]>,
}

pub fn decode_codestream(b: &[u8]) -> Result<Decoded, String> {
    let soc = u16_at(b, 0)?;
    if soc != 0xff4f {
        return Err("JPEG 2000: the codestream does not start with SOC and SIZ".to_string());
    }
    if u16_at(b, 2)? != 0xff51 {
        return Err("JPEG 2000: the codestream does not start with SOC and SIZ".to_string());
    }
    let mut main = Headers::default();
    // the main header runs from SIZ to the first SOT
    let mut p: u64 = 2;
    while u16_at(b, p)? != 0xff90 {
        let m = u16_at(b, p)?;
        if m == 0xffd9 {
            return Err("JPEG 2000: the codestream has no tiles".to_string());
        }
        let len = u16_at(b, p + 2)? as u64;
        read_markers(b, p, p + 2 + len, &mut main, true)?;
        p += 2 + len;
    }
    let siz = match &main.siz {
        Some(s) if main.cod.is_some() => s.clone(),
        _ => return Err("JPEG 2000: the main header lacks SIZ or COD".to_string()),
    };
    if main.qcd.is_none() {
        return Err("JPEG 2000: the main header lacks QCD".to_string());
    }
    let nc = siz.comps.len();
    if !(1..=16384).contains(&nc) {
        return Err("JPEG 2000: the component count is out of range".to_string());
    }
    for c in &siz.comps {
        if c.dx != 1 || c.dy != 1 || siz.comps[0].dx != c.dx || siz.comps[0].dy != c.dy {
            return Err("JPEG 2000: components subsampled against each other are not read".to_string());
        }
        if c.prec > 38 {
            return Err("JPEG 2000: a sample of more than 38 bits".to_string());
        }
    }
    let width = siz.xsiz - siz.xosiz;
    let height = siz.ysiz - siz.yosiz;
    if width < 1.0 || height < 1.0 || width * height * nc as f64 > MAX_SAMPLES {
        return Err("JPEG 2000: the picture is too large for the decoder".to_string());
    }
    let ntx = ceil_div(siz.xsiz - siz.xtosiz, siz.xtsiz);
    let nty = ceil_div(siz.ysiz - siz.ytosiz, siz.ytsiz);
    if ntx < 1.0 || nty < 1.0 || ntx * nty > 65535.0 {
        return Err("JPEG 2000: the tile count is out of range".to_string());
    }

    // the tile-parts: each carries its tile's header markers and a piece of its data
    let mut tiles: BTreeMap<u32, TileHeader> = BTreeMap::new();
    while p + 1 < b.len() as u64 && u16_at(b, p)? == 0xff90 {
        let lsot = u16_at(b, p + 2)?;
        if lsot != 10 {
            return Err("JPEG 2000: a tile-part's SOT has the wrong length".to_string());
        }
        let isot = u16_at(b, p + 4)?;
        let psot = u32_at(b, p + 6)?;
        if isot as f64 >= ntx * nty {
            return Err("JPEG 2000: a tile-part names a tile that is not in the picture".to_string());
        }
        let part_end = if psot > 0.0 { p as f64 + psot } else { b.len() as f64 };
        let mut q = p + 12;
        let th = tiles.entry(isot).or_insert_with(|| TileHeader { h: Headers { siz: Some(siz.clone()), ..Headers::default() }, chunks: Vec::new() });
        // the tile-part header runs to SOD
        while (q as f64) < part_end && u16_at(b, q)? != 0xff93 {
            let len = u16_at(b, q + 2)? as u64;
            read_markers(b, q, q + 2 + len, &mut th.h, false)?;
            q += 2 + len;
        }
        let body_start = q + 2;
        let mut body_end = part_end.min(b.len() as f64);
        if psot == 0.0 && body_end >= 2.0 && b[body_end as usize - 2] == 0xff && b[body_end as usize - 1] == 0xd9 {
            body_end -= 2.0;
        }
        if (body_start as f64) <= body_end {
            th.chunks.push(&b[body_start as usize..body_end as usize]);
        }
        p = if psot > 0.0 { (p as f64 + psot) as u64 } else { b.len() as u64 };
    }

    let width_u = width as usize;
    let height_u = height as usize;
    let mut images: Vec<Vec<f32>> = (0..nc).map(|_| vec![0.0f32; width_u * height_u]).collect();
    let total_tiles = ntx * nty;
    let mut t = 0.0f64;
    while t < total_tiles {
        let key = t as u32;
        let th = match tiles.get(&key) {
            Some(th) => th,
            None => {
                t += 1.0;
                continue;
            }
        };
        let tp = js::rem(t, ntx);
        let tq = (t / ntx).floor();
        let tx0 = (siz.xtosiz + tp * siz.xtsiz).max(siz.xosiz);
        let tx1 = (siz.xtosiz + (tp + 1.0) * siz.xtsiz).min(siz.xsiz);
        let ty0 = (siz.ytosiz + tq * siz.ytsiz).max(siz.yosiz);
        let ty1 = (siz.ytosiz + (tq + 1.0) * siz.ytsiz).min(siz.ysiz);
        let cod: &CodHeader = th.h.cod.as_ref().or(main.cod.as_ref()).ok_or_else(|| "JPEG 2000: the main header lacks COD".to_string())?;
        let qcd_of = |c: u32| -> Result<Quant, String> {
            th.h.qccs.get(&c).or(th.h.qcd.as_ref()).or(main.qccs.get(&c)).or(main.qcd.as_ref()).cloned().ok_or_else(|| "JPEG 2000: the main header lacks QCD".to_string())
        };
        let sp_of = |c: u32| -> Result<SpCod, String> {
            th.h
                .cocs
                .get(&c)
                .or(th.h.cod.as_ref().map(|x| &x.sp))
                .or(main.cocs.get(&c))
                .or(main.cod.as_ref().map(|x| &x.sp))
                .cloned()
                .ok_or_else(|| "JPEG 2000: the main header lacks COD".to_string())
        };
        let mut comps: Vec<TileComp> = Vec::with_capacity(nc);
        for (c, meta) in siz.comps.iter().enumerate() {
            let sp = sp_of(c as u32)?;
            let qd = qcd_of(c as u32)?;
            comps.push(build_tile_comp(tx0, tx1, ty0, ty1, &sp, &qd, meta.prec)?);
        }
        let progression = cod.progression;
        let layers = cod.layers as usize;
        let mct = cod.mct;
        let sop = cod.sop;
        let eph = cod.eph;
        let total: usize = th.chunks.iter().map(|c| c.len()).sum();
        let mut data: Vec<u8> = Vec::with_capacity(total);
        for c in &th.chunks {
            data.extend_from_slice(c);
        }
        // packets, each read with its component's code-block style
        let mut entries = entries_of(&comps, tx0, ty0);
        let mut pos: u64 = 0;
        let mut comps = comps;
        for_each_packet(progression, layers, &mut entries, |l, e| {
            if pos >= data.len() as u64 {
                return Ok(false);
            }
            let tc = &mut comps[e.c];
            let style = tc.sp.style;
            let cod_p = PacketCod { sop, eph, style };
            let pr = &mut tc.levels[e.r].precincts[e.pi];
            pos = read_packet(&data, pos, &cod_p, l, pr)?;
            Ok(true)
        })?;
        // tier-1 for every code-block, then the wavelet of each component
        let mut planes: Vec<Vec<f32>> = Vec::with_capacity(nc);
        for tc in comps.iter_mut() {
            let style = tc.sp.style;
            let reversible = tc.sp.reversible;
            for lev in tc.levels.iter_mut() {
                let Level { bands, precincts, .. } = lev;
                for pr in precincts.iter() {
                    for pb in pr.bands.iter() {
                        let band = &mut bands[pb.band];
                        let bw = band.x1 - band.x0;
                        let kind = band.kind;
                        let mb = band.mb;
                        let delta = band.delta;
                        for cb in pb.cbs.iter() {
                            let ox = (cb.x0 - band.x0) as usize;
                            let oy = (cb.y0 - band.y0) as usize;
                            decode_code_block(cb, kind, style, mb, delta, reversible, &mut band.data, bw.max(0.0) as usize, ox, oy);
                        }
                    }
                }
            }
            planes.push(reconstruct(tc));
        }
        // the component transform, then the DC level shift
        let tw = tx1 - tx0;
        let th2 = ty1 - ty0;
        if mct == 1 && nc >= 3 {
            let rev = comps[0].sp.reversible;
            let n = tw * th2;
            let (ys, rest) = planes.split_at_mut(1);
            let (us, vs) = rest.split_at_mut(1);
            let (y, u, v) = (&mut ys[0], &mut us[0], &mut vs[0]);
            let mut i = 0.0;
            while i < n {
                let k = i as usize;
                if rev {
                    let g = y[k] as f64 - ((u[k] as f64 + v[k] as f64) / 4.0).floor();
                    let r = v[k] as f64 + g;
                    let bb = u[k] as f64 + g;
                    y[k] = r as f32;
                    u[k] = g as f32;
                    v[k] = bb as f32;
                } else {
                    let yy = y[k] as f64;
                    let cb = u[k] as f64;
                    let cr = v[k] as f64;
                    y[k] = (yy + 1.402 * cr) as f32;
                    u[k] = (yy - 0.34413 * cb - 0.71414 * cr) as f32;
                    v[k] = (yy + 1.772 * cb) as f32;
                }
                i += 1.0;
            }
        }
        for c in 0..nc {
            let prec = siz.comps[c].prec;
            let shift = if siz.comps[c].signed { 0.0 } else { pow2(prec as f64 - 1.0) };
            let ox = tx0 - siz.xosiz;
            let oy = ty0 - siz.yosiz;
            let src = &planes[c];
            let dst = &mut images[c];
            let mut y = 0.0;
            while y < th2 {
                let mut x = 0.0;
                while x < tw {
                    let idx = (oy + y) * width + ox + x;
                    let v = (src[(y * tw + x) as usize] as f64 + shift) as f32;
                    if idx >= 0.0 && (idx as usize) < dst.len() {
                        dst[idx as usize] = v;
                    }
                    x += 1.0;
                }
                y += 1.0;
            }
        }
        t += 1.0;
    }
    // unsigned integers of each component's precision (a signed one is offset up by half its range)
    let bits: Vec<f64> = siz.comps.iter().map(|c| c.prec as f64).collect();
    let mut out: Vec<Vec<i32>> = Vec::with_capacity(nc);
    for c in 0..nc {
        let max = pow2(bits[c]) - 1.0;
        let off = if siz.comps[c].signed { pow2(bits[c] - 1.0) } else { 0.0 };
        let src = &images[c];
        let mut dst = vec![0i32; src.len()];
        for i in 0..src.len() {
            let v = js::round(src[i] as f64) + off;
            let clamped = if v < 0.0 {
                0.0
            } else if v > max {
                max
            } else {
                v
            };
            dst[i] = js::to_int32(clamped);
        }
        out.push(dst);
    }
    Ok(Decoded { width, height, bits, planes: out })
}

