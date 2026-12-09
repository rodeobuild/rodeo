//! read.ts in Rust: readEps (an EPS file's header, DSC comments, DOS header and screen preview) and epsiGrey (an EPSI
//! preview's grey samples), step for step, so they give the TypeScript's values exactly.

use rodeo_format::{js, Value};

const DOS_MAGIC: [u8; 4] = [0xc5, 0xd0, 0xd3, 0xc6];
/// read.ts's latin1 reads at most this many bytes of a section.
const LATIN1_CAP: f64 = 1048576.0;

#[derive(Clone, Copy)]
struct Section {
    offset: f64,
    length: f64,
}

impl Section {
    fn value(self) -> Value {
        Value::Obj(vec![("offset".into(), Value::Num(self.offset)), ("length".into(), Value::Num(self.length))])
    }
}

#[derive(Clone, Copy)]
struct Box4 {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

impl Box4 {
    fn value(self) -> Value {
        Value::Obj(vec![
            ("x0".into(), Value::Num(self.x0)),
            ("y0".into(), Value::Num(self.y0)),
            ("x1".into(), Value::Num(self.x1)),
            ("y1".into(), Value::Num(self.y1)),
        ])
    }
}

#[derive(Clone, Copy)]
enum Preview {
    None,
    Tiff { width: f64, height: f64, section: Section },
    Epsi { width: f64, height: f64, depth: f64, lines: f64 },
}

impl Preview {
    fn value(self) -> Value {
        match self {
            Preview::None => Value::Obj(vec![("kind".into(), Value::Str("none".into()))]),
            Preview::Tiff { width, height, section } => Value::Obj(vec![
                ("kind".into(), Value::Str("tiff".into())),
                ("width".into(), Value::Num(width)),
                ("height".into(), Value::Num(height)),
                ("section".into(), section.value()),
            ]),
            Preview::Epsi { width, height, depth, lines } => Value::Obj(vec![
                ("kind".into(), Value::Str("epsi".into())),
                ("width".into(), Value::Num(width)),
                ("height".into(), Value::Num(height)),
                ("depth".into(), Value::Num(depth)),
                ("lines".into(), Value::Num(lines)),
            ]),
        }
    }
}

/// `Number.isInteger(n) && n >= 0`, the test read.ts puts on %%Pages.
fn is_count(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0 && n >= 0.0
}

/// read.ts's latin1(bytes, offset, length): one char a byte, from `offset`, at most 1 MiB of them.
pub fn latin1_span(bytes: &[u8], offset: f64, length: f64) -> String {
    let len = bytes.len() as f64;
    let end = len.min(offset + length.min(LATIN1_CAP));
    let mut out = String::new();
    let mut i = offset;
    while i < end {
        out.push(bytes[i as usize] as char);
        i += 1.0;
    }
    out
}

/// `bytes[at] | bytes[at+1] << 8 …` as read.ts reads a little-endian u32 at `at`, or 0 when it runs past the bytes.
fn u32_le(bytes: &[u8], at: usize) -> f64 {
    if at + 4 <= bytes.len() {
        u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]) as f64
    } else {
        0.0
    }
}

/// The first line break of `s` (CR LF, LF or CR), as (index, length), as /\r\n|\n|\r/ finds it.
fn line_break(s: &str) -> Option<(usize, usize)> {
    let b = s.as_bytes();
    for i in 0..b.len() {
        if b[i] == b'\r' {
            return Some((i, if i + 1 < b.len() && b[i + 1] == b'\n' { 2 } else { 1 }));
        }
        if b[i] == b'\n' {
            return Some((i, 1));
        }
    }
    None
}

/// Where the PostScript starts after `from`: its %! line, or -1 when there is none.
fn find_post_script(bytes: &[u8], from: usize) -> f64 {
    let mut i = from;
    while i + 1 < bytes.len() {
        if bytes[i] == 0x25 && bytes[i + 1] == 0x21 {
            return i as f64;
        }
        i += 1;
    }
    -1.0
}

/// read.ts's box(rest): four finite numbers, or None.
fn box_of(rest: &str) -> Option<Box4> {
    let v: Vec<f64> = js::split_ws(js::trim(rest)).into_iter().map(js::to_number).collect();
    if v.len() != 4 || v.iter().any(|n| !n.is_finite()) {
        return None;
    }
    Some(Box4 { x0: v[0], y0: v[1], x1: v[2], y1: v[3] })
}

