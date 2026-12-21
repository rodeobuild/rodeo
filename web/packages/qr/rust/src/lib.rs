//! @rodeo.build/qr in Rust: the QR encoder (../src/qrCode.ts) step for step, so it gives the TypeScript's modules
//! exactly, faster. Built to WebAssembly as ../qr.wasm (`npx tsx scripts/rust.ts build qr`), where operation 0 takes
//! [text bytes] (UTF-8, as TextEncoder gives them) and answers the modules, n × n bytes row by row (1 dark), or no
//! bytes when the text is too long for any version; operation 1 takes [cells, row lengths] and answers the dark
//! modules' rectangles as x, y, w, h numbers, one rectangle after another (moduleRects); operation 2 takes
//! [text bytes, width, quiet] and answers hyperlinkQr's points: n, then x, y for each dark point (0 alone when too long);
//! operation 3 takes [hang across, hang up, focus across, focus up, elevation, field mm, beam mm] and answers planSvg's pool
//! ellipses (focus_pools.rs): eight numbers, the field's then the beam's ex, ey, major, minor, or none when the beam is level.

pub mod encode;
pub mod focus_pools;
pub mod hyperlink;
pub mod rects;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(Value::Bytes(encode::qr_modules(input.at(0).as_bytes().unwrap_or(&[])))),
        1 => {
            let cells = input.at(0).as_bytes().unwrap_or(&[]);
            let lens = input.at(1).nums().unwrap_or_default();
            Ok(Value::F64s(rects::module_rects(cells, &lens)))
        }
        2 => {
            let bytes = input.at(0).as_bytes().unwrap_or(&[]);
            let width = input.at(1).as_f64().unwrap_or(f64::NAN);
            let quiet = input.at(2).as_f64().unwrap_or(f64::NAN);
            Ok(Value::F64s(hyperlink::hyperlink_points(bytes, width, quiet)))
        }
        3 => focus_pools::call(op, &input),
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane (rodeo_format::wasm::fast_call): operation 3 (focusPools) only, its numbers in and out; the same
/// function as `call`, so the same values to the bit. false for an op with no fast form (the TypeScript then reads its body).
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op {
        3 => match focus_pools::focus_pools(input) {
            rodeo_format::Value::F64s(v) => {
                out.extend_from_slice(&v);
                true
            }
            _ => false,
        },
        _ => false,
    }
}

rodeo_format::exports!(call, fast);
