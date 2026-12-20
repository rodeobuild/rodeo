//! ../../src/cfb.ts in Rust: isCompoundFile and readCompoundFile, step for step: the header's sector tables (the DIFAT
//! chain too), the FAT, the directory, the mini stream and its FAT, and the tree of storages and streams walked
//! left, right, then child, so the paths come in the TypeScript's Map order. A stream is read only when asked for.
//!
//! Operations (op 500 + these): 0 isCompoundFile(bytes) → boolean; 1 readCompoundFile(bytes) → [[name, bytes]...] in the
//! Map's order, a stream that fails to read as [name, null, message]; a damaged table is the error.

use rodeo_format::js::{dataview_u16 as get_u16, dataview_u32 as get_u32, string_from_utf16 as js_string, subarray};
use rodeo_format::Value;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

const SIGNATURE: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END: u64 = 0xfffffffe;
const NONE: u64 = 0xffffffff;
const CUT: &str = "the compound file is cut short or damaged";
const CHAIN_DAMAGED: &str = "a stream's chain in the compound file is damaged";

/// True when `bytes` start as a compound file does.
pub fn is_compound_file(bytes: &[u8]) -> bool {
    bytes.len() >= 512 && bytes[..8] == SIGNATURE
}

/// The sector size, and how many whole-or-partial sectors the file has.
#[derive(Clone, Copy)]
struct Layout {
    size: f64,
    sectors: f64,
}

impl Layout {
    /// The file offset of sector `n`; Err when the file doesn't have it.
    fn at(&self, n: u64) -> Result<f64, String> {
        if (n as f64) >= self.sectors {
            return Err(CUT.into());
        }
        Ok((n as f64 + 1.0) * self.size)
    }
}

/// The sectors of the chain from `start` through `table` (a FAT or mini FAT).
fn chain(start: u64, table: &[u32]) -> Result<Vec<u64>, String> {
    let mut out: Vec<u64> = Vec::new();
    let mut n = start;
    while n != END && n != NONE {
        if n >= table.len() as u64 || out.len() > table.len() {
            return Err(CHAIN_DAMAGED.into());
        }
        out.push(n);
        n = table[n as usize] as u64;
    }
    Ok(out)
}

/// One directory entry: a storage (1), a stream (2) or the root (5).
#[derive(Clone)]
struct DirEntry {
    name: Vec<u16>,
    ty: u8,
    left: u64,
    right: u64,
    child: u64,
    start: u64,
    size: f64,
}

fn dir_entry(dir: &[u8], i: u64) -> Result<DirEntry, String> {
    let at = i as f64 * 128.0;
    let name_bytes = (get_u16(dir, at + 64.0)? as f64).min(64.0) - 2.0;
    let name_bytes = name_bytes.max(0.0);
    let mut name: Vec<u16> = Vec::new();
    let mut k = 0.0f64;
    while k < name_bytes {
        name.push(get_u16(dir, at + k)?);
        k += 2.0;
    }
    let ty = dir.get(at as usize + 0x42).copied().unwrap_or(0xff);
    Ok(DirEntry {
        name,
        ty,
        left: get_u32(dir, at + 0x44 as f64)? as u64,
        right: get_u32(dir, at + 0x48 as f64)? as u64,
        child: get_u32(dir, at + 0x4c as f64)? as u64,
        start: get_u32(dir, at + 0x74 as f64)? as u64,
        // version 3 files may leave junk in the high half
        size: get_u32(dir, at + 0x78 as f64)? as f64,
    })
}

/// A stream's place: its first sector, its size, and whether it lives in the mini stream (smaller than the cutoff).
#[derive(Clone, Copy)]
struct Stream {
    start: u64,
    size: f64,
    mini: bool,
}

/// A compound file's streams, by path, read as asked for.
pub struct Compound<'a> {
    bytes: &'a [u8],
    layout: Layout,
    mini_size: f64,
    fat: Vec<u32>,
    mini_fat: Vec<u32>,
    root_start: u64,
    root_size: f64,
    mini: RefCell<Option<Vec<u8>>>,
    streams: Vec<(Vec<u16>, Stream)>,
}

enum Frame {
    Visit(u64, Vec<u16>),
    Finish(DirEntry, Vec<u16>),
}

