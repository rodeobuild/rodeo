//! Boolean operations on triangle meshes by BSP trees: @rodeo.build/vwx's csg.ts in Rust, giving the
//! same numbers to the bit. Built for WebAssembly (src/wasm.rs) and, as a Rust library, for the
//! desktop app.

mod js;
pub mod csg;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use csg::{clean_mesh, crease_edges, intersect, outward, subtract, trimmed, union, Mesh, MAX_TRIANGLES};
