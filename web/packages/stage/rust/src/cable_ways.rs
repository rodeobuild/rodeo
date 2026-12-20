//! cableWays.ts, step for step (the same float operations in the same order as the TypeScript bodies, the ...Ts names, which
//! still run without stage.wasm): module 17, ops 1711 (cableWay), 1712 (cableRoutes), 1713 (cableBetween) and 1714 (cablePrime).
//! The ways use cable_route.rs's shortest_route and shortest_routes and nodes_near and nodes_at, and cable_length.rs's
//! along_racks, the same functions the TypeScript calls. The problem texts are the TypeScript's, word for word.
//!
//! The input is one plain object: `world` (the network's corners flat x, y, z and its edges (a, b, length) flat; the racks as
//! id, ring (flat x, y), middle (x, y); the drop points by name, at, slack, layer; prime's answer when there is one), then the
//! circuit (or the names, or the circuits), and the options (swan-neck, tail, floor). A circuit's ends carry the equipment
//! items of their name. Anything non-finite, a duplicated rack id or a shape it doesn't read goes back to the TypeScript.

use crate::cable_length::{along_racks, Rack};
use crate::cable_route::{nodes_at, nodes_near, shortest_route, shortest_routes, Net};
use rodeo_format::js;
use rodeo_format::value::Key;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::{HashMap, HashSet};

type P2 = (f64, f64);
type P3 = (f64, f64, f64);

/// how near a cable path's corner comes to equipment, a rack or a drop point in plan to join it, mm (cableRouteShapes' ATTACH)
const ATTACH: f64 = 50.0;
/// how near racks' outlines come to count as side by side, mm (cableLengthShapes' SIDE_BY_SIDE)
const SIDE_BY_SIDE: f64 = 100.0;
/// the route letters (cableRouteShapes' ROUTE_LETTERS); cableRoutes' default k
const ROUTE_LETTERS: [char; 6] = ['A', 'B', 'C', 'D', 'E', 'F'];
const K_DEFAULT: usize = 6;

fn hand(why: &str) -> String {
    to_typescript(why)
}

#[derive(Clone, Copy)]
struct Opts {
    swan: f64,
    tail: f64,
    floor: f64,
}

struct Spot {
    rack: String,
    rack_name: String,
    rack_layer: String,
    height: f64,
    ring: Vec<P2>,
    drop: String,
    layer: String,
}

struct EndDev {
    name: String,
    panel: bool,
    external: bool,
    found: Vec<Spot>,
}

struct Circuit {
    id: String,
    rank: usize,
    spare: Option<(String, String)>,
    source: Option<EndDev>,
    destination: Option<EndDev>,
}

struct Drop {
    name: String,
    at: P2,
    slack: f64,
    layer: String,
}

struct Foot {
    id: String,
    ring: Vec<P2>,
    mid: P2,
}

struct World {
    nodes: Vec<P3>,
    edges: Vec<(usize, usize, f64)>,
    feet: Vec<Foot>,
    racks: Vec<Rack>,
    rack_index: HashMap<String, usize>,
    drops: Vec<Drop>,
    primed: Option<(Opts, HashMap<String, Option<f64>>)>,
}

type Problems = Vec<(&'static str, String)>;

/// A circuit's way as cableWay answers it.
struct Way {
    mm: Option<f64>,
    racked: bool,
    route: Option<RouteOut>,
    problems: Problems,
    external: bool,
}

struct RouteOut {
    edges: Vec<usize>,
    joins: (String, String),
    places: (P2, P2),
    layers: (String, String),
}

#[derive(Clone)]
struct Join {
    at: Vec<(usize, f64)>,
    slack: f64,
    by: String,
    place: P2,
    layer: String,
}

/// where a cable's ends join the network (the Ends in TypeScript): a way with no network, the two joins, or "collected" (prime)
enum Ends {
    Fail { mm: Option<f64>, racked: bool, external: bool },
    Route { from: Join, to: Join, extra: f64, names: (String, String), external: bool },
    Collected,
}

#[derive(Clone, Copy)]
struct End<'a> {
    rack: &'a str,
    height: f64,
    panel: bool,
    name: &'a str,
    spot: &'a Spot,
}

