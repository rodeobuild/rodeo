//! objects.ts's readers (../../src/objects.ts): hex, u16, u32, i32, f64, utf16At, chainLayout and the Cursor, step for
//! step. Reads past the end of a payload give 0 bytes, as a typed array's undefined does in JavaScript; f64 past the
//! end is a DataView's RangeError. The objects a decoder reads arrive as a Map of class → [guid, payload] pairs
//! (`Objects::from_value`), the classes it needs only.

use crate::pln::{
    allocation, allocation_head, allocation_into, allocation_size, expand_group, is_allocation, is_group, is_rof, next_block, qlz_header, qlz_into, window,
    Block, FIRST, SYSTEM_TAG,
};
use crate::libparts::{stream_content, StreamedContent};
use rodeo_format::js;
use rodeo_format::Value;
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

/// Where a class's own data starts: after the class GUID and the 23-byte object header.
pub const OBJECT_DATA: i64 = 39;

/// The message of a DataView read past its end (V8's RangeError), as objects.ts's f64 throws it.
pub const DATAVIEW_RANGE: &str = "Offset is outside the bounds of the DataView";

/// A byte at `o`, 0 past either end (undefined in JavaScript, which reads as 0 in the bit operations).
#[inline]
pub fn byte(b: &[u8], o: i64) -> u32 {
    if o >= 0 && (o as usize) < b.len() {
        b[o as usize] as u32
    } else {
        0
    }
}

/// objects.ts's u16: `b[o] | (b[o + 1] << 8)`.
#[inline]
pub fn u16(b: &[u8], o: i64) -> u32 {
    byte(b, o) | (byte(b, o + 1) << 8)
}

/// objects.ts's u32: `(… ) >>> 0`.
#[inline]
pub fn u32(b: &[u8], o: i64) -> u32 {
    byte(b, o) | (byte(b, o + 1) << 8) | (byte(b, o + 2) << 16) | (byte(b, o + 3) << 24)
}

/// objects.ts's i32.
#[inline]
pub fn i32(b: &[u8], o: i64) -> i32 {
    u32(b, o) as i32
}

/// objects.ts's f64: a little-endian f64 at `o`; past either end a DataView's RangeError.
#[inline]
pub fn f64(b: &[u8], o: i64) -> Result<f64, String> {
    if o < 0 || o + 8 > b.len() as i64 {
        return Err(DATAVIEW_RANGE.to_string());
    }
    let o = o as usize;
    let mut t = [0u8; 8];
    t.copy_from_slice(&b[o..o + 8]);
    Ok(f64::from_le_bytes(t))
}

/// `n` bytes from `o` as lower-case hex (objects.ts's hex), a byte past the end as 00.
pub fn hex(b: &[u8], o: i64, n: i64) -> String {
    let mut s = String::new();
    for i in 0..n.max(0) {
        let x = byte(b, o + i) as u8;
        s.push(HEX_DIGITS[(x >> 4) as usize] as char);
        s.push(HEX_DIGITS[(x & 15) as usize] as char);
    }
    s
}

const HEX_DIGITS: &[u8; 16] = b"0123456789abcdef";

/// A GUID's 16 bytes at `o` (zero past the end): the bytes `hex(b, o, 16)` writes.
#[inline]
pub fn guid_at(b: &[u8], o: i64) -> Guid {
    let mut g = [0u8; 16];
    for (i, x) in g.iter_mut().enumerate() {
        *x = byte(b, o + i as i64) as u8;
    }
    g
}

/// A GUID as the text objects.ts gives it.
pub fn guid_text(g: &Guid) -> String {
    hex_of(g)
}

/// Bytes as lower-case hex.
pub fn hex_of(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for &x in bytes {
        s.push(HEX_DIGITS[(x >> 4) as usize] as char);
        s.push(HEX_DIGITS[(x & 15) as usize] as char);
    }
    s
}

/// A GUID's 16 bytes, from its hex text (32 digits, as the objects keep them). Built at compile time for the constants.
pub const fn g(text: &str) -> Guid {
    let b = text.as_bytes();
    let mut out = [0u8; 16];
    let mut i = 0;
    while i < 16 {
        out[i] = (nibble(b[2 * i]) << 4) | nibble(b[2 * i + 1]);
        i += 1;
    }
    out
}

const fn nibble(c: u8) -> u8 {
    match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        _ => c - b'A' + 10,
    }
}

/// A GUID as its 16 bytes.
pub type Guid = [u8; 16];

/// What the classification scan reads from one link of an object (classifications.rs's link_facts): the element or building
/// material classification (tag 11) and its target item. Kept for a stored object once its payload is decoded (see
/// `Objects::note_decoded`), so the scan does not decode it again.
#[derive(Clone, Copy)]
pub struct LinkFact {
    pub element: bool,
    pub target: Guid,
}

