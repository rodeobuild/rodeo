//! The picture fills of a held drawing (model.ts's pictureFill and pictureImage): the PREVIEW record a negative
//! fill pattern names (the first one under its name index, `recs.find`), read by resources.rs's picture_colour and
//! picture_image. Used by the SVG and PDF writers' gathers (svg_held.rs, pdf_write/gather.rs).

use crate::model_doc::Doc;
use crate::resources::{picture_colour, picture_image, PictureImage};
use std::collections::HashMap;

type R<T> = Result<T, String>;

const PREVIEW: u32 = 119;
/// Rec.nameIndex
const NAME_AT: usize = 0x1a;

/// The first PREVIEW record under each name index, in stream order over every record (model.ts's recs.find: a picture
/// record can sit inside a container, so the roots alone are not enough).
fn records<'d>(doc: &'d Doc) -> &'d HashMap<u32, usize> {
    doc.memo.pictures.get_or_init(|| {
        let mut m = HashMap::new();
        for r in 0..doc.tree.data.len() {
            if doc.tree.ty(r) != PREVIEW {
                continue;
            }
            if let Some(b) = doc.tree.data[r].get(NAME_AT..NAME_AT + 2) {
                m.entry(u16::from_le_bytes([b[0], b[1]]) as u32).or_insert(r);
            }
        }
        m
    })
}

fn record_of(doc: &Doc, index: f64) -> Option<usize> {
    if index.fract() != 0.0 || index < 0.0 || index > u32::MAX as f64 {
        return None;
    }
    records(doc).get(&(index as u32)).copied()
}

/// pictureFill(index): the average colour of the picture record the index names, or None.
pub fn picture_colour_of(doc: &Doc, index: f64) -> R<Option<String>> {
    let Some(r) = record_of(doc, index) else { return Ok(None) };
    let previews: Vec<&[u8]> = doc.tree.children(r).iter().filter(|&&c| doc.tree.ty(c) == PREVIEW).map(|&c| doc.tree.data[c]).collect();
    picture_colour(&previews)
}

/// pictureImage(index): the image of the picture record the index names, or None.
pub fn picture_image_of(doc: &Doc, index: f64) -> R<Option<PictureImage>> {
    let Some(r) = record_of(doc, index) else { return Ok(None) };
    picture_image(doc.tree.data[r])
}
