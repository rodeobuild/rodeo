//! The scene's objects and what each becomes (read.ts's objects, lamp, object, slots, surfaces, materials, parts and
//! textures): step for step. The mesh, curve, hair and camera readers are in their own modules.

use crate::flat::{Faces, Uvs};
use crate::read::{Reader, Ref, R};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

pub const CODE_OB: [u8; 4] = *b"OB\0\0";
pub const CODE_MA: [u8; 4] = *b"MA\0\0";
pub const CODE_SC: [u8; 4] = *b"SC\0\0";
pub const OB_EMPTY: f64 = 0.0;
pub const OB_MESH: f64 = 1.0;
pub const OB_CURVE: f64 = 2.0;
pub const OB_SURFACE: f64 = 3.0;
pub const OB_FONT: f64 = 4.0;
pub const OB_MBALL: f64 = 5.0;
pub const OB_LAMP: f64 = 10.0;
pub const OB_CURVES: f64 = 27.0;
pub const OB_DUPLICOLLECTION: i32 = 1 << 8;
pub const OB_CAMERA: f64 = 11.0;
pub const OB_SPEAKER: f64 = 12.0;
pub const OB_LIGHTPROBE: f64 = 13.0;
pub const OB_LATTICE: f64 = 22.0;
pub const OB_ARMATURE: f64 = 25.0;
pub const LA_LOCAL: f64 = 0.0;
pub const LA_SUN: f64 = 1.0;
pub const LA_SPOT: f64 = 2.0;
pub const MAX_DEPTH: usize = 64;
pub const HIDDEN_TAG: &str = "Hidden in Blender";
pub const PRINCIPLED: &str = "ShaderNodeBsdfPrincipled";
pub const TEX_IMAGE: &str = "ShaderNodeTexImage";

/// An RGB colour, 0..1 (read.ts's RGB).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgb {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

impl Rgb {
    pub fn to_value(self) -> Value {
        Obj::new().set("r", self.r).set("g", self.g).set("b", self.b).into()
    }
}

/// A surface's values (read.ts's Surface). `blend` is None where no mode was read (the empty surface).
#[derive(Clone, Debug, Default)]
pub struct Surface {
    pub color: Option<Rgb>,
    /// the address of the Image its Base Color comes through an Image Texture node from
    pub image: Option<u64>,
    /// 0..1, the Alpha input when it is not linked
    pub opacity: Option<f64>,
    pub blend: Option<&'static str>,
    /// the alpha cutoff; None where the file has none (null)
    pub cutoff: Option<f64>,
    /// "dithered" or "blended", None where the file has no render method
    pub render: Option<&'static str>,
    pub roughness: Option<f64>,
    pub metallic: Option<f64>,
}

/// A material as the file keeps it (read.ts's BlendMaterial).
pub struct BlendMaterial {
    pub name: String,
    pub blend: &'static str,
    pub cutoff: Option<f64>,
    pub render: Option<&'static str>,
    pub alpha: Option<f64>,
    pub roughness: Option<f64>,
    pub metallic: Option<f64>,
}

/// A number or null (the TypeScript's `x ?? null`).
fn number_or_null(v: Option<f64>) -> Value {
    v.map(Value::Num).unwrap_or(Value::Null)
}

impl BlendMaterial {
    /// The material as read.ts returns it: its name, blend mode, cutoff, render mode and the surface's values, null where unread.
    pub fn to_value(&self) -> Value {
        Obj::new()
            .set("name", self.name.as_str())
            .set("blend", self.blend)
            .set("cutoff", number_or_null(self.cutoff))
            .set("render", self.render.map(Value::from).unwrap_or(Value::Null))
            .set("alpha", number_or_null(self.alpha))
            .set("roughness", number_or_null(self.roughness))
            .set("metallic", number_or_null(self.metallic))
            .into()
    }
}

