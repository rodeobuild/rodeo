//! emf's writer in Rust: write.ts's pageEmf, step for step (the records, their fields and the header), so it gives the TypeScript's
//! bytes to the bit. The page is read as the TypeScript reads it: the content's operators with pdf/pageOps' tokens and
//! arrayNumbers, stringText, stateAlpha and onWhite (rodeo-pdf's page_ops), the pictures decoded by codecs' png and jpeg.
//!
//! A field the TypeScript writes from an operand that is missing becomes NaN there (a DataView writes 0 for it), as here.
//! A record whose fields overrun its bytes is a RangeError in the TypeScript: here it is handed to the TypeScript, which throws.

use std::collections::HashSet;

use rodeo_codecs::{jpeg, png};
use rodeo_format::{js, Value};
use rodeo_pdf::page_ops::{self, Token};

use crate::helvetica::helvetica_width;

/// A point in page units: hundredths of a millimetre.
const UNIT: f64 = 2540.0 / 72.0;
const EMR_HEADER: u32 = 1;
const EMR_POLYBEZIERTO: u32 = 5;
const EMR_EOF: u32 = 14;
const EMR_SETMAPMODE: u32 = 17;
const EMR_SETBKMODE: u32 = 18;
const EMR_SETPOLYFILLMODE: u32 = 19;
const EMR_SETTEXTALIGN: u32 = 22;
const EMR_SETTEXTCOLOR: u32 = 24;
const EMR_MOVETOEX: u32 = 27;
const EMR_SAVEDC: u32 = 33;
const EMR_RESTOREDC: u32 = 34;
const EMR_SELECTOBJECT: u32 = 37;
const EMR_CREATEBRUSHINDIRECT: u32 = 39;
const EMR_DELETEOBJECT: u32 = 40;
const EMR_LINETO: u32 = 54;
const EMR_BEGINPATH: u32 = 59;
const EMR_ENDPATH: u32 = 60;
const EMR_CLOSEFIGURE: u32 = 61;
const EMR_FILLPATH: u32 = 62;
const EMR_STROKEANDFILLPATH: u32 = 63;
const EMR_STROKEPATH: u32 = 64;
const EMR_SELECTCLIPPATH: u32 = 67;
const EMR_STRETCHDIBITS: u32 = 81;
const EMR_PLGBLT: u32 = 79;
const EMR_EXTCREATEFONTINDIRECTW: u32 = 82;
const EMR_EXTTEXTOUTW: u32 = 84;
const EMR_EXTCREATEPEN: u32 = 95;

/// The most pixels a picture is written with.
const MAX_PICTURE_PIXELS: f64 = 16_000_000.0;
const SRCCOPY: u32 = 0x00cc0020;
const NULL_BRUSH: u32 = 0x80000005;
const NULL_PEN: u32 = 0x80000008;
const SYSTEM_FONT: u32 = 0x8000000d;
/// Object table slots: a pen, a brush and a font at a time.
const PEN: u32 = 1;
const BRUSH: u32 = 2;
const FONT: u32 = 3;
const PS_GEOMETRIC: u32 = 0x10000;
const PS_USERSTYLE: u32 = 7;
/// PDF line caps (J: butt, round, square) and joins (j: miter, round, bevel) as pen style bits.
const CAPS: [u32; 3] = [0x200, 0, 0x100];
const JOINS: [u32; 3] = [0x2000, 0, 0x1000];

type M = [f64; 6];
type Pt = [f64; 2];

/// The writer's output: the file and the images it leaves out.
pub struct Emf {
    pub bytes: Vec<u8>,
    pub images_left_out: f64,
}

/// The handed-over error: the TypeScript does the page.
pub fn handed() -> String {
    rodeo_format::wasm::to_typescript("the EMF writer needs the TypeScript for this page")
}

/// JavaScript's ToUint8 of a number.
fn to_uint8(x: f64) -> u8 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(256.0) as u8
}

/// Little-endian fields written into one record: a number is written as the DataView setter for its field would.
struct Fields<'a> {
    buf: &'a mut [u8],
    at: usize,
    bad: bool,
}

