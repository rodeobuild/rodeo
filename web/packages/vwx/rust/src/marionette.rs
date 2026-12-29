//! marionette.ts's network reads in Rust, step for step, on a drawing held in the module (the Model's mirror, held_doc.rs
//! op 704): marionetteNodes, marionetteNodeAt, marionetteWires and marionetteNetworks. A Marionette node is a plug-in
//! object (86) whose parameter record (48) uses the record format named MarionetteNode; a wrapper's uses
//! MarionetteObject2D. Its ports and controls are JSON in its parameters; a wire is an open polyline (21) drawn inside
//! its source node from an output port's arc (6) to an input port's arc of another node.
//!
//! The answers are flat (marionette.ts's nodesOfFlat, wiresOfFlat and networksOfFlat make its objects of them, to the bit):
//!   1160 marionetteNodes [held]         -> [strings, nodes, ports, controls, controlTypes, controlValues] (below)
//!   1161 marionetteNodeAt [held, id]    -> the same, of no node or one
//!   1162 marionetteWires [held, recs]   -> Uint32Array, four a wire: from node (its place in `recs`), from port, to node, to
//!                                          port; `recs` the nodes' record indexes, in the order the caller's list has them
//!   1163 marionetteNetworks [held, recs] -> [wires (as 1162), groups, members, wireIndexes, strings]: each group five
//!                                          numbers (its container's type name and name, as strings; the wrapper's
//!                                          place in `recs` + 1, 0 for none; its member count; its wire count), then
//!                                          its members' places and its wires' indexes in order
//! A node's answer: `strings` every text the nodes name, once each; `nodes` ten numbers a node: its record's index, its
//! GUID (a string), its kind (0 node, 1 wrapper), its type and name (strings), its layer's and its holder's GUIDs
//! (strings + 1, 0 for null), its input, output and control counts; `ports` the inputs' then the outputs' names (strings), node by node;
//! `controls` each control's name and label (strings); `controlTypes` each one's type; `controlValues` each one's value.
//!
//! What the TypeScript would throw on (a record too short for what is read from it, a format list that fails to read) is
//! handed back to it, so it throws its own error; so is a control value with a key JavaScript holds and UTF-8 can't.
//! marionette.ts reads a port or control entry that is not an object as one with no fields (2026-12-14: it threw a
//! TypeError on `null`, which this reads the same way).

use std::collections::HashMap;

use rodeo_format::json::{self, J};
use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::{js, Value};

use crate::dview;
use crate::encode::read_plugin_matrix;
use crate::index_helpers::TYPE_NAMES;
use crate::model_doc::{with_doc, Doc};
use crate::model_tree::layer_texts;
use crate::records_guid::polyline_closed;
use crate::params::{read_values_some, record_format, FormatDef, RawVal};
use crate::types::Affine;

type R<T> = Result<T, String>;

/// A table from six-word keys to u32 values: open addressing with linear probing, in two Vecs. One copy of this code
/// serves every map the reads below need. A std HashMap or HashSet per key type is a copy of hashbrown's generic code
/// each, tens of KB that a fresh instance compiles on its first call (the module compiles a function on its first call,
/// and the first call is what a program waits for: 2026-12-16, the wires read was 1.5 ms cold, 0.4 ms once compiled).
struct KeyTable {
    keys: Vec<[u64; 6]>,
    /// the value at each slot; u32::MAX marks an empty slot (no value is ever that)
    vals: Vec<u32>,
    len: usize,
}

const EMPTY: u32 = u32::MAX;

fn key_hash(k: &[u64; 6]) -> u64 {
    let mut h: u64 = 0x9e37_79b9_7f4a_7c15;
    for &w in k {
        h = (h ^ w).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        h ^= h >> 31;
    }
    h
}

impl KeyTable {
    /// A table with room for `n` keys before it grows.
    fn with_capacity(n: usize) -> KeyTable {
        let cap = (n.max(4) * 2).next_power_of_two();
        KeyTable { keys: vec![[0; 6]; cap], vals: vec![EMPTY; cap], len: 0 }
    }

    /// The slot of `k`, or of the empty slot it would go in.
    fn slot(&self, k: &[u64; 6]) -> usize {
        let mask = self.vals.len() - 1;
        let mut i = key_hash(k) as usize & mask;
        while self.vals[i] != EMPTY && self.keys[i] != *k {
            i = (i + 1) & mask;
        }
        i
    }

    fn get(&self, k: &[u64; 6]) -> Option<u32> {
        let i = self.slot(k);
        (self.vals[i] != EMPTY).then_some(self.vals[i])
    }

    /// The value at `k` when it is there, else `v` stored there now; and whether it was stored.
    fn get_or_insert(&mut self, k: [u64; 6], v: u32) -> (u32, bool) {
        let i = self.slot(&k);
        if self.vals[i] != EMPTY {
            return (self.vals[i], false);
        }
        self.keys[i] = k;
        self.vals[i] = v;
        self.len += 1;
        if self.len * 2 > self.vals.len() {
            self.grow();
        }
        (v, true)
    }

    /// Stores `v` at `k`, replacing a value there.
    fn put(&mut self, k: [u64; 6], v: u32) {
        let i = self.slot(&k);
        if self.vals[i] == EMPTY {
            self.len += 1;
        }
        self.keys[i] = k;
        self.vals[i] = v;
        if self.len * 2 > self.vals.len() {
            self.grow();
        }
    }

    fn grow(&mut self) {
        let old_keys = std::mem::take(&mut self.keys);
        let old_vals = std::mem::take(&mut self.vals);
        let cap = old_vals.len() * 2;
        self.keys = vec![[0; 6]; cap];
        self.vals = vec![EMPTY; cap];
        for (k, &v) in old_keys.iter().zip(&old_vals) {
            if v != EMPTY {
                let i = self.slot(k);
                self.keys[i] = *k;
                self.vals[i] = v;
            }
        }
    }
}

/// A guid's key: its 36 bytes, and a tag for a guid (0 is no guid).
fn guid_key(b: &[u8; 36]) -> [u64; 6] {
    let w = |at: usize| u64::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3], b[at + 4], b[at + 5], b[at + 6], b[at + 7]]);
    [w(0), w(8), w(16), w(24), u32::from_le_bytes([b[32], b[33], b[34], b[35]]) as u64, 1]
}

