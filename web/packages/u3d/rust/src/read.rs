//! read.ts step for step: parseU3d (the block walk, modifier chains, meshes, shaders and materials, nodes and their world
//! transforms, the placed parts), pdf3dStreams and parsePdf3d (a PDF's 3D streams), and parsePrc. The PDF scans reproduce
//! the TypeScript's regular expressions by hand, over the bytes (the TypeScript reads them as latin1, one character a byte,
//! where JavaScript's \s takes the byte 0xA0 too).

use crate::bits::{Bits, Decoder, C_SHADING};
use crate::progressive::{read_growth, GrowConfig, GrownFace, GrownMesh};
use rodeo_format::{js, text, Obj, Value};
use std::collections::{HashMap, HashSet};

const BT_FILE_HEADER: u32 = 0x00443355;
const BT_REFERENCE: u32 = 0xffffff12;
const BT_CHAIN: u32 = 0xffffff14;
const BT_PRIORITY: u32 = 0xffffff15;
const BT_NEW_TYPE: u32 = 0xffffff16;
const BT_GROUP: u32 = 0xffffff21;
const BT_MODEL: u32 = 0xffffff22;
const BT_LIGHT: u32 = 0xffffff23;
const BT_VIEW: u32 = 0xffffff24;
const BT_CLOD_DECL: u32 = 0xffffff31;
const BT_CLOD_BASE: u32 = 0xffffff3b;
const BT_CLOD_PROGRESSIVE: u32 = 0xffffff3c;
const BT_LINE_SET: u32 = 0xffffff3f;
const BT_SHADING: u32 = 0xffffff45;
const BT_CLOD_MODIFIER: u32 = 0xffffff46;
const BT_LIGHT_RESOURCE: u32 = 0xffffff51;
const BT_VIEW_RESOURCE: u32 = 0xffffff52;
const BT_LIT_SHADER: u32 = 0xffffff53;
const BT_MATERIAL: u32 = 0xffffff54;
const BT_TEXTURE: u32 = 0xffffff55;
const BT_MOTION: u32 = 0xffffff56;
const BT_TEXTURE_CONT: u32 = 0xffffff5c;

const MAX_VERTICES: u64 = 1 << 20;
/// the spec has no nested modifier chains; see read.ts's MAX_CHAIN_DEPTH
const MAX_CHAIN_DEPTH: u32 = 8;
const IDENTITY: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

/// A part of the file's model: a material's triangles of a placed mesh (read.ts's MeshPart).
pub struct Part {
    pub name: String,
    pub faces: Vec<Vec<f64>>,
    pub color: Option<[f64; 3]>,
    pub opacity: Option<f64>,
}

/// What a U3D or a PDF's 3D model reads to (read.ts's MeshFile): the parts, what was left out, the units when the file says
/// them, and the warnings.
pub struct MeshFile {
    pub parts: Vec<Part>,
    pub skipped: Vec<(String, f64)>,
    pub frame_mm: Option<f64>,
    pub warnings: Vec<String>,
}

impl MeshFile {
    /// The TypeScript's object: parts, skipped, then frame and warnings when set, keys in that order.
    pub fn into_value(self) -> Value {
        let parts: Vec<Value> = self
            .parts
            .into_iter()
            .map(|p| {
                // the faces flat: their corners one run (xyz), where each face starts in it beside it (starts, one more than the faces)
                let mut xyz: Vec<f64> = Vec::with_capacity(p.faces.iter().map(|f| f.len()).sum());
                let mut starts: Vec<u32> = Vec::with_capacity(p.faces.len() + 1);
                for f in &p.faces {
                    starts.push(xyz.len() as u32);
                    xyz.extend_from_slice(f);
                }
                starts.push(xyz.len() as u32);
                let mut o = Obj::new().set("name", p.name.as_str()).set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
                if let Some(c) = p.color {
                    o = o.set("color", Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]));
                }
                if let Some(op) = p.opacity {
                    o = o.set("opacity", op);
                }
                Value::from(o)
            })
            .collect();
        let mut skipped = Obj::new();
        for (k, v) in &self.skipped {
            skipped.put(k, *v);
        }
        let mut file = Obj::new().set("parts", Value::Arr(parts)).set("skipped", skipped);
        if let Some(mm) = self.frame_mm {
            file = file.set("frame", Obj::new().set("mm", mm).set("yUp", false));
        }
        if !self.warnings.is_empty() {
            file = file.set("warnings", Value::from(self.warnings));
        }
        file.into()
    }
}

/// A modifier chain's shading block: per shading, the names of its shaders.
struct ShadingModifier {
    lists: Vec<Vec<String>>,
}

#[derive(Clone)]
struct ShadingInfo {
    has_diffuse: bool,
    has_specular: bool,
    layers: u64,
}

