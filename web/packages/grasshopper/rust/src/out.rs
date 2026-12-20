//! What the reader gives back, as the Values of the TypeScript's plain objects: each object's keys in the order
//! definition.ts sets them, a missing key left out, an undefined one (a colour swatch's colour) set to undefined.

use crate::archive::{Chunk, Item, Val};
use crate::definition::{Argb, Definition, Extra, Group, Library, Object, Port, PValue, Wire};
use crate::jsx::to_value;
use rodeo_format::{Obj, Value};

fn opt_num(n: Option<f64>) -> Value {
    match n {
        Some(n) => Value::Num(n),
        None => Value::Null,
    }
}

/// A number that may be missing, as undefined (the key is still set).
fn undef_num(n: Option<f64>) -> Value {
    match n {
        Some(n) => Value::Num(n),
        None => Value::Undefined,
    }
}

fn strs(v: &[Vec<u16>]) -> Value {
    Value::Arr(v.iter().map(|s| to_value(s)).collect())
}

/// An item's value, as the TypeScript gives it.
pub fn val(v: &Val) -> Value {
    match v {
        Val::Bool(b) => Value::Bool(*b),
        Val::Num(n) => Value::Num(*n),
        Val::Str(s) => to_value(s),
        Val::Bytes(b) => Value::Bytes(b.clone()),
        Val::Rec(kv) => {
            let mut o = Obj::new();
            for (k, n) in kv {
                o = o.set(k, *n);
            }
            o.into()
        }
    }
}

fn item(i: &Item) -> Value {
    Obj::new().set("name", to_value(&i.name)).set("index", opt_num(i.index)).set("code", i.code).set("value", val(&i.value)).into()
}

/// A raw archive chunk, as archive.ts's GhChunk.
pub fn chunk(c: &Chunk) -> Value {
    Obj::new()
        .set("name", to_value(&c.name))
        .set("index", opt_num(c.index))
        .set("items", Value::Arr(c.items.iter().map(item).collect()))
        .set("chunks", Value::Arr(c.chunks.iter().map(chunk).collect()))
        .into()
}

fn argb(a: &Argb) -> Value {
    Obj::new().set("A", a.a).set("R", undef_num(a.r)).set("G", undef_num(a.g)).set("B", undef_num(a.b)).into()
}

fn pvalue(p: &PValue) -> Value {
    Obj::new().set("path", Value::Nums(p.path.clone())).set("type", to_value(&p.ty)).set("value", val(&p.value)).into()
}

fn port(p: &Port) -> Value {
    let m = &p.modifiers;
    Obj::new()
        .set("id", to_value(&p.id))
        .set("name", to_value(&p.name))
        .set("nickname", to_value(&p.nickname))
        .set("access", p.access)
        .set("sources", strs(&p.sources))
        .set("values", Value::Arr(p.values.iter().map(pvalue).collect()))
        .set(
            "modifiers",
            Obj::new()
                .set("flatten", m.flatten)
                .set("graft", m.graft)
                .set("reverse", m.reverse)
                .set("simplify", m.simplify)
                .set("expression", match &m.expression {
                    Some(e) => to_value(e),
                    None => Value::Null,
                }),
        )
        .into()
}

fn object(o: &Object) -> Value {
    let at = match o.at {
        Some((x, y)) => Obj::new().set("x", x).set("y", y).into(),
        None => Value::Null,
    };
    let mut obj = Obj::new()
        .set("id", to_value(&o.id))
        .set("typeId", to_value(&o.type_id))
        .set("typeName", to_value(&o.type_name))
        .set("nickname", to_value(&o.nickname))
        .set("kind", o.kind)
        .set("at", at)
        .set("inputs", Value::Arr(o.inputs.iter().map(port).collect()))
        .set("outputs", Value::Arr(o.outputs.iter().map(port).collect()))
        .set("enabled", o.enabled)
        .set("preview", o.preview);
    match &o.extra {
        Extra::None => {}
        Extra::Slider { min, max, value, digits, integer } => {
            obj = obj.set(
                "slider",
                Obj::new().set("min", *min).set("max", *max).set("value", *value).set("digits", *digits).set("integer", *integer),
            );
        }
        Extra::Text(t) => obj = obj.set("text", to_value(t)),
        Extra::Toggle(b) => obj = obj.set("toggle", *b),
        Extra::Choices(cs) => {
            let list = cs
                .iter()
                .map(|c| Obj::new().set("name", to_value(&c.name)).set("expression", to_value(&c.expression)).set("selected", c.selected).into())
                .collect();
            obj = obj.set("choices", Value::Arr(list));
        }
        Extra::Colour(c) => {
            obj = obj.set(
                "colour",
                match c {
                    Some(a) => argb(a),
                    None => Value::Undefined,
                },
            )
        }
        Extra::Script { language, code } => obj = obj.set("script", Obj::new().set("language", *language).set("code", to_value(code))),
        Extra::Cluster(d) => obj = obj.set("cluster", definition(d)),
        Extra::Raw(c) => obj = obj.set("raw", chunk(c)),
    }
    if let Some(e) = &o.expression {
        obj = obj.set("expression", to_value(e));
    }
    obj.into()
}

fn wire(w: &Wire) -> Value {
    Obj::new().set("from", to_value(&w.from)).set("to", to_value(&w.to)).into()
}

fn group(g: &Group) -> Value {
    Obj::new()
        .set("id", to_value(&g.id))
        .set("name", to_value(&g.name))
        .set("nickname", to_value(&g.nickname))
        .set(
            "colour",
            match &g.colour {
                Some(a) => argb(a),
                None => Value::Null,
            },
        )
        .set("members", strs(&g.members))
        .into()
}

fn library(l: &Library) -> Value {
    Obj::new()
        .set("name", to_value(&l.name))
        .set("id", to_value(&l.id))
        .set("version", to_value(&l.version))
        .set("author", to_value(&l.author))
        .into()
}

/// A definition's graph, as GhDefinition.
pub fn definition(d: &Definition) -> Value {
    Obj::new()
        .set("name", to_value(&d.name))
        .set(
            "pluginVersion",
            match &d.plugin_version {
                Some(v) => Value::Str(v.clone()),
                None => Value::Null,
            },
        )
        .set("objects", Value::Arr(d.objects.iter().map(object).collect()))
        .set("wires", Value::Arr(d.wires.iter().map(wire).collect()))
        .set("groups", Value::Arr(d.groups.iter().map(group).collect()))
        .set("libraries", Value::Arr(d.libraries.iter().map(library).collect()))
        .into()
}
