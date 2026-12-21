//! The WebAssembly entry points every crate's module has, which @rodeo.build/format's wasm.ts calls:
//!   rodeo_alloc(len) -> ptr        room for the input, which the TypeScript writes there
//!   rodeo_call(op, ptr, len) -> 0 | 1 | 2
//!                                  runs operation `op` on the input (a value, value.rs), freeing it; 0 when it
//!                                  gave a value, 1 when it failed with a message (the reader's Error), 2 when it
//!                                  hands the input to the TypeScript (`to_typescript`), with the reason
//!   rodeo_out_ptr(), rodeo_out_len()  where the value's bytes (or the message's UTF-8) are, until the next call
//!   rodeo_free(ptr, len)           gives back room the TypeScript took and did not pass to rodeo_call
//!   rodeo_held() -> u32            how many things the module holds between calls (an open file, an opened drawing):
//!                                  see hold and release. wasm.ts renews a module past 64 MB only when this is 0.
//! A crate names its operations with `rodeo_format::exports!(call)`, `call` being
//! `fn(op: u32, input: Value) -> Result<Value, String>`. A panic aborts: the TypeScript sees a trap and does the
//! work itself. An input the module cannot give to the bit but which is no reason to refuse the file (a key with an
//! unpaired surrogate, text in an encoding only the engine decodes) is handed over without a trap: `call` returns
//! `Err(to_typescript(why))`, and wasm.ts gives NO_WASM, so the TypeScript reads it.

use crate::value::{self, Value};
use std::cell::{Cell, RefCell};

/// What an Err message starts with when it hands the input to the TypeScript rather than refusing it (`to_typescript`).
/// No reader's own message starts with a NUL.
pub const TO_TYPESCRIPT: &str = "\u{0}typescript\u{0}";

/// An Err for `call` that hands the input to the TypeScript, which then reads it, rather than refusing it: for what the
/// module cannot give to the bit. `why` is for the checks (wasm.strict throws it as a HandedToTypeScript).
pub fn to_typescript(why: &str) -> String {
    format!("{TO_TYPESCRIPT}{why}")
}

/// Whether an Err message hands the input to the TypeScript (made by `to_typescript`), for a crate that passes on
/// another crate's errors.
pub fn is_to_typescript(message: &str) -> bool {
    message.starts_with(TO_TYPESCRIPT)
}

/// The allocator every crate's module runs on. Rust's own for WebAssembly (dlmalloc) grows the memory by only as
/// much as it needs each time, and each grow costs V8 about a millisecond, so a read that fills 300 MB grew it
/// thousands of times and took seconds more on its first call than on its second. This one lets dlmalloc grow, then
/// at once has it take as much again as the memory held and give it back, so the memory doubles instead: a few
/// dozen grows in all. Growing while a read runs still costs a little (a 12 MB OFF file's first read takes about
/// 330 ms, against 180 ms with the memory there), so `call` first reserves RESERVE_PER_BYTE times its input in one
/// grow, up to MAX_RESERVE: 16 times saved only another 50 ms and held 600 MB for a 38 MB XML text. Memory never
/// shrinks either way; wasm.ts starts the module afresh past 64 MB.
#[cfg(target_arch = "wasm32")]
mod doubling {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::UnsafeCell;
    use std::sync::atomic::{AtomicBool, Ordering};

    pub struct Doubling;

    static RESERVING: AtomicBool = AtomicBool::new(false);

    fn pages() -> usize {
        core::arch::wasm32::memory_size(0)
    }

