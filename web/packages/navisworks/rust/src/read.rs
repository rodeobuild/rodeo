//! The Navisworks reader, as ../../src/read.ts reads it, step for step: the section headers, the DbCache directory and
//! its segments (zlib streams cut by their Adler-32 trailers), the object graph and the logical hierarchy, the
//! fragments, the geometry records and their triangle strips, and the model they make. Each function is the one of
//! read.ts of the same name, with the same order of reads and arithmetic, and the same error messages.

use crate::jsx::{adler32, iso_from_ms};
use rodeo_codecs::flate::inflate;
use rodeo_format::js;
use rodeo_format::value::Writer;
use rodeo_format::{wasm, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::rc::Rc;

pub type R<T> = Result<T, String>;

const SECTION: &[u8] = b"#LcUStream";
const FIRST_ID: i64 = 100;
const MAX_NESTING: u32 = 256;
/// The millimetres in one foot: the unit a Revit loader writes coordinates in (no file names it).
const MM_PER_FOOT: f64 = 304.8;
/// read.ts's OCCURRENCES_MAX: the most occurrences the expanded tree may have.
const OCCURRENCES_MAX: usize = 1 + 4 * 1024 * 1024;
/// The classes an attribute slot of a node may hold.
const ATTRIBUTE_CLASSES: [i32; 7] = [86, 31, 40, 41, 39, 79, 200];

fn le_i32(d: &[u8], at: usize) -> i32 {
    i32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

fn le_i64(d: &[u8], at: usize) -> i64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&d[at..at + 8]);
    i64::from_le_bytes(a)
}

/// `new DataView(d).getInt32(at, true)`, or the RangeError's message past the end.
fn dv_i32(d: &[u8], at: f64) -> R<i32> {
    js::dataview_u32(d, at).map(|v| v as i32)
}

/// The byte index of `pat` in `bytes` at or after `from`.
fn find_ascii(bytes: &[u8], pat: &[u8], from: usize) -> Option<usize> {
    if pat.len() > bytes.len() {
        return None;
    }
    (from..=bytes.len() - pat.len()).find(|&i| bytes[i..].starts_with(pat))
}

// ---------------------------------------------------------------------------------------------------------------
// Container: section headers, zlib streams, the DbCache directory and its segments.
// ---------------------------------------------------------------------------------------------------------------

pub struct Section {
    pub offset: usize,
    pub header_length: usize,
    pub tokens: Vec<String>,
    pub encoding: Option<String>,
    pub marker: Option<String>,
    pub navisworks: Option<f64>,
}

/// read.ts's navisworksSections.
pub fn sections(bytes: &[u8]) -> Vec<Section> {
    let mut out = Vec::new();
    let mut found = find_ascii(bytes, SECTION, 0);
    while let Some(start) = found {
        // A header ends at its newline; a header-only file may run its next header straight on, so that ends it too.
        let mut end = start + 1;
        while end < bytes.len() && bytes[end] != 0x0a && !bytes[end..].starts_with(SECTION) {
            end += 1;
        }
        let newline = end < bytes.len() && bytes[end] == 0x0a;
        let text = js::latin1(&bytes[start..end]);
        let tokens: Vec<String> = text.split(' ').skip(1).map(String::from).collect();
        let encoding = tokens.iter().find(|t| *t == "C" || *t == "utf8").cloned();
        let marker = tokens.iter().find(|t| t.starts_with("lichunk-") || *t == "lizlib").cloned();
        let navisworks = number_of(tokens.iter().find(|t| t.starts_with("navisworks:")).map(String::as_str));
        out.push(Section {
            offset: start,
            header_length: end - start + usize::from(newline),
            tokens,
            encoding,
            marker,
            navisworks,
        });
        // The scan resumes at the header's end, which may be the next header's own first byte.
        found = find_ascii(bytes, SECTION, end);
    }
    out
}

/// read.ts's numberOf: Number of the token after its first colon, when it is an integer.
fn number_of(token: Option<&str>) -> Option<f64> {
    let t = token?;
    let start = t.find(':').map(|p| p + 1).unwrap_or(0);
    let n = js::to_number(&t[start..]);
    if n.is_finite() && n.trunc() == n {
        Some(n)
    } else {
        None
    }
}

/// read.ts's zlibAt: the zlib stream at `start`, inflated. Its end is the first position whose four bytes before it are
/// the Adler-32 of the output, since flate does not report how far it read.
fn zlib_at(bytes: &[u8], start: usize, limit: usize) -> R<Vec<u8>> {
    let data = inflate(&bytes[start..limit])?;
    let want = adler32(&data).to_be_bytes();
    let mut end = start + 6;
    while end <= limit {
        if end <= bytes.len() && bytes[end - 4..end] == want {
            return Ok(data);
        }
        end += 1;
    }
    Err("the zlib stream has no Adler-32 trailer where its output ends".into())
}

/// read.ts's firstZlib: the first zlib header at or after `from`.
fn first_zlib(bytes: &[u8], from: usize, limit: usize) -> Option<usize> {
    let mut i = from;
    while i + 1 < limit {
        if bytes[i] == 0x78 && matches!(bytes[i + 1], 0x01 | 0x5e | 0x9c | 0xda) {
            return Some(i);
        }
        i += 1;
    }
    None
}

#[derive(Clone)]
pub struct Entry {
    pub name: String,
    pub flags: i32,
    pub offset: f64,
    pub length: f64,
    pub a: i32,
    pub b: i32,
}

/// read.ts's navisworksDirectory.
pub fn directory(bytes: &[u8]) -> R<Option<Vec<Entry>>> {
    let secs = sections(bytes);
    // Section 1 holds the directory alone; a file without a second section uses the lenient scan, which is not read.
    if secs.len() < 2 {
        return Ok(None);
    }
    let Some(start) = first_zlib(bytes, secs[1].offset + secs[1].header_length, bytes.len()) else {
        return Ok(None);
    };
    let data = zlib_at(bytes, start, bytes.len())?;
    parse_directory(&data)
}

fn parse_directory(d: &[u8]) -> R<Option<Vec<Entry>>> {
    if d.len() < 8 || le_i32(d, 0) != -1 {
        return Ok(None);
    }
    let count = le_i32(d, 4) as i64;
    if count < 0 || (count as f64) > ((d.len() - 8) as f64) / 32.0 {
        return Err("the DbCache directory's entry count is out of range".into());
    }
    let len = d.len() as i64;
    let need = |pos: i64, n: i64| -> R<()> {
        if len - pos < n {
            Err("the DbCache directory ends inside an entry".into())
        } else {
            Ok(())
        }
    };
    let mut entries = Vec::new();
    let mut pos: i64 = 8;
    for _ in 0..count {
        need(pos, 4)?;
        let name_len = le_i32(d, pos as usize) as i64;
        pos += 4;
        // the pad in plain arithmetic: `& ~3` wraps a length near 2^31 to a negative pad (read.ts)
        let padded = name_len + 3 - ((name_len + 3) % 4);
        if name_len < 0 || padded > len - pos {
            return Err("a DbCache entry name is out of range".into());
        }
        let name = js::decode_utf8(&d[pos as usize..(pos + name_len) as usize]);
        pos += padded;
        need(pos, 8)?;
        let flags = le_i32(d, pos as usize);
        pos += 4;
        if pos % 8 == 4 {
            need(pos, 4)?;
            if le_i32(d, pos as usize) != 0 {
                return Err("a DbCache entry's alignment pad is not zero".into());
            }
            pos += 4;
        }
        need(pos, 24)?;
        let offset = le_i64(d, pos as usize) as f64;
        let length = le_i64(d, (pos + 8) as usize) as f64;
        let a = le_i32(d, (pos + 16) as usize);
        let b = le_i32(d, (pos + 20) as usize);
        pos += 24;
        if offset < 0.0 || length < 0.0 {
            return Err("a DbCache entry has a negative offset or length".into());
        }
        entries.push(Entry { name, flags, offset, length, a, b });
    }
    if pos != len {
        return Err("the DbCache directory has bytes after its last entry".into());
    }
    Ok(Some(entries))
}

/// read.ts's segmentData: a single zlib stream, or a 4-byte prefix and zlib streams with the TOC last.
fn segment_data(bytes: &[u8], e: &Entry) -> R<(Vec<u8>, Option<Vec<Vec<u8>>>)> {
    let end = e.offset + e.length;
    if end > bytes.len() as f64 {
        return Err(format!("the segment {} runs past the end of the file", e.name));
    }
    if e.a == 0 && e.b == 0 {
        return Ok((inflate(js::subarray(bytes, e.offset, end))?, None));
    }
    if e.a == 4 {
        // The last stream is the TOC: its compressed length is b, and the geometry chunks come before it, in the TOC's order.
        let toc_start = end - e.b as f64;
        let toc = inflate(js::subarray(bytes, toc_start, end))?;
        let ch = dv_i32(&toc, 4.0)?;
        let mut chunks = Vec::new();
        let mut at = e.offset + 4.0;
        for i in 0..(ch.max(0) as i64) {
            let size = dv_i32(&toc, (8 + 4 * i) as f64)?;
            chunks.push(inflate(js::subarray(bytes, at, at + size as f64))?);
            at += size as f64;
        }
        return Ok((toc, Some(chunks)));
    }
    Err(format!("the segment {} has an unknown (a, b) shape", e.name))
}

/// read.ts's segmentNamed: the entry whose name's last `\` part is `name`.
fn seg_named<'e>(entries: &'e [Entry], name: &str) -> Option<&'e Entry> {
    entries.iter().find(|e| {
        let base = match e.name.rfind('\\') {
            Some(p) => &e.name[p + 1..],
            None => &e.name[..],
        };
        base == name
    })
}

// ---------------------------------------------------------------------------------------------------------------
// Object graph: the LcObjectReader grammar (docs/format-notes.md §2.2).
// ---------------------------------------------------------------------------------------------------------------

