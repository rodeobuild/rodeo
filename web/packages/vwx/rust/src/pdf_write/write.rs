//! write.ts's writePdf (the file's objects, cross-reference table and trailer) and pdfText.ts's infoString, step
//! for step. The TypeScript gathers the pages, images, text fonts and layers as plain data (write.ts's gathering
//! step); this module lays them out as the file's bytes. Input of operation 202:
//!   { pages: [{ width, height, content, states: Map, shadings: Map, images: [name], fonts: [name], groups: [id] }],
//!     images: [{ dict, data: Bytes, smask?: { dict, data } }],
//!     title, version,
//!     textFonts: { objects: [string | { data }], roots: Map(name -> index) },
//!     groups: [{ id, key, name }] }
//! Operation 201 is infoString(text).

use super::util;
use rodeo_codecs::flate;
use rodeo_format::{js, Value};

/// largest page side most viewers accept, in user units (200 in)
const MAX_PAGE_PT: f64 = 14400.0;

/// The module's operations in 200 to 249 (see lib.rs).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        202 => Ok(Value::Bytes(write_pdf(input)?)),
        201 => Ok(Value::Str(info_string(&text(input.at(0))?))),
        203..=206 => super::pdf_text::probe(op, input),
        207 | 208 => super::write_image::call(op, input),
        210..=229 => super::write_draw::call(op, input),
        _ => Err(format!("no operation {op}")),
    }
}

/// A JavaScript string the input carries, as Rust text. A lone surrogate, which UTF-8 can't hold, is handed to the
/// TypeScript by wasm.call before it gets here.
fn text(v: &Value) -> Result<String, String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        Value::Str16(u) => Ok(String::from_utf16_lossy(u)),
        Value::Undefined => Ok(String::new()),
        _ => Err(util::handed()),
    }
}

/// The Map of strings to strings (a Map of names to dictionaries), in insertion order.
fn pairs(v: &Value) -> Result<Vec<(String, String)>, String> {
    match v {
        Value::Map(kv) => kv.iter().map(|(k, x)| Ok((text(k)?, text(x)?))).collect(),
        Value::Undefined => Ok(Vec::new()),
        _ => Err(util::handed()),
    }
}

/// The Map of names to numbers (the text fonts' roots), in insertion order.
fn pairs_num(v: &Value) -> Result<Vec<(String, f64)>, String> {
    match v {
        Value::Map(kv) => kv
            .iter()
            .map(|(k, x)| match x {
                Value::Num(n) => Ok((text(k)?, *n)),
                _ => Err(util::handed()),
            })
            .collect(),
        Value::Undefined => Ok(Vec::new()),
        _ => Err(util::handed()),
    }
}

/// An array of strings (a Set, sent as its items in order).
fn strings(v: &Value) -> Result<Vec<String>, String> {
    match v {
        Value::Arr(a) => a.iter().map(text).collect(),
        Value::Undefined => Ok(Vec::new()),
        _ => Err(util::handed()),
    }
}

/// A `Uint8Array` field's bytes.
fn bytes_of(v: &Value) -> Result<Vec<u8>, String> {
    match v {
        Value::Bytes(b) => Ok(b.clone()),
        _ => Err(util::handed()),
    }
}

/// An array's items (none when the value is not an array).
fn items(v: &Value) -> &[Value] {
    match v {
        Value::Arr(a) => a,
        _ => &[],
    }
}

/// PdfText's infoString: a PDF text string for the document information: a Latin-1 literal, or UTF-16BE with its
/// byte-order mark beyond Latin-1.
pub fn info_string(s: &str) -> String {
    if s.chars().all(|ch| (ch as u32) <= 0xff) {
        let mut out = String::from("(");
        for ch in s.chars() {
            let c = ch as u32;
            if c == 0x09 {
                out.push(' ');
            } else if c < 0x20 || c == 0x7f {
                continue;
            } else {
                escape_byte(c, &mut out);
            }
        }
        out.push(')');
        return out;
    }
    let mut hex = String::from("FEFF");
    for ch in s.chars() {
        let c = ch as u32;
        if c >= 0x10000 {
            hex.push_str("FFFD");
        } else {
            hex.push_str(&format!("{:04X}", c));
        }
    }
    format!("<{hex}>")
}

