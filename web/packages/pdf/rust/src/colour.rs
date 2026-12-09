//! read.ts's colour spaces, in Rust, step for step: the ColorSpace of the page (Painter.colorSpace, here colour_space),
//! the picture reader's space (imageSpace), the ICC profiles' colours (pdfIcc.ts's functions, built from icc.rs's plans),
//! the Lab space, the inline picture's abbreviations (expandInlineSpace). A TypeScript ColorSpace holds closures; here
//! it is an enum, and its rgb takes the reader, since a Separation's tint transform reads the file's streams.
//!
//! Decisions shared with the TypeScript (both sides read the same values): a decode that fails gives null where
//! read.ts's `.catch(() => null)` does; a hand-off (to_typescript) is passed on, never swallowed.

use crate::file::{is_hand, name_of, Dict, Obj, Reader, Stream};
use crate::filters::num_or;
use crate::function::{prepare_function_outputs, Prepared};
use crate::icc::{icc_cmyk, icc_color, lab_to_srgb_from, BRADFORD_D50_TO_D65, SRGB_FROM_XYZ};
use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashMap;
use std::rc::Rc;

/// An sRGB colour, each channel 0 to 1 (PdfColor's r, g, b).
pub type Rgb = [f64; 3];

/// read.ts's clamp01: Math.max(0, Math.min(1, v)), NaN stays NaN.
pub fn clamp01(v: f64) -> f64 {
    js::max(0.0, js::min(1.0, v))
}

/// pdfIcc.ts's clamp01: `v < 0 ? 0 : v > 1 ? 1 : v`.
pub fn icc_clamp(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 1.0 {
        1.0
    } else {
        v
    }
}

/// `c[k] ?? 0`: the component at k, or 0 when the colour has none there.
fn at0(c: &[f64], k: usize) -> f64 {
    c.get(k).copied().unwrap_or(0.0)
}

fn gray(v: f64) -> Rgb {
    [v, v, v]
}

/// `arr[n]` for a number n of a table of bytes or samples: the element, or NaN where JavaScript gives undefined.
fn sample_at(t: &[f64], n: f64) -> f64 {
    js::index_of(n, t.len()).map(|k| t[k]).unwrap_or(f64::NAN)
}

/// `(table[i] ?? 0)` for a byte table: the byte, or 0 where JavaScript gives undefined.
fn byte_at(t: &[u8], n: f64) -> f64 {
    js::index_of(n, t.len()).map(|k| t[k] as f64).unwrap_or(0.0)
}

/// sRGB's transfer function (pdfIcc.ts's srgbEncode).
pub fn srgb_encode(l: f64) -> f64 {
    if l <= 0.0031308 {
        12.92 * l
    } else {
        1.055 * js::pow(l, 1.0 / 2.4) - 0.055
    }
}

// ---- tone curves and ICC colours, from icc.rs's plans -----------------------------------------------------------

/// A tone curve (pdfIcc.ts's curveOf): the identity, a gamma, a sampled table, or a parametric function of kind `kind`.
#[derive(Clone, Debug)]
pub enum Curve {
    Identity,
    Gamma(f64),
    Table(Vec<f64>),
    Para { kind: u32, p: [f64; 7] },
}

fn curve_at(c: &Curve, x: f64) -> f64 {
    match c {
        Curve::Identity => x,
        Curve::Gamma(g) => js::pow(icc_clamp(x), *g),
        Curve::Table(t) => {
            let n = t.len() as f64;
            let pos = icc_clamp(x) * (n - 1.0);
            let i = js::min(n - 2.0, pos.floor());
            let f = pos - i;
            sample_at(t, i) * (1.0 - f) + sample_at(t, i + 1.0) * f
        }
        Curve::Para { kind, p } => {
            let [g, a, bb, c, d, e, f] = *p;
            let pw = |x: f64| js::pow(js::max(0.0, x), g);
            match kind {
                0 => pw(icc_clamp(x)),
                1 => {
                    if x >= -bb / a {
                        pw(a * x + bb)
                    } else {
                        0.0
                    }
                }
                2 => {
                    if x >= -bb / a {
                        pw(a * x + bb) + c
                    } else {
                        c
                    }
                }
                3 => {
                    if x >= d {
                        pw(a * x + bb)
                    } else {
                        c * x
                    }
                }
                _ => {
                    if x >= d {
                        pw(a * x + bb) + e
                    } else {
                        c * x + f
                    }
                }
            }
        }
    }
}

/// An RGB or gray profile's colour (pdfIcc.ts's iccColor): `Srgb` gives its colours as they are.
#[derive(Clone, Debug)]
pub enum IccRgb {
    Srgb,
    Gray(Curve),
    Rgb { curves: [Curve; 3], m: [[f64; 3]; 3] },
}