/// A compound file's streams. Err when it isn't one or its tables are damaged; a stream whose chain is damaged fails
/// when read.
pub fn read_compound_file(bytes: &[u8]) -> Result<Compound<'_>, String> {
    if !is_compound_file(bytes) {
        return Err("this isn't a compound file".into());
    }
    let shift = get_u16(bytes, 0x1e as f64)?;
    let mini_shift = get_u16(bytes, 0x20 as f64)?;
    if shift != 9 && shift != 12 {
        return Err("the compound file's sector size isn't one known".into());
    }
    let size = (1u64 << shift) as f64;
    // JavaScript's `1 << miniShift`: a 32-bit shift by the count's low five bits
    let mini_size = 1i32.wrapping_shl(mini_shift as u32) as f64;
    let cutoff = get_u32(bytes, 0x38 as f64)? as f64;
    let sectors = ((bytes.len() as f64 - size) / size).ceil();
    let layout = Layout { size, sectors };
    let per = (size as usize) / 4;

    // the FAT's own sectors: 109 in the header, the rest down the DIFAT chain
    let mut fat_sectors: Vec<u64> = Vec::new();
    for i in 0..109 {
        let n = get_u32(bytes, 0x4c as f64 + i as f64 * 4.0)? as u64;
        if n != NONE {
            fat_sectors.push(n);
        }
    }
    let mut seen: HashSet<u64> = HashSet::new();
    let mut d = get_u32(bytes, 0x44 as f64)? as u64;
    while d != END && d != NONE {
        if !seen.insert(d) {
            return Err("the compound file's tables loop".into());
        }
        for i in 0..per - 1 {
            let n = get_u32(bytes, layout.at(d)? + i as f64 * 4.0)? as u64;
            if n != NONE {
                fat_sectors.push(n);
            }
        }
        d = get_u32(bytes, layout.at(d)? + size - 4.0)? as u64;
    }
    let mut fat = vec![0u32; fat_sectors.len() * per];
    for (i, &n) in fat_sectors.iter().enumerate() {
        let at = layout.at(n)?;
        for j in 0..per {
            fat[i * per + j] = get_u32(bytes, at + j as f64 * 4.0)?;
        }
    }

    // the directory: its chain's sectors, joined
    let dir_chain = chain(get_u32(bytes, 0x30 as f64)? as u64, &fat)?;
    let mut dir = vec![0u8; dir_chain.len() * size as usize];
    for (i, &n) in dir_chain.iter().enumerate() {
        let from = layout.at(n)?;
        let part = subarray(bytes, from, from + size);
        dir[i * size as usize..i * size as usize + part.len()].copy_from_slice(part);
    }
    let count = (dir.len() / 128) as f64;
    let root = dir_entry(&dir, 0)?;
    if root.ty != 5 {
        return Err("the compound file's directory is damaged".into());
    }

    // the mini FAT, read now (its chain is followed before any stream is asked for)
    let mini_start = get_u32(bytes, 0x3c as f64)? as u64;
    let mini_fat: Vec<u32> = if mini_start == END || mini_start == NONE {
        Vec::new()
    } else {
        let sectors_of = chain(mini_start, &fat)?;
        let mut out = vec![0u32; sectors_of.len() * per];
        for (i, &n) in sectors_of.iter().enumerate() {
            for j in 0..per {
                out[i * per + j] = get_u32(bytes, layout.at(n)? + j as f64 * 4.0)?;
            }
        }
        out
    };

    // the tree, walked left, right, then child (as walk does): a stack keeps the same order without recursion
    let mut streams: Vec<(Vec<u16>, Stream)> = Vec::new();
    let mut index: HashMap<Vec<u16>, usize> = HashMap::new();
    let mut visited: HashSet<u64> = HashSet::new();
    let mut stack: Vec<Frame> = vec![Frame::Visit(root.child, Vec::new())];
    while let Some(frame) = stack.pop() {
        match frame {
            Frame::Visit(i, prefix) => {
                if i == NONE || (i as f64) >= count || visited.contains(&i) {
                    continue;
                }
                visited.insert(i);
                let e = dir_entry(&dir, i)?;
                stack.push(Frame::Finish(e.clone(), prefix.clone()));
                stack.push(Frame::Visit(e.right, prefix.clone()));
                stack.push(Frame::Visit(e.left, prefix));
            }
            Frame::Finish(e, prefix) => {
                let mut path = prefix;
                path.extend_from_slice(&e.name);
                if e.ty == 1 {
                    let mut child_prefix = path;
                    child_prefix.push('/' as u16);
                    stack.push(Frame::Visit(e.child, child_prefix));
                } else if e.ty == 2 {
                    let stream = Stream { start: e.start, size: e.size, mini: e.size < cutoff };
                    match index.get(&path) {
                        Some(&k) => streams[k].1 = stream,
                        None => {
                            index.insert(path.clone(), streams.len());
                            streams.push((path, stream));
                        }
                    }
                }
            }
        }
    }

    Ok(Compound {
        bytes,
        layout,
        mini_size,
        fat,
        mini_fat,
        root_start: root.start,
        root_size: root.size,
        mini: RefCell::new(None),
        streams,
    })
}

