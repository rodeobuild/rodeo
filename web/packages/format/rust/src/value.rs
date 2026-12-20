//! The values a crate takes from the TypeScript and gives back: what a reader returns (a MeshModel, a drawing's
//! pieces) built as a tree of these, written as bytes that @rodeo.build/format's wasm.ts turns into the same plain
//! objects, arrays and typed arrays the package's TypeScript makes, keys in the order they were set.
//!
//! The bytes, little-endian: a tag byte, then
//!   0 undefined, 1 null, 2 false, 3 true
//!   4 a number (f64)
//!   5 a string: u32 byte length, UTF-8
//!   6 an array: u32 count, the items
//!   7 an object: u32 count, then each key and its value. A key is a u32 byte length and its UTF-8, the first time it
//!     is written; after that, the u32 0x80000000 | its number, the keys being numbered from 0 in the order they were
//!     first written (both readers number them alike), so JavaScript decodes each key once however many objects use it
//!   8 a Uint8Array: u32 length, the bytes
//!   9 an array of numbers (a plain number[]): u32 count, f64s
//!  10 a Float32Array, 11 a Float64Array, 12 a Uint16Array, 13 a Uint32Array, 14 an Int32Array: u32 count, the items
//!  15 a Map: u32 count, then each key and value
//!  16 a string as UTF-16 code units, for one with an unpaired surrogate: u32 count, u16s
//!  17 a whole number (an i32), read as a number
//!  18 an object of a new shape (a key list not written before): u32 count, its keys (each as in 7), then its values
//!     in that order; the shapes are numbered from 0 in the order they are first written (both readers alike)
//!  19 an object of a shape written before: u32 its shape number, then its values in the shape's key order. A reader
//!     makes the many objects of one shape with one compiled constructor, about eight times as fast as setting their
//!     keys one by one (wasm.ts)
//! 20 a Uint8Array held outside the message, in its own room (a call's message only, from_message): u32 length, then
//!     u32 the room's address in the module's memory, which the module takes over (no copy of its bytes). wasm.ts
//!     writes these for the big byte arrays of a call, each room from rodeo_alloc.
//!  21 a string kept for later: as 5 (u32 byte length, UTF-8), and the reader keeps it; the kept strings are numbered
//!     from 0 in the order they are read (both readers alike)
//!  22 a kept string again: u32 its number. value.rs's KeptStrs decides (any rule would read the same): a string of
//!     KEEP_MIN to KEEP_MAX bytes, past an answer's first KEEP_AFTER of them, goes in full (5) the first time it is seen,
//!     as 21 the second (so a string written once costs the reader nothing to keep) and as 22 after that, so an answer is
//!     never longer than it was without them; JavaScript then decodes each such string once, and every value with it is
//!     the one string. The TypeScript writes none of them; both readers take them. (Wire version 2, 2026-12-18.)
//!  23 an array of strings (what the TypeScript writes for a list of well-formed strings, wasm.ts's putStrings): u32
//!     count, u32 the byte length of their UTF-8, then each string's length in UTF-16 code units (u32s), then the
//!     strings' UTF-8 one after another. It reads as 6 holding 5s: the same Value. JavaScript encodes the whole list
//!     with one TextEncoder.encodeInto rather than string by string. value.rs writes none (2026-12-18).
//! The crates write every object as 18 or 19; 7 is what the TypeScript writes, and both readers take all three.

use crate::wasm::{from_le_bytes, le_bytes, Plain};
use std::sync::Arc;

/// An object key: a `&'static str` the crate names (no allocation, the common case) or a String it made. It reads
/// as a `str` (Deref), compares by its text, and converts from `&'static str`, `String`, `&String` and `&Key`.
#[derive(Clone)]
pub enum Key {
    Static(&'static str),
    Owned(String),
    /// a key read from the bytes: the reader keeps each key's text once and every object with it shares that text
    Shared(Arc<str>),
}

impl Key {
    pub fn as_str(&self) -> &str {
        match self {
            Key::Static(s) => s,
            Key::Owned(s) => s.as_str(),
            Key::Shared(s) => s,
        }
    }
}

/// Whether two keys are the same text: by length, then the same address (a crate's own `&'static str`), then the
/// first byte before the whole compare, since an object's keys mostly differ and are short.
#[inline]
fn same_key(a: &str, b: &str) -> bool {
    let (x, y) = (a.as_bytes(), b.as_bytes());
    x.len() == y.len() && (x.as_ptr() == y.as_ptr() || x.is_empty() || (x[0] == y[0] && x == y))
}

impl std::ops::Deref for Key {
    type Target = str;
    fn deref(&self) -> &str {
        self.as_str()
    }
}
impl std::borrow::Borrow<str> for Key {
    fn borrow(&self) -> &str {
        self.as_str()
    }
}
impl AsRef<str> for Key {
    fn as_ref(&self) -> &str {
        self.as_str()
    }
}
impl PartialEq for Key {
    fn eq(&self, other: &Key) -> bool {
        self.as_str() == other.as_str()
    }
}
impl Eq for Key {}
impl PartialEq<str> for Key {
    fn eq(&self, other: &str) -> bool {
        self.as_str() == other
    }
}
impl PartialEq<&str> for Key {
    fn eq(&self, other: &&str) -> bool {
        self.as_str() == *other
    }
}
impl PartialEq<String> for Key {
    fn eq(&self, other: &String) -> bool {
        self.as_str() == other.as_str()
    }
}
impl PartialEq<Key> for str {
    fn eq(&self, other: &Key) -> bool {
        self == other.as_str()
    }
}
impl PartialEq<Key> for &str {
    fn eq(&self, other: &Key) -> bool {
        *self == other.as_str()
    }
}
impl PartialEq<Key> for String {
    fn eq(&self, other: &Key) -> bool {
        self.as_str() == other.as_str()
    }
}
impl std::hash::Hash for Key {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        self.as_str().hash(h)
    }
}
impl PartialOrd for Key {
    fn partial_cmp(&self, other: &Key) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Key {
    fn cmp(&self, other: &Key) -> std::cmp::Ordering {
        self.as_str().cmp(other.as_str())
    }
}
impl std::fmt::Debug for Key {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        std::fmt::Debug::fmt(self.as_str(), f)
    }
}
impl std::fmt::Display for Key {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}
impl From<&'static str> for Key {
    fn from(s: &'static str) -> Key {
        Key::Static(s)
    }
}
impl From<&&'static str> for Key {
    fn from(s: &&'static str) -> Key {
        Key::Static(s)
    }
}
impl From<String> for Key {
    fn from(s: String) -> Key {
        Key::Owned(s)
    }
}
impl From<&String> for Key {
    fn from(s: &String) -> Key {
        Key::Owned(s.clone())
    }
}
impl From<&Key> for Key {
    fn from(k: &Key) -> Key {
        k.clone()
    }
}
impl From<Key> for String {
    fn from(k: Key) -> String {
        match k {
            Key::Static(s) => s.to_string(),
            Key::Owned(s) => s,
            Key::Shared(s) => s.to_string(),
        }
    }
}