/// A length-prefixed UTF-16 string at `o` (objects.ts's utf16At): its code units and where it ends.
pub struct Utf16 {
    pub text: Vec<u16>,
    pub end: i64,
}

/// objects.ts's utf16At: 01 00, a u32 count of code units (at most 2^20, in the data), the units. None when there isn't one.
pub fn utf16_at(d: &[u8], o: i64) -> Option<Utf16> {
    if o + 6 > d.len() as i64 || byte(d, o) != 1 || byte(d, o + 1) != 0 {
        return None;
    }
    let n = u32(d, o + 2) as i64;
    let end = o + 6 + 2 * n;
    if n > 1 << 20 || end > d.len() as i64 {
        return None;
    }
    let mut text = Vec::with_capacity(n as usize);
    let mut p = o + 6;
    while p < end {
        text.push(u16(d, p) as u16);
        p += 2;
    }
    Some(Utf16 { text, end })
}

/// Which Archicad's layout an object's class data follows (objects.ts's chainLayout): 22, 25, 27, 28 or 29.
pub fn chain_layout(d: &[u8], p: i64, end: i64) -> u32 {
    if byte(d, p - 6) == 0x83 {
        return 29;
    }
    if byte(d, p - 6) == 0x81 {
        return 22;
    }
    let before: i64 = if p >= 8 { u16(d, p - 8) as i64 } else { -1 };
    if before == 4 {
        return 25;
    }
    if before != 9 {
        return 27;
    }
    let n = u16(d, p + 16) as i64;
    let at = p + 18 + 2 * n;
    if n >= 5 && u16(d, p + 18 + 2 * (n - 5)) >= 3 && at + 4 <= end && at + 4 + u32(d, at) as i64 <= end {
        28
    } else {
        27
    }
}

/// objects.ts's Cursor: reads a payload in order, every read checked against its end.
pub struct Cursor<'a> {
    pub d: &'a [u8],
    pub at: usize,
}

impl<'a> Cursor<'a> {
    pub fn new(d: &'a [u8], at: usize) -> Cursor<'a> {
        Cursor { d, at }
    }

    pub fn left(&self) -> i64 {
        self.d.len() as i64 - self.at as i64
    }

    fn need(&mut self, n: usize) -> Result<usize, String> {
        if self.at + n > self.d.len() {
            return Err(format!("an object ends early ({n} bytes wanted at {} of {})", self.at, self.d.len()));
        }
        let at = self.at;
        self.at += n;
        Ok(at)
    }

    pub fn skip(&mut self, n: usize) -> Result<&mut Self, String> {
        self.need(n)?;
        Ok(self)
    }

    pub fn u8(&mut self) -> Result<u32, String> {
        let at = self.need(1)?;
        Ok(self.d[at] as u32)
    }

    pub fn u16(&mut self) -> Result<u32, String> {
        let at = self.need(2)?;
        Ok(u16(self.d, at as i64))
    }

    pub fn u32(&mut self) -> Result<u32, String> {
        let at = self.need(4)?;
        Ok(u32(self.d, at as i64))
    }

    pub fn i32(&mut self) -> Result<i32, String> {
        let at = self.need(4)?;
        Ok(i32(self.d, at as i64))
    }

    pub fn f64(&mut self) -> Result<f64, String> {
        let at = self.need(8)?;
        f64(self.d, at as i64)
    }

    pub fn guid(&mut self) -> Result<String, String> {
        let at = self.need(16)?;
        Ok(hex(self.d, at as i64, 16))
    }

    /// a length-prefixed UTF-16 string (01 00, u32 count, units)
    pub fn utf16(&mut self) -> Result<Vec<u16>, String> {
        match utf16_at(self.d, self.at as i64) {
            Some(s) => {
                self.at = s.end as usize;
                Ok(s.text)
            }
            None => Err(format!("no string at {}", self.at)),
        }
    }
}

/// One object: its GUID and its payload (the class GUID first).
pub struct Object<'a> {
    pub guid: Guid,
    pub data: &'a [u8],
}

/// The objects by class (class GUID hex as stored → objects), in the order the TypeScript's Map has them.
pub struct Objects<'a> {
    classes: Vec<(String, Vec<Object<'a>>)>,
    /// the library files gathered as they were read (stream_content): not objects of any class (see StreamedContent)
    streamed: &'a [StreamedContent],
    /// per class (parallel to `classes`): whether its objects are kept in stored form (LAZY_PARAM_CLASSES, the whole-model
    /// gather), so that `data` is the allocation as the file holds it and `payload` decodes it
    stored: Vec<bool>,
    /// the link facts of the stored objects whose payload was decoded (by GUID), kept by the gathered classes (`Gathered::link_facts`);
    /// None for objects that are not gathered (`from_value`)
    facts: Option<&'a RefCell<BTreeMap<Guid, Vec<LinkFact>>>>,
}

