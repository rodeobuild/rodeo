//! The TCB's eight view records, the view names and the saved views a drawing keeps, as dgnViews.ts gives them
//! (tcbViewsOf, viewNamesOf, showableView, levelClassesOf, meshViewsOf). The named-view and attachment readers
//! of dgnViews.ts are not used by parseDgn, which only counts the attachments (see read.rs).

use crate::views::{u16, vax32, vax_double, Element};
use rodeo_format::{js, Obj, Value};
use std::collections::BTreeSet;

pub type Pt3 = [f64; 3];

const TCB_VIEWS_AT: usize = 46;
const TCB_VIEW_BYTES: usize = 118;
const VIEW_COUNT: usize = 8;

/// The units and global origin a view needs from the TCB (dgnViews.ts ViewFrame).
pub struct ViewFrame {
    pub dimension: u32,
    pub uor_per_master: f64,
    pub origin: Pt3,
}

/// One of the TCB's view records (dgnViews.ts DgnView), in the drawing's frame.
pub struct DgnView {
    pub name: String,
    pub on: bool,
    pub flags: f64,
    pub levels: Vec<u32>,
    pub origin: Pt3,
    pub delta: Pt3,
    pub matrix: [f64; 9],
}

/// tcbViewsOf: the eight view records, in the drawing's frame, on or off.
pub fn tcb_views_of(b: &[u8], tcb_at: usize, tcb_end: usize, frame: &ViewFrame, names: &[String]) -> Vec<DgnView> {
    let mut out = Vec::new();
    let per = frame.uor_per_master;
    let two_d = frame.dimension == 2;
    for index in 0..VIEW_COUNT {
        let o = tcb_at + TCB_VIEWS_AT + TCB_VIEW_BYTES * index;
        if o + TCB_VIEW_BYTES > tcb_end {
            break;
        }
        let flags = u16(b, o);
        let level_words: Vec<u32> = (0..4).map(|i| u16(b, o + 2 + 2 * i)).collect();
        let mut levels = Vec::new();
        for n in 0..63usize {
            if (level_words[n >> 4] >> (n & 15)) & 1 != 0 {
                levels.push(n as u32 + 1);
            }
        }
        let raw: Vec<f64> = (0..3).map(|i| vax32(b, o + 10 + 4 * i) as f64).collect();
        let extent: Vec<f64> = (0..3).map(|i| vax32(b, o + 22 + 4 * i) as u32 as f64).collect();
        let origin: Pt3 = if two_d {
            [raw[0] / per - frame.origin[0], raw[1] / per - frame.origin[1], 0.0]
        } else {
            [raw[0] / per - frame.origin[0], raw[1] / per - frame.origin[1], raw[2] / per - frame.origin[2]]
        };
        let delta: Pt3 = if two_d {
            [extent[0] / per, extent[1] / per, 0.0]
        } else {
            [extent[0] / per, extent[1] / per, extent[2] / per]
        };
        let stored: Vec<f64> = (0..9).map(|i| vax_double(b, o + 34 + 8 * i)).collect();
        let matrix: [f64; 9] = if two_d {
            [stored[0], stored[1], 0.0, stored[2], stored[3], 0.0, 0.0, 0.0, 1.0]
        } else {
            [stored[0], stored[1], stored[2], stored[3], stored[4], stored[5], stored[6], stored[7], stored[8]]
        };
        out.push(DgnView {
            name: names.get(index).cloned().unwrap_or_else(|| format!("View {}", index + 1)),
            on: flags & 0x80 != 0,
            flags: flags as f64,
            levels,
            origin,
            delta,
            matrix,
        });
    }
    out
}

/// viewNamesOf: the TCB views' names from the type 5 element on level 11 (at most eight).
pub fn view_names_of(b: &[u8], elements: &[Element]) -> Vec<String> {
    let el = match elements.iter().find(|e| e.ty == 5 && e.level == 11 && !e.deleted) {
        Some(e) => *e,
        None => return Vec::new(),
    };
    let printable = |o: usize, n: usize| -> bool {
        (0..n).all(|i| {
            let c = crate::views::byte(b, o + i);
            c == 0x20 || (0x30..=0x39).contains(&c) || (0x41..=0x5a).contains(&c) || (0x61..=0x7a).contains(&c)
        })
    };
    // a length byte past the data is not a name (JavaScript's undefined, which compares false, made it one)
    let is_name = |o: usize| -> bool {
        let n = match b.get(o) {
            Some(&n) => n as usize,
            None => return false,
        };
        if n < 1 || n > 40 || o + 1 + n > el.end {
            return false;
        }
        printable(o + 1, n)
    };
    let mut names: Vec<String> = Vec::new();
    let mut at: Option<usize> = None;
    let mut o = el.at + 36;
    while o + 6 < el.end {
        if crate::views::byte(b, o) >= 6 && is_name(o) && &b[o + 1..o + 6] == b"View " {
            at = Some(o);
            break;
        }
        o += 1;
    }
    while let Some(a) = at {
        if names.len() >= VIEW_COUNT || !is_name(a) {
            break;
        }
        let n = b[a] as usize;
        names.push(b[a + 1..a + 1 + n].iter().map(|&c| c as char).collect());
        at = Some(a + 1 + n + 19);
    }
    names
}

