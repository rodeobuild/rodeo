//! The file's read as readArchicad makes it (read.ts's decodeArchicad, with its post-processing) and the host's input built
//! from it (gdlRoute.ts's hostRead and recordOf), so a placed part's run comes from the file's own read, in the module
//! (slice G6c5; the TypeScript stays the reader, and gdl_host's Library takes the same Tree that op 480 takes).
//!
//! Probe operation 435 partRuns([file, wanted]): the run of every placed door, window, object and lamp in readArchicad's
//! order (doors, windows, objects, lamps), each the PartRun op 480 gives, null where runPart gives null, or
//! { handedOver: true } where the TypeScript runs the part. No library content gathered: every run is null, as runOf gives.

use crate::attributes::read_attributes;
use crate::construction_openings::{construction_value, read_construction};
use crate::gdl_host::{frame_setting, run_each, Library};
use crate::libparts::{guid_hex, owned_library, OwnedLibFile};
use crate::libparts_read::{read_lib_parts_indexed, PartTable};
use crate::model_view_options::read_model_view_options_value;
use crate::renovation::{add_layers, put_on_layers, read_renovation};
use crate::objects::{objects_in_file, wanted_of, Objects};
use crate::structure_read::read_structure;
use crate::structure_railings::{place_attached_nodes, with_railing_node_points};
use crate::structure_stairs::{truthy, with_flight_steps, with_walk_steps};
use rodeo_format::{Obj, Value as Tree};
use std::collections::HashMap;

type R<T> = Result<T, String>;

/// The read's fields the host takes, as readArchicad makes them: the attributes, the construction (its walls, slabs), the
/// library parts after readArchicad's post-processing (doors, windows, skylights, objects, lamps, libraryParts), the
/// structure after its post-processing, the Model View Options (a Map, empty when none) and the packed library files
/// (None when the file gathered no library part content: readArchicad's `library` is then absent).
pub struct ArchRead {
    pub attributes: Tree,
    pub construction: Tree,
    pub libparts: Tree,
    pub structure: Tree,
    pub model_view_options: Tree,
    pub library: Option<Vec<OwnedLibFile>>,
    /// the slots of the library parts and parameter lists in the records of `libparts` (see PartTable)
    pub table: PartTable,
}

/// readArchicad's read of the gathered objects (read.ts's decodeArchicad, with the post-processing of openingsAboveTheirStory,
/// railingPartsOnTheirLine and the structure's flights, walks, railing nodes and attached nodes, in the TypeScript's order).
pub fn arch_read<'a>(objects: &Objects<'a>) -> R<ArchRead> {
    let mut attributes = read_attributes(objects)?;
    let renovation = read_renovation(objects, &attributes);
    add_layers(&mut attributes, renovation.as_ref());
    let mut construction = construction_value(&read_construction(objects));
    let mut structure_raw = read_structure(objects)?;
    let (mut lp, table) = read_lib_parts_indexed(objects)?;
    for read in [&mut construction, &mut structure_raw, &mut lp] {
        put_on_layers(read, renovation.as_ref());
    }
    let library = owned_library(objects);
    arch_read_of(objects, attributes, construction, structure_raw, lp, table, library)
}

/// The structure and the library parts as readArchicad's post-processing gives them (read.ts's decodeArchicad, in its order):
/// the parts' railing and opening fixes, then the structure's flights, walks, railing nodes and attached nodes. The frame
/// stages (beams, stairs, railings) and the objects read the same values.
pub fn post_structure(attributes: &Tree, construction: &Tree, structure_raw: &Tree, lp: Tree) -> (Tree, Tree) {
    let lp = railing_parts_on_their_line(lp);
    let lp = openings_above_their_story(lp, construction, attributes);
    let placed = place_attached_nodes(structure_raw, construction.get("slabs"), construction.get("walls"));
    let parts = lp.get("objects");
    let structure = with_railing_node_points(&with_walk_steps(&with_flight_steps(&placed, parts), parts), parts);
    (structure, lp)
}

/// The same read from the attributes, construction, structure (as read_structure gives it, before the post-processing) and
/// the library parts (as read_lib_parts_value gives them, before the post-processing) that a caller has already read from
/// `objects`, so the file's read is made once (operation 338 takes its chain's values).
pub fn arch_read_of(objects: &Objects, attributes: Tree, construction: Tree, structure_raw: Tree, lp: Tree, table: PartTable, library: Option<Vec<OwnedLibFile>>) -> R<ArchRead> {
    let (structure, lp) = post_structure(&attributes, &construction, &structure_raw, lp);
    let model_view_options = read_model_view_options_value(objects)?;
    Ok(ArchRead { attributes, construction, libparts: lp, structure, model_view_options, library, table })
}