/// A JavaScript value.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Undefined,
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    /// a string JavaScript holds that UTF-8 cannot (an unpaired surrogate)
    Str16(Vec<u16>),
    Arr(Vec<Value>),
    /// an object's keys and values, in the order they were set
    Obj(Vec<(Key, Value)>),
    Bytes(Vec<u8>),
    /// a plain number[]
    Nums(Vec<f64>),
    F32s(Vec<f32>),
    F64s(Vec<f64>),
    U16s(Vec<u16>),
    U32s(Vec<u32>),
    I32s(Vec<i32>),
    Map(Vec<(Value, Value)>),
}

impl Value {
    /// An empty object to set keys on.
    pub fn obj() -> Obj {
        Obj(Vec::new())
    }

    /// The value at `key` of an object or Map with string keys; Undefined when there is none.
    pub fn get(&self, key: &str) -> &Value {
        match self {
            Value::Obj(kv) => kv.iter().find(|(k, _)| same_key(k, key)).map(|(_, v)| v).unwrap_or(&Value::Undefined),
            Value::Map(kv) => kv.iter().find(|(k, _)| matches!(k, Value::Str(s) if s == key)).map(|(_, v)| v).unwrap_or(&Value::Undefined),
            _ => &Value::Undefined,
        }
    }

    /// The item at `i` of an array; Undefined past its end.
    pub fn at(&self, i: usize) -> &Value {
        match self {
            Value::Arr(a) => a.get(i).unwrap_or(&Value::Undefined),
            _ => &Value::Undefined,
        }
    }

    pub fn is_undefined(&self) -> bool {
        matches!(self, Value::Undefined)
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Value::Num(n) => Some(*n),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Value::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn as_bytes(&self) -> Option<&[u8]> {
        match self {
            Value::Bytes(b) => Some(b),
            _ => None,
        }
    }

    pub fn as_arr(&self) -> Option<&[Value]> {
        match self {
            Value::Arr(a) => Some(a),
            _ => None,
        }
    }

    /// A list of numbers in any form it crosses in: a plain number[] (packed as Nums), a typed array, or an array of
    /// values (NaN for an item that is not a number, as JavaScript's arithmetic reads it); None for anything else.
    pub fn nums(&self) -> Option<Vec<f64>> {
        match self {
            Value::Nums(n) | Value::F64s(n) => Some(n.clone()),
            Value::F32s(n) => Some(n.iter().map(|&x| x as f64).collect()),
            Value::I32s(n) => Some(n.iter().map(|&x| x as f64).collect()),
            Value::U32s(n) => Some(n.iter().map(|&x| x as f64).collect()),
            Value::U16s(n) => Some(n.iter().map(|&x| x as f64).collect()),
            Value::Arr(a) => Some(a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()),
            _ => None,
        }
    }

    /// The entries of a Map (or an object's keys as strings).
    pub fn entries(&self) -> Vec<(&Value, &Value)> {
        match self {
            Value::Map(kv) => kv.iter().map(|(k, v)| (k, v)).collect(),
            _ => Vec::new(),
        }
    }

    /// Takes the value out, leaving Undefined.
    pub fn take(&mut self) -> Value {
        std::mem::replace(self, Value::Undefined)
    }
}

/// An object being built, keys in the order they are set (set again, a key keeps its place, as in JavaScript).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Obj(pub Vec<(Key, Value)>);

impl Obj {
    pub fn new() -> Obj {
        Obj(Vec::new())
    }

    /// Sets `key`, as `o[key] = value`.
    pub fn set(mut self, key: impl Into<Key>, value: impl Into<Value>) -> Obj {
        self.put(key, value);
        self
    }

    /// Sets `key` when there is a value, as the TypeScript's `...(x ? { key: x } : {})`.
    pub fn set_opt<V: Into<Value>>(mut self, key: impl Into<Key>, value: Option<V>) -> Obj {
        if let Some(v) = value {
            self.put(key, v);
        }
        self
    }

    /// Sets `key` in place.
    pub fn put(&mut self, key: impl Into<Key>, value: impl Into<Value>) {
        let key = key.into();
        let v = value.into();
        if let Some(slot) = self.0.iter_mut().find(|(k, _)| same_key(k, &key)) {
            slot.1 = v;
        } else {
            self.0.push((key, v));
        }
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        self.0.iter().find(|(k, _)| same_key(k, key)).map(|(_, v)| v)
    }

