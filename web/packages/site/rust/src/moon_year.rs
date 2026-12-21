//! The Moon Year's own geometry (packages/site/src/studies/moonYear.ts's yearFrameTs), module 49, op 4901: the sun's noon curve on
//! the upper chart and its wash's curve, the full moons' tops on the upper chart, the marked date's line, the distance curve on
//! the lower chart with its apsides, the full moons on it and the supermoons' anchors, the new moons' places along the base, and
//! the month names' anchors. Each x is the year's day on the upper chart's width (plot's x, with the day as the value), each y the
//! altitude on the upper chart's height, or the distance on the lower chart's. The astro values (the sun's noon altitudes, the full
//! moons, the distances and the apsides) come in as numbers; the label placement (which needs text widths), the axes, the
//! discs, the legend and the words stay in the kind.
//!
//! Input: one Float64Array [W, H, lowTop, lowBottom, start (ms), end (ms), days, mark (ms of the marked date at noon), distance
//! (1 or 0), small, nSun, (ms, altitude) pairs, nFull, (ms, altitude, km) triples, nDist, (ms, km) pairs, nAps, (ms, km) pairs,
//! nNew, ms of each new moon, then the 13 month starts (ms)].
//! Output, in order: the sun's curve (count, then x y each); the full moons' tops on the upper chart (count, then x y each); the
//! marked date's x; the distance curve (count, then x y each; 0 when the distance is off); the apsides (count, then x y each);
//! the full moons on the lower chart (count, then x, y, the supermoon flag (1 or 0) and the name's anchor y, each); the new moons' x (count, then x each);
//! the month names' anchors x (twelve).
//! The fast lane (`fast`, same op) answers the same numbers into the caller's out, read in place with no Value made.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

const DAY_MS: f64 = 86_400_000.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in moon_year")),
    }
}

struct Geo {
    w: f64,
    h: f64,
    start: f64,
    days: f64,
    low_top: f64,
    low_bottom: f64,
}

impl Geo {
    /// plot(0, 0, W, H, 0, days, 0, 90).x of an instant: the day of the year over its days, times the width
    fn x(&self, ms: f64) -> f64 {
        let d = (ms - self.start) / DAY_MS;
        0.0 + ((d - 0.0) / (self.days - 0.0)) * (self.w - 0.0)
    }
    /// plot(0, 0, W, H, 0, days, 0, 90).y of an altitude
    fn up_y(&self, altitude: f64) -> f64 {
        0.0 + ((altitude - 0.0) / (90.0 - 0.0)) * (self.h - 0.0)
    }
    /// plot(0, lowBottom, W, lowTop, 0, days, 355000, 408000).y of a distance in km
    fn low_y(&self, km: f64) -> f64 {
        self.low_bottom + ((km - 355_000.0) / (408_000.0 - 355_000.0)) * (self.low_top - self.low_bottom)
    }
}

/// The input's numbers, read in order: each take is a run of values (a count's own value is taken as one).
struct Cursor<'a> {
    f: &'a [f64],
    at: usize,
}

impl<'a> Cursor<'a> {
    fn take(&mut self, n: usize, width: usize) -> Result<&'a [f64], String> {
        let end_at = self.at + n * width;
        if end_at > self.f.len() {
            return Err(to_typescript("the moon year input is cut short"));
        }
        let v = &self.f[self.at..end_at];
        self.at = end_at;
        Ok(v)
    }

    /// Reads a count (a whole number, or the input is wrong).
    fn count(&mut self) -> Result<usize, String> {
        let n = self.take(1, 1)?[0];
        if !(n >= 0.0 && n.fract() == 0.0) {
            return Err(to_typescript("a moon year count is not a whole number"));
        }
        Ok(n as usize)
    }
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the moon year input must be a Float64Array")),
    };
    let mut out: Vec<f64> = Vec::new();
    frame_into(f, &mut out)?;
    Ok(Value::F64s(out))
}

/// The fast lane (lib.rs `fast`, op 4901): the same answer as `frame`, written into `out` (the caller's, kept between calls).
pub fn fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    frame_into(input, out).is_ok()
}

fn frame_into(f: &[f64], out: &mut Vec<f64>) -> Result<(), String> {
    if f.len() < 11 {
        return Err(to_typescript("the moon year input is too short"));
    }
    let geo = Geo { w: f[0], h: f[1], low_top: f[2], low_bottom: f[3], start: f[4], days: f[6] };
    let mark = f[7];
    let distance = f[8] != 0.0;
    let small = f[9];
    let mut cur = Cursor { f, at: 10 };

    let n_sun = cur.count()?;
    let sun = cur.take(n_sun, 2)?;
    let n_full = cur.count()?;
    let full = cur.take(n_full, 3)?;
    let n_dist = cur.count()?;
    let dist = cur.take(n_dist, 2)?;
    let n_aps = cur.count()?;
    let aps = cur.take(n_aps, 2)?;
    let n_new = cur.count()?;
    let new_ms = cur.take(n_new, 1)?;
    let months = cur.take(13, 1)?;

    out.clear();
    // the sun's curve: the first and last samples at the chart's edges, the others by their day
    out.push(n_sun as f64);
    for (i, pair) in sun.chunks_exact(2).enumerate() {
        let (ms, alt) = (pair[0], pair[1]);
        let last = n_sun - 1;
        let x = if i == 0 {
            0.0
        } else if i == last {
            geo.w
        } else {
            ((ms - geo.start) / DAY_MS / geo.days) * geo.w
        };
        out.push(x);
        out.push((alt / 90.0) * geo.h);
    }
    // the full moons' tops on the upper chart
    out.push(n_full as f64);
    for t in full.chunks_exact(3) {
        out.push(geo.x(t[0]));
        out.push(geo.up_y(t[1]));
    }
    // the marked date's x
    out.push(geo.x(mark));
    // the distance curve (none when the lower chart is off)
    if distance {
        out.push(n_dist as f64);
        for p in dist.chunks_exact(2) {
            out.push(geo.x(p[0]));
            out.push(geo.low_y(p[1]));
        }
    } else {
        out.push(0.0);
    }
    // the apsides on the lower chart
    out.push(n_aps as f64);
    for p in aps.chunks_exact(2) {
        out.push(geo.x(p[0]));
        out.push(geo.low_y(p[1]));
    }
    // the full moons on the lower chart, with the supermoons (under 361,000 km) and their anchors
    out.push(n_full as f64);
    for t in full.chunks_exact(3) {
        let (x, y) = (geo.x(t[0]), geo.low_y(t[2]));
        let super_moon = t[2] < 361_000.0;
        out.push(x);
        out.push(y);
        out.push(if super_moon { 1.0 } else { 0.0 });
        // the supermoon's name sits under its ring (0.02 W below the disc, then the small size's half)
        out.push(y + 0.02 * geo.w + small * 0.5);
    }
    // the new moons' x along the base
    out.push(n_new as f64);
    for &ms in new_ms {
        out.push(geo.x(ms));
    }
    // the month names' anchors: the middle of each month
    for m in 0..12 {
        let mid = (months[m] + months[m + 1]) / 2.0;
        out.push(geo.x(mid));
    }
    Ok(())
}
