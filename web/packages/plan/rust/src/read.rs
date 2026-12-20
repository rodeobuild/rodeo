//! read.ts's chiefPlanSave and chiefPlanRefusal, step for step. The layout is documented in ../../src/read.ts.

use rodeo_format::{js, Obj, Value};

const PNG_SIGNATURE: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/// The program version that each save version number was seen with (read.ts's VERSION_OF_SAVE).
fn version_of_save(save: u32) -> Option<&'static str> {
    match save {
        2347 => Some("X7"),
        3418 => Some("X14"),
        3967 => Some("X17"),
        _ => None,
    }
}

/// Whether the PNG signature starts at `at` in `bytes` (a byte past the end is undefined, so it never matches).
fn png_at(bytes: &[u8], at: usize) -> bool {
    PNG_SIGNATURE.iter().enumerate().all(|(i, b)| bytes.get(at + i) == Some(b))
}

/// What chiefPlanSave returns: the save version and the program version it is known by.
pub struct PlanSave {
    pub save: f64,
    pub version: Option<&'static str>,
}

impl PlanSave {
    /// The TypeScript's `{ save, version }`, with version null when it is not listed.
    pub fn to_value(&self) -> Value {
        let version = match self.version {
            Some(v) => Value::from(v),
            None => Value::Null,
        };
        Obj::new().set("save", self.save).set("version", version).into()
    }
}

/// What a Chief Architect .plan's first bytes say: the save version, and the program version it is known by (None for a
/// save version not listed). None when the bytes are not that layout.
pub fn chief_plan_save(bytes: &[u8]) -> Option<PlanSave> {
    if bytes.first() != Some(&0x01) || bytes.get(1) != Some(&0xca) {
        return None;
    }
    if !png_at(bytes, 10) && !png_at(bytes, 40) {
        return None;
    }
    let save = bytes[2] as u32 | ((bytes[3] as u32) << 8);
    Some(PlanSave { save: save as f64, version: version_of_save(save) })
}

/// Whether `name` ends in ".plan", ignoring case as JavaScript's /\.plan$/i does (only ASCII letters fold to ASCII, so
/// comparing the bytes ASCII-wise is exact).
fn is_plan_name(name: &str) -> bool {
    let b = name.as_bytes();
    b.len() >= 5 && b[b.len() - 5] == b'.' && b[b.len() - 4..].eq_ignore_ascii_case(b"plan")
}

/// The refusal for a Chief Architect .plan, which names the version that saved it and says what to export instead. None when
/// the name is not a .plan or the bytes are not Chief Architect's layout.
pub fn chief_plan_refusal(name: &str, bytes: &[u8]) -> Option<String> {
    if !is_plan_name(name) {
        return None;
    }
    let chief = chief_plan_save(bytes)?;
    let what = match chief.version {
        Some(v) => format!("a Chief Architect {v} plan"),
        None => format!("a Chief Architect plan (save version {})", js::num_to_string(chief.save)),
    };
    Some(format!("{what}: Rodeo can't read its model yet; export DWG or DXF from Chief Architect and open that."))
}
