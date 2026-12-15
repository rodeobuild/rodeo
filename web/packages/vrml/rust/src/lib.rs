//! @rodeo.build/vrml in Rust: the VRML and X3D reader (../src/read.ts) step for step, so it gives the TypeScript's model to
//! the bit, faster. Built to WebAssembly as ../vrml.wasm (`npx tsx scripts/rust.ts build vrml`), where operation 0 reads
//! [bytes, files, name]; as an rlib, `parse_vrml` gives the same model to Rust programs.

pub mod build;
mod flat;
pub mod geo;
pub mod jsx;
pub mod matrix;
pub mod scene;
pub mod tokens;
pub mod walk;

use rodeo_format::Value;
use std::sync::atomic::{AtomicUsize, Ordering};

use build::Build;
use scene::{read_scene, Budget, Files};

/// Faces the walk keeps at most (read.ts's FACE_LIMIT).
pub const FACE_LIMIT: usize = 3_000_000;
/// How many nodes deep the walk goes before it stops.
pub const MAX_DEPTH: usize = 200;
/// Segments round a Sphere, Cylinder or Cone.
pub const SEGMENTS: usize = 24;
/// Rings from pole to pole on a Sphere.
pub const RINGS: usize = 12;
/// Lines and points the walk keeps at most.
pub const LINE_LIMIT: usize = 500_000;
pub const POINT_LIMIT: usize = 1_000_000;
/// How many files deep an Inline or an EXTERNPROTO may take the reader, and how deep a PROTO may call itself.
pub const MAX_FILE_DEPTH: usize = 8;
pub const MAX_PROTO_DEPTH: usize = 16;
/// How many recursive reads may be open at once (see Level): past this the module traps and the TypeScript reads the file.
/// Measured with the wasm stack at its 1 MB default: the classic reader, a PROTO's body and the parse of an Inline overflow
/// at about 1,536 levels, the XML reader at about 3,072, and the walk through eight Inlines of 200 levels each passes. A third
/// of the lowest is the limit, so a file a few hundred deep is read by the module and anything deeper by the TypeScript.
pub const NEST_SAFE: usize = 512;

static DEPTH: AtomicUsize = AtomicUsize::new(0);

/// One open recursive read (a classic or XML node, a PROTO instance, a walk's node or an Inline's scene): counted while it
/// lives. Past NEST_SAFE the module panics, and panic = "abort" makes that a trap, which @rodeo.build/format's wasm.ts reads as
/// "no module": the TypeScript reads the file, with no such limit, as it always has.
pub struct Level;

impl Level {
    pub fn enter() -> Level {
        let d = DEPTH.fetch_add(1, Ordering::Relaxed) + 1;
        if d > NEST_SAFE {
            panic!("nested deeper than the module reads: the TypeScript reads the file");
        }
        Level
    }
}

impl Drop for Level {
    fn drop(&mut self) {
        DEPTH.fetch_sub(1, Ordering::Relaxed);
    }
}
/// The most tokens PROTO instances may read in all, and the bytes of Inline and EXTERNPROTO files, for one parse.
pub const EXPAND_LIMIT: usize = 50_000_000;
pub const READ_LIMIT: usize = 256 * 1024 * 1024;
/// The most nodes the walk may visit in all.
pub const VISIT_LIMIT: usize = 50_000_000;
/// The most grid points an Extrusion may have.
pub const EXTRUSION_LIMIT: usize = 2_000_000;
/// The interface kinds that carry a value (read.ts's FIELD_KINDS).
pub const FIELD_KINDS_LIST: [&str; 4] = ["field", "exposedField", "inputOutput", "initializeOnly"];

/// The picked files as a Map gives them, by base name.
fn files_of(v: &Value) -> Files<'_> {
    Files {
        map: v.entries().into_iter().filter_map(|(k, f)| Some((k.as_str()?, f.as_bytes()?))).collect(),
    }
}

/// A VRML or X3D file's meshes, lines and points (read.ts's parseVrml): its scene walked through the transforms above each Shape,
/// with the files beside it read for its Inlines, EXTERNPROTOs and textures. `name` is the scene's own file name, so that an
/// Inline that loops back to it is seen. An Err says why a file is refused.
pub fn parse_vrml(bytes: &[u8], files: Option<&Files<'_>>, name: &str) -> Result<Value, String> {
    // a trap from an earlier call leaves the count where it was: each parse starts from none
    DEPTH.store(0, Ordering::Relaxed);
    let budget = Budget::new();
    let sc = read_scene(bytes, files, 0, &budget)?;
    let mut build = Build::new(sc.mm, files, name, &budget);
    for w in &sc.early {
        build.warn(w.clone());
    }
    if sc.version == scene::Version::V1 {
        let mut state = walk::V1State::new(matrix::i4());
        for n in &sc.top {
            walk::walk1(&mut build, n, &mut state, 0);
        }
    } else {
        for n in &sc.top {
            walk::walk(&mut build, Some(n), &matrix::i4(), "Shape", 0);
        }
    }
    if build.parts.is_empty() && build.lines.is_empty() && build.loci.is_empty() {
        return Err("no meshes, lines or points in this VRML or X3D file".to_string());
    }
    Ok(build.finish())
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, files, name].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let files = files_of(input.at(1));
            parse_vrml(input.at(0).as_bytes().unwrap_or(&[]), Some(&files), input.at(2).as_str().unwrap_or(""))
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
