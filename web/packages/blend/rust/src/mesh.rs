//! The mesh reader (read.ts's meshData, positions, shapes, groupWeights, vertWeightsAddr, mfaceData, uvs, looseChains,
//! faceColours, and the attribute and layer lookups they use), step for step.

use crate::object::MeshData;
use crate::read::{damaged, Fail, Raw, Reader, Ref, R};
use rodeo_format::js;
use std::collections::{HashMap, HashSet};

pub const KEY_RELATIVE: f64 = 1.0;
pub const CD_MDEFORMVERT: f64 = 2.0;
pub const CD_MEDGE: f64 = 3.0;
pub const CD_MLOOP: f64 = 26.0;
pub const CD_PROP_BYTE_COLOR: f64 = 17.0;
pub const CD_PROP_COLOR: f64 = 47.0;
pub const MAX_COLOURS: usize = 64;

/// A typed array's length for a count read from the file: NaN is 0, a negative count a RangeError (V8's words).
pub fn typed_len(n: f64) -> R<usize> {
    if n.is_nan() {
        return Ok(0);
    }
    if n.is_infinite() {
        return Err(Fail::Range("Invalid typed array length: Infinity".to_string()));
    }
    let t = n.trunc();
    if t < 0.0 {
        return Err(Fail::Range(format!("Invalid typed array length: {}", js::num_to_string(t))));
    }
    Ok(t as usize)
}

/// A colour layer's domain: on the points, the corners or the faces.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Domain {
    Point,
    Corner,
    Face,
}

/// A colour layer of a mesh (read.ts's ColourLayer).
pub struct ColourLayer {
    pub name: String,
    pub domain: Domain,
    pub byte: bool,
    pub raw: Option<Raw>,
}

impl<'a> Reader<'a> {
    /// A mesh's UV map as a flat list of u, v per corner, or None where it has none this reads (uvs in read.ts).
    pub fn uvs(&mut self, me: Ref, nl: usize) -> R<Option<Vec<f64>>> {
        // a mesh with no corners has no UV data block to find, and nothing to read
        if nl == 0 {
            return Ok(Some(Vec::new()));
        }
        let raw = match self.attribute(me, "UVMap", nl as f64)? {
            Some(r) => Some(r),
            None => self.layer(me, &["corner_data", "ldata"], "UVMap")?,
        };
        let raw = match raw {
            Some(r) => r,
            None => return Ok(None),
        };
        let stride = if raw.len == 8 * nl {
            8
        } else if raw.len == 12 * nl {
            12
        } else {
            0
        };
        // a layer of another size is not a UV map this reader knows: its textures are left out, not the file
        if stride == 0 {
            self.leave("UV map of an unknown size");
            return Ok(None);
        }
        let mut out = vec![0.0f64; 2 * nl];
        for c in 0..nl {
            out[2 * c] = self.f32_at(raw.at + stride * c)?;
            out[2 * c + 1] = self.f32_at(raw.at + stride * c + 4)?;
        }
        Ok(Some(out))
    }

