//! dwfW2d.ts in Rust: a DWF 6 W2D stream, its binary opcodes and ASCII forms, step for step. readW2d returns the entities
//! mapped by the affine map (the W2D's units to millimetres on the sheet), the counts of what was skipped, the layer names
//! and the opcode counts, exactly as the TypeScript does. A stream that cannot be read to its end stops at the first
//! opcode it does not know, or at the operand that runs past the data, and the stop is reported.

use crate::aci::aci_color;
use crate::jsx::{latin1_chars, numbers_chars, text_of};
use crate::model::{count, Affine, Ent, Shape, Skipped, Style, P};
use crate::xps::{affine_scale, apply_affine};
use rodeo_format::js;

const TURN: f64 = 65536.0;
/// The largest layer index: the layer opcode's count is 1 to 255, or 0 and a 16-bit count after it (256 to 65791).
const MAX_LAYER: usize = 256 + 0xffff;

const FONT_NAME_BIT: u16 = 0x0001;
const FONT_CHARSET_BIT: u16 = 0x0002;
const FONT_PITCH_BIT: u16 = 0x0004;
const FONT_FAMILY_BIT: u16 = 0x0008;
const FONT_STYLE_BIT: u16 = 0x0010;
const FONT_HEIGHT_BIT: u16 = 0x0020;
const FONT_ROTATION_BIT: u16 = 0x0040;
const FONT_WIDTH_SCALE_BIT: u16 = 0x0080;
const FONT_SPACING_BIT: u16 = 0x0100;
const FONT_OBLIQUE_BIT: u16 = 0x0200;
const FONT_FLAGS_BIT: u16 = 0x0400;

/// The extended ASCII tokens that draw something, which the reader counts when it does not read them.
const DRAWING_TOKENS: [&str; 12] = ["(Polyline", "(Polygon", "(Bezier", "(Contour", "(Gouraud_Polyline", "(Gouraud_Polytriangle", "(Polytriangle", "(Image", "(Marker", "(Polymarker", "(Macro", "(Glyph"];

const EOF_MSG: &str = "unexpected end of stream";

pub struct W2dRead {
    pub entities: Vec<Ent>,
    pub skipped: Skipped,
    /// the W2D revision from the header, such as "06.00"; empty when the header gives none
    pub revision: String,
    /// the opcodes read, counted by their key (see opcode_key)
    pub by_opcode: Vec<(String, f64)>,
    /// why the walk stopped early, when it did
    pub stop_reason: Option<String>,
    /// the layer names the stream declares with (Layer n name), by index; None where there is no name
    pub layer_names: Vec<Option<String>>,
}

type R<T> = Result<T, String>;

struct State {
    /// 0xRRGGBB of the current colour
    color: u32,
    /// the index colour the colour came from, when it came from one
    index: Option<f64>,
    fill_on: bool,
    visible: bool,
    font_height: f64,
    font_rotation: f64,
    layer: usize,
    /// the line weight in W2D units (0 is one pixel)
    weight: f64,
}

enum Flow {
    Next,
    Stop,
}

pub fn read_w2d(bytes: &[u8], m: Affine) -> W2dRead {
    W2dReader {
        b: bytes,
        pos: 0,
        current: P { x: 0.0, y: 0.0 },
        entities: Vec::new(),
        skipped: Vec::new(),
        layer_names: Vec::new(),
        by_opcode: Vec::new(),
        revision: String::new(),
        stop_reason: None,
        st: State { color: 0, index: None, fill_on: false, visible: true, font_height: 120.0, font_rotation: 0.0, layer: 0, weight: 0.0 },
        m,
    }
    .run()
}

/// The key a W2D opcode is counted under: "(" and "{" for the extended forms, the letter of an ASCII one, else its hex byte.
fn opcode_key(opcode: u8) -> String {
    match opcode {
        0x28 => "(".to_string(),
        0x7b => "{".to_string(),
        _ if opcode.is_ascii_alphabetic() => (opcode as char).to_string(),
        _ => format!("0x{:02x}", opcode),
    }
}

fn bump(by: &mut Vec<(String, f64)>, key: String) {
    match by.iter_mut().find(|(k, _)| *k == key) {
        Some(slot) => slot.1 += 1.0,
        None => by.push((key, 1.0)),
    }
}

/// A list of 0xRRGGBB colours, channel by channel, rounded (dwfW2d.ts's meanColour).
fn mean_colour(colours: &[u32]) -> u32 {
    let mut r = 0.0;
    let mut g = 0.0;
    let mut b = 0.0;
    for &c in colours {
        r += ((c >> 16) & 0xff) as f64;
        g += ((c >> 8) & 0xff) as f64;
        b += (c & 0xff) as f64;
    }
    let n = colours.len() as f64;
    ((js::round(r / n) as u32) << 16) | ((js::round(g / n) as u32) << 8) | (js::round(b / n) as u32)
}

/// A character of `s` at `j`, or None past its end.
fn at(s: &[char], j: usize) -> Option<char> {
    s.get(j).copied()
}

fn skip_space(s: &[char], mut i: usize) -> usize {
    while i < s.len() && rodeo_format::js::is_space(s[i]) {
        i += 1;
    }
    i
}

/// Replaces every match of `f` left to right, as a global JavaScript replace does (each match non-empty).
fn replace_all(s: &[char], f: impl Fn(&[char], usize) -> Option<(usize, Vec<char>)>) -> Vec<char> {
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        match f(s, i) {
            Some((end, repl)) => {
                out.extend(repl);
                i = end;
            }
            None => {
                out.push(s[i]);
                i += 1;
            }
        }
    }
    out
}

