//! query.ts's numeric tests run over a whole list of values at once (op 101, numMatchAll): the same comparisons as the
//! TypeScript's numMatch, step for step. "=" and "!=" are within 1e-6 of each other; the inequalities allow 1e-6 on the
//! equal side; any other operator never matches. A value that is NaN (an object with no box, area or length, which the
//! TypeScript tests for before it compares) matches nothing, because every comparison with NaN is false.

use rodeo_format::Value;
use std::cell::RefCell;
use std::collections::HashMap;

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
        2 => hold_column(input),
        3 => compare_held(input),
        4 => drop_columns(input),
        _ => Err(format!("no operation {own}")),
    }
}

/// The keys the TypeScript hands out (one per snapshot) are small integers in order: a multiply hashes them.
#[derive(Default)]
struct KeyHasher(u64);

impl std::hash::Hasher for KeyHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0 ^ b as u64).wrapping_mul(0x100_0000_01b3);
        }
    }
    fn write_u32(&mut self, key: u32) {
        self.0 = (key as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    }
}

/// The numeric columns held under one key, by field index (the TypeScript's numeric field order).
const FIELDS: usize = 8;
type Columns = Vec<Option<Vec<f64>>>;
type Held = HashMap<u32, Columns, std::hash::BuildHasherDefault<KeyHasher>>;

thread_local! {
    /// Columns of a snapshot, held in the module under its key (ops 102 to 104): copied in once per field, read in place by
    /// each comparison, and dropped with the snapshot. A key the module does not hold answers -1.
    static HELD_COLUMNS: RefCell<Held> = RefCell::new(Held::default());
}

/// How many columns are held, in all (what rodeo_held counts).
fn columns_held(h: &Held) -> usize {
    h.values().map(|c| c.iter().filter(|x| x.is_some()).count()).sum()
}

fn key_and_field(input: &Value) -> Result<(u32, usize), String> {
    let key = input.at(0).as_f64().ok_or_else(|| "the key is a number".to_string())? as u32;
    let field = input.at(1).as_f64().ok_or_else(|| "the field is a number".to_string())? as usize;
    if field >= FIELDS {
        return Err("no such numeric field".into());
    }
    Ok((key, field))
}

/// Op 102: input [key, field, column]. Keeps the column under key for field (replacing one kept there).
fn hold_column(input: &Value) -> Result<Value, String> {
    let (key, field) = key_and_field(input)?;
    let column = match input.at(2) {
        Value::F64s(f) => f.clone(),
        _ => return Err("the column is a Float64Array".into()),
    };
    HELD_COLUMNS.with(|h| {
        let mut h = h.borrow_mut();
        let was = columns_held(&h);
        h.entry(key).or_insert_with(|| vec![None; FIELDS])[field] = Some(column);
        let now = columns_held(&h);
        rodeo_format::wasm::held_changed(was, now);
    });
    Ok(Value::Num(1.0))
}

/// Op 103: input [key, field, op, wanted]. numMatchAll over the held column, as bytes; -1 when that column is not held.
fn compare_held(input: &Value) -> Result<Value, String> {
    let (key, field) = key_and_field(input)?;
    let op = match input.at(2).as_str() {
        Some(s) => s,
        None => return Err("the operator is a string".into()),
    };
    let wanted = input.at(3).as_f64().ok_or_else(|| "the wanted value is a number".to_string())?;
    HELD_COLUMNS.with(|h| {
        let h = h.borrow();
        match h.get(&key).and_then(|c| c[field].as_ref()) {
            Some(column) => Ok(Value::Bytes(column.iter().map(|&a| num_match(op, a, wanted) as u8).collect())),
            None => Ok(Value::Num(-1.0)),
        }
    })
}

/// Op 104: input [key]. Drops every column held under key (nothing when none is).
fn drop_columns(input: &Value) -> Result<Value, String> {
    let key = input.at(0).as_f64().ok_or_else(|| "the key is a number".to_string())? as u32;
    HELD_COLUMNS.with(|h| {
        let mut h = h.borrow_mut();
        let was = columns_held(&h);
        h.remove(&key);
        let now = columns_held(&h);
        rodeo_format::wasm::held_changed(was, now);
    });
    Ok(Value::Num(0.0))
}
