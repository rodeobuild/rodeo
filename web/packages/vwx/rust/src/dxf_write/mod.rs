//! The DXF writer, in the vwx crate so that the module holding a drawing can write it without the drawing crossing into
//! another module (dxf_held.rs). Moved from dxf/rust/src (write_*.rs) unchanged apart from paths: dxf.wasm's operations
//! 100 to 149 (dxf/rust) call these as before.

pub mod jsx;
pub mod tables;
pub mod write_dims;
pub mod write_entities;
pub mod write_file;
pub mod write_flat;
pub mod write_gather;
pub mod write_geom;
pub mod write_model;
pub mod write_text;
