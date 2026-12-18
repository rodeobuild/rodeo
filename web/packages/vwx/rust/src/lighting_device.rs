//! lightingDevice.ts in Rust (ops 1310 to 1313): the colour and aim arithmetic of a lighting device.
//!
//!   1310 colorOfRgb(text)        -> string | null     "R,G,B" (16 bits a channel) as #rrggbb
//!   1311 rgbOfColor(color)       -> string | null     #rrggbb as "R,G,B" (16 bits a channel)
//!   1312 deviceAxis(pan, tilt)   -> [x, y, z]         where a device with these angles (degrees) shines
//!   1313 panTiltFor(dir)         -> { pan, tilt }     the angles (degrees) that shine a device along dir
//!
//! The rest stays in TypeScript: registerPluginLight, pluginLightReader, pluginLightsChanged, pluginLightGeneration and
//! readDeviceLight (they read and hold the editor's plug-in and record state), isLightingDevice (a set of plug-in names),
//! axisOf (a wrapper giving deviceAxis the inverted angles of a DeviceLight object), deviceLightValues (writes record
//! fields by name), colorOfRgb's and rgbOfColor's callers, and the Vec3 types.
//!
//! panTiltFor throws "a direction is three numbers, not all 0" when the direction has no length, as the TypeScript does.
//! A direction that is not three numbers, and a text that is not a string, are handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// lightingDevice.ts's DEG: Math.PI / 180
const DEG: f64 = std::f64::consts::PI / 180.0;

/// colorOfRgb(text): "R,G,B" with each channel a number 0 or more, as #rrggbb (channels at 16 bits, scaled to 8).
fn color_of_rgb(text: &str) -> Option<String> {
    let parts: Vec<f64> = text.split(',').map(|s| js::to_number(js::trim(s))).collect();
    if parts.len() != 3 || !parts.iter().all(|n| n.is_finite() && *n >= 0.0) {
        return None;
    }
    let mut out = String::from("#");
    for n in &parts {
        let v = js::round(js::min(*n, 65535.0) / 257.0);
        out.push_str(&format!("{:02x}", v as u32));
    }
    Some(out)
}

/// rgbOfColor(color): #rrggbb (either case) as "R,G,B", each byte times 257.
fn rgb_of_color(color: &str) -> Option<String> {
    let b = color.as_bytes();
    if b.len() != 7 || b[0] != b'#' || !b[1..].iter().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let ch = |i: usize| -> u32 {
        let h = std::str::from_utf8(&b[i..i + 2]).unwrap_or("0");
        u32::from_str_radix(h, 16).unwrap_or(0) * 257
    };
    Some(format!("{},{},{}", ch(1), ch(3), ch(5)))
}

/// deviceAxis(pan, tilt): straight down, tilted about x, then panned about z.
fn device_axis(pan: f64, tilt: f64) -> [f64; 3] {
    let p = pan * DEG;
    let t = tilt * DEG;
    [-js::sin(t) * js::sin(p), js::sin(t) * js::cos(p), -js::cos(t)]
}

/// Math.round(deg * 1000) / 1000 || 0
fn round_deg(deg: f64) -> f64 {
    let r = js::round(deg * 1000.0) / 1000.0;
    if r == 0.0 || r.is_nan() {
        0.0
    } else {
        r
    }
}

/// panTiltFor(dir): tilt 0 to 180, pan -180 to 180, both rounded to thousandths of a degree.
fn pan_tilt_for(dir: &[f64]) -> R<(f64, f64)> {
    let n = js::hypot3(dir[0], dir[1], dir[2]);
    if !(n > 0.0) {
        return Err("a direction is three numbers, not all 0".to_string());
    }
    let (x, y, z) = (dir[0] / n, dir[1] / n, dir[2] / n);
    let tilt = js::acos(js::max(-1.0, js::min(1.0, -z))) / DEG;
    // straight down or up, any pan does
    let pan = if js::hypot2(x, y) < 1e-9 { 0.0 } else { js::atan2(-x, y) / DEG };
    Ok((round_deg(pan), round_deg(tilt)))
}

fn text_arg(input: &Value) -> R<&str> {
    input.at(0).as_str().ok_or_else(|| to_typescript("a text that is not a string"))
}

fn nums_arg(input: &Value, n: usize) -> R<Vec<f64>> {
    match input.at(0).nums() {
        Some(v) if v.len() == n => Ok(v),
        _ => Err(to_typescript("a vector that is not three numbers")),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1310 => Ok(match color_of_rgb(text_arg(input)?) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        }),
        1311 => Ok(match rgb_of_color(text_arg(input)?) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        }),
        1312 => {
            let pan = match input.at(0) {
                Value::Num(p) => *p,
                _ => return Err(to_typescript("a pan that is not a number")),
            };
            let tilt = match input.at(1) {
                Value::Num(t) => *t,
                _ => return Err(to_typescript("a tilt that is not a number")),
            };
            Ok(Value::Nums(device_axis(pan, tilt).to_vec()))
        }
        1313 => {
            let dir = nums_arg(input, 3)?;
            let (pan, tilt) = pan_tilt_for(&dir)?;
            Ok(Obj::new().set("pan", Value::Num(pan)).set("tilt", Value::Num(tilt)).into())
        }
        _ => Err(format!("no operation {op}")),
    }
}
