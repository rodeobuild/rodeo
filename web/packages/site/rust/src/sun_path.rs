//! The Sun Path's own geometry (packages/site/src/studies/sunPath.ts's pathFrameTs), module 47, op 4701: every curve of the diagram
//! (the sun's track at each declination and solar hour, on the sky of radius R), the wash between the highest and lowest paths
//! (its outline round the horizon), the sky's grid (altitude rings, bearing spokes and ticks, the compass and degree anchors),
//! the anchors of the hour names, and the sun at the date and clock time. The sky of each pair is astro's solar sky
//! (rodeo_astro::astro::solar_sky); the projection's radial and the compass are sun_curves.rs's. The words, the pens and the
//! legend stay in the kind.
//!
//! Input: one Float64Array [projection (0 stereographic, 1 equidistant, 2 orthographic), R, north, latitude, minor (1 or 0),
//! hourLines (1 or 0), hourFirst (the index of the first hour curve), text, small, hasSun (1 or 0), sun altitude, sun azimuth,
//! nCurves, then for each curve: n, then n pairs (declination, solar hour)].
//! Output, in order:
//!   curves: for each curve, the point count then x y of each point above the horizon;
//!   wash: the point count (0 when the highest path has two points or fewer) then x y of each;
//!   rings: count, then for each altitude ring: altitude, radius, label x y (compass(R * radial(a), 0));
//!   spokes: count, then for each bearing: bearing, major (1 or 0), spoke on (1 or 0), spoke end x y, tick start x y, tick end x y;
//!   compass names: x y for N, E, S, W at the label radius;
//!   degree names: count, then bearing, x y for each degree name (30 to 330, not the quarters);
//!   hour names: for each of the 17 hours 4 to 20: the altitude, azimuth, and the anchor x y (zeros when hourLines is 0);
//!   sun: x y at the sun's altitude and azimuth.

use rodeo_astro::astro::solar_sky;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::sun_curves::{compass, radial};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in sun_path")),
    }
}

type P = (f64, f64);

/// The wash's arc: the points round the horizon from a to b the short way (sunPath's along).
fn along(r: f64, a: P, b: P) -> Vec<P> {
    let t0 = js::atan2(a.1, a.0);
    let mut dt = js::atan2(b.1, b.0) - t0;
    if dt > std::f64::consts::PI {
        dt -= 2.0 * std::f64::consts::PI;
    }
    if dt < -std::f64::consts::PI {
        dt += 2.0 * std::f64::consts::PI;
    }
    let n = js::max(1.0, (dt.abs() / 0.06).ceil());
    let count = n as usize;
    (0..count.saturating_sub(1))
        .map(|i| {
            let t = t0 + (dt * (i as f64 + 1.0)) / n;
            (r * js::cos(t), r * js::sin(t))
        })
        .collect()
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the sun path input must be a Float64Array")),
    };
    let mut out: Vec<f64> = Vec::new();
    frame_into(f, &mut out)?;
    Ok(Value::F64s(out))
}

/// The fast lane (lib.rs `fast`, op 4701): the same answer as `frame`, written into the caller's `out`.
pub fn fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    frame_into(input, out).is_ok()
}

/// The sun's place at a declination and solar hour for a latitude: (altitude, azimuth), as astro's solarSky gives them. Each
/// is a pure function of its three numbers, so a place made once is kept (SKY_MEMO, direct-mapped by the bits of the three):
/// a redraw of the same diagram answers without the sky maths' engine trig.
pub(crate) fn sky_of(dec: f64, hour: f64, lat: f64) -> (f64, f64) {
    let key = [dec.to_bits(), hour.to_bits(), lat.to_bits()];
    let mut h = key[0] ^ key[1].rotate_left(21) ^ key[2].rotate_left(42);
    h = (h ^ (h >> 31)).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let slot = (h >> 52) as usize;
    let hit = SKY_MEMO.with(|m| m.borrow().get(slot).copied().flatten().and_then(|e| (e.0 == key).then_some((e.1, e.2))));
    if let Some(v) = hit {
        return v;
    }
    let s = solar_sky(dec, hour, lat);
    let v = (s.altitude, s.azimuth);
    SKY_MEMO.with(|m| {
        let mut m = m.borrow_mut();
        if m.is_empty() {
            m.resize(SKY_SLOTS, None);
        }
        m[slot] = Some((key, v.0, v.1));
    });
    v
}

/// The sky memo's slots: each holds one place (its three numbers' bits and the answer), or nothing until it is first used.
const SKY_SLOTS: usize = 4096;

