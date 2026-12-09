//! ../src/write.ts's exportStep in Rust (op 50), step for step, with the writer's pieces (PartsWriter: each line ended by a
//! newline, a piece cut once it is about 16 M UTF-16 units long, the same pieces as the TypeScript's), the entities
//! numbered in the order they are added (a nested add is added before the entity that holds it, as the template
//! literals evaluate), and the dates from the milliseconds sent in (toISOString's fields; a year outside 0 to 9999, or
//! an invalid date, goes to the TypeScript). The model is gathered in TypeScript as plain data (model_of below).

use crate::bodies::{closes, face_plane, len, object_bodies, sub, Face, Piece, V3};
use rodeo_codecs::step21::step_string;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

/// About the most UTF-16 units one piece of a file's text holds (PART_CHARS in codecs' parts.ts).
const PART_CHARS: usize = 16 * 1024 * 1024;

/// The lines of a file, gathered into pieces as they are written (codecs' PartsWriter).
pub struct Lines {
    out: Vec<String>,
    cur: String,
    chars: usize,
    pending: bool,
}

impl Lines {
    pub fn new() -> Lines {
        Lines { out: Vec::new(), cur: String::new(), chars: 0, pending: false }
    }

    pub fn line(&mut self, s: &str) {
        self.cur.push_str(s);
        self.cur.push('\n');
        self.chars += js::utf16_len(s) + 1;
        self.pending = true;
        if self.chars >= PART_CHARS {
            self.flush();
        }
    }

    fn flush(&mut self) {
        if !self.pending {
            return;
        }
        self.out.push(std::mem::take(&mut self.cur));
        self.chars = 0;
        self.pending = false;
    }

    /// The pieces, the last one ended too.
    pub fn done(mut self) -> Vec<String> {
        self.flush();
        self.out
    }
}

/// A STEP real (write.ts's real): always with a point, to a millionth; 1.E-07 for an exponent.
pub fn real(v: f64) -> String {
    let r = js::round(v * 1e6) / 1e6;
    let r = if r == 0.0 { 0.0 } else { r };
    let s = js::num_to_string(r);
    if !s.contains('e') {
        return if s.contains('.') { s } else { format!("{s}.") };
    }
    if s.contains('.') {
        s.replace('e', "E")
    } else {
        s.replace('e', ".E")
    }
}

/// The model as the writers read it: layers (the name, or None for `layer.name || "Layer"`'s fallback) of objects of pieces.
pub struct ModelIn {
    pub layers: Vec<LayerIn>,
}

pub struct LayerIn {
    pub name: Option<String>,
    pub objects: Vec<ObjectIn>,
}

pub struct ObjectIn {
    pub name: String,
    pub pieces: Vec<Piece>,
}

/// The triangles of a piece as nine numbers a triangle, whatever array the TypeScript sent (typed or plain).
pub fn tris_of(v: &Value) -> Result<Vec<f64>, String> {
    Ok(match v {
        Value::F32s(a) => a.iter().map(|&x| f64::from(x)).collect(),
        Value::F64s(a) | Value::Nums(a) => a.clone(),
        Value::U32s(a) => a.iter().map(|&x| f64::from(x)).collect(),
        Value::I32s(a) => a.iter().map(|&x| f64::from(x)).collect(),
        Value::U16s(a) => a.iter().map(|&x| f64::from(x)).collect(),
        Value::Bytes(a) => a.iter().map(|&x| f64::from(x)).collect(),
        _ => return Err(to_typescript("triangles of another kind")),
    })
}

