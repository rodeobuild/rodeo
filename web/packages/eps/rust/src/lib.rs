//! @rodeo.build/eps in Rust: the EPS reader (../src/read.ts) and the picture routines the writer uses (../src/epsPicture.ts),
//! step for step, so they give the TypeScript's values exactly, faster. Built to WebAssembly as ../eps.wasm
//! (`npx tsx scripts/rust.ts build eps`), where operation 0 reads [bytes] (readEps), 1 [bytes] (epsiGrey), 2 [bytes]
//! (psPicture) and 3 [bytes] (ascii85); as an rlib, `read_eps` and friends give the same values to Rust programs.

pub mod picture;
pub mod read;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 readEps, 1 epsiGrey, 2 psPicture, 3 ascii85.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => read::read_eps(bytes),
        1 => Ok(read::epsi_grey(bytes).unwrap_or(Value::Null)),
        2 => Ok(picture::ps_picture(bytes).unwrap_or(Value::Null)),
        3 => Ok(Value::Str(picture::ascii85(bytes))),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