enum InRacks {
    Collected,
    Len(Option<f64>),
}

// ---- reading the input

fn finite_nums(v: &Value, why: &str) -> Result<Vec<f64>, String> {
    let n = v.nums().ok_or_else(|| hand(why))?;
    if n.iter().any(|x| !x.is_finite()) {
        return Err(hand(why));
    }
    Ok(n)
}

fn pairs(n: &[f64], why: &str) -> Result<Vec<P2>, String> {
    if n.len() % 2 != 0 {
        return Err(hand(why));
    }
    Ok(n.chunks_exact(2).map(|c| (c[0], c[1])).collect())
}

fn pt(v: &Value, why: &str) -> Result<P2, String> {
    let n = finite_nums(v, why)?;
    if n.len() != 2 {
        return Err(hand(why));
    }
    Ok((n[0], n[1]))
}

fn num(v: &Value, why: &str) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand(why))
}

fn text(v: &Value, why: &str) -> Result<String, String> {
    v.as_str().map(str::to_string).ok_or_else(|| hand(why))
}

fn flag(v: &Value, why: &str) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| hand(why))
}

/// A whole number from 0 to `max`.
fn whole(v: &Value, max: f64, why: &str) -> Result<usize, String> {
    let x = num(v, why)?;
    if x < 0.0 || x > max || x.fract() != 0.0 {
        return Err(hand(why));
    }
    Ok(x as usize)
}

/// A list of values: an array, or an empty number list (what an empty JavaScript array may cross as).
fn items<'a>(v: &'a Value, why: &str) -> Result<Vec<&'a Value>, String> {
    match v {
        Value::Arr(a) => Ok(a.iter().collect()),
        Value::Nums(n) | Value::F64s(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(hand(why)),
    }
}

fn opts(v: &Value) -> Result<Opts, String> {
    let n = finite_nums(v, "the options are three numbers")?;
    if n.len() != 3 {
        return Err(hand("the options are three numbers"));
    }
    Ok(Opts { swan: n[0], tail: n[1], floor: n[2] })
}

fn read_spot(v: &Value) -> Result<Spot, String> {
    Ok(Spot {
        rack: text(v.get("rack"), "a rack id is text")?,
        rack_name: text(v.get("rackName"), "a rack name is text")?,
        rack_layer: text(v.get("rackLayer"), "a layer is text")?,
        height: num(v.get("height"), "a height is a finite number")?,
        ring: pairs(&finite_nums(v.get("ring"), "an outline is finite numbers")?, "an outline is x, y pairs")?,
        drop: text(v.get("drop"), "a drop point name is text")?,
        layer: text(v.get("layer"), "a layer is text")?,
    })
}

fn read_end(v: &Value) -> Result<Option<EndDev>, String> {
    match v {
        Value::Null => Ok(None),
        Value::Obj(_) => {
            let found = items(v.get("found"), "the found items are a list")?.into_iter().map(read_spot).collect::<Result<Vec<_>, _>>()?;
            Ok(Some(EndDev {
                name: text(v.get("name"), "a device name is text")?,
                panel: flag(v.get("panel"), "panel is a flag")?,
                external: flag(v.get("external"), "external is a flag")?,
                found,
            }))
        }
        _ => Err(hand("a circuit's end is an object or null")),
    }
}

fn read_circuit(v: &Value) -> Result<Circuit, String> {
    let spare = match v.get("spare") {
        Value::Null => None,
        s => {
            let a = items(s, "a spare is two names")?;
            if a.len() != 2 {
                return Err(hand("a spare is two names"));
            }
            Some((text(a[0], "a drop point name is text")?, text(a[1], "a drop point name is text")?))
        }
    };
    Ok(Circuit {
        id: text(v.get("id"), "a circuit id is text")?,
        rank: whole(v.get("rank"), 1000.0, "a route rank is a whole number")?,
        spare,
        source: read_end(v.get("source"))?,
        destination: read_end(v.get("destination"))?,
    })
}

