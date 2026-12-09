//! rodeo-format: what every Rodeo format crate shares, as @rodeo.build/format is what every format package shares.
//! - `js`: JavaScript's own number and text rules, so a port gives its TypeScript's values exactly
//! - `value`: the values a crate takes from the TypeScript and gives back
//! - `earcut`, `geometry`, `text`: earcut 3.0.1 and format/src's geometry.ts and text.ts
//! - `wasm` and `exports!`: the WebAssembly entry points

pub mod earcut;
pub mod geometry;
pub mod js;
pub mod text;
pub mod tree;
pub mod value;
pub mod wasm;

pub use value::{Obj, Value};