/// An optional guid's key: None is the key of no guid.
fn opt_guid_key(g: Option<&[u8; 36]>) -> [u64; 6] {
    g.map_or([0; 6], guid_key)
}

/// Four u32s as a key.
fn quad_key(a: u32, b: u32, c: u32, d: u32) -> [u64; 6] {
    [(a as u64) << 32 | b as u64, (c as u64) << 32 | d as u64, 0, 0, 0, 2]
}

const PLUGIN: u32 = 86;
const ARC: u32 = 6;
const POLYLINE: u32 = 21;
const LAYER: u32 = 31;
const AUX: u32 = 76;
const RECORD: u32 = 48;
const PORT_NAME_FORMAT: &str = "MarionetteNode";
const WRAPPER_FORMAT: &str = "MarionetteObject2D";
const PORT_TOLERANCE: f64 = 0.6;
const ARC_CENTRE_Y: usize = 0xb0;
const ARC_CENTRE_X: usize = 0xb8;
const POLY_COUNT: usize = 0x8e;
const POLY_FIRST: usize = 0x90;
const POLY_STEP: usize = 36;
const NODE: u8 = 0;
const WRAPPER: u8 = 1;

/// Any error the TypeScript would throw too: handed to it, so it throws its own.
fn hand(e: String) -> String {
    if is_to_typescript(&e) {
        e
    } else {
        to_typescript(&format!("marionette: {e}"))
    }
}

/// formatKinds: the name indexes of the two formats and each one's kind, in the name table's Map order.
fn format_kinds(doc: &Doc) -> Vec<(u32, u8)> {
    // every name of an index is the same (name_of), so a repeat of one is left out by looking in `out`, a few entries,
    // not by a set of every index the drawing names
    let mut out: Vec<(u32, u8)> = Vec::new();
    for (k, _) in &doc.name_order {
        let kind = match doc.name_of.get(k).map(String::as_str) {
            Some(PORT_NAME_FORMAT) => NODE,
            Some(WRAPPER_FORMAT) => WRAPPER,
            _ => continue,
        };
        if !out.iter().any(|(seen, _)| seen == k) {
            out.push((*k, kind));
        }
    }
    out
}

/// `id` (lower-case hex, dashes at 8, 13, 18 and 23: the text guid_bytes writes) as the 16 bytes a record stores at +0x38
/// (the first three groups swapped); None for any other text, which no record's guid_bytes can equal.
fn stored_guid(id: &str) -> Option<[u8; 16]> {
    let s = id.as_bytes();
    if s.len() != 36 || s[8] != b'-' || s[13] != b'-' || s[18] != b'-' || s[23] != b'-' {
        return None;
    }
    let digit = |c: u8| match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    };
    const ORDER: [usize; 16] = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
    let mut out = [0u8; 16];
    let mut p = 0;
    for (n, &k) in ORDER.iter().enumerate() {
        out[k] = digit(s[p])? * 16 + digit(s[p + 1])?;
        p += 2;
        if n == 3 || n == 5 || n == 7 || n == 9 {
            p += 1;
        }
    }
    Some(out)
}

/// Whether record data `d` keeps `want` at +0x38 (missing bytes read as 0).
fn guid_is(d: &[u8], want: &[u8; 16]) -> bool {
    match d.get(0x38..0x48) {
        Some(g) => g == want,
        None => (0..16).all(|k| d.get(0x38 + k).copied().unwrap_or(0) == want[k]),
    }
}

fn kind_at(kinds: &[(u32, u8)], index: u32) -> Option<u8> {
    kinds.iter().find(|(k, _)| *k == index).map(|(_, v)| *v)
}

/// paramOf: the plug-in object's parameter record when it is a Marionette node's, with its kind.
fn param_of(doc: &Doc, r: usize, kinds: &[(u32, u8)]) -> R<Option<(usize, u8)>> {
    for &c in doc.tree.children(r) {
        if doc.tree.ty(c) != RECORD {
            continue;
        }
        if let Some(kind) = kind_at(kinds, record_format(doc.tree.data[c])? as u32) {
            return Ok(Some((c, kind)));
        }
    }
    Ok(None)
}

fn formats<'d>(doc: &'d Doc) -> R<&'d HashMap<u32, FormatDef>> {
    doc.formats.as_ref().map_err(|e| e.clone())
}

/// TextDecoder("utf-16le")'s code units: each unpaired surrogate U+FFFD.
fn units_of(d: &[u8]) -> Vec<u16> {
    let n = d.len() / 2;
    let mut out: Vec<u16> = Vec::with_capacity(n);
    let mut i = 0;
    while i < n {
        let u = u16::from_le_bytes([d[2 * i], d[2 * i + 1]]);
        if (0xd800..0xdc00).contains(&u) && i + 1 < n {
            let v = u16::from_le_bytes([d[2 * i + 2], d[2 * i + 3]]);
            if (0xdc00..0xe000).contains(&v) {
                out.push(u);
                out.push(v);
                i += 2;
                continue;
            }
        }
        out.push(if (0xd800..0xe000).contains(&u) { 0xfffd } else { u });
        i += 1;
    }
    out
}

/// JSON text as a record holds it (UTF-16LE), read where it lies: json.rs's grammar, step for step, run over the text
/// without making its values, so that only the few fields a node is read for are made (json::parse of their own text).
/// The texts are long (a public sample's nodes hold 2 MB of port and control JSON, mostly fields nothing here reads).
/// An unpaired surrogate the TextDecoder would make U+FFFD is that only inside a string, where both are plain units,
/// and never pairs across the end of a value's text (a value ends in ASCII), so the scan reads the units as they are.
struct Scan<'a> {
    d: &'a [u8],
    n: usize,
    i: usize,
}

