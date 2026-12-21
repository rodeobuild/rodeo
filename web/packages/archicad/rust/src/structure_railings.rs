//! structure.ts's railings (../../src/structure.ts: attachmentOf, segmentsInOrder, vertexOf, componentSegments, readRailing,
//! the height helpers, withRailingNodePoints and placeAttachedNodes), step for step, on structure.rs's framework and
//! structure_stairs.rs's helpers. A structure is a Value, as the TypeScript has it (see structure_stairs.rs).

use crate::objects::{byte, f64 as f64_at, g, guid_at, guid_text, hex_of, u32, utf16_at, Guid};
use crate::structure::{
    class_name, element_start, finite, frame_of, header_at, links_of, linked, linked_first, p3_value, pt3, text_or_null, ByGuid, Problems, P2, P3,
    CLASS_ATTACHED_VERTEX, CLASS_BALUSTER, CLASS_BALUSTER_SET, CLASS_BETWEEN_VERTEX, CLASS_HANDRAIL, CLASS_HANDRAIL_CONNECTION, CLASS_HANDRAIL_END,
    CLASS_INNER_POST, CLASS_PLAIN_RAIL_END, CLASS_RAIL, CLASS_RAILING_FINISH, CLASS_RAILING_NODE, CLASS_RAILING_PANEL, CLASS_RAILING_PATTERN,
    CLASS_RAILING_POST, CLASS_RAILING_SEGMENT, CLASS_RAILING_VERTEX, CLASS_TOPRAIL, CLASS_TOPRAIL_CONNECTION, CLASS_TOPRAIL_END, R,
};
use crate::structure_stairs::{num, of_class, parts_of, placement_after, spread_with, truthy};
use crate::text_value;
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet, VecDeque};

pub const LINK_RAILING_FIRST_NODE: Guid = g("b0fb595d45539a489ad7b71c79ffa1da");
pub const LINK_RAILING_NODES: Guid = g("00b2cffacf79a7419b7a77fc2893d38c");
pub const LINK_NODE_VERTEX: Guid = g("4df31ce06121d048aa231bfe35c6b3ed");
/// The kind of host an attached railing vertex names for a slab's edge.
const SLAB_EDGE_HOST: Guid = g("bc0b2250a47b154cbb2f7d96de1493bd");
/// The kind of host an attached railing vertex names for a wall.
const WALL_HOST: Guid = g("9b07439a71f6834a9a3935952dd55ecb");
/// The link from an attached railing vertex to its host element.
const HOST_LINK: Guid = g("a42f639bac6b174296aa2683051cfb6f");
/// The link from a railing node to the segment that starts at it.
const SEGMENT_START: Guid = g("c2d9101818fa9d48a6ff476036353420");

/// RAILING_PARTS: the classes partsOf gathers for a railing.
const RAILING_PARTS: [Guid; 10] = [
    CLASS_RAILING_SEGMENT,
    CLASS_RAILING_PATTERN,
    CLASS_RAILING_POST,
    CLASS_RAILING_PANEL,
    CLASS_INNER_POST,
    CLASS_BALUSTER,
    CLASS_BALUSTER_SET,
    CLASS_TOPRAIL,
    CLASS_HANDRAIL,
    CLASS_RAIL,
];

fn p3_of(v: &Value) -> P3 {
    P3 { x: num(v.get("x")), y: num(v.get("y")), z: num(v.get("z")) }
}

fn point_or_none(v: &Value) -> Option<P3> {
    if truthy(v) {
        Some(p3_of(v))
    } else {
        None
    }
}

/// What a railing node's vertex gives (vertexOf): a point, an attachment, "attached" (not decoded), or nothing.
pub enum Vertex {
    Point(P3),
    Attachment(Value),
    Attached,
    Missing,
}