impl IccRgb {
    /// The profile's colour of (x, y, z) (a gray profile reads x alone).
    pub fn rgb(&self, x: f64, y: f64, z: f64) -> Rgb {
        match self {
            IccRgb::Srgb => [x, y, z],
            IccRgb::Gray(c) => {
                let v = srgb_encode(icc_clamp(curve_at(c, x)));
                [v, v, v]
            }
            IccRgb::Rgb { curves, m } => {
                let lin = [icc_clamp(curve_at(&curves[0], x)), icc_clamp(curve_at(&curves[1], y)), icc_clamp(curve_at(&curves[2], z))];
                let out = |i: usize| srgb_encode(icc_clamp(m[i][0] * lin[0] + m[i][1] * lin[1] + m[i][2] * lin[2]));
                [out(0), out(1), out(2)]
            }
        }
    }
}

/// A CMYK profile's table (pdfIcc.ts's iccCmykColor): the lut's input tables, its grid, the output tables, and the
/// samples as numbers (a lut8's byte over 255, a lut16's word over 65535).
#[derive(Clone, Debug)]
pub struct IccCmyk {
    pub grid: f64,
    pub wide: bool,
    pub in_tables: [Vec<f64>; 4],
    pub clut: Vec<f64>,
    pub out_tables: [Vec<f64>; 3],
}

/// labToSrgb (pdfIcc.ts): Lab with the D50 white, Bradford to D65, then sRGB's matrix and curve.
pub fn lab_to_srgb(l: f64, a: f64, b: f64) -> Rgb {
    let fy = (l + 16.0) / 116.0;
    let fx = fy + a / 500.0;
    let fz = fy - b / 200.0;
    let inv = |t: f64| if t > 6.0 / 29.0 { t * t * t } else { (3.0 * 36.0) / 841.0 * (t - 4.0 / 29.0) };
    let xyz = [0.9642 * inv(fx), inv(fy), 0.8249 * inv(fz)];
    let m = mul3(&SRGB_FROM_XYZ, &BRADFORD_D50_TO_D65);
    let out = |i: usize| srgb_encode(icc_clamp(m[i][0] * xyz[0] + m[i][1] * xyz[1] + m[i][2] * xyz[2]));
    [out(0), out(1), out(2)]
}

fn mul3(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut out = [[0.0; 3]; 3];
    for (i, row) in a.iter().enumerate() {
        for j in 0..3 {
            out[i][j] = row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j];
        }
    }
    out
}

impl IccCmyk {
    /// The colour of four components (pdfIcc.ts's iccCmykColor's rgb). A NaN component gives NaN (the TypeScript
    /// does the same: see the fix noted on pdfIcc.ts's rgb).
    pub fn rgb(&self, c: f64, m: f64, y: f64, k: f64) -> Rgb {
        if c.is_nan() || m.is_nan() || y.is_nan() || k.is_nan() {
            return [f64::NAN; 3];
        }
        let grid = self.grid;
        let ins = [c, m, y, k];
        let x: Vec<f64> = (0..4).map(|ch| curve_table(&self.in_tables[ch], ins[ch])).collect();
        let pos: Vec<f64> = x.iter().map(|&t| icc_clamp(t) * (grid - 1.0)).collect();
        let lo: Vec<f64> = pos.iter().map(|&p| js::min(grid - 2.0, p.floor())).collect();
        let frac: Vec<f64> = pos.iter().enumerate().map(|(i, &p)| p - lo[i]).collect();
        let out_ch = 3.0;
        let strides = [grid * grid * grid * out_ch, grid * grid * out_ch, grid * out_ch, out_ch];
        let mut out = [0.0f64; 3];
        for corner in 0..16u32 {
            let mut weight = 1.0;
            let mut index = 0.0;
            for d in 0..4 {
                let up = (corner >> d) & 1;
                weight *= if up == 1 { frac[d] } else { 1.0 - frac[d] };
                index += (lo[d] + up as f64) * strides[d];
            }
            if weight == 0.0 {
                continue;
            }
            for (ch, o) in out.iter_mut().enumerate() {
                *o += weight * sample_at(&self.clut, index + ch as f64);
            }
        }
        let enc = [curve_table(&self.out_tables[0], out[0]), curve_table(&self.out_tables[1], out[1]), curve_table(&self.out_tables[2], out[2])];
        let lab = if self.wide {
            [(enc[0] * 65535.0 * 100.0) / 65280.0, enc[1] * 65535.0 / 256.0 - 128.0, enc[2] * 65535.0 / 256.0 - 128.0]
        } else {
            [enc[0] * 100.0, enc[1] * 255.0 - 128.0, enc[2] * 255.0 - 128.0]
        };
        lab_to_srgb(lab[0], lab[1], lab[2])
    }
}

