//! The Collada writer (../src/write.ts, exportColladaParts) in Rust: the same document, to the character, from the model and
//! its textures as the TypeScript sends them. Operation 4 of lib.rs writes [model, now, version]. Names and the text are
//! kept in UTF-16 units, as JavaScript's regular expressions and escapes see them; a colour that is not ASCII (where
//! JavaScript's case mapping could differ) and a time the TypeScript can't stamp are handed back to the TypeScript.

use std::collections::HashMap;
use std::fmt::Write;

use rodeo_format::{js, wasm::to_typescript, Value};

use crate::jsx;

const HEADER: &str = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n";
const NS_141: &str = "http://www.collada.org/2005/11/COLLADASchema";
const NS_150: &str = "http://www.collada.org/2008/03/COLLADASchema";

/// The floating-point list a value carries: a Float32Array, a Float64Array or a plain number[].
#[derive(Clone, Copy)]
enum Floats<'a> {
    F32(&'a [f32]),
    F64(&'a [f64]),
}

impl Floats<'_> {
    fn len(&self) -> usize {
        match self {
            Floats::F32(a) => a.len(),
            Floats::F64(a) => a.len(),
        }
    }
    /// The number at `i`, NaN past the end (where JavaScript's indexing gives undefined and the arithmetic NaN).
    fn get(&self, i: usize) -> f64 {
        match self {
            Floats::F32(a) => a.get(i).map_or(f64::NAN, |&x| x as f64),
            Floats::F64(a) => a.get(i).copied().unwrap_or(f64::NAN),
        }
    }
}

fn floats_of(v: &Value) -> Option<Floats<'_>> {
    match v {
        Value::F32s(a) => Some(Floats::F32(a)),
        Value::F64s(a) | Value::Nums(a) => Some(Floats::F64(a)),
        _ => None,
    }
}

/// A piece: its colour (ASCII text), opacity, triangles, and the texture and uvs it shows when it has them.
struct Piece<'a> {
    color: String,
    opacity: f64,
    tris: Floats<'a>,
    texture: Option<f64>,
    uvs: Option<Floats<'a>>,
}

/// An object: its name, its groups (id and name, in order), its pieces, and its symbol placement when it is one.
struct Object<'a> {
    name: Vec<u16>,
    groups: Vec<(Vec<u16>, Vec<u16>)>,
    pieces: Vec<Piece<'a>>,
    instance: Option<(f64, [f64; 12])>,
}

/// A texture: its name, its image's bytes and media type.
struct Texture<'a> {
    name: Vec<u16>,
    image: &'a [u8],
    mime: String,
}

/// The name's units, as JavaScript holds them.
fn units_of(v: &Value) -> Vec<u16> {
    match v {
        Value::Str(s) => s.encode_utf16().collect(),
        Value::Str16(u) => u.clone(),
        _ => Vec::new(),
    }
}

/// Appends an ASCII string to the text.
fn push(out: &mut Vec<u16>, s: &str) {
    out.extend(s.bytes().map(|b| b as u16));
}

/// `String(Number(v.toFixed(9)))` for a finite number, "0" otherwise: the TypeScript's fmt (jsx.rs's fmt9).
fn fmt(v: f64) -> String {
    jsx::fmt9(v)
}

/// Text with the markup characters escaped and the characters XML cannot hold dropped (the TypeScript's esc).
fn esc(s: &[u16]) -> Vec<u16> {
    let mut out = Vec::with_capacity(s.len());
    for &u in s {
        match u {
            0x00..=0x08 | 0x0b | 0x0c | 0x0e..=0x1f | 0xfffe | 0xffff => {}
            0x26 => push(&mut out, "&amp;"),
            0x3c => push(&mut out, "&lt;"),
            0x3e => push(&mut out, "&gt;"),
            0x22 => push(&mut out, "&quot;"),
            _ => out.push(u),
        }
    }
    out
}

/// The NCName form of a name (the TypeScript's ncName): other UTF-16 units become "_", and no digit comes first.
fn nc_name(s: &[u16]) -> Vec<u16> {
    let mut out: Vec<u16> = s
        .iter()
        .map(|&u| match u {
            0x41..=0x5a | 0x61..=0x7a | 0x30..=0x39 | 0x2e | 0x2d | 0x5f => u,
            _ => 0x5f,
        })
        .collect();
    let starts_ok = matches!(out.first(), Some(&u) if (0x41..=0x5a).contains(&u) || (0x61..=0x7a).contains(&u) || u == 0x5f);
    if !starts_ok {
        out.insert(0, 0x5f);
    }
    out
}

