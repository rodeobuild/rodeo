//! @rodeo.build/acis in Rust: parseAcisReport (../src/read.ts) and its tokenizers (tokenizeSat, tokenizeSab), step for
//! step, so it gives the TypeScript's bodies exactly, faster. Built to WebAssembly as ../acis.wasm (`npx tsx scripts/rust.ts
//! build acis`), where operation 0 reads [bytes, mmPerUnit or null]; as an rlib, `parse_acis_report` gives the same report.

pub mod reader;
pub mod sat;

use rodeo_format::{Obj, Value};
use sat::AcisFile;

/// parseAcisReport: the bodies of a SAT or SAB file, with the failures and the file's form, version and scale.
/// `mm_per_unit` is the output's millimetres in one unit (None keeps the file's units).
pub fn parse_acis_report(data: &[u8], mm_per_unit: Option<f64>) -> Value {
    let sab = data.starts_with(b"ACIS BinaryFile") || data.starts_with(b"ASM BinaryFile");
    let form = if sab { "sab" } else { "sat" };
    let tokenized: Result<AcisFile, String> = if sab { sat::tokenize_sab(data) } else { sat::tokenize_sat(data) };
    let file = match tokenized {
        Ok(f) => f,
        Err(reason) => {
            let failed = Value::Arr(vec![Obj::new().set("record", -1.0).set("reason", reason.as_str()).into()]);
            return Obj::new()
                .set("bodies", Value::Arr(Vec::new()))
                .set("failed", failed)
                .set("form", form)
                .set("version", 0.0)
                .set("mmPerUnit", 1.0)
                .into();
        }
    };
    // the factor from the file's units to the output's: 1 when the output keeps the file's units
    let scale = match mm_per_unit {
        Some(m) if m > 0.0 => file.mm_per_unit / m,
        _ => 1.0,
    };
    let mut failed: Vec<Value> = Vec::new();
    if let Some(reason) = &file.stopped {
        failed.push(Obj::new().set("record", -1.0).set("reason", reason.as_str()).into());
    }
    let (bodies, body_failed) = reader::bodies(&file, scale);
    for (record, reason) in body_failed {
        failed.push(Obj::new().set("record", record).set("reason", reason.as_str()).into());
    }
    Obj::new()
        .set("bodies", Value::Arr(bodies))
        .set("failed", Value::Arr(failed))
        .set("form", form)
        .set("version", file.version)
        .set("mmPerUnit", file.mm_per_unit)
        .into()
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, mmPerUnit or null].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(parse_acis_report(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_f64())),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
