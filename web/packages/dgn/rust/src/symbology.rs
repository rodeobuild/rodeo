//! Level symbology (type 10), as dgnSymbology.ts gives it.

use crate::views::{u16, Element};
use rodeo_format::js;

/// The view flag that turns level symbology on (dgnSymbology.ts VIEW_LEVEL_SYMBOLOGY).
pub const VIEW_LEVEL_SYMBOLOGY: u32 = 0x0400;

/// The flags word and the 64 level words of a file's level symbology element.
pub struct LevelSymbology {
    pub flags: u32,
    pub words: Vec<f64>,
}

/// The components a level word supplies (style, weight, colour).
pub struct Components {
    pub style: bool,
    pub weight: bool,
    pub colour: bool,
}

/// componentsOf: all three when the high bit is clear.
pub fn components_of(flags: f64) -> Components {
    let f = js::to_int32(flags);
    if f & 0x8000 == 0 {
        return Components { style: true, weight: true, colour: true };
    }
    Components { style: f & 1 == 0, weight: f & 2 != 0, colour: f & 4 != 0 }
}

/// A symbology word split into its colour, weight and style (symbologyOfWord).
pub struct Symbology {
    pub colour: i32,
    pub weight: i32,
    pub style: i32,
}

pub fn symbology_of_word(word: f64) -> Symbology {
    let w = js::to_int32(word);
    Symbology { colour: (w >> 8) & 0xff, weight: (w >> 3) & 0x1f, style: w & 7 }
}

/// levelSymbologyOf: the file's first undeleted type 10 element, or None when there is none or it is too short.
pub fn level_symbology_of(b: &[u8], elements: &[Element]) -> Option<LevelSymbology> {
    let el = elements.iter().find(|e| e.ty == 10 && !e.deleted)?;
    // the level words end at word 76, so the element is 77 words (154 bytes) at least
    if el.end - el.at < 2 * 77 {
        return None;
    }
    let flags = u16(b, el.at + 24);
    let mut words = vec![0.0];
    for level in 1..64 {
        words.push(u16(b, el.at + 2 * (13 + level)) as f64);
    }
    Some(LevelSymbology { flags: flags, words })
}

/// levelSymbologyOn: at least one kept view, and every one of them has level symbology on.
pub fn level_symbology_on(view_flags: &[f64]) -> bool {
    !view_flags.is_empty() && view_flags.iter().all(|&f| js::to_int32(f) & VIEW_LEVEL_SYMBOLOGY as i32 != 0)
}