/// A CLOD mesh declaration: the counts and the shadings (materials) its base mesh uses.
#[derive(Clone)]
struct MeshDecl {
    name: String,
    exclude_normals: bool,
    face_count: u64,
    position_count: u64,
    position_iqf: f64,
    normal_count: u64,
    diffuse_count: u64,
    specular_count: u64,
    texcoord_count: u64,
    shadings: Vec<ShadingInfo>,
}

/// A CLOD base mesh (grown by its progressive continuations): its positions and faces.
struct BaseMesh {
    positions: Vec<[f64; 3]>,
    faces: Vec<GrownFace>,
}

#[derive(Clone, Copy)]
struct Material {
    diffuse: Option<[f64; 3]>,
    opacity: Option<f64>,
}

#[derive(Clone)]
struct Parent {
    name: String,
    m: Vec<f64>,
}

#[derive(Clone)]
struct NodeRec {
    name: String,
    parents: Vec<Parent>,
    /// a model node: the name of its model resource chain; None for a group
    resource: Option<String>,
}

#[derive(Default)]
struct State {
    dec: Decoder,
    decls: Vec<MeshDecl>,
    chain_decls: HashMap<String, Vec<usize>>,
    shadings: HashMap<String, Vec<ShadingModifier>>,
    bases: HashMap<String, BaseMesh>,
    lit_shaders: HashMap<String, String>,
    materials: HashMap<String, Material>,
    nodes: HashMap<String, NodeRec>,
    models: Vec<NodeRec>,
    skipped: Vec<(String, f64)>,
    warnings: Vec<String>,
    failed: u64,
    units_metres: Option<f64>,
    chain_depth: u32,
}

impl State {
    /// `skip(st, what)`: counts one more of what was left out (a key keeps its place, as in the TypeScript's object).
    fn skip(&mut self, what: &str) {
        self.skip_n(what, 1.0);
    }

    fn skip_n(&mut self, what: &str, n: f64) {
        match self.skipped.iter_mut().find(|(k, _)| k == what) {
            Some(slot) => slot.1 += n,
            None => self.skipped.push((what.to_string(), n)),
        }
    }

    /// `st.skipped[what] = value`.
    fn set_skipped(&mut self, what: &str, value: f64) {
        match self.skipped.iter_mut().find(|(k, _)| k == what) {
            Some(slot) => slot.1 = value,
            None => self.skipped.push((what.to_string(), value)),
        }
    }
}

/// One block at a byte offset, and the offset of the next (blocks are padded to 4 bytes); None at the end.
struct Block<'a> {
    typ: u32,
    data: &'a [u8],
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn block_at(bytes: &[u8], at: u64) -> Option<(Block<'_>, u64)> {
    let len = bytes.len() as u64;
    if at + 12 > len {
        return None;
    }
    let a = at as usize;
    let typ = u32_at(bytes, a);
    let data_size = u32_at(bytes, a + 4) as u64;
    let meta_size = u32_at(bytes, a + 8) as u64;
    let data_start = at + 12;
    if data_start + data_size > len {
        return None;
    }
    let data = &bytes[data_start as usize..(data_start + data_size) as usize];
    let mut p = data_start + data_size + ((4 - (data_size % 4)) % 4);
    if p + meta_size > len {
        return None;
    }
    p += meta_size + ((4 - (meta_size % 4)) % 4);
    Some((Block { typ, data }, p))
}

fn read_chain(data: &[u8], st: &mut State) -> Result<(), String> {
    if st.chain_depth >= MAX_CHAIN_DEPTH {
        return Err("chains nested too deep".to_string());
    }
    st.chain_depth += 1;
    let r = read_chain_body(data, st);
    st.chain_depth -= 1;
    r
}

/// The chain's own name, then its modifiers (a chain block's data: its name, flags, bounds, and its modifier blocks).
fn read_chain_body(data: &[u8], st: &mut State) -> Result<(), String> {
    let mut b = Bits::new(data);
    let name = b.str()?;
    b.u32()?; // type
    let attributes = b.u32()? as u64;
    if attributes & 1 != 0 {
        for _ in 0..4 {
            b.f32()?;
        }
    }
    if attributes & 2 != 0 {
        for _ in 0..6 {
            b.f32()?;
        }
    }
    b.align4();
    let count = b.u32()? as u64;
    if count > 512 {
        return Err(format!("a chain with {count} modifiers"));
    }
    let mut at = (js::to_uint32(b.pos) >> 3) as u64;
    for _ in 0..count {
        let (blk, next) = block_at(data, at).ok_or_else(|| "the chain's modifiers end early".to_string())?;
        at = next;
        match blk.typ {
            BT_CLOD_DECL => read_decl(blk.data, st, &name)?,
            BT_SHADING => read_shading(blk.data, st, &name)?,
            _ => read_block(&blk, st)?,
        }
    }
    Ok(())
}

