// SketchUp import, the reading side (no DOM). parseSkp reads a .skp file, from SketchUp 2021 on (a
// zip around a tree of tagged records) and from the versions before it (an MFC archive, SketchUp 6
// to 2020), through openskp, an MIT reader worked out from the files themselves (no SketchUp SDK),
// into a MeshTree as import/mesh.ts has it, in inches and z up as SketchUp keeps every model.
// Components become symbols, as Vectorworks imports them: a definition is read once however often
// it is placed, and each instance places it through its transform (turned, mirrored or scaled). A
// component whose unpainted faces take an instance's paint is a symbol for each paint it is placed
// with ("Chair (Red)"), as a symbol has one look. Groups become groups of their own contents,
// placed. A part is the faces that share a tag and a colour. A face takes its front's material, else
// the nearest painted instance's above it, unless it has only a back material and the side painted is
// the one out: a container (a group's or a component's own faces) that is closed with its backs out,
// or open (one face, a sheet), where the back is what is seen (a face drawn flat on the ground is
// painted on its back, which faces down); a closed container with its fronts out has the back on the
// inside (a hull painted black within), so such a face keeps the paint or the file's front colour.
// Which way a container's shell faces is its signed volume about its own centroid against its area
// (shellSide, SHELL_K), so a single sheet away from the origin is open, not closed. Drawn on both sides;
// a group's tag goes down to what it holds and an instance's tag is its class (a face's own tag isn't read). A face with holes is
// cut into triangles, others stay whole. Components nested deeper than a symbol can be drawn are
// placed as groups instead. Shown edges no face uses are lines, joined end to end; guide lines are
// lines and guide points points, on their own tag, else tagged Guides; a hidden guide is left out
// and counted. Lines and guide points are all kept, however many a detailed model
// holds (its loose edges once outnumbered its faces). An image is a group holding its one textured face,
// lifted a millimetre off its plane so it shows over a face it is glued to (SketchUp draws it so).
// Loose edges of a curve SketchUp drew as an arc come in as arcs where the arc lies flat on the
// ground, else as lines. Texts come in as texts at their anchor, with a leader where the file has a
// pushpin one, in 12 point (the file's font size is not read); their height is left out, and they
// lie flat in plan. Scenes and the model's camera come in as named views. A face on a tag of its own
// keeps it. Unpainted faces take the file's front colour. Hidden faces and instances are left out as
// SketchUp leaves them out of view, and counted; things on a hidden tag come in, and the file names
// the tag hidden. A linear dimension lying in plan comes in as its drawing in plan (its dimension line, two extension
// lines, an end mark at each end and its text at the middle, turned along it), in a group of its own on its tag; one
// not in plan, a hidden one, or one with no points is counted. A section plane standing upright comes in as a line
// across the model in plan, with its name and an arrow for its normal's side, in a group; a plane not upright, a
// hidden one, or one outside the model is counted. Endless guide lines are left out and counted. A
// textured material's image (PNG or JPEG) is a texture its parts show, each face's corners placed
// on it as SketchUp places them (the side's own positioning, else the face's plane at the
// material's tile size), recoloured as SketchUp colorizes it; a face showing an instance's paint
// takes the plain placement.
// The file's location and shadow settings (Add Location's place, the north direction, the shadow time)
// come back as `location`, read from the bytes by skpGeo.ts: openskp doesn't return them. A file
// that was placed also gives `place`, which the app makes the drawing's georeferencing.

