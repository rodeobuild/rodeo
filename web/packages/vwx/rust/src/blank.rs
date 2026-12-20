//! blank.ts's header: the container header of a new drawing (the template's header, blank_header.rs, with the units and the
//! page written over it), step for step from ../../src/blank.ts's header(mm).

use crate::blank_header::BLANK_HEADER;
use crate::legacy::{put, put_f64, R};
use crate::settings;
use rodeo_format::wasm::to_typescript;

/// where the header keeps the page's width and height, in inches (f64)
const PAGE_WIDTH: usize = 0x190;
const PAGE_HEIGHT: usize = 0x198;

/// blankHeader(units): the template's header with the units (millimetres when `mm`, else feet and inches) and the page
/// written over it.
pub fn blank_header(mm: bool) -> R<Vec<u8>> {
    let mut h = BLANK_HEADER.to_vec();
    let name = if mm { "Millimeters" } else { "Feet & Inches" };
    let (at, bytes) = settings::units_patch(&h, name).map_err(|e| to_typescript(&e))?;
    put(&mut h, at, &bytes)?;
    // page size in inches: width, then height
    put_f64(&mut h, PAGE_WIDTH, if mm { 420.0 / 25.4 } else { 17.0 })?;
    put_f64(&mut h, PAGE_HEIGHT, if mm { 297.0 / 25.4 } else { 11.0 })?;
    Ok(h)
}