/// The gathered model (see write.ts: gatherModel): { layers: [{ name, objects: [{ name, pieces: [{ color, triangles }] }] }] }.
pub fn model_of(v: &Value) -> Result<ModelIn, String> {
    let mut layers = Vec::new();
    for l in v.get("layers").as_arr().unwrap_or(&[]) {
        let name = match l.get("name") {
            Value::Str(s) if s.is_empty() => None,
            Value::Str(s) => Some(s.clone()),
            Value::Undefined | Value::Null => None,
            _ => return Err(to_typescript("a layer name of another kind")),
        };
        let mut objects = Vec::new();
        for o in l.get("objects").as_arr().unwrap_or(&[]) {
            let name = match o.get("name") {
                Value::Str(s) => s.clone(),
                _ => return Err(to_typescript("an object name of another kind")),
            };
            let mut pieces = Vec::new();
            for p in o.get("pieces").as_arr().unwrap_or(&[]) {
                let color = match p.get("color") {
                    Value::Str(s) => s.clone(),
                    _ => return Err(to_typescript("a colour of another kind")),
                };
                pieces.push(Piece { color, triangles: tris_of(p.get("triangles"))? });
            }
            objects.push(ObjectIn { name, pieces });
        }
        layers.push(LayerIn { name, objects });
    }
    Ok(ModelIn { layers })
}

/// The UTC fields of a time in milliseconds: year, month (1 to 12), day, hours, minutes, seconds (toISOString's).
/// None (to the TypeScript) for an invalid time or a year past four digits.
pub fn utc_fields(ms: f64) -> Result<(i64, i64, i64, i64, i64, i64), String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(to_typescript("an invalid time"));
    }
    let t = ms as i64;
    let days = t.div_euclid(86_400_000);
    let rem = t.rem_euclid(86_400_000);
    // civil_from_days (Howard Hinnant's algorithm), in whole days
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    if !(0..=9999).contains(&y) {
        return Err(to_typescript("a year past four digits"));
    }
    Ok((y, m, d, rem / 3_600_000, rem / 60_000 % 60, rem / 1000 % 60))
}

/// The entities as the writer adds them: `#n=entity;` lines, numbered from 1.
pub struct Writer {
    pub lines: Lines,
    pub count: usize,
}

impl Writer {
    pub fn add(&mut self, entity: &str) -> usize {
        self.count += 1;
        self.lines.line(&format!("#{}={};", self.count, entity));
        self.count
    }
}

/// A reference to entity n, as the text writes it.
pub fn r(n: usize) -> String {
    format!("#{n}")
}

fn join_refs(ids: &[usize]) -> String {
    ids.iter().map(|&n| r(n)).collect::<Vec<_>>().join(",")
}

struct Protocol {
    context: &'static str,
    name: &'static str,
    year: i64,
}

fn schema_of(version: &str) -> Result<(&'static str, Protocol), String> {
    Ok(match version {
        "ap203" => ("CONFIG_CONTROL_DESIGN", Protocol { context: "configuration controlled 3D designs of mechanical parts and assemblies", name: "config_control_design", year: 1994 }),
        "ap214" => ("AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }", Protocol { context: "core data for automotive mechanical design processes", name: "automotive_design", year: 2000 }),
        "ap242" => (
            "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }",
            Protocol { context: "Managed model based 3d engineering", name: "ap242_managed_model_based_3d_engineering", year: 2011 },
        ),
        _ => return Err(to_typescript("another STEP version")),
    })
}

/// The configuration-management entities an AP203 file carries (write.ts's configuration).
struct Config<'a> {
    product: usize,
    formation: usize,
    definition: usize,
    when: (i64, i64, i64, i64, i64, i64),
    w: &'a mut Writer,
}

