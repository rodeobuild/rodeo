//! model.ts's record tree and its helpers (slice 11a), ported step for step. A Rec's parent and children are read here
//! from a `Tree`: the records' bytes in stream order, each record's holder (an earlier index, or none for a top-level
//! record) and the holder's children in stream order, which is what buildTree gives (records.ts). The probes build a
//! Tree from their input; a held drawing builds one of its own (model_probe.rs).
//!
//! `geo` gives the geometry.rs Rec a function reads, with children and parents to the depth asked for, so the
//! geometry readers (decodeShape, the viewport predicates) run on it as they run on the TypeScript Rec.
//!
//! Functions here: auxCount, objectChildren, objectWalk, subtreeEnd, readStr, fitStr, layerTexts (its reads), turnOf,
//! insertionOf, kindOf, and the Tree itself.

use rodeo_format::js;

use crate::affine::apply_affine;
use crate::dview;
use crate::encode::{read_instance_matrix, read_plugin_matrix};
use crate::geometry::Rec;
use crate::types::{Affine, Pt};

pub type R<T> = Result<T, String>;

/// A record's type byte: Rec.type is data[0x19].
pub const TYPE_AT: usize = 0x19;
/// The owner's two halves (Rec.ownerLo, ownerHi) and the record's length check: buildTree reads them, so a record
/// shorter than 0x2e never reaches a tree.
pub const OWNER_AT: usize = 0x26;
pub const MIN_RECORD: usize = 0x2e;
/// the plug-in object (86) and the aux record (76)
pub const PLUGIN: u32 = 86;
pub const AUX: u32 = 76;
/// the record types that are drawn or hold drawn children (DRAWN in model.ts)
const DRAWN: [u32; 10] = [2, 3, 5, 6, 10, 11, 14, 15, 21, 86];
/// the solid types (SOLIDS in model.ts)
pub const SOLIDS: [u32; 7] = [24, 25, 34, 38, 40, 84, 113];
const GROUP: u32 = 11;

/// Each record's holder and each record's children in stream order, as buildTree hangs them (records.ts). The children
/// are one flat list with each record's run in it (`start` has one more entry than there are records), so a drawing of
/// many records holds two lists, not a list for each record.
#[derive(PartialEq, Debug)]
pub struct Links {
    /// each record's holder, -1 for a top-level one (as the held drawing's holders are kept, so a copy is one copy)
    pub parent: Vec<i32>,
    start: Vec<usize>,
    flat: Vec<usize>,
}

impl Links {
    /// From each record's holder (`parents[i]`, -1 for a top-level record). A holder must be an earlier record
    /// (buildTree's holders always are).
    pub fn new(parents: &[i32]) -> R<Links> {
        let n = parents.len();
        let mut parent = Vec::with_capacity(n);
        // each record's count of children, then where its run starts (no count or fill array of their own: a pass over
        // 147,423 records each, 2026-12-18)
        let mut start = vec![0usize; n + 1];
        for (i, &p) in parents.iter().enumerate() {
            if p < 0 {
                parent.push(-1);
                continue;
            }
            let p = p as usize;
            if p >= i {
                return Err("a holder that is not an earlier record".to_string());
            }
            parent.push(p as i32);
            start[p] += 1;
        }
        // each record's run starts where the one before it ends
        let mut at = 0usize;
        for s in start.iter_mut() {
            let c = *s;
            *s = at;
            at += c;
        }
        // the children fill their runs in record order, each run's start moving to its end; then every start is the
        // end of the run before it, so the starts move up one place
        let mut flat = vec![0usize; at];
        for (i, &p) in parent.iter().enumerate() {
            if p >= 0 {
                let p = p as usize;
                flat[start[p]] = i;
                start[p] += 1;
            }
        }
        start.copy_within(0..n, 1);
        start[0] = 0;
        Ok(Links { parent, start, flat })
    }

    /// The children of record `i`, in stream order.
    pub fn kids(&self, i: usize) -> &[usize] {
        &self.flat[self.start[i]..self.start[i + 1]]
    }

