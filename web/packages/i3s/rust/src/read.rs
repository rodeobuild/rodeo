//! @rodeo.build/i3s's reader (../src/read.ts) step for step: a Scene Layer Package (a zip of the layer's JSON and binary
//! resources) into a MeshFile Value, the same to the bit. The nodes (node pages, or each node's index document), the leaves
//! walked from the root, the uncompressed mesh and point buffers, and the placement of each vertex are here; the zip and
//! gzip are rodeo-codecs', the placement is rodeo-3dtiles'. A JavaScript error the TypeScript would throw as its own (a
//! null property read, a JSON syntax error) is handed over (`hand`), so the TypeScript throws it.

use rodeo_3dtiles::jsx::{cat, get, hand, is, number_of, number_or_zero, string_of, truthy, u, vec3, R};
use rodeo_3dtiles::{apply_point, ecef_of, enu_matrix, Mat};
use rodeo_codecs::gzip::gunzip;
use rodeo_codecs::unzip::{unzip, Zip};
use rodeo_format::json::{self, J};
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

/// A node key or a warning's or a name's text, as UTF-16 (a key can come from a file's ids, so it keeps a lone surrogate).
type K = Vec<u16>;

/// Web Mercator's spatial references (EPSG 3857 and Esri's older ids for it)
const MERCATOR: [f64; 4] = [3857.0, 102100.0, 102113.0, 900913.0];
/// Web Mercator's sphere radius (m)
const EARTH_RADIUS: f64 = 6378137.0;

/// `x ?? {}`
fn or_empty(j: Option<&J>) -> J {
    match j {
        None | Some(J::Null) => J::Obj(Vec::new()),
        Some(v) => v.clone(),
    }
}

/// `String(x ?? d)`
fn str_or(j: Option<&J>, d: &str) -> K {
    match j {
        None | Some(J::Null) => u(d),
        Some(v) => string_of(v),
    }
}

/// `Number(x ?? d)`
fn num_or(j: Option<&J>, d: f64) -> f64 {
    match j {
        None | Some(J::Null) => d,
        Some(v) => number_of(v),
    }
}

/// `Number(x)` where x may be undefined (NaN), while null gives 0.
fn num_nan(j: Option<&J>) -> f64 {
    match j {
        None => f64::NAN,
        Some(v) => number_of(v),
    }
}

/// `x[i]` for a number i: an array's item, an object's member under the key String(i), a string's unit. A null (or none)
/// reads as none, since every use is `?? null` or `?.`.
fn at_index(x: &J, i: f64) -> Option<J> {
    let found = match x {
        J::Arr(items) => {
            if i >= 0.0 && i.fract() == 0.0 && i < items.len() as f64 {
                Some(items[i as usize].clone())
            } else {
                None
            }
        }
        J::Obj(kv) => {
            let key = u(&js::num_to_string(i));
            kv.iter().find(|(k, _)| *k == key).map(|(_, v)| v.clone())
        }
        J::Str(s) => {
            if i >= 0.0 && i.fract() == 0.0 && i < s.len() as f64 {
                Some(J::Str(vec![s[i as usize]]))
            } else {
                None
            }
        }
        _ => None,
    };
    match found {
        Some(J::Null) | None => None,
        v => v,
    }
}

/// Whether `x?.length` is truthy: an array's or a string's length, an object's own `length` member, nothing for others.
fn has_length(j: Option<&J>) -> R<bool> {
    Ok(match j {
        None | Some(J::Null) => false,
        Some(J::Arr(items)) => !items.is_empty(),
        Some(J::Str(s)) => !s.is_empty(),
        Some(J::Obj(_)) => truthy(get(j.unwrap_or(&J::Null), "length")?),
        Some(_) => false,
    })
}

/// I3S's byte size of a value type (a name the file gives that is not one of these reads as 0, as undefined does).
fn type_bytes(t: &[u16]) -> f64 {
    let names: [(&str, f64); 9] = [
        ("Float32", 4.0),
        ("Float64", 8.0),
        ("UInt8", 1.0),
        ("UInt16", 2.0),
        ("UInt32", 4.0),
        ("UInt64", 8.0),
        ("Int16", 2.0),
        ("Int32", 4.0),
        ("Int64", 8.0),
    ];
    names.iter().find(|(n, _)| is(t, n)).map_or(0.0, |(_, b)| *b)
}

