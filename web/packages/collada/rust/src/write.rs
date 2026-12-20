//! The Collada writer (../src/write.ts, exportColladaParts) in Rust, operation 4 of lib.rs. The model comes flat, as
//! write.ts's colladaFlat lays it out: the triangles and the uvs as one Float32Array each, a row of numbers per piece and
//! per object, the names as one string with each one's length in UTF-16 units, the colours and textures as small lists.
//! The document is built as bytes, in the same order and with the same text as colladaPartsTs, to the character.
//! A time or version the TypeScript can't stamp or write is handed back to it with to_typescript.

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::io::Write as _;

use rodeo_format::{js, wasm::to_typescript, Value};

use crate::jsx::round9;

const HEADER: &str = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n";
const NS_141: &str = "http://www.collada.org/2005/11/COLLADASchema";
const NS_150: &str = "http://www.collada.org/2008/03/COLLADASchema";

/// The numbers per piece row, per object row and per call (layer or symbol) row of the flat model.
const PIECE_FIELDS: usize = 7;
const OBJECT_FIELDS: usize = 19;
const CALL_FIELDS: usize = 3;

/// Hashing for the position and uv tables: a multiply and a rotate per word, where the default hasher would cost more
/// than the table's own work.
#[derive(Default)]
struct Fx(u64);

impl Fx {
    fn add(&mut self, w: u64) {
        self.0 = (self.0.rotate_left(5) ^ w).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}

impl Hasher for Fx {
    fn finish(&self) -> u64 {
        let x = self.0;
        (x ^ (x >> 29)).wrapping_mul(0xbf58_476d_1ce4_e5b9) ^ (x >> 31)
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.add(b as u64);
        }
    }
    fn write_u64(&mut self, w: u64) {
        self.add(w);
    }
    fn write_usize(&mut self, w: usize) {
        self.add(w as u64);
    }
}

type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;

/// A piece: its triangles (`tri_len` floats of `Flat::tris` from `tri_first`), its colour (an index into the colours),
/// opacity, texture (the drawing's texture index as a number: -1 when none, -2 when not a number) and, when it has uvs,
/// their (first, count) in `Flat::uvs`.
struct Piece {
    tri_first: usize,
    tri_len: usize,
    colour: usize,
    opacity: f64,
    texture: f64,
    uvs: Option<(usize, usize)>,
}

/// An object: its name (an index into the names), its symbol placement when it is one (the symbol number and the 12
/// numbers of its matrix), its pieces, and the group entries it is in, outermost first (indices into `Flat::groups`).
struct Object {
    instance: Option<(f64, [f64; 12])>,
    name: usize,
    first_piece: usize,
    piece_count: usize,
    chain_first: usize,
    chain_count: usize,
}

/// A layer or a symbol: its name and its objects (`count` from `first`).
struct Call {
    name: usize,
    first: usize,
    count: usize,
}

/// A texture: its name, its picture's bytes and media type.
struct Texture<'a> {
    name: usize,
    image: &'a [u8],
    mime: &'a str,
}

/// The flat model, read from the value write.ts sends.
pub struct Flat<'a> {
    names: Vec<&'a str>,
    colours: Vec<&'a str>,
    textures: Vec<Texture<'a>>,
    tris: &'a [f32],
    uvs: &'a [f32],
    pieces: Vec<Piece>,
    objects: Vec<Object>,
    /// each object's group entries, as indices into `groups`
    chains: Vec<usize>,
    /// each group entry's name, as an index into the names
    groups: Vec<usize>,
    layers: Vec<Call>,
    symbols: Option<Vec<Call>>,
    now: f64,
    version: &'a str,
}

fn nums(v: &Value) -> Option<&[f64]> {
    match v {
        Value::F64s(a) | Value::Nums(a) => Some(a.as_slice()),
        _ => None,
    }
}

