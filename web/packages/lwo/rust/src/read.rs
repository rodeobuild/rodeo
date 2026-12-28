//! The LightWave object reader (.lwo), as ../../src/read.ts reads it: LWOB (LightWave 5), LWO2 and LWO3 (read with the
//! LWO2 rules) files, step for step, so it gives the TypeScript's model to the bit. read.ts's RangeError for a chunk cut
//! short is Cut here: the chunk is reported and the reading carries on with the next top-level chunk, keeping what
//! was read before the cut. Order of warnings and of skipped kinds is first-seen order, as JavaScript's objects keep it.

use rodeo_codecs::picture::picture_of;
use crate::flat;
use rodeo_format::earcut::earcut;
use rodeo_format::js::{self, decode_utf8, hypot3, latin1};
use rodeo_format::text::base_key;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};
use rodeo_subdiv::{smooth_levels, subdivide, Mesh, SMOOTH_MAX_FACES};

type Vec3 = [f64; 3];

/// read.ts's RangeError: a read ran past the end of its chunk.
#[derive(Debug, Clone, Copy)]
struct Cut;
type Res<T> = Result<T, Cut>;

fn be_u16(bytes: &[u8], at: usize) -> u16 {
    u16::from_be_bytes([bytes.get(at).copied().unwrap_or(0), bytes.get(at + 1).copied().unwrap_or(0)])
}

fn be_u32(bytes: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([
        bytes.get(at).copied().unwrap_or(0),
        bytes.get(at + 1).copied().unwrap_or(0),
        bytes.get(at + 2).copied().unwrap_or(0),
        bytes.get(at + 3).copied().unwrap_or(0),
    ])
}

/// read.ts's ascii(bytes, at, 4): four bytes as Latin-1 characters, a missing byte as 0.
fn ascii4(bytes: &[u8], at: usize) -> [u8; 4] {
    [0, 1, 2, 3].map(|i| bytes.get(at + i).copied().unwrap_or(0))
}

/// A cursor over one chunk's bytes: big-endian fields, a VX index and a null-ended string padded to an even length.
struct Bin<'a> {
    u8: &'a [u8],
    pos: usize,
    end: usize,
}