/// pdfText.ts's escapeByte, appended to `out`.
fn escape_byte(b: u32, out: &mut String) {
    if b == 0x28 || b == 0x29 || b == 0x5c {
        out.push('\\');
        out.push(char::from_u32(b).unwrap_or('?'));
    } else if (0x20..0x7f).contains(&b) {
        out.push(char::from_u32(b).unwrap_or('?'));
    } else {
        out.push('\\');
        out.push_str(&format!("{:03o}", b));
    }
}

/// write.ts's num: up to 3 decimals, trailing zeros stripped; NaN and infinities give "0".
fn num(v: f64) -> String {
    super::write_draw::num(v)
}

/// `${n}` for a JavaScript number.
fn js_num(n: f64) -> String {
    js::num_to_string(n)
}

/// write.ts's hasUserUnit: PDF 1.6 and later.
fn has_user_unit(version: &str) -> bool {
    version == "1.6" || version == "1.7"
}

/// One object of the file.
pub(crate) enum Obj {
    /// the object's text, written as it is
    Text(String),
    /// a content stream: `<< /Length n >>`
    Data(Vec<u8>),
    /// a stream with its own dictionary and bytes
    Dict(String, Vec<u8>),
}

pub(crate) struct Page {
    pub(crate) width: f64,
    pub(crate) height: f64,
    pub(crate) content: String,
    pub(crate) states: Vec<(String, String)>,
    pub(crate) shadings: Vec<(String, String)>,
    pub(crate) images: Vec<String>,
    pub(crate) fonts: Vec<String>,
    pub(crate) groups: Vec<String>,
}

pub(crate) struct Image {
    pub(crate) dict: String,
    pub(crate) data: Vec<u8>,
    pub(crate) smask: Option<(String, Vec<u8>)>,
}

pub(crate) struct Group {
    pub(crate) id: String,
    pub(crate) key: String,
    pub(crate) name: String,
}

