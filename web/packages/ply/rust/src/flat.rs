//! A part's faces held flat, as format's flatFaces.ts holds them (the TypeScript side of this crate gets the same
//! numbers): every face's corners as x, y, z numbers one face after another (`xyz`), and where each face starts in
//! them, with one more at the end (`starts`, counted in numbers). A texture place is a (u, v) pair per corner: the
//! places are one run of numbers (`uvs`), and `uv_starts` is set only where a face's places do not follow its corners
//! (format's flatUvs: `uvStarts` is kept only when it differs from the corners' starts).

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

    /// How many faces.
    pub fn len(&self) -> usize {
        self.starts.len() - 1
    }
}

/// A part's texture places, flat.
pub struct Uvs {
    pub uvs: Vec<f64>,
    pub uv_starts: Option<Vec<u32>>,
}

/// The texture places of a part, one list of numbers a face, against the faces' `starts` (format's flatUvs).
pub fn uvs_of(faces: &[Vec<f64>], starts: &[u32]) -> Uvs {
    let mut uvs = Vec::new();
    let mut uv_starts = Vec::with_capacity(faces.len() + 1);
    uv_starts.push(0u32);
    for f in faces {
        uvs.extend_from_slice(f);
        uv_starts.push(uvs.len() as u32);
    }
    let follows = uv_starts.len() == starts.len() && uv_starts.iter().zip(starts).all(|(&u, &s)| u == s / 3 * 2);
    Uvs { uvs, uv_starts: if follows { None } else { Some(uv_starts) } }
}
