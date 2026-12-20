//! The STL reader (.stl), as ../../src/read.ts reads it: binary or ASCII, parts per ASCII solid and per binary colour,
//! the VisCAM, SolidView and Materialise colours. read.ts says what each step is for; this follows it line for line,
//! with JavaScript's own number and text rules (rodeo_format::js).

use rodeo_format::js::{self, hypot3, round, split_ws_iter, to_number};
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

/// The skipped counts, in the order a kind was first skipped (the order read.ts's record keeps its keys in).
#[derive(Default)]
struct Skipped {
    counts: Vec<(&'static str, usize)>,
}

impl Skipped {
    fn skip(&mut self, kind: &'static str) {
        match self.counts.iter_mut().find(|(k, _)| *k == kind) {
            Some((_, n)) => *n += 1,
            None => self.counts.push((kind, 1)),
        }
    }

    fn into_obj(self) -> Obj {
        let mut o = Obj::new();
        for (k, n) in self.counts {
            o.put(k, n);
        }
        o
    }
}

/// `reversed.toLocaleString("en")`: digits in threes with commas.
fn grouped(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// `word.toLowerCase() === b` for an ASCII b. A word with a character that is not ASCII can't equal one of these:
/// none of those characters lowercases to the letters here (the Kelvin sign gives a k, and no keyword has one).
fn word_is(word: &str, b: &str) -> bool {
    word.eq_ignore_ascii_case(b)
}

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// `/^\s*solid\b/i` on the first 512 bytes and `/\bfacet\b|\bendsolid\b/i` on the first 4096, both as the text
/// read.ts decodes them as Latin-1 (one character a byte): the only word characters are ASCII letters, digits and
/// `_`, and \s takes the bytes 9 to 13, 32 and 0xa0.
fn looks_ascii(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(512)];
    let mut i = 0;
    while i < head.len() && matches!(head[i], 9..=13 | 32 | 0xa0) {
        i += 1;
    }
    let rest = &head[i..];
    let solid = rest.len() >= 5 && rest[..5].eq_ignore_ascii_case(b"solid") && rest.get(5).is_none_or(|&b| !is_word_byte(b));
    if !solid {
        return false;
    }
    let text = &bytes[..bytes.len().min(4096)];
    let n = text.len();
    (0..n).any(|i| {
        [&b"facet"[..], &b"endsolid"[..]].iter().any(|w| {
            let end = i + w.len();
            end <= n
                && text[i..end].eq_ignore_ascii_case(w)
                && (i == 0 || !is_word_byte(text[i - 1]))
                && (end == n || !is_word_byte(text[end]))
        })
    })
}

/// DataView.getFloat32(at, true), as a number.
fn f32_at(b: &[u8], at: usize) -> f64 {
    f32::from_bits(u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])) as f64
}

/// Whether a facet's stored normal points against its corners' winding (a zero or NaN normal says nothing).
fn against(normal: &[f64; 3], f: &[f64]) -> bool {
    let len = hypot3(normal[0], normal[1], normal[2]);
    if !(len > 1e-6) || !len.is_finite() {
        return false;
    }
    let ux = f[3] - f[0];
    let uy = f[4] - f[1];
    let uz = f[5] - f[2];
    let vx = f[6] - f[0];
    let vy = f[7] - f[1];
    let vz = f[8] - f[2];
    let dot = normal[0] * (uy * vz - uz * vy) + normal[1] * (uz * vx - ux * vz) + normal[2] * (ux * vy - uy * vx);
    dot < 0.0
}

/// A coordinate as a set key: -0 is 0.
fn key_bits(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}

