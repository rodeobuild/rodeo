//! The page the readers draw, as read.ts's objects: points, colours, figures, paths, texts and pictures, with their fields
//! in the order read.ts sets them (lib.rs gives them to JavaScript in that order).

/// A point (x, y), in page points or in logical units where a record gives them.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

/// A colour, each channel 0 to 1 (PdfColor).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Col {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

/// A figure: its points, and whether it is closed (PdfSubpath).
#[derive(Clone, Debug)]
pub struct Sub {
    pub points: Vec<P>,
    pub closed: bool,
}

/// A path (PdfPath): its figures, its stroke and fill colours (null for none), and its line style.
#[derive(Clone, Debug)]
pub struct PdfPath {
    pub subpaths: Vec<Sub>,
    pub stroke: Option<Col>,
    pub fill: Option<Col>,
    pub width: f64,
    pub dashes: Vec<f64>,
    pub cap: f64,
    pub join: f64,
    pub miter: f64,
}

/// A text (EmfText): its start, angle, size, characters (UTF-16 units, as JavaScript holds them), colour, face and style.
#[derive(Clone, Debug)]
pub struct Text {
    pub at: P,
    pub angle: f64,
    pub size: f64,
    pub text: Vec<u16>,
    pub color: Col,
    pub face: Vec<u16>,
    pub bold: bool,
    pub italic: bool,
}

/// A picture's alpha plane: its size and one byte a pixel.
#[derive(Clone, Debug)]
pub struct Alpha {
    pub width: f64,
    pub height: f64,
    pub bytes: Vec<u8>,
}

/// A picture (PdfPicture): its box, MIME type, bytes, pixel size, the number of paths it is drawn over, and an optional
/// alpha plane.
#[derive(Clone, Debug)]
pub struct Picture {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    pub mime: &'static str,
    pub bytes: Vec<u8>,
    pub width: f64,
    pub height: f64,
    pub over: f64,
    pub alpha: Option<Alpha>,
}

/// The page a metafile reads to (EmfPage): its size in points, what it draws, and what it left out.
#[derive(Clone, Debug)]
pub struct EmfPage {
    pub width: f64,
    pub height: f64,
    pub paths: Vec<PdfPath>,
    pub texts: Vec<Text>,
    pub pictures: Vec<Picture>,
    pub skipped: Vec<(String, f64)>,
    pub notes: Vec<String>,
}

/// Counts a skipped kind, keeping the kinds in the order they were first counted (a JavaScript object's keys).
pub fn skip_into(skipped: &mut Vec<(String, f64)>, kind: &str, n: f64) {
    if let Some(slot) = skipped.iter_mut().find(|(k, _)| k == kind) {
        slot.1 += n;
    } else {
        skipped.push((kind.to_string(), n));
    }
}
