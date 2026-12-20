//! rodeo-format: what every Rodeo format crate shares, as @rodeo.build/format is what every format package shares.
//! - `js`: JavaScript's own number and text rules, so a port gives its TypeScript's values exactly
//! - `value`: the values a crate takes from the TypeScript and gives back
//! - `earcut`, `geometry`, `text`, `tree`: earcut 3.0.1 and format/src's geometry.ts, text.ts and tree.ts
//! - `json`: JSON.parse and JSON.stringify as JavaScript does them
//! - `polyclip`, `robust`, `splay`: polygon-clipping 0.15.7, robust-predicates' orient2d and splaytree 3.2.3
//! - `wasm` and `exports!`: the WebAssembly entry points

pub mod earcut;
pub mod geometry;
pub mod js;
pub mod json;
mod num_text;
pub mod polyclip;
pub mod robust;
mod ryu;
mod ryu_table;
pub mod splay;
pub mod text;
pub mod tree;
pub mod value;
pub mod wasm;

pub use value::{Key, Obj, Value};