fn read_world(v: &Value) -> Result<World, String> {
    let net = v.get("net");
    let nodes_flat = finite_nums(net.get("nodes"), "the corners are finite numbers")?;
    if nodes_flat.len() % 3 != 0 {
        return Err(hand("the corners are x, y, z"));
    }
    let nodes: Vec<P3> = nodes_flat.chunks_exact(3).map(|c| (c[0], c[1], c[2])).collect();
    let edges_flat = finite_nums(net.get("edges"), "the edges are finite numbers")?;
    if edges_flat.len() % 3 != 0 {
        return Err(hand("the edges are a, b, length"));
    }
    let mut edges = Vec::with_capacity(edges_flat.len() / 3);
    for c in edges_flat.chunks_exact(3) {
        let ok = |x: f64| x >= 0.0 && x < nodes.len() as f64 && x.fract() == 0.0;
        if !ok(c[0]) || !ok(c[1]) || c[2] < 0.0 {
            return Err(hand("edges between corners, with lengths not negative"));
        }
        edges.push((c[0] as usize, c[1] as usize, c[2]));
    }
    let mut feet = Vec::new();
    for f in items(v.get("feet"), "the racks are a list")? {
        feet.push(Foot {
            id: text(f.get("id"), "a rack id is text")?,
            ring: pairs(&finite_nums(f.get("ring"), "a rack's outline is finite numbers")?, "a rack's outline is x, y pairs")?,
            mid: pt(f.get("middle"), "a rack's middle is x, y")?,
        });
    }
    let mut rack_index = HashMap::new();
    let mut seen = HashSet::new();
    for (i, f) in feet.iter().enumerate() {
        // racks sharing an id are the TypeScript's to work out
        if !seen.insert(f.id.clone()) {
            return Err(hand("rack ids that are not unique"));
        }
        rack_index.insert(f.id.clone(), i);
    }
    let racks = feet.iter().map(|f| Rack { mid: f.mid, ring: f.ring.clone() }).collect();
    let mut drops = Vec::new();
    for d in items(v.get("drops"), "the drop points are a list")? {
        drops.push(Drop {
            name: text(d.get("name"), "a drop point name is text")?,
            at: pt(d.get("at"), "a drop point's place is x, y")?,
            slack: num(d.get("slack"), "a slack is a finite number")?,
            layer: text(d.get("layer"), "a layer is text")?,
        });
    }
    let primed = match v.get("primed") {
        Value::Null => None,
        p => {
            let o = opts(p.get("o"))?;
            let ids = items(p.get("ids"), "the primed ids are a list")?;
            let lengths = match p.get("lengths") {
                Value::Nums(n) | Value::F64s(n) => n.iter().map(|&x| Some(x)).collect::<Vec<_>>(),
                Value::Arr(a) => a.iter().map(|x| match x {
                    Value::Null => Ok(None),
                    other => other.as_f64().filter(|x| x.is_finite()).map(Some).ok_or_else(|| hand("a primed length is a number or null")),
                }).collect::<Result<Vec<_>, _>>()?,
                _ => return Err(hand("the primed lengths are a list")),
            };
            if ids.len() != lengths.len() {
                return Err(hand("primed ids and lengths of one count"));
            }
            let mut map = HashMap::new();
            for (id, len) in ids.iter().zip(lengths) {
                map.insert(text(id, "a primed id is text")?, len);
            }
            Some((o, map))
        }
    };
    Ok(World { nodes, edges, feet, racks, rack_index, drops, primed })
}

// ---- the ways (cableRouting.ts's endsOf, dropEnds, lengthInRacks, joins, way and choices)

fn fail<T>(problems: &mut Problems, severity: &'static str, problem: String) -> Option<T> {
    problems.push((severity, problem));
    None
}

fn same_opts(x: &Opts, y: &Opts) -> bool {
    x.swan == y.swan && x.tail == y.tail && x.floor == y.floor
}