/// The reader's objects: the class of each, and its body once it is finished (None while it is being read).
struct Reader<'a> {
    d: &'a [u8],
    pos: i64,
    segment: &'static str,
    objects: Vec<(i32, Option<Rc<Val>>)>,
    depth: u32,
}

impl<'a> Reader<'a> {
    fn new(d: &'a [u8], segment: &'static str) -> Self {
        Reader { d, pos: 0, segment, objects: Vec::new(), depth: 0 }
    }

    /// The id the next new object takes.
    fn next_id(&self) -> i64 {
        FIRST_ID + self.objects.len() as i64
    }

    fn remaining(&self) -> i64 {
        self.d.len() as i64 - self.pos
    }

    fn fail(&self, rule: &str) -> String {
        format!("{} at byte {}: {}", self.segment, self.pos, rule)
    }

    fn take(&mut self, n: i64, what: &str) -> R<usize> {
        if self.remaining() < n {
            return Err(self.fail(&format!("{what} passes the end of the data")));
        }
        let at = self.pos as usize;
        self.pos += n;
        Ok(at)
    }

    fn i32(&mut self) -> R<i32> {
        let at = self.take(4, "i32")?;
        Ok(le_i32(self.d, at))
    }

    fn peek_i32(&self) -> R<i32> {
        if self.remaining() < 4 {
            return Err(self.fail("i32 passes the end of the data"));
        }
        Ok(le_i32(self.d, self.pos as usize))
    }

    fn f32(&mut self) -> R<f64> {
        let at = self.take(4, "f32")?;
        Ok(f32::from_le_bytes([self.d[at], self.d[at + 1], self.d[at + 2], self.d[at + 3]]) as f64)
    }

    fn align8(&mut self, what: &str) -> R<()> {
        if self.pos % 8 == 4 && self.i32()? != 0 {
            return Err(self.fail(&format!("{what} alignment pad is not zero")));
        }
        Ok(())
    }

