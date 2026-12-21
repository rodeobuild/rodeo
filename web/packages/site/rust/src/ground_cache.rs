//! The grid of a surface (site_model.rs's Ground), reused from the call before when it is the same surface. A TypeScript
//! caller holds one heightLookup closure for a whole sample or pick run, and the module is called once per sample or
//! place; building the grid on each of those calls cost more than the work it served. The surface is compared bit for
//! bit (so -0 and 0 count as different surfaces, as their heights may be), and a surface with no grid is not kept.

use crate::site_model::Ground;
use rodeo_format::wasm::to_typescript;
use std::cell::RefCell;
use std::rc::Rc;

type Last = (Vec<[f64; 3]>, Vec<usize>, Rc<Ground>);

thread_local! {
    static LAST: RefCell<Option<Last>> = const { RefCell::new(None) };
}

fn same_bits(a: &[[f64; 3]], b: &[[f64; 3]]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (0..3).all(|k| x[k].to_bits() == y[k].to_bits()))
}

/// The grid of this surface: the one built for the last call when it is the same surface, else a new one.
pub(crate) fn cached_ground(points: Vec<[f64; 3]>, triangles: Vec<usize>) -> Result<Rc<Ground>, String> {
    let hit = LAST.with(|cell| match &*cell.borrow() {
        Some((p, t, g)) if *t == triangles && same_bits(p, &points) => Some(g.clone()),
        _ => None,
    });
    if let Some(g) = hit {
        return Ok(g);
    }
    let ground = Rc::new(Ground::new(points.clone(), triangles.clone()).ok_or_else(|| to_typescript("the surface has no grid to look in"))?);
    LAST.with(|cell| *cell.borrow_mut() = Some((points, triangles, ground.clone())));
    Ok(ground)
}
