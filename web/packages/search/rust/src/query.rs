//! query.ts's verdicts, in the module. Ops 101 to 108:
//!
//! - 101 numMatchAll: the numeric test over a whole list of values (used for records).
//! - 102 hold_column [key, field, F64s]: a snapshot's numeric column, held under key.
//! - 104 drop [key]: drops everything held under key (a snapshot replaced or collected).
//! - 105 hold_text [key, field, U32s offsets, U32s codes]: a text field's codes per object (offsets run n + 1).
//! - 106 hold_blob [key, id, Bytes]: one object's verdicts (1 or 0 each), a kind test, the visibility, a record test
//!   or a text table over the distinct strings.
//! - 107 hold_program [key, id, F64s [n, nodes...]]: a where clause compiled to a flat postfix program.
//! - 108 run [key, id]: the program's verdict on every object, as Bytes (1 or 0 each), or -1 when a piece it needs is
//!   not held (the TypeScript holds the pieces again and asks once more).
//!
//! The program's nodes, each a few numbers:
//! - 1 field op wanted: the held column's numMatch (ops "=", "!=", ">", "<", ">=", "<=" in that order, NaN matches nothing).
//! - 2 field blob negate: a text field: an object matches when any of its codes is set in the blob's table (negate flips).
//! - 3 k: AND of the last k answers; 4 k: OR of them.
//! - 5 v: every object 1 (v != 0) or 0.
//! - 6 blob: the blob's verdicts.
//! Text fields are numbered in TEXT_FIELDS order (kind, class, layer, name, text, symbol, linetype, fill, pen).

use rodeo_format::wasm::held_changed;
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

const OPS: [&str; 6] = ["=", "!=", ">", "<", ">=", "<="];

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

/// What one snapshot holds in the module: its columns, text codes, blobs and programs, by the ids the TypeScript gave.
#[derive(Default)]
struct Entry {
    cols: HashMap<u32, Vec<f64>>,
    texts: HashMap<u32, (Vec<u32>, Vec<u32>)>,
    blobs: HashMap<u32, Vec<u8>>,
    programs: HashMap<u32, Vec<f64>>,
}

impl Entry {
    fn pieces(&self) -> usize {
        self.cols.len() + self.texts.len() + self.blobs.len() + self.programs.len()
    }
}

type Held = HashMap<u32, Entry, std::hash::BuildHasherDefault<KeyHasher>>;

thread_local! {
    static HELD: RefCell<Held> = RefCell::new(Held::default());
}

fn total(h: &Held) -> usize {
    h.values().map(Entry::pieces).sum()
}

fn num_at(input: &Value, i: usize, what: &str) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("{what} is a number"))
}

fn id_at(input: &Value, i: usize, what: &str) -> Result<u32, String> {
    Ok(num_at(input, i, what)? as u32)
}

/// Op 101: input [op, values, wanted]: numMatch of each value, as 1 or 0.
fn num_match_all(input: &Value) -> Result<Value, String> {
    let op = match input.at(0).as_str() {
        Some(s) => s,
        None => return Err("the operator is a string".into()),
    };
    let values = match input.at(1) {
        Value::F64s(f) => f,
        _ => return Err("the values are a Float64Array".into()),
    };
    let wanted = num_at(input, 2, "the wanted value")?;
    Ok(Value::Bytes(values.iter().map(|&a| num_match(op, a, wanted) as u8).collect()))
}

/// Op 102: input [key, field, F64s].
fn hold_column(input: &Value) -> Result<Value, String> {
    let key = id_at(input, 0, "the key")?;
    let field = id_at(input, 1, "the field")?;
    let column = match input.at(2) {
        Value::F64s(f) => f.clone(),
        _ => return Err("the column is a Float64Array".into()),
    };
    mutate(|e| {
        e.cols.insert(field, column);
    }, key);
    Ok(Value::Num(1.0))
}

/// Op 105: input [key, field, U32s offsets, U32s codes].
fn hold_text(input: &Value) -> Result<Value, String> {
    let key = id_at(input, 0, "the key")?;
    let field = id_at(input, 1, "the field")?;
    let offsets = match input.at(2) {
        Value::U32s(u) => u.clone(),
        _ => return Err("the offsets are a Uint32Array".into()),
    };
    let codes = match input.at(3) {
        Value::U32s(u) => u.clone(),
        _ => return Err("the codes are a Uint32Array".into()),
    };
    mutate(|e| {
        e.texts.insert(field, (offsets, codes));
    }, key);
    Ok(Value::Num(1.0))
}

/// Op 106: input [key, id, Bytes].
fn hold_blob(input: &Value) -> Result<Value, String> {
    let key = id_at(input, 0, "the key")?;
    let id = id_at(input, 1, "the blob id")?;
    let bytes = match input.at(2) {
        Value::Bytes(b) => b.clone(),
        _ => return Err("the blob is a Uint8Array".into()),
    };
    mutate(|e| {
        e.blobs.insert(id, bytes);
    }, key);
    Ok(Value::Num(1.0))
}