/// A sampled table read at x: the interpolation of pdfIcc.ts's `curve(start, n)`.
fn curve_table(t: &[f64], x: f64) -> f64 {
    let n = t.len() as f64;
    let pos = icc_clamp(x) * (n - 1.0);
    let i = js::min(n - 2.0, pos.floor());
    let f = pos - i;
    sample_at(t, i) * (1.0 - f) + sample_at(t, i + 1.0) * f
}

fn plan_num(v: &Value) -> f64 {
    match v {
        Value::Num(n) => *n,
        _ => f64::NAN,
    }
}

fn plan_nums(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(n) => n.clone(),
        _ => Vec::new(),
    }
}

fn plan_kind(v: &Value) -> &str {
    match v {
        Value::Str(s) => s.as_str(),
        _ => "",
    }
}

/// A curve from icc.rs's plan: { kind, gamma | table | fn and p }.
fn curve_of_plan(v: &Value) -> Curve {
    match plan_kind(v.get("kind")) {
        "gamma" => Curve::Gamma(plan_num(v.get("gamma"))),
        "table" => Curve::Table(plan_nums(v.get("table"))),
        "para" => {
            let p = plan_nums(v.get("p"));
            let mut arr = [0.0f64; 7];
            for (i, x) in p.iter().take(7).enumerate() {
                arr[i] = *x;
            }
            Curve::Para { kind: plan_num(v.get("fn")) as u32, p: arr }
        }
        _ => Curve::Identity,
    }
}

/// An RGB or gray profile from icc.rs's plan (icc_color), or None where the TypeScript gives null.
fn icc_rgb_of_plan(plan: &Value) -> Option<IccRgb> {
    match plan_kind(plan.get("kind")) {
        "srgb" => Some(IccRgb::Srgb),
        "gray" => Some(IccRgb::Gray(curve_of_plan(plan.get("curve")))),
        "rgb" => {
            let curves: Vec<Curve> = match plan.get("curves") {
                Value::Arr(a) => a.iter().map(curve_of_plan).collect(),
                _ => return None,
            };
            let flat = plan_nums(plan.get("m"));
            if curves.len() != 3 || flat.len() != 9 {
                return None;
            }
            let m = [[flat[0], flat[1], flat[2]], [flat[3], flat[4], flat[5]], [flat[6], flat[7], flat[8]]];
            let [c0, c1, c2] = [curves[0].clone(), curves[1].clone(), curves[2].clone()];
            Some(IccRgb::Rgb { curves: [c0, c1, c2], m })
        }
        _ => None,
    }
}

/// A CMYK profile from icc.rs's plan (icc_cmyk), or None.
fn icc_cmyk_of_plan(plan: &Value) -> Option<IccCmyk> {
    let tables = |v: &Value| -> Vec<Vec<f64>> {
        match v {
            Value::Arr(a) => a.iter().map(plan_nums).collect(),
            _ => Vec::new(),
        }
    };
    let ins = tables(plan.get("inTables"));
    let outs = tables(plan.get("outTables"));
    if ins.len() != 4 || outs.len() != 3 {
        return None;
    }
    Some(IccCmyk {
        grid: plan_num(plan.get("grid")),
        wide: matches!(plan.get("wide"), Value::Bool(true)),
        in_tables: [ins[0].clone(), ins[1].clone(), ins[2].clone(), ins[3].clone()],
        clut: plan_nums(plan.get("clut")),
        out_tables: [outs[0].clone(), outs[1].clone(), outs[2].clone()],
    })
}

/// A decode that may fail, read as `.catch(() => null)`: a hand-off passes on, any other failure is None.
fn soft<T>(res: Result<T, String>) -> Result<Option<T>, String> {
    match res {
        Ok(v) => Ok(Some(v)),
        Err(e) if is_hand(&e) => Err(e),
        Err(_) => Ok(None),
    }
}

/// An ICC profile stream's colours (read.ts's profileColor); None when it isn't one Rodeo reads.
pub fn profile_color(r: &mut Reader, s: &Rc<Stream>) -> Result<Option<IccRgb>, String> {
    let bytes = match soft(r.decode(s))? {
        Some(b) => b,
        None => return Ok(None),
    };
    Ok(icc_color(&bytes).and_then(|p| icc_rgb_of_plan(&p)))
}

/// A CMYK profile's table (read.ts's profileCmyk); None when it isn't one Rodeo reads.
pub fn profile_cmyk(r: &mut Reader, s: &Rc<Stream>) -> Result<Option<IccCmyk>, String> {
    let bytes = match soft(r.decode(s))? {
        Some(b) => b,
        None => return Ok(None),
    };
    Ok(icc_cmyk(&bytes).and_then(|p| icc_cmyk_of_plan(&p)))
}

