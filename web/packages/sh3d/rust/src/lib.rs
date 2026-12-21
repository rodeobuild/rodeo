//! @rodeo.build/sh3d in Rust: the Sweet Home 3D reader (../src/read.ts) step for step, so it gives the TypeScript's parts
//! exactly, faster. Built to WebAssembly as ../sh3d.wasm (`npx tsx scripts/rust.ts build sh3d`), where operation 0 reads
//! [bytes, name, limit] (readSh3d), operation 1 reads the same and gives the cuts (sh3dCuts), operation 2 turns the corners of a model (y_up.rs); `limit` is csgLimit(), the
//! most triangles the booleans take. As an rlib, `read_sh3d` and `sh3d_cuts` give the same answers to Rust programs.

pub mod cut;
pub mod flat;
pub mod home;
pub mod jsx;
pub mod model;
pub mod outline;
pub mod y_up;

use cut::Csg;
use rodeo_format::{js, Value};

/// The crease angle's cosine, as csg.ts's subtractMeshes is given it: Math.cos((20 * Math.PI) / 180).
fn crease_cos() -> f64 {
    js::cos((20.0 * std::f64::consts::PI) / 180.0)
}

/// The inputs of an operation: the file's bytes, its name (a string with a lone surrogate is handed to the TypeScript), and
/// csgLimit().
fn inputs(input: &Value) -> Result<(&[u8], String, f64), String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let name = match input.at(1) {
        Value::Str16(_) => return Err(rodeo_format::wasm::to_typescript("a file name with an unpaired surrogate")),
        v => v.as_str().unwrap_or("").to_string(),
    };
    let limit = input.at(2).as_f64().unwrap_or(f64::INFINITY);
    Ok((bytes, name, limit))
}

/// readSh3d(bytes, name): the home's MeshFile.
pub fn read_sh3d(bytes: &[u8], name: &str, limit: f64) -> Result<Value, String> {
    let csg = Csg { max: limit, cos: crease_cos() };
    home::read_home(bytes, name, csg).map(|r| r.file)
}

/// sh3dCuts(bytes, name): what the doors and windows cut.
pub fn sh3d_cuts(bytes: &[u8], name: &str, limit: f64) -> Result<Value, String> {
    let csg = Csg { max: limit, cos: crease_cos() };
    home::read_home(bytes, name, csg).map(|r| r.cuts)
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 readSh3d([bytes, name, limit]), 1 sh3dCuts([bytes, name, limit]),
/// 2 the turn of a model's corners ([xyz, starts], y_up.rs; routed without a size gate once it wins, see RUST-COVERAGE.md),
/// 3 unfoldTree of a model's tree (format's tree.rs, the tree as read.ts gives it), 4 treeFaces of a tree, 5 treeLines of a tree
/// (format's tree.rs; the editor's meshImport.ts and convert/place.ts count a tree's faces and lines with them).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    if op == 2 {
        return y_up::turn_corners(input);
    }
    // operation 3: unfoldTree of a model's tree (format's tree.rs, the parts of the tree without its symbols)
    if op == 3 {
        return Ok(rodeo_format::tree::unfold_tree(&input));
    }
    if op == 4 {
        return Ok(Value::from(rodeo_format::tree::tree_faces(&input)));
    }
    if op == 5 {
        return Ok(rodeo_format::tree::tree_lines(&input));
    }
    let (bytes, name, limit) = inputs(&input)?;
    match op {
        0 => read_sh3d(bytes, &name, limit),
        1 => sh3d_cuts(bytes, &name, limit),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
