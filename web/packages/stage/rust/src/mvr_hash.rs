//! mvr.ts's uuidOf hashes, step for step (the same 32-bit operations as the TypeScript body, which still runs without
//! stage.wasm as uuidHashesTs): module 64, op 6401. The FNV-1a over the text's character codes, from four seeds: Math.imul
//! is the wrapping 32-bit multiply, and each step is the same as the TypeScript's.
//!
//! Input: one Float64Array of the text's character codes. Output: one Float64Array of the four 32-bit hashes, seeds 0 to 3.

use rodeo_format::Value;

/// hash32(text, seed): FNV-1a over the codes, from a seed, as 32 bits.
fn hash32(codes: &[u32], seed: u32) -> u32 {
    // (0x811c9dc5 ^ Math.imul(seed + 1, 0x9e3779b1)) >>> 0
    let mut h: u32 = 0x811c_9dc5 ^ (seed + 1).wrapping_mul(0x9e37_79b1);
    for &c in codes {
        h ^= c;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

/// The four hashes of a text, seeds 0 to 3.
pub fn uuid_hashes(f: &[f64]) -> Value {
    let codes: Vec<u32> = f.iter().map(|&c| c as u32).collect();
    Value::F64s((0..4).map(|seed| hash32(&codes, seed) as f64).collect())
}

/// The module's operations of this file: called by lib.rs for the ops 6401 and up.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the character codes are numbers".to_string())?;
    match own {
        1 => Ok(uuid_hashes(&f)),
        _ => Err(format!("no operation {own} in mvrHash")),
    }
}
