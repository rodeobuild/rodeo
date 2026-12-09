//! ../../src/unzip.ts in Rust: unzip, a ZIP archive's files, step for step: the end record and the central directory
//! (ZIP64 too), with each file read only when asked for, as the TypeScript's thunks are. Names are UTF-8 (TextDecoder,
//! a leading byte order mark dropped); a repeated name keeps its first place and its last entry, as a Map does.
//!
//! Library: `unzip(bytes)` gives a `Zip` (its errors are the ones the TypeScript throws building the Map), and
//! `Zip::read` / `Zip::read_at` give a file's bytes (their errors are the ones a thunk throws).
//!
//! Operations (op 300 + these): 0 unzip(bytes) → [[name, bytes]...] in the Map's order; a file that fails to read is
//! [name, null, message]; a directory that fails is the error.

use crate::flate::inflate;
use rodeo_format::js::{dataview_u16 as get_u16, dataview_u32 as get_u32, dataview_u64 as get_u64, subarray};
use rodeo_format::{js, Value};
use std::collections::HashMap;

const NO_32: f64 = 4294967295.0;

/// One file of the archive: where its local header is, and its sizes, as the central directory gave them.
#[derive(Clone)]
struct Entry {
    name: String,
    method: u16,
    size: f64,
    local: f64,
}

/// An archive's files, by name, in the order the directory lists them.
pub struct Zip<'a> {
    bytes: &'a [u8],
    entries: Vec<Entry>,
}

/// The files of a zip archive. Throws (Err) when it isn't one or its directory is damaged.
pub fn unzip(bytes: &[u8]) -> Result<Zip<'_>, String> {
    let len = bytes.len() as f64;
    let mut end = -1.0f64;
    let mut p = len - 22.0;
    let lowest = (len - 22.0 - 0xffff as f64).max(0.0);
    while p >= lowest {
        if get_u32(bytes, p)? == 0x06054b50 {
            end = p;
            break;
        }
        p -= 1.0;
    }
    if end < 0.0 {
        return Err("this isn't a zip archive".into());
    }
    let mut count = get_u16(bytes, end + 10.0)? as f64;
    let mut at = get_u32(bytes, end + 16.0)? as f64;
    // ZIP64: a locator just before the end record points at a ZIP64 end record, which holds the true entry count and
    // directory offset (the 16- and 32-bit fields then read 0xFFFF and 0xFFFFFFFF)
    if end >= 20.0 && get_u32(bytes, end - 20.0)? == 0x07064b50 {
        let z = get_u64(bytes, end - 12.0)? as f64;
        if z + 56.0 <= len && get_u32(bytes, z)? == 0x06064b50 {
            count = get_u64(bytes, z + 32.0)? as f64;
            at = get_u64(bytes, z + 48.0)? as f64;
        }
    }
    let mut entries: Vec<Entry> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut i = 0.0f64;
    while i < count {
        if at + 46.0 > len || get_u32(bytes, at)? != 0x02014b50 {
            return Err("the zip archive's directory is damaged".into());
        }
        let method = get_u16(bytes, at + 10.0)?;
        let mut size = get_u32(bytes, at + 20.0)? as f64;
        let uncompressed = get_u32(bytes, at + 24.0)? as f64;
        let name_length = get_u16(bytes, at + 28.0)? as f64;
        let extra = get_u16(bytes, at + 30.0)? as f64;
        let comment = get_u16(bytes, at + 32.0)? as f64;
        let mut local = get_u32(bytes, at + 42.0)? as f64;
        let name = js::decode_utf8(subarray(bytes, at + 46.0, at + 46.0 + name_length));
        // a ZIP64 entry's 32-bit fields read 0xFFFFFFFF, and their true values come in its extra field (id 0x0001),
        // in the order uncompressed size, compressed size, offset, each only if it is 0xFFFFFFFF
        if uncompressed == NO_32 || size == NO_32 || local == NO_32 {
            let stop = at + 46.0 + name_length + extra;
            let mut p = at + 46.0 + name_length;
            while p + 4.0 <= stop {
                let id = get_u16(bytes, p)?;
                let length = get_u16(bytes, p + 2.0)? as f64;
                if id == 1 {
                    let mut q = p + 4.0;
                    if uncompressed == NO_32 {
                        q += 8.0;
                    }
                    if size == NO_32 {
                        size = get_u64(bytes, q)? as f64;
                        q += 8.0;
                    }
                    if local == NO_32 {
                        local = get_u64(bytes, q)? as f64;
                    }
                }
                p += 4.0 + length;
            }
        }
        at += 46.0 + name_length + extra + comment;
        let entry = Entry { name: name.clone(), method, size, local };
        match index.get(&name) {
            Some(&k) => entries[k] = entry,
            None => {
                index.insert(name, entries.len());
                entries.push(entry);
            }
        }
        i += 1.0;
    }
    Ok(Zip { bytes, entries })
}

impl<'a> Zip<'a> {
    /// How many files there are.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// The file names, in the Map's order.
    pub fn names(&self) -> Vec<&str> {
        self.entries.iter().map(|e| e.name.as_str()).collect()
    }

    /// The bytes of the file at `i` (in `names()`'s order), inflated when it is deflated.
    pub fn read_at(&self, i: usize) -> Result<Vec<u8>, String> {
        self.read_entry(&self.entries[i])
    }

    /// The bytes of the file called `name`. Err when there is no such file, or the file can't be read.
    pub fn read(&self, name: &str) -> Result<Vec<u8>, String> {
        match self.entries.iter().find(|e| e.name == name) {
            Some(e) => self.read_entry(e),
            None => Err(format!("no file named {name}")),
        }
    }

    fn read_entry(&self, e: &Entry) -> Result<Vec<u8>, String> {
        let b = self.bytes;
        // the local header's name and extra lengths place the data
        let start = e.local + 30.0 + get_u16(b, e.local + 26.0)? as f64 + get_u16(b, e.local + 28.0)? as f64;
        let data = subarray(b, start, start + e.size);
        if e.method == 0 {
            return Ok(data.to_vec());
        }
        if e.method != 8 {
            return Err(format!("the archive holds {} compressed in a way that can't be read", e.name));
        }
        // a zlib header before the raw deflate (inflate doesn't check the trailing checksum)
        let mut z = Vec::with_capacity(data.len() + 2);
        z.extend_from_slice(&[0x78, 0x9c]);
        z.extend_from_slice(data);
        inflate(&z)
    }
}

/// The module's operations, for @rodeo.build/codecs' index.ts (op 0 listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let zip = unzip(input.at(0).as_bytes().expect("bytes"))?;
            let mut out = Vec::with_capacity(zip.len());
            for (i, name) in zip.names().into_iter().enumerate() {
                let pair = match zip.read_at(i) {
                    Ok(bytes) => vec![Value::Str(name.to_string()), Value::Bytes(bytes)],
                    Err(message) => vec![Value::Str(name.to_string()), Value::Null, Value::Str(message)],
                };
                out.push(Value::Arr(pair));
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {}", 300 + op)),
    }
}