    fn f64(&mut self) -> R<f64> {
        self.align8("f64")?;
        let at = self.take(8, "f64")?;
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.d[at..at + 8]);
        Ok(f64::from_le_bytes(a))
    }

    /// `Number(getBigInt64)`: an i64 as a JavaScript number.
    fn i64(&mut self) -> R<f64> {
        self.align8("i64")?;
        let at = self.take(8, "i64")?;
        Ok(le_i64(self.d, at) as f64)
    }

    /// [len][UTF-8 bytes][zero pad to 4]; a length of -1 is null.
    fn str_opt(&mut self) -> R<Option<String>> {
        let len = self.i32()? as i64;
        if len == -1 {
            return Ok(None);
        }
        if len < 0 {
            return Err(self.fail(&format!("byte length {len} is negative")));
        }
        let padded = (len + 3) & !3;
        if len > self.remaining() || padded > self.remaining() {
            return Err(self.fail(&format!("{len} bytes pass the end of the data")));
        }
        let start = self.pos as usize;
        for i in start + len as usize..start + padded as usize {
            if self.d[i] != 0 {
                return Err(self.fail("pad after the bytes is not zero"));
            }
        }
        self.pos += padded;
        Ok(Some(js::decode_utf8(&self.d[start..start + len as usize])))
    }

    fn count(&mut self, min_bytes_per_item: i64) -> R<i64> {
        let n = self.i32()? as i64;
        if n < 0 || n * min_bytes_per_item > self.remaining() {
            return Err(self.fail(&format!("count {n} is negative or exceeds the remaining bytes")));
        }
        Ok(n)
    }

    /// The hierarchy's implicit root: an id with no class and no body.
    fn implicit_root(&mut self) -> R<()> {
        let expected = self.next_id();
        if self.i32()? as i64 != expected {
            return Err(self.fail(&format!("implicit root id is not {expected}")));
        }
        self.objects.push((0, None));
        Ok(())
    }

    /// Whether the next words are exactly `words` (from the cursor, without moving it).
    fn next_words_are(&self, words: &[i32]) -> bool {
        if self.remaining() < 4 * words.len() as i64 {
            return false;
        }
        let p = self.pos as usize;
        words.iter().enumerate().all(|(i, &w)| le_i32(self.d, p + 4 * i) == w)
    }

    /// Whether the next pointer is a finished object of class `cls` (a back-reference) or a new one of that class.
    fn next_is_pointer(&self, cls: i32) -> bool {
        if self.remaining() < 8 {
            return false;
        }
        let p = self.pos as usize;
        let lead = le_i32(self.d, p);
        let next = le_i32(self.d, p + 4);
        if lead as i64 == self.next_id() {
            return next == cls;
        }
        if lead != 1 || (next as i64) < FIRST_ID || (next as i64) >= self.next_id() {
            return false;
        }
        match &self.objects[(next as i64 - FIRST_ID) as usize] {
            (c, Some(_)) => *c == cls,
            _ => false,
        }
    }

    /// A pointer slot: 0 null, [1][id] a finished object, [next][class] a new object whose body `body` reads.
    fn ptr<F>(&mut self, allowed: &[i32], allow_null: bool, allow_back: bool, body: F) -> R<Option<Rc<Val>>>
    where
        F: FnOnce(&mut Reader<'a>, i32) -> R<Val>,
    {
        let lead = self.i32()?;
        if lead == 0 {
            if allow_null {
                return Ok(None);
            }
            return Err(self.fail("null pointer in a slot that needs an object"));
        }
        if lead == 1 {
            if !allow_back {
                return Err(self.fail("back-reference in a slot that needs a new object"));
            }
            let id = self.i32()?;
            if (id as i64) < FIRST_ID || (id as i64) >= self.next_id() {
                return Err(self.fail(&format!("back-reference to unknown id {id}")));
            }
            let (cls, found) = self.objects[(id as i64 - FIRST_ID) as usize].clone();
            let Some(v) = found else {
                return Err(self.fail(&format!("back-reference to unfinished object {id}")));
            };
            if !allowed.contains(&cls) {
                return Err(self.fail(&format!("back-reference to class {cls}, which this slot does not allow")));
            }
            return Ok(Some(v));
        }
        if lead as i64 != self.next_id() {
            return Err(self.fail(&format!("pointer {lead} is neither 0, 1 nor the next id {}", self.next_id())));
        }
        let cls = self.i32()?;
        if !allowed.contains(&cls) {
            return Err(self.fail(&format!("class {cls}, which this slot does not allow")));
        }
        if self.depth == MAX_NESTING {
            return Err(self.fail(&format!("nesting deeper than {MAX_NESTING}")));
        }
        let index = self.objects.len();
        self.objects.push((cls, None));
        self.depth += 1;
        let v = Rc::new(body(self, cls)?);
        self.depth -= 1;
        self.objects[index] = (cls, Some(v.clone()));
        Ok(Some(v))
    }

    /// A pointer slot that may not be null.
    fn ptr_req<F>(&mut self, allowed: &[i32], allow_back: bool, body: F) -> R<Rc<Val>>
    where
        F: FnOnce(&mut Reader<'a>, i32) -> R<Val>,
    {
        match self.ptr(allowed, false, allow_back, body)? {
            Some(v) => Ok(v),
            None => Err(self.fail("null pointer in a slot that needs an object")),
        }
    }

    /// Zero bytes to a multiple of 8, then the end of the data.
    fn end(&mut self) -> R<()> {
        let padded = (self.pos + 7) & !7;
        if self.d.len() as i64 != padded {
            return Err(self.fail("data does not end at the zero pad to a multiple of 8"));
        }
        for i in self.pos as usize..self.d.len() {
            if self.d[i] != 0 {
                return Err(self.fail("end pad is not zero"));
            }
        }
        self.pos = self.d.len() as i64;
        Ok(())
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Values the object graph reads. A body is one of these, or Dropped where read.ts drops it.
// ---------------------------------------------------------------------------------------------------------------

#[derive(Clone)]
enum Val {
    Node(Rc<HNode>),
    User(Username),
    Tab(Rc<Tab>),
    Material,
    Transform,
    Dropped,
    Pose(Pose),
    Look(Look),
    Geo { centre: [f64; 3], record: i32 },
    Frag(Frag),
}

#[derive(Clone)]
struct Username {
    display: Option<String>,
    internal: Option<String>,
}

#[derive(Clone)]
enum PVal {
    Num(f64),
    Text(String),
}

#[derive(Clone)]
pub struct Prop {
    name: String,
    kind: &'static str,
    value: PVal,
}

#[derive(Clone)]
pub struct Tab {
    name: String,
    props: Vec<Prop>,
}

/// A node of the logical hierarchy: its class, its name, its property tabs and its children.
pub struct HNode {
    cls: i32,
    name: Rc<str>,
    tabs: Rc<Vec<Rc<Tab>>>,
    children: Vec<Rc<HNode>>,
}

#[derive(Clone, Copy)]
struct Pose {
    translation: [f64; 3],
    rotation: [f64; 4],
    scale: f64,
    /// a class-17 pose's matrix: the images of the local axes, then the origin, column by column
    matrix: Option<[f64; 16]>,
}

#[derive(Clone, Copy)]
struct Look {
    r: f64,
    g: f64,
    b: f64,
    transparency: f64,
}

#[derive(Clone, Copy)]
struct Frag {
    seq: i32,
    record: i32,
    primitives: i32,
    pose: Pose,
    look: Look,
}

fn as_user(v: &Val) -> R<Username> {
    match v {
        Val::User(u) => Ok(u.clone()),
        _ => Err("a username was expected".into()),
    }
}

fn as_node(v: &Val) -> R<Rc<HNode>> {
    match v {
        Val::Node(n) => Ok(n.clone()),
        _ => Err("a node was expected".into()),
    }
}

fn as_look(v: &Val) -> R<Look> {
    match v {
        Val::Look(l) => Ok(*l),
        _ => Err("a look was expected".into()),
    }
}

fn as_pose(v: &Val) -> R<Pose> {
    match v {
        Val::Pose(p) => Ok(*p),
        _ => Err("a pose was expected".into()),
    }
}

fn as_frag(v: &Val) -> R<Frag> {
    match v {
        Val::Frag(f) => Ok(*f),
        _ => Err("a fragment was expected".into()),
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Logical hierarchy (LcOpNwdLogicalHierarchy): the tree, with the names and property tabs of its nodes.
// ---------------------------------------------------------------------------------------------------------------

/// read.ts's HierarchyReader.read: the top-level nodes.
fn hierarchy_read(d: &[u8]) -> R<Vec<Rc<HNode>>> {
    let mut r = Reader::new(d, "LcOpNwdLogicalHierarchy");
    let k = r.count(4)?;
    for _ in 0..k {
        r.count(0)?;
    }
    r.implicit_root()?;
    let allowed: &[i32] = if k == 0 { &[22, 53, 32] } else { &[53, 32] };
    let top = hier_nodes(&mut r, allowed)?;
    if r.i32()? != 1 {
        return Err(r.fail("hierarchy tail is not 1"));
    }
    r.end()?;
    Ok(top)
}

fn hier_nodes(r: &mut Reader, allowed: &[i32]) -> R<Vec<Rc<HNode>>> {
    let count = r.count(8)?;
    let mut out = Vec::new();
    for _ in 0..count {
        let v = r.ptr_req(allowed, true, hier_body)?;
        out.push(as_node(&v)?);
    }
    Ok(out)
}

fn hier_body(r: &mut Reader, cls: i32) -> R<Val> {
    match cls {
        53 | 22 | 32 => Ok(Val::Node(Rc::new(hier_node(r, cls)?))),
        52 => Ok(Val::User(hier_username(r)?)),
        86 => Ok(Val::Tab(Rc::new(hier_property_tab(r)?))),
        31 => {
            hier_material(r)?;
            Ok(Val::Material)
        }
        40 => {
            hier_transform(r, 3)?;
            Ok(Val::Transform)
        }
        41 => {
            hier_transform(r, 7)?;
            Ok(Val::Transform)
        }
        39 => {
            hier_matrix(r)?;
            Ok(Val::Transform)
        }
        79 => {
            hier_hyperlinks(r)?;
            Ok(Val::Dropped)
        }
        200 => {
            hier_extra(r)?;
            Ok(Val::Dropped)
        }
        185 => {
            material_json(r)?;
            Ok(Val::Dropped)
        }
        _ => Err(r.fail(&format!("class {cls} has no body reader"))),
    }
}

fn username_slot(r: &mut Reader) -> R<Username> {
    let v = r.ptr_req(&[52], true, hier_body)?;
    as_user(&v)
}

fn hier_username(r: &mut Reader) -> R<Username> {
    let display = r.str_opt()?;
    let internal = r.str_opt()?;
    Ok(Username { display, internal })
}

/// NODE53 / NODE22: name, username, flags, X, attributes, and for 53 the children. NODE32 has one more string first and
/// a partition trailer after its children.
fn hier_node(r: &mut Reader, cls: i32) -> R<HNode> {
    if cls == 32 {
        r.str_opt()?;
    }
    let name = r.str_opt()?;
    let username = username_slot(r)?;
    r.i32()?; // flags: bit 0 is hidden
    r.i32()?; // X
    let attributes = r.count(4)?;
    let mut tabs = Vec::new();
    for _ in 0..attributes {
        // A null slot takes a root of the LcOaPartitionProps streams, which this reader does not read: it is passed over.
        if let Some(v) = r.ptr(&ATTRIBUTE_CLASSES, true, true, hier_body)? {
            if let Val::Tab(t) = &*v {
                tabs.push(t.clone());
            }
        }
    }
    let children = if cls == 32 || cls == 53 { hier_nodes(r, &[22, 53])? } else { Vec::new() };
    if cls == 32 {
        partition_trailer(r)?;
    }
    let label = name.or(username.display).unwrap_or_default();
    Ok(HNode { cls, name: Rc::from(label.as_str()), tabs: Rc::new(tabs), children })
}

/// Class 86: [str name][ptr 52][i32 flags][i32 n] n x ([ptr 52 key][i32 type][value]).
fn hier_property_tab(r: &mut Reader) -> R<Tab> {
    let name = r.str_opt()?;
    let username = username_slot(r)?;
    r.i32()?;
    let count = r.count(12)?;
    let mut props = Vec::new();
    for _ in 0..count {
        let key = username_slot(r)?;
        let ty = r.i32()?;
        if let Some(value) = property_value(r, ty)? {
            props.push(Prop {
                name: key.display.or(key.internal).unwrap_or_default(),
                kind: kind_of(ty),
                value,
            });
        }
    }
    Ok(Tab { name: name.or(username.display).unwrap_or_default(), props })
}

/// The value of a property by its type (docs/format-notes.md §2.2): none, doubles, integers, strings, times, pointers and points.
fn property_value(r: &mut Reader, ty: i32) -> R<Option<PVal>> {
    match ty {
        0 => Ok(None),
        1 | 6 | 7 | 10 | 11 => Ok(Some(PVal::Num(r.f64()?))),
        2 | 3 => Ok(Some(PVal::Num(r.i32()? as f64))),
        4 | 9 => Ok(r.str_opt()?.map(PVal::Text)),
        5 => {
            // A time: Unix seconds, kept as text.
            let ms = r.i64()? * 1000.0;
            Ok(Some(PVal::Text(iso_from_ms(ms)?)))
        }
        8 => Ok(username_slot(r)?.display.map(PVal::Text)),
        12 => {
            r.f64()?;
            r.f64()?;
            r.f64()?;
            Ok(None)
        }
        13 => {
            r.f64()?;
            r.f64()?;
            Ok(None)
        }
        15 => Ok(Some(PVal::Num(r.i64()?))),
        _ => Err(r.fail(&format!("property value type {ty} is unknown"))),
    }
}

fn kind_of(ty: i32) -> &'static str {
    match ty {
        1 | 6 | 7 | 10 | 11 => "number",
        2 | 3 | 15 => "integer",
        _ => "text",
    }
}

/// Class 31: [str name][15 x f64], or the DWG form [str name][ptr 52][i32 0][14 x f64].
fn hier_material(r: &mut Reader) -> R<()> {
    r.str_opt()?;
    if r.next_is_pointer(52) {
        username_slot(r)?;
        if r.i32()? != 0 {
            return Err(r.fail("class-31 material marker is not 0"));
        }
        for _ in 0..14 {
            r.f64()?;
        }
    } else {
        for _ in 0..15 {
            r.f64()?;
        }
    }
    Ok(())
}

/// Classes 40 and 41: [str name][i32 X][i32 flags], then the translation and, for 41, the rotation.
fn hier_transform(r: &mut Reader, doubles: u32) -> R<()> {
    r.str_opt()?;
    r.i32()?;
    r.i32()?;
    for _ in 0..doubles {
        r.f64()?;
    }
    Ok(())
}

/// Class 39: the head of class 40, 9 + 3 doubles, then [i32].
fn hier_matrix(r: &mut Reader) -> R<()> {
    r.str_opt()?;
    r.i32()?;
    r.i32()?;
    for _ in 0..12 {
        r.f64()?;
    }
    r.i32()?;
    Ok(())
}

/// Class 79: hyperlinks, each a name, a URL, a category pointer and its attachment points.
fn hier_hyperlinks(r: &mut Reader) -> R<()> {
    r.str_opt()?;
    r.i32()?;
    r.i32()?;
    let count = r.count(16)?;
    for _ in 0..count {
        r.str_opt()?;
        r.str_opt()?;
        r.ptr(&[52], true, true, hier_body)?;
        let points = r.count(24)?;
        for _ in 0..points {
            r.f64()?;
            r.f64()?;
            r.f64()?;
        }
    }
    Ok(())
}

/// Class 200: [str name][i32 X][i32 Y], then an inline or shared asset or a selector. A shared asset index is taken as
/// one word: its table (LcOpSharedNodes) is not read, so a texture named there is not known.
fn hier_extra(r: &mut Reader) -> R<()> {
    r.str_opt()?;
    let x = r.i32()?;
    let y = r.i32()?;
    if x == 0 && y == 0 && (r.peek_i32()? == 0 || r.next_words_are(&[1, 0])) {
        r.i32()?;
    } else {
        asset_or_shared(r)?;
    }
    Ok(())
}

/// A class-185 asset, or a shared index: a lead word of 2 or more that is neither the next new id nor a class-185 pointer.
fn asset_or_shared(r: &mut Reader) -> R<()> {
    let lead = r.peek_i32()? as i64;
    if lead >= 2 && lead != r.next_id() && !r.next_is_pointer(185) {
        r.i32()?;
        return Ok(());
    }
    r.ptr(&[185], true, true, hier_body)?;
    Ok(())
}

/// Class 185: [str JSON][str metadata][i32 count], then count items [str name][i32 embedded][str path] (+ [str][i64][payload]).
fn material_json(r: &mut Reader) -> R<()> {
    r.str_opt()?;
    r.str_opt()?;
    let count = r.count(12)?;
    for _ in 0..count {
        r.str_opt()?;
        let embedded = r.i32()?;
        if embedded != 0 && embedded != 1 {
            return Err(r.fail(&format!("class-185 item flag {embedded} is neither 0 nor 1")));
        }
        r.str_opt()?;
        if embedded == 1 {
            r.str_opt()?;
            let length = r.i64()?;
            if length < 0.0 || length > r.remaining() as f64 {
                return Err(r.fail("class-185 payload passes the end"));
            }
            r.pos += js::to_int32(length + 3.0) as i64 & !3;
        }
    }
    Ok(())
}

/// Class 32's trailer (docs/format-notes.md §2.2): its lights, then the source metadata, then two ints.
fn partition_trailer(r: &mut Reader) -> R<()> {
    if r.i32()? != 2 {
        return Err(r.fail("partition trailer does not start with 2"));
    }
    let lights = r.count(8)?;
    for i in 0..lights {
        let following = i + 1 < lights;
        r.ptr(&[27], false, true, move |r: &mut Reader<'_>, cls: i32| light_body(r, cls, following))?;
    }
    for _ in 0..3 {
        r.f64()?;
    }
    r.i32()?;
    r.str_opt()?;
    r.i32()?;
    r.i32()?;
    r.i32()?;
    for _ in 0..6 {
        r.f64()?;
    }
    r.i32()?;
    r.str_opt()?;
    r.i32()?;
    r.str_opt()?;
    for _ in 0..7 {
        r.f64()?;
    }
    r.i32()?;
    r.i32()?;
    Ok(())
}

/// Class 27: [i32 1][i32 selector, or a new class-185 asset][12 doubles]; the short form, with an asset and a following
/// light, has no thirteenth double. Lights are read and dropped.
fn light_body(r: &mut Reader, _cls: i32, following: bool) -> R<Val> {
    if r.i32()? != 1 {
        return Err(r.fail("class-27 light marker is not 1"));
    }
    let has_asset = r.peek_i32()? != 0 && r.peek_i32()? != 1;
    if !has_asset {
        r.i32()?;
    } else {
        asset_or_shared(r)?;
    }
    for _ in 0..12 {
        r.f64()?;
    }
    let next = r.next_id() as i32;
    if !has_asset || !following || !r.next_words_are(&[next, 27, 1, next + 1, 185]) {
        r.f64()?;
    }
    Ok(Val::Dropped)
}

/// read.ts's expandTree: the preorder of the tree, a shared subtree walked at each place it is named. The limit is
/// checked as each occurrence is added.
struct Occ {
    cls: i32,
    name: Rc<str>,
    parent: usize,
    group: Rc<str>,
    tabs: Rc<Vec<Rc<Tab>>>,
}

fn expand_tree(top: &[Rc<HNode>]) -> R<Vec<Occ>> {
    let empty: Rc<str> = Rc::from("");
    let mut out = vec![Occ { cls: 0, name: empty.clone(), parent: 0, group: empty.clone(), tabs: Rc::new(Vec::new()) }];
    let mut stack: Vec<(Rc<HNode>, usize, Rc<str>)> = top.iter().rev().map(|n| (n.clone(), 0, empty.clone())).collect();
    while let Some((node, parent, group)) = stack.pop() {
        let seq = out.len();
        let here: Rc<str> = if parent == 0 { node.name.clone() } else { group };
        out.push(Occ { cls: node.cls, name: node.name.clone(), parent, group: here.clone(), tabs: node.tabs.clone() });
        if out.len() > OCCURRENCES_MAX {
            return Err("the hierarchy is larger than the reader's limit".into());
        }
        for child in node.children.iter().rev() {
            stack.push((child.clone(), seq, here.clone()));
        }
    }
    Ok(out)
}

/// read.ts's readTree: the expanded tree of the hierarchy segment.
fn read_tree(bytes: &[u8], e: &Entry) -> R<Vec<Occ>> {
    let (data, _) = segment_data(bytes, e)?;
    let top = hierarchy_read(&data)?;
    expand_tree(&top)
}

// ---------------------------------------------------------------------------------------------------------------
// Fragments (LcOpNwdFragments): each leaf's geometry record with its pose, appearance and colour.
// ---------------------------------------------------------------------------------------------------------------------

fn fragments_of(d: &[u8]) -> R<Vec<Frag>> {
    let mut r = Reader::new(d, "LcOpNwdFragments");
    // Some writers put one zero word between the count and the first record, marked by [100][13] after it.
    let padded = d.len() >= 16 && le_i32(d, 4) == 0 && le_i32(d, 8) == 100 && le_i32(d, 12) == 13;
    // The shortest fragment (a null pose, back-referenced appearance and geometry) takes 52 bytes.
    let count = r.count(52)?;
    if padded {
        r.i32()?;
    }
    let mut out = Vec::new();
    for _ in 0..count {
        let v = r.ptr_req(&[13], false, frag_body)?;
        out.push(as_frag(&v)?);
    }
    r.end()?;
    Ok(out)
}

fn frag_body(r: &mut Reader, cls: i32) -> R<Val> {
    match cls {
        13 => {
            r.f64()?;
            let primitives = r.i32()?;
            r.i32()?;
            r.i32()?;
            let seq = r.i32()?;
            let pose = match r.ptr(&[14, 15, 16, 17], true, true, frag_body)? {
                Some(v) => Some(as_pose(&v)?),
                None => None,
            };
            let look_val = r.ptr_req(&[55], true, frag_body)?;
            let look = as_look(&look_val)?;
            let geometry = match &*r.ptr_req(&[93], true, frag_body)? {
                Val::Geo { centre, record } => (*centre, *record),
                _ => return Err("a geometry was expected".into()),
            };
            let pose = pose.unwrap_or(Pose {
                translation: geometry.0,
                rotation: [0.0, 0.0, 0.0, 1.0],
                scale: 1.0,
                matrix: None,
            });
            Ok(Val::Frag(Frag { seq, record: geometry.1, primitives, pose, look }))
        }
        14 => {
            let t = finite3(r)?;
            Ok(Val::Pose(Pose { translation: t, rotation: [0.0, 0.0, 0.0, 1.0], scale: 1.0, matrix: None }))
        }
        15 | 16 => {
            let t = finite3(r)?;
            let q = [finite(r)?, finite(r)?, finite(r)?, finite(r)?];
            let s = if cls == 16 { finite(r)? } else { 1.0 };
            if s == 0.0 {
                return Err(r.fail("pose scale is 0"));
            }
            Ok(Val::Pose(Pose { translation: t, rotation: q, scale: s, matrix: None }))
        }
        17 => {
            let x = matrix_row(r)?;
            let y = matrix_row(r)?;
            let z = matrix_row(r)?;
            if r.f32()? != 1.0 {
                return Err(r.fail("class-17 homogeneous coordinate is not 1"));
            }
            let t = finite3(r)?;
            let det = x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
            Ok(Val::Pose(Pose {
                translation: t,
                rotation: [0.0, 0.0, 0.0, 1.0],
                scale: if det < 0.0 { -1.0 } else { 1.0 },
                matrix: Some([
                    x[0], x[1], x[2], 0.0, y[0], y[1], y[2], 0.0, z[0], z[1], z[2], 0.0, t[0], t[1], t[2], 1.0,
                ]),
            }))
        }
        55 => {
            // [flags][ptr 54], then with flags & 32 a material asset: a shared index, a new asset or a back-reference.
            // The texture a class-185 asset names is not used here.
            let flags = r.i32()?;
            let look_val = r.ptr_req(&[54], true, frag_body)?;
            let look = as_look(&look_val)?;
            if (flags & 32) == 0 {
                return Ok(Val::Look(look));
            }
            let mut new_inline = false;
            let lead = r.peek_i32()? as i64;
            if lead >= 2 && lead != r.next_id() && !r.next_is_pointer(185) {
                r.i32()?;
            } else {
                new_inline = r.peek_i32()? as i64 == r.next_id();
                r.ptr(&[185], true, true, frag_body)?;
            }
            if flags == 0x71 && r.i32()? != 0 {
                return Err(r.fail("appearance flag 0x71 has a nonzero trailing word"));
            }
            // For flag 0x61, a 1 before a new geometry is a trailer, as is a zero before one (after a new inline asset).
            let next = r.next_id() as i32;
            let trailer = (flags == 0x61 && (r.peek_i32()? == 0 || r.next_words_are(&[1, next, 93])))
                || (new_inline && r.next_words_are(&[0, next, 93]));
            if trailer {
                r.i32()?;
            }
            Ok(Val::Look(look))
        }
        54 => {
            let mut v = [0.0f64; 14];
            for slot in v.iter_mut() {
                let f = r.f32()?;
                if !f.is_finite() {
                    return Err(r.fail("class-54 value is not finite"));
                }
                *slot = f;
            }
            Ok(Val::Look(Look { r: v[3], g: v[4], b: v[5], transparency: v[13] }))
        }
        93 => {
            for _ in 0..6 {
                r.f32()?;
            }
            let centre = finite3(r)?;
            r.f32()?;
            r.i32()?;
            let record = r.i32()?;
            Ok(Val::Geo { centre, record })
        }
        185 => {
            // A material asset inside a fragment is read for its length only.
            material_json(r)?;
            Ok(Val::Dropped)
        }
        _ => Err(r.fail(&format!("class {cls} has no fragment body reader"))),
    }
}

fn finite(r: &mut Reader) -> R<f64> {
    let v = r.f64()?;
    if !v.is_finite() {
        return Err(r.fail("pose value is not finite"));
    }
    Ok(v)
}

fn finite3(r: &mut Reader) -> R<[f64; 3]> {
    Ok([finite(r)?, finite(r)?, finite(r)?])
}

fn matrix_row(r: &mut Reader) -> R<[f64; 3]> {
    let row = [r.f32()?, r.f32()?, r.f32()?];
    if !row.iter().all(|v| v.is_finite()) {
        return Err(r.fail("pose value is not finite"));
    }
    if r.f32()? != 0.0 {
        return Err(r.fail("class-17 matrix row padding is not zero"));
    }
    Ok(row)
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry records (LcOpNwdGeometry): triangle strips and polylines, with their stored normals and colours.
// ---------------------------------------------------------------------------------------------------------------

/// The parts of one record a model reads: its class, its render vertices (x y z flat) and its triangle corners.
struct Record {
    cls: i32,
    vertices: Vec<f64>,
    triangles: Vec<i32>,
}

/// read.ts's RecordReader: the bytes of one record, read with the same token, packed and pad rules.
struct RecordReader<'a> {
    d: &'a [u8],
    pos: i64,
}

impl<'a> RecordReader<'a> {
    fn remaining(&self) -> i64 {
        self.d.len() as i64 - self.pos
    }

    fn fail(&self, rule: &str) -> String {
        format!("{} at +{}", rule, self.pos)
    }

    fn i32(&mut self) -> R<i32> {
        if self.remaining() < 4 {
            return Err(self.fail("unexpected end"));
        }
        let v = le_i32(self.d, self.pos as usize);
        self.pos += 4;
        Ok(v)
    }

    fn byte(&mut self) -> R<u8> {
        if self.pos >= self.d.len() as i64 {
            return Err(self.fail("unexpected end"));
        }
        let v = self.d[self.pos as usize];
        self.pos += 1;
        Ok(v)
    }

    fn expect(&mut self, v: i32, rule: &str) -> R<()> {
        let at = self.pos;
        if self.i32()? != v {
            self.pos = at;
            return Err(self.fail(rule));
        }
        Ok(())
    }

    fn pad(&mut self, alignment: i64) -> R<()> {
        while self.pos % alignment != 0 {
            if self.byte()? != 0 {
                return Err(self.fail("pad byte is not zero"));
            }
        }
        Ok(())
    }

    fn distance(&self, d: i64, n: usize, at: i64) -> R<usize> {
        if d >= 1 && d <= n as i64 {
            Ok(d as usize)
        } else {
            Err(self.fail(&format!("back-reference distance is out of range ({at})")))
        }
    }

    /// TOKENS(count, fresh): one lead byte per run, copy, repeat, axis code or literal; padded to 4.
    fn tokens(&mut self, count: i64, fresh: i64, axis_codes: bool) -> R<Vec<i32>> {
        if count < 0 || count > 64 * self.remaining() {
            return Err(self.fail("token count passes the end"));
        }
        let count = count as usize;
        let mut values = vec![0i32; count];
        let mut n: usize = 0;
        let mut next: i64 = 0;
        while n < count {
            let at = self.pos;
            let b = self.byte()? as i64;
            // A run or a repeat writes `add` values at once; every other lead writes one.
            let add = if b <= 0x3f {
                b + 1
            } else if (0x80..=0xbf).contains(&b) {
                b - 0x7f
            } else {
                1
            };
            if add > (count - n) as i64 {
                return Err(self.fail(&format!("token passes the count ({at})")));
            }
            let add = add as usize;
            if b <= 0x3f {
                for _ in 0..add {
                    values[n] = next as i32;
                    n += 1;
                    next += 1;
                }
            } else if b <= 0x7f {
                let dd = self.distance(b - 0x40, n, at)?;
                values[n] = values[n - dd];
                n += 1;
            } else if b <= 0xbf {
                if n == 0 {
                    return Err(self.fail("repeat has no previous value"));
                }
                let v = values[n - 1];
                for slot in &mut values[n..n + add] {
                    *slot = v;
                }
                n += add;
            } else if axis_codes && (0xd0..=0xd5).contains(&b) {
                values[n] = (0xcf - b) as i32;
                n += 1;
            } else if (0xe0..=0xef).contains(&b) {
                let lo = self.byte()? as i64;
                let dd = self.distance(((b & 0x0f) << 8) | lo, n, at)?;
                values[n] = values[n - dd];
                n += 1;
            } else if b == 0xf0 {
                let hi = self.byte()? as i64;
                let lo = self.byte()? as i64;
                let literal = (hi << 8) | lo;
                if literal >= next {
                    return Err(self.fail("literal is not below the next fresh value"));
                }
                values[n] = literal as i32;
                n += 1;
            } else {
                return Err(self.fail("lead byte is undefined"));
            }
        }
        if next != fresh {
            return Err(self.fail("tokens do not introduce exactly the fresh values"));
        }
        self.pad(4)?;
        Ok(values)
    }

    /// PACKED(count, width): values most significant bit first, from little-endian words whose unused tail bits are 0.
    fn packed(&mut self, count: i64, width: i64) -> R<Vec<i32>> {
        let bits = count * width;
        let words = (bits + 31) / 32;
        if 4 * words > self.remaining() {
            return Err(self.fail("packed words pass the end"));
        }
        let start = self.pos;
        let used = bits % 32;
        if used != 0 {
            let last = (start + 4 * (words - 1)) as usize;
            let w = le_i32(self.d, last) as u32;
            if (w & (u32::MAX >> used as u32)) != 0 {
                return Err(self.fail("unused packed bit is set"));
            }
        }
        let mut values = vec![0i32; count as usize];
        for k in 0..count {
            let mut v: f64 = 0.0;
            for t in 0..width {
                let j = k * width + t;
                let at = (start + 4 * (j >> 5)) as usize;
                let word = le_i32(self.d, at) as u32;
                v = v * 2.0 + ((word >> (31 - (j & 31)) as u32) & 1) as f64;
            }
            values[k as usize] = js::to_int32(v);
        }
        self.pos = start + 4 * words;
        Ok(values)
    }
}

/// read.ts's parseRecord: one record of the geometry ([100][cls] and its slots). Triangle and polyline classes only;
/// a polyline's vertices are not kept (they are skipped), a point's are not read past its flag.
fn parse_record(rec: &[u8], normal_bits: i64) -> R<Record> {
    let mut r = RecordReader { d: rec, pos: 0 };
    let rl = rec.len() as i64;
    r.expect(100, "record id is not 100")?;
    let cls = r.i32()?;
    if cls != 94 && cls != 95 && cls != 96 {
        return Err(r.fail(&format!("class {cls} is not 94, 95 or 96")));
    }
    r.expect(101, "position object id is not 101")?;
    r.expect(60, "position class is not 60")?;
    let p1 = r.i32()? as i64;
    if p1 <= 0 {
        return Err(r.fail("render vertex count is not positive"));
    }
    if p1 > rl {
        return Err(r.fail("render vertex count is above the record length"));
    }
    let p2 = r.i32()? as i64;
    if p2 <= 0 || p2 % 3 != 0 {
        return Err(r.fail("position float count is not a positive multiple of 3"));
    }
    if p2 * 4 > rl - r.pos {
        return Err(r.fail("positions pass the end"));
    }
    let npos = p2 / 3;
    if p1 < npos {
        return Err(r.fail("render vertex count is below the position count"));
    }
    let mut positions = vec![0.0f64; p2 as usize];
    for (i, slot) in positions.iter_mut().enumerate() {
        let at = r.pos as usize + 4 * i;
        let v = f32::from_le_bytes([rec[at], rec[at + 1], rec[at + 2], rec[at + 3]]) as f64;
        if !v.is_finite() {
            return Err(r.fail("position is not finite"));
        }
        *slot = v;
    }
    r.pos += 4 * p2;
    let map = if p1 == npos { None } else { Some(r.tokens(p1, npos, false)?) };

    // UV slot: a raw or a quantised map. Its values are read for their length and dropped.
    let mut next_id: i32 = 102;
    let mut at = r.pos;
    let mut id = r.i32()?;
    if id != 0 {
        let expected = next_id;
        next_id += 1;
        if id != expected {
            return Err(r.fail(&format!("slot id is out of order ({at})")));
        }
        r.expect(61, "UV class is not 61")?;
        let n = r.i32()? as i64;
        if n == p1 {
            let fc = r.i32()? as i64;
            if fc <= 0 || fc % 2 != 0 {
                return Err(r.fail("UV float count is not positive and even"));
            }
            r.pos += 4 * fc;
            if fc / 2 != p1 {
                r.tokens(p1, fc / 2, false)?;
            }
        } else if n == -p1 {
            r.pos += 16;
            let w = r.i32()?;
            let bu = (w & 0xff) as i64;
            let bv = (w >> 8) as i64;
            if (w >> 16) != 0 || (bu == 0 && bv == 0) {
                return Err(r.fail("UV bit widths are not two bytes with one non-zero"));
            }
            let m = r.i32()? as i64;
            if m <= 0 || m > p1 {
                return Err(r.fail("UV value count is not in 1..p1"));
            }
            r.packed(m, bu + bv)?;
            if m != p1 {
                r.tokens(p1, m, false)?;
            }
        } else {
            return Err(r.fail("UV count is neither p1 nor -p1"));
        }
    }

    // Normal slot: a palette of B-bit vectors, read to its end; the vectors are not kept.
    let mut has_normals = false;
    at = r.pos;
    id = r.i32()?;
    if id != 0 {
        let expected = next_id;
        next_id += 1;
        if id != expected {
            return Err(r.fail(&format!("slot id is out of order ({at})")));
        }
        r.expect(100, "normal class is not 100")?;
        r.expect(-(p1 as i32), "normal count is not -p1")?;
        let pal = r.i32()? as i64;
        if pal < 0 || pal > 0x2aaaaaaa {
            return Err(r.fail("normal palette size is out of range"));
        }
        r.packed(3 * pal, normal_bits)?;
        if pal != p1 {
            r.tokens(p1, pal, true)?;
        }
        has_normals = true;
    }

    // Colour slot: a palette of [A][B][G][R] entries, read for its length and dropped (the fragment's colour is used).
    at = r.pos;
    id = r.i32()?;
    if id != 0 {
        // The colour slot is the last, so its id is checked against the one the slots before it left.
        if id != next_id {
            return Err(r.fail(&format!("slot id is out of order ({at})")));
        }
        r.expect(58, "colour class is not 58")?;
        r.expect(5634, "colour flag is not 5634")?;
        r.expect(-(p1 as i32), "colour count is not -p1")?;
        let cpal = r.i32()? as i64;
        if cpal <= 0 {
            return Err(r.fail("colour palette size is not positive"));
        }
        if 4 * cpal > rl - r.pos {
            return Err(r.fail("colour entries pass the end"));
        }
        r.pos += 4 * cpal;
        if cpal != p1 {
            r.tokens(p1, cpal, false)?;
        }
    }

    if cls == 94 && !has_normals {
        return Err(r.fail("slot set does not match the class"));
    }
    if cls == 96 {
        let flag = r.i32()?;
        if flag != 0 && flag != 1 {
            return Err(r.fail("point record flag is neither 0 nor 1"));
        }
        r.pad(8)?;
        if r.pos != rl {
            return Err(r.fail("record does not end at its TOC length"));
        }
        return Ok(Record { cls, vertices: positions, triangles: Vec::new() });
    }

    let count = r.i32()? as i64;
    if count <= 0 {
        return Err(r.fail("primitive count is not positive"));
    }
    let bits = r.i32()? as i64;
    if !(1..=31).contains(&bits) {
        return Err(r.fail("primitive length width is not in 1..31"));
    }
    if r.i32()? as i64 != count {
        return Err(r.fail("second primitive count differs"));
    }
    let lengths = r.packed(count, bits)?;
    let mut sum: f64 = 0.0;
    let shortest: i64 = if cls == 95 { 2 } else { 3 };
    for &len in &lengths {
        if (len as i64) < shortest {
            return Err(r.fail("primitive length is too short"));
        }
        sum += len as f64;
    }

    if cls == 95 {
        // A polyline's lengths are checked and its record ends here; its vertices are not used, so none are kept.
        if sum != p1 as f64 {
            return Err(r.fail("primitive lengths do not sum to p1"));
        }
        r.pad(8)?;
        if r.pos != rl {
            return Err(r.fail("record does not end at its TOC length"));
        }
        return Ok(Record { cls, vertices: Vec::new(), triangles: Vec::new() });
    }

    let s = r.i32()? as i64;
    if s < 0 {
        return Err(r.fail("corner count is negative"));
    }
    if s > 0 && s <= p1 {
        return Err(r.fail("corner count is not above p1"));
    }
    let corner_count = if s == 0 { p1 } else { s };
    let corners: Vec<i32> = if s == 0 { (0..p1 as i32).collect() } else { r.tokens(s, p1, false)? };
    if sum != corner_count as f64 {
        return Err(r.fail("primitive lengths do not sum to the corner count"));
    }
    r.pad(8)?;
    if r.pos != rl {
        return Err(r.fail("record does not end at its TOC length"));
    }

    let mut triangles = vec![0i32; (3 * (corner_count - 2 * count)) as usize];
    let mut k = 0usize;
    let mut start = 0usize;
    for &len in &lengths {
        let len = len as usize;
        let mut i = 0usize;
        while i + 2 < len {
            let a = corners[start + i];
            let b = corners[start + i + 1];
            // Odd strip triangles swap their first two corners, so every triangle stays counter-clockwise.
            triangles[k] = if i % 2 == 0 { a } else { b };
            triangles[k + 1] = if i % 2 == 0 { b } else { a };
            triangles[k + 2] = corners[start + i + 2];
            k += 3;
            i += 1;
        }
        start += len;
    }
    Ok(Record { cls, vertices: map_vertices(&positions, map.as_deref(), p1), triangles })
}

/// read.ts's mapVertices: the position of each render vertex through the map, or the positions themselves.
fn map_vertices(positions: &[f64], map: Option<&[i32]>, p1: i64) -> Vec<f64> {
    match map {
        None => positions.to_vec(),
        Some(m) => {
            let mut out = vec![0.0f64; (3 * p1) as usize];
            for i in 0..p1 as usize {
                let src = 3 * m[i] as usize;
                out[3 * i] = positions[src];
                out[3 * i + 1] = positions[src + 1];
                out[3 * i + 2] = positions[src + 2];
            }
            out
        }
    }
}

/// read.ts's geometryRecords: the records cut by the TOC's record lengths from the chunks' inflated bytes, as the range
/// each record takes in the chunks' concatenation. The chunks stay where they are: nothing joins them into one block.
fn geometry_records(data: &[u8], chunks: &[Vec<u8>]) -> R<Vec<(usize, usize)>> {
    if data.len() < 4 {
        return Err(js::DATAVIEW_OUTSIDE.into());
    }
    let count = le_i32(data, 0) as i64;
    if data.len() < 8 {
        return Err(js::DATAVIEW_OUTSIDE.into());
    }
    let ch = le_i32(data, 4) as i64;
    if ch != chunks.len() as i64 {
        return Err("the geometry TOC's chunk count does not match the chunks".into());
    }
    let body = 8 + 4 * ch + 4 * count;
    if count < 0 || data.len() as i64 != ((body + 7) / 8) * 8 {
        return Err("the geometry TOC's length is not 8 + 4ch + 4N rounded up to 8".into());
    }
    let mut lengths: Vec<usize> = Vec::with_capacity(count as usize);
    for k in 0..count {
        let len = le_i32(data, (8 + 4 * ch + 4 * k) as usize) as i64;
        if len <= 0 || len % 8 != 0 {
            return Err("a geometry record length is not a positive multiple of 8".into());
        }
        lengths.push(len as usize);
    }
    let total: usize = chunks.iter().map(|c| c.len()).sum();
    let sum: f64 = lengths.iter().map(|&l| l as f64).sum();
    if sum != total as f64 {
        return Err("the geometry record lengths do not sum to the chunks' inflated length".into());
    }
    let mut ranges = Vec::with_capacity(lengths.len());
    let mut off = 0usize;
    for len in lengths {
        ranges.push((off, off + len));
        off += len;
    }
    Ok(ranges)
}

/// The bytes [a, b) of the chunks' concatenation: borrowed when they lie in one chunk, copied when they cross chunks.
/// `starts` is each chunk's offset in the concatenation.
fn record_bytes<'c>(chunks: &'c [Vec<u8>], starts: &[usize], a: usize, b: usize) -> Cow<'c, [u8]> {
    let i = starts.partition_point(|&s| s <= a) - 1;
    let lo = a - starts[i];
    if lo + (b - a) <= chunks[i].len() {
        return Cow::Borrowed(&chunks[i][lo..lo + (b - a)]);
    }
    let mut out = Vec::with_capacity(b - a);
    let mut j = i;
    while out.len() < b - a && j < chunks.len() {
        let s = starts[j];
        let e = s + chunks[j].len();
        let from = a.max(s) - s;
        let to = b.min(e).max(s) - s;
        out.extend_from_slice(&chunks[j][from..to]);
        j += 1;
    }
    Cow::Owned(out)
}


// ---------------------------------------------------------------------------------------------------------------
// The model: parts from fragments, placed, named by the tree and coloured by each fragment's look.
// ---------------------------------------------------------------------------------------------------------------

/// read.ts's loaderUnit: the file's length unit, a Revit loader's feet (no other file names one).
fn loader_unit(bytes: &[u8], secs: &[Section]) -> Option<f64> {
    let first = secs.first()?;
    let start = first_zlib(bytes, first.offset + first.header_length, bytes.len())?;
    let data = zlib_at(bytes, start, bytes.len()).ok()?;
    let has = |pat: &[u8]| find_ascii(&data, pat, 0).is_some();
    if has(b"LcNwcLoaderPlugin:lcldrevit") || has(b"nwexportrevit") {
        Some(MM_PER_FOOT)
    } else {
        None
    }
}

/// read.ts's placer: the fragment's placement of one vertex, s R(q) v + t, or the class-17 matrix.
struct Placer {
    matrix: Option<[f64; 16]>,
    rot: [f64; 9],
    s: f64,
    t: [f64; 3],
}

impl Placer {
    fn new(p: &Pose) -> Placer {
        if let Some(m) = p.matrix {
            return Placer { matrix: Some(m), rot: [0.0; 9], s: 1.0, t: [0.0; 3] };
        }
        let [qx0, qy0, qz0, qw0] = p.rotation;
        let h = js::hypot(&[qx0, qy0, qz0, qw0]);
        let n = if h == 0.0 || h.is_nan() { 1.0 } else { h };
        let qx = qx0 / n;
        let qy = qy0 / n;
        let qz = qz0 / n;
        let qw = qw0 / n;
        let rot = [
            1.0 - 2.0 * (qy * qy + qz * qz),
            2.0 * (qx * qy - qz * qw),
            2.0 * (qx * qz + qy * qw),
            2.0 * (qx * qy + qz * qw),
            1.0 - 2.0 * (qx * qx + qz * qz),
            2.0 * (qy * qz - qx * qw),
            2.0 * (qx * qz - qy * qw),
            2.0 * (qy * qz + qx * qw),
            1.0 - 2.0 * (qx * qx + qy * qy),
        ];
        Placer { matrix: None, rot, s: p.scale, t: p.translation }
    }

    fn apply(&self, x: f64, y: f64, z: f64) -> [f64; 3] {
        if let Some(m) = &self.matrix {
            return [
                x * m[0] + y * m[4] + z * m[8] + m[12],
                x * m[1] + y * m[5] + z * m[9] + m[13],
                x * m[2] + y * m[6] + z * m[10] + m[14],
            ];
        }
        let r = &self.rot;
        let s = self.s;
        let t = &self.t;
        [
            s * (r[0] * x + r[1] * y + r[2] * z) + t[0],
            s * (r[3] * x + r[4] * y + r[5] * z) + t[1],
            s * (r[6] * x + r[7] * y + r[8] * z) + t[2],
        ]
    }
}

/// read.ts's mirrors: whether a placement reverses winding (a negative scale, or a negative determinant).
fn mirrors(p: &Pose) -> bool {
    match p.matrix {
        Some(m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]) < 0.0,
        None => p.scale < 0.0,
    }
}

/// A colour key's bits: -0 as 0, so two keys match when their strings would.
fn norm(x: f64) -> u64 {
    (x + 0.0).to_bits()
}

#[derive(Default)]
pub struct Stats {
    pub chunks: usize,
    pub fragments: usize,
    pub records: usize,
    pub records_parsed: usize,
    pub primitives: f64,
    pub triangles: f64,
    pub fragment_mismatches: f64,
}

/// A geometry record as the fragments read it: its triangle count and class, and for a triangle record a fragment places,
/// its render vertices (x y z; the f32 the record stores, which is exact as f64) and its triangle corners. Records no
/// fragment places keep neither, so only what is placed is held.
struct Parsed {
    cls: i32,
    tris: usize,
    vertices: Vec<f32>,
    corners: Vec<i32>,
}

/// A part before its faces are made: its name, colour and tree fields, and the fragments that make its faces, in the
/// order they make them.
struct PartPlan {
    name: String,
    color: [f64; 3],
    group: Option<String>,
    tag: Option<String>,
    opacity: Option<f64>,
    psets: Option<Vec<(String, Vec<Prop>)>>,
    fragments: Vec<usize>,
    tris: usize,
}

pub struct Skipped {
    pub kind: String,
    pub count: f64,
}

/// The model parse reads: its parts' plans and the records they place. A part's faces are made only as the answer is
/// written (write_model), one part at a time, so the faces of all the parts are never held together.
struct Built {
    plans: Vec<PartPlan>,
    fragments: Vec<Frag>,
    parsed: Vec<Option<Parsed>>,
    skipped: Vec<Skipped>,
    warnings: Vec<String>,
    mm: f64,
    stats: Stats,
}

fn psets_of(tabs: &[Rc<Tab>]) -> Vec<(String, Vec<Prop>)> {
    let mut sets: Vec<(String, Vec<Prop>)> = Vec::new();
    for tab in tabs {
        match sets.iter_mut().find(|(n, _)| *n == tab.name) {
            Some((_, props)) => props.extend(tab.props.iter().cloned()),
            None => sets.push((tab.name.clone(), tab.props.clone())),
        }
    }
    sets
}

fn skip(skipped: &mut Vec<Skipped>, kind: &str) {
    match skipped.iter_mut().find(|s| s.kind == kind) {
        Some(s) => s.count += 1.0,
        None => skipped.push(Skipped { kind: kind.to_string(), count: 1.0 }),
    }
}

/// read.ts's parseNavisworks: the model and the counts a check reads, as far as the parts' plans (their faces come later).
fn parse(bytes: &[u8], name: &str) -> R<Built> {
    let secs = sections(bytes);
    if secs.is_empty() || !bytes[..bytes.len().min(10)].starts_with(SECTION) {
        return Err(format!("{name} is not a Navisworks file: it has no #LcUStream header"));
    }
    let Some(entries) = directory(bytes)? else {
        return Err(format!("{name} has no DbCache directory: the lenient scan of files without one is not read"));
    };
    let federation = seg_named(&entries, "LcOpNwdLogicalHierarchy").is_none() && seg_named(&entries, "LcOpNwdFragments").is_none();
    if federation {
        return Err(format!("{name} names no geometry: it is a federation, use readNwf"));
    }

    let mut warnings: Vec<String> = Vec::new();
    let mut skipped: Vec<Skipped> = Vec::new();
    let mut occurrences: Vec<Occ> = Vec::new();
    match seg_named(&entries, "LcOpNwdLogicalHierarchy") {
        Some(he) => match read_tree(bytes, he) {
            Ok(occ) => occurrences = occ,
            Err(e) => warnings.push(format!("the model tree was not read ({e}); parts are named by their fragment")),
        },
        None => warnings.push("the file has no model tree; parts are named by their fragment".into()),
    }
    if occurrences.is_empty() {
        // The file's own name stands for the root of a tree that was not read.
        occurrences.push(Occ { cls: 0, name: Rc::from(name), parent: 0, group: Rc::from(""), tabs: Rc::new(Vec::new()) });
    }

    let (Some(fe), Some(ge)) = (seg_named(&entries, "LcOpNwdFragments"), seg_named(&entries, "LcOpNwdGeometry")) else {
        return Err(format!("{name} has no geometry segment"));
    };
    let fragments = fragments_of(&segment_data(bytes, fe)?.0)?;
    let (geo_data, geo_chunks) = segment_data(bytes, ge)?;
    let Some(chunks) = geo_chunks else {
        return Err(format!("{name}: the geometry segment has no chunks"));
    };
    let ranges = geometry_records(&geo_data, &chunks)?;
    drop(geo_data);
    let mut starts = Vec::with_capacity(chunks.len());
    let mut at = 0usize;
    for c in &chunks {
        starts.push(at);
        at += c.len();
    }

    // Which records a fragment names: only these keep their vertices and corners.
    let mut used = vec![false; ranges.len()];
    for f in &fragments {
        let r = f.record as i64 - 1;
        if r >= 0 && (r as usize) < used.len() {
            used[r as usize] = true;
        }
    }
    // Records parse with B = 16 (.nwc) or 8 (.nwd); a record that parses at neither is skipped and counted.
    let parsed: Vec<Option<Parsed>> = ranges
        .iter()
        .enumerate()
        .map(|(r, &(a, b))| {
            let rec_bytes = record_bytes(&chunks, &starts, a, b);
            let rec = parse_record(&rec_bytes, 16).or_else(|_| parse_record(&rec_bytes, 8)).ok()?;
            let tris = rec.triangles.len() / 3;
            if used[r] && rec.cls == 94 {
                Some(Parsed { cls: rec.cls, tris, vertices: rec.vertices.iter().map(|&v| v as f32).collect(), corners: rec.triangles })
            } else {
                Some(Parsed { cls: rec.cls, tris, vertices: Vec::new(), corners: Vec::new() })
            }
        })
        .collect();
    drop(chunks);
    let unit = loader_unit(bytes, &secs);
    if unit.is_none() {
        warnings.push("the file does not name its length unit, so its coordinates are taken as metres".into());
    }

    let mut stats = Stats {
        chunks: starts.len(),
        fragments: fragments.len(),
        records: ranges.len(),
        records_parsed: parsed.iter().filter(|r| r.is_some()).count(),
        primitives: fragments.iter().map(|f| f.primitives as f64).sum(),
        triangles: 0.0,
        fragment_mismatches: 0.0,
    };

    let mut plans: Vec<PartPlan> = Vec::new();
    let mut index: HashMap<(u8, i64, i64, [u64; 4]), usize> = HashMap::new();
    for (k, frag) in fragments.iter().enumerate() {
        let rec_index = frag.record as i64 - 1;
        let rec = if rec_index >= 0 && (rec_index as usize) < parsed.len() { parsed[rec_index as usize].as_ref() } else { None };
        let Some(rec) = rec else {
            skip(&mut skipped, "record");
            continue;
        };
        let tri_count = rec.tris as f64;
        if rec.cls == 94 && tri_count != frag.primitives as f64 {
            stats.fragment_mismatches += 1.0;
        }
        if rec.cls == 94 {
            stats.triangles += tri_count;
        }
        if rec.cls != 94 {
            skip(&mut skipped, if rec.cls == 95 { "polyline" } else { "point" });
            continue;
        }
        // Without a tree every fragment stands alone; with one, a fragment must name a class-22 leaf or it is left out.
        let tree = occurrences.len() > 1;
        let leaf = if tree && frag.seq >= 0 { occurrences.get(frag.seq as usize) } else { None };
        if tree && (leaf.is_none() || leaf.is_some_and(|l| l.cls != 22)) {
            skip(&mut skipped, "unlinked fragment");
            continue;
        }
        let bits = [norm(frag.look.r), norm(frag.look.g), norm(frag.look.b), norm(frag.look.transparency)];
        let key = match leaf {
            Some(_) => (0u8, frag.seq as i64, 0i64, bits),
            None => (1u8, frag.seq as i64, k as i64, bits),
        };
        let slot = match index.get(&key) {
            Some(&i) => i,
            None => {
                let parent = leaf.map(|l| &occurrences[l.parent]);
                let leaf_name = leaf.map(|l| l.name.to_string()).unwrap_or_default();
                let parent_name = parent.map(|p| p.name.to_string()).unwrap_or_default();
                let name_of = if !leaf_name.is_empty() {
                    leaf_name
                } else if !parent_name.is_empty() {
                    parent_name.clone()
                } else {
                    name.to_string()
                };
                let group = leaf.map(|l| l.group.to_string()).filter(|g| !g.is_empty());
                let tag = if parent_name.is_empty() { None } else { Some(parent_name) };
                let opacity = if frag.look.transparency > 0.0 { Some(1.0 - frag.look.transparency) } else { None };
                let psets = match leaf {
                    Some(l) if !l.tabs.is_empty() => Some(psets_of(&l.tabs)),
                    _ => None,
                };
                plans.push(PartPlan {
                    name: name_of,
                    color: [frag.look.r, frag.look.g, frag.look.b],
                    group,
                    tag,
                    opacity,
                    psets,
                    fragments: Vec::new(),
                    tris: 0,
                });
                index.insert(key, plans.len() - 1);
                plans.len() - 1
            }
        };
        plans[slot].fragments.push(k);
        plans[slot].tris += rec.tris;
    }

    // A part with no triangle has no faces, so it is not in the model (read.ts's retain).
    plans.retain(|p| p.tris > 0);
    let mm = unit.unwrap_or(1000.0);
    Ok(Built { plans, fragments, parsed, skipped, warnings, mm, stats })
}

/// The faces of one part: each fragment's record placed by its pose, its triangles in the order they are read (mirrored
/// placements reverse their winding), nine numbers a triangle.
fn part_faces(b: &Built, plan: &PartPlan) -> Vec<f64> {
    let mut faces: Vec<f64> = Vec::with_capacity(9 * plan.tris);
    let mut placed: Vec<f64> = Vec::new();
    for &k in &plan.fragments {
        let frag = &b.fragments[k];
        let Some(rec) = b.parsed[(frag.record as i64 - 1) as usize].as_ref() else {
            continue;
        };
        let place = Placer::new(&frag.pose);
        let flip = mirrors(&frag.pose);
        placed.clear();
        placed.resize(rec.vertices.len(), 0.0);
        for (i, v) in rec.vertices.chunks_exact(3).enumerate() {
            let p = place.apply(v[0] as f64, v[1] as f64, v[2] as f64);
            placed[3 * i..3 * i + 3].copy_from_slice(&p);
        }
        let t = &rec.corners;
        let mut i = 0;
        while i < t.len() {
            let a = t[i] as usize;
            let q = (if flip { t[i + 2] } else { t[i + 1] }) as usize;
            let r2 = (if flip { t[i + 1] } else { t[i + 2] }) as usize;
            for corner in [a, q, r2] {
                faces.extend_from_slice(&placed[3 * corner..3 * corner + 3]);
            }
            i += 3;
        }
    }
    faces
}


/// read.ts's readNwf: the model names a .nwf's scene set and path map hold, as stored, with doubled backslashes made single.
pub fn read_nwf(bytes: &[u8]) -> R<Vec<String>> {
    let Some(entries) = directory(bytes)? else {
        return Ok(Vec::new());
    };
    let mut names: Vec<String> = Vec::new();
    for e in &entries {
        if !(e.name.contains("LcOpNwfSceneSet") || e.name.contains("LcOpNwfPathMap")) {
            continue;
        }
        let (text, _) = segment_data(bytes, e)?;
        for path in nwf_paths(&text) {
            if !path.is_empty() && !names.contains(&path) {
                names.push(path);
            }
        }
    }
    Ok(names)
}

/// The matches of `[\x20-\x7e]+?\.(?:nwc|nwd|nwf)` (case-insensitive) in `text`, as read.ts's matchAll takes them, in one
/// pass: a run of printable bytes from its first byte to the first such extension that follows at least one of them.
fn nwf_paths(text: &[u8]) -> Vec<String> {
    let ext_at = |k: usize| -> bool {
        k + 3 <= text.len() && {
            let e = text[k..k + 3].to_ascii_lowercase();
            e == b"nwc" || e == b"nwd" || e == b"nwf"
        }
    };
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    let mut j = 0usize;
    while j < text.len() {
        let c = text[j];
        if !(0x20..=0x7e).contains(&c) {
            start = None;
            j += 1;
            continue;
        }
        let s = *start.get_or_insert(j);
        if j > s && c == b'.' && ext_at(j + 1) {
            out.push(unescape_nwf(&js::latin1(&text[s..j + 4])));
            start = None;
            j += 4;
            continue;
        }
        j += 1;
    }
    out
}

/// read.ts's readNwf clean-up: `\\` to `\`, then the leading spaces taken off.
fn unescape_nwf(m: &str) -> String {
    let bytes = m.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
            out.push('\\');
            i += 2;
        } else {
            out.push(bytes[i] as char);
            i += 1;
        }
    }
    out.trim_start_matches(' ').to_string()
}