/// read.ts's parens(rest): the text between the first and last parentheses, with \( \) \\ unescaped, or the rest trimmed.
fn parens(rest: &str) -> String {
    let t = js::trim_start(rest);
    if let (true, Some(close)) = (t.starts_with('('), t.rfind(')')) {
        if js::trim_end(&t[close + 1..]).is_empty() && close >= 1 {
            let inner = &t[1..close];
            let mut out = String::new();
            let mut chars = inner.chars().peekable();
            while let Some(c) = chars.next() {
                if c == '\\' {
                    if let Some(&n) = chars.peek() {
                        if n == '(' || n == ')' || n == '\\' {
                            out.push(n);
                            chars.next();
                            continue;
                        }
                    }
                }
                out.push(c);
            }
            return out;
        }
    }
    js::trim(rest).to_string()
}

/// read.ts's epsiHeader(line): the size of an EPSI preview from its %%BeginPreview line, or None.
fn epsi_header(line: &str) -> Option<Preview> {
    let v: Vec<f64> = js::split_ws(js::trim(&line[15..])).into_iter().map(js::to_number).collect();
    if v.len() < 3 || !is_int(v[0]) || !is_int(v[1]) || v[0] <= 0.0 || v[1] <= 0.0 {
        return None;
    }
    let lines = if v.len() >= 4 { v[3] } else { v[1] };
    Some(Preview::Epsi { width: v[0], height: v[1], depth: v[2], lines })
}

fn is_int(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0
}

/// read.ts's version match, /^%!PS-Adobe-(\S+)(?:\s+EPSF-(\S+))?/: the PostScript level and the EPSF version.
fn version_of(first: &str) -> Option<(String, Option<String>)> {
    let rest = first.strip_prefix("%!PS-Adobe-")?;
    let end = rest.char_indices().find(|&(_, c)| js::is_space(c)).map(|(i, _)| i).unwrap_or(rest.len());
    if end == 0 {
        return None;
    }
    let ps = rest[..end].to_string();
    let after = &rest[end..];
    let t = js::trim_start(after);
    let epsf = match (t.len() < after.len(), t.strip_prefix("EPSF-")) {
        (true, Some(tail)) => {
            let q = tail.char_indices().find(|&(_, c)| js::is_space(c)).map(|(i, _)| i).unwrap_or(tail.len());
            if q == 0 {
                None
            } else {
                Some(tail[..q].to_string())
            }
        }
        _ => None,
    };
    Some((ps, epsf))
}

/// read.ts's tiffSize(bytes, section): the width and height of a TIFF's first image from IFD tags 256 and 257.
fn tiff_size(bytes: &[u8], section: Section) -> Option<(f64, f64)> {
    let at = section.offset;
    if section.length < 8.0 {
        return None;
    }
    let a = at as usize;
    let byte = |p: f64| -> f64 { bytes.get(p as usize).copied().unwrap_or(0) as f64 };
    let present = |p: f64| p >= 0.0 && (p as usize) < bytes.len();
    let le = present(at) && present(at + 1.0) && bytes[a] == 0x49 && bytes[a + 1] == 0x49;
    let be = present(at) && present(at + 1.0) && bytes[a] == 0x4d && bytes[a + 1] == 0x4d;
    if !le && !be {
        return None;
    }
    let u16_at = |p: f64| -> f64 {
        if le {
            byte(p) + byte(p + 1.0) * 256.0
        } else {
            byte(p) * 256.0 + byte(p + 1.0)
        }
    };
    let u32_at = |p: f64| -> f64 {
        if le {
            byte(p) + byte(p + 1.0) * 256.0 + byte(p + 2.0) * 65536.0 + byte(p + 3.0) * 16777216.0
        } else {
            byte(p) * 16777216.0 + byte(p + 1.0) * 65536.0 + byte(p + 2.0) * 256.0 + byte(p + 3.0)
        }
    };
    if u16_at(at + 2.0) != 42.0 {
        return None;
    }
    let ifd = at + u32_at(at + 4.0);
    if ifd + 2.0 > at + section.length || ifd + 2.0 > bytes.len() as f64 {
        return None;
    }
    let entries = u16_at(ifd);
    let mut width = 0.0;
    let mut height = 0.0;
    let mut k = 0.0;
    while k < entries {
        let e = ifd + 2.0 + k * 12.0;
        if e + 12.0 > bytes.len() as f64 {
            return None;
        }
        let tag = u16_at(e);
        // the entry's type is at +2: a LONG (4) value is 32 bits, else 16
        let value = if u16_at(e + 2.0) == 4.0 { u32_at(e + 8.0) } else { u16_at(e + 8.0) };
        if tag == 256.0 {
            width = value;
        } else if tag == 257.0 {
            height = value;
        }
        k += 1.0;
    }
    if width > 0.0 && height > 0.0 {
        Some((width, height))
    } else {
        None
    }
}