/// /\\H[-+]?\d*\.?\d+x;/gi
fn match_height(s: &[char], i: usize) -> Option<(usize, Vec<char>)> {
    if s[i] != '\\' || !matches!(at(s, i + 1), Some('H' | 'h')) {
        return None;
    }
    let j = i + 2;
    let start = if matches!(at(s, j), Some('+' | '-')) { j + 1 } else { j };
    let mut end = start;
    while end < s.len() && (s[end].is_ascii_digit() || s[end] == '.') {
        end += 1;
    }
    let run = &s[start..end];
    let dots = run.iter().filter(|&&c| c == '.').count();
    let valid = !run.is_empty() && run[run.len() - 1].is_ascii_digit() && dots <= 1;
    if valid && matches!(at(s, end), Some('x' | 'X')) && at(s, end + 1) == Some(';') {
        return Some((end + 2, Vec::new()));
    }
    None
}

/// The first ';' from `from`, if there is one.
fn semicolon_from(s: &[char], from: usize) -> Option<usize> {
    (from..s.len()).find(|&k| s[k] == ';')
}

/// /\\S([^;]+);/gi: the text between, with the escape gone.
fn match_style(s: &[char], i: usize) -> Option<(usize, Vec<char>)> {
    if s[i] != '\\' || !matches!(at(s, i + 1), Some('S' | 's')) {
        return None;
    }
    let j = i + 2;
    let k = semicolon_from(s, j)?;
    if k > j {
        Some((k + 1, s[j..k].to_vec()))
    } else {
        None
    }
}

/// /\\[A-Za-z][^;]*;/g: an escape with a letter, up to its semicolon.
fn match_letter_escape(s: &[char], i: usize) -> Option<(usize, Vec<char>)> {
    if s[i] != '\\' || !matches!(at(s, i + 1), Some(c) if c.is_ascii_alphabetic()) {
        return None;
    }
    let k = semicolon_from(s, i + 2)?;
    Some((k + 1, Vec::new()))
}

/// dwfW2d.ts's cleanText: strips the W2D text's inline formatting to plain text, the same passes in the same order.
fn clean_text(text: &str) -> String {
    let s: Vec<char> = text.chars().collect();
    let s = replace_all(&s, |s, i| if s[i] == '\\' && matches!(at(s, i + 1), Some('P' | 'p')) { Some((i + 2, vec!['\n'])) } else { None });
    let s = replace_all(&s, |s, i| if s[i] == '\\' && matches!(at(s, i + 1), Some('L' | 'l' | 'O' | 'o')) { Some((i + 2, Vec::new())) } else { None });
    let s = replace_all(&s, match_height);
    let s = replace_all(&s, match_style);
    let s = replace_all(&s, match_letter_escape);
    let s = replace_all(&s, |s, i| if s[i] == '\\' && at(s, i + 1) == Some('~') { Some((i + 2, vec![' '])) } else { None });
    let s = replace_all(&s, |s, i| if s[i] == '\\' && at(s, i + 1) == Some('\\') { Some((i + 2, vec!['\\'])) } else { None });
    js::trim(&s.iter().collect::<String>()).to_string()
}

/// The first `(W2D ... V<digits>.<digits>` version in the token's text, padded to two digits a side, or None.
fn version_of(expr: &[char]) -> Option<String> {
    for i in 0..expr.len() {
        if !matches!(expr[i], 'V' | 'v') {
            continue;
        }
        let a0 = i + 1;
        let mut j = a0;
        while j < expr.len() && expr[j].is_ascii_digit() {
            j += 1;
        }
        let a1 = j;
        if a1 == a0 || at(expr, a1) != Some('.') {
            continue;
        }
        let b0 = a1 + 1;
        j = b0;
        while j < expr.len() && expr[j].is_ascii_digit() {
            j += 1;
        }
        if j == b0 {
            continue;
        }
        return Some(format!("{}.{}", pad2(&text_of(expr, a0, a1)), pad2(&text_of(expr, b0, j))));
    }
    None
}

/// String.prototype.padStart(2, "0").
fn pad2(s: &str) -> String {
    if s.len() < 2 {
        format!("{s:0>2}")
    } else {
        s.to_string()
    }
}

/// /^\(Layer\s+(\d+)\s+([^)]*)\)$/s on the trimmed text: the index and the name, or None.
fn layer_of(expr: &[char]) -> Option<(f64, String)> {
    let start = expr.iter().position(|&c| !rodeo_format::js::is_space(c))?;
    let end = expr.iter().rposition(|&c| !rodeo_format::js::is_space(c))? + 1;
    let t = &expr[start..end];
    let n = t.len();
    if !(n >= 6 && text_of(t, 0, 6) == "(Layer") {
        return None;
    }
    let mut i = skip_space(t, 6);
    if i == 6 {
        return None;
    }
    let d0 = i;
    while i < n && t[i].is_ascii_digit() {
        i += 1;
    }
    if i == d0 {
        return None;
    }
    let d1 = i;
    let after = skip_space(t, i);
    if after == i || n == 0 || t[n - 1] != ')' || after > n - 1 {
        return None;
    }
    let body = &t[after..n - 1];
    if body.contains(&')') {
        return None;
    }
    let mut name: String = js::trim(&body.iter().collect::<String>()).to_string();
    if name.starts_with(['\'', '"']) {
        name.remove(0);
    }
    if name.ends_with(['\'', '"']) {
        name.pop();
    }
    Some((js::to_number(&text_of(t, d0, d1)), name))
}

/// /\(TAG\s+(-?\d+)/i: the number that follows the tag (case-insensitive), as its text, or None.
fn tag_number(expr: &[char], tag: &str) -> Option<String> {
    let tag: Vec<char> = tag.chars().collect();
    for i in 0..expr.len() {
        if expr[i] != '(' || i + 1 + tag.len() > expr.len() {
            continue;
        }
        let matches_tag = (0..tag.len()).all(|k| expr[i + 1 + k].eq_ignore_ascii_case(&tag[k]));
        if !matches_tag {
            continue;
        }
        let j = i + 1 + tag.len();
        let k = skip_space(expr, j);
        if k == j {
            continue;
        }
        let mut d = k;
        if at(expr, d) == Some('-') {
            d += 1;
        }
        let d0 = d;
        while d < expr.len() && expr[d].is_ascii_digit() {
            d += 1;
        }
        if d == d0 {
            continue;
        }
        return Some(text_of(expr, k, d));
    }
    None
}

