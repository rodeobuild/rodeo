//! copc.ts in Rust: a COPC file's index (its info record and the hierarchy's entries), as copcInfo gives it.

use crate::vlr::{f64le, i32le, Rec};
use rodeo_format::Obj;

/// copcInfo: the COPC index of a file's records, if its info record is present.
pub fn copc_info(records: &[Rec]) -> Option<Obj> {
    let info = records.iter().find(|r| r.user == "copc" && r.id == 1)?;
    if info.data.len() < 40 {
        return None;
    }
    let d = info.data;
    let center = [f64le(d, 0), f64le(d, 8), f64le(d, 16)];
    let half_size = f64le(d, 24);
    let spacing = f64le(d, 32);
    let mut nodes: f64 = 0.0;
    let mut pages: f64 = 0.0;
    let mut max_level: i32 = 0;
    let mut node_points: f64 = 0.0;
    if let Some(h) = records.iter().find(|r| r.user == "copc" && r.id == 1000) {
        let mut at = 0;
        while at + 32 <= h.data.len() {
            let level = i32le(h.data, at);
            let points = i32le(h.data, at + 28);
            if points < 0 {
                pages += 1.0;
            } else {
                nodes += 1.0;
                node_points += points as f64;
                if level > max_level {
                    max_level = level;
                }
            }
            at += 32;
        }
    }
    Some(
        Obj::new()
            .set("center", center)
            .set("halfSize", half_size)
            .set("spacing", spacing)
            .set("nodes", nodes)
            .set("pages", pages)
            .set("maxLevel", max_level as f64)
            .set("nodePoints", node_points),
    )
}
