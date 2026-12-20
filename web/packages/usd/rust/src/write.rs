//! @rodeo.build/usd's writer in Rust: usdScene's text and usdzPackage's zip (../src/write.ts), step for step, so the
//! .usda is the TypeScript's text to the bit. The TypeScript gathers the document's plain data (usdPlan in write.ts:
//! names already made into USD identifiers, since their Unicode normalization is the engine's, the objects' records,
//! the textures' images, which stay in TypeScript) and the module does the rest: the layers, objects and materials, the
//! triangles' corners, normals and texture coordinates, the text in its parts.
//!
//! Operations: 2 usdScene(plan) gives {parts, files: [[path, texture]], leftOut}; 3 usdzPackage(files) gives the bytes
//! of a .usdz, files being [path, bytes] pairs.

use rodeo_codecs::bytes::crc32;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Key, Value};
use std::collections::{HashMap, HashSet};
use std::hash::Hash;

type R<T> = Result<T, String>;

const M_PER_MM: f64 = 0.001;
/** the size an image is tiled at when its texture doesn't say, as the 3D view takes it (mm) */
const DEFAULT_IMAGE_MM: f64 = 1000.0;
/** joinParts' piece size, in UTF-16 units (codecs' parts.ts) */
const PART_CHARS: usize = 16 * 1024 * 1024;

/// A value the plan must carry as text; anything else is the TypeScript's to handle (its error, or its own rule).
fn text(v: &Value) -> R<&str> {
    v.as_str().ok_or_else(|| to_typescript("a field the plan does not carry as text"))
}

fn index(v: &Value) -> R<usize> {
    match v.as_f64() {
        Some(n) if n >= 0.0 && n.fract() == 0.0 => Ok(n as usize),
        _ => Err(to_typescript("an index the plan does not carry")),
    }
}

/// Maps a name to the TypeScript's string literal: backslashes, quotes and line breaks escaped (`str` in write.ts).
fn str_lit(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push_str("\\n");
            }
            '\n' => out.push_str("\\n"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// A number as the scene writes it (`num` in write.ts): six decimals at most, "0" for nothing. The value is k / 10^6 for
/// the whole number k the rounding gives: with fewer than 16 digits (|k| < 10^15) its shortest text is k's digits with
/// the point six places from the end and no trailing zeros, which is written here straight from k; otherwise
/// JavaScript's own number text.
fn num(v: f64) -> String {
    let mut s = String::with_capacity(24);
    push_num(&mut s, v);
    s
}

/// `num` pushed onto `s`, with no string made for it (the scene's per-corner text is made this way).
fn push_num(s: &mut String, v: f64) {
    if v.abs() < 5e-10 {
        s.push('0');
        return;
    }
    let k = js::round(v * 1e6);
    // NaN and the infinities, and whole parts past 15 digits, take JavaScript's own text
    if !(k.abs() < 1e15) {
        js::push_num(s, k / 1e6);
        return;
    }
    let n = k as i64;
    if n == 0 {
        s.push('0');
        return;
    }
    let m = n.unsigned_abs();
    let (int, frac) = (m / 1_000_000, m % 1_000_000);
    if n < 0 {
        s.push('-');
    }
    push_digits(s, int, 1);
    if frac != 0 {
        let mut f = frac;
        let mut width = 6;
        while f % 10 == 0 {
            f /= 10;
            width -= 1;
        }
        s.push('.');
        push_digits(s, f, width);
    }
}

/// Pushes `sep` (", ") before an item of a comma list that is not its first (an item is never empty).
fn sep(list: &mut String) {
    if !list.is_empty() {
        list.push_str(", ");
    }
}

/// Pushes `n` as decimal digits, zero-padded to `width`.
fn push_digits(s: &mut String, n: u64, width: usize) {
    let mut buf = [b'0'; 20];
    let mut i = buf.len();
    let mut x = n;
    loop {
        i -= 1;
        buf[i] = b'0' + (x % 10) as u8;
        x /= 10;
        if x == 0 {
            break;
        }
    }
    let digits = buf.len() - i;
    for _ in digits..width {
        s.push('0');
    }
    // the bytes are ASCII digits
    s.push_str(std::str::from_utf8(&buf[i..]).unwrap_or("0"));
}

/// A fast hasher for the corner keys (FxHash's arithmetic): the keys are short texts the scene makes, not untrusted input.
#[derive(Default)]
struct Fx(u64);

impl std::hash::Hasher for Fx {
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    fn finish(&self) -> u64 {
        self.0
    }
}

type FxMap<K, V> = HashMap<K, V, std::hash::BuildHasherDefault<Fx>>;

/// "#rrggbb" as three 0..1 channels (`rgb` in write.ts).
fn rgb(hex: &str) -> [f64; 3] {
    let body = hex.replacen('#', "", 1);
    let n = js::parse_int(&js::slice_str(&body, 0.0, 6.0), 16);
    if !n.is_finite() {
        return [0.8, 0.8, 0.8];
    }
    let i = js::to_int32(n);
    [((i >> 16) & 255) as f64 / 255.0, ((i >> 8) & 255) as f64 / 255.0, (i & 255) as f64 / 255.0]
}

/// Names unique among one prim's children (`namer` in write.ts): the bases are already USD identifiers.
#[derive(Default)]
struct Namer {
    used: HashMap<String, usize>,
}

impl Namer {
    fn name(&mut self, base: &str) -> String {
        let n = self.used.entry(base.to_string()).or_insert(0);
        *n += 1;
        if *n == 1 {
            base.to_string()
        } else {
            format!("{base}_{n}")
        }
    }
}

/// Groups items by key, the keys and their items in first-appearance order (a JavaScript Map's order).
fn group<K: Copy + Eq + Hash, T>(items: impl IntoIterator<Item = (K, T)>) -> Vec<(K, Vec<T>)> {
    let mut pos: HashMap<K, usize> = HashMap::new();
    let mut out: Vec<(K, Vec<T>)> = Vec::new();
    for (k, t) in items {
        match pos.get(&k) {
            Some(&i) => out[i].1.push(t),
            None => {
                pos.insert(k, out.len());
                out.push((k, vec![t]));
            }
        }
    }
    out
}

/// One of the shaded meshes as the plan gives it (write.ts's usdPlan).
struct Input<'a> {
    layer: usize,
    object: usize,
    /// the plan's texture this mesh's texture is, or None
    tex: Option<usize>,
    /// 9 floats per triangle
    tri: &'a [f32],
    /// the object's own texture coordinates, 6 floats per triangle, or None
    uvs: Option<&'a [f32]>,
    color: &'a str,
    /// the USD identifier of the colour's name, `Color_…`, with its opacity where it is below 1
    plain: &'a str,
    opacity: f64,
    clamp_u: bool,
    clamp_v: bool,
}