    /// The mesh's geometry as a Mesh record: its vertices, faces (offsets and corners) and material slots (meshData).
    pub fn mesh_data(&mut self, me: Ref) -> R<MeshData> {
        let nv = typed_len(self.num(me, &["totvert", "verts_num"])?)?;
        let verts = self.positions(me, nv)?;
        let mut verts = verts;
        self.shapes(me, nv, &mut verts)?;
        // before 2.8 a mesh keeps its faces as MFace records, not polygons and loops; a 2.62 file has its
        // polygon count at zero and its faces only as MFace records
        let poly_count = if self.has(me, &["totpoly", "faces_num"]) { self.num(me, &["totpoly", "faces_num"])? } else { 0.0 };
        if poly_count == 0.0 && self.has(me, &["totface"]) && self.num(me, &["totface"])? > 0.0 {
            return self.mface_data(me, nv, verts);
        }
        let faces = typed_len(poly_count)?;
        let nl = typed_len(self.num(me, &["totloop", "corners_num"])?)?;

        // faces: where each one's corners start, from 3.6 on (a file without them is a legacy one, MPoly and MLoop)
        let mut offsets = vec![0i64; faces + 1];
        let poly_name = ["poly_offset_indices", "face_offset_indices"].into_iter().find(|n| self.has(me, &[*n]));
        let polys = match poly_name {
            Some(n) => self.ptr(me, &[n])?,
            None => 0,
        };
        let legacy = polys == 0;
        let mpoly = if legacy { self.opt_ptr(me, &["mpoly"])? } else { 0 };
        if !legacy {
            let raw = self.raw(polys);
            let ints = self.ints(raw, (faces + 1) as f64)?;
            for (i, v) in ints.iter().enumerate() {
                offsets[i] = *v as i64;
            }
        } else {
            for f in 0..faces {
                let rec = self.elem(mpoly, "MPoly", f)?;
                offsets[f] = js::to_int32(self.num(rec, &["loopstart"])?) as i64;
            }
            offsets[faces] = js::to_int32(nl as f64) as i64;
        }

        // corners: the vertex each one is at, from the ".corner_vert" layer, else MLoop.v
        let cv = match self.attribute(me, ".corner_vert", nl as f64)? {
            Some(r) => Some(r),
            None => self.layer(me, &["corner_data", "ldata"], ".corner_vert")?,
        };
        let corners: Vec<i64> = match cv {
            Some(cv) => self.ints(Some(cv), nl as f64)?.into_iter().map(|v| v as i64).collect(),
            None => {
                let ml = if legacy { self.opt_ptr(me, &["mloop"])? } else { 0 };
                let mut out = vec![0i64; nl];
                for c in 0..nl {
                    let rec = self.elem(ml, "MLoop", c)?;
                    out[c] = js::to_int32(self.num(rec, &["v"])?) as i64;
                }
                out
            }
        };

        // material slots per face: the "material_index" layer, else MPoly.mat_nr
        let mi = match self.attribute(me, "material_index", faces as f64)? {
            Some(r) => Some(r),
            None => self.layer(me, &["face_data", "pdata"], "material_index")?,
        };
        let mats: Option<Vec<i64>> = if let Some(mi) = mi {
            Some(self.ints(Some(mi), faces as f64)?.into_iter().map(|v| v as i64).collect())
        } else if legacy && mpoly != 0 {
            let mut out = vec![0i64; faces];
            for f in 0..faces {
                let rec = self.elem(mpoly, "MPoly", f)?;
                out[f] = js::to_int32(self.num(rec, &["mat_nr"])?) as i64;
            }
            Some(out)
        } else {
            None
        };
        Ok(MeshData { nv, faces, verts, offsets, corners, mats })
    }

    /// A mesh's positions: a float3 layer from 3.5 on, else each MVert's co (positions in read.ts).
    pub fn positions(&mut self, me: Ref, nv: usize) -> R<Vec<f64>> {
        let mut verts = vec![0.0f64; 3 * nv];
        let pos = match self.attribute(me, "position", nv as f64)? {
            Some(r) => Some(r),
            None => self.layer(me, &["vdata", "vert_data"], "position")?,
        };
        if let Some(pos) = pos {
            if pos.len < 12 * nv {
                return damaged("vertex list");
            }
            for i in 0..3 * nv {
                verts[i] = self.f32_at(pos.at + 4 * i)?;
            }
        } else {
            let mv = self.opt_ptr(me, &["mvert"])?;
            for v in 0..nv {
                let rec = self.elem(mv, "MVert", v)?;
                let co = self.floats(rec, &["co"], 3)?;
                verts[3 * v..3 * v + 3].copy_from_slice(&co[..3]);
            }
        }
        Ok(verts)
    }

