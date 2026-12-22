//! epsWrite's pageEps (../src/write.ts) in Rust, step for step, with the EPSI preview (preview.rs). Every line is UTF-16 units,
//! as the TypeScript's strings are, so a name or a title with any character gives the TypeScript's bytes. The date the
//! file's %%CreationDate gives is the TypeScript's (`new Date().toISOString().slice(0, 10)`), sent in as it is written.
//!
//! Where the TypeScript would throw (a path operator with no numbers), this hands the page to the TypeScript, which throws.

use std::collections::{HashMap, HashSet};

use rodeo_format::js;
use rodeo_pdf::page_ops::{self, Token};

use crate::latin1::LATIN1_NAMES;
use crate::picture;
use crate::preview;

/// A JavaScript string of UTF-16 units.
pub type U = Vec<u16>;

/// joinParts' PART_CHARS: about 16 million units a piece.
const PART_CHARS: usize = 16 * 1024 * 1024;

/// A font the page sets text in, as pdfText.ts's FontSpec.
pub enum Font {
    /// a Latin Extended, Greek or Cyrillic font: its face and each code's glyph name (empty or absent: .notdef)
    Simple { face: U, names: Vec<Option<U>> },
    /// a CJK font, not written
    Cid,
    /// the Symbol font
    Symbol,
}

/// A DrawnPage as the TypeScript's pageEps reads it.
pub struct Page {
    pub width: f64,
    pub height: f64,
    pub content: U,
    pub states: HashMap<U, U>,
    pub images: f64,
    /// the fonts in the page's Map order
    pub fonts: Vec<(U, Font)>,
    pub unwritten: f64,
    pub pictures: HashMap<U, Vec<u8>>,
}

/// The file in pieces, and the counts the TypeScript gives back.
pub struct Eps {
    pub parts: Vec<U>,
    pub images_left_out: f64,
    pub chars_left_out: f64,
}

/// The TypeScript's FONTS: the PostScript name of each base font the page sets.
const FONTS: [(&str, &str); 4] = [("F1", "Helvetica"), ("F2", "Helvetica-Bold"), ("F3", "Helvetica-Oblique"), ("F4", "Helvetica-BoldOblique")];

/// Hands the input to the TypeScript (the call gives NO_WASM there).
pub fn handed() -> String {
    rodeo_format::wasm::to_typescript("the EPS writer needs the TypeScript for this input")
}

fn ascii(s: &str) -> U {
    s.encode_utf16().collect()
}

/// `num` in write.ts: 4 decimals, trailing zeros and a point dropped, -0 as 0.
pub fn num(v: f64) -> String {
    let mut out = String::new();
    push_num(&mut out, v);
    out
}

/// `num(v)` written on the end of `out`.
fn push_num(out: &mut String, v: f64) {
    let x = if v.abs() < 5e-7 { 0.0 } else { v };
    let from = out.len();
    js::push_fixed(out, x, 4);
    let end = from + strip_zeros(&out[from..]);
    out.truncate(end);
    if &out[from..] == "-0" {
        out.truncate(from);
        out.push('0');
    }
}

/// Where `s.replace(/\.?0+$/, "")` ends a number's fixed-point text.
fn strip_zeros(s: &str) -> usize {
    let b = s.as_bytes();
    let mut end = b.len();
    while end > 0 && b[end - 1] == b'0' {
        end -= 1;
    }
    if end < b.len() && end > 0 && b[end - 1] == b'.' {
        end -= 1;
    }
    end
}

/// The file's lines in the pieces joinParts makes of them: each about PART_CHARS long at most, a piece that isn't the last
/// ended by a newline. Written as they come, so the lines are never held apart from the pieces.
#[derive(Default)]
struct Text {
    parts: Vec<U>,
    piece: U,
    /// a number's text on its way to the piece
    digits: String,
}

