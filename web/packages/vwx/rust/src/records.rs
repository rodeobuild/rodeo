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
    let mut p = Parents::with_capacity(lo.len());
    for i in 0..lo.len() {
        p.push(lo[i], hi[i], kind[i]);
    }
    p.done()
}

/// tree_parents a record at a time, in record order (held_doc.rs's ranges_by_plan feeds it as it cuts the records, so
/// no array of every record's owner and type is made and read again).
pub struct Parents {
    parents: Vec<i32>,
    // each open list: its owner's halves, and the index of the record holding it (-1 for none)
    stack: Vec<(u32, u32, i64)>,
    // the index of the first record pushed (resume's: the pass goes on from a record after the first)
    base: usize,
}

/// A Parents pass's open lists after some records (Parents::stack), to go on from there (Parents::resume).
pub type Open = Vec<(u32, u32, i64)>;

impl Parents {
    pub fn with_capacity(n: usize) -> Self {
        Parents { parents: Vec::with_capacity(n), stack: Vec::new(), base: 0 }
    }

    /// A pass going on from record `base`, with the open lists a pass had after the records before it (its holders
    /// from here are the ones that pass would give; done gives only theirs).
    pub fn resume(base: usize, stack: Open) -> Self {
        Parents { parents: Vec::new(), stack, base }
    }

    /// The open lists after the records pushed so far.
    pub fn stack(&self) -> &Open {
        &self.stack
    }

    /// The index of the next record.
    pub fn at(&self) -> usize {
        self.base + self.parents.len()
    }

    /// The holder found for the last record pushed.
    pub fn last(&self) -> Option<i32> {
        self.parents.last().copied()
    }

    /// The next record: its owner's halves and its type.
    #[inline]
    pub fn push(&mut self, l: u32, h: u32, kind: u32) {
        let i = self.base + self.parents.len();
        let stack = &mut self.stack;
        let same_as_top = matches!(stack.last(), Some(&(sl, sh, _)) if sl == l && sh == h);
        if !same_as_top {
            match stack.iter().rposition(|&(sl, sh, _)| sl == l && sh == h) {
                Some(k) => stack.truncate(k + 1),
                None => stack.push((l, h, if i > 0 { i as i64 - 1 } else { -1 })),
            }
        }
        let parent = stack.last().map_or(-1, |t| t.2);
        self.parents.push(parent as i32);
        if kind == 0 {
            stack.pop();
        }
    }

    pub fn done(self) -> Vec<i32> {
        self.parents
    }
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