    /// Shape keys at their current values, as Blender evaluates a relative key set: the reference key's positions,
    /// plus each key's value times its offset from the key it is relative to. The positions are changed in place.
    /// A key with a vertex group is weighted per vertex, which is not read, so it is left out and counted.
    pub fn shapes(&mut self, me: Ref, nv: usize, verts: &mut Vec<f64>) -> R<()> {
        let addr = self.opt_ptr(me, &["key"])?;
        let key = if addr != 0 { self.ref_of(addr, "Key")? } else { None };
        let key = match key {
            Some(k) => k,
            None => return Ok(()),
        };
        if self.num(key, &["type"])? != KEY_RELATIVE {
            self.leave("absolute shape key set");
            return Ok(());
        }
        let blocks = self.list(key, &["block", "key_blocks"], "KeyBlock")?;
        let ref_addr = self.opt_ptr(key, &["refkey"])?;
        let ref_at = if ref_addr != 0 { self.ref_of(ref_addr, "KeyBlock")?.map(|r| r.at) } else { None };
        let ref_index = ref_at.and_then(|a| blocks.iter().position(|b| b.at == a));
        let base_index = ref_index.unwrap_or(0);
        let base = match blocks.get(base_index) {
            Some(b) => *b,
            None => return Ok(()),
        };
        let data = |s: &Self, b: Ref| -> R<Option<Vec<f64>>> {
            let addr = s.ptr(b, &["data"])?;
            let raw = s.raw(addr);
            let raw = match raw {
                Some(r) => r,
                None => return Ok(None),
            };
            if s.num(b, &["totelem"])? != nv as f64 || raw.len < 12 * nv {
                return Ok(None);
            }
            let mut out = vec![0.0f64; 3 * nv];
            for i in 0..3 * nv {
                out[i] = s.f32_at(raw.at + 4 * i)?;
            }
            Ok(Some(out))
        };
        let basis = data(self, base)?;
        if let Some(b) = &basis {
            verts.copy_from_slice(b);
        }
        for (i, b) in blocks.iter().enumerate() {
            if i == base_index || b.at == base.at {
                continue;
            }
            let value = self.num(*b, &["curval"])?;
            if value == 0.0 {
                continue;
            }
            // a key with a vertex group is weighted per vertex by that group (0 where a vertex is not in it)
            let group = self.str_field(*b, &["vgroup"])?;
            let weights = if group.is_empty() { None } else { self.group_weights(me, &group, nv)? };
            if !group.is_empty() && weights.is_none() {
                self.leave("shape key with an unknown vertex group");
                continue;
            }
            let own = data(self, *b)?;
            let rel_num = self.num(*b, &["relative"])?;
            let rel_index = if rel_num.is_finite() && rel_num.fract() == 0.0 && rel_num >= 0.0 && (rel_num as usize) < blocks.len() && rel_num as usize != i {
                rel_num as usize
            } else {
                base_index
            };
            let rel_data = if rel_index == base_index { basis.clone() } else { data(self, blocks[rel_index])? };
            let (own, rel_data) = match (own, rel_data) {
                (Some(o), Some(r)) => (o, r),
                _ => continue,
            };
            for i2 in 0..3 * nv {
                let w = match &weights {
                    Some(w) => w[i2 / 3],
                    None => 1.0,
                };
                verts[i2] += value * w * (own[i2] - rel_data[i2]);
            }
        }
        Ok(())
    }

