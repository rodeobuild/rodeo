//! Curves and hair (read.ts's curve, hair, solidOf, objectSolid, profileQuarter, pointsScaledOrTilted, bezierEndTangents,
//! bezierPoints, nurbPoints and polyPoints): a legacy curve's splines as lines, its solids, and a hair object's curves.

use crate::bevel::{self, BevelFill, Profile, ProfilePoint, ProfileSpec, SolidSpec};
use crate::object::{Item, Mat};
use crate::read::{Reader, Ref, R};
use crate::scene::*;
use rodeo_format::js;
use rodeo_format::Obj;

pub const BEVEL_ROUND: f64 = 0.0;
pub const BEVEL_OBJECT: f64 = 1.0;
pub const BEVEL_PROFILE: f64 = 2.0;
pub const CU_POLY: f64 = 0.0;
pub const CU_BEZIER: f64 = 1.0;
pub const CU_NURBS: f64 = 4.0;
pub const CU_3D: i32 = 1;
pub const CU_FRONT: i32 = 2;
pub const CU_BACK: i32 = 4;
pub const CU_FILL_CAPS: i32 = 1 << 14;
pub const CU_NURB_CYCLIC: i32 = 1;
pub const HD_VECT: f64 = 2.0;

/// read.ts's reverseRing: a spline's points in reverse order, each point's x, y, z kept.
pub fn reverse_ring(pts: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(pts.len());
    let mut i = pts.len() as isize - 3;
    while i >= 0 {
        let u = i as usize;
        out.push(pts[u]);
        out.push(pts[u + 1]);
        out.push(pts[u + 2]);
        i -= 3;
    }
    out
}

/// A placed point list: each (x, y, z) of `flat` through the world matrix (the TypeScript's `placed` loop).
pub fn place(world: &Mat, flat: &[f64]) -> Vec<f64> {
    let mut placed = Vec::with_capacity(flat.len());
    let mut i = 0;
    while i < flat.len() {
        let (x, y, z) = (flat[i], flat.get(i + 1).copied().unwrap_or(f64::NAN), flat.get(i + 2).copied().unwrap_or(f64::NAN));
        for r in 0..3 {
            placed.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
        }
        i += 3;
    }
    placed
}

/// A spline's points (bezierPoints, nurbPoints or polyPoints) for its type, or None where it is not read.
fn spline_points(s: &mut Reader, nu: Ref, ty: f64, closed: bool) -> R<Option<Vec<f64>>> {
    if ty == CU_BEZIER {
        s.bezier_points(nu, closed)
    } else if ty == CU_POLY {
        s.poly_points(nu)
    } else if ty == CU_NURBS {
        s.nurb_points(nu)
    } else {
        Ok(None)
    }
}

