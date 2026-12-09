//! attrs.ts's `drawsPen`, `fillPatternBits` and `mixByBits`.

use crate::types::Attributes;
use rodeo_format::js;

/// NO_PEN: the line style of a pen set to None.
pub const NO_PEN: f64 = 0.0;

/// drawsPen: whether a shape draws its outline (not with the pen None, nor at weight 0). No attributes: it does.
pub fn draws_pen(a: Option<&Attributes>) -> bool {
    match a {
        None => true,
        Some(a) => a.line_style != NO_PEN && a.line_weight > 0.0,
    }
}

/// fillPatternBits: the eight rows of a known bitmap fill pattern (pattern 35 only), or None.
pub fn fill_pattern_bits(pattern: f64) -> Option<Vec<f64>> {
    if pattern == 35.0 {
        Some([0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50].iter().map(|&b| b as f64).collect())
    } else {
        None
    }
}

/// `/^#[0-9a-f]{6}$/i`
fn is_hex_colour(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(|c| c.is_ascii_hexdigit())
}

/// The length of `row.toString(2)` with its zeros taken out, as mixByBits counts it: the ones of an integer (one more
/// for a minus sign), and the words NaN and Infinity. A row that is not an integer, or too big to count exactly, is left
/// to the TypeScript (Err to_typescript).
fn bit_count(row: f64) -> Result<f64, String> {
    if row.is_nan() {
        return Ok(3.0);
    }
    if row == f64::INFINITY {
        return Ok(8.0);
    }
    if row == f64::NEG_INFINITY {
        return Ok(9.0);
    }
    if row.fract() != 0.0 || row.abs() >= 9007199254740992.0 {
        return Err(rodeo_format::wasm::to_typescript("a bit row that is not a whole number below 2^53"));
    }
    let ones = (row.abs() as u64).count_ones() as f64;
    Ok(if row < 0.0 { ones + 1.0 } else { ones })
}

/// JavaScript's `n.toString(16)` for an int32, then `.padStart(6, "0")`.
fn hex6(n: i32) -> String {
    let mut s = if n < 0 { format!("-{:x}", n.unsigned_abs()) } else { format!("{:x}", n) };
    while s.len() < 6 {
        s.insert(0, '0');
    }
    s
}

/// mixByBits: the colour a bitmap pattern averages to: `fore` where its bits are set, `back` elsewhere. `back` itself
/// when either colour is not #rrggbb.
pub fn mix_by_bits(fore: &str, back: &str, bits: &[f64]) -> Result<String, String> {
    if !is_hex_colour(fore) || !is_hex_colour(back) {
        return Ok(back.to_string());
    }
    let mut total = 0.0;
    for &row in bits {
        total += bit_count(row)?;
    }
    let share = total / 64.0;
    let f = u32::from_str_radix(&fore[1..], 16).unwrap_or(0) as i64;
    let b = u32::from_str_radix(&back[1..], 16).unwrap_or(0) as i64;
    let channel = |shift: u32| js::round(((f >> shift) & 255) as f64 * share + ((b >> shift) & 255) as f64 * (1.0 - share));
    let v = js::to_int32(channel(16)).wrapping_shl(16) | js::to_int32(channel(8)).wrapping_shl(8) | js::to_int32(channel(0));
    Ok(format!("#{}", hex6(v)))
}