// ---- colour spaces ----------------------------------------------------------------------------------------------

/// How a colour space turns its colour into RGB.
pub enum Kind {
    Gray,
    Rgb,
    Cmyk,
    Pattern,
    /// a four-component ICC space whose table the profile converts (cmykIccSpace)
    CmykIcc(IccCmyk),
    /// an ICC space of one component (iccSpace(1)) or three (iccSpace(3))
    Icc1(IccRgb),
    Icc3(IccRgb),
    /// Lab: the white point, and the clamp of a* and b* (the Range; L* is 0 to 100)
    Lab { white: [f64; 3], range: [f64; 4] },
    /// Indexed: the base space and the palette (none where the lookup is not bytes: black)
    Indexed { base: Box<ColorSpace>, hival: f64, table: Option<Rc<Vec<u8>>> },
    /// Separation or DeviceN: `None` paints nothing, `All` is one full ink, `Tint` runs the tint transform (cached by
    /// its tints to 1/4096), `Fallback` takes the tints alone
    Separation { comps: usize, mode: SepMode },
}

pub enum SepMode {
    NoneInk,
    All,
    Tint { alt: Box<ColorSpace>, tint: Box<Prepared>, cache: HashMap<Vec<u64>, Option<Rgb>> },
    Fallback,
}

/// A colour space (read.ts's ColorSpace): its component count, the colour it starts with, its component ranges, and
/// its conversion to RGB.
pub struct ColorSpace {
    pub n: usize,
    pub initial: Vec<f64>,
    pub range: Option<Vec<f64>>,
    pub kind: Kind,
}

pub fn device_gray() -> ColorSpace {
    ColorSpace { n: 1, initial: vec![0.0], range: None, kind: Kind::Gray }
}

pub fn device_rgb() -> ColorSpace {
    ColorSpace { n: 3, initial: vec![0.0, 0.0, 0.0], range: None, kind: Kind::Rgb }
}

pub fn device_cmyk() -> ColorSpace {
    ColorSpace { n: 4, initial: vec![0.0, 0.0, 0.0, 1.0], range: None, kind: Kind::Cmyk }
}

fn pattern() -> ColorSpace {
    ColorSpace { n: 0, initial: vec![], range: None, kind: Kind::Pattern }
}

fn cmyk_icc_space(icc: IccCmyk) -> ColorSpace {
    ColorSpace { n: 4, initial: vec![0.0, 0.0, 0.0, 1.0], range: None, kind: Kind::CmykIcc(icc) }
}

fn icc_space(n: u8, icc: IccRgb) -> ColorSpace {
    if n == 1 {
        ColorSpace { n: 1, initial: vec![0.0], range: None, kind: Kind::Icc1(icc) }
    } else {
        ColorSpace { n: 3, initial: vec![0.0, 0.0, 0.0], range: None, kind: Kind::Icc3(icc) }
    }
}

