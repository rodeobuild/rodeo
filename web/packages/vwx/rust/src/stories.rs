//! stories.ts: a story record's tree (type 76, tag "YRTS" at +0x50): readStory, writeStory, storyRoundTrips and newStory.
//! A node is u16 kind, u32 length from its start, fields until a u32 0, then child nodes to its end. Every read is
//! checked against the node's end and the record's, so nothing reads past the data. Nesting is bounded: past MAX_DEPTH
//! the input goes to the TypeScript (a deep record is its recursion's to take, not the module's stack's).
//! Text fields are FF FE, UTF-16LE and a zero unit; a lone surrogate in a name stays as it is (string_from_utf16).

use crate::legacy::R;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const TAG_AT: usize = 0x50;
const ROOT: usize = 0x54;
const STORY_TAG: &[u8; 4] = b"YRTS";
const STORY_NODE: u32 = 0x1100;
const LEVELS: u32 = 2;
const S_SUFFIX: usize = 0;
const S_ELEVATION: usize = 1;
const L_TYPE: usize = 0;
const L_ELEVATION: usize = 1;
const L_LAYER: usize = 2;
const L_ID: usize = 3;
const MAX_DEPTH: usize = 400;

#[derive(Clone, Debug, Default)]
pub struct Node {
    pub kind: u32,
    pub fields: Vec<Vec<u8>>,
    pub kids: Vec<Node>,
}

fn u16_at(d: &[u8], at: usize) -> u32 {
    u16::from_le_bytes([d[at], d[at + 1]]) as u32
}

