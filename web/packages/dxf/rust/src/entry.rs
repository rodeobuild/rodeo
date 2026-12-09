//! Reading an entry's group codes (read.ts's rawOf, hasCode, numOf, pointOf and xdataOf).

use crate::ordered::Ordered;
use crate::read::{parse_num, Entry};
use rodeo_format::js::{self, trim};

/// read.ts's rawOf: the value of the first pair with this group code.
pub fn raw_of(e: &Entry, code: f64) -> Option<&str> {
    e.pairs.iter().find(|p| p.code == code).map(|p| p.value.as_str())
}

/// read.ts's hasCode.
pub fn has_code(e: &Entry, code: f64) -> bool {
    e.pairs.iter().any(|p| p.code == code)
}

/// read.ts's numOf: a number from the first pair with this group code, or the fallback when missing or not a number.
pub fn num_of(e: &Entry, code: f64, fallback: f64) -> f64 {
    let n = parse_num(raw_of(e, code).unwrap_or(""));
    if n.is_finite() {
        n
    } else {
        fallback
    }
}

/// read.ts's pointOf: the point in group codes x and x + 10 (y), or None when either is missing.
pub fn point_of(e: &Entry, code: f64) -> Option<(f64, f64)> {
    if !has_code(e, code) || !has_code(e, code + 10.0) {
        return None;
    }
    let x = parse_num(raw_of(e, code).unwrap_or(""));
    let y = parse_num(raw_of(e, code + 10.0).unwrap_or(""));
    if x.is_finite() && y.is_finite() {
        Some((x, y))
    } else {
        None
    }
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
            let name = trim(&p.value).to_string();
            let table = out.get_or_insert_with(XData::default);
            if table.get(&name).is_none() {
                table.set(name.clone(), Vec::new());
            }
            app = Some(name);
        } else if let (Some(name), Some(table)) = (app.as_ref(), out.as_mut()) {
            if p.code >= 1000.0 && p.code <= 1071.0 {
                let value = if p.code <= 1009.0 { p.value.clone() } else { trim(&p.value).to_string() };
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