    pub fn get_mut(&mut self, key: &str) -> Option<&mut Value> {
        self.0.iter_mut().find(|(k, _)| same_key(k, key)).map(|(_, v)| v)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl From<Obj> for Value {
    fn from(o: Obj) -> Value {
        Value::Obj(o.0)
    }
}
impl From<f64> for Value {
    fn from(n: f64) -> Value {
        Value::Num(n)
    }
}
impl From<i32> for Value {
    fn from(n: i32) -> Value {
        Value::Num(n as f64)
    }
}
impl From<u32> for Value {
    fn from(n: u32) -> Value {
        Value::Num(n as f64)
    }
}
impl From<usize> for Value {
    fn from(n: usize) -> Value {
        Value::Num(n as f64)
    }
}
impl From<bool> for Value {
    fn from(b: bool) -> Value {
        Value::Bool(b)
    }
}
impl From<&str> for Value {
    fn from(s: &str) -> Value {
        Value::Str(s.to_string())
    }
}
impl From<String> for Value {
    fn from(s: String) -> Value {
        Value::Str(s)
    }
}
impl From<&String> for Value {
    fn from(s: &String) -> Value {
        Value::Str(s.clone())
    }
}
/// a plain number[]
impl From<Vec<f64>> for Value {
    fn from(v: Vec<f64>) -> Value {
        Value::Nums(v)
    }
}
impl From<&[f64]> for Value {
    fn from(v: &[f64]) -> Value {
        Value::Nums(v.to_vec())
    }
}
impl<const N: usize> From<[f64; N]> for Value {
    fn from(v: [f64; N]) -> Value {
        Value::Nums(v.to_vec())
    }
}
impl From<Vec<Value>> for Value {
    fn from(v: Vec<Value>) -> Value {
        Value::Arr(v)
    }
}
impl From<Vec<String>> for Value {
    fn from(v: Vec<String>) -> Value {
        Value::Arr(v.into_iter().map(Value::Str).collect())
    }
}
impl From<Vec<Vec<f64>>> for Value {
    fn from(v: Vec<Vec<f64>>) -> Value {
        Value::Arr(v.into_iter().map(Value::Nums).collect())
    }
}
impl From<Vec<u8>> for Value {
    fn from(v: Vec<u8>) -> Value {
        Value::Bytes(v)
    }
}
impl<T: Into<Value>> From<Option<T>> for Value {
    fn from(v: Option<T>) -> Value {
        match v {
            Some(x) => x.into(),
            None => Value::Undefined,
        }
    }
}

// ---- writing ------------------------------------------------------------------------------------------------

/// FNV-1a, a fast hash for the short keys of the key table (no crates.io dependency, no SipHash cost per key).
#[derive(Default)]
struct Fnv(u64);

impl std::hash::Hasher for Fnv {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        let mut h = if self.0 == 0 { 0xcbf2_9ce4_8422_2325 } else { self.0 };
        for &b in bytes {
            h = (h ^ b as u64).wrapping_mul(0x0100_0000_01b3);
        }
        self.0 = h;
    }
}

/// The object keys written so far, by their text, with their numbers (see the header: a key's later uses are its number).
type Keys<'a> = std::collections::HashMap<&'a str, u32, std::hash::BuildHasherDefault<Fnv>>;

/// The strings value.rs keeps by number: from 4 bytes (a shorter one is about as quick to decode as to look up), to
/// 1024 (a longer one is rarely written twice, and hashing it costs).
pub const KEEP_MIN: usize = 4;
pub const KEEP_MAX: usize = 1024;
/// Such strings an answer writes in full before KeptStrs makes its table: a small answer (most are) pays a count, no
/// table, and loses at most this many repeats.
pub const KEEP_AFTER: u32 = 64;
/// The table's slots: one string each, by its hash; a string seen in a slot another holds takes it over (so an answer's
/// unique ids cost a hash and a compare each, no growth), and one of the many repeated strings (layer ids, class and
/// type names) that loses its slot is written in full and kept again later.
const KEPT_SLOTS: usize = 1024;
const SLOT_EMPTY: u32 = u32::MAX;
const SLOT_SEEN_ONCE: u32 = u32::MAX - 1;

/// How a string goes on the wire (KeptStrs::decide).
pub enum StrWire {
    /// in full (tag 5)
    Full,
    /// in full and kept (tag 21)
    Keep,
    /// by its kept number (tag 22)
    Again(u32),
}

/// Which strings an answer keeps (tags 21 and 22), for value.rs's writer and any crate that writes the same bytes by
/// hand (vwx's model3d_walk AnswerWriter): each decides through this, so their bytes are the same. `K` holds a slot's
/// string: a borrowed `&str` where the strings outlive the writing, a `String` (its room reused) where they don't.
pub struct KeptStrs<K> {
    seen: u32,
    /// each slot's string, its hash (compared before its bytes) and SLOT_EMPTY, SLOT_SEEN_ONCE or its kept number
    slots: Vec<(K, u32, u32)>,
    kept: u32,
}

impl<K: AsRef<str> + Default> Default for KeptStrs<K> {
    fn default() -> Self {
        KeptStrs { seen: 0, slots: Vec::new(), kept: 0 }
    }
}

impl<K: AsRef<str> + Default> KeptStrs<K> {
    /// How `s` goes on the wire; `store` puts it in the slot it takes (when it is written in full past KEEP_AFTER).
    pub fn decide(&mut self, s: &str, store: impl FnOnce(&mut K)) -> StrWire {
        if s.len() < KEEP_MIN || s.len() > KEEP_MAX {
            return StrWire::Full;
        }
        if self.seen < KEEP_AFTER {
            self.seen += 1;
            return StrWire::Full;
        }
        if self.slots.is_empty() {
            self.slots = (0..KEPT_SLOTS).map(|_| (K::default(), 0, SLOT_EMPTY)).collect();
        }
        let h = str_hash(s);
        let slot = &mut self.slots[h as usize & (KEPT_SLOTS - 1)];
        if slot.2 != SLOT_EMPTY && slot.1 == h && slot.0.as_ref() == s {
            if slot.2 != SLOT_SEEN_ONCE {
                return StrWire::Again(slot.2);
            }
            slot.2 = self.kept;
            self.kept += 1;
            return StrWire::Keep;
        }
        store(&mut slot.0);
        slot.1 = h;
        slot.2 = SLOT_SEEN_ONCE;
        StrWire::Full
    }
}

/// A string's hash for KeptStrs's slots: its length and its first and last 16 bytes (all of one up to 32), 8 bytes a
/// step (FxHash's multiply), so a long string costs no more than a short one; the top 32 bits, the best mixed.
fn str_hash(s: &str) -> u32 {
    const K: u64 = 0x517c_c1b7_2722_0a95;
    let b = s.as_bytes();
    let n = b.len();
    let word = |at: usize| u64::from_le_bytes(b[at..at + 8].try_into().unwrap());
    let mix = |h: u64, w: u64| (h.rotate_left(5) ^ w).wrapping_mul(K);
    let mut h = (n as u64).wrapping_mul(K);
    if n >= 16 {
        h = mix(mix(h, word(0)), word(8));
        h = mix(mix(h, word(n - 16)), word(n - 8));
    } else if n >= 8 {
        h = mix(mix(h, word(0)), word(n - 8));
    } else {
        // 4 to 7 bytes (KEEP_MIN): the first 4 and the last 4
        let w = |at: usize| u32::from_le_bytes(b[at..at + 4].try_into().unwrap()) as u64;
        h = mix(h, w(0) | (w(n - 4) << 32));
    }
    (h >> 32) as u32
}

/// The keys an encoder has numbered, by their text: borrowed from the value being written (to_bytes, Keys), or owned
/// (Writer, OwnedKeys: the values it writes may be dropped before the bytes are done).
trait KeyTable<'a> {
    /// empty, with no allocation
    fn empty() -> Self;
    /// empty, sized for a typical answer's few keys
    fn sized() -> Self;
    fn id(&self, k: &str) -> Option<u32>;
    /// numbers a new key (the next number)
    fn add(&mut self, k: &'a str) -> u32;
}

impl<'a> KeyTable<'a> for Keys<'a> {
    fn empty() -> Self {
        Keys::default()
    }
    fn sized() -> Self {
        Keys::with_capacity_and_hasher(16, Default::default())
    }
    #[inline]
    fn id(&self, k: &str) -> Option<u32> {
        self.get(k).copied()
    }
    #[inline]
    fn add(&mut self, k: &'a str) -> u32 {
        let id = self.len() as u32;
        self.insert(k, id);
        id
    }
}

/// Keys with their own text (Writer's).
struct OwnedKeys(std::collections::HashMap<Box<str>, u32, std::hash::BuildHasherDefault<Fnv>>);

impl<'a> KeyTable<'a> for OwnedKeys {
    fn empty() -> Self {
        OwnedKeys(Default::default())
    }
    fn sized() -> Self {
        OwnedKeys(std::collections::HashMap::with_capacity_and_hasher(16, Default::default()))
    }
    #[inline]
    fn id(&self, k: &str) -> Option<u32> {
        self.0.get(k).copied()
    }
    fn add(&mut self, k: &'a str) -> u32 {
        let id = self.0.len() as u32;
        self.0.insert(k.into(), id);
        id
    }
}

/// How a kept string's slot holds its text (KeptStrs): borrowed from the value being written (to_bytes), or its own
/// copy (Writer: the values it writes may be dropped before the bytes are done).
trait KeptText<'a>: Default + AsRef<str> {
    fn hold(&mut self, s: &'a str);
}

impl<'a> KeptText<'a> for &'a str {
    fn hold(&mut self, s: &'a str) {
        *self = s;
    }
}

