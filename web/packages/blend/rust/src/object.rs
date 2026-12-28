//! One scene object and what it becomes (read.ts's lamp and object): a mesh's parts, its loose edges as lines, a curve,
//! hair, a camera, a lamp, or what is left out and counted. Step for step.

use crate::read::{Reader, Ref, R};
use crate::scene::*;
pub(crate) use crate::scene::Item;
use rodeo_format::js;
use rodeo_subdiv::smooth_levels;
use crate::mesh::{typed_len, CD_MEDGE};
use rodeo_format::{Obj, Value};

/// A mesh read for its parts: the corners' vertices, the faces' offsets and materials (read.ts's MeshData, in its arrays).
pub struct MeshData {
    pub nv: usize,
    pub faces: usize,
    /// x, y, z per vertex, in the object's own space
    pub verts: Vec<f64>,
    /// first corner of each face, and one past its last (faces + 1 entries)
    pub offsets: Vec<i64>,
    /// the vertex each corner is at
    pub corners: Vec<i64>,
    /// each face's material slot, when the mesh has more than one
    pub mats: Option<Vec<i64>>,
}

/// The UV map of a mesh, read once for an object's faces (read.ts's `uv`: undefined until read, then null or the array).
#[derive(Default)]
pub struct UvCell {
    pub done: bool,
    pub value: Option<Vec<f64>>,
}

/// Whether a mesh has a UV map to place a picture on, reading it once (read.ts's uvMap, as the `textured` check takes it).
pub fn uv_bool(s: &mut Reader, cell: &mut UvCell, me: Ref, nl: usize) -> R<bool> {
    if !cell.done {
        cell.value = s.uvs(me, nl)?;
        cell.done = true;
    }
    Ok(cell.value.is_some())
}

/// A 4 × 4 matrix, row by row (m[row * 4 + col]).
pub type Mat = [f64; 16];

pub const IDENT: Mat = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

