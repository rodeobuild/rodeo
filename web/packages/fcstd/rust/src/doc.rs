//! ../src/document.ts's documentOf in Rust, step for step: the ZIP's Document.xml read as the objects FreeCAD lists, and
//! GuiDocument.xml as the views (each object's visibility and colours, the colour lists and materials decoded). A name
//! repeated keeps its first place and its last value, as a JavaScript Map does. Anything the TypeScript would refuse (no
//! ZIP, no Document.xml, a Document.xml that does not parse, a schema other than 2 to 4) and a member that cannot be read
//! are handed to the TypeScript, which gives the refusal and its reason. A GuiDocument.xml that is missing or does not
//! parse is no views, as the TypeScript has it.

use rodeo_codecs::unzip::{unzip, Zip};
use rodeo_codecs::xml::{attr, child, children_named, parse_xml, XmlNode};
use rodeo_format::{js, wasm::to_typescript, Obj, Value};
use std::collections::HashMap;

type R<T> = Result<T, String>;

fn handed<T>() -> R<T> {
    Err(to_typescript("a FreeCAD document the module does not read as the TypeScript does"))
}

/// The children of `node` named `name`, in order (none when there is no node).
fn kids<'a>(node: Option<&'a XmlNode>, name: &str) -> Vec<&'a XmlNode> {
    match node {
        Some(n) => children_named(n, name),
        None => Vec::new(),
    }
}

/// A file of the archive by name: the last entry of that name, as the TypeScript's Map keeps it. None when there is none.
fn member(zip: &Zip, name: &str) -> Option<R<Vec<u8>>> {
    let names = zip.names();
    let i = names.iter().rposition(|n| *n == name)?;
    Some(zip.read_at(i))
}

/// A file's bytes for a decode: none when the file is absent, handed on when it cannot be read.
fn bytes_of(zip: &Zip, name: &str) -> R<Option<Vec<u8>>> {
    match member(zip, name) {
        None => Ok(None),
        Some(Ok(b)) => Ok(Some(b)),
        Some(Err(_)) => handed(),
    }
}

#[derive(Clone, Copy)]
struct Rgb {
    r: f64,
    g: f64,
    b: f64,
}

#[derive(Clone, Copy)]
struct Material {
    word: u32,
    colour: Rgb,
    transparency: f64,
}

/// One object of Document.xml (the TypeScript's Obj).
struct ObjOut {
    name: String,
    ty: String,
    label: String,
    shape: Option<String>,
    group: Vec<String>,
    ifc: Option<String>,
    linked: Option<String>,
    place: Option<Vec<f64>>,
}

/// One object's view in GuiDocument.xml (the TypeScript's View, with its colour lists and materials decoded).
struct ViewOut {
    name: String,
    visible: bool,
    colour: Option<f64>,
    transparency: Option<f64>,
    diffuse: Option<Vec<Rgb>>,
    appearance: Option<Vec<Material>>,
}

/// The document's { schema, objects, views } as the TypeScript's documentOf reads them.
pub fn document(bytes: &[u8]) -> R<Value> {
    let zip = match unzip(bytes) {
        Ok(z) => z,
        Err(_) => return handed(),
    };
    let text = match member(&zip, "Document.xml") {
        Some(Ok(b)) => js::decode_utf8(&b),
        _ => return handed(),
    };
    let doc = match parse_xml(&text) {
        Ok(d) => d,
        Err(_) => return handed(),
    };
    let schema = attr(&doc, "SchemaVersion").unwrap_or("");
    if !matches!(schema, "2" | "3" | "4") {
        return handed();
    }
    let objects = objects_of(&doc);
    let views = match views_of(&zip)? {
        Some(list) => Value::Arr(list.iter().map(view_value).collect()),
        None => Value::Null,
    };
    let out: Value = Obj::new()
        .set("schema", schema.to_string())
        .set("objects", Value::Arr(objects.iter().map(object_value).collect()))
        .set("views", views)
        .into();
    Ok(out)
}

/// Every object of Document.xml in document order: its type from the Objects list, its Label, shape, groups, IFC type,
/// link and placement. A name repeated keeps its first place and its last value.
fn objects_of(doc: &XmlNode) -> Vec<ObjOut> {
    let mut types: HashMap<&str, &str> = HashMap::new();
    for o in kids(child(doc, "Objects"), "Object") {
        if let Some(name) = attr(o, "name") {
            if !name.is_empty() {
                types.insert(name, attr(o, "type").unwrap_or(""));
            }
        }
    }
    let mut out: Vec<ObjOut> = Vec::new();
    let mut at: HashMap<&str, usize> = HashMap::new();
    for o in kids(child(doc, "ObjectData"), "Object") {
        let name = match attr(o, "name") {
            Some(n) if !n.is_empty() => n,
            _ => continue,
        };
        let props = props_of(o);
        let link = props.get("LinkedObject").copied().and_then(|p| child(p, "XLink"));
        let linked = match link {
            Some(l) if attr(l, "file").map_or(true, |f| f.is_empty()) => attr(l, "name").filter(|n| !n.is_empty()),
            _ => None,
        };
        let shape = props.get("Shape").copied().and_then(|s| child(s, "Part")).and_then(|p| attr(p, "file"));
        let item = ObjOut {
            name: name.to_string(),
            ty: types.get(name).copied().unwrap_or("").to_string(),
            label: string_of(props.get("Label").copied()).unwrap_or(name).to_string(),
            shape: shape.map(String::from),
            group: links_of(props.get("Group").copied()),
            ifc: props.get("IfcType").copied().and_then(enum_of),
            linked: linked.map(String::from),
            place: placement_of(props.get("Placement").copied()),
        };
        let found = at.get(name).copied();
        match found {
            Some(i) => out[i] = item,
            None => {
                at.insert(name, out.len());
                out.push(item);
            }
        }
    }
    out
}

