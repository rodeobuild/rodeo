//! read.ts's class Painter, slice 2e part 4, in Rust: the Type 3 glyph runs (paintType3 and the state they keep), the
//! annotations (annotations: their appearance streams, boxes, hidden and no-view flags, text fields) and fieldText,
//! step for step, on painter.rs's Painter. Nothing here is routed yet.
//!
//! read.ts's paintType3 and fieldText run content through draw(), which a later slice ports. Here draw is a function
//! the caller gives (`DrawFn`): the later slice passes its own draw, and the probes pass a stand-in that records what
//! it was asked to draw. The same stand-in is used on the TypeScript side (a subclass whose draw is replaced).
//!
//! Where read.ts's catch takes any error (`catch {}`, `.catch(() => null)`), an error that hands the input to the
//! TypeScript (rodeo_format's to_typescript) is passed on unchanged, so the whole call is read by the TypeScript.
//!
//! A Type 3 font's identity: read.ts keys the active set by the font's dictionary. Within one Painter a dictionary
//! has one Font (the font cache), so the Font's address stands for the dictionary.

use std::rc::Rc;

use rodeo_format::js;

use crate::file::{is_hand, name_of, stream_id, Dict, Obj, Stream};
use crate::font_load::Font;
use crate::geometry::{self, BBox, Pt, M6, IDENTITY};
use crate::page_parts::{form_resources, form_text};
use crate::painter::{start_state, GState, PdfField, Painter};

/// read.ts's MAX_FORM_DEPTH: the deepest Form XObject or Type 3 nesting that is followed.
pub const MAX_FORM_DEPTH: usize = 12;

/// read.ts's MAX_TYPE3_GLYPHS: how many Type 3 glyph procedures one page runs.
pub const MAX_TYPE3_GLYPHS: usize = 50_000;

/// One character a Type 3 font shows (read.ts's Type3Glyph): its font, its code, and the matrix to the page.
pub struct Type3Glyph {
    pub font: Rc<Font>,
    pub code: f64,
    pub ctm: M6,
}

/// read.ts's draw(data, res, gs, depth) as the caller gives it: the content stream, its resources, its state and the
/// depth of the forms it is inside.
pub type DrawFn = for<'b, 'c> fn(&'b mut Painter<'c>, &[u8], Option<&Dict>, &GState, usize) -> Result<(), String>;

/// read.ts's FormInfo: the form's default resources (/DR) and whether it asks for appearances to be made.
#[derive(Clone, Debug)]
pub struct FormInfo {
    pub dr: Option<Dict>,
    pub need_appearances: bool,
}

/// read.ts's apply: a point through a matrix.
fn apply(m: &M6, x: f64, y: f64) -> Pt {
    Pt { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }
}

/// The unit as a character, for JavaScript's character classes (a lone surrogate is no character of them).
fn unit_char(u: u16) -> Option<char> {
    char::from_u32(u as u32)
}

/// `/^\s$/.test(text)`: the text is exactly one whitespace character.
fn is_one_space(text: &[u16]) -> bool {
    text.len() == 1 && unit_char(text[0]).is_some_and(js::is_space)
}

/// JavaScript's `\s` on one unit.
fn is_space_unit(u: u16) -> bool {
    unit_char(u).is_some_and(js::is_space)
}

/// A character of `[^\s/[\]()<>{}%]`: any unit but whitespace and those.
fn is_name_unit(u: u16) -> bool {
    !is_space_unit(u) && !matches!(u, 0x2f | 0x5b | 0x5d | 0x28 | 0x29 | 0x3c | 0x3e | 0x7b | 0x7d | 0x25)
}

/// A digit or a dot, `[\d.]` (JavaScript's \d is the ASCII digits).
fn is_num_unit(u: u16) -> bool {
    (0x30..=0x39).contains(&u) || u == 0x2e
}

/// The first match of `\/([^\s/[\]()<>{}%]+)\s+([\d.]+)\s+Tf` in a string of units (read.ts's fieldText's regex).
/// Where the pattern's parts run on as far as they can (a name, a run of whitespace, a number), a shorter run never
/// matches, so each part takes its whole run and the first '/' that completes the pattern is the match.
#[derive(Clone, Debug, PartialEq)]
pub struct TfMatch {
    /// the match's span in the string (the replace of fieldText removes it)
    pub start: usize,
    pub end: usize,
    /// the font's name (the group 1 text)
    pub font: Vec<u16>,
    /// the size's text (the group 2 text)
    pub size: Vec<u16>,
}