/// /\(Text\s+(-?\d+)\s*,\s*(-?\d+)\s+(['"])(.*?)\3/s: the two numbers and the text between the quotes.
fn parse_text(expr: &[char]) -> Option<(f64, f64, String)> {
    if !(expr.len() >= 5 && text_of(expr, 0, 5) == "(Text") {
        return None;
    }
    let mut i = skip_space(expr, 5);
    if i == 5 {
        return None;
    }
    let (x, next) = signed_digits(expr, i)?;
    i = skip_space(expr, next);
    if at(expr, i) != Some(',') {
        return None;
    }
    i = skip_space(expr, i + 1);
    let (y, next) = signed_digits(expr, i)?;
    i = skip_space(expr, next);
    if i == next {
        return None;
    }
    let q = at(expr, i)?;
    if q != '\'' && q != '"' {
        return None;
    }
    let close = (i + 1..expr.len()).find(|&k| expr[k] == q)?;
    Some((js::to_number(&x), js::to_number(&y), text_of(expr, i + 1, close)))
}

/// -?\d+ at `i`: the text and the index past it, or None.
fn signed_digits(expr: &[char], i: usize) -> Option<(String, usize)> {
    let mut d = i;
    if at(expr, d) == Some('-') {
        d += 1;
    }
    let d0 = d;
    while d < expr.len() && expr[d].is_ascii_digit() {
        d += 1;
    }
    if d == d0 {
        return None;
    }
    Some((text_of(expr, i, d), d))
}

struct W2dReader<'a> {
    b: &'a [u8],
    pos: usize,
    current: P,
    entities: Vec<Ent>,
    skipped: Skipped,
    layer_names: Vec<Option<String>>,
    by_opcode: Vec<(String, f64)>,
    revision: String,
    stop_reason: Option<String>,
    st: State,
    m: Affine,
}

impl<'a> W2dReader<'a> {
    fn run(mut self) -> W2dRead {
        while self.pos < self.b.len() {
            self.eat_ws();
            if self.pos >= self.b.len() {
                break;
            }
            let offset = self.pos;
            let opcode = self.b[self.pos];
            self.pos += 1;
            bump(&mut self.by_opcode, opcode_key(opcode));
            match self.step(opcode, offset) {
                Ok(Flow::Next) => {}
                Ok(Flow::Stop) => break,
                Err(msg) => {
                    self.stop_reason = Some(format!("W2D opcode 0x{:x} at byte {}: {}", opcode, offset, msg));
                    count(&mut self.skipped, "W2D operand past the end (walk stopped)", 1.0);
                    break;
                }
            }
        }
        W2dRead {
            entities: self.entities,
            skipped: self.skipped,
            revision: self.revision,
            by_opcode: self.by_opcode,
            stop_reason: self.stop_reason,
            layer_names: self.layer_names,
        }
    }

    fn step(&mut self, opcode: u8, offset: usize) -> R<Flow> {
        if opcode == 0x28 {
            // '(' starts an extended ASCII opcode, read whole
            self.pos = offset;
            self.extended_ascii();
            return Ok(Flow::Next);
        }
        if opcode == 0x7b {
            // '{' starts an extended binary object, skipped by its size
            return Ok(if self.extended_binary(offset) { Flow::Next } else { Flow::Stop });
        }
        if self.single_byte(opcode)? {
            return Ok(Flow::Next);
        }
        self.stop_reason = Some(format!("unknown W2D opcode 0x{:02x} at byte {}", opcode, offset));
        count(&mut self.skipped, "W2D unknown opcode (walk stopped)", 1.0);
        Ok(Flow::Stop)
    }