impl Reader<'_> {
    /// A legacy curve's splines through their evaluated points, as lines, or its solid (read.ts's curve).
    pub fn curve(&mut self, ob: Ref, holder: &str, out: &mut Vec<Item>, hidden: bool) -> R<()> {
        let addr = self.ptr(ob, &["data"])?;
        let cu = match self.ref_of(addr, "Curve")? {
            Some(cu) => cu,
            None => return Ok(()),
        };
        // a bevel object or taper object shapes the curve from another object: the curve comes in as its line, and is counted
        let shaped = self.opt_ptr(cu, &["bevobj"])? != 0 || self.opt_ptr(cu, &["taperobj"])? != 0;
        let ext1 = self.num(cu, &["ext1"])?;
        let ext2 = self.num(cu, &["ext2"])?;
        if !shaped && (ext1 > 0.0 || ext2 > 0.0) {
            match self.solid_of(ob, cu, holder, ext1, ext2, hidden)? {
                Some(solid) => out.push(solid),
                None => self.leave("curve or surface"),
            }
            return Ok(());
        }
        // a bevel object (bevel_mode OBJECT, no taper object) makes the curve's solid, its profile being the bevel object's own points
        let bevobj = self.opt_ptr(cu, &["bevobj"])?;
        let taperobj = self.opt_ptr(cu, &["taperobj"])?;
        let object_solid = if bevobj != 0 && taperobj == 0 { self.object_solid(ob, cu, holder, hidden)? } else { None };
        match object_solid {
            Some(s) => out.push(s),
            None => {
                if self.opt_ptr(cu, &["bevobj"])? != 0 {
                    self.leave("bevel object");
                }
            }
        }
        if self.opt_ptr(cu, &["taperobj"])? != 0 {
            self.leave("taper object");
        }
        let world = self.world(ob, 0)?;
        // a curve that is not 3D (Blender's CU_3D flag clear) has no height: its points' z is taken as zero
        let flag = js::to_int32(self.num(cu, &["flag"])?);
        let flat = (flag & CU_3D) == 0;
        let mut unread = false;
        // a flat curve's fill (its FRONT or BACK bit): the region inside its closed splines, when every spline is closed
        let fill = flat && (flag & (CU_FRONT | CU_BACK)) != 0;
        let mut rings: Vec<Vec<f64>> = Vec::new();
        let mut all_closed = true;
        for nu in self.list(cu, &["nurb"], "Nurb")? {
            let ty = self.num(nu, &["type"])?;
            let closed = (js::to_int32(self.num(nu, &["flagu"])?) & CU_NURB_CYCLIC) != 0;
            let pts = spline_points(self, nu, ty, closed)?;
            let pts = match pts {
                Some(p) if !p.is_empty() => p,
                _ => {
                    unread = true;
                    continue;
                }
            };
            if closed {
                rings.push(pts.iter().enumerate().map(|(i, &v)| if i % 3 == 2 && flat { 0.0 } else { v }).collect());
            } else {
                all_closed = false;
            }
            let mut flat_pts: Vec<f64> = Vec::with_capacity(pts.len());
            let mut i = 0;
            while i < pts.len() {
                flat_pts.push(pts[i]);
                flat_pts.push(pts[i + 1]);
                flat_pts.push(if flat { 0.0 } else { pts[i + 2] });
                i += 3;
            }
            let placed = place(&world, &flat_pts);
            let mut line = Obj::new().set("points", rodeo_format::Value::Nums(placed)).set("closed", closed);
            if hidden {
                line = line.set("tag", HIDDEN_TAG);
            }
            self.lines.push(line);
        }
        if fill && all_closed && !rings.is_empty() {
            match bevel::fill_faces(&rings) {
                Some(tris) if !tris.is_empty() => {
                    let name = self.name_of(ob)?;
                    let key = self.surface_key(ob, cu)?;
                    let mut part = self.part_of(&name, key, &mut |_s| Ok(false), None)?;
                    for f in &tris {
                        let placed = place(&world, f);
                        part.faces.push(placed);
                    }
                    if hidden {
                        part.tag = Some(HIDDEN_TAG.to_string());
                    }
                    out.push(Item { holder: holder.to_string(), parts: vec![part] });
                }
                _ => self.leave("curve or surface"),
            }
        }
        if unread {
            self.leave("curve or surface");
        }
        Ok(())
    }

    /// A hair object's curves, each with two or more points, as 3D polylines in the object's world space (read.ts's hair).
    pub fn hair(&mut self, ob: Ref, hidden: bool) -> R<()> {
        let addr = self.ptr(ob, &["data"])?;
        let hc = match self.ref_of(addr, "Curves")? {
            Some(hc) => hc,
            None => {
                self.leave("hair curves");
                return Ok(());
            }
        };
        let geo = self.sub(hc, &["geometry"])?;
        let points = self.num(geo, &["point_size"])?;
        let curves = self.num(geo, &["curve_size"])?;
        let pos = self.layer(geo, &["point_data"], "position")?;
        let offs_addr = self.ptr(geo, &["curve_offsets"])?;
        let offs = self.raw(offs_addr);
        let (pos, offs) = match (pos, offs) {
            (Some(p), Some(o)) if curves >= 1.0 => (p, o),
            _ => {
                self.leave("hair curves");
                return Ok(());
            }
        };
        let off = self.ints(Some(offs), curves + 1.0)?;
        if off.get(curves as usize).copied().map(|v| v as f64) != Some(points) {
            self.leave("hair curves");
            return Ok(());
        }
        let world = self.world(ob, 0)?;
        for c in 0..curves as usize {
            let a = off[c] as f64;
            let b = off[c + 1] as f64;
            if b - a < 2.0 {
                self.leave("hair curve with one point");
                continue;
            }
            let mut placed: Vec<f64> = Vec::new();
            let mut p = a as usize;
            while (p as f64) < b {
                let x = self.f32_at(pos.at + 12 * p)?;
                let y = self.f32_at(pos.at + 12 * p + 4)?;
                let z = self.f32_at(pos.at + 12 * p + 8)?;
                for r in 0..3 {
                    placed.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
                }
                p += 1;
            }
            let mut line = Obj::new().set("points", rodeo_format::Value::Nums(placed)).set("closed", false);
            if hidden {
                line = line.set("tag", HIDDEN_TAG);
            }
            self.lines.push(line);
        }
        Ok(())
    }

    /// A curve's solid as Blender makes it: a round bevel, or a profile bevel, with or without an extrusion (read.ts's solidOf).
    /// None where the solid is not one of these, so the caller counts it and draws nothing.
    pub fn solid_of(&mut self, ob: Ref, cu: Ref, holder: &str, ext1: f64, ext2: f64, hidden: bool) -> R<Option<Item>> {
        let flag = js::to_int32(self.num(cu, &["flag"])?);
        // a file from before the profile bevel (2.90) has no bevel_mode: its bevel is round
        let bevel_mode = if self.has(cu, &["bevel_mode"]) { self.num(cu, &["bevel_mode"])? } else { BEVEL_ROUND };
        // a bevel by object is not made here (its shape is another object's curve)
        if bevel_mode != BEVEL_ROUND && bevel_mode != BEVEL_PROFILE {
            return Ok(None);
        }
        let is3d = (flag & CU_3D) != 0;
        let caps = (flag & CU_FILL_CAPS) != 0;
        let fill = if (flag & CU_FRONT) != 0 && (flag & CU_BACK) != 0 {
            BevelFill::Half
        } else if (flag & CU_FRONT) != 0 {
            BevelFill::Front
        } else if (flag & CU_BACK) != 0 {
            BevelFill::Back
        } else {
            BevelFill::Full
        };
        let resolution = self.num(cu, &["bevresol"])?;
        // a profile bevel's quarter: its sampled points, which take the round's place (None where the profile is not read)
        let mut profile: Option<Vec<(f64, f64)>> = None;
        if bevel_mode == BEVEL_PROFILE {
            match self.profile_quarter(cu, resolution)? {
                Some(q) => profile = Some(q),
                None => return Ok(None),
            }
        }
        let world = self.world(ob, 0)?;
        let mut faces: Vec<Vec<f64>> = Vec::new();
        // a flat curve's closed splines, as the rings their bevel's back and front fills are made of
        let mut back_rings: Vec<Vec<f64>> = Vec::new();
        let mut front_rings: Vec<Vec<f64>> = Vec::new();
        // each spline's points and whether it is closed, read first
        struct Spline {
            pts: Vec<f64>,
            tangents: Option<Vec<f64>>,
            closed: bool,
        }
        let mut splines: Vec<Spline> = Vec::new();
        for nu in self.list(cu, &["nurb"], "Nurb")? {
            let ty = self.num(nu, &["type"])?;
            let closed = (js::to_int32(self.num(nu, &["flagu"])?) & CU_NURB_CYCLIC) != 0;
            let raw = spline_points(self, nu, ty, closed)?;
            let raw = match raw {
                Some(r) if r.len() >= 6 => r,
                _ => return Ok(None),
            };
            // a point's radius or tilt changes its profile or its frame (Blender interpolates them along the spline); not made here
            if self.points_scaled_or_tilted(nu, ty)? {
                return Ok(None);
            }
            // a curve that is not 3D has no height: its points' z is taken as zero, as the line of curve() takes it
            let pts: Vec<f64> = if is3d { raw } else { raw.iter().enumerate().map(|(i, &v)| if i % 3 == 2 { 0.0 } else { v }).collect() };
            let tangents = if ty == CU_BEZIER { self.bezier_end_tangents(nu, closed, pts.len() / 3)? } else { None };
            splines.push(Spline { pts, tangents, closed });
        }
        // Blender's bevel list of a closed flat spline is reversed in some cases
        let closed_rings: Vec<Vec<f64>> = splines.iter().filter(|s| s.closed).map(|s| s.pts.clone()).collect();
        let reversed = if is3d { Vec::new() } else { bevel::bevel_reversed(&closed_rings) };
        let mut k = 0usize;
        for sp in &splines {
            let mut pts = sp.pts.clone();
            if !is3d && sp.closed {
                let r = reversed.get(k).copied().unwrap_or(false);
                k += 1;
                if r {
                    pts = reverse_ring(&pts);
                }
            }
            let spec = SolidSpec {
                closed: sp.closed,
                is3d,
                radius: ext2,
                resolution: resolution as i64,
                caps,
                extrude: ext1,
                fill: Some(fill),
                tangents: sp.tangents.as_deref(),
                profile: profile.as_deref(),
                section: None,
            };
            let sweep = match bevel::solid_sweep(&pts, &spec) {
                Some(s) => s,
                None => return Ok(None),
            };
            for f in sweep.faces {
                faces.push(f);
            }
            if sp.closed {
                back_rings.push(sweep.first);
                front_rings.push(sweep.last);
            }
        }
        // a flat curve's fill: the closed splines' region at the bottom (BACK) and top (FRONT) of the bevel
        if !is3d {
            let mut fills: Vec<Vec<Vec<f64>>> = Vec::new();
            if (flag & CU_BACK) != 0 && !back_rings.is_empty() {
                fills.push(back_rings.clone());
            }
            if (flag & CU_FRONT) != 0 && !front_rings.is_empty() {
                fills.push(front_rings.clone());
            }
            for rings in &fills {
                match bevel::fill_faces(rings) {
                    None => return Ok(None),
                    Some(tris) => {
                        for f in tris {
                            faces.push(f);
                        }
                    }
                }
            }
        }
        if faces.is_empty() {
            return Ok(None);
        }
        let placed_faces: Vec<Vec<f64>> = faces.iter().map(|f| place(&world, f)).collect();
        let name = self.name_of(ob)?;
        let key = self.surface_key(ob, cu)?;
        let mut part = self.part_of(&name, key, &mut |_s| Ok(false), None)?;
        part.faces.extend(placed_faces);
        if hidden {
            part.tag = Some(HIDDEN_TAG.to_string());
            self.hidden_count += 1;
        }
        Ok(Some(Item { holder: holder.to_string(), parts: vec![part] }))
    }

    /// A bevel object's solid (read.ts's objectSolid): each spline of the bevel object is the profile.
    pub fn object_solid(&mut self, ob: Ref, cu: Ref, holder: &str, hidden: bool) -> R<Option<Item>> {
        // a file from before the bevel mode (2.90) has none: a curve with a bevel object is bevelled by it then
        let mode = if self.has(cu, &["bevel_mode"]) { self.num(cu, &["bevel_mode"])? } else { BEVEL_OBJECT };
        if mode != BEVEL_OBJECT {
            return Ok(None);
        }
        let bo_addr = self.ptr(cu, &["bevobj"])?;
        let bo = self.ref_of(bo_addr, "Object")?;
        let bcu = match bo {
            Some(b) => {
                let a = self.ptr(b, &["data"])?;
                self.ref_of(a, "Curve")?
            }
            None => None,
        };
        let (bo, bcu) = match (bo, bcu) {
            (Some(b), Some(c)) => (b, c),
            _ => return Ok(None),
        };
        // a bevel object with its own bevel or extrusion is not used by Blender, so the curve has no solid here
        if self.num(bcu, &["ext1"])? != 0.0 || self.num(bcu, &["ext2"])? != 0.0 {
            return Ok(None);
        }
        let fv = self.floats(bo, &["size"], 3)?;
        let (facx, facy) = (fv[0], fv[1]);
        let flag = js::to_int32(self.num(cu, &["flag"])?);
        let is3d = (flag & CU_3D) != 0;
        let caps = (flag & CU_FILL_CAPS) != 0;
        // the profiles: one for each of the bevel object's splines, in its own space
        let mut profiles: Vec<Profile> = Vec::new();
        for nu in self.list(bcu, &["nurb"], "Nurb")? {
            let ty = self.num(nu, &["type"])?;
            let closed = (js::to_int32(self.num(nu, &["flagu"])?) & CU_NURB_CYCLIC) != 0;
            let raw = spline_points(self, nu, ty, closed)?;
            let raw = match raw {
                Some(r) if r.len() >= 6 => r,
                _ => return Ok(None),
            };
            if self.points_scaled_or_tilted(nu, ty)? {
                return Ok(None);
            }
            let mut pts: Vec<(f64, f64)> = Vec::new();
            let mut i = 0;
            while i < raw.len() {
                pts.push((-raw[i] * facx, raw[i + 1] * facy));
                i += 3;
            }
            profiles.push(Profile { pts, closed });
        }
        if profiles.is_empty() {
            return Ok(None);
        }
        let world = self.world(ob, 0)?;
        let mut faces: Vec<Vec<f64>> = Vec::new();
        for nu in self.list(cu, &["nurb"], "Nurb")? {
            let ty = self.num(nu, &["type"])?;
            let closed = (js::to_int32(self.num(nu, &["flagu"])?) & CU_NURB_CYCLIC) != 0;
            let raw = spline_points(self, nu, ty, closed)?;
            let raw = match raw {
                Some(r) if r.len() >= 6 => r,
                _ => return Ok(None),
            };
            if self.points_scaled_or_tilted(nu, ty)? {
                return Ok(None);
            }
            let pts: Vec<f64> = if is3d { raw } else { raw.iter().enumerate().map(|(i, &v)| if i % 3 == 2 { 0.0 } else { v }).collect() };
            let tangents = if ty == CU_BEZIER { self.bezier_end_tangents(nu, closed, pts.len() / 3)? } else { None };
            for section in &profiles {
                let spec = SolidSpec {
                    closed,
                    is3d,
                    radius: 0.0,
                    resolution: 0,
                    caps,
                    extrude: 0.0,
                    fill: Some(BevelFill::Full),
                    tangents: tangents.as_deref(),
                    profile: None,
                    section: Some(section),
                };
                match bevel::solid_sweep(&pts, &spec) {
                    None => return Ok(None),
                    Some(sweep) => faces.extend(sweep.faces),
                }
            }
        }
        if faces.is_empty() {
            return Ok(None);
        }
        let name = self.name_of(ob)?;
        let key = self.surface_key(ob, cu)?;
        let mut part = self.part_of(&name, key, &mut |_s| Ok(false), None)?;
        for f in &faces {
            part.faces.push(place(&world, f));
        }
        if hidden {
            part.tag = Some(HIDDEN_TAG.to_string());
            self.hidden_count += 1;
        }
        Ok(Some(Item { holder: holder.to_string(), parts: vec![part] }))
    }

    /// A profile bevel's quarter: the profile's sampled points at unit size, the first (1, 0) as Blender sets it (read.ts's
    /// profileQuarter). None where the profile is not there or its segment count is not the resolution's.
    pub fn profile_quarter(&mut self, cu: Ref, resolution: f64) -> R<Option<Vec<(f64, f64)>>> {
        if !self.has(cu, &["bevel_profile"]) {
            return Ok(None);
        }
        let addr = self.ptr(cu, &["bevel_profile"])?;
        let cp = match self.ref_of(addr, "CurveProfile")? {
            Some(cp) => cp,
            None => return Ok(None),
        };
        let n = self.num(cp, &["path_len"])?;
        if n < 2.0 || self.num(cp, &["segments_len"])? != resolution + 1.0 {
            return Ok(None);
        }
        let path = self.ptr(cp, &["path"])?;
        let mut points: Vec<ProfilePoint> = Vec::new();
        let mut i = 0usize;
        while (i as f64) < n {
            let r = match self.array_at(path, "CurveProfilePoint", i)? {
                Some(r) => r,
                None => return Ok(None),
            };
            let h1 = self.floats(r, &["h1_loc"], 2)?;
            let h2 = self.floats(r, &["h2_loc"], 2)?;
            points.push(ProfilePoint {
                x: self.num(r, &["x"])?,
                y: self.num(r, &["y"])?,
                h1: self.num(r, &["h1"])?,
                h2: self.num(r, &["h2"])?,
                h1_loc: [h1[0], h1[1]],
                h2_loc: [h2[0], h2[1]],
            });
            i += 1;
        }
        let flag = js::to_int32(self.num(cp, &["flag"])?);
        let spec = ProfileSpec {
            points,
            straight_edges: (flag & bevel::PROF_SAMPLE_STRAIGHT_EDGES as i32) != 0,
            even_lengths: (flag & bevel::PROF_SAMPLE_EVEN_LENGTHS as i32) != 0,
            segments: (resolution + 1.0) as i64,
        };
        let segs = match bevel::curve_profile_segments(&spec) {
            Some(s) => s,
            None => return Ok(None),
        };
        Ok(Some(segs.iter().enumerate().map(|(i, s)| if i == 0 { (1.0, 0.0) } else { (s.x, s.y) }).collect()))
    }

    /// Whether any of a spline's points has a radius other than 1 or a tilt other than 0 (read.ts's pointsScaledOrTilted).
    pub fn points_scaled_or_tilted(&self, nu: Ref, ty: f64) -> R<bool> {
        let n = self.num(nu, &["pntsu"])?;
        let bezier = ty == CU_BEZIER;
        let addr = self.ptr(nu, &[if bezier { "bezt" } else { "bp" }])?;
        let mut i = 0usize;
        while (i as f64) < n {
            let r = match self.array_at(addr, if bezier { "BezTriple" } else { "BPoint" }, i)? {
                Some(r) => r,
                None => return Ok(true),
            };
            let radius = self.num(r, &["radius"])?;
            let tilt = if self.has(r, &["tilt"]) {
                self.num(r, &["tilt"])?
            } else if self.has(r, &["alfa"]) {
                self.num(r, &["alfa"])?
            } else {
                0.0
            };
            if radius != 1.0 || tilt != 0.0 {
                return Ok(true);
            }
            i += 1;
        }
        Ok(false)
    }

    /// The tangents Blender's bevel takes at a Bezier spline's end points (read.ts's bezierEndTangents). NaN elsewhere.
    pub fn bezier_end_tangents(&self, nu: Ref, closed: bool, points: usize) -> R<Option<Vec<f64>>> {
        let n = self.num(nu, &["pntsu"])?;
        let bz = self.ptr(nu, &["bezt"])?;
        if n < 2.0 || bz == 0 {
            return Ok(None);
        }
        let mut out = vec![f64::NAN; 3 * points];
        if closed {
            return Ok(Some(out));
        }
        let first = self.array_at(bz, "BezTriple", 0)?;
        let last = self.array_at(bz, "BezTriple", (n - 1.0) as usize)?;
        let (first, last) = match (first, last) {
            (Some(f), Some(l)) => (f, l),
            _ => return Ok(None),
        };
        let fv = self.floats(first, &["vec"], 9)?;
        let lv = self.floats(last, &["vec"], 9)?;
        for k in 0..3 {
            out[k] = fv[6 + k] - fv[3 + k];
            out[3 * (points - 1) + k] = lv[3 + k] - lv[k];
        }
        Ok(Some(out))
    }

    /// A Bezier spline's points: each curved segment at its resolution, a straight one as its start only, then the last key
    /// when open (read.ts's bezierPoints).
    pub fn bezier_points(&self, nu: Ref, closed: bool) -> R<Option<Vec<f64>>> {
        let n = self.num(nu, &["pntsu"])?;
        let res = js::max(1.0, self.num(nu, &["resolu"])?);
        let bz = self.ptr(nu, &["bezt"])?;
        if n < 2.0 || bz == 0 {
            return Ok(None);
        }
        let count = n as usize;
        let at = |i: usize| -> R<Option<Ref>> { self.array_at(bz, "BezTriple", i) };
        let mut out: Vec<f64> = Vec::new();
        let segs = if closed { count } else { count - 1 };
        for i in 0..segs {
            let a = match at(i)? {
                Some(a) => a,
                None => return Ok(None),
            };
            let b = match at((i + 1) % count)? {
                Some(b) => b,
                None => return Ok(None),
            };
            // a BezTriple's vec[3][3]: the left handle, the key, the right handle
            let av = self.floats(a, &["vec"], 9)?;
            let bv = self.floats(b, &["vec"], 9)?;
            let p0 = &av[3..6];
            let p1 = &av[6..9];
            let p2 = &bv[0..3];
            let p3 = &bv[3..6];
            let straight = self.num(a, &["h2"])? == HD_VECT && self.num(b, &["h1"])? == HD_VECT;
            let steps = if straight { 1.0 } else { res };
            let mut j = 0.0f64;
            while j < steps {
                let t = j / steps;
                let u = 1.0 - t;
                for k in 0..3 {
                    out.push(u * u * u * p0[k] + 3.0 * u * u * t * p1[k] + 3.0 * u * t * t * p2[k] + t * t * t * p3[k]);
                }
                j += 1.0;
            }
        }
        if !closed {
            let last = match at(count - 1)? {
                Some(l) => l,
                None => return Ok(None),
            };
            let lv = self.floats(last, &["vec"], 9)?;
            out.extend_from_slice(&lv[3..6]);
        }
        Ok(Some(out))
    }

    /// A NURBS spline's points, through the evaluation in nurbCurvePoints (read.ts's nurbPoints).
    pub fn nurb_points(&self, nu: Ref) -> R<Option<Vec<f64>>> {
        if self.num(nu, &["pntsv"])? > 1.0 {
            return Ok(None);
        }
        let n = self.num(nu, &["pntsu"])?;
        let bp = self.ptr(nu, &["bp"])?;
        if n < 2.0 || bp == 0 {
            return Ok(None);
        }
        let mut flat: Vec<f64> = Vec::new();
        let mut i = 0usize;
        while (i as f64) < n {
            let r = match self.array_at(bp, "BPoint", i)? {
                Some(r) => r,
                None => return Ok(None),
            };
            flat.extend(self.floats(r, &["vec"], 4)?);
            i += 1;
        }
        let order = self.num(nu, &["orderu"])?;
        let flagu = self.num(nu, &["flagu"])?;
        let resolu = js::max(1.0, self.num(nu, &["resolu"])?);
        Ok(crate::nurb::nurb_curve_points(&flat, order, flagu, resolu))
    }

    /// A poly spline's points: each BPoint's x, y and z (read.ts's polyPoints).
    pub fn poly_points(&self, nu: Ref) -> R<Option<Vec<f64>>> {
        let n = self.num(nu, &["pntsu"])?;
        let bp = self.ptr(nu, &["bp"])?;
        if n < 2.0 || bp == 0 {
            return Ok(None);
        }
        let mut out: Vec<f64> = Vec::new();
        let mut i = 0usize;
        while (i as f64) < n {
            let r = match self.array_at(bp, "BPoint", i)? {
                Some(r) => r,
                None => return Ok(None),
            };
            out.extend(self.floats(r, &["vec"], 3)?);
            i += 1;
        }
        Ok(Some(out))
    }
}

