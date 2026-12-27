//! ../src/read.ts in Rust, step for step: readBcf reads a .bcf or .bcfzip (its topics with their comments, viewpoints
//! (cameras, selections, visibility, colourings, lines, clipping planes, snapshots), models, snippets and documents,
//! and the project) to the TypeScript's value, keys in the same order and warnings in the same order. A model's
//! `inZip` is given as its path only: index.ts attaches the reader that inflates it when asked.

use rodeo_codecs::unzip::{unzip, Zip};
use rodeo_codecs::xml::{parse_xml, XmlNode};
use rodeo_format::{js, text, Obj, Value};
use std::collections::{HashMap, HashSet};

type Vec3 = [f64; 3];

/// The part of a path after its last slash (the whole path when it has none).
fn base_name(path: &str) -> &str {
    &path[path.rfind('/').map_or(0, |i| i + 1)..]
}

/// The folder part of a path ("" at the root).
fn folder_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[..i],
        None => "",
    }
}

/// An element's name without its namespace prefix.
fn local(name: &str) -> &str {
    match name.find(':') {
        Some(i) => &name[i + 1..],
        None => name,
    }
}

/// The child elements with this name, matched without regard to case.
fn kids<'a>(n: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    let want = name.to_lowercase();
    n.children.iter().filter(|c| local(&c.name).to_lowercase() == want).collect()
}

/// The first child element with this name.
fn kid<'a>(n: Option<&'a XmlNode>, name: &str) -> Option<&'a XmlNode> {
    kids(n?, name).into_iter().next()
}

/// An attribute's value: its exact name first, then the first whose local name matches without regard to case.
fn attr<'a>(n: Option<&'a XmlNode>, name: &str) -> Option<&'a str> {
    let n = n?;
    if let Some((_, v)) = n.attrs.iter().find(|(k, _)| k.as_str() == name) {
        return Some(v.as_str());
    }
    let want = name.to_lowercase();
    n.attrs.iter().find(|(k, _)| local(k).to_lowercase() == want).map(|(_, v)| v.as_str())
}

/// The trimmed text of a child element, or None when it is absent or empty.
fn text_of(n: Option<&XmlNode>, name: &str) -> Option<String> {
    let t = js::trim(&kid(n, name)?.text);
    if t.is_empty() {
        None
    } else {
        Some(t.to_string())
    }
}

/// A true or false attribute value, or None when it is absent or is neither.
fn flag(v: Option<&str>) -> Option<bool> {
    match js::trim(v?).to_lowercase().as_str() {
        "true" | "1" => Some(true),
        "false" | "0" => Some(false),
        _ => None,
    }
}

/// A number from a text, or None when it is absent, blank or not a finite number.
fn num(s: Option<&str>) -> Option<f64> {
    let t = js::trim(s?);
    if t.is_empty() {
        return None;
    }
    let v = js::to_number(t);
    if v.is_finite() {
        Some(v)
    } else {
        None
    }
}

/// A point or direction from its X, Y and Z children, or None when one is missing.
fn vec3(n: Option<&XmlNode>) -> Option<Vec3> {
    let n = n?;
    let x = num(text_of(Some(n), "X").as_deref());
    let y = num(text_of(Some(n), "Y").as_deref());
    let z = num(text_of(Some(n), "Z").as_deref());
    match (x, y, z) {
        (Some(x), Some(y), Some(z)) => Some([x, y, z]),
        _ => None,
    }
}

/// The IfcGuid of each Component in the list, skipping any without one.
fn guids_of(components: &[&XmlNode]) -> Vec<String> {
    let mut out = Vec::new();
    for c in components {
        if let Some(g) = attr(Some(*c), "IfcGuid").filter(|g| !g.is_empty()) {
            out.push(g.to_string());
        }
    }
    out
}

/// The Component elements directly in `n` and inside its Components wrapper.
fn components_in(n: &XmlNode) -> Vec<&XmlNode> {
    let mut out = kids(n, "Component");
    for c in kids(n, "Components") {
        out.extend(kids(c, "Component"));
    }
    out
}

/// How many elements with this name there are anywhere below `n`.
fn count_below(n: &XmlNode, name: &str) -> usize {
    let want = name.to_lowercase();
    let mut count = 0;
    let mut stack: Vec<&XmlNode> = n.children.iter().collect();
    while let Some(c) = stack.pop() {
        if local(&c.name).to_lowercase() == want {
            count += 1;
        }
        stack.extend(c.children.iter());
    }
    count
}

fn nonempty(s: Option<&str>) -> Option<&str> {
    s.filter(|s| !s.is_empty())
}

fn put_opt<V: Into<Value>>(o: &mut Obj, key: &str, v: Option<V>) {
    if let Some(v) = v {
        o.put(key.to_string(), v);
    }
}

