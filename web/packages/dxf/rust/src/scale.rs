//! scaleNumbers (op 181): every number of a list times one factor, as placeDrawing scales a drawing's 3D surfaces into the
//! drawing's millimetres (dxfImport.ts: `m.faces.map((f) => f.map((v) => v * scale))`). The faces' coordinates are sent
//! flattened, one multiply per number, in the same order, so the values are the TypeScript's to the bit.
//!
//! Input: [numbers, factor]. Output: the numbers times the factor.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// Each number of `nums` times `k`, in order.
pub fn scale_numbers(nums: &[f64], k: f64) -> Vec<f64> {
    nums.iter().map(|v| v * k).collect()
}

/// The operation: [numbers, factor] in, the scaled numbers out.
pub fn scale_numbers_op(input: &Value) -> Result<Value, String> {
    let nums = input.at(0).nums().ok_or_else(|| to_typescript("the numbers are a list of numbers"))?;
    let k = input.at(1).as_f64().ok_or_else(|| to_typescript("the factor is a number"))?;
    Ok(Value::F64s(scale_numbers(&nums, k)))
}