/// `EPSG\/0\/(\d+)$` of String(crs ?? ""): the digits at the end, after "EPSG/0/", as a number (0 when there are none).
fn wkid_of(crs: Option<&J>) -> f64 {
    let units = str_or(crs, "");
    let mut start = units.len();
    while start > 0 && (b'0' as u16..=b'9' as u16).contains(&units[start - 1]) {
        start -= 1;
    }
    let prefix: Vec<u16> = u("EPSG/0/");
    if start == units.len() || start < prefix.len() || units[start - prefix.len()..start] != prefix[..] {
        return 0.0;
    }
    let digits: String = units[start..].iter().map(|&c| c as u8 as char).collect();
    digits.parse::<f64>().unwrap_or(0.0)
}

/// The page number a resource name holds (`nodepages/N.json`, or its .gz), or none.
fn page_number(name: &str) -> Option<f64> {
    let rest = name.strip_prefix("nodepages/")?;
    let digits = rest.strip_suffix(".json.gz").or_else(|| rest.strip_suffix(".json"))?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<f64>().ok()
}

/// A node's centre: its oriented box's centre (pages) or its bounding sphere's centre (index documents).
fn centre_of(node: &J) -> R<Option<[f64; 3]>> {
    let center = match get(node, "obb")? {
        None | Some(J::Null) => None,
        Some(o) => get(o, "center")?,
    };
    if let Some(c) = vec3(center) {
        return Ok(Some(c));
    }
    match get(node, "mbs")? {
        None | Some(J::Null) => Ok(None),
        Some(J::Arr(items)) => Ok(if items.len() >= 3 {
            Some([number_of(&items[0]), number_of(&items[1]), number_of(&items[2])])
        } else {
            None
        }),
        Some(J::Str(_)) => Ok(None),
        Some(_) => Err(hand("node.mbs.slice is not a function")),
    }
}

/// The keys of a node's children: its children array (each entry's id, or the last part of its href), else the children
/// its node page holds, when it has a child count and the layer has pages.
fn child_keys(node: &J, pages: bool, per_page: f64, last_page: f64) -> R<Vec<K>> {
    if let Some(J::Arr(items)) = get(node, "children")? {
        let mut out = Vec::with_capacity(items.len());
        for c in items {
            let key = match c {
                J::Obj(_) | J::Arr(_) => match get(c, "id")? {
                    None | Some(J::Null) => {
                        let href = match get(c, "href")? {
                            None | Some(J::Null) => Vec::new(),
                            Some(h) => string_of(h),
                        };
                        href.rsplit(|&x| x == b'/' as u16).next().unwrap_or(&[]).to_vec()
                    }
                    Some(id) => string_of(id),
                },
                other => string_of(other),
            };
            out.push(key);
        }
        return Ok(out);
    }
    let child_count = get(node, "childCount")?;
    if truthy(child_count) && pages {
        // a child whose page the package does not hold has no node, so only the children on the pages it holds are named:
        // a count past them would run for minutes (or out of memory) on a file that gives a huge childCount
        if !(per_page > 0.0) || !per_page.is_finite() {
            return Ok(Vec::new());
        }
        let first = num_nan(get(node, "firstChild")?);
        let reach = (last_page + 1.0) * per_page - first;
        let held = if reach.is_nan() { 0.0 } else { js::max(0.0, reach.ceil()) };
        let count = js::max(0.0, js::min(number_of(child_count.unwrap_or(&J::Null)).floor(), held));
        let len = if count.is_nan() { 0.0 } else { count };
        let mut out = Vec::new();
        let mut k = 0.0;
        while k < len {
            out.push(u(&js::num_to_string(first + k)));
            k += 1.0;
        }
        return Ok(out);
    }
    Ok(Vec::new())
}

/// The layer's zip entries: each name with its index (a name the zip holds twice is read at its last entry, as a Map keeps it).
struct Entries<'a> {
    zip: Zip<'a>,
    names: Vec<String>,
    at: HashMap<String, usize>,
}

impl<'a> Entries<'a> {
    fn has(&self, name: &str) -> bool {
        self.at.contains_key(name)
    }

    /// One entry's bytes, gunzipped when they start with the gzip magic.
    fn one(&self, name: &str) -> R<Option<Vec<u8>>> {
        let Some(&i) = self.at.get(name) else {
            return Ok(None);
        };
        let b = self.zip.read_at(i).map_err(|e| u(&e))?;
        if b.len() >= 2 && b[0] == 0x1f && b[1] == 0x8b {
            gunzip(&b).map(Some).map_err(|e| u(&e))
        } else {
            Ok(Some(b))
        }
    }