fn str_arr(v: Vec<String>) -> Value {
    Value::Arr(v.into_iter().map(Value::from).collect())
}

/// "the root" for a topic folder that is the zip's root.
fn folder_or_root(folder: &str) -> &str {
    if folder.is_empty() {
        "the root"
    } else {
        folder
    }
}

/// Everything a read needs about the zip: its files, what has been used, and what is being counted.
struct Ctx<'a> {
    zip: Zip<'a>,
    paths: Vec<String>,
    lower: Vec<String>,
    used: HashSet<String>,
    /// what the reader did not use, by its key, in the order each key was first counted
    skipped: Vec<(String, f64)>,
    warnings: Vec<String>,
    /// 3.0's documents.xml: each document's file name and description by its lower-case Guid
    documents: HashMap<String, (Option<String>, Option<String>)>,
}

impl Ctx<'_> {
    fn skip(&mut self, key: &str, n: usize) {
        if n == 0 {
            return;
        }
        match self.skipped.iter_mut().find(|(k, _)| k.as_str() == key) {
            Some(slot) => slot.1 += n as f64,
            None => self.skipped.push((key.to_string(), n as f64)),
        }
    }
}

/// The first path whose lower-case form is `want`.
fn find_lower(ctx: &Ctx, want: &str) -> Option<String> {
    ctx.lower.iter().position(|l| l == want).map(|i| ctx.paths[i].clone())
}

/// The path of a file a markup names, relative to its topic folder: first the exact path, then the file's own
/// name in the same folder. None when the zip has neither.
fn find_entry(ctx: &Ctx, folder: &str, name: &str) -> Option<String> {
    let clean_raw = name.replace('\\', "/");
    let clean = clean_raw.strip_prefix("./").unwrap_or(&clean_raw);
    let dir = if folder.is_empty() { String::new() } else { format!("{}/", folder.to_lowercase()) };
    let exact = (if folder.is_empty() { clean.to_string() } else { format!("{folder}/{clean}") }).to_lowercase();
    if let Some(p) = find_lower(ctx, &exact) {
        return Some(p);
    }
    let same = format!("{dir}{}", base_name(clean).to_lowercase());
    find_lower(ctx, &same)
}

/// A path a markup names, from the topic's folder ("../model.ifc" is at the zip's root), as the zip's own entry
/// name; then the name alone in the topic's folder.
fn entry_from(ctx: &Ctx, folder: &str, reference: &str) -> Option<String> {
    let mut parts: Vec<&str> = if folder.is_empty() { Vec::new() } else { folder.split('/').collect() };
    let slashed = reference.replace('\\', "/");
    for seg in slashed.split('/') {
        if seg == ".." {
            parts.pop();
        } else if !seg.is_empty() && seg != "." {
            parts.push(seg);
        }
    }
    let want = parts.join("/").to_lowercase();
    if let Some(p) = find_lower(ctx, &want) {
        return Some(p);
    }
    find_entry(ctx, folder, reference)
}

/// Whether a reference is a URL (a letter, then letters, digits, + . or -, then "://") rather than a path in the zip.
fn is_url(s: &str) -> bool {
    let mut chars = s.char_indices();
    match chars.next() {
        Some((_, c)) if c.is_ascii_alphabetic() => {}
        _ => return false,
    }
    let mut end = s.len();
    for (i, c) in chars {
        if !(c.is_ascii_alphanumeric() || c == '+' || c == '.' || c == '-') {
            end = i;
            break;
        }
    }
    s[end..].starts_with("://")
}

/// Whether a path is a file directly in a documents folder (the regex (^|/)documents/[^/]+$, without regard to case).
fn is_document_path(p: &str) -> bool {
    let segs: Vec<&str> = p.split('/').collect();
    let n = segs.len();
    n >= 2 && segs[n - 2].eq_ignore_ascii_case("documents") && !segs[n - 1].is_empty()
}

/// The text of a file in the zip (marked used first, as the TypeScript does), decoded as `decode_markup` says.
fn read_text(ctx: &mut Ctx, path: &str) -> Result<String, String> {
    ctx.used.insert(path.to_string());
    let bytes = ctx.zip.read(path)?;
    Ok(decode_markup(&bytes))
}

/// The text of a markup or version file, as the TypeScript reads it: UTF-16 by its byte order mark, ISO-8859-1 or
/// windows-1252 when its XML declaration says so (some exporters write these), else UTF-8.
fn decode_markup(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
        return text::decode_text(bytes);
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(200)]).into_owned();
    match declared_encoding(&head).as_deref() {
        Some("iso-8859-1" | "latin1" | "windows-1252" | "cp1252" | "us-ascii") => text::decode_latin1(bytes),
        _ => js::decode_utf8(bytes),
    }
}