import earcut from "earcut";
import { computeFaceUv, faceUvBasis, isDrawableEdge, parseSkp as readModel, sniffImageMime, type ArcCurve, type Definition, type Dimension, type Edge, type Face, type Material, type SectionPlane, type SkpModel, type TextEntity, type Vertex } from "openskp";
import { type MeshFile, type MeshTree, type MeshTreeGroup, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { type MeshLine, type MeshPart, type MeshSection, type MeshTexture, type MeshView, flatFaces, flatUvs } from "@rodeo.build/format";
import { readSkpLocation, skpGeoreference, type SkpLocation } from "./skpGeo.ts";
import { sceneClasses, skpView } from "./skpViews.ts";

/** SketchUp's own name for Untagged */
const UNTAGGED = "Layer0";
/** deepest instance nesting followed */
const MAX_DEPTH = 64;
/** most levels of components placed as symbols in one another (Rodeo draws symbols 9 deep in plan) */
const MAX_NESTING = 8;
/**
 * most copies of components nested deeper than symbols can be drawn, placed as groups, in one file. Each copy is a group
 * of its own with its contents, and a component placed twice at each of many levels (openskp's vff_doubling_chain.skp,
 * 22 levels of two placements) makes 2^15 copies, which names more things than a document's name table holds and takes
 * a minute to name. 4,096 is far more than a real model nests, and the copies past it are counted, not drawn.
 */
const MAX_DEEP_COPIES = 4096;
/** the tag guides come in on */
const GUIDES = "Guides";
/** most points in a line (a 3D polygon counts its vertices in 16 bits) */
const MAX_LINE_POINTS = 60_000;
/** how far an image's face is lifted along its normal, in inches (a millimetre) */
const IMAGE_LIFT = 1 / 25.4;
/** millimetres in an inch */
const MM = 25.4;
/** a text's size in points on paper, SketchUp's default (openskp's typings don't give a text's font size) */
const TEXT_POINTS = 12;
/** how near to zero a plane's or a point's height must be to count as on the ground, in inches */
const GROUND = 1e-6;
/** how far from level a dimension's plane, or a section plane's normal, may lean and still count as in plan or upright (one degree) */
const LEVEL = Math.PI / 180;
/** a dimension's end mark, each way from the end, on paper in millimetres */
const TICK_MM = 1.5;
/** a dimension's text gap above its line, in millimetres on paper */
const GAP_MM = 0.5;
/** a section plane's arrow, its shaft and each barb, in millimetres on paper */
const ARROW_MM = 6;
const BARB_MM = 1.5;
/** a section plane's label, from the line's end, in millimetres on paper */
const LABEL_GAP_MM = 1.5;

/** x' = m[0]x + m[1]y + m[2]z + m[3], and so on for y' (m[4..7]) and z' (m[8..11]) */
type Affine = readonly number[];
const IDENTITY: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** a definition's faces' loops, each a corner list, outer loop first */
interface Geometry {
  loops: Map<Face, number[][]>;
  /** shown edges no face's loop runs along, joined end to end, each run's points */
  lines: number[][];
  /** a curve SketchUp drew as an arc, every shown edge of it loose: the arc, and its runs' points as lines */
  arcs: { arc: ArcCurve; lines: number[][] }[];
}

/**
 * openskp's reason for a file it can't read, in words for the person who opened it. The two reasons seen so far in public
 * files are said as what is wrong: a component list openskp can't find in a classic file (the file is damaged, or from a
 * layout that openskp 1.8 doesn't read yet, such as SketchUp 2021's Live Components); the rest keep openskp's wording
 * without its prefix.
 */
export function readReason(why: string): string {
  if (/implausible definition count/.test(why)) return "Rodeo can't find its list of components: the file is damaged, or it uses a layout Rodeo doesn't read yet";
  return why.replace(/^legacy \.skp parse failed: /, "");
}

/** A SketchUp file: its components as symbols, placed, and the rest as groups and meshes. */
export function parseSkp(bytes: Uint8Array): MeshFile & { location?: SkpLocation } {
  // the file's release, from its braced version: 2021 on is the ZIP container, whose dimensions keep the normal in planeX
  const release = /\{(\d+)\.\d+\.\d+\}/.exec(new TextDecoder("utf-16le").decode(bytes.subarray(0, 96)));
  const vff = release ? Number(release[1]) >= 21 : false;
  let model: SkpModel;
  try {
    model = readModel(bytes.slice().buffer);
  } catch (err) {
    const why = String(err instanceof Error ? err.message : err).replace(/\s*\|.*$/s, "");
    throw new Error(/bad header|magic/i.test(why) ? "it isn't a SketchUp file" : `its SketchUp data couldn't be read (${readReason(why)})`);
  }
  const hiddenTags = new Set(model.layers.filter((l) => l.hidden).map((l) => l.name));
  const geometry = new Map<Definition, Geometry>();
  const skipped: Record<string, number> = {};
  const count = (kind: string, n = 1): void => {
    if (n > 0) skipped[kind] = (skipped[kind] ?? 0) + n;
  };

  const geometryOf = (d: Definition): Geometry => {
    let g = geometry.get(d);
    if (g) return g;
    const edges = new Map(d.edges.map((e) => [e.id, e]));
    const used = new Set<number>();
    const loops = new Map<Face, number[][]>();
    const verts = new Map(d.vertices.map((v) => [v.id, v]));
    for (const f of d.faces) {
      const out: number[][] = [];
      for (const loop of f.loops) {
        const corners: number[] = [];
        let last = -1;
        for (const use of loop) {
          const e = edges.get(use.edgeId);
          if (!e) continue;
          used.add(e.id);
          // a forward use runs from the edge's start, a reversed one from its end
          const id = use.orientation === 1 ? e.v1Id : e.v2Id;
          const v = verts.get(id);
          if (!v || id === last) continue;
          corners.push(v.x, v.y, v.z);
          last = id;
        }
        if (corners.length >= 9 && corners[0] === corners[corners.length - 3] && corners[1] === corners[corners.length - 2] && corners[2] === corners[corners.length - 1]) {
          corners.length -= 3;
        }
        if (corners.length >= 9) out.push(corners);
      }
      loops.set(f, out);
    }
    // soft, smooth and hidden edges don't show in SketchUp either
    const loose = d.edges.filter((e) => !used.has(e.id) && isDrawableEdge(e));
    // an arc's loose edges stay together as one arc, if all of its shown edges are loose and on its circle
    const byCurve = new Map<number, Edge[]>();
    for (const e of d.edges) {
      if (e.curveId == null || !d.arcs.has(e.curveId)) continue;
      let list = byCurve.get(e.curveId);
      if (!list) byCurve.set(e.curveId, (list = []));
      list.push(e);
    }
    const arcs: Geometry["arcs"] = [];
    const inArc = new Set<Edge>();
    for (const [curveId, all] of byCurve) {
      const shown = all.filter((e) => isDrawableEdge(e));
      const arc = d.arcs.get(curveId)!;
      if (!shown.length || shown.some((e) => used.has(e.id)) || !onArc(shown, verts, arc)) continue;
      arcs.push({ arc, lines: chains(shown, verts) });
      for (const e of shown) inArc.add(e);
    }
    g = { loops, lines: chains(loose.filter((e) => !inArc.has(e)), verts), arcs };
    geometry.set(d, g);
    return g;
  };

  // Which side of a container's faces people see from outside. The signed volume of its faces (each triangle
  // fanned from its outer loop, turned to its face's front normal) against its area: a closed shell's fronts
  // point out when the volume is clearly positive, its backs out when clearly negative; anything else is open
  // (one face, a sheet). The volume is taken about the faces' own centroid, not the origin: an open sheet's volume
  // about the origin is its distance times its area, so a flat face away from the origin would look closed.
  // SHELL_K is about 0.002: a cube gives 0.068 and a 10 x 1 x 0.1 box 0.0096; a flat face gives 0.
  const SHELL_K = 0.002;
  const shellOf = new Map<Definition, "fronts" | "backs" | "open">();
  const sub = (a: number[], b: number[]): number[] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const shellSide = (d: Definition): "fronts" | "backs" | "open" => {
    let side = shellOf.get(d);
    if (side) return side;
    const loops = geometryOf(d).loops;
    const tris: number[][][] = [];
    let cx = 0, cy = 0, cz = 0, ca = 0;
    for (const f of d.faces) {
      const outer = loops.get(f)?.[0];
      if (!outer || outer.length < 9) continue;
      const v = (k: number) => [outer[3 * k], outer[3 * k + 1], outer[3 * k + 2]];
      const n = outer.length / 3;
      for (let i = 1; i + 1 < n; i++) {
        const a = v(0), b = v(i), c = v(i + 1);
        const cr = cross(sub(b, a), sub(c, a));
        const area = Math.hypot(cr[0], cr[1], cr[2]) / 2;
        if (!(area > 0)) continue;
        const turned = dot(cr, f.normal) < 0 ? [a, c, b] : [a, b, c];
        tris.push(turned);
        const m = [0, 1, 2].map((j) => (turned[0][j] + turned[1][j] + turned[2][j]) / 3);
        cx += m[0] * area; cy += m[1] * area; cz += m[2] * area; ca += area;
      }
    }
    side = "open";
    if (ca > 0) {
      const o = [cx / ca, cy / ca, cz / ca];
      let vol = 0;
      for (const [a, b, c] of tris) vol += dot(sub(a, o), cross(sub(b, o), sub(c, o))) / 6;
      const k = SHELL_K * Math.pow(ca, 1.5);
      side = vol > k ? "fronts" : vol < -k ? "backs" : "open";
    }
    shellOf.set(d, side);
    return side;
  };

  // each textured material's image, once; -1 for one that isn't a PNG or JPEG
  const textures: MeshTexture[] = [];
  const imageOf = new Map<Material, number>();
  const textureOf = (material: Material): number => {
    let k = imageOf.get(material);
    if (k !== undefined) return k;
    const t = material.texture!;
    const mime = t.data && t.data.length ? sniffImageMime(t.data) : null;
    const { r, g, b } = material.color;
    const colorize = material.colorized ? { colorize: { color: [r, g, b] as [number, number, number], by: material.colorizeType === 1 ? ("tint" as const) : ("shift" as const) } } : {};
    k = mime ? textures.push({ name: material.name || "Texture", image: t.data!, mime, size: t.width > 1e-9 ? t.width : 1, ...colorize }) - 1 : -1;
    // its parts keep the material's colour
    if (k < 0) count("texture image not in PNG or JPEG");
    imageOf.set(material, k);
    return k;
  };

  // the colour an unpainted face shows on its front, as SketchUp draws it (none when the file doesn't say)
  const plain = model.faceFrontColor ? { r: model.faceFrontColor[0] / 255, g: model.faceFrontColor[1] / 255, b: model.faceFrontColor[2] / 255 } : null;
  // inside a symbol's content: a flat arc stays lines there, and texts are left to its instances (textsOf), since a
  // symbol holding a 2D object shows only its 2D objects in Top/Plan, which would hide the component's faces there
  let inSymbol = 0;
  // deeply nested component copies placed as groups so far (MAX_DEEP_COPIES)
  let deepCopies = 0;

  // each node's parts, by tag and material
  const partsOf = new Map<MeshTreeNode, Map<string, MeshPart>>();
  // each part's faces and texture places as lists while it grows; made flat once the model is read (finish below)
  const grow = new Map<MeshPart, { faces: number[][]; uvs?: number[][] }>();
  const partFor = (n: MeshTreeNode, tag: string, material: Material | null): MeshPart => {
    let byKey = partsOf.get(n);
    if (!byKey) partsOf.set(n, (byKey = new Map()));
    const key = `${tag}\u0000${material ? material.id ?? material.name : ""}`;
    let p = byKey.get(key);
    if (!p) {
      p = { name: material?.name ?? "", ...flatFaces([]), ...(tag ? { tag } : {}) };
      grow.set(p, { faces: [] });
      if (!material && plain) p.color = plain;
      if (material) {
        const { r, g, b } = material.color;
        p.color = { r: r / 255, g: g / 255, b: b / 255 };
        if (material.transparency < 1) p.opacity = Math.max(0, material.transparency);
        const k = material.texture ? textureOf(material) : -1;
        if (k >= 0) {
          p.texture = k;
          p.uvs = new Float64Array(0);
          grow.get(p)!.uvs = [];
        }
      }
      byKey.set(key, p);
      n.parts.push(p);
    }
    return p;
  };
  const addFace = (p: MeshPart, corners: number[]): void => {
    grow.get(p)!.faces.push(corners);
  };
  const addLine = (n: MeshTreeNode, line: MeshLine): void => {
    (n.lines ??= []).push(line);
  };
  const addShape = (n: MeshTreeNode, shape: NonNullable<MeshTreeNode["shapes"]>[number]): void => {
    (n.shapes ??= []).push(shape);
  };
  const addPoint = (n: MeshTreeNode, at: number[], tag: string): void => {
    (n.points ??= []).push({ at, tag });
  };
  /** the tag a guide comes in on: its own, so it hides with that tag as in SketchUp, else Guides */
  const guideTag = (g: { layer?: string }): string => (g.layer && g.layer !== UNTAGGED ? g.layer : GUIDES);

  // the faces under a hidden instance, to say how many were left out
  const hiddenFaces = (d: Definition, depth: number): number => {
    if (depth > MAX_DEPTH) return 0;
    let n = d.faces.length;
    for (const i of d.instances) {
      const child = model.definitions.get(i.refIdx);
      if (child) n += hiddenFaces(child, depth + 1);
    }
    return n;
  };

  // whether a definition shows unpainted faces, which take the paint of the instance placing it
  const paintable = new Map<Definition, boolean>();
  const takesPaint = (d: Definition, depth = 0): boolean => {
    let yes = paintable.get(d);
    if (yes !== undefined) return yes;
    paintable.set(d, false);
    yes =
      d.faces.some((f) => !f.hidden && f.materialId === null) ||
      (depth < MAX_DEPTH &&
        d.instances.some((i) => {
          const child = model.definitions.get(i.refIdx);
          return !!child && i.materialId === null && !child.isImage && takesPaint(child, depth + 1);
        }));
    paintable.set(d, yes);
    return yes;
  };
  // how many levels of components a definition holds below it (groups add none)
  const levels = new Map<Definition, number>();
  const levelsOf = (d: Definition, depth = 0): number => {
    let n = levels.get(d);
    if (n !== undefined) return n;
    levels.set(d, 0);
    n = 0;
    if (depth < MAX_DEPTH) {
      for (const i of d.instances) {
        const child = model.definitions.get(i.refIdx);
        if (child && !child.isImage) n = Math.max(n, levelsOf(child, depth + 1) + (child.isGroup ? 0 : 1));
      }
    }
    levels.set(d, n);
    return n;
  };

  const symbols: MeshTree["symbols"] = [];
  // each definition's symbol for a paint, -1 when it shows nothing
  const made = new Map<string, number>();
  const making = new Set<Definition>();
  const filled = new Set<Definition>();
  const empty = (n: MeshTreeNode): boolean => !n.parts.length && !n.groups.length && !n.instances.length && !n.lines?.length && !n.points?.length && !n.shapes?.length;

  /** The symbol of `d` with unpainted faces in `paint` (when it takes paint): made once, its contents before it. */
  const symbolOf = (d: Definition, paint: Material | null, depth: number): number => {
    const own = takesPaint(d) ? paint : null;
    const key = `${d.id}\u0000${own ? own.id ?? own.name : ""}`;
    const had = made.get(key);
    if (had !== undefined) return had;
    // a component can't hold itself; a file that says so is read as far as it goes
    if (making.has(d)) return -1;
    making.add(d);
    const content: MeshTreeNode = { parts: [], groups: [], instances: [] };
    // what a definition leaves out is counted once, not again for each paint
    inSymbol++;
    fill(content, d, IDENTITY, "", own, depth, filled.has(d));
    inSymbol--;
    filled.add(d);
    making.delete(d);
    const base = d.name || "Component";
    const k = empty(content) ? -1 : symbols.push({ name: own ? `${base} (${own.name || "Paint"})` : base, content }) - 1;
    made.set(key, k);
    return k;
  };

  /** What `d` holds, placed by m into n: its faces by tag and colour (lifted `lift` along their normals), its groups and its components' instances; `quiet` counts nothing left out. */
  const fill = (n: MeshTreeNode, d: Definition, m: Affine, tag: string, painted: Material | null, depth: number, quiet = false, lift = 0): void => {
    const skip = quiet ? (): void => {} : count;
    const g = geometryOf(d);
    const flip = determinant(m) < 0;
    for (const f of d.faces) {
      if (f.hidden) {
        skip("hidden face");
        continue;
      }
      const loops = g.loops.get(f) ?? [];
      if (!loops.length) {
        skip("bad face");
        continue;
      }
      // the front's paint is what SketchUp shows from outside; a back material shows only from behind, so it
      // must not replace the front's paint (it did, and turned white fuselages black)
      // the front's paint is what SketchUp shows from outside. A face with only a back material is shown in it
      // when the side it is painted on is the one out (its container is closed with backs out, or open: a loose
      // face's painted side is the one meant to be seen); on a closed container with fronts out, the back is the
      // inside, as on a hull painted black inside, so the face takes the instance's paint instead
      const front = f.materialId !== null ? model.materialsById.get(f.materialId) : undefined;
      const back = !front && f.backMaterialId !== null ? model.materialsById.get(f.backMaterialId) : undefined;
      const fromBack = !!back && shellSide(d) !== "fronts";
      const material = front ?? (fromBack ? back : painted);
      // a face on a tag of its own keeps it; one on the default tag takes its object's
      const ftag = f.layer && f.layer !== UNTAGGED ? f.layer : tag;
      const p = partFor(n, ftag, material);
      // a texture's place on the face, worked out where the face is drawn in its definition
      const uvsOf = p.uvs && material?.texture ? faceUvs(f, front ? f.uvTransform : fromBack ? f.uvTransformBack : null, material.texture) : null;
      for (const corners of loops.length === 1 ? loops : cut(loops, f.normal)) {
        if (uvsOf) grow.get(p)!.uvs!.push(placedUvs(uvsOf(corners), flip));
        addFace(p, placed(lift ? corners.map((v, i) => v + lift * f.normal[i % 3]) : corners, m, flip));
      }
    }
    // a loop of edges is no face, so it isn't closed (a closed 3D polygon shows filled): it runs back to its start
    for (const line of g.lines) addLine(n, { points: placed(line, m, false), closed: false, ...(tag ? { tag } : {}) });
    // an arc lying flat on the ground comes in as an arc, where the 2D objects are; any other as its lines
    for (const a of g.arcs) {
      const flat = inSymbol === 0 ? arcOnGround(a.arc, m) : null;
      if (flat) addShape(n, { shape: { kind: "arc", ...flat }, ...(tag ? { tag } : {}) });
      else for (const line of a.lines) addLine(n, { points: placed(line, m, false), closed: false, ...(tag ? { tag } : {}) });
    }
    for (const c of d.constructionLines) {
      if (c.hidden) skip("hidden guide");
      else if (c.start && c.end) addLine(n, { points: placed([...c.start, ...c.end], m, false), closed: false, tag: guideTag(c) });
      else skip("endless guide line");
    }
    for (const c of d.constructionPoints) {
      if (c.hidden) skip("hidden guide");
      else addPoint(n, placed(c.position, m, false), guideTag(c));
    }
    if (!inSymbol) textsOf(n, d, m, tag, depth, skip, false);
    for (const inst of d.instances) {
      const child = model.definitions.get(inst.refIdx);
      if (!child) {
        skip("missing component");
        continue;
      }
      const own = inst.layer && inst.layer !== UNTAGGED ? inst.layer : "";
      if (inst.hidden) {
        skip("hidden face", hiddenFaces(child, depth + 1));
        continue;
      }
      if (depth >= MAX_DEPTH) {
        skip("too deeply nested component");
        continue;
      }
      const paint = (inst.materialId !== null ? model.materialsById.get(inst.materialId) : undefined) ?? painted;
      const at = compose(m, affine(inst.matrix));
      const onTag = own || tag;
      if (child.isGroup || child.isImage || levelsOf(child) >= MAX_NESTING) {
        // a component nested deeper than symbols are drawn is copied as a group each time it is placed: past the cap, its
        // copies are left out and counted (a group or an image is always drawn, as the file has it)
        if (!child.isGroup && !child.isImage && deepCopies++ >= MAX_DEEP_COPIES) {
          skip("deeply nested copy not placed (over 4,096)");
          continue;
        }
        // a group, an image, or a component nested deeper than symbols are drawn: its contents, placed, in a group
        const group: MeshTreeGroup = { name: inst.name || (child.isImage ? child.name || "Image" : ""), parts: [], groups: [], instances: [], ...(onTag ? { tag: onTag } : {}) };
        fill(group, child, at, onTag, paint, depth + 1, quiet, child.isImage ? IMAGE_LIFT : 0);
        if (!empty(group)) n.groups.push(group);
        continue;
      }
      const k = symbolOf(child, paint, depth + 1);
      // a name that only repeats its component's (as openskp's writer gives one) adds nothing
      const name = inst.name && inst.name !== child.name ? inst.name : "";
      if (k >= 0) n.instances.push({ symbol: k, matrix: rows(at), ...(name ? { name } : {}), ...(onTag ? { tag: onTag } : {}) });
      // the component's texts, at this instance's place, beside it rather than in its symbol
      if (!inSymbol) textsOf(n, child, at, onTag, depth + 1, skip, true);
    }
  };

  /**
   * The texts of `d` placed by m into n, in plan; with `nested`, those of the groups and components it holds too,
   * each through its own placement (a component's texts, which its symbol doesn't hold). A hidden text, or one
   * with no point, is counted.
   */
  const textsOf = (n: MeshTreeNode, d: Definition, m: Affine, tag: string, depth: number, skip: (kind: string, k?: number) => void, nested: boolean): void => {
    for (const t of d.texts) {
      if (t.hidden) skip("hidden text");
      // a screen text is pinned to the window (leader type 0 with a screen position), not to the model: openskp gives
      // it no place, or the origin in older files, so it is left out rather than set there
      else if (t.leaderType === 0 && t.screenPosition) skip("screen text");
      else if (!t.point) skip("text");
      else addText(n, t, m, tag);
    }
    // dimensions and section planes come in where their texts do, per placement
    for (const x of d.dimensions) {
      if (x.hidden) skip("hidden dimension");
      else addDimension(n, x, m, tag, skip);
    }
    for (const p of d.sectionPlanes) {
      if (p.hidden) skip("hidden section plane");
      else addSectionPlane(n, p, m, tag, skip);
    }
    if (!nested || depth >= MAX_DEPTH) return;
    for (const inst of d.instances) {
      const child = model.definitions.get(inst.refIdx);
      if (!child || inst.hidden || child.isImage) continue;
      const own = inst.layer && inst.layer !== UNTAGGED ? inst.layer : "";
      textsOf(n, child, compose(m, affine(inst.matrix)), own || tag, depth + 1, skip, true);
    }
  };

  /** a text at its anchor (its label at the pushpin leader's end, with the leader as a line), in its tag, in plan */
  const addText = (n: MeshTreeNode, t: TextEntity, m: Affine, tag: string): void => {
    const at = t.point!;
    const anchor = placedPoint(at, m);
    const pushpin = t.leaderType === 2 && t.leader ? t.leader : null;
    const label = pushpin ? placedPoint([at[0] + pushpin[0], at[1] + pushpin[1], at[2] + pushpin[2]], m) : anchor;
    const ftag = t.layer && t.layer !== UNTAGGED ? t.layer : tag;
    const color = t.materialId != null ? model.materialsById.get(t.materialId)?.color : undefined;
    const tint = color ? { color: { r: color.r / 255, g: color.g / 255, b: color.b / 255 } } : {};
    const tagged = ftag ? { tag: ftag } : {};
    const height = (TEXT_POINTS * MM) / 72;
    addShape(n, { shape: { kind: "text", at: { x: label[0] * MM, y: label[1] * MM }, text: t.text, height }, points: TEXT_POINTS, ...tint, ...tagged });
    if (pushpin && label !== anchor) {
      addShape(n, { shape: { kind: "line", a: { x: anchor[0] * MM, y: anchor[1] * MM }, b: { x: label[0] * MM, y: label[1] * MM } }, ...tint, ...tagged });
    }
  };

  /** the colour a dimension or section plane is painted, if the file gives one */
  const paintOf = (materialId: number | null | undefined): { color?: { r: number; g: number; b: number } } => {
    const c = materialId != null ? model.materialsById.get(materialId)?.color : undefined;
    return c ? { color: { r: c.r / 255, g: c.g / 255, b: c.b / 255 } } : {};
  };

  /**
   * A linear dimension placed by m into n, in plan, as a group of its own: the dimension line between its two points
   * moved by its offset, an extension line from each point to the line, an end mark at each end, and its text at the
   * middle, turned along the line and set on the offset's side. Its normal must lean less than LEVEL from up.
   */
  const addDimension = (n: MeshTreeNode, x: Dimension, m: Affine, tag: string, skip: (kind: string, k?: number) => void): void => {
    const axes = dimensionAxes(x, vff);
    if (!axes || !x.a || !x.b) {
      skip("dimension without its points or plane");
      return;
    }
    const normal = normalUnder(axes.normal, m);
    if (Math.abs(normal[2]) < Math.cos(LEVEL)) {
      skip("dimension not in plan");
      return;
    }
    const a = placedPoint(x.a, m);
    const b = placedPoint(x.b, m);
    const dv = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...dv);
    if (len < 1e-9) {
      skip("dimension without length");
      return;
    }
    const along = dv.map((v) => v / len);
    // in plan, square to the line and to the normal
    const across = unit(cross(normal, along));
    // the offset: the file's own vector when it stores one, else the offset distance along the across direction
    const o = x.offsetVector ? placedVector(x.offsetVector, m) : across.map((v) => v * (x.offset ?? 0));
    const A = [a[0] + o[0], a[1] + o[1], a[2] + o[2]];
    const B = [b[0] + o[0], b[1] + o[1], b[2] + o[2]];
    const pt = (p: readonly number[]): { x: number; y: number } => ({ x: p[0] * MM, y: p[1] * MM });
    // an end mark: a slash through the end, TICK_MM each way on paper, drawn at paper size about the end
    const endMark = (p: readonly number[]): NonNullable<MeshTreeNode["shapes"]>[number] => {
      const u = unit([along[0] + across[0], along[1] + across[1], 0]);
      const c = pt(p);
      return { shape: { kind: "line", a: { x: c.x - u[0] * TICK_MM, y: c.y - u[1] * TICK_MM }, b: { x: c.x + u[0] * TICK_MM, y: c.y + u[1] * TICK_MM } }, paper: c };
    };
    const lines: NonNullable<MeshTreeNode["shapes"]> = [
      { shape: { kind: "line", a: pt(A), b: pt(B) } },
      ...(Math.hypot(...o) > 1e-9 ? [{ shape: { kind: "line" as const, a: pt(a), b: pt(A) } }, { shape: { kind: "line" as const, a: pt(b), b: pt(B) } }] : []),
      endMark(A),
      endMark(B),
    ];
    const side = Math.hypot(...o) > 1e-9 ? unit(o) : across;
    // the text: GAP_MM on paper off the line's middle, on the offset's side
    const middle = pt([(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]);
    let deg = (Math.atan2(along[1], along[0]) * 180) / Math.PI;
    if (deg > 90) deg -= 180;
    if (deg <= -90) deg += 180;
    const text = x.text || lengthText(len * MM, model.units);
    const height = (TEXT_POINTS * MM) / 72;
    const at = { x: middle.x + side[0] * GAP_MM, y: middle.y + side[1] * GAP_MM };
    const shapes: NonNullable<MeshTreeNode["shapes"]> = [
      ...lines,
      { shape: { kind: "text" as const, at, text, height, hAlign: 2, vAlign: 4, angle: deg }, points: TEXT_POINTS, paper: middle },
    ];
    const ftag = x.layer && x.layer !== UNTAGGED ? x.layer : tag;
    const tint = paintOf(x.materialId);
    for (const s of shapes) Object.assign(s, { ...(ftag ? { tag: ftag } : {}), ...tint });
    const group: MeshTreeGroup = { name: "Dimension", parts: [], groups: [], instances: [], shapes, ...(ftag ? { tag: ftag } : {}) };
    n.groups.push(group);
  };

  /** the bounding box of the model in plan (inches), over every definition placed, memoised per definition; null for an empty model */
  const boxes = new Map<Definition, { min: number[]; max: number[] } | null>();
  const boxOf = (d: Definition, depth: number): { min: number[]; max: number[] } | null => {
    if (boxes.has(d)) return boxes.get(d)!;
    // a component can't hold itself; a file that says so is read as far as it goes
    boxes.set(d, null);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const grow = (p: readonly number[]): void => {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], p[i]);
        max[i] = Math.max(max[i], p[i]);
      }
    };
    for (const v of d.vertices) grow([v.x, v.y, v.z]);
    if (depth < MAX_DEPTH) {
      for (const inst of d.instances) {
        const child = model.definitions.get(inst.refIdx);
        const cb = child ? boxOf(child, depth + 1) : null;
        if (!cb) continue;
        const at = affine(inst.matrix);
        for (const x of [cb.min[0], cb.max[0]])
          for (const y of [cb.min[1], cb.max[1]])
            for (const z of [cb.min[2], cb.max[2]]) grow(placedPoint([x, y, z], at));
      }
    }
    const out = Number.isFinite(min[0]) ? { min, max } : null;
    boxes.set(d, out);
    return out;
  };
  let plan: { min: number[]; max: number[] } | null | undefined;
  /** the flat section planes, in millimetres: the importer makes each a horizontal section viewport */
  const sections: MeshSection[] = [];
  /** the model's extent in plan, read once */
  const planExtent = (): { min: number[]; max: number[] } | null => {
    if (plan === undefined) {
      const b = boxOf(model.root, 0);
      plan = b ? { min: b.min.slice(0, 2), max: b.max.slice(0, 2) } : null;
    }
    return plan;
  };

  /**
   * A section plane placed by m into n, in plan, when it stands upright: a line across the model's extent where the plane
   * cuts the ground, with its name at one end and an arrow along its normal's side in plan, as a group of its own.
   */
  const addSectionPlane = (n: MeshTreeNode, p: SectionPlane, m: Affine, tag: string, skip: (kind: string, k?: number) => void): void => {
    const [pa, pb, pc, pd] = p.plane;
    const k = pa * pa + pb * pb + pc * pc;
    if (!(k > 0)) {
      skip("section plane without a normal");
      return;
    }
    const normal = normalUnder([pa, pb, pc], m);
    // a plane lying flat is a horizontal section viewport the importer makes, at its height, looking the way its normal
    // points (down on it from above when the normal points up): not a line on plan
    if (Math.abs(normal[2]) >= Math.cos(LEVEL)) {
      const P0 = placedPoint([(-pd * pa) / k, (-pd * pb) / k, (-pd * pc) / k], m);
      sections.push({ name: p.name || p.label || "Section plane", height: P0[2] * MM, look: normal[2] > 0 ? "down" : "up" });
      return;
    }
    if (Math.abs(normal[2]) > Math.sin(LEVEL)) {
      skip("section plane not upright");
      return;
    }
    const box = planExtent();
    if (!box) {
      skip("section plane outside the model");
      return;
    }
    // a point on the plane, placed; along the plane's trace in plan, which is square to its normal
    const P = placedPoint([(-pd * pa) / k, (-pd * pb) / k, (-pd * pc) / k], m);
    const t = unit([-normal[1], normal[0], 0]);
    // the part of the trace inside the model's extent, by the slab method on x and y
    let lo = -Infinity;
    let hi = Infinity;
    for (const i of [0, 1]) {
      if (Math.abs(t[i]) < 1e-12) {
        if (P[i] < box.min[i] || P[i] > box.max[i]) {
          lo = 1;
          hi = 0;
        }
        continue;
      }
      const s1 = (box.min[i] - P[i]) / t[i];
      const s2 = (box.max[i] - P[i]) / t[i];
      lo = Math.max(lo, Math.min(s1, s2));
      hi = Math.min(hi, Math.max(s1, s2));
    }
    if (!(lo < hi)) {
      skip("section plane outside the model");
      return;
    }
    const E1 = [P[0] + t[0] * lo, P[1] + t[1] * lo];
    const E2 = [P[0] + t[0] * hi, P[1] + t[1] * hi];
    const pt = (q: readonly number[]): { x: number; y: number } => ({ x: q[0] * MM, y: q[1] * MM });
    // the arrow: from the line's middle along the normal's side in plan, with two barbs back from its tip, drawn at paper
    // size about the middle (its lengths are millimetres on paper)
    const v = unit([normal[0], normal[1], 0]);
    const mid = pt([(E1[0] + E2[0]) / 2, (E1[1] + E2[1]) / 2]);
    const tip = { x: mid.x + v[0] * ARROW_MM, y: mid.y + v[1] * ARROW_MM };
    const perp = [-v[1], v[0]];
    const barb = (side: number): { x: number; y: number } => ({ x: tip.x - v[0] * BARB_MM + side * perp[0] * BARB_MM * 0.5, y: tip.y - v[1] * BARB_MM + side * perp[1] * BARB_MM * 0.5 });
    const shapes: NonNullable<MeshTreeNode["shapes"]> = [
      { shape: { kind: "line", a: pt(E1), b: pt(E2) } },
      { shape: { kind: "line", a: mid, b: tip }, paper: mid },
      { shape: { kind: "line", a: tip, b: barb(1) }, paper: mid },
      { shape: { kind: "line", a: tip, b: barb(-1) }, paper: mid },
    ];
    // the name or label at the line's high end, reading along the line
    let deg = (Math.atan2(t[1], t[0]) * 180) / Math.PI;
    if (deg > 90) deg -= 180;
    if (deg <= -90) deg += 180;
    const end = pt(E2);
    const at = { x: end.x + t[0] * LABEL_GAP_MM, y: end.y + t[1] * LABEL_GAP_MM };
    const label = p.label || p.name || "Section";
    shapes.push({ shape: { kind: "text", at, text: label, height: (TEXT_POINTS * MM) / 72, hAlign: 1, vAlign: 3, angle: deg }, points: TEXT_POINTS, paper: end });
    const ftag = p.layer && p.layer !== UNTAGGED ? p.layer : tag;
    for (const s of shapes) Object.assign(s, ftag ? { tag: ftag } : {});
    n.groups.push({ name: p.name || "Section plane", parts: [], groups: [], instances: [], shapes, ...(ftag ? { tag: ftag } : {}) });
  };

  const top: MeshTreeNode = { parts: [], groups: [], instances: [] };
  fill(top, model.root, IDENTITY, "", null, 0);
  // (model.dimensions, the 2021-on dimensions again in the model's frame, would count them twice)
  if (model.unreadRootEntities > 0) count("root entity it couldn't read", model.unreadRootEntities);
  // each scene with a view, and the model's own camera, as a named view; a scene with none is left out
  const named: MeshView[] = [];
  const tagNames = model.layers.map((l) => l.name);
  for (const page of model.pages) {
    const view = skpView(page.name || "Scene", page, sceneClasses(page, tagNames));
    if (view) named.push(view);
    else count("scene without a view");
  }
  if (model.camera) {
    const view = skpView("Model view", model.camera);
    if (view) named.push(view);
  }
  // the location and shadow settings openskp doesn't return (see skpGeo.ts); a file that can't be read
  // for them has none, and its geometry still comes in
  let location: SkpLocation | null = null;
  try {
    location = readSkpLocation(bytes);
  } catch {
    location = null;
  }
  for (const [p, g] of grow) {
    Object.assign(p, flatFaces(g.faces));
    if (g.uvs) {
      const placed = flatUvs(g.uvs, p.starts);
      p.uvs = placed.uvs;
      if (placed.uvStarts) p.uvStarts = placed.uvStarts;
    }
  }
  const place = location ? skpGeoreference(location) : null;
  return {
    parts: [],
    skipped,
    frame: { mm: MM, yUp: false },
    tree: { symbols, top },
    ...(named.length ? { views: { named, model: [] } } : {}),
    ...(sections.length ? { sections } : {}),
    ...(textures.length ? { textures } : {}),
    ...(hiddenTags.size ? { hiddenTags: [...hiddenTags] } : {}),
    ...(location ? { location } : {}),
    ...(place ? { place } : {}),
  };
}