/// attachmentOf: what an attached railing vertex follows (a slab's edge vertex, a wall's end), or None.
pub fn attachment_of(v: &[u8]) -> Option<Value> {
    if v.len() < 39 + 35 {
        return None;
    }
    let host = linked_first(&links_of(v), &HOST_LINK, true)?;
    if u32(v, 35) == 35 && guid_at(v, 49) == SLAB_EDGE_HOST {
        return Some(Obj::new().set("slab", guid_text(&host)).set("vertex", u32(v, 69) as f64).into());
    }
    if u32(v, 35) == 39 && guid_at(v, 49) == WALL_HOST && v.len() >= 39 + 39 {
        let end = u32(v, 69);
        return if end == 0 || end == 1 { Some(Obj::new().set("wall", guid_text(&host)).set("end", end as f64).into()) } else { None };
    }
    None
}

/// segmentsInOrder: a railing's segments in the order of its nodes (segment k from node k to node k + 1), or None.
fn segments_in_order(segments: &[Guid], nodes: &[Guid], by: &ByGuid) -> Option<Vec<Guid>> {
    if segments.len() as i64 != nodes.len() as i64 - 1 {
        return None;
    }
    let mut ordered: Vec<Option<Guid>> = vec![None; segments.len()];
    let mut named: HashSet<Guid> = HashSet::new();
    for (k, node) in nodes.iter().enumerate() {
        let starts = match by.get(node) {
            Some(n) => linked(&links_of(n), &SEGMENT_START, false),
            None => Vec::new(),
        };
        for seg in starts {
            if k >= segments.len() || ordered[k].is_some() || !segments.contains(&seg) || named.contains(&seg) {
                continue;
            }
            ordered[k] = Some(seg);
            named.insert(seg);
        }
    }
    let rest: Vec<Guid> = segments.iter().copied().filter(|s| !named.contains(s)).collect();
    if rest.len() == 1 && ordered[0].is_none() {
        ordered[0] = Some(rest[0]);
    }
    if ordered.iter().all(|s| s.is_some()) {
        Some(ordered.into_iter().flatten().collect())
    } else {
        None
    }
}

/// vertexOf: a railing node's point, or what it follows, from the vertex it links.
pub fn vertex_of(node: &Guid, by: &ByGuid) -> R<Vertex> {
    let vg = by.get(node).and_then(|n| linked_first(&links_of(n), &LINK_NODE_VERTEX, false));
    let Some(vd) = vg.and_then(|g| by.get(&g).copied()) else { return Ok(Vertex::Missing) };
    let cls = guid_at(vd, 0);
    if cls == CLASS_ATTACHED_VERTEX {
        return Ok(match attachment_of(vd) {
            Some(a) => Vertex::Attachment(a),
            None => Vertex::Attached,
        });
    }
    // between the attached vertices of the nodes either side: the fraction of the way from the one before
    if cls == CLASS_BETWEEN_VERTEX && vd.len() >= 57 && u32(vd, 35) >= 18 {
        let along = f64_at(vd, 49)?;
        return Ok(if along.is_finite() && (0.0..=1.0).contains(&along) {
            Vertex::Attachment(Obj::new().set("along", along).into())
        } else {
            Vertex::Attached
        });
    }
    if cls != CLASS_RAILING_VERTEX || vd.len() < 43 {
        return Ok(Vertex::Missing);
    }
    let end = 39 + u32(vd, 35) as i64;
    if end - 24 < 39 || end > vd.len() as i64 {
        return Ok(Vertex::Missing);
    }
    let p = pt3(vd, end - 24)?;
    Ok(if finite(&[p.x, p.y, p.z]) { Vertex::Point(p) } else { Vertex::Missing })
}

/// componentSegments: each railing component's segment index (walking the owned links down from each segment or node).
fn component_segments(segments: &[Guid], nodes: &[Guid], by: &ByGuid) -> Vec<(Guid, usize)> {
    let mut out: Vec<(Guid, usize)> = Vec::new();
    let mut roots: Vec<(Guid, usize)> = segments.iter().enumerate().map(|(k, s)| (*s, k)).collect();
    let last = segments.len() as i64 - 1;
    roots.extend(nodes.iter().enumerate().map(|(k, n)| (*n, (k as i64).min(last).max(0) as usize)));
    for (root, k) in roots {
        let mut seen: HashSet<Guid> = HashSet::from([root]);
        let mut queue: VecDeque<Guid> = VecDeque::from([root]);
        while let Some(gid) = queue.pop_front() {
            let Some(o) = by.get(&gid) else { continue };
            for l in links_of(o) {
                if l.tag != 0x01 && l.tag != 0x11 {
                    continue;
                }
                for t in l.targets {
                    if seen.contains(&t) {
                        continue;
                    }
                    seen.insert(t);
                    let Some(c) = by.get(&t) else { continue };
                    let cls = guid_at(c, 0);
                    if !RAILING_PARTS.contains(&cls) {
                        continue;
                    }
                    if cls == CLASS_RAILING_PATTERN {
                        queue.push_back(t);
                    } else {
                        if !out.iter().any(|(x, _)| *x == t) {
                            out.push((t, k));
                        }
                        if cls == CLASS_BALUSTER_SET {
                            queue.push_back(t);
                        }
                    }
                }
            }
        }
    }
    out
}

