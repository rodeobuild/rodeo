//! The drawing's resources as model3d.ts's walkResources takes them (slice 9e of the vwx port), for a held drawing: the
//! hatches and gradients a fill can show (fills), the textures with an image (textures: its size, its pixels, whether it
//! has a transparency mask) and each texture's colour and opacity shader (shades). resources.ts's readResources makes the
//! whole ResourceInfo list, sorted by localeCompare; the walk reads only these three maps, so this reads what they need
//! from the same records, in record order, with the same values to the bit.
//!
//! Each resource's preview sizes and its kind's reader are read as readResources reads them, so a file that makes the
//! TypeScript throw throws here too. Where a map would depend on readResources' sort (two resources of one kind under one
//! name index, which Map.set keeps the later of) and for a tile (whose reader is not ported), the read hands the drawing
//! to the TypeScript (to_typescript).
//!
//! Probe operation (lib.rs sends 940 to 999 to model3d_build, which sends 961 here):
//!  961  walkResources(id) -> { fills, textures, shades }
//!        fills:    [index, hatchBackground | null, gradientColours | null][]   (in record order)
//!        textures: [index, imageSize, [width, height] | null, hasMask][]
//!        shades:   [index, colour | null, opacity | null][]

use std::collections::{HashMap, VecDeque};

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::attrs::read_attrs;
use crate::geometry::decode_shape;
use crate::model_doc::{with_doc, Doc};
use crate::model_tree::Tree;
use crate::params::{read_values, record_format, FormatDef, Kind, RecordField, RecVal};
use crate::resources::{embedded_image, image_pixels, preview_size, read_gradient, read_hatch, read_text_style};

type R<T> = Result<T, String>;

/// The record types of RESOURCE_TYPES (resources.ts) that readResources gives a kind.
const RESOURCE_TYPES: [u32; 15] = [16, 18, 19, 47, 66, 96, 97, 102, 106, 107, 108, 109, 115, 120, 127];
const HATCH: u32 = 66;
const TILE: u32 = 108;
const TEXT_STYLE: u32 = 109;
const GRADIENT: u32 = 120;
const TEXTURE: u32 = 97;
/// PREVIEW (119): a resource's picture; SHADER_IMAGE (93): an image shader holding its picture.
const PREVIEW: u32 = 119;
const SHADER_IMAGE: u32 = 93;
/// RECORD (48): a texture's shader record, whose format's name index is at RECORD_FORMAT (0x50)
const RECORD: u32 = 48;
const RECORD_FORMAT: usize = 0x50;
/// TEXTURE_SIZE (0x5a): the texture's size in inches (f64)
const TEXTURE_SIZE: usize = 0x5a;
const MM_PER_INCH: f64 = 25.4;
/// The shader families read: colour (1) and transparency (3); their layouts (the field types of a Plain colour, an
/// image colour, a Plain transparency and a Glass one, textureShaders.ts)
const FAMILY_COLOR: f64 = 1.0;
const FAMILY_TRANSPARENCY: f64 = 3.0;
const PLAIN_COLOR_LAYOUT: [u32; 7] = [1, 1, 1, 1, 1, 1, 3];
const IMAGE_COLOR_LAYOUT: [u32; 9] = [1, 1, 1, 1, 1, 1, 1, 1, 2];
const PLAIN_TRANSPARENCY_LAYOUT: [u32; 4] = [1, 1, 1, 3];
pub(crate) const GLASS_TRANSPARENCY_LAYOUT: [u32; 13] = [1, 1, 1, 3, 3, 1, 1, 1, 3, 1, 1, 1, 7];
/// CLEAREST_GLASS (textureShaders.ts): how solid the clearest glass shows.
const CLEAREST_GLASS: f64 = 0.05;

/// A fill a face can show by its pattern: a hatch (its background colour index) or a gradient (its stops' colours).
#[derive(Clone, Debug, PartialEq)]
pub enum Fill {
    Hatch(u16),
    Gradient(Vec<String>),
    /// a tile: it draws over the fill background, which is all the walk reads of it
    Tile,
}

/// A texture with an image: its size (0 when none), its pixels (None unless both sides are above 0) and whether it has a
/// transparency mask.
#[derive(Clone, Debug, PartialEq)]
pub struct Texture {
    pub image_size: f64,
    pub pixels: Option<(u32, u32)>,
    pub mask: bool,
}