    /// wasm32's memory maximum, in pages (4 GB).
    const MAX_PAGES: usize = 65536;
    /// Pages left below the maximum that are not taken, so that dlmalloc's own grow still has room for its top.
    const HEADROOM_PAGES: usize = 16;
    /// The memory doubles while it is at most this many pages (256 MB) ...
    const DOUBLE_UNTIL_PAGES: usize = 4096;
    /// ... and past that grows by 1/STEP_DIV of itself, at least MIN_STEP_PAGES (8 MB). Doubling past 256 MB held up to
    /// twice what a read needed (ac28jp: 1.6 GB for 796 MB live, past the module's 1 GB); this holds about 3% spare.
    const STEP_DIV: usize = 32;
    const MIN_STEP_PAGES: usize = 128;
    /// A grow of at least this many pages (128 MB) by one allocation, a big input's room, is not doubled: that allocation
    /// needs the room it took, and the doubling only adds to it (ger30's 233 MB input: 241 MB needed, 483 MB held).
    /// Smaller grows still double (wasm.check's grow past 64 MB relies on it).
    const SKIP_DOUBLE_GROW_PAGES: usize = 2048;
    /// From 2 GB on the memory is taken up to the maximum in one grow (the trap of 9l2 in RUST.md: small grows there
    /// each cost V8 a full collection).
    const TAKE_REST_FROM_PAGES: usize = 32768;

    /// After dlmalloc grew the memory from `before` pages: has it take that much again (a 32nd of it past 256 MB, and the
    /// rest from 2 GB on, see DOUBLE_UNTIL_PAGES and TAKE_REST_FROM_PAGES), and frees it into its top.
    /// Past 2 GB the doubling would pass wasm32's 4 GB and fail, and dlmalloc then grew in small steps, each of which
    /// V8 answers with a full garbage collection (a walk of 180,000 sweeps spent most of its time there, at 3.6 GB):
    /// so then the memory is taken up to the maximum in one grow instead.
    unsafe fn double(before: usize) {
        if pages() == before || pages() - before >= SKIP_DOUBLE_GROW_PAGES || RESERVING.swap(true, Ordering::Relaxed) {
            return;
        }
        let now = pages();
        let step = if now <= DOUBLE_UNTIL_PAGES {
            now
        } else if now >= TAKE_REST_FROM_PAGES {
            MAX_PAGES
        } else {
            (now / STEP_DIV).max(MIN_STEP_PAGES)
        };
        let more = step.min(MAX_PAGES.saturating_sub(now + HEADROOM_PAGES));
        if more > 0 {
            if let Ok(l) = Layout::from_size_align(more * 65536, 16) {
                let p = System.alloc(l);
                if !p.is_null() {
                    System.dealloc(p, l);
                }
            }
        }
        RESERVING.store(false, Ordering::Relaxed);
    }

    /// Blocks of up to SMALL_MAX bytes (align 16 or less) are of size classes of 16 bytes, and a freed one is kept on its
    /// class's free list (its first word links the next), up to POOL_CAP bytes in all; a class's next block is then a pop,
    /// not dlmalloc's malloc. dlmalloc's malloc and free were a fifth of a small call's time (a building door: the input's
    /// 17 key texts, its objects and their Vecs, the answer's buffer). Past POOL_CAP a freed block goes back to dlmalloc, so
    /// its bytes can serve a big allocation (a chunked pool held 130 MB of freed 100-byte blocks, and a 100 MB block then
    /// grew the memory to 465 MB; this one, 131 MB). Single-threaded (wasm32 without threads), so the pools are one cell.
    const SMALL_MAX: usize = 256;
    const CLASS_SHIFT: usize = 4;
    const CLASSES: usize = SMALL_MAX >> CLASS_SHIFT;
    const POOL_CAP: usize = 2 << 20;

    struct Pools {
        /// each class's free list: the address of its first block, 0 when it is empty
        free: [usize; CLASSES + 1],
        /// the bytes the free lists hold
        pooled: usize,
    }

    struct PoolCell(UnsafeCell<Pools>);
    // SAFETY: a wasm32 module without threads runs one thread; nothing here is shared across threads
    unsafe impl Sync for PoolCell {}

    static POOLS: PoolCell = PoolCell(UnsafeCell::new(Pools { free: [0; CLASSES + 1], pooled: 0 }));

    #[inline]
    fn is_small(size: usize, align: usize) -> bool {
        size <= SMALL_MAX && align <= 16
    }

    /// The size class of a block of `size` bytes (1 to CLASSES; a zero size is class 1).
    #[inline]
    fn class_of(size: usize) -> usize {
        (size.max(1) + (1 << CLASS_SHIFT) - 1) >> CLASS_SHIFT
    }