    /// The one-byte opcodes, and the letters of the ASCII ones. Returns false for an unknown one.
    fn single_byte(&mut self, opcode: u8) -> R<bool> {
        match opcode {
            0x00 => return Ok(true),
            0x02 => {
                // poly-Bezier, 16-bit relative
                let n = self.read_count()?;
                self.bezier(n, 16)?;
                return Ok(true);
            }
            0x03 => {
                // set colour RGBA: its colour is kept, its alpha is not
                let r = self.u8()? as u32;
                let g = self.u8()? as u32;
                let b = self.u8()? as u32;
                self.u8()?;
                self.set_color((r << 16) | (g << 8) | b, None);
                return Ok(true);
            }
            0x06 => {
                self.binary_font()?;
                return Ok(true);
            }
            0x07 => {
                // Gouraud polytriangle, 16-bit vertices and RGBA colours
                self.gouraud_polytriangles(16)?;
                return Ok(true);
            }
            0x0b => {
                self.contour_set(16)?;
                return Ok(true);
            }
            0x0c => {
                // draw a line, 16-bit relative
                let a = self.point16()?;
                let b = self.point16()?;
                self.polyline(vec![a, b]);
                return Ok(true);
            }
            0x0e => return Ok(true),
            0x10 => {
                // polyline or polygon, 16-bit point set
                let pts = self.point_set(16)?;
                self.point_set_primitive(pts);
                return Ok(true);
            }
            0x11 => {
                self.gouraud_polyline(16)?;
                return Ok(true);
            }
            0x12 => {
                // full circle, 16-bit centre and radius
                let centre = self.point16()?;
                let radius = self.u16()?;
                self.circle(centre, radius, 0.0, 0.0);
                return Ok(true);
            }
            0x14 => {
                let pts = self.point_set(16)?;
                self.polytriangles(pts);
                return Ok(true);
            }
            0x17 => {
                // line weight, in logical units (0 is one pixel)
                self.st.weight = self.i32()?.abs();
                return Ok(true);
            }
            0x18 => {
                // complex text
                let p = self.point32()?;
                let text = clean_text(&self.whip_string()?);
                self.text(p, &text);
                self.skip_complex_text_options()?;
                return Ok(true);
            }
            0x8d => {
                // symbol placements (macro draw), 16-bit point set: counted, not drawn
                let n = self.point_set(16)?.len();
                self.macro_draw(n);
                return Ok(true);
            }
            0x92 => {
                // partial circle, 32-bit centre and radius, 16-bit start and end angles
                let centre = self.point32()?;
                let radius = self.u32()?;
                let start = self.u16()?;
                let end = self.u16()?;
                self.circle(centre, radius, start, end);
                return Ok(true);
            }
            0xac => {
                // layer by index
                self.st.layer = self.read_count()?;
                return Ok(true);
            }
            0xcc => {
                // line pattern by index: read, not drawn
                self.read_count()?;
                count(&mut self.skipped, "W2D line pattern (not applied)", 1.0);
                return Ok(true);
            }
            0xe4 => {
                // block reference: its index read, not drawn
                self.read_count()?;
                count(&mut self.skipped, "W2D block reference (not drawn)", 1.0);
                return Ok(true);
            }
            _ => {}
        }
        match opcode {
            b'B' => {
                // poly-Bezier, ASCII operands: a count, the start point, then three points a curve
                let n = self.read_ascii_integer()?;
                let start = self.read_ascii_point()?;
                let mut rest = Vec::new();
                let total = n * 3.0;
                let mut i = 0.0;
                while i < total {
                    rest.push(self.read_ascii_point()?);
                    i += 1.0;
                }
                self.bezier_from(start, &rest);
            }
            b'C' => {
                let index = self.read_ascii_integer()?;
                self.index_colour(index);
            }
            b'c' => {
                let index = self.u8()? as f64;
                self.index_colour(index);
            }
            b'E' => {
                // ellipse, ASCII centre and axes
                let centre = self.read_ascii_point()?;
                let axes = self.read_ascii_point()?;
                self.ellipse(centre, axes.x, axes.y, 0.0, 0.0, 0.0);
            }
            b'e' => {
                // ellipse, 32-bit centre and axes, 16-bit start, end and tilt
                let centre = self.point32()?;
                let major = self.u32()?;
                let minor = self.u32()?;
                let start = self.u16()?;
                let end = self.u16()?;
                let tilt = self.u16()?;
                self.ellipse(centre, major, minor, start, end, tilt);
            }
            b'F' => self.st.fill_on = true,
            b'f' => self.st.fill_on = false,
            b'G' => {
                self.read_ascii_integer()?;
            }
            b'M' => {
                let n = self.point_set_ascii()?.len();
                self.macro_draw(n);
            }
            b'S' => {
                self.read_ascii_integer()?;
            }
            b'b' => {
                let n = self.read_count()?;
                self.bezier(n, 32)?;
            }
            b'k' => self.contour_set(32)?,
            b'm' => {
                let n = self.point_set(32)?.len();
                self.macro_draw(n);
            }
            b'q' => self.gouraud_polyline(32)?,
            b's' => {
                self.i32()?;
            }
            b'g' => self.gouraud_polytriangles(32)?,
            b'L' => {
                let a = self.read_ascii_point()?;
                let b = self.read_ascii_point()?;
                self.polyline(vec![a, b]);
            }
            b'l' => {
                let a = self.point32()?;
                let b = self.point32()?;
                self.polyline(vec![a, b]);
            }
            b'N' => {
                self.i32()?;
            }
            b'n' => {
                self.u16()?;
            }
            b'O' => {
                // origin: an absolute point
                let x = self.i32()?;
                let y = self.i32()?;
                self.current = P { x, y };
            }
            b'P' => {
                let pts = self.point_set_ascii()?;
                self.point_set_primitive(pts);
            }
            b'p' => {
                let pts = self.point_set(32)?;
                self.point_set_primitive(pts);
            }
            b'R' => {
                // circle, ASCII centre and radius
                let centre = self.read_ascii_point()?;
                let radius = self.read_ascii_integer()?;
                self.circle(centre, radius, 0.0, 0.0);
            }
            b'r' => {
                let centre = self.point32()?;
                let radius = self.u32()?;
                self.circle(centre, radius, 0.0, 0.0);
            }
            b'T' => {
                let pts = self.point_set_ascii()?;
                self.polytriangles(pts);
            }
            b't' => {
                let pts = self.point_set(32)?;
                self.polytriangles(pts);
            }
            b'V' => self.st.visible = true,
            b'v' => self.st.visible = false,
            b'x' => {
                // text, 32-bit point
                let p = self.point32()?;
                let text = clean_text(&self.whip_string()?);
                self.text(p, &text);
            }
            _ => return Ok(false),
        }
        Ok(true)
    }

