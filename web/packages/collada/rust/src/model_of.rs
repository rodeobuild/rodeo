//! write.ts's colladaModelOf: the model with the drawing's textures its pieces show, each texture with a picture Collada
//! can carry listed once and the pieces' drawing texture indices turned into places in that list. A piece whose texture
//! has no such picture, or that has no uvs, goes untextured. The drawing's side (doc.resources(), its textures with an
//! image) comes in as a list of {index, name, image}, in the drawing's order. Keys stay where the spreads put them.

use std::collections::HashMap;

use rodeo_format::{js, Key, Obj, Value};

/// JavaScript's truthiness of a value.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Str16(u) => !u.is_empty(),
        _ => true,
    }
}

/// mimeOf: the media type of a picture Collada can carry, from its first bytes (None for another kind). A byte past
/// the end is undefined in JavaScript and equals nothing.
fn mime_of(b: &[u8]) -> Option<&'static str> {
    let at = |i: usize| b.get(i).copied().map(u16::from).unwrap_or(0x100);
    if at(0) == 0x89 && at(1) == 0x50 && at(2) == 0x4e && at(3) == 0x47 {
        return Some("image/png");
    }
    if at(0) == 0xff && at(1) == 0xd8 && at(2) == 0xff {
        return Some("image/jpeg");
    }
    if at(0) == 0x47 && at(1) == 0x49 && at(2) == 0x46 {
        return Some("image/gif");
    }
    if at(0) == 0x42 && at(1) == 0x4d {
        return Some("image/bmp");
    }
    if at(0) == 0x52 && at(1) == 0x49 && at(2) == 0x46 && at(3) == 0x46 && at(8) == 0x57 && at(9) == 0x45 {
        return Some("image/webp");
    }
    None
}

/// What colladaModelOf keeps while it walks: the drawing's pictures by index, the textures listed so far, and the place
/// each drawing texture index was given (None: it has no picture Collada carries).
struct Places<'a> {
    images: HashMap<u64, &'a Value>,
    textures: Vec<Value>,
    at: HashMap<u64, Option<f64>>,
}

impl Places<'_> {
    /// placeOf: the place of a drawing texture index in the textures list, listing it the first time.
    fn place_of(&mut self, index: &Value) -> Option<f64> {
        // the Map's keys are the resources' numbers: anything else finds no picture
        let Value::Num(n) = index else { return None };
        let key = js::map_key(*n);
        if let Some(k) = self.at.get(&key) {
            return *k;
        }
        let place = match self.images.get(&key) {
            Some(r) => {
                let image = r.get("image");
                match image.as_bytes().and_then(mime_of) {
                    Some(mime) => {
                        self.textures.push(Obj::new().set("name", r.get("name").clone()).set("image", image.clone()).set("mime", mime).into());
                        Some((self.textures.len() - 1) as f64)
                    }
                    None => None,
                }
            }
            None => None,
        };
        self.at.insert(key, place);
        place
    }

    /// pieces: each piece that names a texture given its place (or made plain), the rest as they are.
    fn pieces(&mut self, list: Value) -> Value {
        let Value::Arr(list) = list else { panic!("pieces is not a list") };
        Value::Arr(
            list.into_iter()
                .map(|p| {
                    let Value::Obj(kv) = p else { return p };
                    let texture = kv.iter().find(|(k, _)| k.as_str() == "texture").map(|(_, v)| v);
                    if matches!(texture, None | Some(Value::Undefined)) {
                        return Value::Obj(kv);
                    }
                    let mut texture = Value::Undefined;
                    let mut uvs = Value::Undefined;
                    let mut plain: Vec<(Key, Value)> = Vec::with_capacity(kv.len() + 1);
                    for (k, v) in kv {
                        match k.as_str() {
                            "texture" => texture = v,
                            "uvs" => uvs = v,
                            _ => plain.push((k, v)),
                        }
                    }
                    let k = self.place_of(&texture);
                    match k {
                        Some(k) if truthy(&uvs) => {
                            plain.push(("texture".into(), Value::Num(k)));
                            plain.push(("uvs".into(), uvs));
                        }
                        _ => {}
                    }
                    Value::Obj(plain)
                })
                .collect(),
        )
    }

    /// objects: each object with its pieces' textures placed.
    fn objects(&mut self, list: Value) -> Value {
        let Value::Arr(list) = list else { panic!("objects is not a list") };
        Value::Arr(list.into_iter().map(|o| self.with_list(o, "pieces", Self::pieces)).collect())
    }

    /// `{ ...o, [key]: f(o[key]) }`: the value at `key` (Undefined when it has none) through `f`, set in its place.
    fn with_list(&mut self, o: Value, key: &'static str, f: fn(&mut Self, Value) -> Value) -> Value {
        let Value::Obj(kv) = o else { panic!("not an object") };
        let mut o = Obj(kv);
        let inner = o.get_mut(key).map(Value::take).unwrap_or(Value::Undefined);
        let done = f(self, inner);
        o.put(key, done);
        o.into()
    }
}

