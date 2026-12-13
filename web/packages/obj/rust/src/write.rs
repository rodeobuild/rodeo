//! The OBJ writer's pure step (../../src/write.ts's objFiles) step for step: the TypeScript resolves the drawing's names,
//! colours and textures (the callbacks and the editor's pictures) and gathers each mesh's plain data; this writes the
//! .obj lines in the parts joinParts cuts them into, the .mtl text and the texture images the file names.

use crate::jsx::{push_num6, text_key6};
use rodeo_format::js;
use std::collections::HashMap;

/// The part size of @rodeo.build/codecs' joinParts (PART_CHARS: 16 MiB of text).
const PART_CHARS: usize = 16 * 1024 * 1024;

/// One mesh as write.ts's objFiles reads it (the texture fields are 0 and empty when the mesh shows none).
pub struct Mesh<'a> {
    /// the layer's name, when the layer differs from the one before (`layer_start`)
    pub layer_name: &'a str,
    pub layer_start: bool,
    pub object_name: &'a str,
    /// the colour as three 0..1 channels
    pub rgb: [f64; 3],
    /// the material key write.ts makes of it: a texture's, or the colour's (lower case) and opacity's
    pub key: &'a str,
    pub opacity: f64,
    /// the texture index, and its image's file type: 1 png, 2 jpg
    pub texture: usize,
    pub ext: u8,
    pub triangles: &'a [f32],
    /// the texture coordinates, two a corner
    pub uvs: &'a [f32],
}

/// What the writer gives: the .obj in pieces, the .mtl text (for a textured file), and the textures the .mtl names in
/// the order their files come (each once).
pub struct Files {
    pub parts: Vec<String>,
    pub mtl: String,
    pub images: Vec<usize>,
}

/// `t[i]` as a float, or NaN past the end (where write.ts's `undefined` gives NaN in `num`).
fn at(t: &[f32], i: usize) -> f64 {
    t.get(i).map_or(f64::NAN, |x| *x as f64)
}

/// The lines in joinParts' parts (as ../../ply's and ../../stl's writers cut them), each line's UTF-16 units counted.
struct Parts {
    parts: Vec<String>,
    cur: String,
    first: bool,
    line_start: usize,
    chars: usize,
}

impl Parts {
    /// Starts a line: its separator, which joins it to the one before in the same part.
    fn start(&mut self) {
        if !self.first {
            self.cur.push('\n');
        }
        self.first = false;
        self.line_start = self.cur.len();
    }

    /// Ends the line started last; `last` for the file's final line, which ends the last part.
    fn end(&mut self, last: bool) {
        self.chars += js::utf16_len(&self.cur[self.line_start..]) + 1;
        if self.chars >= PART_CHARS || last {
            if !last {
                self.cur.push('\n');
            }
            self.parts.push(std::mem::take(&mut self.cur));
            self.first = true;
            self.chars = 0;
        }
    }

    fn line(&mut self, text: &str) {
        self.start();
        self.cur.push_str(text);
        self.end(false);
    }
}

/// Appends write.ts's `num` for each value, separated by spaces.
fn push_nums(out: &mut String, values: &[f64]) {
    for (i, v) in values.iter().enumerate() {
        if i > 0 {
            out.push(' ');
        }
        push_num6(out, *v);
    }
}