fn arr(v: &Tree) -> &[Tree] {
    v.as_arr().unwrap_or(&[])
}

/// A JavaScript truthy string: text that is not empty (a guid or a name read from the file).
fn text_key(v: &Tree) -> Option<String> {
    match v.as_str() {
        Some(s) if !s.is_empty() => Some(s.to_string()),
        _ => None,
    }
}

/// Whether a library part is one railingPartsOnTheirLine sets at zero (its owner a railing, post, panel, baluster, connection or
/// finish, not a curtain wall or stair, and standing above or below zero).
fn railing_part_stale(o: &Tree) -> bool {
    let Some(kind) = o.get("owner").get("kind").as_str() else { return false };
    let words = ["rail", "post", "panel", "baluster", "connection", "finish"];
    let z = o.get("position").get("z").as_f64();
    words.iter().any(|w| kind.contains(w)) && !kind.contains("curtain") && !kind.contains("stair") && matches!(z, Some(z) if z != 0.0 && !z.is_nan())
}

/// The structure the frame stages (beams, stairs, railings) read: post_structure's structure, from the library parts as they are
/// (borrowed; copied only where a fix-up changes them). The callers that need the parts after the frame stages keep their own.
pub fn frame_structure_of(attributes: &Tree, construction: &Tree, structure_raw: &Tree, lp: &Tree) -> Tree {
    let placed = place_attached_nodes(structure_raw, construction.get("slabs"), construction.get("walls"));
    // the frame stages read only the library parts' objects: the openings' sills (openings_above_their_story) change doors and
    // windows alone, so they are not built here, and the objects are copied only when a railing part's fix-up changes them
    let fixed_objects: Option<Tree> = if arr(lp.get("objects")).iter().any(railing_part_stale) {
        let mut t = Tree::Obj(Vec::new());
        set_field(&mut t, "objects", Tree::Arr(railing_fixed_objects(lp)));
        Some(t)
    } else {
        None
    };
    let parts = fixed_objects.as_ref().unwrap_or(lp).get("objects");
    with_railing_node_points(&with_walk_steps(&with_flight_steps(&placed, parts), parts), parts)
}

/// readArchicad's railingPartsOnTheirLine (read.ts): a railing's part whose owner is a railing, post, panel, baluster,
/// connection or finish (not a curtain wall or stair) and that stands above zero is set at zero.
/// The library parts' objects with each railing part that stands above or below zero set at zero (see railing_parts_on_their_line).
fn railing_fixed_objects(lp: &Tree) -> Vec<Tree> {
    arr(lp.get("objects"))
        .iter()
        .map(|o| {
            if !railing_part_stale(o) {
                return o.clone();
            }
            // {...o.position, z: 0}: the position's fields in their order, z set at its slot
            let mut pos = o.get("position").clone();
            set_field(&mut pos, "z", Tree::Num(0.0));
            let mut out = o.clone();
            set_field(&mut out, "position", pos);
            out
        })
        .collect()
}

pub fn railing_parts_on_their_line(lp: Tree) -> Tree {
    if !arr(lp.get("objects")).iter().any(railing_part_stale) {
        return lp;
    }
    let objects = railing_fixed_objects(&lp);
    let mut out = lp;
    set_field(&mut out, "objects", Tree::Arr(objects));
    out
}

/// Sets a field of an object Tree in place (its slot when it has the key, else appended), as `{...o, key: v}` does.
fn set_field(t: &mut Tree, key: &str, v: Tree) {
    if let Tree::Obj(fields) = t {
        if let Some(slot) = fields.iter_mut().find(|(k, _)| k.as_str() == key) {
            slot.1 = v;
        } else {
            fields.push((key.to_string().into(), v));
        }
    }
}