/// One mesh part (read.ts's MeshPart as the reader makes it), its faces and places flat. Its keys come out in the order the
/// TypeScript sets them: name, xyz and starts (faces), then texture and uvs (textured, uvStarts only where the places do
/// not follow the corners) or color, then opacity, tag, extras and group.
#[derive(Clone, Debug, Default)]
pub struct Part {
    pub name: String,
    pub faces: Faces,
    pub texture: Option<i64>,
    pub uvs: Option<Uvs>,
    pub color: Option<Rgb>,
    pub opacity: Option<f64>,
    pub tag: Option<String>,
    pub extras: Option<Value>,
    pub group: Option<String>,
}

impl Part {
    /// The part as the TypeScript's MeshPart (the arrays move into the value: no copy is held beside them).
    pub fn to_value(self) -> Value {
        let mut o = Obj::new().set("name", self.name.as_str());
        let follows = match self.texture {
            Some(_) => self.uvs.as_ref().map_or(true, |u| u.follows(&self.faces)),
            None => true,
        };
        o = o.set("xyz", Value::F64s(self.faces.xyz)).set("starts", Value::U32s(self.faces.starts));
        if let Some(t) = self.texture {
            o = o.set("texture", t as f64);
            let uvs = self.uvs.unwrap_or_else(Uvs::new);
            o = o.set("uvs", Value::F64s(uvs.vals));
            if !follows {
                o = o.set("uvStarts", Value::U32s(uvs.starts));
            }
        } else if let Some(c) = self.color {
            o = o.set("color", c.to_value());
        }
        o = o.set_opt("opacity", self.opacity);
        o = o.set_opt("tag", self.tag.as_deref());
        if let Some(e) = self.extras {
            o = o.set("extras", e);
        }
        o = o.set_opt("group", self.group.as_deref());
        o.into()
    }
}

/// What the reader makes of one object: its holder (its collection's name) and its parts.
pub struct Item {
    pub holder: String,
    pub parts: Vec<Part>,
}

/// A material's picture (read.ts's textureOf): the texture's index, or -1 where it is not read.
pub type TextureIndex = i64;

/// The fixed byte-order bits of a colour's float key (-0 as 0, NaN one key), for the parts' keys (`${r},${g},${b}`).
pub fn colour_key(c: &Rgb) -> [u64; 3] {
    let norm = |x: f64| -> u64 {
        if x == 0.0 {
            0.0f64.to_bits()
        } else if x.is_nan() {
            f64::NAN.to_bits()
        } else {
            x.to_bits()
        }
    };
    [norm(c.r), norm(c.g), norm(c.b)]
}

/// The one of Blender's blend modes a number names (read.ts's BLEND_METHODS, a plain record: only numbers index it).
pub fn blend_method(stored: f64) -> &'static str {
    if stored == 0.0 {
        "opaque"
    } else if stored == 3.0 {
        "clip"
    } else if stored == 4.0 {
        "hashed"
    } else if stored == 5.0 {
        "blend"
    } else {
        "other"
    }
}

/// The sRGB transfer (read.ts's toSrgb), clamped as clamp01 does.
pub fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::max(0.0, js::min(1.0, v))
    } else {
        0.0
    }
}

/// A linear channel as sRGB (the transfer curve of an sRGB picker), 0..1.
pub fn to_srgb(v: f64) -> f64 {
    let c = clamp01(v);
    clamp01(if c <= 0.0031308 { 12.92 * c } else { 1.055 * js::pow(c, 1.0 / 2.4) - 0.055 })
}

