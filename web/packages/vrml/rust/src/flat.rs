//! A part's faces (or texture places) held flat, as format's flatFaces.ts holds them: every face's numbers one after
//! another (`xyz`), and where each face starts in them, with one more at the end (`starts`, counted in numbers). A face
//! may have any count of numbers (a polygon's corners), so the starts are kept, not computed.

/// Faces held flat.
pub struct Runs {
    pub xyz: Vec<f64>,
    pub starts: Vec<u32>,
}

impl Runs {
    pub fn new() -> Runs {
        Runs { xyz: Vec::new(), starts: vec![0] }
    }

    /// Adds a face, its numbers in order.
    pub fn push(&mut self, run: &[f64]) {
        self.xyz.extend_from_slice(run);
        self.starts.push(self.xyz.len() as u32);
    }
}
