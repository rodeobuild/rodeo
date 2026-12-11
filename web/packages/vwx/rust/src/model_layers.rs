//! model.ts's layer readers (slice 11a): where a layer record's kind byte, name, elevation and page sit (the shift that
//! 2025 and 2026 files add), the layer's view and its page, a layer's visibility code, and the usable build-up layers.
//! Ported step for step from src/model.ts; the probes in model_probe.rs give each one's values to the bit.

use rodeo_format::{Obj, Value};

use crate::dview;
use crate::encode::children_move_with;
use crate::layer_view::read_layer_view;
use crate::model_tree::{Tree, R};
use crate::types::{field, items, num};

/// A layer record's kind byte (1 design, 2 sheet, 3 viewport annotations), name and title, before the shift.
pub const LAYER_KIND_BASE: usize = 0x23c;
pub const LAYER_NAME_BASE: usize = 0x292;
pub const MAX_LAYER_SHIFT: usize = 64;
/// Design layer elevation (f64, mm) at +0x1fc, moved by LAYER_ELEVATION_SHIFT when the record is shifted.
pub const LAYER_ELEVATION_BASE: usize = 0x1fc;
pub const LAYER_ELEVATION_SHIFT: usize = 18;
/// A sheet layer's page at +0x246, moved with the kind byte.
pub const LAYER_PAGE_BASE: usize = 0x246;
/// inches a page side may span, at most (Vectorworks allows up to 10,000)
pub const MAX_PAGE_INCHES: f64 = 10000.0;
/// The layer record type (LAYER in model.ts)
pub const LAYER: u32 = 31;

/// Whether a byte at `at` is inside `d`, and its value as a number (JavaScript's `d[at] < 1` on a missing byte is
/// false both ways, so a missing kind byte never fails the range test; see layer_tail_fits).
fn kind_at(d: &[u8], at: usize) -> Option<u8> {
    d.get(at).copied()
}

/// layerTailFits: the kind byte is valid at shift `s`, the name fits, and the title after it fits too.
pub fn layer_tail_fits(d: &[u8], s: usize) -> bool {
    let kind = match kind_at(d, LAYER_KIND_BASE + s) {
        Some(k) => k,
        // a missing kind byte is undefined in the TypeScript: neither comparison holds, so the test goes on, and
        // the name's length test below (which lies past the kind byte) fails the same way
        None => return false,
    };
    if !(1..=3).contains(&kind) {
        return false;
    }
    let a = LAYER_NAME_BASE + s;
    if a + 8 > d.len() {
        return false;
    }
    let n = match dview::u32(d, a) {
        Ok(n) => n as f64,
        Err(_) => return false,
    };
    if n == 0.0 || n % 2.0 != 0.0 || (a as f64) + 8.0 + n > d.len() as f64 {
        return false;
    }
    let t = match dview::u32(d, a + 4 + n as usize) {
        Ok(t) => t as f64,
        Err(_) => return false,
    };
    t % 2.0 == 0.0 && (a as f64) + 8.0 + n + t <= d.len() as f64
}

/// layerNameFits: the kind byte is valid at shift `s` and a name fits there, its title not needed.
pub fn layer_name_fits(d: &[u8], s: usize) -> bool {
    let kind = match kind_at(d, LAYER_KIND_BASE + s) {
        Some(k) => k,
        None => return false,
    };
    if !(1..=3).contains(&kind) {
        return false;
    }
    let a = LAYER_NAME_BASE + s;
    if a + 4 > d.len() {
        return false;
    }
    let n = match dview::u32(d, a) {
        Ok(n) => n as f64,
        Err(_) => return false,
    };
    n > 0.0 && n % 2.0 == 0.0 && (a as f64) + 4.0 + n <= d.len() as f64
}

/// The first shift (even, 0 to MAX_LAYER_SHIFT) where `ok` holds.
fn fit(ok: impl Fn(usize) -> bool) -> Option<usize> {
    (0..=MAX_LAYER_SHIFT).step_by(2).find(|&k| ok(k))
}

/// layerShift: the shift a record's kind, name and title sit at (a record whose name and title fit is read where they
/// fit; one damaged so that none does keeps the first shift where its name still does, else 0).
pub fn layer_shift(d: &[u8]) -> usize {
    fit(|k| layer_tail_fits(d, k)).or_else(|| fit(|k| layer_name_fits(d, k))).unwrap_or(0)
}

/// fits: whether a field of `size` bytes at `off` lies inside `d`.
pub fn fits(d: &[u8], off: f64, size: f64) -> bool {
    off >= 0.0 && off + size <= d.len() as f64
}

/// layerKindAt: the offset of a layer record's kind byte.
pub fn layer_kind_at(d: &[u8]) -> usize {
    LAYER_KIND_BASE + layer_shift(d)
}