/// An object as the plan gives it: its prim's name (an identifier), and its attributes' values.
struct ObjIn<'a> {
    exists: bool,
    base: &'a str,
    name: Option<&'a str>,
    type_name: &'a str,
    uuid: &'a str,
    class_name: &'a str,
    layer: &'a str,
    records: Vec<(&'a str, Vec<(&'a str, &'a Value)>)>,
}

/// A texture the meshes use: its name as an identifier, its image's extension (None: no image or not PNG or JPEG).
struct TexIn<'a> {
    base: &'a str,
    ext: Option<&'a str>,
    has_image: bool,
    size: f64,
}

struct Mat {
    path: String,
    name: String,
    color: String,
    opacity: f64,
    file: Option<String>,
    size: f64,
    wrap_s: &'static str,
    wrap_t: &'static str,
}

/// One mesh's corners, normals and texture coordinates, y up in metres (`Geometry` in write.ts).
/// Each list is its items as text joined with ", ", built as they are added (no item string made apart from its join).
struct Geo {
    points: String,
    /// how many points there are (the index of the next one)
    npoints: usize,
    indices: Vec<usize>,
    normals: String,
    st: String,
    lo: [f64; 3],
    hi: [f64; 3],
}

impl Geo {
    fn new() -> Geo {
        Geo { points: String::new(), npoints: 0, indices: Vec::new(), normals: String::new(), st: String::new(), lo: [f64::INFINITY; 3], hi: [f64::NEG_INFINITY; 3] }
    }
}

