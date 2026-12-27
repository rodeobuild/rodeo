//! read.ts's drawing in Rust, step for step: the clip-paths (clipRectOf, clipRef, clipRuleOf, clipPathRegion,
//! clipRegionSince, cutRegionSince, clipToViewport, clipSince), the element walk (render, children, body, use, image),
//! and the root (parseSvgReport's sizes, the root's transform and clip, the drawing).

use crate::colour::{parse_color, Colour};
use crate::css::{local_of, Counts};
use crate::geom::{apply_m, box_of, mul, parse_transform, translate, view_box_matrix, Bx, ViewBox, ID, M, P};
use crate::path::flatten;
use crate::reader::{decl_get, initial_style, read_root, set_up, CStyle, Decls, Reader, DEFAULT_FONT, MAX_DEPTH};
use crate::shapes::{Ent, Shape, Style};
use crate::svg_image::{data_url_bytes, href_file_name, picture_size, PictureSize};
use crate::units::{len, length_px};
use rodeo_codecs::xml::attr;
use rodeo_emf::clip::{clip_stroke, combine, cut_figures, path_region, ClipOp, Region};
use rodeo_emf::types::P as EP;
use rodeo_format::polyclip as pc;
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

/// Millimetres per CSS pixel (one user unit when the viewBox is not scaled).
pub const MM_PER_PX: f64 = 25.4 / 96.0;
/// Most nested clipPath references read before the reader gives up.
const MAX_CLIP_DEPTH: usize = 16;
/// What a clip-path the reader does not cut is noted as.
const CLIP_NOTE: &str = "clip-path (drawn unclipped)";
/// What a picture under a clip-path region is noted as.
const PICTURE_CLIP_NOTE: &str = "picture under a clip-path is not cut (drawn whole)";
const TEXT_IN_CLIP: &str = "text in a clip-path is not cut to it";
const TEXT_IN_VIEWPORT: &str = "text in a viewport is not cut to it";
const SILENT: &[&str] = &[
    "defs", "style", "title", "desc", "metadata", "script", "symbol", "clipPath", "mask", "marker", "pattern", "linearGradient",
    "radialGradient", "filter", "font", "font-face", "cursor", "view", "color-profile",
];
const ANIMATION: &[&str] = &["animate", "set", "animateMotion", "animateTransform", "animateColor", "discard"];
const RENDERED: &[&str] = &[
    "g", "a", "svg", "switch", "use", "image", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text",
];
const CLIP_SHAPES: &[&str] = &["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"];
const EFFECT_NOTES: &[(&str, &str)] = &[
    ("mask", "mask (drawn unmasked)"),
    ("filter", "filter (not applied)"),
    ("marker-start", "marker (not drawn)"),
    ("marker-mid", "marker (not drawn)"),
    ("marker-end", "marker (not drawn)"),
];

/// The box a clip-path cuts an element to, or what it means when it is not a box.
pub enum ClipKind {
    Nothing,
    General,
    Box(Bx),
}

/// A clipPath's region, or that the reader cannot take it (the element is then drawn unclipped).
enum ClipRes {
    Region(Region),
    Unsupported,
}

fn ep(points: &[P]) -> Vec<EP> {
    points.iter().map(|p| EP { x: p.x, y: p.y }).collect()
}

fn gp(points: &[EP]) -> Vec<P> {
    points.iter().map(|p| P { x: p.x, y: p.y }).collect()
}

fn has(decl: &Decls, key: &str) -> bool {
    decl_get(decl, key).is_some()
}

/// The url(#id) reference a clip-path value gives: the id, as read.ts's /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/ takes it.
pub fn url_id(raw: &str) -> Option<&str> {
    let t = js::trim(raw);
    let inner = t.strip_prefix("url(")?.strip_suffix(')')?;
    if inner.contains(')') {
        return None;
    }
    let mut s = js::trim_start(inner);
    if s.starts_with('\'') || s.starts_with('"') {
        s = &s[1..];
    }
    let s = s.strip_prefix('#')?;
    let end = s.find(|c: char| c == '\'' || c == '"' || js::is_space(c)).unwrap_or(s.len());
    let id = &s[..end];
    if id.is_empty() {
        return None;
    }
    let mut rest = &s[end..];
    if rest.starts_with('\'') || rest.starts_with('"') {
        rest = &rest[1..];
    }
    if js::trim(rest).is_empty() {
        Some(id)
    } else {
        None
    }
}

/// nonzeroRegion (emfClip.ts): the figures that turn one way united, the ones that turn the other way united, and the
/// two XOR'd, as far as the turning directions tell.
pub fn nonzero_region(figures: &[Vec<P>]) -> Region {
    let mut plus: Region = Vec::new();
    let mut minus: Region = Vec::new();
    for f in figures {
        let Some(ring) = ring_of(f) else { continue };
        let one: Region = vec![vec![ring.clone()]];
        if signed_area(&ring) >= 0.0 {
            if let Ok(u) = pc::union(&plus, &[one]) {
                plus = u;
            }
        } else if let Ok(u) = pc::union(&minus, &[one]) {
            minus = u;
        }
    }
    if minus.is_empty() {
        return plus;
    }
    if plus.is_empty() {
        return minus;
    }
    match pc::xor(&plus, &[minus]) {
        Ok(x) => x,
        Err(_) => plus,
    }
}

/// emfClip.ts's ringOf: the distinct points, closed.
fn ring_of(points: &[P]) -> Option<Vec<[f64; 2]>> {
    let mut distinct: Vec<P> = Vec::new();
    for (k, p) in points.iter().enumerate() {
        if k == 0 || (p.x - points[k - 1].x).abs() > 1e-9 || (p.y - points[k - 1].y).abs() > 1e-9 {
            distinct.push(*p);
        }
    }
    if distinct.len() < 3 {
        return None;
    }
    let mut ring: Vec<[f64; 2]> = distinct.iter().map(|p| [p.x, p.y]).collect();
    ring.push([distinct[0].x, distinct[0].y]);
    Some(ring)
}

