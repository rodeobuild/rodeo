//! The OFF reader (.off), as ../../src/read.ts reads it: OFF, COFF, NOFF, STOFF and 4OFF, each face made triangles
//! (a fan when convex, earcut when not), faces grouped by colour. read.ts says what each step is for; this follows
//! it line for line, with JavaScript's own number and text rules (rodeo_format::js).

use rodeo_format::geometry::{triangulate, Point3};
use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::text::decode_text;
use rodeo_format::{Obj, Value};
use crate::flat::Faces;
use std::collections::HashMap;

/// `line.replace(/#.*$/, "")`: `.` stops at U+2028 and U+2029 and `$` is the end, so a # counts only after the
/// line's last of those.
fn strip_comment(line: &str) -> &str {
    let b = line.as_bytes();
    let Some(first) = b.iter().position(|&c| c == b'#') else {
        return line;
    };
    // U+2028 and U+2029 are E2 80 A8 and E2 80 A9
    let from = b.windows(3).rposition(|w| w[0] == 0xe2 && w[1] == 0x80 && (w[2] == 0xa8 || w[2] == 0xa9)).map_or(0, |i| i + 3);
    if from <= first {
        return &line[..first];
    }
    match b[from..].iter().position(|&c| c == b'#') {
        Some(p) => &line[..from + p],
        None => line,
    }
}

use js::numbers;

/// A colour's key: read.ts keys groups by `${r},${g},${b}`, the same string exactly when the numbers are the same,
/// but for -0, which reads "0" as 0 does (the channels are finite).
fn colour_key([r, g, b]: [f64; 3]) -> [u64; 3] {
    [r, g, b].map(|x| if x == 0.0 { 0 } else { x.to_bits() })
}

/// Number.isInteger
fn is_integer(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// /^(\d+|n)OFF$/
fn is_n_dimensional(kw: &str) -> bool {
    match kw.strip_suffix("OFF") {
        Some("n") => true,
        Some(d) => !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()),
        None => false,
    }
}

/// /^(4?)(ST)?(C)?(N)?OFF$/: Some(whether it is 4OFF) when it matches
fn header(kw: &str) -> Option<bool> {
    let (four, rest) = match kw.strip_prefix('4') {
        Some(r) => (true, r),
        None => (false, kw),
    };
    let rest = rest.strip_prefix("ST").unwrap_or(rest);
    let rest = rest.strip_prefix('C').unwrap_or(rest);
    let rest = rest.strip_prefix('N').unwrap_or(rest);
    (rest == "OFF").then_some(four)
}

struct Group {
    color: Option<[f64; 3]>,
    tris: Faces,
}