    /// One vertex group's weight on each vertex, from the mesh's group names (its group is its place in the list) and its
    /// per-vertex weights (dvert, an MDeformVert holding MDeformWeight pairs). None when the mesh has no group of that name.
    pub fn group_weights(&mut self, me: Ref, name: &str, nv: usize) -> R<Option<Vec<f64>>> {
        let names = self.list(me, &["vertex_group_names"], "bDeformGroup")?;
        let mut index: i64 = -1;
        for (k, g) in names.iter().enumerate() {
            if self.str_field(*g, &["name"])? == name {
                index = k as i64;
                break;
            }
        }
        if index < 0 {
            return Ok(None);
        }
        let mut out = vec![0.0f64; nv];
        let dvert = self.vert_weights_addr(me)?;
        if dvert == 0 {
            return Ok(Some(out));
        }
        for v in 0..nv {
            let d = match self.array_at(dvert, "MDeformVert", v)? {
                Some(d) => d,
                None => continue,
            };
            let dw = self.ptr(d, &["dw"])?;
            let total = self.num(d, &["totweight"])?;
            let mut j = 0usize;
            while (j as f64) < total {
                // a count past the data's end finds no entry, and none after it: the loop stops there (rule 8)
                let e = match self.array_at(dw, "MDeformWeight", j)? {
                    Some(e) => e,
                    None => break,
                };
                if self.num(e, &["def_nr"])? == index as f64 {
                    out[v] = self.num(e, &["weight"])?;
                }
                j += 1;
            }
        }
        Ok(Some(out))
    }

    /// The address of a mesh's per-vertex group weights (an MDeformVert array): the CD_MDEFORMVERT layer of its vertex data
    /// from Blender 2.9 on, or the dvert field of an older file. 0 when it has none.
    pub fn vert_weights_addr(&mut self, me: Ref) -> R<u64> {
        // a file before 2.9 has no vertex CustomData: its weights are in the dvert field
        // the field is named vdata in the struct table of the Blender 4.4 files checked (vert_data in its source)
        let vd = if self.has(me, &["vdata", "vert_data"]) { Some(self.sub(me, &["vdata", "vert_data"])?) } else { None };
        let layers = match vd {
            Some(v) => self.ptr(v, &["layers"])?,
            None => 0,
        };
        let total = match vd {
            Some(v) => self.num(v, &["totlayer"])?,
            None => 0.0,
        };
        let mut i = 0usize;
        while layers != 0 && (i as f64) < total {
            if let Some(layer) = self.array_at(layers, "CustomDataLayer", i)? {
                if self.num(layer, &["type"])? == CD_MDEFORMVERT {
                    return self.ptr(layer, &["data"]);
                }
            }
            i += 1;
        }
        self.opt_ptr(me, &["dvert"])
    }

    /// A pre-2.8 mesh's faces: each MFace holds three vertices, or four when its v4 is set, and a material number (mat_nr).
    pub fn mface_data(&mut self, me: Ref, nv: usize, verts: Vec<f64>) -> R<MeshData> {
        let count = typed_len(self.num(me, &["totface"])?)?;
        let mface = self.opt_ptr(me, &["mface"])?;
        let mut offsets = vec![0i64; count + 1];
        let mut corners: Vec<i64> = Vec::new();
        let mut mats = vec![0i64; count];
        for f in 0..count {
            let r = self.elem(mface, "MFace", f)?;
            let names: &[&str] = if self.num(r, &["v4"])? != 0.0 { &["v1", "v2", "v3", "v4"] } else { &["v1", "v2", "v3"] };
            for &n in names {
                corners.push(js::to_int32(self.num(r, &[n])?) as i64);
            }
            offsets[f + 1] = corners.len() as i64;
            mats[f] = js::to_int32(self.num(r, &["mat_nr"])?) as i64;
        }
        Ok(MeshData { nv, faces: count, verts, offsets, corners, mats: Some(mats) })
    }