fn read_decl(data: &[u8], st: &mut State, chain: &str) -> Result<(), String> {
    let mut b = Bits::new(data);
    let name = b.str()?;
    b.u32()?; // chain index
    let attrs = b.u32()? as u64;
    let face_count = b.u32()? as u64;
    let position_count = b.u32()? as u64;
    let normal_count = b.u32()? as u64;
    let diffuse_count = b.u32()? as u64;
    let specular_count = b.u32()? as u64;
    let texcoord_count = b.u32()? as u64;
    let shading_count = b.u32()? as u64;
    if shading_count > 64 {
        return Err(format!("a mesh with {shading_count} shadings"));
    }
    let mut shadings = Vec::new();
    for _ in 0..shading_count {
        let sattr = b.u32()? as u64;
        let layers = b.u32()? as u64;
        if layers > 8 {
            return Err(format!("a shading with {layers} texture layers"));
        }
        for _ in 0..layers {
            b.u32()?;
        }
        b.u32()?; // original shading ID
        shadings.push(ShadingInfo { has_diffuse: sattr & 1 != 0, has_specular: sattr & 2 != 0, layers });
    }
    b.u32()?; // minimum resolution
    b.u32()?; // final resolution
    b.u32()?;
    b.u32()?;
    b.u32()?; // quality factors
    let mut iqf = Vec::new();
    for _ in 0..5 {
        iqf.push(b.f32()?); // inverse quantisations: position, normal, texcoord, diffuse, specular
    }
    for _ in 0..3 {
        b.f32()?; // crease, update and tolerance
    }
    let bones = b.u32()? as u64;
    if bones > 0 {
        return Err("a mesh with bones is not read".to_string());
    }
    st.decls.push(MeshDecl {
        name,
        exclude_normals: attrs & 1 != 0,
        face_count,
        position_count,
        position_iqf: iqf[0],
        normal_count,
        diffuse_count,
        specular_count,
        texcoord_count,
        shadings,
    });
    let idx = st.decls.len() - 1;
    st.chain_decls.entry(chain.to_string()).or_default().push(idx);
    Ok(())
}

fn read_shading(data: &[u8], st: &mut State, chain: &str) -> Result<(), String> {
    let mut b = Bits::new(data);
    b.str()?; // name, the chain's name
    b.u32()?; // chain index
    b.u32()?; // attributes
    let list_count = b.u32()? as u64;
    let mut lists = Vec::new();
    for _ in 0..list_count {
        let n = b.u32()? as u64;
        let mut names = Vec::new();
        for _ in 0..n {
            names.push(b.str()?);
        }
        lists.push(names);
    }
    st.shadings.entry(chain.to_string()).or_default().push(ShadingModifier { lists });
    Ok(())
}

fn read_base(data: &[u8], st: &mut State) -> Result<(), String> {
    st.dec.reset();
    let mut b = Bits::new(data);
    let name = b.str()?;
    b.u32()?; // chain index
    let face_count = b.u32()? as u64;
    let pos_count = b.u32()? as u64;
    let norm_count = b.u32()? as u64;
    let diff_count = b.u32()? as u64;
    let spec_count = b.u32()? as u64;
    let tex_count = b.u32()? as u64;
    for n in [face_count, pos_count, norm_count, diff_count, spec_count, tex_count] {
        if n > MAX_VERTICES {
            return Err("a base mesh is too big".to_string());
        }
    }
    let decl = st
        .decls
        .iter()
        .find(|d| d.name == name)
        .cloned()
        .ok_or_else(|| format!("no CLOD mesh declaration named \"{name}\" before its base mesh"))?;
    let mut positions: Vec<[f64; 3]> = Vec::new();
    for _ in 0..pos_count {
        positions.push([b.f32()?, b.f32()?, b.f32()?]);
    }
    for _ in 0..norm_count {
        for _ in 0..3 {
            b.f32()?;
        }
    }
    for _ in 0..diff_count {
        for _ in 0..4 {
            b.f32()?;
        }
    }
    for _ in 0..spec_count {
        for _ in 0..4 {
            b.f32()?;
        }
    }
    for _ in 0..tex_count {
        for _ in 0..4 {
            b.f32()?;
        }
    }

    let mut faces: Vec<GrownFace> = Vec::new();
    let dec = &mut st.dec;
    for _ in 0..face_count {
        let material = dec.read_compressed_u32(&mut b, C_SHADING)?;
        if material >= decl.shadings.len() as u64 {
            return Err("a face with a shading the declaration does not have".to_string());
        }
        let sh = decl.shadings[material as usize].clone();
        let mut pos = [0u64; 3];
        for slot in pos.iter_mut() {
            let p = dec.read_compressed_u32(&mut b, 0x0400 + pos_count)?;
            if p >= decl.position_count {
                return Err("a face's position index is out of range".to_string());
            }
            *slot = p;
            if !decl.exclude_normals {
                let n = dec.read_compressed_u32(&mut b, 0x0400 + norm_count)?;
                if n >= decl.normal_count {
                    return Err("a face's normal index is out of range".to_string());
                }
            }
            if sh.has_diffuse {
                let d = dec.read_compressed_u32(&mut b, 0x0400 + diff_count)?;
                if d >= decl.diffuse_count {
                    return Err("a face's colour index is out of range".to_string());
                }
            }
            if sh.has_specular {
                let s = dec.read_compressed_u32(&mut b, 0x0400 + spec_count)?;
                if s >= decl.specular_count {
                    return Err("a face's colour index is out of range".to_string());
                }
            }
            for _ in 0..sh.layers {
                let t = dec.read_compressed_u32(&mut b, 0x0400 + tex_count)?;
                if t >= decl.texcoord_count {
                    return Err("a face's texture index is out of range".to_string());
                }
            }
        }
        faces.push(GrownFace { material, pos });
    }
    dec.release(C_SHADING);
    st.bases.insert(name, BaseMesh { positions, faces });
    Ok(())
}