fn signed_area(ring: &[[f64; 2]]) -> f64 {
    let mut a = 0.0;
    for k in 0..ring.len().saturating_sub(1) {
        a += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1];
    }
    a / 2.0
}

/// The clipped part of the segment a to b inside the box (Liang-Barsky), or None when none of it is inside.
fn clip_segment(a: P, b: P, bx: Bx) -> Option<(P, P)> {
    let mut t0 = 0.0;
    let mut t1 = 1.0;
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let edges = [(-dx, a.x - bx.x0), (dx, bx.x1 - a.x), (-dy, a.y - bx.y0), (dy, bx.y1 - a.y)];
    for (p, q) in edges {
        if p == 0.0 {
            if q < 0.0 {
                return None;
            }
            continue;
        }
        let r = q / p;
        if p < 0.0 {
            if r > t1 {
                return None;
            }
            if r > t0 {
                t0 = r;
            }
        } else {
            if r < t0 {
                return None;
            }
            if r < t1 {
                t1 = r;
            }
        }
    }
    Some((P { x: a.x + t0 * dx, y: a.y + t0 * dy }, P { x: a.x + t1 * dx, y: a.y + t1 * dy }))
}

/// An open polyline (or a closed one, as its outline) cut to the box: each run inside it, in order.
fn clip_polyline(pts: &[P], closed: bool, bx: Bx) -> Vec<Vec<P>> {
    let mut runs: Vec<Vec<P>> = Vec::new();
    let mut run: Vec<P> = Vec::new();
    let n = if closed { pts.len() } else { pts.len().saturating_sub(1) };
    for i in 0..n {
        let Some((p, q)) = clip_segment(pts[i], pts[(i + 1) % pts.len()], bx) else {
            if run.len() >= 2 {
                runs.push(std::mem::take(&mut run));
            }
            run = Vec::new();
            continue;
        };
        let continues = run.last().map(|l| js::hypot(&[l.x - p.x, l.y - p.y]) <= 1e-9).unwrap_or(false);
        if !continues {
            if run.len() >= 2 {
                runs.push(std::mem::take(&mut run));
            }
            run = vec![p];
        }
        run.push(q);
    }
    if run.len() >= 2 {
        runs.push(run);
    }
    runs
}

/// A closed ring cut to the box (Sutherland-Hodgman against each side); fewer than 3 points when nothing is inside.
fn clip_ring(ring: &[P], bx: Bx) -> Vec<P> {
    let side = |p: P, k: usize| -> f64 {
        match k {
            0 => p.x - bx.x0,
            1 => bx.x1 - p.x,
            2 => p.y - bx.y0,
            _ => bx.y1 - p.y,
        }
    };
    let mut out: Vec<P> = ring.to_vec();
    for k in 0..4 {
        if out.is_empty() {
            break;
        }
        let input = std::mem::take(&mut out);
        for i in 0..input.len() {
            let cur = input[i];
            let prev = input[(i + input.len() - 1) % input.len()];
            let sc = side(cur, k);
            let sp = side(prev, k);
            if sc >= 0.0 {
                if sp < 0.0 {
                    out.push(crossing(prev, cur, sp, sc));
                }
                out.push(cur);
            } else if sp >= 0.0 {
                out.push(crossing(prev, cur, sp, sc));
            }
        }
    }
    out
}

fn crossing(p: P, q: P, sp: f64, sq: f64) -> P {
    let t = sp / (sp - sq);
    P { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }
}

/// read.ts's invertM: the inverse of a matrix, or None when it is singular.
fn invert_m(m: M) -> Option<M> {
    let det = m[0] * m[3] - m[1] * m[2];
    if det.abs() < 1e-12 {
        return None;
    }
    let a = m[3] / det;
    let b = -m[1] / det;
    let c = -m[2] / det;
    let d = m[0] / det;
    Some([a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])])
}

/// read.ts's parseViewBox: four finite numbers, the last two positive; None otherwise.
pub fn parse_view_box(raw: Option<&str>) -> Option<ViewBox> {
    let raw = raw?;
    let n: Vec<f64> = raw
        .split(|c: char| c == ',' || js::is_space(c))
        .filter(|t| !t.is_empty())
        .map(js::to_number)
        .collect();
    if n.len() != 4 || n.iter().any(|v| !v.is_finite()) {
        return None;
    }
    if !(n[2] > 0.0 && n[3] > 0.0) {
        return None;
    }
    Some(ViewBox { x: n[0], y: n[1], w: n[2], h: n[3] })
}

/// read.ts's applies: a switch child applies when it needs no extension and is English (or names no language).
fn applies(el: &rodeo_codecs::xml::XmlNode) -> bool {
    if attr(el, "requiredExtensions").is_some() {
        return false;
    }
    let Some(lang) = attr(el, "systemLanguage") else {
        return true;
    };
    lang.split(',').any(|l| {
        let t = js::trim(l).to_lowercase();
        t == "en" || t.starts_with("en-")
    })
}

/// read.ts's `\bslice\b` test on a preserveAspectRatio value.
fn has_word_slice(s: &str) -> bool {
    let b = s.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let mut i = 0;
    while let Some(p) = s[i..].find("slice") {
        let at = i + p;
        let before = at == 0 || !word(b[at - 1]);
        let after = at + 5 >= b.len() || !word(b[at + 5]);
        if before && after {
            return true;
        }
        i = at + 5;
    }
    false
}

fn counts_obj(c: &Counts) -> Value {
    let mut o = Obj::new();
    for (k, v) in &c.0 {
        o = o.set(k.clone(), *v);
    }
    Value::from(o)
}