/// The encoding an XML declaration at the start of `head` names, lower case, or None.
fn declared_encoding(head: &str) -> Option<String> {
    let lower = head.to_ascii_lowercase();
    if !lower.starts_with("<?xml") {
        return None;
    }
    let decl = &lower[..lower.find('>')?];
    let rest = &decl[decl.find("encoding")? + "encoding".len()..];
    let rest = rest.trim_start().strip_prefix('=')?.trim_start();
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let body = &rest[1..];
    let name = &body[..body.find(quote)?];
    (!name.is_empty()).then(|| name.to_string())
}

/// The comments of one topic, from the root's Comment elements (2.0 and 2.1) and the topic's Comments (3.0).
fn read_comments(ctx: &mut Ctx, root: &XmlNode, topic: &XmlNode) -> Vec<Value> {
    let mut found = kids(root, "Comment");
    for c in kids(topic, "Comments") {
        found.extend(kids(c, "Comment"));
    }
    let mut out = Vec::new();
    for c in found {
        // 2.0's Topic element on a comment repeats the topic's Guid
        ctx.skip("Comment Topic", kids(c, "Topic").len());
        let guid = attr(Some(c), "Guid").unwrap_or("");
        let text = kid(Some(c), "Comment").map_or(String::new(), |t| js::trim(&t.text).to_string());
        let mut comment = Obj::new().set("guid", guid).set("text", text);
        put_opt(&mut comment, "date", text_of(Some(c), "Date"));
        put_opt(&mut comment, "author", text_of(Some(c), "Author"));
        put_opt(&mut comment, "viewpointGuid", attr(kid(Some(c), "Viewpoint"), "Guid"));
        put_opt(&mut comment, "modifiedDate", text_of(Some(c), "ModifiedDate"));
        put_opt(&mut comment, "modifiedAuthor", text_of(Some(c), "ModifiedAuthor"));
        put_opt(&mut comment, "status", text_of(Some(c), "Status"));
        put_opt(&mut comment, "verbalStatus", text_of(Some(c), "VerbalStatus"));
        put_opt(&mut comment, "replyTo", attr(kid(Some(c), "ReplyToComment"), "Guid"));
        out.push(comment.into());
    }
    out
}

/// One viewpoint as its markup lists it: its guid, its index, and the file names of its view and snapshot.
#[derive(Clone)]
struct ViewpointRef {
    guid: String,
    index: Option<f64>,
    file: Option<String>,
    snapshot: Option<String>,
}

/// The viewpoint references of one topic: 2.0 and 2.1 Viewpoints elements at the root, 3.0's Viewpoints > ViewPoint.
fn read_viewpoint_refs(ctx: &mut Ctx, root: &XmlNode, topic: &XmlNode) -> Vec<ViewpointRef> {
    let mut containers = kids(root, "Viewpoints");
    containers.extend(kids(topic, "Viewpoints"));
    let mut entries: Vec<&XmlNode> = Vec::new();
    for c in containers {
        if attr(Some(c), "Guid").is_some() {
            entries.push(c);
        } else {
            entries.extend(kids(c, "ViewPoint"));
        }
    }
    let mut refs = Vec::new();
    for e in entries {
        let guid = match nonempty(attr(Some(e), "Guid")) {
            Some(g) => g.to_string(),
            None => {
                ctx.skip("Viewpoint without Guid", 1);
                continue;
            }
        };
        refs.push(ViewpointRef {
            guid,
            index: num(text_of(Some(e), "Index").as_deref()),
            file: text_of(Some(e), "Viewpoint"),
            snapshot: text_of(Some(e), "Snapshot"),
        });
    }
    refs
}

/// The camera, selection, visibility, colours, lines and clipping planes of one .bcfv (VisualizationInfo).
#[derive(Default)]
struct Vis {
    camera: Option<Value>,
    visibility: Option<Value>,
    selected: Vec<String>,
    colorings: Vec<Value>,
    lines: Vec<Value>,
    clipping: Vec<Value>,
}

