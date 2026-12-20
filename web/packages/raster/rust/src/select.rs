//! ../../src/select/ops.ts, step for step: the selection maths (distance transforms, expand, contract, band, border,
//! smooth, feather and the combining of two masks). Module 1. Operations (op % 100):
//!   1 distanceTo(seed, w, h)                       -> Float64Array
//!   2 expand(mask, w, h, r)                        -> the mask's bytes
//!   3 contract(mask, w, h, r)
//!   4 band(mask, w, h, width, location)            location "inside" | "outside" | anything else (centre)
//!   5 border(mask, w, h, width)
//!   6 smooth(mask, w, h, r)
//!   7 feather(mask, w, h, r)
//!   8 combine(op, existing | null, shape, w, h)     op "new" | "add" | "subtract" | "intersect"
//! A mask is its Uint8Array of w × h bytes. Float64 maths as in the TypeScript; a read past an array's end, or at a
//! fractional index, is `undefined` (NaN here, as in `rd`).

use rodeo_format::js;
use rodeo_format::Value;

const BIG: f64 = 1e20;

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `to255`: clamp(Math.round(v), 0, 255); a NaN is 0 once stored in a Uint8Array.
pub fn to255(v: f64) -> u8 {
    let c = clamp(js::round(v), 0.0, 255.0);
    if c.is_nan() {
        0
    } else {
        c as u8
    }
}

/// `arr[i]` for a number i as JavaScript reads it: undefined (NaN) past the end or at a fraction.
fn rd(a: &[f64], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < a.len() {
        a[i as usize]
    } else {
        f64::NAN
    }
}

/// `distanceTo`: exact Euclidean distance to the nearest seed, by Felzenszwalb's 1-D transform on each column then row.
pub fn distance_to(w: usize, h: usize, seed: &[u8]) -> Vec<f64> {
    let n = w.max(h);
    let mut g = vec![0f64; w * h];
    for i in 0..w * h {
        g[i] = if seed[i] != 0 { 0.0 } else { BIG };
    }
    let mut f = vec![0f64; n];
    let mut d = vec![0f64; n];
    let mut v = vec![0i32; n];
    let mut z = vec![0f64; n + 1];
    for x in 0..w {
        for y in 0..h {
            f[y] = g[y * w + x];
        }
        edt1d(&f, h, &mut d, &mut v, &mut z);
        for y in 0..h {
            g[y * w + x] = d[y];
        }
    }
    for y in 0..h {
        for x in 0..w {
            f[x] = g[y * w + x];
        }
        edt1d(&f, w, &mut d, &mut v, &mut z);
        for x in 0..w {
            g[y * w + x] = d[x];
        }
    }
    for x in g.iter_mut() {
        *x = x.sqrt();
    }
    g
}

/// One line of the squared distance transform (edt1d in ops.ts). `v` holds Int32 indices and `z` the boundaries.
fn edt1d(f: &[f64], n: usize, d: &mut [f64], v: &mut [i32], z: &mut [f64]) {
    let mut k: isize = 0;
    v[0] = 0;
    z[0] = -BIG;
    z[1] = BIG;
    for q in 1..n {
        let qf = q as f64;
        let vk = v[k as usize] as f64;
        let mut s = (f[q] + qf * qf - (f[v[k as usize] as usize] + vk * vk)) / (2.0 * qf - 2.0 * vk);
        while s <= z[k as usize] {
            k -= 1;
            let vk = v[k as usize] as f64;
            s = (f[q] + qf * qf - (f[v[k as usize] as usize] + vk * vk)) / (2.0 * qf - 2.0 * vk);
        }
        k += 1;
        v[k as usize] = q as i32;
        z[k as usize] = s;
        z[k as usize + 1] = BIG;
    }
    k = 0;
    for q in 0..n {
        while z[k as usize + 1] < q as f64 {
            k += 1;
        }
        let vk = v[k as usize] as usize;
        let dq = q as f64 - vk as f64;
        d[q] = dq * dq + f[vk];
    }
}

/// `sides`: the selected pixels (1), each pixel's distance to the other side and to the selected side.
struct Sides {
    inside: Vec<u8>,
    to_out: Vec<f64>,
    to_in: Vec<f64>,
}

fn sides(m: &[u8], w: usize, h: usize) -> Sides {
    let n = w * h;
    let mut inside = vec![0u8; n];
    let mut outside = vec![0u8; n];
    for p in 0..n {
        let on = m[p] >= 128;
        inside[p] = if on { 1 } else { 0 };
        outside[p] = if on { 0 } else { 1 };
    }
    Sides {
        to_out: distance_to(w, h, &outside),
        to_in: distance_to(w, h, &inside),
        inside,
    }
}

pub fn expand(m: &[u8], w: usize, h: usize, r: f64) -> Vec<u8> {
    let s = sides(m, w, h);
    let mut out = vec![0u8; w * h];
    for p in 0..out.len() {
        out[p] = if s.inside[p] == 1 || s.to_in[p] <= r { 255 } else { 0 };
    }
    out
}

pub fn contract(m: &[u8], w: usize, h: usize, r: f64) -> Vec<u8> {
    let s = sides(m, w, h);
    let mut out = vec![0u8; w * h];
    for p in 0..out.len() {
        out[p] = if s.inside[p] == 1 && s.to_out[p] > r { 255 } else { 0 };
    }
    out
}

