//! Shared cells, as dgnCells.ts reads a definition (34) and an instance (35): the name, the definition's end and an
//! instance's placement (sharedName, sharedDefinitionEnd, sharedPlacement). sharedGeometry is the placed-range check's
//! helper and is not ported.

use crate::views::{self, u16, vax_double, Element};
use rodeo_format::js;

/// The name a definition or an instance carries: ASCII from byte 164, NUL-padded, up to six characters.
pub fn shared_name(b: &[u8], el: &Element) -> String {
    let mut name = String::new();
    for i in 164..170 {
        // `b[el.at + i]` past the end is undefined, which ends the name as a NUL does
        let c = match b.get(el.at + i) {
            Some(&c) if c != 0 => c,
            _ => break,
        };
        name.push(if (32..127).contains(&c) { c as char } else { '?' });
    }
    js::trim_end(&name).to_string()
}

/// The byte just past a definition's elements: its total length in words counts from byte 38, as a cell's does.
pub fn shared_definition_end(b: &[u8], el: &Element) -> usize {
    el.at + 38 + 2 * u16(b, el.at + 36) as usize
}

/// An instance's placement in its definition's frame (dgnCells.ts SharedPlacement): name, matrix and origin.
pub struct Placement {
    pub name: String,
    pub m: Vec<f64>,
    pub o: Vec<f64>,
}

/// sharedPlacement: an instance's name, its matrix (nine numbers in 3D, a 2 by 2 in 2D) and its origin, in UORs.
pub fn shared_placement(b: &[u8], el: &Element, dimension: u32) -> Result<Placement, String> {
    let name = shared_name(b, el);
    let mut origin = [0.0f64; 3];
    for (i, o) in origin.iter_mut().enumerate() {
        *o = views::le32(b, el.at + 148 + 4 * i) as f64;
    }
    if dimension == 3 {
        let m: Vec<f64> = (0..9).map(|i| vax_double(b, el.at + 76 + 8 * i)).collect();
        return Ok(Placement { name, m, o: origin.to_vec() });
    }
    let a = vax_double(b, el.at + 76);
    let bb = vax_double(b, el.at + 84);
    let c = vax_double(b, el.at + 92);
    let d = vax_double(b, el.at + 100);
    Ok(Placement { name, m: vec![a, bb, 0.0, c, d, 0.0, 0.0, 0.0, 1.0], o: vec![origin[0], origin[1], 0.0] })
}

