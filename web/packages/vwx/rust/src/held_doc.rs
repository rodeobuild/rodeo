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
//!   705 applySplices [id, splices, lengths, bytes, kept?] -> count: the Model's splices (flat start, del, add triples, in
//!                                    order, each start where it is before any applies) with the added records' lengths and
//!                                    bytes; drops the worksheet context kept by set_live, which indexes the old records. The
//!                                    Doc is patched through the edit where it can be (patch_doc, shift_doc) and let go of
//!                                    otherwise; with `kept` true the answer is [count, 1 when it was kept or 0]
//!   706 digest [id]                 -> Uint32Array: each record's byte length then its CRC-32, in record order
//! 707 writeHeld [id, header] -> the .vwx bytes of the held drawing, its records written from the module's copy (write_held_op)
//! 708 openRecordsAt [id, lengths, at, size] -> count: as 704, the bytes already in the module at `at` (room rodeo_alloc gave,
//!                                  which the mirror takes over as its arena: open_records_at_op)
//! 709 shapeCheck [id] -> string[]: where the held drawing's kept holders, owner halves, marks, and (its Doc built) Links,
//!                                  records and tables differ from ones found fresh from its records ([] when none: the
//!                                  checks' view of patch_doc and shift_doc, shape_check_op)
//! 704 to 709 share the table with the file-opened drawings (same MAX_OPEN, least recently used dropped). 710 to 719 are free.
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
    /// each record's owner halves (OWNER_LO_AT, OWNER_HI_AT) as the holders were found from them, kept so an edit that
    /// adds or takes out records finds the holders again without reading every record (shift_doc); set with `parents`
    owners: OnceCell<Owners>,
    /// how many edits shift_doc has patched the Doc through since it was last read (with_cached_doc): past
    /// SHIFT_UNREAD_MAX the next lets it go, so edits nothing reads between cost one build, as before, not a patch each
    unread: u8,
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
    doc: Option<Box<Result<DocCache, String>>>,
    /// the memos of a Doc an edit patched (patch_doc), which may point into the records it took out: never read
    #[allow(dead_code)]
    memo: Option<crate::model_doc::DocMemo<'static>>,
    /// the Links of a Doc an edit patched (shift_doc), which its memos may have read: never read
    #[allow(dead_code)]
    links: Option<Box<crate::model_tree::Links>>,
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
            if matches!(self.store, Store::Records { .. }) {
                let (parents, marks) = holders_marked(&lo, &hi, &types);
                let _ = self.owners.set(Owners { lo, hi, marks });
                return (parents, types);
            }
            (tree_parents(&lo, &hi, &kind), types)
        })
    }

    /// The records decodeShape gives shapes to, in record order.
    fn drawable(&self) -> &[u32] {
        self.drawable.get_or_init(|| (0..self.store.len()).filter(|&i| DRAWABLE.contains(&self.store.rec(i).get(TYPE_AT).copied().unwrap_or(0))).map(|i| i as u32).collect())
    }
}

/// Each record's owner halves, as the holders were found from them, and the holder pass's open lists every MARK_EVERY
/// records (marks: (record, the open lists before it), found when an edit first needs them), so an edit that puts
/// records in or takes them out finds the holders again from the mark before it (shift_doc), not from the first record.
struct Owners {
    lo: Vec<u32>,
    hi: Vec<u32>,
    marks: Vec<(usize, crate::records::Open)>,
}

/// shift_doc patches a Doc through an edit that takes out and puts in at most 1/SHIFT_MAX_PART of the records (an undo
/// of 22,808 of a drawing's 35,145 records took 10.7 ms to patch, against about 1 to build again).
const SHIFT_MAX_PART: usize = 8;

/// How many edits shift_doc patches the Doc through with no read between (a patch is a fifth to a tenth of a build on
/// the largest public sample, 0.35 to 0.73 ms against 3.6, so four unread ones cost less than the build they save).
const SHIFT_UNREAD_MAX: u8 = 4;

/// How far apart shift_doc's marks are (the most records its holder pass reads before the edit's first record).
const MARK_EVERY: usize = 1024;
/// How many records past an edit shift_doc's holder pass reads for the old and new passes' open lists to agree, before
/// it finds every holder after the edit again instead.
const SYNC_MAX: usize = 4096;