impl<'a> Reader<'a> {
    /// read.ts's clipRectOf: the box a clip-path cuts the element to (its one user-space rect, axis-aligned in m), else
    /// General for any other clip-path, Nothing when there is none.
    pub fn clip_rect_of(&self, i: usize, decl: &Decls, m: M) -> ClipKind {
        let Some(raw) = decl_get(decl, "clip-path") else {
            return ClipKind::Nothing;
        };
        if js::trim(raw) == "none" {
            return ClipKind::Nothing;
        }
        let cp = url_id(raw).and_then(|id| self.doc.ids.get(id).copied());
        let Some(cp) = cp.filter(|&c| local_of(&self.doc.nodes[c].name) == "clipPath") else {
            return ClipKind::General;
        };
        let cpn = self.doc.nodes[cp];
        if attr(cpn, "clipPathUnits").is_some_and(|u| u != "userSpaceOnUse") {
            return ClipKind::General;
        }
        let cp_decl = self.decl_of(cp);
        if attr(cpn, "transform").is_some() || has(&cp_decl, "transform") {
            return ClipKind::General;
        }
        if decl_get(&cp_decl, "clip-path").unwrap_or("none") != "none" || has(&cp_decl, "clip-rule") {
            return ClipKind::General;
        }
        let kids = &self.doc.children[cp];
        if kids.len() != 1 || local_of(&self.doc.nodes[kids[0]].name) != "rect" {
            return ClipKind::General;
        }
        let rect = kids[0];
        let rn = self.doc.nodes[rect];
        let rect_decl = self.decl_of(rect);
        if attr(rn, "transform").is_some() || has(&rect_decl, "transform") {
            return ClipKind::General;
        }
        if decl_get(&rect_decl, "clip-path").unwrap_or("none") != "none" || has(&rect_decl, "clip-rule") {
            return ClipKind::General;
        }
        if has(&rect_decl, "display") || has(&rect_decl, "visibility") {
            return ClipKind::General;
        }
        for v in [attr(rn, "rx"), attr(rn, "ry")].into_iter().flatten() {
            if length_px(Some(v), self.vb.w, self.em).unwrap_or(0.0) > 0.0 {
                return ClipKind::General;
            }
        }
        let en = self.doc.nodes[i];
        if attr(en, "transform").is_some() || has(decl, "transform") {
            return ClipKind::General;
        }
        if m[1].abs() > 1e-9 || m[2].abs() > 1e-9 {
            return ClipKind::General;
        }
        let x = len(attr(rn, "x"), self.vb.w, self.em, 0.0);
        let y = len(attr(rn, "y"), self.vb.h, self.em, 0.0);
        let w = len(attr(rn, "width"), self.vb.w, self.em, 0.0);
        let h = len(attr(rn, "height"), self.vb.h, self.em, 0.0);
        if !(w > 0.0 && h > 0.0) {
            return ClipKind::General;
        }
        let a = apply_m(m, x, y);
        let b = apply_m(m, x + w, y + h);
        ClipKind::Box(Bx { x0: a.x.min(b.x), y0: a.y.min(b.y), x1: a.x.max(b.x), y1: a.y.max(b.y) })
    }

    /// read.ts's clipRef: the clipPath a clip-path value names, if it names one.
    pub fn clip_ref(&self, raw: &str) -> Option<usize> {
        let cp = url_id(raw).and_then(|id| self.doc.ids.get(id).copied())?;
        if local_of(&self.doc.nodes[cp].name) == "clipPath" {
            Some(cp)
        } else {
            None
        }
    }

    /// read.ts's clipRuleOf: the clip-rule of the element or its nearest ancestor that sets one, else nonzero.
    pub fn clip_rule_of(&self, i: usize) -> String {
        let mut e = Some(i);
        while let Some(x) = e {
            if let Some(v) = decl_get(&self.decl_of(x), "clip-rule") {
                return js::trim(v).to_string();
            }
            e = self.doc.parent[x];
        }
        "nonzero".to_string()
    }

