//! mayaSceneOf's scene sent flat (operation 1): the nodes, their attributes and the connections as one stream of
//! u32s and one of f64s, with every text once in a single string, which ../src/mayaFlat.ts makes into mayaScene.ts's
//! MayaScene, the same to the bit. A scene is many small objects (a node, its attribute pieces, each piece's values
//! array), and sent as objects each would cross on its own; sent flat, only the numbers and the distinct texts cross.
//!
//! The answer is an object: `format`, `version`, `fileInfo`, `units`, `references`, `requires`, `unread` (pairs of
//! a name and its count), `warnings`, then `text` (the distinct texts end to end), `ends` (where each text ends in
//! `text`, in UTF-16 units: text i is `text.slice(ends[i - 1] ?? 0, ends[i])`), `u` and `f`. `u` holds, in order:
//!   the node count; for each node its type, name and path (text numbers), its parent count and parents (text
//!   numbers), its attribute count, and for each attribute its key (a text number) and piece count, and for each
//!   piece its value count and how many of its values are texts; when that is 0 every value is the next number of
//!   `f`, else each value is a text number, or NUM for the next number of `f`;
//!   then the connection count, and each connection's source and destination (text numbers).
//! `f` holds each piece's start (NaN for none: a start is read from digits, so it is never NaN) and then its numbers.

use crate::scene::{MayaValue, Scene, Text};
use rodeo_format::js::utf16_len;
use rodeo_format::{Obj, Value};
use crate::scene::FnvMap;

/// A value of a piece that is the next number of `f`, among values that are texts.
pub const NUM: u32 = u32::MAX;

/// Texts longer than this (in bytes) are not looked up among those sent before.
const LONG: usize = 64;

/// The distinct texts, each numbered by when it was first sent.
struct Texts<'s> {
    at: FnvMap<&'s str, u32>,
    text: String,
    ends: Vec<u32>,
    units: u32,
}

impl<'s> Texts<'s> {
    fn id(&mut self, s: &'s str) -> u32 {
        // a long text (a script, a note) is sent each time it comes: hashing it costs more than sending it again
        let short = s.len() <= LONG;
        if short {
            if let Some(&i) = self.at.get(s) {
                return i;
            }
        }
        let i = self.ends.len() as u32;
        self.text.push_str(s);
        self.units += if s.is_ascii() { s.len() as u32 } else { utf16_len(s) as u32 };
        self.ends.push(self.units);
        if short {
            self.at.insert(s, i);
        }
        i
    }
}

fn opt(s: &Option<String>) -> Value {
    match s {
        Some(s) => Value::Str(s.clone()),
        None => Value::Null,
    }
}

fn strs(list: &[String]) -> Value {
    Value::Arr(list.iter().map(|s| Value::Str(s.clone())).collect())
}

/// The scene as operation 1 sends it (see the header).
pub fn scene_flat(scene: &Scene) -> Value {
    let n = scene.nodes.len();
    let mut t = Texts { at: FnvMap::default(), text: String::new(), ends: Vec::new(), units: 0 };
    t.at.reserve(2 * n + 16);
    let mut u: Vec<u32> = Vec::with_capacity(8 * n + 16);
    let mut f: Vec<f64> = Vec::new();
    u.push(scene.nodes.len() as u32);
    for node in &scene.nodes {
        u.push(t.id(&node.type_));
        u.push(t.id(&node.name));
        u.push(t.id(&node.path));
        u.push(node.parents.len() as u32);
        for p in &node.parents {
            u.push(t.id(p));
        }
        u.push(node.attrs.len() as u32);
        for (key, pieces) in &node.attrs {
            u.push(t.id(key));
            u.push(pieces.len() as u32);
            for piece in pieces {
                f.push(piece.start.unwrap_or(f64::NAN));
                let texts = piece.values.iter().filter(|v| matches!(v, MayaValue::Str(_))).count();
                u.push(piece.values.len() as u32);
                u.push(texts as u32);
                if texts == 0 {
                    for v in &piece.values {
                        if let MayaValue::Num(n) = v {
                            f.push(*n);
                        }
                    }
                } else {
                    for v in &piece.values {
                        match v {
                            MayaValue::Num(n) => {
                                f.push(*n);
                                u.push(NUM);
                            }
                            MayaValue::Str(s) => u.push(t.id(s)),
                        }
                    }
                }
            }
        }
    }
    u.push(scene.connections.len() as u32);
    for (src, dst) in &scene.connections {
        u.push(t.id(src));
        u.push(t.id(dst));
    }
    let units = Obj::new().set("linear", opt(&scene.units.linear)).set("angle", opt(&scene.units.angle)).set("time", opt(&scene.units.time));
    Obj::new()
        .set("format", Value::Str(if scene.binary { "binary" } else { "ascii" }.to_string()))
        .set("version", opt(&scene.version))
        .set("fileInfo", Value::Arr(scene.file_info.iter().map(|(k, v)| Value::Arr(vec![Value::Str(k.clone()), Value::Str(v.clone())])).collect()))
        .set("units", units)
        .set("references", strs(&scene.references))
        .set("requires", strs(&scene.requires))
        .set("unread", Value::Arr(scene.unread.iter().map(|(k, n)| Value::Arr(vec![Value::Str(k.clone()), Value::Num(*n)])).collect()))
        .set("warnings", strs(&scene.warnings))
        .set("text", Value::Str(t.text))
        .set("ends", Value::U32s(t.ends))
        .set("u", Value::U32s(u))
        .set("f", Value::F64s(f))
        .into()
}