impl<'a> Bin<'a> {
    fn new(bytes: &'a [u8], start: usize, end: usize) -> Bin<'a> {
        Bin { u8: bytes, pos: start, end }
    }

    fn left(&self) -> usize {
        self.end.saturating_sub(self.pos)
    }

    fn need(&self, n: usize) -> Res<()> {
        if self.pos + n > self.end {
            Err(Cut)
        } else {
            Ok(())
        }
    }

    /// The next N bytes, advancing past them; a read the chunk or the file cannot hold is a Cut.
    fn take<const N: usize>(&mut self) -> Res<[u8; N]> {
        self.need(N)?;
        let s = self.u8.get(self.pos..self.pos + N).ok_or(Cut)?;
        let mut out = [0u8; N];
        out.copy_from_slice(s);
        self.pos += N;
        Ok(out)
    }

    fn u8v(&mut self) -> Res<u8> {
        self.need(1)?;
        let v = self.u8.get(self.pos).copied().unwrap_or(0);
        self.pos += 1;
        Ok(v)
    }

    fn u16(&mut self) -> Res<u16> {
        Ok(u16::from_be_bytes(self.take::<2>()?))
    }

    fn i16(&mut self) -> Res<i16> {
        Ok(i16::from_be_bytes(self.take::<2>()?))
    }

    fn f32(&mut self) -> Res<f64> {
        Ok(f32::from_be_bytes(self.take::<4>()?) as f64)
    }

    fn id(&mut self) -> Res<[u8; 4]> {
        self.take::<4>()
    }

    /// A VX index: two bytes, or four when the first byte is 0xFF (the low 24 bits then hold it).
    fn vx(&mut self) -> Res<u32> {
        self.need(2)?;
        if self.u8.get(self.pos).copied() == Some(0xff) {
            self.need(4)?;
            let v = u32::from_be_bytes(self.take::<4>()?) & 0xff_ffff;
            return Ok(v);
        }
        Ok(self.u16()? as u32)
    }

    /// A null-ended string; the string and its null are padded to an even length. Cannot be cut short.
    fn s0(&mut self) -> String {
        let start = self.pos;
        let mut e = start;
        while e < self.end && self.u8.get(e).copied().unwrap_or(0) != 0 {
            e += 1;
        }
        let s = decode_utf8(self.u8.get(start..e).unwrap_or(&[]));
        let len = (e + 1).min(self.end) - start;
        self.pos = (start + len + (len & 1)).min(self.end);
        s
    }

    fn vec(&mut self) -> Res<Vec3> {
        Ok([self.f32()?, self.f32()?, self.f32()?])
    }
}

#[derive(Clone, Copy)]
struct Chunk {
    id: [u8; 4],
    at: usize,
    end: usize,
}

/// The chunks between `start` and `end`: 4-byte lengths at the top level, 2-byte lengths inside a surface, block or clip.
fn chunks_of(bytes: &[u8], start: usize, end: usize, wide: bool) -> Vec<Chunk> {
    let hdr = if wide { 8 } else { 6 };
    let mut out = Vec::new();
    let mut p = start;
    while p.saturating_add(hdr) <= end {
        let id = ascii4(bytes, p);
        let size = if wide { be_u32(bytes, p + 4) as usize } else { be_u16(bytes, p + 4) as usize };
        let at = p + hdr;
        let stop = at.saturating_add(size).min(end);
        out.push(Chunk { id, at, end: stop });
        p = at.saturating_add(size).saturating_add(size & 1);
    }
    out
}

/// A polygon as read: its type, its point numbers in the layer's own numbering, and for LWOB its signed surface index.
struct Poly {
    ty: [u8; 4],
    verts: Vec<u32>,
    surface: Option<i64>,
    /// a piece of a smoothed patch: the polygon it came from and its corners' (u, v)
    src: Option<u32>,
    uv: Option<Vec<f64>>,
}

#[derive(Default)]
struct Layer {
    num: u16,
    name: String,
    points: Vec<Vec3>,
    polys: Vec<Poly>,
    /// LWO2 PTAG SURF: polygon index to TAGS index
    poly_tag: HashMap<u32, u16>,
    /// TXUV maps by name: vertex to (u, v)
    vmap: HashMap<String, HashMap<u32, (f64, f64)>>,
    /// TXUV overrides by name: (vertex, polygon) to (u, v)
    vmad: HashMap<String, HashMap<(u32, u32), (f64, f64)>>,
}

/// A texture block on a surface (LWO2 BLOK with an image): which clip, how it is projected, and the UV map it names.
#[derive(Clone)]
struct ImageBlock {
    channel: [u8; 4],
    clip: Option<u32>,
    proj: Option<u16>,
    uv_map: Option<String>,
}

#[derive(Clone, Default)]
struct Surface {
    color: Option<Vec3>,
    opacity: Option<f64>,
    blocks: Vec<ImageBlock>,
    /// LWOB: the image a colour texture names (TIMG), not placed
    lwob_image: Option<String>,
}

#[derive(Clone)]
struct Placed {
    texture: usize,
    uv_map: String,
}

/// A part as it is built: name, faces (flat corners), then the optional keys in the order read.ts sets them.
struct Part {
    name: String,
    faces: Vec<f64>,
    group: Option<String>,
    color: Option<Vec3>,
    opacity: Option<f64>,
    uvs: Option<Vec<f64>>,
    texture: Option<usize>,
}

#[derive(Default)]
struct Counts {
    subdivision: usize,
    curve: usize,
    bone: usize,
    metaball: usize,
    detail: usize,
    degenerate: usize,
    bad_index: usize,
    missing_uv: usize,
}

/// The reading's state, as read.ts's closures share it.
struct Reader<'a> {
    bytes: &'a [u8],
    lwob: bool,
    /// the sibling files by base name; the last one of a name wins
    by_base: HashMap<String, &'a [u8]>,
    skipped: Vec<(&'static str, usize)>,
    warnings: Vec<String>,
    warned: HashSet<String>,
    tags: Vec<String>,
    layers: Vec<Layer>,
    /// the layer the chunks being read are added to (read.ts's `layer`)
    cur: Option<usize>,
    has_layr: bool,
    surfaces: HashMap<String, Surface>,
    clips: HashMap<u32, String>,
    node_trees: usize,
    textures: Vec<Value>,
    texture_of: HashMap<u32, Option<usize>>,
}

impl<'a> Reader<'a> {
    fn skip(&mut self, kind: &'static str, n: usize) {
        match self.skipped.iter_mut().find(|(k, _)| *k == kind) {
            Some((_, c)) => *c += n,
            None => self.skipped.push((kind, n)),
        }
    }