impl Reader<'_> {
    /// Counts one thing left out, by its kind (read.ts's leave).
    pub fn leave(&mut self, kind: &str) {
        self.add_skipped(kind, 1.0);
    }

    /// `this.skipped[kind] = (this.skipped[kind] ?? 0) + n`, keeping each kind at the place it was first counted.
    pub fn add_skipped(&mut self, kind: &str, n: f64) {
        match self.skipped.iter_mut().find(|(k, _)| k == kind) {
            Some((_, v)) => *v += n,
            None => self.skipped.push((kind.to_string(), n)),
        }
    }

    /// The scene to read: the one the file was saved with, else its first (sceneRef).
    pub fn scene_ref(&self) -> R<Option<Ref>> {
        if let Some(glob) = self.blocks.iter().find(|b| b.code == *b"GLOB") {
            let g = Ref { s: self.struct_named("FileGlobal")?, at: glob.start };
            let cur = self.ref_of(self.ptr(g, &["curscene"])?, "Scene")?;
            if cur.is_some() {
                return Ok(cur);
            }
        }
        match self.blocks.iter().find(|b| b.code == CODE_SC) {
            Some(first) => {
                let addr = first.addr;
                self.ref_of(addr, "Scene")
            }
            None => Ok(None),
        }
    }

    /// The scene's objects, each with the collection that holds it (blank for the scene collection) (read.ts's objects).
    pub fn objects(&mut self) -> R<Vec<(Ref, String)>> {
        let mut out: Vec<(Ref, String)> = Vec::new();
        let scene = self.scene_ref()?;
        let master = match scene {
            Some(sc) if self.has(sc, &["master_collection"]) => {
                let addr = self.ptr(sc, &["master_collection"])?;
                self.ref_of(addr, "Collection")?
            }
            _ => None,
        };
        if let Some(master) = master {
            let mut seen = Seen::default();
            self.visit_collection(master, String::new(), 0, &mut seen, &mut out)?;
            return Ok(out);
        }
        // before 2.80 a scene keeps its objects in a list of bases, one per object, with no collections
        if let Some(sc) = scene {
            if self.has(sc, &["base"]) {
                let mut seen_base: HashSet<usize> = HashSet::new();
                for base in self.list(sc, &["base"], "Base")? {
                    let addr = self.ptr(base, &["object"])?;
                    let ob = self.ref_of(addr, "Object")?;
                    if let Some(ob) = ob {
                        if !seen_base.contains(&ob.at) {
                            seen_base.insert(ob.at);
                            out.push((ob, String::new()));
                        }
                    }
                }
                return Ok(out);
            }
        }
        // no scene to walk: every mesh object that is in use
        for i in 0..self.blocks.len() {
            if self.blocks[i].code != CODE_OB {
                continue;
            }
            let ob = Ref { s: self.struct_named("Object")?, at: self.blocks[i].start };
            if self.num(ob, &["type"])? == OB_MESH {
                let id = self.sub(ob, &["id"])?;
                if self.num(id, &["us"])? > 0.0 {
                    out.push((ob, String::new()));
                }
            }
        }
        Ok(out)
    }

    fn visit_collection(&mut self, coll: Ref, holder: String, depth: usize, seen: &mut Seen, out: &mut Vec<(Ref, String)>) -> R<()> {
        if seen.colls.contains(&coll.at) || depth > MAX_DEPTH {
            return Ok(());
        }
        seen.colls.insert(coll.at);
        for co in self.list(coll, &["gobject"], "CollectionObject")? {
            let addr = self.ptr(co, &["ob"])?;
            match self.ref_of(addr, "Object")? {
                None => {
                    // Blender writes a library's object only as a pointer, so one with no block here is linked
                    if addr != 0 && !seen.linked.contains(&addr) {
                        seen.linked.insert(addr);
                        self.leave("linked object");
                    }
                }
                Some(ob) => {
                    if !seen.objs.contains(&ob.at) {
                        seen.objs.insert(ob.at);
                        out.push((ob, holder.clone()));
                    }
                }
            }
        }
        for ch in self.list(coll, &["children"], "CollectionChild")? {
            let addr = self.ptr(ch, &["collection"])?;
            if let Some(child) = self.ref_of(addr, "Collection")? {
                let name = self.name_of(child)?;
                self.visit_collection(child, name, depth + 1, seen, out)?;
            }
        }
        Ok(())
    }

    /// An ID's name without its two-letter type code (read.ts's nameOf).
    pub fn name_of(&self, r: Ref) -> R<String> {
        let id = self.sub(r, &["id"])?;
        let s = self.str_field(id, &["name"])?;
        Ok(js::slice_str(&s, 2.0, f64::INFINITY))
    }

    /// The object's material slots, each the address of its material (zero for none), in slot order (read.ts's slots).
    pub fn slots(&self, ob: Ref, me: Ref) -> R<Vec<u64>> {
        let n = self.num(ob, &["totcol"])?;
        let ob_mats = self.opt_ptr(ob, &["mat"])?;
        let me_mats = self.opt_ptr(me, &["mat"])?;
        let me_count = self.num(me, &["totcol"])?;
        let bits = self.raw(self.opt_ptr(ob, &["matbits"])?);
        let mut out: Vec<u64> = Vec::new();
        let mut i = 0usize;
        while (i as f64) < n {
            // a slot linked to the object keeps its material in the object, not the mesh
            let linked = match bits {
                Some(bi) => i < bi.len && self.b[bi.at + i] != 0,
                None => false,
            };
            let list = if linked { ob_mats } else { me_mats };
            let count = if linked { n } else { me_count };
            let arr = self.raw(list);
            let v = if list != 0 && (i as f64) < count && arr.is_some() && arr.unwrap().len >= (i + 1) * self.ptr_size {
                self.read_ptr(arr.unwrap().at + i * self.ptr_size)?
            } else {
                0
            };
            out.push(v);
            i += 1;
        }
        Ok(out)
    }

    /// A material's surface (read.ts's surfaceOf): cached by the material's address.
    pub fn surface_of(&mut self, addr: u64) -> R<Surface> {
        if addr == 0 {
            return Ok(Surface::default());
        }
        if let Some(known) = self.surfaces.get(&addr) {
            return Ok(known.clone());
        }
        let out = match self.ref_of(addr, "Material")? {
            Some(mat) => self.surface(mat)?,
            None => Surface::default(),
        };
        self.surfaces.insert(addr, out.clone());
        Ok(out)
    }

    /// A material's surface: the Principled BSDF's Base Color, Alpha, Roughness and Metallic (read.ts's surface).
    pub fn surface(&self, mat: Ref) -> R<Surface> {
        let mode = self.mode_of(mat)?;
        // a file before the node editor (2.41, say) has no node tree: its material is its viewport colour
        if let Some(tree) = self.ref_of(self.opt_ptr(mat, &["nodetree"])?, "bNodeTree")? {
            let links = self.list(tree, &["links"], "bNodeLink")?;
            for node in self.list(tree, &["nodes"], "bNode")? {
                if self.str_field(node, &["idname"])? != PRINCIPLED {
                    continue;
                }
                let socks = self.list(node, &["inputs"], "bNodeSocket")?;
                let mut out = Surface::default();
                let base = self.sock_named(&socks, "Base Color")?;
                let from = match base {
                    Some(b) => self.linked_from(&links, b)?,
                    None => None,
                };
                if let Some(from) = from {
                    if self.str_field(from, &["idname"])? == TEX_IMAGE {
                        let image = self.opt_ptr(from, &["id"])?;
                        if image != 0 {
                            out.image = Some(image);
                        }
                    }
                }
                if let Some(b) = base {
                    let addr = self.ptr(b, &["default_value"])?;
                    if let Some(v) = self.ref_of(addr, "bNodeSocketValueRGBA")? {
                        let f = self.floats(v, &["value"], 3)?;
                        out.color = Some(Rgb { r: to_srgb(f[0]), g: to_srgb(f[1]), b: to_srgb(f[2]) });
                    }
                }
                let alpha = self.sock_named(&socks, "Alpha")?;
                if let Some(a) = alpha {
                    if self.linked_from(&links, a)?.is_none() {
                        let addr = self.ptr(a, &["default_value"])?;
                        if let Some(av) = self.ref_of(addr, "bNodeSocketValueFloat")? {
                            out.opacity = Some(clamp01(self.num(av, &["value"])?));
                        }
                    }
                }
                out.roughness = self.scalar_input(&socks, &links, "Roughness")?;
                out.metallic = self.scalar_input(&socks, &links, "Metallic")?;
                return Ok(Surface { blend: mode.blend, cutoff: mode.cutoff, render: mode.render, ..out });
            }
        }
        let color = Rgb { r: to_srgb(self.num(mat, &["r"])?), g: to_srgb(self.num(mat, &["g"])?), b: to_srgb(self.num(mat, &["b"])?) };
        Ok(Surface { color: Some(color), blend: mode.blend, cutoff: mode.cutoff, render: mode.render, ..Surface::default() })
    }

    /// The first socket of a node with this identifier (`socks.find`), reading each one's identifier in turn.
    fn sock_named(&self, socks: &[Ref], id: &str) -> R<Option<Ref>> {
        for x in socks {
            if self.str_field(*x, &["identifier"])? == id {
                return Ok(Some(*x));
            }
        }
        Ok(None)
    }

    /// A Principled input's number when it is not linked (`scalar` in read.ts's surface).
    fn scalar_input(&self, socks: &[Ref], links: &[Ref], id: &str) -> R<Option<f64>> {
        let sk = self.sock_named(socks, id)?;
        let sk = match sk {
            Some(s) => s,
            None => return Ok(None),
        };
        if self.linked_from(links, sk)?.is_some() {
            return Ok(None);
        }
        let addr = self.ptr(sk, &["default_value"])?;
        match self.ref_of(addr, "bNodeSocketValueFloat")? {
            Some(fv) => Ok(Some(self.num(fv, &["value"])?)),
            None => Ok(None),
        }
    }

    /// A material's blend mode, its alpha cutoff and its render method (read.ts's modeOf).
    pub fn mode_of(&self, mat: Ref) -> R<ModeOf> {
        let render = if self.has(mat, &["surface_render_method"]) {
            Some(if self.num(mat, &["surface_render_method"])? == 1.0 { "blended" } else { "dithered" })
        } else {
            None
        };
        // a file that has no blend_method field reads as opaque; the cutoff is None where the file has no alpha_threshold
        let stored = if self.has(mat, &["blend_method"]) { self.num(mat, &["blend_method"])? } else { 0.0 };
        let blend = match render {
            Some("blended") => "blend",
            Some("dithered") => "hashed",
            _ => blend_method(stored),
        };
        let cutoff = if self.has(mat, &["alpha_threshold"]) { Some(self.num(mat, &["alpha_threshold"])?) } else { None };
        Ok(ModeOf { blend: Some(blend), cutoff, render })
    }

    /// Every material in the file, with the values its surface gives (read.ts's materials).
    pub fn materials(&mut self) -> R<Vec<BlendMaterial>> {
        let mut out = Vec::new();
        for i in 0..self.blocks.len() {
            let (code, addr) = (self.blocks[i].code, self.blocks[i].addr);
            if code != CODE_MA || addr == 0 {
                continue;
            }
            let mat = match self.ref_of(addr, "Material")? {
                Some(m) => m,
                None => continue,
            };
            let surf = self.surface(mat)?;
            out.push(BlendMaterial {
                name: self.name_of(mat)?,
                blend: surf.blend.unwrap_or("other"),
                cutoff: surf.cutoff,
                render: surf.render,
                alpha: surf.opacity,
                roughness: surf.roughness,
                metallic: surf.metallic,
            });
        }
        Ok(out)
    }

    /// The node a socket's link comes from, when a link in the tree ends at this socket (read.ts's linkedFrom).
    pub fn linked_from(&self, links: &[Ref], sock: Ref) -> R<Option<Ref>> {
        for l in links {
            let addr = self.ptr(*l, &["tosock"])?;
            let to = self.ref_of(addr, "bNodeSocket")?;
            if to.map(|t| t.at) != Some(sock.at) {
                continue;
            }
            let from = self.ptr(*l, &["fromnode"])?;
            return self.ref_of(from, "bNode");
        }
        Ok(None)
    }

    /// The part a material's faces make (read.ts's partOf): textured when its picture is read and the mesh has a UV map,
    /// else coloured by the material's base colour (or the face colour `colour`), with its see-through share.
    pub fn part_of(&mut self, name: &str, key: u64, uv_map: &mut dyn FnMut(&mut Self) -> R<bool>, colour: Option<Rgb>) -> R<Part> {
        let surf = self.surface_of(key)?;
        let texture = match surf.image {
            Some(image) => self.texture_of(image)?,
            None => -1,
        };
        let textured = texture >= 0 && uv_map(self)?;
        if texture >= 0 && !textured {
            self.leave("texture with no UV map");
        }
        // an opaque material is drawn solid whatever its Alpha says; the others keep their see-through share
        let see_through = matches!(surf.opacity, Some(o) if o < 1.0) && surf.blend != Some("opaque");
        let opacity = if see_through { surf.opacity } else { None };
        if textured {
            return Ok(Part { name: name.to_string(), texture: Some(texture), uvs: Some(Uvs::new()), opacity, ..Part::default() });
        }
        let own = colour.or(surf.color);
        Ok(Part { name: name.to_string(), color: own, opacity, ..Part::default() })
    }

    /// Whether a material's faces take its picture (read.ts's textured): it has one that is read, and a UV map to place it.
    pub fn textured(&mut self, key: u64, uv_map: &mut dyn FnMut(&mut Self) -> R<bool>) -> R<bool> {
        let surf = self.surface_of(key)?;
        let image = match surf.image {
            Some(i) => i,
            None => return Ok(false),
        };
        if self.texture_of(image)? < 0 {
            return Ok(false);
        }
        uv_map(self)
    }

    /// The index of an image's texture, read once: its packed bytes, as PNG or JPEG, else -1 (counted as left out).
    pub fn texture_of(&mut self, image: u64) -> R<TextureIndex> {
        if let Some(&known) = self.texture_at.get(&image) {
            return Ok(known);
        }
        let mut index: TextureIndex = -1;
        let img = self.ref_of(image, "Image")?;
        let pf = match img {
            Some(_) if self.opt_ptr(img.unwrap(), &["packedfile"])? != 0 => {
                let addr = self.ptr(img.unwrap(), &["packedfile"])?;
                self.ref_of(addr, "PackedFile")?
            }
            _ => None,
        };
        let data = match pf {
            Some(p) => {
                let addr = self.ptr(p, &["data"])?;
                self.raw(addr)
            }
            None => None,
        };
        match (img, pf, data) {
            (Some(img), Some(pf), Some(data)) => {
                let size = self.num(pf, &["size"])?;
                // subarray(at, at + min(size, len)): a negative end counts from the end (js::subarray)
                let end = data.at as f64 + js::min(size, data.len as f64);
                let bytes = js::subarray(self.b, data.at as f64, end).to_vec();
                match crate::mime_of(&bytes) {
                    None => self.leave("texture image not in PNG or JPEG"),
                    Some(mime) => {
                        let name = self.name_of(img)?;
                        let size = 1000.0 / self.mm_per_unit()?;
                        self.textures.push(
                            Obj::new()
                                .set("name", name.as_str())
                                .set("image", Value::Bytes(bytes))
                                .set("mime", mime)
                                .set("size", size),
                        );
                        index = self.textures.len() as i64 - 1;
                    }
                }
            }
            (Some(_), _, _) => self.leave("texture image not saved in the file"),
            _ => {}
        }
        self.texture_at.insert(image, index);
        Ok(index)
    }

    /// Millimetres in one Blender unit (read.ts's mmPerUnit).
    pub fn mm_per_unit(&self) -> R<f64> {
        let scene = self.scene_ref()?;
        let scale = match scene {
            Some(sc) if self.has(sc, &["unit"]) => {
                let unit = self.sub(sc, &["unit"])?;
                self.num(unit, &["scale_length"])?
            }
            _ => 1.0,
        };
        let v = 1000.0 * if scale > 0.0 { scale } else { 1.0 };
        Ok(to_precision7(v))
    }

}

/// `Number(x.toPrecision(7))`: the float32 noise dropped from a unit scale (read.ts's mmPerUnit).
pub fn to_precision7(x: f64) -> f64 {
    crate::jsx::to_precision_number(x, 7)
}

/// The seen sets of the scene's walk (read.ts's `seenObj`, `seenLinked`, `seenColl`).
#[derive(Default)]
pub struct Seen {
    pub objs: HashSet<usize>,
    pub linked: HashSet<u64>,
    pub colls: HashSet<usize>,
}

/// read.ts's modeOf result.
pub struct ModeOf {
    pub blend: Option<&'static str>,
    pub cutoff: Option<f64>,
    pub render: Option<&'static str>,
}

/// `new Map` keyed by a part's material and colour (read.ts's byKey), kept by insertion order in the parts list.
pub type PartKeys = HashMap<(u64, Option<[u64; 3]>), usize>;

