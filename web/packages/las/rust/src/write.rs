//! The LAS writer (../../src/write.ts, exportLas) in Rust, step for step: the header and every point record, one pass a
//! point, written straight into one buffer of the file's exact size (the answer's own bytes in the module). The
//! TypeScript gathers each cloud's typed arrays and origin (the origin already with its import's move added back) and
//! passes them as they are; nothing is copied per point. Operation 4 takes [meta, xyz, rgb, intensity, classes, header]:
//! meta a Float64Array of seven numbers a cloud (its point count, origin x, y, z in mm, and whether it has colours,
//! intensities and classes); xyz a list of each cloud's Float32Array; rgb, intensity and classes lists of each cloud's
//! typed array, empty where the cloud has none; header a Float64Array of the year and day of the year (the clock is the
//! TypeScript's). A cloud the file's millimetres can't hold, or a model without points, is handed back to the TypeScript.

use rodeo_format::js::{round, to_int32};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The bytes before an answer's own (value.rs's tag of a Uint8Array and its length), written in place.
const ANSWER_HEAD: usize = 5;
const HEADER: usize = 227;
const FORMAT_0: usize = 20;
const FORMAT_2: usize = 26;
/// A LAS 1.2 header counts its points in 32 bits.
const MAX_POINTS: f64 = 4_294_967_295.0;

/// One cloud, as the TypeScript passes it: its points, origin and channels.
struct Cloud<'a> {
    xyz: &'a [f32],
    origin: [f64; 3],
    rgb: Option<&'a [u8]>,
    intensity: Option<&'a [u16]>,
    classes: Option<&'a [u8]>,
}

fn bad(why: &str) -> String {
    to_typescript(why)
}

/// The clouds of operation 4's input, read in order.
fn clouds_of(input: &Value) -> Result<(Vec<Cloud<'_>>, bool), String> {
    let meta: &[f64] = match input.at(0) {
        Value::F64s(m) => m,
        _ => return Err(bad("the meta is not a Float64Array")),
    };
    let xyz = input.at(1).as_arr().ok_or_else(|| bad("the xyz are not a list"))?;
    let rgb = input.at(2).as_arr().ok_or_else(|| bad("the rgb are not a list"))?;
    let intensity = input.at(3).as_arr().ok_or_else(|| bad("the intensities are not a list"))?;
    let classes = input.at(4).as_arr().ok_or_else(|| bad("the classes are not a list"))?;
    let n = xyz.len();
    if meta.len() != 7 * n || rgb.len() != n || intensity.len() != n || classes.len() != n {
        return Err(bad("the clouds do not add up"));
    }
    let mut out = Vec::with_capacity(n);
    let mut coloured = false;
    for (i, x) in xyz.iter().enumerate() {
        let Value::F32s(xyz) = x else { return Err(bad("a cloud's xyz is not a Float32Array")) };
        let m = &meta[7 * i..7 * i + 7];
        if !(m[0] >= 0.0 && m[0].fract() == 0.0) || 3.0 * m[0] != xyz.len() as f64 {
            return Err(bad("a cloud's count does not add up"));
        }
        let has = |flag: f64| flag != 0.0;
        let points = xyz.len() / 3;
        let rgb = match &rgb[i] {
            Value::Bytes(b) if has(m[4]) && b.len() == 3 * points => Some(b.as_slice()),
            Value::Bytes(_) if !has(m[4]) => None,
            _ => return Err(bad("a cloud's colours do not add up")),
        };
        let intensity = match &intensity[i] {
            Value::U16s(u) if has(m[5]) && u.len() == points => Some(u.as_slice()),
            Value::U16s(_) if !has(m[5]) => None,
            _ => return Err(bad("a cloud's intensities do not add up")),
        };
        let classes = match &classes[i] {
            Value::Bytes(b) if has(m[6]) && b.len() == points => Some(b.as_slice()),
            Value::Bytes(_) if !has(m[6]) => None,
            _ => return Err(bad("a cloud's classes do not add up")),
        };
        if has(m[4]) {
            coloured = true;
        }
        out.push(Cloud { xyz, origin: [m[1], m[2], m[3]], rgb, intensity, classes });
    }
    Ok((out, coloured))
}

/// The file's offset, its bounds and point count, as write.ts's first pass gives them: every point's position in metres,
/// the finite ones only, and the count of all points.
fn bounds(clouds: &[Cloud]) -> ([f64; 3], [f64; 3], [f64; 3], usize) {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    let mut n = 0usize;
    for c in clouds {
        for p in c.xyz.chunks_exact(3) {
            for k in 0..3 {
                let v = (c.origin[k] + p[k] as f64) / 1000.0;
                if v.is_finite() {
                    if v < min[k] {
                        min[k] = v;
                    }
                    if v > max[k] {
                        max[k] = v;
                    }
                }
            }
            n += 1;
        }
    }
    let offset = [0, 1, 2].map(|k| if min[k].is_finite() { min[k].floor() } else { 0.0 });
    (offset, min, max, n)
}

