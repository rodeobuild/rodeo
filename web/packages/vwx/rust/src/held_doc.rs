//! An opened drawing kept in the module (slice 10): the file's bytes are read once, with the container code in Rust, and
//! its records are kept here under an id the caller gave, so readers run on the held drawing with no copy in. The
//! module keeps at most MAX_OPEN drawings; opening another drops the one used longest ago, and close drops one.
//!
//! Operations (the input is an array, its items the operation's arguments in order):
//!   700 open [bytes, id]            -> { header, createdWith, savedWith, build, units, count }  (keeps the drawing under id)
//!   701 close [id]                  -> null
//!   702 decodeShapes [id]           -> (Shape | null)[]: decodeShape of every drawable record, in record order
//!   703 drawableIndexes [id]        -> Uint32Array: each drawable record's index in record order (what 702 gives, by place)
//!   704 openRecords [id, lengths, bytes] -> count: holds the Model's records under id (a mirror: lengths are each record's
//!                                    byte length, bytes all of them in order; the Model's meta is not kept, no held op reads it)
//!   705 applySplices [id, splices, lengths, bytes] -> count: the Model's splices (flat start, del, add triples, in order, each
//!                                    start where it is before any applies) with the added records' lengths and bytes; drops
//!                                    the worksheet context kept by set_live, which indexes the old records
//!   706 digest [id]                 -> Uint32Array: each record's byte length then its CRC-32, in record order
//! 707 writeHeld [id, header] -> the .vwx bytes of the held drawing, its records written from the module's copy (write_held_op)
//! 708 openRecordsAt [id, lengths, at, size] -> count: as 704, the bytes already in the module at `at` (room rodeo_alloc gave,
//!                                  which the mirror takes over as its arena: open_records_at_op)
//! 704 to 708 share the table with the file-opened drawings (same MAX_OPEN, least recently used dropped). 709 to 719 are free.
//!
//! Each held drawing keeps its tree and Doc (model_doc.rs's with_doc builds them on first use; DocCache below) until its
//! records change: a splice, a close, a newer open dropping it, or an open under its id drops them with it.
//!
//! A drawing the module no longer holds (closed, dropped by a newer open, or lost when the module was renewed) answers
//! "the file was closed" as a hand-off to the TypeScript, so the caller reopens it or reads it in TypeScript.
//! Records are split and hung as the TypeScript's splitRecords and buildTree do (an older layout's converted records
//! included, as the Model reads them from its raw stream): the owner's halves, the kind byte, and records.rs's
//! tree_parents.

use std::cell::{Cell, OnceCell, RefCell};

use crate::container::read_container;
use crate::geometry::{decode_shape, Rec};
use crate::records::{record_sizes, tree_parents};
use rodeo_codecs::bytes::crc32;
use rodeo_format::wasm::{held_changed, to_typescript};
use rodeo_format::{Obj, Value};

/// The most drawings the module keeps at once.
pub const MAX_OPEN: usize = 4;

/// The record types decodeShape turns into shapes (the list the TypeScript's checks filter by: geometry's drawable types).
const DRAWABLE: [u8; 14] = [2, 17, 81, 3, 13, 5, 9, 25, 111, 21, 4, 6, 10, 14];

/// A record's type byte (Rec.type is data[0x19]), its owner's two halves at 0x26 and 0x2a.
const TYPE_AT: usize = 0x19;
const OWNER_LO_AT: usize = 0x26;
const OWNER_HI_AT: usize = 0x2a;

/// What a held drawing keeps its records in.
enum Store {
    /// a file's decompressed record stream (ops 700 on): one buffer, and where each record starts and ends in it
    Stream { raw: Vec<u8>, starts: Vec<usize>, ends: Vec<usize> },
    /// the Model's records (ops 704 on, the mirror): the bytes the caller sent, kept as they came in one buffer (`arena`),
    /// each record a range of it until a splice puts a record in, which is then its own bytes. A record a splice takes
    /// out keeps its place in the arena (it is never freed until the mirror is), so the arena is never reallocated.
    Records { arena: Vec<u8>, recs: Vec<Piece> },
}

/// One of a mirror's records: its range in the arena, or bytes of its own (a record a splice put in).
enum Piece {
    Arena(usize, usize),
    Own(Vec<u8>),
}

impl Piece {
    fn bytes<'a>(&'a self, arena: &'a [u8]) -> &'a [u8] {
        match self {
            Piece::Arena(s, e) => &arena[*s..*e],
            Piece::Own(v) => v,
        }
    }