/// readArchicad's openingsAboveTheirStory (read.ts): an opening whose sill is set from its wall's base is re-measured from its
/// story's level (its sill, head and sillFrom, as `{...o, sill, head: sill + height, sillFrom: "story"}`).
pub fn openings_above_their_story(lp: Tree, construction: &Tree, attributes: &Tree) -> Tree {
    let doors = arr(lp.get("doors"));
    let windows = arr(lp.get("windows"));
    let from_wall = |o: &Tree| o.get("sillFrom").as_str() == Some("wall");
    if !doors.iter().any(from_wall) && !windows.iter().any(from_wall) {
        return lp;
    }
    // Map(stories' guid → level): the last one for a guid; a level that is not a number reads as undefined
    let mut levels: HashMap<String, Option<f64>> = HashMap::new();
    for s in arr(attributes.get("stories")) {
        if let Some(g) = s.get("guid").as_str() {
            levels.insert(g.to_string(), s.get("level").as_f64());
        }
    }
    // Map(construction walls' guid → wall): the last one for a guid
    let mut walls: HashMap<String, &Tree> = HashMap::new();
    for w in arr(construction.get("walls")) {
        if let Some(g) = w.get("guid").as_str() {
            walls.insert(g.to_string(), w);
        }
    }
    let level_of = |floor: &Tree| -> Option<f64> { text_key(floor).and_then(|f| levels.get(&f).copied().flatten()) };
    let lift = |o: &Tree| -> Tree {
        let w = if from_wall(o) { text_key(o.get("wall")).and_then(|k| walls.get(&k).copied()) } else { None };
        let home = w.and_then(|w| if truthy(w.get("floor")) { level_of(w.get("floor")) } else { None });
        let (Some(w), Some(home)) = (w, home) else { return o.clone() };
        let own = if truthy(o.get("floor")) { level_of(o.get("floor")).unwrap_or(home) } else { home };
        let sill = o.get("sill").as_f64().unwrap_or(f64::NAN) + home + w.get("bottomOffset").as_f64().unwrap_or(f64::NAN) - own;
        let mut out = o.clone();
        set_field(&mut out, "sill", Tree::Num(sill));
        set_field(&mut out, "head", Tree::Num(sill + o.get("height").as_f64().unwrap_or(f64::NAN)));
        set_field(&mut out, "sillFrom", Tree::Str("story".into()));
        out
    };
    let mut out = lp;
    let doors: Vec<Tree> = arr(out.get("doors")).iter().map(lift).collect();
    let windows: Vec<Tree> = arr(out.get("windows")).iter().map(lift).collect();
    set_field(&mut out, "doors", Tree::Arr(doors));
    set_field(&mut out, "windows", Tree::Arr(windows));
    out
}

/// The numbers of a list as a packed number array (a plain number[] crosses packed, Tree::Nums).
fn nums_tree(v: &Tree) -> Tree {
    Tree::Nums(v.nums().unwrap_or_default())
}

/// `{...v}` for an object field: a copy of the object, or {} where it is absent.
fn spread(v: &Tree) -> Tree {
    match v {
        Tree::Obj(_) => v.clone(),
        _ => Tree::Obj(Vec::new()),
    }
}

/// A point's coordinates as a list of numbers (x, y, then z where asked).
fn coords(p: &Tree, keys: &[&str]) -> Tree {
    Tree::Nums(keys.iter().map(|k| p.get(k).as_f64().unwrap_or(f64::NAN)).collect())
}

/// gdlRoute.ts's hostRead: the read's fields the library reads (see gdl_host's Library::new).
pub fn host_read_of(arch: &ArchRead) -> Tree {
    host_read_fields(arch, true, true)
}

/// The host read for a file with no library (the placed stages' stairs and railings, objects and materials, which their
/// readers take): the library's own fields (attributes, walls, library parts, Model View Options) are left out, since
/// Library::new, which reads them, is not built without a library. host_read_of's fields otherwise, in the same order.
pub fn host_read_for_stages(arch: &ArchRead) -> Tree {
    host_read_fields(arch, false, true)
}

/// The host read for a file with no library: host_read_for_stages without the objects, which the placed stage makes from the
/// file's library parts as it goes (component_globals::placed_list_picked), so the picked objects are not held through the
/// doors. Every other field is as it is there. (With a library the GDL host reads the objects through its Library, so the
/// read keeps them: host_read_of.)
pub fn host_read_without_objects(arch: &ArchRead) -> Tree {
    host_read_fields(arch, false, false)
}