/// A progressive mesh continuation: its mesh's name, chain index and update range, then the resolution updates.
fn read_progressive_block(data: &[u8], st: &mut State) -> Result<(), String> {
    let mut b = Bits::new(data);
    let name = b.str()?;
    b.u32()?; // chain index
    let start = b.u32()? as u64;
    let end = b.u32()? as u64;
    let decl = st
        .decls
        .iter()
        .find(|d| d.name == name)
        .cloned()
        .ok_or_else(|| format!("no CLOD mesh declaration named \"{name}\" before its progressive continuation"))?;
    if end < start || end - start > MAX_VERTICES {
        return Err("a progressive range that is not read".to_string());
    }
    let not_read = "a progressive mesh with colours or texture coordinates is not read";
    if decl.diffuse_count > 0 || decl.specular_count > 0 || decl.texcoord_count > 0 {
        return Err(not_read.to_string());
    }
    if decl.shadings.iter().any(|s| s.has_diffuse || s.has_specular || s.layers > 0) {
        return Err(not_read.to_string());
    }
    // grown on a copy, so that a block that fails leaves the base layer as it was
    let mut work = match st.bases.get(&name) {
        Some(base) => GrownMesh {
            positions: base.positions.clone(),
            faces: base.faces.iter().map(|f| GrownFace { material: f.material, pos: f.pos }).collect(),
        },
        None => GrownMesh { positions: Vec::new(), faces: Vec::new() },
    };
    st.dec.reset();
    let cfg = GrowConfig { position_iqf: decl.position_iqf, exclude_normals: decl.exclude_normals, shading_count: decl.shadings.len() as u64 };
    read_growth(&mut b, &mut st.dec, &mut work, &cfg, end - start)?;
    st.dec.release(C_SHADING);
    if work.positions.len() as u64 != decl.position_count || work.faces.len() as u64 != decl.face_count {
        return Err(format!(
            "the progressive mesh grew to {} positions and {} faces, the declaration says {} and {}",
            work.positions.len(),
            work.faces.len(),
            decl.position_count,
            decl.face_count
        ));
    }
    st.bases.insert(name, BaseMesh { positions: work.positions, faces: work.faces });
    Ok(())
}

fn read_group(data: &[u8], st: &mut State) -> Result<(), String> {
    let mut b = Bits::new(data);
    let name = b.str()?;
    let parents = read_parents(&mut b)?;
    st.nodes.insert(name.clone(), NodeRec { name, parents, resource: None });
    Ok(())
}

fn read_model(data: &[u8], st: &mut State) -> Result<(), String> {
    let mut b = Bits::new(data);
    let name = b.str()?;
    let parents = read_parents(&mut b)?;
    let resource = b.str()?;
    b.u32()?; // visibility
    let node = NodeRec { name: name.clone(), parents, resource: Some(resource) };
    st.nodes.insert(name, node.clone());
    st.models.push(node);
    Ok(())
}

fn read_parents(b: &mut Bits) -> Result<Vec<Parent>, String> {
    let n = b.u32()? as u64;
    if n > 256 {
        return Err("a node with too many parents".to_string());
    }
    let mut out = Vec::new();
    for _ in 0..n {
        let name = b.str()?;
        let mut m = Vec::with_capacity(16);
        for _ in 0..16 {
            m.push(b.f32()?);
        }
        out.push(Parent { name, m });
    }
    Ok(out)
}