impl Scan<'_> {
    fn new(d: &[u8], i: usize) -> Scan<'_> {
        Scan { d, n: d.len() / 2, i }
    }

    #[inline]
    fn at(&self, i: usize) -> u16 {
        u16::from_le_bytes([self.d[2 * i], self.d[2 * i + 1]])
    }

    #[inline]
    fn peek(&self) -> Option<u16> {
        if self.i < self.n {
            Some(self.at(self.i))
        } else {
            None
        }
    }

    fn ws(&mut self) {
        while self.i < self.n && matches!(self.at(self.i), 0x20 | 0x09 | 0x0a | 0x0d) {
            self.i += 1;
        }
    }

    fn lit(&mut self, word: &[u8]) -> Option<()> {
        if self.n - self.i >= word.len() && word.iter().enumerate().all(|(k, &c)| self.at(self.i + k) == c as u16) {
            self.i += word.len();
            Some(())
        } else {
            None
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.i < self.n && (0x30..=0x39).contains(&self.at(self.i)) {
            self.i += 1;
        }
        self.i - start
    }

    fn number(&mut self) -> Option<()> {
        if self.peek()? == 0x2d {
            self.i += 1;
        }
        match self.peek()? {
            0x30 => self.i += 1,
            0x31..=0x39 => {
                self.digits();
            }
            _ => return None,
        }
        if self.peek() == Some(0x2e) {
            self.i += 1;
            if self.digits() == 0 {
                return None;
            }
        }
        if matches!(self.peek(), Some(0x65) | Some(0x45)) {
            self.i += 1;
            if matches!(self.peek(), Some(0x2b) | Some(0x2d)) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return None;
            }
        }
        Some(())
    }

    /// A string from its opening quote, passed over: the same grammar as `string`, in one tight loop over the bytes
    /// (the texts are mostly \u escapes and short plain runs).
    fn skip_string(&mut self) -> Option<()> {
        let d = self.d;
        let end = 2 * self.n;
        let mut b = 2 * (self.i + 1);
        while b < end {
            let (lo, hi) = (d[b], d[b + 1]);
            b += 2;
            if hi != 0 || lo > 0x5c || (lo >= 0x20 && lo != 0x22 && lo != 0x5c) {
                continue;
            }
            match lo {
                0x22 => {
                    self.i = b / 2;
                    return Some(());
                }
                0x5c => {
                    if b >= end || d[b + 1] != 0 {
                        return None;
                    }
                    let e = d[b];
                    b += 2;
                    match e {
                        b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => {}
                        b'u' => {
                            if b + 8 > end {
                                return None;
                            }
                            for k in 0..4 {
                                if d[b + 2 * k + 1] != 0 || !d[b + 2 * k].is_ascii_hexdigit() {
                                    return None;
                                }
                            }
                            b += 8;
                        }
                        _ => return None,
                    }
                }
                _ => return None,
            }
        }
        None
    }

    /// A string from its opening quote; its units (escapes undone) into `out` when given.
    fn string(&mut self, mut out: Option<&mut Vec<u16>>) -> Option<()> {
        if out.is_none() {
            return self.skip_string();
        }
        self.i += 1;
        loop {
            // a run of plain units in one go: a unit is plain unless its high byte is 0 and its low byte a quote, a
            // backslash or a control character
            let start = self.i;
            let mut j = start;
            while j < self.n {
                let (lo, hi) = (self.d[2 * j], self.d[2 * j + 1]);
                if hi == 0 && (lo == 0x22 || lo == 0x5c || lo < 0x20) {
                    break;
                }
                j += 1;
            }
            if j > start {
                if let Some(o) = out.as_deref_mut() {
                    o.extend((start..j).map(|k| self.at(k)));
                }
                self.i = j;
            }
            let c = self.peek()?;
            match c {
                0x22 => {
                    self.i += 1;
                    return Some(());
                }
                0x5c => {
                    if self.i + 1 >= self.n {
                        return None;
                    }
                    let e = self.at(self.i + 1);
                    self.i += 2;
                    let u = match e {
                        0x22 => 0x22,
                        0x5c => 0x5c,
                        0x2f => 0x2f,
                        0x62 => 8,
                        0x66 => 12,
                        0x6e => 10,
                        0x72 => 13,
                        0x74 => 9,
                        0x75 => {
                            let mut v: u16 = 0;
                            for k in 0..4 {
                                if self.i + k >= self.n {
                                    return None;
                                }
                                let c = self.at(self.i + k);
                                v = v * 16
                                    + match c {
                                        0x30..=0x39 => c - 0x30,
                                        0x41..=0x46 => c - 0x41 + 10,
                                        0x61..=0x66 => c - 0x61 + 10,
                                        _ => return None,
                                    };
                            }
                            self.i += 4;
                            v
                        }
                        _ => return None,
                    };
                    if let Some(o) = out.as_deref_mut() {
                        o.push(u);
                    }
                }
                0x00..=0x1f => return None,
                _ => {
                    if let Some(o) = out.as_deref_mut() {
                        o.push(c);
                    }
                    self.i += 1;
                }
            }
        }
    }

    /// One whole value (json.rs's value), its nesting kept on a list rather than the call stack.
    fn value(&mut self) -> Option<()> {
        let mut open: Vec<u16> = Vec::new();
        loop {
            match self.peek()? {
                0x7b => {
                    self.i += 1;
                    self.ws();
                    if self.peek() == Some(0x7d) {
                        self.i += 1;
                    } else {
                        open.push(0x7b);
                        self.key()?;
                        continue;
                    }
                }
                0x5b => {
                    self.i += 1;
                    self.ws();
                    if self.peek() == Some(0x5d) {
                        self.i += 1;
                    } else {
                        open.push(0x5b);
                        continue;
                    }
                }
                0x22 => self.string(None)?,
                0x74 => self.lit(b"true")?,
                0x66 => self.lit(b"false")?,
                0x6e => self.lit(b"null")?,
                0x2d | 0x30..=0x39 => self.number()?,
                _ => return None,
            }
            // a value ended: close what it ended, or go on to the next item
            loop {
                let Some(&top) = open.last() else { return Some(()) };
                self.ws();
                match self.peek()? {
                    0x2c => {
                        self.i += 1;
                        self.ws();
                        if top == 0x7b {
                            self.key()?;
                        }
                        break;
                    }
                    0x5d if top == 0x5b => {
                        self.i += 1;
                        open.pop();
                    }
                    0x7d if top == 0x7b => {
                        self.i += 1;
                        open.pop();
                    }
                    _ => return None,
                }
            }
        }
    }

    /// An object member's key and colon, up to its value.
    fn key(&mut self) -> Option<()> {
        if self.peek() != Some(0x22) {
            return None;
        }
        self.string(None)?;
        self.ws();
        if self.peek() != Some(0x3a) {
            return None;
        }
        self.i += 1;
        self.ws();
        Some(())
    }

    /// An array from its bracket: each item's named fields (made values) onto `out`, none for an item not an object.
    fn items<const N: usize>(&mut self, names: [&str; N], key: &mut Vec<u16>, out: &mut Vec<[Option<J>; N]>) -> Option<()> {
        self.i += 1;
        self.ws();
        if self.peek() == Some(0x5d) {
            self.i += 1;
            return Some(());
        }
        loop {
            let mut fields: [Option<J>; N] = std::array::from_fn(|_| None);
            if self.peek() == Some(0x7b) {
                let spans = self.members(names, key)?;
                for (k, span) in spans.iter().enumerate() {
                    if let Some((x, y)) = *span {
                        fields[k] = json::parse(&units_of(&self.d[2 * x..2 * y]));
                    }
                }
            } else {
                self.value()?;
            }
            out.push(fields);
            self.ws();
            match self.peek() {
                Some(0x2c) => {
                    self.i += 1;
                    self.ws();
                }
                Some(0x5d) => {
                    self.i += 1;
                    return Some(());
                }
                _ => return None,
            }
        }
    }

    /// An object from its brace: the text of each named field's value (the last of a key, as JSON.parse keeps it).
    fn members<const N: usize>(&mut self, names: [&str; N], key: &mut Vec<u16>) -> Option<[Option<(usize, usize)>; N]> {
        let mut out = [None; N];
        self.i += 1;
        self.ws();
        if self.peek() == Some(0x7d) {
            self.i += 1;
            return Some(out);
        }
        loop {
            if self.peek() != Some(0x22) {
                return None;
            }
            key.clear();
            self.string(Some(key))?;
            self.ws();
            if self.peek() != Some(0x3a) {
                return None;
            }
            self.i += 1;
            self.ws();
            let start = self.i;
            self.value()?;
            if let Some(k) = names.iter().position(|n| is(key, n)) {
                out[k] = Some((start, self.i));
            }
            self.ws();
            match self.peek() {
                Some(0x2c) => {
                    self.i += 1;
                    self.ws();
                }
                Some(0x7d) => {
                    self.i += 1;
                    return Some(out);
                }
                _ => return None,
            }
        }
    }
}

