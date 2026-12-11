//! The record stream, step for step from ../../src/records.ts: splitRecords (the sizes of the records in a stream, and
//! the errors), buildTree (each record's parent, by the owner pointers' stack walk) and joinRecords (each record's size
//! field written, then the records joined). The TypeScript makes its Rec objects from these; the Rec class, the
//! children lists, rehang and the GUIDs stay TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;

fn hex(n: usize) -> String {
    format!("0x{:x}", n)
}

/// splitRecords, as sizes: each record's size (its first u64), in stream order. The records' bytes are the TypeScript's
/// to copy: the sizes tell where each one ends.
pub fn record_sizes(raw: &[u8]) -> Result<Vec<f64>, String> {
    let mut out: Vec<f64> = Vec::new();
    let mut pos = 0usize;
    while pos < raw.len() {
        if pos + 8 > raw.len() {
            return Err(format!("truncated record header at stream offset {}", hex(pos)));
        }
        let mut b = [0u8; 8];
        b.copy_from_slice(&raw[pos..pos + 8]);
        // Number(u64): rounded to the nearest double, as JavaScript rounds it
        let size = u64::from_le_bytes(b) as f64;
        if size < 0x50 as f64 || pos as f64 + size > raw.len() as f64 {
            return Err(format!("bad record size {} at stream offset {}", js::num_to_string(size), hex(pos)));
        }
        out.push(size);
        pos += size as usize;
    }
    Ok(out)
}

/// buildTree's parents: for each record (its owner's two 32-bit halves `lo` and `hi`, and its type `kind`), the index of
/// the record that holds it, or -1 for a top-level one. The stack of open lists is walked as buildTree walks it.
pub fn tree_parents(lo: &[u32], hi: &[u32], kind: &[u32]) -> Vec<i32> {
    let n = lo.len();
    let mut parents = vec![-1i32; n];
    // each open list: its owner's halves, and the index of the record holding it (-1 for none)
    let mut stack: Vec<(u32, u32, i64)> = Vec::new();
    for i in 0..n {
        let (l, h) = (lo[i], hi[i]);
        let same_as_top = matches!(stack.last(), Some(&(sl, sh, _)) if sl == l && sh == h);
        if !same_as_top {
            match stack.iter().rposition(|&(sl, sh, _)| sl == l && sh == h) {
                Some(k) => stack.truncate(k + 1),
                None => stack.push((l, h, if i > 0 { i as i64 - 1 } else { -1 })),
            }
        }
        let parent = stack.last().map_or(-1, |t| t.2);
        parents[i] = parent as i32;
        if kind[i] == 0 {
            stack.pop();
        }
    }
    parents
}

/// joinRecords: each record's first eight bytes set to its own length (u64le), the records joined in order. A record
/// shorter than its size field is the TypeScript's to refuse (DataView's error), so it is handed over.
pub fn join_records(recs: &[&[u8]]) -> Result<Vec<u8>, String> {
    let total: usize = recs.iter().map(|r| r.len()).sum();
    let mut out: Vec<u8> = Vec::with_capacity(total);
    for r in recs {
        if r.len() < 8 {
            return Err(to_typescript("a record shorter than its size field is the TypeScript's to refuse"));
        }
        out.extend_from_slice(&(r.len() as u64).to_le_bytes());
        out.extend_from_slice(&r[8..]);
    }
    Ok(out)
}