fn point_of(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

impl Reader<'_> {
    /// A lamp: a point light, a sun or a spot, placed by its world matrix (read.ts's lamp).
    pub fn lamp(&mut self, ob: Ref) -> R<()> {
        let addr = self.ptr(ob, &["data"])?;
        let la = match self.ref_of(addr, "Lamp")? {
            Some(la) => la,
            None => return Ok(()),
        };
        // a constraint moves the lamp in ways that are not run here, so the lamp is counted, not placed
        if !self.list(ob, &["constraints"], "bConstraint")?.is_empty() {
            self.leave("unapplied constraint");
            return Ok(());
        }
        let ty = self.num(la, &["type"])?;
        if ty != LA_LOCAL && ty != LA_SUN && ty != LA_SPOT {
            self.leave("area light");
            return Ok(());
        }
        let world = self.world(ob, 0)?;
        let energy = self.num(la, &["energy"])?;
        let at = [world[3], world[7], world[11]];
        // Blender keeps a lamp's colour in scene-linear values; a light's colour is sRGB, as a picker shows it
        let r = to_srgb(self.num(la, &["r"])?);
        let g = to_srgb(self.num(la, &["g"])?);
        let b = to_srgb(self.num(la, &["b"])?);
        let name = self.name_of(ob)?;
        let brightness = if energy <= 10.0 { energy } else { 1.0 };
        let color = Rgb { r, g, b };
        let base = |kind: &str| -> Obj {
            Obj::new()
                .set("kind", kind)
                .set("name", name.as_str())
                .set("on", true)
                .set("brightness", brightness)
                .set("at", point_of(&at))
                .set("color", color.to_value())
        };
        if ty == LA_LOCAL {
            let o = base("point");
            self.lights.push(o);
            return Ok(());
        }
        // the object's own -Z axis (the third column of its world matrix, negated)
        let mut len = rodeo_format::js::hypot3(world[2], world[6], world[10]);
        if len == 0.0 || len.is_nan() {
            len = 1.0;
        }
        let direction = [-world[2] / len, -world[6] / len, -world[10] / len];
        if ty == LA_SUN {
            let o = base("directional").set("direction", point_of(&direction));
            self.lights.push(o);
            return Ok(());
        }
        // a spot's size is its full cone angle; its beam is that cone less the blend's soft edge
        let spread = self.num(la, &["spotsize"])?;
        let beam = spread * (1.0 - self.num(la, &["spotblend"])?);
        let o = base("spot").set("direction", point_of(&direction)).set("spread", spread).set("beam", beam);
        self.lights.push(o);
        Ok(())
    }

    /// Reads one scene object: a mesh's parts, or what is left out of them (read.ts's object).
    pub fn object(&mut self, ob: Ref, holder: &str, out: &mut Vec<Item>) -> R<()> {
        let id = self.sub(ob, &["id"])?;
        if self.ptr(id, &["lib"])? != 0 {
            self.leave("linked object");
            return Ok(());
        }
        let ty = self.num(ob, &["type"])?;
        if ty == OB_EMPTY {
            let transflag = self.num(ob, &["transflag"])?;
            let dup = (js::to_int32(transflag) & OB_DUPLICOLLECTION) != 0;
            if dup && self.opt_ptr(ob, &["dup_group", "instance_collection"])? != 0 {
                self.leave("collection instance");
            } else if self.force_field(ob)? {
                self.leave("force field");
            }
            return Ok(());
        }
        let hidden = self.hidden_in(ob)?;
        if ty == OB_CURVE {
            let n = self.lines.len();
            self.curve(ob, holder, out, hidden)?;
            if hidden && self.lines.len() > n {
                self.hidden_count += 1;
                for i in n..self.lines.len() {
                    let l = self.lines[i].clone().set("tag", HIDDEN_TAG);
                    self.lines[i] = l;
                }
            }
            return Ok(());
        }
        if ty == OB_CURVES {
            let n = self.lines.len();
            self.hair(ob, hidden)?;
            if hidden && self.lines.len() > n {
                self.hidden_count += 1;
                for i in n..self.lines.len() {
                    let l = self.lines[i].clone().set("tag", HIDDEN_TAG);
                    self.lines[i] = l;
                }
            }
            return Ok(());
        }
        if ty == OB_CAMERA {
            return self.camera(ob);
        }
        if ty == OB_LAMP {
            let n = self.lights.len();
            self.lamp(ob)?;
            // a lamp hidden in Blender comes in switched off, and is counted
            if hidden && self.lights.len() > n {
                self.hidden_count += 1;
                for i in n..self.lights.len() {
                    let l = self.lights[i].clone().set("on", false);
                    self.lights[i] = l;
                }
            }
            return Ok(());
        }
        // a text's evaluated outline is not stored in the file, so it is counted, not drawn
        if ty == OB_FONT {
            self.leave("text");
            return Ok(());
        }
        if ty == OB_SURFACE {
            return self.surface_object(ob, holder, out, hidden);
        }
        if ty == OB_MBALL {
            // a metaball's surface is made from its elements, which are not drawn: each element is counted
            let addr = self.ptr(ob, &["data"])?;
            let mb = self.ref_of(addr, "MetaBall")?;
            let n = match mb {
                Some(mb) => self.list(mb, &["elems"], "MetaElem")?.len(),
                None => 0,
            };
            if n > 0 {
                self.add_skipped("metaball element", n as f64);
            } else {
                self.leave("metaball");
            }
            return Ok(());
        }
        // LEFT_OUT, then KINDS_LEFT_OUT
        let kind: Option<&str> = if ty == 2.0 {
            Some("curve or surface")
        } else if ty == 26.0 || ty == 30.0 {
            Some("grease pencil")
        } else if ty == 28.0 {
            Some("point cloud")
        } else if ty == 29.0 {
            Some("volume")
        } else if ty == OB_SPEAKER {
            Some("speaker")
        } else if ty == OB_LIGHTPROBE {
            Some("light probe")
        } else if ty == OB_LATTICE {
            Some("lattice")
        } else if ty == OB_ARMATURE {
            Some("armature")
        } else {
            None
        };
        if let Some(kind) = kind {
            self.leave(kind);
            return Ok(());
        }
        if ty != OB_MESH {
            self.leave("other object");
            return Ok(());
        }
        let addr = self.ptr(ob, &["data"])?;
        let me = match self.ref_of(addr, "Mesh")? {
            Some(me) => me,
            None => return Ok(()),
        };
        let modifiers = self.sub(ob, &["modifiers"])?;
        let smooth = self.subsurf(ob)?;
        // a Subdivision Surface that is applied here is not one left out; any other modifier still is
        if self.ptr(modifiers, &["first"])? != 0 && !smooth.is_some_and(|s| s.alone) {
            self.leave("unapplied modifier");
        }
        let constraints = self.sub(ob, &["constraints"])?;
        if self.ptr(constraints, &["first"])? != 0 {
            self.leave("unapplied constraint");
        }

        let m = self.mesh_data(me)?;
        let world = self.world(ob, 0)?;
        let mut wv = vec![0.0f64; 3 * m.nv];
        for v in 0..m.nv {
            let (x, y, z) = (m.verts[3 * v], m.verts[3 * v + 1], m.verts[3 * v + 2]);
            for r in 0..3 {
                wv[3 * v + r] = world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3];
            }
        }
        // edges no face uses come in as lines, chained where they share vertices
        let chains = self.loose_chains(me, &m)?;
        match &chains {
            None => self.leave("loose edges not read"),
            Some(chains) => {
                for chain in chains {
                    let mut points: Vec<f64> = Vec::with_capacity(chain.len() * 3);
                    for &v in chain {
                        points.push(wv[3 * v]);
                        points.push(wv[3 * v + 1]);
                        points.push(wv[3 * v + 2]);
                    }
                    let mut line = Obj::new().set("points", Value::Nums(points)).set("closed", false);
                    if hidden {
                        line = line.set("tag", HIDDEN_TAG);
                    }
                    self.lines.push(line);
                }
            }
        }

        let slots = self.slots(ob, me)?;
        let name = self.name_of(ob)?;
        let mut parts: Vec<Part> = Vec::new();
        let mut by_key: PartKeys = PartKeys::new();
        // the mesh's UV map is read once, and only when a slot's picture needs it
        let mut uv = UvCell::default();
        let nl = m.corners.len();
        // a colour attribute colours each face, except a face whose material shows a picture
        let colours = self.face_colours(me, &m)?;
        // a face's slot is clamped to the object's slots, as Blender clamps it on load
        let key_of = |f: usize| -> u64 {
            let slot = match &m.mats {
                Some(mats) if !slots.is_empty() => (slots.len() as i64 - 1).min(0.max(mats[f])) as usize,
                _ => 0,
            };
            if slots.is_empty() { 0 } else { slots[slot] }
        };
        let pairs_of = |f: usize, map: &[f64]| -> Vec<f64> {
            let mut pairs = Vec::new();
            for c in m.offsets[f]..m.offsets[f + 1] {
                pairs.push(map[2 * c as usize]);
                pairs.push(map[2 * c as usize + 1]);
            }
            pairs
        };
        // a face's corners as vertex numbers, or None for one that isn't whole
        let ring_of = |f: usize| -> Option<Vec<usize>> {
            let (a, z) = (m.offsets[f], m.offsets[f + 1]);
            if z - a < 3 {
                return None;
            }
            (a..z)
                .map(|c| {
                    let v = if c >= 0 && (c as usize) < m.corners.len() { m.corners[c as usize] } else { -1 };
                    if v < 0 || v as usize >= m.nv { None } else { Some(v as usize) }
                })
                .collect()
        };
        let mut levels = 0.0;
        let mut of: Vec<usize> = Vec::new();
        let mut rings: Vec<Vec<usize>> = Vec::new();
        if let Some(smooth) = smooth {
            for f in 0..m.faces {
                if let Some(ring) = ring_of(f) {
                    of.push(f);
                    rings.push(ring);
                }
            }
            let sides: usize = rings.iter().map(|r| r.len()).sum();
            levels = smooth_levels(sides as f64, smooth.levels, self.room);
            if levels != 0.0 {
                self.room -= sides as f64 * 4f64.powf(levels - 1.0);
            } else if sides != 0 {
                self.leave("smooth mesh kept as its cage");
            }
        }
        // the faces to put, each with the face of the mesh it is, its corners and, when smoothed, its (u, v)
        let mut fine: Option<(rodeo_subdiv::Mesh, Vec<usize>)> = None;
        if levels != 0.0 {
            let mut textured = false;
            for &f in &of {
                if self.textured(key_of(f), &mut |s: &mut Reader| uv_bool(s, &mut uv, me, nl))? {
                    textured = true;
                    break;
                }
            }
            if textured {
                uv_bool(self, &mut uv, me, nl)?;
            }
            let uvs = match (&uv.value, textured) {
                (Some(map), true) => Some(of.iter().map(|&f| pairs_of(f, map)).collect()),
                _ => None,
            };
            let (creases, corners) = self.creases_of(me, m.nv)?;
            let mesh = rodeo_subdiv::Mesh {
                points: (0..m.nv).map(|v| [wv[3 * v], wv[3 * v + 1], wv[3 * v + 2]]).collect(),
                faces: rings,
                creases,
                corners,
                keep_corners: smooth.is_some_and(|s| s.keep_corners),
                uvs,
                from: Vec::new(),
            };
            fine = Some((rodeo_subdiv::subdivide(&mesh, levels), of));
        }
        let count = fine.as_ref().map_or(m.faces, |(mesh, _)| mesh.faces.len());
        for k in 0..count {
            let (f, ring) = match &fine {
                Some((mesh, of)) => (of[mesh.from[k]], mesh.faces[k].clone()),
                None => match ring_of(k) {
                    Some(ring) => (k, ring),
                    None => continue,
                },
            };
            let key = key_of(f);
            let mut corners: Vec<f64> = Vec::with_capacity(ring.len() * 3);
            for &v in &ring {
                match &fine {
                    Some((mesh, _)) => corners.extend_from_slice(&mesh.points[v]),
                    None => corners.extend_from_slice(&wv[3 * v..3 * v + 3]),
                }
            }
            let own = match &colours {
                Some(cols) => {
                    let textured = self.textured(key, &mut |s: &mut Reader| uv_bool(s, &mut uv, me, nl))?;
                    if textured {
                        None
                    } else {
                        face_colour(cols, f)
                    }
                }
                None => None,
            };
            let pk = (key, own.as_ref().map(colour_key));
            let idx = match by_key.get(&pk) {
                Some(&i) => i,
                None => {
                    let part = self.part_of(&name, key, &mut |s: &mut Reader| uv_bool(s, &mut uv, me, nl), own)?;
                    parts.push(part);
                    by_key.insert(pk, parts.len() - 1);
                    parts.len() - 1
                }
            };
            let part = &mut parts[idx];
            part.faces.push(&corners);
            // a textured part's (u, v) at each corner, in the face's corner order
            if let Some(uvs) = part.uvs.as_mut() {
                let pairs = match (&uv.value, &fine) {
                    (Some(_), Some((mesh, _))) => mesh.uvs.as_ref().map_or_else(Vec::new, |u| u[k].clone()),
                    (Some(map), None) => pairs_of(f, map),
                    (None, _) => Vec::new(),
                };
                uvs.push(&pairs);
            }
        }
        // an object hidden in Blender is counted once, whether it comes in as parts, lines or both
        let chains_len = chains.as_ref().map_or(0, |c| c.len());
        if hidden && (!parts.is_empty() || chains_len > 0) {
            self.hidden_count += 1;
        }
        if parts.is_empty() {
            return Ok(());
        }
        let sets: Option<Value> = self.sets_of(ob, me)?.map(Value::from);
        for part in parts.iter_mut() {
            if hidden {
                part.tag = Some(HIDDEN_TAG.to_string());
            }
            if let Some(s) = &sets {
                part.extras = Some(s.clone());
            }
        }
        out.push(Item { holder: holder.to_string(), parts });
        Ok(())
    }
}

