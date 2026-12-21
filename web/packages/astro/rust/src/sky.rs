//! ../../src/sky.ts in Rust, step for step (module 5: ops 501 and 502). The same numbers to the bit: the operations in the
//! same order, Math's functions through js:: (the engine's own), and each texel stored as a float32 the way a Float32Array
//! stores it.
//!
//!  501 skyPixels(width, kind, intensity, turbidity, dirX, dirY, dirZ, altitude, up, colR, colG, colB, sunLight,
//!                zenR, zenG, zenB, horR, horG, horB, grR, grG, grB)  -> F32s (width × rows × 4)
//!      kind is 0 physical, 1 gradient, 2 color, 3 studio (sky.ts's skyKindCode); up is 1 or 0.
//!  502 skyWithSunPixels(sky, width, height, dirX, dirY, dirZ, up, colR, colG, colB, irradiance, radius) -> F32s
//!
//! A value that is not a number where a number is read is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;
type Rgb = [f64; 3];

const DEG: f64 = std::f64::consts::PI / 180.0;
const DUSK: f64 = 6.0;
const BLEND: f64 = 3.0;
const PHYSICAL_SCALE: f64 = 0.28;
const TWILIGHT: Rgb = [0.012, 0.016, 0.028];
const TOTAL_RAYLEIGH: Rgb = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST: Rgb = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
const CUTOFF: f64 = 1.6110731556870734;
const STEEPNESS: f64 = 1.5;
const SUN_STRENGTH: f64 = 1000.0;
const MIE_COEFFICIENT: f64 = 0.005;
const MIE_G: f64 = 0.8;
const RAYLEIGH_LENGTH: f64 = 8400.0;
const MIE_LENGTH: f64 = 1250.0;
const NIGHT: Rgb = [0.0, 0.0003, 0.00075];
const STUDIO_GREY: f64 = 0.6;
const STUDIO_FLOOR: f64 = 0.15;
const STUDIO_BOX: f64 = 7.0;

fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

fn rgb(input: &Value, i: usize) -> R<Rgb> {
    Ok([num(input, i)?, num(input, i + 1)?, num(input, i + 2)?])
}

fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    js::min(hi, js::max(lo, x))
}