    fn warn(&mut self, key: String, text: String) {
        if self.warned.insert(key) {
            self.warnings.push(text);
        }
    }

    fn new_layer(&mut self, num: u16, name: String) -> usize {
        self.layers.push(Layer { num, name, ..Default::default() });
        let i = self.layers.len() - 1;
        self.cur = Some(i);
        i
    }

    /// read.ts's current(): the layer being read, made (number 0, no name) when there is none yet.
    fn current(&mut self) -> usize {
        match self.cur {
            Some(i) => i,
            None => self.new_layer(0, String::new()),
        }
    }

    fn lwo2_chunk(&mut self, c: Chunk) -> Res<()> {
        let bytes = self.bytes;
        let mut b = Bin::new(bytes, c.at, c.end);
        match &c.id {
            b"TAGS" => {
                while b.left() > 0 {
                    let s = b.s0();
                    self.tags.push(s);
                }
            }
            b"LAYR" => {
                self.has_layr = true;
                let num = b.u16()?;
                b.u16()?; // flags
                b.vec()?; // pivot: kept out of the points, see the header
                let name = b.s0();
                self.new_layer(num, name);
            }
            b"PNTS" => {
                let i = self.current();
                self.layers[i].points = read_points(&mut b)?;
            }
            b"POLS" => {
                let ty = b.id()?;
                let i = self.current();
                while b.left() >= 2 {
                    let n = (b.u16()? & 0x3ff) as usize; // the top six bits are the polygon's flags
                    let mut verts = Vec::new();
                    for _ in 0..n {
                        verts.push(b.vx()?);
                    }
                    self.layers[i].polys.push(Poly { ty, verts, surface: None, src: None, uv: None });
                }
            }
            b"PTAG" => {
                let ty = b.id()?;
                if ty != *b"SURF" {
                    return Ok(()); // PART, SMGP and COLR tags are not read
                }
                let i = self.current();
                while b.left() >= 2 {
                    let poly = b.vx()?;
                    let tag = b.u16()?;
                    self.layers[i].poly_tag.insert(poly, tag);
                }
            }
            b"VMAP" => {
                let ty = b.id()?;
                let dim = b.u16()? as usize;
                let map_name = b.s0();
                if ty != *b"TXUV" || dim < 2 {
                    return Ok(());
                }
                let i = self.current();
                let map = self.layers[i].vmap.entry(map_name).or_default();
                while b.left() >= 2 + 4 * dim {
                    let vert = b.vx()?;
                    let vals = read_floats(&mut b, dim)?;
                    map.insert(vert, (vals[0], vals[1]));
                }
            }
            b"VMAD" => {
                let ty = b.id()?;
                let dim = b.u16()? as usize;
                let map_name = b.s0();
                if ty != *b"TXUV" || dim < 2 {
                    return Ok(());
                }
                let i = self.current();
                let map = self.layers[i].vmad.entry(map_name).or_default();
                while b.left() >= 4 + 4 * dim {
                    let vert = b.vx()?;
                    let poly = b.vx()?;
                    let vals = read_floats(&mut b, dim)?;
                    map.insert((vert, poly), (vals[0], vals[1]));
                }
            }
            b"CLIP" => {
                let hi = b.u16()? as u32;
                let lo = b.u16()? as u32;
                let index = hi * 65536 + lo;
                for s in chunks_of(bytes, b.pos, c.end, false) {
                    if s.id == *b"STIL" {
                        let path = Bin::new(bytes, s.at, s.end).s0();
                        self.clips.insert(index, path);
                    }
                }
            }
            b"SURF" => {
                let surf_name = b.s0();
                b.s0(); // the surface this one inherits from
                let subs = chunks_of(bytes, b.pos, c.end, false);
                let surf = self.surfaces.entry(surf_name).or_default();
                for s in subs {
                    let mut sb = Bin::new(bytes, s.at, s.end);
                    match &s.id {
                        b"COLR" => {
                            let r = sb.f32()?;
                            let g = sb.f32()?;
                            let bl = sb.f32()?;
                            surf.color = Some([r, g, bl]);
                        }
                        b"TRAN" => {
                            let t = sb.f32()?;
                            if t > 0.0 {
                                surf.opacity = Some(js::max(0.0, 1.0 - t));
                            }
                        }
                        b"BLOK" => {
                            let block = read_block(bytes, s)?;
                            surf.blocks.push(block);
                        }
                        _ => {}
                    }
                }
            }
            b"NODS" => self.node_trees += 1,
            _ => {} // BBOX, VERS, ENVL, ... are not used
        }
        Ok(())
    }

