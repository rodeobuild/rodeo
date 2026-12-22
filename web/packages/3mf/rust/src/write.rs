//! @rodeo.build/3mf's writer in Rust: the 3MF package of a model (../../src/write.ts, export3mfTs), step for step, so the
//! archive's bytes are the TypeScript's to the bit. Operation 1 of lib.rs takes {model, textures, time, date}: the model
//! as the TypeScript holds it, the bytes of each texture the model shows as [index, bytes] pairs, and the MS-DOS time and
//! date of the zip's headers (the TypeScript takes those from the clock, as zipFiles does). The zip is codecs' zip_files.
//!
//! The number text is the TypeScript's num: nine significant digits, then JavaScript's String of the number they read
//! back as. That is worked out exactly with integers, so no rounding of a binary value is left to the float unit. A
//! coordinate of 1e12 mm or more is handed to the TypeScript, which writes those digits its own way.

use std::collections::HashMap;
use std::fmt::Write as _;

use rodeo_codecs::zip::zip_files;
use rodeo_format::{js, wasm::to_typescript, Value};

use crate::fx::FxMap;

const NS_CORE: &str = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const NS_MATERIAL: &str = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02";
const TEXTURE_TYPE: &str = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dtexture";
const XML_HEADER: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n";
const CONTENT_TYPES: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"model\" ContentType=\"application/vnd.ms-package.3dmanufacturing-3dmodel+xml\"/></Types>";
const RELS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Target=\"/3D/3dmodel.model\" Id=\"rel0\" Type=\"http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel\"/></Relationships>";
const RELS_HEADER: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">";

/// The base materials group every colour is a base of: one group for the whole file, so its id is fixed.
const BASES_ID: u64 = 1;

/// A texture the file places: its image, its package extension, its texture ids, and its coordinates as the file writes
/// them (the number text of each (u, v), each pair once).
struct Image<'a> {
    ext: &'static str,
    bytes: &'a [u8],
    tex_id: u64,
    group_id: u64,
    path: String,
    /// the coordinate's text as it is written, "u,v", to its place in `coords`
    index: FxMap<String, usize>,
    coords: Vec<(String, String)>,
}

struct Writer<'a> {
    /// the scratch text of a coordinate pair (Writer::coord)
    key: String,
    textures: HashMap<u64, &'a [u8]>,
    bases: Vec<String>,
    base_of: HashMap<String, usize>,
    images: Vec<Image<'a>>,
    image_of: HashMap<u64, usize>,
    symbol_ids: Vec<Option<u64>>,
    resources: Vec<String>,
    items: Vec<String>,
    next_id: u64,
}

/// A number's key for a map: -0 is 0, every NaN is one.
fn key_of(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else if v.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        v.to_bits()
    }
}

/// The float32 list of a value (an empty one for anything else).
fn f32s(v: &Value) -> &[f32] {
    match v {
        Value::F32s(x) => x.as_slice(),
        _ => &[],
    }
}

/// The object a value holds under `instance`, when it places a symbol.
fn instance_of(o: &Value) -> Option<&Value> {
    let v = o.get("instance");
    if matches!(v, Value::Obj(_)) {
        Some(v)
    } else {
        None
    }
}