    /// The data of a named attribute in Blender 5.0's attribute storage: each attribute's array of values, with its data
    /// pointer. A single value shared by every element (storage type 1) is not an array, so it is not read. Files before
    /// 5.0 have no attribute storage, so this returns None for them and the CustomData layer is used.
    pub fn attribute(&self, me: Ref, name: &str, count: f64) -> R<Option<Raw>> {
        if !self.has(me, &["attribute_storage"]) {
            return Ok(None);
        }
        let store = self.sub(me, &["attribute_storage"])?;
        let n = self.num(store, &["dna_attributes_num"])?;
        let first = self.ptr(store, &["dna_attributes"])?;
        let mut i = 0usize;
        while (i as f64) < n {
            let a = match self.array_at(first, "Attribute", i)? {
                Some(a) => a,
                None => break,
            };
            let name_addr = self.ptr(a, &["name"])?;
            if self.text(name_addr)? != name {
                i += 1;
                continue;
            }
            if self.num(a, &["storage_type"])? != 0.0 {
                return Ok(None);
            }
            let data_addr = self.ptr(a, &["data"])?;
            let arr = self.struct_at(data_addr, "AttributeArray", Some(count))?;
            return match arr {
                Some(arr) => {
                    let addr = self.ptr(arr, &["data"])?;
                    Ok(self.raw(addr))
                }
                None => Ok(None),
            };
        }
        Ok(None)
    }

    /// The text a char pointer points to, up to its first zero byte (read.ts's text).
    pub fn text(&self, addr: u64) -> R<String> {
        let r = match self.raw(addr) {
            Some(r) => r,
            None => return Ok(String::new()),
        };
        let lim = r.at + r.len;
        let mut end = r.at;
        while end < lim && self.b[end] != 0 {
            end += 1;
        }
        Ok(js::decode_utf8(&self.b[r.at..end]))
    }

    /// The data pointer of the first CustomData layer of a type (layerPtrOfType in read.ts).
    pub fn layer_ptr_of_type(&self, me: Ref, cd: &[&str], ty: f64) -> R<Option<u64>> {
        if !self.has(me, cd) {
            return Ok(None);
        }
        let data = self.sub(me, cd)?;
        let list = self.ptr(data, &["layers"])?;
        let n = self.num(data, &["totlayer"])?;
        let mut i = 0usize;
        while (i as f64) < n {
            let lr = match self.array_at(list, "CustomDataLayer", i)? {
                Some(lr) => lr,
                None => break,
            };
            if self.num(lr, &["type"])? == ty {
                let p = self.ptr(lr, &["data"])?;
                return Ok(if p == 0 { None } else { Some(p) });
            }
            i += 1;
        }
        Ok(None)
    }

    /// The data of a named layer in a CustomData field (vdata, ldata, pdata and their later names).
    pub fn layer(&self, me: Ref, cd: &[&str], name: &str) -> R<Option<Raw>> {
        if !self.has(me, cd) {
            return Ok(None);
        }
        let data = self.sub(me, cd)?;
        let list = self.ptr(data, &["layers"])?;
        let n = self.num(data, &["totlayer"])?;
        let mut i = 0usize;
        while (i as f64) < n {
            let lr = match self.array_at(list, "CustomDataLayer", i)? {
                Some(lr) => lr,
                None => break,
            };
            if self.str_field(lr, &["name"])? == name {
                let addr = self.ptr(lr, &["data"])?;
                return Ok(self.raw(addr));
            }
            i += 1;
        }
        Ok(None)
    }

    /// The colour layers a mesh keeps (byte or float colours on its points, corners or faces), from its CustomData.
    pub fn colour_layers(&self, me: Ref) -> R<Vec<ColourLayer>> {
        let mut out = Vec::new();
        let groups: [(&[&str], Domain); 3] = [(&["vert_data", "vdata"], Domain::Point), (&["corner_data", "ldata"], Domain::Corner), (&["face_data", "pdata"], Domain::Face)];
        for (cd, domain) in groups {
            if !self.has(me, cd) {
                continue;
            }
            let data = self.sub(me, cd)?;
            let n = self.num(data, &["totlayer"])?;
            let list = self.ptr(data, &["layers"])?;
            let mut i = 0usize;
            while (i as f64) < n {
                let lr = match self.array_at(list, "CustomDataLayer", i)? {
                    Some(lr) => lr,
                    None => break,
                };
                let ty = self.num(lr, &["type"])?;
                if ty != CD_PROP_BYTE_COLOR && ty != CD_PROP_COLOR {
                    i += 1;
                    continue;
                }
                let name = self.str_field(lr, &["name"])?;
                let addr = self.ptr(lr, &["data"])?;
                out.push(ColourLayer { name, domain, byte: ty == CD_PROP_BYTE_COLOR, raw: self.raw(addr) });
                i += 1;
            }
        }
        Ok(out)
    }