    /// resourceOf: the file as named, or its .gz.
    fn resource(&self, path: &[u16]) -> R<Option<Vec<u8>>> {
        let Ok(p) = String::from_utf16(path) else {
            return Ok(None);
        };
        if let Some(b) = self.one(&p)? {
            return Ok(Some(b));
        }
        self.one(&format!("{p}.gz"))
    }
}

/// jsonOf: JSON.parse of the bytes as UTF-8 (a byte order mark dropped); a syntax error is the TypeScript's own.
fn json_of(bytes: &[u8]) -> R<J> {
    let text = js::decode_utf8(bytes);
    let units: Vec<u16> = text.encode_utf16().collect();
    json::parse(&units).ok_or_else(|| hand("a JSON syntax error"))
}

/// The point or mesh a node's placement gives: a geographic layer's offsets in degrees and metres, a Mercator layer's
/// scaled plan, or the layer's own coordinates.
struct Placer {
    geographic: bool,
    l: Option<Mat>,
    rc: Option<[f64; 3]>,
    mercator: bool,
    shrink: f64,
}

impl Placer {
    /// `at(dx, dy, dz)` of read.ts, for a node whose centre is `c`.
    fn at(&self, c: [f64; 3], dx: f64, dy: f64, dz: f64) -> [f64; 3] {
        if self.geographic {
            if let Some(l) = &self.l {
                let lon = (c[0] + dx) * (PI / 180.0);
                let lat = (c[1] + dy) * (PI / 180.0);
                let p = ecef_of(lon, lat, c[2] + dz);
                return apply_point(l, p[0], p[1], p[2]);
            }
        }
        if self.mercator {
            if let Some(r) = self.rc {
                return [r[0] + (c[0] + dx - r[0]) * self.shrink, r[1] + (c[1] + dy - r[1]) * self.shrink, c[2] + dz];
            }
        }
        [c[0] + dx, c[1] + dy, c[2] + dz]
    }
}

/// `skipped[kind] = (skipped[kind] ?? 0) + 1`, in the order each kind first came.
fn skip(skipped: &mut Vec<(K, f64)>, kind: K) {
    match skipped.iter_mut().find(|(k, _)| *k == kind) {
        Some(slot) => slot.1 += 1.0,
        None => skipped.push((kind, 1.0)),
    }
}

/// The reader's state: the zip's entries, whether the nodes are in pages, and the caches of the pages and the documents.
struct Reader<'a> {
    entries: Entries<'a>,
    pages: bool,
    per_page: f64,
    last_page: f64,
    page_cache: HashMap<String, J>,
    doc_cache: HashMap<K, Option<J>>,
}

impl<'a> Reader<'a> {
    /// nodeAt(key): the node a key names, or none (a null or missing node; a falsy value is returned as it is).
    fn node_at(&mut self, key: &K) -> R<Option<J>> {
        if !self.pages {
            if !self.doc_cache.contains_key(key) {
                let mut path = u("nodes/");
                path.extend_from_slice(key);
                path.extend(u("/3dNodeIndexDocument.json"));
                let doc = match self.entries.resource(&path)? {
                    Some(b) => match json_of(&b)? {
                        J::Null => None,
                        j => Some(j),
                    },
                    None => None,
                };
                self.doc_cache.insert(key.clone(), doc);
            }
            return Ok(self.doc_cache[key].clone());
        }
        let i = js::to_number(&String::from_utf16_lossy(key));
        let page = (i / self.per_page).floor();
        let page_key = js::num_to_string(page);
        if !self.page_cache.contains_key(&page_key) {
            let name = u(&format!("nodepages/{page_key}.json"));
            let nodes = match self.entries.resource(&name)? {
                Some(b) => {
                    let doc = json_of(&b)?;
                    match get(&doc, "nodes")? {
                        None | Some(J::Null) => J::Arr(Vec::new()),
                        Some(v) => v.clone(),
                    }
                }
                None => J::Arr(Vec::new()),
            };
            self.page_cache.insert(page_key.clone(), nodes);
        }
        Ok(at_index(&self.page_cache[&page_key], i % self.per_page))
    }

