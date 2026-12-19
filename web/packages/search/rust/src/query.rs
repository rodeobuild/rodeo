//! query.ts's numeric tests run over a whole list of values at once (op 101, numMatchAll): the same comparisons as the
//! TypeScript's numMatch, step for step. "=" and "!=" are within 1e-6 of each other; the inequalities allow 1e-6 on the
//! equal side; any other operator never matches. A value that is NaN (an object with no box, area or length, which the
//! TypeScript tests for before it compares) matches nothing, because every comparison with NaN is false.

use rodeo_format::Value;

fn num_match(op: &str, a: f64, b: f64) -> bool {
    match op {
        "=" => (a - b).abs() < 1e-6,
        "!=" => (a - b).abs() >= 1e-6,
        ">" => a > b,
        "<" => a < b,
        ">=" => a >= b - 1e-6,
        "<=" => a <= b + 1e-6,
        _ => false,
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let op = match input.at(0).as_str() {
                Some(s) => s,
                None => return Err("the operator is a string".into()),
            };
            let values = match input.at(1) {
                Value::F64s(f) => f,
                _ => return Err("the values are a Float64Array".into()),
            };
            let wanted = match input.at(2) {
                Value::Num(x) => *x,
                _ => return Err("the wanted value is a number".into()),
            };
            Ok(Value::Bytes(values.iter().map(|&a| num_match(op, a, wanted) as u8).collect()))
        }
        _ => Err(format!("no operation {own}")),
    }
}
