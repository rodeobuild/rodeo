//! mayaBinary.ts: Maya binary (.mb), an IFF-style chunk tree: a FOR4 group (32-bit sizes) or a FOR8 group (64-bit
//! sizes, Maya 2014 on) whose form is `Maya`. The header group HEAD holds the version, units and fileInfo; a CONN
//! group holds the connections; an SLCT group sets the attributes of a node that already exists; any other group is
//! a node, whose form is its type id (MAYA_TYPE_IDS), with CREA naming it and the attribute chunks giving its
//! attributes. Chunk and group sizes are big-endian, as the TypeScript's DataView reads them. Positions and sizes are
//! u64, which holds every whole number JavaScript's would here.

use crate::scene::{MayaValue, Scene, Text, Values};
use crate::type_ids::type_of;
use rodeo_format::js;
use std::borrow::Cow;

const DATAVIEW_OUTSIDE: &str = js::DATAVIEW_OUTSIDE;

fn is_group(tag: &[u8; 4]) -> bool {
    matches!(tag, b"FOR4" | b"FOR8" | b"LIS4" | b"LIS8")
}

/// One chunk or group inside a group: its tag, its data's start and size, whether it is a group, and where the next starts.
struct Child {
    tag: [u8; 4],
    d0: u64,
    size: u64,
    group: bool,
    next: u64,
}

pub struct Reader<'a> {
    b: &'a [u8],
    wide: bool,
    pub scene: Scene,
}

impl<'a> Reader<'a> {
    fn new(b: &'a [u8], wide: bool) -> Reader<'a> {
        let mut scene = Scene::new();
        scene.binary = true;
        Reader { b, wide, scene }
    }

    fn len(&self) -> u64 {
        self.b.len() as u64
    }

    /// Four bytes at `at` as a tag (a byte past the end reads as 0, as `fromCharCode(undefined)` does).
    fn tag(&self, at: u64) -> [u8; 4] {
        let mut t = [0u8; 4];
        for (k, slot) in t.iter_mut().enumerate() {
            *slot = self.b.get((at + k as u64) as usize).copied().unwrap_or(0);
        }
        t
    }

    /// `DataView.getUint32(at, false)`, or the RangeError's message past the end.
    fn be_u32(&self, at: u64) -> Result<u32, String> {
        if at + 4 > self.len() {
            return Err(DATAVIEW_OUTSIDE.into());
        }
        let i = at as usize;
        Ok(u32::from_be_bytes([self.b[i], self.b[i + 1], self.b[i + 2], self.b[i + 3]]))
    }

    /// A chunk's size, read at its place in the header (4 bytes after the tag, or 8 after a 4-byte pad in FOR8).
    fn size(&self, at: u64) -> Result<u64, String> {
        if self.wide {
            let hi = self.be_u32(at + 8)?;
            let lo = self.be_u32(at + 12)?;
            if hi != 0 {
                return Err("a Maya binary chunk is larger than 4 GB, which this reader does not read".into());
            }
            Ok(lo as u64)
        } else {
            Ok(self.be_u32(at + 4)? as u64)
        }
    }

    fn header_len(&self) -> u64 {
        if self.wide {
            16
        } else {
            8
        }
    }

    fn align(&self, n: u64) -> u64 {
        let a = if self.wide { 8 } else { 4 };
        n.div_ceil(a) * a
    }

    /// The next child between `pos` and `end`, or None when no whole chunk header fits there.
    fn child(&self, pos: u64, end: u64) -> Result<Option<Child>, String> {
        if pos + self.header_len() > end {
            return Ok(None);
        }
        let tag = self.tag(pos);
        let size = self.size(pos)?;
        let d0 = pos + self.header_len();
        if d0 + size > end {
            return Err(format!("the Maya binary chunk {} at {} runs past its group", js::latin1(&tag), pos));
        }
        let next = d0 + self.align(size);
        if next <= pos {
            return Err("the Maya binary chunk tree does not advance".into());
        }
        Ok(Some(Child { tag, d0, size, group: is_group(&tag), next }))
    }

    /// A NUL-terminated string from `at` (not past `end`), and the offset after its NUL.
    fn cstring(&self, at: u64, end: u64) -> (String, u64) {
        let (text, next) = self.cstr(at, end);
        (text.into_owned(), next)
    }

    /// `cstring`, borrowed from the file when its bytes are valid UTF-8 (TextDecoder's text for them, unless they
    /// begin with a byte order mark, which TextDecoder drops): no copy for a name the scene keeps as a `Text`.
    fn cstr(&self, at: u64, end: u64) -> (Cow<'a, str>, u64) {
        let b: &'a [u8] = self.b;
        let mut e = at;
        while e < end && (e as usize >= b.len() || b[e as usize] != 0) {
            e += 1;
        }
        let bytes: &'a [u8] = js::subarray(b, at as f64, e as f64);
        let text = match std::str::from_utf8(bytes) {
            Ok(s) if !bytes.starts_with(&[0xef, 0xbb, 0xbf]) => Cow::Borrowed(s),
            _ => Cow::Owned(js::decode_utf8(bytes)),
        };
        (text, end.min(e + 1))
    }

    fn be_f64(&self, at: u64) -> Result<f64, String> {
        if at + 8 > self.len() {
            return Err(DATAVIEW_OUTSIDE.into());
        }
        let i = at as usize;
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.b[i..i + 8]);
        Ok(f64::from_be_bytes(a))
    }