impl<'a> Objects<'a> {
    /// The input of a routed function: a Map of class → an array of [guid, payload] pairs.
    pub fn from_value(v: &'a Value) -> Result<Objects<'a>, String> {
        let kv = match v {
            Value::Map(kv) => kv,
            _ => return Err("the objects are not a Map".to_string()),
        };
        let mut classes = Vec::with_capacity(kv.len());
        for (k, list) in kv {
            let cls = k.as_str().ok_or("a class is not a string")?.to_string();
            let mut objs = Vec::new();
            for item in list.as_arr().unwrap_or(&[]) {
                let guid = item.at(0).as_str().ok_or("a guid is not a string")?;
                let data = item.at(1).as_bytes().ok_or("a payload is not bytes")?;
                objs.push(Object { guid: parse_guid(guid), data });
            }
            classes.push((cls, objs));
        }
        let stored = vec![false; classes.len()];
        Ok(Objects { classes, streamed: &[], stored, facts: None })
    }

    /// The objects of a gathered file, borrowed from it: the same classes and objects `from_value` reads from its Map.
    pub fn from_gathered(g: &'a Gathered) -> Objects<'a> {
        let classes: Vec<(String, Vec<Object<'a>>)> =
            g.classes.iter().map(|(cls, list)| (hex_of(cls), list.iter().map(|(guid, s)| Object { guid: *guid, data: g.bytes(*s) }).collect())).collect();
        let stored = g.classes.iter().map(|(_, list)| list.first().map_or(false, |(_, s)| s.stored)).collect();
        Objects { classes, streamed: &g.streamed, stored, facts: if g.record_facts { Some(&g.link_facts) } else { None } }
    }

    /// Drops the link facts once the classification scan has read them (the gathered classes are held on after it, and the facts are
    /// not read again).
    pub fn release_facts(&self) {
        if let Some(f) = self.facts {
            *f.borrow_mut() = BTreeMap::new();
        }
    }

    /// Records the link facts of a stored object whose payload was just decoded (`decoded`), so the classification scan (which runs
    /// after the library read in operation 464) reads them instead of decoding the object again. Other classes are not recorded.
    pub fn note_decoded(&self, cls: &str, o: &Object<'a>, decoded: &[u8]) {
        if let Some(f) = self.facts {
            if self.is_stored(cls) {
                f.borrow_mut().insert(o.guid, crate::classifications::link_facts(decoded));
            }
        }
    }

    /// Every object's link facts, class by class in the Map's order, as `for_each_payload` visits them: a stored object's facts are
    /// the ones recorded when it was decoded (`note_decoded`), else it is decoded here (for this call only). A stored allocation
    /// that fails to decode is an error here.
    pub fn for_each_link_facts<F: FnMut(Guid, &[LinkFact])>(&self, mut f: F) -> Result<(), String> {
        let recorded = self.facts.map(|c| c.borrow());
        let mut buf = Vec::new();
        for (i, (_, list)) in self.classes.iter().enumerate() {
            for o in list {
                if !self.stored[i] {
                    let facts = crate::classifications::link_facts(o.data);
                    f(o.guid, &facts);
                    continue;
                }
                if let Some(known) = recorded.as_ref().and_then(|m| m.get(&o.guid)) {
                    f(o.guid, known);
                    continue;
                }
                buf.clear();
                if let Some(()) = allocation_into(o.data, 0, &mut buf)? {
                    let facts = crate::classifications::link_facts(&buf);
                    f(o.guid, &facts);
                }
            }
        }
        Ok(())
    }

    /// Whether a class's objects are kept in stored form (see `payload`).
    pub fn is_stored(&self, cls: &str) -> bool {
        self.classes.iter().position(|(c, _)| c == cls).map_or(false, |i| self.stored[i])
    }

    /// An object's payload: its data, or for a class kept in stored form, the allocation decoded (the bytes the gather
    /// would have kept). Owned only in that case. A stored allocation was decoded once at the gather, so it decodes here.
    pub fn payload<'o>(&self, cls: &str, o: &'o Object<'a>) -> Result<std::borrow::Cow<'o, [u8]>, String> {
        if !self.is_stored(cls) {
            return Ok(std::borrow::Cow::Borrowed(o.data));
        }
        let mut out = Vec::new();
        match allocation_into(o.data, 0, &mut out)? {
            Some(()) => Ok(std::borrow::Cow::Owned(out)),
            None => Err("a stored allocation's layout is not known".to_string()),
        }
    }

    /// The library files gathered as they were read (stream_content), in the file's order among the content objects.
    pub fn streamed(&self) -> &'a [StreamedContent] {
        self.streamed
    }

    /// The objects of a class, in the file's order (none when the class is absent).
    pub fn get(&self, cls: &str) -> &[Object<'a>] {
        for (c, list) in &self.classes {
            if c == cls {
                return list;
            }
        }
        &[]
    }

    /// Every object, class by class in the Map's order, each with its payload (`payload`): a stored object's decoded bytes are
    /// in a buffer that lasts for the call only, so `f` gets the object as it is read.
    /// A stored allocation that fails to decode is an error here (the gather did not decode it: this is the first full decode
    /// of a stored class, and the classifications read runs it before any list is read).
    pub fn for_each_payload<F: FnMut(&Object<'_>)>(&self, mut f: F) -> Result<(), String> {
        let mut buf = Vec::new();
        for (i, (_, list)) in self.classes.iter().enumerate() {
            for o in list {
                if !self.stored[i] {
                    f(o);
                    continue;
                }
                buf.clear();
                if let Some(()) = allocation_into(o.data, 0, &mut buf)? {
                    f(&Object { guid: o.guid, data: &buf });
                }
            }
        }
        Ok(())
    }
}

/// A GUID from its 32-digit hex text (as the objects keep them). Text that isn't hex reads as 0 digits.
pub fn parse_guid(text: &str) -> Guid {
    let b = text.as_bytes();
    let mut out = [0u8; 16];
    for (i, x) in out.iter_mut().enumerate() {
        let h = |c: u8| -> u8 {
            match c {
                b'0'..=b'9' => c - b'0',
                b'a'..=b'f' => c - b'a' + 10,
                b'A'..=b'F' => c - b'A' + 10,
                _ => 0,
            }
        };
        if 2 * i + 1 < b.len() {
            *x = (h(b[2 * i]) << 4) | h(b[2 * i + 1]);
        }
    }
    out
}

/// The probes the checks compare with objects.ts's own readers (operations 100 to 107 of lib.rs).
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    let d = input.at(0).as_bytes().unwrap_or(&[]);
    let num = |i: usize| input.at(i).as_f64().unwrap_or(f64::NAN);
    let int = |i: usize| num(i) as i64;
    Ok(match op {
        100 => Value::Str(hex(d, int(1), int(2))),
        101 => Value::Num(u16(d, int(1)) as f64),
        102 => Value::Num(u32(d, int(1)) as f64),
        103 => Value::Num(i32(d, int(1)) as f64),
        104 => Value::Num(f64(d, int(1))?),
        105 => match utf16_at(d, int(1)) {
            Some(s) => Value::Obj(vec![("text".into(), js::string_from_utf16(&s.text)), ("end".into(), Value::Num(s.end as f64))]),
            None => Value::Null,
        },
        106 => Value::Num(chain_layout(d, int(1), int(2)) as f64),
        107 => {
            let mut c = Cursor::new(d, 0);
            let mut reads = Vec::new();
            if let Value::Arr(ops) = input.at(1) {
                for op in ops {
                    // a [kind, n] pair of numbers arrives as Nums (a number[] is encoded as one)
                    let (kind, n) = match op {
                        Value::Nums(v) => (v.first().copied().unwrap_or(f64::NAN), v.get(1).copied().unwrap_or(f64::NAN)),
                        _ => (op.at(0).as_f64().unwrap_or(f64::NAN), op.at(1).as_f64().unwrap_or(f64::NAN)),
                    };
                    let kind = kind as u32;
                    let n = n as usize;
                    reads.push(match kind {
                        0 => {
                            c.skip(n)?;
                            Value::Null
                        }
                        1 => Value::Num(c.u8()? as f64),
                        2 => Value::Num(c.u16()? as f64),
                        3 => Value::Num(c.u32()? as f64),
                        4 => Value::Num(c.i32()? as f64),
                        5 => Value::Num(c.f64()?),
                        6 => Value::Str(c.guid()?),
                        _ => js::string_from_utf16(&c.utf16()?),
                    });
                }
            }
            Value::Obj(vec![("reads".into(), Value::Arr(reads)), ("at".into(), Value::Num(c.at as f64))])
        }
        _ => return Err(format!("no probe {op}")),
    })
}

// ---- objects.ts's gathering: the objects of the wanted classes in a file, expanding its groups ----------------------

/// The classes a read wants, by their GUID bytes. A class text is canonical (32 lower-case hex digits) or it matches
/// no class, as a Set of strings would not match it.
pub type Wanted = BTreeSet<Guid>;

/// The objects gathered: each class's objects, in the order the TypeScript's Map has the classes and objects in.
pub struct Gathered {
    pub classes: Vec<(Guid, Vec<(Guid, Span)>)>,
    index: BTreeMap<Guid, usize>,
    /// the payloads' bytes, in chunks of about CHUNK bytes: one allocation per chunk, not one per object
    chunks: Vec<Vec<u8>>,
    /// the library files read as they are gathered, instead of kept as objects (see `stream_content`)
    pub streamed: Vec<StreamedContent>,
    /// whether a library content object is read as it is gathered (operation 464's whole file), not kept
    stream_content: bool,
    /// the link facts of the stored objects decoded so far (see `Objects::note_decoded`)
    pub link_facts: RefCell<BTreeMap<Guid, Vec<LinkFact>>>,
    /// whether the library read records them (off when no classification scan follows it: the picture run's second half)
    pub record_facts: bool,
}

/// Where an object's payload is: its chunk and the bytes [start, end) of it.
#[derive(Clone, Copy)]
pub struct Span {
    chunk: usize,
    start: usize,
    end: usize,
    /// the bytes are the allocation as the file holds it (a LAZY_PARAM_CLASSES object), not its payload
    stored: bool,
}

/// The parameter-list classes the whole-model gather keeps in stored form: their allocations stay packed until a list is read
/// (`Objects::payload`), so the decoded payloads (about 3.4 times the packed bytes) are not held through the gather.
/// CLS_USER_PARAMS, CLS_CURRENT_PARAMS and CLS_PROGRAM_PARAMS (libparts.rs).
const LAZY_PARAM_CLASSES: [Guid; 3] = [g("7d22db11e4dbaf4588b66fddea993f71"), g("cde72b806ce1004bbcc54bdc0d287cc6"), g("14321661fac7a841bbe6817da0323144")];

/// The gathered objects' extent at a point, for `Gathered::rollback`.
struct Mark {
    chunks: usize,
    last_len: usize,
    classes: usize,
    lens: Vec<usize>,
    streamed: usize,
}

const CHUNK: usize = 1 << 20;

/// The library content class (DatabaseLibraryContainerLibPartContent), whose objects `stream_content` reads as they are gathered.
const CONTENT_GUID: Guid = g("2cf8aa6f31c18b4fb1d99706144935dd");

/// The largest payload a chunk is sized for (the expansion limit of pln.rs's grow_zeros).
const MAX_PAYLOAD: usize = 256 << 20;

impl Gathered {
    pub fn new() -> Gathered {
        Gathered {
            classes: Vec::new(),
            index: BTreeMap::new(),
            chunks: Vec::new(),
            streamed: Vec::new(),
            stream_content: false,
            link_facts: RefCell::new(BTreeMap::new()),
            record_facts: true,
        }
    }