/// The texts of a flat scene the TypeScript sends (mayaFlat.ts's flatOfScene): `text` cut at `ends`, which count
/// UTF-16 units.
fn texts_of<'a>(text: &'a str, ends: &[u32]) -> Result<Vec<&'a str>, String> {
    let mut out = Vec::with_capacity(ends.len().min(text.len() + 1));
    let b = text.as_bytes();
    let (mut at, mut units) = (0usize, 0u32);
    for &end in ends {
        let from = at;
        while units < end {
            let c = *b.get(at).ok_or("a flat scene's text is shorter than its ends")?;
            let (bytes, n) = match c {
                0x00..=0x7f => (1, 1),
                0xc0..=0xdf => (2, 1),
                0xe0..=0xef => (3, 1),
                _ => (4, 2),
            };
            at += bytes;
            units += n;
        }
        if units != end {
            return Err("a flat scene's end falls inside a character".into());
        }
        out.push(&text[from..at]);
    }
    Ok(out)
}

fn text_list(v: &Value) -> Vec<String> {
    match v {
        Value::Arr(a) => a.iter().map(|s| s.as_str().unwrap_or("").to_string()).collect(),
        _ => Vec::new(),
    }
}

fn opt_text(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}

/// The numbers of a flat scene, read in order.
struct Reading<'a> {
    u: &'a [u32],
    ui: usize,
    f: &'a [f64],
    fi: usize,
}

impl Reading<'_> {
    fn u(&mut self) -> Result<u32, String> {
        let v = *self.u.get(self.ui).ok_or("a flat scene is cut short")?;
        self.ui += 1;
        Ok(v)
    }
    fn f(&mut self) -> Result<f64, String> {
        let v = *self.f.get(self.fi).ok_or("a flat scene is cut short")?;
        self.fi += 1;
        Ok(v)
    }
}

/// The scene a flat scene from the TypeScript holds (operation 2's input: the layout scene_flat writes, and of the
/// rest only what buildMayaModel reads, `units`, `references` and `warnings`).
pub fn scene_from_flat(input: &Value) -> Result<Scene, String> {
    let text = input.get("text").as_str().unwrap_or("");
    let (Value::U32s(ends), Value::U32s(u), Value::F64s(f)) = (input.get("ends"), input.get("u"), input.get("f")) else {
        return Err("a flat scene lacks its arrays".into());
    };
    let texts = texts_of(text, ends)?;
    let txt = |i: u32| -> Result<&str, String> { texts.get(i as usize).copied().ok_or_else(|| "a flat scene names a text it lacks".to_string()) };
    let mut r = Reading { u, ui: 0, f, fi: 0 };
    let mut scene = Scene::new();
    let units = input.get("units");
    scene.units.linear = opt_text(units.get("linear"));
    scene.units.angle = opt_text(units.get("angle"));
    scene.units.time = opt_text(units.get("time"));
    scene.references = text_list(input.get("references"));
    scene.warnings = text_list(input.get("warnings"));
    for _ in 0..r.u()? {
        let type_ = Text::new(txt(r.u()?)?);
        let name = Text::new(txt(r.u()?)?);
        let path = Text::new(txt(r.u()?)?);
        let parent_count = r.u()?;
        let mut parents = Vec::new();
        for _ in 0..parent_count {
            parents.push(Text::new(txt(r.u()?)?));
        }
        let node = scene.push_node(type_, name, path, parents);
        for _ in 0..r.u()? {
            let key = txt(r.u()?)?;
            for _ in 0..r.u()? {
                let start = r.f()?;
                let count = r.u()? as usize;
                let words = r.u()?;
                let mut values = Vec::with_capacity(count.min(f.len() + u.len()));
                for _ in 0..count {
                    let w = if words == 0 { NUM } else { r.u()? };
                    values.push(if w == NUM { MayaValue::Num(r.f()?) } else { MayaValue::Str(Text::new(txt(w)?)) });
                }
                scene.insert_attr(node, key, if start.is_nan() { None } else { Some(start) }, values.into());
            }
        }
    }
    for _ in 0..r.u()? {
        let src = Text::new(txt(r.u()?)?);
        let dst = Text::new(txt(r.u()?)?);
        scene.connections.push((src, dst));
    }
    Ok(scene)
}