    fn len(&self) -> usize {
        match self {
            Piece::Arena(s, e) => e - s,
            Piece::Own(v) => v.len(),
        }
    }
}

impl Store {
    fn len(&self) -> usize {
        match self {
            Store::Stream { starts, .. } => starts.len(),
            Store::Records { recs, .. } => recs.len(),
        }
    }

    #[inline]
    fn rec(&self, i: usize) -> &[u8] {
        match self {
            Store::Stream { raw, starts, ends } => &raw[starts[i]..ends[i]],
            Store::Records { arena, recs } => recs[i].bytes(arena),
        }
    }
}

/// A drawing held in the module: its records, the index of each record's holder (-1 for a top-level one), and the
/// drawable records in record order (both found when first asked for, unless a file's stream found them at open).
struct Held {
    id: f64,
    used: u64,
    /// the Doc the last edits let go of, kept to be dropped by the next build (declared before the store, so a Held
    /// dropped whole drops it while the records it points into are there)
    retired: Option<Retired>,
    store: Store,
    /// each record's holder (-1 for a top-level one) and its type, found in one pass over the records
    parents: OnceCell<(Vec<i32>, Vec<u8>)>,
    drawable: OnceCell<Vec<u32>>,
    /// a value the caller keeps with this drawing (worksheet_live's context), dropped with it
    live: Option<Box<dyn std::any::Any>>,
    /// the walk's caches for this drawing (model3d_walk.rs), dropped with it
    memo: crate::model3d_build::model3d_walk::WalkMemo,
    /// the drawing's tree and Doc, or the error building them gave, built on first use (with_doc) and dropped whenever
    /// the records change; it points into `store`, so it goes before the store is touched
    doc: Option<Box<Result<DocCache, String>>>,
    /// the object index from before the drawing's last edits, with the records they changed, kept across them for the
    /// next Doc to patch (model_index.rs's Prior)
    prior: Option<crate::model_index::Prior>,
}

/// A Doc an edit let go of (apply_splices_op), with every record taken out of the store since (the Doc points into
/// them), dropped by the next Doc's build (with_cached_doc) rather than in the edit: dropping a Doc frees its tree and
/// memos, 0.15 ms on a 35,000-record drawing and 0.55 on 147,000, which an edit after the editor's idle rebuild (or any
/// read) paid in its splice. Fields drop in order: the Doc, then the records. A Retired whose records pass
/// RETIRED_MAX_BYTES is dropped in the edit, as before.
struct Retired {
    /// never read: kept only to be dropped
    #[allow(dead_code)]
    doc: Box<Result<DocCache, String>>,
    records: Vec<Piece>,
    bytes: usize,
}

/// The most record bytes a Retired keeps (a long run of edits with no build between drops it then).
const RETIRED_MAX_BYTES: usize = 16 * 1024 * 1024;

/// A held drawing's Links, Tree and Doc (model_doc.rs), kept between calls.
///
/// The Doc borrows the record bytes in the Held's Store and the Links this owns, so it is kept with 'static lifetimes
/// that stand for "as long as this cache lives". That is sound because of one invariant: while a DocCache lives, the
/// Store's record buffers neither move nor change, and the Links are not freed. The buffers are heap allocations (each
/// Vec<u8> of Store::Records, or Store::Stream's raw) that moving the Held does not move; the only code that changes
/// them is apply_splices_op, which takes the cache out of use first (into a Retired, which keeps every record buffer
/// the splices take out until the cache is dropped, so no buffer it points to is freed while it lives; it is never read
/// again, only dropped), and a Held's whole Store goes only with the Held (close, a newer open dropping it, an open
/// under its id), taking the cache with it. The Links are a raw allocation freed in
/// Drop after the Doc. Callers see the Doc only through with_doc's closure, whose lifetimes are its own, so nothing
/// borrowed from it outlives the call.
pub struct DocCache {
    doc: std::mem::ManuallyDrop<crate::model_doc::Doc<'static, 'static>>,
    links: *mut crate::model_tree::Links,
}