    /// The chunk the next payload of `need` bytes is written into: the last one while it has room for the payload, else a new one
    /// sized for it (at least CHUNK). The payload is then written without the chunk growing, so no chunk holds more than it
    /// was sized for: a chunk that grew past CHUNK doubled, and most chunks of a file held twice their bytes.
    fn open_chunk(&mut self, need: usize) -> usize {
        // a payload past the expansion limit is refused by its own decode (grow_zeros), so it is not reserved here
        let sized = need <= MAX_PAYLOAD;
        let fits = sized && self.chunks.last().map_or(false, |c| c.capacity() - c.len() >= need);
        if !fits {
            if let Some(last) = self.chunks.last_mut() {
                last.shrink_to_fit();
            }
            self.chunks.push(Vec::with_capacity(if sized { need.max(CHUNK) } else { CHUNK }));
        }
        self.chunks.len() - 1
    }

    fn bytes(&self, s: Span) -> &[u8] {
        &self.chunks[s.chunk][s.start..s.end]
    }

    /// The gathered objects as they are now, for `rollback`.
    fn mark(&self) -> Mark {
        Mark {
            chunks: self.chunks.len(),
            last_len: self.chunks.last().map_or(0, |c| c.len()),
            classes: self.classes.len(),
            lens: self.classes.iter().map(|c| c.1.len()).collect(),
            streamed: self.streamed.len(),
        }
    }