impl ColorSpace {
    /// The colour of components `c` (ColorSpace.rgb): None where the colour is none (a Separation's None ink, a
    /// tint the base rejects).
    pub fn rgb(&mut self, r: &mut Reader, c: &[f64]) -> Result<Option<Rgb>, String> {

        match &mut self.kind {
            Kind::Gray => Ok(Some(gray(clamp01(at0(c, 0))))),
            Kind::Rgb => Ok(Some([clamp01(at0(c, 0)), clamp01(at0(c, 1)), clamp01(at0(c, 2))])),
            Kind::Cmyk => {
                let k = clamp01(at0(c, 3));
                Ok(Some([(1.0 - clamp01(at0(c, 0))) * (1.0 - k), (1.0 - clamp01(at0(c, 1))) * (1.0 - k), (1.0 - clamp01(at0(c, 2))) * (1.0 - k)]))
            }
            Kind::Pattern => Ok(Some(gray(0.5))),
            Kind::CmykIcc(icc) => Ok(Some(icc.rgb(clamp01(at0(c, 0)), clamp01(at0(c, 1)), clamp01(at0(c, 2)), clamp01(at0(c, 3))))),
            Kind::Icc1(icc) => {
                let v = clamp01(at0(c, 0));
                Ok(Some(gray(icc.rgb(v, v, v)[0])))
            }
            Kind::Icc3(icc) => Ok(Some(icc.rgb(clamp01(at0(c, 0)), clamp01(at0(c, 1)), clamp01(at0(c, 2))))),
            Kind::Lab { white, range } => {
                let clamp_to = |x: f64, lo: f64, hi: f64| js::max(lo, js::min(hi, x));
                let l = clamp_to(at0(c, 0), 0.0, 100.0);
                let a = clamp_to(at0(c, 1), range[0], range[1]);
                let b = clamp_to(at0(c, 2), range[2], range[3]);
                Ok(Some(lab_to_srgb_from(white, l, a, b)))
            }
            Kind::Indexed { base, hival, table } => {
                let i = js::max(0.0, js::min(*hival, js::round(at0(c, 0))));
                let table = match table {
                    None => return Ok(Some(gray(0.0))),
                    Some(t) => t.clone(),
                };
                let values: Vec<f64> = (0..base.n)
                    .map(|k| {
                        let lo = base.range.as_ref().and_then(|rg| rg.get(2 * k).copied()).unwrap_or(0.0);
                        let hi = base.range.as_ref().and_then(|rg| rg.get(2 * k + 1).copied()).unwrap_or(1.0);
                        lo + ((byte_at(&table, i * base.n as f64 + k as f64)) / 255.0) * (hi - lo)
                    })
                    .collect();
                base.rgb(r, &values)
            }
            Kind::Separation { comps, mode } => {
                let comps = *comps;
                let fallback = |cs: &[f64]| -> Rgb {
                    let mut vals: Vec<f64> = cs.iter().take(comps).copied().collect();
                    vals.push(0.0);
                    gray(1.0 - clamp01(js::max_of(&vals)))
                };
                match mode {
                    SepMode::NoneInk => Ok(None),
                    SepMode::All => Ok(Some(gray(1.0 - clamp01(at0(c, 0))))),
                    SepMode::Fallback => Ok(Some(fallback(c))),
                    SepMode::Tint { alt, tint, cache } => {
                        let input: Vec<f64> = (0..comps).map(|k| clamp01(at0(c, k))).collect();
                        let key: Vec<u64> = input.iter().map(|x| js::map_key(js::round(x * 4096.0))).collect();
                        if let Some(hit) = cache.get(&key) {
                            return Ok(*hit);
                        }
                        let out = tint.eval(r, &input)?;
                        let colour = match out {
                            Some(o) if o.len() >= alt.n => alt.rgb(r, &o[..alt.n])?,
                            _ => Some(fallback(&input)),
                        };
                        if cache.len() > 65536 {
                            cache.clear();
                        }
                        cache.insert(key, colour);
                        Ok(colour)
                    }
                }
            }
        }
    }
}

/// The Lab colour space (read.ts's labSpace): Range and WhitePoint from its dictionary, with the defaults.
fn lab_space(r: &mut Reader, o: Option<&Obj>) -> Result<ColorSpace, String> {
    let dict = r.get_opt(o)?;
    let dict = match dict {
        Obj::Dict(d) => Some(d),
        _ => None,
    };
    let range_obj = match &dict {
        Some(d) => {
            let x = d.get("Range").cloned();
            Some(r.get_opt(x.as_ref())?)
        }
        None => None,
    };
    let rg: Vec<f64> = match &range_obj {
        Some(Obj::Arr(a)) if a.len() == 4 => {
            let items: Vec<Obj> = a.iter().cloned().collect();
            let mut out = Vec::with_capacity(4);
            for x in items.iter() {
                let v = r.get(x)?;
                out.push(num_or(Some(&v), 0.0));
            }
            out
        }
        _ => vec![-100.0, 100.0, -100.0, 100.0],
    };
    let white_obj = match &dict {
        Some(d) => {
            let x = d.get("WhitePoint").cloned();
            Some(r.get_opt(x.as_ref())?)
        }
        None => None,
    };
    let wp: [f64; 3] = match &white_obj {
        Some(Obj::Arr(a)) if a.len() == 3 => {
            let items: Vec<Obj> = a.iter().cloned().collect();
            let mut out = [0.0; 3];
            for (i, x) in items.iter().enumerate() {
                let v = r.get(x)?;
                out[i] = num_or(Some(&v), 0.0);
            }
            out
        }
        _ => [0.95047, 1.0, 1.08883],
    };
    Ok(ColorSpace { n: 3, initial: vec![0.0, 0.0, 0.0], range: Some(vec![0.0, 100.0, rg[0], rg[1], rg[2], rg[3]]), kind: Kind::Lab { white: wp, range: [rg[0], rg[1], rg[2], rg[3]] } })
}

/// Reads a resource name's entry of the page's ColorSpace resources, through references (read.ts's `named`).
fn named_space(r: &mut Reader, n: &str, res: Option<&Dict>) -> Result<Obj, String> {
    let named = match res {
        Some(d) => {
            let x = d.get("ColorSpace").cloned();
            r.get_opt(x.as_ref())?
        }
        None => Obj::Null,
    };
    match named {
        Obj::Dict(d) => {
            let x = d.get(n).cloned();
            r.get_opt(x.as_ref())
        }
        _ => Ok(Obj::Null),
    }
}

