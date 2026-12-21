//! The per-layer boxes of an export (../src/sceneMaths.ts layerBoxes, operation 8; the editor's usdz/model.ts layerStats):
//! each kept mesh's extents (six numbers: min x, y, z, then max x, y, z, from meshExtents), its layer's index and its
//! triangle count. A layer's box is the least and greatest over its meshes, in mesh order; a comparison with NaN is false,
//! as the TypeScript's < and > are. The layers come back in the order the caller numbered them: triangles, min, max
//! (seven numbers each).

/// The seven numbers of each layer: triangles, the min corner, the max corner. `layer_of[i]` is mesh i's layer (0 to
/// layers - 1); a layer no mesh is on keeps zero triangles and the empty box (+Infinity, -Infinity).
pub fn layer_boxes(extents: &[f64], layer_of: &[f64], tris: &[f64], layers: usize) -> Vec<f64> {
    let mut out = Vec::with_capacity(layers * 7);
    for _ in 0..layers {
        out.extend_from_slice(&[0.0, f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY]);
    }
    for (i, &l) in layer_of.iter().enumerate() {
        let k = l as usize;
        if k >= layers {
            continue;
        }
        let base = 7 * k;
        out[base] += tris[i];
        for c in 0..3 {
            let mn = extents[i * 6 + c];
            if mn < out[base + 1 + c] {
                out[base + 1 + c] = mn;
            }
            let mx = extents[i * 6 + 3 + c];
            if mx > out[base + 4 + c] {
                out[base + 4 + c] = mx;
            }
        }
    }
    out
}