/// A face's colour from face_colours' three channels, or None where it has none (NaN) (read.ts's faceColour).
pub fn face_colour(colours: &[f64], f: usize) -> Option<Rgb> {
    let r = colours[3 * f];
    if r.is_nan() {
        None
    } else {
        Some(Rgb { r, g: colours[3 * f + 1], b: colours[3 * f + 2] })
    }
}

/// ModifierData.type of a Subdivision Surface
const MODIFIER_SUBSURF: f64 = 1.0;

#[derive(Clone, Copy)]
pub struct Subsurf {
    pub levels: f64,
    pub keep_corners: bool,
    pub alone: bool,
}

/// How a crease of 0 to 1 counts in levels of sharpness (read.ts's sharp).
fn sharp(c: f64) -> f64 {
    if c >= 1.0 {
        f64::INFINITY
    } else if c > 0.0 {
        c * c * 10.0
    } else {
        0.0
    }
}

impl Reader<'_> {
    /// read.ts's subsurf: the Subdivision Surface an object is shown with.
    fn subsurf(&mut self, ob: Ref) -> R<Option<Subsurf>> {
        let modifiers = self.sub(ob, &["modifiers"])?;
        let mut addr = self.ptr(modifiers, &["first"])?;
        let first = addr;
        for _ in 0..64 {
            if addr == 0 {
                break;
            }
            let Some(md) = self.ref_of(addr, "ModifierData")? else { return Ok(None) };
            let next = self.ptr(md, &["next"])?;
            if js::to_int32(self.num(md, &["mode"])?) & 1 != 0 {
                let sub = if self.num(md, &["type"])? == MODIFIER_SUBSURF { self.ref_of(addr, "SubsurfModifierData")? } else { None };
                let Some(sub) = sub else { return Ok(None) };
                if self.num(sub, &["subdivType"])? != 0.0 {
                    return Ok(None);
                }
                let levels = self.num(sub, &["levels"])?;
                let keep_corners = self.has(sub, &["boundarySmooth"]) && self.num(sub, &["boundarySmooth"])? == 1.0;
                return Ok(if levels >= 1.0 { Some(Subsurf { levels, keep_corners, alone: addr == first && next == 0 }) } else { None });
            }
            addr = next;
        }
        Ok(None)
    }

    /// read.ts's creasesOf.
    #[allow(clippy::type_complexity)]
    fn creases_of(&mut self, me: Ref, nv: usize) -> R<(Vec<[f64; 3]>, Vec<[f64; 2]>)> {
        let mut creases = Vec::new();
        let mut corners = Vec::new();
        let floats = |r: &Reader, name: &str, count: usize, data: &[&str]| -> R<Option<Vec<f64>>> {
            let raw = match r.attribute(me, name, count as f64)? {
                Some(raw) => Some(raw),
                None => r.layer(me, data, name)?,
            };
            match raw {
                Some(raw) if raw.len >= 4 * count => Ok(Some((0..count).map(|i| r.f32_at(raw.at + 4 * i)).collect::<R<Vec<f64>>>()?)),
                _ => Ok(None),
            }
        };
        if let Some(values) = floats(self, "crease_vert", nv, &["vdata", "vert_data"])? {
            for (v, &c) in values.iter().enumerate() {
                if sharp(c) != 0.0 {
                    corners.push([v as f64, sharp(c)]);
                }
            }
        }
        let ne_f = if self.has(me, &["totedge", "edges_num"]) { self.num(me, &["totedge", "edges_num"])? } else { 0.0 };
        if !(ne_f > 0.0) {
            return Ok((creases, corners));
        }
        let ne = typed_len(ne_f)?;
        let by_edge = floats(self, "crease_edge", ne, &["edge_data", "edata"])?;
        let ev = match self.attribute(me, ".edge_verts", ne as f64)? {
            Some(r) => Some(r),
            None => self.layer(me, &["edge_data", "edata"], ".edge_verts")?,
        };
        if let (Some(by_edge), Some(ev)) = (&by_edge, ev) {
            if ev.len >= 8 * ne {
                let ends = self.ints(Some(ev), (2 * ne) as f64)?;
                for (e, &c) in by_edge.iter().enumerate() {
                    if sharp(c) != 0.0 {
                        creases.push([ends[2 * e] as f64, ends[2 * e + 1] as f64, sharp(c)]);
                    }
                }
                return Ok((creases, corners));
            }
        }
        let medge_addr = self.opt_ptr(me, &["medge"])?;
        let medge = if medge_addr != 0 { medge_addr } else { self.layer_ptr_of_type(me, &["edge_data", "edata"], CD_MEDGE)?.unwrap_or(0) };
        if medge == 0 {
            return Ok((creases, corners));
        }
        for e in 0..ne {
            let rec = self.elem(medge, "MEdge", e)?;
            let c = match &by_edge {
                Some(b) => b[e],
                None if self.has(rec, &["crease"]) => (js::to_int32(self.num(rec, &["crease"])?) & 255) as f64 / 255.0,
                None => 0.0,
            };
            if sharp(c) != 0.0 {
                creases.push([self.num(rec, &["v1"])?, self.num(rec, &["v2"])?, sharp(c)]);
            }
        }
        Ok((creases, corners))
    }
}