impl DocCache {
    fn build(h: &Held) -> Result<DocCache, String> {
        let links = Box::into_raw(Box::new(crate::model_tree::Links::new(h.parents())?));
        // SAFETY: see DocCache: the records and the Links stay where they are, unchanged, while the cache lives
        let links_ref: &'static crate::model_tree::Links = unsafe { &*links };
        let recs: Vec<&'static [u8]> = (0..h.store.len()).map(|i| unsafe { std::mem::transmute::<&[u8], &'static [u8]>(h.store.rec(i)) }).collect();
        let built = crate::model_tree::Tree::with_types(recs, links_ref, h.types().to_vec()).and_then(crate::model_doc::Doc::new);
        match built {
            Ok(doc) => Ok(DocCache { doc: std::mem::ManuallyDrop::new(doc), links }),
            Err(e) => {
                // SAFETY: nothing borrows the Links once the Tree and Doc are gone
                drop(unsafe { Box::from_raw(links) });
                Err(e)
            }
        }
    }
}

impl Drop for DocCache {
    fn drop(&mut self) {
        // SAFETY: the Doc goes first, then the Links it borrowed; nothing else holds either
        unsafe {
            std::mem::ManuallyDrop::drop(&mut self.doc);
            drop(Box::from_raw(self.links));
        }
    }
}

impl Held {
    /// The holder of each record (-1 for a top-level one), as records.rs's tree_parents gives them.
    fn parents(&self) -> &[i32] {
        &self.shape().0
    }

    /// Each record's type, its byte at TYPE_AT (0 for a record too short for one, which no Tree is built of).
    fn types(&self) -> &[u8] {
        &self.shape().1
    }

    fn shape(&self) -> &(Vec<i32>, Vec<u8>) {
        self.parents.get_or_init(|| {
            let n = self.store.len();
            let mut lo = Vec::with_capacity(n);
            let mut hi = Vec::with_capacity(n);
            let mut kind = Vec::with_capacity(n);
            let mut types = Vec::with_capacity(n);
            for i in 0..n {
                let d = self.store.rec(i);
                lo.push(u32_at_or_0(d, OWNER_LO_AT));
                hi.push(u32_at_or_0(d, OWNER_HI_AT));
                let t = d.get(TYPE_AT).copied().unwrap_or(0);
                kind.push(t as u32);
                types.push(t);
            }
            (tree_parents(&lo, &hi, &kind), types)
        })
    }

    /// The records decodeShape gives shapes to, in record order.
    fn drawable(&self) -> &[u32] {
        self.drawable.get_or_init(|| (0..self.store.len()).filter(|&i| DRAWABLE.contains(&self.store.rec(i).get(TYPE_AT).copied().unwrap_or(0))).map(|i| i as u32).collect())
    }
}

/// A record's u32 at `at`, 0 where the record is too short for one (the Model's reads give 0 past a record's end).
fn u32_at_or_0(d: &[u8], at: usize) -> u32 {
    match d.get(at..at + 4) {
        Some(b) => u32::from_le_bytes([b[0], b[1], b[2], b[3]]),
        None => 0,
    }
}

thread_local! {
    static HELD: RefCell<Vec<Held>> = const { RefCell::new(Vec::new()) };
    static CLOCK: Cell<u64> = const { Cell::new(0) };
}

fn tick() -> u64 {
    CLOCK.with(|c| {
        let t = c.get() + 1;
        c.set(t);
        t
    })
}

fn id_of(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("the id of a held drawing is not a number")),
    }
}