/// A texture's shade: its colour (a Plain colour shader's rgb, with no image) and its opacity (a Plain transparency's
/// percent over 100).
#[derive(Clone, Debug, PartialEq)]
pub struct Shade {
    pub color: Option<String>,
    pub opacity: Option<f64>,
}

/// walkResources' three maps, keyed by a resource's name index, each in record order (the keys are unique).
pub struct WalkRes {
    pub fills: Vec<(u32, Fill)>,
    pub textures: Vec<(u32, Texture)>,
    pub shades: Vec<(u32, Shade)>,
}

/// rgbAt(values, at): #rrggbb from three channels (0 to 255, or 0 to 65535 when any is above 255); None when a channel
/// is not a finite number.
pub(crate) fn rgb_at(values: &[RecordField], at: usize) -> Option<String> {
    let mut channels = [0.0f64; 3];
    for (k, c) in channels.iter_mut().enumerate() {
        match values.get(at + k).map(|f| &f.value) {
            Some(RecVal::Num(n)) if n.is_finite() => *c = *n,
            _ => return None,
        }
    }
    let scale = if channels.iter().all(|&v| v <= 255.0) { 1.0 } else { 1.0 / 257.0 };
    let mut out = String::from("#");
    for v in channels {
        let x = js::max(0.0, js::min(255.0, js::round(v * scale)));
        out.push_str(&format!("{:02x}", x as u32));
    }
    Some(out)
}

/// The colour and opacity of a texture's shaders as textureShaders gives them: the first record of each family decides it.
/// `has_image`: a texture with an image shows no Plain colour.
fn shades_of(tree: &Tree, i: usize, formats: &HashMap<u32, FormatDef>, has_image: bool) -> R<(Option<String>, Option<f64>)> {
    let mut seen: Vec<f64> = Vec::new();
    let mut color: Option<String> = None;
    let mut opacity: Option<f64> = None;
    for &c in tree.children(i) {
        let d = tree.data[c];
        if tree.ty(c) != RECORD || d.len() < RECORD_FORMAT + 2 {
            continue;
        }
        let Some(fmt) = formats.get(&(record_format(d)? as u32)) else { continue };
        // readShaderRecord: the first three fields are integers, and the record reads through the format
        if fmt.fields.len() < 3 || fmt.fields[..3].iter().any(|f| f.kind != Some(Kind::Integer)) {
            continue;
        }
        let Some(values) = read_values(d, fmt)? else { continue };
        let mut first = [0.0f64; 3];
        for (k, slot) in first.iter_mut().enumerate() {
            match values.get(k).map(|f| &f.value) {
                Some(RecVal::Num(n)) => *slot = *n,
                _ => return Err(to_typescript("a shader's integer field that is not a number")),
            }
        }
        let [family, prototype, _version] = first;
        if seen.contains(&family) {
            continue;
        }
        seen.push(family);
        let layout: Vec<u32> = fmt.fields.iter().map(|f| f.ty).collect();
        if family == FAMILY_COLOR && prototype == 40.0 && layout == PLAIN_COLOR_LAYOUT {
            color = rgb_at(&values, 3).filter(|_| !has_image);
        }
        if family == FAMILY_TRANSPARENCY && prototype == 10.0 && layout == PLAIN_TRANSPARENCY_LAYOUT {
            if let Some(RecVal::Num(o)) = values.get(3).map(|f| &f.value) {
                if o.is_finite() {
                    // the percent is opacity * 100; the walk reads it back as percent / 100
                    opacity = Some((o * 100.0) / 100.0);
                }
            }
        }
        let absorbs = !matches!(values.get(12).map(|f| &f.value), Some(RecVal::Num(n)) if *n == 0.0);
        if family == FAMILY_TRANSPARENCY && prototype == 13.0 && layout == GLASS_TRANSPARENCY_LAYOUT && !absorbs {
            if let Some(RecVal::Num(o)) = values.get(3).map(|f| &f.value) {
                if o.is_finite() {
                    // the same through textureShaders' percent: 100 less what the glass lets through
                    opacity = Some(js::max(CLEAREST_GLASS, (100.0 - o * 100.0) / 100.0));
                }
            }
        }
    }
    Ok((color, opacity))
}