/// Adds `m`'s triangles to `g`, corners shared within it (`addTriangles` in write.ts). Each corner's text is made into a
/// buffer kept across the triangles, so a point, normal or texture coordinate costs no allocation of its own.
fn add_triangles(g: &mut Geo, m: &Input, mat: &Mat, index: &mut FxMap<String, usize>) {
    let t = m.tri;
    let tris = t.len() / 9;
    let own = m.uvs.filter(|u| u.len() == tris * 6);
    let mut corners: [String; 3] = [String::new(), String::new(), String::new()];
    let mut normal = String::new();
    for i in 0..tris {
        let o = i * 9;
        let tv = |k: usize| t[o + k] as f64;
        // (x, z, -y) of each corner: z up becomes y up, in metres
        let p: [[f64; 3]; 3] = [0usize, 3, 6].map(|k| [tv(k) * M_PER_MM, tv(k + 2) * M_PER_MM, -tv(k + 1) * M_PER_MM]);
        for k in 0..3 {
            corners[k].clear();
            corners[k].push('(');
            push_num(&mut corners[k], p[k][0]);
            corners[k].push_str(", ");
            push_num(&mut corners[k], p[k][1]);
            corners[k].push_str(", ");
            push_num(&mut corners[k], p[k][2]);
            corners[k].push(')');
        }
        // a triangle squashed to a line or point by the rounding draws nothing
        if corners[0] == corners[1] || corners[1] == corners[2] || corners[0] == corners[2] {
            continue;
        }
        let (ux, uy, uz) = (tv(3) - tv(0), tv(4) - tv(1), tv(5) - tv(2));
        let (vx, vy, vz) = (tv(6) - tv(0), tv(7) - tv(1), tv(8) - tv(2));
        let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        let len = js::hypot3(n[0], n[1], n[2]);
        let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
        // the normal turned y up as the corners are
        normal.clear();
        normal.push('(');
        push_num(&mut normal, n[0] / len);
        normal.push_str(", ");
        push_num(&mut normal, n[2] / len);
        normal.push_str(", ");
        push_num(&mut normal, -n[1] / len);
        normal.push(')');
        // the axis the face looks along most: the 3D view projects an image along it
        let an = [n[0].abs(), n[1].abs(), n[2].abs()];
        let (iu, iv) = if an[0] >= an[1] && an[0] >= an[2] {
            (1, 2)
        } else if an[1] >= an[2] {
            (0, 2)
        } else {
            (0, 1)
        };
        for k in 0..3 {
            let at = match index.get(corners[k].as_str()) {
                Some(&a) => a,
                None => {
                    let a = g.npoints;
                    g.npoints += 1;
                    index.insert(corners[k].clone(), a);
                    sep(&mut g.points);
                    g.points.push_str(&corners[k]);
                    for ax in 0..3 {
                        g.lo[ax] = js::min(g.lo[ax], p[k][ax]);
                        g.hi[ax] = js::max(g.hi[ax], p[k][ax]);
                    }
                    a
                }
            };
            g.indices.push(at);
            sep(&mut g.normals);
            g.normals.push_str(&normal);
            if mat.file.is_none() {
                continue;
            }
            // st is v up from the image's foot; the 3D view's box projection runs its v down from the top
            sep(&mut g.st);
            g.st.push('(');
            if let Some(own) = own {
                push_num(&mut g.st, own[i * 6 + 2 * k] as f64);
                g.st.push_str(", ");
                push_num(&mut g.st, own[i * 6 + 2 * k + 1] as f64);
            } else {
                push_num(&mut g.st, tv(3 * k + iu) / mat.size);
                g.st.push_str(", ");
                push_num(&mut g.st, -tv(3 * k + iv) / mat.size);
            }
            g.st.push(')');
        }
    }
}

/// The geometry of `parts` (in order) on one material (`meshOf` in write.ts).
fn mesh_of(parts: &[&Input], mat: &Mat) -> Geo {
    let mut g = Geo::new();
    let mut index = FxMap::default();
    for m in parts {
        add_triangles(&mut g, m, mat, &mut index);
    }
    g
}

/// The Mesh prim for `g` (`meshPrim` in write.ts), `depth` levels in, bound to `mat`, with `attrs` after.
fn mesh_prim(name: &str, g: &Geo, mat: &Mat, attrs: &[String], depth: usize) -> Vec<String> {
    let pad = "    ".repeat(depth);
    let p = |s: &str| format!("{pad}    {s}");
    let mut out = vec![format!("{pad}def Mesh {} (", str_lit(name)), format!("{pad}    prepend apiSchemas = [\"MaterialBindingAPI\"]"), format!("{pad})"), format!("{pad}{{")];
    out.push(p("uniform bool doubleSided = 1"));
    out.push(p(&format!("float3[] extent = [({}), ({})]", g.lo.map(num).join(", "), g.hi.map(num).join(", "))));
    let mut counts = String::with_capacity(3 * (g.indices.len() / 3) + 2);
    for _ in 0..g.indices.len() / 3 {
        sep(&mut counts);
        counts.push('3');
    }
    out.push(p(&format!("int[] faceVertexCounts = [{counts}]")));
    let mut indices = String::with_capacity(8 * g.indices.len() + 2);
    for &i in &g.indices {
        sep(&mut indices);
        push_digits(&mut indices, i as u64, 1);
    }
    out.push(p(&format!("int[] faceVertexIndices = [{indices}]")));
    out.push(p(&format!("normal3f[] normals = [{}] (", g.normals)));
    out.push(p("    interpolation = \"faceVarying\""));
    out.push(p(")"));
    out.push(p(&format!("point3f[] points = [{}]", g.points)));
    if mat.file.is_some() {
        out.push(p(&format!("texCoord2f[] primvars:st = [{}] (", g.st)));
        out.push(p("    interpolation = \"faceVarying\""));
        out.push(p(")"));
    }
    out.push(p("uniform token subdivisionScheme = \"none\""));
    out.push(p(&format!("rel material:binding = <{}>", mat.path)));
    out.extend(attrs.iter().map(|a| p(a)));
    out.push(format!("{pad}}}"));
    out
}