fn u32_at(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

/// Operation 700: reads the file (bytes, the container code's read) and keeps its records under `id`.
pub fn open_op(input: &Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().ok_or_else(|| to_typescript("the file is not bytes"))?;
    let id = id_of(input.at(1))?;
    let c = read_container(bytes)?;
    let raw: Vec<u8> = match c.get("raw").as_bytes() {
        Some(b) => b.to_vec(),
        None => return Err(to_typescript("the container has no record stream")),
    };
    let sizes = record_sizes(&raw)?;
    let mut starts = Vec::with_capacity(sizes.len());
    let mut ends = Vec::with_capacity(sizes.len());
    let mut at = 0usize;
    for s in &sizes {
        starts.push(at);
        at += *s as usize;
        ends.push(at);
    }
    let n = starts.len();
    let mut lo = Vec::with_capacity(n);
    let mut hi = Vec::with_capacity(n);
    let mut kind = Vec::with_capacity(n);
    for i in 0..n {
        let d = &raw[starts[i]..ends[i]];
        lo.push(u32_at(d, OWNER_LO_AT));
        hi.push(u32_at(d, OWNER_HI_AT));
        kind.push(d[TYPE_AT] as u32);
    }
    // a file's drawing finds these at open, as it always has (a short record traps here, the TypeScript reads the file)
    let parents = OnceCell::new();
    let types: Vec<u8> = kind.iter().map(|&k| k as u8).collect();
    let _ = parents.set((tree_parents(&lo, &hi, &kind), types));
    let drawable = OnceCell::new();
    let _ = drawable.set((0..n).filter(|&i| DRAWABLE.contains(&raw[starts[i] + TYPE_AT])).map(|i| i as u32).collect::<Vec<u32>>());
    let header = c.get("header").clone();
    let summary = Obj::new()
        .set("header", header)
        .set("createdWith", c.get("createdWith").clone())
        .set("savedWith", c.get("savedWith").clone())
        .set("build", c.get("build").clone())
        .set("units", c.get("units").clone())
        .set("count", n as f64);
    keep(Held { id, used: tick(), store: Store::Stream { raw, starts, ends }, parents, drawable, live: None, memo: Default::default(), doc: None, prior: None, retired: None });
    Ok(summary.into())
}

/// Holds `held` in the table under its id (replacing one with that id), dropping the least recently used one when the
/// table is full.
fn keep(held: Held) {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let before = files.len();
        files.retain(|e| e.id != held.id);
        if files.len() >= MAX_OPEN {
            if let Some(i) = (0..files.len()).min_by_key(|&i| files[i].used) {
                files.remove(i);
            }
        }
        files.push(held);
        held_changed(before, files.len());
    });
}

/// Reads a list of whole numbers (a typed array or a plain number list) as counts: each a non-negative integer below 2^32.
fn counts_of(v: &Value, what: &str) -> Result<Vec<u64>, String> {
    // a Uint32Array's entries are counts already (no list of numbers in between)
    if let Value::U32s(a) = v {
        return Ok(a.iter().map(|&n| n as u64).collect());
    }
    let Some(ns) = v.nums() else {
        return Err(to_typescript(&format!("{what} is not a list of numbers")));
    };
    let mut out = Vec::with_capacity(ns.len());
    for n in ns {
        if !(n >= 0.0 && n <= 4294967295.0 && n.fract() == 0.0) {
            return Err(to_typescript(&format!("{what} has a number that is not a count")));
        }
        out.push(n as u64);
    }
    Ok(out)
}

/// Splits `bytes` into records of the given lengths (in order); the lengths must add up to all of `bytes`.
fn records_of(lengths: &[u64], bytes: &[u8]) -> Result<Vec<Vec<u8>>, String> {
    let mut out = Vec::with_capacity(lengths.len());
    let mut at = 0usize;
    for &l in lengths {
        let end = at.checked_add(l as usize).filter(|&e| e <= bytes.len()).ok_or_else(|| to_typescript("the records' lengths are longer than their bytes"))?;
        out.push(bytes[at..end].to_vec());
        at = end;
    }
    if at != bytes.len() {
        return Err(to_typescript("the records' bytes are longer than their lengths"));
    }
    Ok(out)
}

/// The arena ranges of records of the given lengths over `len` bytes (in order; the lengths must add up to all of them):
/// the same checks as records_of, with no copy.
fn ranges_of(lengths: &[u64], len: usize) -> Result<Vec<Piece>, String> {
    let mut out = Vec::with_capacity(lengths.len());
    let mut at = 0usize;
    for &l in lengths {
        let end = at.checked_add(l as usize).filter(|&e| e <= len).ok_or_else(|| to_typescript("the records' lengths are longer than their bytes"))?;
        out.push(Piece::Arena(at, end));
        at = end;
    }
    if at != len {
        return Err(to_typescript("the records' bytes are longer than their lengths"));
    }
    Ok(out)
}