/// The names: the string split into the lengths given, in UTF-16 units (None when the lengths don't fit the string).
fn split_names<'a>(s: &'a str, lens: &[f64]) -> Option<Vec<&'a str>> {
    let mut out = Vec::with_capacity(lens.len());
    let mut chars = s.char_indices();
    let mut at = 0usize;
    for &len in lens {
        let want = len as usize;
        let start = at;
        let mut units = 0usize;
        while units < want {
            let (i, c) = chars.next()?;
            units += c.len_utf16();
            at = i + c.len_utf8();
        }
        if units != want {
            return None;
        }
        out.push(&s[start..at]);
    }
    if chars.next().is_some() {
        return None;
    }
    Some(out)
}

fn parse(input: &Value) -> Result<Flat<'_>, String> {
    let bad = |what: &str| to_typescript(&format!("the flat model has no usable {what}"));
    let names_text = input.get("names").as_str().ok_or_else(|| bad("names"))?;
    let lens = nums(input.get("nameLens")).ok_or_else(|| bad("name lengths"))?;
    let names = split_names(names_text, lens).ok_or_else(|| bad("names"))?;
    let colours: Vec<&str> = input.get("colours").as_arr().unwrap_or(&[]).iter().map(|c| c.as_str().unwrap_or("")).collect();
    let mut textures = Vec::new();
    for t in input.get("textures").as_arr().unwrap_or(&[]) {
        let name = t.get("name").as_f64().ok_or_else(|| bad("texture name"))? as usize;
        textures.push(Texture { name, image: t.get("image").as_bytes().unwrap_or(&[]), mime: t.get("mime").as_str().unwrap_or("") });
    }
    let tris = match input.get("tris") {
        Value::F32s(a) => a.as_slice(),
        _ => return Err(bad("triangles")),
    };
    let uvs = match input.get("uvs") {
        Value::F32s(a) => a.as_slice(),
        _ => return Err(bad("uvs")),
    };
    let piece_rows = nums(input.get("pieces")).ok_or_else(|| bad("pieces"))?;
    let mut pieces = Vec::with_capacity(piece_rows.len() / PIECE_FIELDS);
    for r in piece_rows.chunks_exact(PIECE_FIELDS) {
        let piece = Piece {
            tri_first: r[0] as usize,
            tri_len: r[1] as usize,
            colour: r[2] as usize,
            opacity: r[3],
            texture: r[4],
            uvs: if r[5] >= 0.0 { Some((r[5] as usize, r[6] as usize)) } else { None },
        };
        let fits = piece.tri_first + piece.tri_len <= tris.len() && piece.colour < colours.len();
        let uv_fits = piece.uvs.map_or(true, |(first, len)| first + len <= uvs.len());
        if !fits || !uv_fits {
            return Err(bad("piece"));
        }
        pieces.push(piece);
    }
    let object_rows = nums(input.get("objects")).ok_or_else(|| bad("objects"))?;
    let mut objects = Vec::with_capacity(object_rows.len() / OBJECT_FIELDS);
    for r in object_rows.chunks_exact(OBJECT_FIELDS) {
        let instance = if r[0] != 0.0 {
            let mut m = [0.0; 12];
            m.copy_from_slice(&r[7..19]);
            Some((r[1], m))
        } else {
            None
        };
        objects.push(Object {
            instance,
            name: r[2] as usize,
            first_piece: r[3] as usize,
            piece_count: r[4] as usize,
            chain_first: r[5] as usize,
            chain_count: r[6] as usize,
        });
    }
    let chains: Vec<usize> = nums(input.get("chains")).ok_or_else(|| bad("chains"))?.iter().map(|&x| x as usize).collect();
    let groups: Vec<usize> = nums(input.get("groups")).ok_or_else(|| bad("groups"))?.iter().map(|&x| x as usize).collect();
    let calls = |v: &[f64]| -> Vec<Call> {
        v.chunks_exact(CALL_FIELDS).map(|r| Call { name: r[0] as usize, first: r[1] as usize, count: r[2] as usize }).collect()
    };
    let layers = calls(nums(input.get("layers")).ok_or_else(|| bad("layers"))?);
    let symbols = match input.get("symbols") {
        Value::Null | Value::Undefined => None,
        v => Some(calls(nums(v).ok_or_else(|| bad("symbols"))?)),
    };
    let fits_objects = |c: &Call| c.first + c.count <= objects.len();
    let fits = objects.iter().all(|o| o.first_piece + o.piece_count <= pieces.len() && o.chain_first + o.chain_count <= chains.len())
        && chains.iter().all(|&e| e < groups.len())
        && groups.iter().all(|&n| n < names.len())
        && layers.iter().all(fits_objects)
        && symbols.as_ref().map_or(true, |s| s.iter().all(fits_objects))
        && objects.iter().all(|o| o.name < names.len())
        && textures.iter().all(|t| t.name < names.len());
    if !fits {
        return Err(bad("consistent rows"));
    }
    Ok(Flat {
        names,
        colours,
        textures,
        tris,
        uvs,
        pieces,
        objects,
        chains,
        groups,
        layers,
        symbols,
        now: input.get("now").as_f64().unwrap_or(f64::NAN),
        version: input.get("version").as_str().unwrap_or(""),
    })
}