fn host_read_fields(arch: &ArchRead, library: bool, with_objects: bool) -> Tree {
    let lp = &arch.libparts;
    let walls: Vec<Tree> = if !library {
        Vec::new()
    } else {
        arr(arch.construction.get("walls"))
            .iter()
            .map(|w| {
                let centre = w.get("centre");
                Obj::new()
                    .set("guid", w.get("guid").clone())
                    .set("begin", coords(w.get("begin"), &["x", "y"]))
                    .set("end", coords(w.get("end"), &["x", "y"]))
                    .set("thickness", w.get("thickness").clone())
                    .set("centre", if truthy(centre) { coords(centre, &["x", "y"]) } else { Tree::Null })
                    .set("bottomOffset", w.get("bottomOffset").clone())
                    .set("topFloor", w.get("topFloor").clone())
                    .set("floor", w.get("floor").clone())
                    .set("topOffset", w.get("topOffset").clone())
                    .set("height", w.get("height").clone())
                    .into()
            })
            .collect()
    };
    let library_parts: Vec<Tree> = if !library {
        Vec::new()
    } else {
        arr(lp.get("libraryParts"))
            .iter()
            .map(|p| Obj::new().set("fileName", p.get("fileName").clone()).set("content", p.get("content").clone()).set("mainGuid", p.get("mainGuid").clone()).into())
            .collect()
    };
    let stairs: Vec<Tree> = arr(arch.structure.get("stairs")).iter().map(stair_pick).collect();
    let railings: Vec<Tree> = arr(arch.structure.get("railings")).iter().map(rail_pick).collect();
    let curtain_walls: Vec<Tree> = arr(arch.structure.get("curtainWalls"))
        .iter()
        .map(|w| {
            Tree::Arr(
                arr(w.get("panels"))
                    .iter()
                    .map(|p| {
                        let polygon = match p.get("polygon") {
                            poly @ Tree::Arr(_) => Tree::Arr(arr(poly).iter().map(|q| coords(q, &["x", "y", "z"])).collect()),
                            _ => Tree::Null,
                        };
                        Obj::new().set("guid", p.get("guid").clone()).set("polygon", polygon).into()
                    })
                    .collect(),
            )
        })
        .collect();
    let objects: Vec<Tree> = if with_objects { arr(lp.get("objects")).iter().map(|o| object_pick(o, &arch.table)).collect() } else { Vec::new() };
    let materials: Vec<Tree> = arr(arch.attributes.get("buildingMaterials"))
        .iter()
        .map(|b| Tree::Arr(vec![b.get("index").clone(), b.get("surface").clone().or_null()]))
        .collect();
    let mut out = Obj::new();
    if library {
        out = out.set("attributes", arch.attributes.clone());
    }
    out = out.set("walls", Tree::Arr(walls)).set("libraryParts", Tree::Arr(library_parts));
    if library {
        out = out.set("modelViewOptions", arch.model_view_options.clone());
    }
    out.set("stairs", Tree::Arr(stairs))
        .set("railings", Tree::Arr(railings))
        .set("curtainWalls", Tree::Arr(curtain_walls))
        .set("objects", Tree::Arr(objects))
        .set("materials", Tree::Arr(materials))
        .into()
}

/// An undefined field reads as null in hostRead's `?? null` (the wire keeps null).
trait OrNull {
    fn or_null(self) -> Tree;
}

impl OrNull for Tree {
    fn or_null(self) -> Tree {
        match self {
            Tree::Undefined => Tree::Null,
            v => v,
        }
    }
}

/// hostRead's stairPick: a stair's placement, step lines, treads, risers and structures (the GUIDs, as text), stringers,
/// tread outlines and thicknesses.
fn stair_pick(s: &Tree) -> Tree {
    let pl = s.get("placement");
    let placement = if truthy(pl) { Obj::new().set("origin", coords(pl.get("origin"), &["x", "y", "z"])).set("matrix", nums_tree(pl.get("matrix"))).into() } else { Tree::Null };
    let step_lines: Vec<f64> = arr(s.get("stepLines")).iter().flat_map(|l| [l.get("a").get("x").as_f64(), l.get("a").get("y").as_f64(), l.get("b").get("x").as_f64(), l.get("b").get("y").as_f64()]).map(|x| x.unwrap_or(f64::NAN)).collect();
    let tread_outlines = match s.get("treadOutlines") {
        Tree::Arr(outlines) => Tree::Arr(
            outlines
                .iter()
                .map(|o| match o {
                    Tree::Arr(ps) => Tree::Nums(ps.iter().flat_map(|p| [p.get("x").as_f64().unwrap_or(f64::NAN), p.get("y").as_f64().unwrap_or(f64::NAN)]).collect()),
                    _ => Tree::Null,
                })
                .collect(),
        ),
        _ => Tree::Undefined,
    };
    Obj::new()
        .set("placement", placement)
        .set("stepLines", Tree::Nums(step_lines))
        .set("treads", Tree::Arr(arr(s.get("treads")).to_vec()))
        .set("risers", Tree::Arr(arr(s.get("risers")).to_vec()))
        .set("structures", Tree::Arr(arr(s.get("structures")).to_vec()))
        .set("stringers", s.get("stringers").clone())
        .set("treadOutlines", tread_outlines)
        .set("treadThickness", spread(s.get("treadThickness")))
        .set("riserThickness", spread(s.get("riserThickness")))
        .set("riserSlant", spread(s.get("riserSlant")))
        .into()
}