/// read.ts's navisworksModel: a federation is refused with the models it names; anything else is parsed.
fn model(bytes: &[u8], name: &str) -> R<Built> {
    let header = bytes[..bytes.len().min(10)].starts_with(SECTION);
    let entries = if header { directory(bytes)? } else { None };
    let federation = match &entries {
        Some(e) => {
            seg_named(e, "LcOpNwdLogicalHierarchy").is_none()
                && seg_named(e, "LcOpNwdFragments").is_none()
                && e.iter().any(|x| x.name.contains("LcOpNwf"))
        }
        None => false,
    };
    let nwf = name.len() >= 4 && name.as_bytes()[name.len() - 4..].eq_ignore_ascii_case(b".nwf");
    if federation || nwf {
        let mut models: Vec<String> = Vec::new();
        for p in read_nwf(bytes)? {
            let last = p.rsplit(['\\', '/']).next().unwrap_or(&p).to_string();
            if !models.contains(&last) {
                models.push(last);
            }
        }
        return Err(if models.is_empty() {
            format!("{name} is a Navisworks federation (.nwf), which holds no geometry of its own: open the .nwc or .nwd files it names")
        } else {
            format!(
                "{name} is a Navisworks federation (.nwf): it holds no geometry of its own. Open the models it names: {}",
                models.join(", ")
            )
        });
    }
    parse(bytes, name)
}