/** Edges joined end to end into runs of points: from ends and forks, then round loops back to their start; each at most MAX_LINE_POINTS long. */
function chains(edges: readonly Edge[], verts: ReadonlyMap<number, Vertex>): number[][] {
  const at = new Map<number, Edge[]>();
  for (const e of edges) {
    if (e.v1Id === e.v2Id || !verts.has(e.v1Id) || !verts.has(e.v2Id)) continue;
    for (const v of [e.v1Id, e.v2Id]) {
      let list = at.get(v);
      if (!list) at.set(v, (list = []));
      list.push(e);
    }
  }
  const used = new Set<Edge>();
  const out: number[][] = [];
  const emit = (ids: number[]): void => {
    const points: number[] = [];
    for (const id of ids) {
      const p = verts.get(id)!;
      points.push(p.x, p.y, p.z);
    }
    out.push(points);
  };
  // from v along e, on through every vertex only two edges meet at
  const walk = (v: number, e: Edge): void => {
    let ids = [v];
    let next: Edge | undefined = e;
    while (next && !used.has(next)) {
      used.add(next);
      v = next.v1Id === v ? next.v2Id : next.v1Id;
      ids.push(v);
      if (ids.length === MAX_LINE_POINTS) {
        emit(ids);
        ids = [v];
      }
      const meeting = at.get(v)!;
      next = meeting.length === 2 ? meeting.find((x) => !used.has(x)) : undefined;
    }
    if (ids.length >= 2) emit(ids);
  };
  for (const [v, list] of at) if (list.length !== 2) for (const e of list) if (!used.has(e)) walk(v, e);
  for (const [v, list] of at) for (const e of list) if (!used.has(e)) walk(v, e);
  return out;
}