/// The guids a node owns itself (its rail ends and connections, its finishes), by its links but the vertex.
fn owned_by(node: &Guid, by: &ByGuid) -> Vec<Guid> {
    match by.get(node) {
        Some(n) => links_of(n)
            .into_iter()
            .filter(|l| l.typ != LINK_NODE_VERTEX && (l.tag == 0x01 || l.tag == 0x11))
            .flat_map(|l| l.targets)
            .collect(),
        None => Vec::new(),
    }
}

/// The k-th f64 after an object's ID (afterId), or None where there is no ID.
fn after_id(o: Option<&[u8]>, k: i64) -> R<Option<f64>> {
    let Some(d) = o else { return Ok(None) };
    let Some(f) = frame_of(d) else { return Ok(None) };
    let mut end: i64 = -1;
    let lim = (f.at + 96).min(f.end);
    let mut p = f.at;
    while p < lim {
        if let Some(s) = utf16_at(d, p) {
            if !s.text.is_empty() && s.text.len() < 256 && !s.text.iter().any(|&c| c <= 0x1f) {
                end = s.end;
                break;
            }
        }
        p += 1;
    }
    if end < 0 || end + 13 + 8 * k > f.end {
        return Ok(None);
    }
    let v = f64_at(d, end + 5 + 8 * k)?;
    Ok(if v.is_finite() { Some(v) } else { None })
}

/// heightAfterId: a segment's or rail's height, kept between 5 cm and 10 m.
fn height_after_id(o: Option<&[u8]>) -> R<Option<f64>> {
    Ok(match after_id(o, 0)? {
        Some(v) if (0.05..=10.0).contains(&v) => Some(v),
        _ => None,
    })
}

/// segmentHeightsOf: each segment's height and raise (segmentHeights and segmentRaises, each left out when none is stored).
fn segment_heights_of(segments: &[Guid], by: &ByGuid) -> R<(Option<Value>, Option<Value>)> {
    let mut heights: Vec<Option<f64>> = Vec::new();
    for s in segments {
        heights.push(height_after_id(by.get(s).copied())?);
    }
    let mut raises: Vec<f64> = Vec::new();
    for (i, s) in segments.iter().enumerate() {
        let v = if heights[i].is_some() { after_id(by.get(s).copied(), 2)? } else { None };
        raises.push(match v {
            Some(v) if v.abs() > 1e-9 && v.abs() < 5.0 => v,
            _ => 0.0,
        });
    }
    let hv = if heights.iter().any(|h| h.is_some()) { Some(Value::Arr(heights.iter().map(|h| h.map_or(Value::Null, Value::Num)).collect())) } else { None };
    let rv = if raises.iter().any(|r| *r != 0.0) { Some(Value::Arr(raises.iter().map(|r| Value::Num(*r)).collect())) } else { None };
    Ok((hv, rv))
}

/// railHeightsOf: each rail's and handrail's own height (exactly 0 is a rail on the reference line).
fn rail_heights_of(rails: &[Guid], by: &ByGuid) -> R<Option<Obj>> {
    let mut out = Obj::new();
    for gid in rails {
        let o = by.get(gid).copied();
        let h = if after_id(o, 0)? == Some(0.0) { Some(0.0) } else { height_after_id(o)? };
        if let Some(h) = h {
            out.put(guid_text(gid), h);
        }
    }
    Ok(if out.0.is_empty() { None } else { Some(out) })
}