/// layerNameAt: the offset of a layer record's name string (u32 byte length + UTF-16), followed by its title.
pub fn layer_name_at(d: &[u8]) -> usize {
    LAYER_NAME_BASE + layer_shift(d)
}

/// layerElevationAt: where a design layer's elevation sits (18 bytes later in the shifted records).
pub fn layer_elevation_at(d: &[u8]) -> usize {
    LAYER_ELEVATION_BASE + if layer_shift(d) > 0 { LAYER_ELEVATION_SHIFT } else { 0 }
}

/// layerPageAt: where a sheet layer's page sits.
pub fn layer_page_at(d: &[u8]) -> usize {
    LAYER_PAGE_BASE + layer_shift(d)
}

/// layerElevationOf(r): the elevation (mm) of the design layer `r` is, or is on through its groups; 0 on a sheet layer
/// and inside a symbol definition, plug-in object or other frame of its own. Walks the holders of record `i`.
/// A non-finite elevation reads as 0. (A missing elevation past the record's end is the DataView's RangeError.)
pub fn layer_elevation_of(t: &Tree, i: usize) -> R<f64> {
    let mut q = Some(i);
    while let Some(k) = q {
        let ty = t.ty(k);
        let d = t.data[k];
        if ty == LAYER {
            let z = if d.get(layer_kind_at(d)).copied() == Some(1) { dview::f64(d, layer_elevation_at(d))? } else { 0.0 };
            return Ok(if z.is_finite() { z } else { 0.0 });
        }
        if ty == 16 || (k != i && !children_move_with(ty)) {
            return Ok(0.0);
        }
        q = t.parent_of(k);
    }
    Ok(0.0)
}

/// pageOf: a sheet layer's page, in mm, when both sides are between 0 and MAX_PAGE_INCHES; else no page.
pub fn page_of(d: &[u8]) -> R<Obj> {
    let at = layer_page_at(d);
    if at + 16 > d.len() {
        return Ok(Obj::new());
    }
    let w = dview::f64(d, at)?;
    let h = dview::f64(d, at + 8)?;
    let ok = |v: f64| v > 0.0 && v <= MAX_PAGE_INCHES;
    Ok(if ok(w) && ok(h) {
        Obj::new().set("page", Obj::new().set("width", w * 25.4).set("height", h * 25.4))
    } else {
        Obj::new()
    })
}

/// viewOf: a layer's saved view, as the layer view reads it (none when the record can't hold one).
pub fn view_of(d: &[u8]) -> Obj {
    match read_layer_view(d) {
        Some(v) => Obj::new().set(
            "view",
            Obj::new()
                .set("projection", v.projection)
                .set("renderMode", v.render_mode as f64)
                .set("right", v.right.to_vec())
                .set("up", v.up.to_vec())
                .set("toward", v.toward.to_vec())
                .set("at", v.at.to_vec()),
        ),
        None => Obj::new(),
    }
}

/// visibility: the code a class or layer stores (-1 hidden, 2 grayed, anything else visible).
pub fn visibility(code: f64) -> &'static str {
    if code == -1.0 {
        "hidden"
    } else if code == 2.0 {
        "grayed"
    } else {
        "visible"
    }
}

/// usableLayers: a build-up's layers when they are chained, each one thick, and their total is the element's thickness
/// (within 1e-6); None otherwise. A name is kept only when it is printable ASCII, else "".
pub fn usable_layers(layers: &Value, thickness: f64) -> Value {
    let ls = match layers {
        Value::Null | Value::Undefined => return Value::Undefined,
        other => items(other),
    };
    if ls.is_empty() {
        return Value::Undefined;
    }
    let th = |l: &Value| num(field(l, "thickness"));
    let end = |l: &Value| num(field(l, "end"));
    let start = |l: &Value| num(field(l, "start"));
    let chained = ls.iter().enumerate().all(|(i, l)| th(l) > 0.0 && (i == 0 || (end(&ls[i - 1]) - start(l)).abs() < 1e-6));
    let total = ls.iter().fold(0.0, |n, l| n + th(l));
    if !chained || (total - thickness).abs() >= 1e-6 {
        return Value::Undefined;
    }
    Value::Arr(
        ls.iter()
            .map(|l| {
                let name = match field(l, "name") {
                    Value::Str(s) => s.clone(),
                    _ => String::new(),
                };
                let kept = if name.encode_utf16().all(|u| (0x20..=0x7e).contains(&u)) { name } else { String::new() };
                Obj::new()
                    .set("name", kept)
                    .set("thickness", th(l))
                    .set("start", start(l))
                    .set("end", end(l))
                    .into()
            })
            .collect(),
    )
}
