//! The PLY reader (.ply), as ../../src/read.ts reads it: ASCII and binary (little and big endian) version 1.0 files, parts
//! by colour, textures named by a comment and the picture beside the file, edges as lines, a point cloud as one cloud.
//! read.ts says what each step is for; this follows it line for line, with JavaScript's own number and text rules
//! (rodeo_format::js) and its regular expressions done by hand.

use rodeo_codecs::picture::picture_of;
use rodeo_format::js::{self, num_to_string, pow, split_ws, to_number, trim};
use rodeo_format::text::{base_key, decode_latin1};
use rodeo_format::{Obj, Value};
use crate::flat::{uvs_of, Faces};
use std::collections::{HashMap, HashSet};

/// Most parts a file's faces are split into by colour; the faces of the rest join the nearest part.
const MAX_COLOUR_PARTS: usize = 16;
/// Steps per colour channel when grouping faces by colour: 4 × 4 × 4 cells.
const COLOUR_STEPS: f64 = 4.0;
/// How much of the file is searched for the end of its header.
const HEADER_LIMIT: usize = 1 << 20;
const ENDS: &str = "it ends before all its values";

/// A PLY scalar's type.
#[derive(Clone, Copy, PartialEq)]
enum Ty {
    I8,
    U8,
    I16,
    U16,
    I32,
    U32,
    F32,
    F64,
}

/// PLY's type names, with their aliases (TYPES in read.ts).
fn ty_of(name: &str) -> Option<Ty> {
    Some(match name {
        "char" | "int8" => Ty::I8,
        "uchar" | "uint8" => Ty::U8,
        "short" | "int16" => Ty::I16,
        "ushort" | "uint16" => Ty::U16,
        "int" | "int32" => Ty::I32,
        "uint" | "uint32" => Ty::U32,
        "float" | "float32" => Ty::F32,
        "double" | "float64" => Ty::F64,
        _ => return None,
    })
}

impl Ty {
    fn size(self) -> usize {
        match self {
            Ty::I8 | Ty::U8 => 1,
            Ty::I16 | Ty::U16 => 2,
            Ty::I32 | Ty::U32 | Ty::F32 => 4,
            Ty::F64 => 8,
        }
    }

    /// The value a colour channel of this type has at full (127 for a char, 255 for a byte, 65535 for an unsigned
    /// short, 1 for a float).
    fn full(self) -> f64 {
        match self {
            Ty::I8 => 127.0,
            Ty::U8 | Ty::I16 | Ty::I32 | Ty::U32 => 255.0,
            Ty::U16 => 65535.0,
            Ty::F32 | Ty::F64 => 1.0,
        }
    }

    /// The value at byte `at` of `b` (which holds `size()` bytes there), in the given byte order.
    fn read(self, b: &[u8], at: usize, little: bool) -> f64 {
        let n = self.size();
        let mut a = [0u8; 8];
        a[..n].copy_from_slice(&b[at..at + n]);
        if !little {
            a[..n].reverse();
        }
        match self {
            Ty::I8 => a[0] as i8 as f64,
            Ty::U8 => a[0] as f64,
            Ty::I16 => i16::from_le_bytes([a[0], a[1]]) as f64,
            Ty::U16 => u16::from_le_bytes([a[0], a[1]]) as f64,
            Ty::I32 => i32::from_le_bytes([a[0], a[1], a[2], a[3]]) as f64,
            Ty::U32 => u32::from_le_bytes([a[0], a[1], a[2], a[3]]) as f64,
            Ty::F32 => f32::from_bits(u32::from_le_bytes([a[0], a[1], a[2], a[3]])) as f64,
            Ty::F64 => f64::from_bits(u64::from_le_bytes(a)),
        }
    }
}

/// A property: a scalar, or a list (its count type says how many items, `ty` what each is).
struct Prop {
    name: String,
    ty: Ty,
    count: Option<Ty>,
}

struct Element {
    name: String,
    count: f64,
    props: Vec<Prop>,
}

#[derive(Clone, Copy, PartialEq)]
enum Format {
    Ascii,
    Little,
    Big,
}

struct Header {
    format: Format,
    elements: Vec<Element>,
    /// where the body starts, in bytes
    body: usize,
    /// the picture a `comment TextureFile` line names, as written
    texture: Option<String>,
}

/// The values of the body, read in turn: a binary body's bytes, or an ASCII body's numbers.
enum Vals<'a> {
    Bin { b: &'a [u8], at: usize, little: bool },
    Ascii { text: &'a str, at: usize },
}

/// `/\S+/g` from `at`: the next run of characters that are not white space, moving `at` past it.
fn next_token<'a>(text: &'a str, at: &mut usize) -> Option<&'a str> {
    let rest = &text[*at..];
    let start = rest.char_indices().find(|&(_, c)| !js::is_space(c))?.0;
    let from = &rest[start..];
    let len = from.char_indices().find(|&(_, c)| js::is_space(c)).map_or(from.len(), |(i, _)| i);
    *at += start + len;
    Some(&from[..len])
}