    fn be_f32(&self, at: u64) -> Result<f64, String> {
        Ok(f32::from_bits(self.be_u32(at)?) as f64)
    }

    /// The top-level children of the Maya group (groups by their form, chunks are not read).
    fn top_children(&mut self, start: u64, end: u64) -> Result<(), String> {
        let mut pos = start;
        while let Some(c) = self.child(pos, end)? {
            if c.group {
                if &c.tag == b"FOR4" || &c.tag == b"FOR8" {
                    self.group(c.d0, c.size)?;
                } else {
                    self.top_children(c.d0 + 4, c.d0 + c.size)?;
                }
            } else {
                self.scene.count_unread(&format!("top-level {} chunk", js::latin1(&c.tag)));
            }
            pos = c.next;
        }
        Ok(())
    }

    /// A top-level group: its form, and the reader for its children by form.
    fn group(&mut self, data0: u64, size: u64) -> Result<(), String> {
        let form = self.tag(data0);
        let start = data0 + 4;
        let end = data0 + size;
        match &form {
            b"Maya" => self.top_children(start, end),
            b"HEAD" => self.header(start, end),
            b"CONN" => self.connections(start, end),
            b"SLCT" => self.select_group(start, end),
            b"FREF" => {
                let mut pos = start;
                while let Some(c) = self.child(pos, end)? {
                    if &c.tag == b"FREF" || &c.tag == b"FRDI" {
                        let (text, _) = self.cstring(c.d0, c.d0 + c.size);
                        self.scene.references.push(text);
                    }
                    pos = c.next;
                }
                Ok(())
            }
            _ => self.node_group(&form, start, end),
        }
    }

    /// The HEAD group's chunks: VERS, LUNI, TUNI, AUNI, FINF and PLUG.
    fn header(&mut self, start: u64, end: u64) -> Result<(), String> {
        let mut pos = start;
        while let Some(c) = self.child(pos, end)? {
            let (d0, sz) = (c.d0, c.size);
            match &c.tag {
                b"VERS" => {
                    let (v, _) = self.cstring(d0, d0 + sz);
                    if self.scene.version.is_none() {
                        self.scene.version = Some(v);
                    }
                }
                b"LUNI" | b"TUNI" | b"AUNI" => {
                    let (v, _) = self.cstring(d0, d0 + sz);
                    let units = &mut self.scene.units;
                    let slot = match &c.tag {
                        b"LUNI" => &mut units.linear,
                        b"TUNI" => &mut units.time,
                        _ => &mut units.angle,
                    };
                    if slot.is_none() {
                        *slot = Some(v);
                    }
                }
                b"FINF" => {
                    let (k, next) = self.cstring(d0, d0 + sz);
                    let (v, _) = self.cstring(next, d0 + sz);
                    self.scene.file_info.push((k, v));
                }
                b"PLUG" => {
                    let (p, next) = self.cstring(d0, d0 + sz);
                    let (v, _) = self.cstring(next, d0 + sz);
                    self.scene.requires.push(format!("{p} {v}"));
                }
                b"UVER" | b"MADE" | b"CHNG" | b"ICON" | b"INFO" | b"OBJN" | b"INCL" => {}
                _ => self.scene.count_unread(&format!("header {} chunk", js::latin1(&c.tag))),
            }
            pos = c.next;
        }
        Ok(())
    }

    /// The CONN group's chunks: a flag byte, the source plug and the destination plug.
    fn connections(&mut self, start: u64, end: u64) -> Result<(), String> {
        let mut pos = start;
        while let Some(c) = self.child(pos, end)? {
            let e = c.d0 + c.size;
            let (src, next) = self.cstr(c.d0 + 1, e);
            let (dst, _) = self.cstr(next, e);
            if !src.is_empty() && !dst.is_empty() {
                self.scene.connections.push((Text::new(&src), Text::new(&dst)));
            } else {
                self.scene.count_unread(&format!("connection {} chunk", js::latin1(&c.tag)));
            }
            pos = c.next;
        }
        Ok(())
    }

