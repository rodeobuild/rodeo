//! The length unit in a file's settings block, step for step from ../../src/settings.ts: unitsName (the name, when the
//! header holds the units where the files openvwx has seen keep them and the name is one it knows at the size it knows),
//! unitsBySize (the units of a settings block written before Vectorworks 2018, from its sizes) and unitsPatch (the units
//! fields written over a header for a unit name). The units table is the same as settings.ts's UNIT_SETS.

use rodeo_format::js;

/// A length unit as Document Settings > Units offers it (settings.ts's UnitSet).
pub struct UnitSet {
    pub name: &'static str,
    /// this unit in an inch (25.4 for millimetres; 1 for feet and inches, counted in inches)
    pub per_inch: f64,
    pub mark: &'static str,
    /// feet and inches only: the feet mark, the separator and the inches in a foot
    pub feet: Option<(&'static str, &'static str, f64)>,
    pub square: &'static str,
    pub cube: &'static str,
    pub area: (&'static str, &'static str, f64),
    pub volume: (&'static str, &'static str, f64),
}

const PER_INCH: usize = 0x1ac;
const AREA_PER: usize = 0x1b4;
const VOLUME_PER: usize = 0x1bc;
const STYLE: usize = 0x1c4;
const NAME: usize = 0x1c6;
const MARK: usize = 0x1f0;
const FEET_MARK: usize = 0x202;
const SEPARATOR: usize = 0x214;
const PER_FOOT: usize = 0x226;
const SQUARE_MARK: usize = 0x228;
const PER_SQUARE_FOOT: usize = 0x242;
const CUBE_MARK: usize = 0x246;
const PER_CUBIC_FOOT: usize = 0x260;
const AREA_NAME: usize = 0x278;
const AREA_MARK: usize = 0x2a2;
const VOLUME_NAME: usize = 0x2c0;
const VOLUME_MARK: usize = 0x2ea;
const UNITS_END: usize = 0x304;
const FEET_AND_INCHES: u16 = 2;
const NAME_SLOT: usize = 21;
const MARK_SLOT: usize = 9;
const SQUARE_SLOT: usize = 13;
const SETTINGS: usize = 0x94;

/// settings.ts's UNIT_SETS, in its order (the powers computed as the TypeScript's `**`, through js::pow).
pub fn unit_sets() -> Vec<UnitSet> {
    let inch_m = 0.0254f64;
    let sq_m = ("Square Meters", " sq m", js::pow(inch_m, 2.0));
    let cu_m = ("Cubic Meters", " cu m", js::pow(inch_m, 3.0));
    let sq_ft = ("Square Feet", " sq ft", 1.0 / 144.0);
    let cu_ft = ("Cubic Feet", " cu ft", 1.0 / 1728.0);
    let km = inch_m / 1000.0;
    vec![
        UnitSet { name: "Millimeters", per_inch: 25.4, mark: "mm", feet: None, square: " sq mm", cube: " cu mm", area: sq_m, volume: cu_m },
        UnitSet { name: "Centimeters", per_inch: 2.54, mark: "cm", feet: None, square: " sq cm", cube: " cu cm", area: sq_m, volume: cu_m },
        UnitSet { name: "Meters", per_inch: inch_m, mark: "m", feet: None, square: " sq m", cube: " cu m", area: sq_m, volume: cu_m },
        UnitSet {
            name: "Kilometers",
            per_inch: km,
            mark: "km",
            feet: None,
            square: " sq km",
            cube: " cu km",
            area: ("Square Kilometers", " sq km", js::pow(km, 2.0)),
            volume: cu_m,
        },
        UnitSet { name: "Inches", per_inch: 1.0, mark: "\"", feet: None, square: " sq in", cube: " cu in", area: sq_ft, volume: cu_ft },
        UnitSet { name: "Feet", per_inch: 1.0 / 12.0, mark: "'", feet: None, square: " sq ft", cube: " cu ft", area: sq_ft, volume: cu_ft },
        UnitSet {
            name: "Feet & Inches",
            per_inch: 1.0,
            mark: "\"",
            feet: Some(("'", "-", 12.0)),
            square: " sq ft",
            cube: " cu ft",
            area: sq_ft,
            volume: cu_ft,
        },
        UnitSet {
            name: "Yards",
            per_inch: 1.0 / 36.0,
            mark: "yd",
            feet: None,
            square: " sq yd",
            cube: " cu yd",
            area: ("Square Yards", " sq yd", 1.0 / 1296.0),
            volume: ("Cubic Yards", " cu yd", 1.0 / 46656.0),
        },
        UnitSet {
            name: "Miles",
            per_inch: 1.0 / 63360.0,
            mark: "mi",
            feet: None,
            square: " sq mi",
            cube: " cu mi",
            area: ("Square Miles", " sq mi", 1.0 / js::pow(63360.0, 2.0)),
            volume: cu_ft,
        },
    ]
}