/// The ` name="…"` of an element, and the `extra` that keeps a changed name, placed last in the element (nameOf).
fn name_of(name: &[u16]) -> (Vec<u16>, Vec<u16>) {
    let nc = nc_name(name);
    let mut attr = Vec::new();
    push(&mut attr, " name=\"");
    attr.extend(esc(&nc));
    push(&mut attr, "\"");
    let mut extra = Vec::new();
    if nc != name {
        push(&mut extra, "<extra><technique profile=\"Rodeo\"><title>");
        extra.extend(esc(name));
        push(&mut extra, "</title></technique></extra>");
    }
    (attr, extra)
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// The bytes as standard base64 text, with its padding (btoa).
fn base64(b: &[u8]) -> String {
    let mut out = String::with_capacity(b.len().div_ceil(3) * 4);
    for chunk in b.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

/// The UTC stamp of a time as `Date.toISOString` writes it without its milliseconds (`…ssZ`).
fn stamp_of(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    let year = if (0..=9999).contains(&y) {
        format!("{:04}", y)
    } else {
        format!("{}{:06}", if y < 0 { '-' } else { '+' }, y.abs())
    };
    format!("{}-{:02}-{:02}T{:02}:{:02}:{:02}Z", year, m, d, rem / 3_600_000, (rem / 60_000) % 60, (rem / 1000) % 60)
}

/// The Collada writer's state: what has been made so far, as the TypeScript's exportColladaParts keeps it.
struct Writer<'a> {
    textures: &'a [Texture<'a>],
    image_of: HashMap<usize, String>,
    images: Vec<Vec<u16>>,
    effects: Vec<Vec<u16>>,
    materials: Vec<Vec<u16>>,
    made: HashMap<String, usize>,
    geometries: Vec<Vec<u16>>,
    geometry_count: usize,
    node_count: usize,
}