/// The arena ranges of records laid out by `plan`, triples of a run's record count, its bytes and how its records are
/// cut: 1, by each record's size field (its first eight bytes, u64le: a run of records each of whose field is its
/// length, recordRuns.ts), which must cut the run into exactly that many records ending where it ends; 0, by the next
/// `count` of `lengths`, which must add up to its bytes. The runs fill the arena in order, and use every length. With
/// them, each record's holder and type (Held::shape), read as each record is cut: its header is read once, not again
/// by the first build's pass over every record (the Ladybug sample's 147,423 records, each in its own cache lines).
#[allow(clippy::type_complexity)]
fn ranges_by_plan(plan: &[u64], lengths: &[u64], arena: &[u8]) -> Result<(Vec<Piece>, (Vec<i32>, Vec<u8>)), String> {
    if plan.len() % 3 != 0 {
        return Err(to_typescript("the plan of the records is not count, bytes, cut triples"));
    }
    let total: u64 = plan.chunks(3).map(|t| t[0]).sum();
    let mut out = Vec::with_capacity(total as usize);
    let mut lo = Vec::with_capacity(total as usize);
    let mut hi = Vec::with_capacity(total as usize);
    let mut kind = Vec::with_capacity(total as usize);
    let mut types = Vec::with_capacity(total as usize);
    // as Held::shape reads them
    let mut head = |d: &[u8]| {
        lo.push(u32_at_or_0(d, OWNER_LO_AT));
        hi.push(u32_at_or_0(d, OWNER_HI_AT));
        let t = d.get(TYPE_AT).copied().unwrap_or(0);
        kind.push(t as u32);
        types.push(t);
    };
    let mut at = 0usize;
    let mut next = lengths.iter();
    for t in plan.chunks(3) {
        let (count, bytes, cut) = (t[0], t[1] as usize, t[2]);
        let end = at.checked_add(bytes).filter(|&e| e <= arena.len()).ok_or_else(|| to_typescript("the plan's runs are longer than the records' bytes"))?;
        let made = out.len();
        if cut == 1 {
            let mut p = at;
            while p < end {
                let field = arena.get(p..p + 8).filter(|_| p + 8 <= end).ok_or_else(|| to_typescript("a record of a run without its size field"))?;
                let size = u64::from_le_bytes([field[0], field[1], field[2], field[3], field[4], field[5], field[6], field[7]]);
                if size < 8 || size > (end - p) as u64 {
                    return Err(to_typescript("a record's size field does not fit its run"));
                }
                head(&arena[p..p + size as usize]);
                out.push(Piece::Arena(p, p + size as usize));
                p += size as usize;
            }
        } else {
            let mut p = at;
            for _ in 0..count {
                let l = *next.next().ok_or_else(|| to_typescript("the plan uses more lengths than it was given"))? as usize;
                let e = p.checked_add(l).filter(|&e| e <= end).ok_or_else(|| to_typescript("the records' lengths are longer than their run"))?;
                head(&arena[p..e]);
                out.push(Piece::Arena(p, e));
                p = e;
            }
            if p != end {
                return Err(to_typescript("the records' lengths do not fill their run"));
            }
        }
        if (out.len() - made) as u64 != count {
            return Err(to_typescript("a run holds another number of records than the plan says"));
        }
        at = end;
    }
    if at != arena.len() || next.next().is_some() {
        return Err(to_typescript("the plan's runs do not fill the records' bytes"));
    }
    let parents = tree_parents(&lo, &hi, &kind);
    Ok((out, (parents, types)))
}

/// An argument of a held operation by value (the input's items, taken in place: a missing one reads as undefined).
fn take_arg(items: &mut [Value], i: usize) -> Value {
    match items.get_mut(i) {
        Some(v) => std::mem::replace(v, Value::Undefined),
        None => Value::Undefined,
    }
}

/// Operation 704: holds the Model's records under `id` (input [id, lengths, bytes]); answers their count. The bytes are
/// kept as they were sent (no copy of them per record): the arena the records are ranges of.
pub fn open_records_op(input: Value) -> Result<Value, String> {
    let mut items = match input {
        Value::Arr(v) => v,
        _ => Vec::new(),
    };
    let id = id_of(items.first().unwrap_or(&Value::Undefined))?;
    let lengths = counts_of(items.get(1).unwrap_or(&Value::Undefined), "the record lengths")?;
    let arena = match take_arg(&mut items, 2) {
        Value::Bytes(b) => b,
        v => v.as_bytes().ok_or_else(|| to_typescript("the records' bytes are not bytes"))?.to_vec(),
    };
    let recs = ranges_of(&lengths, arena.len())?;
    let n = recs.len();
    keep(Held { id, used: tick(), store: Store::Records { arena, recs }, parents: OnceCell::new(), drawable: OnceCell::new(), live: None, memo: Default::default(), doc: None, prior: None, retired: None });
    Ok(Value::Num(n as f64))
}

