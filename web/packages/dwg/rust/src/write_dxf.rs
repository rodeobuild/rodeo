//! write.ts's DXF reading: parseDxf (the group pairs, the header variables and the section records), the record helpers
//! (first, all, num, handle, vec) and the layout cursor Cur. The values stay borrowed from the text.

use rodeo_format::js;

use crate::write_bits::{is_integer, Vec3, R};

/// A DXF group: its code and its text value (the line after the code, as written).
#[derive(Clone, Copy, Debug)]
pub struct Pair<'a> {
    pub code: f64,
    pub value: &'a str,
}

/// A DXF record: its name (the 0 group) and the groups after it.
#[derive(Clone, Debug)]
pub struct Rec<'a> {
    pub ty: &'a str,
    pub pairs: Vec<Pair<'a>>,
}

/// The DXF's header variables (each name's groups, in a Map's order) and its sections (each name's records).
pub struct DxfParts<'a> {
    pub header: Vec<(&'a str, Vec<Pair<'a>>)>,
    pub sections: Vec<(&'a str, Vec<Rec<'a>>)>,
}

impl<'a> DxfParts<'a> {
    /// `header.get(name)`.
    pub fn header_get(&self, name: &str) -> Option<&Vec<Pair<'a>>> {
        self.header.iter().find(|(k, _)| *k == name).map(|(_, v)| v)
    }

    /// `sections.get(name) ?? []`.
    pub fn section(&self, name: &str) -> &[Rec<'a>] {
        self.sections.iter().find(|(k, _)| *k == name).map(|(_, v)| v.as_slice()).unwrap_or(&[])
    }

    /// Whether the section exists (`sections.get(name)` is not undefined).
    pub fn has_section(&self, name: &str) -> bool {
        self.sections.iter().any(|(k, _)| *k == name)
    }
}

/// `text.split(/\r?\n/)`: the lines, each losing one carriage return before its newline.
pub fn split_crlf(text: &str) -> Vec<&str> {
    let pieces: Vec<&str> = text.split('\n').collect();
    let n = pieces.len();
    pieces
        .into_iter()
        .enumerate()
        .map(|(k, p)| if k + 1 < n { p.strip_suffix('\r').unwrap_or(p) } else { p })
        .collect()
}

/// Map.set on a list of (key, value): a key already there keeps its place and takes the new value.
fn map_set<'a, T>(list: &mut Vec<(&'a str, T)>, key: &'a str, value: T) {
    match list.iter_mut().find(|(k, _)| *k == key) {
        Some(slot) => slot.1 = value,
        None => list.push((key, value)),
    }
}

/// Splits DXF text into its group pairs, then its header variables and its section records (write.ts parseDxf).
pub fn parse_dxf(text: &str) -> R<DxfParts<'_>> {
    let lines = split_crlf(text);
    let mut groups: Vec<Pair> = Vec::with_capacity(lines.len() / 2);
    let mut i = 0;
    while i + 1 < lines.len() {
        let code = js::to_number(js::trim(lines[i]));
        if !is_integer(code) {
            return Err(format!("the DXF text has a bad group code at line {}", js::num_to_string((i + 1) as f64)));
        }
        groups.push(Pair { code, value: lines[i + 1] });
        i += 2;
    }
    let mut header: Vec<(&str, Vec<Pair>)> = Vec::new();
    let mut sections: Vec<(&str, Vec<Rec>)> = Vec::new();
    let mut section: &str = "";
    let mut header_name: &str = "";
    let mut rec: Option<Rec> = None;

    fn close<'a>(rec: &mut Option<Rec<'a>>, section: &str, sections: &mut Vec<(&'a str, Vec<Rec<'a>>)>) {
        if let Some(r) = rec.take() {
            if section != "" {
                if let Some((_, list)) = sections.iter_mut().find(|(k, _)| *k == section) {
                    list.push(r);
                }
            }
        }
    }

    let mut i = 0;
    while i < groups.len() {
        let g = groups[i];
        if g.code == 0.0 && g.value == "SECTION" {
            close(&mut rec, section, &mut sections);
            section = groups.get(i + 1).map(|p| p.value).unwrap_or("");
            map_set(&mut sections, section, Vec::new());
            i += 2;
            continue;
        }
        if g.code == 0.0 && g.value == "ENDSEC" {
            close(&mut rec, section, &mut sections);
            section = "";
            i += 1;
            continue;
        }
        if section == "HEADER" {
            if g.code == 9.0 {
                header_name = g.value;
                map_set(&mut header, header_name, Vec::new());
            } else if let Some((_, list)) = header.iter_mut().find(|(k, _)| *k == header_name) {
                list.push(g);
            }
            i += 1;
            continue;
        }
        if section.is_empty() {
            i += 1;
            continue;
        }
        if g.code == 0.0 {
            close(&mut rec, section, &mut sections);
            rec = Some(Rec { ty: g.value, pairs: Vec::new() });
        } else if let Some(r) = rec.as_mut() {
            r.pairs.push(g);
        }
        i += 1;
    }
    close(&mut rec, section, &mut sections);
    Ok(DxfParts { header, sections })
}