impl Fields<'_> {
    fn put(&mut self, b: &[u8]) {
        if self.at + b.len() > self.buf.len() {
            self.bad = true;
            return;
        }
        self.buf[self.at..self.at + b.len()].copy_from_slice(b);
        self.at += b.len();
    }
    /// `x >>> 0` for each
    fn u32(&mut self, xs: &[f64]) {
        for &x in xs {
            let v = js::to_uint32(x);
            self.put(&v.to_le_bytes());
        }
    }
    /// Math.round, then the signed 32-bit value
    fn i32(&mut self, xs: &[f64]) {
        for &x in xs {
            let v = js::to_int32(js::round(x));
            self.put(&v.to_le_bytes());
        }
    }
    fn f32(&mut self, xs: &[f64]) {
        for &x in xs {
            self.put(&(x as f32).to_le_bytes());
        }
    }
    fn u8(&mut self, xs: &[u8]) {
        self.put(xs);
    }
    /// `s` as UTF-16LE in a field of `chars` characters, zero-filled.
    fn utf16(&mut self, s: &[u16], chars: usize) {
        for i in 0..chars {
            let u = if i < s.len() { s[i] } else { 0 };
            self.put(&u.to_le_bytes());
        }
    }
    fn bytes(&mut self, xs: &[u8]) {
        self.put(xs);
    }
}

/// The records of a metafile, in order, each a multiple of 4 bytes long.
#[derive(Default)]
struct Records {
    parts: Vec<Vec<u8>>,
    bytes: usize,
    bad: bool,
}

impl Records {
    /// A record of `type` with `body` bytes after its type and size, written by `write` (zeros where it writes nothing).
    fn add(&mut self, ty: u32, body: usize, write: impl FnOnce(&mut Fields)) {
        let size = 8 + body.div_ceil(4) * 4;
        let mut buf = vec![0u8; size];
        let mut f = Fields { buf: &mut buf, at: 0, bad: false };
        f.u32(&[ty as f64, size as f64]);
        write(&mut f);
        if f.bad {
            self.bad = true;
        }
        self.parts.push(buf);
        self.bytes += size;
    }
    /// A record of 32-bit integers.
    fn ints(&mut self, ty: u32, xs: &[f64]) {
        self.add(ty, 4 * xs.len(), |f| f.i32(xs));
    }
}

/// `m` then `n`, as PDF composes them (row vectors).
fn times(m: &M, n: &M) -> M {
    [
        m[0] * n[0] + m[1] * n[2],
        m[0] * n[1] + m[1] * n[3],
        m[2] * n[0] + m[3] * n[2],
        m[2] * n[1] + m[3] * n[3],
        m[4] * n[0] + m[5] * n[2] + n[4],
        m[4] * n[1] + m[5] * n[3] + n[5],
    ]
}

/// How much a matrix scales lengths (the square root of its area scale).
fn scale_of(m: &M) -> f64 {
    (m[0] * m[3] - m[1] * m[2]).abs().sqrt()
}

/// A GDI COLORREF: red, green and blue bytes, each clamped (a missing channel is 0).
fn color_ref(rgb: &[f64]) -> u32 {
    let byte = |i: usize| -> u32 {
        let c = rgb.get(i).copied().unwrap_or(0.0);
        let v = js::max(0.0, js::min(255.0, js::round(c * 255.0)));
        (js::to_int32(v) as u32) & 0xff
    };
    byte(0) | (byte(1) << 8) | (byte(2) << 16)
}

/// `a[i]`, or NaN where the operand is missing (arithmetic on undefined).
fn arg(a: &[f64], i: usize) -> f64 {
    a.get(i).copied().unwrap_or(f64::NAN)
}

fn nums(args: &[Token]) -> Vec<f64> {
    args.iter()
        .filter_map(|t| match t {
            Token::Num { v, .. } => Some(*v),
            _ => None,
        })
        .collect()
}