fn read_visualization(ctx: &mut Ctx, vi: &XmlNode) -> Vis {
    let mut out = Vis::default();

    let perspective = kid(Some(vi), "PerspectiveCamera");
    let orthogonal = kid(Some(vi), "OrthogonalCamera");
    if let Some(cam) = perspective.or(orthogonal) {
        let position = vec3(kid(Some(cam), "CameraViewPoint"));
        let direction = vec3(kid(Some(cam), "CameraDirection"));
        let up = vec3(kid(Some(cam), "CameraUpVector"));
        match (position, direction, up) {
            (Some(position), Some(direction), Some(up)) => {
                let kind = if perspective.is_some() { "perspective" } else { "orthogonal" };
                let mut camera = Obj::new()
                    .set("kind", kind)
                    .set("position", Value::Nums(position.to_vec()))
                    .set("direction", Value::Nums(direction.to_vec()))
                    .set("up", Value::Nums(up.to_vec()));
                put_opt(&mut camera, "fieldOfView", num(text_of(Some(cam), "FieldOfView").as_deref()));
                put_opt(&mut camera, "viewToWorldScale", num(text_of(Some(cam), "ViewToWorldScale").as_deref()));
                put_opt(&mut camera, "aspectRatio", num(text_of(Some(cam), "AspectRatio").as_deref()));
                out.camera = Some(camera.into());
            }
            _ => ctx.warnings.push("a viewpoint's camera is missing its viewpoint, direction or up vector; no camera read".to_string()),
        }
    }

    if let Some(components) = kid(Some(vi), "Components") {
        // 2.1 and 3.0: Selection, Visibility and Coloring elements
        let selection = kid(Some(components), "Selection");
        if let Some(sel) = selection {
            out.selected.extend(guids_of(&components_in(sel)));
        }
        let visibility_el = kid(Some(components), "Visibility");
        if let Some(v) = visibility_el {
            let default_visible = flag(attr(Some(v), "DefaultVisibility")).unwrap_or(false);
            let exceptions: Vec<&XmlNode> = match kid(Some(v), "Exceptions") {
                Some(e) => kids(e, "Component"),
                None => Vec::new(),
            };
            out.visibility = Some(
                Obj::new()
                    .set("defaultVisible", default_visible)
                    .set("exceptions", str_arr(guids_of(&exceptions)))
                    .into(),
            );
        }
        for coloring in kids(components, "Coloring") {
            for c in kids(coloring, "Color") {
                let Some(color) = attr(Some(c), "Color") else { continue };
                let guids = guids_of(&components_in(c));
                out.colorings.push(Obj::new().set("color", color).set("guids", str_arr(guids)).into());
            }
        }
        // 2.0: each Component carries its own Selected, Visible and Color attributes, and there is no Selection or
        // Visibility element. The default is read from the flags: when a viewpoint lists components as Visible="true",
        // those are the only ones shown; otherwise the components marked Visible="false" are the exceptions to a default
        // of visible.
        let direct = kids(components, "Component");
        if !direct.is_empty() && selection.is_none() && visibility_el.is_none() {
            let selected: Vec<&XmlNode> = direct.iter().copied().filter(|c| flag(attr(Some(*c), "Selected")) == Some(true)).collect();
            out.selected.extend(guids_of(&selected));
            let shown: Vec<&XmlNode> = direct.iter().copied().filter(|c| flag(attr(Some(*c), "Visible")) == Some(true)).collect();
            let hidden: Vec<&XmlNode> = direct.iter().copied().filter(|c| flag(attr(Some(*c), "Visible")) == Some(false)).collect();
            if !shown.is_empty() {
                out.visibility = Some(
                    Obj::new().set("defaultVisible", false).set("exceptions", str_arr(guids_of(&shown))).into(),
                );
            } else if !hidden.is_empty() {
                out.visibility = Some(
                    Obj::new().set("defaultVisible", true).set("exceptions", str_arr(guids_of(&hidden))).into(),
                );
            }
            // by colour, in the order each colour first appears
            let mut by_color: Vec<(String, Vec<String>)> = Vec::new();
            for c in &direct {
                let Some(color) = attr(Some(*c), "Color") else { continue };
                let Some(g) = nonempty(attr(Some(*c), "IfcGuid")) else { continue };
                match by_color.iter_mut().find(|(k, _)| k.as_str() == color) {
                    Some((_, list)) => list.push(g.to_string()),
                    None => by_color.push((color.to_string(), vec![g.to_string()])),
                }
            }
            for (color, guids) in by_color {
                out.colorings.push(Obj::new().set("color", color).set("guids", str_arr(guids)).into());
            }
        }
        // what the reader does not use
        ctx.skip("OriginatingSystem", count_below(components, "OriginatingSystem"));
        ctx.skip("AuthoringToolId", count_below(components, "AuthoringToolId"));
    }

    if let Some(lines) = kid(Some(vi), "Lines") {
        for l in kids(lines, "Line") {
            let a = vec3(kid(Some(l), "StartPoint"));
            let b = vec3(kid(Some(l), "EndPoint"));
            if let (Some(a), Some(b)) = (a, b) {
                out.lines.push(Value::Arr(vec![Value::Nums(a.to_vec()), Value::Nums(b.to_vec())]));
            }
        }
    }

    let planes = kid(Some(vi), "ClippingPlanes");
    for cp in planes.map(|p| kids(p, "ClippingPlane")).unwrap_or_default() {
        let location = vec3(kid(Some(cp), "Location"));
        let direction = vec3(kid(Some(cp), "Direction"));
        if let (Some(location), Some(direction)) = (location, direction) {
            out.clipping.push(
                Obj::new()
                    .set("location", Value::Nums(location.to_vec()))
                    .set("direction", Value::Nums(direction.to_vec()))
                    .into(),
            );
        }
    }

    // bitmaps and view setup hints are not read yet
    ctx.skip("Bitmap", count_below(vi, "Bitmap"));
    ctx.skip("ViewSetupHints", count_below(vi, "ViewSetupHints"));
    out
}