/// An object's properties by name (its Properties' Property entries; a name repeated keeps its last value).
fn props_of(o: &XmlNode) -> HashMap<&str, &XmlNode> {
    let mut out = HashMap::new();
    for p in kids(child(o, "Properties"), "Property") {
        if let Some(name) = attr(p, "name") {
            if !name.is_empty() {
                out.insert(name, p);
            }
        }
    }
    out
}

/// A string property's text, or None.
fn string_of<'a>(p: Option<&'a XmlNode>) -> Option<&'a str> {
    p.and_then(|p| child(p, "String")).and_then(|s| attr(s, "value"))
}

/// The objects a link list property names, in order (empty ones left out).
fn links_of(p: Option<&XmlNode>) -> Vec<String> {
    let mut out = Vec::new();
    for l in kids(p.and_then(|p| child(p, "LinkList")), "Link") {
        let v = attr(l, "value").unwrap_or("");
        if !v.is_empty() {
            out.push(v.to_string());
        }
    }
    out
}

/// An enumeration property's text: its index into CustomEnumList, or None.
fn enum_of(p: &XmlNode) -> Option<String> {
    let index = child(p, "Integer").and_then(|i| attr(i, "value")).map_or(f64::NAN, js::to_number);
    let list: Vec<&str> = kids(child(p, "CustomEnumList"), "Enum").into_iter().map(|e| attr(e, "value").unwrap_or("")).collect();
    if index.fract() == 0.0 && index >= 0.0 && index < list.len() as f64 {
        let item = list[index as usize];
        if !item.is_empty() {
            return Some(item.to_string());
        }
    }
    None
}

/// A PropertyPlacement as a row-major 3 by 4 matrix (the rotation of its quaternion Q0..Q3, x y z w, and its position
/// Px..Pz), or None when it is the identity.
fn placement_of(p: Option<&XmlNode>) -> Option<Vec<f64>> {
    let pl = child(p?, "PropertyPlacement")?;
    let n = |k: &str| attr(pl, k).map_or(0.0, js::to_number);
    let (x, y, z, w) = (n("Q0"), n("Q1"), n("Q2"), n("Q3"));
    let (px, py, pz) = (n("Px"), n("Py"), n("Pz"));
    let m = vec![
        1.0 - 2.0 * (y * y + z * z),
        2.0 * (x * y - z * w),
        2.0 * (x * z + y * w),
        px,
        2.0 * (x * y + z * w),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z - x * w),
        py,
        2.0 * (x * z - y * w),
        2.0 * (y * z + x * w),
        1.0 - 2.0 * (x * x + y * y),
        pz,
    ];
    let identity = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    if m.iter().zip(identity.iter()).all(|(v, i)| (v - i).abs() < 1e-12) {
        None
    } else {
        Some(m)
    }
}