    /// Takes back what was gathered after `m`: the objects, the payload bytes and the classes first met since.
    fn rollback(&mut self, m: Mark) {
        self.chunks.truncate(m.chunks);
        if let Some(last) = self.chunks.last_mut() {
            last.truncate(m.last_len);
        }
        for (cls, _) in &self.classes[m.classes..] {
            self.index.remove(cls);
        }
        self.classes.truncate(m.classes);
        for (i, c) in self.classes.iter_mut().enumerate() {
            c.1.truncate(m.lens[i]);
        }
        self.streamed.truncate(m.streamed);
    }

    /// Frees one class's payload: its objects leave the set (the class stays in the list, with none) and each chunk that no
    /// other class's object is in is released. The other classes' spans name their chunks by index, which do not move, so
    /// their bytes stay as they were. The objects must not be borrowed (Objects::from_gathered) while this runs.
    pub fn free_class(&mut self, cls: &Guid) {
        if *cls == CONTENT_GUID {
            self.streamed = Vec::new();
        }
        let Some(&i) = self.index.get(cls) else { return };
        let gone = std::mem::take(&mut self.classes[i].1);
        let mut kept = vec![false; self.chunks.len()];
        for (_, objs) in &self.classes {
            for (_, s) in objs {
                kept[s.chunk] = true;
            }
        }
        for (_, s) in &gone {
            if !kept[s.chunk] {
                kept[s.chunk] = true;
                self.chunks[s.chunk] = Vec::new();
            }
        }
    }

