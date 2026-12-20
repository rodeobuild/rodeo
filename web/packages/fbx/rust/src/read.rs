//! read.ts's parseFbx: the records of the file (records.rs), then its meshes (scene.rs).

use crate::records::fbx_records;
use crate::scene::meshes_of;
use rodeo_format::Value;

/// Reads an FBX file, binary or ASCII, into its meshes, as parseFbx does.
pub fn parse_fbx(bytes: &[u8]) -> Result<Value, String> {
    let top = fbx_records(bytes)?;
    Ok(meshes_of(&top))
}