pub fn tf_match(s: &[u16]) -> Option<TfMatch> {
    let n = s.len();
    for i in 0..n {
        if s[i] != 0x2f {
            continue;
        }
        let mut j = i + 1;
        while j < n && is_name_unit(s[j]) {
            j += 1;
        }
        if j == i + 1 {
            continue;
        }
        let name_end = j;
        let mut k = j;
        while k < n && is_space_unit(s[k]) {
            k += 1;
        }
        if k == j {
            continue;
        }
        let num_start = k;
        while k < n && is_num_unit(s[k]) {
            k += 1;
        }
        if k == num_start {
            continue;
        }
        let num_end = k;
        let mut m = k;
        while m < n && is_space_unit(s[m]) {
            m += 1;
        }
        if m == k {
            continue;
        }
        if m + 2 <= n && s[m] == 0x54 && s[m + 1] == 0x66 {
            return Some(TfMatch {
                start: i,
                end: m + 2,
                font: s[i + 1..name_end].to_vec(),
                size: s[num_start..num_end].to_vec(),
            });
        }
    }
    None
}

/// Units as a string of characters, each unit a character (read.ts's strings from a DA are Latin-1).
fn latin1_string(units: &[u16]) -> String {
    units.iter().map(|&u| unit_char(u).unwrap_or('\u{fffd}')).collect()
}

impl<'a> Painter<'a> {
    /// read.ts's `Object.values(this.skipped).reduce((a, b) => a + b, 0)`: the count of everything left out.
    fn skipped_total(&self) -> f64 {
        self.skipped.iter().fold(0.0, |a, (_, v)| a + v)
    }

    /// A number an object gives (read.ts's num(r.get(o))): its finite number, else 0.
    fn num_get(&mut self, o: &Obj) -> Result<f64, String> {
        let v = self.r.get(o)?;
        Ok(crate::file::num_of(&v, 0.0))
    }

    /// read.ts's paintType3(glyphs, st, res, depth): runs the glyph procedures of the characters a Type 3 font showed,
    /// each under its own matrix, through `draw`. Returns how many were painted (drawn, or empty).
    pub fn paint_type3(&mut self, glyphs: &[Type3Glyph], st: &GState, res: Option<&Dict>, depth: usize, draw: DrawFn) -> Result<usize, String> {
        let mut ran = 0usize;
        for g in glyphs {
            let Some(space) = g.font.type3.as_ref() else { continue };
            if self.t3.glyphs >= MAX_TYPE3_GLYPHS {
                self.skip_type3("Type 3 glyphs past the page's cap");
                continue;
            }
            let key = Rc::as_ptr(&g.font) as usize;
            if self.t3.active.contains(&key) {
                self.skip_type3("Type 3 glyphs stopped (a glyph shows its own font)");
                continue;
            }
            if depth >= MAX_FORM_DEPTH {
                self.skip_type3("Type 3 glyphs past the nesting limit");
                continue;
            }
            let proc = space.proc(&mut *self.r, g.code)?;
            let Some(proc) = proc else {
                // a space with no procedure draws nothing, as a viewer draws it (a word space); any other character is counted
                if is_one_space(&g.font.text(g.code)?) {
                    ran += 1;
                } else {
                    self.skip_type3("Type 3 characters with no glyph procedure");
                }
                continue;
            };
            let sid = stream_id(&proc);
            let cached = self.t3.bodies.get(&sid).cloned();
            let body: Rc<Vec<u8>> = match cached {
                Some(b) => b,
                None => match self.r.decode(&proc) {
                    Ok(b) => {
                        self.t3.bodies.insert(sid, Rc::clone(&b));
                        b
                    }
                    Err(e) if is_hand(&e) => return Err(e),
                    Err(_) => {
                        self.skip_type3("unreadable streams");
                        continue;
                    }
                },
            };
            self.t3.glyphs += 1;
            // the glyph starts from the text's graphics state under its own matrix; a d1 operator then makes its colours the text's
            let mut gs = st.copy();
            gs.ctm = g.ctm;
            gs.base = g.ctm;
            gs.uncoloured = false;
            let outer_masked = self.t3.masked;
            self.t3.masked = false;
            let paths = self.paths.len();
            let pictures = self.pictures.len();
            let left_out = self.skipped_total();
            // the text run being built is kept across the glyph, so the text around it still joins into one run
            let run = self.run.take();
            self.t3.active.insert(key);
            let glyph_res: Option<&Dict> = space.resources.as_deref().or(res);
            let drawn = draw(self, body.as_slice(), glyph_res, &gs, depth + 1);
            self.t3.active.remove(&key);
            self.run = run;
            drawn?;
            // a glyph under a soft mask is taken back out, and its text stays visible, since what the mask would hide is not known
            let hit = self.t3.masked;
            self.t3.masked = outer_masked;
            if hit {
                self.paths.truncate(paths);
                self.pictures.truncate(pictures);
                self.skip_type3("Type 3 glyphs under a soft mask (the mask is not read)");
                continue;
            }
            // a glyph counts as painted when it drew something, or when it is empty (a glyph of a space); one whose
            // drawing was left out (an inline picture, say) leaves its text showing
            let drew = self.paths.len() > paths || self.pictures.len() > pictures;
            if drew || self.skipped_total() == left_out {
                ran += 1;
            }
        }
        Ok(ran)
    }