/// Operation 708: as 704, with the records' bytes already in the module, written there by the caller into room that
/// `rodeo_alloc(size)` gave (input [id, lengths, at, size]): the room becomes the mirror's arena as it is, so the records
/// are copied once (the caller's lists straight into the module), not three times (into a buffer of them, the call's
/// message, and the value read from it). The room is taken over before anything else is read, so it is never the
/// caller's to free once this is called, whether this answers or refuses.
pub fn open_records_at_op(input: &Value) -> Result<Value, String> {
    let at = input.at(2).as_f64().unwrap_or(-1.0);
    let size = input.at(3).as_f64().unwrap_or(-1.0);
    if !(at > 0.0 && at.fract() == 0.0 && size >= 0.0 && size.fract() == 0.0 && at + size <= u32::MAX as f64) {
        return Err(to_typescript("the records' room is not where the module put it"));
    }
    // SAFETY: the caller has `at` from rodeo_alloc(size) (format's wasm::alloc: a Vec<u8> of capacity size.max(1),
    // forgotten), written and not freed, and hands it over here: it is owned once, by this Vec.
    let arena = unsafe { Vec::from_raw_parts(at as usize as *mut u8, size as usize, (size as usize).max(1)) };
    let id = id_of(input.at(0))?;
    let lengths = counts_of(input.at(1), "the record lengths")?;
    let parents = OnceCell::new();
    let recs = match input.at(4) {
        Value::Undefined | Value::Null => ranges_of(&lengths, arena.len())?,
        plan => {
            let (recs, shape) = ranges_by_plan(&counts_of(plan, "the plan of the records")?, &lengths, &arena)?;
            let _ = parents.set(shape);
            recs
        }
    };
    let n = recs.len();
    keep(Held { id, used: tick(), store: Store::Records { arena, recs }, parents, drawable: OnceCell::new(), live: None, memo: Default::default(), doc: None, prior: None, retired: None });
    Ok(Value::Num(n as f64))
}

/// Operation 705: applies the Model's splices to the mirror held under `id` (input [id, splices, lengths, bytes]):
/// `splices` are flat start, del, add triples in order, each start where it is before any applies, and the records they
/// add come with `lengths` and `bytes`. Answers the record count after. Drops the context kept by set_live, which indexes
/// the records before the splices, and the 3D walk's caches (see below).
pub fn apply_splices_op(input: &Value) -> Result<Value, String> {
    let id = id_of(input.at(0))?;
    let splices = counts_of(input.at(1), "the splices")?;
    if splices.len() % 3 != 0 {
        return Err(to_typescript("the splices are not start, del, add triples"));
    }
    let lengths = counts_of(input.at(2), "the record lengths")?;
    let bytes = input.at(3).as_bytes().ok_or_else(|| to_typescript("the records' bytes are not bytes"))?;
    let added = records_of(&lengths, bytes)?;
    // the splices in order: each starts at or after the records the one before it put in, and within the list
    let runs: Vec<(usize, usize, usize)> = splices.chunks(3).map(|t| (t[0] as usize, t[1] as usize, t[2] as usize)).collect();
    let total_add: usize = runs.iter().map(|r| r.2).sum();
    if total_add != added.len() {
        return Err(to_typescript("the splices add a different number of records than they give"));
    }
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        // the cached Doc points into the records: it is taken out of use before they are touched, and kept (Retired)
        // with the records they lose until the next build drops it (see DocCache); its object index is kept across the
        // edit, for the next Doc to patch where the records changed
        let old = e.doc.take();
        let Store::Records { arena, recs } = &mut e.store else {
            return Err(to_typescript("the drawing is a file, not a mirror of a Model"));
        };
        let n = recs.len();
        let mut end = 0usize;
        for &(start, del, _) in &runs {
            let stop = match start.checked_add(del) {
                Some(stop) if start >= end && stop <= n => stop,
                _ => return Err(to_typescript("a splice is not in order or not in the records")),
            };
            end = stop;
        }
        // a symbol definition or worksheet taken out: the index reads those from outside the layer, so it is built whole
        let dirty = runs.iter().any(|&(start, del, _)| recs[start..start + del].iter().any(|r| matches!(r.bytes(arena).get(crate::model_tree::TYPE_AT), Some(&16) | Some(&18))));
        // the indexes the old Doc built are kept for the next Doc to patch (the Value index and the PDF index, each apart)
        e.prior = crate::model_index::carry(match old.as_deref() {
            Some(Ok(cache)) => Some(&cache.doc),
            _ => None,
        }, e.prior.take(), &runs, dirty);
        // the added records in order, one group per splice; applied from the last splice back, so each start is as the
        // Model has it (the splices are where the records are before any applies)
        let mut groups: Vec<Vec<Piece>> = Vec::with_capacity(runs.len());
        let mut next = added.into_iter();
        for &(_, _, add) in &runs {
            groups.push(next.by_ref().take(add).map(Piece::Own).collect());
        }
        let mut removed: Vec<Piece> = Vec::new();
        for (&(start, del, _), group) in runs.iter().zip(groups).rev() {
            removed.extend(recs.splice(start..start + del, group));
        }
        let bytes: usize = removed.iter().map(|r| r.len()).sum();
        match (old, e.retired.as_mut()) {
            (Some(doc), _) => e.retired = Some(Retired { doc, records: removed, bytes }),
            (None, Some(r)) if r.bytes + bytes <= RETIRED_MAX_BYTES => {
                r.records.extend(removed);
                r.bytes += bytes;
            }
            (None, Some(_)) => e.retired = None,
            (None, None) => {}
        }
        e.parents = OnceCell::new();
        e.drawable = OnceCell::new();
        e.live = None;
        // the 3D walk's caches are keyed by where a record's bytes sit (model3d_solids.rs ptr_of), and a record put in
        // may sit where a dropped one did, so they go too
        e.memo = Default::default();
        e.used = tick();
        Ok(Value::Num(recs.len() as f64))
    })
}

