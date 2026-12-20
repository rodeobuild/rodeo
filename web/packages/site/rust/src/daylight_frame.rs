//! The daylight study's frame (packages/site/src/studies/daylight.ts's daylightFrameTs), module 35, op 3501: each sampled
//! day's window of sun above each altitude, the chart's and the ring's band outlines, the noon, lower and upper lines of
//! the chart, and the year's day lengths with the longest and shortest. The sun's crossings come in as numbers (sunRows
//! stays in TypeScript); the labels, pens and words stay in TypeScript.
//!
//! Input: one Float64Array: [ring (1 or 0), size, n (days in the year), K (altitudes), then for each day: noon, shift (1 for
//! summer time), then for each altitude: code (0 up, 1 down, 2 a crossing), rise, set].
//! Output Float64Array: E (the sampled days + 2), maxLen, minLen, the n day lengths, then for the chart (not the ring): the
//! noon line, the lower and the upper lines (E points each, x y), then K band outlines of 2E points each.
//! js::min, js::max, js::cos and js::sin keep the values equal to the TypeScript's to the bit.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in daylight_frame")),
    }
}

/// clampH: an hour kept within the day.
fn clamp_h(h: f64) -> f64 {
    js::max(0.0, js::min(24.0, h))
}

/// The chart's plot: kit's plot(0, 0, size, size × 0.6, 0, n, 0, 24), one point.
fn chart_at(size: f64, n: f64, x: f64, h: f64) -> (f64, f64) {
    let hh = size * 0.6;
    (0.0 + ((x - 0.0) / (n - 0.0)) * (size - 0.0), 0.0 + ((h - 0.0) / (24.0 - 0.0)) * (hh - 0.0))
}

/// The ring's radius for an hour (ringRadius in TypeScript).
fn ring_radius(size: f64, h: f64) -> f64 {
    let r = size / 2.0;
    let r_in = 0.28 * r;
    r_in + (clamp_h(h) / 24.0) * (r - r_in)
}

/// The ring's angle for a day (ringAngle in TypeScript).
fn ring_angle(n: f64, x: f64) -> f64 {
    90.0 - (x / n) * 360.0
}

/// polar on the centre (0, 0): the ring's point for a day and an hour.
fn ring_at(size: f64, n: f64, x: f64, h: f64) -> (f64, f64) {
    let r = ring_radius(size, h);
    let t = (ring_angle(n, x) * std::f64::consts::PI) / 180.0;
    (0.0 + r * js::cos(t), 0.0 + r * js::sin(t))
}

#[derive(Clone, Copy)]
struct Window {
    lo: f64,
    hi: f64,
}

/// windowAt: the clock hours a day's sun is above an altitude (code 0 up, 1 down, 2 a crossing of rise and set).
fn window_at(code: f64, rise: f64, set: f64, noon: f64, shift: f64) -> Window {
    if code == 0.0 {
        return Window { lo: 0.0, hi: 24.0 };
    }
    if code == 1.0 {
        let n = clamp_h(noon + shift);
        return Window { lo: n, hi: n };
    }
    let a = clamp_h(rise + shift);
    let b = clamp_h(set + shift);
    Window { lo: js::min(a, b), hi: js::max(a, b) }
}

/// sampledDays: every second day from 0, and the last.
fn sampled_days(n: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < n {
        out.push(i);
        i += 2;
    }
    if out.last() != Some(&(n - 1)) {
        out.push(n - 1);
    }
    out
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the daylight input must be a Float64Array")),
    };
    if f.len() < 4 {
        return Err(to_typescript("the daylight input is too short"));
    }
    let ring = f[0] != 0.0;
    let size = f[1];
    let (nf, kf) = (f[2], f[3]);
    if !(nf >= 1.0 && nf.fract() == 0.0 && kf >= 1.0 && kf.fract() == 0.0) {
        return Err(to_typescript("the daylight input has no days or altitudes"));
    }
    let (n, k) = (nf as usize, kf as usize);
    let block = 2 + 3 * k;
    if f.len() != 4 + n * block {
        return Err(to_typescript("the daylight input is the wrong length"));
    }
    let last = k - 1;
    let day = |i: usize| 4 + i * block;
    let cross = |i: usize, j: usize| {
        let b = day(i) + 2 + 3 * j;
        (f[b], f[b + 1], f[b + 2])
    };
    let windows_of = |i: usize| -> Vec<Window> {
        let noon = f[day(i)];
        let shift = f[day(i) + 1];
        (0..k)
            .map(|j| {
                let (code, rise, set) = cross(i, j);
                window_at(code, rise, set, noon, shift)
            })
            .collect()
    };
    let noon_of = |i: usize| clamp_h(f[day(i)] + f[day(i) + 1]);

    // the sampled rows, with the year's two ends added at its first and last days' edges: (x, windows, noon)
    let days = sampled_days(n);
    let mut ext: Vec<(f64, Vec<Window>, f64)> = Vec::with_capacity(days.len() + 2);
    ext.push((0.0, windows_of(days[0]), noon_of(days[0])));
    for &i in &days {
        ext.push((i as f64 + 0.5, windows_of(i), noon_of(i)));
    }
    let lastd = days[days.len() - 1];
    ext.push((nf, windows_of(lastd), noon_of(lastd)));

    // the day lengths at the day altitude: 24 when the sun stays up, 0 when it stays down, else set less rise
    let lens: Vec<f64> = (0..n)
        .map(|i| {
            let (code, rise, set) = cross(i, last);
            if code == 0.0 {
                24.0
            } else if code == 1.0 {
                0.0
            } else {
                set - rise
            }
        })
        .collect();
    let max_len = js::max_of(&lens);
    let min_len = js::min_of(&lens);

    let at = |x: f64, h: f64| if ring { ring_at(size, nf, x, h) } else { chart_at(size, nf, x, h) };
    let e = ext.len();
    let mut out: Vec<f64> = Vec::with_capacity(3 + n + 2 * e * (k + 3));
    out.push(e as f64);
    out.push(max_len);
    out.push(min_len);
    out.extend_from_slice(&lens);
    if !ring {
        for line in 0..3 {
            for (x, w, noon) in &ext {
                let (px, py) = match line {
                    0 => at(*x, *noon),
                    1 => at(*x, w[last].lo),
                    _ => at(*x, w[last].hi),
                };
                out.push(px);
                out.push(py);
            }
        }
    }
    for kk in 0..k {
        for (x, w, _) in &ext {
            let (px, py) = at(*x, w[kk].lo);
            out.push(px);
            out.push(py);
        }
        for (x, w, _) in ext.iter().rev() {
            let (px, py) = at(*x, w[kk].hi);
            out.push(px);
            out.push(py);
        }
    }
    Ok(Value::F64s(out))
}