/// listOf(text, "data") with each entry's named fields: the fields of each item of the list under "data" of the JSON the
/// text is (none for an item that is not an object), the values made; no items when the text is no such JSON.
fn list_of<const N: usize>(d: &[u8], names: [&str; N]) -> Vec<[Option<J>; N]> {
    list_in(d, names).unwrap_or_default()
}

/// list_of in one pass over the text: the top object's members, the items of each "data" array read as they are passed
/// (the last "data" wins, as JSON.parse keeps it; one that is not an array gives no list); None when the text is no JSON.
fn list_in<const N: usize>(d: &[u8], names: [&str; N]) -> Option<Vec<[Option<J>; N]>> {
    let mut key = Vec::new();
    let mut s = Scan::new(d, 0);
    s.ws();
    // JSON.parse of a text that is not an object gives no list, whether it parses or not
    if s.peek() != Some(0x7b) {
        return None;
    }
    let mut list: Vec<[Option<J>; N]> = Vec::new();
    s.i += 1;
    s.ws();
    if s.peek() == Some(0x7d) {
        s.i += 1;
    } else {
        loop {
            if s.peek() != Some(0x22) {
                return None;
            }
            key.clear();
            s.string(Some(&mut key))?;
            s.ws();
            if s.peek() != Some(0x3a) {
                return None;
            }
            s.i += 1;
            s.ws();
            let data = is(&key, "data");
            if data {
                list.clear();
            }
            if data && s.peek() == Some(0x5b) {
                s.items(names, &mut key, &mut list)?;
            } else {
                s.value()?;
            }
            s.ws();
            match s.peek() {
                Some(0x2c) => {
                    s.i += 1;
                    s.ws();
                }
                Some(0x7d) => {
                    s.i += 1;
                    break;
                }
                _ => return None,
            }
        }
    }
    s.ws();
    if s.i != s.n {
        return None;
    }
    Some(list)
}

fn is(units: &[u16], key: &str) -> bool {
    units.len() == key.len() && units.iter().zip(key.bytes()).all(|(&u, b)| u == b as u16)
}

fn truthy(x: Option<&J>) -> bool {
    match x {
        None | Some(J::Null) => false,
        Some(J::Bool(b)) => *b,
        Some(J::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(J::Str(s)) => !s.is_empty(),
        Some(J::Arr(_)) | Some(J::Obj(_)) => true,
    }
}

/// `String(x)` of a JSON value (an array joined with ",", null items as "").
fn string_of(j: &J, out: &mut Vec<u16>) {
    match j {
        J::Null => out.extend("null".encode_utf16()),
        J::Bool(b) => out.extend((if *b { "true" } else { "false" }).encode_utf16()),
        J::Num(n) => out.extend(js::num_to_string(*n).encode_utf16()),
        J::Str(s) => out.extend_from_slice(s),
        J::Arr(items) => {
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, J::Null) {
                    string_of(x, out);
                }
            }
        }
        J::Obj(_) => out.extend("[object Object]".encode_utf16()),
    }
}

/// `String(x ?? "")`
fn string_or_empty(x: Option<&J>) -> Vec<u16> {
    let mut out = Vec::new();
    match x {
        None | Some(J::Null) => {}
        Some(j) => string_of(j, &mut out),
    }
    out
}

