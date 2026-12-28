//! fbxLegacy.ts: an FBX file before 6000 (no Objects or Connections: models at the top, naming their children, their
//! transforms the defaults of channels) as the FBX 6 shape the scene reader knows.

use crate::records::{number_of, string_of, Node, Prop};
use rodeo_format::js;
use std::collections::HashMap;

fn pick<'n>(list: &'n [Node], name: &str) -> Option<&'n Node> {
    list.iter().find(|n| n.name == name)
}

fn record(name: &str, props: Vec<Prop>, children: Vec<Node>) -> Node {
    Node { name: name.to_string(), props, children }
}

fn text(s: &str) -> Prop {
    Prop::Str(s.to_string())
}

/// The record's first property, where it is a text.
fn first_text(n: &Node) -> Option<&str> {
    match n.props.first() {
        Some(Prop::Str(s)) => Some(s),
        _ => None,
    }
}

fn channel<'n>(n: &'n Node, name: &str) -> Option<&'n Node> {
    n.children.iter().find(|c| c.name == "Channel" && first_text(c) == Some(name))
}

/// A Channel "Transform" record's defaults as the three Lcl properties, the ones it gives.
fn transform_of(transform: Option<&Node>) -> Vec<Node> {
    let mut out = Vec::new();
    for (letter, name, rest) in [("T", "Lcl Translation", 0.0), ("R", "Lcl Rotation", 0.0), ("S", "Lcl Scaling", 1.0)] {
        let Some(c) = transform.and_then(|t| channel(t, letter)) else { continue };
        let mut props = vec![text(name), text(name), text("A")];
        for axis in ["X", "Y", "Z"] {
            let v = channel(c, axis).and_then(|a| pick(&a.children, "Default")).and_then(|d| d.props.first());
            props.push(Prop::Num(match v {
                Some(p @ (Prop::Num(_) | Prop::Long(_) | Prop::BigText(_))) => number_of(Some(p)),
                _ => rest,
            }));
        }
        out.push(record("Property", props, Vec::new()));
    }
    out
}

/// The top records of a file before 6000 as FBX 6's Objects and Connections, or None for any other file.
pub(crate) fn legacy_scene(top: &[Node]) -> Option<Vec<Node>> {
    if pick(top, "Objects").is_some() {
        return None;
    }
    let models: Vec<&Node> = top.iter().filter(|n| n.name == "Model" && first_text(n).is_some()).collect();
    if !models.iter().any(|m| pick(&m.children, "Vertices").is_some()) {
        return None;
    }
    let takes: &[Node] = pick(top, "Takes").map_or(&[], |t| &t.children);
    let current = pick(takes, "Current").and_then(first_text);
    let all: Vec<&Node> = takes.iter().filter(|t| t.name == "Take").collect();
    let take = all.iter().find(|t| current.is_some() && first_text(t) == current).or_else(|| all.first());
    let mut taken: HashMap<String, &Node> = HashMap::new();
    for m in take.map_or(&[][..], |t| &t.children[..]) {
        if m.name == "Model" {
            taken.insert(string_of(m.props.first()), m);
        }
    }

    let mut objects = Vec::new();
    let mut connections = Vec::new();
    let connect = |child: String, parent: &str| record("Connect", vec![text("OO"), Prop::Str(child), text(parent)], Vec::new());
    for m in models {
        let name = string_of(m.props.first());
        let own = channel(m, "Transform").or_else(|| taken.get(&name).and_then(|t| channel(t, "Transform")));
        let mut children: Vec<Node> = m.children.iter().filter(|c| c.name != "Material").cloned().collect();
        let mut properties = transform_of(own);
        // a light says so in its Type, with its properties as records of the model
        let light = pick(&m.children, "Type").and_then(first_text) == Some("Light");
        if light {
            // and aims along its -Z: the turn FBX 6 writes as the light's PostRotation (the same 3ds Max scene both ways)
            properties.push(record("Property", vec![text("PostRotation"), text("Vector3D"), text("A"), Prop::Num(-90.0), Prop::Num(0.0), Prop::Num(0.0)], Vec::new()));
            for key in ["LightType", "CastLight", "Color", "Intensity", "ConeAngle"] {
                if let Some(given) = pick(&m.children, key) {
                    let mut props = vec![text(key), text(key), text("A")];
                    props.extend(given.props.iter().cloned());
                    properties.push(record("Property", props, Vec::new()));
                }
            }
        }
        children.push(record("Properties60", Vec::new(), properties));
        if let Some(each) = pick(&m.children, "Materials") {
            let assignation = pick(&m.children, "MaterialAssignation").and_then(|a| a.props.first()).cloned().unwrap_or_else(|| text("AllSame"));
            children.push(record(
                "LayerElementMaterial",
                Vec::new(),
                vec![record("MappingInformationType", vec![assignation], Vec::new()), record("Materials", each.props.clone(), Vec::new())],
            ));
        }
        let props = if light { vec![text(&name), text("Light")] } else { m.props.clone() };
        objects.push(record("Model", props, children));
        for (k, mat) in m.children.iter().filter(|c| c.name == "Material").enumerate() {
            let id = format!("Material {k} of {name}");
            let mut values = Vec::new();
            for (from, to, kind) in [("Diffuse", "DiffuseColor", "Color"), ("Alpha", "Opacity", "double")] {
                if let Some(v) = pick(&mat.children, from) {
                    let mut props = vec![text(to), text(kind), text("A")];
                    props.extend(v.props.iter().cloned());
                    values.push(record("Property", props, Vec::new()));
                }
            }
            objects.push(record("Material", vec![text(&id)], vec![record("Properties60", Vec::new(), values)]));
            connections.push(connect(id, &name));
        }
        for child in pick(&m.children, "Children").map_or(&[][..], |c| &c.props[..]) {
            connections.push(connect(string_of(Some(child)), &name));
        }
    }
    Some(vec![record("Objects", Vec::new(), objects), record("Connections", Vec::new(), connections)])
}
