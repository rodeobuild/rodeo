//! @rodeo.build/jt in Rust: the JT reader (../src/read.ts, jtTopoMesh.ts, jtCodecs.ts, lzma.ts) step for step, so it gives the
//! TypeScript's values exactly, faster. Built to WebAssembly as ../jt.wasm (`npx tsx scripts/rust.ts build jt`), where
//! operation 0 reads [bytes] (parseJt), 2 reads [bytes] (decodeXz), 3 reads [bytes] (decodeLzmaAlone), 4 reads [bytes]
//! (readJtFile, flat: file.rs; ../src/jtFileFlat.ts makes the JtFile of it), 5 counts [file] (censusJt) and 6 reads [name]
//! (jtUnitFactorMm). A file parseJt refuses is handed back to read.ts (rodeo_format::wasm::to_typescript), which refuses it
//! in its own words; readJtFile's refusals are read.ts's words. As an rlib, the modules give the same values to Rust
//! programs.

pub mod file;
pub mod jtcodecs;
pub mod lzma;
pub mod read;
pub mod topo;

/// The result every reader gives: its value, or the message the TypeScript throws.
pub type R<T> = Result<T, String>;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parseJt([bytes]), 2 decodeXz([bytes]), 3 decodeLzmaAlone([bytes]),
/// 4 readJtFile([bytes]) flat, 5 censusJt([file]), 6 jtUnitFactorMm([name]), 7 lzmaPropsFromByte(byte).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        // a refusal goes back to read.ts, whose message is the one a user reads (the Rust's wording is its own)
        0 => read::parse_jt(bytes).map_err(|e| if to_typescript_already(&e) { e } else { rodeo_format::wasm::to_typescript(&e) }),
        2 => Ok(lzma::decode_xz(bytes)?.into()),
        3 => Ok(lzma::decode_lzma_alone(bytes)?.into()),
        4 => file::jt_file_flat(bytes),
        5 => file::census_jt(input.at(0)),
        6 => file::unit_factor(input.at(0)),
        // lzmaPropsFromByte(b): a whole byte 0 to 255 (not -0, which the TypeScript's % gives as -0 fields) is read here; anything
        // else is handed to lzma.ts, which gives the values and the error exactly as the TypeScript does
        7 => {
            let b = match input.as_f64() {
                Some(x) if x.fract() == 0.0 && (0.0..=255.0).contains(&x) && x.to_bits() != (-0.0f64).to_bits() => x as u8,
                _ => return Err(rodeo_format::wasm::to_typescript("an LZMA properties value that is not a whole byte")),
            };
            let p = lzma::props_from_byte(b)?;
            Ok(Value::obj().set("lc", p.lc).set("lp", p.lp).set("pb", p.pb).into())
        }
        _ => Err(format!("no operation {op}")),
    }
}

fn to_typescript_already(message: &str) -> bool {
    rodeo_format::wasm::is_to_typescript(message)
}

rodeo_format::exports!(call);