/// hostRead's railPick: a railing's placed flag, nodes, its component, node, rail and part fields and its heights.
fn rail_pick(r: &Tree) -> Tree {
    let nodes: Vec<Tree> = arr(r.get("nodes")).iter().map(|n| if truthy(n) { coords(n, &["x", "y", "z"]) } else { Tree::Null }).collect();
    let segment_heights = match r.get("segmentHeights") {
        v @ Tree::Arr(_) | v @ Tree::Nums(_) => nums_tree(v),
        _ => Tree::Arr(Vec::new()),
    };
    let segment_raises = match r.get("segmentRaises") {
        v @ Tree::Arr(_) | v @ Tree::Nums(_) => nums_tree(v),
        _ => Tree::Arr(Vec::new()),
    };
    Obj::new()
        .set("placed", Tree::Bool(!matches!(r.get("placement"), Tree::Null | Tree::Undefined)))
        .set("nodes", Tree::Arr(nodes))
        .set("componentSegment", spread(r.get("componentSegment")))
        .set("nodeParts", spread(r.get("nodeParts")))
        .set("partRails", spread(r.get("partRails")))
        .set("parts", spread(r.get("parts")))
        .set("segmentHeights", segment_heights)
        .set("segmentRaises", segment_raises)
        .set("railHeights", spread(r.get("railHeights")))
        .into()
}

/// hostRead's objectPick: a placed element's owner, position, angle, library file and its parameters as numbers.
pub(crate) fn object_pick(o: &Tree, table: &PartTable) -> Tree {
    let owner = o.get("owner");
    let owner_t = if truthy(owner) { Tree::Arr(vec![owner.get("kind").clone(), owner.get("guid").clone()]) } else { Tree::Null };
    let lib = table.lib_part(o);
    let lib_t = if truthy(lib) { Obj::new().set("fileName", lib.get("fileName").clone()).set("subtype", lib.get("subtype").clone()).into() } else { Tree::Null };
    Obj::new()
        .set("owner", owner_t)
        .set("pos", coords(o.get("position"), &["x", "y", "z"]))
        .set("angle", o.get("angle").clone())
        .set("lib", lib_t)
        .set("params", params_pairs(&table.params(o)))
        .into()
}

/// [name, value] pairs of a placed element's parameters: the value where it is a finite number, else null.
fn params_pairs(params: &Tree) -> Tree {
    Tree::Arr(
        arr(params)
            .iter()
            .map(|p| {
                let v = match p.get("value") {
                    Tree::Num(x) if x.is_finite() => Tree::Num(*x),
                    _ => Tree::Null,
                };
                Tree::Arr(vec![p.get("name").clone(), v])
            })
            .collect(),
    )
}