#[derive(Clone)]
struct State {
    ctm: M,
    fill: Vec<f64>,
    stroke: Vec<f64>,
    fill_alpha: f64,
    stroke_alpha: f64,
    width: f64,
    cap: f64,
    join: f64,
    dash: Vec<f64>,
    font: Vec<u16>,
    size: f64,
    hscale: f64,
}

/// A path's record: its type and points (page units).
struct Seg {
    ty: u32,
    pts: Vec<f64>,
}

struct Writer<'a> {
    pictures: &'a std::collections::HashMap<Vec<u16>, Vec<u8>>,
    states: &'a std::collections::HashMap<Vec<u16>, Vec<u16>>,
    h: f64,
    right: f64,
    bottom: f64,
    out: Records,
    st: State,
    stack: Vec<State>,
    written: HashSet<Vec<u16>>,
    path: Vec<Seg>,
    clip_next: u8,
    tm: M,
}

/// A point in the user space `m` maps, in page units (y down from the page's height `h`).
fn at_point(h: f64, x: f64, y: f64, m: &M) -> Pt {
    [js::round((m[0] * x + m[2] * y + m[4]) * UNIT), js::round((h - (m[1] * x + m[3] * y + m[5])) * UNIT)]
}

impl Writer<'_> {
    /// A point in the user space `m` maps, in page units.
    fn at(&self, x: f64, y: f64, m: &M) -> Pt {
        at_point(self.h, x, y, m)
    }

    fn write_path(&mut self) {
        self.out.ints(EMR_BEGINPATH, &[]);
        let (right, bottom) = (self.right, self.bottom);
        for s in &self.path {
            if s.ty == EMR_POLYBEZIERTO {
                let n = s.pts.len();
                self.out.add(s.ty, 20 + 4 * n, |f| {
                    let mut all = vec![0.0, 0.0, right, bottom, (n / 2) as f64];
                    all.extend_from_slice(&s.pts);
                    f.i32(&all);
                });
            } else {
                self.out.ints(s.ty, &s.pts);
            }
        }
        self.out.ints(EMR_ENDPATH, &[]);
    }

    /// Paints the path built (`fill` 1 nonzero, 2 even-odd, 0 none), then makes it the clip when W came before.
    fn paint(&mut self, fill: u8, stroke: bool) {
        if !self.path.is_empty() && (fill != 0 || stroke) {
            if fill != 0 {
                self.out.ints(EMR_SETPOLYFILLMODE, &[if fill == 2 { 1.0 } else { 2.0 }]);
                let c = color_ref(&page_ops::on_white(&self.st.fill, self.st.fill_alpha)) as f64;
                self.out.add(EMR_CREATEBRUSHINDIRECT, 16, |f| f.u32(&[BRUSH as f64, 0.0, c, 0.0]));
                self.out.ints(EMR_SELECTOBJECT, &[BRUSH as f64]);
            }
            if stroke {
                let k = scale_of(&self.st.ctm) * UNIT;
                let dashes: Vec<f64> = self.st.dash.iter().map(|&d| js::max(1.0, js::round(d * k))).collect();
                let caps = js::at(&CAPS, self.st.cap).unwrap_or(0);
                let joins = js::at(&JOINS, self.st.join).unwrap_or(0);
                let style = PS_GEOMETRIC | caps | joins | if dashes.is_empty() { 0 } else { PS_USERSTYLE };
                let width = js::max(1.0, js::round(self.st.width * k));
                let c = color_ref(&page_ops::on_white(&self.st.stroke, self.st.stroke_alpha)) as f64;
                let n = dashes.len();
                self.out.add(EMR_EXTCREATEPEN, 44 + 4 * n, |f| {
                    f.u32(&[PEN as f64, 0.0, 0.0, 0.0, 0.0, style as f64, width, 0.0, c, 0.0, n as f64]);
                    f.u32(&dashes);
                });
                self.out.ints(EMR_SELECTOBJECT, &[PEN as f64]);
            }
            self.write_path();
            let (right, bottom) = (self.right, self.bottom);
            let ty = if fill != 0 && stroke {
                EMR_STROKEANDFILLPATH
            } else if fill != 0 {
                EMR_FILLPATH
            } else {
                EMR_STROKEPATH
            };
            self.out.ints(ty, &[0.0, 0.0, right, bottom]);
            if fill != 0 {
                self.out.ints(EMR_SELECTOBJECT, &[NULL_BRUSH as f64]);
                self.out.ints(EMR_DELETEOBJECT, &[BRUSH as f64]);
            }
            if stroke {
                self.out.ints(EMR_SELECTOBJECT, &[NULL_PEN as f64]);
                self.out.ints(EMR_DELETEOBJECT, &[PEN as f64]);
            }
        }
        if self.clip_next != 0 && !self.path.is_empty() {
            self.out.ints(EMR_SETPOLYFILLMODE, &[if self.clip_next == 2 { 1.0 } else { 2.0 }]);
            self.write_path();
            self.out.ints(EMR_SELECTCLIPPATH, &[1.0]);
        }
        self.clip_next = 0;
        self.path.clear();
    }

    /// Tj: the string's characters in Arial (Arial Narrow for narrow fonts), each at Helvetica's advance.
    fn text(&mut self, raw: &[u16]) {
        let s: Vec<u16> = page_ops::string_text(raw).into_iter().filter(|&u| u != 0x0d && u != 0x0a).collect();
        if s.is_empty() {
            return;
        }
        // F2 and F4 are bold, F3 and F4 oblique: any other name is F1's face
        let name = String::from_utf16_lossy(&self.st.font);
        let bold = name == "F2" || name == "F4";
        let italic = name == "F3" || name == "F4";
        let m = times(&self.tm, &self.st.ctm);
        let [x, y] = self.at(0.0, 0.0, &m);
        let k = scale_of(&m) * UNIT;
        let angle = js::round(js::atan2(m[1], m[0]) * 1800.0 / std::f64::consts::PI);
        let escapement = (angle + 3600.0) % 3600.0;
        let narrow = self.st.hscale < 100.0;
        let weight = if bold { 700.0 } else { 400.0 };
        let face_name: Vec<u16> = (if narrow { "Arial Narrow" } else { "Arial" }).encode_utf16().collect();
        let font_h = -js::max(1.0, js::round(self.st.size * k));
        self.out.add(EMR_EXTCREATEFONTINDIRECTW, 324, |f| {
            f.u32(&[FONT as f64]);
            f.i32(&[font_h, 0.0, escapement, escapement, weight]);
            // italic, underline, strike-out, DEFAULT_CHARSET, OUT_TT_PRECIS, default clipping, default quality, VARIABLE_PITCH | FF_SWISS
            f.u8(&[if italic { 1 } else { 0 }, 0, 0, 1, 4, 0, 0, 0x22]);
            f.utf16(&face_name, 32);
        });
        self.out.ints(EMR_SELECTOBJECT, &[FONT as f64]);
        let c = color_ref(&page_ops::on_white(&self.st.fill, self.st.fill_alpha)) as f64;
        self.out.ints(EMR_SETTEXTCOLOR, &[c]);
        // each character's advance along the line, from Helvetica's widths, rounded so they add up. A character is a code point:
        // a surrogate pair is one, with the width of a character outside ASCII
        let per = self.st.size * (self.st.hscale / 100.0) * k;
        let mut dx: Vec<f64> = Vec::new();
        let mut run = 0.0;
        let mut i = 0;
        while i < s.len() {
            let unit = s[i];
            let pair = (0xd800..0xdc00).contains(&unit) && i + 1 < s.len() && (0xdc00..0xe000).contains(&s[i + 1]);
            let w = helvetica_width(unit, bold);
            let next = run + w * per;
            dx.push(js::round(next) - js::round(run));
            run = next;
            i += if pair { 2 } else { 1 };
        }
        let chars = s.len();
        let string_bytes = (2 * chars).div_ceil(4) * 4;
        self.out.add(EMR_EXTTEXTOUTW, 68 + string_bytes + 4 * chars, |f| {
            f.i32(&[0.0, 0.0, -1.0, -1.0]); // bounds, ignored
            f.u32(&[1.0]); // GM_COMPATIBLE
            f.f32(&[1.0, 1.0]); // page units to .01 mm
            f.i32(&[x, y]);
            f.u32(&[chars as f64, 76.0, 0.0]);
            f.i32(&[0.0, 0.0, -1.0, -1.0]); // no clipping or opaque rectangle
            f.u32(&[(76 + string_bytes) as f64]);
            f.utf16(&s, string_bytes / 2);
            f.u32(&dx);
        });
        self.out.ints(EMR_SELECTOBJECT, &[SYSTEM_FONT as f64]);
        self.out.ints(EMR_DELETEOBJECT, &[FONT as f64]);
    }

    /// Draws the picture named `name` into the unit square the current matrix maps; false for an unreadable or huge picture.
    fn picture(&mut self, name: &[u16]) -> bool {
        let Some(bytes) = self.pictures.get(name) else {
            return false;
        };
        let m = self.st.ctm;
        let (width, height, rgba): (usize, usize, Vec<u8>) = if bytes.first() == Some(&0x89) && bytes.get(1) == Some(&0x50) {
            match png::decode_png(bytes) {
                Ok(img) => (img.width as usize, img.height as usize, img.rgba),
                Err(_) => return false,
            }
        } else if bytes.first() == Some(&0xff) && bytes.get(1) == Some(&0xd8) {
            // a JPEG is decoded to its pixels, opaque, since a screen has no JPEG-compressed DIB to draw
            match jpeg::decode_jpeg(bytes) {
                Ok(j) => {
                    let mut rgba = vec![0u8; j.width * j.height * 4];
                    for k in 0..j.width * j.height {
                        rgba[4 * k] = j.rgb[3 * k];
                        rgba[4 * k + 1] = j.rgb[3 * k + 1];
                        rgba[4 * k + 2] = j.rgb[3 * k + 2];
                        rgba[4 * k + 3] = 255;
                    }
                    (j.width, j.height, rgba)
                }
                Err(_) => return false,
            }
        } else {
            return false;
        };
        if width < 1 || height < 1 || (width * height) as f64 > MAX_PICTURE_PIXELS {
            return false;
        }
        // a 24-bit bottom-up DIB: rows of blue, green and red, each padded to 4 bytes, the picture's last row first
        let stride = (3 * width).div_ceil(4) * 4;
        let mut bits = vec![0u8; stride * height];
        for y in 0..height {
            let row = (height - 1 - y) * stride;
            for x in 0..width {
                let k = 4 * (y * width + x);
                let a = rgba[k + 3] as f64 / 255.0;
                let w = page_ops::on_white(&[rgba[k] as f64 / 255.0, rgba[k + 1] as f64 / 255.0, rgba[k + 2] as f64 / 255.0], a);
                let (r, g, b) = (w[0], w[1], w[2]);
                bits[row + 3 * x] = to_uint8(js::round(b * 255.0));
                bits[row + 3 * x + 1] = to_uint8(js::round(g * 255.0));
                bits[row + 3 * x + 2] = to_uint8(js::round(r * 255.0));
            }
        }
        let (w, h) = (width as f64, height as f64);
        let dib_header = |f: &mut Fields, bits_len: usize| {
            f.u32(&[40.0]);
            f.i32(&[w, h]);
            f.u8(&[1, 0, 24, 0]);
            f.u32(&[0.0, bits_len as f64, 0.0, 0.0, 0.0, 0.0]);
        };
        if m[1].abs() > 1e-9 || m[2].abs() > 1e-9 {
            // a turned picture: its box is the parallelogram of the top left, top right and bottom left corners
            let corners = [self.at(0.0, 1.0, &m), self.at(1.0, 1.0, &m), self.at(0.0, 0.0, &m)];
            let all = [self.at(0.0, 0.0, &m), self.at(1.0, 0.0, &m), self.at(0.0, 1.0, &m), self.at(1.0, 1.0, &m)];
            let xs: Vec<f64> = all.iter().map(|q| q[0]).collect();
            let ys: Vec<f64> = all.iter().map(|q| q[1]).collect();
            let offbmit = 140.0;
            let offbitst = offbmit + 40.0;
            let bl = bits.len();
            self.out.add(EMR_PLGBLT, (offbitst - 8.0) as usize + bl, |f| {
                f.i32(&[js::min_of(&xs), js::min_of(&ys), js::max_of(&xs), js::max_of(&ys)]); // bounds
                f.i32(&[corners[0][0], corners[0][1], corners[1][0], corners[1][1], corners[2][0], corners[2][1]]);
                f.i32(&[0.0, 0.0, w, h]); // the source rectangle: the whole picture
                f.f32(&[1.0, 0.0, 0.0, 1.0, 0.0, 0.0]); // the source's transform: none
                f.u32(&[0.0, 0.0, offbmit, 40.0, offbitst, bl as f64]); // background, usage (RGB), the DIB's header and bits
                f.i32(&[0.0, 0.0]); // the mask's corner
                f.u32(&[0.0, 0.0, 0.0, 0.0, 0.0]); // the mask's usage, header and bits: none
                dib_header(f, bl);
                f.bytes(&bits);
            });
            return true;
        }
        let (x0, y_bottom) = {
            let p = self.at(0.0, 0.0, &m);
            (p[0], p[1])
        };
        let (x1, y_top) = {
            let p = self.at(1.0, 1.0, &m);
            (p[0], p[1])
        };
        let offbmi = 80.0;
        let offbits = offbmi + 40.0;
        let bl = bits.len();
        self.out.add(EMR_STRETCHDIBITS, (offbits - 8.0) as usize + bl, |f| {
            f.i32(&[js::min(x0, x1), js::min(y_top, y_bottom), js::max(x0, x1), js::max(y_top, y_bottom)]); // bounds
            f.i32(&[x0, y_top, 0.0, 0.0, w, h]); // the destination's corner, then the source rectangle
            f.u32(&[offbmi, 40.0, offbits, bl as f64, 0.0, SRCCOPY as f64]); // the DIB's header and bits, RGB colours, a plain copy
            f.i32(&[x1 - x0, y_bottom - y_top]); // the destination's size: negative flips the picture
            dib_header(f, bl);
            f.bytes(&bits);
        });
        true
    }
}