    /// read.ts's clipPathRegion: the region of a clipPath in the user space m of the element it clips.
    fn clip_path_region(&self, cp: usize, m: M, bx: &dyn Fn() -> Option<Bx>, depth: usize, chain: &[usize]) -> ClipRes {
        let cpn = self.doc.nodes[cp];
        if depth > MAX_CLIP_DEPTH || local_of(&cpn.name) != "clipPath" {
            return ClipRes::Unsupported;
        }
        let mut path: Vec<usize> = chain.to_vec();
        path.push(cp);
        let cp_decl = self.decl_of(cp);
        let mut base = mul(m, parse_transform(attr(cpn, "transform")));
        if attr(cpn, "clipPathUnits") == Some("objectBoundingBox") {
            let Some(b) = bx() else {
                return ClipRes::Unsupported;
            };
            base = mul(base, [b.x1 - b.x0, 0.0, 0.0, b.y1 - b.y0, b.x0, b.y0]);
        }
        let mut region: Region = Vec::new();
        for &c in &self.doc.children[cp] {
            let cn = self.doc.nodes[c];
            let name = local_of(&cn.name);
            if name == "text" {
                return ClipRes::Unsupported;
            }
            if !CLIP_SHAPES.contains(&name) && name != "use" {
                continue;
            }
            let cdecl = self.decl_of(c);
            if decl_get(&cdecl, "display") == Some("none") || matches!(decl_get(&cdecl, "visibility"), Some("hidden") | Some("collapse")) {
                continue;
            }
            // the outline of the child in its own user space (a use's target, under the use's x and y and the target's transform)
            let mut target = c;
            let mut pre: M = ID;
            if name == "use" {
                let href = attr(cn, "href").or(attr(cn, "xlink:href")).unwrap_or("");
                let t = href.strip_prefix('#').and_then(|id| self.doc.ids.get(id).copied());
                let Some(t) = t else {
                    continue;
                };
                let tn = local_of(&self.doc.nodes[t].name);
                if tn == "text" {
                    return ClipRes::Unsupported;
                }
                if !CLIP_SHAPES.contains(&tn) {
                    continue;
                }
                target = t;
                pre = mul(
                    translate(len(attr(cn, "x"), self.vb.w, self.em, 0.0), len(attr(cn, "y"), self.vb.h, self.em, 0.0)),
                    parse_transform(attr(self.doc.nodes[t], "transform")),
                );
            }
            let tdecl = self.decl_of(target);
            if target != c && (decl_get(&tdecl, "display") == Some("none") || decl_get(&tdecl, "visibility") == Some("hidden")) {
                continue;
            }
            let tn = self.doc.nodes[target];
            let subs = self.geometry(local_of(&tn.name), tn);
            let local: Vec<Vec<P>> = subs.iter().map(|s| flatten(s).iter().map(|p| apply_m(pre, p.x, p.y)).collect()).collect();
            let child_m = mul(base, parse_transform(attr(cn, "transform")));
            let figures: Vec<Vec<P>> = local.iter().map(|f| f.iter().map(|p| apply_m(child_m, p.x, p.y)).collect()).collect();
            let rule = match decl_get(&tdecl, "clip-rule") {
                Some(v) => js::trim(v).to_string(),
                None => self.clip_rule_of(c),
            };
            let mut outline: Region = if rule == "evenodd" {
                path_region(&figures.iter().map(|f| ep(f)).collect::<Vec<_>>())
            } else {
                nonzero_region(&figures)
            };
            let own = decl_get(&cdecl, "clip-path");
            let reference = own.filter(|v| js::trim(v) != "none").and_then(|v| self.clip_ref(v));
            if let Some(r) = reference {
                if !path.contains(&r) {
                    let local_box = || {
                        let refs: Vec<&[P]> = local.iter().map(|r| r.as_slice()).collect();
                        box_of(&refs)
                    };
                    match self.clip_path_region(r, child_m, &local_box, depth + 1, &path) {
                        ClipRes::Unsupported => return ClipRes::Unsupported,
                        ClipRes::Region(inner) => {
                            if let Some(n) = combine(Some(&outline), ClipOp::And, &inner) {
                                outline = n;
                            }
                        }
                    }
                }
            }
            if let Some(n) = combine(Some(&region), ClipOp::Or, &outline) {
                region = n;
            }
        }
        let self_ref = decl_get(&cp_decl, "clip-path").filter(|v| js::trim(v) != "none").and_then(|v| self.clip_ref(v));
        if let Some(s) = self_ref {
            if !path.contains(&s) {
                match self.clip_path_region(s, m, bx, depth + 1, &path) {
                    ClipRes::Unsupported => return ClipRes::Unsupported,
                    ClipRes::Region(inner) => {
                        if let Some(n) = combine(Some(&region), ClipOp::And, &inner) {
                            region = n;
                        }
                    }
                }
            }
        }
        ClipRes::Region(region)
    }

    /// read.ts's clipRegionSince: cuts what an element drew since entity `start` to its clip-path region, in the
    /// element's user space m; a clip-path the reader cannot take is noted and the drawing kept.
    pub fn clip_region_since(&mut self, start: usize, decl: &Decls, m: M) {
        let cp = decl_get(decl, "clip-path").unwrap_or("none");
        let cp = self.clip_ref(cp);
        let region = {
            let inv = invert_m(m);
            let entities = &self.entities;
            let bx = || -> Option<Bx> {
                let inv = inv?;
                let mut pts: Vec<P> = Vec::new();
                for e in &entities[start..] {
                    match &e.shape {
                        Shape::Fill { rings } => {
                            for r in rings {
                                pts.extend(r.iter().copied());
                            }
                        }
                        Shape::Polyline { points, .. } => pts.extend(points.iter().copied()),
                        Shape::Arc { center, radius, .. } => {
                            pts.push(P { x: center.x - radius, y: center.y - radius });
                            pts.push(P { x: center.x + radius, y: center.y + radius });
                        }
                        Shape::Picture { corners, .. } => pts.extend(corners.iter().copied()),
                        Shape::Text { .. } => {}
                    }
                }
                if pts.is_empty() {
                    return None;
                }
                let mapped: Vec<P> = pts.iter().map(|p| apply_m(inv, p.x, p.y)).collect();
                box_of(&[mapped.as_slice()])
            };
            match cp {
                Some(c) => self.clip_path_region(c, m, &bx, 0, &[]),
                None => ClipRes::Unsupported,
            }
        };
        match region {
            ClipRes::Unsupported => self.notes.add(CLIP_NOTE),
            ClipRes::Region(r) => self.cut_region_since(start, &r),
        }
    }