/** (u, v) at a face's corners: SketchUp's own positioning of the texture on it, else its plane at the tile size. */
function faceUvs(f: Face, positioned: number[] | null, tile: { width: number; height: number }): (corners: readonly number[]) => number[] {
  const { xr, yr } = faceUvBasis(f.normal);
  const w = tile.width > 1e-9 ? tile.width : 1;
  const h = tile.height > 1e-9 ? tile.height : 1;
  return (corners) => {
    const out: number[] = [];
    for (let i = 0; i < corners.length; i += 3) out.push(...computeFaceUv([corners[i], corners[i + 1], corners[i + 2]], xr, yr, positioned, w, h));
    return out;
  };
}

/**
 * A linear dimension's plane normal and X axis, from openskp's fields. openskp's typings say the two are swapped between
 * the releases: a classic file's `normal` is the plane normal and `planeX` its X axis; a 2021-on (VFF) file's `planeX` is
 * the normal (its tag 5BCF) and `normal` the X axis. Checked on the public files: every plan dimension's normal is the
 * field that lies square to its own measured line.
 */
function dimensionAxes(x: Dimension, vff: boolean): { normal: number[]; xAxis: number[] } | null {
  const normal = vff ? x.planeX : x.normal;
  const xAxis = vff ? x.normal : x.planeX;
  return normal && xAxis ? { normal: [...normal], xAxis: [...xAxis] } : null;
}

