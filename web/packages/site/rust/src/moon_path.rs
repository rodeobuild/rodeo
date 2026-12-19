//! The Moon Path's nights and tracks (packages/site/src/moonTrack.ts's moonNightTs, sweepTs and sunTrackTs, and the hour
//! sky of moonPath.ts), module 26. The sky maths is astro's own (rodeo_astro::astro's moon_sky, sun_sky, moon_passage),
//! the same values the astro module gives to the bit.
//!
//! Op 2601, nights: input [latitude, longitude, noons (Float64Array)]. Output Float64Array, night after night: the
//! transit instant, its altitude, its azimuth, its dark flag (1 or 0), the number of runs, then each run as rise (1 or
//! 0), set (1 or 0), its point count and its points as (ms, altitude, azimuth, dark) each.
//! Op 2602, the sun's track: input [latitude, longitude, from, to]. Output the runs as above, dark always 0.
//! Op 2603, the moon's sky at instants: input [latitude, longitude, instants (Float64Array)]. Output (moon altitude,
//! moon azimuth, sun altitude) for each instant, instant after instant.

use rodeo_astro::astro::{moon_passage, moon_sky, sun_sky, SkyPlace};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

const DAY_MS: f64 = 86_400_000.0;
/// the track is sampled every ten minutes; each crossing of the horizon is found to the second
const STEP_MS: f64 = 600_000.0;
/// the sun this far below the horizon, or further, makes the sky dark
const DARK_BELOW: f64 = -6.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => nights(input),
        2 => sun_track(input),
        3 => moon_sky_many(input),
        _ => Err(format!("no operation {own} in moon_path")),
    }
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a moon path input is not a number"))
}

fn list(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err(to_typescript("the instants must be a Float64Array")),
    }
}

/// One sample of a track, as moonTrack.ts's TrackPoint.
#[derive(Clone, Copy)]
struct Point {
    ms: f64,
    altitude: f64,
    azimuth: f64,
    dark: bool,
}

/// One stretch of a track above the horizon, as moonTrack.ts's TrackRun.
struct Run {
    points: Vec<Point>,
    rise: bool,
    set: bool,
}

/// The instant between `a` and `b` where the altitude crosses the horizon, found by 30 halvings (moonTrack.ts's crossing).
fn crossing(sky: &dyn Fn(f64) -> SkyPlace, a: f64, b: f64) -> f64 {
    let below = sky(a).altitude < 0.0;
    let mut lo = a;
    let mut hi = b;
    for _ in 0..30 {
        let m = (lo + hi) / 2.0;
        if (sky(m).altitude < 0.0) == below {
            lo = m;
        } else {
            hi = m;
        }
    }
    (lo + hi) / 2.0
}

/// The runs of a body above the horizon from `from` to `to` (moonTrack.ts's sweepTs), sampled ten minutes at a time.
fn sweep(sky: &dyn Fn(f64) -> SkyPlace, dark: &dyn Fn(f64) -> bool, from: f64, to: f64) -> Vec<Run> {
    let at = |ms: f64| {
        let s = sky(ms);
        Point { ms, altitude: s.altitude, azimuth: s.azimuth, dark: dark(ms) }
    };
    let mut runs: Vec<Run> = Vec::new();
    let mut run: Option<Vec<Point>> = if sky(from).altitude >= 0.0 { Some(vec![at(from)]) } else { None };
    let mut rise = false;
    let mut up = run.is_some();
    let mut t0 = from;
    while t0 < to {
        let t1 = js::min(to, t0 + STEP_MS);
        let up_now = sky(t1).altitude >= 0.0;
        if up_now != up {
            let tc = crossing(sky, t0, t1);
            if up_now {
                run = Some(vec![at(tc)]);
                rise = true;
            } else if let Some(mut points) = run.take() {
                points.push(at(tc));
                runs.push(Run { points, rise, set: true });
                rise = false;
            }
        }
        if up_now {
            if let Some(points) = run.as_mut() {
                points.push(at(t1));
            }
        }
        up = up_now;
        t0 = t1;
    }
    if let Some(points) = run {
        runs.push(Run { points, rise, set: false });
    }
    runs
}

/// The runs written as the output's numbers: the count, then each run's rise, set, point count and points.
fn push_runs(out: &mut Vec<f64>, runs: &[Run]) {
    out.push(runs.len() as f64);
    for r in runs {
        out.push(if r.rise { 1.0 } else { 0.0 });
        out.push(if r.set { 1.0 } else { 0.0 });
        out.push(r.points.len() as f64);
        for p in &r.points {
            out.push(p.ms);
            out.push(p.altitude);
            out.push(p.azimuth);
            out.push(if p.dark { 1.0 } else { 0.0 });
        }
    }
}

fn nights(input: &Value) -> Result<Value, String> {
    let latitude = number(input, 0)?;
    let longitude = number(input, 1)?;
    let noons = list(input, 2)?;
    let mut out: Vec<f64> = Vec::new();
    for &noon in noons {
        let pass = moon_passage(noon, latitude, longitude, 24.0);
        let runs = sweep(
            &|ms| moon_sky(ms, latitude, longitude),
            &|ms| sun_sky(ms, latitude, longitude).altitude < DARK_BELOW,
            noon,
            noon + DAY_MS,
        );
        let at = pass.transit;
        out.push(at);
        out.push(pass.transit_altitude);
        out.push(moon_sky(at, latitude, longitude).azimuth);
        out.push(if sun_sky(at, latitude, longitude).altitude < DARK_BELOW { 1.0 } else { 0.0 });
        push_runs(&mut out, &runs);
    }
    Ok(Value::F64s(out))
}

fn sun_track(input: &Value) -> Result<Value, String> {
    let latitude = number(input, 0)?;
    let longitude = number(input, 1)?;
    let from = number(input, 2)?;
    let to = number(input, 3)?;
    let runs = sweep(&|ms| sun_sky(ms, latitude, longitude), &|_| false, from, to);
    let mut out: Vec<f64> = Vec::new();
    push_runs(&mut out, &runs);
    Ok(Value::F64s(out))
}

fn moon_sky_many(input: &Value) -> Result<Value, String> {
    let latitude = number(input, 0)?;
    let longitude = number(input, 1)?;
    let instants = list(input, 2)?;
    let mut out: Vec<f64> = Vec::with_capacity(3 * instants.len());
    for &ms in instants {
        let m = moon_sky(ms, latitude, longitude);
        out.push(m.altitude);
        out.push(m.azimuth);
        out.push(sun_sky(ms, latitude, longitude).altitude);
    }
    Ok(Value::F64s(out))
}
