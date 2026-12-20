//! Reading an entry's group codes (read.ts's rawOf, hasCode, numOf, pointOf and xdataOf).

use crate::ordered::Ordered;
use crate::read::Entry;
use crate::fast::trim;
use rodeo_format::js;
use std::borrow::Cow;

/// read.ts's rawOf: the text of the first pair with this group code (a number's String(n), without a copy for text).
pub fn raw_of(e: &Entry, code: f64) -> Option<Cow<'_, str>> {
    e.pairs.iter().find(|p| p.code == code).map(|p| p.value.text())
}

/// The text of the first pair with this group code, or dflt when missing.
pub fn text_or<'a>(e: &'a Entry, code: f64, dflt: &'a str) -> Cow<'a, str> {
    raw_of(e, code).unwrap_or(Cow::Borrowed(dflt))
}

/// The text of the first pair with this group code, "" when missing (read.ts's rawOf(...) || "").
pub fn text_at(e: &Entry, code: f64) -> Cow<'_, str> {
    raw_of(e, code).unwrap_or(Cow::Borrowed(""))
}

/// read.ts's hasCode.
pub fn has_code(e: &Entry, code: f64) -> bool {
    e.pairs.iter().any(|p| p.code == code)
}

/// The number of the first pair with this group code as parseNum reads it: NaN when missing or not a number.
fn parsed_of(e: &Entry, code: f64) -> f64 {
    e.pairs.iter().find(|p| p.code == code).map_or(f64::NAN, |p| p.value.parse())
}

/// read.ts's numOf: a number from the first pair with this group code, or the fallback when missing or not a number.
pub fn num_of(e: &Entry, code: f64, fallback: f64) -> f64 {
    let n = parsed_of(e, code);
    if n.is_finite() {
        n
    } else {
        fallback
    }
}

/// The first pair index of each of the codes `a`, `b` and `c` (any of them may be missing), in one pass over the pairs.
/// Each index is what `has_code` and `parsed_of` find first, so the answers are the same as scanning once per code.
fn first_of3(e: &Entry, a: f64, b: f64, c: f64) -> (Option<usize>, Option<usize>, Option<usize>) {
    let (mut ia, mut ib, mut ic) = (None, None, None);
    for (i, p) in e.pairs.iter().enumerate() {
        if ia.is_none() && p.code == a {
            ia = Some(i);
        } else if ib.is_none() && p.code == b {
            ib = Some(i);
        } else if ic.is_none() && p.code == c {
            ic = Some(i);
        }
        if ia.is_some() && ib.is_some() && ic.is_some() {
            break;
        }
    }
    (ia, ib, ic)
}

/// read.ts's pointOf: the point in group codes x and x + 10 (y), or None when either is missing.
pub fn point_of(e: &Entry, code: f64) -> Option<(f64, f64)> {
    let (ix, iy, _) = first_of3(e, code, code + 10.0, f64::NAN);
    let (Some(ix), Some(iy)) = (ix, iy) else {
        return None;
    };
    let x = e.pairs[ix].value.parse();
    let y = e.pairs[iy].value.parse();
    if x.is_finite() && y.is_finite() {
        Some((x, y))
    } else {
        None
    }
}

/// read.ts's point3Of's point: the point in group codes x, x + 10 and x + 20 (z 0 when it has none), or None when x or y is
/// missing or not a number. One pass over the pairs and one parse per coordinate.
pub fn point3_of_entry(e: &Entry, code: f64) -> Option<(f64, f64, f64)> {
    let (ix, iy, iz) = first_of3(e, code, code + 10.0, code + 20.0);
    let (Some(ix), Some(iy)) = (ix, iy) else {
        return None;
    };
    let x = e.pairs[ix].value.parse();
    let y = e.pairs[iy].value.parse();
    if !(x.is_finite() && y.is_finite()) {
        return None;
    }
    let z = match iz {
        Some(i) => {
            let n = e.pairs[i].value.parse();
            if n.is_finite() {
                n
            } else {
                0.0
            }
        }
        None => 0.0,
    };
    Some((x, y, z))
}

/// One extended data group: its code (1000 to 1071) and its value.
#[derive(Clone, Debug)]
pub struct XPair {
    pub code: f64,
    pub value: String,
}

/// Extended data by application name, in the order the names first appear (read.ts's XData).
pub type XData = Ordered<Vec<XPair>>;

/// read.ts's xdataOf: the extended data of an entry by application, None when it has none.
pub fn xdata_of(e: &Entry) -> Option<XData> {
    let mut out: Option<XData> = None;
    let mut app: Option<String> = None;
    for p in &e.pairs {
        if p.code == 1001.0 {
            let name = trim(&p.value.text()).to_string();
            let table = out.get_or_insert_with(XData::default);
            if table.get(&name).is_none() {
                table.set(name.clone(), Vec::new());
            }
            app = Some(name);
        } else if let (Some(name), Some(table)) = (app.as_ref(), out.as_mut()) {
            if p.code >= 1000.0 && p.code <= 1071.0 {
                let value = if p.code <= 1009.0 { p.value.text().into_owned() } else { trim(&p.value.text()).to_string() };
                if let Some(list) = table.get_mut(name) {
                    list.push(XPair { code: p.code, value });
                }
            }
        }
    }
    out
}

/// read.ts's opacityOfXdata: a layer's transparency from its AcCmTransparency extended data, None when opaque.
pub fn opacity_of_xdata(xdata: Option<&XData>) -> Option<f64> {
    let t = xdata.and_then(|x| x.get("AcCmTransparency")).and_then(|list| list.iter().find(|p| p.code == 1071.0));
    let v: u32 = match t {
        Some(p) => js::to_uint32(js::to_number(&p.value)),
        None => 0,
    };
    if v & 0x0200_0000 != 0 {
        Some((v & 0xff) as f64 / 255.0)
    } else {
        None
    }
}