    /// Links::new(parents) after an edit spliced records in and out (`runs`: start, taken out, put in, each start where
    /// the records were before any splice), from these Links in one pass in record order: each record the edit left
    /// keeps its children that it left, moved, with the records put in under it; a record put in where one was taken
    /// out (the same splice, the same place in it) holds that one's children the edit left. `parents` are the new
    /// records' holders, each record the edit left holding where it held before (moved, or at its holder's place in
    /// the splice), as held_doc.rs's shift_doc finds before it asks.
    pub fn shifted(&self, runs: &[(usize, usize, usize)], parents: &[i32]) -> R<Links> {
        let n = parents.len();
        let n_old = self.parent.len();
        // per splice: old start, old end, the shift after it, and where its records put in start
        let mut bounds: Vec<(usize, usize, isize, usize)> = Vec::with_capacity(runs.len());
        let mut acc = 0isize;
        for &(s, d, a) in runs {
            let at = (s as isize + acc) as usize;
            acc += a as isize - d as isize;
            bounds.push((s, s + d, acc, at));
        }
        // an old record's new place, None when the edit took it out (past the last splice, by the edit's net count)
        let (last_end, net) = bounds.last().map_or((0, 0), |b| (b.1, b.2));
        let moved = |c: usize| -> Option<usize> {
            if c >= last_end {
                return Some((c as isize + net) as usize);
            }
            let r = bounds.partition_point(|b| b.0 <= c);
            if r == 0 {
                return Some(c);
            }
            let (_, end, shift, _) = bounds[r - 1];
            if c < end { None } else { Some((c as isize + shift) as usize) }
        };
        // the records put in, by their holder (holder, record), in their new places
        let mut put: Vec<(usize, usize)> = Vec::new();
        for &(s, d, a) in runs {
            let at = bounds.iter().find(|b| b.0 == s && b.1 == s + d).map_or(0, |b| b.3);
            for j in at..at + a {
                if parents[j] >= 0 {
                    put.push((parents[j] as usize, j));
                }
            }
        }
        put.sort_unstable();
        let mut start: Vec<usize> = Vec::with_capacity(n + 1);
        let mut flat: Vec<usize> = Vec::with_capacity(self.flat.len() + put.len());
        let mut q = 0usize;
        // the children of new record j: old record `old`'s that the edit left, moved (each below `seg_end` in the same
        // stretch of records the edit left, moved by `shift`), with the records put in under j
        let mut group = |old: Option<usize>, j: usize, seg_end: usize, shift: isize, start: &mut Vec<usize>, flat: &mut Vec<usize>| {
            start.push(flat.len());
            if q < put.len() && put[q].0 == j {
                let from = q;
                while q < put.len() && put[q].0 == j {
                    q += 1;
                }
                let mut extra = put[from..q].iter().map(|t| t.1).peekable();
                if let Some(o) = old {
                    for &c in self.kids(o) {
                        let c = if c < seg_end {
                            (c as isize + shift) as usize
                        } else {
                            match moved(c) {
                                Some(m) => m,
                                None => continue,
                            }
                        };
                        while let Some(&x) = extra.peek() {
                            if x >= c {
                                break;
                            }
                            flat.push(x);
                            extra.next();
                        }
                        flat.push(c);
                    }
                }
                flat.extend(extra);
            } else if let Some(o) = old {
                for &c in self.kids(o) {
                    if c < seg_end {
                        flat.push((c as isize + shift) as usize);
                    } else if let Some(c) = moved(c) {
                        flat.push(c);
                    }
                }
            }
        };
        // the old records whose children change in number: those holding a record taken out (the others' children are
        // their old ones moved, so between these and the holders of records put in, whole stretches move as one)
        let mut losing: Vec<usize> = runs.iter().flat_map(|&(s, d, _)| self.parent[s..s + d].iter().filter(|&&p| p >= 0).map(|&p| p as usize)).collect();
        losing.sort_unstable();
        losing.dedup();
        let mut li = 0usize;
        // a stretch of old records [x, y) the edit left, none of them losing children or gaining any: their runs of
        // children, moved (each below `seg_end` by `shift`)
        let bulk = |x: usize, y: usize, seg_end: usize, shift: isize, start: &mut Vec<usize>, flat: &mut Vec<usize>| -> bool {
            let base = flat.len() as isize - self.start[x] as isize;
            start.extend(self.start[x..y].iter().map(|&v| (v as isize + base) as usize));
            for &c in &self.flat[self.start[x]..self.start[y]] {
                if c < seg_end {
                    flat.push((c as isize + shift) as usize);
                } else {
                    match moved(c) {
                        Some(m) => flat.push(m),
                        None => return false,
                    }
                }
            }
            true
        };
        let mut prev = 0usize;
        let mut shift = 0isize;
        let segment = |a: usize, b: usize, seg_end: usize, shift: isize, li: &mut usize, start: &mut Vec<usize>, flat: &mut Vec<usize>, group: &mut dyn FnMut(Option<usize>, usize, usize, isize, &mut Vec<usize>, &mut Vec<usize>), q_at: &dyn Fn() -> Option<usize>| -> bool {
            let mut o = a;
            while o < b {
                while *li < losing.len() && losing[*li] < o {
                    *li += 1;
                }
                let next_losing = losing.get(*li).copied().unwrap_or(usize::MAX);
                let next_put = q_at().map_or(usize::MAX, |j| (j as isize - shift).max(o as isize) as usize);
                let next = next_losing.min(next_put).min(b);
                if next > o {
                    if !bulk(o, next, seg_end, shift, start, flat) {
                        return false;
                    }
                    o = next;
                }
                if o < b {
                    group(Some(o), (o as isize + shift) as usize, seg_end, shift, start, flat);
                    o += 1;
                }
            }
            true
        };
        let put_holders: Vec<usize> = put.iter().map(|t| t.0).collect();
        let q_cell = std::cell::Cell::new(0usize);
        let mut group_counted = |old: Option<usize>, j: usize, seg_end: usize, shift: isize, start: &mut Vec<usize>, flat: &mut Vec<usize>| {
            group(old, j, seg_end, shift, start, flat);
            let mut k = q_cell.get();
            while k < put_holders.len() && put_holders[k] <= j {
                k += 1;
            }
            q_cell.set(k);
        };
        let next_put = || put_holders.get(q_cell.get()).copied();
        for (r, &(s, d, a)) in runs.iter().enumerate() {
            if !segment(prev, s, s, shift, &mut li, &mut start, &mut flat, &mut group_counted, &next_put) {
                return Err("the splices do not match the records".to_string());
            }
            let at = bounds[r].3;
            for (k, j) in (at..at + a).enumerate() {
                group_counted(if k < d { Some(s + k) } else { None }, j, 0, 0, &mut start, &mut flat);
            }
            shift = bounds[r].2;
            prev = s + d;
        }
        if !segment(prev, n_old, usize::MAX, shift, &mut li, &mut start, &mut flat, &mut group_counted, &next_put) {
            return Err("the splices do not match the records".to_string());
        }
        start.push(flat.len());
        if start.len() != n + 1 || q != put.len() {
            return Err("the splices do not match the records".to_string());
        }
        Ok(Links { parent: parents.to_vec(), start, flat })
    }
}