impl Text {
    fn push(&mut self, line: &[u16]) {
        self.piece.extend_from_slice(line);
        self.end();
    }
    fn end(&mut self) {
        self.piece.push(10);
        if self.piece.len() >= PART_CHARS {
            self.parts.push(std::mem::take(&mut self.piece));
        }
    }
    /// The numbers as nums_text gives them, then ` op`, on a line.
    fn numbers(&mut self, a: &[f64], op: &str) {
        self.digits.clear();
        for (i, &v) in a.iter().enumerate() {
            if i > 0 {
                self.digits.push(' ');
            }
            push_num(&mut self.digits, v);
        }
        self.digits.push(' ');
        self.digits.push_str(op);
        self.piece.extend(self.digits.bytes().map(u16::from));
        self.end();
    }
    /// The pieces; the last line has no newline after it.
    fn done(mut self) -> Vec<U> {
        if self.piece.is_empty() {
            if let Some(last) = self.parts.last_mut() {
                last.pop();
            }
        } else {
            self.piece.pop();
            self.parts.push(self.piece);
        }
        self.parts
    }
}

/// A line being built: text in UTF-16 units.
#[derive(Default)]
struct Line(U);

impl Line {
    fn s(mut self, t: &str) -> Self {
        self.0.extend(t.encode_utf16());
        self
    }
    fn u(mut self, t: &[u16]) -> Self {
        self.0.extend_from_slice(t);
        self
    }
    /// a number as JavaScript's `${n}` gives it
    fn n(self, v: f64) -> Self {
        let t = js::num_to_string(v);
        self.s(&t)
    }
    /// a number as `num` gives it
    fn f(self, v: f64) -> Self {
        let t = num(v);
        self.s(&t)
    }
    fn done(self) -> U {
        self.0
    }
}

/// `"${a.map(num).join(" ")}"`
fn nums_text(a: &[f64]) -> String {
    let mut out = String::new();
    for (i, &v) in a.iter().enumerate() {
        if i > 0 {
            out.push(' ');
        }
        push_num(&mut out, v);
    }
    out
}

fn num_arg(a: &[f64], i: usize) -> Result<f64, String> {
    a.get(i).copied().ok_or_else(handed)
}

/// The page's operands: the first raw array, name and string.
fn first_arr<'a>(args: &[Token<'a>]) -> Option<&'a [u16]> {
    args.iter().find_map(|t| match t {
        Token::Arr { raw } => Some(*raw),
        _ => None,
    })
}
fn first_name<'a>(args: &[Token<'a>]) -> Option<&'a [u16]> {
    args.iter().find_map(|t| match t {
        Token::Name { v } => Some(*v),
        _ => None,
    })
}
fn first_str<'a>(args: &[Token<'a>]) -> Option<&'a [u16]> {
    args.iter().find_map(|t| match t {
        Token::Str { raw } => Some(*raw),
        _ => None,
    })
}

/// The PostScript for each extra font of the page (write.ts's extraFontDefs).
fn extra_font_defs(fonts: &[(U, Font)]) -> Vec<U> {
    let mut out = Vec::new();
    for (name, spec) in fonts {
        match spec {
            Font::Symbol => out.push(
                Line::default()
                    .s("/Rodeo")
                    .u(name)
                    .s(" /Symbol findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall currentdict end definefont pop")
                    .done(),
            ),
            Font::Cid => {}
            Font::Simple { face, names } => {
                let base = FONTS.iter().find(|(k, _)| ascii(k) == *face).map(|(_, v)| v.to_string()).unwrap_or_else(|| "undefined".to_string());
                let mut enc = String::new();
                for code in 0..256 {
                    if code > 0 {
                        enc.push(' ');
                    }
                    match names.get(code).and_then(|n| n.as_ref()).filter(|n| !n.is_empty()) {
                        Some(n) => {
                            enc.push('/');
                            enc.push_str(&String::from_utf16_lossy(n));
                        }
                        None => enc.push_str("/.notdef"),
                    }
                }
                out.push(
                    Line::default()
                        .s("/Rodeo")
                        .u(name)
                        .s(" /")
                        .s(&base)
                        .s(" findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding [")
                        .s(&enc)
                        .s("] def currentdict end definefont pop")
                        .done(),
                );
            }
        }
    }
    out
}