/// endAllowance: a patch panel's swan-neck, other equipment's tail.
fn allowance(panel: bool, o: &Opts) -> f64 {
    if panel {
        o.swan
    } else {
        o.tail
    }
}

/// cableLength: the length between two pieces of equipment, with the allowances (None where the racks aren't side by side).
fn cable_length(a: &End, b: &End, along: Option<f64>, o: &Opts) -> Option<f64> {
    let ends = allowance(a.panel, o) + allowance(b.panel, o);
    if a.rack == b.rack {
        return Some((a.height - b.height).abs() + ends);
    }
    along.map(|al| a.height + b.height + 2.0 * o.floor + al + ends)
}

fn rack_idx(w: &World, id: &str) -> i64 {
    w.rack_index.get(id).map(|&i| i as i64).unwrap_or(-1)
}

/// lengthInRacks: while collecting, the ends are kept; else prime's answer for these options; else worked out here.
fn length_in_racks<'a>(w: &World, c: &'a Circuit, a: &End<'a>, b: &End<'a>, o: &Opts, collect: &mut Option<Vec<(&'a str, End<'a>, End<'a>)>>) -> InRacks {
    if let Some(list) = collect {
        list.push((c.id.as_str(), *a, *b));
        return InRacks::Collected;
    }
    if let Some((po, lens)) = &w.primed {
        if same_opts(po, o) {
            if let Some(v) = lens.get(&c.id) {
                return InRacks::Len(*v);
            }
        }
    }
    let along = if a.rack == b.rack { Some(0.0) } else { along_racks(&w.racks, rack_idx(w, a.rack), rack_idx(w, b.rack), SIDE_BY_SIDE) };
    InRacks::Len(cable_length(a, b, along, o))
}

/// dropEnds: a spare cable's ends, the drop points it names.
fn drop_ends(w: &World, names: (&str, &str), problems: &mut Problems) -> Ends {
    let none = Ends::Fail { mm: None, racked: false, external: false };
    if w.edges.is_empty() {
        problems.push(("Warning", "The drawing has no cable paths".to_string()));
        return none;
    }
    let at = |name: &str, problems: &mut Problems| -> Option<Join> {
        let named: Vec<&Drop> = w.drops.iter().filter(|d| d.name == name).collect();
        if named.is_empty() {
            return fail(problems, "Error", format!("No drop point is named {name}"));
        }
        if named.len() > 1 {
            return fail(problems, "Warning", format!("{} drop points are named {name}", named.len()));
        }
        let d = named[0];
        let corners: Vec<(usize, f64)> = nodes_near(&w.nodes, d.at, ATTACH).into_iter().map(|k| (k, 0.0)).collect();
        if corners.is_empty() {
            return fail(problems, "Warning", format!("Drop point {name} isn't on a cable path"));
        }
        Some(Join { at: corners, slack: d.slack, by: name.to_string(), place: d.at, layer: d.layer.clone() })
    };
    let from = at(names.0, problems);
    let to = at(names.1, problems);
    match (from, to) {
        (Some(from), Some(to)) => {
            let extra = from.slack + to.slack;
            Ends::Route { from, to, extra, names: (names.0.to_string(), names.1.to_string()), external: false }
        }
        _ => none,
    }
}

/// joinAtOutline: the corners at an outline, each with the rise or drop from the equipment to it.
fn join_outline(w: &World, ring: &[P2], height: f64) -> Vec<(usize, f64)> {
    nodes_at(&w.nodes, ring, ATTACH).into_iter().map(|k| (k, (w.nodes[k].2 - height).abs())).collect()
}

/// where an end's device is (the where in endsOf): its equipment item, or the reason it's none.
fn where_end<'a>(d: Option<&'a EndDev>, side: &str, problems: &mut Problems) -> Option<End<'a>> {
    let Some(d) = d else {
        return fail(problems, "Error", format!("Circuit is disconnected at its {side}"));
    };
    if d.name.is_empty() {
        return fail(problems, "Error", format!("The {side}'s device has no name"));
    }
    if d.found.is_empty() {
        return fail(problems, "Error", format!("No equipment item is named {}", d.name));
    }
    if d.found.len() > 1 {
        return fail(problems, "Warning", format!("{} equipment items are named {}", d.found.len(), d.name));
    }
    let s = &d.found[0];
    Some(End { rack: &s.rack, height: s.height, panel: d.panel, name: &d.name, spot: s })
}

