//! geom.ts's whole-polyline functions (none ported yet).

use rodeo_format::Value;

pub fn call(own: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {own} in geom"))
}