/// Operation 706: each record's length and CRC-32 in record order, for a check against the Model's datas.
pub fn digest_op(input: &Value) -> Result<Value, String> {
    with_held(input, |h| {
        let n = h.store.len();
        let mut out = Vec::with_capacity(2 * n);
        for i in 0..n {
            let d = h.store.rec(i);
            out.push(d.len() as u32);
            out.push(crc32(d));
        }
        Ok(Value::U32s(out))
    })
}

/// Operation 707 writeHeld [heldId, header] -> the .vwx file of the drawing held under `id`: `header` and the records joined
/// as joinRecords joins them (each record's first eight bytes its length, a little-endian u64), written by container.rs's
/// write_container_with. The same bytes as writeContainer(header, joinRecords(recs)) in the TypeScript, with the records
/// not crossing: they are already in the module (the mirror). The length is written into the stream, not the held record:
/// each record's eight bytes of length, then the rest of its bytes, fed to the writer one record at a time, so the
/// joined stream is never made (its 134 MB Vec on omar's Revit import was the save's largest allocation).
/// A record shorter than eight bytes is the TypeScript's (its DataView write throws there), and so is a header too short.
pub fn write_held_op(input: &Value) -> Result<Value, String> {
    let header = input.at(1).as_bytes().ok_or_else(|| "the header is not bytes".to_string())?;
    with_held(input, |h| {
        let n = h.store.len();
        let mut total = 0usize;
        for i in 0..n {
            let d = h.store.rec(i);
            if d.len() < 8 {
                return Err(to_typescript("a record shorter than its length is the TypeScript's to refuse"));
            }
            total += d.len();
        }
        crate::container::write_container_with(header, total, |put| {
            for i in 0..n {
                let d = h.store.rec(i);
                put(&(d.len() as u64).to_le_bytes());
                put(&d[8..]);
            }
        })
        .map(Value::Bytes)
    })
}

/// Operation 701: drops the drawing held under `id` (nothing when it is not held).
pub fn close_op(input: &Value) -> Result<Value, String> {
    let id = id_of(input.at(0))?;
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let before = files.len();
        files.retain(|e| e.id != id);
        held_changed(before, files.len());
    });
    Ok(Value::Null)
}

/// Runs `f` on the drawing held under `id` (marking it used), or hands the call to the TypeScript when it is not held.
fn with_held<T>(input: &Value, f: impl FnOnce(&Held) -> Result<T, String>) -> Result<T, String> {
    let id = id_of(input.at(0))?;
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        f(e)
    })
}

/// The Rec decodeShape reads for record `i`: its type, its data, and its holder (type and data only, which is all
/// decodeShape reads of a parent; its children are not read by any drawable's decode).
fn view<'a>(h: &'a Held, i: usize) -> Rec<'a> {
    let data = h.store.rec(i);
    let parent = match h.parents()[i] {
        p if p >= 0 => {
            let p = p as usize;
            Some(Box::new(Rec { ty: h.store.rec(p)[TYPE_AT] as f64, data: h.store.rec(p), children: Vec::new(), parent: None }))
        }
        _ => None,
    };
    Rec { ty: data[TYPE_AT] as f64, data, children: Vec::new(), parent }
}