/// The holders of records with these owner halves and types (tree_parents), with the pass's marks.
fn holders_marked(lo: &[u32], hi: &[u32], types: &[u8]) -> (Vec<i32>, Vec<(usize, crate::records::Open)>) {
    let n = lo.len();
    let mut p = crate::records::Parents::with_capacity(n);
    let mut marks = Vec::with_capacity(n / MARK_EVERY + 1);
    for i in 0..n {
        if i % MARK_EVERY == 0 {
            marks.push((i, p.stack().clone()));
        }
        p.push(lo[i], hi[i], types[i] as u32);
    }
    if marks.is_empty() {
        marks.push((0, Vec::new()));
    }
    (p.done(), marks)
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
    keep(Held { id, used: tick(), store: Store::Stream { raw, starts, ends }, parents, owners: OnceCell::new(), unread: 0, drawable, live: None, memo: Default::default(), doc: None, prior: None, retired: None });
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
fn ranges_by_plan(plan: &[u64], lengths: &[u64], arena: &[u8]) -> Result<(Vec<Piece>, (Vec<i32>, Vec<u8>), Owners), String> {
    if plan.len() % 3 != 0 {
        return Err(to_typescript("the plan of the records is not count, bytes, cut triples"));
    }
    let total: u64 = plan.chunks(3).map(|t| t[0]).sum();
    let mut out = Vec::with_capacity(total as usize);
    let mut parents = crate::records::Parents::with_capacity(total as usize);
    let mut types = Vec::with_capacity(total as usize);
    let mut lo = Vec::with_capacity(total as usize);
    let mut hi = Vec::with_capacity(total as usize);
    let mut marks = Vec::with_capacity(total as usize / MARK_EVERY + 1);
    // as Held::shape reads them, the holders found as the records come (records.rs's Parents), with shift_doc's marks
    let mut head = |d: &[u8]| {
        let t = d.get(TYPE_AT).copied().unwrap_or(0);
        let (l, h) = (u32_at_or_0(d, OWNER_LO_AT), u32_at_or_0(d, OWNER_HI_AT));
        if types.len() % MARK_EVERY == 0 {
            marks.push((types.len(), parents.stack().clone()));
        }
        parents.push(l, h, t as u32);
        types.push(t);
        lo.push(l);
        hi.push(h);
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
    Ok((out, (parents.done(), types), Owners { lo, hi, marks }))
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
    keep(Held { id, used: tick(), store: Store::Records { arena, recs }, parents: OnceCell::new(), owners: OnceCell::new(), unread: 0, drawable: OnceCell::new(), live: None, memo: Default::default(), doc: None, prior: None, retired: None });
    Ok(Value::Num(n as f64))
}

/// Operation 708: as 704, with the records' bytes already in the module, written there by the caller into room that
/// `rodeo_alloc(size)` gave (input [id, lengths, at, size]): the room becomes the mirror's arena as it is, so the records
/// are copied once (the caller's lists straight into the module), not three times (into a buffer of them, the call's
/// message, and the value read from it). The room is taken over before anything else is read, so it is never the
/// caller's to free once this is called, whether this answers or refuses.
pub fn open_records_at_op(input: &Value) -> Result<Value, String> {
    let id = id_of(input.at(0))?;
    let h = room_held(id, input.at(1), input.at(2), input.at(3), input.at(4))?;
    let n = h.store.len();
    keep(h);
    Ok(Value::Num(n as f64))
}

/// The records in the module's room (open_records_at_op's input after the id: the lengths, the room's `at` and `size`, the
/// plan or null), as a Held the caller keeps (keep) or runs on and lets go (with_room_doc). The room is taken over before
/// anything else is read, so it is never the caller's to free once this is called, whether this answers or refuses.
fn room_held(id: f64, lengths: &Value, at: &Value, size: &Value, plan: &Value) -> Result<Held, String> {
    let at = at.as_f64().unwrap_or(-1.0);
    let size = size.as_f64().unwrap_or(-1.0);
    if !(at > 0.0 && at.fract() == 0.0 && size >= 0.0 && size.fract() == 0.0 && at + size <= u32::MAX as f64) {
        return Err(to_typescript("the records' room is not where the module put it"));
    }
    // SAFETY: the caller has `at` from rodeo_alloc(size) (format's wasm::alloc: a Vec<u8> of capacity size.max(1),
    // forgotten), written and not freed, and hands it over here: it is owned once, by this Vec.
    let arena = unsafe { Vec::from_raw_parts(at as usize as *mut u8, size as usize, (size as usize).max(1)) };
    let lengths = counts_of(lengths, "the record lengths")?;
    let parents = OnceCell::new();
    let owners = OnceCell::new();
    let recs = match plan {
        Value::Undefined | Value::Null => ranges_of(&lengths, arena.len())?,
        plan => {
            let (recs, shape, halves) = ranges_by_plan(&counts_of(plan, "the plan of the records")?, &lengths, &arena)?;
            let _ = parents.set(shape);
            let _ = owners.set(halves);
            recs
        }
    };
    Ok(Held { id, used: tick(), store: Store::Records { arena, recs }, parents, owners, unread: 0, drawable: OnceCell::new(), live: None, memo: Default::default(), doc: None, prior: None, retired: None })
}

/// Runs `f` on a Doc built for this call alone from the records in the module's room (room_held's inputs). The records and
/// the Doc are dropped before this returns and no table keeps them, so the module holds nothing of the drawing after the
/// call (the one-shot exports, pdf_write/gather.rs's export_once).
pub fn with_room_doc<T>(lengths: &Value, at: &Value, size: &Value, plan: &Value, f: impl FnOnce(&crate::model_doc::Doc) -> Result<T, String>) -> Result<T, String> {
    let mut h = room_held(0.0, lengths, at, size, plan)?;
    let built = DocCache::build(&h);
    h.doc = Some(Box::new(built));
    let out = match h.doc.as_deref() {
        Some(Ok(c)) => f(&c.doc),
        Some(Err(m)) => Err(m.clone()),
        None => unreachable!("the Doc was just built"),
    };
    // the Doc points into the records: it goes first
    h.doc = None;
    out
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
    // a fifth input `true`: the answer is [count, 1 when the Doc was kept (patched) or 0], for the mirror's `built`
    let answer_kept = matches!(input.at(4), Value::Bool(true));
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
        let (like, keep_doc, dirty, shift) = {
            let Store::Records { arena, recs } = &e.store else {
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
            let like = like_for_like(arena, recs, &runs, &added);
            let keep_doc = like
                && matches!(e.doc.as_deref(), Some(Ok(_)))
                && e.parents.get().is_some_and(|(parents, _)| tables_untouched(arena, recs, parents, &runs, &added));
            // records added or taken out: the Doc may be kept by shift_doc when none of them is one its tables read
            let shift = !like
                && matches!(e.doc.as_deref(), Some(Ok(_)))
                && !runs.is_empty()
                // an edit of a large part of the records is as quick to build again from them
                && runs.iter().map(|r| r.1 + r.2).sum::<usize>() <= n / SHIFT_MAX_PART
                && e.unread < SHIFT_UNREAD_MAX
                && e.owners.get().is_some_and(|o| o.lo.len() == n)
                && e.parents.get().is_some_and(|(parents, _)| parents.len() == n)
                && added.iter().all(|d| d.len() >= crate::model_tree::MIN_RECORD);
            (like, keep_doc, dirty, shift)
        };
        let added_heads: Vec<(u32, u32, u8)> = if shift { added.iter().map(|d| (u32_at_or_0(d, OWNER_LO_AT), u32_at_or_0(d, OWNER_HI_AT), d[TYPE_AT])).collect() } else { Vec::new() };
        if keep_doc {
            let count = patch_doc(e, &runs, added, dirty)?;
            return Ok(if answer_kept { Value::Nums(vec![count as f64, 1.0]) } else { Value::Num(count as f64) });
        }
        // the cached Doc points into the records: it is taken out of use before they are touched, and kept (Retired)
        // with the records they lose until the next build drops it (see DocCache); its object index is kept across the
        // edit, for the next Doc to patch where the records changed
        let old = e.doc.take();
        let Store::Records { arena: _, recs } = &mut e.store else {
            return Err(to_typescript("the drawing is a file, not a mirror of a Model"));
        };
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
        let old = if shift {
            match shift_doc(e, old, &runs, &added_heads) {
                Ok(()) => {
                    // the Doc stays, patched: its old memos and Links go aside with the records taken out
                    let r = e.retired.as_mut().expect("shift_doc sets it");
                    r.records = removed;
                    r.bytes = bytes;
                    // the indexes carried from the old Doc above go to the kept one, which patches them when first asked
                    if let Some(Ok(c)) = e.doc.as_deref() {
                        *c.doc.memo.prior.borrow_mut() = e.prior.take();
                    }
                    e.drawable = OnceCell::new();
                    e.live = None;
                    e.memo = Default::default();
                    e.used = tick();
                    e.unread += 1;
                    let count = e.store.len() as f64;
                    return Ok(if answer_kept { Value::Nums(vec![count, 1.0]) } else { Value::Num(count) });
                }
                Err(old) => old,
            }
        } else {
            old
        };
        let Store::Records { recs, .. } = &e.store else { unreachable!("a mirror's records") };
        match (old, e.retired.as_mut()) {
            (Some(doc), _) => e.retired = Some(Retired { doc: Some(doc), memo: None, links: None, records: removed, bytes }),
            (None, Some(r)) if r.bytes + bytes <= RETIRED_MAX_BYTES => {
                r.records.extend(removed);
                r.bytes += bytes;
            }
            (None, Some(_)) => e.retired = None,
            (None, None) => {}
        }
        // records swapped one for one, each with its type and owner fields, leave the holders and types as they were
        // (shift_doc, when it gave the Doc back, found them already)
        if !like && !shift {
            e.parents = OnceCell::new();
            e.owners = OnceCell::new();
        }
        if !like {
            e.drawable = OnceCell::new();
        }
        e.live = None;
        // the 3D walk's caches are keyed by where a record's bytes sit (model3d_solids.rs ptr_of), and a record put in
        // may sit where a dropped one did, so they go too
        e.memo = Default::default();
        e.used = tick();
        let count = recs.len() as f64;
        Ok(if answer_kept { Value::Nums(vec![count, 0.0]) } else { Value::Num(count) })
    })
}

/// After an edit that put records in or took them out (`runs`, the store already spliced; `heads`, each added record's
/// owner halves and type): the holders found again, from the mark before the edit's first record to where the old and
/// new passes' open lists agree (each holder after that is the old one, moved), or past SYNC_MAX records from every
/// mark on. The Doc `old` is kept when every record the edit left keeps its holder (moved, or the record put in at a
/// taken-out holder's place), and a record put in or taken out is top-level only in place of another: then its tree's
/// records, types and Links follow the splices, its roots and symbols move with them, the tables Doc::new reads are
/// read again (retable), its memos and old Links go aside (in `e.retired`, its records set by the caller), and it goes
/// back in `e.doc`. Otherwise it comes back to be let go of as before. Either way the holders, types, owner halves and
/// marks kept are the new records'.
#[allow(clippy::type_complexity)]
fn shift_doc(e: &mut Held, old: Option<Box<Result<DocCache, String>>>, runs: &[(usize, usize, usize)], heads: &[(u32, u32, u8)]) -> Result<(), Option<Box<Result<DocCache, String>>>> {
    let (Some((old_par, mut types)), Some(mut own)) = (e.parents.take(), e.owners.take()) else {
        return Err(old);
    };
    let n_old = old_par.len();
    if own.marks.is_empty() {
        own.marks = holders_marked(&own.lo, &own.hi, &types).1;
    }
    let touched = |ty: u8| runs.iter().any(|&(s, d, _)| types[s..s + d].contains(&ty)) || heads.iter().any(|h| h.2 == ty);
    let (touched_symbols, touched_formats, touched_classes) = (touched(16), touched(47), touched(94) || touched(57));
    // where each old record now sits: (old start, old end, shift after) per splice; a record taken out is held by the
    // record put in at its place in the same splice, if any
    let mut acc = 0isize;
    let bounds: Vec<(usize, usize, isize, usize)> = runs
        .iter()
        .map(|&(s, d, a)| {
            let at = (s as isize + acc) as usize;
            acc += a as isize - d as isize;
            (s, s + d, acc, at + a.min(d))
        })
        .collect();
    let net = acc;
    let hold = |p: usize| -> Option<usize> {
        let r = bounds.partition_point(|b| b.0 <= p);
        if r == 0 {
            return Some(p);
        }
        let (s, end, shift, swap_end) = bounds[r - 1];
        if p < end {
            let at = (s as isize + shift - (runs[r - 1].2 as isize - runs[r - 1].1 as isize)) as usize;
            let q = at + (p - s);
            return if q < swap_end { Some(q) } else { None };
        }
        Some((p as isize + shift) as usize)
    };
    let held = |p: i32| -> i32 {
        if p < 0 {
            -1
        } else {
            hold(p as usize).map_or(-2, |q| q as i32)
        }
    };
    let first = runs[0].0;
    // an old record the edit left: how far it moved (it is past the splices before it, so the shift after the last)
    let shift_at = |o: usize| -> isize {
        let r = bounds.partition_point(|b| b.0 <= o);
        if r == 0 { 0 } else { bounds[r - 1].2 }
    };
    let agree = |np: &crate::records::Parents, op: &crate::records::Parents| {
        np.stack().len() == op.stack().len() && np.stack().iter().zip(op.stack()).all(|(a, b)| a.0 == b.0 && a.1 == b.1 && a.2 == held(b.2 as i32) as i64)
    };
    // the holder passes, old and new, in windows: each from a mark (or on from where the passes last agreed) through
    // one splice or more, on at least one record the edit left, to where their open lists agree; between windows each
    // holder is the old one, moved. A window that runs past SYNC_MAX records after its last splice gives up: then every
    // holder is found again.
    let (lo, hi) = (&own.lo, &own.hi);
    let mut wins: Vec<(usize, usize, Vec<i32>)> = Vec::new();
    let mut passes: Option<(crate::records::Parents, crate::records::Parents, usize)> = None;
    let mut i = 0usize;
    let mut k_head = 0usize;
    let mut r = 0usize;
    let mut synced = true;
    'runs: while r < runs.len() {
        let (s, d, a) = runs[r];
        let m = own.marks.partition_point(|mk| mk.0 <= s) - 1;
        let mark = own.marks[m].0;
        if passes.is_none() || mark > i {
            if let Some((_, np, from)) = passes.take() {
                wins.push((from, i, np.done()));
            }
            let open = &own.marks[m].1;
            let moved: Option<crate::records::Open> = open.iter().map(|&(l, h, o)| match held(o as i32) {
                -2 => None,
                q => Some((l, h, q as i64)),
            }).collect();
            let Some(moved) = moved else {
                synced = false;
                break;
            };
            passes = Some((crate::records::Parents::resume(mark, open.clone()), crate::records::Parents::resume((mark as isize + shift_at(mark)) as usize, moved), mark));
            i = mark;
        }
        let (op, np, _) = passes.as_mut().expect("just set");
        for o in i..s {
            op.push(lo[o], hi[o], types[o] as u32);
            np.push(lo[o], hi[o], types[o] as u32);
        }
        for o in s..s + d {
            op.push(lo[o], hi[o], types[o] as u32);
        }
        for h in &heads[k_head..k_head + a] {
            np.push(h.0, h.1, h.2 as u32);
        }
        k_head += a;
        i = s + d;
        r += 1;
        let limit = i.saturating_add(SYNC_MAX).min(n_old);
        while i < n_old {
            if r < runs.len() && i == runs[r].0 {
                continue 'runs;
            }
            if i >= limit {
                synced = false;
                break 'runs;
            }
            op.push(lo[i], hi[i], types[i] as u32);
            np.push(lo[i], hi[i], types[i] as u32);
            i += 1;
            if agree(np, op) {
                break;
            }
        }
    }
    if synced {
        if let Some((_, np, from)) = passes.take() {
            wins.push((from, i, np.done()));
        }
    }
    let removed_types: Vec<u8> = runs.iter().flat_map(|&(s, d, _)| types[s..s + d].iter().copied()).collect();
    // the owner halves and types put in (from the last splice back, so each start is as before any)
    let mut k_end = heads.len();
    for &(s, d, a) in runs.iter().rev() {
        let hs = &heads[k_end - a..k_end];
        k_end -= a;
        own.lo.splice(s..s + d, hs.iter().map(|h| h.0));
        own.hi.splice(s..s + d, hs.iter().map(|h| h.1));
        types.splice(s..s + d, hs.iter().map(|h| h.2));
    }
    let n = own.lo.len();
    let doc_ok = matches!(old.as_deref(), Some(Ok(_)));
    // a window's new holders by new place (the windows hold every splice)
    let new_wins: Vec<(usize, &[i32])> = wins.iter().map(|(from, _, mid)| ((*from as isize + shift_at(*from)) as usize, mid.as_slice())).collect();
    let in_wins = |j: usize| -> i32 {
        for &(at, mid) in &new_wins {
            if j >= at && j < at + mid.len() {
                return mid[j - at];
            }
        }
        -3
    };
    let (par, keep, what) = if synced {
        let keep = doc_ok && new_wins.iter().all(|&(at, mid)| holds_kept(runs, &old_par, at, at + mid.len(), &in_wins, &held));
        let what = retable_for(runs, &old_par, &in_wins, &removed_types, heads);
        // the old holders moved in place: in each stretch the edit left, a holder in the same stretch by its shift, one
        // before the edit's first record not at all, any other as `held` gives
        let mut par = old_par;
        let fix = |par: &mut [i32], from: usize, to: usize, sh: isize| {
            let (f, l, sh) = (first as i32, from as i32, sh as i32);
            for p in &mut par[from..to] {
                let v = *p;
                if v >= l {
                    *p = v + sh;
                } else if v >= f {
                    *p = held(v);
                }
            }
        };
        let mut prev = 0usize;
        for (k, &(s, d, _)) in runs.iter().enumerate() {
            fix(&mut par, prev, s, if k == 0 { 0 } else { bounds[k - 1].2 });
            prev = s + d;
        }
        fix(&mut par, prev, n_old, net);
        let spans: Vec<(usize, usize)> = wins.iter().map(|w| (w.0, w.1)).collect();
        drop(new_wins);
        for (from, to, mid) in wins.into_iter().rev() {
            par.splice(from..to, mid);
        }
        // the marks: those outside the windows (where the passes had not agreed, the old open lists are not the new
        // ones), moved
        own.marks = std::mem::take(&mut own.marks)
            .into_iter()
            .filter_map(|(pos, open)| {
                if spans.iter().any(|&(from, to)| pos > from && pos < to) {
                    return None;
                }
                let at = hold(pos)?;
                let moved: Option<crate::records::Open> = open.into_iter().map(|(l, h, o)| match held(o as i32) {
                    -2 => None,
                    q => Some((l, h, q as i64)),
                }).collect();
                moved.map(|o| (at, o))
            })
            .collect();
        (par, keep, what)
    } else {
        let (all, marks) = holders_marked(&own.lo, &own.hi, &types);
        own.marks = marks;
        let keep = doc_ok && holds_kept(runs, &old_par, 0, n, &|j| all[j], &held);
        let what = retable_for(runs, &old_par, &|j| all[j], &removed_types, heads);
        (all, keep, what)
    };
    let keep = keep && par.len() == n;
    let mut old = old;
    let what = Retable { classes: what.classes || touched_classes, symbols: touched_symbols, formats: touched_formats, ..what };
    let kept = if keep { patch_shifted(e, old.as_deref_mut(), runs, &par, &types, &hold, what) } else { None };
    let _ = e.parents.set((par, types));
    let _ = e.owners.set(own);
    match kept {
        Some(retired) => {
            e.retired = Some(retired);
            e.doc = old;
            Ok(())
        }
        None => Err(old),
    }
}