    /// read.ts's cutRegionSince: cuts what was drawn since `start` to a region (drawing coordinates).
    pub fn cut_region_since(&mut self, start: usize, region: &Region) {
        let drawn = self.entities.split_off(start);
        for e in drawn {
            let shape = e.shape.clone();
            match &shape {
                Shape::Fill { rings } => {
                    let figs: Vec<Vec<EP>> = rings.iter().map(|r| ep(r)).collect();
                    match cut_figures(&figs, region) {
                        None => self.entities.push(e),
                        Some(cut) => {
                            if !cut.is_empty() {
                                let rings: Vec<Vec<P>> = cut.iter().map(|r| gp(r)).collect();
                                self.entities.push(with_shape(&e, Shape::Fill { rings }));
                            }
                        }
                    }
                }
                Shape::Polyline { points, closed } => {
                    for run in clip_stroke(&ep(points), *closed, region) {
                        let pts = gp(&run.points);
                        self.entities.push(with_shape(&e, Shape::Polyline { points: pts, closed: run.closed }));
                    }
                }
                Shape::Arc { center, radius, start: a0, sweep } => {
                    // an arc is cut as the polyline it is drawn with, unless it lies wholly inside the region and stays an arc
                    let steps = js::max(8.0, (sweep.abs() / 5.0).ceil());
                    let mut pts: Vec<P> = Vec::new();
                    let mut i = 0.0;
                    while i <= steps {
                        let a = ((a0 + (sweep * i) / steps) * std::f64::consts::PI) / 180.0;
                        pts.push(P { x: center.x + radius * js::cos(a), y: center.y + radius * js::sin(a) });
                        i += 1.0;
                    }
                    // a whole circle's last point is its first again: the ring is cut without it
                    let closed = sweep.abs() >= 360.0 - 1e-9;
                    let ring: Vec<P> = if closed { pts[..pts.len() - 1].to_vec() } else { pts };
                    let runs = clip_stroke(&ep(&ring), closed, region);
                    if runs.len() == 1 && runs[0].points.len() == ring.len() {
                        self.entities.push(e);
                    } else {
                        for run in runs {
                            let pts = gp(&run.points);
                            self.entities.push(with_shape(&e, Shape::Polyline { points: pts, closed: run.closed }));
                        }
                    }
                }
                Shape::Text { .. } => {
                    self.notes.add(TEXT_IN_CLIP);
                    self.entities.push(e);
                }
                Shape::Picture { .. } => {
                    self.notes.add(PICTURE_CLIP_NOTE);
                    self.entities.push(e);
                }
            }
        }
    }

    /// read.ts's clipToViewport: cuts what a viewport element drew since `start` to its box, unless it overflows visibly.
    pub fn clip_to_viewport(&mut self, start: usize, el: usize, m: M, w: f64, h: f64) {
        let node = self.doc.nodes[el];
        let el_decl = self.decl_of(el);
        let overflow = decl_get(&el_decl, "overflow").or(attr(node, "overflow")).unwrap_or("hidden");
        if overflow == "visible" || overflow == "auto" {
            return;
        }
        if m[1].abs() > 1e-9 || m[2].abs() > 1e-9 {
            self.notes.add("viewport not cut (rotated or skewed)");
            return;
        }
        let a = apply_m(m, 0.0, 0.0);
        let b = apply_m(m, w, h);
        self.clip_since(start, Bx { x0: a.x.min(b.x), y0: a.y.min(b.y), x1: a.x.max(b.x), y1: a.y.max(b.y) }, TEXT_IN_VIEWPORT);
    }

    /// read.ts's clipSince: cuts what was drawn since `start` to a box.
    pub fn clip_since(&mut self, start: usize, bx: Bx, text_note: &str) {
        let drawn = self.entities.split_off(start);
        let in_box = |p: &P| p.x >= bx.x0 - 1e-9 && p.x <= bx.x1 + 1e-9 && p.y >= bx.y0 - 1e-9 && p.y <= bx.y1 + 1e-9;
        for e in drawn {
            // what lies wholly inside the box is kept as it is (an arc stays an arc, a closed outline closed)
            let whole = match &e.shape {
                Shape::Polyline { points, .. } => points.iter().all(in_box),
                Shape::Fill { rings } => rings.iter().all(|r| r.iter().all(in_box)),
                Shape::Arc { center, radius, .. } => {
                    in_box(&P { x: center.x - radius, y: center.y - radius }) && in_box(&P { x: center.x + radius, y: center.y + radius })
                }
                Shape::Picture { corners, .. } => corners.iter().all(in_box),
                Shape::Text { .. } => false,
            };
            if whole {
                self.entities.push(e);
                continue;
            }
            let shape = e.shape.clone();
            match &shape {
                Shape::Polyline { points, closed } => {
                    for run in clip_polyline(points, *closed, bx) {
                        self.entities.push(with_shape(&e, Shape::Polyline { points: run, closed: false }));
                    }
                }
                Shape::Fill { rings } => {
                    let rs: Vec<Vec<P>> = rings.iter().map(|r| clip_ring(r, bx)).filter(|r| r.len() >= 3).collect();
                    if !rs.is_empty() {
                        self.entities.push(with_shape(&e, Shape::Fill { rings: rs }));
                    }
                }
                Shape::Picture { corners, file, bytes, .. } => {
                    let clip = vec![P { x: bx.x0, y: bx.y0 }, P { x: bx.x1, y: bx.y0 }, P { x: bx.x1, y: bx.y1 }, P { x: bx.x0, y: bx.y1 }];
                    let shape = Shape::Picture { corners: corners.clone(), clip: Some(clip), file: file.clone(), bytes: bytes.clone() };
                    self.entities.push(with_shape(&e, shape));
                }
                Shape::Arc { center, radius, start: a0, sweep } => {
                    // an arc is cut as the polyline it is drawn with
                    let steps = js::max(8.0, (sweep.abs() / 5.0).ceil());
                    let mut pts: Vec<P> = Vec::new();
                    let mut i = 0.0;
                    while i <= steps {
                        let a = ((a0 + (sweep * i) / steps) * std::f64::consts::PI) / 180.0;
                        pts.push(P { x: center.x + radius * js::cos(a), y: center.y + radius * js::sin(a) });
                        i += 1.0;
                    }
                    for run in clip_polyline(&pts, false, bx) {
                        self.entities.push(with_shape(&e, Shape::Polyline { points: run, closed: false }));
                    }
                }
                Shape::Text { .. } => {
                    self.notes.add(text_note);
                    self.entities.push(e);
                }
            }
        }
    }