    /// The leaves (nodes with no children) walked from the root, in the order the stack walk meets them.
    fn leaves(&mut self, root_key: &K) -> R<Vec<(K, J)>> {
        let mut leaves: Vec<(K, J)> = Vec::new();
        let mut seen: HashSet<K> = HashSet::new();
        let mut stack: Vec<K> = vec![root_key.clone()];
        while let Some(key) = stack.pop() {
            if !seen.insert(key.clone()) {
                continue;
            }
            let Some(node) = self.node_at(&key)? else {
                continue;
            };
            if !truthy(Some(&node)) {
                continue;
            }
            let kids = child_keys(&node, self.pages, self.per_page, self.last_page)?;
            if kids.is_empty() {
                leaves.push((key, node));
            } else {
                stack.extend(kids);
            }
        }
        Ok(leaves)
    }
}

fn text_value(units: &[u16]) -> Value {
    match String::from_utf16(units) {
        Ok(s) => Value::Str(s),
        Err(_) => Value::Str16(units.to_vec()),
    }
}

/// A Scene Layer Package as a MeshFile Value (read.ts's readI3s), the same to the bit.
pub fn read_i3s_units(bytes: &[u8], name: &[u16]) -> R<Value> {
    let zip = unzip(bytes).map_err(|_| cat(&[name, &u(" is not a Scene Layer Package (.slpk): it is not a zip archive")]))?;
    let names: Vec<String> = zip.names().iter().map(|s| s.to_string()).collect();
    let mut at: HashMap<String, usize> = HashMap::new();
    for (i, n) in names.iter().enumerate() {
        at.insert(n.clone(), i);
    }
    let entries = Entries { zip, names, at };
    let layer_bytes = match entries.resource(&u("3dSceneLayer.json"))? {
        Some(b) => b,
        None => return Err(cat(&[name, &u(" has no 3dSceneLayer.json: it is not an I3S scene layer package")])),
    };
    let layer = json_of(&layer_bytes)?;
    let store = or_empty(get(&layer, "store")?);
    let index = or_empty(get(&store, "index")?);
    let per_page = num_or(get(&index, "nodesPerPage")?, 64.0);
    let sr = or_empty(get(&layer, "spatialReference")?);
    let wkid = {
        let latest = get(&sr, "latestWkid")?;
        let v = match latest {
            None | Some(J::Null) => get(&sr, "wkid")?,
            l => l,
        };
        num_or(v, 0.0)
    };
    let vertex_wkid = {
        let w = wkid_of(get(&store, "vertexCRS")?);
        if w != 0.0 {
            w
        } else {
            wkid
        }
    };
    let geographic = vertex_wkid == 4326.0 || vertex_wkid == 4490.0;
    let layer_type = str_or(get(&layer, "layerType")?, "");
    let schema = or_empty(get(&store, "defaultGeometrySchema")?);
    let geometry_definitions = match get(&layer, "geometryDefinitions")? {
        None | Some(J::Null) => J::Arr(Vec::new()),
        Some(v) => v.clone(),
    };
    let pages = entries.has("nodepages/0.json") || entries.has("nodepages/0.json.gz");
    let mut header_bytes = 0.0;
    match get(&schema, "header")? {
        None | Some(J::Null) => {}
        Some(J::Arr(items)) => {
            for h in items {
                header_bytes += match get(h, "type")? {
                    None => 0.0,
                    Some(t) => type_bytes(&string_of(t)),
                };
            }
        }
        Some(_) => return Err(hand("header.reduce is not a function")),
    }
    let mut warnings: Vec<K> = Vec::new();
    let mut skipped: Vec<(K, f64)> = Vec::new();
    // a layer's type says what its geometry is: points, or triangles (IntegratedMesh, 3DObject and their buildings)
    let known_type = is(&layer_type, "PointCloud") || is(&layer_type, "IntegratedMesh") || is(&layer_type, "3DObject");
    if !known_type {
        let shown = if layer_type.is_empty() { u("unknown") } else { layer_type.clone() };
        warnings.push(cat(&[&u("layer type "), &shown, &u(" read as a mesh layer")]));
    }
    // the highest page the package holds: the pages past it are missing, so their nodes are too
    let last_page = entries.names.iter().fold(-1.0, |top, n| match page_number(n) {
        Some(p) => js::max(top, p),
        None => top,
    });

    let mut reader = Reader { entries, pages, per_page, last_page, page_cache: HashMap::new(), doc_cache: HashMap::new() };
    let root_key: K = u(if pages { "0" } else { "root" });
    let leaves = reader.leaves(&root_key)?;
    if leaves.is_empty() {
        return Err(cat(&[name, &u(" has no nodes")]));
    }

    // the root's frame: a geographic layer's root centre (lon, lat degrees and height), and east-north-up there
    let root = reader.node_at(&root_key)?;
    let mut root_centre = match &root {
        Some(r) if truthy(Some(r)) => centre_of(r)?,
        _ => None,
    };
    if root_centre.is_none() {
        root_centre = centre_of(&leaves[0].1)?;
    }
    let l = match (geographic, root_centre) {
        (true, Some(rc)) => Some(enu_matrix(ecef_of((rc[0] * PI) / 180.0, (rc[1] * PI) / 180.0, rc[2]))),
        _ => None,
    };
    // Web Mercator stretches plan sizes by 1 / cos(latitude): a Mercator layer's x and y are scaled about the root's centre
    // by the cosine at its latitude, so its buildings come in at their true size (heights are metres already)
    let mercator = !geographic && MERCATOR.contains(&vertex_wkid) && root_centre.is_some();
    let shrink = match (mercator, root_centre) {
        (true, Some(rc)) => js::cos(2.0 * js::atan(js::exp(rc[1] / EARTH_RADIUS)) - PI / 2.0),
        _ => 1.0,
    };
    let placer = Placer { geographic, l, rc: root_centre, mercator, shrink };

    // each part is named by its leaf's key ("node <key>" on output)
    let mut parts: Vec<(K, Vec<f64>)> = Vec::new();
    let mut points: Vec<[f64; 3]> = Vec::new();
    let point_encoding = str_or(get(&schema, "encoding")?, "none");
    let mut textured = 0.0;
    for (key, node) in &leaves {
        let Some(centre) = centre_of(node)? else {
            skip(&mut skipped, u("node without a bounding box"));
            continue;
        };

        if is(&layer_type, "PointCloud") {
            if !is(&point_encoding, "none") && !point_encoding.is_empty() {
                let shown = if is(&point_encoding, "lepcc-xyz") { u("LEPCC") } else { point_encoding.clone() };
                skip(&mut skipped, cat(&[&shown, &u("-compressed node")]));
                continue;
            }
            let position = match get(&schema, "vertexAttributes")? {
                None | Some(J::Null) => None,
                Some(va) => match get(va, "position")? {
                    None | Some(J::Null) => None,
                    Some(p) => Some(p),
                },
            };
            let count = number_or_zero(get(node, "vertexCount")?);
            let value_type = match position {
                None => u("Float64"),
                Some(p) => str_or(get(p, "valueType")?, "Float64"),
            };
            let resource_id = match get(node, "resourceId")? {
                None | Some(J::Null) => key.clone(),
                Some(v) => string_of(v),
            };
            let path = cat(&[&u("nodes/"), &resource_id, &u("/geometries/0.bin")]);
            let data = match entries_resource(&reader, &path)? {
                Some(d) if count != 0.0 => d,
                _ => {
                    skip(&mut skipped, u("node without geometry"));
                    continue;
                }
            };
            // the positions are read as the type the layer names (Float32 or Float64; each coordinate is one read of that size)
            let float32 = if is(&value_type, "Float32") {
                true
            } else if is(&value_type, "Float64") {
                false
            } else {
                skip(&mut skipped, cat(&[&value_type, &u("-typed point positions")]));
                continue;
            };
            let bytes_of: usize = if float32 { 4 } else { 8 };
            let stride = bytes_of * 3;
            let coord = |o: usize| -> f64 {
                if float32 {
                    f32::from_le_bytes([data[o], data[o + 1], data[o + 2], data[o + 3]]) as f64
                } else {
                    f64::from_le_bytes([data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5], data[o + 6], data[o + 7]])
                }
            };
            let mut k = 0.0f64;
            while k < count && k * stride as f64 + stride as f64 <= data.len() as f64 {
                let base = (k as usize) * stride;
                let q = placer.at(centre, coord(base), coord(base + bytes_of), coord(base + 2 * bytes_of));
                points.push(q);
                k += 1.0;
            }
            continue;
        }

        // a mesh's geometry: pages name it through the layer's geometry definitions, whose buffers are the resource's files
        // in order (0.bin is the uncompressed one the spec requires; a Draco one is left to read.ts, which index.ts reads such
        // a layer with); an index document names it by href, with the layer's default schema and its header
        let data: Option<Vec<u8>>;
        let offset: f64;
        let vertex_count: f64;
        if pages {
            let mesh = or_empty(get(node, "mesh")?);
            let geo = or_empty(get(&mesh, "geometry")?);
            let definition = number_or_zero(get(&geo, "definition")?);
            let def = at_index(&geometry_definitions, definition);
            let buffers = match &def {
                None => None,
                Some(d) => get(d, "geometryBuffers")?,
            };
            let buffer = match buffers {
                None | Some(J::Null) => None,
                Some(b) => at_index(b, 0.0),
            };
            let buffer = match buffer {
                Some(b) if truthy(Some(&b)) && get(&b, "compressedAttributes")?.is_none() => b,
                _ => {
                    skip(&mut skipped, u("Draco-compressed node"));
                    continue;
                }
            };
            let resource = match get(&geo, "resource")? {
                None | Some(J::Null) => key.clone(),
                Some(v) => string_of(v),
            };
            let path = cat(&[&u("nodes/"), &resource, &u("/geometries/0.bin")]);
            data = entries_resource(&reader, &path)?;
            offset = number_or_zero(get(&buffer, "offset")?);
            // the node's count, or the buffer's own header when the node has none (some 1.8 leaves)
            let header_count = match &data {
                Some(d) if d.len() >= 4 => u32_at(d, 0),
                _ => 0.0,
            };
            let given = number_or_zero(get(&geo, "vertexCount")?);
            vertex_count = (if given != 0.0 && !given.is_nan() { given } else { header_count }).floor();
            // Draco data (its "DRAC" magic) in the uncompressed buffer's place, or in the second file when the first is missing
            // (a 1.8 file can hold only that, under an uncompressed definition)
            let draco = |d: &Option<Vec<u8>>| d.as_ref().is_some_and(|d| d.len() >= 4 && d[..4] == b"DRAC"[..]);
            if draco(&data) || (data.is_none() && draco(&entries_resource(&reader, &cat(&[&u("nodes/"), &resource, &u("/geometries/1.bin")]))?)) {
                skip(&mut skipped, u("Draco-compressed node"));
                continue;
            }
            if truthy(get(&mesh, "material")?) {
                textured += 1.0;
            }
        } else {
            let geometry_data = match get(node, "geometryData")? {
                None | Some(J::Null) => None,
                Some(g) => at_index(g, 0.0),
            };
            let href = match geometry_data {
                None => u("./geometries/0"),
                Some(first) => match get(&first, "href")? {
                    None | Some(J::Null) => u("./geometries/0"),
                    Some(h) => string_of(h),
                },
            };
            let trimmed: &[u16] = if href.len() >= 2 && href[0] == b'.' as u16 && href[1] == b'/' as u16 { &href[2..] } else { &href };
            let path = cat(&[&u("nodes/"), key, &u("/"), trimmed, &u(".bin")]);
            data = entries_resource(&reader, &path)?;
            offset = header_bytes;
            vertex_count = match &data {
                Some(d) if d.len() >= 4 => u32_at(d, 0),
                _ => 0.0,
            };
            if has_length(get(node, "textureData")?)? {
                textured += 1.0;
            }
        }
        let Some(data) = data else {
            skip(&mut skipped, u("node without geometry"));
            continue;
        };
        // an offset that is not a number (NaN reads from 0 in a DataView) or is negative is a short geometry, as is one past the data
        if !(offset >= 0.0) || offset + vertex_count * 12.0 > data.len() as f64 || vertex_count < 3.0 {
            skip(&mut skipped, u("node with a short geometry"));
            continue;
        }
        // a DataView reads at the whole part of its offset
        let base = offset.floor() as usize;
        let n = vertex_count as usize;
        let mut v: Vec<f64> = vec![0.0; n * 3];
        for k in 0..n {
            let o = base + k * 12;
            let q = placer.at(centre, f32_at(&data, o), f32_at(&data, o + 4), f32_at(&data, o + 8));
            v[k * 3] = q[0];
            v[k * 3 + 1] = q[1];
            v[k * 3 + 2] = q[2];
        }
        // a face is v's numbers 9f to 9f + 9 (the triangle of each three vertices), so the part's corners are v's first run
        let mut nf = 0;
        let mut t = 0;
        while t + 2 < n {
            nf += 1;
            t += 3;
        }
        v.truncate(nf * 9);
        parts.push((key.clone(), v));
    }

    if !skipped.is_empty() {
        warnings.push(u(&format!("left out: {}", join_skipped(&skipped))));
    }
    if textured > 0.0 {
        warnings.push(u(&format!("textures not applied on {} leaves", js::num_to_string(textured))));
    }
    if geographic && placer.l.is_some() {
        warnings.push(u("geographic layer (WGS 84): offsets in degrees and metres, moved to a local east-north-up frame at the root node's centre"));
    }
    if mercator {
        warnings.push(u(&format!(
            "Web Mercator layer (wkid {}): sizes across scaled by {} (the cosine of its latitude) to true metres about its centre",
            js::num_to_string(vertex_wkid),
            js::to_fixed(shrink, 4)
        )));
    } else if !geographic && wkid != 0.0 && !wkid.is_nan() {
        warnings.push(u(&format!("projected layer (wkid {}): coordinates are the layer's own, in metres", js::num_to_string(wkid))));
    }
    if parts.is_empty() && points.is_empty() {
        let kinds = join_skipped_or_none(&skipped);
        return Err(cat(&[name, &u(&format!(": no geometry could be read ({kinds})"))]));
    }

    let mut skipped_obj = Obj::new();
    for (k, n) in &skipped {
        let key = String::from_utf16(k).map_err(|_| hand("a skipped kind with a lone surrogate"))?;
        skipped_obj = skipped_obj.set(&key, *n);
    }
    let frame = Obj::new().set("mm", 1000.0).set("yUp", false);
    let common = Obj::new()
        .set("skipped", skipped_obj)
        .set("frame", frame)
        .set("warnings", Value::Arr(warnings.iter().map(|w| text_value(w)).collect()));
    let part_values: Vec<Value> = parts
        .into_iter()
        .map(|(k, xyz)| {
            let starts: Vec<u32> = (0..=xyz.len() / 9).map(|f| (f * 9) as u32).collect();
            Obj::new()
                .set("name", text_value(&cat(&[&u("node "), &k])))
                .set("xyz", Value::F64s(xyz))
                .set("starts", Value::U32s(starts))
                .into()
        })
        .collect();
    if !points.is_empty() {
        let point_values: Vec<Value> = points.iter().map(|p| Obj::new().set("at", Value::Nums(p.to_vec())).into()).collect();
        let top = Obj::new()
            .set("parts", Value::Arr(part_values))
            .set("groups", Value::Arr(Vec::new()))
            .set("instances", Value::Arr(Vec::new()))
            .set("points", Value::Arr(point_values));
        let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
        return Ok(common.set("parts", Value::Arr(Vec::new())).set("tree", tree).into());
    }
    Ok(common.set("parts", Value::Arr(part_values)).into())
}

