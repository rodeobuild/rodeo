//! encode.ts's `applyAffine` and `composeAffine`, step for step (the same products and sums, in the same order).

use crate::types::{Affine, Pt};

/// applyAffine: a point through the transform.
pub fn apply_affine(m: &Affine, p: Pt) -> Pt {
    Pt { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }
}

/// composeAffine: `outer` after `inner`.
pub fn compose_affine(outer: &Affine, inner: &Affine) -> Affine {
    Affine {
        a: outer.a * inner.a + outer.c * inner.b,
        b: outer.b * inner.a + outer.d * inner.b,
        c: outer.a * inner.c + outer.c * inner.d,
        d: outer.b * inner.c + outer.d * inner.d,
        e: outer.a * inner.e + outer.c * inner.f + outer.e,
        f: outer.b * inner.e + outer.d * inner.f + outer.f,
    }
}
