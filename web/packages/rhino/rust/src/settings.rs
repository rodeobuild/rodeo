//! rhinoSettings.ts in Rust: the settings records (grid defaults, construction planes, page settings, viewport locks,
//! font records). Each returns Ok(None) where the TypeScript returns null (a version it does not read) and Err where it
//! throws (a read past the chunk's body); the caller's `guarded` turns both into null, as the TypeScript does.

use crate::walk::{text, Rd, R};
use rodeo_format::{Obj, Value};

/// A chunk version byte's major and minor: openNURBS' Write3dmChunkVersion packs them into one byte.
pub fn version_byte(r: &mut Rd) -> R<(u32, u32)> {
    let v = r.u8()? as u32;
    Ok((v >> 4, v & 15))
}

/// The document's grid defaults (ON_3dmConstructionPlaneGridDefaults, version 1.0).
pub fn grid_defaults(r: &mut Rd) -> R<Option<Value>> {
    let (major, _) = version_byte(r)?;
    if major != 1 {
        return Ok(None);
    }
    let spacing = r.f64()?;
    let snap = r.f64()?;
    let line_count = r.i32()?;
    let thick = r.i32()?;
    let show_grid = r.i32()? != 0;
    let show_axes = r.i32()? != 0;
    let show_world = r.i32()? != 0;
    Ok(Some(
        Obj::new()
            .set("spacing", spacing)
            .set("snapSpacing", snap)
            .set("lineCount", line_count)
            .set("thickFrequency", thick)
            .set("showGrid", show_grid)
            .set("showGridAxes", show_axes)
            .set("showWorldAxes", show_world)
            .into(),
    ))
}

/// A view's construction plane and grid (ON_3dmConstructionPlane, version 1.x).
pub fn construction_plane(r: &mut Rd) -> R<Option<Value>> {
    let (major, minor) = version_byte(r)?;
    if major != 1 {
        return Ok(None);
    }
    let origin = r.v3()?;
    let x_axis = r.v3()?;
    let y_axis = r.v3()?;
    let z_axis = r.v3()?;
    for _ in 0..4 {
        r.f64()?; // the plane equation, which follows from the frame
    }
    let spacing = r.f64()?;
    let snap = r.f64()?;
    let line_count = r.i32()?;
    let thick = r.i32()?;
    let grid = Obj::new()
        .set("spacing", spacing)
        .set("snapSpacing", snap)
        .set("lineCount", line_count)
        .set("thickFrequency", thick);
    let name = r.wide_text()?;
    let depth = if minor >= 1 { r.bool()? } else { false };
    Ok(Some(
        Obj::new()
            .set("origin", Value::Nums(origin.to_vec()))
            .set("xAxis", Value::Nums(x_axis.to_vec()))
            .set("yAxis", Value::Nums(y_axis.to_vec()))
            .set("zAxis", Value::Nums(z_axis.to_vec()))
            .set("grid", grid)
            .set("name", name)
            .set("depthBuffered", depth)
            .into(),
    ))
}

/// A layout's page settings (ON_3dmPageSettings, version 1.0): the page number, and the object (paper, margins and
/// printer), which is returned with its number.
pub fn page_settings(r: &mut Rd) -> R<Option<(f64, Value)>> {
    let major = r.i32()?;
    r.i32()?; // the minor version, 0 in every file seen
    if major != 1 {
        return Ok(None);
    }
    let number = r.i32()?;
    let width = r.f64()?;
    let height = r.f64()?;
    let left = r.f64()?;
    let right = r.f64()?;
    let top = r.f64()?;
    let bottom = r.f64()?;
    let printer = r.wide_text()?;
    let margins = Obj::new().set("left", left).set("right", right).set("top", top).set("bottom", bottom);
    let v = Obj::new()
        .set("number", number)
        .set("width", width)
        .set("height", height)
        .set("margins", margins)
        .set("printerName", printer)
        .into();
    Ok(Some((number as f64, v)))
}

/// The five flags of ON_Viewport version 1.2: up, direction and location locks, then the two symmetries.
pub fn viewport_locks(r: &mut Rd) -> R<Value> {
    let up = r.bool()?;
    let direction = r.bool()?;
    let location = r.bool()?;
    let left_right = r.bool()?;
    let top_bottom = r.bool()?;
    Ok(Obj::new()
        .set("cameraUp", up)
        .set("cameraDirection", direction)
        .set("cameraLocation", location)
        .set("frustumLeftRight", left_right)
        .set("frustumTopBottom", top_bottom)
        .into())
}

/// One record of the font table before archive 60 (ON_Font::WriteV5, version 1.2 and later).
pub fn font_record(r: &mut Rd) -> R<Option<Value>> {
    let (major, minor) = version_byte(r)?;
    if major != 1 || minor < 2 {
        return Ok(None);
    }
    let index = r.i32()?;
    let description = r.wide_text()?;
    let mut face: Vec<u16> = Vec::new();
    for _ in 0..64 {
        // r.u8() | (r.u8() << 8): the low byte first
        let lo = r.u8()? as u16;
        let hi = r.u8()? as u16;
        let c = lo | (hi << 8);
        if c != 0 && face.len() < 64 {
            face.push(c);
        }
    }
    let weight = r.i32()?;
    let italic = r.i32()? != 0;
    let line_feed = r.f64()?;
    let id = r.uuid()?;
    Ok(Some(
        Obj::new()
            .set("index", index)
            .set("description", description)
            .set("faceName", text(&face))
            .set("weight", weight)
            .set("italic", italic)
            .set("lineFeedRatio", line_feed)
            .set("id", id)
            .into(),
    ))
}
