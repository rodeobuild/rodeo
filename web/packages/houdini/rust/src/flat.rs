//! A part's faces held flat, as format's flatFaces.ts holds them: every face's corners as x, y, z numbers one face after
//! another (`xyz`), and where each face starts in them, with one more at the end (`starts`, counted in numbers).

/// A part's faces, flat.
pub struct Faces {
    pub xyz: Vec<f64>,
    pub starts: Vec<u32>,
}

impl Faces {
    pub fn new() -> Faces {
        Faces { xyz: Vec::new(), starts: vec![0] }
    }

    /// Adds a face, its corners as x, y, z numbers.
    pub fn push(&mut self, corners: &[f64]) {
        self.xyz.extend_from_slice(corners);
        self.starts.push(self.xyz.len() as u32);
    }

    /// Adds every face of `other`, after this part's own, keeping their order.
    pub fn append(&mut self, other: Faces) {
        let base = self.xyz.len() as u32;
        self.xyz.extend_from_slice(&other.xyz);
        self.starts.extend(other.starts[1..].iter().map(|&s| s + base));
    }

    pub fn len(&self) -> usize {
        self.starts.len() - 1
    }
}