    fn lwob_chunk(&mut self, c: Chunk) -> Res<()> {
        let bytes = self.bytes;
        let mut b = Bin::new(bytes, c.at, c.end);
        match &c.id {
            b"SRFS" => {
                while b.left() > 0 {
                    let s = b.s0();
                    self.tags.push(s);
                }
            }
            b"PNTS" => {
                let i = self.current();
                self.layers[i].points = read_points(&mut b)?;
            }
            b"POLS" => {
                let i = self.current();
                while b.left() >= 2 {
                    let n = b.u16()? as usize;
                    let mut verts = Vec::new();
                    for _ in 0..n {
                        verts.push(b.u16()? as u32);
                    }
                    let surface = b.i16()? as i64;
                    self.layers[i].polys.push(Poly { ty: *b"FACE", verts, surface: Some(surface), src: None, uv: None });
                }
            }
            b"SURF" => {
                let surf_name = b.s0();
                let subs = chunks_of(bytes, b.pos, c.end, false);
                let surf = self.surfaces.entry(surf_name).or_default();
                for s in subs {
                    let mut sb = Bin::new(bytes, s.at, s.end);
                    match &s.id {
                        b"COLR" => {
                            let r = sb.u8v()? as f64 / 255.0;
                            let g = sb.u8v()? as f64 / 255.0;
                            let bl = sb.u8v()? as f64 / 255.0;
                            surf.color = Some([r, g, bl]);
                        }
                        b"TRAN" => {
                            let t = sb.i16()? as f64 / 256.0;
                            if t > 0.0 {
                                surf.opacity = Some(js::max(0.0, 1.0 - t));
                            }
                        }
                        b"TIMG" => surf.lwob_image = Some(sb.s0()),
                        _ => {}
                    }
                }
            }
            b"CRVS" => self.skip("curve", 1),
            b"PCHS" => self.skip("subpatch", 1),
            _ => {}
        }
        Ok(())
    }

    /// The image a colour texture (LWO2) or an LWOB surface names: placed on the layer when projected by UV and the
    /// layer holds the map, else skipped with a warning.
    fn place_image(&mut self, surf: Option<&Surface>, layer: &Layer) -> Option<Placed> {
        if self.lwob {
            if surf.and_then(|s| s.lwob_image.as_deref()).is_some_and(|s| !s.is_empty()) {
                self.skip("texture", 1);
                self.warn(
                    "lwob-texture".into(),
                    "LWOB textures (TIMG) are not placed: their projections are not read, so their surfaces are drawn plain".into(),
                );
            }
            return None;
        }
        let block = surf?.blocks.iter().find(|b| b.channel == *b"COLR" && b.clip.is_some())?;
        let clip = block.clip?;
        if block.proj != Some(5) || block.uv_map.is_none() {
            self.skip("texture", 1);
            self.warn(
                "proj".into(),
                "a surface's image is projected by a mode this reader does not place (only UV, PROJ 5, is), so its surfaces are drawn plain".into(),
            );
            return None;
        }
        let uv_map = block.uv_map.clone()?;
        if !layer.vmap.contains_key(&uv_map) {
            self.skip("texture", 1);
            self.warn(
                format!("map:{uv_map}"),
                format!("a surface's image uses the UV map {uv_map}, which its layer does not hold, so its surfaces are drawn plain"),
            );
            return None;
        }
        let texture = self.texture_for(clip)?;
        Some(Placed { texture, uv_map })
    }