/// showableView: a positive extent and a rotation's rows, a camera.
pub fn showable_view(v: &DgnView) -> bool {
    let finite = v.origin.iter().chain(v.delta.iter()).chain(v.matrix.iter()).all(|x| x.is_finite());
    if !finite || !(v.delta[0] > 0.0) || !(v.delta[1] > 0.0) {
        return false;
    }
    let m = &v.matrix;
    let row = |r: usize| -> Pt3 { [m[3 * r], m[3 * r + 1], m[3 * r + 2]] };
    let dot = |a: Pt3, c: Pt3| a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
    let rows = [row(0), row(1), row(2)];
    for r in &rows {
        if (dot(*r, *r) - 1.0).abs() > 1e-3 {
            return false;
        }
    }
    if (dot(rows[0], rows[1])).abs() > 1e-3 || (dot(rows[0], rows[2])).abs() > 1e-3 || (dot(rows[1], rows[2])).abs() > 1e-3 {
        return false;
    }
    let cross: Pt3 = [
        rows[0][1] * rows[1][2] - rows[0][2] * rows[1][1],
        rows[0][2] * rows[1][0] - rows[0][0] * rows[1][2],
        rows[0][0] * rows[1][1] - rows[0][1] * rows[1][0],
    ];
    dot(cross, rows[2]) > 0.0
}

/// levelClassesOf: each used level is "Level n", visible when the view has it on.
fn level_classes_of(view: &DgnView, used: &BTreeSet<u32>) -> Obj {
    let mut out = Obj::new();
    for &level in used {
        if !(1..=63).contains(&level) {
            continue;
        }
        let on = view.levels.contains(&level);
        out.put(format!("Level {level}"), if on { "visible" } else { "hidden" });
    }
    out
}

/// meshViewsOf: the views that show, as the importer's saved views (millimetres, z up), each with its level classes.
pub fn mesh_views_of(views: &[DgnView], mm_per_master: f64, used: &BTreeSet<u32>) -> Vec<Value> {
    let mut out = Vec::new();
    for v in views {
        if !v.on || !showable_view(v) {
            continue;
        }
        let classes = level_classes_of(v, used);
        let m = &v.matrix;
        let right = [m[0], m[1], m[2]];
        let up = [m[3], m[4], m[5]];
        let eye = [m[6], m[7], m[8]];
        let half: Pt3 = [v.delta[0] / 2.0, v.delta[1] / 2.0, v.delta[2] / 2.0];
        let target: Pt3 = [0, 1, 2].map(|i| v.origin[i] + half[0] * m[i] + half[1] * m[3 + i] + half[2] * m[6 + i]);
        let far = js::max_of(&[v.delta[0], v.delta[1], v.delta[2]]);
        let location: Pt3 = [0, 1, 2].map(|i| (target[i] + eye[i] * far) * mm_per_master);
        let frustum = Obj::new()
            .set("left", -half[0] * mm_per_master)
            .set("right", half[0] * mm_per_master)
            .set("bottom", -half[1] * mm_per_master)
            .set("top", half[1] * mm_per_master)
            .set("near", 0.0);
        let target_mm: Pt3 = [target[0] * mm_per_master, target[1] * mm_per_master, target[2] * mm_per_master];
        let mut o = Obj::new()
            .set("name", v.name.as_str())
            .set("projection", "parallel")
            .set("location", location.to_vec())
            .set("direction", vec![-eye[0], -eye[1], -eye[2]])
            .set("up", up.to_vec())
            .set("right", right.to_vec())
            .set("frustum", frustum)
            .set("target", target_mm.to_vec());
        o.put("classes", classes);
        out.push(Value::from(o));
    }
    out
}
