//! supplement.ts in Rust: components that keep their ports in a ParameterData chunk, and relays, read into the same shape
//! as the rest, run over every definition after it is read.

use crate::archive::{child, children, index_order, item, js_number, Chunk, Item, Val};
use crate::definition::{access_of, path_of, sources_of, value_type, text, Definition, Extra, Modifiers, Port, PValue, Wire};
use crate::jsx::{eq, JStr};

/// A port read from a ParameterData chunk (portFrom; also used by definition.ts for objects that keep ports there).
pub fn port_from(p: &Chunk) -> Port {
    let access = js_number(item(p, "Access").map(|i| &i.value));
    let mapping = js_number(item(p, "Mapping").map(|i| &i.value));
    let mut values: Vec<PValue> = Vec::new();
    if let Some(pd) = child(p, "PersistentData") {
        for b in children(pd, "Branch") {
            let path = path_of(&text(b, "Path"));
            for it in children(b, "Item") {
                let Some(first) = it.items.first() else { continue };
                values.push(PValue { path: path.clone(), ty: value_type(&first.name, first.code), value: first.value.clone() });
            }
        }
    }
    Port {
        id: text(p, "InstanceGuid"),
        name: text(p, "Name"),
        nickname: text(p, "NickName"),
        access: access_of(access),
        sources: sources_of(p),
        values,
        modifiers: Modifiers { flatten: mapping == 1.0, graft: mapping == 2.0, reverse: false, simplify: mapping == 3.0, expression: None },
    }
}

/// The chunks sorted by index, stable (the same order as definition.ts's indexed).
fn indexed(mut chunks: Vec<&Chunk>) -> Vec<&Chunk> {
    chunks.sort_by(|a, b| index_order(a.index, b.index));
    chunks
}

/// Gives the "other" objects that have ports their ports (and the wires into them), or makes them relays. An "other"
/// object's expression is kept on it, as supplement.ts does.
pub fn supplement(def: &mut Definition) {
    let mut wires: Vec<Wire> = Vec::new();
    for obj in def.objects.iter_mut() {
        if obj.kind != "other" {
            continue;
        }
        // what the raw chunk gives: its Container's expression, its ParameterData ports, and whether it has a Source
        let info = match &obj.extra {
            Extra::Raw(o) => child(o, "Container").map(|c| {
                let expr: JStr = match item(c, "Expression").map(|i: &Item| &i.value) {
                    Some(Val::Str(s)) => s.clone(),
                    _ => JStr::new(),
                };
                let ports = child(c, "ParameterData").map(|pd| {
                    let ins: Vec<Port> = indexed(children(pd, "InputParam")).into_iter().map(port_from).collect();
                    let outs: Vec<Port> = indexed(children(pd, "OutputParam")).into_iter().map(port_from).collect();
                    (ins, outs)
                });
                let has_source = c.items.iter().any(|i| eq(&i.name, "Source"));
                (expr, ports, has_source)
            }),
            _ => None,
        };
        let Some((expr, ports, has_source)) = info else { continue };
        if !expr.is_empty() {
            obj.expression = Some(expr);
        }
        if let Some((ins, outs)) = ports {
            for p in &ins {
                for s in &p.sources {
                    wires.push(Wire { from: s.clone(), to: p.id.clone() });
                }
            }
            obj.inputs = ins;
            obj.outputs = outs;
            obj.kind = "component";
            obj.extra = Extra::None;
        } else if has_source {
            obj.kind = "relay";
            obj.inputs = Vec::new();
            obj.outputs = Vec::new();
            obj.extra = Extra::None;
        }
    }
    def.wires.extend(wires);
}