/// A .bcfv read as a VisualizationInfo (an error with the TypeScript's message when it is not one).
fn read_bcfv(ctx: &mut Ctx, path: &str) -> Result<Vis, String> {
    let vi = parse_xml(&read_text(ctx, path)?)?;
    if local(&vi.name).to_lowercase() != "visualizationinfo" {
        return Err("its root is not VisualizationInfo".to_string());
    }
    Ok(read_visualization(ctx, &vi))
}

/// The models the topic was raised on: Header > File (2.0, 2.1) and Header > Files > File (3.0). A model in the zip
/// is given as `inZip: { path }`.
fn read_model_files(ctx: &mut Ctx, folder: &str, root: &XmlNode) -> Vec<Value> {
    let Some(header) = kid(Some(root), "Header") else { return Vec::new() };
    let mut files: Vec<&XmlNode> = kids(header, "File");
    for fs in kids(header, "Files") {
        files.extend(kids(fs, "File"));
    }
    let mut out = Vec::new();
    for f in files {
        let is_external = flag(attr(Some(f), "isExternal")).unwrap_or(true);
        let mut file = Obj::new().set("isExternal", is_external);
        put_opt(&mut file, "filename", text_of(Some(f), "Filename"));
        put_opt(&mut file, "date", text_of(Some(f), "Date"));
        let reference = text_of(Some(f), "Reference");
        put_opt(&mut file, "reference", reference.clone());
        put_opt(&mut file, "ifcProject", nonempty(attr(Some(f), "IfcProject")));
        put_opt(&mut file, "ifcSpatialStructureElement", nonempty(attr(Some(f), "IfcSpatialStructureElement")));
        if let Some(r) = &reference {
            if !is_url(r) {
                if let Some(path) = entry_from(ctx, folder, r) {
                    ctx.used.insert(path.clone());
                    file.put("inZip", Obj::new().set("path", path.as_str()));
                }
            }
        }
        out.push(file.into());
    }
    out
}

/// The topic's BimSnippet (2.0, 2.1), with its text when the zip holds the snippet.
fn read_snippet(ctx: &mut Ctx, folder: &str, topic: &XmlNode) -> Result<Option<Value>, String> {
    let b = kid(Some(topic), "BimSnippet");
    let (Some(b), Some(reference)) = (b, text_of(b, "Reference")) else { return Ok(None) };
    let is_external = flag(attr(Some(b), "isExternal")).unwrap_or(false);
    let mut out = Obj::new().set("isExternal", is_external).set("reference", reference.as_str());
    put_opt(&mut out, "type", nonempty(attr(Some(b), "SnippetType")));
    put_opt(&mut out, "referenceSchema", text_of(Some(b), "ReferenceSchema"));
    if !is_external && !is_url(&reference) {
        match entry_from(ctx, folder, &reference) {
            Some(path) => {
                let text = read_text(ctx, &path)?;
                out.put("text", text);
            }
            None => ctx.warnings.push(format!("{}: the BIM snippet {} is not in the zip", folder_or_root(folder), reference)),
        }
    }
    Ok(Some(out.into()))
}