impl<'a> KeptText<'a> for String {
    fn hold(&mut self, s: &'a str) {
        self.clear();
        self.push_str(s);
    }
}

/// What the bytes have numbered so far: the keys, the shapes (key lists) as a trie of key numbers, and the strings kept.
struct Enc<K, S> {
    keys: K,
    /// (trie node, key number) to the node after that key; node 0 is the empty key list
    trie: std::collections::HashMap<(u32, u32), u32, std::hash::BuildHasherDefault<Fnv>>,
    /// each trie node's shape number, NO_SHAPE where no object has had that key list
    shape_of: Vec<u32>,
    shapes: u32,
    /// Shapes by where their keys' text lies: most objects are made by the same code with the same `&'static str`
    /// keys, so their key lists are the same (address, length) pairs. While the value is borrowed for 'a no two
    /// different texts can share an address and length, so equal pairs are equal keys and the shape is found without
    /// hashing or comparing any text. A slot holds the pairs flat in `seen_keys` (from, count) with its shape number.
    seen: Vec<SeenShape>,
    seen_keys: Vec<(usize, usize)>,
    /// objects written so far, counted until the address cache is made (SEEN_AFTER of them)
    objects: u32,
    /// the strings an answer keeps (tags 21 and 22)
    strs: KeptStrs<S>,
}

#[derive(Clone, Copy)]
struct SeenShape {
    from: u32,
    count: u32,
    shape: u32,
}

const NO_SHAPE: u32 = u32::MAX;
/// slots in the address cache (a power of two)
const SEEN_SLOTS: usize = 64;
/// objects an encoder writes before its address cache is made: a call that writes a few objects (a one-object answer is
/// most calls) does not pay for filling SEEN_SLOTS slots, and seen_shape finds nothing until then, as the cache is empty
const SEEN_AFTER: u32 = 4;

impl<K, S: Default + AsRef<str>> Enc<K, S> {
    fn new<'a>() -> Enc<K, S>
    where
        K: KeyTable<'a>,
    {
        Enc {
            keys: K::empty(),
            trie: Default::default(),
            shape_of: Vec::new(),
            shapes: 0,
            seen: Vec::new(),
            seen_keys: Vec::new(),
            objects: 0,
            strs: KeptStrs::default(),
        }
    }