/// The Material prim (`materialPrim` in write.ts): a UsdPreviewSurface of a colour, or of an image read through st.
fn material_prim(m: &Mat) -> Vec<String> {
    let [r, g, b] = rgb(&m.color);
    let mut out = vec![
        format!("        def Material {}", str_lit(&m.name)),
        "        {".to_string(),
        format!("            token outputs:surface.connect = <{}/Surface.outputs:surface>", m.path),
        String::new(),
        "            def Shader \"Surface\"".to_string(),
        "            {".to_string(),
        "                uniform token info:id = \"UsdPreviewSurface\"".to_string(),
    ];
    out.push(match &m.file {
        Some(_) => format!("                color3f inputs:diffuseColor.connect = <{}/Image.outputs:rgb>", m.path),
        None => format!("                color3f inputs:diffuseColor = ({}, {}, {})", num(r), num(g), num(b)),
    });
    out.push(format!("                float inputs:opacity = {}", num(m.opacity)));
    out.push("                float inputs:roughness = 0.8".to_string());
    out.push("                token outputs:surface".to_string());
    out.push("            }".to_string());
    if let Some(file) = &m.file {
        out.extend([
            String::new(),
            "            def Shader \"Image\"".to_string(),
            "            {".to_string(),
            "                uniform token info:id = \"UsdUVTexture\"".to_string(),
            format!("                asset inputs:file = @{file}@"),
            "                token inputs:sourceColorSpace = \"sRGB\"".to_string(),
            format!("                float2 inputs:st.connect = <{}/St.outputs:result>", m.path),
            format!("                token inputs:wrapS = \"{}\"", m.wrap_s),
            format!("                token inputs:wrapT = \"{}\"", m.wrap_t),
            "                float3 outputs:rgb".to_string(),
            "            }".to_string(),
            String::new(),
            "            def Shader \"St\"".to_string(),
            "            {".to_string(),
            "                uniform token info:id = \"UsdPrimvarReader_float2\"".to_string(),
            "                string inputs:varname = \"st\"".to_string(),
            "                float2 outputs:result".to_string(),
            "            }".to_string(),
        ]);
    }
    out.push("        }".to_string());
    out
}

/// An object's `vw:` attribute lines, and for each line the literal (an index into the plan's `litLengths`) that ends it
/// when its value was left in the TypeScript (a long record text, which would cost more to cross both ways than to write).
#[derive(Default)]
struct Attrs {
    lines: Vec<String>,
    lits: Vec<Option<u32>>,
}

/// Notes the literals of `a`, whose first line is line `first` of the body.
fn note_lits(refs: &mut Vec<(usize, u32)>, first: usize, a: &Attrs) {
    for (i, l) in a.lits.iter().enumerate() {
        if let Some(k) = l {
            refs.push((first + i, *k));
        }
    }
}

/// An object's data as `vw:` attributes (`objectAttrs` in write.ts).
fn object_attrs(o: &ObjIn) -> R<Attrs> {
    if !o.exists {
        return Ok(Attrs::default());
    }
    let mut out = Vec::new();
    let mut lits: Vec<Option<u32>> = Vec::new();
    if let Some(name) = o.name {
        out.push(format!("custom string vw:name = {}", str_lit(name)));
    }
    out.push(format!("custom string vw:type = {}", str_lit(o.type_name)));
    out.push(format!("custom string vw:uuid = {}", str_lit(o.uuid)));
    out.push(format!("custom string vw:class = {}", str_lit(o.class_name)));
    out.push(format!("custom string vw:layer = {}", str_lit(o.layer)));
    let mut seen: HashSet<String> = HashSet::new();
    for (rec, fields) in &o.records {
        for (field, v) in fields {
            let name = format!("vw:record:{rec}:{field}");
            if !seen.insert(name.clone()) {
                continue;
            }
            let (ty, value) = match v {
                Value::Num(n) => ("double", if n.is_finite() { js::num_to_string(*n) } else { "0".to_string() }),
                Value::Bool(b) => ("bool", if *b { "1" } else { "0" }.to_string()),
                Value::Str(s) => ("string", str_lit(s)),
                // a text the TypeScript keeps: its literal is put in after the line (usdScene in write.ts)
                Value::Obj(_) => match v.get("lit").as_f64() {
                    Some(k) if k >= 0.0 && k.fract() == 0.0 && k < u32::MAX as f64 => {
                        while lits.len() < out.len() {
                            lits.push(None);
                        }
                        lits.push(Some(k as u32));
                        out.push(format!("custom string {name} = "));
                        continue;
                    }
                    _ => return Err(to_typescript("a record value the plan does not carry")),
                },
                _ => return Err(to_typescript("a record value the plan does not carry")),
            };
            out.push(format!("custom {ty} {name} = {value}"));
        }
    }
    lits.resize(out.len(), None);
    Ok(Attrs { lines: out, lits })
}