/// True when a face's corners are all apart. The corners are finite (the callers check), so two corners are the same
/// point when their numbers are equal. A few corners are compared pair by pair; more go through a set, so a facet
/// of many corners is not a look at every pair.
fn apart(f: &[f64]) -> bool {
    let n = f.len() / 3;
    if n <= 32 {
        for i in 0..n {
            for j in i + 1..n {
                if f[3 * i] == f[3 * j] && f[3 * i + 1] == f[3 * j + 1] && f[3 * i + 2] == f[3 * j + 2] {
                    return false;
                }
            }
        }
        return true;
    }
    let mut seen: HashSet<(u64, u64, u64)> = HashSet::new();
    for c in f.chunks_exact(3) {
        if !seen.insert((key_bits(c[0]), key_bits(c[1]), key_bits(c[2]))) {
            return false;
        }
    }
    true
}

/// One part of the output, flat: its name, its faces' corners (x, y, z triples, one face after another) and where each
/// face starts in them (with one more at the end), and its colour if it has one.
struct Part {
    name: String,
    xyz: Vec<f64>,
    starts: Vec<u32>,
    color: Option<[f64; 3]>,
}

impl Part {
    fn new(name: String, color: Option<[f64; 3]>) -> Part {
        Part { name, xyz: Vec::new(), starts: vec![0], color }
    }

    fn push(&mut self, face: &[f64]) {
        self.xyz.extend_from_slice(face);
        self.starts.push(self.xyz.len() as u32);
    }

    fn is_empty(&self) -> bool {
        self.starts.len() == 1
    }

    fn into_value(self) -> Value {
        let color = self.color.map(|[r, g, b]| Obj::new().set("r", r).set("g", g).set("b", b));
        Value::from(
            Obj::new()
                .set("name", self.name)
                .set("xyz", Value::F64s(self.xyz))
                .set("starts", Value::U32s(self.starts))
                .set_opt("color", color),
        )
    }
}

/// The warning for facets whose stored normal points against their winding, when there are any.
fn reversed_warning(reversed: usize) -> Option<String> {
    (reversed > 0).then(|| {
        format!(
            "{} {} a stored normal against its winding; the winding is kept",
            grouped(reversed),
            if reversed == 1 { "facet has" } else { "facets have" }
        )
    })
}