/// Replaces each `%%k%%` (k digits) with `base + k`, as write.ts's refs does.
fn refs(s: &str, base: f64) -> String {
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut last = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 1 < b.len() && b[i + 1] == b'%' {
            let mut j = i + 2;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            if j > i + 2 && j + 1 < b.len() && b[j] == b'%' && b[j + 1] == b'%' {
                out.push_str(&s[last..i]);
                let k: f64 = s[i + 2..j].parse::<f64>().unwrap_or(f64::NAN);
                out.push_str(&js_num(base + k));
                i = j + 2;
                last = i;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&s[last..]);
    out
}

/// writePdf: the pages, images, text fonts and layers as the file's bytes.
pub fn write_pdf(input: &Value) -> Result<Vec<u8>, String> {
    let pages: Vec<Page> = items(input.get("pages"))
        .iter()
        .map(|p| {
            Ok(Page {
                width: util::num(p.get("width"))?,
                height: util::num(p.get("height"))?,
                content: text(p.get("content"))?,
                states: pairs(p.get("states"))?,
                shadings: pairs(p.get("shadings"))?,
                images: strings(p.get("images"))?,
                fonts: strings(p.get("fonts"))?,
                groups: strings(p.get("groups"))?,
            })
        })
        .collect::<Result<_, String>>()?;
    let images: Vec<Image> = items(input.get("images"))
        .iter()
        .map(|im| {
            let smask = match im.get("smask") {
                Value::Undefined | Value::Null => None,
                s => Some((text(s.get("dict"))?, bytes_of(s.get("data"))?)),
            };
            Ok(Image { dict: text(im.get("dict"))?, data: bytes_of(im.get("data"))?, smask })
        })
        .collect::<Result<_, String>>()?;
    let title = text(input.get("title"))?;
    let version = text(input.get("version"))?;
    let font_value = input.get("textFonts");
    let roots = pairs_num(font_value.get("roots"))?;
    let font_list: Vec<Obj> = items(font_value.get("objects"))
        .iter()
        .map(|o| match o {
            Value::Obj(_) => Ok(Obj::Data(text(o.get("data"))?.into_bytes())),
            _ => Ok(Obj::Text(text(o)?)),
        })
        .collect::<Result<_, String>>()?;
    let groups: Vec<Group> = items(input.get("groups"))
        .iter()
        .map(|g| Ok(Group { id: text(g.get("id"))?, key: text(g.get("key"))?, name: text(g.get("name"))? }))
        .collect::<Result<_, String>>()?;

    write_parts(pages, images, &title, &version, &roots, font_list, &groups)
}

/// writePdf on its parts already read: the file's objects, cross-reference table and trailer.
pub(crate) fn write_parts(pages: Vec<Page>, images: Vec<Image>, title: &str, version: &str, roots: &[(String, f64)], font_list: Vec<Obj>, groups: &[Group]) -> Result<Vec<u8>, String> {
    // Object numbers: 1 catalog, 2 page tree, 3 font, then page and content for each page, then each image and its
    // soft mask, then the bold, oblique and bold oblique fonts, then the extra text fonts, then one optional content
    // group (layer) each, then info.
    let kids: Vec<String> = (0..pages.len()).map(|i| format!("{} 0 R", 4 + 2 * i)).collect();
    let kids = kids.join(" ");
    let mut image_ids: Vec<usize> = Vec::new();
    let mut next_id = 4 + 2 * pages.len();
    for image in &images {
        image_ids.push(next_id);
        next_id += if image.smask.is_some() { 2 } else { 1 };
    }
    let faces = ["Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"];
    let mut fonts = String::from("/F1 3 0 R");
    for (i, _) in faces.iter().enumerate() {
        fonts.push_str(&format!(" /F{} {} 0 R", i + 2, next_id + i));
    }
    // the extra fonts' objects follow the three bold faces: object k of the text fonts is number text_base + k
    let text_base = next_id + faces.len();
    // the optional content groups follow the text fonts: group k is object ocg_base + k
    let ocg_base = text_base + font_list.len();
    // a Map keeps the last group given each id
    let ocg_number = |id: &str| -> Option<usize> { groups.iter().rposition(|g| g.id == id).map(|k| ocg_base + k) };
    let ocg_refs: Vec<String> = groups.iter().map(|g| format!("{} 0 R", ocg_number_text(ocg_number(&g.id)))).collect();
    let ocg_refs = ocg_refs.join(" ");
    let oc = if groups.is_empty() {
        String::new()
    } else {
        format!(" /OCProperties << /OCGs [{ocg_refs}] /D << /Order [{ocg_refs}] /ON [{ocg_refs}] >> >>")
    };

    let mut objects: Vec<Obj> = Vec::new();
    objects.push(Obj::Text(format!("<< /Type /Catalog /Pages 2 0 R{oc} >>")));
    objects.push(Obj::Text(format!("<< /Type /Pages /Kids [{kids}] /Count {} >>", pages.len())));
    objects.push(Obj::Text(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string(),
    ));

    let user_unit_version = has_user_unit(&version);
    for (i, page) in pages.iter().enumerate() {
        let states: Vec<String> = page.states.iter().map(|(name, dict)| format!("/{name} {dict}")).collect();
        let ext = if states.is_empty() { String::new() } else { format!(" /ExtGState << {} >>", states.join(" ")) };
        let shadings: Vec<String> = page.shadings.iter().map(|(name, dict)| format!("/{name} {dict}")).collect();
        let sh = if shadings.is_empty() { String::new() } else { format!(" /Shading << {} >>", shadings.join(" ")) };
        let mut xobjects: Vec<String> = Vec::new();
        for name in &page.images {
            // imageIds[Number(name.slice(2)) - 1]: undefined when there is no such image
            let n = js::to_number(&js::slice_str(name, 2.0, f64::INFINITY)) - 1.0;
            let id = match js::index_of(n, image_ids.len()) {
                Some(k) => js_num(image_ids[k] as f64),
                None => "undefined".to_string(),
            };
            xobjects.push(format!("/{name} {id} 0 R"));
        }
        let xo = if xobjects.is_empty() { String::new() } else { format!(" /XObject << {} >>", xobjects.join(" ")) };
        let extra: Vec<String> = page
            .fonts
            .iter()
            .map(|name| {
                let root = roots.iter().find(|(n, _)| n == name).map(|(_, r)| *r).unwrap_or(0.0);
                format!("/{name} {} 0 R", js_num(text_base as f64 + root))
            })
            .collect();
        let extra = if extra.is_empty() { String::new() } else { format!(" {}", extra.join(" ")) };
        // the layers the page's marks name, by the keys the content uses (/L<n>)
        let layers: Vec<String> = groups
            .iter()
            .filter(|g| page.groups.iter().any(|id| *id == g.id))
            .map(|g| format!("/{} {} 0 R", g.key, ocg_number_text(ocg_number(&g.id))))
            .collect();
        let props = if layers.is_empty() { String::new() } else { format!(" /Properties << {} >>", layers.join(" ")) };
        // viewers cap pages at 14,400 units. From PDF 1.6 a larger page uses a whole-number user unit; before it, the
        // page is scaled down to exactly 14,400 units on its longer side, and its content with it
        let longest = js::max(page.width, page.height);
        let unit = if user_unit_version {
            js::max(1.0, (longest / MAX_PAGE_PT).ceil())
        } else {
            js::max(1.0, longest / MAX_PAGE_PT)
        };
        let user_unit = if unit > 1.0 && user_unit_version { format!(" /UserUnit {}", js_num(unit)) } else { String::new() };
        objects.push(Obj::Text(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}]{} /Resources << /Font << {}{} >>{}{}{}{} >> /Contents {} 0 R >>",
            num(page.width / unit),
            num(page.height / unit),
            user_unit,
            fonts,
            extra,
            ext,
            xo,
            sh,
            props,
            5 + 2 * i
        )));
        let data = if unit > 1.0 {
            let s = js_num(js::to_number(&js::to_fixed(1.0 / unit, 8)));
            format!("q\n{s} 0 0 {s} 0 0 cm\n{}\nQ", page.content)
        } else {
            page.content.clone()
        };
        // deflated like the TypeScript writer's (write.ts): a plan of many lines is a tenth of its text size
        objects.push(Obj::Dict("/Filter /FlateDecode".to_string(), flate::deflate(data.as_bytes())));
    }
    for (i, image) in images.into_iter().enumerate() {
        match image.smask {
            Some((sdict, sdata)) => {
                objects.push(Obj::Dict(format!("{} /SMask {} 0 R", image.dict, image_ids[i] + 1), image.data));
                objects.push(Obj::Dict(sdict, sdata));
            }
            None => objects.push(Obj::Dict(image.dict, image.data)),
        }
    }
    for face in faces {
        objects.push(Obj::Text(format!("<< /Type /Font /Subtype /Type1 /BaseFont /{face} /Encoding /WinAnsiEncoding >>")));
    }
    for o in font_list {
        objects.push(match o {
            Obj::Text(s) => Obj::Text(refs(&s, text_base as f64)),
            other => other,
        });
    }
    for g in groups {
        objects.push(Obj::Text(format!("<< /Type /OCG /Name {} >>", info_string(&g.name))));
    }
    let title_entry = if title.is_empty() { String::new() } else { format!(" /Title {}", info_string(&title)) };
    objects.push(Obj::Text(format!("<< /Producer (Rodeo){title_entry} >>")));
    let info_id = objects.len();

    // the file sized once (each object, its frame and its xref line), and written with no text made per object
    let size: usize = objects
        .iter()
        .map(|o| match o {
            Obj::Text(t) => t.len() + 40,
            Obj::Dict(d, b) => d.len() + b.len() + 80,
            Obj::Data(b) => b.len() + 80,
        })
        .sum::<usize>()
        + 20 * objects.len()
        + 200;
    let mut out: Vec<u8> = Vec::with_capacity(size);
    out.extend_from_slice(b"%PDF-");
    out.extend_from_slice(version.as_bytes());
    out.extend_from_slice(b"\n%");
    out.extend_from_slice(&[0xe2, 0xe3, 0xcf, 0xd3]);
    out.extend_from_slice(b"\n");
    let mut offsets: Vec<usize> = Vec::with_capacity(objects.len().min(1 << 16));
    for (i, obj) in objects.iter().enumerate() {
        offsets.push(out.len());
        push_int(&mut out, i + 1);
        out.extend_from_slice(b" 0 obj\n");
        match obj {
            Obj::Text(t) => {
                out.extend_from_slice(t.as_bytes());
                out.extend_from_slice(b"\nendobj\n");
            }
            Obj::Dict(dict, bytes) => {
                out.extend_from_slice(b"<< ");
                out.extend_from_slice(dict.as_bytes());
                out.extend_from_slice(b" /Length ");
                push_int(&mut out, bytes.len());
                out.extend_from_slice(b" >>\nstream\n");
                out.extend_from_slice(bytes);
                out.extend_from_slice(b"\nendstream\nendobj\n");
            }
            Obj::Data(bytes) => {
                out.extend_from_slice(b"<< /Length ");
                push_int(&mut out, bytes.len());
                out.extend_from_slice(b" >>\nstream\n");
                out.extend_from_slice(bytes);
                out.extend_from_slice(b"\nendstream\nendobj\n");
            }
        }
    }
    let xref = out.len();
    out.extend_from_slice(b"xref\n0 ");
    push_int(&mut out, objects.len() + 1);
    out.extend_from_slice(b"\n0000000000 65535 f \n");
    for &off in &offsets {
        // {:010}: the offset in ten digits, zero-padded (wider when it doesn't fit, as format! gives)
        let mut digits = [b'0'; 20];
        let mut n = off;
        let mut at = digits.len();
        loop {
            at -= 1;
            digits[at] = b'0' + (n % 10) as u8;
            n /= 10;
            if n == 0 {
                break;
            }
        }
        let from = at.min(digits.len() - 10);
        out.extend_from_slice(&digits[from..]);
        out.extend_from_slice(b" 00000 n \n");
    }
    out.extend_from_slice(b"trailer\n<< /Size ");
    push_int(&mut out, objects.len() + 1);
    out.extend_from_slice(b" /Root 1 0 R /Info ");
    push_int(&mut out, info_id);
    out.extend_from_slice(b" 0 R >>\nstartxref\n");
    push_int(&mut out, xref);
    out.extend_from_slice(b"\n%%EOF\n");
    Ok(out)
}

/// A count's decimal digits appended to `out` (as `{}` writes a usize).
fn push_int(out: &mut Vec<u8>, n: usize) {
    let mut digits = [0u8; 20];
    let mut n = n;
    let mut at = digits.len();
    loop {
        at -= 1;
        digits[at] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    out.extend_from_slice(&digits[at..]);
}

/// An optional content group's object number as the file writes it (`undefined` when there is none, as JavaScript reads it).
fn ocg_number_text(n: Option<usize>) -> String {
    match n {
        Some(k) => js_num(k as f64),
        None => "undefined".to_string(),
    }
}