/// Op 107: input [key, id, F64s [n, nodes...]].
fn hold_program(input: &Value) -> Result<Value, String> {
    let key = id_at(input, 0, "the key")?;
    let id = id_at(input, 1, "the program id")?;
    let program = match input.at(2) {
        Value::F64s(f) => f.clone(),
        _ => return Err("the program is a Float64Array".into()),
    };
    mutate(|e| {
        e.programs.insert(id, program);
    }, key);
    Ok(Value::Num(1.0))
}

/// Puts a change in one entry, and tells the held count how many pieces it moved.
fn mutate(change: impl FnOnce(&mut Entry), key: u32) {
    HELD.with(|h| {
        let mut h = h.borrow_mut();
        let was = total(&h);
        change(h.entry(key).or_default());
        let now = total(&h);
        held_changed(was, now);
    });
}

/// Op 104: input [key].
fn drop_entry(input: &Value) -> Result<Value, String> {
    let key = id_at(input, 0, "the key")?;
    HELD.with(|h| {
        let mut h = h.borrow_mut();
        let was = total(&h);
        h.remove(&key);
        let now = total(&h);
        held_changed(was, now);
    });
    Ok(Value::Num(0.0))
}

/// Op 108: input [key, id]. The program's verdicts, or -1 when a piece it needs is not held.
fn run(input: &Value) -> Result<Value, String> {
    let key = id_at(input, 0, "the key")?;
    let id = id_at(input, 1, "the program id")?;
    HELD.with(|h| {
        let h = h.borrow();
        let entry = match h.get(&key) {
            Some(e) => e,
            None => return Ok(Value::Num(-1.0)),
        };
        let program = match entry.programs.get(&id) {
            Some(p) => p,
            None => return Ok(Value::Num(-1.0)),
        };
        match evaluate(entry, program)? {
            Some(bytes) => Ok(Value::Bytes(bytes)),
            None => Ok(Value::Num(-1.0)),
        }
    })
}

/// The verdicts of a program over a snapshot: None when a piece it names is not held.
fn evaluate(entry: &Entry, program: &[f64]) -> Result<Option<Vec<u8>>, String> {
    let n = *program.first().ok_or("the program has no size")? as usize;
    let mut stack: Vec<Vec<u8>> = Vec::new();
    let mut i = 1;
    while i < program.len() {
        let node = program[i] as u32;
        match node {
            1 => {
                let field = program[i + 1] as u32;
                let op = program[i + 2] as usize;
                let wanted = program[i + 3];
                i += 4;
                let col = match entry.cols.get(&field) {
                    Some(c) => c,
                    None => return Ok(None),
                };
                if col.len() != n {
                    return Err("a column is not one per object".into());
                }
                let name = OPS.get(op).ok_or("no such operator")?;
                stack.push(col.iter().map(|&a| num_match(name, a, wanted) as u8).collect());
            }
            2 => {
                let field = program[i + 1] as u32;
                let blob = program[i + 2] as u32;
                let negate = program[i + 3] != 0.0;
                i += 4;
                let (offsets, codes) = match entry.texts.get(&field) {
                    Some(t) => t,
                    None => return Ok(None),
                };
                let table = match entry.blobs.get(&blob) {
                    Some(t) => t,
                    None => return Ok(None),
                };
                if offsets.len() != n + 1 {
                    return Err("the text offsets are not one per object".into());
                }
                let mut out = vec![0u8; n];
                for k in 0..n {
                    let (a, b) = (offsets[k] as usize, offsets[k + 1] as usize);
                    let any = codes[a..b].iter().any(|&c| table.get(c as usize).map_or(false, |&t| t != 0));
                    out[k] = (any != negate) as u8;
                }
                stack.push(out);
            }
            3 | 4 => {
                let k = program[i + 1] as usize;
                i += 2;
                if stack.len() < k {
                    return Err("the program is short of answers".into());
                }
                let items = stack.split_off(stack.len() - k);
                let mut out = vec![if node == 3 { 1u8 } else { 0u8 }; n];
                for item in items {
                    if item.len() != n {
                        return Err("an answer is not one per object".into());
                    }
                    for (o, v) in out.iter_mut().zip(item) {
                        *o = if node == 3 { *o & v } else { *o | v };
                    }
                }
                stack.push(out);
            }
            5 => {
                let v = program[i + 1];
                i += 2;
                stack.push(vec![(v != 0.0) as u8; n]);
            }
            6 => {
                let blob = program[i + 1] as u32;
                i += 2;
                match entry.blobs.get(&blob) {
                    Some(b) => {
                        if b.len() != n {
                            return Err("a blob is not one per object".into());
                        }
                        stack.push(b.clone());
                    }
                    None => return Ok(None),
                }
            }
            _ => return Err(format!("no program node {node}")),
        }
    }
    if stack.len() != 1 {
        return Err("the program does not leave one answer".into());
    }
    Ok(stack.pop())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => num_match_all(input),
        2 => hold_column(input),
        4 => drop_entry(input),
        5 => hold_text(input),
        6 => hold_blob(input),
        7 => hold_program(input),
        8 => run(input),
        _ => Err(format!("no operation {own}")),
    }
}