    /// A clip's picture as a texture (made once per clip): found by base name among the files, else skipped.
    fn texture_for(&mut self, clip: u32) -> Option<usize> {
        if let Some(known) = self.texture_of.get(&clip) {
            return *known;
        }
        let path = self.clips.get(&clip).cloned();
        let found = path.as_deref().and_then(|p| self.by_base.get(&base_key(p)).copied());
        let pic = match (path.as_deref(), found) {
            (Some(p), Some(data)) => picture_of(data, p),
            _ => None,
        };
        let (Some(p), Some(_), Some((image, mime))) = (path.as_deref(), found, pic) else {
            self.skip("texture", 1);
            let shown = match path.as_deref() {
                Some(p) if !p.is_empty() => base_key(p),
                _ => format!("clip {clip}"),
            };
            self.warn(
                format!("image:{clip}"),
                format!("texture image {shown} is not in the files, so its surfaces are drawn plain"),
            );
            self.texture_of.insert(clip, None);
            return None;
        };
        let base = base_key(p);
        let name = match base.rfind('.') {
            Some(d) if d > 0 => base[..d].to_string(),
            _ => base.clone(),
        };
        self.textures.push(Obj::new().set("name", name).set("image", image).set("mime", mime).set("size", 1u32).into());
        let idx = self.textures.len() - 1;
        self.texture_of.insert(clip, Some(idx));
        Some(idx)
    }
}

/// An LWO2 texture block (BLOK): its image channel, clip, projection and UV map name.
fn read_block(bytes: &[u8], c: Chunk) -> Res<ImageBlock> {
    let mut block = ImageBlock { channel: *b"COLR", clip: None, proj: None, uv_map: None };
    for s in chunks_of(bytes, c.at, c.end, false) {
        let mut sb = Bin::new(bytes, s.at, s.end);
        match &s.id {
            b"IMAP" => {
                sb.s0(); // the ordinal
                for k in chunks_of(bytes, sb.pos, s.end, false) {
                    if k.id == *b"CHAN" {
                        block.channel = ascii4(bytes, k.at);
                    }
                }
            }
            b"IMAG" => block.clip = Some(sb.vx()?),
            b"PROJ" => block.proj = Some(sb.u16()?),
            b"VMAP" => block.uv_map = Some(sb.s0()),
            _ => {}
        }
    }
    Ok(block)
}

/// Reads a LightWave object (LWOB, LWO2 or LWO3). `files` holds the sibling files the textures are found by base name.
pub fn read_lwo<'a>(bytes: &'a [u8], name: &str, files: &[(&str, &'a [u8])]) -> Result<Value, String> {
    if bytes.len() < 12 || ascii4(bytes, 0) != *b"FORM" {
        return Err(format!("{name} is not a LightWave object (no FORM)"));
    }
    let form = ascii4(bytes, 8);
    if form != *b"LWOB" && form != *b"LWO2" && form != *b"LWO3" {
        return Err(format!(
            "{name} is a FORM {}, not a LightWave object (LWOB, LWO2 or LWO3)",
            latin1(&form)
        ));
    }
    let lwob = form == *b"LWOB";
    let mut r = Reader {
        bytes,
        lwob,
        by_base: HashMap::new(),
        skipped: Vec::new(),
        warnings: Vec::new(),
        warned: HashSet::new(),
        tags: Vec::new(),
        layers: Vec::new(),
        cur: None,
        has_layr: false,
        surfaces: HashMap::new(),
        clips: HashMap::new(),
        node_trees: 0,
        textures: Vec::new(),
        texture_of: HashMap::new(),
    };
    for &(path, data) in files {
        r.by_base.insert(base_key(path), data);
    }
    if form == *b"LWO3" {
        r.warn(
            "lwo3".into(),
            "LWO3 (2015+): read with the LWO2 rules; no LWO3 sample has been read yet, so its nodes and newer chunks are not checked".into(),
        );
    }

    let end = (8u64 + be_u32(bytes, 4) as u64).min(bytes.len() as u64) as usize;
    for c in chunks_of(bytes, 12, end, true) {
        let res = if lwob { r.lwob_chunk(c) } else { r.lwo2_chunk(c) };
        if res.is_err() {
            let id = latin1(&c.id);
            r.warn(format!("cut:{id}"), format!("a {id} chunk is cut short and partly read"));
        }
    }

    // ---- parts ----
    let layers = std::mem::take(&mut r.layers);
    let mut parts: Vec<Part> = Vec::new();
    let mut counts = Counts::default();
    // the faces the file's subdivision patches may still have
    let mut room = SMOOTH_MAX_FACES;
    for original in &layers {
        let fine = r.smoothed(original, &mut room, &mut counts);
        let layer = fine.as_ref().unwrap_or(original);
        let group = r.has_layr.then(|| if layer.name.is_empty() { layer.num.to_string() } else { layer.name.clone() });
        let mut placed: HashMap<String, Option<Placed>> = HashMap::new();
        let mut part_of: HashMap<String, usize> = HashMap::new();
        for (pi, poly) in layer.polys.iter().enumerate() {
            let ty = poly.ty;
            if ty == *b"CURV" {
                counts.curve += 1;
                continue;
            }
            if ty == *b"BONE" {
                counts.bone += 1;
                continue;
            }
            if ty == *b"MBAL" {
                counts.metaball += 1;
                continue;
            }
            if r.lwob && poly.surface.unwrap_or(1) < 0 {
                counts.detail += 1;
                continue;
            }
            if poly.verts.len() < 3 {
                counts.degenerate += 1;
                continue;
            }
            if poly.verts.iter().any(|&v| v as usize >= layer.points.len()) {
                counts.bad_index += 1;
                continue;
            }
            let corners: Vec<Vec3> = poly.verts.iter().map(|&v| layer.points[v as usize]).collect();
            let tris = triangulate(&corners);
            if tris.is_empty() {
                counts.degenerate += 1;
                continue;
            }

            let surface_name = r.surface_name(layer, poly, pi);
            let idx = match part_of.get(&surface_name) {
                Some(&i) => i,
                None => {
                    let surf = r.surfaces.get(&surface_name).cloned();
                    let i = parts.len();
                    parts.push(Part {
                        name: surface_name.clone(),
                        faces: Vec::new(),
                        group: group.clone(),
                        color: surf.as_ref().and_then(|s| s.color),
                        opacity: surf.as_ref().and_then(|s| s.opacity),
                        uvs: None,
                        texture: None,
                    });
                    part_of.insert(surface_name.clone(), i);
                    let p = r.place_image(surf.as_ref(), layer);
                    placed.insert(surface_name.clone(), p);
                    i
                }
            };
            let place: Option<Placed> = placed.get(&surface_name).cloned().flatten();
            for [a, b, c] in tris {
                // reflected to right-handed: z negated, and the corners taken in the other order so each face stays outward
                let order = [a, c, b];
                let mut face = Vec::with_capacity(9);
                for &k in &order {
                    let p = corners[k];
                    face.push(p[0]);
                    face.push(p[1]);
                    face.push(-p[2]);
                }
                parts[idx].faces.extend_from_slice(&face);
                if let Some(pl) = &place {
                    let mut uv = Vec::with_capacity(6);
                    for &k in &order {
                        let vert = poly.verts[k];
                        let at = match &poly.uv {
                            Some(t) => Some((t[2 * k], t[2 * k + 1])),
                            None => uv_of(layer, &pl.uv_map, vert, poly.src.unwrap_or(pi as u32)),
                        };
                        if at.is_none() {
                            counts.missing_uv += 1;
                        }
                        let (u, v) = at.unwrap_or((0.0, 0.0));
                        uv.push(u);
                        uv.push(v);
                    }
                    parts[idx].uvs.get_or_insert_with(Vec::new).extend_from_slice(&uv);
                    parts[idx].texture = Some(pl.texture);
                }
            }
        }
    }

    if counts.subdivision > 0 {
        r.skip("smooth mesh kept as its cage", 1);
    }
    if counts.missing_uv > 0 {
        r.warn("uv-missing".into(), format!("{} corners have no UV in their map, so they take (0, 0)", counts.missing_uv));
    }
    if counts.curve > 0 {
        r.skip("curve", counts.curve);
    }
    if counts.bone > 0 {
        r.skip("bone", counts.bone);
    }
    if counts.metaball > 0 {
        r.skip("metaball", counts.metaball);
    }
    if counts.detail > 0 {
        r.skip("detail polygon", counts.detail);
        r.warn("detail".into(), "LWOB detail polygons (a negative surface index) are not drawn: their use is not confirmed".into());
    }
    if counts.degenerate > 0 {
        r.skip("degenerate polygon", counts.degenerate);
    }
    if counts.bad_index > 0 {
        r.skip("polygon with a bad point index", counts.bad_index);
    }
    if r.node_trees > 0 {
        r.warn(
            "nods".into(),
            format!("{} surface node trees (NODS) are not read; their surfaces keep the plain colour", r.node_trees),
        );
    }

    let parts_out: Vec<Value> = parts.into_iter().map(part_value).collect();
    let skipped = r.skipped.iter().fold(Obj::new(), |o, &(k, n)| o.set(k, n as f64));
    let mut out = Obj::new()
        .set("parts", parts_out)
        .set("skipped", skipped)
        .set("frame", Obj::new().set("mm", 1000.0).set("yUp", true));
    out = out.set_opt("textures", (!r.textures.is_empty()).then(|| std::mem::take(&mut r.textures)));
    out = out.set_opt("warnings", (!r.warnings.is_empty()).then(|| std::mem::take(&mut r.warnings)));
    Ok(out.into())
}

fn part_value(p: Part) -> Value {
    let (xyz, starts) = flat::runs(&p.faces, 9);
    let faces_n = starts.len();
    let mut o = Obj::new().set("name", p.name).set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
    o = o.set_opt("group", p.group);
    o = o.set_opt("color", p.color.map(|c| Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2])));
    o = o.set_opt("opacity", p.opacity);
    if let Some(u) = &p.uvs {
        let (uvs, us) = flat::runs(u, 6);
        let follows = us.len() == faces_n;
        o = o.set("uvs", Value::F64s(uvs)).set_opt("uvStarts", (!follows).then(|| Value::U32s(us)));
    }
    o = o.set_opt("texture", p.texture);
    o.into()
}