    /// Moves the payloads that are still gathered into one buffer of their exact size, and releases the chunks they were read into.
    /// A chunk is held while any object of it is, so after a class is freed (`free_class`) the chunks it shared with the kept
    /// classes stay at full size; compacting gives the kept bytes back. The objects must not be borrowed while this runs.
    pub fn compact(&mut self) {
        let total: usize = self.classes.iter().flat_map(|(_, objs)| objs.iter()).map(|(_, s)| s.end - s.start).sum();
        let old = std::mem::take(&mut self.chunks);
        let mut buf: Vec<u8> = Vec::with_capacity(total);
        for (_, objs) in self.classes.iter_mut() {
            for (_, s) in objs.iter_mut() {
                let start = buf.len();
                buf.extend_from_slice(&old[s.chunk][s.start..s.end]);
                *s = Span { chunk: 0, start, end: buf.len(), stored: s.stored };
            }
        }
        drop(old);
        self.chunks = vec![buf];
    }

    /// The number of kept objects of a class (none when the class has none).
    fn class_len(&self, cls: &Guid) -> usize {
        self.index.get(cls).map_or(0, |&i| self.classes[i].1.len())
    }

    fn commit(&mut self, cls: Guid, guid: Guid, span: Span) {
        let i = match self.index.get(&cls) {
            Some(&i) => i,
            None => {
                self.classes.push((cls, Vec::new()));
                self.index.insert(cls, self.classes.len() - 1);
                self.classes.len() - 1
            }
        };
        self.classes[i].1.push((guid, span));
    }

    /// The gathered objects as the TypeScript receives them: [class text, [[guid text, payload bytes], …]] per class,
    /// the classes in the Map's order.
    pub fn into_value(self) -> Value {
        Value::Arr(
            self.classes
                .iter()
                .map(|(cls, objs)| {
                    let list = objs
                        .iter()
                        .map(|(guid, s)| {
                            // a stored object (the whole-model gather only) answers its payload, as the TypeScript expects it
                            let payload = if s.stored {
                                let mut out = Vec::new();
                                let _ = allocation_into(self.bytes(*s), 0, &mut out);
                                out
                            } else {
                                self.bytes(*s).to_vec()
                            };
                            Value::Arr(vec![Value::Str(hex_of(guid)), Value::Bytes(payload)])
                        })
                        .collect();
                    Value::Arr(vec![Value::Str(hex_of(cls)), Value::Arr(list)])
                })
                .collect(),
        )
    }
}

/// A compressed group expanded a chunk at a time, for the walk: the bytes it holds are the window from the walk's position
/// to the end of the last chunk decoded, so a group of any size costs one chunk and the allocation being read, not the
/// whole expansion (pln.rs's expand_group gives the same bytes).
struct GroupStream<'a> {
    /// the group's own bytes
    gb: &'a [u8],
    /// its expanded size, and its chunk count
    size: i64,
    count: i64,
    /// where the next chunk is in `gb`, and how many chunks are decoded
    p: i64,
    i: i64,
    /// the expanded bytes produced so far
    d: i64,
    /// the expanded offset of `buf[0]`; `buf` holds [base, d) less what `release` dropped
    base: i64,
    buf: Vec<u8>,
}