/// A JSON value as JavaScript holds it.
fn j_value(j: &J) -> R<Value> {
    Ok(match j {
        J::Null => Value::Null,
        J::Bool(b) => Value::Bool(*b),
        J::Num(n) => Value::Num(*n),
        J::Str(s) => js::string_from_utf16(s),
        J::Arr(items) => Value::Arr(items.iter().map(j_value).collect::<R<Vec<_>>>()?),
        J::Obj(kv) => {
            let mut out = Vec::with_capacity(kv.len());
            for (k, v) in kv {
                let key = String::from_utf16(k).map_err(|_| to_typescript("a control value with a key UTF-8 can't hold"))?;
                out.push((key.into(), j_value(v)?));
            }
            Value::Obj(out)
        }
    })
}

/// The strings an answer names, each once.
#[derive(Default)]
struct Strings {
    list: Vec<Value>,
    /// the table of the texts in `list` (indexes into it); u32::MAX marks an empty slot. A std map per key type is
    /// hashbrown's generic code again (see KeyTable), so this table is open addressing over the texts themselves.
    slots: Vec<u32>,
    count: usize,
}

/// FNV-1a over a text's UTF-8 bytes.
fn text_hash(s: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in s.as_bytes() {
        h = (h ^ b as u64).wrapping_mul(0x100_0000_01b3);
    }
    h
}

impl Strings {
    /// The slot of `s`, or of the empty slot it would go in (the table has room: it grows past half full).
    fn slot_of(&self, s: &str) -> usize {
        let mask = self.slots.len() - 1;
        let mut i = text_hash(s) as usize & mask;
        loop {
            let k = self.slots[i];
            if k == u32::MAX {
                return i;
            }
            if let Value::Str(t) = &self.list[k as usize] {
                if t == s {
                    return i;
                }
            }
            i = (i + 1) & mask;
        }
    }

    fn of_str(&mut self, s: &str) -> u32 {
        if self.slots.is_empty() {
            self.slots = vec![u32::MAX; 16];
        }
        let i = self.slot_of(s);
        let k = self.slots[i];
        if k != u32::MAX {
            return k;
        }
        let k = self.list.len() as u32;
        self.list.push(Value::Str(s.to_string()));
        self.slots[i] = k;
        self.count += 1;
        if self.count * 2 > self.slots.len() {
            let cap = self.slots.len() * 2;
            let old = std::mem::replace(&mut self.slots, vec![u32::MAX; cap]);
            for k in old.into_iter().filter(|&k| k != u32::MAX) {
                let at = match &self.list[k as usize] {
                    Value::Str(t) => self.slot_of(t),
                    _ => continue,
                };
                self.slots[at] = k;
            }
        }
        k
    }

    fn of_units(&mut self, u: &[u16]) -> u32 {
        match String::from_utf16(u) {
            Ok(s) => self.of_str(&s),
            Err(_) => {
                self.list.push(Value::Str16(u.to_vec()));
                (self.list.len() - 1) as u32
            }
        }
    }
}

/// A node read from its record, as the flat answer holds it.
struct NodeOut {
    rec: usize,
    id: u32,
    kind: u8,
    ty: u32,
    name: u32,
    layer: u32,
    parent: u32,
    inputs: Vec<u32>,
    outputs: Vec<u32>,
    controls: Vec<(u32, u32, f64, Value)>,
}

fn guid_of(doc: &Doc, i: usize, strs: &mut Strings) -> u32 {
    let g = doc.tree.guid_bytes(i);
    // the GUID's text is ASCII
    strs.of_str(std::str::from_utf8(&g).unwrap_or_default())
}

/// The text values nodeOf reads, by the field's name (the last field of a name wins, as Map.set does).
const NODE_TYPE: usize = 0;
const NODE_NAME: usize = 1;
const DATA_PORTS: usize = 2;
const OIP_CONTROLS: usize = 3;
fn node_field(name: &str) -> Option<usize> {
    match name {
        "NodeType" => Some(NODE_TYPE),
        "NodeName" => Some(NODE_NAME),
        "NodeDef_DataPorts" => Some(DATA_PORTS),
        "NodeDef_OIPControls" => Some(OIP_CONTROLS),
        _ => None,
    }
}

/// nodeOf: the node or wrapper the plug-in object `r` is, or None.
fn node_of(doc: &Doc, r: usize, kinds: &[(u32, u8)], strs: &mut Strings, scratch: &mut Vec<(usize, RawVal)>) -> R<Option<NodeOut>> {
    let Some((param, kind)) = param_of(doc, r, kinds)? else { return Ok(None) };
    let pd = doc.tree.data[param];
    let fmt = formats(doc)?.get(&(record_format(pd)? as u32));
    // the text of each wanted field: None where the field is missing or not text ("" then)
    let mut texts: [Option<RawVal>; 4] = [None; 4];
    if let Some(fmt) = fmt {
        if read_values_some(pd, fmt, |_, f| node_field(&f.name).is_some(), scratch)? {
            for &(i, v) in scratch.iter() {
                texts[node_field(&fmt.fields[i].name).unwrap_or(0)] = Some(v);
            }
        }
    }
    let raw = |k: usize| -> &[u8] {
        match texts[k] {
            Some(RawVal::Text(from, len)) => &pd[from..from + len],
            _ => &[],
        }
    };
    let mut inputs = Vec::new();
    let mut outputs = Vec::new();
    for [name, input] in &list_of(raw(DATA_PORTS), ["name", "input"]) {
        let name = strs.of_units(&string_or_empty(name.as_ref()));
        if truthy(input.as_ref()) {
            inputs.push(name);
        } else {
            outputs.push(name);
        }
    }
    let mut controls = Vec::new();
    for [var, text, ty, value] in &list_of(raw(OIP_CONTROLS), ["varName", "text", "type", "value"]) {
        let var = string_or_empty(var.as_ref());
        let text = string_or_empty(text.as_ref());
        let name = strs.of_units(&var);
        let label = if text.is_empty() { name } else { strs.of_units(&text) };
        let ty = match ty {
            Some(J::Num(n)) => *n,
            _ => 0.0,
        };
        let value = match value {
            Some(v) => j_value(v)?,
            None => Value::Undefined,
        };
        controls.push((name, label, ty, value));
    }
    let ty = rodeo_codecs::bytes::read_utf16(raw(NODE_TYPE), 0, raw(NODE_TYPE).len());
    let label = rodeo_codecs::bytes::read_utf16(raw(NODE_NAME), 0, raw(NODE_NAME).len());
    let name = if !label.is_empty() {
        label.clone()
    } else if !ty.is_empty() {
        ty.clone()
    } else if kind == WRAPPER {
        "Marionette object".to_string()
    } else {
        "Marionette node".to_string()
    };
    let mut layer = 0;
    let mut p = doc.tree.parent_of(r);
    while let Some(q) = p {
        if doc.tree.ty(q) == LAYER {
            layer = guid_of(doc, q, strs) + 1;
            break;
        }
        p = doc.tree.parent_of(q);
    }
    let parent = match doc.tree.parent_of(r) {
        Some(q) => guid_of(doc, q, strs) + 1,
        None => 0,
    };
    let ty = strs.of_str(&ty);
    let name = strs.of_str(&name);
    let id = guid_of(doc, r, strs);
    Ok(Some(NodeOut { rec: r, id, kind, ty, name, layer, parent, inputs, outputs, controls }))
}