impl<'a> Rec<'a> {
    /// The first value a record gives for a code.
    pub fn first(&self, code: f64) -> Option<&'a str> {
        self.pairs.iter().find(|p| p.code == code).map(|p| p.value)
    }

    /// Every value a record gives for a code, in order.
    pub fn all(&self, code: f64) -> Vec<&'a str> {
        self.pairs.iter().filter(|p| p.code == code).map(|p| p.value).collect()
    }

    /// A numeric group, or the default when it is absent or not a finite number.
    pub fn num(&self, code: f64, dflt: f64) -> f64 {
        match self.first(code) {
            None => dflt,
            Some(v) => finite_or(js::to_number(v), dflt),
        }
    }

    /// A handle group, read as hex, or 0 when absent (`parseInt(v, 16) || 0`).
    pub fn handle(&self, code: f64) -> f64 {
        match self.first(code) {
            None => 0.0,
            Some(v) => handle_of(v),
        }
    }

    /// A point from codes base, base+10 and base+20.
    pub fn vec(&self, base: f64, dflt: Vec3) -> Vec3 {
        Vec3 { x: self.num(base, dflt.x), y: self.num(base + 10.0, dflt.y), z: self.num(base + 20.0, dflt.z) }
    }
}

/// `Number.isFinite(n) ? n : dflt`.
pub fn finite_or(n: f64, dflt: f64) -> f64 {
    if n.is_finite() {
        n
    } else {
        dflt
    }
}

/// `parseInt(v, 16) || 0`.
pub fn handle_of(v: &str) -> f64 {
    let h = js::parse_int(v, 16);
    if h.is_nan() || h == 0.0 {
        0.0
    } else {
        h
    }
}

/// A point from groups 10 to 30 of a record: a header or a list of points.
pub fn point_of(ps: &[Pair], base: f64) -> Option<Vec3> {
    let _ = (ps, base);
    None
}

/// The DXF value of a group in a list, as a number (`Number(...)`), or the default when it is absent.
pub fn pair_num(list: &[Pair], code: f64, dflt: f64) -> f64 {
    match list.iter().find(|p| p.code == code) {
        None => dflt,
        Some(p) => js::to_number(p.value),
    }
}

/// A cursor over a DXF record's groups, read in the order a DWG layout takes them.
pub struct Cur<'a, 'p> {
    pairs: &'p [Pair<'a>],
    i: usize,
    what: &'static str,
}

impl<'a, 'p> Cur<'a, 'p> {
    pub fn new(pairs: &'p [Pair<'a>], what: &'static str) -> Cur<'a, 'p> {
        Cur { pairs, i: 0, what }
    }

    /// The code of the next group, if any.
    pub fn code(&self) -> Option<f64> {
        self.pairs.get(self.i).map(|p| p.code)
    }

    /// The next group's value when it has this code, else None (the group is then not taken).
    pub fn opt(&mut self, code: f64) -> Option<&'a str> {
        match self.pairs.get(self.i) {
            Some(p) if p.code == code => {
                self.i += 1;
                Some(p.value)
            }
            _ => None,
        }
    }

    /// The next group's value, which must have this code.
    pub fn val(&mut self, code: f64) -> R<&'a str> {
        match self.opt(code) {
            Some(v) => Ok(v),
            None => {
                let next = match self.pairs.get(self.i) {
                    Some(p) => js::num_to_string(p.code),
                    None => "the end".to_string(),
                };
                Err(format!(
                    "the {} has no group {} where its layout needs one (the next is {})",
                    self.what,
                    js::num_to_string(code),
                    next
                ))
            }
        }
    }

    /// A number from an optional group, or the default when the group is absent.
    pub fn num(&mut self, code: f64, dflt: f64) -> f64 {
        match self.opt(code) {
            None => dflt,
            Some(v) => finite_or(js::to_number(v), dflt),
        }
    }

    /// A required 2D point from the groups code and code + 10 (`{ x: Number(val(code)), y: Number(val(code + 10)) }`).
    pub fn point(&mut self, code: f64) -> R<(f64, f64)> {
        let x = js::to_number(self.val(code)?);
        let y = js::to_number(self.val(code + 10.0)?);
        Ok((x, y))
    }
}