impl<'a> GroupStream<'a> {
    fn new(gb: &'a [u8]) -> Result<GroupStream<'a>, String> {
        let size = u32(gb, 16) as i64;
        // expand_group's limit: a bigger group is left to its whole expansion, which says so
        if size > 256 << 20 {
            return Err("a compressed group expands past the stream's limit".to_string());
        }
        Ok(GroupStream { gb, size, count: u32(gb, 24) as i64, p: 32, i: 0, d: 0, base: 0, buf: Vec::new() })
    }

    /// Decodes the next chunk onto `buf` (expand_group's loop, one chunk). False once there is no chunk left to decode.
    fn next_chunk(&mut self) -> Result<bool, String> {
        if self.i >= self.count || self.p >= self.gb.len() as i64 {
            return Ok(false);
        }
        let dsize = qlz_header(self.gb, self.p + 4).dsize;
        // a chunk that runs past the group's size is an error in expand_group (its wrong-size check)
        if dsize > self.size - self.d {
            return Err("a compressed group expands to the wrong size".to_string());
        }
        let local = self.buf.len();
        self.buf.resize(local + dsize as usize, 0);
        let r = qlz_into(self.gb, self.p + 4, &mut self.buf[local..], None)?;
        if r < 0 || r > dsize {
            return Err("a compressed group expands to the wrong size".to_string());
        }
        self.buf.truncate(local + r as usize);
        self.d += r;
        self.p += 4 + u32(self.gb, self.p) as i64;
        self.i += 1;
        Ok(true)
    }

    /// The expanded bytes from `o` on, as far as they are decoded (decoding chunks up to `end`, clamped to the size).
    fn ensure(&mut self, end: i64) -> Result<(), String> {
        let end = end.min(self.size);
        while self.base + (self.buf.len() as i64) < end {
            if !self.next_chunk()? {
                break;
            }
        }
        Ok(())
    }

    /// The window from `o` (at or after `base`); empty past what is decoded.
    fn view(&self, o: i64) -> &[u8] {
        let k = (o - self.base).max(0) as usize;
        if k <= self.buf.len() {
            &self.buf[k..]
        } else {
            &[]
        }
    }

    /// Drops the bytes before `o` once a good number of them are behind the walk.
    fn release(&mut self, o: i64) {
        let k = ((o - self.base).max(0) as usize).min(self.buf.len());
        if k >= 4 << 20 {
            self.buf.drain(..k);
            self.base += k as i64;
        }
    }

    /// Decodes the rest of the chunks (their errors are the expansion's), and says whether the group expands to its size.
    fn finish(&mut self) -> Result<(), String> {
        loop {
            self.base = self.d;
            self.buf.clear();
            if !self.next_chunk()? {
                break;
            }
        }
        if self.d != self.size {
            return Err("a compressed group expands to the wrong size".to_string());
        }
        Ok(())
    }
}

/// pln.rs's next_block over a group's expansion: the same blocks, read from the stream.
fn next_block_streamed(s: &mut GroupStream, o: &mut i64) -> Result<Option<Block>, String> {
    let size = s.size;
    while *o + 16 <= size {
        s.ensure(*o + 16)?;
        let v = s.view(*o);
        if is_allocation(v, 0) {
            let (bytes, tag) = allocation(v, 0);
            if bytes == 0 || *o + bytes > size {
                return Ok(None);
            }
            let block = Block { at: *o, bytes, tag, group: false };
            *o += bytes;
            return Ok(Some(block));
        } else if is_group(v, 0) {
            // a group inside a group: the whole expansion handles it (the caller gathers that way)
            return Err("a group inside a group".to_string());
        } else {
            *o += 16;
        }
    }
    Ok(None)
}

/// gather over one compressed group, streamed: the same objects as gather over its expansion, in the same order. An error
/// (or a group inside it) leaves objects in `into`: the caller takes them back (`Gathered::rollback`) and reads the group
/// the whole-expansion way.
fn gather_streamed(gb: &[u8], wanted: Option<&Wanted>, into: &mut Gathered) -> Result<(), String> {
    let mut s = GroupStream::new(gb)?;
    let mut o = 0;
    while let Some(block) = next_block_streamed(&mut s, &mut o)? {
        s.ensure(block.at + block.bytes)?;
        let v = s.view(block.at);
        let own = &v[..(block.bytes.max(0) as usize).min(v.len())];
        if block.tag < SYSTEM_TAG {
            take(own, 0, wanted, into)?;
        }
        s.release(o);
    }
    s.finish()
}

/// objects.ts's gather: the wanted objects among the allocations in `b` from `from`, expanding each compressed group.
pub fn gather(b: &[u8], from: i64, wanted: Option<&Wanted>, into: &mut Gathered) -> Result<(), String> {
    let mut o = from;
    while let Some(block) = next_block(b, &mut o) {
        // an allocation or a group is read within its own bytes, as objects.ts does
        let own = window(b, block.at, block.bytes);
        if block.group {
            let mark = into.mark();
            if gather_streamed(own, wanted, into).is_err() {
                into.rollback(mark);
                let expanded = expand_group(own, 0)?;
                gather(&expanded, 0, wanted, into)?;
            }
            continue;
        }
        if block.tag >= SYSTEM_TAG {
            continue;
        }
        take(own, 0, wanted, into)?;
    }
    Ok(())
}

/// objects.ts's take: the allocation at `at`, when its class is wanted (its payload's first 16 bytes name the class).
fn take(b: &[u8], at: i64, wanted: Option<&Wanted>, into: &mut Gathered) -> Result<(), String> {
    let cls = match allocation_head(b, at)? {
        Some((16, head)) => head,
        _ => return Ok(()),
    };
    if let Some(w) = wanted {
        if !w.contains(&cls) {
            return Ok(());
        }
    }
    if into.stream_content && LAZY_PARAM_CLASSES.contains(&cls) {
        // a parameter list is kept as the allocation the file holds (its QuickLZ packed): the classifications read decodes each one
        // (`Objects::for_each_payload`, which fails on a bad one), and the library read decodes a list when it reads it (`payload`)
        if allocation_size(b, at).is_none() {
            return Ok(());
        }
        let guid = guid_at(b, at + 11);
        let from = at as usize;
        let chunk = into.open_chunk(b.len() - from);
        let start = into.chunks[chunk].len();
        into.chunks[chunk].extend_from_slice(&b[from..]);
        into.commit(cls, guid, Span { chunk, start, end: into.chunks[chunk].len(), stored: true });
        return Ok(());
    }
    if into.stream_content && cls == CONTENT_GUID {
        // a library file is read here, as it is gathered, when it has no links the readers that scan every object would use: its
        // payload is then not kept (the class is not held); otherwise it is kept like any other object
        let mut payload = Vec::new();
        if allocation_into(b, at, &mut payload)?.is_none() {
            return Ok(());
        }
        let guid = guid_at(b, at + 11);
        if let Some(item) = stream_content(&payload, guid, into.class_len(&cls)) {
            into.streamed.push(item);
            return Ok(());
        }
        let chunk = into.open_chunk(payload.len());
        let start = into.chunks[chunk].len();
        into.chunks[chunk].extend_from_slice(&payload);
        into.commit(cls, guid, Span { chunk, start, end: into.chunks[chunk].len(), stored: false });
        return Ok(());
    }
    // the payload is written into the gathered chunks where it goes (nothing is written when its layout isn't known)
    let Some(need) = allocation_size(b, at) else {
        return Ok(());
    };
    let chunk = into.open_chunk(need);
    let start = into.chunks[chunk].len();
    if allocation_into(b, at, &mut into.chunks[chunk])?.is_none() {
        return Ok(());
    }
    let span = Span { chunk, start, end: into.chunks[chunk].len(), stored: false };
    into.commit(cls, guid_at(b, at + 11), span);
    Ok(())
}

/// objects.ts's objectsInFile: the wanted objects of a whole file held in memory.
pub fn objects_in_file(file: &[u8], wanted: Option<&Wanted>) -> Result<Gathered, String> {
    if !is_rof(file) {
        return Err("not an Archicad 17 or later file".to_string());
    }
    let mut into = Gathered::new();
    gather(file, FIRST, wanted, &mut into)?;
    Ok(into)
}

/// objects_in_file for the whole model (operation 464): the library content is read as it is gathered (`stream_content`), so the
/// content class's bytes are not held while the rest is read.
pub fn objects_in_file_streamed(file: &[u8], wanted: Option<&Wanted>) -> Result<Gathered, String> {
    if !is_rof(file) {
        return Err("not an Archicad 17 or later file".to_string());
    }
    let mut into = Gathered::new();
    into.stream_content = true;
    gather(file, FIRST, wanted, &mut into)?;
    Ok(into)
}

/// A class list from the TypeScript (an array of class texts), or None for null: every class.
pub fn wanted_of(v: &Value) -> Option<Wanted> {
    match v {
        Value::Arr(items) => {
            let mut set = BTreeSet::new();
            for item in items {
                if let Some(g) = canonical_guid(item.as_str().unwrap_or("")) {
                    set.insert(g);
                }
            }
            Some(set)
        }
        _ => None,
    }
}

/// The 16 bytes of a text that is exactly 32 lower-case hex digits (a canonical class text), else None.
fn canonical_guid(s: &str) -> Option<Guid> {
    let b = s.as_bytes();
    if b.len() != 32 || !b.iter().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(c)) {
        return None;
    }
    Some(parse_guid(s))
}