    #[inline]
    unsafe fn small_alloc(c: usize) -> *mut u8 {
        let pools = &mut *POOLS.0.get();
        let head = pools.free[c];
        if head != 0 {
            pools.free[c] = *(head as *const usize);
            pools.pooled -= c << CLASS_SHIFT;
            return head as *mut u8;
        }
        let before = pages();
        let p = System.alloc(Layout::from_size_align_unchecked(c << CLASS_SHIFT, 16));
        double(before);
        p
    }

    #[inline]
    unsafe fn small_free(p: *mut u8, c: usize) {
        let pools = &mut *POOLS.0.get();
        let bytes = c << CLASS_SHIFT;
        if pools.pooled + bytes <= POOL_CAP {
            *(p as *mut usize) = pools.free[c];
            pools.free[c] = p as usize;
            pools.pooled += bytes;
        } else {
            System.dealloc(p, Layout::from_size_align_unchecked(bytes, 16));
        }
    }

    unsafe impl GlobalAlloc for Doubling {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 {
            if is_small(l.size(), l.align()) {
                return small_alloc(class_of(l.size()));
            }
            let before = pages();
            let p = System.alloc(l);
            double(before);
            p
        }
        unsafe fn alloc_zeroed(&self, l: Layout) -> *mut u8 {
            if is_small(l.size(), l.align()) {
                let c = class_of(l.size());
                let p = small_alloc(c);
                if !p.is_null() {
                    core::ptr::write_bytes(p, 0, c << CLASS_SHIFT);
                }
                return p;
            }
            let before = pages();
            let p = System.alloc_zeroed(l);
            double(before);
            p
        }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
            if is_small(l.size(), l.align()) {
                small_free(p, class_of(l.size()));
            } else {
                System.dealloc(p, l)
            }
        }
        unsafe fn realloc(&self, p: *mut u8, l: Layout, size: usize) -> *mut u8 {
            let align = l.align();
            let old_small = is_small(l.size(), align);
            let new_small = is_small(size, align);
            if old_small && new_small && class_of(l.size()) == class_of(size) {
                return p;
            }
            if !old_small && !new_small {
                let before = pages();
                let q = System.realloc(p, l, size);
                double(before);
                return q;
            }
            // between a small block and a big one: a block of the new size, the bytes copied, the old one given back
            let nl = Layout::from_size_align_unchecked(size, align);
            let q = self.alloc(nl);
            if !q.is_null() {
                core::ptr::copy_nonoverlapping(p, q, l.size().min(size));
                self.dealloc(p, l);
            }
            q
        }
    }

    #[global_allocator]
    static ALLOCATOR: Doubling = Doubling;

    /// Has dlmalloc hold `bytes` more (taken and given back at once), growing the memory once if it must; nothing
    /// when the memory cannot grow that far.
    pub fn reserve(bytes: usize) {
        if let Ok(l) = Layout::from_size_align(bytes, 16) {
            unsafe {
                let p = System.alloc(l);
                if !p.is_null() {
                    System.dealloc(p, l);
                }
            }
        }
    }
}

/// How much room a call takes before it starts, for each byte of its input (a reader's model and its working
/// values are mostly within this), and at most.
const RESERVE_PER_BYTE: usize = 4;
const MAX_RESERVE: usize = 256 << 20;
/// Inputs from this many bytes reserve room before the call; smaller ones do not (see `call`).
const RESERVE_FROM: usize = 4096;
/// An answer's room up to this many bytes is kept from one call to the next and written into again (call); bigger is let go.
const KEEP_ANSWER_ROOM: usize = 1 << 20;

thread_local! {
    /// the bytes of the rooms a call's message gave over (take_room), in this call
    static EXTERNAL: Cell<usize> = const { Cell::new(0) };
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static HELD: Cell<u32> = const { Cell::new(0) };
    static ENCODED: RefCell<Option<Vec<u8>>> = const { RefCell::new(None) };
}