fn u32_at(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

fn f64_at(d: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(a)
}

/// The node at `at`, every byte to its end accounted for; None when it isn't one.
fn read_node(d: &[u8], at: usize, limit: usize, depth: usize) -> R<Option<Node>> {
    if depth > MAX_DEPTH {
        return Err(to_typescript("a story tree nested past what the module reads"));
    }
    if at + 6 > limit {
        return Ok(None);
    }
    let kind = u16_at(d, at);
    let end = at as u64 + u32_at(d, at + 2) as u64;
    if end < at as u64 + 10 || end > limit as u64 {
        return Ok(None);
    }
    let end = end as usize;
    let mut fields = Vec::new();
    let mut p = at + 6;
    while p + 4 <= end && u32_at(d, p) != 0 {
        let n = u32_at(d, p) as u64;
        if p as u64 + 4 + n > end as u64 {
            return Ok(None);
        }
        let n = n as usize;
        fields.push(d[p + 4..p + 4 + n].to_vec());
        p += 4 + n;
    }
    if p + 4 > end {
        return Ok(None);
    }
    p += 4;
    let mut kids = Vec::new();
    while p < end {
        let Some(c) = read_node(d, p, end, depth + 1)? else {
            return Ok(None);
        };
        kids.push(c);
        p += u32_at(d, p + 2) as usize;
    }
    Ok(Some(Node { kind: kind as u32, fields, kids }))
}

pub fn write_node(n: &Node) -> Vec<u8> {
    let mut out = vec![0u8; 6];
    for f in &n.fields {
        out.extend_from_slice(&(f.len() as u32).to_le_bytes());
        out.extend_from_slice(f);
    }
    out.extend_from_slice(&[0u8; 4]);
    for k in &n.kids {
        out.extend_from_slice(&write_node(k));
    }
    out[0] = n.kind as u8;
    out[1] = (n.kind >> 8) as u8;
    let len = out.len() as u32;
    out[2..6].copy_from_slice(&len.to_le_bytes());
    out
}

/// A text field's UTF-16 units, or None when it isn't one (the TypeScript's text()).
fn text(b: Option<&[u8]>) -> Option<Vec<u16>> {
    let b = b?;
    let n = b.len();
    if n < 4 || n % 2 != 0 || b[0] != 0xff || b[1] != 0xfe || b[n - 1] != 0 || b[n - 2] != 0 {
        return None;
    }
    let mut units = Vec::with_capacity(n / 2);
    let mut i = 2;
    while i + 3 < n {
        units.push(u16::from_le_bytes([b[i], b[i + 1]]));
        i += 2;
    }
    Some(units)
}

fn text_field(units: &[u16]) -> Vec<u8> {
    let mut out = vec![0xff, 0xfe];
    for u in units {
        out.extend_from_slice(&u.to_le_bytes());
    }
    out.extend_from_slice(&[0, 0]);
    out
}

/// A number's 8 bytes; a NaN is written as the canonical one (a DataView's setFloat64 writes the same bits for it).
fn f64_field(v: f64) -> Vec<u8> {
    let bits = if v.is_nan() { 0x7ff8_0000_0000_0000u64 } else { v.to_bits() };
    bits.to_le_bytes().to_vec()
}

fn u32_field(v: u32) -> Vec<u8> {
    v.to_le_bytes().to_vec()
}

/// The parsed tree: the root, and the index of the levels node among the story's children.
pub struct Parsed {
    pub root: Node,
    pub end: u64,
    pub levels: Option<usize>,
}

/// parse: the story's tree, or None when it can't be read.
pub fn parse(d: &[u8]) -> R<Option<Parsed>> {
    if d.len() < ROOT + 10 {
        return Ok(None);
    }
    let end = ROOT as u64 + u32_at(d, ROOT + 2) as u64;
    let Some(root) = read_node(d, ROOT, d.len(), 0)? else {
        return Ok(None);
    };
    let Some(story) = root.kids.first() else {
        return Ok(None);
    };
    if root.kids.len() != 1 || story.fields.len() <= S_ELEVATION || story.fields[S_ELEVATION].len() != 8 {
        return Ok(None);
    }
    if text(Some(&story.fields[S_SUFFIX])).is_none() {
        return Ok(None);
    }
    let levels = story.kids.iter().position(|k| k.kind == LEVELS);
    if let Some(i) = levels {
        for l in &story.kids[i].kids {
            if l.fields.len() <= L_LAYER
                || text(Some(&l.fields[L_TYPE])).is_none()
                || l.fields[L_ELEVATION].len() != 8
                || text(Some(&l.fields[L_LAYER])).is_none()
            {
                return Ok(None);
            }
        }
    }
    Ok(Some(Parsed { root, end, levels }))
}

/// readStory: { suffix, elevation, levels: [{ type, elevation, layer }] }, or null.
pub fn read_story(d: &[u8]) -> R<Value> {
    let Some(t) = parse(d)? else {
        return Ok(Value::Null);
    };
    let story = &t.root.kids[0];
    let suffix = text(Some(&story.fields[S_SUFFIX])).unwrap_or_default();
    let elevation = f64_at(&story.fields[S_ELEVATION], 0);
    let levels: Vec<Value> = match t.levels {
        Some(i) => story.kids[i]
            .kids
            .iter()
            .map(|l| {
                Obj::new()
                    .set("type", js::string_from_utf16(&text(Some(&l.fields[L_TYPE])).unwrap_or_default()))
                    .set("elevation", f64_at(&l.fields[L_ELEVATION], 0))
                    .set("layer", js::string_from_utf16(&text(Some(&l.fields[L_LAYER])).unwrap_or_default()))
                    .into()
            })
            .collect(),
        None => Vec::new(),
    };
    Ok(Obj::new()
        .set("suffix", js::string_from_utf16(&suffix))
        .set("elevation", elevation)
        .set("levels", Value::Arr(levels))
        .into())
}

/// storyRoundTrips: whether the tree writes back byte for byte.
pub fn story_round_trips(d: &[u8]) -> R<bool> {
    let Some(t) = parse(d)? else {
        return Ok(false);
    };
    let again = write_node(&t.root);
    let end = t.end as usize;
    Ok(end >= ROOT && again.len() == end - ROOT && again.iter().enumerate().all(|(i, &v)| d.get(ROOT + i) == Some(&v)))
}

/// A level spec as writeStory takes it: `from` (the level it was, or None for a new one), type, elevation and layer.
pub struct LevelSpec {
    pub from: Option<f64>,
    pub kind: Vec<u16>,
    pub elevation: f64,
    pub layer: Vec<u16>,
}

/// What writeStory changes: the parts given (None for a part left out).
pub struct StoryChange {
    pub suffix: Option<Vec<u16>>,
    pub elevation: Option<f64>,
    /// the design layers renamed, from → to (as UTF-16 units)
    pub layers: Option<Vec<(Vec<u16>, Vec<u16>)>>,
    pub levels: Option<Vec<LevelSpec>>,
}

fn set(fields: &mut Vec<Vec<u8>>, i: usize, b: Vec<u8>, changed: &mut bool) {
    if fields[i] == b {
        return;
    }
    fields[i] = b;
    *changed = true;
}

/// writeStory: the record with `change` made, or the same bytes when nothing changes. Errors carry the TypeScript's
/// messages.
pub fn write_story(d: &[u8], change: &StoryChange) -> R<Vec<u8>> {
    let Some(mut t) = parse(d)? else {
        return Err("a story record can't be read".to_string());
    };
    let mut changed = false;
    {
        let story = &mut t.root.kids[0];
        if let Some(s) = &change.suffix {
            set(&mut story.fields, S_SUFFIX, text_field(s), &mut changed);
        }
        if let Some(e) = change.elevation {
            set(&mut story.fields, S_ELEVATION, f64_field(e), &mut changed);
        }
    }
    let had_levels = t.levels.is_some();
    if let Some(spec) = &change.levels {
        if had_levels || !spec.is_empty() {
            let story = &mut t.root.kids[0];
            let pos = match t.levels {
                Some(i) => i,
                None => {
                    story.kids.push(Node { kind: LEVELS, fields: vec![u32_field(0)], kids: Vec::new() });
                    story.kids.len() - 1
                }
            };
            let before = write_node(&story.kids[pos]);
            let old: Vec<Node> = story.kids[pos].kids.clone();
            let mut next: i64 = old
                .iter()
                .map(|l| match l.fields.get(L_ID) {
                    Some(f) if f.len() == 4 => u32_at(f, 0) as i64,
                    _ => -1,
                })
                .fold(-1, i64::max)
                + 1;
            let mut kids = Vec::with_capacity(spec.len());
            for (i, v) in spec.iter().enumerate() {
                let was: Option<&Node> = match v.from {
                    None => None,
                    Some(f) => {
                        if !(f >= 0.0 && f.fract() == 0.0 && f < old.len() as f64) {
                            return Err(to_typescript("a level index the module does not read"));
                        }
                        Some(&old[f as usize])
                    }
                };
                let mut fields = match was {
                    Some(w) => w.fields.clone(),
                    None => {
                        let f = vec![Vec::new(), Vec::new(), Vec::new(), u32_field(next as u32), u32_field(0), u32_field(0)];
                        next += 1;
                        f
                    }
                };
                set_at(&mut fields, L_TYPE, text_field(&v.kind));
                set_at(&mut fields, L_ELEVATION, f64_field(v.elevation));
                set_at(&mut fields, L_LAYER, text_field(&v.layer));
                kids.push(Node { kind: i as u32, fields, kids: was.map_or_else(Vec::new, |w| w.kids.clone()) });
            }
            let levels = &mut story.kids[pos];
            levels.kids = kids;
            let count = u32_field(levels.kids.len() as u32);
            set_at(&mut levels.fields, 0, count);
            if write_node(levels) != before {
                changed = true;
            }
        }
    }
    if let Some(i) = t.levels {
        let layers = change.layers.as_deref().unwrap_or(&[]);
        for l in t.root.kids[0].kids[i].kids.iter_mut() {
            let layer = text(Some(&l.fields[L_LAYER])).unwrap_or_default();
            if layer.is_empty() {
                continue;
            }
            if let Some((_, to)) = layers.iter().find(|(from, _)| *from == layer) {
                set(&mut l.fields, L_LAYER, text_field(to), &mut changed);
            }
        }
    }
    if !changed {
        return Ok(d.to_vec());
    }
    let end = (t.end as usize).min(d.len());
    let mut out = d[..ROOT].to_vec();
    out.extend_from_slice(&write_node(&t.root));
    out.extend_from_slice(&d[end..]);
    let len = (out.len() as u64).to_le_bytes();
    out[..8].copy_from_slice(&len);
    Ok(out)
}

/// Sets field `i`, growing the list with empty fields where it is shorter (JavaScript's array assignment).
fn set_at(fields: &mut Vec<Vec<u8>>, i: usize, b: Vec<u8>) {
    if fields.len() <= i {
        fields.resize(i + 1, Vec::new());
    }
    fields[i] = b;
}

/// newStory: a story with no levels, the header of `like` then the tag and the tree.
pub fn new_story(like: &[u8], suffix: &[u16], elevation: f64) -> Vec<u8> {
    let tree = write_node(&Node {
        kind: 0,
        fields: Vec::new(),
        kids: vec![Node {
            kind: STORY_NODE,
            fields: vec![text_field(suffix), f64_field(elevation)],
            kids: vec![Node { kind: LEVELS, fields: vec![u32_field(0)], kids: Vec::new() }],
        }],
    });
    let mut d = like[..like.len().min(TAG_AT)].to_vec();
    d.extend_from_slice(STORY_TAG);
    d.extend_from_slice(&tree);
    let len = (d.len() as u64).to_le_bytes();
    d[..8].copy_from_slice(&len);
    d
}