// ---------------------------------------------------------------------------------------------------------------
// The values the module gives: plain objects and arrays in the TypeScript's key order.
// ---------------------------------------------------------------------------------------------------------------

fn opt_str(s: Option<String>) -> Value {
    match s {
        Some(s) => Value::Str(s),
        None => Value::Null,
    }
}

pub fn sections_value(bytes: &[u8]) -> Value {
    Value::Arr(
        sections(bytes)
            .into_iter()
            .map(|s| {
                Value::Obj(vec![
                    ("offset".into(), Value::Num(s.offset as f64)),
                    ("headerLength".into(), Value::Num(s.header_length as f64)),
                    ("tokens".into(), Value::Arr(s.tokens.into_iter().map(Value::Str).collect())),
                    ("encoding".into(), opt_str(s.encoding)),
                    ("marker".into(), opt_str(s.marker)),
                    ("navisworks".into(), s.navisworks.map(Value::Num).unwrap_or(Value::Null)),
                ])
            })
            .collect(),
    )
}

pub fn directory_value(bytes: &[u8]) -> R<Value> {
    Ok(match directory(bytes)? {
        None => Value::Null,
        Some(entries) => Value::Arr(
            entries
                .into_iter()
                .map(|e| {
                    Value::Obj(vec![
                        ("name".into(), Value::Str(e.name)),
                        ("flags".into(), Value::Num(e.flags as f64)),
                        ("offset".into(), Value::Num(e.offset)),
                        ("length".into(), Value::Num(e.length)),
                        ("a".into(), Value::Num(e.a as f64)),
                        ("b".into(), Value::Num(e.b as f64)),
                    ])
                })
                .collect(),
        ),
    })
}