/** a unit vector, or the zero vector unchanged */
function unit(v: readonly number[]): number[] {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len < 1e-12 ? [v[0], v[1], v[2]] : [v[0] / len, v[1] / len, v[2] / len];
}

function cross(a: readonly number[], b: readonly number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * a plane normal placed by m: the inverse transpose of m's linear part applied to it (a normal stays square to its plane
 * under a turn, a mirror or a stretch), as a unit vector. The cofactor matrix is the determinant times that inverse
 * transpose, so its sign is taken out to keep the direction a mirror would give.
 */
function normalUnder(n: readonly number[], m: Affine): number[] {
  const L = [
    [m[0], m[1], m[2]],
    [m[4], m[5], m[6]],
    [m[8], m[9], m[10]],
  ];
  const minor = (r: number, c: number): number => {
    const rows = [0, 1, 2].filter((i) => i !== r);
    const cols = [0, 1, 2].filter((j) => j !== c);
    return L[rows[0]][cols[0]] * L[rows[1]][cols[1]] - L[rows[0]][cols[1]] * L[rows[1]][cols[0]];
  };
  const sign = determinant(m) < 0 ? -1 : 1;
  const v = [0, 1, 2].map((r) => sign * [0, 1, 2].reduce((s, c) => s + ((r + c) % 2 ? -1 : 1) * minor(r, c) * n[c], 0));
  return unit(v);
}