fn read_lit(data: &[u8], st: &mut State) -> Result<(), String> {
    let mut b = Bits::new(data);
    let name = b.str()?;
    b.u32()?; // attributes
    b.f32()?; // alpha test reference
    for _ in 0..5 {
        b.u32()?;
    }
    let material = b.str()?;
    st.lit_shaders.insert(name, material);
    Ok(())
}

fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::max(0.0, js::min(1.0, v))
    } else {
        0.0
    }
}

fn read_material(data: &[u8], st: &mut State) -> Result<(), String> {
    let mut b = Bits::new(data);
    let name = b.str()?;
    let attrs = b.u32()? as u64;
    let mut m = Material { diffuse: None, opacity: None };
    if attrs & 1 != 0 {
        for _ in 0..3 {
            b.f32()?; // ambient
        }
    }
    if attrs & 2 != 0 {
        let r = clamp01(b.f32()?);
        let g = clamp01(b.f32()?);
        let bl = clamp01(b.f32()?);
        m.diffuse = Some([r, g, bl]);
    }
    if attrs & 4 != 0 {
        for _ in 0..3 {
            b.f32()?; // specular
        }
    }
    if attrs & 8 != 0 {
        for _ in 0..3 {
            b.f32()?; // emissive
        }
    }
    if attrs & 0x10 != 0 {
        b.f32()?; // reflectivity
    }
    if attrs & 0x20 != 0 {
        m.opacity = Some(clamp01(b.f32()?));
    }
    st.materials.insert(name, m);
    Ok(())
}

/// One block of the file (or of a chain), dispatched by its type.
fn read_block(block: &Block, st: &mut State) -> Result<(), String> {
    let data = block.data;
    match block.typ {
        BT_FILE_HEADER => {
            let mut b = Bits::new(data);
            b.i16()?; // major version
            b.i16()?; // minor version
            let profile = b.u32()? as u64;
            st.dec.no_compression = profile & 4 != 0;
            b.u32()?; // declaration size
            b.u32()?; // file size, low
            b.u32()?; // file size, high
            b.u32()?; // character encoding
            // the units scaling factor is there only when the profile says the units are defined (9.4.1.6)
            if profile & 8 != 0 {
                let factor = b.f64()?;
                if factor.is_finite() && factor > 0.0 {
                    st.units_metres = Some(factor);
                }
            }
            Ok(())
        }
        BT_CHAIN => read_chain(data, st),
        BT_CLOD_DECL => read_decl(data, st, ""),
        BT_CLOD_BASE => read_base(data, st),
        BT_CLOD_PROGRESSIVE => read_progressive_block(data, st),
        BT_GROUP => read_group(data, st),
        BT_MODEL => read_model(data, st),
        BT_LIGHT => {
            st.skip("light node");
            Ok(())
        }
        BT_VIEW => {
            st.skip("view node");
            Ok(())
        }
        BT_LINE_SET => {
            st.skip("line set");
            Ok(())
        }
        BT_LIT_SHADER => read_lit(data, st),
        BT_MATERIAL => read_material(data, st),
        BT_TEXTURE | BT_TEXTURE_CONT => {
            st.skip("texture");
            Ok(())
        }
        BT_LIGHT_RESOURCE => {
            st.skip("light");
            Ok(())
        }
        BT_VIEW_RESOURCE => {
            st.skip("view");
            Ok(())
        }
        BT_MOTION => {
            st.skip("motion");
            Ok(())
        }
        BT_REFERENCE | BT_PRIORITY | BT_NEW_TYPE | BT_SHADING | BT_CLOD_MODIFIER => Ok(()),
        _ => {
            st.skip("unknown block");
            Ok(())
        }
    }
}

/// mul4 of read.ts: the column-major product a·b, summed in the same order.
fn mul4(a: &[f64], b: &[f64]) -> [f64; 16] {
    let mut out = [0.0f64; 16];
    for c in 0..4 {
        for r in 0..4 {
            let mut v = 0.0f64;
            for k in 0..4 {
                v += a[4 * k + r] * b[4 * c + k];
            }
            out[4 * c + r] = v;
        }
    }
    out
}

/// The world transform of a node (column-major): its parents' world times its own, up the first parent of each node.
/// A loop, as the TypeScript's worldOf is, so a long chain of parents cannot run out of call stack.
fn world_of(name: &str, st: &State, seen: &mut HashSet<String>) -> [f64; 16] {
    let mut added: Vec<String> = Vec::new();
    let mut frames: Vec<&[f64]> = Vec::new();
    let mut cur: &str = name;
    loop {
        let node = match st.nodes.get(cur) {
            Some(n) if !seen.contains(cur) => n,
            _ => break,
        };
        seen.insert(cur.to_string());
        added.push(cur.to_string());
        if node.parents.is_empty() {
            break;
        }
        let p = &node.parents[0];
        frames.push(&p.m);
        if p.name.is_empty() {
            break;
        }
        cur = &p.name;
    }
    let mut out = IDENTITY;
    for m in frames.iter().rev() {
        out = mul4(&out, m);
    }
    for n in &added {
        seen.remove(n);
    }
    out
}