/// The model's value written as the answer is made (value.rs's Writer): the same bytes to_bytes gives for the value, with
/// each part's faces made and dropped one part at a time.
fn write_model(w: &mut Writer, b: &Built) {
    w.obj(&["parts", "skipped", "warnings", "frame"]);
    w.arr(b.plans.len());
    for plan in &b.plans {
        let faces = part_faces(b, plan);
        write_part(w, plan, &faces);
    }
    let skipped: Vec<(rodeo_format::Key, Value)> = b.skipped.iter().map(|s| (s.kind.clone().into(), Value::Num(s.count))).collect();
    w.value(&Value::Obj(skipped));
    w.value(&Value::Arr(b.warnings.iter().cloned().map(Value::Str).collect()));
    w.value(&Value::Obj(vec![("mm".into(), Value::Num(b.mm)), ("yUp".into(), Value::Bool(false))]));
}

/// One part, in the key order read.ts gives: name, xyz, starts, color, then the optional fields it has.
fn write_part(w: &mut Writer, plan: &PartPlan, faces: &[f64]) {
    // each face is nine numbers, its three corners, so the faces' starts are 0, 9, 18, ... (flat xyz and starts)
    let starts: Vec<u32> = (0..=faces.len() / 9).map(|i| (9 * i) as u32).collect();
    let mut keys: Vec<&str> = vec!["name", "xyz", "starts", "color"];
    if plan.group.is_some() {
        keys.push("group");
    }
    if plan.tag.is_some() {
        keys.push("tag");
    }
    if plan.opacity.is_some() {
        keys.push("opacity");
    }
    if plan.psets.is_some() {
        keys.push("extras");
    }
    w.obj(&keys);
    w.str(&plan.name);
    w.f64s(faces);
    w.u32s(&starts);
    w.obj(&["r", "g", "b"]);
    w.num(plan.color[0]);
    w.num(plan.color[1]);
    w.num(plan.color[2]);
    if let Some(g) = &plan.group {
        w.str(g);
    }
    if let Some(t) = &plan.tag {
        w.str(t);
    }
    if let Some(op) = plan.opacity {
        w.num(op);
    }
    if let Some(sets) = &plan.psets {
        w.obj(&["ifc"]);
        w.obj(&["psets"]);
        let names: Vec<&str> = sets.iter().map(|(n, _)| n.as_str()).collect();
        w.obj(&names);
        for (_, props) in sets {
            w.arr(props.len());
            for p in props {
                w.obj(&["name", "kind", "value"]);
                w.str(&p.name);
                w.str(p.kind);
                match &p.value {
                    PVal::Num(n) => w.num(*n),
                    PVal::Text(s) => w.str(s),
                }
            }
        }
    }
}