    /// A string: by number when it was kept (22), kept when it is the second time (21), else in full (5).
    fn put_string<'a>(&mut self, out: &mut Vec<u8>, s: &'a str)
    where
        S: KeptText<'a>,
    {
        match self.strs.decide(s, |k| k.hold(s)) {
            StrWire::Full => {
                out.push(5);
                put_str(out, s);
            }
            StrWire::Keep => {
                out.push(21);
                put_str(out, s);
            }
            StrWire::Again(n) => {
                out.push(22);
                put_u32(out, n as usize);
            }
        }
    }

    /// Makes the tables an object's shape is numbered in, the first time an object is written (a number, a string or a
    /// number list needs none): sized for a typical answer's few keys and shapes, so their first inserts do not grow them.
    fn ensure_tables<'a>(&mut self)
    where
        K: KeyTable<'a>,
    {
        if self.shape_of.is_empty() {
            self.keys = K::sized();
            self.trie = std::collections::HashMap::with_capacity_and_hasher(16, Default::default());
            self.shape_of = Vec::with_capacity(16);
            self.shape_of.push(NO_SHAPE);
        }
    }

    /// The address-cache slot of a key list.
    fn slot_of(kv: &[(Key, Value)]) -> usize {
        let mut h = kv.len() as u64;
        for (k, _) in kv {
            let s = k.as_str();
            h = (h ^ s.as_ptr() as u64 ^ ((s.len() as u64) << 48)).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        }
        (h >> 40) as usize & (SEEN_SLOTS - 1)
    }

    /// The shape number from the address cache, when this slot holds this very key list.
    fn seen_shape(&self, slot: usize, kv: &[(Key, Value)]) -> Option<u32> {
        let s = self.seen.get(slot)?;
        if s.shape == NO_SHAPE || s.count as usize != kv.len() {
            return None;
        }
        let pairs = &self.seen_keys[s.from as usize..(s.from + s.count) as usize];
        for ((k, _), &(p, n)) in kv.iter().zip(pairs) {
            let t = k.as_str();
            if t.as_ptr() as usize != p || t.len() != n {
                return None;
            }
        }
        Some(s.shape)
    }

    /// Remembers a key list's shape in its address-cache slot (the slot's last list wins).
    fn see(&mut self, slot: usize, kv: &[(Key, Value)], shape: u32) {
        if self.seen.is_empty() {
            self.objects += 1;
            if self.objects < SEEN_AFTER {
                return;
            }
            self.seen = vec![SeenShape { from: 0, count: 0, shape: NO_SHAPE }; SEEN_SLOTS];
        }
        let pairs = kv.iter().map(|(k, _)| (k.as_str().as_ptr() as usize, k.as_str().len()));
        let old = self.seen[slot];
        let from = if old.shape != NO_SHAPE && old.count as usize == kv.len() {
            // the same length: over the slot's old pairs
            let at = old.from as usize;
            for (i, pair) in pairs.enumerate() {
                self.seen_keys[at + i] = pair;
            }
            old.from
        } else if self.seen_keys.len() + kv.len() <= u32::MAX as usize {
            // the flat pair list grows by at most the value's own keys
            let at = self.seen_keys.len() as u32;
            self.seen_keys.extend(pairs);
            at
        } else {
            return;
        };
        self.seen[slot] = SeenShape { from, count: kv.len() as u32, shape };
    }

    /// The shape number of a key list written before, None when the list or one of its keys is new.
    fn known_shape<'a, 's>(&self, keys: impl Iterator<Item = &'s str>) -> Option<u32>
    where
        K: KeyTable<'a>,
    {
        let mut node = 0u32;
        for k in keys {
            let id = self.keys.id(k)?;
            node = *self.trie.get(&(node, id))?;
        }
        let shape = self.shape_of[node as usize];
        (shape != NO_SHAPE).then_some(shape)
    }

    /// A new shape's header (tag 18, the key count, each key as put_key writes it), the shape numbered: its number.
    fn put_new_shape<'a>(&mut self, out: &mut Vec<u8>, n: usize, keys: impl Iterator<Item = &'a str>) -> u32
    where
        K: KeyTable<'a>,
    {
        out.push(18);
        put_u32(out, n);
        let mut node = 0u32;
        for k in keys {
            let id = put_key(out, k, &mut self.keys);
            node = match self.trie.get(&(node, id)) {
                Some(&n) => n,
                None => {
                    let n = self.shape_of.len() as u32;
                    self.shape_of.push(NO_SHAPE);
                    self.trie.insert((node, id), n);
                    n
                }
            };
        }
        let shape = self.shapes;
        self.shape_of[node as usize] = shape;
        self.shapes += 1;
        shape
    }

    /// Empties the address cache: the addresses it holds are of a value no longer borrowed (Writer::value), whose
    /// text other text may come to share.
    fn forget_addresses(&mut self) {
        if !self.seen_keys.is_empty() {
            for s in self.seen.iter_mut() {
                s.shape = NO_SHAPE;
            }
            self.seen_keys.clear();
        }
    }
}

/// The key as the header says: its text the first time, its number after. Gives its number.
fn put_key<'a, K: KeyTable<'a>>(out: &mut Vec<u8>, k: &'a str, keys: &mut K) -> u32 {
    if let Some(id) = keys.id(k) {
        out.extend_from_slice(&(0x8000_0000 | id).to_le_bytes());
        id
    } else {
        let id = keys.add(k);
        put_str(out, k);
        id
    }
}

/// A run of numbers of one kind: its count, then each number's little-endian bytes, copied in one piece where the
/// machine is little-endian (WebAssembly always is, wasm::le_bytes) and number by number elsewhere: the same bytes.
fn put_items<T: Plain, const W: usize>(out: &mut Vec<u8>, items: &[T], le: fn(T) -> [u8; W]) {
    put_u32(out, items.len());
    match le_bytes(items) {
        Some(bytes) => out.extend_from_slice(bytes),
        None => {
            out.reserve(items.len() * W);
            for x in items {
                out.extend_from_slice(&le(*x));
            }
        }
    }
}

fn put_u32(out: &mut Vec<u8>, n: usize) {
    out.extend_from_slice(&(n as u32).to_le_bytes());
}

fn put_str(out: &mut Vec<u8>, s: &str) {
    put_u32(out, s.len());
    out.extend_from_slice(s.as_bytes());
}

/// The value as bytes, appended to `out` (its keys numbered afresh: the bytes stand alone).
pub fn write(v: &Value, out: &mut Vec<u8>) {
    write_in(v, out, &mut Enc::<Keys, &str>::new());
}

/// A number: a whole one that fits in an i32 (and is not -0) as 17 and four bytes, any other as 4 and eight.
#[inline]
fn put_num(out: &mut Vec<u8>, n: f64) {
    if n.fract() == 0.0 && n >= -2147483648.0 && n <= 2147483647.0 && !(n == 0.0 && n.is_sign_negative()) {
        let b = (n as i32).to_le_bytes();
        out.extend_from_slice(&[17, b[0], b[1], b[2], b[3]]);
    } else {
        let b = n.to_le_bytes();
        out.extend_from_slice(&[4, b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]);
    }
}

fn write_in<'a, K: KeyTable<'a>, S: KeptText<'a>>(v: &'a Value, out: &mut Vec<u8>, keys: &mut Enc<K, S>) {
    match v {
        Value::Undefined => out.push(0),
        Value::Null => out.push(1),
        Value::Bool(false) => out.push(2),
        Value::Bool(true) => out.push(3),
        Value::Num(n) => put_num(out, *n),
        Value::Str(s) => keys.put_string(out, s),
        Value::Str16(u) => {
            out.push(16);
            put_items(out, u, u16::to_le_bytes);
        }
        Value::Arr(a) => {
            out.push(6);
            put_u32(out, a.len());
            for x in a {
                write_in(x, out, keys);
            }
        }
        Value::Obj(kv) => {
            keys.ensure_tables();
            let slot = Enc::<K, S>::slot_of(kv);
            if let Some(shape) = keys.seen_shape(slot, kv) {
                out.push(19);
                put_u32(out, shape as usize);
            } else if let Some(shape) = keys.known_shape(kv.iter().map(|(k, _)| k.as_str())) {
                keys.see(slot, kv, shape);
                out.push(19);
                put_u32(out, shape as usize);
            } else {
                let shape = keys.put_new_shape(out, kv.len(), kv.iter().map(|(k, _)| k.as_str()));
                keys.see(slot, kv, shape);
            }
            for (_, x) in kv {
                write_in(x, out, keys);
            }
        }
        Value::Bytes(b) => {
            out.push(8);
            put_u32(out, b.len());
            out.extend_from_slice(b);
        }
        Value::Nums(n) => {
            out.push(9);
            put_items(out, n, f64::to_le_bytes);
        }
        Value::F32s(n) => {
            out.push(10);
            put_items(out, n, f32::to_le_bytes);
        }
        Value::F64s(n) => {
            out.push(11);
            put_items(out, n, f64::to_le_bytes);
        }
        Value::U16s(n) => {
            out.push(12);
            put_items(out, n, u16::to_le_bytes);
        }
        Value::U32s(n) => {
            out.push(13);
            put_items(out, n, u32::to_le_bytes);
        }
        Value::I32s(n) => {
            out.push(14);
            put_items(out, n, i32::to_le_bytes);
        }
        Value::Map(kv) => {
            out.push(15);
            put_u32(out, kv.len());
            for (k, x) in kv {
                write_in(k, out, keys);
                write_in(x, out, keys);
            }
        }
    }
}