/// An operation's answer it has already encoded, as value.rs's `to_bytes` writes a value. In the module the bytes go
/// out as they are, and JavaScript decodes the answer from them (the value, not a Uint8Array of its bytes): no copy of
/// them in the module and none in JavaScript before the decode. A crate used as a library (not wasm32) gets
/// `Value::Bytes` of them, as before.
pub fn encoded(bytes: Vec<u8>) -> Value {
    if cfg!(target_arch = "wasm32") {
        ENCODED.with(|e| *e.borrow_mut() = Some(bytes));
        Value::Undefined
    } else {
        Value::Bytes(bytes)
    }
}

/// Counts `n` more things the module keeps between calls (a file open in it, a drawing opened in it). A crate counts
/// its own, and every crate's count is one: the module is one instance, however many crates it links.
pub fn hold(n: u32) {
    HELD.with(|h| h.set(h.get().saturating_add(n)));
}

/// Counts `n` of the things the module keeps no longer kept (closed, or dropped to make room).
pub fn release(n: u32) {
    HELD.with(|h| h.set(h.get().saturating_sub(n)));
}

/// Counts a change in what a crate keeps, from `before` things to `after`: hold for the new ones, release for the dropped.
pub fn held_changed(before: usize, after: usize) {
    if after > before {
        hold((after - before) as u32);
    } else {
        release((before - after) as u32);
    }
}

/// How many things the module keeps between calls (rodeo_held).
pub fn held() -> u32 {
    HELD.with(|h| h.get())
}

pub fn alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// The room of `len` bytes at `at` that `alloc` gave (a byte array a call's message holds apart, value.rs's tag 20),
/// taken over as a Vec: the module's memory it is in is then the Vec's, freed when the Vec is dropped.
///
/// # Safety
/// `at` and `len` must be what `alloc` gave for a room no one else owns (the message names it once).
pub unsafe fn take_room(at: usize, len: usize) -> Result<Vec<u8>, String> {
    if at == 0 || len == 0 {
        return Err("a byte array's room is empty".to_string());
    }
    EXTERNAL.with(|x| x.set(x.get() + len));
    Ok(Vec::from_raw_parts(at as *mut u8, len, len))
}

/// # Safety
/// `p` and `len` must be what `alloc` gave.
pub unsafe fn free(p: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len.max(1)));
}

/// # Safety
/// `p` and `len` must be what `alloc` gave, with the input written there.
pub unsafe fn call(op: u32, p: *mut u8, len: usize, f: fn(u32, Value) -> Result<Value, String>) -> u32 {
    EXTERNAL.with(|x| x.set(0));
    let input = Vec::from_raw_parts(p, len, len.max(1));
    let parsed = value::from_message_unpacked(&input);
    drop(input);
    // the room is reserved for the whole input, its byte arrays included (they were the input's bytes, and the reader
    // scans them): reserving only the scratch's bytes made a 287 MB file's first call about 18% slower (ac28jp). A small
    // input needs no room reserved in advance (its work fits in the memory there is): the reserve is an alloc and a free
    // a call would pay for nothing
    #[cfg(target_arch = "wasm32")]
    {
        let total = len.saturating_add(EXTERNAL.with(|x| x.get()));
        if total >= RESERVE_FROM {
            doubling::reserve(total.saturating_mul(RESERVE_PER_BYTE).min(MAX_RESERVE));
        }
    }
    // the last result's room goes first, so a big model's bytes are not held twice; a small one is kept, and this answer is
    // written into it (a call's answer is small most times: its room is reused rather than freed and taken again)
    let mut room = OUT.with(|o| std::mem::take(&mut *o.borrow_mut()));
    if room.capacity() > KEEP_ANSWER_ROOM {
        room = Vec::new();
    }
    ENCODED.with(|e| *e.borrow_mut() = None);
    let answer = parsed.and_then(|v| f(op, v));
    let pre = ENCODED.with(|e| e.borrow_mut().take());
    let (status, bytes) = match answer {
        // an answer the operation encoded itself (`encoded`): its bytes are the answer
        Ok(_) if pre.is_some() => (0, pre.unwrap_or_default()),
        Ok(v) => {
            value::to_bytes_into(&v, &mut room);
            (0, room)
        }
        Err(message) if is_to_typescript(&message) => (2, message.as_bytes()[TO_TYPESCRIPT.len()..].to_vec()),
        Err(message) => (1, message.into_bytes()),
    };
    OUT.with(|o| *o.borrow_mut() = bytes);
    status
}

