//! shadow.ts's `shadowOffset`: the shadow's displacement in world units, `k` world units to the paper inch.

use crate::types::{DropShadow, Pt};
use rodeo_format::js;

pub fn shadow_offset(s: &DropShadow, k: f64) -> Pt {
    let a = (s.angle * std::f64::consts::PI) / 180.0;
    Pt { x: js::cos(a) * s.offset * k, y: js::sin(a) * s.offset * k }
}