/**
 * A length in millimetres as a dimension's text shows it, in the file's own units where it names them (a 2021-on file's
 * meta data: "Inches", "Feet", "Millimeter" and so on), else in millimetres: to two places in inches and feet, three
 * in metres, one in centimetres and millimetres, without trailing zeros. SketchUp's own format (decimal, architectural,
 * fractional) and precision are not read, so this is its decimal form.
 */
export function lengthText(mm: number, units: string | null): string {
  const round = (v: number, places: number): string => String(Math.round(v * 10 ** places) / 10 ** places);
  const u = (units ?? "").toLowerCase();
  if (u.startsWith("inch")) return `${round(mm / 25.4, 2)}"`;
  if (u.startsWith("feet") || u.startsWith("foot")) return `${round(mm / 304.8, 2)}'`;
  if (u.startsWith("yard")) return `${round(mm / 914.4, 2)}yd`;
  if (u.startsWith("centim")) return `${round(mm / 10, 1)}cm`;
  if (u.startsWith("met")) return `${round(mm / 1000, 3)}m`;
  if (u.startsWith("millim") || !u) return round(mm, 1);
  return round(mm, 1);
}

/** (u, v) pairs in the order placed puts their corners in */
function placedUvs(uvs: number[], flip: boolean): number[] {
  if (!flip) return uvs;
  const out: number[] = [];
  for (let i = uvs.length - 2; i >= 0; i -= 2) out.push(uvs[i], uvs[i + 1]);
  return out;
}

