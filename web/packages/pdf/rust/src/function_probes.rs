//! The probes of read.ts's functions (lib.rs routes operations 50 to 53 here), compared with the TypeScript in
//! src/pdfPaintPartsWasm.check.ts.
//!   50 [bytes, objectNumber, x]:          evalFunction of the PDF's object (function.rs)
//!   51 [bytes, objectNumber, x]:          functionOutputs of the PDF's object
//!   52 [program, inputs, outs]:           psProgram, then runPs
//!   53 [bytes, objectNumbers, xLists]:    evalFunction of each object at each point, objects outer, points inner (one
//!                                         open, so a batch of many points costs one call)

use crate::file::{Obj, Ref, Reader};
use crate::function::{eval_function, function_outputs, ps_program, run_ps};
use crate::util::handed;
use rodeo_format::Value;

fn nums_arg(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::Nums(n) => Ok(n.clone()),
        Value::Arr(a) => a
            .iter()
            .map(|x| match x {
                Value::Num(n) => Ok(*n),
                _ => Err(handed()),
            })
            .collect(),
        _ => Err(handed()),
    }
}

fn nums_value(v: Option<Vec<f64>>) -> Value {
    match v {
        Some(n) => Value::Nums(n),
        None => Value::Null,
    }
}

fn bytes_arg(v: &Value) -> Result<Vec<u8>, String> {
    match v {
        Value::Bytes(b) => Ok(b.clone()),
        _ => Err(handed()),
    }
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        50 | 51 => {
            let bytes = bytes_arg(input.at(0))?;
            let num = match input.at(1) {
                Value::Num(n) => *n,
                _ => return Err(handed()),
            };
            let x = nums_arg(input.at(2))?;
            let mut r = Reader::new(bytes);
            r.open()?;
            let fo = Obj::Ref(Ref { num, gen: 0.0 });
            let out = if op == 50 {
                eval_function(&mut r, &fo, &x)?
            } else {
                function_outputs(&mut r, &fo, &x)?
            };
            Ok(nums_value(out))
        }
        52 => {
            let bytes = bytes_arg(input.at(0))?;
            let inputs = nums_arg(input.at(1))?;
            let outs = match input.at(2) {
                Value::Num(n) if n.is_finite() && *n >= 0.0 && n.fract() == 0.0 => *n as usize,
                _ => return Err(handed()),
            };
            match ps_program(&bytes) {
                Some(prog) => Ok(nums_value(run_ps(&prog, &inputs, outs))),
                None => Ok(Value::Null),
            }
        }
        53 => {
            let bytes = bytes_arg(input.at(0))?;
            let nums = nums_arg(input.at(1))?;
            let xs: Vec<Vec<f64>> = match input.at(2) {
                Value::Arr(a) => a.iter().map(nums_arg).collect::<Result<_, _>>()?,
                _ => return Err(handed()),
            };
            let mut r = Reader::new(bytes);
            r.open()?;
            let mut out = Vec::with_capacity(nums.len() * xs.len());
            for &num in &nums {
                let fo = Obj::Ref(Ref { num, gen: 0.0 });
                for x in &xs {
                    out.push(nums_value(eval_function(&mut r, &fo, x)?));
                }
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}