/// Operation 4: the LAS 1.2 file of the clouds (exportLas in write.ts).
pub fn write_las(input: &Value) -> Result<Value, String> {
    let (clouds, coloured) = clouds_of(input)?;
    let header: &[f64] = match input.at(5) {
        Value::F64s(h) if h.len() == 2 => h,
        _ => return Err(bad("the header is not a Float64Array of two")),
    };
    let (offset, min, max, n) = bounds(&clouds);
    if n == 0 || n as f64 > MAX_POINTS {
        return Err(bad("no points, or more than a LAS 1.2 file holds"));
    }
    for k in 0..3 {
        if max[k].is_finite() && max[k] - offset[k] > 2_147_483.0 {
            return Err(bad("the points spread too far for LAS's millimetres"));
        }
    }
    let size = if coloured { FORMAT_2 } else { FORMAT_0 };
    let mut out = vec![0u8; ANSWER_HEAD + HEADER + n * size];
    let body = &mut out[ANSWER_HEAD..];
    let text = |b: &mut [u8], at: usize, s: &str, len: usize| {
        for (i, c) in s.bytes().take(len).enumerate() {
            b[at + i] = c & 0x7f;
        }
    };
    text(body, 0, "LASF", 4);
    body[24] = 1;
    body[25] = 2;
    text(body, 26, "OTHER", 32);
    text(body, 58, "Rodeo", 32);
    let (year, day) = (header[0] as u16, header[1] as u16);
    body[90..92].copy_from_slice(&day.to_le_bytes());
    body[92..94].copy_from_slice(&year.to_le_bytes());
    body[94..96].copy_from_slice(&(HEADER as u16).to_le_bytes());
    body[96..100].copy_from_slice(&(HEADER as u32).to_le_bytes());
    body[100..104].copy_from_slice(&0u32.to_le_bytes());
    body[104] = if coloured { 2 } else { 0 };
    body[105..107].copy_from_slice(&(size as u16).to_le_bytes());
    body[107..111].copy_from_slice(&(n as u32).to_le_bytes());
    // every point a first return
    body[111..115].copy_from_slice(&(n as u32).to_le_bytes());
    for k in 0..3 {
        body[131 + 8 * k..139 + 8 * k].copy_from_slice(&0.001f64.to_le_bytes());
    }
    for k in 0..3 {
        body[155 + 8 * k..163 + 8 * k].copy_from_slice(&offset[k].to_le_bytes());
    }
    for k in 0..3 {
        let hi = if max[k].is_finite() { max[k] } else { 0.0 };
        let lo = if min[k].is_finite() { min[k] } else { 0.0 };
        body[179 + 16 * k..187 + 16 * k].copy_from_slice(&hi.to_le_bytes());
        body[187 + 16 * k..195 + 16 * k].copy_from_slice(&lo.to_le_bytes());
    }
    let mut at = HEADER;
    for c in &clouds {
        // millimetres from the offset: the cloud's origin from it once, then each point
        let base = [c.origin[0] - offset[0] * 1000.0, c.origin[1] - offset[1] * 1000.0, c.origin[2] - offset[2] * 1000.0];
        let points = c.xyz.len() / 3;
        for i in 0..points {
            for k in 0..3 {
                let v = round(base[k] + c.xyz[3 * i + k] as f64);
                let v = if v.is_finite() { to_int32(v) } else { 0 };
                body[at + 4 * k..at + 4 * k + 4].copy_from_slice(&v.to_le_bytes());
            }
            let intensity = c.intensity.map_or(0, |u| u[i]);
            body[at + 12..at + 14].copy_from_slice(&intensity.to_le_bytes());
            // return 1 of 1
            body[at + 14] = 0b001_001;
            body[at + 15] = match c.classes {
                Some(cl) => cl[i] & 0x1f,
                None => 1,
            };
            if coloured {
                for k in 0..3 {
                    let v: u16 = match c.rgb {
                        Some(r) => r[3 * i + k] as u16 * 257,
                        None => 65535,
                    };
                    body[at + 20 + 2 * k..at + 22 + 2 * k].copy_from_slice(&v.to_le_bytes());
                }
            }
            at += size;
        }
    }
    Ok(answer(out))
}

/// The file as the answer: in the module, the answer's own bytes (a Uint8Array of the file, as value.rs writes one),
/// elsewhere the file as a Bytes value.
fn answer(mut out: Vec<u8>) -> Value {
    let n = out.len() - ANSWER_HEAD;
    out[0] = 8;
    out[1..ANSWER_HEAD].copy_from_slice(&(n as u32).to_le_bytes());
    if cfg!(target_arch = "wasm32") {
        rodeo_format::wasm::encoded(out)
    } else {
        out.drain(..ANSWER_HEAD);
        Value::Bytes(out)
    }
}