/// write.ts's objFiles: `textured` when the file has its .mtl (a base name is given and a mesh shows a texture).
pub fn obj_files(meshes: &[Mesh], textured: bool, lib: &str) -> Files {
    let mut out = Parts { parts: Vec::new(), cur: String::new(), first: true, line_start: 0, chars: 0 };
    out.line("# Rodeo 3D model");
    out.line("# units: metres, y up");
    if textured {
        out.line(&format!("mtllib {lib}.mtl"));
    }
    out.line("");

    // a material per key, made the first time its key is met
    let mut materials: HashMap<&str, usize> = HashMap::new();
    let mut mtl: Vec<String> = vec!["# Rodeo 3D model materials".to_string(), String::new()];
    let mut images: Vec<usize> = Vec::new();
    // the texture coordinates are numbered across the file, from 1
    let mut vt: usize = 1;
    let mut base1: usize = 1;

    for m in meshes {
        if m.layer_start {
            out.line(&format!("g {}", m.layer_name));
        }
        out.line(&format!("o {}", m.object_name));
        let tex = if textured { m.texture } else { 0 };
        if textured {
            let k = match materials.get(m.key) {
                Some(k) => *k,
                None => {
                    let k = materials.len();
                    materials.insert(m.key, k);
                    mtl.push(format!("newmtl mat{k}"));
                    let mut kd = String::from("Kd ");
                    push_nums(&mut kd, &m.rgb);
                    mtl.push(kd);
                    if m.opacity < 1.0 {
                        let mut d = String::from("d ");
                        push_num6(&mut d, m.opacity);
                        mtl.push(d);
                    }
                    if tex > 0 {
                        let ext = if m.ext == 1 { "png" } else { "jpg" };
                        mtl.push(format!("map_Kd tex{tex}.{ext}"));
                        if !images.contains(&tex) {
                            images.push(tex);
                        }
                    }
                    mtl.push(String::new());
                    k
                }
            };
            out.line(&format!("usemtl mat{k}"));
        }
        let mut colour = String::new();
        push_nums(&mut colour, &m.rgb);

        // a vertex is keyed by its position, and with a texture by its texture coordinates too
        let mut index: HashMap<[u64; 5], (usize, usize)> = HashMap::new();
        let mut faces: Vec<String> = Vec::new();
        let t = m.triangles;
        let textured_mesh = tex > 0;
        let mut i = 0;
        while i < t.len() {
            let mut corner = [(0usize, 0usize); 3];
            for (c, slot) in corner.iter_mut().enumerate() {
                let k = 3 * c;
                // the position as write.ts writes it: x, z and -y, each over 1000
                let pos = [at(t, i + k) * 0.001, at(t, i + k + 2) * 0.001, -at(t, i + k + 1) * 0.001];
                let (u0, u1) = if textured_mesh {
                    let j = (i / 9) * 6 + c * 2;
                    (at(m.uvs, j), at(m.uvs, j + 1))
                } else {
                    (0.0, 0.0)
                };
                let key = [
                    text_key6(pos[0]),
                    text_key6(pos[1]),
                    text_key6(pos[2]),
                    if textured_mesh { text_key6(u0) } else { 0 },
                    if textured_mesh { text_key6(u1) } else { 0 },
                ];
                let found = match index.get(&key) {
                    Some(found) => *found,
                    None => {
                        let v = base1 + index.len();
                        let tt = if textured_mesh {
                            let n = vt;
                            vt += 1;
                            n
                        } else {
                            0
                        };
                        index.insert(key, (v, tt));
                        let mut vline = String::from("v ");
                        push_nums(&mut vline, &pos);
                        vline.push(' ');
                        vline.push_str(&colour);
                        out.line(&vline);
                        if textured_mesh {
                            let mut vt_line = String::from("vt ");
                            push_nums(&mut vt_line, &[u0, u1]);
                            out.line(&vt_line);
                        }
                        (v, tt)
                    }
                };
                *slot = found;
            }
            // a triangle squashed to a line or point by the rounding draws nothing
            if corner[0].0 != corner[1].0 && corner[1].0 != corner[2].0 && corner[0].0 != corner[2].0 {
                let mut f = String::from("f");
                for (v, tt) in corner {
                    f.push(' ');
                    js::push_num(&mut f, v as f64);
                    if textured_mesh {
                        f.push('/');
                        js::push_num(&mut f, tt as f64);
                    }
                }
                faces.push(f);
            }
            i += 9;
        }
        base1 += index.len();
        // the faces after the mesh's vertices
        for f in &faces {
            out.line(f);
        }
    }
    // the file's last line, empty, which ends the last part
    out.start();
    out.end(true);
    Files { parts: out.parts, mtl: mtl.join("\n"), images }
}