/// An EMF file of the page (pageEmf): the page's pictures and states, its content, the title.
pub fn page_emf(
    width: f64,
    height: f64,
    content: &[u16],
    states: &std::collections::HashMap<Vec<u16>, Vec<u16>>,
    images: f64,
    pictures: &std::collections::HashMap<Vec<u16>, Vec<u8>>,
    title: &[u16],
) -> Result<Emf, String> {
    let h = js::max(1.0, height);
    let right = (js::max(1.0, width) * UNIT).ceil();
    let bottom = (h * UNIT).ceil();
    let mut w = Writer {
        pictures,
        states,
        h,
        right,
        bottom,
        out: Records::default(),
        st: State {
            ctm: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            fill: vec![0.0, 0.0, 0.0],
            stroke: vec![0.0, 0.0, 0.0],
            fill_alpha: 1.0,
            stroke_alpha: 1.0,
            width: 1.0,
            cap: 0.0,
            join: 0.0,
            dash: Vec::new(),
            font: "F1".encode_utf16().collect(),
            size: 12.0,
            hscale: 100.0,
        },
        stack: Vec::new(),
        written: HashSet::new(),
        path: Vec::new(),
        clip_next: 0,
        tm: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
    };
    w.out.ints(EMR_SETMAPMODE, &[1.0]); // MM_TEXT: a logical unit is a page unit
    w.out.ints(EMR_SETBKMODE, &[1.0]); // TRANSPARENT: text has no background box
    w.out.ints(EMR_SETTEXTALIGN, &[24.0]); // TA_BASELINE | TA_LEFT: text sits on its point, as in PDF
    w.out.ints(EMR_SELECTOBJECT, &[NULL_PEN as f64]);
    w.out.ints(EMR_SELECTOBJECT, &[NULL_BRUSH as f64]);

    let mut args: Vec<Token> = Vec::new();
    for t in page_ops::tokens(content) {
        let op = match t {
            Token::Op { v } => v,
            other => {
                args.push(other);
                continue;
            }
        };
        let a = nums(&args);
        let name = String::from_utf16_lossy(&op);
        match name.as_str() {
            "q" => {
                w.stack.push(w.st.clone());
                w.out.add(EMR_SAVEDC, 0, |_| {});
            }
            "Q" => {
                if let Some(s) = w.stack.pop() {
                    w.st = s;
                }
                w.out.ints(EMR_RESTOREDC, &[-1.0]);
            }
            "cm" => {
                if a.len() == 6 {
                    let m = [a[0], a[1], a[2], a[3], a[4], a[5]];
                    w.st.ctm = times(&m, &w.st.ctm);
                }
            }
            "w" => w.st.width = a.first().copied().unwrap_or(1.0),
            "J" => w.st.cap = a.first().copied().unwrap_or(0.0),
            "j" => w.st.join = a.first().copied().unwrap_or(0.0),
            "d" => {
                let arr = args.iter().find_map(|t| match t {
                    Token::Arr { raw } => Some(raw.clone()),
                    _ => None,
                });
                let dash: Vec<f64> = match arr {
                    Some(raw) => page_ops::array_numbers(&raw).into_iter().filter(|&v| v >= 0.0).collect(),
                    None => Vec::new(),
                };
                w.st.dash = if dash.iter().all(|&v| v == 0.0) { Vec::new() } else { dash };
            }
            "rg" => w.st.fill = a.iter().take(3).copied().collect(),
            "RG" => w.st.stroke = a.iter().take(3).copied().collect(),
            "gs" => {
                let al = match args.iter().find_map(|t| match t {
                    Token::Name { v } => Some(v),
                    _ => None,
                }) {
                    Some(n) => page_ops::state_alpha(w.states.get(n).map(|d| d.as_slice())),
                    None => page_ops::state_alpha(None),
                };
                w.st.fill_alpha = al.0;
                w.st.stroke_alpha = al.1;
            }
            "m" => {
                let p = w.at(arg(&a, 0), arg(&a, 1), &w.st.ctm);
                w.path.push(Seg { ty: EMR_MOVETOEX, pts: p.to_vec() });
            }
            "l" => {
                let p = w.at(arg(&a, 0), arg(&a, 1), &w.st.ctm);
                w.path.push(Seg { ty: EMR_LINETO, pts: p.to_vec() });
            }
            "c" => {
                let (p1, p2, p3) = (w.at(arg(&a, 0), arg(&a, 1), &w.st.ctm), w.at(arg(&a, 2), arg(&a, 3), &w.st.ctm), w.at(arg(&a, 4), arg(&a, 5), &w.st.ctm));
                w.path.push(Seg { ty: EMR_POLYBEZIERTO, pts: vec![p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]] });
            }
            "h" => w.path.push(Seg { ty: EMR_CLOSEFIGURE, pts: Vec::new() }),
            "re" => {
                let (x, y, rw, rh) = (arg(&a, 0), arg(&a, 1), arg(&a, 2), arg(&a, 3));
                let (ctm, ph) = (w.st.ctm, w.h);
                let p = |px: f64, py: f64| at_point(ph, px, py, &ctm).to_vec();
                w.path.push(Seg { ty: EMR_MOVETOEX, pts: p(x, y) });
                w.path.push(Seg { ty: EMR_LINETO, pts: p(x + rw, y) });
                w.path.push(Seg { ty: EMR_LINETO, pts: p(x + rw, y + rh) });
                w.path.push(Seg { ty: EMR_LINETO, pts: p(x, y + rh) });
                w.path.push(Seg { ty: EMR_CLOSEFIGURE, pts: Vec::new() });
            }
            "W" => w.clip_next = 1,
            "W*" => w.clip_next = 2,
            "n" => w.paint(0, false),
            "S" => w.paint(0, true),
            "f" | "F" => w.paint(1, false),
            "f*" => w.paint(2, false),
            "B" => w.paint(1, true),
            "B*" => w.paint(2, true),
            "BT" | "ET" => w.tm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            "Tf" => {
                if let Some(n) = args.iter().find_map(|t| match t {
                    Token::Name { v } => Some(v.clone()),
                    _ => None,
                }) {
                    w.st.font = n;
                }
                w.st.size = a.first().copied().unwrap_or(w.st.size);
            }
            "Tz" => w.st.hscale = a.first().copied().unwrap_or(100.0),
            "Tm" => {
                if a.len() == 6 {
                    w.tm = [a[0], a[1], a[2], a[3], a[4], a[5]];
                }
            }
            "Tj" => {
                if let Some(raw) = args.iter().find_map(|t| match t {
                    Token::Str { raw } => Some(raw.clone()),
                    _ => None,
                }) {
                    w.text(&raw);
                }
            }
            "Do" => {
                if let Some(n) = args.iter().find_map(|t| match t {
                    Token::Name { v } => Some(v.clone()),
                    _ => None,
                }) {
                    if w.picture(&n) {
                        w.written.insert(n);
                    }
                }
            }
            _ => {}
        }
        args.clear();
    }

    w.out.ints(EMR_EOF, &[0.0, 16.0, 20.0]); // no palette; this record's size

    // the header: the page's bounds and frame (in hundredths of a millimetre), a reference device of 100 pixels a millimetre,
    // and a description naming the program and the drawing
    let mut description: Vec<u16> = "Rodeo".encode_utf16().collect();
    description.push(0);
    description.extend_from_slice(title);
    description.extend_from_slice(&[0, 0]);
    let description_bytes = (2 * description.len()).div_ceil(4) * 4;
    let mm = [(right / 100.0).ceil(), (bottom / 100.0).ceil()];
    let mut header = Records::default();
    let dlen = description.len() as f64;
    header.add(EMR_HEADER, 100 + description_bytes, |f| {
        f.i32(&[0.0, 0.0, right, bottom]); // bounds
        f.i32(&[0.0, 0.0, right, bottom]); // frame
        f.u32(&[0x464d4520 as f64, 0x10000 as f64]); // " EMF", version 1.0
        f.u32(&[0.0, 0.0]); // bytes and records, filled in below
        f.u32(&[4.0]); // handles
        f.u32(&[dlen, 108.0, 0.0]);
        f.i32(&[mm[0] * 100.0, mm[1] * 100.0, mm[0], mm[1]]); // device in pixels, then millimetres
        f.u32(&[0.0, 0.0, 0.0]); // no pixel format, not OpenGL
        f.u32(&[mm[0] * 1000.0, mm[1] * 1000.0]); // device in micrometres
        f.utf16(&description, description_bytes / 2);
    });
    if header.bad || w.out.bad {
        return Err(handed());
    }
    let total = header.bytes + w.out.bytes;
    let mut bytes = vec![0u8; total];
    let mut offset = 0;
    let parts: Vec<&Vec<u8>> = header.parts.iter().chain(w.out.parts.iter()).collect();
    for p in &parts {
        bytes[offset..offset + p.len()].copy_from_slice(p);
        offset += p.len();
    }
    bytes[48..52].copy_from_slice(&(total as u32).to_le_bytes());
    bytes[52..56].copy_from_slice(&(parts.len() as u32).to_le_bytes());
    let images_left_out = js::max(0.0, images - w.written.len() as f64);
    Ok(Emf { bytes, images_left_out })
}

/// The Value a DrawnPage's writer gives: { bytes, imagesLeftOut }.
pub fn emf_value(e: Emf) -> Value {
    rodeo_format::Obj::new().set("bytes", Value::Bytes(e.bytes)).set("imagesLeftOut", e.images_left_out).into()
}