/** An Affine as MeshTree's matrix: the images of the x, y and z axes, then the offset. */
function rows(m: Affine): number[] {
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10], m[3], m[7], m[11]];
}

/** openskp's instance matrix as an Affine: 12 or 13 values row by row (the 13th a scale over all), or 16 column by column. */
function affine(m: readonly number[]): Affine {
  if (m.length >= 16) return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]];
  if (m.length < 12) return IDENTITY;
  const s = m.length >= 13 && Number.isFinite(m[12]) && m[12] !== 0 ? m[12] : 1;
  return [m[0] * s, m[1] * s, m[2] * s, m[9] * s, m[3] * s, m[4] * s, m[5] * s, m[10] * s, m[6] * s, m[7] * s, m[8] * s, m[11] * s];
}

/** a then b: b's frame placed by a */
function compose(a: Affine, b: Affine): Affine {
  const out = new Array<number>(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      out[4 * r + c] = a[4 * r] * b[c] + a[4 * r + 1] * b[4 + c] + a[4 * r + 2] * b[8 + c] + (c === 3 ? a[4 * r + 3] : 0);
    }
  }
  return out;
}

function determinant(m: Affine): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/** corners placed by m, in reverse when m mirrors so the face still looks the way it did */
function placed(corners: readonly number[], m: Affine, flip: boolean): number[] {
  const n = corners.length / 3;
  const out = new Array<number>(corners.length);
  for (let i = 0; i < n; i++) {
    const k = 3 * (flip ? n - 1 - i : i);
    const x = corners[k];
    const y = corners[k + 1];
    const z = corners[k + 2];
    out[3 * i] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[3 * i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[3 * i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  return out;
}

/** A face with holes as triangles, each turned to face the way the face does. */
function cut(loops: readonly number[][], normal: readonly number[]): number[][] {
  // flattened onto the plane square to the normal's largest component
  const [nx, ny, nz] = normal.map(Math.abs);
  const [u, v] = nz >= nx && nz >= ny ? [0, 1] : nx >= ny ? [1, 2] : [2, 0];
  const all = loops.flat();
  const flat: number[] = [];
  const holes: number[] = [];
  for (const loop of loops) {
    if (flat.length) holes.push(flat.length / 2);
    for (let i = 0; i < loop.length; i += 3) flat.push(loop[i + u], loop[i + v]);
  }
  const tri = earcut(flat, holes, 2);
  const out: number[][] = [];
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]].map((i) => all.slice(3 * i, 3 * i + 3));
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const facing = normal[0] * (e1[1] * e2[2] - e1[2] * e2[1]) + normal[1] * (e1[2] * e2[0] - e1[0] * e2[2]) + normal[2] * (e1[0] * e2[1] - e1[1] * e2[0]);
    out.push(facing < 0 ? [...a, ...c, ...b] : [...a, ...b, ...c]);
  }
  return out;
}