/// The value as bytes.
pub fn to_bytes(v: &Value) -> Vec<u8> {
    // a small answer (most are) fills its first 256 bytes without a grow; a big one grows by doubling from there
    let mut out = Vec::with_capacity(256);
    to_bytes_into(v, &mut out);
    out
}

/// to_bytes into `out`, which is cleared first and keeps its room (a call's answer buffer is reused, see wasm.rs).
pub fn to_bytes_into(v: &Value, out: &mut Vec<u8>) {
    out.clear();
    if out.capacity() < 256 {
        out.reserve(256);
    }
    if !write_lone_object(v, out) {
        write_in(v, out, &mut Enc::<Keys, &str>::new());
    }
    // a big answer's doubling leaves up to as much again unused (35 MB of answer in a 64 MB room): handed back, in place
    // (the module's allocator shrinks a block where it is, no copy), so the room is the answer's while it is kept
    if out.capacity() - out.len() > SLACK_BYTES {
        out.shrink_to_fit();
    }
}

/// Unused room past which to_bytes hands its tail back.
const SLACK_BYTES: usize = 1 << 20;

/// Keys in an object write_lone_object writes: more, and the check that no two are the same costs more than the tables.
const LONE_KEYS: usize = 16;
/// Items in a list of plain values an object may hold for write_lone_object to write it.
const LONE_ITEMS: usize = 64;

/// A value that holds no object (so writes no key): not an object, a Map or a list (a typed array or number list is fine).
fn plain(v: &Value) -> bool {
    !matches!(v, Value::Obj(_) | Value::Map(_) | Value::Arr(_))
}

/// The commonest answer, one object of distinct keys whose values hold no object (plain, or a short list of plain
/// values), written as write_in writes it with no table made: it is the first object, so its shape is new and each key
/// is new and written in full (tag 18, the count, each key), then its values, which name no key. False, with nothing
/// written, for any other value. The bytes are write_in's (wireBytes.check.ts compares them through the probe).
fn write_lone_object(v: &Value, out: &mut Vec<u8>) -> bool {
    let Value::Obj(kv) = v else { return false };
    if kv.len() > LONE_KEYS {
        return false;
    }
    for (i, (k, x)) in kv.iter().enumerate() {
        let fits = match x {
            Value::Arr(a) => a.len() <= LONE_ITEMS && a.iter().all(plain),
            other => plain(other),
        };
        if !fits {
            return false;
        }
        let t = k.as_str();
        if kv[..i].iter().any(|(j, _)| j.as_str() == t) {
            return false;
        }
    }
    out.push(18);
    put_u32(out, kv.len());
    for (k, _) in kv {
        put_str(out, k.as_str());
    }
    let mut enc = Enc::<Keys, &str>::new();
    for (_, x) in kv {
        write_in(x, out, &mut enc);
    }
    true
}

// ---- writing as it goes -------------------------------------------------------------------------------------

/// Writes an answer's bytes as the answer is made, not from a Value built whole first: the same bytes to_bytes gives for
/// the value the calls describe, so the answer can be written as its parts are made and each part dropped once written
/// (an op's memory peak is then the bytes and the part in hand, not the bytes and the whole Value). Its parts are written
/// in the value's order, each by the call for its kind: `obj` (or `obj_static`) then the object's values in its keys'
/// order; `arr` (or `arr_open`, then the items, then `arr_close` with their count) then the items; `map` then each key
/// and value; or any part as a Value with `value`. Keys and shapes are numbered across all of them as to_bytes numbers
/// them, so the objects `value` writes and those `obj` writes share their shapes. The bytes are the answer once `finish`
/// gives them: an op answers `wasm::encoded(writer.finish())`.
pub struct Writer {
    out: Vec<u8>,
    enc: Enc<OwnedKeys, String>,
    /// shapes by the address and length of a `&'static` key list (obj_static): its address is its own for the program's life
    statics: std::collections::HashMap<(usize, usize), u32, std::hash::BuildHasherDefault<Fnv>>,
}

/// Where an array of a count not yet known was opened (Writer::arr_open): its count is written at arr_close.
#[must_use]
pub struct ArrOpen(usize);

impl Default for Writer {
    fn default() -> Self {
        Writer::new()
    }
}

impl Writer {
    pub fn new() -> Writer {
        Writer::with_capacity(256)
    }

    /// A writer whose bytes have room for `n` before they grow.
    pub fn with_capacity(n: usize) -> Writer {
        let mut enc = Enc::<OwnedKeys, String>::new();
        enc.ensure_tables();
        Writer { out: Vec::with_capacity(n), enc, statics: Default::default() }
    }

    /// The bytes written so far.
    pub fn len(&self) -> usize {
        self.out.len()
    }

    pub fn is_empty(&self) -> bool {
        self.out.is_empty()
    }

    /// The bytes: the answer, as to_bytes would give it.
    pub fn finish(self) -> Vec<u8> {
        self.out
    }

    pub fn undefined(&mut self) {
        self.out.push(0);
    }

    pub fn null(&mut self) {
        self.out.push(1);
    }

    pub fn bool(&mut self, b: bool) {
        self.out.push(if b { 3 } else { 2 });
    }

    pub fn num(&mut self, n: f64) {
        put_num(&mut self.out, n);
    }

    /// A string, kept by number as to_bytes keeps it (tags 21 and 22).
    pub fn str(&mut self, s: &str) {
        self.enc.put_string(&mut self.out, s);
    }

    /// A string as UTF-16 code units (Value::Str16).
    pub fn str16(&mut self, u: &[u16]) {
        self.out.push(16);
        put_items(&mut self.out, u, u16::to_le_bytes);
    }