fn nodes_answer(nodes: Vec<NodeOut>, strs: Strings) -> Value {
    let mut head: Vec<u32> = Vec::with_capacity(nodes.len() * 10);
    let mut ports: Vec<u32> = Vec::new();
    let mut controls: Vec<u32> = Vec::new();
    let mut types: Vec<f64> = Vec::new();
    let mut values: Vec<Value> = Vec::new();
    for n in nodes {
        head.extend_from_slice(&[n.rec as u32, n.id, n.kind as u32, n.ty, n.name, n.layer, n.parent, n.inputs.len() as u32, n.outputs.len() as u32, n.controls.len() as u32]);
        ports.extend_from_slice(&n.inputs);
        ports.extend_from_slice(&n.outputs);
        for (name, label, ty, value) in n.controls {
            controls.push(name);
            controls.push(label);
            types.push(ty);
            values.push(value);
        }
    }
    Value::Arr(vec![Value::Arr(strs.list), Value::U32s(head), Value::U32s(ports), Value::U32s(controls), Value::F64s(types), Value::Arr(values)])
}

/// The plug-in objects' records in record order, found once a Doc (its memo): the reads that look at plug-ins alone then
/// pass over them, not over every record of the drawing.
fn plugins<'d>(doc: &'d Doc) -> &'d [usize] {
    doc.memo.plugins.get_or_init(|| (0..doc.tree.data.len()).filter(|&r| doc.tree.ty(r) == PLUGIN).collect())
}

/// marionetteNodes: every node and wrapper, in record order.
#[inline(never)]
fn nodes(doc: &Doc) -> R<Value> {
    let kinds = format_kinds(doc);
    let mut strs = Strings::default();
    let mut out = Vec::new();
    let mut scratch = Vec::new();
    if !kinds.is_empty() {
        for &r in plugins(doc) {
            if let Some(n) = node_of(doc, r, &kinds, &mut strs, &mut scratch)? {
                out.push(n);
            }
        }
    }
    Ok(nodes_answer(out, strs))
}

/// marionetteNodeAt: the node or wrapper with this GUID (the first plug-in object that has it), or none.
#[inline(never)]
fn node_at(doc: &Doc, id: &str) -> R<Value> {
    let kinds = format_kinds(doc);
    let mut strs = Strings::default();
    let mut out = Vec::new();
    // the id as the 16 bytes a record keeps at +0x38 (missing bytes read as 0, as guid_bytes reads them): compared as they
    // are, not written out as text for every plug-in record. An id guid_bytes could not have written matches none, as before.
    if let Some(want) = stored_guid(id) {
        for &r in plugins(doc) {
            if guid_is(doc.tree.data[r], &want) {
                let mut scratch = Vec::new();
                if let Some(n) = node_of(doc, r, &kinds, &mut strs, &mut scratch)? {
                    out.push(n);
                }
                break;
            }
        }
    }
    Ok(nodes_answer(out, strs))
}

/// drawnIn: the drawn records inside a node, pre-order, not those of a node nested in it nor its attached records.
fn drawn_in(doc: &Doc, r: usize, out: &mut Vec<usize>) {
    for &c in doc.tree.children(r) {
        let t = doc.tree.ty(c);
        if t == PLUGIN || t == AUX || t == RECORD {
            continue;
        }
        out.push(c);
        drawn_in(doc, c, out);
    }
}

#[derive(Clone, Copy)]
struct Port {
    /// the node's place in the caller's list
    node: u32,
    index: u32,
    x: f64,
    y: f64,
}

/// `x.toFixed(0)` as a key: equal keys for equal texts. NaN's text has no sign; -0 reads "0"; below 0, "-" and the
/// text of -x, which rounds a half up (the larger integer); from 1e21 the number's own text (an integer then).
fn fixed_key(x: f64) -> (u8, u64) {
    if x.is_nan() {
        return (2, 0);
    }
    let neg = x < 0.0;
    let a = x.abs();
    let n = if a >= 4_503_599_627_370_496.0 {
        a
    } else {
        let f = a.floor();
        if a - f >= 0.5 {
            f + 1.0
        } else {
            f
        }
    };
    (neg as u8, n.to_bits())
}

fn apply(m: &Affine, x: f64, y: f64) -> (f64, f64) {
    (m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f)
}