/// The header of an EPS file (read.ts's readEps). Err is the error read.ts throws for bytes that aren't EPS.
pub fn read_eps(bytes: &[u8]) -> Result<Value, String> {
    let len = bytes.len() as f64;
    let mut warnings: Vec<String> = Vec::new();
    let mut dos: Option<(Section, Option<Section>, Option<Section>)> = None;
    let mut post = Section { offset: 0.0, length: len };
    let mut tiff_section: Option<Section> = None;
    if bytes.len() >= 4 && bytes[..4] == DOS_MAGIC {
        let ps_offset = u32_le(bytes, 4);
        let ps_length = u32_le(bytes, 8);
        let wmf = if u32_le(bytes, 12) > 0.0 && u32_le(bytes, 16) > 0.0 {
            Some(Section { offset: u32_le(bytes, 12), length: u32_le(bytes, 16) })
        } else {
            None
        };
        let tiff = if u32_le(bytes, 20) > 0.0 && u32_le(bytes, 24) > 0.0 {
            Some(Section { offset: u32_le(bytes, 20), length: u32_le(bytes, 24) })
        } else {
            None
        };
        if ps_offset + ps_length > len || ps_length == 0.0 {
            // the header's PostScript is out of range: the program is found by its %! line after the header, if it's there
            let at = find_post_script(bytes, 30);
            warnings.push("the DOS header's PostScript section runs past the end of the file".into());
            if at >= 0.0 {
                post = Section { offset: at, length: len - at };
            }
        } else {
            post = Section { offset: ps_offset, length: ps_length };
        }
        if let Some(t) = tiff {
            if t.offset + t.length > len {
                warnings.push("the DOS header's TIFF preview runs past the end of the file".into());
            } else {
                tiff_section = Some(t);
            }
        }
        dos = Some((post, wmf, tiff_section));
        if let Some(w) = wmf {
            if w.offset + w.length > len {
                warnings.push("the DOS header's WMF preview runs past the end of the file".into());
            }
        }
    }

    let text = latin1_span(bytes, post.offset, post.length);
    if !text.starts_with("%!") {
        return Err("not an EPS file: it has no PostScript header line (%!)".into());
    }
    let lines: Vec<&str> = js::split_lines(&text);
    let (ps_version, epsf_version) = match version_of(lines[0]) {
        Some((p, e)) => (Some(p), e),
        None => (None, None),
    };
    if epsf_version.is_none() {
        warnings.push("the header line has no EPSF marker, so this is PostScript that may not be placed as EPS".into());
    }

    let mut bounding: Option<Box4> = None;
    let mut hi_res: Option<Box4> = None;
    let mut title: Option<String> = None;
    let mut creator: Option<String> = None;
    let mut creation_date: Option<String> = None;
    let mut pages: Option<f64> = None;
    let mut language_level: Option<f64> = None;
    let mut needed_fonts: Vec<String> = Vec::new();
    let mut preview = Preview::None;
    let mut at_end_box = false;

    // the header comments run to %%EndComments; a preview is read from them too
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i];
        if line.starts_with("%%EndComments") {
            break;
        }
        if let Some(rest) = line.strip_prefix("%%BoundingBox:") {
            if line.contains("(atend)") {
                at_end_box = true;
            } else {
                bounding = box_of(rest).or(bounding);
            }
        } else if let Some(rest) = line.strip_prefix("%%HiResBoundingBox:") {
            hi_res = box_of(rest).or(hi_res);
        } else if let Some(rest) = line.strip_prefix("%%Title:") {
            title = Some(parens(rest));
        } else if let Some(rest) = line.strip_prefix("%%Creator:") {
            creator = Some(js::trim(rest).to_string());
        } else if let Some(rest) = line.strip_prefix("%%CreationDate:") {
            creation_date = Some(parens(rest));
        } else if let Some(rest) = line.strip_prefix("%%Pages:") {
            let n = js::to_number(js::trim(rest));
            pages = if is_count(n) { Some(n) } else { None };
        } else if let Some(rest) = line.strip_prefix("%%LanguageLevel:") {
            let n = js::to_number(js::trim(rest));
            language_level = if n.is_finite() { Some(n) } else { None };
        } else if let Some(rest) = line.strip_prefix("%%DocumentNeededResources:") {
            let words = js::split_ws(js::trim(rest));
            if words[0] == "font" {
                for name in &words[1..] {
                    needed_fonts.push(name.to_string());
                }
            }
        } else if line.starts_with("%%BeginPreview:") {
            match epsi_header(line) {
                Some(p) => {
                    preview = p;
                    while i + 1 < lines.len() && !lines[i + 1].starts_with("%%EndPreview") {
                        i += 1;
                    }
                }
                None => warnings.push("an EPSI preview's %%BeginPreview line has no size".into()),
            }
        }
        i += 1;
    }
    if at_end_box {
        // a file that writes its bounding box at the end (%%BoundingBox: (atend)): the one after %%Trailer, or the last one there is
        for line in &lines {
            if let Some(rest) = line.strip_prefix("%%BoundingBox:") {
                if !line.contains("(atend)") {
                    bounding = box_of(rest).or(bounding);
                }
            }
        }
        if bounding.is_none() {
            warnings.push("%%BoundingBox says (atend) and the file gives no box at the end".into());
        }
    }
    if bounding.is_none() {
        warnings.push("the file has no bounding box".into());
    }

    // the TIFF of a DOS header is the preview Windows programs read, so it is preferred to an EPSI preview
    if let Some(ts) = tiff_section {
        match tiff_size(bytes, ts) {
            Some((w, h)) => preview = Preview::Tiff { width: w, height: h, section: ts },
            None => warnings.push("the DOS header's TIFF preview is not a TIFF file".into()),
        }
    }

    let opt_str = |s: Option<String>| s.map_or(Value::Null, Value::Str);
    let opt_num = |n: Option<f64>| n.map_or(Value::Null, Value::Num);
    let opt_box = |b: Option<Box4>| b.map_or(Value::Null, |b| b.value());
    let dos_value = match dos {
        Some((ps, wmf, tiff)) => Value::Obj(vec![
            ("postScript".into(), ps.value()),
            ("wmf".into(), wmf.map_or(Value::Null, |w| w.value())),
            ("tiff".into(), tiff.map_or(Value::Null, |t| t.value())),
        ]),
        None => Value::Null,
    };
    Ok(Value::Obj(vec![
        ("psVersion".into(), opt_str(ps_version)),
        ("epsfVersion".into(), opt_str(epsf_version)),
        ("boundingBox".into(), opt_box(bounding)),
        ("hiResBoundingBox".into(), opt_box(hi_res)),
        ("title".into(), opt_str(title)),
        ("creator".into(), opt_str(creator)),
        ("creationDate".into(), opt_str(creation_date)),
        ("pages".into(), opt_num(pages)),
        ("languageLevel".into(), opt_num(language_level)),
        ("neededFonts".into(), Value::Arr(needed_fonts.into_iter().map(Value::Str).collect())),
        ("dos".into(), dos_value),
        ("preview".into(), preview.value()),
        ("postScript".into(), post.value()),
        ("warnings".into(), Value::Arr(warnings.into_iter().map(Value::Str).collect())),
    ]))
}