/// The material a face of a mesh shading takes: its shading's first shader, the lit shader's material. None when there is
/// none (the TypeScript's undefined); Some(None) when the lit shader names a material that is not there.
fn material_for(st: &State, chain: &str, shading_index: u64) -> Option<Material> {
    let mods = st.shadings.get(chain)?;
    for m in mods {
        let shader = match m.lists.get(shading_index as usize).and_then(|l| l.first()) {
            Some(s) if !s.is_empty() => s,
            _ => continue,
        };
        if let Some(mat) = st.lit_shaders.get(shader) {
            return st.materials.get(mat).copied();
        }
    }
    None
}

/// The parts a model node puts in the scene.
fn parts_of(model: &NodeRec, st: &mut State, out: &mut Vec<Part>) -> Result<(), String> {
    let chain_name = model.resource.clone().unwrap_or_default();
    let decls: Vec<usize> = match st.chain_decls.get(&chain_name) {
        Some(v) => v.clone(),
        None => st.decls.iter().enumerate().filter(|(_, d)| d.name == chain_name).map(|(i, _)| i).collect(),
    };
    if decls.is_empty() {
        st.skip("model without a mesh");
        return Ok(());
    }
    let decl_name = st.decls[decls[0]].name.clone();
    if !st.bases.contains_key(&decl_name) {
        st.skip("mesh without its base layer");
        return Ok(());
    }
    let m = world_of(&model.name, st, &mut HashSet::new());
    let base = match st.bases.get(&decl_name) {
        Some(b) => b,
        None => return Ok(()),
    };
    let mut by_material: Vec<(u64, Vec<Vec<f64>>)> = Vec::new();
    let mut index: HashMap<u64, usize> = HashMap::new();
    for face in &base.faces {
        let slot = match index.get(&face.material) {
            Some(&i) => i,
            None => {
                by_material.push((face.material, Vec::new()));
                index.insert(face.material, by_material.len() - 1);
                by_material.len() - 1
            }
        };
        let mut tri: Vec<f64> = Vec::with_capacity(9);
        for &idx in &face.pos {
            let p = base.positions.get(idx as usize).ok_or_else(|| "a face's position is not in its mesh".to_string())?;
            let (x, y, z) = (p[0], p[1], p[2]);
            tri.push(m[0] * x + m[4] * y + m[8] * z + m[12]);
            tri.push(m[1] * x + m[5] * y + m[9] * z + m[13]);
            tri.push(m[2] * x + m[6] * y + m[10] * z + m[14]);
        }
        by_material[slot].1.push(tri);
    }
    for (mi, faces) in by_material {
        let mat = material_for(st, &chain_name, mi);
        let color = mat.and_then(|m| m.diffuse);
        let opacity = mat.and_then(|m| m.opacity).filter(|&o| o < 1.0);
        out.push(Part { name: model.name.clone(), faces, color, opacity });
    }
    Ok(())
}

/// A U3D file's reading, for the parts and the counts of what was left out. Err for a file that is not U3D.
pub fn parse_u3d(bytes: &[u8]) -> Result<MeshFile, String> {
    if bytes.len() < 12 || bytes[0] != 0x55 || bytes[1] != 0x33 || bytes[2] != 0x44 || bytes[3] != 0 {
        return Err("not a U3D file (no U3D header block)".to_string());
    }
    let mut st = State::default();
    let mut at = 0u64;
    while let Some((blk, next)) = block_at(bytes, at) {
        at = next;
        if blk.typ == 0 {
            continue;
        }
        if let Err(msg) = read_block(&blk, &mut st) {
            st.failed += 1;
            if st.warnings.len() < 8 {
                st.warnings.push(format!("a U3D block (type 0x{:x}) could not be read: {}", blk.typ, msg));
            }
        }
    }
    if at < bytes.len() as u64 {
        st.warnings.push(format!("{} bytes at the end of the U3D file are not blocks", bytes.len() as u64 - at));
    }

    let mut parts: Vec<Part> = Vec::new();
    let models = st.models.clone();
    for model in &models {
        if let Err(msg) = parts_of(model, &mut st, &mut parts) {
            st.failed += 1;
            st.warnings.push(format!("a model could not be placed: {msg}"));
        }
    }
    if st.failed > 0 {
        let failed = st.failed as f64;
        st.set_skipped("unreadable block", failed);
    }
    Ok(MeshFile {
        parts,
        skipped: st.skipped,
        frame_mm: st.units_metres.map(|u| u * 1000.0),
        warnings: st.warnings,
    })
}