fn stats_value(s: &Stats) -> Value {
    Value::Obj(vec![
        ("chunks".into(), Value::Num(s.chunks as f64)),
        ("fragments".into(), Value::Num(s.fragments as f64)),
        ("records".into(), Value::Num(s.records as f64)),
        ("recordsParsed".into(), Value::Num(s.records_parsed as f64)),
        ("primitives".into(), Value::Num(s.primitives)),
        ("triangles".into(), Value::Num(s.triangles)),
        ("fragmentMismatches".into(), Value::Num(s.fragment_mismatches)),
    ])
}

/// The bytes an answer of this model takes, to size its writer once: 72 a triangle, 4 a start, and the names and keys.
fn answer_room(b: &Built) -> usize {
    let tris: usize = b.plans.iter().map(|p| p.tris).sum();
    let names: usize = b.plans.iter().map(|p| p.name.len() + 256).sum();
    72 * tris + 4 * tris + names + 4096
}

pub fn parse_value(bytes: &[u8], name: &str) -> R<Value> {
    let b = parse(bytes, name)?;
    let mut w = Writer::with_capacity(answer_room(&b));
    w.obj(&["model", "stats"]);
    write_model(&mut w, &b);
    w.value(&stats_value(&b.stats));
    Ok(wasm::encoded(w.finish()))
}

pub fn read_nwf_value(bytes: &[u8]) -> R<Value> {
    Ok(Value::Arr(read_nwf(bytes)?.into_iter().map(Value::Str).collect()))
}

pub fn model_value(bytes: &[u8], name: &str) -> R<Value> {
    let b = model(bytes, name)?;
    let mut w = Writer::with_capacity(answer_room(&b));
    write_model(&mut w, &b);
    Ok(wasm::encoded(w.finish()))
}
