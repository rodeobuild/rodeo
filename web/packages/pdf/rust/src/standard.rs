//! The built-in encodings and the Core 14 faces (pdfStandard.ts, through tables.rs), and read.ts's standardFace,
//! standardWidthTable and encodingNames: which glyph name each code of a simple font stands for, and each face's
//! advances by name.

use crate::file::{name_of, Obj, Reader};
use crate::tables::{ENC_MAC_ROMAN_ENCODING, ENC_STANDARD_ENCODING, ENC_SYMBOL_ENCODING, ENC_WIN_ANSI_ENCODING, ENC_ZAPF_DINGBATS_ENCODING, STANDARD_WIDTHS};
use rodeo_format::js;
use std::collections::HashMap;

/// The built-in encodings a simple font can name (read.ts's BaseEncoding, the keys of STANDARD_ENCODINGS).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Base {
    Standard,
    MacRoman,
    WinAnsi,
    Symbol,
    ZapfDingbats,
}

/// A Core 14 face: its family, and its key in STANDARD_WIDTHS.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Face {
    pub family: &'static str,
    pub key: &'static str,
}

/// The glyph names of one built-in encoding, 256 entries: None where the table has "-".
pub fn encoding_table(base: Base) -> Vec<Option<String>> {
    let table: &[&str] = match base {
        Base::Standard => ENC_STANDARD_ENCODING,
        Base::MacRoman => ENC_MAC_ROMAN_ENCODING,
        Base::WinAnsi => ENC_WIN_ANSI_ENCODING,
        Base::Symbol => ENC_SYMBOL_ENCODING,
        Base::ZapfDingbats => ENC_ZAPF_DINGBATS_ENCODING,
    };
    (0..256).map(|c| match table.get(c) {
        None => None,
        Some(&"-") => None,
        Some(n) => Some(n.to_string()),
    }).collect()
}

/// read.ts's named: the built-in encoding a name of /Encoding or /BaseEncoding stands for, if one Rodeo reads.
fn named(n: Option<&str>) -> Option<Base> {
    match n {
        Some("StandardEncoding") | Some("MacExpertEncoding") => Some(Base::Standard),
        Some("MacRomanEncoding") => Some(Base::MacRoman),
        Some("WinAnsiEncoding") => Some(Base::WinAnsi),
        _ => None,
    }
}

/// read.ts's standardFace: the Core 14 face a BaseFont names (a subset tag ignored), or None for any other font.
pub fn standard_face(base: Option<&str>) -> Option<Face> {
    let base = base?;
    // base.replace(/^[A-Z]{6}\+/, "") then toLowerCase
    let b = base.as_bytes();
    let stripped = if b.len() >= 7 && b[..6].iter().all(|c| c.is_ascii_uppercase()) && b[6] == b'+' { &base[7..] } else { base };
    let n = stripped.to_lowercase();
    let bold = ["bold", "black", "heavy", "demi"].iter().any(|w| n.contains(w));
    let italic = n.contains("italic") || n.contains("oblique");
    if n.contains("symbol") {
        return Some(Face { family: "Symbol", key: "Symbol" });
    }
    if n.contains("zapf") || n.contains("dingbat") {
        return Some(Face { family: "ZapfDingbats", key: "ZapfDingbats" });
    }
    if n.contains("helvetica") || n.contains("arial") {
        return Some(Face { family: "Helvetica", key: if bold { "Helvetica-Bold" } else { "Helvetica" } });
    }
    if n.contains("times") {
        let key = if bold && italic {
            "Times-BoldItalic"
        } else if bold {
            "Times-Bold"
        } else if italic {
            "Times-Italic"
        } else {
            "Times-Roman"
        };
        return Some(Face { family: "Times", key });
    }
    if n.contains("courier") {
        return Some(Face { family: "Courier", key: "Courier" });
    }
    None
}

/// read.ts's standardWidthTable: a face's advance by glyph name, from STANDARD_WIDTHS (a repeated name keeps its last
/// width, as Map.set does). Empty for a key the table doesn't carry.
pub fn standard_width_table(key: &str) -> HashMap<&'static str, f64> {
    let mut out = HashMap::new();
    if let Some((_, toks)) = STANDARD_WIDTHS.iter().find(|(k, _)| *k == key) {
        let mut i = 0;
        while i + 1 < toks.len() {
            out.insert(toks[i], js::to_number(toks[i + 1]));
            i += 2;
        }
    }
    out
}

/// The glyph names of a simple font's 256 codes: the encoding it names or inherits (`/Encoding` as a name, or
/// `/BaseEncoding` in a dictionary), else the font program's own built-in one (`built_in`, Type 1 and CFF), else the
/// fallback; then its /Differences on top. read.ts's encodingNames.
pub fn encoding_names(
    r: &mut Reader,
    enc: &Obj,
    family: Option<&str>,
    fallback: Base,
    built_in: Option<&[Option<String>]>,
) -> Result<Vec<Option<String>>, String> {
    let mut base = named(name_of(Some(enc)));
    if base.is_none() {
        if let Obj::Dict(d) = enc {
            let be = r.field(d, "BaseEncoding")?;
            base = named(name_of(Some(&be)));
        }
    }
    if base.is_none() && family == Some("Symbol") {
        base = Some(Base::Symbol);
    }
    if base.is_none() && family == Some("ZapfDingbats") {
        base = Some(Base::ZapfDingbats);
    }
    let mut names: Vec<Option<String>> = match (base, built_in) {
        (Some(b), _) => encoding_table(b),
        (None, Some(bi)) => bi.to_vec(),
        (None, None) => encoding_table(fallback),
    };
    if let Obj::Dict(d) = enc {
        let diffs = r.field(d, "Differences")?;
        if let Obj::Arr(items) = diffs {
            let mut code = 0.0f64;
            for item in items.iter() {
                let v = r.get(item)?;
                match v {
                    Obj::Num(n) => code = n,
                    Obj::Name(s) if code < 256.0 => {
                        // names[code++] = name: a code that is not a whole non-negative index is a property of the array, not an entry
                        if code.fract() == 0.0 && code >= 0.0 {
                            let i = code as usize;
                            if names.len() <= i {
                                names.resize(i + 1, None);
                            }
                            names[i] = Some(s);
                        }
                        code += 1.0;
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(names)
}