/// A 3D stream found in a PDF: its format and its bytes after the filter has been undone.
pub struct Pdf3dStream {
    pub subtype: &'static str,
    pub data: Vec<u8>,
    pub name: Option<String>,
}

/// Whether a byte is JavaScript's \s over latin1 text: the ASCII white space, and the byte 0xA0 (no-break space).
fn is_js_space(c: u8) -> bool {
    matches!(c, 9..=13 | 32 | 0xa0)
}

fn is_word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

/// The first index at or after `from` where `needle` starts (indexOf).
fn find_from(s: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    if from > s.len() || needle.len() > s.len() - from {
        return None;
    }
    s[from..].windows(needle.len()).position(|w| w == needle).map(|i| i + from)
}

/// The last index at or before `at` where `needle` starts (lastIndexOf with a position).
fn rfind_at(s: &[u8], at: usize, needle: &[u8]) -> Option<usize> {
    if needle.len() > s.len() {
        return None;
    }
    let top = at.min(s.len() - needle.len());
    (0..=top).rev().find(|&i| &s[i..i + needle.len()] == needle)
}

fn find_byte(s: &[u8], from: usize, b: u8) -> Option<usize> {
    if from > s.len() {
        return None;
    }
    s[from..].iter().position(|&c| c == b).map(|i| i + from)
}

/// The next `/Subtype\s*\/(U3D|PRC)\b` at or after `from`: its start, its end and its kind.
fn find_subtype(s: &[u8], from: usize) -> Option<(usize, usize, &'static str)> {
    let mut i = from;
    while i + 8 <= s.len() {
        if &s[i..i + 8] == b"/Subtype" {
            let mut j = i + 8;
            while j < s.len() && is_js_space(s[j]) {
                j += 1;
            }
            if j < s.len() && s[j] == b'/' {
                let k = j + 1;
                for kind in ["U3D", "PRC"] {
                    let kb = kind.as_bytes();
                    if k + 3 <= s.len() && &s[k..k + 3] == kb {
                        let e = k + 3;
                        if e == s.len() || !is_word(s[e]) {
                            return Some((i, e, kind));
                        }
                    }
                }
            }
        }
        i += 1;
    }
    None
}

/// Whether the pattern `\s+\d+\s+R` starts at `c` in the dictionary (the lookahead of `/\/Length\s+(\d+)(?!\s+\d+\s+R)/`).
fn spaced_number_then_r(d: &[u8], c: usize) -> bool {
    let mut k = c;
    let s1 = k;
    while k < d.len() && is_js_space(d[k]) {
        k += 1;
    }
    if k == s1 {
        return false;
    }
    let d1 = k;
    while k < d.len() && d[k].is_ascii_digit() {
        k += 1;
    }
    if k == d1 {
        return false;
    }
    let s2 = k;
    while k < d.len() && is_js_space(d[k]) {
        k += 1;
    }
    if k == s2 {
        return false;
    }
    k < d.len() && d[k] == b'R'
}

/// The number in the dictionary's first `/Length\s+(\d+)(?!\s+\d+\s+R)`, as the regex finds it (its digits backtrack until the
/// lookahead holds).
fn length_of(d: &[u8]) -> Option<f64> {
    let mut p = 0usize;
    while let Some(i) = find_from(d, p, b"/Length") {
        p = i + 1;
        let mut k = i + 7;
        let ws = k;
        while k < d.len() && is_js_space(d[k]) {
            k += 1;
        }
        if k == ws {
            continue;
        }
        let digits = k;
        while k < d.len() && d[k].is_ascii_digit() {
            k += 1;
        }
        let mut c = k;
        while c > digits {
            if !spaced_number_then_r(d, c) {
                let text = std::str::from_utf8(&d[digits..c]).unwrap_or("0");
                return text.parse::<f64>().ok();
            }
            c -= 1;
        }
    }
    None
}

/// Whether `endstream` follows the whitespace at `at`, within the next twenty bytes (/^\s*endstream/ on that slice).
fn endstream_follows(s: &[u8], at: usize) -> bool {
    let window_end = (at + 20).min(s.len());
    let mut k = at;
    while k < window_end && is_js_space(s[k]) {
        k += 1;
    }
    k + 9 <= window_end && &s[k..k + 9] == b"endstream"
}

/// The filter named in the dictionary, as `/\/Filter\s*(\[[^\]]*\]|\/\w+)/` takes it (the first that matches).
fn filter_of(d: &[u8]) -> Option<Vec<u8>> {
    let mut p = 0usize;
    while let Some(i) = find_from(d, p, b"/Filter") {
        p = i + 1;
        let mut j = i + 7;
        while j < d.len() && is_js_space(d[j]) {
            j += 1;
        }
        if j < d.len() && d[j] == b'[' {
            if let Some(q) = find_byte(d, j + 1, b']') {
                return Some(d[j..=q].to_vec());
            }
            continue;
        }
        if j < d.len() && d[j] == b'/' {
            let mut e = j + 1;
            while e < d.len() && is_word(d[e]) {
                e += 1;
            }
            if e > j + 1 {
                return Some(d[j..e].to_vec());
            }
        }
    }
    None
}