/// parseStl(bytes, name): the file's parts, a MeshModel as read.ts gives it, or the message read.ts throws.
pub fn read_stl(bytes: &[u8], name: &str) -> Result<Value, String> {
    let len = bytes.len();
    let count: f64 = if len >= 84 { u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as f64 } else { -1.0 };
    let ascii = looks_ascii(bytes);
    // binary when the count fits the length exactly (some binary writers begin their header "solid" too); when the
    // file is not ASCII, also when it fits with bytes to spare
    let binary = if count >= 0.0 && 84.0 + 50.0 * count == len as f64 {
        true
    } else if ascii {
        false
    } else {
        count >= 0.0 && 84.0 + 50.0 * count <= len as f64
    };
    let mut skipped = Skipped::default();
    let mut reversed = 0usize;

    if binary {
        // Materialise's header colour, when the header starts with "COLOR=": four bytes after it
        let header_colour = if len >= 10 && bytes.starts_with(b"COLOR=") {
            Some([bytes[6] as f64 / 255.0, bytes[7] as f64 / 255.0, bytes[8] as f64 / 255.0])
        } else {
            None
        };
        let mut groups: Vec<Part> = Vec::new();
        let mut by_key: HashMap<Option<[i64; 3]>, usize> = HashMap::new();
        // the count fits the length (checked above), so every facet's 50 bytes are there
        for f in 0..count as usize {
            let at = 84 + 50 * f;
            let face: Vec<f64> = (0..9).map(|k| f32_at(bytes, at + 12 + 4 * k)).collect();
            if !face.iter().all(|x| x.is_finite()) {
                skipped.skip("NaN facet");
                continue;
            }
            if !apart(&face) {
                skipped.skip("degenerate facet");
                continue;
            }
            let normal = [f32_at(bytes, at), f32_at(bytes, at + 4), f32_at(bytes, at + 8)];
            if against(&normal, &face) {
                reversed += 1;
            }
            // the attribute: bit 15 set makes a VisCAM or SolidView colour of the next fifteen bits
            let attribute = u16::from_le_bytes([bytes[at + 48], bytes[at + 49]]) as u32;
            let colour = if attribute & 0x8000 != 0 {
                Some([(attribute & 31) as f64 / 31.0, ((attribute >> 5) & 31) as f64 / 31.0, ((attribute >> 10) & 31) as f64 / 31.0])
            } else {
                header_colour
            };
            let key = colour.map(|c| c.map(|x| round(x * 255.0) as i64));
            let g = match by_key.get(&key) {
                Some(&g) => g,
                None => {
                    groups.push(Part::new(String::new(), colour));
                    by_key.insert(key, groups.len() - 1);
                    groups.len() - 1
                }
            };
            groups[g].push(&face);
        }
        let mut parts: Vec<Part> = groups.into_iter().filter(|p| !p.is_empty()).collect();
        if parts.len() > 1 {
            for (i, p) in parts.iter_mut().enumerate() {
                p.name = format!("{name} {}", i + 1);
            }
        } else {
            for p in parts.iter_mut() {
                p.name = name.to_string();
            }
        }
        return Ok(model(parts, skipped, reversed_warning(reversed)));
    }

    if !ascii {
        return Err("it isn't an STL file".into());
    }
    let text = js::decode_utf8(bytes);
    let mut parts: Vec<Part> = Vec::new();
    let mut part: Option<usize> = None;
    let mut lp: Option<Vec<f64>> = None;
    let mut normal = [0.0f64; 3];
    for raw in js::split_lines(&text) {
        let line = js::trim(raw);
        // line.slice(0, line.search(/\s|$/)).toLowerCase(): the first word
        let end = line.find(js::is_space).unwrap_or(line.len());
        let word = &line[..end];
        // a keyword that matches is five or six ASCII characters, so byte offsets are the text's offsets
        if word_is(word, "solid") {
            let rest = js::trim(&line[5..]);
            let nm = if rest.is_empty() { name } else { rest };
            parts.push(Part::new(nm.to_string(), None));
            part = Some(parts.len() - 1);
        } else if word_is(word, "facet") {
            let t = js::trim(&line[5..]);
            let vals: Vec<f64> = split_ws_iter(t).skip(1).take(3).map(to_number).collect();
            normal = if vals.len() == 3 { [vals[0], vals[1], vals[2]] } else { [0.0, 0.0, 0.0] };
        } else if word_is(word, "outer") {
            lp = Some(Vec::new());
        } else if word_is(word, "vertex") && lp.is_some() {
            let t = js::trim(&line[6..]);
            let v: Vec<f64> = split_ws_iter(t).take(3).map(to_number).collect();
            if v.len() >= 3 {
                if let Some(l) = lp.as_mut() {
                    l.extend_from_slice(&v);
                }
            }
        } else if word_is(word, "endloop") && lp.is_some() {
            let l = lp.take().unwrap_or_default();
            let p = match part {
                Some(p) => p,
                None => {
                    parts.push(Part::new(name.to_string(), None));
                    parts.len() - 1
                }
            };
            part = Some(p);
            if l.len() < 9 {
                skipped.skip("degenerate facet");
            } else if !l.iter().all(|x| x.is_finite()) {
                skipped.skip("NaN facet");
            } else if !apart(&l) {
                skipped.skip("degenerate facet");
            } else {
                if against(&normal, &l) {
                    reversed += 1;
                }
                parts[p].push(&l);
            }
        } else if word_is(word, "endsolid") {
            part = None;
        }
    }
    let parts: Vec<Part> = parts.into_iter().filter(|p| !p.is_empty()).collect();
    Ok(model(parts, skipped, reversed_warning(reversed)))
}

/// The MeshModel: parts, skipped, and warnings when there are any.
fn model(parts: Vec<Part>, skipped: Skipped, warning: Option<String>) -> Value {
    let parts: Vec<Value> = parts.into_iter().map(Part::into_value).collect();
    Value::from(Obj::new().set("parts", parts).set("skipped", skipped.into_obj()).set_opt("warnings", warning.map(|w| vec![w])))
}