/// Operation 709: where the held drawing's kept shape differs from one found fresh from its records: its holders and
/// types, owner halves and marks (when kept), and with its Doc built, the Doc's Links, records, types and tables against
/// Doc::new's. The checks call it after each edit, for patch_doc's and shift_doc's patches.
pub fn shape_check_op(input: &Value) -> Result<Value, String> {
    let id = id_of(input.at(0))?;
    HELD.with(|h| {
        let files = h.borrow();
        let Some(e) = files.iter().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        Ok(Value::Arr(shape_differences(e).into_iter().map(Value::Str).collect()))
    })
}

fn shape_differences(e: &Held) -> Vec<String> {
    let mut out = Vec::new();
    let n = e.store.len();
    let types: Vec<u8> = (0..n).map(|i| e.store.rec(i).get(TYPE_AT).copied().unwrap_or(0)).collect();
    let lo: Vec<u32> = (0..n).map(|i| u32_at_or_0(e.store.rec(i), OWNER_LO_AT)).collect();
    let hi: Vec<u32> = (0..n).map(|i| u32_at_or_0(e.store.rec(i), OWNER_HI_AT)).collect();
    let (want, marks) = holders_marked(&lo, &hi, &types);
    let first_diff = |a: &[i32], b: &[i32]| (0..a.len().max(b.len())).find(|&j| a.get(j) != b.get(j));
    if let Some((par, kept_types)) = e.parents.get() {
        if let Some(j) = first_diff(par, &want) {
            out.push(format!("holders: {} against {} records, first at {j}: {:?} against {:?}", par.len(), n, par.get(j), want.get(j)));
        }
        if kept_types != &types {
            out.push("types".to_string());
        }
    }
    if let Some(own) = e.owners.get() {
        if own.lo != lo || own.hi != hi {
            out.push("owner halves".to_string());
        }
        for (pos, open) in &own.marks {
            let fresh = match marks.iter().find(|m| m.0 == *pos) {
                Some(m) => m.1.clone(),
                None => {
                    let mut p = crate::records::Parents::with_capacity(*pos);
                    for i in 0..(*pos).min(n) {
                        p.push(lo[i], hi[i], types[i] as u32);
                    }
                    p.stack().clone()
                }
            };
            if &fresh != open {
                out.push(format!("the mark at {pos}"));
            }
        }
    }
    if let Some(Ok(cache)) = e.doc.as_deref() {
        let Ok(links) = crate::model_tree::Links::new(&want) else {
            out.push("no Links from the holders".to_string());
            return out;
        };
        // SAFETY: see DocCache: the Links stay where they are while the cache lives
        if unsafe { &*cache.links } != &links {
            out.push("the Doc's Links".to_string());
        }
        let k = &cache.doc;
        if k.tree.data.len() != n || (0..n).any(|i| k.tree.data[i].as_ptr() != e.store.rec(i).as_ptr() || k.tree.data[i].len() != e.store.rec(i).len()) {
            out.push("the Doc's records".to_string());
        }
        if (0..n.min(k.tree.data.len())).any(|i| k.tree.ty(i) != types[i] as u32) {
            out.push("the Doc's types".to_string());
        }
        let recs: Vec<&[u8]> = (0..n).map(|i| e.store.rec(i)).collect();
        match crate::model_tree::Tree::with_types(recs, &links, types).and_then(crate::model_doc::Doc::new) {
            Err(m) => out.push(format!("a fresh Doc fails: {m}")),
            Ok(doc) => {
                // a parse context carried through edits (patch_doc, patch_shifted) against one read from the fresh Doc
                if let Some(Ok(kept)) = k.memo.parse_ctx.borrow().as_ref() {
                    match crate::model_recalc::parse_context(&doc) {
                        Ok(fresh) if fresh.names == kept.names && fresh.fields == kept.fields => {}
                        _ => out.push("the Doc's parse context".to_string()),
                    }
                }
                let keys = |f: &Result<std::collections::HashMap<u32, crate::params::FormatDef>, String>| f.as_ref().map(|m| { let mut k: Vec<u32> = m.keys().copied().collect(); k.sort(); k }).map_err(|e| e.clone());
                for (what, same) in [
                    ("roots", k.roots == doc.roots && k.layer_recs == doc.layer_recs),
                    ("names", k.name_order == doc.name_order && k.name_of == doc.name_of),
                    ("classes", k.class_order == doc.class_order && k.class_of == doc.class_of),
                    ("symbols", k.symbol_order == doc.symbol_order && k.symbol_of == doc.symbol_of),
                    ("colours", k.palette == doc.palette && k.color_table == doc.color_table && k.color_names == doc.color_names),
                    ("formats", keys(&k.formats) == keys(&doc.formats)),
                ] {
                    if !same {
                        out.push(format!("the Doc's {what}"));
                    }
                }
            }
        }
    }
    out
}