impl<'a> Compound<'a> {
    /// How many streams there are.
    pub fn len(&self) -> usize {
        self.streams.len()
    }

    pub fn is_empty(&self) -> bool {
        self.streams.is_empty()
    }

    /// The path of the stream at `i` (its UTF-16 units, which may hold a lone surrogate).
    pub fn name_units(&self, i: usize) -> &[u16] {
        &self.streams[i].0
    }

    /// The path of the stream at `i`, lossy where a name has a lone surrogate.
    pub fn name(&self, i: usize) -> String {
        String::from_utf16_lossy(&self.streams[i].0)
    }

    /// The paths of all streams, in the Map's order (lossy, see `name`).
    pub fn names(&self) -> Vec<String> {
        (0..self.len()).map(|i| self.name(i)).collect()
    }

    /// The bytes of the stream at `i`.
    pub fn read_at(&self, i: usize) -> Result<Vec<u8>, String> {
        let s = self.streams[i].1;
        if s.mini {
            self.read_mini(s.start, s.size)
        } else {
            self.read_chain(s.start, s.size)
        }
    }

    /// The bytes of the stream called `name` (lossy match on the path). Err when there is none, or it can't be read.
    pub fn read(&self, name: &str) -> Result<Vec<u8>, String> {
        match (0..self.len()).find(|&i| self.name(i) == name) {
            Some(i) => self.read_at(i),
            None => Err(format!("no stream named {name}")),
        }
    }

    fn read_chain(&self, start: u64, length: f64) -> Result<Vec<u8>, String> {
        let chain = chain(start, &self.fat)?;
        let mut out: Vec<u8> = Vec::new();
        let mut at = 0.0f64;
        for n in chain {
            if at >= length {
                break;
            }
            let from = self.layout.at(n)?;
            let part = subarray(self.bytes, from, (from + self.layout.size).min(from + length - at));
            out.extend_from_slice(part);
            at += part.len() as f64;
        }
        if at < length {
            return Err("a stream in the compound file is cut short".into());
        }
        Ok(out)
    }

    fn read_mini(&self, start: u64, length: f64) -> Result<Vec<u8>, String> {
        if self.mini.borrow().is_none() {
            let whole = self.read_chain(self.root_start, self.root_size)?;
            *self.mini.borrow_mut() = Some(whole);
        }
        let mini_ref = self.mini.borrow();
        let mini: &[u8] = mini_ref.as_deref().unwrap_or(&[]);
        let chain = chain(start, &self.mini_fat)?;
        let mut out: Vec<u8> = Vec::new();
        let mut at = 0.0f64;
        for n in chain {
            if at >= length {
                break;
            }
            let from = n as f64 * self.mini_size;
            let part = subarray(mini, from, (from + self.mini_size).min(from + length - at));
            out.extend_from_slice(part);
            at += part.len() as f64;
        }
        if at < length {
            return Err("a small stream in the compound file is cut short".into());
        }
        Ok(out)
    }
}

/// The module's operations, for @rodeo.build/codecs' index.ts (op 0 and 1 listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(Value::Bool(is_compound_file(input.at(0).as_bytes().expect("bytes")))),
        1 => {
            let c = read_compound_file(input.at(0).as_bytes().expect("bytes"))?;
            let mut out = Vec::with_capacity(c.len());
            for i in 0..c.len() {
                let name = js_string(c.name_units(i));
                let pair = match c.read_at(i) {
                    Ok(bytes) => vec![name, Value::Bytes(bytes)],
                    Err(message) => vec![name, Value::Null, Value::Str(message)],
                };
                out.push(Value::Arr(pair));
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {}", 500 + op)),
    }
}
