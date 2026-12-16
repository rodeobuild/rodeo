//! A part's faces and texture places held flat, as format's flatFaces.ts and flatUvs hold them: every face's corners as
//! x, y, z numbers one face after another (`xyz`), where each face starts in them (`starts`, one more at the end, counted
//! in numbers); and each face's (u, v) places one after another (`uvs`), with `uvStarts` only where they do not follow the
//! corners.

/// A part's faces, flat.
#[derive(Clone, Debug)]
pub struct Faces {
    pub xyz: Vec<f64>,
    pub starts: Vec<u32>,
}

impl Default for Faces {
    /// No faces: starts holds the one 0 (a derived default would leave starts empty).
    fn default() -> Faces {
        Faces::new()
    }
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

    /// Adds every face of `other`, after this part's faces.
    pub fn append(&mut self, other: &Faces) {
        let base = self.xyz.len() as u32;
        self.xyz.extend_from_slice(&other.xyz);
        self.starts.extend(other.starts[1..].iter().map(|s| s + base));
    }

    pub fn len(&self) -> usize {
        self.starts.len() - 1
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// A part's texture places, flat: (u, v) per corner, with where each face's places start in them.
#[derive(Clone, Debug)]
pub struct Uvs {
    pub vals: Vec<f64>,
    pub starts: Vec<u32>,
}

impl Uvs {
    pub fn new() -> Uvs {
        Uvs { vals: Vec::new(), starts: vec![0] }
    }

    /// Adds a face's places, (u, v) pairs one after another.
    pub fn push(&mut self, pairs: &[f64]) {
        self.vals.extend_from_slice(pairs);
        self.starts.push(self.vals.len() as u32);
    }

    /// Whether the places of face i sit where its corners do (flatUvs's `follows`): each start at 2/3 of the corners' start.
    pub fn follows(&self, faces: &Faces) -> bool {
        self.starts.len() == faces.starts.len() && self.starts.iter().zip(&faces.starts).all(|(&u, &f)| u == f / 3 * 2)
    }
}