    /// An SLCT group: its SLCT chunk names the node, and the attributes after it set that node.
    fn select_group(&mut self, start: u64, end: u64) -> Result<(), String> {
        let mut cur: Option<usize> = None;
        let mut pos = start;
        while let Some(c) = self.child(pos, end)? {
            if &c.tag == b"SLCT" {
                let raw = js::decode_utf8(js::subarray(self.b, c.d0 as f64, (c.d0 + c.size) as f64));
                let name = raw.trim_end_matches('\0');
                cur = Some(self.scene.node_named(name, "unknown"));
            } else if let Some(node) = cur {
                if &c.tag != b"FLGS" {
                    self.attribute(node, &c.tag, c.d0, c.size)?;
                }
            }
            pos = c.next;
        }
        Ok(())
    }

    /// A node group: CREA names it, its attribute chunks set its attributes.
    fn node_group(&mut self, form: &[u8; 4], start: u64, end: u64) -> Result<(), String> {
        let unknown: String;
        let type_: &str = match type_of(form) {
            Some(t) => t,
            None => {
                let f = js::latin1(form);
                unknown = if matches!(form, b"Maya" | b"HEAD" | b"CONN" | b"CONS" | b"SLCT" | b"FREF" | b"FRDI") { f } else { format!("unknown:{f}") };
                &unknown
            }
        };
        let mut cur: Option<usize> = None;
        let mut pos = start;
        while let Some(c) = self.child(pos, end)? {
            pos = c.next;
            if c.group {
                self.scene.count_unread(&format!("group inside a {type_} node"));
                continue;
            }
            if &c.tag == b"CREA" {
                // a flag byte, the node's name, and its parent's name when it has one
                let (name, next) = self.cstr(c.d0 + 1, c.d0 + c.size);
                let (parent, _) = self.cstr(next, c.d0 + c.size);
                if name.is_empty() {
                    continue;
                }
                cur = Some(self.scene.create_node_at(&name, type_, Some(&parent)));
                continue;
            }
            if matches!(&c.tag, b"SLCT" | b"ATTR" | b"FLGS") {
                continue;
            }
            if let Some(node) = cur {
                self.attribute(node, &c.tag, c.d0, c.size)?;
            } else {
                self.scene.count_unread(&format!("{} chunk before a {type_} node's name", js::latin1(&c.tag)));
            }
        }
        Ok(())
    }

    /// One attribute chunk: its name, a flag byte, then values of the chunk's type.
    fn attribute(&mut self, node: usize, tag: &[u8; 4], d0: u64, sz: u64) -> Result<(), String> {
        let end = d0 + sz;
        let (name, next) = self.cstr(d0, end);
        if name.is_empty() {
            return Ok(());
        }
        let values_at = next + 1;
        let mut values = Values::new();
        match tag {
            b"DBLE" | b"DBL2" | b"DBL3" | b"CMPD" => {
                let mut o = values_at;
                while o + 8 <= end {
                    values.push(MayaValue::Num(self.be_f64(o)?));
                    o += 8;
                }
            }
            b"FLT2" | b"FLT3" => {
                let limit = end.max(values_at);
                let mut o = values_at;
                while o + 4 <= limit {
                    values.push(MayaValue::Num(self.be_f32(o)?));
                    o += 4;
                }
            }
            b"STR " => {
                let (text, _) = self.cstr(values_at, end);
                values.push(MayaValue::Str(Text::new(&text)));
            }
            _ => {
                self.scene.count_unread(&format!("attribute chunk {}", js::latin1(tag)));
                return Ok(());
            }
        }
        self.scene.add_attr(node, &name, values);
        Ok(())
    }

}

/// Whether the bytes begin a Maya binary file (a FOR4 or FOR8 group).
pub fn is_maya_binary(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && (&bytes[..4] == b"FOR4" || &bytes[..4] == b"FOR8")
}

/// parseMayaBinary: the scene a Maya binary file holds. Refuses bytes that are not a Maya group, and a group that
/// runs past the file.
pub fn parse_maya_binary(bytes: &[u8]) -> Result<Scene, String> {
    if !is_maya_binary(bytes) {
        return Err("this is not a Maya binary file: it does not begin with a FOR4 or FOR8 group".into());
    }
    let wide = &bytes[..4] == b"FOR8";
    let mut r = Reader::new(bytes, wide);
    let size = r.size(0)?;
    let head = r.header_len();
    if head + size > r.len() {
        return Err("the Maya binary file is cut short: its top group runs past the end".into());
    }
    if &r.tag(head) != b"Maya" {
        return Err("this FOR group is not a Maya scene (its form is not Maya)".into());
    }
    r.group(head, size)?;
    if r.scene.version.is_none() && r.scene.nodes.is_empty() {
        return Err("the Maya binary file has no header and no nodes".into());
    }
    Ok(r.scene)
}
