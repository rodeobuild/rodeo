//! The Sun Chart's own geometry (packages/site/src/studies/sunChart.ts's chartFrameTs), module 46, op 4601: each sun track (the
//! sun's altitude and bearing at a list of declinations and solar hours) put on the chart, cut into runs where it passes the
//! chart's sides; the highest point of each track (where an hour is named); and the skyline's outline (its polygon, filled from
//! the horizon). The sky of each point is astro's solar sky (rodeo_astro::astro::solar_sky). The axes, the words, the sun at a
//! clock time and the legend stay in the kind.
//!
//! Input: one Float64Array [latitude, width, height, nTracks, then per track: n, then n pairs (declination, solar hour),
//! then nBlocks, then nBlocks pairs (bearing, altitude) of the skyline (sorted by bearing; 0 when there is no skyline)].
//! Output: per track: top flag (1 or 0), top altitude, top x, top y, run count, then per run: point count and x y of each
//! point; then the skyline: point count (0 when none), then x y of each point (the polygon's closing corners included).
//! Chart x is p.x of the bearing across the chart, chart y is p.y of the altitude, as kit.ts's plot gives them.

use rodeo_astro::astro::{rev, solar_sky, wrap180};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in sun_chart")),
    }
}

/// acrossRange: the bearings across the chart, 0 to 360 in the north and -180 to 180 in the south.
fn across_range(latitude: f64) -> (f64, f64) {
    if latitude >= 0.0 {
        (0.0, 360.0)
    } else {
        (-180.0, 180.0)
    }
}

/// acrossAt: where a bearing falls across the chart.
fn across_at(azimuth: f64, latitude: f64) -> f64 {
    if latitude >= 0.0 {
        rev(azimuth)
    } else {
        wrap180(azimuth)
    }
}

/// skylineAt: the altitude of a skyline at a bearing, straight lines between its points in bearing order, 0 outside the ends.
fn skyline_at(bearing: f64, blocks: &[(f64, f64)]) -> f64 {
    if blocks.is_empty() {
        return 0.0;
    }
    let b = rev(bearing);
    if b < blocks[0].0 || b > blocks[blocks.len() - 1].0 {
        return 0.0;
    }
    for i in 0..blocks.len() - 1 {
        let a = blocks[i];
        let c = blocks[i + 1];
        if b >= a.0 && b <= c.0 {
            let t = if c.0 == a.0 { 0.0 } else { (b - a.0) / (c.0 - a.0) };
            return a.1 + (c.1 - a.1) * t;
        }
    }
    blocks[blocks.len() - 1].1
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the sun chart input must be a Float64Array")),
    };
    let mut out: Vec<f64> = Vec::new();
    frame_into(f, &mut out)?;
    Ok(Value::F64s(out))
}

/// The fast lane (lib.rs `fast`, op 4601): the same answer as `frame`, written into the caller's `out`.
pub fn fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    frame_into(input, out).is_ok()
}

fn frame_into(f: &[f64], out: &mut Vec<f64>) -> Result<(), String> {
    if f.len() < 5 {
        return Err(to_typescript("the sun chart input is too short"));
    }
    let lat = f[0];
    let (w, h) = (f[1], f[2]);
    let n_tracks = f[3] as usize;
    let (min, max) = across_range(lat);
    // plot(0, 0, w, h, min, max, 0, 90): x and y as kit.ts's plot gives them
    let px = |v: f64| 0.0 + ((v - min) / (max - min)) * (w - 0.0);
    let py = |v: f64| 0.0 + ((v - 0.0) / (90.0 - 0.0)) * (h - 0.0);
    let jump = (max - min) / 2.0;

    let mut at = 4usize;
    out.clear();
    for _ in 0..n_tracks {
        let n = *f.get(at).ok_or_else(|| to_typescript("the sun chart input is cut short"))? as usize;
        at += 1;
        // the track: the sky at each (declination, hour) with the sun up
        let mut track: Vec<(f64, f64)> = Vec::new();
        for _ in 0..n {
            let (dec, hour) = match (f.get(at), f.get(at + 1)) {
                (Some(&d), Some(&hr)) => (d, hr),
                _ => return Err(to_typescript("the sun chart input is cut short")),
            };
            at += 2;
            let (alt, az) = crate::sun_path::sky_of(dec, hour, lat);
            if alt >= 0.0 {
                track.push((alt, az));
            }
        }
        // the highest point (the first of equal altitude), where an hour is named
        let mut top: Option<(f64, f64)> = None;
        for &(alt, az) in &track {
            match top {
                Some((ta, _)) if !(alt > ta) => {}
                _ => top = Some((alt, az)),
            }
        }
        match top {
            Some((alt, az)) => {
                out.extend_from_slice(&[1.0, alt, px(across_at(az, lat)), py(alt)]);
            }
            None => out.extend_from_slice(&[0.0, 0.0, 0.0, 0.0]),
        }
        // runsOf: cut where the bearing jumps across the chart, and keep the runs of two points or more
        let mut runs: Vec<Vec<(f64, f64)>> = Vec::new();
        let mut run: Vec<(f64, f64)> = Vec::new();
        let mut last: Option<f64> = None;
        for &(alt, az) in &track {
            let x = across_at(az, lat);
            if let Some(l) = last {
                if (x - l).abs() > jump {
                    if run.len() > 1 {
                        runs.push(std::mem::take(&mut run));
                    }
                    run.clear();
                }
            }
            run.push((px(x), py(alt)));
            last = Some(x);
        }
        if run.len() > 1 {
            runs.push(run);
        }
        out.push(runs.len() as f64);
        for r in &runs {
            out.push(r.len() as f64);
            for &(x, y) in r {
                out.push(x);
                out.push(y);
            }
        }
    }

    // the skyline: its bearings' samples across the chart, every 2 degrees and at each given bearing, filled from the horizon
    let n_blocks = f.get(at).copied().unwrap_or(0.0) as usize;
    at += 1;
    if n_blocks < 2 {
        out.push(0.0);
        return Ok(());
    }
    let mut blocks: Vec<(f64, f64)> = Vec::with_capacity(n_blocks);
    for _ in 0..n_blocks {
        match (f.get(at), f.get(at + 1)) {
            (Some(&b), Some(&a)) => blocks.push((b, a)),
            _ => return Err(to_typescript("the sun chart skyline is cut short")),
        }
        at += 2;
    }
    let mut xs: Vec<f64> = Vec::new();
    let steps = ((max - min) / 2.0).floor() as usize;
    for k in 0..=steps {
        xs.push(min + 2.0 * k as f64);
    }
    xs.push(max);
    for b in &blocks {
        xs.push(across_at(b.0, lat));
    }
    xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    xs.dedup_by(|a, b| *a == *b);
    let mut poly: Vec<(f64, f64)> = Vec::with_capacity(xs.len() + 2);
    poly.push((px(xs[0]), 0.0));
    for &x in &xs {
        let bearing = if lat >= 0.0 { x } else { rev(x) };
        poly.push((px(x), py(skyline_at(bearing, &blocks))));
    }
    poly.push((px(xs[xs.len() - 1]), 0.0));
    out.push(poly.len() as f64);
    for (x, y) in poly {
        out.push(x);
        out.push(y);
    }
    Ok(())
}