/// Operation 702: decodeShape of every drawable record of the held drawing, in record order.
pub fn decode_shapes_op(input: &Value) -> Result<Value, String> {
    with_held(input, |h| {
        let drawable = h.drawable();
        let mut out = Vec::with_capacity(drawable.len());
        for &i in drawable {
            let shape = decode_shape(&view(h, i as usize))?;
            out.push(match shape {
                Some(s) => s.to_value(),
                None => Value::Null,
            });
        }
        Ok(Value::Arr(out))
    })
}

/// Operation 703: the record index of each drawable record, in the order 702 gives them.
pub fn drawable_indexes_op(input: &Value) -> Result<Value, String> {
    with_held(input, |h| Ok(Value::U32s(h.drawable().to_vec())))
}

/// The module's operations 700 to 708 (lib.rs dispatches 700 to 719 here; 709 to 719 are free).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        700 => open_op(&input),
        701 => close_op(&input),
        702 => decode_shapes_op(&input),
        703 => drawable_indexes_op(&input),
        704 => open_records_op(input),
        705 => apply_splices_op(&input),
        706 => digest_op(&input),
        707 => write_held_op(&input),
        708 => open_records_at_op(&input),
        _ => Err(format!("no held-drawing operation {op}")),
    }
}

/// Runs `f` on the records of the drawing held under `id` (slice 9d's build reads them): each record's bytes, and each
/// record's holder (-1 for a top-level one), as records.rs's tree_parents gives them. The drawing is marked used.
pub fn with_records<T>(id: f64, f: impl FnOnce(&[&[u8]], &[i32]) -> Result<T, String>) -> Result<T, String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        let recs: Vec<&[u8]> = (0..e.store.len()).map(|i| e.store.rec(i)).collect();
        f(&recs, e.parents())
    })
}

/// Runs `f` on the held drawing `id`'s Doc, built on first use and kept until its records change (see DocCache); an
/// error building it is kept too, and given again. The drawing is marked used; a drawing not held hands the call to the
/// TypeScript.
pub fn with_cached_doc<T>(id: f64, f: impl FnOnce(&crate::model_doc::Doc) -> Result<T, String>) -> Result<T, String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        if e.doc.is_none() {
            // the Doc the last edits let go of goes first (its memory is then free for the new one)
            e.retired = None;
            let built = DocCache::build(e);
            // the index kept from before the last edits goes to the new Doc, which patches it when first asked
            if let Ok(c) = &built {
                *c.doc.memo.prior.borrow_mut() = e.prior.take();
            }
            e.doc = Some(Box::new(built));
        }
        match e.doc.as_deref() {
            Some(Ok(c)) => f(&c.doc),
            Some(Err(m)) => Err(m.clone()),
            None => unreachable!("the Doc was just built"),
        }
    })
}

/// Keeps `value` with the drawing held under `id` (the one a caller set before), replacing what was kept there. The
/// drawing's records are not touched; the value goes with the drawing when it is closed or dropped by a newer open.
/// Hands the call to the TypeScript when the drawing is not held.
pub fn set_live<T: 'static>(id: f64, value: T) -> Result<(), String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        e.live = Some(Box::new(value));
        Ok(())
    })
}

/// Runs `f` on the value of type T kept with the drawing held under `id` (marking it used). Hands the call to the
/// TypeScript when the drawing is not held, or when nothing of type T is kept with it.
pub fn with_live<T: 'static, U>(id: f64, f: impl FnOnce(&mut T) -> Result<U, String>) -> Result<U, String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        match e.live.as_mut().and_then(|b| b.downcast_mut::<T>()) {
            Some(v) => f(v),
            None => Err(to_typescript("no live context is kept with the file")),
        }
    })
}

/// Takes the walk's caches of the drawing held under `id` (model3d_walk.rs keeps them with the drawing; put them back with
/// put_memo). The drawing is marked used; a drawing not held hands the call to the TypeScript.
pub fn take_memo(id: f64) -> Result<crate::model3d_build::model3d_walk::WalkMemo, String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        Ok(std::mem::take(&mut e.memo))
    })
}

/// Puts back the walk's caches taken with take_memo (nothing when the drawing has closed meanwhile).
pub fn put_memo(id: f64, memo: crate::model3d_build::model3d_walk::WalkMemo) {
    HELD.with(|h| {
        if let Some(e) = h.borrow_mut().iter_mut().find(|e| e.id == id) {
            e.memo = memo;
        }
    })
}