    /// Each face's colour from the mesh's active colour layer (else its first), a face taking the average of its corners'
    /// colours in sRGB, each channel quantised to 32 levels. Three values a face (NaN where it has none); None when the
    /// mesh has no colour layer this reads, or more than 64 colours (counted, the material colours kept).
    pub fn face_colours(&mut self, me: Ref, m: &MeshData) -> R<Option<Vec<f64>>> {
        let layers = self.colour_layers(me)?;
        if layers.is_empty() {
            return Ok(None);
        }
        let active_addr = self.opt_ptr(me, &["active_color_attribute"])?;
        let active = self.text(active_addr)?;
        let pick = layers.iter().position(|l| l.name == active).unwrap_or(0);
        let layer = &layers[pick];
        let size = if layer.byte { 4 } else { 16 };
        let count = match layer.domain {
            Domain::Point => m.nv,
            Domain::Corner => m.corners.len(),
            Domain::Face => m.faces,
        };
        let raw = match layer.raw {
            Some(r) if r.len >= size * count => r,
            _ => {
                self.leave("colour attribute of an unknown size");
                return Ok(None);
            }
        };
        let mut out = vec![f64::NAN; 3 * m.faces];
        for f in 0..m.faces {
            let a = m.offsets[f];
            let z = m.offsets[f + 1];
            if z - a < 3 {
                continue;
            }
            let mut sum = [0.0f64; 3];
            let mut n = 0usize;
            let mut c = a;
            while c < z {
                let i: i64 = match layer.domain {
                    Domain::Point => {
                        if c >= 0 && (c as usize) < m.corners.len() {
                            m.corners[c as usize]
                        } else {
                            -1
                        }
                    }
                    Domain::Corner => c,
                    Domain::Face => f as i64,
                };
                if i < 0 || i as usize >= count {
                    n = 0;
                    break;
                }
                let at = raw.at + size * i as usize;
                for k in 0..3 {
                    sum[k] += if layer.byte { self.u8_at(at + k)? as f64 / 255.0 } else { to_srgb(self.f32_at(at + 4 * k)?) };
                }
                n += 1;
                c += 1;
            }
            if n == 0 {
                continue;
            }
            for k in 0..3 {
                out[3 * f + k] = js::round(clamp01(sum[k] / n as f64) * 31.0) / 31.0;
            }
        }
        let mut seen: HashSet<i64> = HashSet::new();
        for f in 0..m.faces {
            if out[3 * f].is_nan() {
                continue;
            }
            seen.insert(js::round(out[3 * f] * 31.0) as i64 * 1024 + js::round(out[3 * f + 1] * 31.0) as i64 * 32 + js::round(out[3 * f + 2] * 31.0) as i64);
        }
        if seen.len() > MAX_COLOURS {
            self.leave("colour attribute with too many colours");
            return Ok(None);
        }
        Ok(Some(out))
    }