/** a point placed by m (inches) */
function placedPoint(p: readonly number[], m: Affine): [number, number, number] {
  return [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]];
}

/** a direction placed by m, without its offset */
function placedVector(v: readonly number[], m: Affine): [number, number, number] {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]];
}

/** whether every corner of the edges lies on the arc's circle, in its plane, to a thousandth of an inch */
function onArc(edges: readonly Edge[], verts: ReadonlyMap<number, Vertex>, arc: ArcCurve): boolean {
  const tol = 1e-3;
  const c = arc.center;
  const n = arc.normal;
  for (const e of edges) {
    for (const id of [e.v1Id, e.v2Id]) {
      const v = verts.get(id);
      if (!v) return false;
      const d = [v.x - c[0], v.y - c[1], v.z - c[2]];
      const r = Math.hypot(d[0], d[1], d[2]);
      if (Math.abs(r - arc.radius) > tol || Math.abs(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) > tol) return false;
    }
  }
  return true;
}

/**
 * An arc placed by m as a 2D arc (centre in millimetres, radius, start and sweep in degrees, counter-clockwise in
 * plan), when it is a true circle lying flat on the ground (z zero); null for one tilted, elevated or elliptical,
 * which stays as lines.
 */
function arcOnGround(arc: ArcCurve, m: Affine): { center: { x: number; y: number }; radius: number; startAngle: number; sweepAngle: number } | null {
  const c = placedPoint(arc.center, m);
  if (Math.abs(c[2]) > GROUND) return null;
  const x = placedVector(arc.xAxis, m);
  const y = placedVector(arc.yAxis, m);
  const lx = Math.hypot(...x);
  const ly = Math.hypot(...y);
  if (lx < 1e-12 || Math.abs(lx - ly) > 1e-6 * lx) return null;
  if (Math.abs(x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) > 1e-6 * lx * ly) return null;
  const nx = x[1] * y[2] - x[2] * y[1];
  const ny = x[2] * y[0] - x[0] * y[2];
  const nz = x[0] * y[1] - x[1] * y[0];
  // flat: the plane's normal is vertical
  if (Math.abs(nx) + Math.abs(ny) > 1e-6 * lx * ly) return null;
  const turn = 2 * Math.PI;
  // the angle the arc's parameter sweeps (a full circle is a whole turn)
  const sweep = arc.isFullCircle ? turn : ((((arc.endAngle - arc.startAngle) % turn) + turn) % turn) || turn;
  const a0 = Math.atan2(x[1], x[0]);
  // the parameter runs against the angle in plan when the plane's normal points down
  const start = nz > 0 ? a0 + arc.startAngle : a0 - arc.startAngle - sweep;
  const deg = 180 / Math.PI;
  return {
    center: { x: c[0] * MM, y: c[1] * MM },
    radius: lx * MM,
    startAngle: ((((start * deg) % 360) + 360) % 360),
    sweepAngle: sweep * deg,
  };
}