impl Writer<'_> {
    /// The library_images id of a texture a piece shows, made the first time one does; None when it has no such texture.
    fn image_id(&mut self, t: f64) -> Option<String> {
        if !(t.is_finite() && t.fract() == 0.0) || t < 0.0 || t >= self.textures.len() as f64 {
            return None;
        }
        let t = t as usize;
        if let Some(known) = self.image_of.get(&t) {
            return Some(known.clone());
        }
        let tex = &self.textures[t];
        let id = format!("img{}", self.image_of.len() + 1);
        self.image_of.insert(t, id.clone());
        let mut line = Vec::new();
        push(&mut line, &format!("<image id=\"{}\" name=\"", id));
        line.extend(esc(&nc_name(&tex.name)));
        push(&mut line, &format!("\"><init_from>data:{};base64,{}</init_from></image>", tex.mime, base64(tex.image)));
        self.images.push(line);
        Some(id)
    }

    /// The material number of a colour and opacity, or of an image and opacity; made the first time.
    fn material(&mut self, hex: &str, opacity: f64, image: Option<&str>) -> usize {
        let fo = fmt(opacity);
        let key = match image {
            Some(img) => format!("image {}/{}", img, fo),
            None => format!("{}/{}", hex.to_ascii_lowercase().chars().take(7).collect::<String>(), fo),
        };
        if let Some(&known) = self.made.get(&key) {
            return known;
        }
        let k = self.made.len() + 1;
        self.made.insert(key, k);
        let (r, g, b) = rgb_of(hex);
        let see = if opacity < 1.0 {
            format!(
                "<transparent opaque=\"A_ONE\"><color>1 1 1 {}</color></transparent><transparency><float>1</float></transparency>",
                fo
            )
        } else {
            String::new()
        };
        let sampler = match image {
            Some(img) => format!(
                "<newparam sid=\"fx{k}-surface\"><surface type=\"2D\"><init_from>{img}</init_from></surface></newparam>\
                 <newparam sid=\"fx{k}-sampler\"><sampler2D><source>fx{k}-surface</source></sampler2D></newparam>"
            ),
            None => String::new(),
        };
        let diffuse = match image {
            Some(_) => format!("<diffuse><texture texture=\"fx{k}-sampler\" texcoord=\"CHANNEL1\"/></diffuse>"),
            None => format!("<diffuse><color>{} {} {} 1</color></diffuse>", fmt(r), fmt(g), fmt(b)),
        };
        let mut effect = Vec::new();
        push(
            &mut effect,
            &format!("<effect id=\"fx{k}\"><profile_COMMON>{sampler}<technique sid=\"common\"><lambert>{diffuse}{see}</lambert></technique></profile_COMMON></effect>"),
        );
        self.effects.push(effect);
        let label = match image {
            Some(img) => format!("texture_{}", img),
            None => {
                let lower: String = hex.to_ascii_lowercase().chars().skip(1).take(6).collect();
                let pct = if opacity < 1.0 { format!("_{}", js::num_to_string(js::round(opacity * 100.0))) } else { String::new() };
                format!("colour_{}{}", lower, pct)
            }
        };
        let mut material = Vec::new();
        push(&mut material, &format!("<material id=\"mat{k}\" name=\"{label}\"><instance_effect url=\"#fx{k}\"/></material>"));
        self.materials.push(material);
        k
    }

    /// An object's node: its geometry placed, or the symbol it places through its matrix; empty when it has no faces.
    fn object_node(&mut self, obj: &Object) -> Vec<u16> {
        if let Some((symbol, m)) = &obj.instance {
            let rows: Vec<String> = (0..3)
                .map(|r| format!("{} {} {} {}", fmt(m[r]), fmt(m[3 + r]), fmt(m[6 + r]), fmt(m[9 + r] / 1000.0)))
                .collect();
            self.node_count += 1;
            let (attr, extra) = name_of(&obj.name);
            let mut out = Vec::new();
            push(&mut out, &format!("<node id=\"node{}\"", self.node_count));
            out.extend(&attr);
            push(&mut out, &format!("><matrix sid=\"transform\">{} 0 0 0 1</matrix>", rows.join(" ")));
            push(&mut out, &format!("<instance_node url=\"#symbol{}\"/>", js::num_to_string(symbol + 1.0)));
            out.extend(&extra);
            push(&mut out, "</node>");
            return out;
        }
        let pieces: Vec<&Piece> = obj.pieces.iter().filter(|p| p.tris.len() >= 9).collect();
        if pieces.is_empty() {
            return Vec::new();
        }
        self.geometry_count += 1;
        let gid = self.geometry_count;
        // a position or a (u, v) pair is one entry for every number that prints the same (jsx's key9)
        let mut index: HashMap<[u64; 3], usize> = HashMap::new();
        let mut coords: Vec<String> = Vec::new();
        let mut uv_index: HashMap<[u64; 2], usize> = HashMap::new();
        let mut uv_coords: Vec<String> = Vec::new();
        let mut bindings: Vec<String> = Vec::new();
        let mut bound: Vec<usize> = Vec::new();
        let mut triangles: Vec<String> = Vec::new();
        for piece in pieces {
            let t = piece.tris;
            let tlen = t.len();
            // uvs of a piece whose image is in the model, and that has two per triangle corner
            let image = match piece.uvs {
                Some(uvs) if (uvs.len() as f64) == (tlen as f64 / 9.0) * 6.0 => self.image_id(piece.texture.unwrap_or(-1.0)),
                _ => None,
            };
            let uvs = if image.is_some() { piece.uvs } else { None };
            let k = self.material(&piece.color, piece.opacity, image.as_deref());
            let symbol = format!("M{}", k);
            if !bound.contains(&k) {
                bound.push(k);
                bindings.push(if image.is_some() {
                    format!("<instance_material symbol=\"{symbol}\" target=\"#mat{k}\"><bind_vertex_input semantic=\"CHANNEL1\" input_semantic=\"TEXCOORD\" input_set=\"0\"/></instance_material>")
                } else {
                    format!("<instance_material symbol=\"{symbol}\" target=\"#mat{k}\"/>")
                });
            }
            let mut corners: Vec<usize> = Vec::new();
            let mut i = 0;
            while i + 2 < tlen {
                // millimetres to metres
                let (x, y, z) = (t.get(i) / 1000.0, t.get(i + 1) / 1000.0, t.get(i + 2) / 1000.0);
                let key = [jsx::key9(x), jsx::key9(y), jsx::key9(z)];
                let at = match index.get(&key) {
                    Some(&at) => at,
                    None => {
                        let at = index.len();
                        index.insert(key, at);
                        coords.push(format!("{} {} {}", fmt(x), fmt(y), fmt(z)));
                        at
                    }
                };
                corners.push(at);
                if let Some(uvs) = uvs {
                    let j = (i / 3) * 2;
                    let (u, v) = (uvs.get(j), uvs.get(j + 1));
                    let ut = match uv_index.get(&[jsx::key9(u), jsx::key9(v)]) {
                        Some(&ut) => ut,
                        None => {
                            let ut = uv_index.len();
                            uv_index.insert([jsx::key9(u), jsx::key9(v)], ut);
                            uv_coords.push(format!("{} {}", fmt(u), fmt(v)));
                            ut
                        }
                    };
                    corners.push(ut);
                }
                i += 3;
            }
            let count = tlen / 9;
            let mut corner_text = String::with_capacity(corners.len() * 7);
            for (k, c) in corners.iter().enumerate() {
                if k > 0 {
                    corner_text.push(' ');
                }
                let _ = write!(corner_text, "{}", c);
            }
            triangles.push(if uvs.is_some() {
                format!(
                    "<triangles material=\"{symbol}\" count=\"{count}\"><input semantic=\"VERTEX\" source=\"#geom{gid}-vertices\" offset=\"0\"/>\
                     <input semantic=\"TEXCOORD\" source=\"#geom{gid}-uvs\" offset=\"1\" set=\"0\"/><p>{}</p></triangles>",
                    corner_text
                )
            } else {
                format!(
                    "<triangles material=\"{symbol}\" count=\"{count}\"><input semantic=\"VERTEX\" source=\"#geom{gid}-vertices\" offset=\"0\"/><p>{}</p></triangles>",
                    corner_text
                )
            });
        }
        let n = index.len();
        let m = uv_index.len();
        let mut uv_source = String::new();
        if m > 0 {
            uv_source = format!(
                "<source id=\"geom{gid}-uvs\"><float_array id=\"geom{gid}-uvs-array\" count=\"{}\">{}</float_array>\
                 <technique_common><accessor source=\"#geom{gid}-uvs-array\" count=\"{m}\" stride=\"2\">\
                 <param name=\"S\" type=\"float\"/><param name=\"T\" type=\"float\"/></accessor></technique_common></source>",
                2 * m,
                uv_coords.join(" ")
            );
        }
        let (attr, extra) = name_of(&obj.name);
        let mut geometry = Vec::new();
        push(&mut geometry, &format!("<geometry id=\"geom{gid}\""));
        geometry.extend(&attr);
        push(
            &mut geometry,
            &format!(
                "><mesh><source id=\"geom{gid}-positions\"><float_array id=\"geom{gid}-positions-array\" count=\"{}\">{}</float_array>\
                 <technique_common><accessor source=\"#geom{gid}-positions-array\" count=\"{n}\" stride=\"3\">\
                 <param name=\"X\" type=\"float\"/><param name=\"Y\" type=\"float\"/><param name=\"Z\" type=\"float\"/></accessor></technique_common></source>\
                 {uv_source}<vertices id=\"geom{gid}-vertices\"><input semantic=\"POSITION\" source=\"#geom{gid}-positions\"/></vertices>{}</mesh>",
                3 * n,
                coords.join(" "),
                triangles.join("")
            ),
        );
        geometry.extend(&extra);
        push(&mut geometry, "</geometry>");
        self.geometries.push(geometry);
        self.node_count += 1;
        let (attr, extra) = name_of(&obj.name);
        let mut node = Vec::new();
        push(&mut node, &format!("<node id=\"node{}\"", self.node_count));
        node.extend(&attr);
        push(
            &mut node,
            &format!(
                "><instance_geometry url=\"#geom{gid}\"><bind_material><technique_common>{}</technique_common></bind_material></instance_geometry>",
                bindings.join("")
            ),
        );
        node.extend(&extra);
        push(&mut node, "</node>");
        node
    }

    /// The objects, and the groups holding some, as the nodes inside a layer's or symbol's node: each group's nodes
    /// numbered as they are written.
    fn nodes_of(&mut self, objects: &[Object]) -> Vec<u16> {
        // arena: element 0 is the root; a group's children are its entries, a node's text or another group's index
        let mut names: Vec<Vec<u16>> = vec![Vec::new()];
        let mut children: Vec<Vec<Child>> = vec![Vec::new()];
        let mut group_at: HashMap<Vec<u16>, usize> = HashMap::new();
        for obj in objects {
            let node = self.object_node(obj);
            if node.is_empty() {
                continue;
            }
            let mut into = 0usize;
            for (id, name) in &obj.groups {
                let g = match group_at.get(id) {
                    Some(&g) => g,
                    None => {
                        let g = names.len();
                        names.push(name.clone());
                        children.push(Vec::new());
                        group_at.insert(id.clone(), g);
                        children[into].push(Child::Group(g));
                        g
                    }
                };
                into = g;
            }
            children[into].push(Child::Node(node));
        }
        let mut out = Vec::new();
        self.inside(0, &names, &children, &mut out);
        out
    }

    fn inside(&mut self, at: usize, names: &[Vec<u16>], children: &[Vec<Child>], out: &mut Vec<u16>) {
        for child in &children[at] {
            match child {
                Child::Node(text) => out.extend(text),
                Child::Group(g) => {
                    self.node_count += 1;
                    let (attr, extra) = name_of(&names[*g]);
                    push(out, &format!("<node id=\"node{}\"", self.node_count));
                    out.extend(&attr);
                    push(out, ">");
                    self.inside(*g, names, children, out);
                    out.extend(&extra);
                    push(out, "</node>");
                }
            }
        }
    }
}