/// readRailing (structure.ts): a railing as the TypeScript's object, or None where it doesn't read.
pub fn read_railing(guid: Guid, d: &[u8], by: &ByGuid, problems: &mut Problems, class_of: &HashMap<Guid, Guid>) -> R<Option<Value>> {
    let Some(f) = frame_of(d) else { return Ok(None) };
    let Some((header, _)) = element_start(d, &f, false) else { return Ok(None) };
    let Some(h) = header_at(d, header, f.end, f.version, 1) else { return Ok(None) };
    let links = links_of(d);
    let mut placement: Option<Value> = None;
    if h.end + 5 + 96 <= f.end && byte(d, h.end + 1) == 1 && byte(d, h.end + 3) == 4 {
        placement = placement_after(d, h.end + 5, h.end + 5 + 96, false)?;
    }
    let mut node_guids: Vec<Guid> = linked(&links, &LINK_RAILING_FIRST_NODE, false);
    node_guids.extend(linked(&links, &LINK_RAILING_NODES, false));
    let mut nodes: Vec<Option<P3>> = Vec::new();
    let mut attached: Vec<Option<Value>> = Vec::new();
    for gid in &node_guids {
        let v = vertex_of(gid, by)?;
        match v {
            Vertex::Point(p) => {
                nodes.push(Some(p));
                attached.push(None);
            }
            Vertex::Attachment(a) => {
                nodes.push(None);
                attached.push(Some(a));
            }
            Vertex::Attached => {
                nodes.push(None);
                attached.push(None);
            }
            Vertex::Missing => {
                problems.bump(&hex_of(&CLASS_RAILING_NODE));
                nodes.push(None);
                attached.push(None);
            }
        }
    }
    // what each node owns itself (rail ends and connections hang off it), by owned GUID: the node's index
    let mut node_parts: Vec<(Guid, i64)> = Vec::new();
    for (k, gid) in node_guids.iter().enumerate() {
        for t in owned_by(gid, by) {
            if !node_parts.iter().any(|(x, _)| *x == t) {
                node_parts.push((t, k as i64));
            }
        }
    }
    let parts = parts_of(&links, by, &RAILING_PARTS);
    let mut named = Obj::new();
    for (cls, list) in &parts {
        if *cls != CLASS_RAILING_SEGMENT {
            named.put(class_name(&hex_of(cls)), Value::Arr(list.iter().map(|g| Value::Str(guid_text(g))).collect()));
        }
    }
    // the rail a node's rail end or connection belongs to, where it links one (a top rail's do)
    let rail_set: HashSet<Guid> = [CLASS_TOPRAIL, CLASS_RAIL, CLASS_HANDRAIL].iter().flat_map(|c| of_class(&parts, c)).collect();
    let mut part_rails: Vec<(Guid, Guid)> = Vec::new();
    for (t, _) in &node_parts {
        if let Some(n) = by.get(t) {
            if let Some(rail) = links_of(n).into_iter().flat_map(|l| l.targets).find(|x| rail_set.contains(x)) {
                part_rails.push((*t, rail));
            }
        }
    }
    let listed = of_class(&parts, &CLASS_RAILING_SEGMENT);
    let in_order = segments_in_order(&listed, &node_guids, by);
    let mut segments: Vec<Guid> = in_order.clone().unwrap_or_else(|| listed.clone());
    let mut component_segment: Vec<(Guid, usize)> = component_segments(&segments, &node_guids, by);
    let mut unused_parts: Vec<Guid> = Vec::new();
    let mut lead_in: Option<P3> = None;
    // the first node and the segment from it are Archicad's own lead-in, never drawn
    if in_order.is_some() && segments.len() >= 2 {
        let lead_owns = owned_by(&node_guids[0], by);
        let mut finishes: Vec<Guid> = Vec::new();
        for gid in &lead_owns {
            if let Some(end) = by.get(gid) {
                for l in links_of(end) {
                    for t in l.targets {
                        if class_of.get(&t) == Some(&CLASS_RAILING_FINISH) {
                            finishes.push(t);
                        }
                    }
                }
            }
        }
        let mut owned_by_lead: Vec<Guid> = lead_owns.clone();
        owned_by_lead.extend(finishes);
        let mut unused: Vec<Guid> = component_segment.iter().filter(|(_, k)| *k == 0).map(|(g, _)| *g).collect();
        unused.extend(owned_by_lead);
        let mut uniq: Vec<Guid> = Vec::new();
        for g in unused {
            if !uniq.contains(&g) {
                uniq.push(g);
            }
        }
        unused_parts = uniq;
        lead_in = nodes[0];
        component_segment = component_segment.into_iter().filter(|(_, k)| *k > 0).map(|(g, k)| (g, k - 1)).collect();
        segments = segments[1..].to_vec();
        node_parts = node_parts.into_iter().filter(|(_, k)| *k > 0).map(|(g, k)| (g, k - 1)).collect();
        nodes.remove(0);
        attached.remove(0);
    }
    // a handrail's or top rail's end or connection that links no rail belongs to its kind of rail in the segment it ends or joins
    let rail_kind = |cls: Option<&Guid>| -> Option<Guid> {
        let c = cls?;
        if *c == CLASS_TOPRAIL_END || *c == CLASS_TOPRAIL_CONNECTION {
            Some(CLASS_TOPRAIL)
        } else if *c == CLASS_HANDRAIL_END || *c == CLASS_HANDRAIL_CONNECTION {
            Some(CLASS_HANDRAIL)
        } else if *c == CLASS_PLAIN_RAIL_END {
            Some(CLASS_RAIL)
        } else {
            None
        }
    };
    for (t, k) in node_parts.clone() {
        let kind = rail_kind(class_of.get(&t));
        if part_rails.iter().any(|(x, _)| *x == t) || kind.is_none() {
            continue;
        }
        let kind = kind.unwrap();
        let rail = [k, k - 1]
            .into_iter()
            .flat_map(|j| of_class(&parts, &kind).into_iter().filter(|x| component_segment.iter().any(|(c, s)| c == x && (*s as i64) == j)).collect::<Vec<Guid>>())
            .next();
        if let Some(r) = rail {
            part_rails.push((t, r));
        }
    }
    // a rail end's finish (its cap, which it links) sits where its end does, on its rail. A plain rail's caps are listed
    // apart (caps), as nothing else draws them.
    let mut caps: Vec<Guid> = Vec::new();
    for (gid, k) in node_parts.clone() {
        let Some(end) = by.get(&gid) else { continue };
        let c = class_of.get(&gid);
        if c != Some(&CLASS_TOPRAIL_END) && c != Some(&CLASS_HANDRAIL_END) && c != Some(&CLASS_PLAIN_RAIL_END) {
            continue;
        }
        for t in links_of(end).into_iter().flat_map(|l| l.targets) {
            if class_of.get(&t) == Some(&CLASS_RAILING_FINISH) && !node_parts.iter().any(|(x, _)| *x == t) {
                node_parts.push((t, k));
                if let Some((_, r)) = part_rails.iter().find(|(x, _)| *x == gid).copied() {
                    match part_rails.iter_mut().find(|(x, _)| *x == t) {
                        Some(e) => e.1 = r,
                        None => part_rails.push((t, r)),
                    }
                }
                if c == Some(&CLASS_PLAIN_RAIL_END) {
                    caps.push(t);
                }
            }
        }
    }
    let node_values: Vec<Value> = nodes.iter().map(|n| n.map_or(Value::Null, |p| p3_value(p))).collect();
    let mut o = Obj::new()
        .set("guid", guid_text(&guid))
        .set("story", h.story as f64)
        .set("layer", h.layer as f64)
        .set("id", text_value(&h.id))
        .set("floor", text_or_null(crate::structure::floor_of(&links)))
        .set("placement", placement.unwrap_or(Value::Null))
        .set("nodes", Value::Arr(node_values))
        .set("segments", Value::Arr(segments.iter().map(|g| Value::Str(guid_text(g))).collect()))
        .set("parts", named);
    let mut cs = Obj::new();
    for (g, k) in &component_segment {
        cs.put(guid_text(g), *k as f64);
    }
    o.put("componentSegment", cs);
    if !node_parts.is_empty() {
        let mut np = Obj::new();
        for (g, k) in &node_parts {
            np.put(guid_text(g), *k as f64);
        }
        o.put("nodeParts", np);
    }
    if !part_rails.is_empty() {
        let mut pr = Obj::new();
        for (g, r) in &part_rails {
            pr.put(guid_text(g), Value::Str(guid_text(r)));
        }
        o.put("partRails", pr);
    }
    if !caps.is_empty() {
        o.put("caps", Value::Arr(caps.iter().map(|g| Value::Str(guid_text(g))).collect()));
    }
    if !unused_parts.is_empty() {
        o.put("unusedParts", Value::Arr(unused_parts.iter().map(|g| Value::Str(guid_text(g))).collect()));
    }
    if let Some(p) = lead_in {
        o.put("leadIn", p3_value(p));
    }
    if attached.iter().any(|a| a.is_some()) {
        o.put("attached", Value::Arr(attached.iter().map(|a| a.clone().unwrap_or(Value::Null)).collect()));
    }
    let (heights, raises) = segment_heights_of(&segments, by)?;
    if let Some(hv) = heights {
        o.put("segmentHeights", hv);
    }
    if let Some(rv) = raises {
        o.put("segmentRaises", rv);
    }
    let rails: Vec<Guid> = of_class(&parts, &CLASS_RAIL).into_iter().chain(of_class(&parts, &CLASS_HANDRAIL)).collect();
    if let Some(rh) = rail_heights_of(&rails, by)? {
        o.put("railHeights", rh);
    }
    Ok(Some(o.into()))
}