/// textureImages(r): the first image and the first transparency mask among a texture's picture shaders, in the breadth-first
/// order of the TypeScript's queue. Each is (mime, bytes).
pub(crate) type Picture<'a> = (&'static str, &'a [u8]);
/// A picture found in a PREVIEW record: its mime type, the record's stream index, and the picture's bytes (a view into it).
pub(crate) type Found<'a> = (&'static str, usize, &'a [u8]);

pub(crate) fn images_of<'a>(tree: &Tree<'a, '_>, i: usize, names: &crate::fast_map::FxHashMap<u32, String>) -> R<(Option<Picture<'a>>, Option<Picture<'a>>)> {
    let (image, mask) = images_at(tree, i, names)?;
    Ok((image.map(|(mime, _, bytes)| (mime, bytes)), mask.map(|(mime, _, bytes)| (mime, bytes))))
}

/// images_of with the record each picture is read from (the answer names it; the TypeScript reads the bytes from there).
pub(crate) fn images_at<'a>(tree: &Tree<'a, '_>, i: usize, names: &crate::fast_map::FxHashMap<u32, String>) -> R<(Option<Found<'a>>, Option<Found<'a>>)> {
    let mut queue: VecDeque<(usize, String)> = tree.children(i).iter().map(|&c| (c, String::new())).collect();
    let mut image: Option<Found<'a>> = None;
    let mut mask: Option<Found<'a>> = None;
    while let Some((c, shader)) = queue.pop_front() {
        let d = tree.data[c];
        let name = if tree.ty(c) == RECORD && d.len() >= RECORD_FORMAT + 2 {
            let idx = u16::from_le_bytes([d[RECORD_FORMAT], d[RECORD_FORMAT + 1]]) as u32;
            names.get(&idx).cloned().unwrap_or_default()
        } else {
            shader
        };
        if tree.ty(c) == SHADER_IMAGE {
            let lower = name.to_ascii_lowercase();
            let transparency = lower.contains("transparen");
            // a bump or reflectivity shader's image is a height or gloss map, not the picture
            let map = lower.contains("bump") || lower.contains("reflectivity");
            for &g in tree.children(c) {
                let taken = if transparency { mask.is_some() } else { map || image.is_some() };
                if tree.ty(g) != PREVIEW || taken {
                    continue;
                }
                if let Some((mime, bytes)) = embedded_image(tree.data[g])? {
                    if transparency {
                        mask = Some((mime, g, bytes));
                    } else {
                        image = Some((mime, g, bytes));
                    }
                }
            }
        }
        if tree.ty(c) != PREVIEW {
            for &g in tree.children(c) {
                queue.push_back((g, name.clone()));
            }
        }
    }
    Ok((image, mask))
}

/// The kind ranks of the resources' sort (resources.ts's localeCompare on kind: gradient, hatch, tile).
const RANK_GRADIENT: u8 = 0;
const RANK_HATCH: u8 = 1;
const RANK_TILE: u8 = 2;
/// tileFill's shape group (type 11), and the tile's repeat vectors (TILE_U, TILE_V in resources.ts).
const TILE_GROUP: u32 = 11;
const TILE_U: usize = 0x5a;
const TILE_V: usize = 0x6a;
/// A folder record (type 92): a resource's folder is the names of the folders above it.
const FOLDER: u32 = 92;

/// A candidate for one of walkResources' maps: its name index, its kind's rank, its folder (the second key of
/// readResources' sort) and its value.
struct Cand<T> {
    index: u32,
    rank: u8,
    folder: String,
    value: T,
}

/// folderOf(r, names): the names of the folder records above a resource, from the top down, the empty ones left out,
/// joined by "/".
pub(crate) fn folder_of(tree: &Tree, i: usize, names: &crate::fast_map::FxHashMap<u32, String>) -> String {
    let mut parts: Vec<&str> = Vec::new();
    let mut p = tree.parent_of(i);
    while let Some(q) = p {
        if tree.ty(q) == FOLDER {
            let d = tree.data[q];
            let idx = u16::from_le_bytes([d[0x1a], d[0x1b]]) as u32;
            parts.insert(0, names.get(&idx).map(String::as_str).unwrap_or(""));
        }
        p = tree.parent_of(q);
    }
    parts.retain(|s| !s.is_empty());
    parts.join("/")
}

