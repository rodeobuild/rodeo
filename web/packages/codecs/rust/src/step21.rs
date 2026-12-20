//! ../../src/step21.ts in Rust: stepString, step for step: quotes doubled, backslashes escaped, each code point past
//! printable ASCII as \X2\ hex (\X4\ past the Basic Multilingual Plane), in quotes.
//!
//! Operations (op 1400 + these): 0 stepString(s) → string.

use rodeo_format::Value;

/// A STEP string of `s`, in its quotes.
pub fn step_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('\'');
    for ch in s.chars() {
        let c = ch as u32;
        if ch == '\'' {
            out.push_str("''");
        } else if ch == '\\' {
            out.push_str("\\\\");
        } else if (0x20..0x7f).contains(&c) {
            out.push(ch);
        } else if c <= 0xffff {
            out.push_str(&format!("\\X2\\{:04X}\\X0\\", c));
        } else {
            out.push_str(&format!("\\X4\\{:08X}\\X0\\", c));
        }
    }
    out.push('\'');
    out
}

/// The module's operations, for @rodeo.build/codecs' index.ts (op 0 listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(Value::Str(step_string(input.at(0).as_str().expect("string")))),
        _ => Err(format!("no operation {}", 1400 + op)),
    }
}
