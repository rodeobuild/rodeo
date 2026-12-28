//! read.ts's Painter.draw, the text operators (slice 2f part 1), in Rust: BT to TJ, the strings shown through the font,
//! the text run that they make (merged with the run before it when they join), and the Type 3 glyphs a run paints.
//! painter_draw.rs has the walk and the other operators.

use std::cell::Cell;
use std::rc::Rc;

use rodeo_format::js;

use crate::file::{name_of, Dict, Obj};
use crate::font::{byte_codes, run_box};
use crate::font_load::Font;
use crate::geometry::{self, box_empty, box_meet, BBox, IDENTITY, M6};
use crate::painter::{gray, PdfColor, PdfText, Painter, Run};
use crate::painter_annotations::Type3Glyph;
use crate::painter_draw::{apply, draw_hook, num_of_obj, Walk};

/// The operators whose colour a d1 glyph ignores (read.ts's COLOUR_OPS).
pub const COLOUR_OPS: &[&str] = &["g", "G", "rg", "RG", "k", "K", "cs", "CS", "sc", "SC", "scn", "SCN"];

/// What a text operator shows: one string, or the TJ array of strings and kerns.
pub enum Body {
    Str(Vec<u8>),
    Arr(Vec<Obj>),
}

/// The characters read.ts's NONCHARACTERS removes (U+FDD0 to U+FDEF, U+FFFE and U+FFFF, as UTF-16 units).
fn is_nonchar(u: u16) -> bool {
    (0xFDD0..=0xFDEF).contains(&u) || u == 0xFFFE || u == 0xFFFF
}

thread_local! {
    /// Set when the page being read needs read.ts's reading order or its /ActualText: a text with a right-to-left letter, an
    /// /ActualText in a complex script, or one over a glyph with no text of its own. page_op hands such a page over.
    pub static READ_IN_TS: Cell<bool> = const { Cell::new(false) };
}

/// A UTF-16 unit of a right-to-left letter (Hebrew, Arabic, Syriac, Thaana, N'Ko, presentation forms): read.ts's RTL_LETTER.
fn is_rtl_unit(u: u16) -> bool {
    (0x0590..=0x08FF).contains(&u) || (0xFB1D..=0xFDFF).contains(&u) || (0xFE70..=0xFEFF).contains(&u)
}

/// Whether an /ActualText's bytes hold a letter of a complex script (read.ts's actualTextOf and COMPLEX_LETTER).
pub fn says_complex_script(bytes: &[u8]) -> bool {
    let complex = |u: u16| is_rtl_unit(u) || (0x0900..=0x109F).contains(&u) || (0x1780..=0x17FF).contains(&u);
    match bytes {
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).encode_utf16().any(complex),
        [0xFE, 0xFF, rest @ ..] => rest.chunks_exact(2).any(|c| complex(u16::from_be_bytes([c[0], c[1]]))),
        _ => false,
    }
}

/// JavaScript's whitespace for one UTF-16 unit (String.prototype.trim).
fn is_js_space(u: u16) -> bool {
    char::from_u32(u as u32).map_or(false, js::is_space)
}

/// read.ts's sameColor: each component within 1e-3.
fn same_colour(a: &PdfColor, b: &PdfColor) -> bool {
    (a.r - b.r).abs() < 1e-3 && (a.g - b.g).abs() < 1e-3 && (a.b - b.b).abs() < 1e-3
}

impl Walk {
    /// Shows the bytes of a string: its characters into `out` (one entry per code), its advance moving the text matrix.
    pub fn show(&mut self, s: &[u8], out: &mut Vec<Vec<u16>>) -> Result<(), String> {
        let f: Rc<Font> = match &self.st.font {
            Some(f) => Rc::clone(f),
            None => return Ok(()),
        };
        // a predefined CMap's codes are read by its code space; otherwise one byte, or two, a code
        let codes = match f.codes(s) {
            Some(c) => c,
            None => byte_codes(s, f.two_byte),
        };
        for code in codes {
            let ch: Vec<u16> = f.text(code)?.into_iter().filter(|u| !is_nonchar(*u)).collect();
            out.push(ch);
            // a Type 3 character's glyph is painted under the text matrix as it is for this character, before the advance
            if let Some(t3) = &f.type3 {
                let inner = geometry::mul(&t3.matrix, &[self.st.size * (self.st.h_scale / 100.0), 0.0, 0.0, self.st.size, 0.0, self.st.rise]);
                let ctm = geometry::mul(&geometry::mul(&inner, &self.tm), &self.st.ctm);
                self.pending_glyphs.push(Type3Glyph { font: Rc::clone(&f), code, ctm });
            }
            let w0 = f.width(code)? / 1000.0;
            let space = if !f.two_byte && code == 32.0 { self.st.word_space } else { 0.0 };
            let tx = (w0 * self.st.size + self.st.char_space + space) * (self.st.h_scale / 100.0);
            self.tm = geometry::mul(&[1.0, 0.0, 0.0, 1.0, tx, 0.0], &self.tm);
        }
        Ok(())
    }