/// The scene's materials and images as they are made (materialOf in write.ts, with its namers).
struct Materials<'a> {
    textures: &'a [TexIn<'a>],
    mats: Vec<Mat>,
    keys: HashMap<String, usize>,
    names: Namer,
    file_names: Namer,
    /// the images the scene refers to: their path from the scene, and the index of their texture
    files: Vec<(String, usize)>,
}

impl Materials<'_> {
    fn material_of(&mut self, m: &Input) -> usize {
        let textured = m.tex.filter(|&t| self.textures[t].ext.is_some());
        let opacity = js::min(1.0, js::max(0.0, m.opacity));
        let (wrap_s, wrap_t) = match textured {
            Some(_) => (if m.clamp_u { "clamp" } else { "repeat" }, if m.clamp_v { "clamp" } else { "repeat" }),
            None => ("repeat", "repeat"),
        };
        // a texture its faces do not repeat is a material of its own, clamped where they do not repeat
        let key = match textured {
            Some(t) => format!("t{t}|{}|{wrap_s}|{wrap_t}", js::num_to_string(opacity)),
            None => format!("{}|{}", m.color, js::num_to_string(opacity)),
        };
        if let Some(&i) = self.keys.get(&key) {
            return i;
        }
        let base = match textured {
            Some(t) => self.textures[t].base,
            None => m.plain,
        };
        let name = self.names.name(base);
        let mut file = None;
        let mut size = DEFAULT_IMAGE_MM;
        if let Some(t) = textured {
            let tx = &self.textures[t];
            let path = format!("textures/{}.{}", self.file_names.name(tx.base), tx.ext.unwrap_or(""));
            self.files.push((path.clone(), t));
            file = Some(path);
            if tx.size > 0.0 {
                size = tx.size;
            }
        }
        let i = self.mats.len();
        self.mats.push(Mat { path: format!("/Model/Materials/{name}"), name, color: m.color.to_string(), opacity, file, size, wrap_s, wrap_t });
        self.keys.insert(key, i);
        i
    }
}