/// joins (in endsOf): where an end joins the cable network, with the slack it takes there.
fn joins(w: &World, e: &End, problems: &mut Problems) -> Option<Join> {
    let s = e.spot;
    let n = if s.ring.is_empty() { 1.0 } else { s.ring.len() as f64 };
    let sx = s.ring.iter().fold(0.0, |acc, p| acc + p.0);
    let sy = s.ring.iter().fold(0.0, |acc, p| acc + p.1);
    let middle = (sx / n, sy / n);
    if !s.rack.is_empty() {
        let foot = w.feet.iter().find(|f| f.id == s.rack);
        let ring: &[P2] = foot.map(|f| f.ring.as_slice()).unwrap_or(&[]);
        let at = join_outline(w, ring, s.height);
        if at.is_empty() {
            return fail(problems, "Warning", format!("Rack {} isn't on a cable path, and no rack beside it holds the other end", s.rack_name));
        }
        return Some(Join { at, slack: 0.0, by: s.rack_name.clone(), place: foot.map(|f| f.mid).unwrap_or(middle), layer: s.rack_layer.clone() });
    }
    if !s.drop.is_empty() {
        let named: Vec<&Drop> = w.drops.iter().filter(|d| d.name == s.drop).collect();
        if named.is_empty() {
            return fail(problems, "Error", format!("No drop point is named {}", s.drop));
        }
        if named.len() > 1 {
            return fail(problems, "Warning", format!("{} drop points are named {}", named.len(), s.drop));
        }
        let d = named[0];
        // joinAtDrop: the way from the drop point to the equipment, on to the corner
        let at: Vec<(usize, f64)> = nodes_near(&w.nodes, d.at, ATTACH)
            .into_iter()
            .map(|k| (k, (w.nodes[k].2 - s.height).abs() + js::hypot2(d.at.0 - middle.0, d.at.1 - middle.1)))
            .collect();
        if at.is_empty() {
            return fail(problems, "Warning", format!("Drop point {} isn't on a cable path", s.drop));
        }
        return Some(Join { at, slack: d.slack, by: s.drop.clone(), place: d.at, layer: d.layer.clone() });
    }
    let at = join_outline(w, &s.ring, s.height);
    if at.is_empty() {
        return fail(problems, "Warning", format!("{} isn't in a rack, on a cable path or given a drop point", e.name));
    }
    Some(Join { at, slack: 0.0, by: e.name.to_string(), place: middle, layer: s.layer.clone() })
}

/// endsOf: where a circuit's cable joins the network at each end, or its way when it takes none.
fn ends_of<'a>(w: &World, c: &'a Circuit, o: &Opts, problems: &mut Problems, collect: &mut Option<Vec<(&'a str, End<'a>, End<'a>)>>) -> Ends {
    if let Some((a, b)) = &c.spare {
        return drop_ends(w, (a.as_str(), b.as_str()), problems);
    }
    let external = c.source.as_ref().map_or(false, |d| d.external) || c.destination.as_ref().map_or(false, |d| d.external);
    let none = Ends::Fail { mm: None, racked: false, external };
    let a = where_end(c.source.as_ref(), "source", problems);
    let b = where_end(c.destination.as_ref(), "destination", problems);
    let (Some(a), Some(b)) = (a, b) else {
        return none;
    };
    // in one rack or racks side by side, as the allowances say; otherwise along the cable paths
    if !a.rack.is_empty() && !b.rack.is_empty() {
        match length_in_racks(w, c, &a, &b, o, collect) {
            InRacks::Collected => return Ends::Collected,
            InRacks::Len(Some(v)) => return Ends::Fail { mm: Some(v), racked: true, external },
            InRacks::Len(None) => {}
        }
    }
    if w.edges.is_empty() {
        // with no cable paths, only racks side by side find the way
        if !a.rack.is_empty() && !b.rack.is_empty() {
            fail::<()>(problems, "Warning", format!("Racks {} and {} aren't side by side", a.spot.rack_name, b.spot.rack_name));
        } else {
            for e in [a, b] {
                if e.rack.is_empty() {
                    fail::<()>(problems, "Warning", format!("{} isn't in a rack, and the drawing has no cable paths", e.name));
                }
            }
        }
        return none;
    }
    let ja = joins(w, &a, problems);
    let jb = joins(w, &b, problems);
    match (ja, jb) {
        (Some(ja), Some(jb)) => {
            let extra = ja.slack + jb.slack + allowance(a.panel, o) + allowance(b.panel, o);
            Ends::Route { from: ja, to: jb, extra, names: (a.name.to_string(), b.name.to_string()), external }
        }
        _ => none,
    }
}