/// tileFill(r) is not null: the tile's repeat (its two vectors) is finite and not flat, and its groups hold at least one
/// shape the walk can read (a shape with a weightless pen, a preview, a text or an image are left out). Every shape is
/// read as readResources reads it, so a reader that would throw throws here too.
pub(crate) fn tile_present(tree: &Tree, i: usize) -> R<bool> {
    let d = tree.data[i];
    if d.len() < TILE_V + 16 {
        return Ok(false);
    }
    let f = |at: usize| -> f64 { f64::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3], d[at + 4], d[at + 5], d[at + 6], d[at + 7]]) };
    let (ux, uy) = (f(TILE_U + 8), f(TILE_U));
    let (vx, vy) = (f(TILE_V + 8), f(TILE_V));
    if ![ux, uy, vx, vy].iter().all(|v| v.is_finite()) || (ux * vy - uy * vx).abs() < 1e-6 {
        return Ok(false);
    }
    // the TypeScript's stack: the tile's group children, popped last first; a group pushes its children in order
    let mut stack: Vec<usize> = tree.children(i).iter().copied().filter(|&c| tree.ty(c) == TILE_GROUP).collect();
    let mut shapes = 0usize;
    while let Some(c) = stack.pop() {
        if tree.ty(c) == TILE_GROUP {
            stack.extend(tree.children(c).iter().copied());
        } else if tree.ty(c) != PREVIEW && read_attrs(tree.data[c])?.map_or(true, |a| a.line_weight != 0.0) {
            // decodeShape reads the record, its children, and its holders (the parent and the parent's parent)
            let rec = tree.geo(c, 1, 2);
            if let Some(s) = decode_shape(&rec)? {
                if s.kind != "text" && s.kind != "image" {
                    shapes += 1;
                }
            }
        }
    }
    Ok(shapes > 0)
}

/// Each map's value for a name index: the candidate the resources' sort puts last (kind, then folder, then record order,
/// as a stable sort keeps it). Two of one kind under one index in different folders need the folders' localeCompare,
/// which is not ported: the TypeScript reads such a drawing.
fn winners<T>(cands: Vec<Cand<T>>) -> R<Vec<(u32, T)>> {
    let mut slot_of: HashMap<u32, usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for (n, c) in cands.iter().enumerate() {
        let g = match slot_of.get(&c.index) {
            Some(&g) => g,
            None => {
                groups.push(Vec::new());
                slot_of.insert(c.index, groups.len() - 1);
                groups.len() - 1
            }
        };
        groups[g].push(n);
    }
    let mut picked: Vec<usize> = Vec::with_capacity(groups.len());
    for g in &groups {
        let top = g.iter().map(|&n| cands[n].rank).max().unwrap_or(0);
        let tops: Vec<usize> = g.iter().copied().filter(|&n| cands[n].rank == top).collect();
        let Some(&first) = tops.first() else { continue };
        if tops.iter().any(|&n| cands[n].folder != cands[first].folder) {
            return Err(to_typescript("two resources of one kind under one name index in different folders"));
        }
        if let Some(&last) = tops.last() {
            picked.push(last);
        }
    }
    let mut slots: Vec<Option<Cand<T>>> = cands.into_iter().map(Some).collect();
    Ok(picked.into_iter().filter_map(|n| slots[n].take().map(|c| (c.index, c.value))).collect())
}