/// portsOf: a node's port arcs as world points, inputs (left edge) and outputs (right edge), each sorted top to bottom.
#[inline(never)]
fn ports_of(doc: &Doc, r: usize, node: u32, kinds: &[(u32, u8)], scratch: &mut Vec<(usize, RawVal)>, drawn: &mut Vec<usize>) -> R<(Vec<Port>, Vec<Port>)> {
    let Some((param, _)) = param_of(doc, r, kinds)? else { return Ok((Vec::new(), Vec::new())) };
    let pd = doc.tree.data[param];
    let fmt = formats(doc)?.get(&(record_format(pd)? as u32));
    let mut width = 0.0;
    if let Some(fmt) = fmt {
        let mut found = false;
        if read_values_some(
            pd,
            fmt,
            |_, f| {
                let hit = !found && f.name == "NodeWidth";
                found |= hit;
                hit
            },
            scratch,
        )? {
            if let Some(&(_, v)) = scratch.first() {
                width = match v {
                    RawVal::Empty => 0.0,
                    RawVal::Text(from, len) => js::to_number(&rodeo_codecs::bytes::read_utf16(pd, from, len)),
                    RawVal::Num(n) => n,
                    RawVal::Bool(b) => b as u8 as f64,
                };
            }
        }
    }
    // the arcs by their centre's text to whole units: the first place a key came, its last centre
    let mut keys = KeyTable::with_capacity(8);
    let mut arcs: Vec<(f64, f64)> = Vec::new();
    drawn.clear();
    drawn_in(doc, r, drawn);
    for &c in drawn.iter() {
        if doc.tree.ty(c) != ARC {
            continue;
        }
        let d = doc.tree.data[c];
        let x = dview::f64(d, ARC_CENTRE_X)?;
        let y = dview::f64(d, ARC_CENTRE_Y)?;
        if x > -2.0 && x < width + 2.0 {
            let (kx, ky) = (fixed_key(x), fixed_key(y));
            let (at, new) = keys.get_or_insert([kx.0 as u64, kx.1, ky.0 as u64, ky.1, 0, 0], arcs.len() as u32);
            if new {
                arcs.push((x, y));
            } else {
                arcs[at as usize] = (x, y);
            }
        }
    }
    let mut left: Vec<(f64, f64)> = arcs.iter().copied().filter(|a| a.0.abs() < 2.0).collect();
    js::sort_by(&mut left, |a, b| a.1 - b.1);
    let mut right: Vec<(f64, f64)> = arcs.iter().copied().filter(|a| (a.0 - width).abs() < 2.0).collect();
    js::sort_by(&mut right, |a, b| a.1 - b.1);
    let m = read_plugin_matrix(doc.tree.data[r])?;
    let port = |(k, a): (usize, &(f64, f64))| {
        let (x, y) = apply(&m, a.0, a.1);
        Port { node, index: k as u32, x, y }
    };
    Ok((left.iter().enumerate().map(port).collect(), right.iter().enumerate().map(port).collect()))
}

/// `Math.hypot(p.x - q.0, p.y - q.1) < PORT_TOLERANCE`: a cheap test first (the hypot is at least either part), then the
/// engine's own hypot.
fn near(p: &Port, q: (f64, f64)) -> bool {
    let dx = p.x - q.0;
    let dy = p.y - q.1;
    dx.abs() < PORT_TOLERANCE && dy.abs() < PORT_TOLERANCE && js::hypot2(dx, dy) < PORT_TOLERANCE
}

/// The input ports by the unit square their centre falls in, to find the first one near a point without looking at all.
struct Grid {
    /// each cell's place in `heads`
    cells: KeyTable,
    /// each cell's first port, and `next` the one after each port (NONE at the end), in index order
    heads: Vec<u32>,
    next: Vec<u32>,
}

const NONE: u32 = u32::MAX;

fn cell_key(cx: i64, cy: i64) -> [u64; 6] {
    [cx as u64, cy as u64, 0, 0, 0, 3]
}

impl Grid {
    fn new(ports: &[Port]) -> Grid {
        let mut cells = KeyTable::with_capacity(ports.len());
        let mut heads: Vec<u32> = Vec::new();
        let mut next = vec![NONE; ports.len()];
        // from the last port back, so each cell's list runs from its lowest index
        for (i, p) in ports.iter().enumerate().rev() {
            // a port with a coordinate not finite is near no point
            if p.x.is_finite() && p.y.is_finite() {
                let (at, new) = cells.get_or_insert(cell_key(p.x.floor() as i64, p.y.floor() as i64), heads.len() as u32);
                if new {
                    heads.push(NONE);
                }
                next[i] = heads[at as usize];
                heads[at as usize] = i as u32;
            }
        }
        Grid { cells, heads, next }
    }

    /// `ports.find(near q)`: the first one near q (the lowest index), whose square is within one of q's.
    fn first_near(&self, ports: &[Port], q: (f64, f64)) -> Option<usize> {
        if !(q.0.is_finite() && q.1.is_finite()) {
            return None;
        }
        let (cx, cy) = (q.0.floor() as i64, q.1.floor() as i64);
        let mut best: Option<u32> = None;
        for dx in [-1i64, 0, 1] {
            for dy in [-1i64, 0, 1] {
                let Some(cell) = self.cells.get(&cell_key(cx.saturating_add(dx), cy.saturating_add(dy))) else { continue };
                let mut i = self.heads[cell as usize];
                while i != NONE {
                    if best.is_some_and(|b| b <= i) {
                        break;
                    }
                    if near(&ports[i as usize], q) {
                        best = Some(i);
                        break;
                    }
                    i = self.next[i as usize];
                }
            }
        }
        best.map(|b| b as usize)
    }
}

/// marionetteWires on the nodes whose records are `recs` (the caller's list, in its order): four numbers a wire.
#[inline(never)]
fn wires(doc: &Doc, recs: &[usize]) -> R<Vec<u32>> {
    let kinds = format_kinds(doc);
    let mut scratch = Vec::new();
    let mut drawn = Vec::new();
    let mut outs: Vec<Vec<Port>> = Vec::with_capacity(recs.len());
    let mut inputs: Vec<Port> = Vec::new();
    for (i, &r) in recs.iter().enumerate() {
        let (ins, o) = ports_of(doc, r, i as u32, &kinds, &mut scratch, &mut drawn)?;
        inputs.extend(ins);
        outs.push(o);
    }
    let grid = Grid::new(&inputs);
    // the key the TypeScript dedupes by names each node by its GUID: nodes that share one are one there
    let mut same = KeyTable::with_capacity(recs.len());
    let id: Vec<u32> = recs.iter().enumerate().map(|(i, &r)| same.get_or_insert(guid_key(&doc.tree.guid_bytes(r)), i as u32).0).collect();
    let mut seen = KeyTable::with_capacity(recs.len());
    let mut out = Vec::new();
    for (i, &r) in recs.iter().enumerate() {
        drawn.clear();
        drawn_in(doc, r, &mut drawn);
        let m = read_plugin_matrix(doc.tree.data[r])?;
        for &c in drawn.iter() {
            let d = doc.tree.data[c];
            if doc.tree.ty(c) != POLYLINE || d.len() < POLY_FIRST || polyline_closed(d) {
                continue;
            }
            let count = dview::u16(d, POLY_COUNT)? as usize;
            if count < 2 || POLY_FIRST + POLY_STEP * count > d.len() {
                continue;
            }
            let first = (dview::f64(d, POLY_FIRST + 8)?, dview::f64(d, POLY_FIRST)?);
            let last_at = POLY_FIRST + POLY_STEP * (count - 1);
            let last = (dview::f64(d, last_at + 8)?, dview::f64(d, last_at)?);
            let start = apply(&m, first.0, first.1);
            let end = apply(&m, last.0, last.1);
            let Some(from) = outs[i].iter().find(|p| near(p, start)) else { continue };
            let Some(to) = grid.first_near(&inputs, end) else { continue };
            let to = inputs[to];
            if !seen.get_or_insert(quad_key(id[from.node as usize], from.index, id[to.node as usize], to.index), 0).1 {
                continue;
            }
            out.extend_from_slice(&[from.node, from.index, to.node, to.index]);
        }
    }
    Ok(out)
}

