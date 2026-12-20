//! @rodeo.build/3dtiles in Rust: the OGC 3D Tiles reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshFile exactly, faster. Built to WebAssembly as ../3dtiles.wasm (`npx tsx scripts/rust.ts build 3dtiles`), where
//! operation 0 reads [bytes, name, files] (readTiles3d) and operation 1 reads [bytes, name] (readTiles3dZip); as an rlib,
//! `read_tiles3d` and `read_tiles3d_zip` give the same values to Rust programs, and the placement helpers below are the
//! ones i3s uses.

pub mod geo;
pub mod jsx;
pub mod read;

pub use geo::{apply_point, ecef_of, enu_matrix, geodetic_of, Mat};
pub use read::{call, read_tiles3d, read_tiles3d_zip, Files, Point};

rodeo_format::exports!(call);