    /// read.ts's originOf: a transform-origin as a point in user units, None when it is not one.
    pub fn origin_of(&self, raw: &str) -> Option<P> {
        let words: Vec<&str> = js::trim(raw).split(js::is_space).filter(|w| !w.is_empty()).collect();
        if words.is_empty() || words.len() > 2 {
            return None;
        }
        let x = words[0];
        let y = words.get(1).copied().unwrap_or("center");
        let horizontal = |v: &str| -> Option<f64> {
            match v {
                "left" => Some(0.0),
                "center" => Some(self.vb.w / 2.0),
                "right" => Some(self.vb.w),
                _ => length_px(Some(v), self.vb.w, self.em),
            }
        };
        let vertical = |v: &str| -> Option<f64> {
            match v {
                "top" => Some(0.0),
                "center" => Some(self.vb.h / 2.0),
                "bottom" => Some(self.vb.h),
                _ => length_px(Some(v), self.vb.h, self.em),
            }
        };
        let ox = horizontal(x)?;
        let oy = vertical(y)?;
        Some(P { x: ox, y: oy })
    }

    /// read.ts's render: draws one element (its kinds, its clip and its effects) in the matrix, style and layer given.
    pub fn render(&mut self, i: usize, parent_m: M, parent: &CStyle, layer: &str, nest: usize, chain: &[String]) {
        if nest > MAX_DEPTH {
            return;
        }
        let el = self.doc.nodes[i];
        if let Some(colon) = el.name.find(':') {
            if &el.name[..colon] != "svg" {
                return;
            }
        }
        let name = local_of(&el.name).to_string();
        if SILENT.contains(&name.as_str()) {
            return;
        }
        if ANIMATION.contains(&name.as_str()) {
            self.notes.add("animation (not played)");
            return;
        }
        let decl = self.decl_of(i);
        if decl_get(&decl, "display") == Some("none") {
            return;
        }
        if name == "foreignObject" {
            self.skipped.add(&name);
            return;
        }
        if !RENDERED.contains(&name.as_str()) {
            self.skipped.add(&name);
            return;
        }
        let style = self.style_of(parent, &decl);
        // em, ex and the other font lengths of this element's own attributes are in its font size
        self.em = length_px(Some(&style.font_size), DEFAULT_FONT, self.em).unwrap_or(DEFAULT_FONT);
        // transform-origin turns the transform about a point of the viewBox (default 0 0, which is no change)
        let origin = decl_get(&decl, "transform-origin").and_then(|v| self.origin_of(v));
        let own = parse_transform(attr(el, "transform"));
        let m = match origin {
            Some(o) => mul(mul(parent_m, translate(o.x, o.y)), mul(own, translate(-o.x, -o.y))),
            None => mul(parent_m, own),
        };
        let mut noted: Vec<&str> = Vec::new();
        for (p, note) in EFFECT_NOTES {
            if let Some(v) = decl_get(&decl, p) {
                if v != "none" && !noted.contains(note) {
                    noted.push(note);
                    self.notes.add(note);
                }
            }
        }
        // the clip property of a viewport (a nested svg or an image) is not applied: resvg and rsvg-convert both draw it whole
        if (name == "svg" || name == "image") && attr(el, "clip").is_some_and(|c| js::trim(c) != "auto") {
            self.notes.add("clip property (not applied)");
        }
        // a clip-path that is a clipPath of one user-space rect is cut to the rect; any other to its region after the draw
        let clip = self.clip_rect_of(i, &decl, m);
        let start = self.entities.len();
        self.body(&name, i, m, &style, layer, nest, chain);
        match clip {
            ClipKind::General => self.clip_region_since(start, &decl, m),
            ClipKind::Box(b) => self.clip_since(start, b, TEXT_IN_CLIP),
            ClipKind::Nothing => {}
        }
    }

    /// read.ts's children: renders each child element of a container.
    pub fn children(&mut self, i: usize, m: M, style: &CStyle, layer: &str, nest: usize, chain: &[String]) {
        let kids = self.doc.children[i].clone();
        for c in kids {
            self.render(c, m, style, layer, nest, chain);
        }
    }

    /// read.ts's body: draws one element of the kinds render dispatches (groups, viewports, switch, use, text, image or a shape).
    pub fn body(&mut self, name: &str, i: usize, m: M, style: &CStyle, layer: &str, nest: usize, chain: &[String]) {
        let el = self.doc.nodes[i];
        if name == "g" || name == "a" {
            let mut child_layer = layer.to_string();
            if name == "g" && attr(el, "inkscape:groupmode") == Some("layer") {
                child_layer = attr(el, "inkscape:label").or(attr(el, "id")).unwrap_or(layer).to_string();
            } else if name == "g" && nest == 0 && attr(el, "id").is_some_and(|v| !v.is_empty()) {
                child_layer = attr(el, "id").unwrap_or(layer).to_string();
            }
            self.children(i, m, style, &child_layer, nest + 1, chain);
        } else if name == "svg" {
            let x = len(attr(el, "x"), self.vb.w, self.em, 0.0);
            let y = len(attr(el, "y"), self.vb.h, self.em, 0.0);
            let w = len(attr(el, "width"), self.vb.w, self.em, self.vb.w);
            let h = len(attr(el, "height"), self.vb.h, self.em, self.vb.h);
            let vb = parse_view_box(attr(el, "viewBox"));
            let par = attr(el, "preserveAspectRatio").unwrap_or("xMidYMid meet");
            let fit = match vb {
                Some(v) => view_box_matrix(v, w, h, par),
                None => ID,
            };
            let inner = mul(mul(m, translate(x, y)), fit);
            let start = self.entities.len();
            self.children(i, inner, style, layer, nest + 1, chain);
            self.clip_to_viewport(start, i, mul(m, translate(x, y)), w, h);
        } else if name == "switch" {
            let pick = self.doc.children[i].iter().copied().find(|&c| applies(self.doc.nodes[c]));
            if let Some(p) = pick {
                self.render(p, m, style, layer, nest + 1, chain);
            }
        } else if name == "use" {
            self.use_el(i, m, style, layer, nest, chain);
        } else if name == "text" {
            self.text(i, m, style, layer);
        } else if name == "image" {
            self.image(i, m, style, layer);
        } else {
            self.shape(name, el, m, style, layer);
        }
    }