/// The usda scene of the plan's meshes: its parts (joinParts' pieces of the text), the images it refers to, and how
/// many textures' images could not go (usdScene in write.ts).
pub fn scene(plan: &Value) -> R<Value> {
    let title = text(plan.get("title"))?;
    let by_layer = plan.get("layer").as_bool().ok_or_else(|| to_typescript("layer"))?;
    let combine = plan.get("combine").as_bool().ok_or_else(|| to_typescript("combine"))?;

    let layer_names: Vec<&str> = plan.get("layers").as_arr().unwrap_or(&[]).iter().map(text).collect::<R<_>>()?;
    let objs: Vec<ObjIn> = plan.get("objects").as_arr().unwrap_or(&[]).iter().map(object_in).collect::<R<_>>()?;
    let textures: Vec<TexIn> = plan.get("textures").as_arr().unwrap_or(&[]).iter().map(texture_in).collect::<R<_>>()?;
    let meshes: Vec<Input> = plan.get("meshes").as_arr().unwrap_or(&[]).iter().map(mesh_in).collect::<R<_>>()?;
    for m in &meshes {
        if m.layer >= layer_names.len() || m.object >= objs.len() || m.tex.is_some_and(|t| t >= textures.len()) {
            return Err(to_typescript("an index past the plan's lists"));
        }
    }

    let mut mats = Materials { textures: &textures, mats: Vec::new(), keys: HashMap::new(), names: Namer::default(), file_names: Namer::default(), files: Vec::new() };
    let mut top = Namer::default();
    // the materials' scope keeps its name
    top.name("Materials");
    let mut body: Vec<String> = Vec::new();
    // the body's lines that end in a literal the TypeScript keeps: (line, literal)
    let mut lit_refs: Vec<(usize, u32)> = Vec::new();

    if by_layer {
        for (layer, list) in group(meshes.iter().enumerate().map(|(i, m)| (m.layer, i))) {
            let layer_name = top.name(layer_names[layer]);
            body.push(format!("    def Xform {}", str_lit(&layer_name)));
            body.push("    {".to_string());
            let mut child = Namer::default();
            for (object, parts) in group(parts_with(&meshes, &list, |m| m.object)) {
                let o = &objs[object];
                let attrs = object_attrs(o)?;
                let mut per_mat = Vec::new();
                for &i in &parts {
                    per_mat.push((mats.material_of(&meshes[i]), i));
                }
                let mut geoms: Vec<(usize, Geo)> = Vec::new();
                for (mat, ms) in group(per_mat) {
                    let refs: Vec<&Input> = ms.iter().map(|&i| &meshes[i]).collect();
                    let g = mesh_of(&refs, &mats.mats[mat]);
                    if !g.indices.is_empty() {
                        geoms.push((mat, g));
                    }
                }
                if geoms.is_empty() {
                    continue;
                }
                let name = child.name(o.base);
                if geoms.len() == 1 {
                    let (mat, g) = &geoms[0];
                    let prim = mesh_prim(&name, g, &mats.mats[*mat], &attrs.lines, 2);
                    // the attributes are the prim's last lines before its closing brace
                    note_lits(&mut lit_refs, body.len() + prim.len() - 1 - attrs.lines.len(), &attrs);
                    body.extend(prim);
                    continue;
                }
                // parts in different materials: an Xform holding the object's data, a Mesh per material
                body.push(format!("        def Xform {}", str_lit(&name)));
                body.push("        {".to_string());
                note_lits(&mut lit_refs, body.len(), &attrs);
                body.extend(attrs.lines.iter().map(|a| format!("            {a}")));
                let mut part = Namer::default();
                for (mat, g) in &geoms {
                    let pname = part.name(&mats.mats[*mat].name);
                    body.extend(mesh_prim(&pname, g, &mats.mats[*mat], &[], 3));
                }
                body.push("        }".to_string());
            }
            body.push("    }".to_string());
        }
    } else {
        let mats_of: Vec<usize> = meshes.iter().map(|m| mats.material_of(m)).collect();
        for (mat, list) in group(mats_of.iter().enumerate().map(|(i, &mat)| (mat, i))) {
            if combine {
                let refs: Vec<&Input> = list.iter().map(|&i| &meshes[i]).collect();
                let g = mesh_of(&refs, &mats.mats[mat]);
                if !g.indices.is_empty() {
                    let name = top.name(&mats.mats[mat].name);
                    body.extend(mesh_prim(&name, &g, &mats.mats[mat], &[], 1));
                }
                continue;
            }
            body.push(format!("    def Xform {}", str_lit(&top.name(&mats.mats[mat].name))));
            body.push("    {".to_string());
            let mut child = Namer::default();
            for (object, parts) in group(parts_with(&meshes, &list, |m| m.object)) {
                let refs: Vec<&Input> = parts.iter().map(|&i| &meshes[i]).collect();
                let g = mesh_of(&refs, &mats.mats[mat]);
                if !g.indices.is_empty() {
                    let name = child.name(objs[object].base);
                    let attrs = object_attrs(&objs[object])?;
                    let prim = mesh_prim(&name, &g, &mats.mats[mat], &attrs.lines, 2);
                    note_lits(&mut lit_refs, body.len() + prim.len() - 1 - attrs.lines.len(), &attrs);
                    body.extend(prim);
                }
            }
            body.push("    }".to_string());
        }
    }

    let mut lines: Vec<String> = Vec::new();
    lines.extend(["#usda 1.0", "(", "    defaultPrim = \"Model\""].iter().map(|s| s.to_string()));
    lines.push(format!("    doc = {}", str_lit(&format!("{title}, exported by Rodeo"))));
    lines.extend(["    metersPerUnit = 1", "    upAxis = \"Y\"", ")", "", "def Xform \"Model\" (", "    kind = \"assembly\"", ")", "{"].iter().map(|s| s.to_string()));
    let at = lines.len();
    for r in lit_refs.iter_mut() {
        r.0 += at;
    }
    lines.extend(body);
    lines.push("    def Scope \"Materials\"".to_string());
    lines.push("    {".to_string());
    for (i, m) in mats.mats.iter().enumerate() {
        if i > 0 {
            lines.push(String::new());
        }
        lines.extend(material_prim(m));
    }
    lines.extend(["    }", "}", ""].iter().map(|s| s.to_string()));

    // a number[] crosses as Nums, a list holding anything else as Arr
    let lit_lengths: Vec<usize> = match plan.get("litLengths") {
        Value::Nums(ns) => ns.iter().map(|&n| index(&Value::Num(n))).collect::<R<_>>()?,
        v => v.as_arr().unwrap_or(&[]).iter().map(index).collect::<R<_>>()?,
    };
    if lit_refs.iter().any(|&(_, k)| k as usize >= lit_lengths.len()) {
        return Err(to_typescript("a literal past the plan's list"));
    }
    let parts = join_parts(&lines, &lit_refs, &lit_lengths);
    let left_out = textures.iter().filter(|t| t.has_image && t.ext.is_none()).count();
    let files: Vec<Value> = mats.files.iter().map(|(path, t)| Value::Arr(vec![Value::Str(path.clone()), Value::Num(*t as f64)])).collect();
    let _ = combine;
    Ok(Value::Obj(vec![
        (Key::Static("parts"), Value::Arr(parts)),
        (Key::Static("files"), Value::Arr(files)),
        (Key::Static("leftOut"), Value::Num(left_out as f64)),
    ]))
}

