//! The vwx helpers the IFC writer reads, ported from @rodeo.build/vwx: space.ts (the F field names, cleanRing,
//! signedArea, ownUnits, measured, nameOf; a field's text is the LAST field of its name, as the Space's Map keeps it,
//! while measured reads the FIRST, as `fields.find` does) and spaceVolume.ts (prismFaces, volumeSpan). Pure functions
//! of plain data; they move to vwx's own crate later. Each is checked against the TypeScript in ifcWriteWasm.check.ts.

use rodeo_format::js;
use rodeo_format::Value;

// F, the Space parameters the writer reads (space.ts).
pub const F_NAME: &str = "Name";
pub const F_NAME_SHOWN: &str = "11_NameDisplay";
pub const F_NUMBER: &str = "Number";
pub const F_PROPOSED_AREA: &str = "Proposed Area";
pub const F_AREA: &str = "Area";
pub const F_GROSS_AREA: &str = "Gross Area";
pub const F_PERIMETER: &str = "Perim";
pub const F_GROSS_PERIMETER: &str = "Gross Perim";
pub const F_VOLUME: &str = "Volume";
pub const F_GROSS_VOLUME: &str = "Gross Volume";
pub const F_HEIGHT: &str = "Extrusion Height";
pub const F_FLOOR_ELEVATION: &str = "Finish Floor Elev";
pub const F_FLOOR_FINISH: &str = "Floor Finish";
pub const F_BASE_FINISH: &str = "Base Material";
pub const F_NORTH_FINISH: &str = "North Wall Finish";
pub const F_EAST_FINISH: &str = "East Wall Finish";
pub const F_SOUTH_FINISH: &str = "South Wall Finish";
pub const F_WEST_FINISH: &str = "West Wall Finish";
pub const F_CEILING_FINISH: &str = "Ceiling Material";

/// A parameter of a Space's format: its name, its value and its kind (as the format keeps it).
pub struct Field<'a> {
    pub name: &'a str,
    pub value: &'a Value,
    pub kind: Option<&'a str>,
}

/// Number(v) of a record value: a boolean is 1 or 0, text is JavaScript's Number(text), nothing is NaN.
pub fn number_of(v: &Value) -> f64 {
    match v {
        Value::Num(x) => *x,
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Value::Str(s) => js::to_number(s),
        Value::Null => 0.0,
        _ => f64::NAN,
    }
}

/// String(v ?? "") of a record value.
pub fn text_of(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        Value::Num(x) => js::num_to_string(*x),
        Value::Bool(b) => (if *b { "true" } else { "false" }).to_string(),
        _ => String::new(),
    }
}

/// sp.text(field): the last field of that name as text ("" when there is none), as the Space's Map keeps it.
pub fn space_text(fields: &[Field], name: &str) -> String {
    match fields.iter().rev().find(|f| f.name == name) {
        Some(f) => text_of(f.value),
        None => String::new(),
    }
}

/// nameOf(sp): the shown name where the Space has one, else its plain Name, trimmed.
pub fn name_of(fields: &[Field]) -> String {
    let shown = space_text(fields, F_NAME_SHOWN);
    let name = if shown.is_empty() { space_text(fields, F_NAME) } else { shown };
    js::trim(&name).to_string()
}

/// signedArea(ring): the shoelace sum over the corners, added and subtracted in the TypeScript's order, over 2.
pub fn signed_area(ring: &[(f64, f64)]) -> f64 {
    let n = ring.len();
    let mut acc = 0.0f64;
    for (i, p) in ring.iter().enumerate() {
        let q = ring[(i + 1) % n];
        acc = acc + p.0 * q.1 - q.0 * p.1;
    }
    acc / 2.0
}

/// cleanRing(points): no corner within a thousandth of a millimetre of the one before, and no repeated last corner.
pub fn clean_ring(points: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = Vec::new();
    for p in points {
        let keep = match out.last() {
            None => true,
            Some(l) => js::hypot(&[p.0 - l.0, p.1 - l.1]) > 1e-3,
        };
        if keep {
            out.push((p.0, p.1));
        }
    }
    if out.len() > 1 {
        let (f, l) = (out[0], out[out.len() - 1]);
        if js::hypot(&[f.0 - l.0, f.1 - l.1]) <= 1e-3 {
            out.pop();
        }
    }
    out
}

/// prismFaces(ring, z0, z1): the top, the bottom and a face per side, each a flat list of corners (x, y, z), all facing
/// out; none when the ring has fewer than three corners or no height.
pub fn prism_faces(ring: &[(f64, f64)], z0: f64, z1: f64) -> Vec<Vec<f64>> {
    if ring.len() < 3 || !(z1 > z0) {
        return Vec::new();
    }
    let up: Vec<(f64, f64)> = if signed_area(ring) > 0.0 { ring.to_vec() } else { ring.iter().rev().copied().collect() };
    let n = up.len();
    let top: Vec<f64> = up.iter().flat_map(|p| [p.0, p.1, z1]).collect();
    let bottom: Vec<f64> = up.iter().rev().flat_map(|p| [p.0, p.1, z0]).collect();
    let mut out = vec![top, bottom];
    for i in 0..n {
        let p = up[i];
        let q = up[(i + 1) % n];
        out.push(vec![p.0, p.1, z0, q.0, q.1, z0, q.0, q.1, z1, p.0, p.1, z1]);
    }
    out
}

/// volumeSpan(floorElevation, height): from the floor up by the clear height; none when there is no height.
pub fn volume_span(floor: f64, height: f64) -> Option<(f64, f64)> {
    if height > 0.0 {
        Some((floor, floor + height))
    } else {
        None
    }
}

/// ownUnits(units): the mm² and mm³ of the drawing's own area and volume units (square and cubic feet for an imperial
/// drawing, else square and cubic metres).
#[derive(Debug, Clone, PartialEq)]
pub struct OwnUnits {
    pub area: f64,
    pub volume: f64,
    pub area_name: &'static str,
    pub volume_name: &'static str,
}

pub fn own_units(units: Option<&str>) -> OwnUnits {
    const FT: f64 = 304.8;
    let lower = units.unwrap_or("").to_ascii_lowercase();
    if ["feet", "inch", "foot", "yard", "mile"].iter().any(|w| lower.contains(w)) {
        OwnUnits { area: FT * FT, volume: FT * FT * FT, area_name: "sq ft", volume_name: "cu ft" }
    } else {
        OwnUnits { area: 1e6, volume: 1e9, area_name: "m²", volume_name: "m³" }
    }
}

/// measured(sp, field, units): an area or volume field's value in mm² or mm³, a plain number in the drawing's own
/// units. It reads the FIRST field of the name (`fields.find`) and `Number(value) || 0`.
pub fn measured(fields: &[Field], field: &str, units: Option<&str>) -> f64 {
    let found = fields.iter().find(|f| f.name == field);
    let raw = match found {
        Some(f) => number_of(f.value),
        None => 0.0,
    };
    let v = if raw.is_nan() || raw == 0.0 { 0.0 } else { raw };
    match found {
        None => v,
        Some(f) if f.kind == Some("area") || f.kind == Some("volume") => v,
        Some(_) => {
            let own = own_units(units);
            v * if field == F_VOLUME || field == F_GROSS_VOLUME { own.volume } else { own.area }
        }
    }
}