    /// read.ts's use: its target drawn at the use's position, or a symbol drawn into the use's size.
    fn use_el(&mut self, i: usize, m: M, style: &CStyle, layer: &str, nest: usize, chain: &[String]) {
        let el = self.doc.nodes[i];
        let href = attr(el, "href").or(attr(el, "xlink:href")).unwrap_or("");
        if href.is_empty() || !href.starts_with('#') {
            self.notes.add("use of an external file (not followed)");
            return;
        }
        let id = &href[1..];
        let Some(target) = self.doc.ids.get(id).copied() else {
            self.notes.add("use target not found (not drawn)");
            return;
        };
        if chain.iter().any(|c| c.as_str() == id) {
            self.skipped.add("use (cycle)");
            return;
        }
        let mu = mul(m, translate(len(attr(el, "x"), self.vb.w, self.em, 0.0), len(attr(el, "y"), self.vb.h, self.em, 0.0)));
        let mut next = chain.to_vec();
        next.push(id.to_string());
        let tn = self.doc.nodes[target];
        if local_of(&tn.name) == "symbol" {
            let decl = self.decl_of(target);
            if decl_get(&decl, "display") == Some("none") {
                return;
            }
            let w = len(attr(el, "width"), self.vb.w, self.em, self.vb.w);
            let h = len(attr(el, "height"), self.vb.h, self.em, self.vb.h);
            let inner = match parse_view_box(attr(tn, "viewBox")) {
                Some(vb) => mul(mu, view_box_matrix(vb, w, h, attr(tn, "preserveAspectRatio").unwrap_or("xMidYMid meet"))),
                None => mu,
            };
            let start = self.entities.len();
            let sty = self.style_of(style, &decl);
            self.children(target, inner, &sty, layer, nest + 1, &next);
            self.clip_to_viewport(start, target, mu, w, h);
            return;
        }
        self.render(target, mu, style, layer, nest + 1, &next);
    }

    /// read.ts's image: its picture on its box, fitted by preserveAspectRatio, or its outline when no picture is given.
    pub fn image(&mut self, i: usize, m: M, style: &CStyle, layer: &str) {
        if !style.visible {
            return;
        }
        let el = self.doc.nodes[i];
        let href = js::trim(attr(el, "href").or(attr(el, "xlink:href")).unwrap_or(""));
        let mut bytes: Option<Vec<u8>> = None;
        let mut file = String::new();
        if href.to_lowercase().starts_with("data:") {
            match data_url_bytes(href) {
                None => {
                    self.notes.add("image data URL not read");
                    self.skipped.add("image");
                    return;
                }
                Some(d) => {
                    if d.mime != "image/svg+xml" {
                        bytes = Some(d.bytes);
                    }
                }
            }
        } else if !href.is_empty() {
            file = href_file_name(href);
            bytes = self.images.get(&file.to_uppercase()).cloned();
            if bytes.is_none() && !self.missing.contains(&file) {
                self.missing.push(file.clone());
            }
        }
        let nat: Option<PictureSize> = bytes.as_ref().and_then(|b| picture_size(b));
        // a missing width or height is the picture's own, kept in its proportion when the other is given
        let x = len(attr(el, "x"), self.vb.w, self.em, 0.0);
        let y = len(attr(el, "y"), self.vb.h, self.em, 0.0);
        let mut w = length_px(attr(el, "width"), self.vb.w, self.em);
        let mut h = length_px(attr(el, "height"), self.vb.h, self.em);
        if let Some(n) = nat {
            match (w, h) {
                (None, None) => {
                    w = Some(n.width);
                    h = Some(n.height);
                }
                (None, Some(hv)) => w = Some(hv * (n.width / n.height)),
                (Some(wv), None) => h = Some(wv * (n.height / n.width)),
                _ => {}
            }
        }
        let (w, h) = match (w, h) {
            (Some(w), Some(h)) if w > 0.0 && h > 0.0 => (w, h),
            _ => {
                self.skipped.add("image");
                return;
            }
        };
        // the picture's rectangle inside the box: the viewBox fit of its pixels (none stretches)
        let par = js::trim(attr(el, "preserveAspectRatio").unwrap_or("xMidYMid meet"));
        let fit = nat.map(|n| view_box_matrix(ViewBox { x: 0.0, y: 0.0, w: n.width, h: n.height }, w, h, par));
        let rect = match (nat, fit) {
            (Some(n), Some(f)) => Bx { x0: x + f[4], y0: y + f[5], x1: x + f[4] + n.width * f[0], y1: y + f[5] + n.height * f[3] },
            _ => Bx { x0: x, y0: y, x1: x + w, y1: y + h },
        };
        let bxb = Bx { x0: x, y0: y, x1: x + w, y1: y + h };
        let on_drawing = |r: Bx| -> Vec<P> {
            vec![apply_m(m, r.x0, r.y1), apply_m(m, r.x1, r.y1), apply_m(m, r.x1, r.y0), apply_m(m, r.x0, r.y0)]
        };
        if let (Some(data), Some(_)) = (bytes.as_ref(), nat) {
            // a slice overflows its box, which then cuts the picture
            let clip = if has_word_slice(par) && par.split(js::is_space).next().unwrap_or("") != "none" { Some(on_drawing(bxb)) } else { None };
            let shape = Shape::Picture { corners: on_drawing(rect), clip, file, bytes: data.clone() };
            self.push_ent("IMAGE", layer, shape, picture_style());
            return;
        }
        if let Some(data) = bytes {
            // a picture whose size is not in its header is stretched to its box
            self.push_ent("IMAGE", layer, Shape::Picture { corners: on_drawing(rect), clip: None, file, bytes: data }, picture_style());
            self.notes.add("image size not read (stretched to its box)");
            return;
        }
        // the picture is not given: its outline, in the element's colour
        self.skipped.add("image");
        let color = match parse_color(&style.color) {
            Some(Colour::Rgba(c)) => c.rgb as f64,
            _ => 0.0,
        };
        let ring = on_drawing(bxb);
        let mut points = ring.clone();
        points.push(ring[0]);
        let st = Style { color, weight: None, line_type: Value::Null, opacity: None, gradient: None };
        self.push_ent("IMAGE", layer, Shape::Polyline { points, closed: true }, st);
    }
}