/// The meshes of `list` (indices into `meshes`) with their keys, in order.
fn parts_with<K: Copy + Eq + Hash>(meshes: &[Input<'_>], list: &[usize], key: impl Fn(&Input<'_>) -> K) -> Vec<(K, usize)> {
    list.iter().map(|&i| (key(&meshes[i]), i)).collect()
}

/// joinParts (codecs' parts.ts): the lines as pieces of about 16 million UTF-16 units, each ended by a newline. A line in
/// `refs` (sorted by line) ends in a literal the TypeScript keeps, `lit_lengths` long: its piece is then a list of texts
/// and literal numbers, which usdScene joins with the literals put in.
fn join_parts(lines: &[String], refs: &[(usize, u32)], lit_lengths: &[usize]) -> Vec<Value> {
    let mut parts = Vec::new();
    let mut from = 0usize;
    let mut chars = 0usize;
    let mut next = 0usize;
    for i in 0..lines.len() {
        chars += js::utf16_len(&lines[i]) + 1;
        let mut k = next;
        while k < refs.len() && refs[k].0 == i {
            chars += lit_lengths[refs[k].1 as usize];
            k += 1;
        }
        let last = i == lines.len() - 1;
        if chars < PART_CHARS && !last {
            continue;
        }
        // the piece's lines from..=i, sized once (as join does), cut after each line that ends in a literal
        let bytes: usize = lines[from..=i].iter().map(|l| l.len() + 1).sum();
        let mut piece = String::with_capacity(bytes);
        let mut pieces: Vec<Value> = Vec::new();
        for (j, line) in lines.iter().enumerate().take(i + 1).skip(from) {
            piece.push_str(line);
            if next < refs.len() && refs[next].0 == j {
                pieces.push(Value::Str(std::mem::take(&mut piece)));
                pieces.push(Value::Num(refs[next].1 as f64));
                next += 1;
            }
            if !(last && j == i) {
                piece.push('\n');
            }
        }
        if pieces.is_empty() {
            parts.push(Value::Str(piece));
        } else {
            if !piece.is_empty() {
                pieces.push(Value::Str(piece));
            }
            parts.push(Value::Arr(pieces));
        }
        from = i + 1;
        chars = 0;
    }
    parts
}

fn object_in(v: &Value) -> R<ObjIn<'_>> {
    let exists = v.get("exists").as_bool().ok_or_else(|| to_typescript("exists"))?;
    let name = match v.get("name") {
        Value::Str(s) => Some(s.as_str()),
        Value::Null | Value::Undefined => None,
        _ => return Err(to_typescript("a name the plan does not carry")),
    };
    let mut records = Vec::new();
    for r in v.get("records").as_arr().unwrap_or(&[]) {
        let mut fields = Vec::new();
        for f in r.get("fields").as_arr().unwrap_or(&[]) {
            fields.push((text(f.get("base"))?, f.get("v")));
        }
        records.push((text(r.get("base"))?, fields));
    }
    Ok(ObjIn {
        exists,
        base: text(v.get("base"))?,
        name,
        type_name: text(v.get("type"))?,
        uuid: text(v.get("uuid"))?,
        class_name: text(v.get("class"))?,
        layer: text(v.get("layer"))?,
        records,
    })
}