/// withRailingNodePoints: the points of railing nodes the file gives none of, from where their own parts stand.
pub fn with_railing_node_points(structure: &Value, parts: &Value) -> Value {
    let railings = structure.get("railings").as_arr().unwrap_or(&[]).to_vec();
    let needs = |r: &Value| truthy(r.get("nodeParts")) && r.get("nodes").as_arr().unwrap_or(&[]).iter().any(|n| !truthy(n));
    if !railings.iter().any(|r| needs(r)) {
        return structure.clone();
    }
    let mut at: HashMap<String, Vec<P3>> = HashMap::new();
    for o in parts.as_arr().unwrap_or(&[]) {
        let owner = o.get("owner");
        if !truthy(owner) {
            continue;
        }
        let pos = o.get("position");
        let p = p3_of(pos);
        if js::hypot(&[p.x, p.y]) > 1e-9 {
            if let Some(gid) = owner.get("guid").as_str() {
                at.entry(gid.to_string()).or_default().push(p);
            }
        }
    }
    let mut out: Vec<Value> = Vec::with_capacity(railings.len());
    for r in &railings {
        if !needs(r) {
            out.push(r.clone());
            continue;
        }
        let np: Vec<(String, i64)> = match r.get("nodeParts") {
            Value::Obj(kv) => kv.iter().map(|(k, v)| (k.as_str().to_string(), num(v) as i64)).collect(),
            _ => Vec::new(),
        };
        let place_of = |k: i64| -> Option<P2> {
            let mut ps: Vec<P3> = Vec::new();
            for (gid, j) in &np {
                if *j == k {
                    if let Some(list) = at.get(gid) {
                        ps.extend(list.iter().copied());
                    }
                }
            }
            if ps.is_empty() || ps.iter().any(|p| js::hypot(&[p.x - ps[0].x, p.y - ps[0].y]) > 0.01) {
                return None;
            }
            Some(P2 { x: ps[0].x, y: ps[0].y })
        };
        let nodes: Vec<Option<P3>> = r.get("nodes").as_arr().unwrap_or(&[]).iter().map(point_or_none).collect();
        let attached: Vec<Value> = r.get("attached").as_arr().unwrap_or(&[]).to_vec();
        let n_len = nodes.len() as i64;
        let mut new_nodes: Vec<Value> = Vec::with_capacity(nodes.len());
        for k in 0..n_len {
            let n = nodes[k as usize];
            let keep = |v: Option<P3>| v.map_or(Value::Null, p3_value);
            if n.is_some() || k == 0 || k + 1 >= n_len || attached.get(k as usize).is_some_and(truthy) {
                new_nodes.push(keep(n));
                continue;
            }
            let (Some(a), Some(b)) = (nodes[(k - 1) as usize], nodes[(k + 1) as usize]) else {
                new_nodes.push(keep(n));
                continue;
            };
            let (Some(pa), Some(pk), Some(pb)) = (place_of(k - 1), place_of(k), place_of(k + 1)) else {
                new_nodes.push(keep(n));
                continue;
            };
            if js::hypot(&[pa.x - a.x, pa.y - a.y]) > 0.5 || js::hypot(&[pb.x - b.x, pb.y - b.y]) > 0.5 {
                new_nodes.push(keep(n));
                continue;
            }
            let da = P2 { x: pk.x - pa.x, y: pk.y - pa.y };
            let db = P2 { x: pb.x - pk.x, y: pb.y - pk.y };
            let cross = da.x * db.y - da.y * db.x;
            let la = js::hypot(&[da.x, da.y]);
            let lb = js::hypot(&[db.x, db.y]);
            if la < 1e-6 || lb < 1e-6 {
                new_nodes.push(keep(n));
                continue;
            }
            let p = if cross.abs() > 1e-6 * la * lb {
                // a + s·da = b + t·db
                let s = ((b.x - a.x) * db.y - (b.y - a.y) * db.x) / cross;
                P2 { x: a.x + s * da.x, y: a.y + s * da.y }
            } else {
                // a straight run: as far along it from a as its parts stand from a's
                let u = P2 { x: da.x / la, y: da.y / la };
                P2 { x: a.x + u.x * la, y: a.y + u.y * la }
            };
            let ta = js::hypot(&[p.x - a.x, p.y - a.y]);
            let tb = js::hypot(&[b.x - p.x, b.y - p.y]);
            let z = if ta + tb > 1e-9 { a.z + ((b.z - a.z) * ta) / (ta + tb) } else { a.z };
            new_nodes.push(p3_value(P3 { x: p.x, y: p.y, z }));
        }
        out.push(spread_with(r, vec![("nodes", Value::Arr(new_nodes))]));
    }
    spread_with(structure, vec![("railings", Value::Arr(out))])
}