/// The topic's document references: 2.0's DocumentReferences and 2.1's DocumentReference, and 3.0's
/// DocumentReferences > DocumentReference (a Url, or a DocumentGuid naming a document in documents.xml).
fn read_documents(ctx: &mut Ctx, folder: &str, topic: &XmlNode) -> Result<Vec<Value>, String> {
    let mut refs: Vec<&XmlNode> = kids(topic, "DocumentReference");
    for d in kids(topic, "DocumentReferences") {
        let inner = kids(d, "DocumentReference");
        if !inner.is_empty() {
            refs.extend(inner);
        } else if !d.children.is_empty() {
            refs.push(d);
        }
    }
    let mut out = Vec::new();
    for r in refs {
        let mut doc = Obj::new();
        put_opt(&mut doc, "guid", nonempty(attr(Some(r), "Guid")));
        let mut description = text_of(Some(r), "Description");
        put_opt(&mut doc, "description", description.clone());
        let url = text_of(Some(r), "Url");
        let referenced = text_of(Some(r), "ReferencedDocument");
        let document_guid = text_of(Some(r), "DocumentGuid");
        if let Some(u) = url {
            doc.put("url", u);
        } else if let Some(rf) = referenced {
            if flag(attr(Some(r), "isExternal")) == Some(true) || is_url(&rf) {
                doc.put("url", rf);
            } else {
                match entry_from(ctx, folder, &rf) {
                    Some(path) => {
                        ctx.used.insert(path.clone());
                        let bytes = ctx.zip.read(&path)?;
                        doc.put("file", Obj::new().set("name", base_name(&path)).set("bytes", Value::Bytes(bytes)));
                    }
                    None => doc.put("url", rf),
                }
            }
        } else if let Some(dg) = document_guid {
            doc.put("documentGuid", dg.as_str());
            let key = dg.to_lowercase();
            let listed = ctx.documents.get(&key).cloned();
            let path = ctx.paths.iter().find(|p| is_document_path(p) && base_name(p).to_lowercase() == key).cloned();
            match path {
                Some(path) => {
                    ctx.used.insert(path.clone());
                    let bytes = ctx.zip.read(&path)?;
                    let name = match listed.as_ref().and_then(|(f, _)| f.clone()) {
                        Some(f) => f,
                        None => dg.clone(),
                    };
                    doc.put("file", Obj::new().set("name", name.as_str()).set("bytes", Value::Bytes(bytes)));
                }
                None => ctx.warnings.push(format!("{}: the document {} is not in the zip", folder_or_root(folder), dg)),
            }
            if description.is_none() {
                if let Some((_, Some(d))) = listed {
                    doc.put("description", d.as_str());
                    description = Some(d);
                }
            }
        }
        out.push(doc.into());
    }
    Ok(out)
}

/// The Guids of related topics: RelatedTopic elements (2.1; 3.0 inside RelatedTopics) and 2.0's RelatedTopics with its own Guid.
fn read_related(topic: &XmlNode) -> Vec<String> {
    let mut out = Vec::new();
    for r in kids(topic, "RelatedTopic") {
        if let Some(g) = nonempty(attr(Some(r), "Guid")) {
            out.push(g.to_string());
        }
    }
    for r in kids(topic, "RelatedTopics") {
        if let Some(own) = nonempty(attr(Some(r), "Guid")) {
            out.push(own.to_string());
        }
        for k in kids(r, "RelatedTopic") {
            if let Some(g) = nonempty(attr(Some(k), "Guid")) {
                out.push(g.to_string());
            }
        }
    }
    out
}