/// Each object's view in GuiDocument.xml, by name; None when the document has no readable GuiDocument.xml.
fn views_of(zip: &Zip) -> R<Option<Vec<ViewOut>>> {
    let bytes = match member(zip, "GuiDocument.xml") {
        Some(Ok(b)) => b,
        _ => return Ok(None),
    };
    let gui = match parse_xml(&js::decode_utf8(&bytes)) {
        Ok(g) => g,
        Err(_) => return Ok(None),
    };
    let mut out: Vec<ViewOut> = Vec::new();
    let mut at: HashMap<&str, usize> = HashMap::new();
    for vp in kids(child(&gui, "ViewProviderData"), "ViewProvider") {
        let name = match attr(vp, "name") {
            Some(n) if !n.is_empty() => n,
            _ => continue,
        };
        let props = props_of(vp);
        let diffuse_name = props.get("DiffuseColor").copied().and_then(|d| child(d, "ColorList")).and_then(|c| attr(c, "file"));
        let appearance_name = props.get("ShapeAppearance").copied().and_then(|a| child(a, "MaterialList")).and_then(|m| attr(m, "file"));
        let item = ViewOut {
            name: name.to_string(),
            visible: props.get("Visibility").copied().and_then(|v| child(v, "Bool")).and_then(|b| attr(b, "value")) == Some("true"),
            colour: props
                .get("ShapeColor")
                .copied()
                .map(|c| child(c, "PropertyColor").and_then(|p| attr(p, "value")).map_or(f64::NAN, js::to_number)),
            transparency: props
                .get("Transparency")
                .copied()
                .map(|t| child(t, "Integer").and_then(|i| attr(i, "value")).map_or(f64::NAN, js::to_number)),
            diffuse: match diffuse_name {
                Some(n) => Some(diffuse_of(zip, n)?),
                None => None,
            },
            appearance: match appearance_name {
                Some(n) => Some(materials_of(zip, n)?),
                None => None,
            },
        };
        let found = at.get(name).copied();
        match found {
            Some(i) => out[i] = item,
            None => {
                at.insert(name, out.len());
                out.push(item);
            }
        }
    }
    Ok(Some(out))
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn f32_at(b: &[u8], at: usize) -> f32 {
    f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

/// A FreeCAD colour word (0xRRGGBBAA) as RGB in 0..1.
fn rgb_of(word: u32) -> Rgb {
    Rgb {
        r: ((word >> 24) & 255) as f64 / 255.0,
        g: ((word >> 16) & 255) as f64 / 255.0,
        b: ((word >> 8) & 255) as f64 / 255.0,
    }
}

/// A ColorList member's colours, one per face: a u32 count, then that many colour words. Empty when malformed or absent.
fn diffuse_of(zip: &Zip, name: &str) -> R<Vec<Rgb>> {
    let bytes = match bytes_of(zip, name)? {
        Some(b) => b,
        None => return Ok(Vec::new()),
    };
    if bytes.len() < 4 {
        return Ok(Vec::new());
    }
    let n = u32_at(&bytes, 0) as u64;
    if (bytes.len() as u64) < 4 + 4 * n {
        return Ok(Vec::new());
    }
    Ok((0..n as usize).map(|i| rgb_of(u32_at(&bytes, 4 + 4 * i))).collect())
}

/// A MaterialList member (FreeCAD 1.0's ShapeAppearance): a u32 count, then per material 24 bytes, the diffuse colour
/// word at 4 and the transparency (f32, clamped to 0..1) at 20. Empty when malformed or absent.
fn materials_of(zip: &Zip, name: &str) -> R<Vec<Material>> {
    let bytes = match bytes_of(zip, name)? {
        Some(b) => b,
        None => return Ok(Vec::new()),
    };
    if bytes.len() < 4 {
        return Ok(Vec::new());
    }
    let n = u32_at(&bytes, 0) as u64;
    if (bytes.len() as u64) < 4 + 24 * n {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for i in 0..n as usize {
        let at = 4 + 24 * i;
        let word = u32_at(&bytes, at + 4);
        let t = f32_at(&bytes, at + 20) as f64;
        let transparency = if t.is_finite() { js::max(0.0, js::min(1.0, t)) } else { 0.0 };
        out.push(Material { word, colour: rgb_of(word), transparency });
    }
    Ok(out)
}

fn opt_str(s: &Option<String>) -> Value {
    match s {
        Some(x) => Value::Str(x.clone()),
        None => Value::Null,
    }
}

fn opt_num(x: Option<f64>) -> Value {
    match x {
        Some(n) => Value::Num(n),
        None => Value::Null,
    }
}

fn object_value(o: &ObjOut) -> Value {
    Obj::new()
        .set("name", o.name.clone())
        .set("type", o.ty.clone())
        .set("label", o.label.clone())
        .set("shape", opt_str(&o.shape))
        .set("group", Value::Arr(o.group.iter().map(|g| Value::Str(g.clone())).collect()))
        .set("ifcType", opt_str(&o.ifc))
        .set("linked", opt_str(&o.linked))
        .set(
            "place",
            match &o.place {
                Some(p) => Value::Nums(p.clone()),
                None => Value::Null,
            },
        )
        .into()
}

fn rgb_value(c: Rgb) -> Value {
    Obj::new().set("r", Value::Num(c.r)).set("g", Value::Num(c.g)).set("b", Value::Num(c.b)).into()
}

fn material_value(m: &Material) -> Value {
    Obj::new()
        .set("word", Value::Num(m.word as f64))
        .set("colour", rgb_value(m.colour))
        .set("transparency", Value::Num(m.transparency))
        .into()
}

fn view_value(v: &ViewOut) -> Value {
    Obj::new()
        .set("name", v.name.clone())
        .set("visible", Value::Bool(v.visible))
        .set("shapeColour", opt_num(v.colour))
        .set("transparency", opt_num(v.transparency))
        .set(
            "diffuse",
            match &v.diffuse {
                Some(list) => Value::Arr(list.iter().map(|c| rgb_value(*c)).collect()),
                None => Value::Null,
            },
        )
        .set(
            "appearance",
            match &v.appearance {
                Some(list) => Value::Arr(list.iter().map(material_value).collect()),
                None => Value::Null,
            },
        )
        .into()
}