/// A colour space from its object (Painter.colorSpace): device names, a resource name, or an array (ICCBased, CalRGB,
/// Lab, CalGray, Indexed, Separation, DeviceN, Pattern). Errors only where a read fails outright.
pub fn colour_space(r: &mut Reader, o: Option<&Obj>, res: Option<&Dict>) -> Result<ColorSpace, String> {
    let v = r.get_opt(o)?;
    if let Some(n) = name_of(Some(&v)) {
        match n {
            "DeviceGray" | "G" | "CalGray" => return Ok(device_gray()),
            "DeviceRGB" | "RGB" | "CalRGB" => return Ok(device_rgb()),
            "DeviceCMYK" | "CMYK" => return Ok(device_cmyk()),
            "Pattern" => return Ok(pattern()),
            _ => {}
        }
        let named = named_space(r, n, res)?;
        if let Obj::Null = named {
            return Ok(device_gray());
        }
        if name_of(Some(&named)).is_some() {
            return colour_space(r, Some(&named), None);
        }
        return array_space(r, &named, res);
    }
    array_space(r, &v, res)
}

fn array_space(r: &mut Reader, v: &Obj, res: Option<&Dict>) -> Result<ColorSpace, String> {
    let a = match v {
        Obj::Arr(a) if !a.is_empty() => a.clone(),
        _ => return Ok(device_gray()),
    };
    let family_obj = r.get(&a[0])?;
    let family = name_of(Some(&family_obj)).map(|s| s.to_string());
    match family.as_deref() {
        Some("ICCBased") => {
            let s_obj = r.get_opt(a.get(1))?;
            let stream = match &s_obj {
                Obj::Stream(s) => Some(s.clone()),
                _ => None,
            };
            let comps = match &stream {
                Some(s) => {
                    let nv = r.get_opt(s.dict.get("N"))?;
                    num_or(Some(&nv), 3.0)
                }
                None => 3.0,
            };
            if comps == 4.0 {
                let cmyk = match &stream {
                    Some(s) => profile_cmyk(r, s)?,
                    None => None,
                };
                return Ok(match cmyk {
                    Some(c) => cmyk_icc_space(c),
                    None => device_cmyk(),
                });
            }
            let icc = match &stream {
                Some(s) => profile_color(r, s)?,
                None => None,
            };
            if icc.is_none() {
                if let Some(s) = &stream {
                    if s.dict.has("Alternate") {
                        return colour_space(r, s.dict.get("Alternate"), res);
                    }
                }
            }
            if comps == 1.0 {
                return Ok(match icc {
                    Some(i) => icc_space(1, i),
                    None => device_gray(),
                });
            }
            Ok(match icc {
                Some(i) => icc_space(3, i),
                None => device_rgb(),
            })
        }
        Some("CalRGB") => Ok(device_rgb()),
        Some("Lab") => lab_space(r, a.get(1)),
        Some("CalGray") => Ok(device_gray()),
        Some("Indexed") | Some("I") => {
            let base = colour_space(r, a.get(1), res)?;
            let hival_obj = r.get_opt(a.get(2))?;
            let hival = num_or(Some(&hival_obj), 0.0);
            let lookup = r.get_opt(a.get(3))?;
            let table = match lookup {
                Obj::Str(b) => Some(Rc::new(b.as_ref().clone())),
                _ => None,
            };
            Ok(ColorSpace { n: 1, initial: vec![0.0], range: None, kind: Kind::Indexed { base: Box::new(base), hival, table } })
        }
        Some("Separation") | Some("DeviceN") => separation_space(r, &a, family.as_deref() == Some("DeviceN"), res),
        Some("Pattern") => Ok(pattern()),
        _ => Ok(device_gray()),
    }
}