/// LENGTH_UNITS: the unit names, in UNIT_SETS' order.
pub fn length_units() -> Vec<&'static str> {
    vec!["Millimeters", "Centimeters", "Meters", "Kilometers", "Inches", "Feet", "Feet & Inches", "Yards", "Miles"]
}

fn f64_at(h: &[u8], at: usize) -> f64 {
    f64::from_le_bytes([h[at], h[at + 1], h[at + 2], h[at + 3], h[at + 4], h[at + 5], h[at + 6], h[at + 7]])
}

/// slotText: zero-ended UTF-16LE text in a slot of `slot` characters; None when it isn't printable text.
fn slot_text(h: &[u8], at: usize, slot: usize) -> Option<String> {
    let mut s = String::new();
    for i in 0..slot {
        let c = h[at + 2 * i] as u32 | ((h[at + 2 * i + 1] as u32) << 8);
        if c == 0 {
            return Some(s);
        }
        if !(0x20..=0x7e).contains(&c) {
            return None;
        }
        s.push(c as u8 as char);
    }
    None
}

/// unitsName: the length unit's name, or None when the header doesn't hold the units where they are kept.
pub fn units_name(h: &[u8]) -> Option<String> {
    if h.len() < UNITS_END {
        return None;
    }
    let len = h[SETTINGS] as u64 | ((h[SETTINGS + 1] as u64) << 8) | ((h[SETTINGS + 2] as u64) << 16) | (h[SETTINGS + 3] as u64 * 0x1000000);
    if len < (UNITS_END - SETTINGS) as u64 {
        return None;
    }
    let per_inch = f64_at(h, PER_INCH);
    if !(per_inch > 0.0 && per_inch.is_finite()) {
        return None;
    }
    let name = slot_text(h, NAME, NAME_SLOT);
    let area = slot_text(h, AREA_NAME, NAME_SLOT);
    let name = match name {
        Some(n) if !n.is_empty() => n,
        _ => return None,
    };
    area.as_ref()?;
    // a unit openvwx knows must have its own size, or these aren't the units
    if let Some(known) = unit_sets().into_iter().find(|u| u.name == name) {
        return ((known.per_inch - per_inch).abs() <= known.per_inch * 1e-9).then_some(name);
    }
    // the name is in the application's language ("Centimeter" in a Dutch one): one openvwx doesn't know is told by its size
    let feet = (h[STYLE] as u16 | ((h[STYLE + 1] as u16) << 8)) == FEET_AND_INCHES as u16;
    let same = unit_sets().into_iter().find(|u| (u.per_inch - per_inch).abs() <= u.per_inch * 1e-9 && feet == u.feet.is_some());
    Some(same.map_or(name, |u| u.name.to_string()))
}