/// gdlRoute.ts's recordOf for one placed part: a door or window (`opening`) or an object or lamp.
pub fn record_of(o: &Tree, opening: bool, table: &PartTable) -> Tree {
    let params_v = table.params(o);
    let params = arr(&params_v);
    let lib = table.lib_part(o);
    let (lib_part, lib_t) = if truthy(lib) {
        (
            Obj::new().set("fileName", lib.get("fileName").clone()).set("mainGuid", lib.get("mainGuid").clone()).set("revisionGuid", lib.get("revisionGuid").clone()).set("subtype", lib.get("subtype").clone()).into(),
            Obj::new().set("fileName", lib.get("fileName").clone()).set("subtype", lib.get("subtype").clone()).into(),
        )
    } else {
        (Tree::Null, Tree::Null)
    };
    let gdl_params: Vec<Tree> = params.iter().map(|p| Obj::new().set("name", p.get("name").clone()).set("value", p.get("value").clone()).set("dims", p.get("dims").clone()).into()).collect();
    let mut base = Obj::new()
        .set("opening", Tree::Bool(opening))
        .set("guid", o.get("guid").clone())
        .set("floor", o.get("floor").clone())
        .set("libPart", lib_part)
        .set("lib", lib_t)
        .set("gdlParams", Tree::Arr(gdl_params))
        .set("params", params_pairs(&table.params(o)))
        .set("mirrored", o.get("mirrored").clone());
    if opening {
        let (frame, frame_as_wall) = frame_setting(&params_v);
        base = base
            .set("owner", Tree::Null)
            .set("pos", Tree::Null)
            .set("angle", Tree::Num(0.0))
            .set("a", Tree::Num(0.0))
            .set("b", Tree::Num(0.0))
            .set("height", o.get("height").clone())
            .set("wall", o.get("wall").clone())
            .set("width", o.get("width").clone())
            .set("along", o.get("along").clone())
            .set("anchor", o.get("anchor").clone())
            .set("sill", o.get("sill").clone())
            .set("otherSide", o.get("otherSide").clone())
            .set("refSide", o.get("refSide").clone())
            .set("frame", Tree::Num(frame))
            .set("frameAsWall", Tree::Bool(frame_as_wall))
            .set("reveal", o.get("reveal").clone())
            .set("revealDepthFromSide", o.get("revealDepthFromSide").clone())
            .set("jambDepth", o.get("jambDepth").clone())
            .set("jambDepth2", o.get("jambDepth2").clone())
            .set("jambDepthHead", o.get("jambDepthHead").clone())
            .set("jambDepthSill", o.get("jambDepthSill").clone());
    } else {
        let owner = o.get("owner");
        base = base
            .set("owner", if truthy(owner) { Tree::Arr(vec![owner.get("kind").clone(), owner.get("guid").clone()]) } else { Tree::Null })
            .set("pos", coords(o.get("position"), &["x", "y", "z"]))
            .set("angle", o.get("angle").clone())
            .set("a", o.get("a").clone())
            .set("b", o.get("b").clone())
            .set("height", o.get("height").clone());
    }
    base.into()
}

/// The placed parts of the read in readArchicad's order: doors, windows, objects, lamps (the opening flag for the first two).
pub fn parts_of<'l>(arch: &'l ArchRead) -> Vec<(&'l Tree, bool)> {
    let lp = &arch.libparts;
    let mut out = Vec::new();
    for o in arr(lp.get("doors")) {
        out.push((o, true));
    }
    for o in arr(lp.get("windows")) {
        out.push((o, true));
    }
    for o in arr(lp.get("objects")) {
        out.push((o, false));
    }
    for o in arr(lp.get("lamps")) {
        out.push((o, false));
    }
    out
}

/// The library files the host reads, as readArchicad's gsm files go over (gdlRoute.ts's files: fileName, guid, library, and
/// the bytes beside them).
pub fn files_of(library: &[OwnedLibFile]) -> (Vec<Tree>, Vec<&[u8]>) {
    let mut trees = Vec::new();
    let mut bytes = Vec::new();
    for f in library.iter().filter(|f| f.gsm.is_some()) {
        trees.push(Obj::new().set("fileName", Tree::Str16(f.file_name.clone())).set("guid", guid_hex(&f.guid)).set("library", f.library.clone().map_or(Tree::Null, Tree::Str16)).into());
        bytes.push(f.gsm.as_deref().unwrap_or(&[]));
    }
    (trees, bytes)
}

/// The runs of the placed parts of an arch read, the way op 480 makes them from the TypeScript's host input.
pub fn part_runs(arch: &ArchRead) -> Tree {
    let parts = parts_of(arch);
    let Some(library) = &arch.library else {
        return Tree::Arr(vec![Tree::Null; parts.len()]);
    };
    let read = host_read_of(arch);
    let (files, bytes) = files_of(library);
    let lib = Library::new(&read, &files, &bytes);
    let records: Vec<Tree> = parts.iter().map(|(o, opening)| record_of(o, *opening, &arch.table)).collect();
    Tree::Arr(run_each(&lib, &records))
}

/// Probe operation 435: partRuns([file, wanted]) (see the module comment).
pub fn probe(input: &Tree) -> R<Tree> {
    let file = input.get("file").as_bytes().ok_or("the file is not bytes")?;
    let wanted = wanted_of(input.get("wanted"));
    let gathered = objects_in_file(file, wanted.as_ref())?;
    let objects = Objects::from_gathered(&gathered);
    let arch = arch_read(&objects)?;
    if truthy(input.get("railings")) {
        return Ok(arch.structure.get("railings").clone());
    }
    if truthy(input.get("stairs")) {
        return Ok(arch.structure.get("stairs").clone());
    }
    Ok(part_runs(&arch))
}