fn smoothstep(t: f64) -> f64 {
    let x = clamp(t, 0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// directionAt(azimuth, elevation): the unit direction, degrees.
fn direction_at(azimuth: f64, elevation: f64) -> [f64; 3] {
    let phi = azimuth * DEG;
    let theta = elevation * DEG;
    [js::cos(theta) * js::cos(phi), js::sin(theta), js::cos(theta) * js::sin(phi)]
}

fn soft_box(cos_angle: f64, box_inner: f64, box_outer: f64) -> f64 {
    let t = clamp((cos_angle - box_outer) / (box_inner - box_outer), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Sky.js's constants for one sun and haze.
struct Preetham {
    sun: [f64; 3],
    sun_e: f64,
    beta_r: Rgb,
    beta_m: Rgb,
    low_sun: f64,
    curve: f64,
}

fn sun_intensity(cos_zenith: f64) -> f64 {
    let angle = js::acos(clamp(cos_zenith, -1.0, 1.0));
    SUN_STRENGTH * js::max(0.0, 1.0 - js::exp(-((CUTOFF - angle) / STEEPNESS)))
}

fn preetham(turbidity: f64, sun: [f64; 3]) -> Preetham {
    let haze = clamp((turbidity - 2.0) / 8.0, 0.0, 1.0);
    let rayleigh = 1.5 - 0.5 * haze;
    let fade = 1.0 - clamp(1.0 - js::exp(sun[1]), 0.0, 1.0);
    let rayleigh_now = rayleigh - (1.0 - fade);
    let mie = 0.434 * 0.2 * turbidity * 1e-17 * MIE_COEFFICIENT;
    Preetham {
        sun,
        sun_e: sun_intensity(sun[1]),
        beta_r: [TOTAL_RAYLEIGH[0] * rayleigh_now, TOTAL_RAYLEIGH[1] * rayleigh_now, TOTAL_RAYLEIGH[2] * rayleigh_now],
        beta_m: [MIE_CONST[0] * mie, MIE_CONST[1] * mie, MIE_CONST[2] * mie],
        low_sun: clamp(js::pow(1.0 - sun[1], 5.0), 0.0, 1.0),
        curve: 1.0 / (1.2 + 1.2 * fade),
    }
}

/// The per-channel extinction `fex` of the sky at height y. It depends on y alone, so a row of texels (one theta, where
/// y is the same for every column) takes its acos, pow and exps once: the same operations in the same order as the
/// per-texel form, so the same bits.
fn extinction(m: &Preetham, day: f64, y: f64) -> Rgb {
    if !(day > 0.0) {
        return [0.0; 3];
    }
    let cos_zenith = js::max(0.0, y);
    let air = 1.0 / (cos_zenith + 0.15 * js::pow(93.885 - js::acos(cos_zenith) / DEG, -1.253));
    let mut fex = [0.0; 3];
    for c in 0..3 {
        fex[c] = js::exp(-(m.beta_r[c] * RAYLEIGH_LENGTH + m.beta_m[c] * MIE_LENGTH) * air);
    }
    fex
}

/// Sky.js's sky (linear RGB, without the sun disc) in direction (x, y, z), y >= 0, with the extinction `fex` of its height.
fn radiance(m: &Preetham, fex: &Rgb, x: f64, y: f64, z: f64) -> Rgb {
    let cos_sun = x * m.sun[0] + y * m.sun[1] + z * m.sun[2];
    let rayleigh_phase = (3.0 / (16.0 * std::f64::consts::PI)) * (1.0 + js::pow(0.5 * cos_sun + 0.5, 2.0));
    let g2 = MIE_G * MIE_G;
    let mie_phase = (1.0 - g2) / (4.0 * std::f64::consts::PI * js::pow(1.0 - 2.0 * MIE_G * cos_sun + g2, 1.5));
    let mut out = [0.0; 3];
    for c in 0..3 {
        let beta_r = m.beta_r[c];
        let beta_m = m.beta_m[c];
        let f = fex[c];
        let s = (m.sun_e * (beta_r * rayleigh_phase + beta_m * mie_phase)) / (beta_r + beta_m);
        let inscatter = js::pow(js::max(0.0, s * (1.0 - f)), 1.5)
            * (1.0 - m.low_sun + m.low_sun * js::pow(js::max(0.0, s * f), 0.5));
        out[c] = js::pow((inscatter + 0.1 * f) * 0.04 + NIGHT[c], m.curve);
    }
    out
}

/// The painter's sky above the horizon for a kind, and what lies below it.
enum Painter {
    Color(Rgb),
    Gradient { zenith: Rgb, horizon: Rgb, ground: Rgb },
    Studio { boxes: [[f64; 3]; 3], inner: f64, outer: f64 },
    Physical { model: Preetham, day: f64, zenith: Rgb, sun_on_ground: f64, sun_rgb: Rgb, ground: Rgb },
}

/// The physical sky above the horizon: the Preetham radiance by day, the dusk's blue as the sun sinks.
fn physical_above(model: &Preetham, day: f64, fex: &Rgb, x: f64, y: f64, z: f64) -> Rgb {
    let sky = if day > 0.0 { radiance(model, fex, x, y, z) } else { [0.0; 3] };
    let mut out = [0.0; 3];
    for c in 0..3 {
        out[c] = day * PHYSICAL_SCALE * sky[c] + (1.0 - day) * TWILIGHT[c];
    }
    out
}

impl Painter {
    /// The extinction the texels of a row at height y share (only the physical sky uses it).
    fn extinction(&self, y: f64) -> Rgb {
        match self {
            Painter::Physical { model, day, .. } => extinction(model, *day, y),
            _ => [0.0; 3],
        }
    }

    /// The sky above the horizon in direction (x, y, z); `fex` is the extinction of the texel's row (`extinction(y)`).
    fn above(&self, fex: &Rgb, x: f64, y: f64, z: f64) -> Rgb {
        match self {
            Painter::Color(c) => *c,
            Painter::Gradient { zenith, horizon, .. } => {
                let k = js::max(0.0, y).sqrt();
                let mut out = [0.0; 3];
                for c in 0..3 {
                    out[c] = horizon[c] + (zenith[c] - horizon[c]) * k;
                }
                out
            }
            Painter::Studio { boxes, inner, outer } => {
                let mut grey = STUDIO_GREY;
                for b in boxes {
                    grey += STUDIO_BOX * soft_box(x * b[0] + y * b[1] + z * b[2], *inner, *outer);
                }
                [grey, grey, grey]
            }
            Painter::Physical { model, day, .. } => physical_above(model, *day, fex, x, y, z),
        }
    }

    fn below(&self, edge: &Rgb) -> Rgb {
        match self {
            Painter::Color(c) => *c,
            Painter::Gradient { ground, .. } => *ground,
            Painter::Studio { .. } => [STUDIO_FLOOR; 3],
            Painter::Physical { zenith, sun_on_ground, sun_rgb, ground, .. } => {
                let mut out = [0.0; 3];
                for c in 0..3 {
                    out[c] = ground[c] * ((zenith[c] + edge[c]) / 2.0 + *sun_on_ground * sun_rgb[c]);
                }
                out
            }
        }
    }
}

struct Sky {
    kind: u32,
    intensity: f64,
    turbidity: f64,
    sun: [f64; 3],
    altitude: f64,
    up: bool,
    sun_rgb: Rgb,
    sun_light: f64,
    zenith: Rgb,
    horizon: Rgb,
    ground: Rgb,
}

fn painter_for(s: &Sky) -> Painter {
    match s.kind {
        2 => Painter::Color(s.zenith),
        1 => Painter::Gradient { zenith: s.zenith, horizon: s.horizon, ground: s.ground },
        3 => {
            let boxes = [direction_at(135.0, 55.0), direction_at(0.0, 50.0), direction_at(0.0, 90.0)];
            Painter::Studio { boxes, inner: js::cos(12.0 * DEG), outer: js::cos(18.0 * DEG) }
        }
        _ => {
            let model = preetham(s.turbidity, s.sun);
            let day = clamp((s.altitude + DUSK) / DUSK, 0.0, 1.0);
            let zenith = physical_above(&model, day, &extinction(&model, day, 1.0), 0.0, 1.0, 0.0);
            let sun_on_ground = if s.up { (s.sun_light * js::sin(s.altitude * DEG)) / std::f64::consts::PI } else { 0.0 };
            Painter::Physical { model, day, zenith, sun_on_ground, sun_rgb: s.sun_rgb, ground: s.ground }
        }
    }
}

/// skyPixels: the sky's texels, RGBA float32 in rows of `width`.
fn sky_pixels(input: &Value) -> R<Vec<f32>> {
    let width_f = num(input, 0)?;
    let width = js::max(0.0, width_f) as usize;
    let s = Sky {
        kind: num(input, 1)? as u32,
        intensity: num(input, 2)?,
        turbidity: num(input, 3)?,
        sun: [num(input, 4)?, num(input, 5)?, num(input, 6)?],
        altitude: num(input, 7)?,
        up: num(input, 8)? != 0.0,
        sun_rgb: rgb(input, 9)?,
        sun_light: num(input, 12)?,
        zenith: rgb(input, 13)?,
        horizon: rgb(input, 16)?,
        ground: rgb(input, 19)?,
    };
    let height = js::max(1.0, js::round(width_f / 2.0)) as usize;
    let painter = painter_for(&s);
    let mut data = vec![0.0f32; width * height * 4];

    let mut cos_phi = vec![0.0f64; width];
    let mut sin_phi = vec![0.0f64; width];
    let mut edge = vec![[0.0f64; 3]; width];
    let mut floor = vec![[0.0f64; 3]; width];
    let edge_fex = painter.extinction(0.0);
    for i in 0..width {
        let phi = (((i as f64) + 0.5) / width as f64 - 0.5) * 2.0 * std::f64::consts::PI;
        cos_phi[i] = js::cos(phi);
        sin_phi[i] = js::sin(phi);
        let r = painter.above(&edge_fex, cos_phi[i], 0.0, sin_phi[i]);
        edge[i] = r;
        floor[i] = painter.below(&r);
    }

    for j in 0..height {
        let theta = (((j as f64) + 0.5) / height as f64 - 0.5) * std::f64::consts::PI;
        let cos_theta = js::cos(theta);
        let sin_theta = js::sin(theta);
        let drop = if theta < 0.0 { smoothstep(-theta / (BLEND * DEG)) } else { 0.0 };
        // every texel of this row is at height sin_theta: its extinction is worked out once, here
        let row_fex = if theta >= 0.0 { painter.extinction(sin_theta) } else { [0.0; 3] };
        for i in 0..width {
            let rgb: Rgb = if theta >= 0.0 {
                painter.above(&row_fex, cos_theta * cos_phi[i], sin_theta, cos_theta * sin_phi[i])
            } else {
                let mut out = [0.0; 3];
                for c in 0..3 {
                    out[c] = edge[i][c] + (floor[i][c] - edge[i][c]) * drop;
                }
                out
            };
            let k = (j * width + i) * 4;
            for c in 0..3 {
                let v = rgb[c] * s.intensity;
                data[k + c] = (if v > 0.0 { v } else { 0.0 }) as f32;
            }
            data[k + 3] = 1.0;
        }
    }
    Ok(data)
}

/// skyWithSunPixels: the sky's texels with the sun laid into them.
fn sky_with_sun_pixels(input: &Value) -> R<Vec<f32>> {
    let sky = match input.at(0) {
        Value::F32s(v) => v,
        _ => return Err(to_typescript("a sky that is not a float32 array")),
    };
    let width = num(input, 1)?;
    let height = num(input, 2)?;
    let sun = [num(input, 3)?, num(input, 4)?, num(input, 5)?];
    let up = num(input, 6)? != 0.0;
    let sun_rgb = rgb(input, 7)?;
    let irradiance = num(input, 10)?;
    let radius = num(input, 11)?;
    let mut out = sky.clone();
    if up && irradiance > 0.0 {
        let r = js::max(radius * DEG, (1.5 * std::f64::consts::PI) / height);
        let cos_r = js::cos(r);
        let texel = ((2.0 * std::f64::consts::PI) / width) * (std::f64::consts::PI / height);
        let (sx, sy, sz) = (sun[0], sun[1], sun[2]);
        let mut at: Vec<usize> = Vec::new();
        let mut weights: Vec<f64> = Vec::new();
        let mut total = 0.0f64;
        let w_i = width as usize;
        let h_i = height as usize;
        for j in 0..h_i {
            let theta = (((j as f64) + 0.5) / height - 0.5) * std::f64::consts::PI;
            let cos_theta = js::cos(theta);
            let sin_theta = js::sin(theta);
            for i in 0..w_i {
                let phi = (((i as f64) + 0.5) / width - 0.5) * 2.0 * std::f64::consts::PI;
                let d = cos_theta * js::cos(phi) * sx + sin_theta * sy + cos_theta * js::sin(phi) * sz;
                if d <= cos_r {
                    continue;
                }
                let a = js::acos(js::min(1.0, d)) / r;
                let w = 1.0 - a * a;
                at.push(j * w_i + i);
                weights.push(w);
                total += w * texel * cos_theta;
            }
        }
        let mut n = 0;
        while n < at.len() && total > 0.0 {
            let l = (irradiance * weights[n]) / total;
            for c in 0..3 {
                let idx = at[n] * 4 + c;
                out[idx] = (out[idx] as f64 + l * sun_rgb[c]) as f32;
            }
            n += 1;
        }
    }
    Ok(out)
}

/// Operations of module 5 (ops 501 to 599; `own` is op % 100).
pub fn call(own: u32, input: &Value) -> R<Value> {
    Ok(match own {
        1 => Value::F32s(sky_pixels(input)?),
        2 => Value::F32s(sky_with_sun_pixels(input)?),
        _ => return Err(format!("no sky operation {own}")),
    })
}