/// One topic folder: its markup.bcf read into a topic, with its viewpoints and their pictures. None when the markup is
/// not a BCF markup or has no Topic (each is warned and counted).
fn read_topic(ctx: &mut Ctx, markup_path: &str) -> Result<Option<Value>, String> {
    let folder = folder_of(markup_path);
    let root = parse_xml(&read_text(ctx, markup_path)?)?;
    if local(&root.name).to_lowercase() != "markup" {
        ctx.warnings.push(format!("{} is not a BCF markup file (its root is {}); skipped", markup_path, root.name));
        ctx.skip("markup.bcf not Markup", 1);
        return Ok(None);
    }
    let Some(topic) = kid(Some(&root), "Topic") else {
        ctx.warnings.push(format!("{markup_path} has no Topic element; skipped"));
        ctx.skip("markup.bcf without Topic", 1);
        return Ok(None);
    };

    let guid_attr = attr(Some(topic), "Guid");
    if nonempty(guid_attr).is_none() {
        ctx.warnings.push(format!("{markup_path}: the Topic has no Guid; its folder name is used"));
    }
    let folder_name = base_name(folder);
    let mut out = Obj::new()
        .set("guid", guid_attr.unwrap_or(folder_name))
        .set("title", text_of(Some(topic), "Title").unwrap_or_default())
        .set("labels", Value::Arr(Vec::new()))
        .set("referenceLinks", Value::Arr(Vec::new()));
    let comments = read_comments(ctx, &root, topic);
    out.put("comments", Value::Arr(comments));
    out.put("viewpoints", Value::Arr(Vec::new()));
    let files = read_model_files(ctx, folder, &root);
    out.put("files", Value::Arr(files));
    let documents = read_documents(ctx, folder, topic)?;
    out.put("documents", Value::Arr(documents));
    out.put("relatedTopics", str_arr(read_related(topic)));

    put_opt(&mut out, "type", nonempty(attr(Some(topic), "TopicType")));
    put_opt(&mut out, "status", nonempty(attr(Some(topic), "TopicStatus")));
    put_opt(&mut out, "priority", text_of(Some(topic), "Priority"));
    put_opt(&mut out, "creationDate", text_of(Some(topic), "CreationDate"));
    put_opt(&mut out, "creationAuthor", text_of(Some(topic), "CreationAuthor"));
    put_opt(&mut out, "modifiedDate", text_of(Some(topic), "ModifiedDate"));
    put_opt(&mut out, "assignedTo", text_of(Some(topic), "AssignedTo"));
    put_opt(&mut out, "dueDate", text_of(Some(topic), "DueDate"));
    put_opt(&mut out, "description", text_of(Some(topic), "Description"));

    // labels: 2.0 and 2.1 write one Labels element per label; 3.0 wraps them in one Labels element
    let mut labels: Vec<String> = Vec::new();
    for l in kids(topic, "Labels") {
        let parts = kids(l, "Label");
        let texts: Vec<String> = if parts.is_empty() {
            vec![js::trim(&l.text).to_string()]
        } else {
            parts.iter().map(|p| js::trim(&p.text).to_string()).collect()
        };
        for t in texts {
            if !t.is_empty() {
                labels.push(t);
            }
        }
    }
    out.put("labels", str_arr(labels));
    // reference links: direct in 2.x, inside ReferenceLinks in 3.0
    let mut reference_links: Vec<String> = Vec::new();
    let mut links = kids(topic, "ReferenceLink");
    for c in kids(topic, "ReferenceLinks") {
        links.extend(kids(c, "ReferenceLink"));
    }
    for r in links {
        let t = js::trim(&r.text);
        if !t.is_empty() {
            reference_links.push(t.to_string());
        }
    }
    out.put("referenceLinks", str_arr(reference_links));

    put_opt(&mut out, "modifiedAuthor", text_of(Some(topic), "ModifiedAuthor"));
    put_opt(&mut out, "stage", text_of(Some(topic), "Stage"));
    put_opt(&mut out, "index", num(text_of(Some(topic), "Index").as_deref()));
    if let Some(snippet) = read_snippet(ctx, folder, topic)? {
        out.put("bimSnippet", snippet);
    }
    // what the reader does not use yet
    if attr(Some(topic), "ServerAssignedId").is_some() {
        ctx.skip("ServerAssignedId", 1);
    }

    // viewpoints, each with its .bcfv and snapshot beside the markup
    let mut viewpoints: Vec<Value> = Vec::new();
    for r in read_viewpoint_refs(ctx, &root, topic) {
        let bcfv_path = match &r.file {
            Some(f) => find_entry(ctx, folder, f),
            None => None,
        };
        let mut vis: Option<Vis> = None;
        match bcfv_path {
            None => {
                ctx.warnings.push(format!("{markup_path}: the viewpoint {} names no .bcfv file in the zip", r.guid));
                ctx.skip("viewpoint file missing", 1);
            }
            Some(p) => match read_bcfv(ctx, &p) {
                Ok(v) => vis = Some(v),
                Err(msg) => {
                    ctx.warnings.push(format!("{p}: {msg}"));
                    ctx.skip("viewpoint not readable", 1);
                }
            },
        }
        let v = vis.unwrap_or_default();
        let mut vp = Obj::new().set("guid", r.guid.as_str());
        vp.put("selected", str_arr(v.selected));
        vp.put("colorings", Value::Arr(v.colorings));
        vp.put("lines", Value::Arr(v.lines));
        vp.put("clippingPlanes", Value::Arr(v.clipping));
        put_opt(&mut vp, "index", r.index);
        put_opt(&mut vp, "camera", v.camera);
        put_opt(&mut vp, "visibility", v.visibility);
        if let Some(snap) = &r.snapshot {
            match find_entry(ctx, folder, snap) {
                Some(p) => {
                    ctx.used.insert(p.clone());
                    let bytes = ctx.zip.read(&p)?;
                    vp.put("snapshot", Obj::new().set("name", base_name(snap)).set("bytes", Value::Bytes(bytes)));
                }
                None => ctx.warnings.push(format!("{markup_path}: the snapshot {snap} is not in the zip")),
            }
        }
        viewpoints.push(vp.into());
    }
    out.put("viewpoints", Value::Arr(viewpoints));
    Ok(Some(out.into()))
}

/// The project file (project.bcfp, or 2.x's ProjectExtension): its id and name.
fn read_project(ctx: &mut Ctx, path: &str) -> Result<Option<Value>, String> {
    let root = parse_xml(&read_text(ctx, path)?)?;
    let Some(project) = kid(Some(&root), "Project") else { return Ok(None) };
    let Some(id) = nonempty(attr(Some(project), "ProjectId")) else { return Ok(None) };
    let mut out = Obj::new().set("id", id);
    put_opt(&mut out, "name", text_of(Some(project), "Name"));
    Ok(Some(out.into()))
}