    /// The text matrix's run for the current state: the font size and rise under the text matrix, then the CTM.
    fn trm(&self) -> M6 {
        geometry::mul(&geometry::mul(&[self.st.size * (self.st.h_scale / 100.0), 0.0, 0.0, self.st.size, 0.0, self.st.rise], &self.tm), &self.st.ctm)
    }

    /// Starts a text run where the text matrix is now and shows `body` (read.ts's text closure).
    pub fn text_run(&mut self, p: &mut Painter, res: Option<&Dict>, depth: usize, body: &Body) -> Result<(), String> {
        let m0 = self.trm();
        let mut out: Vec<Vec<u16>> = Vec::new();
        self.pending_glyphs = Vec::new();
        match body {
            Body::Str(s) => self.show(s, &mut out)?,
            Body::Arr(items) => {
                for e in items {
                    match e {
                        Obj::Str(s) => self.show(s, &mut out)?,
                        Obj::Num(n) => {
                            let tx = (-n / 1000.0) * self.st.size * (self.st.h_scale / 100.0);
                            self.tm = geometry::mul(&[1.0, 0.0, 0.0, 1.0, tx, 0.0], &self.tm);
                            // a kern of a quarter em or more reads as a space
                            if *n < -250.0 {
                                out.push(vec![32]);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        if out.iter().any(|c| c.is_empty()) && p.marks.iter().any(|m| m.actual) {
            READ_IN_TS.with(|c| c.set(true));
        }
        let m1 = self.trm();
        let glyphs = std::mem::take(&mut self.pending_glyphs);
        // invisible text (OCR layers) and text with no font draw nothing
        if self.st.render == 3.0 || self.st.render == 7.0 || self.st.font.is_none() {
            return Ok(());
        }
        // a Type 3 font's characters are painted by their glyph procedures, which run before the text is kept
        let painted = if glyphs.is_empty() { 0 } else { p.paint_type3(&glyphs, &self.st, res, depth, draw_hook)? };
        let mut units: Vec<u16> = out.concat();
        units.retain(|u| !(*u <= 0x1f || *u == 0x7f));
        if units.iter().any(|u| is_rtl_unit(*u)) {
            READ_IN_TS.with(|c| c.set(true));
        }
        if units.iter().all(|u| is_js_space(*u)) {
            // characters with no text behind them (a font without a character map), unless their glyphs are painted
            if !out.is_empty() && out.iter().all(|c| c.is_empty()) && painted == 0 {
                p.skip("unreadable text", 1.0);
            }
            if let Some(run) = p.run.as_mut() {
                run.end = apply(&m1, 0.0, 0.0);
                // a space shown on its own (each letter placed by itself) is written once a letter follows it
                if !units.is_empty() {
                    run.spaced = true;
                }
            }
            return Ok(());
        }
        let start = apply(&m0, 0.0, 0.0);
        let end = apply(&m1, 0.0, 0.0);
        let size = js::hypot(&[m0[2], m0[3]]);
        let angle = (js::atan2(m0[1], m0[0]) * 180.0) / std::f64::consts::PI;
        // text is not cut into glyphs: a run is dropped only when its box, from its start to its end and one em up, misses the clip
        let r = run_box((start.x, start.y), (end.x, end.y), angle, size);
        let run_rect = BBox { x0: r[0], y0: r[1], x1: r[2], y1: r[3] };
        let clipped = match self.st.clip.rect {
            Some(c) => box_empty(&box_meet(&run_rect, &c)),
            None => false,
        };
        if !p.shown() || clipped {
            p.run = None;
            return Ok(());
        }
        if self.st.clip.shaped {
            p.shaped_clip = true;
        }
        let stroking = self.st.render == 1.0 || self.st.render == 5.0;
        let color = (if stroking { self.st.stroke } else { self.st.fill }).unwrap_or_else(|| gray(0.0));
        let alpha = if stroking { self.st.stroke_alpha } else { self.st.fill_alpha };
        // text that its glyphs paint is kept invisible (opacity 0): it stays searchable and selectable, and the glyphs are what shows
        let opacity: Option<f64> = if painted > 0 {
            Some(0.0)
        } else if alpha < 1.0 {
            Some(alpha)
        } else {
            None
        };
        let str_units = units;
        let last = p.run.take();
        if let Some(mut last) = last {
            if (last.text.angle - angle).abs() < 0.5 && (last.text.size - size).abs() <= size * 0.02 && same_colour(&last.text.color, &color) && last.text.opacity == opacity {
                let u = (js::cos((angle * std::f64::consts::PI) / 180.0), js::sin((angle * std::f64::consts::PI) / 180.0));
                let dx = start.x - last.end.x;
                let dy = start.y - last.end.y;
                let along = dx * u.0 + dy * u.1;
                let across = -dx * u.1 + dy * u.0;
                if across.abs() < size * 0.2 && along > -size * 0.3 && along < size * 1.5 {
                    let gap = (last.spaced || along > size * 0.2) && last.text.text.last() != Some(&32) && str_units.first() != Some(&32);
                    if gap {
                        last.text.text.push(32);
                    }
                    last.text.text.extend_from_slice(&str_units);
                    last.end = end;
                    last.spaced = false;
                    last.text.width = js::hypot(&[end.x - last.text.at.x, end.y - last.text.at.y]);
                    let idx = last.index;
                    if let Some(entry) = p.texts.get_mut(idx) {
                        entry.text = last.text.text.clone();
                        entry.width = last.text.width;
                    }
                    p.run = Some(last);
                    return Ok(());
                }
            }
        }
        let width = js::hypot(&[end.x - start.x, end.y - start.y]);
        let t = PdfText { at: start, angle, size, width, text: str_units, color, opacity, layer: p.layer_now(), face: None, bold: None, italic: None };
        let index = p.texts.len();
        p.texts.push(t.clone());
        p.run = Some(Run { text: t, end, index, spaced: false });
        Ok(())
    }

    /// The text operators (BT to TJ). Returns whether the operator is one of them.
    pub fn text_operator(&mut self, p: &mut Painter, res: Option<&Dict>, depth: usize, op: &str) -> Result<bool, String> {
        match op {
            "BT" => {
                self.tm = IDENTITY;
                self.tlm = IDENTITY;
            }
            "ET" => {}
            "Tc" => self.st.char_space = num_of_obj(self.ops.first()),
            "Tw" => self.st.word_space = num_of_obj(self.ops.first()),
            "Tz" => self.st.h_scale = num_of_obj(self.ops.first()),
            "TL" => self.st.leading = num_of_obj(self.ops.first()),
            "Ts" => self.st.rise = num_of_obj(self.ops.first()),
            "Tr" => self.st.render = num_of_obj(self.ops.first()),
            "Tf" => {
                let fonts = match res {
                    Some(rd) => p.r.field(rd, "Font")?,
                    None => Obj::Null,
                };
                let key = name_of(self.ops.first()).unwrap_or("").to_string();
                let fd = match &fonts {
                    Obj::Dict(d) => match d.get(&key) {
                        Some(o) => p.r.get(o)?,
                        None => Obj::Null,
                    },
                    _ => Obj::Null,
                };
                self.st.font = match fd {
                    Obj::Dict(d) => {
                        let texts = Rc::clone(&p.cmap_texts);
                        Some(p.font(&d, &texts[..])?)
                    }
                    _ => None,
                };
                self.st.size = num_of_obj(self.ops.get(1));
            }
            "Td" => {
                let m = [1.0, 0.0, 0.0, 1.0, num_of_obj(self.ops.first()), num_of_obj(self.ops.get(1))];
                self.tlm = geometry::mul(&m, &self.tlm);
                self.tm = self.tlm;
            }
            "TD" => {
                self.st.leading = -num_of_obj(self.ops.get(1));
                let m = [1.0, 0.0, 0.0, 1.0, num_of_obj(self.ops.first()), num_of_obj(self.ops.get(1))];
                self.tlm = geometry::mul(&m, &self.tlm);
                self.tm = self.tlm;
            }
            "Tm" => {
                self.tlm = [num_of_obj(self.ops.first()), num_of_obj(self.ops.get(1)), num_of_obj(self.ops.get(2)), num_of_obj(self.ops.get(3)), num_of_obj(self.ops.get(4)), num_of_obj(self.ops.get(5))];
                self.tm = self.tlm;
            }
            "T*" => {
                let m = [1.0, 0.0, 0.0, 1.0, 0.0, -self.st.leading];
                self.tlm = geometry::mul(&m, &self.tlm);
                self.tm = self.tlm;
            }
            "Tj" => {
                if let Some(Obj::Str(s)) = self.ops.first().cloned() {
                    self.text_run(p, res, depth, &Body::Str(s.as_ref().clone()))?;
                }
            }
            "'" | "\"" => {
                if op == "\"" {
                    self.st.word_space = num_of_obj(self.ops.first());
                    self.st.char_space = num_of_obj(self.ops.get(1));
                }
                let m = [1.0, 0.0, 0.0, 1.0, 0.0, -self.st.leading];
                self.tlm = geometry::mul(&m, &self.tlm);
                self.tm = self.tlm;
                if let Some(Obj::Str(s)) = self.ops.last().cloned() {
                    self.text_run(p, res, depth, &Body::Str(s.as_ref().clone()))?;
                }
            }
            "TJ" => {
                if let Some(Obj::Arr(items)) = self.ops.first().cloned() {
                    self.text_run(p, res, depth, &Body::Arr(items.as_ref().clone()))?;
                }
            }
            _ => return Ok(false),
        }
        Ok(true)
    }
}