    /// A Uint8Array (Value::Bytes).
    pub fn bytes(&mut self, b: &[u8]) {
        self.out.push(8);
        put_u32(&mut self.out, b.len());
        self.out.extend_from_slice(b);
    }

    /// A plain list of numbers (Value::Nums).
    pub fn nums(&mut self, n: &[f64]) {
        self.out.push(9);
        put_items(&mut self.out, n, f64::to_le_bytes);
    }

    pub fn f32s(&mut self, n: &[f32]) {
        self.out.push(10);
        put_items(&mut self.out, n, f32::to_le_bytes);
    }

    pub fn f64s(&mut self, n: &[f64]) {
        self.out.push(11);
        put_items(&mut self.out, n, f64::to_le_bytes);
    }

    pub fn u16s(&mut self, n: &[u16]) {
        self.out.push(12);
        put_items(&mut self.out, n, u16::to_le_bytes);
    }

    pub fn u32s(&mut self, n: &[u32]) {
        self.out.push(13);
        put_items(&mut self.out, n, u32::to_le_bytes);
    }

    pub fn i32s(&mut self, n: &[i32]) {
        self.out.push(14);
        put_items(&mut self.out, n, i32::to_le_bytes);
    }

    /// An array of `n` items: the items are written next.
    pub fn arr(&mut self, n: usize) {
        self.out.push(6);
        put_u32(&mut self.out, n);
    }

    /// An array whose count is known only once its items are written: the items next, then arr_close with their count.
    pub fn arr_open(&mut self) -> ArrOpen {
        self.out.push(6);
        let at = self.out.len();
        put_u32(&mut self.out, 0);
        ArrOpen(at)
    }

    /// The count of the array arr_open opened: how many items were written since.
    pub fn arr_close(&mut self, open: ArrOpen, n: usize) {
        self.out[open.0..open.0 + 4].copy_from_slice(&(n as u32).to_le_bytes());
    }

    /// A Map of `n` entries: each key and its value are written next, in turn.
    pub fn map(&mut self, n: usize) {
        self.out.push(15);
        put_u32(&mut self.out, n);
    }

    /// An object of these keys, in this order: its values are written next, one per key in the same order.
    pub fn obj(&mut self, keys: &[&str]) {
        self.obj_shape(keys);
    }

    /// An object of a key list the program holds for its whole life (a `&'static` list, as `&["x", "y"]` is): as obj,
    /// its shape found by the list's address after the first time.
    pub fn obj_static(&mut self, keys: &'static [&'static str]) {
        let at = (keys.as_ptr() as usize, keys.len());
        match self.statics.get(&at) {
            Some(&shape) => {
                self.out.push(19);
                put_u32(&mut self.out, shape as usize);
            }
            None => {
                let shape = self.obj_shape(keys);
                self.statics.insert(at, shape);
            }
        }
    }

    fn obj_shape(&mut self, keys: &[&str]) -> u32 {
        match self.enc.known_shape(keys.iter().copied()) {
            Some(shape) => {
                self.out.push(19);
                put_u32(&mut self.out, shape as usize);
                shape
            }
            None => self.enc.put_new_shape(&mut self.out, keys.len(), keys.iter().copied()),
        }
    }

    /// A value written whole, as to_bytes writes it, its keys and shapes numbered with the rest: it may be dropped after.
    pub fn value(&mut self, v: &Value) {
        write_in(v, &mut self.out, &mut self.enc);
        // the cache holds this value's key addresses, which other text may take once it is dropped
        self.enc.forget_addresses();
    }
}

// ---- reading ------------------------------------------------------------------------------------------------