/// The records of one tree: their bytes, and how they hang (Links).
pub struct Tree<'a, 'l> {
    pub data: Vec<&'a [u8]>,
    pub links: &'l Links,
    /// each record's type (Rec.type, its byte at TYPE_AT), kept apart from the records: the passes over every record
    /// (Doc::new's) and the walk's reads of types then touch this, not each record's bytes
    types: Vec<u8>,
}

impl<'a, 'l> Tree<'a, 'l> {
    /// A tree of these records. A record too short for its owner fields is an error the TypeScript gives too (its Rec
    /// constructor reads them), as the owner's RangeError.
    pub fn new(data: Vec<&'a [u8]>, links: &'l Links) -> R<Tree<'a, 'l>> {
        if links.parent.len() != data.len() {
            return Err("the parents do not match the records".to_string());
        }
        let mut types = Vec::with_capacity(data.len());
        for d in &data {
            if d.len() < MIN_RECORD {
                return Err(js::DATAVIEW_OUTSIDE.to_string());
            }
            types.push(d[TYPE_AT]);
        }
        Ok(Tree { data, links, types })
    }

    /// Tree::new with each record's type read already (`types[i]`, record i's byte at TYPE_AT: the held drawing's
    /// parents pass reads them), so the records are not read again for them.
    pub fn with_types(data: Vec<&'a [u8]>, links: &'l Links, types: Vec<u8>) -> R<Tree<'a, 'l>> {
        if links.parent.len() != data.len() {
            return Err("the parents do not match the records".to_string());
        }
        if types.len() != data.len() {
            return Err("the types do not match the records".to_string());
        }
        for d in &data {
            if d.len() < MIN_RECORD {
                return Err(js::DATAVIEW_OUTSIDE.to_string());
            }
        }
        Ok(Tree { data, links, types })
    }

    /// The records' types and Links after an edit spliced records in or out (held_doc.rs's shift_doc), `data` spliced
    /// by the caller: each as Tree::with_types would check them.
    pub(crate) fn respliced(&mut self, links: &'l Links, types: Vec<u8>) -> R<()> {
        if links.parent.len() != self.data.len() || types.len() != self.data.len() {
            return Err("the parents do not match the records".to_string());
        }
        self.links = links;
        self.types = types;
        Ok(())
    }

