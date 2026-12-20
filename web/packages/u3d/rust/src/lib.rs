//! @rodeo.build/u3d in Rust: the U3D reader (../src/read.ts), its PDF 3D streams and PRC stub, step for step, so they give
//! the TypeScript's MeshFile exactly, faster. Built to WebAssembly as ../u3d.wasm (`npx tsx scripts/rust.ts build u3d`),
//! where operation 0 reads [bytes] (parseU3d), 1 reads [bytes, name] (parsePdf3d) and 2 reads [bytes] (parsePrc); as an
//! rlib, `parse_u3d`, `parse_pdf3d` and `parse_prc` give the same parts to Rust programs.

pub mod bits;
pub mod progressive;
pub mod read;

pub use read::{parse_pdf3d, parse_prc, parse_u3d, pdf3d_streams, MeshFile, Part, Pdf3dStream};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parseU3d([bytes]), 1 parsePdf3d([bytes, name]),
/// 2 parsePrc([bytes]). An error is the TypeScript's message, thrown as it is.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_u3d(input.at(0).as_bytes().unwrap_or(&[])).map(|f| f.into_value()),
        1 => parse_pdf3d(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")).map(|f| f.into_value()),
        2 => parse_prc(input.at(0).as_bytes().unwrap_or(&[])).map(|f| f.into_value()),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
