//! ../src/write.ts's exportStep in Rust (op 50), step for step, with the writer's pieces (PartsWriter: each line ended by a
//! newline, a piece cut once it is about 16 M UTF-16 units long, the same pieces as the TypeScript's), the entities
//! numbered in the order they are added (a nested add is added before the entity that holds it, as the template
//! literals evaluate), and the dates from the milliseconds sent in (toISOString's fields; a year outside 0 to 9999, or
//! an invalid date, goes to the TypeScript). The model is gathered in TypeScript as plain data (model_of below).
//!
//! Each entity is written straight into the piece's text (`Writer::add` takes a closure that appends the entity's
//! text): no `format!` and no string per reference or number, the numbers as JavaScript's own String(n) prints them
//! (js::push_num, into the same buffer). A nested entity is added (with its own `add`) before the closure of the one
//! holding it runs, so the closure only reads ids already made.

use crate::bodies::{closes, face_plane, len, object_bodies, sub, Face, ObjectBodies, Piece, V3};
use crate::fx::FxMap;
use rodeo_codecs::step21::step_string;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};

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
        self.chars += utf16_len(s) + 1;
        self.pending = true;
        if self.chars >= PART_CHARS {
            self.flush();
        }
    }

    /// One entity line, `#n=` then what `f` writes, then `;` and the newline; its text is counted as it is written. The
    /// line's start and end are calls (`open`, `close`), not inlined into each entity's code: the writer adds some sixty
    /// kinds of entity, and V8 compiles a function whole on its first call, so a first export compiles less.
    #[inline(always)]
    fn entity(&mut self, n: usize, f: impl FnOnce(&mut String)) {
        let start = self.open(n);
        f(&mut self.cur);
        self.close(start);
    }

    /// Starts entity n's line, `#n=`: where it starts.
    #[inline(never)]
    fn open(&mut self, n: usize) -> usize {
        let start = self.cur.len();
        self.cur.push('#');
        put_int(&mut self.cur, n);
        self.cur.push('=');
        start
    }

    /// Ends the line begun at `start`: `;` and the newline, counted.
    #[inline(never)]
    fn close(&mut self, start: usize) {
        self.cur.push_str(";\n");
        self.chars += utf16_len(&self.cur[start..self.cur.len() - 1]) + 1;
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

/// The UTF-16 length of a text: its bytes when it is ASCII (most of a STEP file is).
fn utf16_len(s: &str) -> usize {
    if s.is_ascii() {
        s.len()
    } else {
        js::utf16_len(s)
    }
}

/// Appends a whole number's decimal digits.
pub fn put_int(buf: &mut String, n: usize) {
    let mut digits = [0u8; 20];
    let mut i = digits.len();
    let mut n = n;
    loop {
        i -= 1;
        digits[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    // ASCII digits: always valid UTF-8
    buf.push_str(std::str::from_utf8(&digits[i..]).unwrap_or(""));
}

/// Appends a reference to entity n: `#n`.
pub fn put_ref(buf: &mut String, n: usize) {
    buf.push('#');
    put_int(buf, n);
}

/// Appends references separated by commas (a list's entries).
pub fn put_refs(buf: &mut String, ids: &[usize]) {
    for (k, &n) in ids.iter().enumerate() {
        if k > 0 {
            buf.push(',');
        }
        put_ref(buf, n);
    }
}

/// Appends a STEP real (write.ts's real): always with a point, to a millionth; 1.E-07 for an exponent.
pub fn put_real(buf: &mut String, v: f64) {
    let r = js::round(v * 1e6) / 1e6;
    let r = if r == 0.0 { 0.0 } else { r };
    let start = buf.len();
    js::push_num(buf, r);
    // the text this number wrote (ASCII): where its exponent's e is, and whether it has a point
    let (mut at_e, mut has_dot) = (None, false);
    for (p, &b) in buf.as_bytes()[start..].iter().enumerate() {
        match b {
            b'e' => at_e = Some(start + p),
            b'.' => has_dot = true,
            _ => {}
        }
    }
    match at_e {
        None => {
            if !has_dot {
                buf.push('.');
            }
        }
        Some(at) => {
            if has_dot {
                buf.replace_range(at..at + 1, "E");
            } else {
                buf.replace_range(at..at + 1, ".E");
            }
        }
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
    /// Adds an entity: its number is the next one, and `f` writes its text (after any entity it holds was added).
    pub fn add(&mut self, f: impl FnOnce(&mut String)) -> usize {
        self.count += 1;
        self.lines.entity(self.count, f);
        self.count
    }

    /// Adds an entity whose text is a constant.
    pub fn add_str(&mut self, s: &str) -> usize {
        self.add(|e| e.push_str(s))
    }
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

struct Protocol {
    context: &'static str,
    name: &'static str,
    year: i64,
}

/// The configuration-management entities an AP203 file carries (write.ts's configuration).
struct Config<'a> {
    product: usize,
    formation: usize,
    definition: usize,
    when: (i64, i64, i64, i64, i64, i64),
    w: &'a mut Writer,
}

/// Its own function (AP203 only), so an AP214 or AP242 export doesn't compile it.
#[inline(never)]
fn configuration(c: Config) {
    let w = c.w;
    let p = w.add_str("PERSON('Rodeo',$,'Rodeo',$,$,$)");
    let o = w.add_str("ORGANIZATION('Rodeo','Rodeo','')");
    let pao = w.add(|e| {
        e.push_str("PERSON_AND_ORGANIZATION(");
        put_ref(e, p);
        e.push(',');
        put_ref(e, o);
        e.push(')');
    });
    let role = w.add_str("PERSON_AND_ORGANIZATION_ROLE('creator')");
    w.add(|e| {
        e.push_str("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(");
        put_ref(e, pao);
        e.push(',');
        put_ref(e, role);
        e.push_str(",(");
        put_ref(e, c.definition);
        e.push_str("))");
    });
    let role = w.add_str("PERSON_AND_ORGANIZATION_ROLE('design_owner')");
    w.add(|e| {
        e.push_str("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(");
        put_ref(e, pao);
        e.push(',');
        put_ref(e, role);
        e.push_str(",(");
        put_ref(e, c.product);
        e.push_str("))");
    });
    // the moment the file is written, in UTC
    let (y, mo, d, h, mi, s) = c.when;
    let zone = w.add_str("COORDINATED_UNIVERSAL_TIME_OFFSET(0,0,.AHEAD.)");
    let time = w.add(|e| {
        e.push_str(&format!("LOCAL_TIME({},{},", h, mi));
        put_real(e, s as f64);
        e.push(',');
        put_ref(e, zone);
        e.push(')');
    });
    let date = w.add(|e| e.push_str(&format!("CALENDAR_DATE({},{},{})", y, mo, d)));
    let when = w.add(|e| {
        e.push_str("DATE_AND_TIME(");
        put_ref(e, date);
        e.push(',');
        put_ref(e, time);
        e.push(')');
    });
    let role = w.add_str("DATE_TIME_ROLE('creation_date')");
    w.add(|e| {
        e.push_str("CC_DESIGN_DATE_AND_TIME_ASSIGNMENT(");
        put_ref(e, when);
        e.push(',');
        put_ref(e, role);
        e.push_str(",(");
        put_ref(e, c.definition);
        e.push_str("))");
    });
    let status = w.add_str("APPROVAL_STATUS('not_yet_approved')");
    let approval = w.add(|e| {
        e.push_str("APPROVAL(");
        put_ref(e, status);
        e.push_str(",'')");
    });
    let role = w.add_str("APPROVAL_ROLE('APPROVER')");
    w.add(|e| {
        e.push_str("APPROVAL_PERSON_ORGANIZATION(");
        put_ref(e, pao);
        e.push(',');
        put_ref(e, approval);
        e.push(',');
        put_ref(e, role);
        e.push(')');
    });
    w.add(|e| {
        e.push_str("APPROVAL_DATE_TIME(");
        put_ref(e, when);
        e.push(',');
        put_ref(e, approval);
        e.push(')');
    });
    w.add(|e| {
        e.push_str("CC_DESIGN_APPROVAL(");
        put_ref(e, approval);
        e.push_str(",(");
        put_ref(e, c.formation);
        e.push(',');
        put_ref(e, c.definition);
        e.push_str("))");
    });
    let level = w.add_str("SECURITY_CLASSIFICATION_LEVEL('unclassified')");
    let classification = w.add(|e| {
        e.push_str("SECURITY_CLASSIFICATION('unclassified','',");
        put_ref(e, level);
        e.push(')');
    });
    w.add(|e| {
        e.push_str("CC_DESIGN_SECURITY_CLASSIFICATION(");
        put_ref(e, classification);
        e.push_str(",(");
        put_ref(e, c.formation);
        e.push_str("))");
    });
}

/// The colour styles, made once each, and the file's other state (write.ts's closures over the whole file).
struct Ctx {
    w: Writer,
    styles: FxMap<String, usize>,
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
    let colour = w.add(|e| {
        e.push_str("COLOUR_RGB('',");
        put_real(e, r0);
        e.push(',');
        put_real(e, g0);
        e.push(',');
        put_real(e, b0);
        e.push(')');
    });
    let fac = w.add(|e| {
        e.push_str("FILL_AREA_STYLE_COLOUR('',");
        put_ref(e, colour);
        e.push(')');
    });
    let fill = w.add(|e| {
        e.push_str("FILL_AREA_STYLE('',(");
        put_ref(e, fac);
        e.push_str("))");
    });
    let ssfa = w.add(|e| {
        e.push_str("SURFACE_STYLE_FILL_AREA(");
        put_ref(e, fill);
        e.push(')');
    });
    let side = w.add(|e| {
        e.push_str("SURFACE_SIDE_STYLE('',(");
        put_ref(e, ssfa);
        e.push_str("))");
    });
    let usage = w.add(|e| {
        e.push_str("SURFACE_STYLE_USAGE(.BOTH.,");
        put_ref(e, side);
        e.push(')');
    });
    let s = w.add(|e| {
        e.push_str("PRESENTATION_STYLE_ASSIGNMENT((");
        put_ref(e, usage);
        e.push_str("))");
    });
    c.styles.insert(css.to_string(), s);
    s
}

/// The writer's per-body closures (vertexOf, edgeOf and faceOf), over the object's points and this body's vertices and edges.
struct Body<'a> {
    pts: &'a [V3],
    vertex_ids: FxMap<usize, (usize, usize)>,
    edges: FxMap<(usize, usize), (usize, usize)>,
}

impl Body<'_> {
    fn vertex_of(&mut self, w: &mut Writer, n: usize) -> (usize, usize) {
        if let Some(&e) = self.vertex_ids.get(&n) {
            return e;
        }
        let p = self.pts[n];
        let point = w.add(|e| {
            e.push_str("CARTESIAN_POINT('',(");
            put_real(e, p[0]);
            e.push(',');
            put_real(e, p[1]);
            e.push(',');
            put_real(e, p[2]);
            e.push_str("))");
        });
        let vertex = w.add(|e| {
            e.push_str("VERTEX_POINT('',");
            put_ref(e, point);
            e.push(')');
        });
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
        let dir = w.add(|e| {
            e.push_str("DIRECTION('',(");
            for (k, &c) in d.iter().enumerate() {
                if k > 0 {
                    e.push(',');
                }
                put_real(e, c / l);
            }
            e.push_str("))");
        });
        let (pa, _) = self.vertex_of(w, a);
        let vector = w.add(|e| {
            e.push_str("VECTOR('',");
            put_ref(e, dir);
            e.push(',');
            put_real(e, l);
            e.push(')');
        });
        let line = w.add(|e| {
            e.push_str("LINE('',");
            put_ref(e, pa);
            e.push(',');
            put_ref(e, vector);
            e.push(')');
        });
        let (_, va) = self.vertex_of(w, a);
        let (_, vb) = self.vertex_of(w, b);
        let id = w.add(|e| {
            e.push_str("EDGE_CURVE('',");
            put_ref(e, va);
            e.push(',');
            put_ref(e, vb);
            e.push(',');
            put_ref(e, line);
            e.push_str(",.T.)");
        });
        self.edges.insert(key, (id, a));
        (id, a)
    }

    /// A face as a planar face bounded by its edges; None when its corners lie on a line.
    fn face_of(&mut self, w: &mut Writer, f: &Face) -> Option<usize> {
        let (n, x) = face_plane(f, self.pts)?;
        let mut oriented: Vec<usize> = Vec::with_capacity(f.v.len());
        for k in 0..f.v.len() {
            let a = f.v[k];
            let b = f.v[(k + 1) % f.v.len()];
            let (id, from) = self.edge_of(w, a, b);
            oriented.push(w.add(|e| {
                e.push_str("ORIENTED_EDGE('',*,*,");
                put_ref(e, id);
                e.push_str(if from == a { ",.T.)" } else { ",.F.)" });
            }));
        }
        let loop_id = w.add(|e| {
            e.push_str("EDGE_LOOP('',(");
            put_refs(e, &oriented);
            e.push_str("))");
        });
        let bound = w.add(|e| {
            e.push_str("FACE_OUTER_BOUND('',");
            put_ref(e, loop_id);
            e.push_str(",.T.)");
        });
        let (p0, _) = self.vertex_of(w, f.v[0]);
        let dn = w.add(|e| {
            e.push_str("DIRECTION('',(");
            put_real(e, n[0]);
            e.push(',');
            put_real(e, n[1]);
            e.push(',');
            put_real(e, n[2]);
            e.push_str("))");
        });
        let dx = w.add(|e| {
            e.push_str("DIRECTION('',(");
            put_real(e, x[0]);
            e.push(',');
            put_real(e, x[1]);
            e.push(',');
            put_real(e, x[2]);
            e.push_str("))");
        });
        let axes = w.add(|e| {
            e.push_str("AXIS2_PLACEMENT_3D('',");
            put_ref(e, p0);
            e.push(',');
            put_ref(e, dn);
            e.push(',');
            put_ref(e, dx);
            e.push(')');
        });
        let plane = w.add(|e| {
            e.push_str("PLANE('',");
            put_ref(e, axes);
            e.push(')');
        });
        Some(w.add(|e| {
            e.push_str("ADVANCED_FACE('',(");
            put_ref(e, bound);
            e.push(')');
            e.push(',');
            put_ref(e, plane);
            e.push_str(",.T.)");
        }))
    }
}

/// One body of an object written as its item (a closed solid or a surface model), its faces styled and its item listed on
/// the layer. `body` is one body's faces (a trimmed model's body is one face, borrowed as a slice, not copied).
fn write_body(c: &mut Ctx, ob: &ObjectBodies, body: &[Face], name: &str, trimmed: bool, styling: bool, on_layer: &mut Vec<usize>) {
    let mut bw = Body { pts: &ob.pts, vertex_ids: FxMap::default(), edges: FxMap::default() };
    let mut written: Vec<(usize, usize)> = Vec::new();
    for f in body {
        if let Some(id) = bw.face_of(&mut c.w, f) {
            c.faces += 1;
            written.push((f.color, id));
        }
    }
    if written.is_empty() {
        return;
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
        let shell = c.w.add(|e| {
            e.push_str("CLOSED_SHELL('',(");
            put_refs(e, &ids);
            e.push_str("))");
        });
        let item = c.w.add(|e| {
            e.push_str("MANIFOLD_SOLID_BREP(");
            e.push_str(name);
            e.push(',');
            put_ref(e, shell);
            e.push(')');
        });
        c.solids.push(item);
        item
    } else {
        let shell = c.w.add(|e| {
            e.push_str("OPEN_SHELL('',(");
            put_refs(e, &ids);
            e.push_str("))");
        });
        let item = c.w.add(|e| {
            e.push_str("SHELL_BASED_SURFACE_MODEL(");
            e.push_str(name);
            e.push_str(",(");
            put_ref(e, shell);
            e.push_str("))");
        });
        c.surfaces.push(item);
        item
    };
    on_layer.push(item);
    if !styling {
        return;
    }
    let s = style_of(c, &ob.colours[main]);
    let st = c.w.add(|e| {
        e.push_str("STYLED_ITEM('color',(");
        put_ref(e, s);
        e.push_str("),");
        put_ref(e, item);
        e.push(')');
    });
    c.styled.push(st);
    for &(col, id) in &written {
        if col != main {
            let s = style_of(c, &ob.colours[col]);
            let st = c.w.add(|e| {
                e.push_str("STYLED_ITEM('color',(");
                put_ref(e, s);
                e.push_str("),");
                put_ref(e, id);
                e.push(')');
            });
            c.styled.push(st);
        }
    }
}

/// The exportStep body: the file's text in pieces, and its counts (solids, surfaces, faces) as the TypeScript gives them.
pub fn export_step(model: &ModelIn, trimmed: bool, title: &str, now_ms: f64, version: &str) -> Result<Value, String> {
    let (schema, protocol) = schema_of(version)?;
    let fields = utc_fields(now_ms)?;
    let base = if title.is_empty() { "drawing" } else { title };
    let stamp = format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}", fields.0, fields.1, fields.2, fields.3, fields.4, fields.5);
    let mut c = Ctx { w: Writer { lines: Lines::new(), count: 0 }, styles: FxMap::default(), solids: Vec::new(), surfaces: Vec::new(), styled: Vec::new(), faces: 0 };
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
    let config = version == "ap203";
    let styling = !config;

    // the part, its units and its frame
    let app = c.w.add(|e| {
        e.push_str("APPLICATION_CONTEXT('");
        e.push_str(protocol.context);
        e.push_str("')");
    });
    c.w.add(|e| {
        e.push_str("APPLICATION_PROTOCOL_DEFINITION('international standard','");
        e.push_str(protocol.name);
        e.push_str("',");
        e.push_str(&protocol.year.to_string());
        e.push(',');
        put_ref(e, app);
        e.push(')');
    });
    let context = c.w.add(|e| {
        e.push_str(if config { "MECHANICAL_CONTEXT(''," } else { "PRODUCT_CONTEXT(''," });
        put_ref(e, app);
        e.push_str(",'mechanical')");
    });
    let product_name = step_string(base);
    let product = c.w.add(|e| {
        e.push_str("PRODUCT(");
        e.push_str(&product_name);
        e.push(',');
        e.push_str(&product_name);
        e.push_str(",'',(");
        put_ref(e, context);
        e.push_str("))");
    });
    c.w.add(|e| {
        e.push_str(if config { "PRODUCT_RELATED_PRODUCT_CATEGORY('detail',$,(" } else { "PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(" });
        put_ref(e, product);
        e.push_str("))");
    });
    let formation = c.w.add(|e| {
        if config {
            e.push_str("PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',");
            put_ref(e, product);
            e.push_str(",.NOT_KNOWN.)");
        } else {
            e.push_str("PRODUCT_DEFINITION_FORMATION('','',");
            put_ref(e, product);
            e.push(')');
        }
    });
    let frame_of = c.w.add(|e| {
        if config {
            e.push_str("DESIGN_CONTEXT('',");
            put_ref(e, app);
            e.push_str(",'design')");
        } else {
            e.push_str("PRODUCT_DEFINITION_CONTEXT('part definition',");
            put_ref(e, app);
            e.push_str(",'design')");
        }
    });
    let definition = c.w.add(|e| {
        e.push_str("PRODUCT_DEFINITION('design','',");
        put_ref(e, formation);
        e.push(',');
        put_ref(e, frame_of);
        e.push(')');
    });
    let shape = c.w.add(|e| {
        e.push_str("PRODUCT_DEFINITION_SHAPE('','',");
        put_ref(e, definition);
        e.push(')');
    });
    let mm = c.w.add_str("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))");
    let radian = c.w.add_str("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))");
    let steradian = c.w.add_str("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())");
    let accuracy = c.w.add(|e| {
        e.push_str("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),");
        put_ref(e, mm);
        e.push_str(",'distance_accuracy_value','confusion accuracy')");
    });
    let ctx = c.w.add(|e| {
        e.push_str("(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((");
        put_ref(e, accuracy);
        e.push_str(")) GLOBAL_UNIT_ASSIGNED_CONTEXT((");
        put_ref(e, mm);
        e.push(',');
        put_ref(e, radian);
        e.push(',');
        put_ref(e, steradian);
        e.push_str(")) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))");
    });
    let origin = c.w.add_str("CARTESIAN_POINT('',(0.,0.,0.))");
    let dz = c.w.add_str("DIRECTION('',(0.,0.,1.))");
    let dx = c.w.add_str("DIRECTION('',(1.,0.,0.))");
    let frame = c.w.add(|e| {
        e.push_str("AXIS2_PLACEMENT_3D('',");
        put_ref(e, origin);
        e.push(',');
        put_ref(e, dz);
        e.push(',');
        put_ref(e, dx);
        e.push(')');
    });
    let root = c.w.add(|e| {
        e.push_str("SHAPE_REPRESENTATION('',(");
        put_ref(e, frame);
        e.push_str("),");
        put_ref(e, ctx);
        e.push(')');
    });
    c.w.add(|e| {
        e.push_str("SHAPE_DEFINITION_REPRESENTATION(");
        put_ref(e, shape);
        e.push(',');
        put_ref(e, root);
        e.push(')');
    });
    if config {
        configuration(Config { product, formation, definition, when: fields, w: &mut c.w });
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
            if trimmed {
                for f in ob.bodies.iter().flatten() {
                    write_body(&mut c, &ob, std::slice::from_ref(f), &name, trimmed, styling, &mut on_layer);
                }
            } else {
                for body in &ob.bodies {
                    write_body(&mut c, &ob, body, &name, trimmed, styling, &mut on_layer);
                }
            }
        }
        if !on_layer.is_empty() && styling {
            let lname = layer.name.clone().unwrap_or_else(|| "Layer".to_string());
            c.w.add(|e| {
                e.push_str("PRESENTATION_LAYER_ASSIGNMENT(");
                e.push_str(&step_string(&lname));
                e.push_str(",'',(");
                put_refs(e, &on_layer);
                e.push_str("))");
            });
        }
    }

    if !c.solids.is_empty() {
        let mut list = vec![frame];
        list.extend(c.solids.iter().copied());
        let sh = c.w.add(|e| {
            e.push_str("ADVANCED_BREP_SHAPE_REPRESENTATION('',(");
            put_refs(e, &list);
            e.push_str("),");
            put_ref(e, ctx);
            e.push(')');
        });
        c.w.add(|e| {
            e.push_str("SHAPE_REPRESENTATION_RELATIONSHIP('','',");
            put_ref(e, root);
            e.push(',');
            put_ref(e, sh);
            e.push(')');
        });
    }
    if !c.surfaces.is_empty() {
        let mut list = vec![frame];
        list.extend(c.surfaces.iter().copied());
        let sh = c.w.add(|e| {
            e.push_str("MANIFOLD_SURFACE_SHAPE_REPRESENTATION('',(");
            put_refs(e, &list);
            e.push_str("),");
            put_ref(e, ctx);
            e.push(')');
        });
        c.w.add(|e| {
            e.push_str("SHAPE_REPRESENTATION_RELATIONSHIP('','',");
            put_ref(e, root);
            e.push(',');
            put_ref(e, sh);
            e.push(')');
        });
    }
    if !c.styled.is_empty() {
        c.w.add(|e| {
            e.push_str("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(");
            put_refs(e, &c.styled);
            e.push_str("),");
            put_ref(e, ctx);
            e.push(')');
        });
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