/// readOff(bytes, name): the file's parts, a MeshModel as read.ts gives it, or the message read.ts throws.
pub fn read_off(bytes: &[u8], name: &str) -> Result<Value, String> {
    let text = decode_text(bytes);
    let lines: Vec<&str> = js::split_lines(&text).into_iter().map(|l| js::trim(strip_comment(l))).filter(|l| !l.is_empty()).collect();
    if lines.is_empty() {
        return Err("the OFF file is empty".into());
    }
    let line = |i: usize| lines.get(i).copied().unwrap_or("");
    let head = js::split_ws(lines[0]);
    let kw = head[0];
    if is_n_dimensional(kw) && kw != "4OFF" {
        return Err(format!("{kw} (an n-dimensional OFF) is not read: export it as OFF, 4OFF or NOFF"));
    }
    let Some(four) = header(kw) else {
        return Err(format!("not an OFF file: its first line starts \"{kw}\""));
    };
    let dim = if four { 4 } else { 3 };
    let mut cur = 1;
    let mut counts: Vec<f64> = head[1..].iter().map(|t| js::to_number(t)).collect();
    if counts.len() < 3 {
        counts.extend(numbers(line(cur)));
        cur += 1;
    }
    let count = |c: Option<&f64>| c.copied().filter(|&x| is_integer(x) && x >= 0.0);
    let (Some(nv), Some(nf)) = (count(counts.first()), count(counts.get(1))) else {
        return Err(format!("the OFF counts line is not vertex, face and edge counts: \"{}\"", lines[..cur.min(lines.len())].join(" | ")));
    };

    let mut verts: Vec<Point3> = Vec::new();
    let mut v = 0.0;
    while v < nv {
        let t = numbers(line(cur));
        cur += 1;
        if t.len() < dim || t[..dim].iter().any(|x| !x.is_finite()) {
            return Err(format!("vertex {} is not {dim} numbers", s(v + 1.0)));
        }
        let w = if dim == 4 { t[3] } else { 1.0 };
        verts.push(if w != 0.0 && w != 1.0 { [t[0] / w, t[1] / w, t[2] / w] } else { [t[0], t[1], t[2]] });
        v += 1.0;
    }

    let mut short_faces = 0usize;
    let mut groups: Vec<Group> = Vec::new();
    let mut by_key: HashMap<Option<[u64; 3]>, usize> = HashMap::new();
    let mut faces = 0usize;
    let mut degenerate = 0usize;
    let mut f = 0.0;
    while f < nf {
        let raw = line(cur);
        cur += 1;
        let t = numbers(raw);
        let n = t[0];
        if !is_integer(n) || n < 0.0 || (t.len() as f64) < n + 1.0 {
            return Err(format!("face {} lists {} corners but its line has {}: \"{raw}\"", s(f + 1.0), s(n), t.len() - 1));
        }
        let n = n as usize;
        let idx = &t[1..1 + n];
        for &i in idx {
            if !is_integer(i) || i < 0.0 || i >= nv {
                return Err(format!("face {} uses vertex {}, but the file has {} vertices", s(f + 1.0), s(i), s(nv)));
            }
        }
        let rest = &t[1 + n..];
        let color = if rest.len() >= 3 && rest[..3].iter().all(|x| x.is_finite()) {
            let k = if js::max_of(&rest[..3]) > 1.0 { 255.0 } else { 1.0 };
            Some([rest[0] / k, rest[1] / k, rest[2] / k])
        } else {
            None
        };
        f += 1.0;
        if n < 3 {
            short_faces += 1;
            continue;
        }
        faces += 1;
        let pts: Vec<Point3> = idx.iter().map(|&i| verts[i as usize]).collect();
        let key = color.map(colour_key);
        let g = *by_key.entry(key).or_insert_with(|| {
            groups.push(Group { color, tris: Faces::new() });
            groups.len() - 1
        });
        let tris = triangulate(&pts);
        if tris.is_empty() {
            degenerate += 1;
        }
        for [a, b, c] in tris {
            let (pa, pb, pc) = (pts[a], pts[b], pts[c]);
            groups[g].tris.push(&[pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]]);
        }
    }
    if faces == 0 || groups.iter().all(|g| g.tris.is_empty()) {
        return Err("the OFF file has no faces to draw".into());
    }

    let many = groups.len() > 1;
    let mut parts = Vec::new();
    for (k, g) in groups.into_iter().enumerate() {
        if g.tris.is_empty() {
            continue;
        }
        let part = Obj::new()
            .set("name", if many { format!("{name} {}", k + 1) } else { name.to_string() })
            .set("xyz", Value::F64s(g.tris.xyz))
            .set("starts", Value::U32s(g.tris.starts))
            .set_opt("color", g.color.map(|[r, g, b]| Obj::new().set("r", r).set("g", g).set("b", b)));
        parts.push(Value::from(part));
    }
    let mut skipped = Obj::new();
    if short_faces > 0 {
        skipped.put("face", short_faces);
    }
    if degenerate > 0 {
        skipped.put("degenerate face", degenerate);
    }
    let warnings = four.then(|| vec!["4OFF: each vertex was divided by its w".to_string()]);
    Ok(Obj::new().set("parts", parts).set("skipped", skipped).set_opt("warnings", warnings).into())
}