/// Text for an XML attribute: the characters that would end or confuse it are written as entities.
fn attr(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

/// `e` with `a = m · 2^q` (q < 0 for every value written here): the exponent estimate `format!("{:e}")` gives, adjusted
/// by the exact comparisons below.
fn exp_estimate(a: f64) -> i64 {
    let s = format!("{:e}", a);
    s.split('e').nth(1).and_then(|x| x.parse::<i64>().ok()).unwrap_or(0)
}

/// Whether a = m · 2^q is at least 10^k, exactly.
fn ge_pow10(m: u128, q: i64, k: i64) -> bool {
    if k >= 0 {
        let p = 10u128.pow(k as u32);
        if q >= 0 {
            (m << q as u32) >= p
        } else {
            m >= (p << (-q) as u32)
        }
    } else {
        if q >= 0 {
            return true;
        }
        let p = 10u128.pow((-k) as u32);
        m * p >= 1u128 << ((-q) as u32)
    }
}

/// A number as the TypeScript's num writes it, written into `out`: NaN, Infinity, 0 below a millionth, else
/// String(Number(v.toPrecision(9))), worked out exactly for |v| below 1e12 (the caller hands larger values to the TypeScript).
pub fn num_into(out: &mut String, v: f64) {
    if v.is_nan() {
        out.push_str("NaN");
        return;
    }
    if v.is_infinite() {
        out.push_str(if v > 0.0 { "Infinity" } else { "-Infinity" });
        return;
    }
    if v.abs() < 1e-6 {
        out.push('0');
        return;
    }
    let a = v.abs();
    let bits = a.to_bits();
    let m = ((bits & ((1u64 << 52) - 1)) | (1u64 << 52)) as u128;
    let q = (bits >> 52) as i64 - 1075;
    // e: the exact floor(log10 a), from the float's estimate
    let mut e = a.log10().floor() as i64;
    while !ge_pow10(m, q, e) {
        e -= 1;
    }
    while ge_pow10(m, q, e + 1) {
        e += 1;
    }
    // n = round-half-up(a · 10^s), with s = 8 - e: the nine digits, value n · 10^-s. Below a thousand millimetres the
    // division by 2^-q is a shift (the common case, kept off the 128-bit divide)
    let s = 8 - e;
    let n: u128 = if s >= 0 && q < 0 {
        let p = m * 10u128.pow(s as u32);
        let k = (-q) as u32;
        (p + (1u128 << (k - 1))) >> k
    } else {
        let mut numer = m * 10u128.pow(s.max(0) as u32);
        let mut denom = 10u128.pow((-s).max(0) as u32);
        if q >= 0 {
            numer <<= q as u32;
        } else {
            denom <<= (-q) as u32;
        }
        (numer + denom / 2) / denom
    };
    // the digits of n (at most ten: nine, and one more when rounding carries), written into a buffer of their own
    let mut dig = [0u8; 20];
    let mut at = dig.len();
    let mut m64 = n as u64;
    loop {
        at -= 1;
        dig[at] = b'0' + (m64 % 10) as u8;
        m64 /= 10;
        if m64 == 0 {
            break;
        }
    }
    let digits = &dig[at..];
    if v < 0.0 {
        out.push('-');
    }
    if s <= 0 {
        out.push_str(std::str::from_utf8(digits).unwrap_or(""));
        for _ in 0..(-s) {
            out.push('0');
        }
    } else {
        let s = s as usize;
        // the integer part and the fraction (zeros padded in front when the digits are fewer than the places)
        let (int, frac): (&[u8], Vec<u8>) = if digits.len() > s {
            (&digits[..digits.len() - s], digits[digits.len() - s..].to_vec())
        } else {
            let mut f = vec![b'0'; s - digits.len()];
            f.extend_from_slice(digits);
            (b"0", f)
        };
        out.push_str(std::str::from_utf8(int).unwrap_or(""));
        let end = frac.iter().rposition(|&c| c != b'0').map_or(0, |i| i + 1);
        if end > 0 {
            out.push('.');
            out.push_str(std::str::from_utf8(&frac[..end]).unwrap_or(""));
        }
    }
}

/// A number's text as num_into writes it.
pub fn num(v: f64) -> String {
    let mut out = String::new();
    num_into(&mut out, v);
    out
}

/// The "#rrggbb" colour and opacity as the base material's displaycolor: #RRGGBB, with an AA byte below full.
fn display_colour(css: &str, opacity: f64) -> String {
    let b = css.as_bytes();
    let hex = if b.len() >= 7 && b[0] == b'#' && b[1..7].iter().all(|c| c.is_ascii_hexdigit()) {
        css[1..7].to_ascii_uppercase()
    } else {
        "000000".to_string()
    };
    if opacity < 1.0 {
        let a = js::round(if opacity > 0.0 { opacity } else { 0.0 } * 255.0) as u32;
        format!("#{hex}{a:02X}")
    } else {
        format!("#{hex}")
    }
}

/// A PNG or JPEG's package extension from its first bytes, or None.
fn image_ext(b: &[u8]) -> Option<&'static str> {
    if b.len() >= 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47 {
        Some("png")
    } else if b.len() >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff {
        Some("jpeg")
    } else {
        None
    }
}

/// True when triangle `i` of `t` is squashed to a line or a point (its normal has no length, or is not a number).
fn squashed(t: &[f32], i: usize) -> bool {
    let ux = t[i + 3] as f64 - t[i] as f64;
    let uy = t[i + 4] as f64 - t[i + 1] as f64;
    let uz = t[i + 5] as f64 - t[i + 2] as f64;
    let vx = t[i + 6] as f64 - t[i] as f64;
    let vy = t[i + 7] as f64 - t[i + 1] as f64;
    let vz = t[i + 8] as f64 - t[i + 2] as f64;
    !(js::hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-9)
}