    /// The extended ASCII forms: "(W2D V06.00)", "(Color ...)", "(Layer n name)", "(Font ...)" and "(EndOfDWF)"; others are counted.
    fn extended_ascii(&mut self) {
        let (token, expr) = self.balanced(self.pos);
        match token.as_str() {
            "(W2D" => {
                if let Some(rev) = version_of(&expr) {
                    self.revision = rev;
                }
            }
            "(Color" => {
                let n = numbers_chars(&expr);
                if n.len() >= 3 {
                    let c = (((js::to_int32(n[0]) & 255) as u32) << 16) | (((js::to_int32(n[1]) & 255) as u32) << 8) | ((js::to_int32(n[2]) & 255) as u32);
                    self.set_color(c, None);
                }
            }
            "(Layer" => {
                // a layer is named by index only through the layer opcode, whose count reaches MAX_LAYER: a larger index names nothing
                if let Some((index, name)) = layer_of(&expr) {
                    if index <= MAX_LAYER as f64 {
                        let i = index as usize;
                        if self.layer_names.len() <= i {
                            self.layer_names.resize(i + 1, None);
                        }
                        self.layer_names[i] = Some(name);
                    }
                }
            }
            "(Font" => {
                if let Some(h) = tag_number(&expr, "height") {
                    self.st.font_height = js::max(1.0, js::to_number(&h).abs());
                }
                if let Some(r) = tag_number(&expr, "rotation") {
                    let v = js::to_number(&r);
                    self.st.font_rotation = if v == 0.0 || v.is_nan() { 0.0 } else { v };
                }
            }
            "(Macro" | "(Glyph" => count(&mut self.skipped, "W2D symbol definition (not drawn)", 1.0),
            "(LineWeight" => {
                let n = numbers_chars(&expr);
                if !n.is_empty() {
                    self.st.weight = n[0].abs();
                }
            }
            "(Circle" => {
                let n = numbers_chars(&expr);
                if n.len() >= 5 {
                    self.circle(P { x: n[0], y: n[1] }, n[2], n[3], n[4]);
                } else {
                    count(&mut self.skipped, "W2D (Circle) operands not read", 1.0);
                }
            }
            "(Ellipse" => {
                let n = numbers_chars(&expr);
                if n.len() >= 7 {
                    self.ellipse(P { x: n[0], y: n[1] }, n[2], n[3], n[4], n[5], n[6]);
                } else {
                    count(&mut self.skipped, "W2D (Ellipse) operands not read", 1.0);
                }
            }
            "(Text" => match parse_text(&expr) {
                Some((x, y, text)) => self.text(P { x, y }, &clean_text(&text)),
                None => count(&mut self.skipped, "W2D (Text) operands not read", 1.0),
            },
            "(Viewport" => count(&mut self.skipped, "W2D viewport clip (not applied)", 1.0),
            "(LineStyle" => count(&mut self.skipped, "W2D line style (not applied)", 1.0),
            "(EndOfDWF" => self.pos = self.b.len(),
            _ => {
                if DRAWING_TOKENS.contains(&token.as_str()) {
                    count(&mut self.skipped, &format!("W2D {} (not read)", &token[1..]), 1.0);
                }
            }
        }
    }

    /// A '{' object: its size counts the 2-byte opcode, its payload and the closing brace. Returns false when it has no usable size.
    fn extended_binary(&mut self, start: usize) -> bool {
        if self.remaining() < 6 {
            return false;
        }
        let size = self.u32().unwrap_or(0.0);
        let opcode = self.u16().unwrap_or(0.0) as u32;
        let end = self.pos as f64 + size - 2.0;
        if opcode == 0x0011 || opcode == 0x0010 || opcode == 0x0123 {
            // a zlib-compressed W2D block: not inflated here, its geometry is missing
            count(&mut self.skipped, "W2D compressed block (not inflated)", 1.0);
            self.pos = if size >= 2.0 && end <= self.b.len() as f64 { end as usize } else { self.b.len() };
            return true;
        }
        if size >= 2.0 && end <= self.b.len() as f64 {
            count(&mut self.skipped, &format!("W2D extended binary object 0x{:x} (skipped)", opcode), 1.0);
            self.pos = end as usize;
            return true;
        }
        self.stop_reason = Some(format!("W2D extended binary object 0x{:x} at byte {} has no usable size", opcode, start));
        false
    }

    fn binary_font(&mut self) -> R<()> {
        let fields = self.u16()? as u16;
        if fields & FONT_NAME_BIT != 0 {
            self.whip_string()?;
        }
        if fields & FONT_CHARSET_BIT != 0 {
            self.u8()?;
        }
        if fields & FONT_PITCH_BIT != 0 {
            self.u8()?;
        }
        if fields & FONT_FAMILY_BIT != 0 {
            self.u8()?;
        }
        if fields & FONT_STYLE_BIT != 0 {
            self.u8()?;
        }
        if fields & FONT_HEIGHT_BIT != 0 {
            self.st.font_height = js::max(1.0, self.i32()?.abs());
        }
        if fields & FONT_ROTATION_BIT != 0 {
            self.st.font_rotation = self.u16()?;
        }
        if fields & FONT_WIDTH_SCALE_BIT != 0 {
            self.u16()?;
        }
        if fields & FONT_SPACING_BIT != 0 {
            self.u16()?;
        }
        if fields & FONT_OBLIQUE_BIT != 0 {
            self.u16()?;
        }
        if fields & FONT_FLAGS_BIT != 0 {
            self.i32()?;
        }
        Ok(())
    }

    fn skip_complex_text_options(&mut self) -> R<()> {
        self.skip_scoring_option()?;
        self.skip_scoring_option()?;
        for _ in 0..4 {
            self.i32()?;
            self.i32()?;
        }
        if self.revision.as_str() >= "06.00" && self.pos < self.b.len() {
            let count2 = self.read_count()?.saturating_sub(1);
            for _ in 0..count2 {
                self.read_count()?;
            }
        }
        Ok(())
    }

    fn skip_scoring_option(&mut self) -> R<()> {
        let n = self.read_count()?.saturating_sub(1);
        for _ in 0..n {
            self.read_count()?;
        }
        Ok(())
    }

    fn set_color(&mut self, color: u32, index: Option<f64>) {
        self.st.color = color;
        self.st.index = index;
    }

    /// An indexed colour names an entry of the stream's colour map, which is not read: the index is used as an AutoCAD colour
    /// instead, and counted.
    fn index_colour(&mut self, index: f64) {
        count(&mut self.skipped, "W2D indexed colour (colour map not read; AutoCAD index used)", 1.0);
        let c = aci_color(index) as u32;
        self.set_color(c, Some(index));
    }