/// colladaModelOf(model, doc), with doc's textures that hold an image given as `images` ({index, name, image}, in
/// doc.resources() order; a later one with the same index is the one found, as a Map built from them finds it).
pub fn collada_model_of(model: Value, images: &Value) -> Value {
    let mut by_index: HashMap<u64, &Value> = HashMap::new();
    for r in images.as_arr().unwrap_or(&[]) {
        if let Value::Num(n) = r.get("index") {
            by_index.insert(js::map_key(*n), r);
        }
    }
    let mut places = Places { images: by_index, textures: Vec::new(), at: HashMap::new() };
    let Value::Obj(kv) = model else { panic!("the model is not an object") };
    let mut out = Obj(kv);
    let layers = out.get_mut("layers").map(Value::take).unwrap_or(Value::Undefined);
    let Value::Arr(layers) = layers else { panic!("layers is not a list") };
    let layers: Vec<Value> = layers.into_iter().map(|l| places.with_list(l, "objects", Places::objects)).collect();
    out.put("layers", Value::Arr(layers));
    if out.get("symbols").is_some_and(truthy) {
        let symbols = out.get_mut("symbols").map(Value::take).unwrap_or(Value::Undefined);
        let Value::Arr(symbols) = symbols else { panic!("symbols is not a list") };
        let symbols: Vec<Value> = symbols.into_iter().map(|s| places.with_list(s, "objects", Places::objects)).collect();
        out.put("symbols", Value::Arr(symbols));
    }
    if !places.textures.is_empty() {
        out.put("textures", Value::Arr(places.textures));
    }
    out.into()
}

/// Operation 6: colladaModelOf and the writer in one call, from {model, images, now, version}: the document
/// exportColladaParts(colladaModelOf(model, doc), now, version) joins to, with the remapped model never crossing.
pub fn write_drawing(input: Value) -> Result<Value, String> {
    let Value::Obj(kv) = input else { return Err("no input".to_string()) };
    let mut input = Obj(kv);
    let model = input.get_mut("model").map(Value::take).unwrap_or(Value::Undefined);
    let images = input.get_mut("images").map(Value::take).unwrap_or(Value::Undefined);
    let model = collada_model_of(model, &images);
    let Value::Obj(kv) = model else { unreachable!() };
    let mut model = Obj(kv);
    let mut take = |k: &str| model.get_mut(k).map(Value::take).unwrap_or(Value::Undefined);
    let or_null = |v: Value| if matches!(v, Value::Undefined | Value::Null) { Value::Null } else { v };
    let write = Obj::new()
        .set("layers", take("layers"))
        .set("symbols", or_null(take("symbols")))
        .set("textures", or_null(take("textures")))
        .set("now", input.get("now").cloned().unwrap_or(Value::Undefined))
        .set("version", input.get("version").cloned().unwrap_or(Value::Undefined));
    crate::write::write_collada(&write.into())
}