fn configuration(c: Config) {
    let w = c.w;
    let p = w.add("PERSON('Rodeo',$,'Rodeo',$,$,$)");
    let o = w.add("ORGANIZATION('Rodeo','Rodeo','')");
    let pao = w.add(&format!("PERSON_AND_ORGANIZATION({},{})", r(p), r(o)));
    let role = w.add("PERSON_AND_ORGANIZATION_ROLE('creator')");
    w.add(&format!("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT({},{},({}))", r(pao), r(role), r(c.definition)));
    let role = w.add("PERSON_AND_ORGANIZATION_ROLE('design_owner')");
    w.add(&format!("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT({},{},({}))", r(pao), r(role), r(c.product)));
    // the moment the file is written, in UTC
    let (y, mo, d, h, mi, s) = c.when;
    let zone = w.add("COORDINATED_UNIVERSAL_TIME_OFFSET(0,0,.AHEAD.)");
    let time = w.add(&format!("LOCAL_TIME({},{},{},{})", h, mi, real(s as f64), r(zone)));
    let date = w.add(&format!("CALENDAR_DATE({},{},{})", y, mo, d));
    let when = w.add(&format!("DATE_AND_TIME({},{})", r(date), r(time)));
    let role = w.add("DATE_TIME_ROLE('creation_date')");
    w.add(&format!("CC_DESIGN_DATE_AND_TIME_ASSIGNMENT({},{},({}))", r(when), r(role), r(c.definition)));
    let status = w.add("APPROVAL_STATUS('not_yet_approved')");
    let approval = w.add(&format!("APPROVAL({},'')", r(status)));
    let role = w.add("APPROVAL_ROLE('APPROVER')");
    w.add(&format!("APPROVAL_PERSON_ORGANIZATION({},{},{})", r(pao), r(approval), r(role)));
    w.add(&format!("APPROVAL_DATE_TIME({},{})", r(when), r(approval)));
    w.add(&format!("CC_DESIGN_APPROVAL({},({},{}))", r(approval), r(c.formation), r(c.definition)));
    let level = w.add("SECURITY_CLASSIFICATION_LEVEL('unclassified')");
    let classification = w.add(&format!("SECURITY_CLASSIFICATION('unclassified','',{})", r(level)));
    w.add(&format!("CC_DESIGN_SECURITY_CLASSIFICATION({},({}))", r(classification), r(c.formation)));
}

/// The colour styles, made once each, and the file's other state (write.ts's closures over the whole file).
struct Ctx {
    w: Writer,
    styles: HashMap<String, usize>,
    solids: Vec<usize>,
    surfaces: Vec<usize>,
    styled: Vec<usize>,
    faces: usize,
}

/// The colour's (r, g, b) from its #rrggbb (grey when it is not one).
fn rgb_of(css: &str) -> [f64; 3] {
    let hex = match css.strip_prefix('#') {
        Some(h) if h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()) => h,
        _ => "808080",
    };
    let mut out = [0.0; 3];
    for (k, slot) in out.iter_mut().enumerate() {
        let v = u8::from_str_radix(&hex[2 * k..2 * k + 2], 16).unwrap_or(0);
        *slot = f64::from(v) / 255.0;
    }
    out
}

fn style_of(c: &mut Ctx, css: &str) -> usize {
    if let Some(&s) = c.styles.get(css) {
        return s;
    }
    let [r0, g0, b0] = rgb_of(css);
    let w = &mut c.w;
    let colour = w.add(&format!("COLOUR_RGB('',{},{},{})", real(r0), real(g0), real(b0)));
    let fac = w.add(&format!("FILL_AREA_STYLE_COLOUR('',{})", r(colour)));
    let fill = w.add(&format!("FILL_AREA_STYLE('',({}))", r(fac)));
    let ssfa = w.add(&format!("SURFACE_STYLE_FILL_AREA({})", r(fill)));
    let side = w.add(&format!("SURFACE_SIDE_STYLE('',({}))", r(ssfa)));
    let usage = w.add(&format!("SURFACE_STYLE_USAGE(.BOTH.,{})", r(side)));
    let s = w.add(&format!("PRESENTATION_STYLE_ASSIGNMENT(({}))", r(usage)));
    c.styles.insert(css.to_string(), s);
    s
}

/// The writer's per-object closures (vertexOf, edgeOf and faceOf), over the object's points and this body's vertices and edges.
struct Body<'a> {
    pts: &'a [V3],
    vertex_ids: HashMap<usize, (usize, usize)>,
    edges: HashMap<(usize, usize), (usize, usize)>,
}

