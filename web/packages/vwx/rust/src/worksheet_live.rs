//! ../../src/worksheetLive.ts in Rust (slice 13). Operations 1040 to 1079 (see `call`).

use rodeo_format::Value;

type R<T> = Result<T, String>;

/// The module's operations 1040 to 1079 (builtins::call forwards them here).
pub fn call(op: u32, _input: &Value) -> R<Value> {
    Err(format!("no operation {op}"))
}