fn read_points(b: &mut Bin<'_>) -> Res<Vec<Vec3>> {
    let mut out = Vec::new();
    while b.left() >= 12 {
        out.push(b.vec()?);
    }
    Ok(out)
}

fn read_floats(b: &mut Bin<'_>, n: usize) -> Res<Vec<f64>> {
    let mut out = Vec::new();
    for _ in 0..n {
        out.push(b.f32()?);
    }
    Ok(out)
}

/// The triangles of a polygon, as corner indices into it. A convex polygon is fanned from its first corner; any other
/// is cut by earcut in the plane of its Newell normal. Each triangle is turned to face the polygon's normal.
fn triangulate(pts: &[Vec3]) -> Vec<[usize; 3]> {
    let n = pts.len();
    let normal = newell(pts);
    let len = hypot3(normal[0], normal[1], normal[2]);
    if len < 1e-12 {
        return Vec::new();
    }
    let nn = [normal[0] / len, normal[1] / len, normal[2] / len];
    let mut convex = true;
    let mut i = 0;
    while i < n && convex {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        let c = pts[(i + 2) % n];
        let e1 = sub(b, a);
        let e2 = sub(c, b);
        if dot(cross(e1, e2), nn) < -1e-12 * (len + 1.0) {
            convex = false;
        }
        i += 1;
    }
    if convex {
        return (1..n.saturating_sub(1)).map(|i| [0, i, i + 1]).collect();
    }
    let (x, y, z) = (nn[0].abs(), nn[1].abs(), nn[2].abs());
    let k = if x >= y && x >= z {
        0
    } else if y >= z {
        1
    } else {
        2
    };
    let (u, v) = match k {
        0 => (1, 2),
        1 => (2, 0),
        _ => (0, 1),
    };
    let mut flat = Vec::with_capacity(n * 2);
    for p in pts {
        flat.push(p[u]);
        flat.push(p[v]);
    }
    let idx = earcut(&flat, &[], 2);
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 < idx.len() {
        let (mut a, mut b, c) = (idx[i], idx[i + 1], idx[i + 2]);
        let t = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
        if dot(t, nn) < 0.0 {
            std::mem::swap(&mut a, &mut b);
        }
        out.push([a, b, c]);
        i += 3;
    }
    out
}

