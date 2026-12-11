//! The length unit's name in a file's settings block, step for step from ../../src/settings.ts (unitsName): the
//! name, when the header holds the units where the files openvwx has seen keep them and the name is one it knows at
//! the size it knows. Only the unit names and their inches are here: what findUnits needs.

/// The length units Units offers, by name, with this unit in an inch (UNIT_SETS in settings.ts, the same numbers).
const UNIT_SETS: [(&str, f64); 9] = [
    ("Millimeters", 25.4),
    ("Centimeters", 2.54),
    ("Meters", 0.0254),
    ("Kilometers", 0.0254 / 1000.0),
    ("Inches", 1.0),
    ("Feet", 1.0 / 12.0),
    ("Feet & Inches", 1.0),
    ("Yards", 1.0 / 36.0),
    ("Miles", 1.0 / 63360.0),
];

const PER_INCH: usize = 0x1ac;
const NAME: usize = 0x1c6;
const AREA_NAME: usize = 0x278;
const UNITS_END: usize = 0x304;
const NAME_SLOT: usize = 21;
const SETTINGS: usize = 0x94;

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
    if let Some((_, known)) = UNIT_SETS.iter().find(|(n, _)| *n == name) {
        if (known - per_inch).abs() > known * 1e-9 {
            return None;
        }
    }
    Some(name)
}