/// Whether each record the edit left, at its new places from `from` to `to`, holds where it held (`held`: its old
/// holder moved, -2 for one taken out with nothing in its place), and a record put in or taken out is top-level only
/// in place of a top-level one. `par`: a new record's holder (asked only from `from` to `to`).
fn holds_kept(runs: &[(usize, usize, usize)], old_par: &[i32], from: usize, to: usize, par: &dyn Fn(usize) -> i32, held: &dyn Fn(i32) -> i32) -> bool {
    let mut shift = 0isize;
    let mut prev = 0usize;
    let unchanged = |a: usize, b: usize, shift: isize| -> bool {
        let lo = a.max((from as isize - shift).max(0) as usize);
        let hi = b.min((to as isize - shift).max(0) as usize);
        (lo..hi).all(|o| par((o as isize + shift) as usize) == held(old_par[o]))
    };
    for &(s, d, a) in runs {
        if !unchanged(prev, s, shift) {
            return false;
        }
        let at = (s as isize + shift) as usize;
        for k in 0..a.max(d) {
            let was_top = k < d && old_par[s + k] < 0;
            let is_top = k < a && par(at + k) < 0;
            if (k < a && is_top && !was_top) || (k < d && was_top && !is_top) {
                return false;
            }
        }
        shift += a as isize - d as isize;
        prev = s + d;
    }
    unchanged(prev, old_par.len(), shift)
}