/// placeAttachedNodes: the railings with each attached node given its point (a slab edge's outline vertex, a wall's end,
/// then a node a fraction of the way between its neighbours).
pub fn place_attached_nodes(structure: &Value, slabs: &Value, walls: &Value) -> Value {
    let railings = structure.get("railings").as_arr().unwrap_or(&[]).to_vec();
    if !railings.iter().any(|r| truthy(r.get("attached"))) {
        return structure.clone();
    }
    let mut slab_of: HashMap<String, usize> = HashMap::new();
    let slab_list = slabs.as_arr().unwrap_or(&[]);
    for (i, s) in slab_list.iter().enumerate() {
        if let Some(g) = s.get("guid").as_str() {
            slab_of.insert(g.to_string(), i);
        }
    }
    let mut wall_of: HashMap<String, usize> = HashMap::new();
    let wall_list = walls.as_arr().unwrap_or(&[]);
    for (i, w) in wall_list.iter().enumerate() {
        if let Some(g) = w.get("guid").as_str() {
            wall_of.insert(g.to_string(), i);
        }
    }
    let point_of = |a: &Value, story: f64| -> Option<P3> {
        if !a.get("along").is_undefined() {
            return None;
        }
        if !a.get("wall").is_undefined() {
            let w = &wall_list[*wall_of.get(a.get("wall").as_str()?)?];
            if num(w.get("story")) != story {
                return None;
            }
            let p = if num(a.get("end")) == 0.0 { w.get("begin") } else { w.get("end") };
            return Some(P3 { x: num(p.get("x")), y: num(p.get("y")), z: num(w.get("bottomOffset")) });
        }
        let s = &slab_list[*slab_of.get(a.get("slab").as_str()?)?];
        if num(s.get("story")) != story {
            return None;
        }
        let vertex = num(a.get("vertex"));
        let outline = s.get("outline");
        let contours = outline.get("contours").as_arr().unwrap_or(&[]);
        for (c, ids) in outline.get("vertexIds").as_arr().unwrap_or(&[]).iter().enumerate() {
            // a plain number[] crosses packed (Value::Nums), so it is read with nums()
            let Some(i) = ids.nums().unwrap_or_default().iter().position(|x| *x == vertex) else { continue };
            if let Some(p) = contours.get(c).and_then(|cs| cs.as_arr()).and_then(|pts| pts.get(i)) {
                return Some(P3 { x: num(p.get("x")), y: num(p.get("y")), z: num(s.get("top")) });
            }
        }
        None
    };
    let mut out: Vec<Value> = Vec::with_capacity(railings.len());
    for r in &railings {
        let at = r.get("attached");
        if !truthy(at) {
            out.push(r.clone());
            continue;
        }
        let at_list = at.as_arr().unwrap_or(&[]);
        let story = num(r.get("story"));
        let node_vals = r.get("nodes").as_arr().unwrap_or(&[]);
        let placed: Vec<Option<P3>> = node_vals
            .iter()
            .enumerate()
            .map(|(k, n)| match point_or_none(n) {
                Some(p) => Some(p),
                None => at_list.get(k).filter(|a| truthy(a)).and_then(|a| point_of(a, story)),
            })
            .collect();
        let mut nodes: Vec<Value> = Vec::with_capacity(placed.len());
        for k in 0..placed.len() {
            let a = at_list.get(k);
            let p = if k == 0 { None } else { placed[k - 1] };
            let q = placed.get(k + 1).copied().flatten();
            let keep = |v: Option<P3>| v.map_or(Value::Null, p3_value);
            let along = a.filter(|a| truthy(a) && !a.get("along").is_undefined()).map(|a| num(a.get("along")));
            if placed[k].is_some() || along.is_none() {
                nodes.push(keep(placed[k]));
                continue;
            }
            let t = along.unwrap();
            match (p, q) {
                (Some(p), Some(q)) => nodes.push(p3_value(P3 { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y), z: p.z + t * (q.z - p.z) })),
                _ => nodes.push(Value::Null),
            }
        }
        out.push(spread_with(r, vec![("nodes", Value::Arr(nodes))]));
    }
    spread_with(structure, vec![("railings", Value::Arr(out))])
}