    /// read.ts's annotations(list, base, res, form): draws the page's annotations from their normal appearance streams
    /// (/AP /N, or the state /AS picks from a dictionary of them), each appearance's box under its /Matrix fitted to the
    /// annotation's /Rect. Hidden and no-view annotations (/F bits 2 and 6) and pop-up notes are not drawn; an annotation
    /// with no appearance is counted by its subtype and not drawn. `list` is the /Annots value (a reference or an array).
    pub fn annotations(&mut self, list: &Obj, base: M6, res: Option<&Dict>, form: &FormInfo, draw: DrawFn) -> Result<(), String> {
        let annots = match self.r.get(list)? {
            Obj::Arr(items) => items,
            _ => return Ok(()),
        };
        for raw in annots.iter() {
            let a = match self.r.get(raw)? {
                Obj::Dict(d) => d,
                _ => continue,
            };
            let subtype_obj = self.r.field(&a, "Subtype")?;
            let subtype = name_of(Some(&subtype_obj)).unwrap_or("unknown").to_string();
            // /F bit 2 (Hidden) and bit 6 (NoView, shown on print only) leave an annotation off the screen; a pop-up is a note's window
            let flags = self.r.field(&a, "F")?;
            let flags = js::to_int32(crate::file::num_of(&flags, 0.0));
            if (flags & (2 | 32)) != 0 || subtype == "Popup" {
                continue;
            }
            let rect = self.r.field(&a, "Rect")?;
            let rect = match rect {
                Obj::Arr(v) if v.len() >= 4 => v,
                _ => continue,
            };
            let x0 = self.num_get(&rect[0])?;
            let y0 = self.num_get(&rect[1])?;
            let x1 = self.num_get(&rect[2])?;
            let y1 = self.num_get(&rect[3])?;
            let ap = self.r.field(&a, "AP")?;
            let mut n = match &ap {
                Obj::Dict(d) => self.r.field(d, "N")?,
                _ => Obj::Null,
            };
            if let Obj::Dict(states) = n.clone() {
                let as_obj = self.r.field(&a, "AS")?;
                let key = name_of(Some(&as_obj)).unwrap_or("").to_string();
                n = self.r.get_opt(states.get(&key))?;
            }
            // a text field's value is drawn as text when the file asks for appearances to be made, or the widget has none
            let text = if subtype == "Widget" { form_text(&mut *self.r, &a)? } else { None };
            if let Some(text) = text {
                let lo = apply(&base, js::min(x0, x1), js::min(y0, y1));
                let hi = apply(&base, js::max(x0, x1), js::max(y0, y1));
                let bbox = BBox {
                    x0: js::min(lo.x, hi.x),
                    y0: js::min(lo.y, hi.y),
                    x1: js::max(lo.x, hi.x),
                    y1: js::max(lo.y, hi.y),
                };
                let has_stream = matches!(n, Obj::Stream(_));
                let show = match &text.value {
                    Some(v) => !v.is_empty() && (form.need_appearances || !has_stream),
                    None => false,
                };
                self.fields.push(PdfField { name: text.name.clone(), value: text.value.clone(), bbox, drawn: show });
                if show {
                    let value = text.value.clone().unwrap_or_default();
                    self.field_text(
                        &value,
                        text.da.as_deref(),
                        js::min(x0, x1),
                        js::min(y0, y1),
                        (y1 - y0).abs(),
                        form,
                        base,
                        draw,
                    )?;
                    continue;
                }
            }
            let stream: Rc<Stream> = match n {
                Obj::Stream(s) => s,
                _ => {
                    self.skip(&format!("annotations with no appearance: {subtype}"), 1.0);
                    continue;
                }
            };
            let bb = self.r.field(&stream.dict, "BBox")?;
            let bb = match bb {
                Obj::Arr(v) if v.len() >= 4 => v,
                _ => continue,
            };
            let bx0 = self.num_get(&bb[0])?;
            let by0 = self.num_get(&bb[1])?;
            let bx1 = self.num_get(&bb[2])?;
            let by1 = self.num_get(&bb[3])?;
            let mx = self.r.field(&stream.dict, "Matrix")?;
            let m: M6 = match mx {
                Obj::Arr(v) if v.len() == 6 => {
                    let mut out = [0.0; 6];
                    for (i, item) in v.iter().enumerate() {
                        out[i] = self.num_get(item)?;
                    }
                    out
                }
                _ => IDENTITY,
            };
            // the appearance's box once its matrix has turned it: the rectangle it must be fitted into
            let corners = [apply(&m, bx0, by0), apply(&m, bx1, by0), apply(&m, bx1, by1), apply(&m, bx0, by1)];
            let xs: Vec<f64> = corners.iter().map(|c| c.x).collect();
            let ys: Vec<f64> = corners.iter().map(|c| c.y).collect();
            let tx0 = js::min_of(&xs);
            let tx1 = js::max_of(&xs);
            let ty0 = js::min_of(&ys);
            let ty1 = js::max_of(&ys);
            if !(tx1 > tx0 && ty1 > ty0) {
                continue;
            }
            let sx = (js::max(x0, x1) - js::min(x0, x1)) / (tx1 - tx0);
            let sy = (js::max(y0, y1) - js::min(y0, y1)) / (ty1 - ty0);
            let fit: M6 = [sx, 0.0, 0.0, sy, js::min(x0, x1) - tx0 * sx, js::min(y0, y1) - ty0 * sy];
            let body = match self.r.decode(&stream) {
                Ok(b) => Some(b),
                Err(e) if is_hand(&e) => return Err(e),
                Err(_) => None,
            };
            let Some(body) = body else {
                self.skip("unreadable streams", 1.0);
                continue;
            };
            let fr = self.r.field(&stream.dict, "Resources")?;
            let own: Option<Rc<Dict>> = match fr {
                Obj::Dict(d) => Some(d),
                _ => None,
            };
            let content_res: Option<&Dict> = match &own {
                Some(d) => Some(d.as_ref()),
                None => res,
            };
            self.run = None;
            let gs = start_state(geometry::mul(&geometry::mul(&m, &fit), &base));
            draw(self, body.as_slice(), content_res, &gs, 1)?;
            self.run = None;
        }
        Ok(())
    }