/// shift_doc's patch of a kept Doc: its tree's records (the store's, spliced), types and Links, its roots and symbols
/// moved, and the tables Doc::new reads read again; its memos fresh. The old memos and Links, in a Retired with no
/// records yet; None (the Doc to be let go of) when the tables could not be read again.
/// Which of the tables Doc::new reads shift_doc's patch reads again (Doc::retable); the others' record indexes move.
#[derive(Clone, Copy, Default)]
struct Retable {
    names: bool,
    colours: bool,
    layers: bool,
    classes: bool,
    symbols: bool,
    formats: bool,
    /// a top-level record taken out or put in (whatever its type): a layer's name may have changed
    roots: bool,
}

/// The tables a top-level record taken out or put in feeds (Doc::new's reads of the roots): one put in at the place of
/// one of the same type, by its type (the name table its names, the palette or colour record the colours, the class
/// list the classes; a layer none, its place moved); any other, every table read from the roots. `par`: a new record's
/// holder; `removed_types`, the types of the records taken out in order; `heads`, the added records' owner halves and
/// types in order. (shift_doc adds the classes, symbols and formats an edit touched by type.)
fn retable_for(runs: &[(usize, usize, usize)], old_par: &[i32], par: &dyn Fn(usize) -> i32, removed_types: &[u8], heads: &[(u32, u32, u8)]) -> Retable {
    let mut what = Retable::default();
    let (mut kr, mut kh) = (0usize, 0usize);
    let mut shift = 0isize;
    for &(s, d, a) in runs {
        let at = (s as isize + shift) as usize;
        for k in 0..a.max(d) {
            let was = (k < d && old_par[s + k] < 0).then(|| removed_types[kr + k]);
            let is = (k < a && par(at + k) < 0).then(|| heads[kh + k].2);
            what.roots |= was.is_some() || is.is_some();
            match (was, is) {
                (None, None) => {}
                (Some(x), Some(y)) if x == y => match x {
                    55 => what.names = true,
                    80 | 76 => what.colours = true,
                    57 => what.classes = true,
                    _ => {}
                },
                _ => {
                    what.names = true;
                    what.colours = true;
                    what.layers = true;
                    what.classes = true;
                }
            }
        }
        kr += d;
        kh += a;
        shift += a as isize - d as isize;
    }
    what
}