    fn style(&self) -> Style {
        // the weight is in logical units, mapped to millimetres by the same map as the geometry; zero is one pixel, which has none
        let scale = affine_scale(self.m);
        let weight = if self.st.weight > 0.0 { Some(self.st.weight * scale) } else { None };
        Style { color: self.st.color as f64, index: self.st.index, weight, opacity: None }
    }

    fn layer_name(&self) -> String {
        match self.layer_names.get(self.st.layer) {
            Some(Some(name)) => name.clone(),
            _ => "0".to_string(),
        }
    }

    fn mapped(&self, points: &[P]) -> Vec<P> {
        points.iter().map(|p| apply_affine(self.m, *p)).collect()
    }

    fn polyline(&mut self, points: Vec<P>) {
        if !self.st.visible || points.len() < 2 {
            return;
        }
        let layer = self.layer_name();
        let style = self.style();
        let points = self.mapped(&points);
        self.entities.push(Ent { kind: "LWPOLYLINE", layer, style, shape: Shape::Polyline { points, closed: false } });
    }

    /// A point set: a filled polygon when a fill is on, else a polyline.
    fn point_set_primitive(&mut self, points: Vec<P>) {
        if self.st.fill_on {
            self.polygon(points);
        } else {
            self.polyline(points);
        }
    }

    fn polygon(&mut self, points: Vec<P>) {
        if !self.st.visible || points.len() < 3 {
            return;
        }
        self.fill(vec![points]);
    }

    fn fill(&mut self, rings: Vec<Vec<P>>) {
        let layer = self.layer_name();
        let style = self.style();
        let rings: Vec<Vec<P>> = rings.iter().map(|r| self.mapped(r)).collect();
        self.entities.push(Ent { kind: "HATCH", layer, style, shape: Shape::Fill { rings } });
    }

    /// The triangles of a polytriangle, each a filled triangle.
    fn polytriangles(&mut self, points: Vec<P>) {
        if !self.st.visible || points.len() < 3 {
            return;
        }
        for i in 0..points.len() - 2 {
            self.fill(vec![vec![points[i], points[i + 1], points[i + 2]]]);
        }
    }

    /// A poly-Bezier: `n` curves after a start point, each three points (two controls and an end), read with the file's coding.
    fn bezier(&mut self, n: usize, bits: u8) -> R<()> {
        let start = self.point(bits)?;
        let mut rest = Vec::new();
        for _ in 0..n * 3 {
            rest.push(self.point(bits)?);
        }
        self.bezier_from(start, &rest);
        Ok(())
    }

    /// The curves of a poly-Bezier as polylines, each curve sampled at twelve steps.
    fn bezier_from(&mut self, start: P, rest: &[P]) {
        if !self.st.visible || rest.len() < 3 {
            return;
        }
        let mut pts = vec![start];
        let mut p0 = start;
        let mut i = 0;
        while i + 2 < rest.len() {
            let c1 = rest[i];
            let c2 = rest[i + 1];
            let e = rest[i + 2];
            for k in 1..=12 {
                let t = k as f64 / 12.0;
                let mt = 1.0 - t;
                pts.push(P {
                    x: js::pow(mt, 3.0) * p0.x + 3.0 * mt * mt * t * c1.x + 3.0 * mt * t * t * c2.x + js::pow(t, 3.0) * e.x,
                    y: js::pow(mt, 3.0) * p0.y + 3.0 * mt * mt * t * c1.y + 3.0 * mt * t * t * c2.y + js::pow(t, 3.0) * e.y,
                });
            }
            p0 = e;
            i += 3;
        }
        self.polyline(pts);
    }

    /// Each triangle in the mean of its corners' colours (the per-vertex colours are not interpolated); the colour after is the same.
    fn gouraud_polytriangles(&mut self, bits: u8) -> R<()> {
        let n = self.read_count()?;
        let per = if bits == 16 { 8 } else { 12 };
        if n < 3 || n > self.remaining() / per {
            return Err("truncated Gouraud polytriangle".to_string());
        }
        let mut pts = Vec::new();
        let mut colours = Vec::new();
        for _ in 0..n {
            pts.push(self.point(bits)?);
            colours.push(self.rgba_colour()?);
        }
        if !self.st.visible {
            return Ok(());
        }
        count(&mut self.skipped, "W2D Gouraud shading (corners' mean colour used)", (n - 2) as f64);
        let (color, index) = (self.st.color, self.st.index);
        for i in 0..n - 2 {
            self.set_color(mean_colour(&[colours[i], colours[i + 1], colours[i + 2]]), None);
            self.fill(vec![vec![pts[i], pts[i + 1], pts[i + 2]]]);
        }
        self.set_color(color, index);
        Ok(())
    }

    /// Each segment in the mean of its ends' colours (a stepped colour ramp); the colour after is the same.
    fn gouraud_polyline(&mut self, bits: u8) -> R<()> {
        let n = self.read_count()?;
        if n > self.remaining() / (if bits == 16 { 8 } else { 12 }) {
            return Err("truncated Gouraud polyline".to_string());
        }
        let mut pts = Vec::new();
        let mut colours = Vec::new();
        for _ in 0..n {
            pts.push(self.point(bits)?);
            colours.push(self.rgba_colour()?);
        }
        if !self.st.visible {
            return Ok(());
        }
        count(&mut self.skipped, "W2D Gouraud shading (corners' mean colour used)", n.saturating_sub(1) as f64);
        let (color, index) = (self.st.color, self.st.index);
        for i in 0..n.saturating_sub(1) {
            self.set_color(mean_colour(&[colours[i], colours[i + 1]]), None);
            self.polyline(vec![pts[i], pts[i + 1]]);
        }
        self.set_color(color, index);
        Ok(())
    }