thread_local! {
    static SKY_MEMO: std::cell::RefCell<Vec<Option<([u64; 3], f64, f64)>>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn frame_into(f: &[f64], out: &mut Vec<f64>) -> Result<(), String> {
    if f.len() < 13 {
        return Err(to_typescript("the sun path input is too short"));
    }
    let projection = f[0];
    let r = f[1];
    let north = f[2];
    let lat = f[3];
    let minor = f[4] != 0.0;
    let hour_lines = f[5] != 0.0;
    let hour_first = f[6] as usize;
    let text = f[7];
    let small = f[8];
    let has_sun = f[9] != 0.0;
    let (sun_alt, sun_az) = (f[10], f[11]);
    let n_curves = f[12] as usize;

    // the curves: each pair's sun, kept with its altitude and azimuth for the hour names
    let mut curves: Vec<Vec<P>> = Vec::with_capacity(n_curves);
    // each curve's first sky place (the hour names read only that one)
    let mut sky_first: Vec<Option<(f64, f64)>> = Vec::with_capacity(n_curves);
    let mut at = 13usize;
    for _ in 0..n_curves {
        let n = *f.get(at).ok_or_else(|| to_typescript("the sun path input is cut short"))? as usize;
        at += 1;
        let mut pts: Vec<P> = Vec::with_capacity(n);
        let mut first: Option<(f64, f64)> = None;
        for _ in 0..n {
            let (dec, hour) = match (f.get(at), f.get(at + 1)) {
                (Some(&d), Some(&h)) => (d, h),
                _ => return Err(to_typescript("the sun path input is cut short")),
            };
            at += 2;
            let (alt, az) = sky_of(dec, hour, lat);
            if first.is_none() {
                first = Some((alt, az));
            }
            if alt >= 0.0 {
                pts.push(compass(r * radial(projection, alt), az, north));
            }
        }
        curves.push(pts);
        sky_first.push(first);
    }

    out.clear();
    for c in &curves {
        out.push(c.len() as f64);
        for &(x, y) in c {
            out.push(x);
            out.push(y);
        }
    }

    // the wash between the highest and lowest paths: the outline round the horizon
    let none: Vec<P> = Vec::new();
    let hi: &[P] = curves.first().unwrap_or(&none);
    let lo: &[P] = curves.get(1).unwrap_or(&none);
    if hi.len() > 2 {
        let mut outline: Vec<P> = Vec::with_capacity(hi.len() + lo.len() + 16);
        if lo.len() > 2 {
            outline.extend_from_slice(hi);
            outline.extend(along(r, hi[hi.len() - 1], lo[lo.len() - 1]));
            outline.extend(lo.iter().rev().copied());
            outline.extend(along(r, lo[0], hi[0]));
        } else {
            outline.extend_from_slice(hi);
        }
        out.push(outline.len() as f64);
        for (x, y) in outline {
            out.push(x);
            out.push(y);
        }
    } else {
        out.push(0.0);
    }

    // the altitude rings: 10 to 80 degrees, the minor ones only when the minor look asks for them
    let rings: Vec<i64> = (10..90).step_by(10).filter(|a| a % 30 == 0 || minor).collect();
    out.push(rings.len() as f64);
    for &a in &rings {
        let rad = r * radial(projection, a as f64);
        let (lx, ly) = compass(rad, 0.0, north);
        out.extend_from_slice(&[a as f64, rad, lx, ly]);
    }

    // the bearing spokes and their ticks, every 45 degrees (every 10 in the minor look)
    let step = if minor { 10 } else { 45 };
    let bearings: Vec<i64> = (0..360).step_by(step).collect();
    out.push(bearings.len() as f64);
    for &b in &bearings {
        let major = b % 90 == 0;
        let spoke = b % 30 == 0 || b % 45 == 0;
        let (ex, ey) = compass(r, b as f64, north);
        let (t0x, t0y) = compass(r, b as f64, north);
        let (t1x, t1y) = compass(r + if major { 2.0 } else { 1.2 }, b as f64, north);
        out.extend_from_slice(&[b as f64, if major { 1.0 } else { 0.0 }, if spoke { 1.0 } else { 0.0 }, ex, ey, t0x, t0y, t1x, t1y]);
    }

    // the compass names N, E, S, W at R + 2.6 + text * 0.7
    for b in [0.0, 90.0, 180.0, 270.0] {
        let (x, y) = compass(r + 2.6 + text * 0.7, b, north);
        out.extend_from_slice(&[x, y]);
    }
    // the degree names: 30 to 330, not the quarters, at R + 2.2 + small * 0.8
    let degrees: Vec<i64> = (30..360).step_by(30).filter(|b| b % 90 != 0).collect();
    out.push(degrees.len() as f64);
    for &b in &degrees {
        let (x, y) = compass(r + 2.2 + small * 0.8, b as f64, north);
        out.extend_from_slice(&[b as f64, x, y]);
    }

    // the hour names: each hour's name at the high end of its line, pushed out from the centre by 1.3 small
    for h in 4..=20usize {
        let k = h - 4;
        let idx = hour_first + 17 + k;
        let (alt, az) = match (hour_lines, sky_first.get(idx).copied().flatten()) {
            (true, Some((a, z))) => (a, z),
            _ => (0.0, 0.0),
        };
        let p = at_point(r, projection, north, alt, az);
        let d = js::hypot2(p.0, p.1);
        let d = if d == 0.0 { 1.0 } else { d };
        let anchor = (p.0 - (p.0 / d) * small * 1.3, p.1 - (p.1 / d) * small * 1.3);
        if hour_lines {
            out.extend_from_slice(&[alt, az, anchor.0, anchor.1]);
        } else {
            out.extend_from_slice(&[0.0, 0.0, 0.0, 0.0]);
        }
    }

    // the sun at the date and clock time
    let sp = if has_sun { at_point(r, projection, north, sun_alt, sun_az) } else { (0.0, 0.0) };
    out.extend_from_slice(&[sp.0, sp.1]);
    Ok(())
}

/// The point of a sky position on the chart: the compass of the altitude's radial (sunPath's at).
fn at_point(r: f64, projection: f64, north: f64, altitude: f64, azimuth: f64) -> P {
    compass(r * radial(projection, altitude), azimuth, north)
}