    /// read.ts's fieldText(value, da, x0, y0, h, form, base): a text field's value drawn as one line in its box, with
    /// the field's default appearance (its colour and size, the font from the form's resources or Helvetica). A size of
    /// 0 is auto: the line takes 70 per cent of the height.
    #[allow(clippy::too_many_arguments)]
    pub fn field_text(&mut self, value: &[u16], da: Option<&[u16]>, x0: f64, y0: f64, h: f64, form: &FormInfo, base: M6, draw: DrawFn) -> Result<(), String> {
        let da_units: &[u16] = da.unwrap_or(&[]);
        let m = tf_match(da_units);
        let font = match &m {
            Some(m) => latin1_string(&m.font),
            None => "Helv".to_string(),
        };
        let given = match &m {
            Some(m) => js::to_number(&latin1_string(&m.size)),
            None => 0.0,
        };
        let size = if given > 0.0 { given } else { h * 0.7 };
        // the colour and other operators of the default appearance, without its font
        let ops_units: Vec<u16> = match (&m, da) {
            (Some(m), Some(d)) => d[..m.start].iter().chain(d[m.end..].iter()).copied().collect(),
            (None, Some(d)) => d.to_vec(),
            (_, None) => "0 g".encode_utf16().collect(),
        };
        let ops = js::trim(&latin1_string(&ops_units)).to_string();
        // a PDF text string for a simple font: a character past Latin-1 becomes ?, a line break a space
        let mut lit = String::new();
        let mut i = 0usize;
        while i < value.len() {
            let u = value[i];
            // Array.from walks code points: a pair of surrogates is one character (past Latin-1, so a ?)
            let (code, step) = if (0xd800..0xdc00).contains(&u) && i + 1 < value.len() && (0xdc00..0xe000).contains(&value[i + 1]) {
                (0x10000 + (((u as u32) - 0xd800) << 10) + ((value[i + 1] as u32) - 0xdc00), 2)
            } else {
                (u as u32, 1)
            };
            i += step;
            if code == 9 || code == 10 || code == 13 {
                lit.push(' ');
            } else if code > 255 {
                lit.push('?');
            } else if code == 40 || code == 41 || code == 92 {
                lit.push('\\');
                lit.push(char::from_u32(code).unwrap_or('?'));
            } else {
                lit.push(char::from_u32(code).unwrap_or('?'));
            }
        }
        let x = x0 + 2.0;
        let y = y0 + (h - size * 0.75) / 2.0;
        let content = format!(
            "q BT {ops} /{font} {} Tf {} {} Td ({lit}) Tj ET Q",
            js::to_fixed(size, 2),
            js::to_fixed(x, 2),
            js::to_fixed(y, 2)
        );
        // the content's bytes: each character's code unit, masked to a byte (read.ts's charCodeAt(0) & 255)
        let bytes: Vec<u8> = content.chars().map(|c| ((c as u32) & 255) as u8).collect();
        self.run = None;
        let fr = form_resources(&mut *self.r, form.dr.as_ref(), &font)?;
        let gs = start_state(base);
        draw(self, &bytes, Some(&fr), &gs, 1)?;
        self.run = None;
        Ok(())
    }
}