enum Child {
    Node(Vec<u16>),
    Group(usize),
}

/// "#rrggbb" as three 0..1 channels; grey when it does not read (the TypeScript's rgbOf).
fn rgb_of(hex: &str) -> (f64, f64, f64) {
    let digits: String = hex.replacen('#', "", 1).chars().take(6).collect();
    let n = js::parse_int(&digits, 16);
    if !n.is_finite() {
        return (0.8, 0.8, 0.8);
    }
    let n = n as u32;
    (((n >> 16) & 255) as f64 / 255.0, ((n >> 8) & 255) as f64 / 255.0, (n & 255) as f64 / 255.0)
}

/// The objects of a list, read from the value the TypeScript sends.
fn objects_of(v: &Value) -> Result<Vec<Object<'_>>, String> {
    let mut out = Vec::new();
    for o in v.as_arr().unwrap_or(&[]) {
        let mut groups = Vec::new();
        for g in o.get("groups").as_arr().unwrap_or(&[]) {
            groups.push((units_of(g.get("id")), units_of(g.get("name"))));
        }
        let mut pieces = Vec::new();
        for p in o.get("pieces").as_arr().unwrap_or(&[]) {
            let color = p.get("color").as_str().unwrap_or("").to_string();
            if !color.is_ascii() {
                return Err(to_typescript("a colour that is not ASCII"));
            }
            let tris = floats_of(p.get("triangles")).unwrap_or(Floats::F64(&[]));
            pieces.push(Piece {
                color,
                opacity: p.get("opacity").as_f64().unwrap_or(f64::NAN),
                tris,
                texture: p.get("texture").as_f64(),
                uvs: floats_of(p.get("uvs")),
            });
        }
        let instance = match o.get("instance") {
            Value::Obj(_) => {
                let mut m = [f64::NAN; 12];
                if let Some(nums) = o.get("instance").get("matrix").nums() {
                    for (k, slot) in m.iter_mut().enumerate() {
                        *slot = nums.get(k).copied().unwrap_or(f64::NAN);
                    }
                }
                Some((o.get("instance").get("symbol").as_f64().unwrap_or(f64::NAN), m))
            }
            _ => None,
        };
        out.push(Object { name: units_of(o.get("name")), groups, pieces, instance });
    }
    Ok(out)
}