fn separation_space(r: &mut Reader, a: &Rc<Vec<Obj>>, is_device_n: bool, res: Option<&Dict>) -> Result<ColorSpace, String> {
    // the colorants: a Separation names one, a DeviceN names each of its components
    let names = r.get_opt(a.get(1))?;
    let colorants: Vec<String> = match (&names, is_device_n) {
        (Obj::Arr(items), true) => {
            let items: Vec<Obj> = items.iter().cloned().collect();
            let mut out = Vec::with_capacity(items.len());
            for x in items.iter() {
                let v = r.get(x)?;
                out.push(name_of(Some(&v)).unwrap_or("").to_string());
            }
            out
        }
        _ => vec![name_of(Some(&names)).unwrap_or("").to_string()],
    };
    let comps = colorants.len();
    let ones = vec![1.0; comps];
    // the spec's two special names: None paints nothing, and All is every ink at the tint (black at full tint)
    if colorants.iter().all(|x| x == "None") {
        return Ok(ColorSpace { n: comps, initial: ones, range: None, kind: Kind::Separation { comps, mode: SepMode::NoneInk } });
    }
    if comps == 1 && colorants[0] == "All" {
        return Ok(ColorSpace { n: 1, initial: vec![1.0], range: None, kind: Kind::Separation { comps: 1, mode: SepMode::All } });
    }
    let alt_obj = r.get_opt(a.get(2))?;
    let alt = colour_space(r, Some(&alt_obj), res)?;
    let fo = a.get(3).cloned().unwrap_or(Obj::Null);
    let tint = prepare_function_outputs(r, &fo)?;
    let mode = match tint {
        Some(t) if alt.n != 0 => SepMode::Tint { alt: Box::new(alt), tint: Box::new(t), cache: HashMap::new() },
        _ => SepMode::Fallback,
    };
    Ok(ColorSpace { n: comps, initial: ones, range: None, kind: Kind::Separation { comps, mode } })
}

/// An inline picture's colour space with its abbreviations spelt out (read.ts's expandInlineSpace), its base space too.
pub fn expand_inline_space(o: &Obj) -> Obj {
    let full = |x: &Obj| -> Obj {
        match x {
            Obj::Name(v) => Obj::Name(
                match v.as_str() {
                    "G" => "DeviceGray",
                    "RGB" => "DeviceRGB",
                    "CMYK" => "DeviceCMYK",
                    "I" => "Indexed",
                    other => other,
                }
                .to_string(),
            ),
            other => other.clone(),
        }
    };
    match o {
        Obj::Arr(a) => Obj::Arr(Rc::new(a.iter().enumerate().map(|(i, x)| if i <= 1 { full(x) } else { x.clone() }).collect())),
        other => full(other),
    }
}

// ---- the picture reader's colour space (imageSpace) -------------------------------------------------------

/// A palette of an indexed picture: its highest index and its bytes (three a colour).
#[derive(Clone, Debug)]
pub struct Lookup {
    pub hival: f64,
    pub table: Vec<u8>,
}

/// An image's colours (read.ts's ImageSpace): its channel count, its palette, an ICC profile to convert by, and a
/// space whose own conversion gives the colour (CMYK, a CMYK profile, Lab).
pub struct ImageSpace {
    pub channels: usize,
    pub lookup: Option<Lookup>,
    pub icc: Option<IccRgb>,
    pub colour: Option<ColorSpace>,
}

/// An image's colour space as the picture reader takes it (read.ts's imageSpace); None for one it doesn't
/// (separations, patterns, a CMYK indexed palette). A table too large or negative is handed to the TypeScript.
pub fn image_space(r: &mut Reader, o: Option<&Obj>, res: Option<&Dict>) -> Result<Option<ImageSpace>, String> {
    let v = r.get_opt(o)?;
    if let Some(name) = name_of(Some(&v)) {
        return match name {
            "DeviceGray" | "G" | "CalGray" => Ok(Some(ImageSpace { channels: 1, lookup: None, icc: None, colour: None })),
            "DeviceRGB" | "RGB" | "CalRGB" => Ok(Some(ImageSpace { channels: 3, lookup: None, icc: None, colour: None })),
            "DeviceCMYK" | "CMYK" => Ok(Some(ImageSpace { channels: 4, lookup: None, icc: None, colour: Some(device_cmyk()) })),
            _ => {
                // a name the resources give the colour space
                let named = match res {
                    Some(d) => {
                        let x = d.get("ColorSpace").cloned();
                        r.get_opt(x.as_ref())?
                    }
                    None => Obj::Null,
                };
                let cs = match named {
                    Obj::Dict(d) => d.get(name).cloned(),
                    _ => None,
                };
                match cs {
                    None => Ok(None),
                    Some(cs) => image_space(r, Some(&cs), None),
                }
            }
        };
    }
    let a = match &v {
        Obj::Arr(a) if !a.is_empty() => a.clone(),
        _ => return Ok(None),
    };
    let family_obj = r.get(&a[0])?;
    match name_of(Some(&family_obj)) {
        Some("ICCBased") => {
            let s_obj = r.get_opt(a.get(1))?;
            let stream = match &s_obj {
                Obj::Stream(s) => Some(s.clone()),
                _ => None,
            };
            let n = match &stream {
                Some(s) => {
                    let nv = r.get_opt(s.dict.get("N"))?;
                    num_or(Some(&nv), 0.0)
                }
                None => 0.0,
            };
            // a CMYK profile converts through its table where Rodeo reads one, else as the device space does
            if n == 4.0 {
                let cmyk = match &stream {
                    Some(s) => profile_cmyk(r, s)?,
                    None => None,
                };
                return Ok(Some(ImageSpace { channels: 4, lookup: None, icc: None, colour: Some(match cmyk {
                    Some(c) => cmyk_icc_space(c),
                    None => device_cmyk(),
                }) }));
            }
            let icc = match &stream {
                Some(s) => profile_color(r, s)?,
                None => None,
            };
            // a profile Rodeo reads is converted to sRGB; one it doesn't is taken as its /Alternate space, else as its components say
            if icc.is_none() {
                if let Some(s) = &stream {
                    if s.dict.has("Alternate") {
                        return image_space(r, s.dict.get("Alternate"), res);
                    }
                }
            }
            if n == 1.0 {
                return Ok(Some(ImageSpace { channels: 1, lookup: None, icc, colour: None }));
            }
            if n == 3.0 {
                return Ok(Some(ImageSpace { channels: 3, lookup: None, icc, colour: None }));
            }
            Ok(None)
        }
        Some("CalRGB") => Ok(Some(ImageSpace { channels: 3, lookup: None, icc: None, colour: None })),
        Some("CalGray") => Ok(Some(ImageSpace { channels: 1, lookup: None, icc: None, colour: None })),
        Some("Lab") => {
            let cs = lab_space(r, a.get(1))?;
            Ok(Some(ImageSpace { channels: 3, lookup: None, icc: None, colour: Some(cs) }))
        }
        Some("Indexed") | Some("I") => indexed_image_space(r, &a),
        _ => Ok(None),
    }
}