/// The vertex of corner `i` of `t` in the object's list, added the first time its position is seen.
fn vertex(verts: &mut String, count: &mut u64, index: &mut FxMap<[u64; 3], u64>, t: &[f32], i: usize) -> u64 {
    let (x, y, z) = (t[i] as f64, t[i + 1] as f64, t[i + 2] as f64);
    let k = [key_of(x), key_of(y), key_of(z)];
    if let Some(&v) = index.get(&k) {
        return v;
    }
    let v = *count;
    *count += 1;
    index.insert(k, v);
    verts.push_str(r#"<vertex x=""#);
    num_into(verts, x);
    verts.push_str(r#"" y=""#);
    num_into(verts, y);
    verts.push_str(r#"" z=""#);
    num_into(verts, z);
    verts.push_str(r#""/>"#);
    v
}

fn matrix_text(v: &Value) -> String {
    let mut out = String::new();
    for (k, &x) in v.nums().unwrap_or_default().iter().enumerate() {
        if k > 0 {
            out.push(' ');
        }
        num_into(&mut out, x);
    }
    out
}

impl<'a> Writer<'a> {
    fn take_id(&mut self) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    fn base_index(&mut self, colour: String) -> usize {
        if let Some(&at) = self.base_of.get(&colour) {
            return at;
        }
        let at = self.bases.len();
        self.bases.push(colour.clone());
        self.base_of.insert(colour, at);
        at
    }

    /// The image a piece shows by its uvs, made on its first use, or None when the piece shows its colour.
    fn image_of(&mut self, piece: &Value) -> Option<usize> {
        let texture = piece.get("texture").as_f64()?;
        if !matches!(piece.get("uvs"), Value::F32s(_)) {
            return None;
        }
        let uvs = f32s(piece.get("uvs"));
        let tris = f32s(piece.get("triangles"));
        if uvs.len() * 9 != tris.len() * 6 {
            return None;
        }
        let k = key_of(texture);
        if let Some(&at) = self.image_of.get(&k) {
            return Some(at);
        }
        let bytes: &'a [u8] = *self.textures.get(&k)?;
        let ext = image_ext(bytes)?;
        let at = self.images.len();
        self.images.push(Image {
            ext,
            bytes,
            tex_id: 0,
            group_id: 0,
            path: format!("/3D/Textures/t{}.{}", at, ext),
            index: FxMap::default(),
            coords: Vec::new(),
        });
        self.image_of.insert(k, at);
        Some(at)
    }

    /// The index of the (u, v) pair of corner `j` of `uv` in the image's list, added the first time it is seen.
    fn coord(&mut self, at: usize, uv: &[f32], j: usize) -> usize {
        // the pair's text, built in the scratch String: a lookup that finds it makes no String
        let mut key = std::mem::take(&mut self.key);
        key.clear();
        num_into(&mut key, uv[j] as f64);
        key.push(',');
        num_into(&mut key, uv[j + 1] as f64);
        let image = &mut self.images[at];
        let k = match image.index.get(&key) {
            Some(&k) => k,
            None => {
                let k = image.coords.len();
                let (u, v) = key.split_once(',').map(|(u, v)| (u.to_string(), v.to_string())).unwrap_or_default();
                image.index.insert(key.clone(), k);
                image.coords.push((u, v));
                k
            }
        };
        self.key = key;
        k
    }

    /// An object's mesh as a resource, or None when it has no triangles to write.
    fn mesh_object(&mut self, o: &Value) -> Option<u64> {
        let mut verts = String::new();
        let mut vert_count = 0u64;
        let mut index: FxMap<[u64; 3], u64> = FxMap::default();
        let mut tris = String::new();
        let mut tri_count = 0usize;
        for piece in o.get("pieces").as_arr().unwrap_or(&[]) {
            let t = f32s(piece.get("triangles"));
            let uvs = f32s(piece.get("uvs"));
            let image = self.image_of(piece);
            if let Some(at) = image {
                if self.images[at].tex_id == 0 {
                    let tex = self.take_id();
                    let group = self.take_id();
                    self.images[at].tex_id = tex;
                    self.images[at].group_id = group;
                }
            }
            let base = match image {
                Some(_) => 0,
                None => {
                    let colour = display_colour(
                        piece.get("color").as_str().unwrap_or(""),
                        piece.get("opacity").as_f64().unwrap_or(f64::NAN),
                    );
                    self.base_index(colour)
                }
            };
            let mut i = 0;
            while i + 9 <= t.len() {
                if squashed(t, i) {
                    i += 9;
                    continue;
                }
                let a = vertex(&mut verts, &mut vert_count, &mut index, t, i);
                let b = vertex(&mut verts, &mut vert_count, &mut index, t, i + 3);
                let c = vertex(&mut verts, &mut vert_count, &mut index, t, i + 6);
                match image {
                    Some(at) => {
                        let j = (i / 9) * 6;
                        let p1 = self.coord(at, uvs, j);
                        let p2 = self.coord(at, uvs, j + 2);
                        let p3 = self.coord(at, uvs, j + 4);
                        let pid = self.images[at].group_id;
                        let _ = write!(tris, r#"<triangle v1="{a}" v2="{b}" v3="{c}" pid="{pid}" p1="{p1}" p2="{p2}" p3="{p3}"/>"#);
                    }
                    None => {
                        let _ = write!(tris, r#"<triangle v1="{a}" v2="{b}" v3="{c}" pid="{BASES_ID}" p1="{base}"/>"#);
                    }
                }
                tri_count += 1;
                i += 9;
            }
        }
        if tri_count == 0 {
            return None;
        }
        let id = self.take_id();
        let name = attr(o.get("name").as_str().unwrap_or(""));
        self.resources.push(format!(
            r#"<object id="{id}" type="model" name="{name}"><mesh><vertices>{verts}</vertices><triangles>{tris}</triangles></mesh></object>"#
        ));
        Some(id)
    }

    /// The symbol id of the symbol at an index, when that one was written.
    fn symbol_target(&self, index: Option<f64>) -> Option<u64> {
        let v = index?;
        if v.fract() != 0.0 || v < 0.0 {
            return None;
        }
        self.symbol_ids.get(v as usize).copied().flatten()
    }

    /// A symbol definition as an object of components, or None when it has nothing to place.
    fn write_symbol(&mut self, sym: &Value) -> Option<u64> {
        let mut comps = String::new();
        for m in sym.get("objects").as_arr().unwrap_or(&[]) {
            match instance_of(m) {
                Some(inst) => {
                    if let Some(target) = self.symbol_target(inst.get("symbol").as_f64()) {
                        let transform = matrix_text(inst.get("matrix"));
                        let _ = write!(comps, r#"<component objectid="{target}" transform="{transform}"/>"#);
                    }
                }
                None => {
                    if let Some(id) = self.mesh_object(m) {
                        let _ = write!(comps, r#"<component objectid="{id}"/>"#);
                    }
                }
            }
        }
        if comps.is_empty() {
            return None;
        }
        let id = self.take_id();
        let name = attr(sym.get("name").as_str().unwrap_or(""));
        self.resources.push(format!(r#"<object id="{id}" type="model" name="{name}"><components>{comps}</components></object>"#));
        Some(id)
    }
}

/// True when every number of the list is below 1e12 in size (or not finite).
fn small_enough(vals: &[f32]) -> bool {
    vals.iter().all(|&v| !(v.is_finite() && (v as f64).abs() >= 1e12))
}

/// The model's numbers, checked before anything is written: each coordinate and uv, and each placement's matrix, below
/// 1e12 (or the TypeScript writes it).
fn check_model(model: &Value) -> Result<(), String> {
    let bad = || to_typescript("a coordinate of 1e12 mm or more: the TypeScript writes its digits");
    let mut objects: Vec<&Value> = Vec::new();
    for l in model.get("layers").as_arr().unwrap_or(&[]) {
        objects.extend(l.get("objects").as_arr().unwrap_or(&[]).iter());
    }
    for s in model.get("symbols").as_arr().unwrap_or(&[]) {
        objects.extend(s.get("objects").as_arr().unwrap_or(&[]).iter());
    }
    for o in objects {
        for p in o.get("pieces").as_arr().unwrap_or(&[]) {
            if !small_enough(f32s(p.get("triangles"))) || !small_enough(f32s(p.get("uvs"))) {
                return Err(bad());
            }
        }
        if let Some(inst) = instance_of(o) {
            if let Some(m) = inst.get("matrix").nums() {
                if !m.iter().all(|&x| !(x.is_finite() && x.abs() >= 1e12)) {
                    return Err(bad());
                }
            }
        }
    }
    Ok(())
}

/// The 3MF package of a model, as write.ts's export3mfTs writes it: the input is {model, textures, time, date}.
pub fn write_3mf(input: &Value) -> Result<Value, String> {
    let model = input.get("model");
    check_model(model)?;
    let mut textures: HashMap<u64, &[u8]> = HashMap::new();
    for pair in input.get("textures").as_arr().unwrap_or(&[]) {
        if let (Some(index), Some(bytes)) = (pair.at(0).as_f64(), pair.at(1).as_bytes()) {
            textures.entry(key_of(index)).or_insert(bytes);
        }
    }
    let mut w = Writer {
        key: String::new(),
        textures,
        bases: Vec::new(),
        base_of: HashMap::new(),
        images: Vec::new(),
        image_of: HashMap::new(),
        symbol_ids: Vec::new(),
        resources: Vec::new(),
        items: Vec::new(),
        next_id: BASES_ID + 1,
    };
    for sym in model.get("symbols").as_arr().unwrap_or(&[]) {
        let id = w.write_symbol(sym);
        w.symbol_ids.push(id);
    }
    for layer in model.get("layers").as_arr().unwrap_or(&[]) {
        let name = layer.get("name").as_str().unwrap_or("");
        let part = attr(if name.is_empty() { "Layer" } else { name });
        for o in layer.get("objects").as_arr().unwrap_or(&[]) {
            match instance_of(o) {
                Some(inst) => {
                    if let Some(target) = w.symbol_target(inst.get("symbol").as_f64()) {
                        let transform = matrix_text(inst.get("matrix"));
                        w.items.push(format!(r#"<item objectid="{target}" transform="{transform}" partnumber="{part}"/>"#));
                    }
                }
                None => {
                    if let Some(id) = w.mesh_object(o) {
                        w.items.push(format!(r#"<item objectid="{id}" partnumber="{part}"/>"#));
                    }
                }
            }
        }
    }

    // the textures: each image as a texture2d and its group, related to the model part as the materials spec needs
    let mut tex_res = String::new();
    let mut tex_rels = String::new();
    let mut content_exts: Vec<&'static str> = Vec::new();
    for (n, image) in w.images.iter().enumerate() {
        let _ = write!(tex_rels, r#"<Relationship Target="{}" Id="rel{}" Type="{TEXTURE_TYPE}"/>"#, image.path, n + 1);
        let _ = write!(
            tex_res,
            r#"<m:texture2d id="{}" path="{}" contenttype="image/{}" tilestyleu="wrap" tilestylev="wrap"/>"#,
            image.tex_id, image.path, image.ext
        );
        let _ = write!(tex_res, r#"<m:texture2dgroup id="{}" texid="{}">"#, image.group_id, image.tex_id);
        for (u, v) in &image.coords {
            let _ = write!(tex_res, r#"<m:tex2coord u="{u}" v="{v}"/>"#);
        }
        tex_res.push_str("</m:texture2dgroup>");
        if !content_exts.contains(&image.ext) {
            content_exts.push(image.ext);
        }
    }
    let textured = !w.images.is_empty();

    let mut base_group = String::new();
    if !w.bases.is_empty() {
        let _ = write!(base_group, r#"<basematerials id="{BASES_ID}">"#);
        for c in &w.bases {
            let _ = write!(base_group, r#"<base name="{c}" displaycolor="{c}"/>"#);
        }
        base_group.push_str("</basematerials>");
    }
    let mut model3d = String::from(XML_HEADER);
    let _ = write!(
        model3d,
        r#"<model unit="millimeter" xmlns="{NS_CORE}"{}>"#,
        if textured { format!(r#" xmlns:m="{NS_MATERIAL}" requiredextensions="m""#) } else { String::new() }
    );
    model3d.push_str(r#"<metadata name="Application">Rodeo</metadata>"#);
    let _ = write!(model3d, "<resources>{base_group}{tex_res}{}</resources>", w.resources.concat());
    let _ = write!(model3d, "<build>{}</build>", w.items.concat());
    model3d.push_str("</model>");

    let mut types = String::new();
    for ext in &content_exts {
        let _ = write!(types, r#"<Default Extension="{ext}" ContentType="image/{ext}"/>"#);
    }
    let content_xml = CONTENT_TYPES.replace("</Types>", &format!("{types}</Types>"));
    let model_rels = format!("{RELS_HEADER}{tex_rels}</Relationships>");

    let mut files: Vec<(&str, &[u8])> = vec![
        ("[Content_Types].xml", content_xml.as_bytes()),
        ("_rels/.rels", RELS.as_bytes()),
        ("3D/3dmodel.model", model3d.as_bytes()),
    ];
    if textured {
        files.push(("3D/_rels/3dmodel.model.rels", model_rels.as_bytes()));
    }
    for image in &w.images {
        files.push((&image.path[1..], image.bytes));
    }
    let time = input.get("time").as_f64().unwrap_or(0.0) as u16;
    let date = input.get("date").as_f64().unwrap_or(0.0) as u16;
    Ok(Value::Bytes(zip_files(&files, false, time, date)))
}