fn picture_style() -> Style {
    Style { color: 0.0, weight: None, line_type: Value::Null, opacity: None, gradient: None }
}

/// An entity with the same type, layer and style and a new shape (read.ts's `{ ...e, shape }`).
fn with_shape(e: &Ent, shape: Shape) -> Ent {
    Ent { ty: e.ty.clone(), layer: e.layer.clone(), shape, style: e.style.clone() }
}

/// read.ts's parseSvgReport: the drawing (entities, skipped, mmPerUnit, missing images) and the notes, as the
/// reader's values. `images` are the pictures given beside the SVG, by upper-case base name.
pub fn parse_svg_report(text: &str, images: Vec<(String, Vec<u8>)>) -> Result<(Value, Counts), String> {
    let mut notes = Counts::default();
    let root = read_root(text, &mut notes)?;
    let mut r = set_up(&root, notes);
    r.images = images.into_iter().collect::<HashMap<String, Vec<u8>>>();
    // the em size of a fresh read (the initial 16 px, before any element is read)
    r.em = DEFAULT_FONT;
    let root_node = r.doc.nodes[0];

    // the root's size and viewBox: the user units are the viewBox's, scaled to the size in millimetres
    let vb = parse_view_box(attr(root_node, "viewBox"));
    let size_of = |r: &Reader, raw: Option<&str>, dim: Option<f64>| -> f64 {
        let v = match raw {
            None => None,
            Some(s) if js::trim(s).ends_with('%') => None,
            Some(s) => length_px(Some(s), dim.unwrap_or(0.0), r.em),
        };
        match v {
            Some(v) if v > 0.0 => v,
            _ => dim.unwrap_or(300.0),
        }
    };
    let width = size_of(&r, attr(root_node, "width"), vb.map(|v| v.w));
    let height = size_of(&r, attr(root_node, "height"), vb.map(|v| v.h));
    let view = vb.unwrap_or(ViewBox { x: 0.0, y: 0.0, w: width, h: height });
    let par_raw = js::trim(attr(root_node, "preserveAspectRatio").unwrap_or("xMidYMid meet")).to_string();
    let par: Vec<&str> = par_raw.split(js::is_space).collect();
    let sx = width / view.w;
    let sy = height / view.h;
    let none = par[0] == "none";
    let s = if none {
        sx.min(sy)
    } else if par.contains(&"slice") {
        sx.max(sy)
    } else {
        sx.min(sy)
    };
    let kx = if none { sx / s } else { 1.0 };
    let ky = if none { sy / s } else { 1.0 };
    r.vb = view;
    r.diag = ((view.w * view.w + view.h * view.h) / 2.0).sqrt();
    r.mm = s * MM_PER_PX;
    // user (x, y) to drawing units: origin at the viewBox's left, y up from its bottom. A viewBox aligned in a viewport
    // larger than it (the alignment of preserveAspectRatio, not `none`) starts that far in, from the viewport's corner
    let root0: M = if none {
        [kx, 0.0, 0.0, -ky, -view.x * kx, (view.y + view.h) * ky]
    } else {
        let align = if par[0] == "defer" { par.get(1).copied().unwrap_or("xMidYMid") } else { par[0] };
        let ax = if align.contains("xMin") { 0.0 } else if align.contains("xMax") { 1.0 } else { 0.5 };
        let ay = if align.contains("YMin") { 0.0 } else if align.contains("YMax") { 1.0 } else { 0.5 };
        let vh = height / s;
        let ox = (width / s - view.w) * ax;
        let oy = (vh - view.h) * ay;
        [1.0, 0.0, 0.0, -1.0, ox - view.x, view.y + vh - oy]
    };

    let root_style = r.style_of(&initial_style(), &r.decl_of(0));
    let m0 = mul(root0, parse_transform(attr(root_node, "transform")));
    // the root's own clip-path cuts everything drawn in it, in the root's user space
    let root_decl = r.decl_of(0);
    let root_clip = r.clip_rect_of(0, &root_decl, m0);
    let root_start = r.entities.len();
    r.children(0, m0, &root_style, "0", 0, &[]);
    match root_clip {
        ClipKind::General => r.clip_region_since(root_start, &root_decl, m0),
        ClipKind::Box(b) => r.clip_since(root_start, b, TEXT_IN_CLIP),
        ClipKind::Nothing => {}
    }

    let entities: Vec<Value> = r.entities.iter().map(crate::shapes::ent_value).collect();
    let mut drawing = Obj::new()
        .set("entities", entities)
        .set("meshes", Vec::<Value>::new())
        .set("solids", Vec::<Value>::new())
        .set("skipped", counts_obj(&r.skipped))
        .set("mmPerUnit", r.mm)
        .set("hiddenLayers", Vec::<Value>::new())
        .set("xrefs", Vec::<Value>::new());
    if !r.missing.is_empty() {
        drawing = drawing.set("missingImages", r.missing.clone());
    }
    Ok((Value::from(drawing), r.notes))
}