fn indexed_image_space(r: &mut Reader, a: &Rc<Vec<Obj>>) -> Result<Option<ImageSpace>, String> {
    let mut base = match image_space(r, a.get(1), None)? {
        Some(b) => b,
        None => return Ok(None),
    };
    // the lookup table is a string or a stream of bytes (a stream is decoded here, as the picture needs its bytes)
    let table_obj = r.get_opt(a.get(3))?;
    let table: Option<Vec<u8>> = match &table_obj {
        Obj::Stream(s) => soft(r.decode(s))?.map(|b| b.as_ref().clone()),
        Obj::Str(b) => Some(b.as_ref().clone()),
        _ => None,
    };
    let hival_obj = r.get_opt(a.get(2))?;
    let hival = num_or(Some(&hival_obj), 0.0);
    if base.lookup.is_none() && base.colour.is_some() {
        let table = match table {
            Some(t) => t,
            None => return Ok(None),
        };
        // an Indexed space over a converted colour (CMYK, Lab): each entry goes through the base's conversion once,
        // here, into sRGB bytes, so the picture reads it as an RGB palette (Lab's bytes map onto its range)
        let n = base.channels;
        let mut colour_base = base.colour.take().expect("checked above");
        let range = colour_base.range.clone();
        // a palette whose length is negative throws in the TypeScript (a RangeError): the TypeScript takes it
        let len = (hival + 1.0) * 3.0;
        if len <= -1.0 || hival > 65535.0 {
            return Err(rodeo_format::wasm::to_typescript("an indexed palette the module does not size"));
        }
        let mut rgb = vec![0u8; len.trunc().max(0.0) as usize];
        let mut i = 0.0f64;
        while i <= hival {
            let mut values = Vec::with_capacity(n);
            for k in 0..n {
                let lo = range.as_ref().and_then(|rg| rg.get(2 * k).copied()).unwrap_or(0.0);
                let hi = range.as_ref().and_then(|rg| rg.get(2 * k + 1).copied()).unwrap_or(1.0);
                let t = byte_at(&table, i * n as f64 + k as f64);
                values.push(lo + (t * (hi - lo)) / 255.0);
            }
            let (cr, cg, cb) = match colour_base.rgb(r, &values)? {
                Some(c) => (c[0], c[1], c[2]),
                None => (0.0, 0.0, 0.0),
            };
            let at = (i * 3.0) as usize;
            for (k, v) in [cr, cg, cb].into_iter().enumerate() {
                if at + k < rgb.len() {
                    rgb[at + k] = to_u8(js::round(255.0 * clamp01(v)));
                }
            }
            i += 1.0;
        }
        return Ok(Some(ImageSpace { channels: 3, lookup: Some(Lookup { hival, table: rgb }), icc: None, colour: None }));
    }
    let table = match table {
        Some(t) if base.lookup.is_none() && base.colour.is_none() => t,
        _ => return Ok(None),
    };
    Ok(Some(ImageSpace { channels: base.channels, lookup: Some(Lookup { hival, table }), icc: base.icc.take(), colour: None }))
}

/// A number stored in a Uint8Array: NaN and infinities are 0, else the value truncated and taken modulo 256.
fn to_u8(x: f64) -> u8 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(256.0) as u8
}