/// walkResources (model3d.ts): the maps the walk reads, from the held drawing's records in record order. Each map has one
/// value per name index (the one the TypeScript's Map.set leaves, see winners).
pub fn walk_resources(doc: &Doc) -> R<WalkRes> {
    let tree = &doc.tree;
    let formats = doc.formats.as_ref().map_err(|e| e.clone())?;
    let mut fills: Vec<Cand<Fill>> = Vec::new();
    let mut textures: Vec<Cand<Texture>> = Vec::new();
    let mut shades: Vec<Cand<Shade>> = Vec::new();
    for i in 0..tree.data.len() {
        let kind = tree.ty(i);
        if !RESOURCE_TYPES.contains(&kind) {
            continue;
        }
        let d = tree.data[i];
        let index = u16::from_le_bytes([d[0x1a], d[0x1b]]) as u32;
        if index == 0 {
            continue;
        }
        let Some(name) = doc.name_of.get(&index) else { continue };
        if name.is_empty() {
            continue;
        }
        // readResources' preview sizes, for every kind
        for &c in tree.children(i) {
            if tree.ty(c) == PREVIEW {
                preview_size(tree.data[c])?;
            }
        }
        match kind {
            HATCH => {
                if let Some(h) = read_hatch(d)? {
                    let folder = folder_of(tree, i, &doc.name_of);
                    fills.push(Cand { index, rank: RANK_HATCH, folder, value: Fill::Hatch(h.background) });
                }
            }
            GRADIENT => {
                if let Some(stops) = read_gradient(d)? {
                    let folder = folder_of(tree, i, &doc.name_of);
                    let colours = stops.into_iter().map(|s| s.color).collect();
                    fills.push(Cand { index, rank: RANK_GRADIENT, folder, value: Fill::Gradient(colours) });
                }
            }
            TEXTURE => {
                let (image, mask) = images_of(tree, i, &doc.name_of)?;
                let (color, opacity) = shades_of(tree, i, formats, image.is_some())?;
                let folder = folder_of(tree, i, &doc.name_of);
                if color.is_some() || opacity.is_some() {
                    shades.push(Cand { index, rank: 0, folder: folder.clone(), value: Shade { color, opacity } });
                }
                if let Some((mime, bytes)) = image {
                    let pixels = image_pixels(bytes, mime).filter(|&(w, h)| w > 0 && h > 0);
                    let size = if d.len() >= TEXTURE_SIZE + 8 {
                        let s = f64::from_le_bytes(d[TEXTURE_SIZE..TEXTURE_SIZE + 8].try_into().map_err(|_| "size")?);
                        if s.is_finite() && s > 0.0 {
                            s * MM_PER_INCH
                        } else {
                            0.0
                        }
                    } else {
                        0.0
                    };
                    textures.push(Cand { index, rank: 0, folder, value: Texture { image_size: size, pixels, mask: mask.is_some() } });
                }
            }
            TEXT_STYLE => {
                // readTextStyle can throw where the TypeScript's does; the style itself is not in these maps
                read_text_style(d)?;
            }
            TILE => {
                if tile_present(tree, i)? {
                    let folder = folder_of(tree, i, &doc.name_of);
                    fills.push(Cand { index, rank: RANK_TILE, folder, value: Fill::Tile });
                }
            }
            _ => {}
        }
    }
    Ok(WalkRes { fills: winners(fills)?, textures: winners(textures)?, shades: winners(shades)? })
}

/// The probe 961 (walkResources of the held drawing `id`).
pub fn call(op: u32, input: &Value) -> R<Value> {
    if op != 961 {
        return Err(format!("no resources operation {op}"));
    }
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    with_doc(id, |doc| {
        let w = walk_resources(doc)?;
        let fills = w
            .fills
            .iter()
            .map(|(k, f)| match f {
                Fill::Hatch(b) => Value::Arr(vec![Value::Num(*k as f64), Value::Num(*b as f64), Value::Null]),
                Fill::Gradient(cs) => Value::Arr(vec![Value::Num(*k as f64), Value::Null, Value::Arr(cs.iter().map(|c| Value::Str(c.clone())).collect())]),
                Fill::Tile => Value::Arr(vec![Value::Num(*k as f64), Value::Null, Value::Null]),
            })
            .collect();
        let textures = w
            .textures
            .iter()
            .map(|(k, t)| {
                let px = match t.pixels {
                    Some((x, y)) => Value::Nums(vec![x as f64, y as f64]),
                    None => Value::Null,
                };
                Value::Arr(vec![Value::Num(*k as f64), Value::Num(t.image_size), px, Value::Bool(t.mask)])
            })
            .collect();
        let shades = w
            .shades
            .iter()
            .map(|(k, s)| {
                Value::Arr(vec![
                    Value::Num(*k as f64),
                    s.color.clone().map(Value::Str).unwrap_or(Value::Null),
                    s.opacity.map(Value::Num).unwrap_or(Value::Null),
                ])
            })
            .collect();
        Ok(Obj::new().set("fills", Value::Arr(fills)).set("textures", Value::Arr(textures)).set("shades", Value::Arr(shades)).into())
    })
}