/// A rounded value as a key: the bits of its double (zero, of either sign, as 0). Two values print alike exactly when
/// their keys are alike.
fn key(r: f64) -> u64 {
    if r == 0.0 {
        0
    } else {
        r.to_bits()
    }
}

/// Appends an unsigned whole number.
fn push_uint(out: &mut Vec<u8>, mut n: u64) {
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    out.extend_from_slice(&buf[i..]);
}

/// n / 10^9 as text, with its trailing zeros off: String(Number(...)) for an n whose decimal the double reads back as.
fn push_decimal(out: &mut Vec<u8>, n: i64) {
    let a = n.unsigned_abs();
    if n < 0 {
        out.push(b'-');
    }
    push_uint(out, a / 1_000_000_000);
    let fp = a % 1_000_000_000;
    if fp != 0 {
        let mut digits = [b'0'; 9];
        let mut x = fp;
        for d in digits.iter_mut().rev() {
            *d = b'0' + (x % 10) as u8;
            x /= 10;
        }
        let mut end = 9;
        while digits[end - 1] == b'0' {
            end -= 1;
        }
        out.push(b'.');
        out.extend_from_slice(&digits[..end]);
    }
}

/// The writer's fmt: `Number.isFinite(v) ? String(Number(v.toFixed(9))) : "0"`.
fn push_fmt(out: &mut Vec<u8>, v: f64) {
    let (r, n) = round9(v);
    if r == 0.0 {
        out.push(b'0');
        return;
    }
    match n {
        // at most 15 significant digits: the decimal is the shortest one the double reads back as
        Some(n) if (1000..1_000_000_000_000_000u64).contains(&n.unsigned_abs()) => push_decimal(out, n),
        _ => {
            let mut s = String::new();
            js::push_num(&mut s, r);
            out.extend_from_slice(s.as_bytes());
        }
    }
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// The bytes as standard base64 text, with its padding (btoa).
fn push_base64(out: &mut Vec<u8>, b: &[u8]) {
    for chunk in b.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        out.push(B64[(n >> 18) as usize & 63]);
        out.push(B64[(n >> 12) as usize & 63]);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] } else { b'=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] } else { b'=' });
    }
}

/// Text with the markup characters escaped and the characters XML cannot hold dropped (the TypeScript's esc).
fn push_esc(out: &mut Vec<u8>, s: &str) {
    for c in s.chars() {
        match c {
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => {}
            '&' => out.extend_from_slice(b"&amp;"),
            '<' => out.extend_from_slice(b"&lt;"),
            '>' => out.extend_from_slice(b"&gt;"),
            '"' => out.extend_from_slice(b"&quot;"),
            _ => {
                let mut buf = [0u8; 4];
                out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
            }
        }
    }
}