/// The network a route search reads, with the joins at either end.
fn net_of(w: &World, from: &Join, to: &Join) -> Net {
    Net { count: w.nodes.len(), edges: w.edges.clone(), from: from.at.clone(), to: to.at.clone() }
}

/// cableWay's way: the shortest route (or the one kept for it), its length with the allowances, and what stands in the way.
fn way_of(w: &World, c: &Circuit, o: &Opts) -> Way {
    let mut problems: Problems = Vec::new();
    match ends_of(w, c, o, &mut problems, &mut None) {
        Ends::Collected => Way { mm: None, racked: false, route: None, problems, external: false },
        Ends::Fail { mm, racked, external } => Way { mm, racked, route: None, problems, external },
        Ends::Route { from, to, extra, names, external } => {
            let rank = c.rank;
            let net = net_of(w, &from, &to);
            let mut route = if rank != 0 { shortest_routes(&net, rank + 1).into_iter().nth(rank) } else { shortest_route(&net) };
            if rank != 0 && route.is_none() {
                route = shortest_route(&net);
                if route.is_some() {
                    problems.push(("Notify", format!("Its route {} isn't there any more, so it takes the shortest", ROUTE_LETTERS[rank.min(5)])));
                }
            }
            match route {
                None => {
                    problems.push(("Warning", format!("No cable route joins {} and {}", names.0, names.1)));
                    Way { mm: None, racked: false, route: None, problems, external }
                }
                Some((len, edges)) => Way {
                    mm: Some(len + extra),
                    racked: false,
                    route: Some(RouteOut { edges, joins: (from.by.clone(), to.by.clone()), places: (from.place, to.place), layers: (from.layer.clone(), to.layer.clone()) }),
                    problems,
                    external,
                },
            }
        }
    }
}

/// choicesOf: the ways a circuit's cable could take, shortest first (none without a network join).
fn choices_of(w: &World, e: Ends, k: usize) -> Vec<(f64, Vec<usize>, String, String)> {
    match e {
        Ends::Route { from, to, extra, .. } => shortest_routes(&net_of(w, &from, &to), k).into_iter().map(|(len, edges)| (len + extra, edges, from.by.clone(), to.by.clone())).collect(),
        _ => Vec::new(),
    }
}

// ---- the operations