fn patch_shifted(e: &Held, cache: Option<&mut Result<DocCache, String>>, runs: &[(usize, usize, usize)], parents: &[i32], types: &[u8], hold: &dyn Fn(usize) -> Option<usize>, what: Retable) -> Option<Retired> {
    let Some(Ok(cache)) = cache else { return None };
    let Store::Records { arena, recs } = &e.store else { return None };
    // SAFETY: see DocCache: the Links a tree points at stay where they are, unchanged, while the cache lives
    let links = Box::into_raw(Box::new(unsafe { &*cache.links }.shifted(runs, parents).ok()?));
    let links_ref: &'static crate::model_tree::Links = unsafe { &*links };
    let doc = &mut cache.doc;
    let mut acc = 0isize;
    let mut shift_before: Vec<isize> = Vec::with_capacity(runs.len());
    for &(_, del, add) in runs {
        shift_before.push(acc);
        acc += add as isize - del as isize;
    }
    for (r, &(start, del, add)) in runs.iter().enumerate().rev() {
        let at = (start as isize + shift_before[r]) as usize;
        // SAFETY: see DocCache: a record's bytes stay where they are, unchanged, while it is in the store
        let put = (at..at + add).map(|j| unsafe { std::mem::transmute::<&[u8], &'static [u8]>(recs[j].bytes(arena)) });
        doc.tree.data.splice(start..start + del, put);
    }
    let old_links = std::mem::replace(&mut cache.links, links);
    // SAFETY: the tree points at the new Links from here; the old ones are only dropped
    let old_links = unsafe { Box::from_raw(old_links) };
    let doc = &mut cache.doc;
    if doc.tree.respliced(links_ref, types.to_vec()).is_err() {
        return None;
    }
    let roots: Option<Vec<usize>> = doc.roots.iter().map(|&i| hold(i)).collect();
    let roots = roots?;
    if !what.layers {
        for i in doc.layer_recs.iter_mut() {
            *i = hold(*i)?;
        }
    }
    if !what.classes {
        for (_, i) in doc.class_order.iter_mut() {
            *i = hold(*i)?;
        }
        for i in doc.class_of.values_mut() {
            *i = hold(*i)?;
        }
    }
    if !what.symbols {
        for (_, i) in doc.symbol_order.iter_mut() {
            *i = hold(*i)?;
        }
        for i in doc.symbol_of.values_mut() {
            *i = hold(*i)?;
        }
    }
    doc.retable(roots, what.layers, what.names, what.colours, what.classes, what.symbols, what.formats).ok()?;
    // the parse context of a typed formula (layer names, the name table, record formats) holds no record: kept when the
    // edit touched none of them
    let ctx = if what.names || what.formats || what.layers || what.roots { None } else { doc.memo.parse_ctx.take() };
    let memo = std::mem::take(&mut doc.memo);
    *doc.memo.parse_ctx.borrow_mut() = ctx;
    Some(Retired { doc: None, memo: Some(memo), links: Some(old_links), records: Vec::new(), bytes: 0 })
}

/// Whether the splices swap records one for one (each run takes out as many as it puts in), each new record keeping the
/// old one's type and owner fields (so tree_parents gives every record the same holder) and long enough for a Tree.
fn like_for_like(arena: &[u8], recs: &[Piece], runs: &[(usize, usize, usize)], added: &[Vec<u8>]) -> bool {
    let mut k = 0usize;
    for &(start, del, add) in runs {
        if del != add {
            return false;
        }
        for j in 0..del {
            let old = recs[start + j].bytes(arena);
            let new = &added[k];
            k += 1;
            if new.len() < crate::model_tree::MIN_RECORD
                || old.get(TYPE_AT) != new.get(TYPE_AT)
                || u32_at_or_0(old, OWNER_LO_AT) != u32_at_or_0(new, OWNER_LO_AT)
                || u32_at_or_0(old, OWNER_HI_AT) != u32_at_or_0(new, OWNER_HI_AT)
            {
                return false;
            }
        }
    }
    true
}

/// Whether no record a like-for-like splice swaps feeds Doc::new's tables (model_doc.rs): the name table, the class list
/// and record formats (read whole), a top-level record other than a layer (the palette and colour tables are read from the
/// roots; a layer only by its place and type), and a class's or symbol definition's name index (their keys).
fn tables_untouched(arena: &[u8], recs: &[Piece], parents: &[i32], runs: &[(usize, usize, usize)], added: &[Vec<u8>]) -> bool {
    use crate::model_doc::LAYER;
    const NAME_TABLE: u8 = 55;
    const CLASS_LIST: u8 = 57;
    const CLASS: u8 = 94;
    const SYMBOL_DEFINITION: u8 = 16;
    const RECORD_FORMAT: u8 = 47;
    const NAME_AT: usize = 0x1a;
    let mut k = 0usize;
    for &(start, del, _) in runs {
        for j in 0..del {
            let i = start + j;
            let old = recs[i].bytes(arena);
            let new = &added[k];
            k += 1;
            let ty = old[TYPE_AT];
            if (parents.get(i) == Some(&-1) && ty as u32 != LAYER) || ty == NAME_TABLE || ty == CLASS_LIST || ty == RECORD_FORMAT {
                return false;
            }
            if (ty == CLASS || ty == SYMBOL_DEFINITION) && old.get(NAME_AT..NAME_AT + 2) != new.get(NAME_AT..NAME_AT + 2) {
                return false;
            }
        }
    }
    true
}

/// A like-for-like edit that leaves the Doc's tables as they were (tables_untouched): the Doc stays, its tree pointing at
/// the new records, with fresh memos (as a new Doc's), its object indexes carried as for a new one. The old memos and the
/// records taken out are kept aside (Retired) until the next edit or build drops them. The records' count.
fn patch_doc(e: &mut Held, runs: &[(usize, usize, usize)], added: Vec<Vec<u8>>, dirty: bool) -> Result<usize, String> {
    let Some(Ok(cache)) = e.doc.as_deref_mut() else {
        return Err("no Doc to patch".to_string());
    };
    e.prior = crate::model_index::carry(Some(&cache.doc), e.prior.take(), runs, dirty);
    // the parse context of a typed formula holds no record, and tables_untouched leaves the name table and the record
    // formats: kept unless a layer (its name) is swapped
    let layer_swapped = runs.iter().any(|&(start, del, _)| (start..start + del).any(|i| cache.doc.tree.ty(i) == crate::model_doc::LAYER));
    let ctx = if layer_swapped { None } else { cache.doc.memo.parse_ctx.take() };
    let memo = std::mem::take(&mut cache.doc.memo);
    *cache.doc.memo.parse_ctx.borrow_mut() = ctx;
    let Store::Records { recs, .. } = &mut e.store else {
        return Err(to_typescript("the drawing is a file, not a mirror of a Model"));
    };
    let mut removed: Vec<Piece> = Vec::new();
    let mut next = added.into_iter();
    for &(start, del, _) in runs {
        for j in 0..del {
            let new = Piece::Own(next.next().ok_or("fewer records than the splices take")?);
            let i = start + j;
            removed.push(std::mem::replace(&mut recs[i], new));
            let Piece::Own(v) = &recs[i] else { unreachable!("just put in") };
            // SAFETY: see DocCache: the new record's buffer is its own heap allocation, which stays where it is, unchanged,
            // until a splice takes it out (and keeps it with the Doc's memos in a Retired) or the Held goes
            cache.doc.tree.data[i] = unsafe { std::mem::transmute::<&[u8], &'static [u8]>(v.as_slice()) };
        }
    }
    *cache.doc.memo.prior.borrow_mut() = e.prior.take();
    let bytes: usize = removed.iter().map(|r| r.len()).sum();
    // the memos built since the last edit point into the records live then: dropping the Retired of an earlier edit here
    // frees nothing they point to
    e.retired = Some(Retired { doc: None, memo: Some(memo), links: None, records: removed, bytes });
    e.live = None;
    e.memo = Default::default();
    e.used = tick();
    Ok(recs.len())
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
        709 => shape_check_op(&input),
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
        e.unread = 0;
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