/// unitsBySize: the length unit a settings block written before Vectorworks 2018 holds, from its sizes (the first place
/// the three f64 and the style are a unit set's own). Null when none is.
pub fn units_by_size(h: &[u8]) -> Option<String> {
    let near = |a: f64, b: f64| (a - b).abs() <= b.abs() * 1e-9;
    let sets = unit_sets();
    let mut p = SETTINGS;
    while p + 26 <= h.len() {
        let per_inch = f64_at(h, p);
        if per_inch > 0.0 && per_inch.is_finite() {
            let style = h[p + 24] as u16 | ((h[p + 25] as u16) << 8);
            let found = sets.iter().find(|u| {
                near(per_inch, u.per_inch) && near(f64_at(h, p + 8), u.area.2) && near(f64_at(h, p + 16), u.volume.2) && ((style == FEET_AND_INCHES) == u.feet.is_some())
            });
            if let Some(set) = found {
                return Some(set.name.to_string());
            }
        }
        p += 1;
    }
    None
}

/// setSlot: zero-ended UTF-16LE text written into a slot of `slot` characters, clearing the rest of it.
fn set_slot(h: &mut [u8], at: usize, slot: usize, text: &str) {
    h[at..at + 2 * slot].fill(0);
    for (i, c) in text.encode_utf16().enumerate() {
        if i >= slot - 1 {
            break;
        }
        h[at + 2 * i] = (c & 0xff) as u8;
        h[at + 2 * i + 1] = (c >> 8) as u8;
    }
}

/// unitsPatch: the units fields (PER_INCH to UNITS_END) set to length unit `name` and its area and volume units, for a
/// header whose units units_name can read: the offset and the new bytes. Err when it can't, or `name` isn't a unit.
pub fn units_patch(h: &[u8], name: &str) -> Result<(usize, Vec<u8>), String> {
    let u = unit_sets().into_iter().find(|s| s.name == name).ok_or_else(|| format!("unknown unit \"{name}\""))?;
    if units_name(h).is_none() {
        return Err("this file keeps its units where Rodeo can't change them".to_string());
    }
    let mut p = h[..UNITS_END].to_vec();
    p[PER_INCH..PER_INCH + 8].copy_from_slice(&u.per_inch.to_le_bytes());
    p[AREA_PER..AREA_PER + 8].copy_from_slice(&u.area.2.to_le_bytes());
    p[VOLUME_PER..VOLUME_PER + 8].copy_from_slice(&u.volume.2.to_le_bytes());
    p[STYLE..STYLE + 2].copy_from_slice(&(if u.feet.is_some() { FEET_AND_INCHES } else { 0 }).to_le_bytes());
    set_slot(&mut p, NAME, NAME_SLOT, u.name);
    set_slot(&mut p, MARK, MARK_SLOT, u.mark);
    set_slot(&mut p, FEET_MARK, MARK_SLOT, u.feet.map_or("", |f| f.0));
    set_slot(&mut p, SEPARATOR, MARK_SLOT, u.feet.map_or("", |f| f.1));
    let per = u.feet.map_or(1u16, |f| f.2 as u16);
    p[PER_FOOT..PER_FOOT + 2].copy_from_slice(&per.to_le_bytes());
    set_slot(&mut p, SQUARE_MARK, SQUARE_SLOT, u.square);
    let per2 = per * per;
    p[PER_SQUARE_FOOT..PER_SQUARE_FOOT + 2].copy_from_slice(&per2.to_le_bytes());
    set_slot(&mut p, CUBE_MARK, SQUARE_SLOT, u.cube);
    let per3 = per2 * per;
    p[PER_CUBIC_FOOT..PER_CUBIC_FOOT + 2].copy_from_slice(&per3.to_le_bytes());
    set_slot(&mut p, AREA_NAME, NAME_SLOT, u.area.0);
    set_slot(&mut p, AREA_MARK, SQUARE_SLOT, u.area.1);
    set_slot(&mut p, VOLUME_NAME, NAME_SLOT, u.volume.0);
    set_slot(&mut p, VOLUME_MARK, SQUARE_SLOT, u.volume.1);
    Ok((PER_INCH, p[PER_INCH..].to_vec()))
}