fn newell(pts: &[Vec3]) -> Vec3 {
    let (mut x, mut y, mut z) = (0.0, 0.0, 0.0);
    let n = pts.len();
    for i in 0..n {
        let p = pts[i];
        let q = pts[(i + 1) % n];
        x += (p[1] - q[1]) * (p[2] + q[2]);
        y += (p[2] - q[2]) * (p[0] + q[0]);
        z += (p[0] - q[0]) * (p[1] + q[1]);
    }
    [x, y, z]
}

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn uv_of(layer: &Layer, uv_map: &str, vert: u32, pi: u32) -> Option<(f64, f64)> {
    layer.vmad.get(uv_map).and_then(|m| m.get(&(vert, pi))).or_else(|| layer.vmap.get(uv_map).and_then(|m| m.get(&vert))).copied()
}

impl Reader<'_> {
    fn surface_name(&self, layer: &Layer, poly: &Poly, pi: usize) -> String {
        let tag = if self.lwob {
            let idx = poly.surface.unwrap_or(1).abs() - 1;
            usize::try_from(idx).ok().and_then(|i| self.tags.get(i))
        } else {
            layer.poly_tag.get(&poly.src.unwrap_or(pi as u32)).and_then(|&t| self.tags.get(t as usize))
        };
        tag.cloned().unwrap_or_else(|| "Default".to_string())
    }

    /// read.ts's smoothed: the layer with its patches subdivided, or None to read it as it is.
    fn smoothed(&self, layer: &Layer, room: &mut f64, counts: &mut Counts) -> Option<Layer> {
        let patch = |poly: &Poly| (poly.ty == *b"PTCH" || poly.ty == *b"SUBD") && poly.verts.len() >= 3 && poly.verts.iter().all(|&v| (v as usize) < layer.points.len());
        let of: Vec<usize> = layer.polys.iter().enumerate().filter(|(_, p)| patch(p)).map(|(i, _)| i).collect();
        if of.is_empty() {
            return None;
        }
        let sides: usize = of.iter().map(|&pi| layer.polys[pi].verts.len()).sum();
        let levels = smooth_levels(sides as f64, 2.0, *room);
        if levels == 0.0 {
            counts.subdivision += of.len();
            return None;
        }
        *room -= sides as f64 * 4f64.powf(levels - 1.0);
        let mut mapped = false;
        let uvs: Vec<Vec<f64>> = of
            .iter()
            .map(|&pi| {
                let poly = &layer.polys[pi];
                let block = self.surfaces.get(&self.surface_name(layer, poly, pi)).and_then(|s| s.blocks.iter().find(|b| b.channel == *b"COLR" && b.clip.is_some()));
                let uv_map = block.filter(|b| b.proj == Some(5)).and_then(|b| b.uv_map.clone());
                let mut out = Vec::new();
                for &v in &poly.verts {
                    match &uv_map {
                        Some(m) if layer.vmap.contains_key(m) => {
                            mapped = true;
                            let at = uv_of(layer, m, v, pi as u32);
                            if at.is_none() {
                                counts.missing_uv += 1;
                            }
                            let (u, w) = at.unwrap_or((0.0, 0.0));
                            out.push(u);
                            out.push(w);
                        }
                        _ => out.extend([0.0, 0.0]),
                    }
                }
                out
            })
            .collect();
        let mesh = Mesh {
            points: layer.points.clone(),
            faces: of.iter().map(|&pi| layer.polys[pi].verts.iter().map(|&v| v as usize).collect()).collect(),
            creases: Vec::new(),
            corners: Vec::new(),
            keep_corners: true,
            uvs: if mapped { Some(uvs) } else { None },
            from: Vec::new(),
        };
        let fine = subdivide(&mesh, levels);
        let offset = layer.points.len() as u32;
        let mut pieces: Vec<Vec<Poly>> = of.iter().map(|_| Vec::new()).collect();
        for (k, f) in fine.faces.iter().enumerate() {
            let from = fine.from[k];
            pieces[from].push(Poly {
                ty: *b"FACE",
                verts: f.iter().map(|&v| offset + v as u32).collect(),
                surface: layer.polys[of[from]].surface,
                src: Some(of[from] as u32),
                uv: fine.uvs.as_ref().map(|u| u[k].clone()),
            });
        }
        let mut next = 0;
        let mut polys = Vec::new();
        let mut pieces = pieces.into_iter();
        for (pi, poly) in layer.polys.iter().enumerate() {
            if of.get(next) == Some(&pi) {
                next += 1;
                polys.extend(pieces.next().unwrap_or_default());
            } else {
                polys.push(Poly { ty: poly.ty, verts: poly.verts.clone(), surface: poly.surface, src: Some(pi as u32), uv: None });
            }
        }
        let mut points = layer.points.clone();
        points.extend(fine.points.iter().copied());
        Some(Layer {
            num: layer.num,
            name: layer.name.clone(),
            points,
            polys,
            poly_tag: layer.poly_tag.clone(),
            vmap: layer.vmap.clone(),
            vmad: layer.vmad.clone(),
        })
    }
}