    /// Rec.type
    pub fn ty(&self, i: usize) -> u32 {
        self.types[i] as u32
    }

    /// Rec.hasNext: the u64 at +0x08 is not zero
    pub fn has_next(&self, i: usize) -> bool {
        self.data[i][8..16].iter().any(|&b| b != 0)
    }

    /// Rec.guid: the 16 bytes at +0x38, the first three groups swapped, as text (missing bytes read as 0)
    pub fn guid(&self, i: usize) -> String {
        let d = self.data[i];
        let b = |k: usize| d.get(0x38 + k).copied().unwrap_or(0);
        let order = [3usize, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
        const HEX: &[u8; 16] = b"0123456789abcdef";
        let mut s = String::with_capacity(36);
        for (i, &k) in order.iter().enumerate() {
            let v = b(k);
            s.push(HEX[(v >> 4) as usize] as char);
            s.push(HEX[(v & 15) as usize] as char);
            if i == 3 || i == 5 || i == 7 || i == 9 {
                s.push('-');
            }
        }
        s
    }

    /// The guid's 36 bytes, as `guid` gives them, without a String (for keys of the held export's record maps).
    pub fn guid_bytes(&self, i: usize) -> [u8; 36] {
        let d = self.data[i];
        const ORDER: [usize; 16] = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
        const HEX: &[u8; 16] = b"0123456789abcdef";
        let mut out = [0u8; 36];
        let mut p = 0;
        for (n, &k) in ORDER.iter().enumerate() {
            let v = d.get(0x38 + k).copied().unwrap_or(0);
            out[p] = HEX[(v >> 4) as usize];
            out[p + 1] = HEX[(v & 15) as usize];
            p += 2;
            if n == 3 || n == 5 || n == 7 || n == 9 {
                out[p] = b'-';
                p += 1;
            }
        }
        out
    }

    /// Rec.parent's index
    pub fn parent_of(&self, i: usize) -> Option<usize> {
        let p = self.links.parent[i];
        if p < 0 { None } else { Some(p as usize) }
    }

    /// Rec.children, in order
    pub fn children(&self, i: usize) -> &[usize] {
        self.links.kids(i)
    }

    /// The geometry.rs Rec for record `i`: its children to `kids` levels, and its holders to `ups` levels (each holder
    /// with the same number of child levels), so a reader that asks for a parent or a grandparent's children gets them.
    pub fn geo(&self, i: usize, kids: usize, ups: usize) -> Rec<'a> {
        let children = if kids > 0 { self.children(i).iter().map(|&c| self.geo(c, kids - 1, 0)).collect() } else { Vec::new() };
        let parent = match self.parent_of(i) {
            Some(p) if ups > 0 => Some(Box::new(self.geo(p, kids, ups - 1))),
            Some(p) => Some(Box::new(self.geo_plain(p))),
            None => None,
        };
        Rec { ty: self.ty(i) as f64, data: self.data[i], children, parent }
    }

    /// A holder for decodeShape's reads: its type and bytes, nothing else.
    fn geo_plain(&self, i: usize) -> Rec<'a> {
        Rec { ty: self.ty(i) as f64, data: self.data[i], children: Vec::new(), parent: None }
    }
}

/// The record's type as model.ts's `r.type === t` reads it: a u32 from the byte.
pub fn ty_of(d: &[u8]) -> u32 {
    d[TYPE_AT] as u32
}

/// auxCount: the number of leading children that are attached data rather than objects.
pub fn aux_count(t: &Tree, i: usize) -> usize {
    let ch = t.children(i);
    for (k, &c) in ch.iter().enumerate() {
        if !t.has_next(c) {
            return if t.ty(c) == 0 { 0 } else { k + 1 };
        }
    }
    0
}

/// objectChildren: the children that are objects (no aux data, no terminator), in order.
pub fn object_children(t: &Tree, i: usize) -> Vec<usize> {
    let k = aux_count(t, i);
    t.children(i)
        .iter()
        .enumerate()
        .filter(|(j, &c)| {
            let ty = t.ty(c);
            ty != 0 && (*j >= k || DRAWN.contains(&ty))
        })
        .map(|(_, &c)| c)
        .collect()
}

/// objectWalk: the record and its object descendants, pre-order (the TypeScript generator's order).
pub fn object_walk(t: &Tree, i: usize) -> Vec<usize> {
    let mut out = vec![i];
    for c in object_children(t, i) {
        out.extend(object_walk(t, c));
    }
    out
}