fn texture_in(v: &Value) -> R<TexIn<'_>> {
    let ext = match v.get("ext") {
        Value::Str(s) => Some(s.as_str()),
        Value::Null | Value::Undefined => None,
        _ => return Err(to_typescript("an extension the plan does not carry")),
    };
    Ok(TexIn {
        base: text(v.get("base"))?,
        ext,
        has_image: v.get("hasImage").as_bool().ok_or_else(|| to_typescript("hasImage"))?,
        size: v.get("size").as_f64().unwrap_or(f64::NAN),
    })
}

fn mesh_in(v: &Value) -> R<Input<'_>> {
    let tri = match v.get("tri") {
        Value::F32s(t) => t.as_slice(),
        _ => return Err(to_typescript("triangles the plan does not carry as Float32Array")),
    };
    let uvs = match v.get("uvs") {
        Value::F32s(u) => Some(u.as_slice()),
        Value::Null | Value::Undefined => None,
        _ => return Err(to_typescript("uvs the plan does not carry as Float32Array")),
    };
    let tex = match v.get("texture").as_f64() {
        Some(n) if n >= 0.0 => Some(index(v.get("texture"))?),
        _ => None,
    };
    Ok(Input {
        layer: index(v.get("layer"))?,
        object: index(v.get("object"))?,
        tex,
        tri,
        uvs,
        color: text(v.get("color"))?,
        plain: text(v.get("plain"))?,
        opacity: v.get("opacity").as_f64().ok_or_else(|| to_typescript("opacity"))?,
        clamp_u: v.get("clampU").as_bool().unwrap_or(false),
        clamp_v: v.get("clampV").as_bool().unwrap_or(false),
    })
}

/// usdzPackage in write.ts: `files` stored (not compressed) in a zip, each file's data starting on a 64-byte boundary
/// (an extra field pads the header), as USDZ readers require.
pub fn usdz_package(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut parts: Vec<Vec<u8>> = Vec::new();
    let mut central: Vec<Vec<u8>> = Vec::new();
    let mut offset: usize = 0;
    for &(path, data) in files {
        let name = path.as_bytes();
        let head = 30 + name.len();
        let mut extra = (64 - ((offset + head) % 64)) % 64;
        // an extra field is at least its 4-byte header
        if extra > 0 && extra < 4 {
            extra += 64;
        }
        let crc = crc32(data);
        let mut local = vec![0u8; head + extra];
        put16(&mut local, 0, 0x4b50);
        put16(&mut local, 2, 0x0403);
        put16(&mut local, 4, 20);
        put16(&mut local, 6, 0x0800); // names in UTF-8
        put16(&mut local, 8, 0); // stored
        put32(&mut local, 14, crc);
        put32(&mut local, 18, data.len() as u32);
        put32(&mut local, 22, data.len() as u32);
        put16(&mut local, 26, name.len() as u16);
        put16(&mut local, 28, extra as u16);
        local[30..30 + name.len()].copy_from_slice(name);
        if extra > 0 {
            put16(&mut local, head, 0x1986); // padding, as Pixar's packager writes it
            put16(&mut local, head + 2, (extra - 4) as u16);
        }
        let mut entry = vec![0u8; 46 + name.len()];
        put16(&mut entry, 0, 0x4b50);
        put16(&mut entry, 2, 0x0201);
        put16(&mut entry, 4, 20);
        put16(&mut entry, 6, 20);
        put16(&mut entry, 8, 0x0800);
        put16(&mut entry, 10, 0);
        put32(&mut entry, 16, crc);
        put32(&mut entry, 20, data.len() as u32);
        put32(&mut entry, 24, data.len() as u32);
        put16(&mut entry, 28, name.len() as u16);
        put32(&mut entry, 42, offset as u32);
        entry[46..].copy_from_slice(name);
        offset += local.len() + data.len();
        parts.push(local);
        parts.push(data.to_vec());
        central.push(entry);
    }
    let size: usize = central.iter().map(|c| c.len()).sum();
    let mut end = vec![0u8; 22];
    put16(&mut end, 0, 0x4b50);
    put16(&mut end, 2, 0x0605);
    put16(&mut end, 8, files.len() as u16);
    put16(&mut end, 10, files.len() as u16);
    put32(&mut end, 12, size as u32);
    put32(&mut end, 16, offset as u32);
    let mut out = Vec::with_capacity(offset + size + 22);
    for p in parts.iter().chain(central.iter()).chain(std::iter::once(&end)) {
        out.extend_from_slice(p);
    }
    out
}

fn put16(b: &mut [u8], at: usize, v: u16) {
    b[at..at + 2].copy_from_slice(&v.to_le_bytes());
}

fn put32(b: &mut [u8], at: usize, v: u32) {
    b[at..at + 4].copy_from_slice(&v.to_le_bytes());
}