struct Reader<'a> {
    b: &'a [u8],
    at: usize,
    /// the keys read so far, by number (see the header); an object's key is a clone of its text here, not a copy
    keys: Vec<Arc<str>>,
    /// the shapes (key lists) read so far, by number: each object of a shape shares its key list
    shapes: Vec<Arc<[Arc<str>]>>,
    /// whether this is a call's message, which may hold byte arrays in rooms of their own (tag 20)
    call: bool,
    /// the strings kept so far (tag 21), by number (tag 22)
    strs: Vec<String>,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self.at.checked_add(n).filter(|&e| e <= self.b.len()).ok_or("the value's bytes end too soon")?;
        let s = &self.b[self.at..end];
        self.at = end;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }
    fn u32(&mut self) -> Result<usize, String> {
        let s = self.take(4)?;
        Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize)
    }
    fn str(&mut self) -> Result<String, String> {
        let n = self.u32()?;
        let bytes = self.take(n)?;
        // valid UTF-8 (what both writers write) through from_utf8, whose ASCII runs are checked a word at a time; the
        // lossy walk only for bytes that aren't, which it reads as it always did
        Ok(match std::str::from_utf8(bytes) {
            Ok(s) => s.to_owned(),
            Err(_) => String::from_utf8_lossy(bytes).into_owned(),
        })
    }
    fn key(&mut self) -> Result<Arc<str>, String> {
        let n = self.u32()?;
        if n & 0x8000_0000 != 0 {
            return self.keys.get(n & 0x7fff_ffff).cloned().ok_or_else(|| "a key number with no key".to_string());
        }
        let bytes = self.take(n)?;
        let k: Arc<str> = match std::str::from_utf8(bytes) {
            Ok(t) => Arc::from(t),
            Err(_) => Arc::from(String::from_utf8_lossy(bytes).as_ref()),
        };
        self.keys.push(k.clone());
        Ok(k)
    }
    fn items<T: Plain, const W: usize>(&mut self, f: fn([u8; W]) -> T) -> Result<Vec<T>, String> {
        let n = self.u32()?;
        let s = self.take(n.checked_mul(W).ok_or("too many items")?)?;
        // the bytes copied in one piece on a little-endian machine (wasm::from_le_bytes), else number by number
        if let Some(v) = from_le_bytes(s) {
            return Ok(v);
        }
        Ok(s.chunks_exact(W).map(|c| f(c.try_into().unwrap())).collect())
    }
    /// An object of these keys, its values read in their order.
    fn shaped(&mut self, ks: Arc<[Arc<str>]>) -> Result<Value, String> {
        let mut kv = Vec::with_capacity(ks.len());
        for k in ks.iter() {
            kv.push((Key::Shared(k.clone()), self.value()?));
        }
        Ok(Value::Obj(kv))
    }
    /// An array of strings (tag 23): their UTF-16 lengths, then their UTF-8 together, each split off by its length.
    fn strings(&mut self) -> Result<Value, String> {
        let n = self.u32()?;
        let bytes = self.u32()?;
        let lens = self.take(n.checked_mul(4).ok_or("a string list too long")?)?;
        let text = std::str::from_utf8(self.take(bytes)?).map_err(|_| "a string list that is not UTF-8".to_string())?;
        let tb = text.as_bytes();
        let mut a = Vec::with_capacity(n.min(1 << 20));
        let mut at = 0usize;
        for c in lens.chunks_exact(4) {
            let units = u32::from_le_bytes([c[0], c[1], c[2], c[3]]) as usize;
            let start = at;
            let mut u = 0usize;
            // a character's UTF-8 lead byte gives its width; past U+FFFF it is two UTF-16 units
            while u < units {
                let b = *tb.get(at).ok_or("a string list shorter than its lengths")?;
                let (w, k) = if b < 0x80 {
                    (1, 1)
                } else if b < 0xe0 {
                    (2, 1)
                } else if b < 0xf0 {
                    (3, 1)
                } else {
                    (4, 2)
                };
                at += w;
                u += k;
            }
            if u != units || at > tb.len() {
                return Err("a string list split inside a character".to_string());
            }
            a.push(Value::Str(text[start..at].to_owned()));
        }
        if at != tb.len() {
            return Err("a string list longer than its lengths".to_string());
        }
        Ok(Value::Arr(a))
    }

    fn value(&mut self) -> Result<Value, String> {
        Ok(match self.u8()? {
            0 => Value::Undefined,
            1 => Value::Null,
            2 => Value::Bool(false),
            3 => Value::Bool(true),
            4 => {
                let s = self.take(8)?;
                Value::Num(f64::from_le_bytes(s.try_into().unwrap()))
            }
            5 => Value::Str(self.str()?),
            6 => {
                let n = self.u32()?;
                let mut a = Vec::with_capacity(n.min(1 << 20));
                for _ in 0..n {
                    a.push(self.value()?);
                }
                Value::Arr(a)
            }
            7 => {
                let n = self.u32()?;
                let mut kv = Vec::with_capacity(n.min(1 << 16));
                for _ in 0..n {
                    let k = self.key()?;
                    kv.push((Key::Shared(k), self.value()?));
                }
                Value::Obj(kv)
            }
            18 => {
                let n = self.u32()?;
                let mut ks: Vec<Arc<str>> = Vec::with_capacity(n.min(1 << 16));
                for _ in 0..n {
                    ks.push(self.key()?);
                }
                let ks: Arc<[Arc<str>]> = ks.into();
                self.shapes.push(ks.clone());
                self.shaped(ks)?
            }
            19 => {
                let n = self.u32()?;
                let ks = self.shapes.get(n).cloned().ok_or("a shape number with no shape")?;
                self.shaped(ks)?
            }
            8 => {
                let n = self.u32()?;
                Value::Bytes(self.take(n)?.to_vec())
            }
            9 => Value::Nums(self.items(f64::from_le_bytes)?),
            10 => Value::F32s(self.items(f32::from_le_bytes)?),
            11 => Value::F64s(self.items(f64::from_le_bytes)?),
            12 => Value::U16s(self.items(u16::from_le_bytes)?),
            13 => Value::U32s(self.items(u32::from_le_bytes)?),
            14 => Value::I32s(self.items(i32::from_le_bytes)?),
            15 => {
                let n = self.u32()?;
                let mut kv = Vec::with_capacity(n.min(1 << 16));
                for _ in 0..n {
                    let k = self.value()?;
                    kv.push((k, self.value()?));
                }
                Value::Map(kv)
            }
            16 => Value::Str16(self.items(u16::from_le_bytes)?),
            17 => {
                let s = self.take(4)?;
                Value::Num(i32::from_le_bytes(s.try_into().unwrap()) as f64)
            }
            20 => {
                if !self.call {
                    return Err("a byte array held outside the message, which only a call's message has".to_string());
                }
                let n = self.u32()?;
                let at = self.u32()?;
                // SAFETY: a call's message (wasm.ts) gives each such array a room of its own from rodeo_alloc, `n` bytes
                // long with capacity `n` (alloc's Vec, forgotten), and names it once; the room is taken over here, so the
                // array is owned by the value alone
                Value::Bytes(unsafe { crate::wasm::take_room(at, n)? })
            }
            21 => {
                let s = self.str()?;
                self.strs.push(s.clone());
                Value::Str(s)
            }
            22 => {
                let n = self.u32()?;
                Value::Str(self.strs.get(n).cloned().ok_or("a string number with no kept string")?)
            }
            23 => self.strings()?,
            t => return Err(format!("a value with tag {t}, which is not one")),
        })
    }
}

/// The value these bytes hold.
pub fn from_bytes(b: &[u8]) -> Result<Value, String> {
    let mut r = Reader { b, at: 0, keys: Vec::new(), shapes: Vec::new(), call: false, strs: Vec::new() };
    r.value()
}

/// The value a call's message holds (wasm.rs's `call`): as from_bytes, and its byte arrays held in rooms of their own
/// (tag 20) are taken over rather than copied. Such a room is owned by the value once read; one the reader never
/// reaches (the message failed earlier) is not freed.
pub fn from_message(b: &[u8]) -> Result<Value, String> {
    let mut r = Reader { b, at: 0, keys: Vec::new(), shapes: Vec::new(), call: true, strs: Vec::new() };
    r.value()
}

/// The value a call's message holds, as from_message, but a top-level number list (tag 9) comes as the array of numbers an
/// operation takes (`Value::Arr` of `Value::Num`, what wasm.rs's `unpacked` made of a `Nums`), read in one pass rather
/// than packed and then unpacked. The same value.
pub fn from_message_unpacked(b: &[u8]) -> Result<Value, String> {
    if b.first() != Some(&9) {
        return from_message(b).map(|v| match v {
            Value::Nums(n) => Value::Arr(n.into_iter().map(Value::Num).collect()),
            other => other,
        });
    }
    let mut r = Reader { b, at: 1, keys: Vec::new(), shapes: Vec::new(), call: true, strs: Vec::new() };
    let n = r.u32()?;
    let s = r.take(n.checked_mul(8).ok_or("too many items")?)?;
    let mut a = Vec::with_capacity(n.min(1 << 20));
    for c in s.chunks_exact(8) {
        a.push(Value::Num(f64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]])));
    }
    Ok(Value::Arr(a))
}