impl Body<'_> {
    fn vertex_of(&mut self, w: &mut Writer, n: usize) -> (usize, usize) {
        if let Some(&e) = self.vertex_ids.get(&n) {
            return e;
        }
        let p = self.pts[n];
        let point = w.add(&format!("CARTESIAN_POINT('',({},{},{}))", real(p[0]), real(p[1]), real(p[2])));
        let vertex = w.add(&format!("VERTEX_POINT('',{})", r(point)));
        self.vertex_ids.insert(n, (point, vertex));
        (point, vertex)
    }

    /// The edge curve's entity and the vertex it was first made from (its `from`), made once per body.
    fn edge_of(&mut self, w: &mut Writer, a: usize, b: usize) -> (usize, usize) {
        let key = if a < b { (a, b) } else { (b, a) };
        if let Some(&e) = self.edges.get(&key) {
            return e;
        }
        let d = sub(self.pts[b], self.pts[a]);
        let l = len(d);
        let dir = w.add(&format!("DIRECTION('',({}))", d.iter().map(|c| real(c / l)).collect::<Vec<_>>().join(",")));
        let (pa, _) = self.vertex_of(w, a);
        let vector = w.add(&format!("VECTOR('',{},{})", r(dir), real(l)));
        let line = w.add(&format!("LINE('',{},{})", r(pa), r(vector)));
        let (_, va) = self.vertex_of(w, a);
        let (_, vb) = self.vertex_of(w, b);
        let id = w.add(&format!("EDGE_CURVE('',{},{},{},.T.)", r(va), r(vb), r(line)));
        self.edges.insert(key, (id, a));
        (id, a)
    }

    /// A face as a planar face bounded by its edges; None when its corners lie on a line.
    fn face_of(&mut self, c_w: &mut Writer, f: &Face) -> Option<usize> {
        let (n, x) = face_plane(f, self.pts)?;
        let mut oriented = Vec::with_capacity(f.v.len());
        for k in 0..f.v.len() {
            let a = f.v[k];
            let b = f.v[(k + 1) % f.v.len()];
            let (id, from) = self.edge_of(c_w, a, b);
            oriented.push(c_w.add(&format!("ORIENTED_EDGE('',*,*,{},{})", r(id), if from == a { ".T." } else { ".F." })));
        }
        let loop_id = c_w.add(&format!("EDGE_LOOP('',({}))", join_refs(&oriented)));
        let bound = c_w.add(&format!("FACE_OUTER_BOUND('',{},.T.)", r(loop_id)));
        let (p0, _) = self.vertex_of(c_w, f.v[0]);
        let dn = c_w.add(&format!("DIRECTION('',({},{},{}))", real(n[0]), real(n[1]), real(n[2])));
        let dx = c_w.add(&format!("DIRECTION('',({},{},{}))", real(x[0]), real(x[1]), real(x[2])));
        let axes = c_w.add(&format!("AXIS2_PLACEMENT_3D('',{},{},{})", r(p0), r(dn), r(dx)));
        let plane = c_w.add(&format!("PLANE('',{})", r(axes)));
        Some(c_w.add(&format!("ADVANCED_FACE('',({}),{},.T.)", r(bound), r(plane), )))
    }
}