/// The name in the dictionary, as `/\/Name\s*\(([^)]*)\)/` takes it.
fn name_of(d: &[u8]) -> Option<&[u8]> {
    let mut p = 0usize;
    while let Some(i) = find_from(d, p, b"/Name") {
        p = i + 1;
        let mut j = i + 5;
        while j < d.len() && is_js_space(d[j]) {
            j += 1;
        }
        if j < d.len() && d[j] == b'(' {
            if let Some(q) = find_byte(d, j + 1, b')') {
                return Some(&d[j + 1..q]);
            }
        }
    }
    None
}

/// The 3D streams in a PDF: each stream whose subtype is U3D or PRC, with its FlateDecode filter undone. A stream with
/// another filter, or one that will not inflate, is left out.
pub fn pdf3d_streams(bytes: &[u8]) -> Vec<Pdf3dStream> {
    let mut out = Vec::new();
    let mut seen: HashSet<usize> = HashSet::new();
    let mut from = 0usize;
    while let Some((at, end, kind)) = find_subtype(bytes, from) {
        from = end;
        let obj_start = match rfind_at(bytes, at, b" obj") {
            Some(i) => i,
            None => continue,
        };
        let stream_kw = match find_from(bytes, at, b"stream") {
            Some(i) => i,
            None => continue,
        };
        let dict = &bytes[obj_start..stream_kw];
        if find_from(dict, 0, b"endobj").is_some() {
            continue;
        }
        if !seen.insert(stream_kw) {
            continue;
        }
        let mut data_start = stream_kw + 6;
        if bytes.get(data_start) == Some(&b'\r') {
            data_start += 1;
        }
        if bytes.get(data_start) == Some(&b'\n') {
            data_start += 1;
        }
        let mut end_at: Option<usize> = None;
        if let Some(n) = length_of(dict) {
            if data_start as f64 + n <= bytes.len() as f64 {
                let at_end = data_start + n as usize;
                if endstream_follows(bytes, at_end) {
                    end_at = Some(at_end);
                }
            }
        }
        let end = match end_at.or_else(|| find_from(bytes, data_start, b"endstream")) {
            Some(e) => e,
            None => continue,
        };
        let filter = filter_of(dict).unwrap_or_default();
        let mut raw: Vec<u8> = bytes[data_start..end].to_vec();
        if find_from(&filter, 0, b"Flate").is_some() {
            match rodeo_codecs::flate::inflate(&raw) {
                Ok(v) => raw = v,
                Err(_) => continue,
            }
        } else if !filter.is_empty() {
            continue;
        }
        let name = name_of(dict).map(text::decode_latin1);
        out.push(Pdf3dStream { subtype: kind, data: raw, name });
    }
    out
}

/// A PDF's 3D model: every U3D and PRC stream in it read and merged. A PDF with no 3D model in it is refused naming it.
pub fn parse_pdf3d(bytes: &[u8], name: &str) -> Result<MeshFile, String> {
    let streams = pdf3d_streams(bytes);
    if streams.is_empty() {
        return Err(format!("{name} has no 3D model in it"));
    }
    let mut parts: Vec<Part> = Vec::new();
    let mut skipped: Vec<(String, f64)> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    for s in &streams {
        let f = if s.subtype == "U3D" { parse_u3d(&s.data)? } else { parse_prc(&s.data)? };
        parts.extend(f.parts);
        for (k, v) in f.skipped {
            match skipped.iter_mut().find(|(key, _)| *key == k) {
                Some(slot) => slot.1 += v,
                None => skipped.push((k, v)),
            }
        }
        warnings.extend(f.warnings);
    }
    if parts.is_empty() && streams.iter().all(|s| s.subtype == "PRC") {
        return Err(format!(
            "{name}'s 3D model is PRC, which Rodeo doesn't read yet. Export STEP from the program that made it, then import that."
        ));
    }
    Ok(MeshFile { parts, skipped, frame_mm: None, warnings })
}

/// PRC (ISO 14739-1) reading: not written yet, so a PRC stream reports itself as skipped.
pub fn parse_prc(bytes: &[u8]) -> Result<MeshFile, String> {
    if bytes.len() < 3 || bytes[0] != 0x50 || bytes[1] != 0x52 || bytes[2] != 0x43 {
        return Err("not a PRC stream".to_string());
    }
    Ok(MeshFile { parts: Vec::new(), skipped: vec![("PRC stream".to_string(), 1.0)], frame_mm: None, warnings: Vec::new() })
}