    fn rgba_colour(&mut self) -> R<u32> {
        let r = self.u8()? as u32;
        let g = self.u8()? as u32;
        let b = self.u8()? as u32;
        self.u8()?;
        Ok((r << 16) | (g << 8) | b)
    }

    /// A contour set: one filled region whose inner contours are holes (drawn even-odd).
    fn contour_set(&mut self, bits: u8) -> R<()> {
        let contours = self.read_count()?;
        let mut lengths = Vec::new();
        let mut total: f64 = 0.0;
        for _ in 0..contours {
            let n = self.read_count()?;
            lengths.push(n);
            total += n as f64;
        }
        if total > (self.remaining() / if bits == 16 { 4 } else { 8 }) as f64 {
            return Err("truncated contour set".to_string());
        }
        let mut rings = Vec::new();
        for n in lengths {
            let mut ring = Vec::new();
            for _ in 0..n {
                ring.push(self.point(bits)?);
            }
            if ring.len() >= 3 {
                rings.push(ring);
            }
        }
        if !self.st.visible || rings.is_empty() {
            return Ok(());
        }
        self.fill(rings);
        Ok(())
    }

    fn circle(&mut self, centre: P, radius: f64, start: f64, end: f64) {
        self.ellipse(centre, radius, radius, start, end, 0.0);
    }

    /// A circle or ellipse: a full one an arc of 360 degrees, a partial one an arc from its start to its end. A tilted or
    /// elliptical one is sampled to a polyline.
    fn ellipse(&mut self, centre: P, major: f64, minor: f64, start: f64, end: f64, tilt: f64) {
        if !self.st.visible {
            return;
        }
        let filled = self.st.fill_on;
        if major == minor && tilt == 0.0 {
            let sweep = if start == 0.0 && end == 0.0 { 360.0 } else { js::rem(end - start + TURN, TURN) * (360.0 / TURN) };
            let start_deg = (start * 360.0) / TURN;
            if filled {
                let pts = sample_ellipse(centre, major, minor, start, end, 0.0);
                self.fill(vec![pts]);
                return;
            }
            let c = apply_affine(self.m, centre);
            let scale = affine_scale(self.m);
            let layer = self.layer_name();
            let style = self.style();
            self.entities.push(Ent {
                kind: "CIRCLE",
                layer,
                style,
                shape: Shape::Arc { center: c, radius: major * scale, start_angle: start_deg, sweep_angle: sweep },
            });
            return;
        }
        let pts = sample_ellipse(centre, major, minor, start, end, tilt);
        if filled {
            self.fill(vec![pts]);
        } else {
            self.polyline(pts);
        }
    }

    fn text(&mut self, p: P, text: &str) {
        if !self.st.visible || js::trim(text).is_empty() {
            return;
        }
        let scale = affine_scale(self.m);
        let at = apply_affine(self.m, p);
        let turn = (self.st.font_rotation * 360.0) / TURN;
        let layer = self.layer_name();
        let style = self.style();
        self.entities.push(Ent {
            kind: "TEXT",
            layer,
            style,
            shape: Shape::Text {
                at,
                text: text.to_string(),
                // the DXF cap height is about 0.72 of the em the font height gives
                height: js::max(1.0, self.st.font_height) * scale * 0.72,
                rotation: turn,
                h_align: 1.0,
                v_align: 2.0,
            },
        });
    }

    fn macro_draw(&mut self, n: usize) {
        if !self.st.visible || n == 0 {
            return;
        }
        count(&mut self.skipped, "W2D symbol placement (not drawn)", n as f64);
    }

    /// A point set of a count read from the file, 16- or 32-bit relative points.
    fn point_set(&mut self, bits: u8) -> R<Vec<P>> {
        let n = self.read_count()?;
        let mut out = Vec::new();
        for _ in 0..n {
            out.push(self.point(bits)?);
        }
        Ok(out)
    }

    /// A point set of an ASCII count.
    fn point_set_ascii(&mut self) -> R<Vec<P>> {
        let n = self.read_ascii_integer()?;
        let mut out = Vec::new();
        let mut i = 0.0;
        while i < n {
            out.push(self.read_ascii_point()?);
            i += 1.0;
        }
        Ok(out)
    }

    fn point(&mut self, bits: u8) -> R<P> {
        if bits == 16 {
            self.point16()
        } else {
            self.point32()
        }
    }

    fn point32(&mut self) -> R<P> {
        let dx = self.i32()?;
        let dy = self.i32()?;
        self.current = P { x: self.current.x + dx, y: self.current.y + dy };
        Ok(self.current)
    }

    fn point16(&mut self) -> R<P> {
        let dx = self.i16()?;
        let dy = self.i16()?;
        self.current = P { x: self.current.x + dx, y: self.current.y + dy };
        Ok(self.current)
    }

    fn read_ascii_point(&mut self) -> R<P> {
        let x = self.read_ascii_integer()?;
        if self.peek() == Some(b',') {
            self.pos += 1;
        }
        let y = self.read_ascii_integer()?;
        Ok(P { x, y })
    }

    /// An ASCII integer. Where none is left, or none starts here, the stream is cut short or wrong: that is an error, not a 0
    /// (a count of ASCII points would otherwise go on past the data, consuming nothing, for as long as the count is).
    fn read_ascii_integer(&mut self) -> R<f64> {
        self.eat_ws();
        if self.pos >= self.b.len() {
            return Err(EOF_MSG.to_string());
        }
        let start = self.pos;
        if matches!(self.peek(), Some(b'+' | b'-')) {
            self.pos += 1;
        }
        while self.pos < self.b.len() && self.b[self.pos].is_ascii_digit() {
            self.pos += 1;
        }
        if self.pos == start {
            return Err(format!("expected a number at byte {start}"));
        }
        let text = std::str::from_utf8(&self.b[start..self.pos]).unwrap_or("");
        let n = js::parse_int(text, 10);
        Ok(if n.is_finite() { n } else { 0.0 })
    }