/// The exportStep body: the file's text in pieces, and its counts (solids, surfaces, faces) as the TypeScript gives them.
pub fn export_step(model: &ModelIn, trimmed: bool, title: &str, now_ms: f64, version: &str) -> Result<Value, String> {
    let (schema, protocol) = schema_of(version)?;
    let fields = utc_fields(now_ms)?;
    let base = if title.is_empty() { "drawing" } else { title };
    let stamp = format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}", fields.0, fields.1, fields.2, fields.3, fields.4, fields.5);
    let mut c = Ctx { w: Writer { lines: Lines::new(), count: 0 }, styles: HashMap::new(), solids: Vec::new(), surfaces: Vec::new(), styled: Vec::new(), faces: 0 };
    for line in [
        "ISO-10303-21;".to_string(),
        "HEADER;".to_string(),
        "FILE_DESCRIPTION(('Rodeo 3D model'),'2;1');".to_string(),
        format!("FILE_NAME({},'{}',(''),(''),'Rodeo','Rodeo','');", step_string(&format!("{base}.stp")), stamp),
        format!("FILE_SCHEMA(('{schema}'));"),
        "ENDSEC;".to_string(),
        "DATA;".to_string(),
    ] {
        c.w.lines.line(&line);
    }
    let w = &mut c.w;
    let config = version == "ap203";
    let styling = !config;

    // the part, its units and its frame
    let app = w.add(&format!("APPLICATION_CONTEXT('{}')", protocol.context));
    w.add(&format!("APPLICATION_PROTOCOL_DEFINITION('international standard','{}',{},{})", protocol.name, protocol.year, r(app)));
    let context = if config { w.add(&format!("MECHANICAL_CONTEXT('',{},'mechanical')", r(app))) } else { w.add(&format!("PRODUCT_CONTEXT('',{},'mechanical')", r(app))) };
    let product = w.add(&format!("PRODUCT({},{},'',({}))", step_string(base), step_string(base), r(context)));
    w.add(&format!("PRODUCT_RELATED_PRODUCT_CATEGORY('{}',$,({}))", if config { "detail" } else { "part" }, r(product)));
    let formation = if config {
        w.add(&format!("PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',{},.NOT_KNOWN.)", r(product)))
    } else {
        w.add(&format!("PRODUCT_DEFINITION_FORMATION('','',{})", r(product)))
    };
    let frame_of = if config { w.add(&format!("DESIGN_CONTEXT('',{},'design')", r(app))) } else { w.add(&format!("PRODUCT_DEFINITION_CONTEXT('part definition',{},'design')", r(app))) };
    let definition = w.add(&format!("PRODUCT_DEFINITION('design','',{},{})", r(formation), r(frame_of)));
    let shape = w.add(&format!("PRODUCT_DEFINITION_SHAPE('','',{})", r(definition)));
    let mm = w.add("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))");
    let radian = w.add("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))");
    let steradian = w.add("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())");
    let accuracy = w.add(&format!("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),{},'distance_accuracy_value','confusion accuracy')", r(mm)));
    let ctx = w.add(&format!(
        "(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT(({})) GLOBAL_UNIT_ASSIGNED_CONTEXT(({},{},{})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))",
        r(accuracy),
        r(mm),
        r(radian),
        r(steradian)
    ));
    let origin = w.add("CARTESIAN_POINT('',(0.,0.,0.))");
    let dz = w.add("DIRECTION('',(0.,0.,1.))");
    let dx = w.add("DIRECTION('',(1.,0.,0.))");
    let frame = w.add(&format!("AXIS2_PLACEMENT_3D('',{},{},{})", r(origin), r(dz), r(dx)));
    let root = w.add(&format!("SHAPE_REPRESENTATION('',({}),{})", r(frame), r(ctx)));
    w.add(&format!("SHAPE_DEFINITION_REPRESENTATION({},{})", r(shape), r(root)));
    if config {
        configuration(Config { product, formation, definition, when: fields, w });
    }

    for layer in &model.layers {
        let mut on_layer: Vec<usize> = Vec::new();
        for obj in &layer.objects {
            let ob = object_bodies(&obj.pieces);
            if ob.bodies.is_empty() {
                continue;
            }
            let name = step_string(&obj.name);
            // each body (trimmed: each face a body of its own, as the TypeScript flattens them)
            let bodies: Vec<Vec<Face>> = if trimmed { ob.bodies.iter().flatten().map(|f| vec![f.clone()]).collect() } else { ob.bodies.clone() };
            for body in &bodies {
                let mut bw = Body { pts: &ob.pts, vertex_ids: HashMap::new(), edges: HashMap::new() };
                let mut written: Vec<(usize, usize)> = Vec::new();
                for f in body {
                    if let Some(id) = bw.face_of(&mut c.w, f) {
                        c.faces += 1;
                        written.push((f.color, id));
                    }
                }
                if written.is_empty() {
                    continue;
                }
                let ids: Vec<usize> = written.iter().map(|w| w.1).collect();
                // the body takes the colour most of its faces have (the first to reach the most, as a stable sort gives)
                let mut counts: Vec<(usize, usize)> = Vec::new();
                for &(col, _) in &written {
                    match counts.iter_mut().find(|e| e.0 == col) {
                        Some(e) => e.1 += 1,
                        None => counts.push((col, 1)),
                    }
                }
                let mut main = counts[0];
                for &e in &counts[1..] {
                    if e.1 > main.1 {
                        main = e;
                    }
                }
                let main = main.0;
                let item = if !trimmed && closes(body) && written.len() == body.len() {
                    let shell = c.w.add(&format!("CLOSED_SHELL('',({}))", join_refs(&ids)));
                    let item = c.w.add(&format!("MANIFOLD_SOLID_BREP({},{})", name, r(shell)));
                    c.solids.push(item);
                    item
                } else {
                    let shell = c.w.add(&format!("OPEN_SHELL('',({}))", join_refs(&ids)));
                    let item = c.w.add(&format!("SHELL_BASED_SURFACE_MODEL({},({}))", name, r(shell)));
                    c.surfaces.push(item);
                    item
                };
                on_layer.push(item);
                if !styling {
                    continue;
                }
                let s = style_of(&mut c, &ob.colours[main]);
                let st = c.w.add(&format!("STYLED_ITEM('color',({}),{})", r(s), r(item)));
                c.styled.push(st);
                for &(col, id) in &written {
                    if col != main {
                        let s = style_of(&mut c, &ob.colours[col]);
                        let st = c.w.add(&format!("STYLED_ITEM('color',({}),{})", r(s), r(id)));
                        c.styled.push(st);
                    }
                }
            }
        }
        if !on_layer.is_empty() && styling {
            let lname = layer.name.clone().unwrap_or_else(|| "Layer".to_string());
            c.w.add(&format!("PRESENTATION_LAYER_ASSIGNMENT({},'',({}))", step_string(&lname), join_refs(&on_layer)));
        }
    }

    if !c.solids.is_empty() {
        let mut list = vec![frame];
        list.extend(c.solids.iter().copied());
        let sh = c.w.add(&format!("ADVANCED_BREP_SHAPE_REPRESENTATION('',({}),{})", join_refs(&list), r(ctx)));
        c.w.add(&format!("SHAPE_REPRESENTATION_RELATIONSHIP('','',{},{})", r(root), r(sh)));
    }
    if !c.surfaces.is_empty() {
        let mut list = vec![frame];
        list.extend(c.surfaces.iter().copied());
        let sh = c.w.add(&format!("MANIFOLD_SURFACE_SHAPE_REPRESENTATION('',({}),{})", join_refs(&list), r(ctx)));
        c.w.add(&format!("SHAPE_REPRESENTATION_RELATIONSHIP('','',{},{})", r(root), r(sh)));
    }
    if !c.styled.is_empty() {
        c.w.add(&format!("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',({}),{})", join_refs(&c.styled), r(ctx)));
    }
    c.w.lines.line("ENDSEC;");
    c.w.lines.line("END-ISO-10303-21;");
    let (solids, surfaces, faces) = (c.solids.len(), c.surfaces.len(), c.faces);
    let parts = std::mem::replace(&mut c.w.lines, Lines::new()).done();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Arr(parts.into_iter().map(Value::Str).collect()))
            .set("solids", solids as f64)
            .set("surfaces", surfaces as f64)
            .set("faces", faces as f64),
    ))
}