/// subtreeEnd: the stream index of the last record in the record's subtree.
pub fn subtree_end(t: &Tree, i: usize) -> usize {
    let mut r = i;
    while let Some(&last) = t.children(r).last() {
        r = last;
    }
    r
}

/// readStr: a u32 byte length and its UTF-16LE text at `off`; returns the text and where it ends (as a number: a length
/// read from a file may run past what usize holds on the module's 32-bit addresses, so the end is kept in f64).
pub fn read_str(d: &[u8], off: usize) -> R<(String, f64)> {
    let n = dview::u32(d, off)? as usize;
    let text = utf16_text(d, off + 4, n);
    Ok((text, off as f64 + 4.0 + n as f64))
}

/// fitStr: readStr, or None when the string doesn't fit in `d`.
pub fn fit_str(d: &[u8], off: usize) -> Option<(String, f64)> {
    let n = fit_len(d, off)?;
    Some((utf16_text(d, off + 4, n), off as f64 + 4.0 + n as f64))
}

/// The byte length at `off` when the string it gives fits in `d` (the sums are in f64: a length read from the file can
/// be any u32).
fn fit_len(d: &[u8], off: usize) -> Option<usize> {
    if off as f64 + 4.0 > d.len() as f64 {
        return None;
    }
    let n = dview::u32(d, off).ok()? as usize;
    if off as f64 + 4.0 + n as f64 > d.len() as f64 {
        return None;
    }
    Some(n)
}

/// readUtf16(b, off, byteLen): TextDecoder('utf-16le', ignoreBOM) of the bytes given, clamped to the record.
pub fn utf16_text(d: &[u8], off: usize, byte_len: usize) -> String {
    let start = off.min(d.len());
    let end = (off.saturating_add(byte_len)).min(d.len());
    js::decode_utf16_keep_bom(&d[start..end], false)
}

/// A layer record's name and title (layerTexts): `name` None when it doesn't fit or is "", `title` "" when it doesn't
/// fit, and `end` where the title ends (None when either doesn't fit).
pub struct LayerTexts {
    pub name: Option<String>,
    pub title: String,
    pub end: Option<f64>,
}

pub fn layer_texts(d: &[u8]) -> LayerTexts {
    let name = match fit_str(d, crate::model_layers::layer_name_at(d)) {
        Some(n) if !n.0.is_empty() => n,
        _ => return LayerTexts { name: None, title: String::new(), end: None },
    };
    // a string that fits ends inside the record, so its end is a usize
    let title = fit_str(d, name.1 as usize);
    LayerTexts {
        title: title.as_ref().map(|t| t.0.clone()).unwrap_or_default(),
        end: title.as_ref().map(|t| t.1),
        name: Some(name.0),
    }
}

/// Where a symbol instance's or plug-in object's own matrix is (readPluginMatrix for a plug-in, readInstanceMatrix otherwise).
fn own_matrix(d: &[u8], ty: u32) -> R<Affine> {
    if ty == PLUGIN {
        read_plugin_matrix(d)
    } else {
        read_instance_matrix(d)
    }
}

/// turnOf: how far a plug-in object or symbol instance is turned, degrees.
pub fn turn_of(d: &[u8]) -> R<f64> {
    let own = own_matrix(d, ty_of(d))?;
    Ok((js::atan2(own.b, own.a) * 180.0) / std::f64::consts::PI)
}

/// insertionOf: the insertion point of a symbol instance or plug-in object, its matrix's offset placed by `m`.
pub fn insertion_of(d: &[u8], m: &Affine) -> R<Pt> {
    let own = own_matrix(d, ty_of(d))?;
    Ok(apply_affine(m, Pt { x: own.e, y: own.f }))
}

/// Model's SOLIDS membership for a type.
pub fn is_solid(ty: u32) -> bool {
    SOLIDS.contains(&ty)
}

/// kindOf: the kind of an object's ObjectInfo, from its type and its decoded shape's kind (None when it has no shape).
pub fn kind_of(ty: u32, shape_kind: Option<&str>) -> String {
    // a 3D polygon's plan outline isn't a 2D polygon to edit as one, nor a NURBS curve's (111) a polyline
    if let Some(k) = shape_kind {
        if !is_solid(ty) && ty != 111 {
            return k.to_string();
        }
    }
    if ty == GROUP {
        return "group".to_string();
    }
    if ty == 15 {
        return "symbol".to_string();
    }
    "other".to_string()
}

/// The error a read of a missing property throws (a TypeError in the TypeScript).
pub fn missing_property(name: &str) -> String {
    format!("Cannot read properties of undefined (reading '{name}')")
}