/// Reads a BCF file (a .bcf or .bcfzip: a zip of topic folders with markup.bcf) into its topics, the project and the
/// counts of what it left out. Errors (with the TypeScript's messages) when the bytes are not a zip or it has no markup.bcf.
pub fn read_bcf(bytes: &[u8], name: &str) -> Result<Value, String> {
    let zip = unzip(bytes).map_err(|_| format!("{name} isn't a BCF file: it isn't a zip archive"))?;
    let paths: Vec<String> = zip.names().into_iter().filter(|p| !p.ends_with('/')).map(str::to_string).collect();
    let lower: Vec<String> = paths.iter().map(|p| p.to_lowercase()).collect();
    let mut ctx = Ctx {
        zip,
        paths,
        lower,
        used: HashSet::new(),
        skipped: Vec::new(),
        warnings: Vec::new(),
        documents: HashMap::new(),
    };

    let markups: Vec<String> = ctx.paths.iter().filter(|p| base_name(p).to_lowercase() == "markup.bcf").cloned().collect();
    if markups.is_empty() {
        return Err(format!("{name} isn't a BCF file: its zip has no markup.bcf"));
    }

    // bcf.version at the root gives the version; 2.x and 3.0 write it the same way
    let mut version = "unknown".to_string();
    match ctx.paths.iter().find(|p| p.to_lowercase() == "bcf.version").cloned() {
        Some(vp) => match read_text(&mut ctx, &vp).and_then(|t| parse_xml(&t)) {
            Ok(root) => {
                version = match attr(Some(&root), "VersionId") {
                    Some(v) => v.to_string(),
                    None => text_of(Some(&root), "DetailedVersion").unwrap_or_else(|| "unknown".to_string()),
                };
            }
            Err(msg) => ctx.warnings.push(format!("bcf.version: {msg}")),
        },
        None => ctx.warnings.push("the zip has no bcf.version; the version is unknown".to_string()),
    }
    if version != "unknown" && !["2.0", "2.1", "3.0"].contains(&version.as_str()) {
        ctx.warnings.push(format!("BCF version {version} is not one Rodeo knows; it is read by the same rules as 3.0"));
    }

    // project.bcfp at the root
    let mut project: Option<Value> = None;
    if let Some(pp) = ctx.paths.iter().find(|p| p.to_lowercase() == "project.bcfp").cloned() {
        match read_project(&mut ctx, &pp) {
            Ok(p) => project = p,
            Err(msg) => ctx.warnings.push(format!("project.bcfp: {msg}")),
        }
    }

    // documents.xml at the root (3.0): the documents a DocumentGuid names
    if let Some(dp) = ctx.paths.iter().find(|p| p.to_lowercase() == "documents.xml").cloned() {
        match read_text(&mut ctx, &dp).and_then(|t| parse_xml(&t)) {
            Ok(root) => {
                for ds in kids(&root, "Documents") {
                    for d in kids(ds, "Document") {
                        let Some(guid) = nonempty(attr(Some(d), "Guid")) else { continue };
                        let filename = text_of(Some(d), "Filename");
                        let description = text_of(Some(d), "Description");
                        ctx.documents.insert(guid.to_lowercase(), (filename, description));
                    }
                }
            }
            Err(msg) => ctx.warnings.push(format!("documents.xml: {msg}")),
        }
    }

    let mut topics: Vec<Value> = Vec::new();
    for markup in &markups {
        match read_topic(&mut ctx, markup) {
            Ok(Some(t)) => topics.push(t),
            Ok(None) => {}
            Err(msg) => {
                ctx.warnings.push(format!("{markup}: {msg}; skipped"));
                ctx.skip("markup.bcf not readable", 1);
            }
        }
    }

    // every file the reader did not open is counted by its kind
    let paths = ctx.paths.clone();
    for p in &paths {
        if ctx.used.contains(p) {
            continue;
        }
        let base = base_name(p).to_lowercase();
        if base == "extensions.xml" {
            ctx.skip("extensions.xml", 1);
        } else if base.ends_with(".bcfv") {
            ctx.skip("viewpoint not referenced", 1);
        } else if let Some(dot) = base.rfind('.') {
            ctx.skip(&format!("file {}", &base[dot..]), 1);
        } else {
            ctx.skip("file (no extension)", 1);
        }
    }

    let skipped = Value::Obj(ctx.skipped.into_iter().map(|(k, v)| (k.into(), Value::Num(v))).collect());
    let mut out = Obj::new()
        .set("version", version.as_str())
        .set("topics", Value::Arr(topics))
        .set("skipped", skipped)
        .set("warnings", str_arr(ctx.warnings));
    if let Some(p) = project {
        out.put("project", p);
    }
    Ok(out.into())
}