thread_local! {
    /// The fast lane's numbers (fast_in, fast_call): the input written here by JavaScript, the answer copied back here
    static FAST_IN: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    /// where an operation of the fast lane writes its answer, cleared before each call and copied into FAST_IN after it
    static FAST_OUT: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
}

/// The fast lane (2026-12-21): numbers in and numbers out through one buffer of f64 kept in the module, with no message
/// encoded, no Value decoded or built, and no allocation once the buffer is big enough. For the small calls of a few sums
/// (a point, a box, a handful of parameters) whose answer is a few numbers, where the general call's encode, copy, decode
/// and answer cost far more than the arithmetic. The buffer is grown to at least `len` numbers (never shrunk), and its
/// address is given: JavaScript writes the input there and asks again only for a longer input or answer.
pub fn fast_in(len: usize) -> *mut f64 {
    FAST_IN.with(|v| {
        let mut v = v.borrow_mut();
        if v.len() < len.max(16) {
            v.resize(len.max(16), 0.0);
        }
        v.as_mut_ptr()
    })
}

/// Runs fast-lane operation `op` on the first `len` numbers of the buffer (fast_in): the answer's length, its numbers
/// written over the buffer's start (grown to hold them), or -1 when the crate has no such fast operation, or it hands the
/// input to the TypeScript.
/// The fast op every crate answers, for checks: the input back, then as many zeros as its first number.
pub const FAST_ECHO: u32 = 999_999;

pub fn fast_call(op: u32, len: usize, f: fn(u32, &[f64], &mut Vec<f64>) -> bool) -> i32 {
    FAST_OUT.with(|o| {
        let mut out = o.borrow_mut();
        out.clear();
        let ok = FAST_IN.with(|i| {
            let i = i.borrow();
            let n = len.min(i.len());
            if op == FAST_ECHO {
                // for checks (format's fastLane.check.ts): the input, then as many zeros as its first number says
                out.extend_from_slice(&i[..n]);
                let more = i[..n].first().copied().unwrap_or(0.0);
                if more > 0.0 && more < 1e8 {
                    out.resize(n + more as usize, 0.0);
                }
                return true;
            }
            f(op, &i[..n], &mut out)
        });
        if !ok {
            return -1;
        }
        FAST_IN.with(|i| {
            let mut i = i.borrow_mut();
            if i.len() < out.len() {
                i.resize(out.len(), 0.0);
            }
            i[..out.len()].copy_from_slice(&out);
        });
        out.len() as i32
    })
}

pub fn out_ptr() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

pub fn out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}

/// The entry points, for a crate's lib.rs: `rodeo_format::exports!(call);`. They are made only with the crate's
/// "module" feature (on by default), so a crate another crate uses as a library (`default-features = false`) adds
/// no entry points of its own to that crate's module. scripts/rust.ts builds each crate on its own, as Cargo would
/// otherwise turn the feature on for both.
/// The number types value.rs sends in runs (number lists, typed arrays, UTF-16 text): no padding, and every byte
/// pattern of their size is one of their values, so their memory may be read and written as bytes.
pub trait Plain: Copy {}
impl Plain for f64 {}
impl Plain for f32 {}
impl Plain for u16 {}
impl Plain for u32 {}
impl Plain for i32 {}

/// A run's numbers as their little-endian bytes, in one piece, on a little-endian machine (WebAssembly always is);
/// None on a big-endian one, where value.rs writes them number by number.
pub fn le_bytes<T: Plain>(items: &[T]) -> Option<&[u8]> {
    if !cfg!(target_endian = "little") {
        return None;
    }
    // SAFETY: T is Plain (no padding, every byte initialised), so items' memory is items.len() * size_of::<T>()
    // readable bytes for as long as items is borrowed; on a little-endian machine they are each item's to_le_bytes
    Some(unsafe { std::slice::from_raw_parts(items.as_ptr() as *const u8, std::mem::size_of_val(items)) })
}

