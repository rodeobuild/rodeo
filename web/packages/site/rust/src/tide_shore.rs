//! The shore of the Tide Levels study (packages/site/src/studies/tideShore.ts's shoreFrameTs), module 42, op 4201: the
//! section's profile in metres (the land's edge at 0), its extent and scales, and the outlines of the two bands of water
//! and of the sea above mean sea level, on paper.
//!
//! Input: [kind (0 beach, 1 wall, 2 estuary), slope, crest setting (0 for automatic), size (paper mm across), MHWS, MHWN,
//! MSL, MLWN, MLWS (metres above chart datum)]. Output Float64Array: width, bottom, top, crest, wallX, across, up,
//! exaggeration; then the profile's count and its x, y pairs (metres); then the high band's count and x, y pairs (paper mm),
//! the neap band's, then the sea's. Not finite input is handed back to the TypeScript body.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in tide_shore")),
    }
}

type P = (f64, f64);

const EXAGGERATIONS: [f64; 4] = [2.0, 3.0, 5.0, 10.0];

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input
        .at(i)
        .as_f64()
        .filter(|x| x.is_finite())
        .ok_or_else(|| to_typescript("a tide shore input is not a finite number"))
}

/// crossing(profile, level): where the ground's line crosses a level, metres from the land's edge.
pub fn crossing(profile: &[P], level: f64) -> f64 {
    if level >= profile[0].1 {
        return profile[0].0;
    }
    for i in 0..profile.len() - 1 {
        let a = profile[i];
        let b = profile[i + 1];
        if a.1 >= level && b.1 < level {
            return a.0 + ((a.1 - level) / (a.1 - b.1)) * (b.0 - a.0);
        }
    }
    profile[profile.len() - 1].0
}

/// bandOf (paper) over the metres profile: the ground between two levels, out to the far edge.
fn band(profile: &[P], hi: f64, lo: f64, width: f64, sh: f64, sv: f64, bottom: f64) -> Vec<P> {
    let xh = crossing(profile, hi);
    let xl = crossing(profile, lo);
    let mut out: Vec<P> = vec![(xh, hi), (width, hi), (width, lo), (xl, lo)];
    let inner: Vec<P> = profile.iter().copied().filter(|p| p.0 > xh && p.0 < xl).collect();
    out.extend(inner.iter().rev().copied());
    out.into_iter().map(|(x, z)| (x * sh, (z - bottom) * sv)).collect()
}

/// seaOf (paper): the sea above a level, from its crossing out to the far edge and back along the ground.
fn sea(profile: &[P], level: f64, width: f64, sh: f64, sv: f64, bottom: f64) -> Vec<P> {
    let xm = crossing(profile, level);
    let mut out: Vec<P> = vec![(xm, level), (width, level)];
    let inner: Vec<P> = profile.iter().copied().filter(|p| p.0 > xm).collect();
    out.extend(inner.iter().rev().copied());
    out.into_iter().map(|(x, z)| (x * sh, (z - bottom) * sv)).collect()
}

fn frame(input: &Value) -> Result<Value, String> {
    let kind = number(input, 0)?;
    let slope = number(input, 1)?;
    let crest_set = number(input, 2)?;
    let size = number(input, 3)?;
    let mhws = number(input, 4)?;
    let mhwn = number(input, 5)?;
    let msl = number(input, 6)?;
    let mlwn = number(input, 7)?;
    let mlws = number(input, 8)?;

    // the automatic top of the shore: MHWS and 2.2 m, up to the next half metre
    let crest0 = js::max(if crest_set > 0.0 { crest_set } else { ((mhws + 2.2) * 2.0).ceil() / 2.0 }, msl + 0.5);
    let bottom = mlws - 1.5;
    let mut crest = crest0;
    let mut wall_x = 0.0;
    let width;
    let profile: Vec<P>;
    if kind == 1.0 {
        // flat ground, a wall face at 40% of the width down to a bed 1 m below MLWS, then a gently sloping bed
        width = 2.5 * (crest0 - bottom);
        wall_x = 0.4 * width;
        let bed = mlws - 1.0;
        profile = vec![(0.0, crest0), (wall_x, crest0), (wall_x, bed), (width, bottom)];
    } else if kind == 2.0 {
        // a bank, a short slope to a saltmarsh at MHWN + 0.3 m, a 0.4 m step to a mudflat, and a channel below MLWS
        width = 10.0 * (crest0 - bottom);
        let marsh = mhwn + 0.3;
        crest = js::max(crest0, marsh + 0.5);
        let w = width;
        profile = vec![
            (0.0, crest),
            (0.1 * w, crest),
            (0.25 * w, marsh),
            (0.6 * w, marsh),
            (0.6 * w, marsh - 0.4),
            (0.85 * w, mlws - 1.2),
            (w, bottom),
        ];
    } else {
        // flat ground at the crest for 15% of the width, then down at 1 in the slope past MLWS
        width = ((crest0 - bottom) * slope) / 0.85;
        profile = vec![(0.0, crest0), (0.15 * width, crest0), (width, bottom)];
    }
    let top = crest + 1.5;
    // one scale both ways, unless the section would be flatter than 1 in 4: then the height is exaggerated by a whole factor
    let ratio = (top - bottom) / width;
    let exaggeration = if ratio < 0.25 {
        EXAGGERATIONS.iter().copied().find(|e| ratio * e >= 0.25).unwrap_or(10.0)
    } else {
        1.0
    };
    let across = size / width;
    let up = across * exaggeration;

    let high = band(&profile, mhws, mlws, width, across, up, bottom);
    let neap = band(&profile, mhwn, mlwn, width, across, up, bottom);
    let sea_pts = sea(&profile, msl, width, across, up, bottom);

    let mut out: Vec<f64> = vec![width, bottom, top, crest, wall_x, across, up, exaggeration];
    out.push(profile.len() as f64);
    for &(x, z) in &profile {
        out.push(x);
        out.push(z);
    }
    for part in [&high, &neap, &sea_pts] {
        out.push(part.len() as f64);
        for &(x, y) in part.iter() {
            out.push(x);
            out.push(y);
        }
    }
    Ok(Value::F64s(out))
}