impl Vals<'_> {
    /// Whether the rest of the current ASCII line holds no more values (a list missing from its line); never for a binary body.
    fn line_ends(&self) -> bool {
        match self {
            Vals::Bin { .. } => false,
            Vals::Ascii { text, at } => {
                let rest = &text.as_bytes()[*at..];
                let end = rest.iter().position(|&c| !(c == b' ' || c == b'\t' || c == b'\r')).unwrap_or(rest.len());
                end == rest.len() || rest[end] == b'\n'
            }
        }
    }

    /// One value of type `t`: refused where the body runs out, or where an ASCII token is not a number.
    fn next(&mut self, t: Ty) -> Result<f64, String> {
        match self {
            Vals::Bin { b, at, little } => {
                if *at + t.size() > b.len() {
                    return Err(ENDS.into());
                }
                let v = t.read(b, *at, *little);
                *at += t.size();
                Ok(v)
            }
            Vals::Ascii { text, at } => {
                let tok = next_token(text, at).ok_or(ENDS)?;
                let v = to_number(tok);
                if v.is_nan() {
                    return Err(format!("it has a value that isn't a number, \"{tok}\""));
                }
                Ok(v)
            }
        }
    }
}

/// Number.isInteger
fn is_integer(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// A list's length, read from its count type: a whole number, not negative.
fn list_length(v: &mut Vals, count: Ty) -> Result<f64, String> {
    let n = v.next(count)?;
    if !is_integer(n) || n < 0.0 {
        return Err("it has a list with a bad length".into());
    }
    Ok(n)
}

/// Reads past one property of an item: a scalar, or a list and its items.
fn skip_prop(prop: &Prop, v: &mut Vals) -> Result<(), String> {
    match prop.count {
        None => {
            v.next(prop.ty)?;
        }
        Some(c) => {
            let n = list_length(v, c)?;
            let mut k = 0.0;
            while k < n {
                v.next(prop.ty)?;
                k += 1.0;
            }
        }
    }
    Ok(())
}

/// `line.split(/\r?\n/)`: the lines, each of the ones ended by a line feed losing one carriage return before it.
fn split_lines_crlf(text: &str) -> Vec<&str> {
    let mut out: Vec<&str> = text.split('\n').collect();
    let last = out.len() - 1;
    for line in out.iter_mut().take(last) {
        if let Some(stripped) = line.strip_suffix('\r') {
            *line = stripped;
        }
    }
    out
}

/// `/^end_header[ \t\r]*\n/m` on the file's bytes (read a byte to a character, as the header is): the first line that
/// is that, as (its index, the length of the match). The indexes are offsets in the file, not in the decoded text.
fn find_end_header(b: &[u8]) -> Option<(usize, usize)> {
    (0..b.len()).find_map(|p| {
        let at_line_start = p == 0 || b[p - 1] == b'\n' || b[p - 1] == b'\r';
        if !at_line_start || !b[p..].starts_with(b"end_header") {
            return None;
        }
        let mut q = p + 10;
        while q < b.len() && matches!(b[q], b' ' | b'\t' | b'\r') {
            q += 1;
        }
        (q < b.len() && b[q] == b'\n').then_some((p, q + 1 - p))
    })
}

/// `/^comment\s+texturefile\s+(.+?)\s*$/i` on a trimmed line: the capture, or None. The capture cannot hold a line
/// terminator (`.` does not match one), and a trimmed line ends in no white space, so one in the middle is no match.
fn texture_line(t: &str) -> Option<&str> {
    let b = t.as_bytes();
    if b.len() < 7 || !b[..7].eq_ignore_ascii_case(b"comment") {
        return None;
    }
    let r1 = t[7..].trim_start_matches(js::is_space);
    if r1.len() == t.len() - 7 {
        return None;
    }
    if r1.len() < 11 || !r1.as_bytes()[..11].eq_ignore_ascii_case(b"texturefile") {
        return None;
    }
    let r2 = &r1[11..];
    let r3 = r2.trim_start_matches(js::is_space);
    if r3.len() == r2.len() {
        return None;
    }
    let cap = r3.trim_end_matches(js::is_space);
    if cap.is_empty() || cap.contains(['\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    Some(cap)
}

/// `Number(w[i])` for a word that may be missing (undefined is NaN).
fn num_at(w: &[&str], i: usize) -> f64 {
    w.get(i).map_or(f64::NAN, |t| to_number(t))
}

/// The header: the format and the elements with their properties; comment and obj_info lines are ignored.
fn read_header(bytes: &[u8]) -> Result<Header, String> {
    let head = &bytes[..bytes.len().min(HEADER_LIMIT)];
    // "ply", blanks (space or tab) and the line end: a magic line with trailing blanks is read as the magic (ply/src/read.ts)
    let mut j = 3usize;
    if head.starts_with(b"ply") {
        while j < head.len() && (head[j] == b' ' || head[j] == b'\t') {
            j += 1;
        }
    }
    let magic_ok = head.starts_with(b"ply") && (head.get(j) == Some(&b'\n') || (head.get(j) == Some(&b'\r') && head.get(j + 1) == Some(&b'\n')));
    if !magic_ok {
        return Err("it isn't a PLY file".into());
    }
    let Some((end_index, end_len)) = find_end_header(head) else {
        return Err("it has no end_header line".into());
    };
    let text = decode_latin1(&head[..end_index]);
    let mut format: Option<Format> = None;
    let mut texture: Option<String> = None;
    let mut elements: Vec<Element> = Vec::new();
    for line in split_lines_crlf(&text).into_iter().skip(1) {
        let trimmed = trim(line);
        let w = split_ws(trimmed);
        if texture.is_none() {
            if let Some(cap) = texture_line(trimmed) {
                texture = Some(cap.to_string());
            }
        }
        match w[0] {
            "format" => {
                if num_at(&w, 2) != 1.0 {
                    return Err(format!("it is PLY version {}; only 1.0 is read", w.get(2).copied().unwrap_or("")));
                }
                format = match w.get(1).copied().unwrap_or("") {
                    "ascii" => Some(Format::Ascii),
                    "binary_little_endian" => Some(Format::Little),
                    "binary_big_endian" => Some(Format::Big),
                    _ => None,
                };
                if format.is_none() {
                    return Err(format!("it has an unknown format, \"{}\"", w.get(1).copied().unwrap_or("")));
                }
            }
            "element" => {
                let count = num_at(&w, 2);
                if w.get(1).is_none_or(|s| s.is_empty()) || !is_integer(count) || count < 0.0 {
                    return Err(format!("it has a bad element line, \"{trimmed}\""));
                }
                elements.push(Element { name: w[1].to_string(), count, props: Vec::new() });
            }
            "property" => {
                let Some(el) = elements.last_mut() else {
                    return Err("it has a property before any element".into());
                };
                if w.get(1) == Some(&"list") {
                    let count = ty_of(w.get(2).copied().unwrap_or(""));
                    let ty = ty_of(w.get(3).copied().unwrap_or(""));
                    let name = w.get(4).copied().unwrap_or("");
                    match (count, ty) {
                        (Some(c), Some(t)) if !name.is_empty() => el.props.push(Prop { name: name.to_string(), ty: t, count: Some(c) }),
                        _ => return Err(format!("it has an unknown list property, \"{trimmed}\"")),
                    }
                } else {
                    let ty = ty_of(w.get(1).copied().unwrap_or(""));
                    let name = w.get(2).copied().unwrap_or("");
                    match ty {
                        Some(t) if !name.is_empty() => el.props.push(Prop { name: name.to_string(), ty: t, count: None }),
                        _ => return Err(format!("it has an unknown property, \"{trimmed}\"")),
                    }
                }
            }
            _ => {}
        }
    }
    let Some(format) = format else {
        return Err("it has no format line".into());
    };
    Ok(Header { format, elements, body: end_index + end_len, texture })
}

/// The 0..1 value of a colour or alpha: NaN and infinities are 0, the rest clamped.
fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::min(1.0, js::max(0.0, v))
    } else {
        0.0
    }
}

/// A vertex property's slot: x, y, z, then red, green and blue (r, g and b too), alpha, and the texture's u and v.
fn slot_of(name: &str) -> Option<i32> {
    Some(match name {
        "x" => 0,
        "y" => 1,
        "z" => 2,
        "red" | "r" | "diffuse_red" => 3,
        "green" | "g" | "diffuse_green" => 4,
        "blue" | "b" | "diffuse_blue" => 5,
        "alpha" | "a" => 6,
        "s" | "u" | "texture_u" | "texture_s" => 7,
        "t" | "v" | "texture_v" | "texture_t" => 8,
        _ => return None,
    })
}

/// A face or edge property's slot: red, green, blue and alpha.
fn colour_slot(name: &str) -> Option<i32> {
    Some(match name {
        "red" | "r" => 0,
        "green" | "g" => 1,
        "blue" | "b" => 2,
        "alpha" | "a" => 3,
        _ => return None,
    })
}

/// The vertex positions (x, y, z per vertex) and, where the vertices have them, their 0..1 red, green and blue,
/// alpha, and texture u and v. The arrays grow as the vertices are read.
struct Positions {
    count: f64,
    xyz: Vec<f64>,
    rgb: Option<Vec<f64>>,
    alpha: Option<Vec<f64>>,
    uv: Option<Vec<f64>>,
    /// the intensity as the file gives it, when the vertices have one and no colours; intensity_full is its scalar's full value
    intensity: Option<Vec<f64>>,
    intensity_full: f64,
    /// the vertices have no z property: z is 0
    no_z: bool,
    /// vertices whose list was missing from their line (an ASCII body): taken as empty lists
    empty_lists: usize,
}

/// The vertex properties a point cloud's intensity is read from, in the order a file names them (ply/src/read.ts's INTENSITY_PROPS).
fn is_intensity_prop(name: &str) -> bool {
    matches!(name, "intensity" | "scalar_Intensity" | "reflectance")
}

fn read_vertices(el: &Element, v: &mut Vals) -> Result<Positions, String> {
    let slot: Vec<i32> = el.props.iter().map(|p| if p.count.is_some() { -1 } else { slot_of(&p.name).unwrap_or(-1) }).collect();
    // x and y are needed; a file of x and y alone (no z property) is read at z 0, as assimp reads it
    for s in 0..2 {
        if !slot.contains(&s) {
            return Err("it has no x, y and z vertex positions".into());
        }
    }
    let no_z = !slot.contains(&2);
    let mut empty_lists = 0usize;
    let coloured = [3, 4, 5].iter().all(|s| slot.contains(s));
    let has_alpha = slot.contains(&6);
    let has_uv = slot.contains(&7) && slot.contains(&8);
    // an intensity is kept only where the vertices have no colours (a coloured cloud shows its colours)
    let i_prop: Option<usize> = if coloured { None } else { el.props.iter().position(|p| p.count.is_none() && is_intensity_prop(&p.name)) };
    let mut out = Positions {
        count: el.count,
        xyz: Vec::new(),
        rgb: coloured.then(Vec::new),
        alpha: has_alpha.then(Vec::new),
        uv: has_uv.then(Vec::new),
        intensity: i_prop.map(|_| Vec::new()),
        intensity_full: i_prop.map_or(1.0, |p| el.props[p].ty.full()),
        no_z,
        empty_lists: 0,
    };
    let mut i = 0.0;
    while i < el.count {
        let mut p3 = [0.0f64; 3];
        let mut c3 = [0.0f64; 3];
        let mut a1 = 0.0f64;
        let mut t2 = [0.0f64; 2];
        let mut i1 = 0.0f64;
        for (p, prop) in el.props.iter().enumerate() {
            let s = slot[p];
            if Some(p) == i_prop {
                i1 = v.next(prop.ty)?;
                continue;
            }
            if prop.count.is_some() && v.line_ends() {
                // a list the line does not hold (a Blender 2.77 export's vertex list, issue #4866): an empty list
                empty_lists += 1;
                continue;
            }
            if prop.count.is_some() || s < 0 {
                skip_prop(prop, v)?;
                continue;
            }
            let x = v.next(prop.ty)?;
            match s {
                0..=2 => p3[s as usize] = x,
                3..=5 => c3[(s - 3) as usize] = clamp01(x / prop.ty.full()),
                6 => a1 = clamp01(x / prop.ty.full()),
                _ => t2[(s - 7) as usize] = x,
            }
        }
        out.xyz.extend_from_slice(&p3);
        if let Some(rgb) = out.rgb.as_mut() {
            rgb.extend_from_slice(&c3);
        }
        if let Some(alpha) = out.alpha.as_mut() {
            alpha.push(a1);
        }
        if let Some(uv) = out.uv.as_mut() {
            uv.extend_from_slice(&t2);
        }
        if let Some(iv) = out.intensity.as_mut() {
            iv.push(i1);
        }
        i += 1.0;
    }
    out.empty_lists = empty_lists;
    Ok(out)
}

/// A face as read: its corners' vertex indices, and its own colour, alpha and texture coordinates where it has them.
struct Poly {
    corners: Vec<f64>,
    rgb: Option<[f64; 3]>,
    alpha: Option<f64>,
    /// u, v at each corner
    uv: Option<Vec<f64>>,
}

/// The faces, each with its index list read as it is (checked later), its own colour when the element has red,
/// green and blue, its alpha, and its texture coordinate list.
fn read_faces(el: &Element, v: &mut Vals, index: Option<usize>, polys: &mut Vec<Poly>) -> Result<(), String> {
    let colour: Vec<i32> = el.props.iter().map(|p| if p.count.is_some() { -1 } else { colour_slot(&p.name).unwrap_or(-1) }).collect();
    let coloured = [0, 1, 2].iter().all(|s| colour.contains(s));
    let texcoord = el.props.iter().position(|p| p.count.is_some() && (p.name == "texcoord" || p.name == "texture_coordinates"));
    let mut i = 0.0;
    while i < el.count {
        let mut poly = Poly { corners: Vec::new(), rgb: None, alpha: None, uv: None };
        let mut rgb = [0.0f64; 3];
        for (p, prop) in el.props.iter().enumerate() {
            if Some(p) == index && prop.count.is_some() {
                let n = list_length(v, prop.count.unwrap_or(Ty::U8))?;
                let mut k = 0.0;
                while k < n {
                    poly.corners.push(v.next(prop.ty)?);
                    k += 1.0;
                }
            } else if Some(p) == texcoord && prop.count.is_some() {
                let n = list_length(v, prop.count.unwrap_or(Ty::U8))?;
                let mut uv = Vec::new();
                let mut k = 0.0;
                while k < n {
                    uv.push(v.next(prop.ty)?);
                    k += 1.0;
                }
                poly.uv = Some(uv);
            } else if prop.count.is_none() && colour[p] >= 0 {
                let x = clamp01(v.next(prop.ty)? / prop.ty.full());
                if colour[p] == 3 {
                    poly.alpha = Some(x);
                } else {
                    rgb[colour[p] as usize] = x;
                }
            } else {
                skip_prop(prop, v)?;
            }
        }
        if coloured {
            poly.rgb = Some(rgb);
        }
        polys.push(poly);
        i += 1.0;
    }
    Ok(())
}

/// The edge element: each edge's two vertex indices (`vertex1` and `vertex2`), as read (checked later).
fn read_edges(el: &Element, v: &mut Vals, edges: &mut Vec<[f64; 2]>) -> Result<(), String> {
    let a = el.props.iter().position(|p| p.count.is_none() && p.name == "vertex1");
    let b = el.props.iter().position(|p| p.count.is_none() && p.name == "vertex2");
    let mut i = 0.0;
    while i < el.count {
        let mut ends = [-1.0f64, -1.0];
        for (p, prop) in el.props.iter().enumerate() {
            if prop.count.is_some() || (Some(p) != a && Some(p) != b) {
                skip_prop(prop, v)?;
            } else {
                ends[if Some(p) == a { 0 } else { 1 }] = v.next(prop.ty)?;
            }
        }
        edges.push(ends);
        i += 1.0;
    }
    Ok(())
}

/// Whether an element is the edge list: named `edge`, with `vertex1` and `vertex2`.
fn is_edges(el: &Element) -> bool {
    el.name == "edge" && el.props.iter().any(|p| p.name == "vertex1") && el.props.iter().any(|p| p.name == "vertex2")
}

/// The position of a face element's vertex index list among its properties.
fn index_of(el: &Element) -> Option<usize> {
    el.props.iter().position(|p| p.count.is_some() && (p.name == "vertex_indices" || p.name == "vertex_index"))
}

/// A face's corners as x, y, z triples, from its vertex indices.
fn corners(f: &[f64], xyz: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(f.len() * 3);
    for &v in f {
        let i = v as usize * 3;
        out.extend_from_slice(&xyz[i..i + 3]);
    }
    out
}

/// A face read and checked: its corners and its colour (0..1 red, green, blue and alpha), when the file gives one.
struct Face {
    corners: Vec<f64>,
    rgba: Option<[f64; 4]>,
}

/// `a.reduce((s, v, k) => s + (v - b[k]) ** 2, 0)`.
fn dist2(a: [f64; 3], b: [f64; 3]) -> f64 {
    let mut s = 0.0;
    for k in 0..3 {
        s += pow(a[k] - b[k], 2.0);
    }
    s
}

/// `key` as a cell of the colour grid: the three channels, each in four steps.
fn cell_of(c: &[f64; 4]) -> i64 {
    let mut key = 0i64;
    for &v in &c[..3] {
        key = key * COLOUR_STEPS as i64 + js::min(COLOUR_STEPS - 1.0, (v * COLOUR_STEPS).floor()) as i64;
    }
    key
}

/// The faces in parts by colour (byColour in read.ts): the 16 fullest cells are parts, the faces of any other cell join
/// the part whose mean colour is nearest, each part takes the mean colour of its faces and their mean alpha as its
/// opacity when that is under 1, and parts are numbered in the order their first faces come.
fn by_colour(name: &str, faces: &[Face], xyz: &[f64]) -> Vec<Value> {
    let colours: Vec<[f64; 4]> = faces.iter().map(|f| f.rgba.unwrap_or([0.5, 0.5, 0.5, 1.0])).collect();
    let cells_of: Vec<i64> = colours.iter().map(cell_of).collect();
    // each cell: its key, its face count and its sums of the four channels, in the order the cells first come
    let mut cells: Vec<(i64, usize, [f64; 4])> = Vec::new();
    let mut cell_index: HashMap<i64, usize> = HashMap::new();
    for (i, colour) in colours.iter().enumerate() {
        let key = cells_of[i];
        let j = match cell_index.get(&key) {
            Some(&j) => j,
            None => {
                cells.push((key, 0, [0.0; 4]));
                cell_index.insert(key, cells.len() - 1);
                cells.len() - 1
            }
        };
        cells[j].1 += 1;
        for k in 0..4 {
            cells[j].2[k] += colour[k];
        }
    }
    let mean = |c: &(i64, usize, [f64; 4])| -> [f64; 3] {
        let n = c.1 as f64;
        [c.2[0] / n, c.2[1] / n, c.2[2] / n]
    };
    let mut ranked = cells.clone();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let kept_n = ranked.len().min(MAX_COLOUR_PARTS);
    let kept: Vec<([f64; 3], i64)> = ranked[..kept_n].iter().map(|c| (mean(c), c.0)).collect();
    let mut part_of: HashMap<i64, usize> = HashMap::new();
    for (i, k) in kept.iter().enumerate() {
        part_of.insert(k.1, i);
    }
    for c in &ranked[kept_n..] {
        let m = mean(c);
        let mut best = 0;
        for i in 1..kept.len() {
            if dist2(kept[i].0, m) < dist2(kept[best].0, m) {
                best = i;
            }
        }
        part_of.insert(c.0, best);
    }
    // numbered in the order their first faces come
    let mut order: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<(Faces, [f64; 4])> = Vec::new();
    for (i, face) in faces.iter().enumerate() {
        let p = part_of[&cells_of[i]];
        let id = match order.get(&p) {
            Some(&id) => id,
            None => {
                groups.push((Faces::new(), [0.0; 4]));
                order.insert(p, groups.len() - 1);
                groups.len() - 1
            }
        };
        let g = &mut groups[id];
        g.0.push(&corners(&face.corners, xyz));
        for k in 0..4 {
            g.1[k] += colours[i][k];
        }
    }
    let named = groups.len() > 1;
    groups
        .into_iter()
        .enumerate()
        .map(|(i, (faces_of, sum))| {
            let n = faces_of.len() as f64;
            let opacity = sum[3] / n;
            let mut part = Obj::new()
                .set("name", if named { format!("{name} {}", i + 1) } else { name.to_string() })
                .set("xyz", Value::F64s(faces_of.xyz))
                .set("starts", Value::U32s(faces_of.starts))
                .set("color", Obj::new().set("r", sum[0] / n).set("g", sum[1] / n).set("b", sum[2] / n));
            if opacity < 0.999 {
                part.put("opacity", js::max(0.0, opacity));
            }
            Value::from(part)
        })
        .collect()
}

/// `s.replace(/\.[^.]+$/, "")`: the name without its last extension.
fn strip_extension(s: &str) -> &str {
    match s.rfind('.') {
        Some(i) if i + 1 < s.len() => &s[..i],
        _ => s,
    }
}

/// `group_digits(n.toLocaleString("en"))` for a whole number's text.
fn grouped(digits: &str) -> String {
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn key_bits(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}

/// Whether a vertex index is one of the vertices, with finite positions.
fn usable(xyz: &[f64], nv: f64, v: f64) -> bool {
    if !(is_integer(v) && v >= 0.0 && v < nv) {
        return false;
    }
    let i = v as usize * 3;
    xyz[i].is_finite() && xyz[i + 1].is_finite() && xyz[i + 2].is_finite()
}

/// parsePly(bytes, name, files): the file's parts, a MeshModel as read.ts gives it, or the message read.ts throws.
/// `files` is the Map of the picked files, by name (Uint8Arrays).
pub fn read_ply(bytes: &[u8], name: &str, files: &[(&str, &[u8])]) -> Result<Value, String> {
    let h = read_header(bytes)?;
    let text_owned = if h.format == Format::Ascii { js::decode_utf8(&bytes[h.body..]) } else { String::new() };
    let mut vals = match h.format {
        Format::Ascii => Vals::Ascii { text: &text_owned, at: 0 },
        Format::Little => Vals::Bin { b: bytes, at: h.body, little: true },
        Format::Big => Vals::Bin { b: bytes, at: h.body, little: false },
    };
    let els = &h.elements;
    let vertex_idx = els.iter().position(|e| e.name == "vertex");
    // the first face element with an index list (the vertex element's own list is not a face's)
    let face_idx = els.iter().enumerate().position(|(i, e)| Some(i) != vertex_idx && index_of(e).is_some());
    let edge_idx = els.iter().position(is_edges);
    // the element names key this (a name like __proto__ is a key of its own, as Object.create(null) gives it)
    let mut skipped = Obj::new();
    let mut polys: Vec<Poly> = Vec::new();
    let mut edge_list: Vec<[f64; 2]> = Vec::new();
    let mut vertices: Option<Positions> = None;
    // the warnings of the vertex element, which come first (read_vertices' notes, as read.ts gives them)
    let mut early_warnings: Vec<String> = Vec::new();
    for (i, el) in els.iter().enumerate() {
        if Some(i) == vertex_idx {
            let read = read_vertices(el, &mut vals)?;
            if read.no_z {
                early_warnings.push("the vertices have no z: it is taken as 0".into());
            }
            if read.empty_lists > 0 {
                let n = read.empty_lists;
                early_warnings.push(if n == 1 {
                    format!("{} vertex list is missing from its line: taken as empty", grouped(&num_to_string(n as f64)))
                } else {
                    format!("{} vertex lists are missing from their line: taken as empty", grouped(&num_to_string(n as f64)))
                });
            }
            vertices = Some(read);
        } else if Some(i) == face_idx {
            read_faces(el, &mut vals, index_of(el), &mut polys)?;
        } else if Some(i) == edge_idx {
            read_edges(el, &mut vals, &mut edge_list)?;
        } else {
            // an element with no properties has nothing to read, however many items it counts
            if !el.props.is_empty() {
                let mut k = 0.0;
                while k < el.count {
                    for prop in &el.props {
                        skip_prop(prop, &mut vals)?;
                    }
                    k += 1.0;
                }
            }
            if el.count != 0.0 {
                skipped.put(&el.name, el.count);
            }
        }
    }
    let Some(vertices) = vertices else {
        return Err("it has no vertices".into());
    };
    let nv = vertices.count;
    let xyz = &vertices.xyz;
    let ok = |v: f64| usable(xyz, nv, v);

    // the faces, with a colour each: the face's own, else its first corner's
    let mut faces: Vec<Face> = Vec::new();
    let mut face_uvs: Vec<Option<Vec<f64>>> = Vec::new();
    let mut coloured = false;
    let mut bad = 0usize;
    for f in polys {
        let c = &f.corners;
        let mut seen: HashSet<u64> = HashSet::new();
        let distinct = c.iter().all(|&x| seen.insert(key_bits(x)));
        if !(c.len() >= 3 && distinct && c.iter().all(|&x| ok(x))) {
            bad += 1;
            continue;
        }
        let first = c[0] as usize;
        let rgb_of: Option<[f64; 3]> = f.rgb.or_else(|| vertices.rgb.as_ref().map(|r| [r[3 * first], r[3 * first + 1], r[3 * first + 2]]));
        let a = f.alpha.unwrap_or_else(|| vertices.alpha.as_ref().map_or(1.0, |al| al[first]));
        let tinted = rgb_of.is_some() || a < 1.0;
        if tinted {
            coloured = true;
        }
        let rgba = tinted.then(|| {
            let [r, g, b] = rgb_of.unwrap_or([0.5, 0.5, 0.5]);
            [r, g, b, a]
        });
        // a face's own texcoord list (u, v at a corner) wins over its vertices' u and v
        let uvs = match &f.uv {
            Some(u) if u.len() >= 2 * c.len() => Some(u[..2 * c.len()].to_vec()),
            _ => vertices.uv.as_ref().map(|uv| {
                let mut out = Vec::with_capacity(2 * c.len());
                for &v in c {
                    let i = v as usize * 2;
                    out.push(uv[i]);
                    out.push(uv[i + 1]);
                }
                out
            }),
        };
        faces.push(Face { corners: f.corners, rgba });
        face_uvs.push(uvs);
    }
    if bad > 0 {
        skipped.put("bad face", bad);
    }

    // the picture the texture coordinates map, when it came with the file
    let mut textures: Vec<Value> = Vec::new();
    let mut warnings: Vec<String> = early_warnings;
    let mapped = !face_uvs.is_empty() && face_uvs.iter().all(|u| u.as_ref().is_some_and(|u| u.iter().all(|x| x.is_finite())));
    if let (true, Some(tex)) = (mapped, h.texture.as_deref()) {
        let key = base_key(tex);
        let image: Option<&[u8]> = files
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| *v)
            .or_else(|| files.iter().find(|(k, _)| base_key(k) == key).map(|(_, v)| *v));
        match image.and_then(|im| picture_of(im, tex)) {
            Some((img, mime)) => textures.push(
                Obj::new().set("name", strip_extension(tex)).set("image", img).set("mime", mime).set("size", 1u32).into(),
            ),
            None => warnings.push(if image.is_some() {
                format!("{tex} is not a PNG, JPEG, GIF, WebP, BMP or TGA picture, so the faces are untextured")
            } else {
                format!("pick {tex} with the .ply for its texture")
            }),
        }
    }

    let parts: Vec<Value> = if !textures.is_empty() {
        let mut flat = Faces::new();
        for f in &faces {
            flat.push(&corners(&f.corners, xyz));
        }
        let uv_lists: Vec<Vec<f64>> = face_uvs.iter().map(|u| u.clone().unwrap_or_default()).collect();
        let uvs = uvs_of(&uv_lists, &flat.starts);
        vec![Obj::new()
            .set("name", name)
            .set("xyz", Value::F64s(flat.xyz))
            .set("starts", Value::U32s(flat.starts))
            .set("texture", 0u32)
            .set("uvs", Value::F64s(uvs.uvs))
            .set_opt("uvStarts", uvs.uv_starts.map(Value::U32s))
            .into()]
    } else if coloured {
        by_colour(name, &faces, xyz)
    } else if !faces.is_empty() {
        let mut flat = Faces::new();
        for f in &faces {
            flat.push(&corners(&f.corners, xyz));
        }
        vec![Obj::new().set("name", name).set("xyz", Value::F64s(flat.xyz)).set("starts", Value::U32s(flat.starts)).into()]
    } else {
        Vec::new()
    };

    // edges as lines
    let mut lines: Vec<Value> = Vec::new();
    let mut bad_edges = 0usize;
    for [a, b] in edge_list {
        if a != b && ok(a) && ok(b) {
            lines.push(Obj::new().set("points", corners(&[a, b], xyz)).set("closed", false).into());
        } else {
            bad_edges += 1;
        }
    }
    if bad_edges > 0 {
        skipped.put("bad edge", bad_edges);
    }

    // vertices and nothing else: a point cloud, one object of its points with their colours
    let mut clouds: Vec<Value> = Vec::new();
    let face_count = face_idx.map_or(0.0, |i| els[i].count);
    let edge_count = edge_idx.map_or(0.0, |i| els[i].count);
    if face_count == 0.0 && edge_count == 0.0 && nv != 0.0 {
        let stride = cloud_stride(nv, CLOUD_POINTS_MAX);
        if stride > 1.0 {
            warnings.push(format!("kept 1 in {} of the {} points", num_to_string(stride), grouped(&num_to_string(nv))));
        }
        let mut at: Vec<f64> = Vec::new();
        let mut colours: Option<Vec<u8>> = vertices.rgb.as_ref().map(|_| Vec::new());
        // the intensity in 0 to 65535 (ply/src/read.ts): a value by its type's full one (a float by 1, a byte by 255), or, when
        // the cloud goes past that or under 0, by the cloud's own range
        let mut lo = 0.0;
        let mut hi = vertices.intensity_full;
        if let Some(iv) = vertices.intensity.as_ref() {
            let mut top = f64::NEG_INFINITY;
            let mut low = f64::INFINITY;
            for &x in iv {
                if x > top {
                    top = x;
                }
                if x < low {
                    low = x;
                }
            }
            if top > vertices.intensity_full || low < 0.0 {
                lo = low;
                hi = top;
            }
        }
        let mut ints: Vec<u16> = Vec::new();
        let mut i = 0.0;
        while i < nv {
            if ok(i) {
                let k = i as usize * 3;
                at.extend_from_slice(&xyz[k..k + 3]);
                if let Some(iv) = vertices.intensity.as_ref() {
                    let t = if hi > lo { (iv[i as usize] - lo) / (hi - lo) } else { 0.0 };
                    let c = js::round(t * 65535.0);
                    ints.push(if c.is_nan() { 0 } else { c.clamp(0.0, 65535.0) as u16 });
                }
                if let (Some(into), Some(rgb)) = (colours.as_mut(), vertices.rgb.as_ref()) {
                    // Math.round(v * 255) stored in a Uint8Array: v is 0..1, NaN stores 0
                    for a in 0..3 {
                        let c = js::round(rgb[k + a] * 255.0);
                        into.push(if c.is_nan() { 0 } else { c as u8 });
                    }
                }
            }
            i += stride;
        }
        if !at.is_empty() {
            let mut c = Obj::new().set("tag", "Points").set("xyz", Value::F64s(at));
            if let Some(v) = colours.take() {
                c.put("rgb", Value::Bytes(v));
            }
            if vertices.intensity.is_some() {
                c.put("intensity", Value::U16s(ints));
            }
            clouds.push(c.into());
        }
    }

    let mut out = if lines.is_empty() && clouds.is_empty() {
        Obj::new().set("parts", parts).set("skipped", skipped)
    } else {
        let mut top = Obj::new().set("parts", parts).set("groups", Vec::<Value>::new()).set("instances", Vec::<Value>::new());
        if !lines.is_empty() {
            top.put("lines", lines);
        }
        if !clouds.is_empty() {
            top.put("clouds", clouds);
        }
        let tree = Obj::new().set("symbols", Vec::<Value>::new()).set("top", top);
        Obj::new().set("parts", Vec::<Value>::new()).set("skipped", skipped).set("tree", tree)
    };
    out = out.set_opt("textures", (!textures.is_empty()).then_some(textures));
    out = out.set_opt("warnings", (!warnings.is_empty()).then_some(warnings));
    Ok(out.into())
}

/// mesh.ts's CLOUD_POINTS_MAX: the most points a reader brings in from one file's clouds; past it, 1 in n. Each reader of
/// clouds holds its own copy (not rodeo-format), so a change to it rebuilds only their modules.
const CLOUD_POINTS_MAX: f64 = 40_000_000.0;

/// mesh.ts's cloudStride: the 1-in-n stride that keeps at most `max` of `n` points (1 when they all fit).
fn cloud_stride(n: f64, max: f64) -> f64 {
    rodeo_format::js::max(1.0, (n / max).ceil())
}