struct Ops<'a> {
    page: &'a Page,
    alpha_on: bool,
    out: Text,
    st: State,
    stack: Vec<State>,
    clip_next: Option<&'static str>,
    tm: Option<String>,
    text_open: bool,
    cid_left: f64,
    pictures: HashMap<U, Option<[U; 2]>>,
    written: HashSet<U>,
}

#[derive(Clone)]
struct State {
    fill: Vec<f64>,
    stroke: Vec<f64>,
    fill_alpha: f64,
    stroke_alpha: f64,
    font: U,
    size: f64,
    hscale: f64,
    render: f64,
}

impl Ops<'_> {
    /// a colour for a paint: mixed onto white, or on an interpreter with the Level 3 operator, set raw with its alpha
    fn colour(&self, rgb: &[f64], alpha: f64, op: &str) -> U {
        let white: Vec<f64> = page_ops::on_white(rgb, alpha);
        let mixed = format!("{} setrgbcolor", nums_text(&white));
        if !self.alpha_on {
            return ascii(&mixed);
        }
        let raw = format!("{} setrgbcolor {} .set{}constantalpha", nums_text(rgb), num(alpha), op);
        ascii(&format!("RodeoL3 {{ {raw} }} {{ {mixed} }} ifelse"))
    }

    fn fill_colour(&self) -> U {
        self.colour(&self.st.fill, self.st.fill_alpha, "fill")
    }

    fn stroke_colour(&self) -> U {
        self.colour(&self.st.stroke, self.st.stroke_alpha, "stroke")
    }

    /// paints the current path, then makes it the clip when W came before
    fn paint(&mut self, ops: U) {
        if let Some(clip) = self.clip_next.take() {
            if ops == ascii("newpath") {
                self.out.push(&Line::default().s(clip).s(" newpath").done());
            } else {
                self.out.push(&Line::default().s("gsave ").u(&ops).s(" grestore ").s(clip).s(" newpath").done());
            }
        } else {
            self.out.push(&ops);
        }
    }

    fn close_text(&mut self) {
        if self.text_open {
            self.out.push(&ascii("grestore"));
        }
        self.text_open = false;
    }

    /// The PostScript of a picture drawn with Do, computed once per name (pictureOps).
    fn picture_ops(&mut self, name: &[u16]) -> Option<[U; 2]> {
        if let Some(done) = self.pictures.get(name) {
            return done.clone();
        }
        let ops = match self.page.pictures.get(name).and_then(|b| picture::ps_picture(b)) {
            None => None,
            Some(pic) => {
                let width = pic.get("width").as_f64().unwrap_or(f64::NAN);
                let height = pic.get("height").as_f64().unwrap_or(f64::NAN);
                let comps = pic.get("comps").as_f64().unwrap_or(f64::NAN);
                let jpeg = pic.get("jpeg").as_bool().unwrap_or(false);
                let data = pic.get("data").as_bytes().unwrap_or(&[]);
                let (w, h) = (js::num_to_string(width), js::num_to_string(height));
                let dims = format!("{w} {h} 8 [{w} 0 0 -{h} 0 {h}]");
                // a JPEG is decoded by DCTDecode from the file; raw samples are read from the file through ASCII85
                let filter = if jpeg { "currentfile /ASCII85Decode filter /DCTDecode filter" } else { "currentfile /ASCII85Decode filter" };
                let op = if comps == 1.0 { format!("{dims} {filter} image") } else { format!("{dims} {filter} false 3 colorimage") };
                Some([ascii(&op), ascii(&picture::ascii85(data))])
            }
        };
        self.pictures.insert(name.to_vec(), ops.clone());
        ops
    }

    /// The font the text is set in: the page's own name when it has one, else F1.
    fn known_font(&self) -> U {
        let base = FONTS.iter().any(|(k, _)| ascii(k) == self.st.font);
        if base || self.page.fonts.iter().any(|(n, _)| *n == self.st.font) {
            self.st.font.clone()
        } else {
            ascii("F1")
        }
    }

    /// One content operator: `a` are the numbers since the last one, `args` its other operands.
    fn op(&mut self, v: &[u16], args: &[Token], a: &[f64]) -> Result<(), String> {
        match page_ops::op_name(v, &mut [0; 4]) {
            "q" => {
                self.stack.push(self.st.clone());
                self.out.push(&ascii("gsave"));
            }
            "Q" => {
                if let Some(s) = self.stack.pop() {
                    self.st = s;
                }
                self.out.push(&ascii("grestore"));
            }
            "cm" => {
                if a.len() == 6 {
                    self.out.push(&Line::default().s("[").s(&nums_text(a)).s("] concat").done());
                }
            }
            "w" => self.out.push(&Line::default().f(a.first().copied().unwrap_or(1.0)).s(" setlinewidth").done()),
            "J" => self.out.push(&Line::default().n(a.first().copied().unwrap_or(0.0)).s(" setlinecap").done()),
            "j" => self.out.push(&Line::default().n(a.first().copied().unwrap_or(0.0)).s(" setlinejoin").done()),
            "M" => self.out.push(&Line::default().f(a.first().copied().unwrap_or(10.0)).s(" setmiterlimit").done()),
            "d" => {
                let arr: U = match first_arr(args) {
                    Some(raw) => raw.to_vec(),
                    None => ascii("[]"),
                };
                let last = a.last().copied().unwrap_or(0.0);
                self.out.push(&Line::default().u(&arr).s(" ").f(last).s(" setdash").done());
            }
            "rg" => self.st.fill = a.iter().take(3).copied().collect(),
            "RG" => self.st.stroke = a.iter().take(3).copied().collect(),
            "gs" => {
                let al = match first_name(args) {
                    Some(n) => page_ops::state_alpha(self.page.states.get(n).map(|d| d.as_slice())),
                    None => page_ops::state_alpha(None),
                };
                self.st.fill_alpha = al.0;
                self.st.stroke_alpha = al.1;
            }
            "m" => {
                let (x, y) = (num_arg(a, 0)?, num_arg(a, 1)?);
                self.out.numbers(&[x, y], "moveto");
            }
            "l" => {
                let (x, y) = (num_arg(a, 0)?, num_arg(a, 1)?);
                self.out.numbers(&[x, y], "lineto");
            }
            "c" => {
                self.out.numbers(&a[..a.len().min(6)], "curveto");
            }
            "h" => self.out.push(&ascii("closepath")),
            "re" => {
                self.out.numbers(&a[..a.len().min(4)], "re");
            }
            "W" => self.clip_next = Some("clip"),
            "W*" => self.clip_next = Some("eoclip"),
            "n" => self.paint(ascii("newpath")),
            "S" => {
                let c = self.stroke_colour();
                self.paint(Line::default().u(&c).s(" stroke").done());
            }
            "f" | "F" => {
                let c = self.fill_colour();
                self.paint(Line::default().u(&c).s(" fill").done());
            }
            "f*" => {
                let c = self.fill_colour();
                self.paint(Line::default().u(&c).s(" eofill").done());
            }
            "B" => {
                let (f, s) = (self.fill_colour(), self.stroke_colour());
                self.paint(Line::default().s("gsave ").u(&f).s(" fill grestore ").u(&s).s(" stroke").done());
            }
            "B*" => {
                let (f, s) = (self.fill_colour(), self.stroke_colour());
                self.paint(Line::default().s("gsave ").u(&f).s(" eofill grestore ").u(&s).s(" stroke").done());
            }
            "BT" => self.tm = None,
            "ET" => {
                self.close_text();
                self.tm = None;
            }
            "Tf" => {
                if let Some(n) = first_name(args) {
                    self.st.font = n.to_vec();
                }
                self.st.size = a.first().copied().unwrap_or(self.st.size);
            }
            "Tz" => self.st.hscale = a.first().copied().unwrap_or(100.0),
            "Tr" => self.st.render = a.first().copied().unwrap_or(0.0),
            "Tm" => {
                self.close_text();
                if a.len() == 6 {
                    self.tm = Some(format!("[{}]", nums_text(a)));
                }
            }
            "Tj" => self.show(args)?,
            "Do" => {
                if let Some(n) = first_name(args) {
                    if let Some(ops) = self.picture_ops(n) {
                        self.out.push(&ops[0].clone());
                        self.out.push(&ops[1].clone());
                        self.written.insert(n.to_vec());
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// Tj: the string set in the font, in fill mode a run sharing one gsave, in the other modes its outline.
    fn show(&mut self, args: &[Token]) -> Result<(), String> {
        let Some(raw) = first_str(args) else {
            return Ok(());
        };
        // a CID (CJK) font is not written: its characters are left out and counted, as an image is
        let is_cid = self.page.fonts.iter().any(|(n, f)| *n == self.st.font && matches!(f, Font::Cid));
        if is_cid {
            self.cid_left += (page_ops::string_text(raw).len() / 2) as f64;
            return Ok(());
        }
        let known = self.known_font();
        let tm = self.tm.clone().unwrap_or_else(|| "[1 0 0 1 0 0]".to_string());
        let size = self.st.size;
        let font = Line::default()
            .s("/Rodeo")
            .u(&known)
            .s(" findfont [")
            .f(size * self.st.hscale / 100.0)
            .s(" 0 0 ")
            .f(size)
            .s(" 0 0] makefont setfont")
            .done();
        if self.st.render == 0.0 {
            if !self.text_open {
                self.out.push(&Line::default().s("gsave ").s(&tm).s(" concat 0 0 moveto").done());
            }
            self.text_open = true;
            let c = self.fill_colour();
            self.out.push(&Line::default().u(&font).s(" ").u(&c).s(" ").u(raw).s(" show").done());
            return Ok(());
        }
        self.close_text();
        let at = Line::default().s("gsave ").s(&tm).s(" concat 0 0 moveto ").u(&font).done();
        if self.st.render == 1.0 {
            let s = self.stroke_colour();
            self.out.push(&Line::default().u(&at).s(" ").u(raw).s(" false charpath ").u(&s).s(" stroke grestore").done());
        } else if self.st.render == 2.0 {
            let (f, s) = (self.fill_colour(), self.stroke_colour());
            self.out.push(
                &Line::default()
                    .u(&at)
                    .s(" ")
                    .u(raw)
                    .s(" false charpath gsave ")
                    .u(&f)
                    .s(" fill grestore ")
                    .u(&s)
                    .s(" stroke grestore")
                    .done(),
            );
        }
        Ok(())
    }
}

/// An EPS file of the page (pageEps), the file's date as `new Date().toISOString().slice(0, 10)` gives it.
pub fn page_eps(page: &Page, title: &[u16], date: &str) -> Result<Eps, String> {
    if !page.width.is_finite() || !page.height.is_finite() {
        return Err(handed());
    }
    let w = js::max(1.0, page.width);
    let h = js::max(1.0, page.height);
    // the states the page sets an opacity in; when there are none, the file is written as it was before
    let alpha_on = page.states.values().any(|d| {
        let al = page_ops::state_alpha(Some(d));
        al.0 < 1.0 || al.1 < 1.0
    });
    // %%Title: non-ASCII units become ?, then parentheses and backslashes go, and a DSC line keeps 200 units
    let t: U = title
        .iter()
        .map(|&u| if (0x20..=0x7e).contains(&u) { u } else { 0x3f })
        .filter(|&u| u != 0x28 && u != 0x29 && u != 0x5c)
        .take(200)
        .collect();

    let mut lines = Text::default();
    lines.push(&ascii("%!PS-Adobe-3.0 EPSF-3.0"));
    lines.push(&Line::default().s("%%BoundingBox: 0 0 ").n(w.ceil()).s(" ").n(h.ceil()).done());
    lines.push(&Line::default().s("%%HiResBoundingBox: 0 0 ").f(w).s(" ").f(h).done());
    lines.push(&Line::default().s("%%Title: (").u(&t).s(")").done());
    lines.push(&ascii("%%Creator: Rodeo (File > Export > Export EPSF)"));
    lines.push(&Line::default().s("%%CreationDate: (").s(date).s(")").done());
    lines.push(&ascii("%%DocumentNeededResources: font Helvetica Helvetica-Bold Helvetica-Oblique Helvetica-BoldOblique"));
    lines.push(&ascii("%%LanguageLevel: 2"));
    lines.push(&ascii("%%Pages: 1"));
    // the EPSI preview is part of the header comments, so it comes before %%EndComments
    let prev = preview::page_preview(page);
    for l in preview::epsi_preview(&prev) {
        lines.push(&ascii(&l));
    }
    lines.push(&ascii("%%EndComments"));
    lines.push(&ascii("%%BeginProlog"));
    lines.push(&ascii("/RodeoDict 16 dict def"));
    lines.push(&ascii("RodeoDict begin"));
    lines.push(&ascii("/re { 4 2 roll moveto 1 index 0 rlineto 0 exch rlineto neg 0 rlineto closepath } bind def"));
    // the encoding the base strings are written in: Latin-1, with cp1252's own characters at 0x80 to 0x9F
    let mut latin = String::from("/RodeoLatin [");
    for (i, n) in LATIN1_NAMES.iter().enumerate() {
        if i > 0 {
            latin.push(' ');
        }
        latin.push('/');
        latin.push_str(n);
    }
    latin.push_str("] def");
    lines.push(&ascii(&latin));
    // a copy of a font with that encoding
    lines.push(&ascii("/latin1 { findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding RodeoDict /RodeoLatin get def currentdict end definefont pop } bind def"));
    for (k, name) in FONTS {
        lines.push(&ascii(&format!("/Rodeo{k} /{name} latin1")));
    }
    // the extra fonts pdfText.ts made: a Latin Extended, Greek or Cyrillic font with its glyph names by code
    for l in extra_font_defs(&page.fonts) {
        lines.push(&l);
    }
    // Level 3 constant alpha, when the interpreter has it: a test made once, so every paint can use it
    if alpha_on {
        lines.push(&ascii("/RodeoL3 /.setfillconstantalpha where { pop /.setstrokeconstantalpha where { pop true } { false } ifelse } { false } ifelse def"));
    }
    lines.push(&ascii("end"));
    lines.push(&ascii("%%EndProlog"));
    lines.push(&ascii("%%Page: 1 1"));
    lines.push(&ascii("RodeoDict begin"));
    lines.push(&ascii("save"));
    // PostScript's own defaults, set here so the page never depends on the state the printer left
    lines.push(&ascii("0 setlinecap 0 setlinejoin 10 setmiterlimit"));

    let mut ops = Ops {
        page,
        alpha_on,
        out: lines,
        st: State { fill: vec![0.0, 0.0, 0.0], stroke: vec![0.0, 0.0, 0.0], fill_alpha: 1.0, stroke_alpha: 1.0, font: ascii("F1"), size: 12.0, hscale: 100.0, render: 0.0 },
        stack: Vec::new(),
        clip_next: None,
        tm: None,
        text_open: false,
        cid_left: 0.0,
        pictures: HashMap::new(),
        written: HashSet::new(),
    };
    // the operands since the last operator, and the numbers among them
    let mut args: Vec<Token> = Vec::new();
    let mut a: Vec<f64> = Vec::new();
    for t in page_ops::tokens(&page.content) {
        match t {
            Token::Op { v } => {
                ops.op(v, &args, &a)?;
                args.clear();
                a.clear();
            }
            Token::Num { v, .. } => a.push(v),
            other => args.push(other),
        }
    }
    ops.close_text();
    // the last piece ends with the newline the file ends with (the empty line after %%EOF)
    for l in ["restore", "end", "showpage", "%%Trailer", "%%EOF", ""] {
        ops.out.push(&ascii(l));
    }
    Ok(Eps { parts: ops.out.done(), images_left_out: js::max(0.0, page.images - ops.written.len() as f64), chars_left_out: page.unwritten + ops.cid_left })
}