/// `band`: the stroke's band along the edge. "inside", "outside", or the centre for anything else.
pub fn band(m: &[u8], w: usize, h: usize, width: f64, location: &str) -> Vec<u8> {
    let s = sides(m, w, h);
    let mut out = vec![0u8; w * h];
    let wd = js::max(1.0, width);
    for p in 0..out.len() {
        let on = s.inside[p] == 1;
        let hit = match location {
            "inside" => on && s.to_out[p] <= wd,
            "outside" => !on && s.to_in[p] <= wd,
            _ => {
                if on {
                    s.to_out[p] <= js::max(1.0, wd / 2.0)
                } else {
                    s.to_in[p] <= wd / 2.0
                }
            }
        };
        out[p] = if hit { 255 } else { 0 };
    }
    out
}

/// `boxPass` (select/ops.ts): one box pass of radius `b` along rows or columns, edges repeated, in Float64.
fn box_pass(src: &[f64], w: usize, h: usize, b: f64, horizontal: bool) -> Vec<f64> {
    let mut out = vec![0f64; w * h];
    let len = if horizontal { w } else { h };
    let lines = if horizontal { h } else { w };
    let inv = 1.0 / (2.0 * b + 1.0);
    let last = len as f64 - 1.0;
    let at = |line: f64, i: f64| -> f64 {
        if horizontal {
            line * w as f64 + i
        } else {
            i * w as f64 + line
        }
    };
    for line in 0..lines {
        let lf = line as f64;
        let mut sum = 0.0f64;
        let mut k = -b;
        while k <= b {
            sum += rd(src, at(lf, clamp(k, 0.0, last)));
            k += 1.0;
        }
        for i in 0..len {
            let fi = i as f64;
            out[at(lf, fi) as usize] = sum * inv;
            sum += rd(src, at(lf, clamp(fi + b + 1.0, 0.0, last))) - rd(src, at(lf, clamp(fi - b, 0.0, last)));
        }
    }
    out
}

/// `smooth`: a box average of radius max(1, round(r)) along both axes, majority of the neighbourhood.
pub fn smooth(m: &[u8], w: usize, h: usize, r: f64) -> Vec<u8> {
    let b = js::max(1.0, js::round(r));
    let mut f: Vec<f64> = m.iter().map(|&v| if v >= 128 { 1.0 } else { 0.0 }).collect();
    f = box_pass(&f, w, h, b, true);
    f = box_pass(&f, w, h, b, false);
    f.iter().map(|&v| if v >= 0.5 { 255 } else { 0 }).collect()
}

/// `feather`: three box passes (a Gaussian of sigma r/2) over the mask as fractions.
pub fn feather(m: &[u8], w: usize, h: usize, r: f64) -> Vec<u8> {
    if r <= 0.0 {
        return m.to_vec();
    }
    let mut f: Vec<f64> = m.iter().map(|&v| v as f64 / 255.0).collect();
    let b = js::max(1.0, js::round(((r * r + 1.0).sqrt() - 1.0) / 2.0));
    for _ in 0..3 {
        f = box_pass(&f, w, h, b, true);
        f = box_pass(&f, w, h, b, false);
    }
    f.iter().map(|&v| to255(v * 255.0)).collect()
}

/// `combine`: the new mask from `existing` and `shape` under `op` (a missing `existing` is empty).
pub fn combine(op: &str, existing: Option<&[u8]>, shape: &[u8]) -> Vec<u8> {
    if op == "new" {
        return shape.to_vec();
    }
    let Some(ex) = existing else {
        return if op == "subtract" { vec![0u8; shape.len()] } else { shape.to_vec() };
    };
    let mut out = vec![0u8; shape.len()];
    for p in 0..shape.len() {
        let a = ex[p] as f64;
        let b = shape[p] as f64;
        let v = if op == "add" {
            a + b - (a * b) / 255.0
        } else if op == "subtract" {
            (a * (255.0 - b)) / 255.0
        } else {
            (a * b) / 255.0
        };
        out[p] = to255(v);
    }
    out
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let w = num(input.at(1)) as usize;
    let h = num(input.at(2)) as usize;
    match own {
        1 => {
            let seed = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            Ok(Value::F64s(distance_to(w, h, seed)))
        }
        2 => Ok(Value::Bytes(expand(bytes_of(input.at(0))?, w, h, num(input.at(3))))),
        3 => Ok(Value::Bytes(contract(bytes_of(input.at(0))?, w, h, num(input.at(3))))),
        4 => {
            let location = input.at(4).as_str().unwrap_or("center").to_string();
            Ok(Value::Bytes(band(bytes_of(input.at(0))?, w, h, num(input.at(3)), &location)))
        }
        5 => Ok(Value::Bytes(band(bytes_of(input.at(0))?, w, h, num(input.at(3)), "center"))),
        6 => Ok(Value::Bytes(smooth(bytes_of(input.at(0))?, w, h, num(input.at(3))))),
        7 => Ok(Value::Bytes(feather(bytes_of(input.at(0))?, w, h, num(input.at(3))))),
        8 => {
            let op = input.at(0).as_str().unwrap_or("").to_string();
            let existing = match input.at(1) {
                Value::Bytes(b) => Some(b.as_slice()),
                _ => None,
            };
            let shape = bytes_of(input.at(2))?;
            Ok(Value::Bytes(combine(&op, existing, shape)))
        }
        _ => Err(format!("no operation {own} in select")),
    }
}
