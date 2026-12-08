//! The WebAssembly face: plain exports over the module's memory, no bindings generator.
//!
//! The caller asks for room for its numbers (csg_alloc), writes them there as
//! [mesh count, each mesh's length…, each mesh's numbers…], runs one operation (csg_run), reads the
//! result's triangles and edges (csg_out_ptr, csg_out_len), and frees its room (csg_free).

use std::cell::RefCell;

use crate::csg::{self, Mesh};

thread_local! {
    static OUT: RefCell<Mesh> = const { RefCell::new(Mesh { triangles: Vec::new(), edges: Vec::new() }) };
}

/// Room for `len` numbers.
#[no_mangle]
pub extern "C" fn csg_alloc(len: usize) -> *mut f64 {
    let mut v = Vec::<f64>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` and `len` are what csg_alloc gave and was asked for.
#[no_mangle]
pub unsafe extern "C" fn csg_free(p: *mut f64, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len));
}

/// Runs operation `op` (0 subtract: the first mesh less the rest; 1 intersect; 2 union; 3 trim: the
/// first mesh outside the second, or inside it when `flag` is 1; 4 clean, with `max` as the shortest
/// side; 5 outward, with `max` as the weld; 6 crease edges, with `max` as the weld) on the meshes at
/// `p`. `max` is the most triangles (past it the result is null: -1), `cos` Math.cos of the crease
/// angle. 0 when there is a result.
///
/// # Safety
/// `p` holds `len` numbers laid out as the module's comment says.
#[no_mangle]
pub unsafe extern "C" fn csg_run(op: u32, p: *const f64, len: usize, max: f64, cos: f64, flag: u32) -> i32 {
    let all = std::slice::from_raw_parts(p, len);
    let count = all[0] as usize;
    let mut meshes: Vec<&[f64]> = Vec::with_capacity(count);
    let mut at = 1 + count;
    for i in 0..count {
        let n = all[1 + i] as usize;
        meshes.push(&all[at..at + n]);
        at += n;
    }
    let result = match op {
        0 => csg::subtract(meshes[0], &meshes[1..], max, cos),
        1 => csg::intersect(&meshes, max, cos),
        2 => csg::union(&meshes, max, cos),
        3 => csg::trimmed(meshes[0], meshes[1], flag == 1, max, cos),
        4 => Some(Mesh { triangles: csg::clean_mesh(meshes[0], max), edges: Vec::new() }),
        5 => Some(Mesh { triangles: csg::outward(meshes[0], max), edges: Vec::new() }),
        6 => Some(Mesh { triangles: Vec::new(), edges: csg::crease_edges(meshes[0], max, cos) }),
        _ => None,
    };
    OUT.with(|out| {
        let mut out = out.borrow_mut();
        match result {
            Some(m) => {
                *out = m;
                0
            }
            None => {
                *out = Mesh { triangles: Vec::new(), edges: Vec::new() };
                -1
            }
        }
    })
}

/// Where the last result's triangles (0) or edges (1) are.
#[no_mangle]
pub extern "C" fn csg_out_ptr(which: u32) -> *const f64 {
    OUT.with(|out| {
        let out = out.borrow();
        if which == 0 { out.triangles.as_ptr() } else { out.edges.as_ptr() }
    })
}

/// How many numbers the last result's triangles (0) or edges (1) hold.
#[no_mangle]
pub extern "C" fn csg_out_len(which: u32) -> usize {
    OUT.with(|out| {
        let out = out.borrow();
        if which == 0 { out.triangles.len() } else { out.edges.len() }
    })
}