/// The Collada document of a model: the TypeScript's exportColladaParts, joined.
pub fn write_collada(input: &Value) -> Result<Value, String> {
    let ms = input.get("now").as_f64().unwrap_or(f64::NAN);
    if !ms.is_finite() {
        return Err(to_typescript("the time is not a number"));
    }
    let version = input.get("version").as_str().unwrap_or("");
    let ns = match version {
        "1.4.1" => NS_141,
        "1.5.0" => NS_150,
        _ => return Err(to_typescript("an unknown Collada version")),
    };
    // the textures, each with its picture's bytes and media type (read from the value)
    let mut textures: Vec<Texture> = Vec::new();
    for t in input.get("textures").as_arr().unwrap_or(&[]) {
        let image = t.get("image").as_bytes().unwrap_or(&[]);
        textures.push(Texture { name: units_of(t.get("name")), image, mime: t.get("mime").as_str().unwrap_or("").to_string() });
    }
    let layers_value = input.get("layers");
    let mut layers: Vec<(Vec<u16>, Vec<Object>)> = Vec::new();
    for l in layers_value.as_arr().unwrap_or(&[]) {
        layers.push((units_of(l.get("name")), objects_of(l.get("objects"))?));
    }
    let symbols_value = input.get("symbols");
    let mut symbols: Vec<(Vec<u16>, Vec<Object>)> = Vec::new();
    for s in symbols_value.as_arr().unwrap_or(&[]) {
        symbols.push((units_of(s.get("name")), objects_of(s.get("objects"))?));
    }
    let mut w = Writer {
        textures: &textures,
        image_of: HashMap::new(),
        images: Vec::new(),
        effects: Vec::new(),
        materials: Vec::new(),
        made: HashMap::new(),
        geometries: Vec::new(),
        geometry_count: 0,
        node_count: 0,
    };
    let stamp = stamp_of(ms as i64);
    // the symbols' nodes first, then the layers', as the TypeScript numbers them
    let mut symbol_nodes: Vec<Vec<u16>> = Vec::new();
    for (k, (name, objects)) in symbols.iter().enumerate() {
        let mut node = Vec::new();
        let (attr, extra) = name_of(name);
        push(&mut node, &format!("<node id=\"symbol{}\"", k + 1));
        node.extend(&attr);
        push(&mut node, ">");
        let inner = w.nodes_of(objects);
        node.extend(inner);
        node.extend(&extra);
        push(&mut node, "</node>");
        symbol_nodes.push(node);
    }
    let mut layer_nodes: Vec<Vec<u16>> = Vec::new();
    for (li, (name, objects)) in layers.iter().enumerate() {
        let mut node = Vec::new();
        let (attr, extra) = name_of(name);
        push(&mut node, &format!("<node id=\"layer{}\"", li + 1));
        node.extend(&attr);
        push(&mut node, ">");
        let inner = w.nodes_of(objects);
        node.extend(inner);
        node.extend(&extra);
        push(&mut node, "</node>");
        layer_nodes.push(node);
    }
    let mut out: Vec<u16> = Vec::new();
    push(&mut out, HEADER);
    push(&mut out, &format!("<COLLADA xmlns=\"{ns}\" version=\"{version}\">\n"));
    push(
        &mut out,
        &format!(
            "<asset><contributor><authoring_tool>Rodeo</authoring_tool></contributor><created>{stamp}</created><modified>{stamp}</modified>\
             <unit meter=\"1\" name=\"meter\"/><up_axis>Z_UP</up_axis></asset>\n"
        ),
    );
    if !w.images.is_empty() {
        push(&mut out, "<library_images>");
        for line in &w.images {
            out.extend(line);
        }
        push(&mut out, "</library_images>\n");
    }
    push(&mut out, "<library_effects>");
    for line in &w.effects {
        out.extend(line);
    }
    push(&mut out, "</library_effects>\n");
    push(&mut out, "<library_materials>");
    for line in &w.materials {
        out.extend(line);
    }
    push(&mut out, "</library_materials>\n");
    push(&mut out, "<library_geometries>");
    for line in &w.geometries {
        out.extend(line);
    }
    push(&mut out, "</library_geometries>\n");
    if !symbol_nodes.is_empty() {
        push(&mut out, "<library_nodes>");
        for line in &symbol_nodes {
            out.extend(line);
        }
        push(&mut out, "</library_nodes>\n");
    }
    push(&mut out, "<library_visual_scenes><visual_scene id=\"Scene\" name=\"Scene\">");
    for line in &layer_nodes {
        out.extend(line);
    }
    push(&mut out, "</visual_scene></library_visual_scenes>\n");
    push(&mut out, "<scene><instance_visual_scene url=\"#Scene\"/></scene>\n");
    push(&mut out, "</COLLADA>\n");
    if out.iter().any(|&u| (0xd800..=0xdfff).contains(&u)) {
        Ok(Value::Str16(out))
    } else {
        Ok(Value::Str(String::from_utf16_lossy(&out)))
    }
}
