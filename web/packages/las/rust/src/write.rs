//! The LAS writer's records (../../src/write.ts, exportLasTs) in Rust, step for step. The TypeScript allocates the file once at
//! its final size, writes the header and the first pass (the offset, the bounds, the count: layoutOf in write.ts), then sends
//! each cloud's points in blocks: operation 4 takes one block's positions, colours, intensities and classes as they are, with
//! the base each cloud's origin leaves (origin minus the offset, in mm) and the record size, and answers the block's records
//! (point records of 20 or 26 bytes), which the TypeScript copies into the file at the block's place. Nothing whole is in
//! the module: a block is the most it holds.

use rodeo_format::js::{round, to_int32};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The bytes before an answer's own (value.rs's tag of a Uint8Array and its length), written in place.
const ANSWER_HEAD: usize = 5;

/// Operation 4: [xyz, rgb, intensity, classes, params]: xyz a block's Float32Array (three numbers a point); rgb (three bytes a
/// point), intensity and classes the block's typed arrays where the cloud has them, empty where not; params a Float64Array:
/// the point count, the base x, y, z (mm), the record size (20 or 26), whether the file has colours, and whether the cloud
/// has colours, intensities and classes.
pub fn write_block(input: &Value) -> Result<Value, String> {
    let bad = |why: &str| to_typescript(why);
    let xyz: &[f32] = match input.at(0) {
        Value::F32s(t) => t,
        _ => return Err(bad("the block's xyz is not a Float32Array")),
    };
    let p: &[f64] = match input.at(4) {
        Value::F64s(p) if p.len() == 9 => p,
        _ => return Err(bad("the block's parameters are not a Float64Array of nine")),
    };
    let n = xyz.len() / 3;
    if xyz.len() != 3 * n || p[0] != n as f64 {
        return Err(bad("the block's count does not add up"));
    }
    let size = p[4] as usize;
    let coloured = p[5] != 0.0;
    let (has_rgb, has_int, has_cls) = (p[6] != 0.0, p[7] != 0.0, p[8] != 0.0);
    let rgb: &[u8] = match input.at(1) {
        Value::Bytes(b) if has_rgb && b.len() == 3 * n => b,
        Value::Bytes(b) if !has_rgb && b.is_empty() => &[],
        _ => return Err(bad("the block's colours do not add up")),
    };
    let intensity: &[u16] = match input.at(2) {
        Value::U16s(u) if has_int && u.len() == n => u,
        Value::U16s(u) if !has_int && u.is_empty() => &[],
        _ => return Err(bad("the block's intensities do not add up")),
    };
    let classes: &[u8] = match input.at(3) {
        Value::Bytes(b) if has_cls && b.len() == n => b,
        Value::Bytes(b) if !has_cls && b.is_empty() => &[],
        _ => return Err(bad("the block's classes do not add up")),
    };
    if size != if coloured { 26 } else { 20 } {
        return Err(bad("the record size does not match the colours"));
    }
    let base = [p[1], p[2], p[3]];
    let mut out = vec![0u8; ANSWER_HEAD + n * size];
    for i in 0..n {
        let at = ANSWER_HEAD + i * size;
        let rec = &mut out[at..at + size];
        for k in 0..3 {
            // the position from the offset, in whole millimetres (Math.round, a non-finite one as 0), a 32-bit number
            let v = round(base[k] + xyz[3 * i + k] as f64);
            let v = if v.is_finite() { to_int32(v) } else { 0 };
            rec[4 * k..4 * k + 4].copy_from_slice(&v.to_le_bytes());
        }
        let intensity = if has_int { intensity[i] } else { 0 };
        rec[12..14].copy_from_slice(&intensity.to_le_bytes());
        // return 1 of 1
        rec[14] = 0b001_001;
        rec[15] = if has_cls { classes[i] & 0x1f } else { 1 };
        if coloured {
            for k in 0..3 {
                let v: u16 = if has_rgb { rgb[3 * i + k] as u16 * 257 } else { 65535 };
                rec[20 + 2 * k..22 + 2 * k].copy_from_slice(&v.to_le_bytes());
            }
        }
    }
    Ok(answer(out))
}

/// The records as the answer: in the module, the answer's own bytes (a Uint8Array, as value.rs writes one), elsewhere a
/// Bytes value.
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
