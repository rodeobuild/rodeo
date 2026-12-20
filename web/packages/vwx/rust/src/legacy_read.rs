//! legacy.ts's legacyRead in Rust (op 1423): a body that is the older records of `layout`, as 2018+ records, with the kind
//! of body it was and where runs of them start.
//!
//!   1423 legacyRead(layout, body) -> { kind, runs, lengths, blob? } | null
//!
//! legacy.ts builds the records from that: a converted body's out of `blob` (all of them back to back), a 2018 body's out
//! of a copy of the body's start, each a view, so a run's records lie back to back in one buffer as recordRuns.ts says.
//!
//! The records come from legacy::legacy_records, the converter op 61 already routes. The runs are what the TypeScript's
//! slab allocator (slabs() in legacy.ts) gives: a record over 64 KiB has room of its own and starts a run; the others
//! share 8 MiB slabs, and a run starts when a slab is opened or the record before was a big one. The allocator only
//! sees the sizes of the records it gives room to, in order, so the runs follow from the records' lengths. A 2018 body
//! is not converted: its records are one run, or none when there are none.
//!
//! A converter error is handed to the TypeScript (to_typescript), which then throws its own message.

use crate::legacy::{self as lg, Kind, Layout, R};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const SHARED_MAX: usize = 64 << 10;
const SLAB: usize = 8 << 20;

fn layout_of(v: &Value) -> R<Layout> {
    match v.as_str() {
        Some("narrow") => Ok(Layout::Narrow),
        Some("long") => Ok(Layout::Long),
        _ => Err(to_typescript("a layout that is not narrow or long")),
    }
}

/// The runs of the slab allocator (legacy.ts slabs()), as the indices of the records that start them, given the records'
/// lengths in order.
fn slab_runs(recs: &[Vec<u8>]) -> Vec<f64> {
    let mut runs = Vec::new();
    let mut slab_len = 0usize;
    let mut used = 0usize;
    let mut in_slab = false;
    for (made, rec) in recs.iter().enumerate() {
        let n = rec.len();
        if n > SHARED_MAX {
            runs.push(made as f64);
            in_slab = false;
            continue;
        }
        if used + n > slab_len {
            slab_len = SLAB;
            used = 0;
            in_slab = false;
        }
        if !in_slab {
            runs.push(made as f64);
        }
        in_slab = true;
        used += n;
    }
    runs
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1423 => {
            let layout = layout_of(input.at(0))?;
            let body = input.at(1).as_bytes().ok_or_else(|| to_typescript("a body that is not bytes"))?;
            let read = lg::legacy_records(layout, body).map_err(|_| to_typescript("an older body that does not convert"))?;
            Ok(match read {
                None => Value::Null,
                Some((recs, kind)) => {
                    let runs = if kind == Kind::K2018 {
                        if recs.is_empty() {
                            Vec::new()
                        } else {
                            vec![0.0]
                        }
                    } else {
                        slab_runs(&recs)
                    };
                    let lengths: Vec<u32> = recs.iter().map(|r| r.len() as u32).collect();
                    // the records come back as their lengths and, for a converted body, one buffer of them all back to
                    // back; the TypeScript cuts each record out of it as a view, so every run's records lie back to back
                    // in one buffer (HeldMirror.open copies a run with one set). A 2018 body's records are the body's own
                    // bytes from its start, so only their lengths cross and the TypeScript takes them out of the body.
                    let mut out = Obj::new()
                        .set("kind", Value::Str(kind.name().to_string()))
                        .set("runs", Value::Nums(runs))
                        .set("lengths", Value::U32s(lengths));
                    if kind != Kind::K2018 {
                        let total: usize = recs.iter().map(|r| r.len()).sum();
                        let mut blob = Vec::with_capacity(total);
                        for r in &recs {
                            blob.extend_from_slice(r);
                        }
                        out = out.set("blob", Value::Bytes(blob));
                    }
                    out.into()
                }
            })
        }
        _ => Err(format!("no legacy_read op {op}")),
    }
}