/// A resource's bytes through the reader's entries.
fn entries_resource(reader: &Reader, path: &[u16]) -> R<Option<Vec<u8>>> {
    reader.entries.resource(path)
}

/// A little-endian u32 at a byte offset (a DataView read of the first four bytes of a buffer).
fn u32_at(d: &[u8], at: usize) -> f64 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) as f64
}

/// A little-endian f32 at a byte offset, as a number.
fn f32_at(d: &[u8], at: usize) -> f64 {
    f32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) as f64
}

/// `Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(", ")`
fn join_skipped(skipped: &[(K, f64)]) -> String {
    skipped.iter().map(|(k, n)| format!("{} {}", js::num_to_string(*n), String::from_utf16_lossy(k))).collect::<Vec<_>>().join(", ")
}

/// The same, or "none" when nothing was skipped.
fn join_skipped_or_none(skipped: &[(K, f64)]) -> String {
    let s = join_skipped(skipped);
    if s.is_empty() {
        "none".to_string()
    } else {
        s
    }
}

/// readI3s, for Rust programs: the MeshFile Value of a Scene Layer Package.
pub fn read_i3s(bytes: &[u8], name: &str) -> Result<Value, String> {
    read_i3s_units(bytes, &u(name)).map_err(|e| rodeo_3dtiles::jsx::message_of(&e))
}

/// The module's operation, for @rodeo.build/format's wasm.ts: 0 readI3s([bytes, name]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    if op != 0 {
        return Err(format!("no operation {op}"));
    }
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let name = rodeo_3dtiles::jsx::units_of_value(input.at(1)).unwrap_or_default();
    read_i3s_units(bytes, &name).map_err(|e| rodeo_3dtiles::jsx::message_of(&e))
}