fn obj(pairs: Vec<(&'static str, Value)>) -> Value {
    Value::Obj(pairs.into_iter().map(|(k, v)| (Key::from(k), v)).collect())
}

fn nums_value(v: &[usize]) -> Value {
    Value::Arr(v.iter().map(|&e| Value::Num(e as f64)).collect())
}

fn pair_value(a: &str, b: &str) -> Value {
    Value::Arr(vec![Value::Str(a.to_string()), Value::Str(b.to_string())])
}

fn pt_value(p: P2) -> Value {
    obj(vec![("x", Value::Num(p.0)), ("y", Value::Num(p.1))])
}

fn opt_num(v: Option<f64>) -> Value {
    v.map(Value::Num).unwrap_or(Value::Null)
}

fn way_value(w: &Way) -> Value {
    let route = match &w.route {
        None => Value::Null,
        Some(r) => obj(vec![
            ("edges", nums_value(&r.edges)),
            ("joins", pair_value(&r.joins.0, &r.joins.1)),
            ("places", Value::Arr(vec![pt_value(r.places.0), pt_value(r.places.1)])),
            ("layers", pair_value(&r.layers.0, &r.layers.1)),
        ]),
    };
    let problems = w.problems.iter().map(|(sev, text)| obj(vec![("severity", Value::Str(sev.to_string())), ("problem", Value::Str(text.clone()))])).collect();
    obj(vec![("mm", opt_num(w.mm)), ("racked", Value::Bool(w.racked)), ("route", route), ("problems", Value::Arr(problems)), ("external", Value::Bool(w.external))])
}

fn choice_value(list: Vec<(f64, Vec<usize>, String, String)>) -> Value {
    Value::Arr(list.iter().map(|(mm, edges, a, b)| obj(vec![("mm", Value::Num(*mm)), ("edges", nums_value(edges)), ("joins", pair_value(a, b))])).collect())
}

fn circuit_of(v: &Value) -> Result<Circuit, String> {
    read_circuit(v)
}

fn way_op(input: &Value) -> Result<Value, String> {
    let w = read_world(input.get("world"))?;
    let c = circuit_of(input.get("c"))?;
    let o = opts(input.get("o"))?;
    Ok(way_value(&way_of(&w, &c, &o)))
}

fn routes_op(input: &Value) -> Result<Value, String> {
    let w = read_world(input.get("world"))?;
    let c = circuit_of(input.get("c"))?;
    let o = opts(input.get("o"))?;
    let mut problems: Problems = Vec::new();
    let e = ends_of(&w, &c, &o, &mut problems, &mut None);
    Ok(choice_value(choices_of(&w, e, K_DEFAULT)))
}

fn between_op(input: &Value) -> Result<Value, String> {
    let w = read_world(input.get("world"))?;
    let names = items(input.get("names"), "the drop point names are two names")?;
    if names.len() != 2 {
        return Err(hand("the drop point names are two names"));
    }
    let a = text(names[0], "a drop point name is text")?;
    let b = text(names[1], "a drop point name is text")?;
    let k = match input.get("k") {
        Value::Null => K_DEFAULT,
        v => whole(v, 1000.0, "k is a whole number")?,
    };
    let mut problems: Problems = Vec::new();
    let e = drop_ends(&w, (&a, &b), &mut problems);
    Ok(choice_value(choices_of(&w, e, k)))
}

fn prime_op(input: &Value) -> Result<Value, String> {
    let w = read_world(input.get("world"))?;
    let o = opts(input.get("o"))?;
    let circuits: Vec<Circuit> = items(input.get("circuits"), "the circuits are a list")?.into_iter().map(circuit_of).collect::<Result<_, _>>()?;
    let mut collect: Option<Vec<(&str, End, End)>> = Some(Vec::new());
    for c in &circuits {
        let mut problems: Problems = Vec::new();
        ends_of(&w, c, &o, &mut problems, &mut collect);
    }
    let runs = collect.unwrap_or_default();
    let mut ids = Vec::with_capacity(runs.len());
    let mut lengths = Vec::with_capacity(runs.len());
    for (id, a, b) in &runs {
        // cableLengths: each run's along (0 in one rack), through cableLength
        let along = if a.rack == b.rack { Some(0.0) } else { along_racks(&w.racks, rack_idx(&w, a.rack), rack_idx(&w, b.rack), SIDE_BY_SIDE) };
        ids.push(Value::Str(id.to_string()));
        lengths.push(opt_num(cable_length(a, b, along, &o)));
    }
    Ok(obj(vec![("ids", Value::Arr(ids)), ("lengths", Value::Arr(lengths))]))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        11 => way_op(input),
        12 => routes_op(input),
        13 => between_op(input),
        14 => prime_op(input),
        _ => Err(format!("no operation {own} in cable_ways")),
    }
}