/// marionetteNetworks on the nodes whose records are `recs`: the wires, then the nodes grouped by their holder.
#[inline(never)]
fn networks(doc: &Doc, recs: &[usize]) -> R<Value> {
    let wire_list = wires(doc, recs)?;
    let kinds = format_kinds(doc);
    let mut strs = Strings::default();
    // byId: each GUID's last node; each node's kind
    let mut by_id = KeyTable::with_capacity(recs.len());
    for (i, &r) in recs.iter().enumerate() {
        by_id.put(guid_key(&doc.tree.guid_bytes(r)), i as u32);
    }
    let mut kind_of: Vec<u8> = Vec::with_capacity(recs.len());
    for &r in recs {
        kind_of.push(param_of(doc, r, &kinds)?.map_or(NODE, |(_, k)| k));
    }
    // the groups by holder GUID ("" for none), in the order each first came
    let mut group_at = KeyTable::with_capacity(recs.len());
    let mut groups: Vec<Vec<u32>> = Vec::new();
    for (i, &r) in recs.iter().enumerate() {
        let key = doc.tree.parent_of(r).map(|p| doc.tree.guid_bytes(p));
        let (g, new) = group_at.get_or_insert(opt_guid_key(key.as_ref()), groups.len() as u32);
        if new {
            groups.push(Vec::new());
        }
        groups[g as usize].push(i as u32);
    }
    let mut head: Vec<u32> = Vec::with_capacity(groups.len() * 5);
    let mut members: Vec<u32> = Vec::new();
    let mut wire_indexes: Vec<u32> = Vec::new();
    for list in &groups {
        let container = doc.tree.parent_of(recs[list[0] as usize]);
        let mut wrapper = 0u32;
        let mut p = container.and_then(|c| doc.tree.parent_of(c));
        while let Some(q) = p {
            if wrapper != 0 {
                break;
            }
            if doc.tree.ty(q) == PLUGIN {
                if let Some(above) = by_id.get(&guid_key(&doc.tree.guid_bytes(q))) {
                    if kind_of[above as usize] == WRAPPER {
                        wrapper = above + 1;
                    }
                }
            }
            p = doc.tree.parent_of(q);
        }
        let (type_name, name) = match container {
            None => (strs.of_str("none"), strs.of_str("")),
            Some(c) => {
                let t = doc.tree.ty(c);
                let type_name = match TYPE_NAMES.iter().find(|(k, _)| *k == t) {
                    Some((_, n)) => strs.of_str(n),
                    None => strs.of_str(&format!("type-{t}")),
                };
                let name = if t == LAYER {
                    layer_texts(doc.tree.data[c]).name.unwrap_or_default()
                } else {
                    doc.name_of.get(&(dview::u16(doc.tree.data[c], 0x1a)? as u32)).cloned().unwrap_or_default()
                };
                (type_name, strs.of_str(&name))
            }
        };
        let mut ids = KeyTable::with_capacity(list.len());
        for &i in list {
            ids.put(guid_key(&doc.tree.guid_bytes(recs[i as usize])), 0);
        }
        let before = wire_indexes.len();
        for (w, wire) in wire_list.chunks_exact(4).enumerate() {
            if ids.get(&guid_key(&doc.tree.guid_bytes(recs[wire[0] as usize]))).is_some() {
                wire_indexes.push(w as u32);
            }
        }
        head.extend_from_slice(&[type_name, name, wrapper, list.len() as u32, (wire_indexes.len() - before) as u32]);
        members.extend_from_slice(list);
    }
    Ok(Value::Arr(vec![Value::U32s(wire_list), Value::U32s(head), Value::U32s(members), Value::U32s(wire_indexes), Value::Arr(strs.list)]))
}

/// The nodes' record indexes as the caller gives them: each a plug-in object of the held drawing.
fn recs_of(doc: &Doc, v: &Value) -> R<Vec<usize>> {
    let nums = v.nums().ok_or_else(|| to_typescript("the nodes' records are not numbers"))?;
    let n = doc.tree.data.len();
    nums.iter()
        .map(|&x| {
            if x >= 0.0 && x.trunc() == x && (x as usize) < n && doc.tree.ty(x as usize) == PLUGIN {
                Ok(x as usize)
            } else {
                Err(to_typescript("a node that is not a plug-in object of this drawing"))
            }
        })
        .collect()
}

/// Operations 1160 to 1163.
#[inline(never)]
pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    let out = with_doc(id, |doc| match op {
        1160 => nodes(doc),
        1161 => match input.at(1) {
            Value::Str(s) => node_at(doc, s),
            Value::Str16(_) => Ok(nodes_answer(Vec::new(), Strings::default())),
            _ => Err(to_typescript("an id that is not text")),
        },
        1162 => Ok(Value::U32s(wires(doc, &recs_of(doc, input.at(1))?)?)),
        1163 => networks(doc, &recs_of(doc, input.at(1))?),
        _ => Err(format!("no operation {op}")),
    });
    out.map_err(hand)
}