/// For the probes: the railing-node points' values (points or attachments), one per railing node object.
pub fn vertex_value(v: &Vertex) -> Value {
    match v {
        Vertex::Point(p) => p3_value(*p),
        Vertex::Attachment(a) => a.clone(),
        Vertex::Attached => Value::Str("attached".to_string()),
        Vertex::Missing => Value::Null,
    }
}

/// readRailing's rails' heights for the probes: `{ segmentHeights, segmentRaises }` of a segment list.
pub fn segment_heights_value(segments: &[Guid], by: &ByGuid) -> R<Value> {
    let (h, r) = segment_heights_of(segments, by)?;
    let mut o = Obj::new();
    if let Some(h) = h {
        o.put("segmentHeights", h);
    }
    if let Some(r) = r {
        o.put("segmentRaises", r);
    }
    Ok(o.into())
}

/// railHeightsOf for the probes.
pub fn rail_heights_value(rails: &[Guid], by: &ByGuid) -> R<Value> {
    Ok(match rail_heights_of(rails, by)? {
        Some(o) => Obj::new().set("railHeights", o).into(),
        None => Obj::new().into(),
    })
}

/// componentSegments for the probes: the component GUIDs and their segment indexes, in order.
pub fn component_segments_value(segments: &[Guid], nodes: &[Guid], by: &ByGuid) -> Value {
    let mut o = Obj::new();
    for (g, k) in component_segments(segments, nodes, by) {
        o.put(guid_text(&g), k as f64);
    }
    o.into()
}

/// segmentsInOrder for the probes.
pub fn segments_in_order_value(segments: &[Guid], nodes: &[Guid], by: &ByGuid) -> Value {
    match segments_in_order(segments, nodes, by) {
        Some(v) => Value::Arr(v.iter().map(|g| Value::Str(guid_text(g))).collect()),
        None => Value::Null,
    }
}

/// vertexOf for the probes: one per node GUID.
pub fn vertex_of_value(node: &Guid, by: &ByGuid) -> R<Value> {
    Ok(vertex_value(&vertex_of(node, by)?))
}