/// A run's numbers from their little-endian bytes (a whole number of them), copied in one piece on a little-endian
/// machine; None on a big-endian one, or when the bytes are not a whole number of them.
pub fn from_le_bytes<T: Plain>(bytes: &[u8]) -> Option<Vec<T>> {
    let w = std::mem::size_of::<T>();
    if !cfg!(target_endian = "little") || w == 0 || bytes.len() % w != 0 {
        return None;
    }
    let n = bytes.len() / w;
    let mut v: Vec<T> = Vec::with_capacity(n);
    // SAFETY: v has room for n items (n * w bytes), the copy is bytewise (bytes need not be aligned), and every byte
    // pattern of a Plain T is a valid T, so the n items are initialised once copied
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), v.as_mut_ptr() as *mut u8, bytes.len());
        v.set_len(n);
    }
    Some(v)
}

/// Appends the first `len` bytes of `bytes` to `out` (num_text.rs's buffer of one number's text). The 32 bytes are
/// checked to be ASCII, then copied whole and the String cut back to `len` of them: a copy of a fixed size is a few
/// stores in WebAssembly, where `push_str` of a varying length is a `memory.copy` (a call into the engine, about 5 ns
/// in V8) and `str::from_utf8` another 4 or 5, which on a short number was most of its time (2026-12-14). Bytes that
/// are not all ASCII (never from num_text.rs) are appended as `from_utf8_lossy` gives them.
pub fn push_ascii(out: &mut String, bytes: &[u8; 32], len: usize) {
    let len = len.min(32);
    let mut any = 0u64;
    for word in bytes.chunks_exact(8) {
        any |= u64::from_le_bytes([word[0], word[1], word[2], word[3], word[4], word[5], word[6], word[7]]);
    }
    if any & 0x8080_8080_8080_8080 != 0 {
        out.push_str(&String::from_utf8_lossy(&bytes[..len]));
        return;
    }
    let start = out.len();
    // SAFETY: every one of the 32 bytes is ASCII (checked above), so whatever prefix of them is kept, out stays UTF-8
    let v = unsafe { out.as_mut_vec() };
    v.reserve(32);
    v.extend_from_slice(bytes);
    v.truncate(start + len);
}

#[macro_export]
macro_rules! exports {
    ($call:ident, $fast:ident) => {
        $crate::exports!($call);
        #[cfg(all(target_arch = "wasm32", feature = "module"))]
        mod __rodeo_fast_exports {
            #[no_mangle]
            pub extern "C" fn rodeo_fast_in(len: usize) -> *mut f64 {
                $crate::wasm::fast_in(len)
            }
            #[no_mangle]
            pub extern "C" fn rodeo_fast(op: u32, len: usize) -> i32 {
                $crate::wasm::fast_call(op, len, super::$fast)
            }
        }
    };
    ($call:ident) => {
        #[cfg(all(target_arch = "wasm32", feature = "module"))]
        mod __rodeo_exports {
            #[no_mangle]
            pub extern "C" fn rodeo_alloc(len: usize) -> *mut u8 {
                $crate::wasm::alloc(len)
            }
            #[no_mangle]
            pub unsafe extern "C" fn rodeo_free(p: *mut u8, len: usize) {
                $crate::wasm::free(p, len)
            }
            #[no_mangle]
            pub unsafe extern "C" fn rodeo_call(op: u32, p: *mut u8, len: usize) -> u32 {
                $crate::wasm::call(op, p, len, super::$call)
            }
            #[no_mangle]
            pub extern "C" fn rodeo_out_ptr() -> *const u8 {
                $crate::wasm::out_ptr()
            }
            #[no_mangle]
            pub extern "C" fn rodeo_out_len() -> usize {
                $crate::wasm::out_len()
            }
            #[no_mangle]
            pub extern "C" fn rodeo_held() -> u32 {
                $crate::wasm::held()
            }
        }
    };
}
