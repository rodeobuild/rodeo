//! A part's faces and texture places held flat, as format's flatFaces.ts and flatUvs hold them: a run of numbers cut into
//! whole faces of `per` numbers each (the faces' corners as x, y, z, the places as u, v), and where each face starts in
//! the run, with one more at the end. A texture place list that does not follow the faces' corners keeps its own starts.

/// The whole faces of a run (`per` numbers each) and where each starts, with one more at the end.
pub fn runs(run: &[f64], per: usize) -> (Vec<f64>, Vec<u32>) {
    let n = run.len() / per;
    let starts = (0..=n).map(|i| (i * per) as u32).collect();
    (run[..n * per].to_vec(), starts)
}