    /// A WHIP string: binary UTF-16 in braces, quoted ASCII with backslash escapes, or a bare word.
    fn whip_string(&mut self) -> R<String> {
        self.eat_ws();
        match self.peek() {
            Some(b'{') => {
                self.pos += 1;
                let length = self.i32()?;
                let byte_length = (length * 2.0).max(0.0);
                if self.pos as f64 + byte_length > self.b.len() as f64 {
                    return Err("truncated binary text".to_string());
                }
                let n = byte_length as usize;
                let s = js::decode_utf16(&self.b[self.pos..self.pos + n], false);
                self.pos += n;
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                }
                Ok(s)
            }
            Some(q @ (b'"' | b'\'')) => {
                self.pos += 1;
                let mut out: Vec<u8> = Vec::new();
                let mut escaped = false;
                while self.pos < self.b.len() {
                    let c = self.b[self.pos];
                    self.pos += 1;
                    if escaped {
                        out.push(c);
                        escaped = false;
                    } else if c == b'\\' {
                        out.push(c);
                        escaped = true;
                    } else if c == q {
                        break;
                    } else {
                        out.push(c);
                    }
                }
                Ok(js::latin1(&out))
            }
            _ => {
                let start = self.pos;
                while self.pos < self.b.len() {
                    let c = self.b[self.pos];
                    if matches!(c, 0x20 | 0x09 | 0x0a | 0x0d | 0x29) {
                        break;
                    }
                    self.pos += 1;
                }
                Ok(js::latin1(&self.b[start..self.pos]))
            }
        }
    }

    /// The bracketed text from `start` to its matching close bracket, quotes respected; its first word is the token.
    fn balanced(&mut self, start: usize) -> (String, Vec<char>) {
        self.pos = start;
        let mut depth: i64 = 0;
        let mut quote: u8 = 0;
        let mut escaped = false;
        while self.pos < self.b.len() {
            let c = self.b[self.pos];
            self.pos += 1;
            if quote != 0 {
                if escaped {
                    escaped = false;
                } else if c == b'\\' {
                    escaped = true;
                } else if c == quote {
                    quote = 0;
                }
            } else if c == b'"' || c == b'\'' {
                quote = c;
            } else if c == b'(' {
                depth += 1;
            } else if c == b')' {
                depth -= 1;
                if depth <= 0 {
                    break;
                }
            }
        }
        let expr = latin1_chars(&self.b[start..self.pos]);
        // /^\([^\s()]+/ on the text, else "("
        let mut token = String::from("(");
        if expr.len() > 1 && expr[0] == '(' {
            let mut k = 1;
            while k < expr.len() && !rodeo_format::js::is_space(expr[k]) && expr[k] != '(' && expr[k] != ')' {
                k += 1;
            }
            if k > 1 {
                token = text_of(&expr, 0, k);
            }
        }
        (token, expr)
    }

    /// A count byte: 1 to 255, or 0 for a 16-bit count that follows.
    fn read_count(&mut self) -> R<usize> {
        let c = self.u8()?;
        Ok(if c != 0 { c as usize } else { 256 + self.u16()? as usize })
    }

    fn eat_ws(&mut self) {
        while self.pos < self.b.len() && matches!(self.b[self.pos], 0x20 | 0x09 | 0x0a | 0x0d) {
            self.pos += 1;
        }
    }

    fn remaining(&self) -> usize {
        self.b.len() - self.pos
    }

    fn peek(&self) -> Option<u8> {
        self.b.get(self.pos).copied()
    }

    fn u8(&mut self) -> R<u8> {
        if self.remaining() < 1 {
            return Err(EOF_MSG.to_string());
        }
        let v = self.b[self.pos];
        self.pos += 1;
        Ok(v)
    }

    fn take<const N: usize>(&mut self) -> R<[u8; N]> {
        if self.remaining() < N {
            return Err(EOF_MSG.to_string());
        }
        let mut out = [0u8; N];
        out.copy_from_slice(&self.b[self.pos..self.pos + N]);
        self.pos += N;
        Ok(out)
    }

    fn i16(&mut self) -> R<f64> {
        Ok(i16::from_le_bytes(self.take::<2>()?) as f64)
    }

    fn u16(&mut self) -> R<f64> {
        Ok(u16::from_le_bytes(self.take::<2>()?) as f64)
    }

    fn i32(&mut self) -> R<f64> {
        Ok(i32::from_le_bytes(self.take::<4>()?) as f64)
    }

    fn u32(&mut self) -> R<f64> {
        Ok(u32::from_le_bytes(self.take::<4>()?) as f64)
    }
}

/// An ellipse (or an arc of one) sampled as points, its angles in W2D units (a full turn is 0x10000).
fn sample_ellipse(centre: P, major: f64, minor: f64, start: f64, end: f64, tilt: f64) -> Vec<P> {
    let s = start;
    let mut e = end;
    if s == 0.0 && e == 0.0 {
        e = TURN;
    } else if e <= s {
        e += TURN;
    }
    let sweep = e - s;
    let segs = js::max(16.0, js::min(144.0, ((sweep.abs() / TURN) * 96.0).ceil()));
    let tilt_rad = (tilt * std::f64::consts::PI * 2.0) / TURN;
    let ct = js::cos(tilt_rad);
    let st = js::sin(tilt_rad);
    let mut pts = Vec::new();
    let mut i = 0.0;
    while i <= segs {
        let a = ((s + (sweep * i) / segs) * std::f64::consts::PI * 2.0) / TURN;
        let x = js::cos(a) * major;
        let y = js::sin(a) * minor;
        pts.push(P { x: centre.x + x * ct - y * st, y: centre.y + x * st + y * ct });
        i += 1.0;
    }
    pts
}