/// The NCName form of a name (the TypeScript's ncName): ASCII letters, digits, ".", "-" and "_" kept, every other UTF-16
/// unit "_", and no digit first. The result is ASCII.
fn nc_name(name: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(name.len());
    for c in name.chars() {
        match c {
            'A'..='Z' | 'a'..='z' | '0'..='9' | '.' | '-' | '_' => out.push(c as u8),
            _ => out.extend(std::iter::repeat(b'_').take(c.len_utf16())),
        }
    }
    match out.first() {
        Some(b'A'..=b'Z') | Some(b'a'..=b'z') | Some(b'_') => {}
        _ => out.insert(0, b'_'),
    }
    out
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

/// ` name="…"` of an element, from its NCName form.
fn push_name_attr(out: &mut Vec<u8>, nc: &[u8]) {
    out.extend_from_slice(b" name=\"");
    out.extend_from_slice(nc);
    out.push(b'"');
}

/// The `extra` that keeps a changed name, placed last in the element (nameOf).
fn push_name_extra(out: &mut Vec<u8>, name: &str, nc: &[u8]) {
    if nc != name.as_bytes() {
        out.extend_from_slice(b"<extra><technique profile=\"Rodeo\"><title>");
        push_esc(out, name);
        out.extend_from_slice(b"</title></technique></extra>");
    }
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

/// The writer's state: what has been made so far, as the TypeScript's exportColladaParts keeps it, and the scratch
/// of the geometry being made.
struct Writer<'a, 'f> {
    f: &'f Flat<'a>,
    /// each colour's canonical id: its lower case first seven characters, as the material key reads them
    canon: Vec<usize>,
    images: Vec<u8>,
    image_count: usize,
    /// per texture, the number of its library_images entry (0 until one is made)
    image_of: Vec<usize>,
    effects: Vec<u8>,
    materials: Vec<u8>,
    made: FxMap<(usize, usize, u64), usize>,
    geometries: Vec<u8>,
    geometry_count: usize,
    node_count: usize,
    index: FxMap<[u64; 3], usize>,
    coords: Vec<u8>,
    uv_index: FxMap<[u64; 2], usize>,
    uv_text: Vec<u8>,
    tri_text: Vec<u8>,
    bindings: Vec<u8>,
    bound: Vec<usize>,
}

/// A child of a group or a call's node: an object's node text, or another group.
enum Child {
    Node(Vec<u8>),
    Group(usize),
}

impl<'a, 'f> Writer<'a, 'f> {
    fn new(f: &'f Flat<'a>) -> Self {
        let mut ids: HashMap<Vec<u8>, usize> = HashMap::new();
        let canon = f
            .colours
            .iter()
            .map(|c| {
                let lower: Vec<u8> = c.bytes().take(7).map(|b| b.to_ascii_lowercase()).collect();
                let next = ids.len();
                *ids.entry(lower).or_insert(next)
            })
            .collect();
        Writer {
            f,
            canon,
            images: Vec::new(),
            image_count: 0,
            image_of: vec![0; f.textures.len()],
            effects: Vec::new(),
            materials: Vec::new(),
            made: FxMap::default(),
            geometries: Vec::new(),
            geometry_count: 0,
            node_count: 0,
            index: FxMap::default(),
            coords: Vec::new(),
            uv_index: FxMap::default(),
            uv_text: Vec::new(),
            tri_text: Vec::new(),
            bindings: Vec::new(),
            bound: Vec::new(),
        }
    }

    /// The library_images number of a texture a piece shows, made the first time one does; None when it has no such texture.
    fn image_id(&mut self, t: f64) -> Option<usize> {
        let f = self.f;
        if t.fract() != 0.0 || t < 0.0 || t >= f.textures.len() as f64 {
            return None;
        }
        let t = t as usize;
        if self.image_of[t] != 0 {
            return Some(self.image_of[t]);
        }
        self.image_count += 1;
        let n = self.image_count;
        self.image_of[t] = n;
        let tex = &f.textures[t];
        let out = &mut self.images;
        let _ = write!(out, "<image id=\"img{}\" name=\"", n);
        out.extend_from_slice(&nc_name(f.names[tex.name]));
        out.extend_from_slice(b"\"><init_from>data:");
        out.extend_from_slice(tex.mime.as_bytes());
        out.extend_from_slice(b";base64,");
        push_base64(out, tex.image);
        out.extend_from_slice(b"</init_from></image>");
        Some(n)
    }

    /// The material of a colour and opacity, or of an image and opacity; made the first time. Returns its number.
    fn material(&mut self, colour: usize, opacity: f64, image: Option<usize>) -> usize {
        let f = self.f;
        // the TypeScript keys by the opacity's printed text ("0" for any value that isn't finite), and an image's material
        // by the image alone: its colour doesn't matter. Image numbers start at 1, so image 0 is "no image"
        let shown = if opacity.is_finite() { round9(opacity).0 } else { 0.0 };
        let colour_key = if image.is_some() { 0 } else { self.canon[colour] };
        let key = (image.unwrap_or(0), colour_key, key(shown));
        if let Some(&known) = self.made.get(&key) {
            return known;
        }
        let k = self.made.len() + 1;
        self.made.insert(key, k);
        let hex = f.colours[colour];
        let (r, g, b) = rgb_of(hex);
        let mut effect = Vec::new();
        let _ = write!(effect, "<effect id=\"fx{k}\"><profile_COMMON>");
        if let Some(n) = image {
            let _ = write!(
                effect,
                "<newparam sid=\"fx{k}-surface\"><surface type=\"2D\"><init_from>img{n}</init_from></surface></newparam>\
                 <newparam sid=\"fx{k}-sampler\"><sampler2D><source>fx{k}-surface</source></sampler2D></newparam>"
            );
        }
        let _ = write!(effect, "<technique sid=\"common\"><lambert>");
        if image.is_some() {
            let _ = write!(effect, "<diffuse><texture texture=\"fx{k}-sampler\" texcoord=\"CHANNEL1\"/></diffuse>");
        } else {
            effect.extend_from_slice(b"<diffuse><color>");
            push_fmt(&mut effect, r);
            effect.push(b' ');
            push_fmt(&mut effect, g);
            effect.push(b' ');
            push_fmt(&mut effect, b);
            effect.extend_from_slice(b" 1</color></diffuse>");
        }
        if opacity < 1.0 {
            effect.extend_from_slice(b"<transparent opaque=\"A_ONE\"><color>1 1 1 ");
            push_fmt(&mut effect, opacity);
            effect.extend_from_slice(b"</color></transparent><transparency><float>1</float></transparency>");
        }
        effect.extend_from_slice(b"</lambert></technique></profile_COMMON></effect>");
        self.effects.extend_from_slice(&effect);
        // a material's name is an XML name, so it is built from the colour or the image
        let label = match image {
            Some(n) => format!("texture_img{n}"),
            None => {
                let b = hex.as_bytes();
                let lower: String = b.get(1..b.len().min(7)).unwrap_or(&[]).iter().map(|c| c.to_ascii_lowercase() as char).collect();
                let pct = if opacity < 1.0 { format!("_{}", js::num_to_string(js::round(opacity * 100.0))) } else { String::new() };
                format!("colour_{lower}{pct}")
            }
        };
        let _ = write!(self.materials, "<material id=\"mat{k}\" name=\"{label}\"><instance_effect url=\"#fx{k}\"/></material>");
        k
    }

    /// An object's node: its geometry placed, or the symbol it places through its matrix; None when it has no faces.
    fn object_node(&mut self, o: &Object) -> Option<Vec<u8>> {
        let f = self.f;
        let name = f.names[o.name];
        let nc = nc_name(name);
        if let Some((symbol, m)) = o.instance {
            self.node_count += 1;
            let mut out = Vec::new();
            let _ = write!(out, "<node id=\"node{}\"", self.node_count);
            push_name_attr(&mut out, &nc);
            out.extend_from_slice(b"><matrix sid=\"transform\">");
            // the axes' images as columns, the offset in metres
            for r in 0..3 {
                if r > 0 {
                    out.push(b' ');
                }
                push_fmt(&mut out, m[r]);
                out.push(b' ');
                push_fmt(&mut out, m[3 + r]);
                out.push(b' ');
                push_fmt(&mut out, m[6 + r]);
                out.push(b' ');
                push_fmt(&mut out, m[9 + r] / 1000.0);
            }
            out.extend_from_slice(b" 0 0 0 1</matrix>");
            let _ = write!(out, "<instance_node url=\"#symbol{}\"/>", js::num_to_string(symbol + 1.0));
            push_name_extra(&mut out, name, &nc);
            out.extend_from_slice(b"</node>");
            return Some(out);
        }
        let pieces = &f.pieces[o.first_piece..o.first_piece + o.piece_count];
        if !pieces.iter().any(|p| p.tri_len >= 9) {
            return None;
        }
        self.geometry_count += 1;
        let gid = self.geometry_count;
        self.index.clear();
        self.coords.clear();
        self.uv_index.clear();
        self.uv_text.clear();
        self.tri_text.clear();
        self.bindings.clear();
        self.bound.clear();
        for p in pieces.iter().filter(|p| p.tri_len >= 9) {
            let t = &f.tris[p.tri_first..p.tri_first + p.tri_len];
            let tlen = t.len();
            // uvs of a piece whose image is in the model, and that has two per triangle corner
            let image = match p.uvs {
                Some((_, len)) if (len as f64) == (tlen as f64 / 9.0) * 6.0 => self.image_id(p.texture),
                _ => None,
            };
            let uvs: Option<&[f32]> = match (image, p.uvs) {
                (Some(_), Some((first, len))) => Some(&f.uvs[first..first + len]),
                _ => None,
            };
            let k = self.material(p.colour, p.opacity, image);
            if !self.bound.contains(&k) {
                self.bound.push(k);
                match image {
                    Some(_) => {
                        let _ = write!(
                            self.bindings,
                            "<instance_material symbol=\"M{k}\" target=\"#mat{k}\"><bind_vertex_input semantic=\"CHANNEL1\" input_semantic=\"TEXCOORD\" input_set=\"0\"/></instance_material>"
                        );
                    }
                    None => {
                        let _ = write!(self.bindings, "<instance_material symbol=\"M{k}\" target=\"#mat{k}\"/>");
                    }
                }
            }
            let count = tlen / 9;
            if uvs.is_some() {
                let _ = write!(
                    self.tri_text,
                    "<triangles material=\"M{k}\" count=\"{count}\"><input semantic=\"VERTEX\" source=\"#geom{gid}-vertices\" offset=\"0\"/>\
                     <input semantic=\"TEXCOORD\" source=\"#geom{gid}-uvs\" offset=\"1\" set=\"0\"/><p>"
                );
            } else {
                let _ = write!(
                    self.tri_text,
                    "<triangles material=\"M{k}\" count=\"{count}\"><input semantic=\"VERTEX\" source=\"#geom{gid}-vertices\" offset=\"0\"/><p>"
                );
            }
            let mut first = true;
            let mut i = 0;
            while i + 2 < tlen {
                // millimetres to metres
                let (x, y, z) = (t[i] as f64 / 1000.0, t[i + 1] as f64 / 1000.0, t[i + 2] as f64 / 1000.0);
                let (rx, ry, rz) = (round9(x).0, round9(y).0, round9(z).0);
                let pos_key = [key(rx), key(ry), key(rz)];
                let at = match self.index.get(&pos_key) {
                    Some(&at) => at,
                    None => {
                        let at = self.index.len();
                        self.index.insert(pos_key, at);
                        if at > 0 {
                            self.coords.push(b' ');
                        }
                        push_fmt(&mut self.coords, x);
                        self.coords.push(b' ');
                        push_fmt(&mut self.coords, y);
                        self.coords.push(b' ');
                        push_fmt(&mut self.coords, z);
                        at
                    }
                };
                if !first {
                    self.tri_text.push(b' ');
                }
                first = false;
                push_uint(&mut self.tri_text, at as u64);
                if let Some(uvs) = uvs {
                    let j = (i / 3) * 2;
                    let u = uvs.get(j).map_or(f64::NAN, |&x| x as f64);
                    let v = uvs.get(j + 1).map_or(f64::NAN, |&x| x as f64);
                    let uv_key = [key(round9(u).0), key(round9(v).0)];
                    let ut = match self.uv_index.get(&uv_key) {
                        Some(&ut) => ut,
                        None => {
                            let ut = self.uv_index.len();
                            self.uv_index.insert(uv_key, ut);
                            if ut > 0 {
                                self.uv_text.push(b' ');
                            }
                            push_fmt(&mut self.uv_text, u);
                            self.uv_text.push(b' ');
                            push_fmt(&mut self.uv_text, v);
                            ut
                        }
                    };
                    self.tri_text.push(b' ');
                    push_uint(&mut self.tri_text, ut as u64);
                }
                i += 3;
            }
            self.tri_text.extend_from_slice(b"</p></triangles>");
        }
        let n = self.index.len();
        let m = self.uv_index.len();
        let mut g = Vec::new();
        let _ = write!(g, "<geometry id=\"geom{gid}\"");
        push_name_attr(&mut g, &nc);
        let _ = write!(
            g,
            "><mesh><source id=\"geom{gid}-positions\"><float_array id=\"geom{gid}-positions-array\" count=\"{}\">",
            3 * n
        );
        g.extend_from_slice(&self.coords);
        let _ = write!(
            g,
            "</float_array><technique_common><accessor source=\"#geom{gid}-positions-array\" count=\"{n}\" stride=\"3\">\
             <param name=\"X\" type=\"float\"/><param name=\"Y\" type=\"float\"/><param name=\"Z\" type=\"float\"/></accessor></technique_common></source>"
        );
        if m > 0 {
            let _ = write!(
                g,
                "<source id=\"geom{gid}-uvs\"><float_array id=\"geom{gid}-uvs-array\" count=\"{}\">",
                2 * m
            );
            g.extend_from_slice(&self.uv_text);
            let _ = write!(
                g,
                "</float_array><technique_common><accessor source=\"#geom{gid}-uvs-array\" count=\"{m}\" stride=\"2\">\
                 <param name=\"S\" type=\"float\"/><param name=\"T\" type=\"float\"/></accessor></technique_common></source>"
            );
        }
        let _ = write!(g, "<vertices id=\"geom{gid}-vertices\"><input semantic=\"POSITION\" source=\"#geom{gid}-positions\"/></vertices>");
        g.extend_from_slice(&self.tri_text);
        g.extend_from_slice(b"</mesh>");
        push_name_extra(&mut g, name, &nc);
        g.extend_from_slice(b"</geometry>");
        self.geometries.extend_from_slice(&g);
        self.node_count += 1;
        let mut node = Vec::new();
        let _ = write!(node, "<node id=\"node{}\"", self.node_count);
        push_name_attr(&mut node, &nc);
        let _ = write!(node, "><instance_geometry url=\"#geom{gid}\"><bind_material><technique_common>");
        node.extend_from_slice(&self.bindings);
        node.extend_from_slice(b"</technique_common></bind_material></instance_geometry>");
        push_name_extra(&mut node, name, &nc);
        node.extend_from_slice(b"</node>");
        Some(node)
    }

    /// The objects of a layer or a symbol, and the groups holding some, as the nodes inside its node: each group's node
    /// numbered as it is written.
    fn nodes_of(&mut self, objects: &[Object]) -> Vec<u8> {
        let f = self.f;
        // arena: element 0 is the root; a group's children are its entries, in order
        let mut arena: Vec<(usize, Vec<Child>)> = vec![(0, Vec::new())];
        let mut group_at: FxMap<usize, usize> = FxMap::default();
        for o in objects {
            let Some(node) = self.object_node(o) else { continue };
            let mut into = 0usize;
            for &e in &f.chains[o.chain_first..o.chain_first + o.chain_count] {
                let g = match group_at.get(&e) {
                    Some(&g) => g,
                    None => {
                        let g = arena.len();
                        arena.push((f.groups[e], Vec::new()));
                        group_at.insert(e, g);
                        arena[into].1.push(Child::Group(g));
                        g
                    }
                };
                into = g;
            }
            arena[into].1.push(Child::Node(node));
        }
        let mut out = Vec::new();
        self.inside(&mut arena, 0, &mut out);
        out
    }

    fn inside(&mut self, arena: &mut [(usize, Vec<Child>)], at: usize, out: &mut Vec<u8>) {
        let f = self.f;
        let children = std::mem::take(&mut arena[at].1);
        for child in children {
            match child {
                Child::Node(text) => out.extend_from_slice(&text),
                Child::Group(g) => {
                    self.node_count += 1;
                    let name = f.names[arena[g].0];
                    let nc = nc_name(name);
                    let _ = write!(out, "<node id=\"node{}\"", self.node_count);
                    push_name_attr(out, &nc);
                    out.push(b'>');
                    self.inside(arena, g, out);
                    push_name_extra(out, name, &nc);
                    out.extend_from_slice(b"</node>");
                }
            }
        }
    }
}

/// The Collada document of a flat model: the TypeScript's exportColladaParts, joined.
pub fn write_collada(input: &Value) -> Result<Value, String> {
    let f = parse(input)?;
    if !f.now.is_finite() {
        return Err(to_typescript("the time is not a number"));
    }
    let ns = match f.version {
        "1.4.1" => NS_141,
        "1.5.0" => NS_150,
        _ => return Err(to_typescript("an unknown Collada version")),
    };
    let stamp = stamp_of(f.now as i64);
    let mut w = Writer::new(&f);
    // the symbols' nodes first, then the layers', as the TypeScript numbers them
    let mut symbol_nodes: Vec<u8> = Vec::new();
    let has_symbols = f.symbols.as_ref().is_some_and(|s| !s.is_empty());
    for (k, c) in f.symbols.iter().flatten().enumerate() {
        let inner = w.nodes_of(&f.objects[c.first..c.first + c.count]);
        let _ = write!(symbol_nodes, "<node id=\"symbol{}\"", k + 1);
        let nc = nc_name(f.names[c.name]);
        push_name_attr(&mut symbol_nodes, &nc);
        symbol_nodes.push(b'>');
        symbol_nodes.extend_from_slice(&inner);
        push_name_extra(&mut symbol_nodes, f.names[c.name], &nc);
        symbol_nodes.extend_from_slice(b"</node>");
    }
    let mut layer_nodes: Vec<u8> = Vec::new();
    for (li, c) in f.layers.iter().enumerate() {
        let inner = w.nodes_of(&f.objects[c.first..c.first + c.count]);
        let _ = write!(layer_nodes, "<node id=\"layer{}\"", li + 1);
        let nc = nc_name(f.names[c.name]);
        push_name_attr(&mut layer_nodes, &nc);
        layer_nodes.push(b'>');
        layer_nodes.extend_from_slice(&inner);
        push_name_extra(&mut layer_nodes, f.names[c.name], &nc);
        layer_nodes.extend_from_slice(b"</node>");
    }
    let mut out: Vec<u8> = Vec::new();
    out.extend_from_slice(HEADER.as_bytes());
    let _ = write!(out, "<COLLADA xmlns=\"{ns}\" version=\"{}\">\n", f.version);
    let _ = write!(
        out,
        "<asset><contributor><authoring_tool>Rodeo</authoring_tool></contributor><created>{stamp}</created><modified>{stamp}</modified>\
         <unit meter=\"1\" name=\"meter\"/><up_axis>Z_UP</up_axis></asset>\n"
    );
    if w.image_count > 0 {
        out.extend_from_slice(b"<library_images>");
        out.extend_from_slice(&w.images);
        out.extend_from_slice(b"</library_images>\n");
    }
    out.extend_from_slice(b"<library_effects>");
    out.extend_from_slice(&w.effects);
    out.extend_from_slice(b"</library_effects>\n<library_materials>");
    out.extend_from_slice(&w.materials);
    out.extend_from_slice(b"</library_materials>\n<library_geometries>");
    out.extend_from_slice(&w.geometries);
    out.extend_from_slice(b"</library_geometries>\n");
    if has_symbols {
        out.extend_from_slice(b"<library_nodes>");
        out.extend_from_slice(&symbol_nodes);
        out.extend_from_slice(b"</library_nodes>\n");
    }
    out.extend_from_slice(b"<library_visual_scenes><visual_scene id=\"Scene\" name=\"Scene\">");
    out.extend_from_slice(&layer_nodes);
    out.extend_from_slice(b"</visual_scene></library_visual_scenes>\n<scene><instance_visual_scene url=\"#Scene\"/></scene>\n</COLLADA>\n");
    String::from_utf8(out).map(Value::Str).map_err(|_| to_typescript("the text is not UTF-8"))
}