    /// The loose edges (those no face uses) of a mesh, each chain of them through the vertices they share, as vertex
    /// indices. None where the file keeps neither the edge vertices nor the faces' edge table this reads, or where the
    /// faces are legacy MFace records (their edges are not in the mesh's edge list).
    pub fn loose_chains(&mut self, me: Ref, m: &MeshData) -> R<Option<Vec<Vec<usize>>>> {
        let ne_f = if self.has(me, &["totedge", "edges_num"]) { self.num(me, &["totedge", "edges_num"])? } else { 0.0 };
        if ne_f == 0.0 {
            return Ok(Some(Vec::new()));
        }
        let legacy_faces = self.has(me, &["totface"]) && self.num(me, &["totface"])? > 0.0 && !(self.has(me, &["totpoly", "faces_num"]) && self.num(me, &["totpoly", "faces_num"])? > 0.0);
        let ne = typed_len(ne_f)?;
        let mut ea = vec![0i32; ne];
        let mut eb = vec![0i32; ne];
        let ev = match self.attribute(me, ".edge_verts", ne as f64)? {
            Some(r) => Some(r),
            None => self.layer(me, &["edge_data", "edata"], ".edge_verts")?,
        };
        // a run too short for two int32s an edge is not the edge vertices as this reads them: the loose edges are not read
        if let Some(ev) = ev {
            if ev.len < 8 * ne {
                return Ok(None);
            }
            let ints = self.ints(Some(ev), (2 * ne) as f64)?;
            for e in 0..ne {
                ea[e] = ints[2 * e];
                eb[e] = ints[2 * e + 1];
            }
        } else {
            // a 2.9x mesh keeps its edges in the edge layer of type 3 (CD_MEDGE) when it has no medge array
            let medge_addr = self.opt_ptr(me, &["medge"])?;
            let medge = if medge_addr != 0 { medge_addr } else { self.layer_ptr_of_type(me, &["edge_data", "edata"], CD_MEDGE)?.unwrap_or(0) };
            // a mesh whose edge data is empty (a placeholder with no faces either) has no loose edges to read
            if medge == 0 {
                return Ok(if m.corners.is_empty() { Some(Vec::new()) } else { None });
            }
            for e in 0..ne {
                let rec = self.elem(medge, "MEdge", e)?;
                ea[e] = js::to_int32(self.num(rec, &["v1"])?);
                eb[e] = js::to_int32(self.num(rec, &["v2"])?);
            }
        }
        // an edge a face uses is the edge of one of its corners, from the ".corner_edge" layer (or MLoop.e before 3.5)
        let mut used = vec![0u8; ne];
        let nl = m.corners.len();
        if legacy_faces {
            // a pre-2.8 face is its MFace record: the edges it uses are the pairs of its vertices, found in the edge list
            let mface = self.opt_ptr(me, &["mface"])?;
            if mface == 0 {
                return Ok(None);
            }
            let pair = |a: f64, b: f64| -> f64 {
                let k = js::min(a, b) * 1048576.0 + js::max(a, b);
                if k == 0.0 {
                    0.0
                } else {
                    k
                }
            };
            let mut at: HashMap<u64, usize> = HashMap::new();
            for e in 0..ne {
                at.insert(pair(ea[e] as f64, eb[e] as f64).to_bits(), e);
            }
            let count = typed_len(self.num(me, &["totface"])?)?;
            for f in 0..count {
                let r = self.elem(mface, "MFace", f)?;
                let vs: Vec<f64> = if self.num(r, &["v4"])? != 0.0 {
                    vec![self.num(r, &["v1"])?, self.num(r, &["v2"])?, self.num(r, &["v3"])?, self.num(r, &["v4"])?]
                } else {
                    vec![self.num(r, &["v1"])?, self.num(r, &["v2"])?, self.num(r, &["v3"])?]
                };
                for i in 0..vs.len() {
                    if let Some(&e) = at.get(&pair(vs[i], vs[(i + 1) % vs.len()]).to_bits()) {
                        used[e] = 1;
                    }
                }
            }
        } else {
            let ce = match self.attribute(me, ".corner_edge", nl as f64)? {
                Some(r) => Some(r),
                None => self.layer(me, &["corner_data", "ldata"], ".corner_edge")?,
            };
            if let Some(ce) = ce {
                for e in self.ints(Some(ce), nl as f64)? {
                    if e >= 0 && (e as f64) < ne as f64 {
                        used[e as usize] = 1;
                    }
                }
            } else {
                // a 2.9x mesh keeps its loops in the loop layer of type 26 (CD_MLOOP) when it has no mloop array
                let mloop_addr = self.opt_ptr(me, &["mloop"])?;
                let mloop = if mloop_addr != 0 { mloop_addr } else { self.layer_ptr_of_type(me, &["corner_data", "ldata"], CD_MLOOP)?.unwrap_or(0) };
                // no loops (a mesh of edges alone) uses no edge; a loop array the file has no data for is not read
                if mloop == 0 && nl != 0 {
                    return Ok(None);
                }
                for c in 0..nl {
                    let rec = self.elem(mloop, "MLoop", c)?;
                    let e = self.num(rec, &["e"])?;
                    if e >= 0.0 && e < ne as f64 {
                        used[e as usize] = 1;
                    }
                }
            }
        }
        // chain the loose edges that share a vertex: each edge once, walked out from its first edge both ways
        let mut adj: HashMap<i32, Vec<usize>> = HashMap::new();
        let mut loose: Vec<usize> = Vec::new();
        for e in 0..ne {
            let (a, b) = (ea[e], eb[e]);
            if used[e] != 0 || a == b || a < 0 || b < 0 || a as usize >= m.nv || b as usize >= m.nv {
                continue;
            }
            loose.push(e);
            for v in [a, b] {
                adj.entry(v).or_default().push(e);
            }
        }
        let mut done = vec![0u8; ne];
        let next = |done: &Vec<u8>, v: i32| -> i64 { adj.get(&v).and_then(|l| l.iter().copied().find(|&f| done[f] == 0)).map(|f| f as i64).unwrap_or(-1) };
        let far = |e: usize, v: i32| -> i32 {
            if ea[e] == v {
                eb[e]
            } else {
                ea[e]
            }
        };
        let mut chains: Vec<Vec<usize>> = Vec::new();
        for &e in &loose {
            if done[e] != 0 {
                continue;
            }
            done[e] = 1;
            let mut fwd: Vec<usize> = Vec::new();
            let mut v = eb[e];
            let mut f = next(&done, v);
            while f >= 0 {
                let fu = f as usize;
                done[fu] = 1;
                v = far(fu, v);
                fwd.push(v as usize);
                f = next(&done, v);
            }
            let mut back: Vec<usize> = Vec::new();
            v = ea[e];
            let mut f = next(&done, v);
            while f >= 0 {
                let fu = f as usize;
                done[fu] = 1;
                v = far(fu, v);
                back.push(v as usize);
                f = next(&done, v);
            }
            back.reverse();
            let mut chain = back;
            chain.push(ea[e] as usize);
            chain.push(eb[e] as usize);
            chain.extend(fwd);
            chains.push(chain);
        }
        Ok(Some(chains))
    }

    /// `count` int32s from a run of data (read.ts's ints).
    pub fn ints(&self, r: Option<Raw>, count: f64) -> R<Vec<i32>> {
        let n = typed_len(count)?;
        let mut out = vec![0i32; n];
        if n == 0 {
            return Ok(out);
        }
        let r = match r {
            Some(r) if r.len >= 4 * n => r,
            _ => return damaged("mesh data"),
        };
        for i in 0..n {
            out[i] = self.i32_at(r.at + 4 * i)?;
        }
        Ok(out)
    }
}

/// A channel clamped to 0..1 (read.ts's clamp01).
pub fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::min(1.0, js::max(0.0, v))
    } else {
        0.0
    }
}

/// A linear channel as sRGB (the transfer curve of an sRGB picker), 0..1 (read.ts's toSrgb).
pub fn to_srgb(v: f64) -> f64 {
    let c = clamp01(v);
    clamp01(if c <= 0.0031308 { 12.92 * c } else { 1.055 * js::pow(c, 1.0 / 2.4) - 0.055 })
}