/// One hex digit pair as read.ts's parseInt(s, 16) then a Uint8Array stores it: NaN becomes 0, else the value mod 256.
fn hex_byte(pair: &str) -> u8 {
    let v = js::parse_int(pair, 16);
    if v.is_nan() {
        0
    } else {
        (v as i64).rem_euclid(256) as u8
    }
}

/// The grey samples of an EPSI preview (read.ts's epsiGrey): rows top down, or None when there is none.
pub fn epsi_grey(bytes: &[u8]) -> Option<Value> {
    let text = latin1_span(bytes, 0.0, bytes.len() as f64);
    let at = text.find("%%BeginPreview:")?;
    // the preview's line ends at its first line break, CR LF, LF or CR
    let (brk, brk_len) = line_break(&text[at..])?;
    let head = epsi_header(&text[at..at + brk])?;
    let (width, height, depth) = match head {
        Preview::Epsi { width, height, depth, .. } => (width, height, depth),
        _ => return None,
    };
    let end = text[at..].find("%%EndPreview")? + at;
    if depth != 8.0 {
        return None;
    }
    let body = at + brk + brk_len;
    let mut hex = String::new();
    if end > body {
        for line in js::split_lines(&text[body..end]) {
            if let Some(rest) = line.strip_prefix('%') {
                for c in rest.chars() {
                    if !js::is_space(c) {
                        hex.push(c);
                    }
                }
            }
        }
    }
    let chars: Vec<char> = hex.chars().collect();
    if (chars.len() as f64) != width * height * 2.0 {
        return None;
    }
    let n = (width * height) as usize;
    let mut grey = Vec::with_capacity(n);
    for i in 0..n {
        let pair: String = chars[2 * i..2 * i + 2].iter().collect();
        grey.push(hex_byte(&pair));
    }
    Some(Value::Obj(vec![("width".into(), Value::Num(width)), ("height".into(), Value::Num(height)), ("grey".into(), Value::Bytes(grey))]))
}
